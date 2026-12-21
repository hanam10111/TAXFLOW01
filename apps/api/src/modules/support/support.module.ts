import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { Prisma } from '@prisma/client';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { AuthUser } from '../../common/auth.types';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { CounterService } from '../../common/counter.service';
import { AccessService } from '../../common/access.service';
import { NotificationsService } from '../../common/notifications.service';
import { PageQuery, pageOf, paging } from '../../common/pagination';

export const TICKET_STATUS = ['OPEN', 'PENDING', 'RESOLVED', 'CLOSED'] as const;
export const TICKET_PRIORITY = ['LOW', 'NORMAL', 'HIGH', 'URGENT'] as const;
export const TICKET_CATEGORY = ['QUESTION', 'ERROR', 'FEATURE', 'BILLING', 'OTHER'] as const;

class TicketQuery extends PageQuery {
  @IsOptional() @IsIn(TICKET_STATUS as unknown as string[]) status?: string;
  @IsOptional() @IsIn(TICKET_CATEGORY as unknown as string[]) category?: string;
  @IsOptional() @IsString() mine?: string;
}
class CreateTicketDto {
  @IsString() @MinLength(3, { message: 'Tiêu đề tối thiểu 3 ký tự.' }) @MaxLength(200) subject: string;
  @IsString() @MinLength(5, { message: 'Hãy mô tả vấn đề (tối thiểu 5 ký tự).' }) @MaxLength(10000) description: string;
  @IsOptional() @IsIn(TICKET_CATEGORY as unknown as string[]) category?: string;
  @IsOptional() @IsIn(TICKET_PRIORITY as unknown as string[]) priority?: string;
  @IsOptional() @IsUUID() companyId?: string;
}
class UpdateTicketDto {
  @IsOptional() @IsIn(TICKET_STATUS as unknown as string[]) status?: string;
  @IsOptional() @IsIn(TICKET_PRIORITY as unknown as string[]) priority?: string;
  @IsOptional() @IsIn(TICKET_CATEGORY as unknown as string[]) category?: string;
  @IsOptional() @IsString() assigneeId?: string | null;
}
class CommentDto {
  @IsString() @MinLength(1) @MaxLength(5000) body: string;
  @IsOptional() @IsBoolean() internal?: boolean;
}
class KbQuery extends PageQuery { @IsOptional() @IsString() category?: string; @IsOptional() @IsString() all?: string }
class KbDto {
  @IsString() @MinLength(3) @MaxLength(200) title: string;
  @IsOptional() @IsString() @MaxLength(80) category?: string;
  @IsString() @MinLength(1) @MaxLength(50000) body: string;
  @IsOptional() @IsBoolean() published?: boolean;
}
class KbUpdateDto {
  @IsOptional() @IsString() @MinLength(3) @MaxLength(200) title?: string;
  @IsOptional() @IsString() @MaxLength(80) category?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(50000) body?: string;
  @IsOptional() @IsBoolean() published?: boolean;
}

@Injectable()
export class SupportService {
  constructor(private prisma: PrismaService, private audit: AuditService, private counter: CounterService, private access: AccessService, private notif: NotificationsService) {}

  private canManage = (u: AuthUser) => u.permissions.has('support:manage');

  private async managers(orgId: string) {
    const rows = await this.prisma.user.findMany({ where: { organizationId: orgId, deletedAt: null, status: 'ACTIVE', userType: 'STAFF', role: { permissions: { some: { permission: { key: 'support:manage' } } } } }, select: { id: true } });
    return rows.map((r) => r.id);
  }

  private async names(orgId: string, ids: (string | null)[]) {
    const uniq = [...new Set(ids.filter((x): x is string => !!x))];
    const rows = uniq.length ? await this.prisma.user.findMany({ where: { organizationId: orgId, id: { in: uniq } }, select: { id: true, fullName: true } }) : [];
    return new Map(rows.map((r) => [r.id, r.fullName]));
  }

