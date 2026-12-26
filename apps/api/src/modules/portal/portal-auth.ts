import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, HttpException, HttpStatus, Injectable, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtService } from '@nestjs/jwt';
import { hash, verify } from '@node-rs/argon2';
import { createHash, randomBytes, randomUUID } from 'crypto';
import type { Request, Response } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { AuthTokensService } from '../../common/auth-tokens.service';
import { Public } from '../../common/decorators';
import { ARGON } from '../organizations/organizations.service';
import { ChangePasswordDto, EmailOnlyDto, LoginDto } from '../auth/auth.dto';
import { checkOrigin } from '../auth/auth.controller';
import { CurrentClient, PortalGuard, portalSecret, PortalUser } from './portal.common';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const MAX_FAILS = 5; const LOCK_MIN = 15;
type Meta = { ip?: string; userAgent?: string };
const COOKIE = 'prt';
const PATH = '/api/portal/auth';
const cookieOpts = (maxAge: number) => ({ httpOnly: true, sameSite: 'strict' as const, secure: process.env.NODE_ENV === 'production' && !(process.env.APP_URL ?? '').startsWith('http://'), path: PATH, maxAge });
const meta = (req: Request) => ({ ip: req.ip, userAgent: req.headers['user-agent'] });

@Injectable()
export class PortalAuthService {
  constructor(private prisma: PrismaService, private jwt: JwtService, private audit: AuditService, private tokens: AuthTokensService) {}
  private dummyHash?: string;
  private days = () => Number(process.env.JWT_REFRESH_DAYS ?? 7);

  private async issue(userId: string, orgId: string, m: Meta, familyId: string = randomUUID()) {
    const refresh = randomBytes(48).toString('base64url');
    const session = await this.prisma.session.create({ data: { userId, familyId, tokenHash: sha(refresh), ip: m.ip, userAgent: m.userAgent?.slice(0, 300), expiresAt: new Date(Date.now() + this.days() * 86_400_000) } });
    const accessToken = await this.jwt.signAsync({ sub: userId, org: orgId, sid: session.id, aud: 'portal' }, { secret: portalSecret(), expiresIn: Number(process.env.JWT_ACCESS_TTL ?? 900) });
    return { accessToken, refresh, maxAge: this.days() * 86_400_000 };
  }

