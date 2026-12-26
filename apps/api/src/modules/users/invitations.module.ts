import { PORTAL_ROLE_KEY } from '../portal/portal.common';
import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { hash } from '@node-rs/argon2';
import { randomBytes } from 'crypto';
import { IsEmail, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { BillingService } from '../../common/billing.service';
import { AuthTokensService } from '../../common/auth-tokens.service';
import { AuthUser } from '../../common/auth.types';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { ARGON } from '../organizations/organizations.service';

class InviteDto {
  @IsEmail({}, { message: 'Email không đúng định dạng.' }) email: string;
  @IsString() @MinLength(2) @MaxLength(200) fullName: string;
  @IsUUID() roleId: string;
  @IsOptional() @IsString() @MaxLength(100) position?: string;
  @IsOptional() @IsUUID() departmentId?: string;
}

/** Mời nhân viên qua email: tài khoản ở trạng thái INVITED (chưa đăng nhập được) cho tới khi người được mời đặt mật khẩu bằng liên kết một lần. */
@Injectable()
export class InvitationsService {
  constructor(private prisma: PrismaService, private audit: AuditService, private tokens: AuthTokensService, private billing: BillingService) {}

  private async invitedOrFail(u: AuthUser, id: string) {
    const user = await this.prisma.user.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null, status: 'INVITED', userType: 'STAFF' }, include: { organization: { select: { name: true } }, role: { select: { name: true } } } });
    if (!user) throw new NotFoundException('Không tìm thấy lời mời đang chờ.');
    return user;
  }

  private async send(u: AuthUser, user: { id: string; organizationId: string; email: string; fullName: string; organization: { name: string } }) {
    const raw = await this.tokens.issue(user, 'INVITE', u.id);
    await this.tokens.mail(user, `${u.fullName} mời bạn tham gia ${user.organization.name} trên TaxFlow`, [`Xin chào ${user.fullName},`, `${u.fullName} đã mời bạn tham gia "${user.organization.name}" trên TaxFlow.`, 'Bấm vào liên kết bên dưới để đặt mật khẩu và bắt đầu (liên kết có hiệu lực 7 ngày, chỉ dùng một lần).'], { label: 'Chấp nhận lời mời', url: `${this.tokens.appUrl()}/accept-invite?token=${raw}` }, `invite:${raw.slice(0, 12)}`);
  }

  async list(u: AuthUser) {
    const rows = await this.prisma.user.findMany({ where: { organizationId: u.orgId, deletedAt: null, status: 'INVITED', userType: 'STAFF' }, select: { id: true, email: true, fullName: true, position: true, createdAt: true, role: { select: { id: true, name: true } } }, orderBy: { createdAt: 'desc' }, take: 500 });
    const toks = rows.length ? await this.prisma.authToken.findMany({ where: { userId: { in: rows.map((r) => r.id) }, purpose: 'INVITE', usedAt: null }, select: { userId: true, expiresAt: true } }) : [];
    const exp = new Map(toks.map((t) => [t.userId, t.expiresAt]));
    return rows.map((r) => { const e = exp.get(r.id) ?? null; return { ...r, expiresAt: e, expired: !e || e < new Date() }; });
  }

  async create(u: AuthUser, dto: InviteDto) {
    const email = dto.email.trim().toLowerCase();
    const role = await this.prisma.role.findFirst({ where: { id: dto.roleId, organizationId: u.orgId } });
    if (!role || role.key === PORTAL_ROLE_KEY) throw new BadRequestException('Vai trò không hợp lệ.');
    if (role.key === 'SUPER_ADMIN' && u.roleKey !== 'SUPER_ADMIN') throw new ForbiddenException('Chỉ Super Admin được mời người vào vai trò Super Admin.');
    const existing = await this.prisma.user.findFirst({ where: { organizationId: u.orgId, email, deletedAt: null } });
    if (existing) {
      if (existing.status !== 'INVITED' || existing.userType !== 'STAFF') throw new ConflictException('Email này đã có tài khoản trong tổ chức.');
      const inv = await this.invitedOrFail(u, existing.id); await this.send(u, inv); return { id: existing.id, resent: true };
    }
    if (dto.departmentId && !(await this.prisma.department.findFirst({ where: { id: dto.departmentId, organizationId: u.orgId, deletedAt: null } }))) throw new BadRequestException('Phòng ban không hợp lệ.');
    await this.billing.assertCanAdd(u.orgId, 'users');
    const user = await this.prisma.user.create({
      data: { organizationId: u.orgId, email, fullName: dto.fullName.trim(), roleId: dto.roleId, position: dto.position, departmentId: dto.departmentId, status: 'INVITED', emailVerifiedAt: null, passwordHash: await hash(randomBytes(24).toString('base64url'), ARGON), mustChangePassword: false },
      include: { organization: { select: { name: true } } },
    });
    await this.send(u, user);
    await this.audit.record(u, { action: 'employee.invite', entityType: 'user', entityId: user.id, summary: `Mời ${user.fullName} (${user.email}) vào vai trò ${role.name}`, after: { email, roleId: role.id } });
    return { id: user.id, resent: false };
  }

  async resend(u: AuthUser, id: string) {
    const user = await this.invitedOrFail(u, id); await this.send(u, user);
    await this.audit.record(u, { action: 'employee.invite_resend', entityType: 'user', entityId: id, summary: `Gửi lại lời mời cho ${user.email}` });
    return { ok: true };
  }

  async revoke(u: AuthUser, id: string) {
    const user = await this.invitedOrFail(u, id);
    await this.prisma.$transaction([
      this.prisma.authToken.updateMany({ where: { userId: id, usedAt: null }, data: { usedAt: new Date() } }),
      this.prisma.user.update({ where: { id }, data: { deletedAt: new Date(), status: 'LOCKED', email: `deleted+${id}@deleted.invalid` } }),
    ]);
    await this.audit.record(u, { action: 'employee.invite_revoke', entityType: 'user', entityId: id, summary: `Thu hồi lời mời ${user.email}`, before: { email: user.email } });
    return { ok: true };
  }
}

@ApiTags('invitations') @ApiBearerAuth() @Controller('invitations')
export class InvitationsController {
  constructor(private svc: InvitationsService) {}
  @Get() @RequirePerms('employee:create') list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }
  @Post() @Throttle({ default: { limit: 30, ttl: 60_000 } }) @RequirePerms('employee:create') create(@CurrentUser() u: AuthUser, @Body() dto: InviteDto) { return this.svc.create(u, dto); }
  @Post(':id/resend') @Throttle({ default: { limit: 30, ttl: 60_000 } }) @RequirePerms('employee:create') resend(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.resend(u, id); }
  @Delete(':id') @RequirePerms('employee:create') revoke(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.revoke(u, id); }
}

@Module({ controllers: [InvitationsController], providers: [InvitationsService] })
export class InvitationsModule {}
