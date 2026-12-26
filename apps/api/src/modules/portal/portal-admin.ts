import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { hash } from '@node-rs/argon2';
import { Transform } from 'class-transformer';
import { IsBoolean, IsEmail, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { randomBytes } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access.service';
import { AuditService } from '../../common/audit.service';
import { AuthTokensService } from '../../common/auth-tokens.service';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { AuthUser } from '../../common/auth.types';
import { ARGON } from '../organizations/organizations.service';
import { PortalNotify } from './portal-notify';
import { PORTAL_ROLE_KEY } from './portal.common';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
class PortalInviteDto {
  @Transform(trim) @IsEmail({}, { message: 'Email không đúng định dạng.' }) @MaxLength(200) email: string;
  @Transform(trim) @IsString() @MinLength(2, { message: 'Họ tên quá ngắn.' }) @MaxLength(200) fullName: string;
}
class PortalLockDto { @IsBoolean() locked: boolean; }
class StaffMessageDto {
  @Transform(trim) @IsString() @MinLength(1, { message: 'Vui lòng nhập nội dung.' }) @MaxLength(5000) body: string;
  @IsOptional() @IsBoolean() waitClient?: boolean;
}
class ShareDto { @IsBoolean() shared: boolean; }

@Injectable()
export class PortalAdminService {
  constructor(private prisma: PrismaService, private access: AccessService, private audit: AuditService, private tokens: AuthTokensService, private notify: PortalNotify) {}

  private async role(orgId: string) {
    return this.prisma.role.upsert({ where: { organizationId_key: { organizationId: orgId, key: PORTAL_ROLE_KEY } }, update: {}, create: { organizationId: orgId, key: PORTAL_ROLE_KEY, name: 'Khách hàng (Cổng khách hàng)', description: 'Vai trò kỹ thuật cho tài khoản khách – không có quyền nội bộ.', dataScope: 'ASSIGNED', isSystem: true } });
  }
  private async account(u: AuthUser, companyId: string, id: string) {
    await this.access.requireCompany(u, companyId);
    const a = await this.prisma.user.findFirst({ where: { id, organizationId: u.orgId, userType: 'CLIENT', clientCompanyId: companyId, deletedAt: null }, include: { organization: { select: { name: true } } } });
    if (!a) throw new NotFoundException('Không tìm thấy tài khoản khách.');
    return a;
  }
  private async sendInvite(u: AuthUser, a: { id: string; organizationId: string; email: string; fullName: string }, orgName: string, companyName: string) {
    const raw = await this.tokens.issue(a, 'INVITE', u.id);
    await this.tokens.mail(a, `${orgName} mời bạn dùng Cổng khách hàng`, [`Xin chào ${a.fullName},`, `${orgName} mời bạn dùng Cổng khách hàng để gửi chứng từ, nhận phản hồi và theo dõi hồ sơ của "${companyName}".`, 'Bấm vào liên kết bên dưới để đặt mật khẩu (có hiệu lực 7 ngày, chỉ dùng một lần).'], { label: 'Kích hoạt tài khoản', url: `${this.tokens.appUrl()}/portal/accept?token=${raw}` }, `invite:${raw.slice(0, 12)}`);
    return `${this.tokens.appUrl()}/portal/accept?token=${raw}`;
  }

  async list(u: AuthUser, companyId: string) {
    await this.access.requireCompany(u, companyId);
    return this.prisma.user.findMany({ where: { organizationId: u.orgId, userType: 'CLIENT', clientCompanyId: companyId, deletedAt: null }, orderBy: { createdAt: 'asc' }, take: 100, select: { id: true, email: true, fullName: true, status: true, lastLoginAt: true, createdAt: true } });
  }

  /**
   * Mời một người của doanh nghiệp khách. Trả về liên kết kích hoạt để nhân viên tự gửi (Zalo/điện thoại…) khi hệ thống chưa cấu hình email;
   * liên kết này chỉ đặt được mật khẩu cho CHÍNH tài khoản khách vừa tạo, không cho quyền nội bộ nào.
   */
  async invite(u: AuthUser, companyId: string, dto: PortalInviteDto) {
    const company = await this.access.requireCompany(u, companyId);
    const email = dto.email.toLowerCase();
    const org = await this.prisma.organization.findUniqueOrThrow({ where: { id: u.orgId }, select: { name: true } });
    const existing = await this.prisma.user.findFirst({ where: { organizationId: u.orgId, email } });
    if (existing) {
      if (existing.userType === 'CLIENT' && existing.clientCompanyId === companyId && !existing.deletedAt && existing.status === 'INVITED') {
        const link = await this.sendInvite(u, existing, org.name, company.name);
        return { id: existing.id, resent: true, link };
      }
      throw new ConflictException(existing.userType === 'CLIENT' ? 'Email này đã là tài khoản khách (của doanh nghiệp này hoặc doanh nghiệp khác). Mỗi email chỉ gắn với một doanh nghiệp.' : 'Email này đang là tài khoản nhân viên, không dùng được cho khách.');
    }
    if ((await this.prisma.user.count({ where: { organizationId: u.orgId, userType: 'CLIENT', clientCompanyId: companyId, deletedAt: null } })) >= 20) throw new BadRequestException('Mỗi doanh nghiệp tối đa 20 tài khoản khách.');
    const role = await this.role(u.orgId);
    const a = await this.prisma.user.create({ data: { organizationId: u.orgId, email, fullName: dto.fullName, roleId: role.id, userType: 'CLIENT', clientCompanyId: companyId, status: 'INVITED', emailVerifiedAt: null, mustChangePassword: false, passwordHash: await hash(randomBytes(24).toString('base64url'), ARGON) } });
    const link = await this.sendInvite(u, a, org.name, company.name);
    await this.audit.record(u, { action: 'portal.invite', entityType: 'user', entityId: a.id, companyId, summary: `Mời ${a.fullName} (${email}) vào Cổng khách hàng của ${company.name}`, after: { email } });
    return { id: a.id, resent: false, link };
  }

  async resend(u: AuthUser, companyId: string, id: string) {
    const a = await this.account(u, companyId, id);
    if (a.status !== 'INVITED') throw new ConflictException('Tài khoản đã kích hoạt. Khách có thể dùng "Quên mật khẩu" trên Cổng khách hàng.');
    const company = await this.access.requireCompany(u, companyId);
    const link = await this.sendInvite(u, a, a.organization.name, company.name);
    await this.audit.record(u, { action: 'portal.invite_resend', entityType: 'user', entityId: id, companyId, summary: `Gửi lại lời mời Cổng khách hàng cho ${a.email}` });
    return { ok: true, link };
  }

  async lock(u: AuthUser, companyId: string, id: string, locked: boolean) {
    const a = await this.account(u, companyId, id);
    if (a.status === 'INVITED') throw new ConflictException('Lời mời chưa được chấp nhận. Hãy thu hồi thay vì khóa.');
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id }, data: { status: locked ? 'LOCKED' : 'ACTIVE', failedLogins: 0, lockedUntil: null } }),
      ...(locked ? [this.prisma.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } })] : []),
    ]);
    await this.audit.record(u, { action: locked ? 'portal.lock' : 'portal.unlock', entityType: 'user', entityId: id, companyId, summary: `${locked ? 'Khóa' : 'Mở khóa'} tài khoản khách ${a.email}` });
    return { ok: true };
  }

  /** Gỡ quyền truy cập: xóa mềm (giữ lịch sử ai đã gửi tài liệu), giải phóng email, thu hồi mọi phiên và liên kết. */
  async remove(u: AuthUser, companyId: string, id: string) {
    const a = await this.account(u, companyId, id);
    await this.prisma.$transaction([
      this.prisma.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } }),
      this.prisma.authToken.updateMany({ where: { userId: id, usedAt: null }, data: { usedAt: new Date() } }),
      this.prisma.user.update({ where: { id }, data: { deletedAt: new Date(), status: 'LOCKED', email: `deleted+${id}@deleted.invalid` } }),
    ]);
    await this.audit.record(u, { action: 'portal.remove', entityType: 'user', entityId: id, companyId, summary: `Gỡ tài khoản khách ${a.email}`, before: { email: a.email } });
    return { ok: true };
  }

  // ───────────── trao đổi trên yêu cầu ─────────────
  private async requestOrFail(u: AuthUser, id: string) {
    const ids = await this.access.companyIds(u);
    const r = await this.prisma.clientRequest.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null, ...(ids === 'ALL' ? {} : { OR: [{ companyId: { in: ids } }, { assigneeId: u.id }] }) }, include: { company: { select: { id: true, name: true } } } });
    if (!r) throw new NotFoundException('Không tìm thấy yêu cầu.');
    return r;
  }

  async thread(u: AuthUser, id: string) {
    const r = await this.requestOrFail(u, id);
    const [messages, documents, portalUsers] = await Promise.all([
      this.prisma.clientRequestMessage.findMany({ where: { organizationId: u.orgId, requestId: id }, orderBy: { createdAt: 'asc' }, take: 500, select: { id: true, authorName: true, fromClient: true, body: true, createdAt: true } }),
      u.permissions.has('document:view') ? this.access.documentWhere(u).then((w) => this.prisma.document.findMany({ where: { AND: [w, { clientRequestId: id }] }, orderBy: { createdAt: 'asc' }, take: 200, select: { id: true, name: true, status: true, createdAt: true } })) : Promise.resolve([]),
      this.prisma.user.count({ where: { organizationId: u.orgId, userType: 'CLIENT', clientCompanyId: r.companyId, status: 'ACTIVE', deletedAt: null } }),
    ]);
    return { id: r.id, code: r.code, title: r.title, content: r.content, status: r.status, requesterName: r.requesterName, deadline: r.deadline ? r.deadline.toISOString().slice(0, 10) : null, company: r.company, messages, documents, portalUsers };
  }

  async message(u: AuthUser, id: string, dto: StaffMessageDto) {
    const r = await this.requestOrFail(u, id);
    const m = await this.prisma.clientRequestMessage.create({ data: { organizationId: u.orgId, requestId: id, authorId: u.id, authorName: u.fullName, fromClient: false, body: dto.body } });
    const status = dto.waitClient ? 'WAITING_CLIENT' : r.status === 'OPEN' ? 'IN_PROGRESS' : null;
    await this.prisma.clientRequest.update({ where: { id }, data: status && !['DONE', 'CANCELLED'].includes(r.status) ? { status } : { updatedAt: new Date() } });
    await this.audit.record(u, { action: 'request.message', entityType: 'client_request', entityId: id, companyId: r.companyId, summary: `Trả lời khách hàng ở yêu cầu ${r.code}` });
    this.notify.toClients({ orgId: u.orgId, companyId: r.companyId, subject: `Phản hồi mới cho yêu cầu ${r.code}`, lines: [`Yêu cầu "${r.title}" có phản hồi mới.`, ...(dto.waitClient ? ['Đơn vị kế toán đang chờ bạn bổ sung thông tin.'] : [])], path: `/portal/requests?id=${id}`, dedupe: `msg:${m.id}` });
    return { id: m.id };
  }

  async share(u: AuthUser, id: string, shared: boolean) {
    const d = await this.access.requireDocument(u, id);
    if (shared && (d.status !== 'CONFIRMED' || !d.companyId)) throw new ConflictException('Chỉ chia sẻ được tài liệu đã xác nhận và đã gắn doanh nghiệp.');
    await this.prisma.document.update({ where: { id }, data: { clientSharedAt: shared ? new Date() : null } });
    await this.audit.record(u, { action: shared ? 'document.share' : 'document.unshare', entityType: 'document', entityId: id, companyId: d.companyId, summary: `${shared ? 'Chia sẻ cho khách hàng' : 'Ngừng chia sẻ với khách hàng'} tài liệu ${d.name}` });
    if (shared && d.companyId && !d.clientSharedAt) this.notify.toClients({ orgId: u.orgId, companyId: d.companyId, subject: 'Bạn có tài liệu mới', lines: [`Tài liệu "${d.name}" vừa được chia sẻ cho bạn.`], path: '/portal/documents', dedupe: `share:${id}:${Math.floor(Date.now() / 86_400_000)}` });
    return { ok: true };
  }
}

