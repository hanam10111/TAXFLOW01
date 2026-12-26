import { BadRequestException, Body, CanActivate, ConflictException, Controller, ExecutionContext, ForbiddenException, Get, HttpCode, HttpException, HttpStatus, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import { hash, verify } from '@node-rs/argon2';
import { createHmac, randomBytes } from 'crypto';
import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';
import * as QRCode from 'qrcode';
import type { Request } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import { UserContextService } from '../../common/user-context.service';
import { AuthTokensService } from '../../common/auth-tokens.service';
import { Public } from '../../common/decorators';
import { newSecret, openSecret, otpauthUri, sealSecret, verifyTotp } from '../../common/totp';
import { ARGON, OrganizationsService } from '../organizations/organizations.service';
import { PASSWORD_MSG, PASSWORD_RULE } from '../auth/auth.dto';

/**
 * QUẢN TRỊ NỀN TẢNG (V5): danh tính RIÊNG (bảng platform_admins), token RIÊNG (khóa ký khác, aud=platform) —
 * token này không dùng được ở API của tổ chức và ngược lại.
 * Nguyên tắc: Platform Admin chỉ quản lý VÒNG ĐỜI tổ chức (tạo, tạm ngưng, mở lại, số lượng tổng) và KHÔNG có bất kỳ
 * API nào đọc dữ liệu nghiệp vụ (doanh nghiệp, công việc, tài liệu…) của tổ chức. Truy cập hỗ trợ dữ liệu khách hàng
 * (có lý do, thời hạn, chủ tổ chức đồng ý, audit) là hạng mục riêng – chưa làm, nên hiện không có đường nào để đọc.
 */
const MAX_FAILS = 5; const LOCK_MIN = 15;
const platformSecret = () => createHmac('sha256', process.env.JWT_SECRET ?? '').update('taxflow-platform-admin-v1').digest('hex');
const TTL = () => Number(process.env.PLATFORM_TOKEN_TTL ?? 4 * 3600);
type PAdmin = { id: string; email: string; fullName: string; totpEnabled: boolean };

@Injectable()
export class PlatformGuard implements CanActivate {
  constructor(private jwt: JwtService, private prisma: PrismaService) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    const h: string | undefined = req.headers.authorization;
    if (!h?.startsWith('Bearer ')) throw new UnauthorizedException('Vui lòng đăng nhập quản trị nền tảng.');
    let p: { sub: string; ver: number; aud: string };
    try { p = await this.jwt.verifyAsync(h.slice(7), { secret: platformSecret() }); } catch { throw new UnauthorizedException('Phiên quản trị nền tảng đã hết hạn.'); }
    if (p.aud !== 'platform') throw new UnauthorizedException('Phiên quản trị nền tảng không hợp lệ.');
    const a = await this.prisma.platformAdmin.findUnique({ where: { id: p.sub } });
    if (!a || a.status !== 'ACTIVE' || a.tokenVersion !== p.ver || (a.lockedUntil && a.lockedUntil > new Date())) throw new UnauthorizedException('Phiên quản trị nền tảng không còn hiệu lực.');
    const admin: PAdmin = { id: a.id, email: a.email, fullName: a.fullName, totpEnabled: !!a.totpEnabledAt };
    req.platformAdmin = admin;
    // Production: bắt buộc bật 2FA trước khi dùng bất kỳ chức năng quản trị nào (trừ chính việc cài đặt 2FA).
    const path = String(req.path ?? req.url ?? '');
    if (process.env.NODE_ENV === 'production' && !admin.totpEnabled && !/\/platform-admin\/(me|auth\/(2fa|logout-all))/.test(path)) throw new ForbiddenException({ message: 'Hãy bật xác thực 2 bước cho tài khoản quản trị nền tảng trước.', code: 'PLATFORM_2FA_REQUIRED' });
    return true;
  }
}