  // ───────── phiếu hỗ trợ ─────────
  async list(u: AuthUser, q: TicketQuery) {
    const p = paging(q);
    const manage = this.canManage(u);
    const where: Prisma.SupportTicketWhereInput = {
      organizationId: u.orgId,
      ...(manage && q.mine !== '1' ? {} : { requesterId: u.id }),
      ...(q.status ? { status: q.status } : {}), ...(q.category ? { category: q.category } : {}),
      ...(q.q ? { OR: [{ subject: { contains: q.q, mode: 'insensitive' } }, { code: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.supportTicket.findMany({ where, orderBy: { updatedAt: 'desc' }, take: p.take, skip: p.skip }),
      this.prisma.supportTicket.count({ where }),
    ]);
    const nm = await this.names(u.orgId, rows.flatMap((r) => [r.requesterId, r.assigneeId]));
    return pageOf(rows.map((r) => ({ ...r, requesterName: nm.get(r.requesterId) ?? '—', assigneeName: r.assigneeId ? nm.get(r.assigneeId) ?? '—' : null })), total, p);
  }

  private async ticketOrFail(u: AuthUser, id: string) {
    const t = await this.prisma.supportTicket.findFirst({ where: { id, organizationId: u.orgId } });
    // Người không có quyền xử lý chỉ thấy phiếu của chính mình; phiếu người khác trả 404 (không tiết lộ sự tồn tại).
    if (!t || (!this.canManage(u) && t.requesterId !== u.id)) throw new NotFoundException('Không tìm thấy phiếu hỗ trợ.');
    return t;
  }

  async get(u: AuthUser, id: string) {
    const t = await this.ticketOrFail(u, id);
    const comments = await this.prisma.ticketComment.findMany({ where: { organizationId: u.orgId, ticketId: id, ...(this.canManage(u) ? {} : { internal: false }) }, orderBy: { createdAt: 'asc' } });
    const nm = await this.names(u.orgId, [t.requesterId, t.assigneeId]);
    return { ...t, requesterName: nm.get(t.requesterId) ?? '—', assigneeName: t.assigneeId ? nm.get(t.assigneeId) ?? '—' : null, comments };
  }

  async create(u: AuthUser, dto: CreateTicketDto) {
    if (dto.companyId) await this.access.requireCompany(u, dto.companyId);
    const t = await this.prisma.$transaction(async (tx) => {
      const code = await this.counter.code(u.orgId, 'TICKET', 'TK-', 5, tx);
      return tx.supportTicket.create({ data: { organizationId: u.orgId, code, subject: dto.subject.trim(), description: dto.description.trim(), category: dto.category ?? 'OTHER', priority: dto.priority ?? 'NORMAL', requesterId: u.id, companyId: dto.companyId } });
    });
    await this.audit.record(u, { action: 'support.ticket_create', entityType: 'support_ticket', entityId: t.id, summary: `Tạo phiếu hỗ trợ ${t.code}: ${t.subject}` });
    void this.notif.notify({ orgId: u.orgId, event: 'support.ticket', category: 'SYSTEM', userIds: await this.managers(u.orgId), title: `Phiếu hỗ trợ mới ${t.code}`, body: t.subject, link: `/support?ticket=${t.id}`, entityType: 'support_ticket', entityId: t.id, actorId: u.id, force: true }).catch(() => 0);
    return t;
  }

  async update(u: AuthUser, id: string, dto: UpdateTicketDto) {
    const t = await this.ticketOrFail(u, id);
    if (!this.canManage(u)) throw new NotFoundException('Không tìm thấy phiếu hỗ trợ.');
    if (dto.assigneeId) {
      const a = await this.prisma.user.findFirst({ where: { id: dto.assigneeId, organizationId: u.orgId, deletedAt: null, status: 'ACTIVE', userType: 'STAFF' } });
      if (!a) throw new BadRequestException('Người được giao không hợp lệ.');
    }
    const data: Prisma.SupportTicketUncheckedUpdateInput = {};
    if (dto.priority) data.priority = dto.priority;
    if (dto.category) data.category = dto.category;
    if (dto.assigneeId !== undefined) data.assigneeId = dto.assigneeId || null;
    if (dto.status && dto.status !== t.status) {
      data.status = dto.status;
      if (dto.status === 'RESOLVED') data.resolvedAt = new Date();
      if (dto.status === 'CLOSED') data.closedAt = new Date();
      if (dto.status === 'OPEN' || dto.status === 'PENDING') { data.resolvedAt = null; data.closedAt = null; }
    }
    const out = await this.prisma.supportTicket.update({ where: { id }, data });
    await this.audit.record(u, { action: 'support.ticket_update', entityType: 'support_ticket', entityId: id, summary: `Cập nhật phiếu ${t.code}`, before: { status: t.status, priority: t.priority, assigneeId: t.assigneeId }, after: { status: out.status, priority: out.priority, assigneeId: out.assigneeId } });
    if (out.status !== t.status) void this.notif.notify({ orgId: u.orgId, event: 'support.ticket', category: 'SYSTEM', userIds: [t.requesterId], title: `Phiếu ${t.code}: ${STATUS_VI[out.status]}`, body: t.subject, link: `/support?ticket=${id}`, entityType: 'support_ticket', entityId: id, actorId: u.id, force: true }).catch(() => 0);
    return out;
  }

  /** Người tạo tự đóng phiếu của mình (đã giải quyết xong). */
  async close(u: AuthUser, id: string) {
    const t = await this.ticketOrFail(u, id);
    if (t.status === 'CLOSED') throw new ConflictException('Phiếu đã đóng.');
    const out = await this.prisma.supportTicket.update({ where: { id }, data: { status: 'CLOSED', closedAt: new Date() } });
    await this.audit.record(u, { action: 'support.ticket_close', entityType: 'support_ticket', entityId: id, summary: `Đóng phiếu ${t.code}` });
    return out;
  }

  async comment(u: AuthUser, id: string, dto: CommentDto) {
    const t = await this.ticketOrFail(u, id);
    const manage = this.canManage(u);
    if (dto.internal && !manage) throw new BadRequestException('Chỉ người xử lý hỗ trợ mới ghi chú nội bộ.');
    if (t.status === 'CLOSED') throw new ConflictException('Phiếu đã đóng. Hãy tạo phiếu mới hoặc nhờ người xử lý mở lại.');
    const c = await this.prisma.ticketComment.create({ data: { organizationId: u.orgId, ticketId: id, authorType: 'USER', authorId: u.id, authorName: u.fullName, body: dto.body.trim(), internal: !!dto.internal } });
    // Người tạo phản hồi lại phiếu đã giải quyết → mở lại; người xử lý trả lời → chuyển "Chờ phản hồi".
    let status = t.status;
    if (!dto.internal) { if (!manage && (t.status === 'RESOLVED' || t.status === 'PENDING')) status = 'OPEN'; if (manage && t.status === 'OPEN') status = 'PENDING'; }
    await this.prisma.supportTicket.update({ where: { id }, data: { status, ...(status !== t.status ? { resolvedAt: null } : {}), updatedAt: new Date() } });
    if (!dto.internal) {
      const to = manage ? [t.requesterId] : [...(t.assigneeId ? [t.assigneeId] : await this.managers(u.orgId))];
      void this.notif.notify({ orgId: u.orgId, event: 'support.comment', category: 'SYSTEM', userIds: to, title: `Phản hồi mới ở phiếu ${t.code}`, body: dto.body.slice(0, 140), link: `/support?ticket=${id}`, entityType: 'support_ticket', entityId: id, actorId: u.id, force: true }).catch(() => 0);
    }
    return c;
  }

  // ───────── kho kiến thức ─────────
  async kbList(u: AuthUser, q: KbQuery) {
    const p = paging(q);
    const manage = u.permissions.has('kb:manage');
    const where: Prisma.KbArticleWhereInput = {
      organizationId: u.orgId, deletedAt: null,
      ...(manage && q.all === '1' ? {} : { published: true }),
      ...(q.category ? { category: q.category } : {}),
      ...(q.q ? { OR: [{ title: { contains: q.q, mode: 'insensitive' } }, { body: { contains: q.q, mode: 'insensitive' } }] } : {}),
    };
    const [rows, total, cats] = await Promise.all([
      this.prisma.kbArticle.findMany({ where, orderBy: [{ category: 'asc' }, { title: 'asc' }], take: p.take, skip: p.skip, select: { id: true, title: true, category: true, published: true, updatedAt: true } }),
      this.prisma.kbArticle.count({ where }),
      this.prisma.kbArticle.findMany({ where: { organizationId: u.orgId, deletedAt: null, ...(manage && q.all === '1' ? {} : { published: true }) }, distinct: ['category'], select: { category: true }, orderBy: { category: 'asc' } }),
    ]);
    return { ...pageOf(rows, total, p), categories: cats.map((c) => c.category) };
  }
  private async kbOrFail(u: AuthUser, id: string) {
    const a = await this.prisma.kbArticle.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null } });
    if (!a || (!a.published && !u.permissions.has('kb:manage'))) throw new NotFoundException('Không tìm thấy bài viết.');
    return a;
  }
  kbGet(u: AuthUser, id: string) { return this.kbOrFail(u, id); }
  async kbCreate(u: AuthUser, dto: KbDto) {
    const a = await this.prisma.kbArticle.create({ data: { organizationId: u.orgId, title: dto.title.trim(), category: dto.category?.trim() || 'Chung', body: dto.body, published: !!dto.published, createdById: u.id, updatedById: u.id } });
    await this.audit.record(u, { action: 'kb.create', entityType: 'kb_article', entityId: a.id, summary: `Thêm bài hướng dẫn "${a.title}"` });
    return a;
  }
  async kbUpdate(u: AuthUser, id: string, dto: KbUpdateDto) {
    await this.kbOrFail(u, id);
    const a = await this.prisma.kbArticle.update({ where: { id }, data: { ...(dto.title !== undefined ? { title: dto.title.trim() } : {}), ...(dto.category !== undefined ? { category: dto.category.trim() || 'Chung' } : {}), ...(dto.body !== undefined ? { body: dto.body } : {}), ...(dto.published !== undefined ? { published: dto.published } : {}), updatedById: u.id } });
    await this.audit.record(u, { action: 'kb.update', entityType: 'kb_article', entityId: id, summary: `Sửa bài hướng dẫn "${a.title}"` });
    return a;
  }
  async kbDelete(u: AuthUser, id: string) {
    const a = await this.kbOrFail(u, id);
    await this.prisma.kbArticle.update({ where: { id }, data: { deletedAt: new Date(), updatedById: u.id } });
    await this.audit.record(u, { action: 'kb.delete', entityType: 'kb_article', entityId: id, summary: `Xóa bài hướng dẫn "${a.title}"` });
    return { ok: true };
  }

