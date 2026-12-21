import { Injectable, Logger, Module, OnModuleInit } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { DONE_STATUSES, OPEN_STATUSES, addDays, diffDays, todayIn } from '@taxflow/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../../common/settings.service';
import { NotificationsService } from '../../common/notifications.service';
import { BillingService } from '../../common/billing.service';
import { EmailService } from '../../common/email.service';
import { QueueService } from '../../queue/queue.service';
import { Events } from '../../common/events';
import { fmt, toDate } from '../../common/date.util';
import { TemplatesModule } from '../templates/templates.module';
import { TemplatesService } from '../templates/templates.service';

/** Thứ (0 = Chủ nhật) và số phút trong ngày theo múi giờ của tổ chức. */
export function localParts(tz: string, now = new Date()) {
  const f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false, weekday: 'short' }).formatToParts(now);
  const g = (t: string) => f.find((x) => x.type === t)?.value ?? '';
  return { dow: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(g('weekday')), minutes: (Number(g('hour')) % 24) * 60 + Number(g('minute')) };
}

@Injectable()
export class JobsService implements OnModuleInit {
  private log = new Logger('Jobs');
  constructor(private prisma: PrismaService, private settings: SettingsService, private notif: NotificationsService, private email: EmailService, private queue: QueueService, private templates: TemplatesService, private events: EventEmitter2, private billing: BillingService) {}

  onModuleInit() {
    this.queue.register('deadline-scan', (d) => this.deadlineScan(d?.orgId));
    this.queue.register('email-flush', () => this.email.flushOutbox(200));
    this.queue.register('template-generate', () => this.templates.runDue());
    this.queue.register('daily-briefing', () => this.briefingTick());
    this.queue.register('billing-sweep', () => this.billing.sweep());
    this.queue.schedule('billing-sweep', '15 6 * * *');
    this.queue.schedule('deadline-scan', '0 7 * * *');
    this.queue.schedule('email-flush', '* * * * *');
    this.queue.schedule('template-generate', '30 1 * * *');
    this.queue.schedule('daily-briefing', '*/10 * * * *'); // giờ gửi do từng tổ chức đặt (Cài đặt → Bản tin đầu ngày); gửi tối đa 1 lần/ngày nhờ dedupeKey
  }

  /**
   * Quét thủ công. Với dữ liệu lớn việc quét mất hàng chục giây nên chạy nền (hàng đợi) và chỉ cho đặt 1 lần/10 phút/tổ chức;
   * không có Redis (chạy inline) thì chạy ngay và trả số liệu.
   */
  async scanNow(orgId: string): Promise<{ queued: boolean; alerts?: number; overdue?: number; milestones?: number }> {
    if (this.queue.inline) return { queued: false, ...(await this.deadlineScan(orgId)) };
    await this.queue.add('deadline-scan', { orgId }, { jobId: `scan-now-${orgId}-${Math.floor(Date.now() / 600_000)}` });
    return { queued: true };
  }

