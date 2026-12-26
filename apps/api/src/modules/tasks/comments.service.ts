import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { AccessService } from '../../common/access.service';
import { NotificationsService } from '../../common/notifications.service';
import { AuthUser } from '../../common/auth.types';

const MENTION = /@\[([^\]]{1,100})\]\(([0-9a-fA-F-]{36})\)/g;

@Injectable()
export class CommentsService {
  constructor(private prisma: PrismaService, private audit: AuditService, private access: AccessService, private notif: NotificationsService) {}

  private shape(c: any): any {
    return {
      id: c.id, body: c.deletedAt ? '(Bình luận đã bị xóa)' : c.body, isPinned: c.isPinned, createdAt: c.createdAt, editedAt: c.editedAt, parentId: c.parentId,
      author: { id: c.author.id, fullName: c.author.fullName }, mentions: c.mentions?.map((m: any) => m.userId) ?? [], deleted: !!c.deletedAt,
    };
  }
  private readonly inc = { author: { select: { id: true, fullName: true } }, mentions: true } as const;

  private async list(u: AuthUser, where: any) {
    const rows = await this.prisma.comment.findMany({ where: { organizationId: u.orgId, ...where }, include: this.inc, orderBy: { createdAt: 'asc' }, take: 1000 });
    const visible = rows.filter((c) => !c.deletedAt || rows.some((r) => r.parentId === c.id));
    const docs = await this.prisma.document.findMany({ where: { organizationId: u.orgId, deletedAt: null, status: 'CONFIRMED', ...(where.taskId ? { taskId: where.taskId } : {}) }, select: { id: true, name: true, createdAt: true }, take: 0 });
    void docs;
    const top = visible.filter((c) => !c.parentId).map((c) => ({ ...this.shape(c), replies: visible.filter((r) => r.parentId === c.id).map((r) => this.shape(r)) }));
    return top.sort((a, b) => Number(b.isPinned) - Number(a.isPinned) || +new Date(a.createdAt) - +new Date(b.createdAt));
  }
  async listForTask(u: AuthUser, taskId: string) { await this.access.requireTask(u, taskId); return this.list(u, { taskId }); }
  async listForCompany(u: AuthUser, companyId: string) { await this.access.requireCompany(u, companyId); return this.list(u, { companyId, taskId: null }); }

  private async parseMentions(u: AuthUser, body: string, canSee: (id: string) => Promise<boolean>) {
    const ids = [...new Set([...body.matchAll(MENTION)].map((m) => m[2].toLowerCase()))].slice(0, 20);
    const ok: string[] = [];
    for (const id of ids) if (id !== u.id && (await canSee(id))) ok.push(id);
    return ok;
  }

  async addToTask(u: AuthUser, taskId: string, body: string, parentId?: string) {
    const t = await this.access.requireTask(u, taskId);
    if (parentId && !(await this.prisma.comment.count({ where: { id: parentId, taskId, organizationId: u.orgId } }))) throw new NotFoundException('Bình luận gốc không tồn tại.');
    const mentioned = await this.parseMentions(u, body, (id) => this.access.userCanSeeTask(u.orgId, id, t));
    const c = await this.prisma.comment.create({ data: { organizationId: u.orgId, taskId, companyId: t.companyId, parentId, authorId: u.id, body: body.trim(), mentions: { create: mentioned.map((userId) => ({ userId })) } }, include: this.inc });
    await this.prisma.taskEvent.create({ data: { organizationId: u.orgId, taskId, type: 'COMMENT', actorId: u.id, actorName: u.fullName, note: body.replace(MENTION, '@$1').slice(0, 200) } });
    if (mentioned.length) await this.notif.notify({ orgId: u.orgId, event: 'mention', category: 'TASK', userIds: mentioned, title: `${u.fullName} nhắc bạn trong ${t.code}`, body: body.replace(MENTION, '@$1').slice(0, 200), link: `/tasks/${taskId}`, entityType: 'task', entityId: taskId, dedupeKey: `mention:${c.id}`, actorId: u.id, important: true });
    return this.shape(c);
  }
  async addToCompany(u: AuthUser, companyId: string, body: string, parentId?: string) {
    await this.access.requireCompany(u, companyId);
    const mentioned = await this.parseMentions(u, body, async (id) => { try { const usr = await this.prisma.user.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null, userType: 'STAFF', status: 'ACTIVE' }, select: { id: true } }); return !!usr; } catch { return false; } });
    const c = await this.prisma.comment.create({ data: { organizationId: u.orgId, companyId, parentId, authorId: u.id, body: body.trim(), mentions: { create: mentioned.map((userId) => ({ userId })) } }, include: this.inc });
    if (mentioned.length) await this.notif.notify({ orgId: u.orgId, event: 'mention', category: 'TASK', userIds: mentioned, title: `${u.fullName} nhắc bạn trong trao đổi doanh nghiệp`, body: body.replace(MENTION, '@$1').slice(0, 200), link: `/companies/${companyId}?tab=discussion`, entityType: 'company', entityId: companyId, dedupeKey: `mention:${c.id}`, actorId: u.id, important: true });
    return this.shape(c);
  }
  private async mine(u: AuthUser, id: string) {
    const c = await this.prisma.comment.findFirst({ where: { id, organizationId: u.orgId } });
    if (!c) throw new NotFoundException('Không tìm thấy bình luận.');
    if (c.taskId) await this.access.requireTask(u, c.taskId); else if (c.companyId) await this.access.requireCompany(u, c.companyId);
    return c;
  }
  async togglePin(u: AuthUser, id: string) {
    const c = await this.mine(u, id);
    await this.prisma.comment.update({ where: { id }, data: { isPinned: !c.isPinned } });
    return { isPinned: !c.isPinned };
  }
  async remove(u: AuthUser, id: string) {
    const c = await this.mine(u, id);
    if (c.authorId !== u.id && !u.permissions.has('comment:moderate')) throw new ForbiddenException('Bạn chỉ được xóa bình luận của mình.');
    await this.prisma.comment.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.record(u, { action: 'comment.delete', entityType: 'comment', entityId: id, companyId: c.companyId, summary: 'Xóa bình luận' });
    return { ok: true };
  }
}
