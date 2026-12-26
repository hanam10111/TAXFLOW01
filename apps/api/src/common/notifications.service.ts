import { Injectable, Logger } from '@nestjs/common';
import { NotificationCategory } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NOTIFICATION_EVENTS } from '@taxflow/shared';

export const DEFAULT_RULES: Record<string, { inApp: boolean; email: boolean; recipients: string[] }> = {
  'task.assigned': { inApp: true, email: true, recipients: ['ASSIGNEE', 'REVIEWER', 'APPROVER'] },
  'task.created': { inApp: true, email: false, recipients: ['ASSIGNEE'] },
  'task.review_requested': { inApp: true, email: true, recipients: ['REVIEWER'] },
  'task.approval_requested': { inApp: true, email: true, recipients: ['APPROVER'] },
  'task.needs_revision': { inApp: true, email: true, recipients: ['ASSIGNEE'] },
  'task.completed': { inApp: true, email: true, recipients: ['ASSIGNER', 'ASSIGNEE'] },
  'task.overdue': { inApp: true, email: true, recipients: ['ASSIGNEE', 'REVIEWER', 'CHIEF', 'MANAGER'] },
  'deadline.alert': { inApp: true, email: true, recipients: ['ASSIGNEE'] },
  'deadline.milestone': { inApp: true, email: true, recipients: ['CHIEF', 'MANAGER'] },
  'document.needs_confirmation': { inApp: true, email: false, recipients: [] },
  mention: { inApp: true, email: true, recipients: [] },
  'client.submitted': { inApp: true, email: true, recipients: [] },
};

export interface NotifyInput {
  orgId: string;
  event: string;
  category: NotificationCategory;
  userIds: string[];
  title: string;
  body?: string;
  link?: string;
  entityType?: string;
  entityId?: string;
  dedupeKey?: string;
  important?: boolean;
  actorId?: string | null;
  /** Bỏ qua cấu hình rule (dùng cho thông báo hệ thống bắt buộc). */
  force?: boolean;
}

@Injectable()
export class NotificationsService {
  private log = new Logger('Notifications');
  private ruleCache = new Map<string, { v: any; exp: number }>();
  constructor(private prisma: PrismaService) {}