  /** Quét deadline: cảnh báo mốc 30/15/7/3/1/0 ngày + nhắc quá hạn mỗi ngày. Idempotent nhờ dedupeKey theo (việc, mốc). */
  async deadlineScan(orgId?: string, now = new Date()) {
    const orgs = await this.prisma.organization.findMany({ where: { deletedAt: null, status: 'ACTIVE', ...(orgId ? { id: orgId } : {}) }, select: { id: true } });
    const total = { alerts: 0, overdue: 0, milestones: 0 };
    for (const o of orgs) {
      const cfg = await this.settings.get(o.id, 'alerts'); const today = todayIn(await this.settings.tz(o.id), now);
      const days = [...new Set(cfg.days)].filter((d: number) => d >= 0).sort((a: number, b: number) => a - b);
      const max = Math.max(...days, 0);
      // Chỉ nhắc việc còn "sống": doanh nghiệp đang hoạt động & chưa xóa, kỳ chưa đóng.
      const open = await this.prisma.task.findMany({ where: { organizationId: o.id, deletedAt: null, status: { in: OPEN_STATUSES as any }, deadline: { lte: toDate(addDays(today, max)) }, company: { deletedAt: null, status: 'ACTIVE' }, period: { isClosed: false } }, select: { id: true, code: true, title: true, deadline: true, companyId: true, assigneeId: true, reviewerId: true, approverId: true, assignerId: true } });
      // Bỏ qua trước những việc đã được nhắc hôm nay (cùng dedupeKey) để quét lại gần như không tốn truy vấn.
      const keyOf = (t: { id: string; deadline: Date }) => { const l = diffDays(fmt(t.deadline)!, today); return l >= 0 ? (days.includes(l) ? `dl:${t.id}:${l}` : null) : (cfg.overdueDaily ? `od:${t.id}:${today}` : `od:${t.id}`); };
      const sentKeys = new Set<string>();
      for (let i = 0; i < open.length; i += 2000) {
        const keys = open.slice(i, i + 2000).map(keyOf).filter((k): k is string => !!k);
        if (keys.length) (await this.prisma.notification.findMany({ where: { organizationId: o.id, dedupeKey: { in: keys } }, select: { dedupeKey: true }, distinct: ['dedupeKey'] })).forEach((x) => sentKeys.add(x.dedupeKey!));
      }
      // Xử lý song song có giới hạn (mặc định 6): quét 36.000 việc trước đây mất ~275 giây vì từng việc chạy tuần tự (7–8 truy vấn/việc).
      const todo = open.filter((t) => { const k = keyOf(t); return !!k && !sentKeys.has(k); });
      const handle = async (t: (typeof open)[number]) => {
        const left = diffDays(fmt(t.deadline)!, today);
        if (left >= 0 && days.includes(left)) {
          const n = await this.notif.notifyTask({ orgId: o.id, taskId: t.id, task: t, event: 'deadline.alert', category: 'DEADLINE', fallbackRoles: ['CHIEF', 'MANAGER'], title: left === 0 ? `Hôm nay là hạn chót: ${t.code}` : `Còn ${left} ngày đến hạn: ${t.code}`, body: `${t.title} – hạn ${fmt(t.deadline)}`, dedupeKey: `dl:${t.id}:${left}`, important: left <= 3 });
          total.alerts += n; this.events.emit(Events.TASK_DEADLINE_APPROACHING, { orgId: o.id, taskId: t.id, daysLeft: left });
        } else if (left < 0) {
          const key = cfg.overdueDaily ? `od:${t.id}:${today}` : `od:${t.id}`;
          const n = await this.notif.notifyTask({ orgId: o.id, taskId: t.id, task: t, event: 'task.overdue', category: 'DEADLINE', title: `Quá hạn ${-left} ngày: ${t.code}`, body: `${t.title} – hạn ${fmt(t.deadline)}`, dedupeKey: key, important: true, fallbackRoles: ['CHIEF', 'MANAGER'] });
          total.overdue += n; this.events.emit(Events.TASK_OVERDUE, { orgId: o.id, taskId: t.id, daysLeft: left });
        }
      };
      let next = 0; const conc = Math.max(1, Number(process.env.SCAN_CONCURRENCY ?? 6));
      await Promise.all(Array.from({ length: Math.min(conc, todo.length) }, async () => { while (next < todo.length) await handle(todo[next++]); }));
      total.milestones += await this.milestoneAlerts(o.id, today, days);
    }
    this.log.log(`deadline-scan: ${total.alerts} cảnh báo, ${total.overdue} quá hạn, ${total.milestones} mốc`);
    return total;
  }

  /**
   * Nhắc các mốc deadline do người dùng/luật khai (bảng "deadlines") – trước đây chỉ hiện trên lịch, không bao giờ gửi nhắc.
   * Người nhận: thành viên đang hoạt động của doanh nghiệp (nếu mốc gắn doanh nghiệp) + vai trò cấu hình trong quy tắc "deadline.milestone".
   * Mốc không gắn doanh nghiệp (toàn tổ chức) gửi cho kế toán trưởng/quản lý. Idempotent: dedupeKey theo (mốc, số ngày còn lại).
   */
  async milestoneAlerts(orgId: string, today: string, days: number[]) {
    const max = Math.max(...days, 0);
    const rows = await this.prisma.deadline.findMany({
      where: { organizationId: orgId, deletedAt: null, dueDate: { gte: toDate(today), lte: toDate(addDays(today, max)) }, OR: [{ companyId: null }, { company: { deletedAt: null, status: 'ACTIVE' } }] },
      select: { id: true, title: true, dueDate: true, companyId: true, kind: true, company: { select: { name: true } } },
    });
    let sent = 0;
    for (const d of rows) {
      const left = diffDays(fmt(d.dueDate)!, today);
      if (!days.includes(left)) continue;
      const rule = await this.notif.rule(orgId, 'deadline.milestone');
      if (rule.isActive === false) continue;
      const roles: string[] = (rule.recipients ?? []).filter((r: string) => r === 'CHIEF' || r === 'MANAGER');
      const ids = new Set<string>();
      if (d.companyId) {
        (await this.prisma.companyMember.findMany({ where: { organizationId: orgId, companyId: d.companyId }, select: { userId: true } })).forEach((m) => ids.add(m.userId));
        (await this.notif.taskRecipients(orgId, { companyId: d.companyId }, roles)).forEach((x) => ids.add(x));
      } else {
        const r = await this.prisma.user.findMany({ where: { organizationId: orgId, deletedAt: null, status: 'ACTIVE', role: { key: { in: roles.map((x) => (x === 'CHIEF' ? 'CHIEF_ACCOUNTANT' : 'MANAGER')) } } }, select: { id: true } });
        r.forEach((x) => ids.add(x.id));
      }
      const kind = d.kind === 'STATUTORY' ? 'Hạn luật định' : 'Mốc';
      sent += await this.notif.notify({
        orgId, event: 'deadline.milestone', category: 'DEADLINE', userIds: [...ids],
        title: left === 0 ? `Hôm nay là hạn: ${d.title}` : `${kind} còn ${left} ngày: ${d.title}`,
        body: `${d.company?.name ? `${d.company.name} – ` : ''}hạn ${fmt(d.dueDate)}`, link: '/calendar', entityType: 'deadline', entityId: d.id, dedupeKey: `ms:${d.id}:${left}`, important: left <= 1,
      });
    }
    return sent;
  }

