import { ForbiddenException, HttpException, HttpStatus, Injectable, UnauthorizedException, BadRequestException, NotFoundException } from '@nestjs/common';
import { LEGAL_VERSION } from '../legal/legal.content';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import { hash, verify } from '@node-rs/argon2';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { UserContextService } from '../../common/user-context.service';
import { AuthUser } from '../../common/auth.types';
import { ARGON, OrganizationsService } from '../organizations/organizations.service';
import { SettingsService } from '../../common/settings.service';
import { AuthTokensService } from '../../common/auth-tokens.service';
import { BillingService } from '../../common/billing.service';
import { hashRecovery, newRecoveryCodes, newSecret, openSecret, otpauthUri, sealSecret, stepOf, verifyTotp } from '../../common/totp';
import * as QRCode from 'qrcode';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export type Tokens = { accessToken: string; refresh: string; refreshMaxAgeMs: number };
const MAX_FAILS = 5;
const LOCK_MIN = 15;

@Injectable()
export class AuthService {
  private dummyHash?: string;
  constructor(private prisma: PrismaService, private jwt: JwtService, private audit: AuditService, private ctx: UserContextService, private orgs: OrganizationsService, private settings: SettingsService, private tokens: AuthTokensService, private billing: BillingService) {}

  private get refreshDays() { return Number(process.env.REFRESH_TTL_DAYS ?? 14); }

  private async issue(userId: string, orgId: string, meta: { ip?: string; userAgent?: string }, familyId: string = randomUUID()) {
    const refresh = randomBytes(48).toString('base64url');
    const session = await this.prisma.session.create({
      data: { userId, familyId, tokenHash: sha(refresh), ip: meta.ip, userAgent: meta.userAgent?.slice(0, 300), expiresAt: new Date(Date.now() + this.refreshDays * 86400_000) },
    });
    const accessToken = await this.jwt.signAsync({ sub: userId, org: orgId, sid: session.id });
    return { accessToken, refresh, refreshMaxAgeMs: this.refreshDays * 86400_000 };
  }

