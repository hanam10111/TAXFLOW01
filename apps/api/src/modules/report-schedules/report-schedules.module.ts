import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Injectable, Logger, Module, NotFoundException, OnModuleInit, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { OPEN_STATUSES, DONE_STATUSES, addDays, todayIn } from '@taxflow/shared';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { AuthUser } from '../../common/auth.types';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { SettingsService } from '../../common/settings.service';
import { NotificationsService } from '../../common/notifications.service';
import { QueueService } from '../../queue/queue.service';
import { effectivePermissions } from '../../common/user-context.service';
import { toDate } from '../../common/date.util';
import { localParts } from '../scheduler/scheduler.module';

const MAX_PER_USER = 5;
const KEEP_DAYS = Number(process.env.JOB_RUN_KEEP_DAYS ?? 30);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

class ScheduleDto {
  @IsString() @MinLength(1) @MaxLength(100) name: string;
  @IsIn(['WEEKLY', 'MONTHLY']) frequency: 'WEEKLY' | 'MONTHLY';
  @IsOptional() @IsInt() @Min(0) @Max(6) dayOfWeek?: number;
  @IsOptional() @IsInt() @Min(1) @Max(28) dayOfMonth?: number;
  @IsInt() @Min(0) @Max(23) hour: number;
  @IsOptional() @IsBoolean() active?: boolean;
}
class ScheduleUpdateDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(100) name?: string;
  @IsOptional() @IsIn(['WEEKLY', 'MONTHLY']) frequency?: 'WEEKLY' | 'MONTHLY';
  @IsOptional() @IsInt() @Min(0) @Max(6) dayOfWeek?: number;
  @IsOptional() @IsInt() @Min(1) @Max(28) dayOfMonth?: number;
  @IsOptional() @IsInt() @Min(0) @Max(23) hour?: number;
  @IsOptional() @IsBoolean() active?: boolean;
}

export interface MgmtSummary { today: string; open: number; overdue: number; due7: number; completed7: number; companies: { name: string; overdue: number }[]; employees: { name: string; overdue: number }[] }

@Injectable()
export class ReportSchedulesService implements OnModuleInit {
  private log = new Logger('ReportSchedules');
  constructor(private prisma: PrismaService, private audit: AuditService, private settings: SettingsService, private notif: NotificationsService, private queue: QueueService) {}

  onModuleInit() {
    this.queue.register('report-schedules', () => this.runDue());
    this.queue.register('job-runs-cleanup', () => this.cleanup());
    this.queue.schedule('report-schedules', '*/10 * * * *'); // mốc giờ theo múi giờ từng tổ chức; mỗi lịch tối đa 1 lần/ngày
    this.queue.schedule('job-runs-cleanup', '40 3 * * *');
  }