  /** Chạy mỗi 10 phút: tổ chức nào đã đến giờ bản tin (theo múi giờ & ngày làm việc của chính họ) và chưa gửi hôm nay thì gửi. */
  private briefed = new Map<string, string>(); // orgId → ngày đã gửi xong (tránh đếm lại cả ngày; khởi động lại thì chạy lại 1 lần – vẫn idempotent)
  async briefingTick(now = new Date(), orgId?: string) {
    const orgs = await this.prisma.organization.findMany({ where: { deletedAt: null, status: 'ACTIVE', ...(orgId ? { id: orgId } : {}) }, select: { id: true } });
    let sent = 0;
    for (const o of orgs) {
      const cfg = (await this.settings.get(o.id, 'briefing')) as any; if (cfg.enabled === false) continue;
      const tz = await this.settings.tz(o.id); const lp = localParts(tz, now);
      const weekend = ((await this.settings.get(o.id, 'obligations')) as any).weekendDays as number[];
      if (weekend.includes(lp.dow)) continue;
      if (lp.minutes < Number(cfg.hour ?? 7) * 60 + Number(cfg.minute ?? 30)) continue;
      const day = todayIn(tz, now); if (this.briefed.get(o.id) === day) continue;
      sent += (await this.dailyBriefing(o.id, now)).sent; this.briefed.set(o.id, day);
    }
    return { sent };
  }

  /** Bản tin đầu ngày cho từng nhân viên: việc quá hạn / hôm nay / 3 ngày tới / chờ kiểm tra-duyệt. */
  async dailyBriefing(orgId?: string, now = new Date()) {
    const orgs = await this.prisma.organization.findMany({ where: { deletedAt: null, status: 'ACTIVE', ...(orgId ? { id: orgId } : {}) }, select: { id: true } });
    let sent = 0;
    for (const o of orgs) {
      const cfg = await this.settings.get(o.id, 'briefing'); if ((cfg as any).enabled === false) continue;
      const today = todayIn(await this.settings.tz(o.id), now); const t = toDate(today); const t3 = toDate(addDays(today, 3));
      const done = new Set((await this.prisma.notification.findMany({ where: { organizationId: o.id, dedupeKey: `brief:${today}` }, select: { userId: true } })).map((x) => x.userId));
      const users = (await this.prisma.user.findMany({ where: { organizationId: o.id, deletedAt: null, status: 'ACTIVE', userType: 'STAFF' }, select: { id: true } })).filter((u) => !done.has(u.id));
      for (const u of users) {
        const mine = { organizationId: o.id, deletedAt: null, status: { in: OPEN_STATUSES as any }, assigneeId: u.id };
        const [overdue, due, soon, review, approve] = await Promise.all([
          this.prisma.task.count({ where: { ...mine, deadline: { lt: t } } }), this.prisma.task.count({ where: { ...mine, deadline: t } }), this.prisma.task.count({ where: { ...mine, deadline: { gt: t, lte: t3 } } }),
          this.prisma.task.count({ where: { organizationId: o.id, deletedAt: null, reviewerId: u.id, status: 'WAITING_REVIEW' } }), this.prisma.task.count({ where: { organizationId: o.id, deletedAt: null, approverId: u.id, status: 'WAITING_APPROVAL' } }),
        ]);
        if (!(overdue + due + soon + review + approve)) continue;
        const parts = [overdue && `${overdue} quá hạn`, due && `${due} đến hạn hôm nay`, soon && `${soon} đến hạn trong 3 ngày`, review && `${review} chờ bạn kiểm tra`, approve && `${approve} chờ bạn phê duyệt`].filter(Boolean);
        sent += await this.notif.notify({ orgId: o.id, event: 'briefing.daily', category: 'SYSTEM', userIds: [u.id], title: `Bản tin ngày ${today}`, body: parts.join(' · '), link: '/dashboard', dedupeKey: `brief:${today}`, force: true });
      }
    }
    return { sent };
  }
}
void DONE_STATUSES;

@Module({ imports: [TemplatesModule], providers: [JobsService], exports: [JobsService] })
export class SchedulerModule {}