  async login(email: string, password: string, m: Meta, organizationId?: string) {
    const rows = await this.prisma.user.findMany({ where: { email: email.trim().toLowerCase(), userType: 'CLIENT', deletedAt: null, ...(organizationId ? { organizationId } : {}) }, include: { organization: { select: { id: true, name: true, status: true, deletedAt: true } } }, orderBy: { createdAt: 'asc' } });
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
        await this.prisma.user.update({ where: { id: r.id }, data: fails >= MAX_FAILS ? { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MIN * 60_000) } : { failedLogins: fails } });
        await this.audit.record({ orgId: r.organizationId, id: r.id, fullName: r.fullName, ...m }, { action: 'portal.login_failed', entityType: 'user', entityId: r.id, summary: `Khách hàng đăng nhập sai mật khẩu (${fails}/${MAX_FAILS})` });
      }
      throw bad();
    }
    const active = matched.filter((r) => r.organization.status === 'ACTIVE' && !r.organization.deletedAt);
    if (!active.length) throw new ForbiddenException('Dịch vụ của đơn vị kế toán đang tạm ngưng. Vui lòng liên hệ trực tiếp.');
    if (active.length > 1) return { needsOrganization: true as const, organizations: active.map((r) => ({ id: r.organization.id, name: r.organization.name })) };
    const user = active[0];
    if (user.status === 'INVITED') throw new ForbiddenException('Lời mời chưa được chấp nhận. Hãy dùng liên kết trong email mời để đặt mật khẩu.');
    if (user.status !== 'ACTIVE' || !user.clientCompanyId || !(await this.prisma.company.count({ where: { id: user.clientCompanyId, organizationId: user.organizationId, deletedAt: null } }))) throw new ForbiddenException('Tài khoản đã bị khóa. Vui lòng liên hệ đơn vị kế toán.');
    await this.prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
    await this.audit.record({ orgId: user.organizationId, id: user.id, fullName: user.fullName, ...m }, { action: 'portal.login', entityType: 'user', entityId: user.id, summary: 'Khách hàng đăng nhập Cổng khách hàng' });
    return this.issue(user.id, user.organizationId, m);
  }

  async refresh(token: string | undefined, m: Meta) {
    const expired = () => new UnauthorizedException('Phiên đăng nhập đã hết hạn.');
    if (!token) throw expired();
    const s = await this.prisma.session.findUnique({ where: { tokenHash: sha(token) }, include: { user: { include: { organization: { select: { status: true, deletedAt: true } } } } } });
    if (!s || s.user.userType !== 'CLIENT') throw expired();
    if (s.revokedAt) {
      await this.prisma.session.updateMany({ where: { familyId: s.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
      throw new UnauthorizedException('Phiên đăng nhập không còn hiệu lực.');
    }
    if (s.expiresAt < new Date() || s.user.deletedAt || s.user.status !== 'ACTIVE' || s.user.organization.status !== 'ACTIVE' || s.user.organization.deletedAt) throw expired();
    await this.prisma.session.update({ where: { id: s.id }, data: { revokedAt: new Date() } });
    return this.issue(s.userId, s.user.organizationId, m, s.familyId);
  }

  async logout(token: string | undefined) {
    if (!token) return;
    const s = await this.prisma.session.findUnique({ where: { tokenHash: sha(token) }, include: { user: { select: { userType: true } } } });
    if (s?.user.userType === 'CLIENT') await this.prisma.session.updateMany({ where: { familyId: s.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  /** Luôn trả cùng một kết quả (không tiết lộ email có tồn tại hay không); việc gửi chạy nền. */
  forgotPassword(email: string) {
    void (async () => {
      const rows = await this.prisma.user.findMany({ where: { email: email.trim().toLowerCase(), userType: 'CLIENT', deletedAt: null, status: 'ACTIVE', organization: { status: 'ACTIVE', deletedAt: null } }, include: { organization: { select: { name: true } } } });
      for (const r of rows) {
        await this.tokens.serial(`pr:${r.id}`, async () => {
          if ((await this.tokens.recentCount(r.id, 'PASSWORD_RESET', 3600_000)) >= 3) return;
          const raw = await this.tokens.issue(r, 'PASSWORD_RESET');
          await this.tokens.mail(r, `Đặt lại mật khẩu Cổng khách hàng – ${r.organization.name}`, ['Có yêu cầu đặt lại mật khẩu cho tài khoản Cổng khách hàng của bạn.', 'Liên kết có hiệu lực 60 phút và chỉ dùng được một lần. Nếu không phải bạn yêu cầu, hãy bỏ qua email này.'], { label: 'Đặt lại mật khẩu', url: `${this.tokens.appUrl()}/portal/reset?token=${raw}` }, `preset:${raw.slice(0, 12)}`);
        });
      }
    })().catch((e) => console.error('[portal] gửi email đặt lại mật khẩu thất bại:', e instanceof Error ? e.message : e));
    return { ok: true, message: 'Nếu email có tài khoản, chúng tôi đã gửi hướng dẫn đặt lại mật khẩu.' };
  }

  async changePassword(c: PortalUser, current: string, next: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: c.id } });
    if (!(await verify(user.passwordHash, current).catch(() => false))) throw new BadRequestException('Mật khẩu hiện tại không đúng.');
    if (current === next) throw new BadRequestException('Mật khẩu mới phải khác mật khẩu cũ.');
    await this.prisma.user.update({ where: { id: c.id }, data: { passwordHash: await hash(next, ARGON), passwordChangedAt: new Date() } });
    await this.prisma.session.updateMany({ where: { userId: c.id, revokedAt: null, id: { not: c.sessionId } }, data: { revokedAt: new Date() } });
    await this.audit.record(c, { action: 'portal.change_password', entityType: 'user', entityId: c.id, companyId: c.companyId, summary: 'Khách hàng đổi mật khẩu' });
    return { ok: true };
  }
}

@ApiTags('portal')
@Public()
@Controller('portal/auth')
export class PortalAuthController {
  constructor(private svc: PortalAuthService) {}

  @Throttle({ default: { limit: 10, ttl: 60_000 } }) @HttpCode(200) @Post('login')
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    checkOrigin(req);
    const t = await this.svc.login(dto.email, dto.password, meta(req), dto.organizationId);
    if ('needsOrganization' in t) return t;
    res.cookie(COOKIE, t.refresh, cookieOpts(t.maxAge));
    return { accessToken: t.accessToken };
  }

  @HttpCode(200) @Post('refresh')
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    checkOrigin(req);
    try {
      const t = await this.svc.refresh(req.cookies?.[COOKIE], meta(req));
      res.cookie(COOKIE, t.refresh, cookieOpts(t.maxAge));
      return { accessToken: t.accessToken };
    } catch (e) { res.clearCookie(COOKIE, { path: PATH }); throw e; }
  }

  @HttpCode(200) @Post('logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    checkOrigin(req);
    await this.svc.logout(req.cookies?.[COOKIE]);
    res.clearCookie(COOKIE, { path: PATH });
    return { ok: true };
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } }) @HttpCode(200) @Post('forgot-password') forgot(@Body() dto: EmailOnlyDto) { return this.svc.forgotPassword(dto.email); }

  @UseGuards(PortalGuard) @Get('me')
  me(@CurrentClient() c: PortalUser) { return { id: c.id, email: c.email, fullName: c.fullName, organizationName: c.orgName, company: { id: c.companyId, name: c.companyName, taxCode: c.companyTaxCode } }; }

  @UseGuards(PortalGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } }) @HttpCode(200) @Post('change-password')
  change(@CurrentClient() c: PortalUser, @Body() dto: ChangePasswordDto) { return this.svc.changePassword(c, dto.currentPassword, dto.newPassword); }
}