class LoginDto { @IsEmail() email: string; @IsString() @MaxLength(128) password: string; @IsOptional() @IsString() @MaxLength(20) otp?: string; }
class CodeDto { @IsString() @MaxLength(20) code: string; }
class CreateOrgDto {
  @IsString() @MinLength(2) @MaxLength(200) name: string;
  @IsEmail() ownerEmail: string;
  @IsString() @MinLength(2) @MaxLength(200) ownerFullName: string;
}
class SuspendDto { @IsString() @MinLength(5, { message: 'Hãy ghi lý do tạm ngưng (tối thiểu 5 ký tự).' }) @MaxLength(500) reason: string; }
class OrgQuery {
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsIn(['ACTIVE', 'SUSPENDED']) status?: 'ACTIVE' | 'SUSPENDED';
  @IsOptional() @Transform(({ value }) => Number(value)) @IsInt() @Min(1) page?: number;
  @IsOptional() @Transform(({ value }) => Number(value)) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
export { PASSWORD_RULE, PASSWORD_MSG };

@Injectable()
export class PlatformAdminService {
  constructor(private prisma: PrismaService, private jwt: JwtService, private orgs: OrganizationsService, private tokens: AuthTokensService, private ctx: UserContextService) {}

  async log(a: { id?: string; email?: string }, action: string, summary: string, target?: { type: string; id: string }, meta?: object, ip?: string) {
    await this.prisma.platformAuditLog.create({ data: { adminId: a.id, adminEmail: a.email, action, targetType: target?.type, targetId: target?.id, summary, meta: meta as Prisma.InputJsonValue | undefined, ip } });
  }