  async cleanup(now = new Date()) {
    const r = await this.prisma.jobRun.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - KEEP_DAYS * 86_400_000) } } });
    return { deleted: r.count };
  }

  // ───────── CRUD (chỉ lịch của chính mình) ─────────
  list(u: AuthUser) { return this.prisma.reportSchedule.findMany({ where: { organizationId: u.orgId, userId: u.id }, orderBy: { createdAt: 'asc' } }); }

  private check(d: { frequency: string; dayOfWeek?: number | null; dayOfMonth?: number | null }) {
    if (d.frequency === 'WEEKLY' && (d.dayOfWeek === undefined || d.dayOfWeek === null)) throw new BadRequestException('Lịch hằng tuần cần chọn thứ trong tuần.');
    if (d.frequency === 'MONTHLY' && (d.dayOfMonth === undefined || d.dayOfMonth === null)) throw new BadRequestException('Lịch hằng tháng cần chọn ngày trong tháng (1–28).');
  }
  async create(u: AuthUser, dto: ScheduleDto) {
    this.check(dto);
    if ((await this.prisma.reportSchedule.count({ where: { organizationId: u.orgId, userId: u.id } })) >= MAX_PER_USER) throw new ConflictException(`Mỗi người tối đa ${MAX_PER_USER} lịch báo cáo.`);
    const s = await this.prisma.reportSchedule.create({ data: { organizationId: u.orgId, userId: u.id, name: dto.name.trim(), frequency: dto.frequency, dayOfWeek: dto.frequency === 'WEEKLY' ? dto.dayOfWeek : null, dayOfMonth: dto.frequency === 'MONTHLY' ? dto.dayOfMonth : null, hour: dto.hour, active: dto.active ?? true } });
    await this.audit.record(u, { action: 'report_schedule.create', entityType: 'report_schedule', entityId: s.id, summary: `Tạo lịch báo cáo "${s.name}"` });
    return s;
  }
  private async own(u: AuthUser, id: string) {
    const s = await this.prisma.reportSchedule.findFirst({ where: { id, organizationId: u.orgId, userId: u.id } });
    if (!s) throw new NotFoundException('Không tìm thấy lịch báo cáo.');
    return s;
  }
  async update(u: AuthUser, id: string, dto: ScheduleUpdateDto) {
    const cur = await this.own(u, id);
    const m = { frequency: dto.frequency ?? cur.frequency, dayOfWeek: dto.dayOfWeek ?? cur.dayOfWeek, dayOfMonth: dto.dayOfMonth ?? cur.dayOfMonth };
    this.check(m);
    const s = await this.prisma.reportSchedule.update({ where: { id }, data: { ...(dto.name !== undefined ? { name: dto.name.trim() } : {}), frequency: m.frequency, dayOfWeek: m.frequency === 'WEEKLY' ? m.dayOfWeek : null, dayOfMonth: m.frequency === 'MONTHLY' ? m.dayOfMonth : null, ...(dto.hour !== undefined ? { hour: dto.hour } : {}), ...(dto.active !== undefined ? { active: dto.active } : {}) } });
    await this.audit.record(u, { action: 'report_schedule.update', entityType: 'report_schedule', entityId: id, summary: `Sửa lịch báo cáo "${s.name}"` });
    return s;
  }
  async remove(u: AuthUser, id: string) {
    const s = await this.own(u, id);
    await this.prisma.reportSchedule.delete({ where: { id } });
    await this.audit.record(u, { action: 'report_schedule.delete', entityType: 'report_schedule', entityId: id, summary: `Xóa lịch báo cáo "${s.name}"` });
    return { ok: true };
  }
  /** Gửi ngay một bản để xem thử (không tính vào lịch). */
  async sendNow(u: AuthUser, id: string) {
    const s = await this.own(u, id);
    const r = await this.deliver(s, `now-${Date.now()}`);
    if (r.status === 'SKIPPED') throw new ForbiddenException(r.note);
    return { ok: true, emailQueued: r.emailQueued };
  }

  // ───────── nội dung ─────────
  async build(orgId: string, now = new Date()): Promise<MgmtSummary> {
    const tz = await this.settings.tz(orgId); const today = todayIn(tz, now); const T = toDate(today); const T7 = toDate(addDays(today, 7));
    const base = { organizationId: orgId, deletedAt: null, company: { deletedAt: null } } as const;
    const open = { ...base, status: { in: OPEN_STATUSES as any } };
    const [nOpen, nOver, nDue, nDone, byCo, byEmp] = await Promise.all([
      this.prisma.task.count({ where: open }), this.prisma.task.count({ where: { ...open, deadline: { lt: T } } }), this.prisma.task.count({ where: { ...open, deadline: { gte: T, lte: T7 } } }),
      this.prisma.task.count({ where: { ...base, status: { in: DONE_STATUSES as any }, completedAt: { gte: new Date(now.getTime() - 7 * 86_400_000) } } }),
      this.prisma.task.groupBy({ by: ['companyId'], where: { ...open, deadline: { lt: T } }, _count: { _all: true }, orderBy: { _count: { companyId: 'desc' } }, take: 5 }),
      this.prisma.task.groupBy({ by: ['assigneeId'], where: { ...open, deadline: { lt: T } }, _count: { _all: true }, orderBy: { _count: { assigneeId: 'desc' } }, take: 5 }),
    ]);
    const cos = byCo.length ? await this.prisma.company.findMany({ where: { organizationId: orgId, id: { in: byCo.map((r) => r.companyId) } }, select: { id: true, name: true } }) : [];
    const ids = byEmp.map((r) => r.assigneeId).filter((x): x is string => !!x);
    const us = ids.length ? await this.prisma.user.findMany({ where: { organizationId: orgId, id: { in: ids } }, select: { id: true, fullName: true } }) : [];
    return {
      today, open: nOpen, overdue: nOver, due7: nDue, completed7: nDone,
      companies: byCo.map((r) => ({ name: cos.find((c) => c.id === r.companyId)?.name ?? '—', overdue: r._count._all })),
      employees: byEmp.map((r) => ({ name: r.assigneeId ? us.find((x) => x.id === r.assigneeId)?.fullName ?? '—' : 'Chưa giao', overdue: r._count._all })),
    };
  }
  private render(name: string, d: MgmtSummary, who: string) {
    const rows = (a: { name: string; overdue: number }[]) => a.length ? a : [{ name: '—', overdue: 0 }];
    const text = [`Xin chào ${who},`, '', `${name} – ngày ${d.today}`, `• Việc đang mở: ${d.open}`, `• Quá hạn: ${d.overdue}`, `• Đến hạn trong 7 ngày tới: ${d.due7}`, `• Hoàn thành trong 7 ngày qua: ${d.completed7}`, '', 'Doanh nghiệp có nhiều việc quá hạn nhất:', ...rows(d.companies).map((r) => `  - ${r.name}: ${r.overdue}`), '', 'Nhân viên có nhiều việc quá hạn nhất:', ...rows(d.employees).map((r) => `  - ${r.name}: ${r.overdue}`)].join('\n');
    const li = (a: { name: string; overdue: number }[]) => `<ul>${rows(a).map((r) => `<li>${esc(r.name)}: <b>${r.overdue}</b></li>`).join('')}</ul>`;
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0f172a"><p>Xin chào <b>${esc(who)}</b>,</p><p><b>${esc(name)}</b> – ngày ${d.today}</p><table cellpadding="6" style="border-collapse:collapse"><tr><td>Việc đang mở</td><td><b>${d.open}</b></td></tr><tr><td>Quá hạn</td><td><b>${d.overdue}</b></td></tr><tr><td>Đến hạn trong 7 ngày tới</td><td><b>${d.due7}</b></td></tr><tr><td>Hoàn thành trong 7 ngày qua</td><td><b>${d.completed7}</b></td></tr></table><p>Doanh nghiệp có nhiều việc quá hạn nhất:</p>${li(d.companies)}<p>Nhân viên có nhiều việc quá hạn nhất:</p>${li(d.employees)}<p><a href="${process.env.APP_URL ?? 'http://localhost:3000'}/reports">Mở báo cáo trong TaxFlow</a></p></div>`;
    return { text, html };
  }

  /** Người nhận phải còn hoạt động và còn quyền xem báo cáo toàn tổ chức (nội dung là số liệu toàn tổ chức). */
  private async recipient(orgId: string, userId: string) {
    const u = await this.prisma.user.findFirst({ where: { id: userId, organizationId: orgId, deletedAt: null, status: 'ACTIVE', userType: 'STAFF', organization: { status: 'ACTIVE', deletedAt: null } }, include: { role: { include: { permissions: { include: { permission: { select: { key: true } } } } } }, permissionOverrides: true } });
    if (!u) return null;
    const perms = effectivePermissions(u.role.permissions.map((p) => p.permission.key), u.permissionOverrides);
    return perms.has('report:view_all') ? u : null;
  }

  private async deliver(s: { id: string; organizationId: string; userId: string; name: string }, key: string) {
    const u = await this.recipient(s.organizationId, s.userId);
    if (!u) return { status: 'SKIPPED' as const, note: 'Người nhận không còn hoạt động hoặc không còn quyền xem báo cáo toàn tổ chức.', emailQueued: false };
    const d = await this.build(s.organizationId);
    const { text, html } = this.render(s.name, d, u.fullName);
    const emailCfg = await this.prisma.setting.findUnique({ where: { organizationId_key: { organizationId: s.organizationId, key: 'email' } } });
    let emailQueued = false;
    if ((emailCfg?.value as any)?.enabled !== false && (u.preferences as any)?.emailNotifications !== false) {
      const r = await this.prisma.emailOutbox.createMany({ data: [{ organizationId: s.organizationId, userId: u.id, toEmail: u.email, subject: `[TaxFlow] ${s.name} – ${d.today}`, bodyText: text, bodyHtml: html, dedupeKey: `rpt:${s.id}:${key}` }], skipDuplicates: true });
      emailQueued = r.count > 0;
    }
    await this.notif.notify({ orgId: s.organizationId, event: 'report.scheduled', category: 'SYSTEM', userIds: [u.id], title: `${s.name}: ${d.overdue} việc quá hạn, ${d.due7} đến hạn 7 ngày`, body: `Đang mở ${d.open} · hoàn thành 7 ngày qua ${d.completed7}`, link: '/reports', dedupeKey: `rpt:${s.id}:${key}`, force: true });
    return { status: 'SENT' as const, note: null, emailQueued };
  }

  /** Gửi các báo cáo đến hạn (gọi mỗi 10 phút). Mỗi lịch tối đa 1 lần/ngày; nhận quyền gửi bằng cập nhật có điều kiện nên chạy song song vẫn không gửi trùng. */
  async runDue(now = new Date(), orgId?: string) {
    const rows = await this.prisma.reportSchedule.findMany({ where: { active: true, ...(orgId ? { organizationId: orgId } : {}), organization: { status: 'ACTIVE', deletedAt: null } } });
    let sent = 0, skipped = 0;
    const tzCache = new Map<string, string>();
    for (const s of rows) {
      let tz = tzCache.get(s.organizationId); if (!tz) { tz = await this.settings.tz(s.organizationId); tzCache.set(s.organizationId, tz); }
      const lp = localParts(tz, now); const today = todayIn(tz, now);
      const dayOk = s.frequency === 'WEEKLY' ? lp.dow === s.dayOfWeek : Number(today.slice(8, 10)) === s.dayOfMonth;
      if (!dayOk || lp.minutes < s.hour * 60 || s.lastRunKey === today) continue;
      const claim = await this.prisma.reportSchedule.updateMany({ where: { id: s.id, OR: [{ lastRunKey: null }, { lastRunKey: { not: today } }] }, data: { lastRunKey: today } });
      if (claim.count !== 1) continue;
      try {
        const r = await this.deliver(s, today);
        await this.prisma.reportSchedule.update({ where: { id: s.id }, data: { lastRunAt: now, lastStatus: r.status, lastNote: r.note } });
        if (r.status === 'SENT') sent++; else skipped++;
      } catch (e) {
        this.log.error(`Gửi báo cáo định kỳ ${s.id} lỗi: ${e instanceof Error ? e.message : e}`);
        await this.prisma.reportSchedule.update({ where: { id: s.id }, data: { lastRunAt: now, lastStatus: 'FAILED', lastNote: String(e instanceof Error ? e.message : e).slice(0, 300), lastRunKey: null } });
      }
    }
    return { sent, skipped };
  }

  // ───────── tác vụ nền của tổ chức ─────────
  async backgroundJobs(u: AuthUser) {
    const org = { organizationId: u.orgId };
    const since = new Date(Date.now() - 7 * 86_400_000);
    const tally = (rows: { status: string; _count: { _all: number } }[]) => Object.fromEntries(rows.map((r) => [r.status, r._count._all]));
    const [ai, aiFail, imp, impFail, bak, bakFail, tool, toolFail, autoFail, autoOk, sched] = await Promise.all([
      this.prisma.aiJob.groupBy({ by: ['status'], where: { ...org, deletedAt: null, createdAt: { gte: since } }, _count: { _all: true } }),
      this.prisma.aiJob.findMany({ where: { ...org, deletedAt: null, status: 'FAILED' }, orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, inputName: true, error: true, createdAt: true } }),
      this.prisma.importJob.groupBy({ by: ['status'], where: { ...org, createdAt: { gte: since } }, _count: { _all: true } }),
      this.prisma.importJob.findMany({ where: { ...org, status: 'FAILED' }, orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, fileName: true, createdAt: true } }),
      this.prisma.backup.groupBy({ by: ['status'], where: { ...org, createdAt: { gte: since } }, _count: { _all: true } }),
      this.prisma.backup.findMany({ where: { ...org, status: 'FAILED' }, orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, error: true, createdAt: true } }),
      this.prisma.toolJob.groupBy({ by: ['status'], where: { ...org, createdAt: { gte: since } }, _count: { _all: true } }),
      this.prisma.toolJob.findMany({ where: { ...org, status: 'ERROR' }, orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, error: true, createdAt: true } }),
      this.prisma.automationRun.findMany({ where: { ...org, status: 'FAILED', createdAt: { gte: since } }, orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, message: true, createdAt: true } }),
      this.prisma.automationRun.groupBy({ by: ['status'], where: { ...org, createdAt: { gte: since } }, _count: { _all: true } }),
      this.prisma.reportSchedule.groupBy({ by: ['lastStatus'], where: { ...org, active: true }, _count: { _all: true } }),
    ]);
    const f = (rows: any[], pick: (r: any) => string) => rows.map((r) => ({ id: r.id, at: r.createdAt, text: pick(r) }));
    return {
      windowDays: 7,
      kinds: [
        { key: 'ai', label: 'AI / OCR', counts: tally(ai), failures: f(aiFail, (r) => `${r.inputName}: ${r.error ?? 'lỗi'}`) },
        { key: 'imports', label: 'Nhập Excel', counts: tally(imp), failures: f(impFail, (r) => r.fileName) },
        { key: 'backups', label: 'Sao lưu', counts: tally(bak), failures: f(bakFail, (r) => r.error ?? 'lỗi') },
        { key: 'tools', label: 'Công cụ nghiệp vụ', counts: tally(tool), failures: f(toolFail, (r) => r.error ?? 'lỗi') },
        { key: 'automation', label: 'Quy tắc tự động', counts: tally(autoOk), failures: f(autoFail, (r) => r.message ?? 'lỗi') },
        { key: 'reports', label: 'Báo cáo định kỳ (đang bật)', counts: Object.fromEntries(sched.map((r) => [r.lastStatus ?? 'CHƯA GỬI', r._count._all])), failures: [] },
      ],
    };
  }
}