  /**
   * Đăng nhập. Một email có thể có tài khoản ở NHIỀU tổ chức (mỗi tổ chức một tài khoản riêng, mật khẩu/2FA riêng):
   * nếu mật khẩu khớp với nhiều tài khoản đang hoạt động, trả về danh sách tổ chức để người dùng chọn (gửi lại kèm organizationId).
   */
  async login(email: string, password: string, meta: { ip?: string; userAgent?: string }, otp?: string, organizationId?: string): Promise<Tokens | { needsOrganization: true; organizations: { id: string; name: string }[] }> {
    const e = email.trim().toLowerCase();
    const rows = await this.prisma.user.findMany({ where: { email: e, deletedAt: null, ...(organizationId ? { organizationId } : {}) }, include: { organization: { select: { id: true, name: true, status: true, deletedAt: true } } }, orderBy: { createdAt: 'asc' } });
    const bad = () => new UnauthorizedException('Email hoặc mật khẩu không đúng.');
    if (!rows.length) { this.dummyHash ??= await hash('dummy-password-1', ARGON); await verify(this.dummyHash, password).catch(() => false); throw bad(); }
    const now = new Date();
    const unlocked = rows.filter((r) => !(r.lockedUntil && r.lockedUntil > now));
    if (!unlocked.length) { const until = Math.max(...rows.map((r) => +r.lockedUntil!)); throw new HttpException(`Tài khoản tạm khóa do đăng nhập sai nhiều lần. Thử lại sau ${Math.ceil((until - Date.now()) / 60000)} phút.`, HttpStatus.LOCKED); }
    const matched: typeof rows = [];
    for (const r of unlocked) if (await verify(r.passwordHash, password).catch(() => false)) matched.push(r);
    if (!matched.length) {
      for (const r of unlocked) {
        const fails = r.failedLogins + 1;
        await this.prisma.user.update({ where: { id: r.id }, data: fails >= MAX_FAILS ? { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MIN * 60000) } : { failedLogins: fails } });
        await this.audit.record({ orgId: r.organizationId, id: r.id, fullName: r.fullName, ...meta }, { action: 'auth.login_failed', entityType: 'user', entityId: r.id, summary: `Đăng nhập sai mật khẩu (${fails}/${MAX_FAILS})` });
      }
      throw bad();
    }
    const active = matched.filter((r) => r.organization.status === 'ACTIVE' && !r.organization.deletedAt);
    if (!active.length) throw new ForbiddenException({ message: 'Tổ chức của bạn đang bị tạm ngưng sử dụng. Vui lòng liên hệ đơn vị cung cấp dịch vụ.', code: 'ORG_SUSPENDED' });
    const staff = active.filter((r) => r.userType === 'STAFF');
    if (!staff.length) throw new ForbiddenException({ message: 'Đây là tài khoản khách hàng. Hãy đăng nhập tại trang Cổng khách hàng (/portal).', code: 'PORTAL_ACCOUNT' });
    if (staff.length > 1) return { needsOrganization: true, organizations: staff.map((r) => ({ id: r.organization.id, name: r.organization.name })) };
    const user = staff[0];
    if (user.status === 'INVITED') throw new ForbiddenException({ message: 'Lời mời chưa được chấp nhận. Hãy dùng liên kết trong email mời để đặt mật khẩu.', code: 'INVITE_PENDING' });
    if (user.status === 'LOCKED') throw new ForbiddenException('Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên.');
    if (!user.emailVerifiedAt) throw new ForbiddenException({ message: 'Email chưa được xác thực. Hãy mở liên kết trong email xác thực (hoặc yêu cầu gửi lại).', code: 'EMAIL_NOT_VERIFIED' });
    const sec = await this.settings.get(user.organizationId, 'security');
    if (user.totpEnabledAt && user.totpSecret) {
      if (!otp?.trim()) throw new UnauthorizedException({ message: 'Cần mã xác thực 2 bước (6 số từ ứng dụng xác thực, hoặc mã khôi phục).', code: 'TOTP_REQUIRED' });
      if (!(await this.checkSecondFactor(user, otp))) {
        const fails = user.failedLogins + 1;
        await this.prisma.user.update({ where: { id: user.id }, data: fails >= MAX_FAILS ? { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MIN * 60000) } : { failedLogins: fails } });
        await this.audit.record({ orgId: user.organizationId, id: user.id, fullName: user.fullName, ...meta }, { action: 'auth.login_failed', entityType: 'user', entityId: user.id, summary: `Sai mã xác thực 2 bước (${fails}/${MAX_FAILS})` });
        throw new UnauthorizedException({ message: 'Mã xác thực 2 bước không đúng hoặc đã dùng.', code: 'TOTP_INVALID' });
      }
    }
    // Hết hạn mật khẩu: buộc đổi ở lần đăng nhập này (phía máy chủ chặn mọi API khác cho tới khi đổi).
    let mustChange = user.mustChangePassword;
    if (!mustChange && sec.passwordMaxAgeDays > 0 && Date.now() - +(user.passwordChangedAt ?? user.createdAt) > sec.passwordMaxAgeDays * 86400_000) mustChange = true;
    await this.prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date(), ...(mustChange && !user.mustChangePassword ? { mustChangePassword: true } : {}) } });
    const t = await this.issue(user.id, user.organizationId, meta);
    await this.audit.record({ orgId: user.organizationId, id: user.id, fullName: user.fullName, ...meta }, { action: 'auth.login', entityType: 'user', entityId: user.id, summary: 'Đăng nhập' });
    return t;
  }

  /** Mã TOTP đúng (và chưa dùng) hoặc một mã khôi phục chưa dùng (dùng xong là hủy). */
  private async checkSecondFactor(user: { id: string; organizationId: string; fullName: string; totpSecret: string | null; totpLastStep: number | null; totpRecovery: any }, code: string) {
    const c = code.trim();
    if (user.totpSecret) {
      const step = verifyTotp(openSecret(user.totpSecret), c);
      if (step !== null) {
        if (user.totpLastStep !== null && step <= user.totpLastStep) return false; // chống phát lại mã cũ
        const r = await this.prisma.user.updateMany({ where: { id: user.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] }, data: { totpLastStep: step } });
        return r.count === 1;
      }
    }
    const h = hashRecovery(c); const list = (Array.isArray(user.totpRecovery) ? user.totpRecovery : []) as string[];
    if (list.includes(h)) {
      const r = await this.prisma.user.updateMany({ where: { id: user.id, totpRecovery: { equals: user.totpRecovery } }, data: { totpRecovery: list.filter((x) => x !== h) } });
      if (r.count === 1) { await this.audit.record({ orgId: user.organizationId, id: user.id, fullName: user.fullName }, { action: 'auth.recovery_code_used', entityType: 'user', entityId: user.id, summary: `Dùng mã khôi phục 2FA (còn ${list.length - 1})` }); return true; }
    }
    return false;
  }

  async twoFactorStatus(u: AuthUser) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: u.id }, select: { totpEnabledAt: true, totpRecovery: true } });
    return { enabled: !!user.totpEnabledAt, enabledAt: user.totpEnabledAt, recoveryLeft: Array.isArray(user.totpRecovery) ? user.totpRecovery.length : 0, required: !!(await this.settings.get(u.orgId, 'security')).require2fa };
  }
  /** Bước 1: tạo khóa bí mật (chưa có hiệu lực cho tới khi nhập đúng mã ở bước 2). */
  async twoFactorSetup(u: AuthUser) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    if (user.totpEnabledAt) throw new BadRequestException('Xác thực 2 bước đã được bật. Hãy tắt trước nếu muốn cài lại.');
    const secret = newSecret();
    await this.prisma.user.update({ where: { id: u.id }, data: { totpSecret: sealSecret(secret) } });
    const uri = otpauthUri(secret, user.email);
    return { secret, uri, qr: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) };
  }
  /** Bước 2: nhập mã 6 số từ ứng dụng để bật; trả về mã khôi phục (chỉ hiện một lần). */
  async twoFactorEnable(u: AuthUser, code: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    if (user.totpEnabledAt) throw new BadRequestException('Xác thực 2 bước đã được bật.');
    if (!user.totpSecret) throw new BadRequestException('Hãy bắt đầu cài đặt trước (tạo khóa bí mật).');
    const step = verifyTotp(openSecret(user.totpSecret), code);
    if (step === null) throw new BadRequestException('Mã không đúng. Kiểm tra đồng hồ điện thoại và thử lại.');
    const codes = newRecoveryCodes();
    await this.prisma.user.update({ where: { id: u.id }, data: { totpEnabledAt: new Date(), totpLastStep: step, totpRecovery: codes.map(hashRecovery) } });
    this.ctx.invalidateUser(u.id);
    await this.audit.record(u, { action: 'auth.2fa_enable', entityType: 'user', entityId: u.id, summary: 'Bật xác thực 2 bước' });
    return { recoveryCodes: codes, note: 'Hãy lưu các mã khôi phục ở nơi an toàn. Mỗi mã dùng được một lần và sẽ không hiển thị lại.' };
  }
  async twoFactorDisable(u: AuthUser, password: string, code: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    if (!user.totpEnabledAt) throw new BadRequestException('Xác thực 2 bước chưa được bật.');
    if ((await this.settings.get(u.orgId, 'security')).require2fa) throw new ForbiddenException('Tổ chức đang bắt buộc xác thực 2 bước nên bạn không thể tắt.');
    if (!(await verify(user.passwordHash, password).catch(() => false))) throw new BadRequestException('Mật khẩu không đúng.');
    if (!(await this.checkSecondFactor(user, code))) throw new BadRequestException('Mã xác thực không đúng hoặc đã dùng.');
    await this.prisma.user.update({ where: { id: u.id }, data: { totpEnabledAt: null, totpSecret: null, totpLastStep: null, totpRecovery: Prisma.DbNull } });
    this.ctx.invalidateUser(u.id);
    await this.audit.record(u, { action: 'auth.2fa_disable', entityType: 'user', entityId: u.id, summary: 'Tắt xác thực 2 bước' });
  }

  async refresh(token: string | undefined, meta: { ip?: string; userAgent?: string }) {
    if (!token) throw new UnauthorizedException('Phiên đăng nhập đã hết hạn.');
    const s = await this.prisma.session.findUnique({ where: { tokenHash: sha(token) }, include: { user: true } });
    if (!s || s.user.userType !== 'STAFF') throw new UnauthorizedException('Phiên đăng nhập đã hết hạn.');
    if (s.revokedAt) {
      // Refresh token đã dùng/thu hồi mà bị dùng lại → nghi ngờ bị đánh cắp: thu hồi cả họ phiên.
      await this.prisma.session.updateMany({ where: { familyId: s.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
      this.ctx.invalidateUser(s.userId);
      throw new UnauthorizedException('Phiên đăng nhập không còn hiệu lực.');
    }
    if (s.expiresAt < new Date() || s.user.deletedAt || s.user.status !== 'ACTIVE' || !(await this.orgActive(s.user.organizationId))) throw new UnauthorizedException('Phiên đăng nhập đã hết hạn.');
    await this.prisma.session.update({ where: { id: s.id }, data: { revokedAt: new Date() } });
    return this.issue(s.userId, s.user.organizationId, meta, s.familyId);
  }

  async logout(token: string | undefined, user?: AuthUser) {
    if (token) {
      const s = await this.prisma.session.findUnique({ where: { tokenHash: sha(token) } });
      if (s) { await this.prisma.session.updateMany({ where: { familyId: s.familyId, revokedAt: null }, data: { revokedAt: new Date() } }); this.ctx.invalidateUser(s.userId); }
    }
    if (user) await this.audit.record(user, { action: 'auth.logout', entityType: 'user', entityId: user.id, summary: 'Đăng xuất' });
  }

  async me(u: AuthUser) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: u.id }, include: { role: true, organization: true } });
    return {
      id: user.id, email: user.email, fullName: user.fullName, phone: user.phone, department: user.department, position: user.position,
      mustChangePassword: user.mustChangePassword, mustSetup2fa: !!u.mustSetup2fa, totpEnabled: !!user.totpEnabledAt, preferences: user.preferences,
      role: { id: user.role.id, key: user.role.key, name: user.role.name, dataScope: user.role.dataScope },
      organization: { id: user.organization.id, name: user.organization.name },
      permissions: [...u.permissions],
    };
  }

  async updatePreferences(u: AuthUser, prefs: Record<string, any>) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    const merged = { ...(user.preferences as object), ...prefs };
    if (JSON.stringify(merged).length > 20_000) throw new BadRequestException('Cấu hình quá lớn.');
    await this.prisma.user.update({ where: { id: u.id }, data: { preferences: merged } });
    return merged;
  }

  async changePassword(u: AuthUser, current: string, next: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    if (!(await verify(user.passwordHash, current).catch(() => false))) throw new BadRequestException('Mật khẩu hiện tại không đúng.');
    if (current === next) throw new BadRequestException('Mật khẩu mới phải khác mật khẩu cũ.');
    await this.prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hash(next, ARGON), mustChangePassword: false, passwordChangedAt: new Date() } });
    // Thu hồi mọi phiên khác
    await this.prisma.session.updateMany({ where: { userId: u.id, revokedAt: null, id: { not: u.sessionId } }, data: { revokedAt: new Date() } });
    this.ctx.invalidateUser(u.id);
    await this.audit.record(u, { action: 'auth.change_password', entityType: 'user', entityId: u.id, summary: 'Đổi mật khẩu' });
  }

  /** Mỗi lần làm mới phiên tạo một dòng mới cùng "họ" (familyId): bắt đầu = dòng đầu tiên của họ, hoạt động gần nhất = dòng hiện tại. */
  async sessions(u: AuthUser) {
    const rows = await this.prisma.session.findMany({ where: { userId: u.id, revokedAt: null, expiresAt: { gt: new Date() } }, select: { id: true, familyId: true, ip: true, userAgent: true, createdAt: true, expiresAt: true }, orderBy: { createdAt: 'desc' } });
    const starts = rows.length ? await this.prisma.session.groupBy({ by: ['familyId'], where: { familyId: { in: rows.map((r) => r.familyId) } }, _min: { createdAt: true } }) : [];
    const sm = new Map(starts.map((x) => [x.familyId, x._min.createdAt]));
    return rows.map(({ familyId, ...r }) => ({ ...r, startedAt: sm.get(familyId) ?? r.createdAt, lastActiveAt: r.createdAt, current: r.id === u.sessionId }));
  }
  async revokeSession(u: AuthUser, id: string) {
    const s = await this.prisma.session.findFirst({ where: { id, userId: u.id } });
    if (!s) throw new NotFoundException('Không tìm thấy phiên.');
    await this.prisma.session.updateMany({ where: { familyId: s.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
    this.ctx.invalidateUser(u.id);
  }

  async setupStatus() {
    const n = await this.orgs.count();
    const production = process.env.NODE_ENV === 'production';
    return { needsSetup: n === 0, requiresToken: production || !!process.env.SETUP_TOKEN, setupDisabled: production && !process.env.SETUP_TOKEN, selfRegistration: this.selfRegOpen() };
  }
  /** Khởi tạo lần đầu (tổ chức + Super Admin). Chỉ chạy khi hệ thống chưa có tổ chức nào. */
  async setup(dto: { organizationName: string; fullName: string; email: string; password: string; setupToken?: string }, meta: { ip?: string; userAgent?: string }) {
    const st = await this.setupStatus();
    if (!st.needsSetup) throw new HttpException('Hệ thống đã được khởi tạo.', HttpStatus.CONFLICT);
    if (st.setupDisabled) throw new ForbiddenException('Khởi tạo qua web đã bị tắt. Dùng lệnh bootstrap hoặc đặt SETUP_TOKEN.');
    if (process.env.SETUP_TOKEN && dto.setupToken !== process.env.SETUP_TOKEN) throw new ForbiddenException('Mã khởi tạo không đúng.');
    const { org, admin } = await this.orgs.create({ name: dto.organizationName, admin: { email: dto.email, fullName: dto.fullName, password: dto.password } });
    await this.audit.record({ orgId: org.id, id: admin.id, fullName: dto.fullName, ...meta }, { action: 'org.setup', entityType: 'organization', entityId: org.id, summary: `Khởi tạo tổ chức ${org.name}` });
    return (await this.login(dto.email, dto.password, meta)) as Tokens;
  }

  private selfRegOpen() { return process.env.SELF_REGISTRATION === '1'; }
  private async orgActive(orgId: string) { const o = await this.prisma.organization.findUnique({ where: { id: orgId }, select: { status: true, deletedAt: true } }); return !!o && o.status === 'ACTIVE' && !o.deletedAt; }
  private bgLog(e: unknown) { console.error('[auth] tác vụ nền thất bại:', e instanceof Error ? e.message : e); }

  /** Đăng ký tổ chức mới (tự phục vụ). Mặc định TẮT; bật bằng SELF_REGISTRATION=1. Chủ tổ chức phải xác thực email trước khi đăng nhập. */
  async register(dto: { organizationName: string; fullName: string; email: string; password: string; acceptTerms: boolean }, meta: { ip?: string; userAgent?: string }) {
    if (!this.selfRegOpen()) throw new ForbiddenException('Đăng ký tổ chức mới chưa được mở. Vui lòng liên hệ đơn vị cung cấp dịch vụ.');
    if (dto.acceptTerms !== true) throw new BadRequestException('Bạn cần đồng ý Điều khoản sử dụng và Chính sách bảo mật để đăng ký.');
    const { org, admin } = await this.orgs.create({ name: dto.organizationName.trim(), admin: { email: dto.email, fullName: dto.fullName.trim(), password: dto.password, emailVerified: false } });
    await this.prisma.organization.update({ where: { id: org.id }, data: { termsVersion: LEGAL_VERSION, termsAcceptedAt: new Date() } });
    await this.billing.startTrial(org.id); // tổ chức tự đăng ký bắt đầu bằng gói dùng thử
    await this.audit.record({ orgId: org.id, id: admin.id, fullName: dto.fullName, ...meta }, { action: 'org.register', entityType: 'organization', entityId: org.id, summary: `Đăng ký tổ chức mới "${org.name}" (chờ xác thực email; đồng ý điều khoản ${LEGAL_VERSION})` });
    await this.sendVerification({ id: admin.id, organizationId: org.id, email: admin.email }, org.name);
    return { ok: true, message: 'Đã tạo tổ chức. Hãy mở email để xác thực địa chỉ trước khi đăng nhập.' };
  }

  private async sendVerification(user: { id: string; organizationId: string; email: string }, orgName: string) {
    const raw = await this.tokens.issue(user, 'EMAIL_VERIFY');
    await this.tokens.mail(user, 'Xác thực email tài khoản TaxFlow', [`Chào bạn, địa chỉ email này vừa được dùng để đăng ký tài khoản tại "${orgName}".`, 'Bấm vào liên kết bên dưới để xác thực email (có hiệu lực 48 giờ). Nếu không phải bạn, hãy bỏ qua email này.'], { label: 'Xác thực email', url: `${this.tokens.appUrl()}/verify-email?token=${raw}` }, `verify:${raw.slice(0, 12)}`);
  }

  async verifyEmail(token: string) {
    const user = await this.tokens.consume(token, 'EMAIL_VERIFY');
    if (!user.emailVerifiedAt) await this.prisma.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
    await this.audit.record({ orgId: user.organizationId, id: user.id, fullName: user.fullName }, { action: 'auth.email_verified', entityType: 'user', entityId: user.id, summary: 'Xác thực email' });
    return { ok: true, organizationName: user.organization.name };
  }

  /** Luôn trả kết quả giống nhau (không tiết lộ email có tồn tại hay không); việc gửi chạy nền. */
  resendVerification(email: string) {
    void (async () => {
      const rows = await this.prisma.user.findMany({ where: { email: email.trim().toLowerCase(), deletedAt: null, status: 'ACTIVE', emailVerifiedAt: null, organization: { status: 'ACTIVE', deletedAt: null } }, include: { organization: { select: { name: true } } } });
      for (const r of rows) await this.tokens.serial(`ev:${r.id}`, async () => { if ((await this.tokens.recentCount(r.id, 'EMAIL_VERIFY', 3600_000)) < 3) await this.sendVerification(r, r.organization.name); });
    })().catch((e) => this.bgLog(e));
    return { ok: true, message: 'Nếu email này cần xác thực, chúng tôi đã gửi lại liên kết.' };
  }

  /** Quên mật khẩu: luôn trả cùng một kết quả; mỗi tài khoản (mỗi tổ chức) nhận một liên kết riêng, tối đa 3 lần/giờ. */
  forgotPassword(email: string) {
    void (async () => {
      const rows = await this.prisma.user.findMany({ where: { email: email.trim().toLowerCase(), deletedAt: null, status: 'ACTIVE', userType: 'STAFF', organization: { status: 'ACTIVE', deletedAt: null } }, include: { organization: { select: { name: true } } } });
      for (const r of rows) {
        await this.tokens.serial(`pr:${r.id}`, async () => {
          if ((await this.tokens.recentCount(r.id, 'PASSWORD_RESET', 3600_000)) >= 3) return;
          const raw = await this.tokens.issue(r, 'PASSWORD_RESET');
          await this.tokens.mail(r, 'Đặt lại mật khẩu TaxFlow', [`Có yêu cầu đặt lại mật khẩu cho tài khoản của bạn tại "${r.organization.name}".`, 'Liên kết có hiệu lực 60 phút và chỉ dùng được một lần. Nếu không phải bạn yêu cầu, hãy bỏ qua email này – mật khẩu hiện tại vẫn an toàn.'], { label: 'Đặt lại mật khẩu', url: `${this.tokens.appUrl()}/reset-password?token=${raw}` }, `reset:${raw.slice(0, 12)}`);
          await this.audit.record({ orgId: r.organizationId, id: r.id, fullName: r.fullName }, { action: 'auth.password_reset_requested', entityType: 'user', entityId: r.id, summary: 'Yêu cầu đặt lại mật khẩu qua email' });
        });
      }
    })().catch((e) => this.bgLog(e));
    return { ok: true, message: 'Nếu email có tài khoản, chúng tôi đã gửi hướng dẫn đặt lại mật khẩu.' };
  }

  async resetPassword(token: string, newPassword: string, meta: { ip?: string; userAgent?: string }) {
    const user = await this.tokens.consume(token, 'PASSWORD_RESET');
    if (user.status !== 'ACTIVE' || user.organization.status !== 'ACTIVE') throw new BadRequestException('Liên kết không hợp lệ hoặc đã hết hạn. Hãy yêu cầu liên kết mới.');
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hash(newPassword, ARGON), mustChangePassword: false, passwordChangedAt: new Date(), failedLogins: 0, lockedUntil: null, ...(user.emailVerifiedAt ? {} : { emailVerifiedAt: new Date() }) } }),
      this.prisma.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } }),
      this.prisma.authToken.updateMany({ where: { userId: user.id, purpose: 'PASSWORD_RESET', usedAt: null }, data: { usedAt: new Date() } }),
    ]);
    this.ctx.invalidateUser(user.id);
    await this.audit.record({ orgId: user.organizationId, id: user.id, fullName: user.fullName, ...meta }, { action: 'auth.password_reset', entityType: 'user', entityId: user.id, summary: 'Đặt lại mật khẩu qua email (mọi phiên đăng nhập cũ bị thu hồi)' });
    return { ok: true };
  }

  async acceptInvite(token: string, password: string, fullName: string | undefined, meta: { ip?: string; userAgent?: string }) {
    const user = await this.tokens.consume(token, 'INVITE');
    if (user.status !== 'INVITED') throw new BadRequestException('Liên kết không hợp lệ hoặc đã hết hạn. Hãy yêu cầu liên kết mới.');
    await this.prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hash(password, ARGON), status: 'ACTIVE', emailVerifiedAt: new Date(), passwordChangedAt: new Date(), mustChangePassword: false, ...(fullName?.trim() ? { fullName: fullName.trim() } : {}) } });
    this.ctx.invalidateUser(user.id);
    await this.audit.record({ orgId: user.organizationId, id: user.id, fullName: fullName?.trim() || user.fullName, ...meta }, { action: 'employee.invite_accepted', entityType: 'user', entityId: user.id, summary: `${user.email} đã chấp nhận lời mời` });
    return { ok: true, organizationName: user.organization.name };
  }

  /** Đăng xuất khỏi TẤT CẢ thiết bị (kể cả phiên hiện tại). */
  async logoutAll(u: AuthUser) {
    const r = await this.prisma.session.updateMany({ where: { userId: u.id, revokedAt: null }, data: { revokedAt: new Date() } });
    this.ctx.invalidateUser(u.id);
    await this.audit.record(u, { action: 'auth.logout_all', entityType: 'user', entityId: u.id, summary: `Đăng xuất mọi thiết bị (${r.count} phiên)` });
    return { ok: true, revoked: r.count };
  }
}