  // ───────── bắt đầu sử dụng ─────────
  /** Danh sách việc cần làm khi mới dùng, tính trực tiếp từ dữ liệu thật (không lưu trạng thái riêng nên không bao giờ lệch). */
  async onboarding(u: AuthUser) {
    const [companies, staff, tasks, docs, me] = await Promise.all([
      this.prisma.company.count({ where: { organizationId: u.orgId, deletedAt: null } }),
      this.prisma.user.count({ where: { organizationId: u.orgId, deletedAt: null, userType: 'STAFF' } }),
      this.prisma.task.count({ where: { organizationId: u.orgId, deletedAt: null } }),
      this.prisma.document.count({ where: { organizationId: u.orgId, deletedAt: null } }),
      this.prisma.user.findUnique({ where: { id: u.id }, select: { emailVerifiedAt: true } }),
    ]);
    const steps = [
      { key: 'verify-email', title: 'Xác thực địa chỉ email', done: !!me?.emailVerifiedAt, href: '/settings', perm: null },
      { key: 'company', title: 'Thêm doanh nghiệp khách hàng đầu tiên', done: companies > 0, href: '/companies', perm: 'company:create' },
      { key: 'staff', title: 'Mời đồng nghiệp vào hệ thống', done: staff > 1, href: '/employees', perm: 'employee:create' },
      { key: 'task', title: 'Tạo công việc đầu tiên', done: tasks > 0, href: '/tasks', perm: 'task:create' },
      { key: 'document', title: 'Tải lên tài liệu đầu tiên', done: docs > 0, href: '/documents', perm: 'document:upload' },
    ].filter((s) => !s.perm || u.permissions.has(s.perm));
    return { steps, done: steps.filter((s) => s.done).length, total: steps.length };
  }