@ApiTags('portal-admin') @ApiBearerAuth() @Controller('companies/:companyId/portal-users')
export class PortalAccountsController {
  constructor(private svc: PortalAdminService) {}
  @Get() @RequirePerms('company:update') list(@CurrentUser() u: AuthUser, @Param('companyId', ParseUUIDPipe) c: string) { return this.svc.list(u, c); }
  @Post() @Throttle({ default: { limit: 30, ttl: 60_000 } }) @RequirePerms('company:update') invite(@CurrentUser() u: AuthUser, @Param('companyId', ParseUUIDPipe) c: string, @Body() dto: PortalInviteDto) { return this.svc.invite(u, c, dto); }
  @Post(':id/resend') @Throttle({ default: { limit: 30, ttl: 60_000 } }) @RequirePerms('company:update') resend(@CurrentUser() u: AuthUser, @Param('companyId', ParseUUIDPipe) c: string, @Param('id', ParseUUIDPipe) id: string) { return this.svc.resend(u, c, id); }
  @Put(':id/lock') @RequirePerms('company:update') lock(@CurrentUser() u: AuthUser, @Param('companyId', ParseUUIDPipe) c: string, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PortalLockDto) { return this.svc.lock(u, c, id, dto.locked); }
  @Delete(':id') @RequirePerms('company:update') remove(@CurrentUser() u: AuthUser, @Param('companyId', ParseUUIDPipe) c: string, @Param('id', ParseUUIDPipe) id: string) { return this.svc.remove(u, c, id); }
}

@ApiTags('portal-admin') @ApiBearerAuth() @Controller()
export class PortalStaffController {
  constructor(private svc: PortalAdminService) {}
  @Get('client-requests/:id') @RequirePerms('request:view') thread(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.thread(u, id); }
  @Post('client-requests/:id/messages') @Throttle({ default: { limit: 60, ttl: 60_000 } }) @RequirePerms('request:manage') message(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StaffMessageDto) { return this.svc.message(u, id, dto); }
  @Put('documents/:id/share') @RequirePerms('document:confirm') share(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ShareDto) { return this.svc.share(u, id, dto.shared); }
}