  async login(dto: { email: string; password: string; otp?: string }, ip?: string) {
    const email = dto.email.trim().toLowerCase();
    const a = await this.prisma.platformAdmin.findUnique({ where: { email } });
    const bad = () => new UnauthorizedException('Email hoặc mật khẩu không đúng.');
    if (!a) { await verify(await hash('dummy-password-1', ARGON), dto.password).catch(() => false); throw bad(); }
    if (a.lockedUntil && a.lockedUntil > new Date()) throw new HttpException('Tài khoản tạm khóa do đăng nhập sai nhiều lần.', HttpStatus.LOCKED);
    const fail = async (why: string) => {
      const fails = a.failedLogins + 1;
      await this.prisma.platformAdmin.update({ where: { id: a.id }, data: fails >= MAX_FAILS ? { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MIN * 60000) } : { failedLogins: fails } });
      await this.log(a, 'platform.login_failed', why, { type: 'platform_admin', id: a.id }, undefined, ip);
    };
    if (!(await verify(a.passwordHash, dto.password).catch(() => false))) { await fail('Sai mật khẩu'); throw bad(); }
    if (a.status !== 'ACTIVE') throw new ForbiddenException('Tài khoản đã bị khóa.');
    if (a.totpEnabledAt && a.totpSecret) {
      if (!dto.otp?.trim()) throw new UnauthorizedException({ message: 'Cần mã xác thực 2 bước.', code: 'TOTP_REQUIRED' });
      const step = verifyTotp(openSecret(a.totpSecret), dto.otp);
      const ok = step !== null && (a.totpLastStep === null || step > a.totpLastStep) && (await this.prisma.platformAdmin.updateMany({ where: { id: a.id, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] }, data: { totpLastStep: step } })).count === 1;
      if (!ok) { await fail('Sai mã 2 bước'); throw new UnauthorizedException({ message: 'Mã xác thực 2 bước không đúng hoặc đã dùng.', code: 'TOTP_INVALID' }); }
    }
    await this.prisma.platformAdmin.update({ where: { id: a.id }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
    await this.log(a, 'platform.login', 'Đăng nhập quản trị nền tảng', { type: 'platform_admin', id: a.id }, undefined, ip);
    const accessToken = await this.jwt.signAsync({ sub: a.id, ver: a.tokenVersion, aud: 'platform' }, { secret: platformSecret(), expiresIn: TTL() });
    return { accessToken, expiresIn: TTL(), twoFactorEnabled: !!a.totpEnabledAt };
  }

  async logoutAll(a: PAdmin, ip?: string) { await this.prisma.platformAdmin.update({ where: { id: a.id }, data: { tokenVersion: { increment: 1 } } }); await this.log(a, 'platform.logout_all', 'Đăng xuất mọi thiết bị', { type: 'platform_admin', id: a.id }, undefined, ip); return { ok: true }; }

  async twoFactorSetup(a: PAdmin) {
    const cur = await this.prisma.platformAdmin.findUniqueOrThrow({ where: { id: a.id } });
    if (cur.totpEnabledAt) throw new BadRequestException('Xác thực 2 bước đã được bật.');
    const secret = newSecret();
    await this.prisma.platformAdmin.update({ where: { id: a.id }, data: { totpSecret: sealSecret(secret) } });
    const uri = otpauthUri(secret, cur.email, 'TaxFlow Platform');
    return { secret, uri, qr: await QRCode.toDataURL(uri, { margin: 1, width: 220 }) };
  }
  async twoFactorEnable(a: PAdmin, code: string, ip?: string) {
    const cur = await this.prisma.platformAdmin.findUniqueOrThrow({ where: { id: a.id } });
    if (cur.totpEnabledAt || !cur.totpSecret) throw new BadRequestException('Hãy bắt đầu cài đặt 2 bước trước.');
    const step = verifyTotp(openSecret(cur.totpSecret), code);
    if (step === null) throw new BadRequestException('Mã không đúng.');
    await this.prisma.platformAdmin.update({ where: { id: a.id }, data: { totpEnabledAt: new Date(), totpLastStep: step } });
    await this.log(a, 'platform.2fa_enable', 'Bật xác thực 2 bước', { type: 'platform_admin', id: a.id }, undefined, ip);
    return { ok: true };
  }

  /** Chỉ SIÊU DỮ LIỆU: tên, trạng thái, ngày tạo và SỐ LƯỢNG tổng – không có nội dung nghiệp vụ. */
  async listOrgs(q: OrgQuery) {
    const where: Prisma.OrganizationWhereInput = { deletedAt: null, ...(q.status ? { status: q.status } : {}), ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { slug: { contains: q.q, mode: 'insensitive' } }] } : {}) };
    const page = q.page ?? 1; const ps = q.pageSize ?? 25;
    const [rows, total] = await Promise.all([this.prisma.organization.findMany({ where, orderBy: { createdAt: 'desc' }, take: ps, skip: (page - 1) * ps, select: { id: true, name: true, slug: true, status: true, suspendedAt: true, suspendedReason: true, createdAt: true } }), this.prisma.organization.count({ where })]);
    const ids = rows.map((r) => r.id);
    const [users, companies] = ids.length ? await Promise.all([
      this.prisma.user.groupBy({ by: ['organizationId'], where: { organizationId: { in: ids }, deletedAt: null, userType: 'STAFF', status: 'ACTIVE' }, _count: { _all: true } }),
      this.prisma.company.groupBy({ by: ['organizationId'], where: { organizationId: { in: ids }, deletedAt: null }, _count: { _all: true } }),
    ]) : [[], []];
    const um = new Map(users.map((x) => [x.organizationId, x._count._all])); const cm = new Map(companies.map((x) => [x.organizationId, x._count._all]));
    return { items: rows.map((r) => ({ ...r, activeUsers: um.get(r.id) ?? 0, companies: cm.get(r.id) ?? 0 })), total, page, pageSize: ps };
  }

  async createOrg(a: PAdmin, dto: CreateOrgDto, ip?: string) {
    const { org, admin } = await this.orgs.create({ name: dto.name.trim(), admin: { email: dto.ownerEmail, fullName: dto.ownerFullName.trim(), password: randomBytes(24).toString('base64url'), emailVerified: false, status: 'INVITED' } });
    const owner = { id: admin.id, organizationId: org.id, email: admin.email };
    const raw = await this.tokens.issue(owner, 'INVITE');
    await this.tokens.mail(owner, `Tổ chức "${org.name}" đã được tạo trên TaxFlow`, [`Xin chào ${dto.ownerFullName.trim()},`, `Tổ chức "${org.name}" đã được tạo và bạn là chủ tổ chức.`, 'Bấm vào liên kết bên dưới để đặt mật khẩu và bắt đầu (liên kết có hiệu lực 7 ngày, chỉ dùng một lần).'], { label: 'Đặt mật khẩu và bắt đầu', url: `${this.tokens.appUrl()}/accept-invite?token=${raw}` }, `invite:${raw.slice(0, 12)}`);
    await this.log(a, 'platform.org_create', `Tạo tổ chức "${org.name}" (chủ: ${admin.email})`, { type: 'organization', id: org.id }, undefined, ip);
    return { id: org.id, name: org.name, slug: org.slug, ownerEmail: admin.email };
  }

  async suspend(a: PAdmin, id: string, reason: string, ip?: string) {
    const org = await this.prisma.organization.findFirst({ where: { id, deletedAt: null } });
    if (!org) throw new NotFoundException('Không tìm thấy tổ chức.');
    if (org.status === 'SUSPENDED') throw new ConflictException('Tổ chức đã bị tạm ngưng.');
    await this.prisma.organization.update({ where: { id }, data: { status: 'SUSPENDED', suspendedAt: new Date(), suspendedReason: reason } });
    this.ctx.invalidateAll();
    await this.log(a, 'platform.org_suspend', `Tạm ngưng "${org.name}": ${reason}`, { type: 'organization', id }, { reason }, ip);
    return { ok: true };
  }
  async activate(a: PAdmin, id: string, ip?: string) {
    const org = await this.prisma.organization.findFirst({ where: { id, deletedAt: null } });
    if (!org) throw new NotFoundException('Không tìm thấy tổ chức.');
    if (org.status === 'ACTIVE') throw new ConflictException('Tổ chức đang hoạt động.');
    await this.prisma.organization.update({ where: { id }, data: { status: 'ACTIVE', suspendedAt: null, suspendedReason: null } });
    this.ctx.invalidateAll();
    await this.log(a, 'platform.org_activate', `Mở lại "${org.name}"`, { type: 'organization', id }, undefined, ip);
    return { ok: true };
  }
  audit(take = 100) { return this.prisma.platformAuditLog.findMany({ orderBy: { createdAt: 'desc' }, take: Math.min(take, 500) }); }
}