@ApiTags('report-schedules') @ApiBearerAuth() @Controller()
export class ReportSchedulesController {
  constructor(private svc: ReportSchedulesService) {}
  // Nội dung báo cáo là số liệu toàn tổ chức → cần report:view_all; mỗi người chỉ quản lý lịch của chính mình.
  @RequirePerms('report:view_all') @Get('report-schedules') list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }
  @RequirePerms('report:view_all') @Post('report-schedules') create(@CurrentUser() u: AuthUser, @Body() dto: ScheduleDto) { return this.svc.create(u, dto); }
  @RequirePerms('report:view_all') @Put('report-schedules/:id') update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ScheduleUpdateDto) { return this.svc.update(u, id, dto); }
  @RequirePerms('report:view_all') @Delete('report-schedules/:id') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.remove(u, id); }
  @RequirePerms('report:view_all') @Throttle({ default: { limit: 5, ttl: 60_000 } }) @HttpCode(200) @Post('report-schedules/:id/send-now') sendNow(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.sendNow(u, id); }
  @RequirePerms('settings:manage') @Get('system/background-jobs') jobs(@CurrentUser() u: AuthUser) { return this.svc.backgroundJobs(u); }
}

@Module({ controllers: [ReportSchedulesController], providers: [ReportSchedulesService], exports: [ReportSchedulesService] })
export class ReportSchedulesModule {}