  // ───────── dùng cho quản trị nền tảng ─────────
  async platformList(q: { status?: string; orgId?: string; take?: number }) {
    const rows = await this.prisma.supportTicket.findMany({ where: { ...(q.status ? { status: q.status } : {}), ...(q.orgId ? { organizationId: q.orgId } : {}) }, orderBy: { updatedAt: 'desc' }, take: Math.min(q.take ?? 100, 300), include: { organization: { select: { name: true } } } });
    return rows.map(({ organization, ...t }) => ({ ...t, organizationName: organization.name }));
  }
  async platformGet(orgId: string, id: string) {
    const t = await this.prisma.supportTicket.findFirst({ where: { id, organizationId: orgId }, include: { comments: { orderBy: { createdAt: 'asc' } } } });
    if (!t) throw new NotFoundException('Không tìm thấy phiếu hỗ trợ.');
    return t;
  }
  async platformReply(admin: { id: string; fullName: string }, orgId: string, id: string, body: string, internal: boolean, status?: string) {
    const t = await this.platformGet(orgId, id);
    if (t.status === 'CLOSED') throw new ConflictException('Phiếu đã đóng.');
    const c = await this.prisma.ticketComment.create({ data: { organizationId: orgId, ticketId: id, authorType: 'PLATFORM', authorId: admin.id, authorName: `${admin.fullName} (Hỗ trợ nền tảng)`, body, internal } });
    const next = status ?? (!internal && t.status === 'OPEN' ? 'PENDING' : t.status);
    await this.prisma.supportTicket.update({ where: { id }, data: { status: next, ...(next === 'RESOLVED' ? { resolvedAt: new Date() } : {}), updatedAt: new Date() } });
    if (!internal) void this.notif.notify({ orgId, event: 'support.comment', category: 'SYSTEM', userIds: [t.requesterId], title: `Hỗ trợ nền tảng phản hồi phiếu ${t.code}`, body: body.slice(0, 140), link: `/support?ticket=${id}`, entityType: 'support_ticket', entityId: id, force: true }).catch(() => 0);
    return c;
  }
}