const adminOf = (req: Request) => (req as any).platformAdmin as PAdmin;

@ApiTags('platform-admin') @Public() @Controller('platform-admin')
export class PlatformAdminController {
  constructor(private svc: PlatformAdminService) {}
  @Throttle({ default: { limit: 8, ttl: 60_000 } }) @HttpCode(200) @Post('auth/login') login(@Body() dto: LoginDto, @Req() req: Request) { return this.svc.login(dto, req.ip); }
  @UseGuards(PlatformGuard) @HttpCode(200) @Post('auth/logout-all') logoutAll(@Req() req: Request) { return this.svc.logoutAll(adminOf(req), req.ip); }
  @UseGuards(PlatformGuard) @HttpCode(200) @Post('auth/2fa/setup') setup2fa(@Req() req: Request) { return this.svc.twoFactorSetup(adminOf(req)); }
  @UseGuards(PlatformGuard) @Throttle({ default: { limit: 10, ttl: 60_000 } }) @HttpCode(200) @Post('auth/2fa/enable') enable2fa(@Req() req: Request, @Body() dto: CodeDto) { return this.svc.twoFactorEnable(adminOf(req), dto.code, req.ip); }
  @UseGuards(PlatformGuard) @Get('me') me(@Req() req: Request) { return { ...adminOf(req), twoFactorRequired: process.env.NODE_ENV === 'production' }; }
  @UseGuards(PlatformGuard) @Get('organizations') orgs(@Query() q: OrgQuery) { return this.svc.listOrgs(q); }
  @UseGuards(PlatformGuard) @Throttle({ default: { limit: 20, ttl: 60_000 } }) @Post('organizations') create(@Req() req: Request, @Body() dto: CreateOrgDto) { return this.svc.createOrg(adminOf(req), dto, req.ip); }
  @UseGuards(PlatformGuard) @HttpCode(200) @Post('organizations/:id/suspend') suspend(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SuspendDto) { return this.svc.suspend(adminOf(req), id, dto.reason, req.ip); }
  @UseGuards(PlatformGuard) @HttpCode(200) @Post('organizations/:id/activate') activate(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string) { return this.svc.activate(adminOf(req), id, req.ip); }
  @UseGuards(PlatformGuard) @Get('audit-logs') audit() { return this.svc.audit(); }
}

@Module({ controllers: [PlatformAdminController], providers: [PlatformAdminService, PlatformGuard, OrganizationsService] })
export class PlatformAdminModule {}