  async rule(orgId: string, event: string) {
    const ck = `${orgId}:${event}`;
    const hit = this.ruleCache.get(ck);
    if (hit && hit.exp > Date.now()) return hit.v;
    const row = await this.prisma.notificationRule.findUnique({ where: { organizationId_event: { organizationId: orgId, event } } });
    const v = row ?? (DEFAULT_RULES[event] ? { ...DEFAULT_RULES[event], isActive: true } : { inApp: true, email: false, recipients: [], isActive: true });
    this.ruleCache.set(ck, { v, exp: Date.now() + 30_000 });
    return v;
  }
  clearRuleCache() { this.ruleCache.clear(); this.lookupCache.clear(); }
  /** Cache ngắn (15 giây) cho tra cứu người nhận theo vai trò — đủ để quét hàng loạt không lặp truy vấn, vẫn nhanh chóng phản ánh thay đổi nhân sự. */
  private lookupCache = new Map<string, { v: any; exp: number }>();
  private async cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = this.lookupCache.get(key); if (hit && hit.exp > Date.now()) return hit.v;
    const v = await load(); this.lookupCache.set(key, { v, exp: Date.now() + 15_000 });
    if (this.lookupCache.size > 5000) this.lookupCache.clear();
    return v;
  }

  /** Tạo thông báo in-app (+ email vào outbox) cho danh sách user; trả về số thông báo mới. */
  async notify(i: NotifyInput): Promise<number> {
    const rule = await this.rule(i.orgId, i.event);
    if (!i.force && !rule.isActive) return 0;
    const ids = [...new Set(i.userIds)].filter((id) => id && id !== i.actorId);
    if (!ids.length) return 0;
    const users = await this.prisma.user.findMany({
      where: { id: { in: ids }, organizationId: i.orgId, deletedAt: null, status: 'ACTIVE', userType: 'STAFF' },
      select: { id: true, email: true, fullName: true, preferences: true },
    });
    if (!users.length) return 0;
    let created = 0;
    if (i.force || rule.inApp) {
      const rows = await this.prisma.notification.createManyAndReturn({
        data: users.map((u) => ({
          organizationId: i.orgId, userId: u.id, category: i.category, title: i.title, body: i.body, link: i.link,
          entityType: i.entityType, entityId: i.entityId, isImportant: !!i.important, dedupeKey: i.dedupeKey,
        })),
        skipDuplicates: true,
        select: { userId: true },
      });
      created = rows.length;
      const fresh = new Set(rows.map((r) => r.userId));
      if (rule.email) await this.queueEmails(i, users.filter((u) => fresh.has(u.id)));
    } else if (rule.email) {
      await this.queueEmails(i, users);
    }
    return created;
  }

  private async queueEmails(i: NotifyInput, users: { id: string; email: string; fullName: string; preferences: any }[]) {
    const settings = await this.prisma.setting.findUnique({ where: { organizationId_key: { organizationId: i.orgId, key: 'email' } } });
    if (settings && (settings.value as any)?.enabled === false) return;
    const base = process.env.APP_URL ?? 'http://localhost:3000';
    const rows = users.filter((u) => u.preferences?.emailNotifications !== false).map((u) => ({
      organizationId: i.orgId, userId: u.id, toEmail: u.email, subject: `[TaxFlow] ${i.title}`,
      bodyText: `Xin chào ${u.fullName},\n\n${i.title}\n${i.body ?? ''}\n${i.link ? `\nMở: ${base}${i.link}` : ''}`,
      bodyHtml: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0f172a"><p>Xin chào <b>${esc(u.fullName)}</b>,</p><p><b>${esc(i.title)}</b></p>${i.body ? `<p>${esc(i.body)}</p>` : ''}${i.link ? `<p><a href="${base}${i.link}">Mở trong TaxFlow</a></p>` : ''}<hr/><small>${esc(NOTIFICATION_EVENTS[i.event] ?? i.event)}</small></div>`,
      dedupeKey: i.dedupeKey,
    }));
    if (rows.length) await this.prisma.emailOutbox.createMany({ data: rows, skipDuplicates: true });
  }

  /** Quy đổi danh sách vai trò trong rule thành userId cho một công việc. */
  async taskRecipients(orgId: string, task: { companyId: string; assigneeId?: string | null; reviewerId?: string | null; approverId?: string | null; assignerId?: string | null }, roles: string[]) {
    const ids = new Set<string>();
    for (const r of roles) {
      if (r === 'ASSIGNEE' && task.assigneeId) ids.add(task.assigneeId);
      if (r === 'REVIEWER' && task.reviewerId) ids.add(task.reviewerId);
      if (r === 'APPROVER' && task.approverId) ids.add(task.approverId);
      if (r === 'ASSIGNER' && task.assignerId) ids.add(task.assignerId);
    }
    if (roles.includes('CHIEF')) (await this.cached(`chief:${orgId}`, () => this.prisma.user.findMany({ where: { organizationId: orgId, deletedAt: null, status: 'ACTIVE', role: { key: 'CHIEF_ACCOUNTANT' } }, select: { id: true } }))).forEach((c) => ids.add(c.id));
    if (roles.includes('MANAGER')) {
      const mgrs = await this.cached(`mgr:${orgId}:${task.companyId}`, () => this.prisma.user.findMany({
        where: { organizationId: orgId, deletedAt: null, status: 'ACTIVE', role: { key: 'MANAGER' }, teamMemberships: { some: { team: { companies: { some: { companyId: task.companyId } } } } } },
        select: { id: true },
      }));
      mgrs.forEach((c) => ids.add(c.id));
    }
    return [...ids];
  }

  /** Thông báo theo rule của sự kiện cho một công việc. */
  async notifyTask(p: { orgId: string; taskId: string; /** Dữ liệu việc đã tải sẵn (tránh truy vấn lại khi quét hàng loạt). */ task?: { id: string; code: string; title: string; companyId: string; assigneeId: string | null; reviewerId: string | null; approverId: string | null; assignerId: string | null }; event: string; category: NotificationCategory; title: string; body?: string; actorId?: string | null; dedupeKey?: string; important?: boolean; extra?: string[]; /** Nếu không có ai nhận được (chưa giao / người làm đã bị khóa) thì gửi cho các vai trò này. */ fallbackRoles?: string[] }) {
    const task = p.task ?? await this.prisma.task.findFirst({ where: { id: p.taskId, organizationId: p.orgId }, select: { id: true, code: true, title: true, companyId: true, assigneeId: true, reviewerId: true, approverId: true, assignerId: true } });
    if (!task) return 0;
    const rule = await this.rule(p.orgId, p.event);
    let userIds = [...(await this.taskRecipients(p.orgId, task, rule.recipients)), ...(p.extra ?? [])];
    if (p.fallbackRoles?.length && rule.isActive !== false) {
      const live = userIds.length ? await this.prisma.user.count({ where: { id: { in: userIds }, organizationId: p.orgId, deletedAt: null, status: 'ACTIVE', userType: 'STAFF' } }) : 0;
      if (!live) userIds = await this.taskRecipients(p.orgId, task, p.fallbackRoles);
    }
    return this.notify({ orgId: p.orgId, event: p.event, category: p.category, userIds, title: p.title, body: p.body ?? `${task.code} – ${task.title}`, link: `/tasks/${task.id}`, entityType: 'task', entityId: task.id, dedupeKey: p.dedupeKey, important: p.important, actorId: p.actorId });
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