const STATUS_VI: Record<string, string> = { OPEN: 'đã mở lại', PENDING: 'đang chờ phản hồi', RESOLVED: 'đã giải quyết', CLOSED: 'đã đóng' };

@ApiTags('support') @ApiBearerAuth() @Controller('support')
export class SupportController {
  constructor(private svc: SupportService) {}
  // Phiếu hỗ trợ: ai đăng nhập cũng tạo & xem được phiếu của chính mình; người có support:manage xem/xử lý của cả tổ chức.
  @Get('tickets') list(@CurrentUser() u: AuthUser, @Query() q: TicketQuery) { return this.svc.list(u, q); }
  @Post('tickets') create(@CurrentUser() u: AuthUser, @Body() dto: CreateTicketDto) { return this.svc.create(u, dto); }
  @Get('tickets/:id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u, id); }
  @Put('tickets/:id') update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTicketDto) { return this.svc.update(u, id, dto); }
  @Post('tickets/:id/close') close(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.close(u, id); }
  @Post('tickets/:id/comments') comment(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CommentDto) { return this.svc.comment(u, id, dto); }
  @Get('onboarding') onboarding(@CurrentUser() u: AuthUser) { return this.svc.onboarding(u); }
}

@ApiTags('kb') @ApiBearerAuth() @Controller('kb')
export class KbController {
  constructor(private svc: SupportService) {}
  @Get('articles') list(@CurrentUser() u: AuthUser, @Query() q: KbQuery) { return this.svc.kbList(u, q); }
  @Get('articles/:id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.kbGet(u, id); }
  @RequirePerms('kb:manage') @Post('articles') create(@CurrentUser() u: AuthUser, @Body() dto: KbDto) { return this.svc.kbCreate(u, dto); }
  @RequirePerms('kb:manage') @Put('articles/:id') update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: KbUpdateDto) { return this.svc.kbUpdate(u, id, dto); }
  @RequirePerms('kb:manage') @Delete('articles/:id') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.kbDelete(u, id); }
}

@Module({ controllers: [SupportController, KbController], providers: [SupportService], exports: [SupportService] })
export class SupportModule {}
