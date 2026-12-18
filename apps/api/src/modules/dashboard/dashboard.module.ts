import { BadRequestException, Controller, ForbiddenException, Get, Module, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Prisma } from '@prisma/client';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';
import { Transform } from 'class-transformer';
import { DONE_STATUSES, OPEN_STATUSES, TASK_GROUP_LABEL, TASK_STATUS_LABEL, addDays, diffDays, todayIn } from '@taxflow/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access.service';
import { AuditService } from '../../common/audit.service';
import { SettingsService } from '../../common/settings.service';
import { RequiredDocsService } from '../../common/required-docs.service';
import { AuthUser } from '../../common/auth.types';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { sendTable } from '../../common/excel.util';
import { fmt, localMidnight, toDate } from '../../common/date.util';
import { IsIsoDate } from '../../common/validators';
import { RiskService } from './risk.service';

class RangeQuery {
  @IsOptional() @IsUUID() periodId?: string;
  @IsOptional() @IsIsoDate() from?: string;
  @IsOptional() @IsIsoDate() to?: string;
  @IsOptional() @IsIn(['json', 'xlsx', 'csv']) format?: string;
  @IsOptional() @IsUUID() companyId?: string;
  /** Chỉ dùng cho báo cáo theo doanh nghiệp / việc quá hạn (JSON). Xuất file luôn đầy đủ. */
  @IsOptional() @Transform(({ value }) => parseInt(value, 10)) @IsInt() @Min(1) page?: number;
  @IsOptional() @Transform(({ value }) => parseInt(value, 10)) @IsInt() @Min(1) @Max(200) pageSize?: number;
}
class RiskQuery {
  @IsOptional() @IsUUID() companyId?: string;
  @IsOptional() @IsIn(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']) minLevel?: string;
  @IsOptional() @Transform(({ value }) => parseInt(value, 10)) @IsInt() @Min(1) @Max(1000) limit?: number;
}
class TrendQuery {
  @IsOptional() @Transform(({ value }) => parseInt(value, 10)) @IsInt() @Min(4) @Max(26) weeks?: number;
  @IsOptional() @IsUUID() companyId?: string;
}
const OPEN = OPEN_STATUSES as any; const DONE = DONE_STATUSES as any;
const TASK_LITE = { id: true, code: true, title: true, status: true, priority: true, deadline: true, company: { select: { id: true, code: true, name: true } }, assignee: { select: { id: true, fullName: true } }, taskType: { select: { name: true, group: true } } } as const;
const lite = (t: any, today: string) => ({ id: t.id, code: t.code, title: t.title, status: t.status, statusLabel: TASK_STATUS_LABEL[t.status as keyof typeof TASK_STATUS_LABEL], priority: t.priority, deadline: fmt(t.deadline), daysLeft: diffDays(fmt(t.deadline)!, today), company: t.company, assignee: t.assignee, taskType: t.taskType?.name });

@ApiTags('dashboard') @ApiBearerAuth() @Controller()
export class DashboardController {
  constructor(private prisma: PrismaService, private access: AccessService, private settings: SettingsService, private risk: RiskService, private docs: RequiredDocsService, private audit: AuditService) {}

  private async ctx(u: AuthUser) { const today = todayIn(await this.settings.tz(u.orgId)); return { today, T: toDate(today), scope: await this.access.taskWhere(u) }; }

  private checkRange(q: RangeQuery) { if (q.from && q.to && q.from > q.to) throw new BadRequestException('Khoảng ngày không hợp lệ (từ ngày sau đến ngày).'); }
  /** Xuất file cần quyền report:export (trước đây chỉ cần report:view nên người không được xuất vẫn tải được qua ?format=) và được ghi nhật ký. */
  private async exportGuard(u: AuthUser, q: RangeQuery, name: string) {
    if (!q.format || q.format === 'json') return false;
    if (!u.permissions.has('report:export')) throw new ForbiddenException('Bạn không có quyền xuất báo cáo.');
    await this.audit.record(u, { action: 'report.export', entityType: 'report', summary: `Xuất báo cáo ${name} (${q.format})${q.periodId ? ' – theo kỳ' : ''}${q.from || q.to ? ` – ${q.from ?? '…'}→${q.to ?? '…'}` : ''}` });
    return true;
  }

  @Get('dashboard/summary') @RequirePerms('dashboard:view')
  async summary(@CurrentUser() u: AuthUser, @Query() q: RangeQuery) {
    const { today, T, scope } = await this.ctx(u);
    const base: Prisma.TaskWhereInput = { AND: [scope, ...(q.periodId ? [{ periodId: q.periodId }] : []), ...(q.companyId ? [{ companyId: q.companyId }] : [])] };
    const c = (w: Prisma.TaskWhereInput) => this.prisma.task.count({ where: { AND: [base, w] } });
    const monthStart = localMidnight(`${today.slice(0, 7)}-01`, await this.settings.tz(u.orgId));
    const [companies, open, overdue, dueToday, due7, review, approval, doneMonth, revision, unassigned, byStatus, byGroupRaw, docsPending] = await Promise.all([
      this.prisma.company.count({ where: { ...(await this.access.companyWhere(u)), status: 'ACTIVE' } }),
      c({ status: { in: OPEN } }), c({ status: { in: OPEN }, deadline: { lt: T } }), c({ status: { in: OPEN }, deadline: T }),
      c({ status: { in: OPEN }, deadline: { gte: T, lte: toDate(addDays(today, 7)) } }),
      c({ status: 'WAITING_REVIEW' }), c({ status: 'WAITING_APPROVAL' }), c({ status: 'COMPLETED', completedAt: { gte: monthStart } }), c({ status: 'NEEDS_REVISION' }), c({ status: { in: OPEN }, assigneeId: null }),
      this.prisma.task.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
      this.prisma.task.groupBy({ by: ['taskTypeId'], where: { AND: [base, { status: { in: OPEN } }] }, _count: { _all: true } }),
      this.prisma.document.count({ where: { AND: [await this.access.documentWhere(u), { status: 'NEEDS_CONFIRMATION' }] } }),
    ]);
    const types = await this.prisma.taskType.findMany({ where: { id: { in: byGroupRaw.map((r) => r.taskTypeId) } }, select: { id: true, group: true } });
    const tg = new Map(types.map((t) => [t.id, t.group])); const byGroup: Record<string, number> = {};
    byGroupRaw.forEach((r) => { const g = tg.get(r.taskTypeId) ?? 'KHAC'; byGroup[g] = (byGroup[g] ?? 0) + r._count._all; });
    const missingIds = await this.docs.missingTaskIds(u.orgId, { limit: 20000 });
    const missingDocs = missingIds.length ? await c({ id: { in: missingIds }, status: { in: OPEN } }) : 0;
    return { today, companies, open, overdue, dueToday, due7, waitingReview: review, waitingApproval: approval, completedThisMonth: doneMonth, needsRevision: revision, unassigned, missingDocs, documentsNeedConfirmation: docsPending,
      byStatus: byStatus.map((s) => ({ status: s.status, label: TASK_STATUS_LABEL[s.status as keyof typeof TASK_STATUS_LABEL], count: s._count._all })),
      byGroup: Object.entries(byGroup).map(([g, n]) => ({ group: g, label: (TASK_GROUP_LABEL as any)[g] ?? g, count: n })) };
  }

  /** Xu hướng theo tuần (thứ Hai → Chủ nhật, theo múi giờ tổ chức): việc tạo mới và việc hoàn thành, trong phạm vi dữ liệu của người dùng. */
  @Get('dashboard/trend') @RequirePerms('dashboard:view')
  async trend(@CurrentUser() u: AuthUser, @Query() q: TrendQuery) {
    const tz = await this.settings.tz(u.orgId); const { today, scope } = await this.ctx(u);
    const weeks = q.weeks ?? 12;
    const dow = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; // 0 = thứ Hai
    const first = addDays(today, -dow - 7 * (weeks - 1));
    const base: Prisma.TaskWhereInput = { AND: [scope, ...(q.companyId ? [{ companyId: q.companyId }] : [])] };
    const out = await Promise.all(Array.from({ length: weeks }, async (_, i) => {
      const start = addDays(first, 7 * i); const next = addDays(start, 7); const gte = localMidnight(start, tz); const lt = localMidnight(next, tz);
      const [created, completed] = await Promise.all([
        this.prisma.task.count({ where: { AND: [base, { createdAt: { gte, lt } }] } }),
        this.prisma.task.count({ where: { AND: [base, { status: { in: DONE }, completedAt: { gte, lt } }] } }),
      ]);
      return { start, label: `${start.slice(8, 10)}/${start.slice(5, 7)}`, created, completed, current: start <= today && today < next };
    }));
    return { weeks: out };
  }

  /** Smart Home – trả lời 5 câu hỏi quan trọng nhất của người dùng hôm nay. */
  @Get('dashboard/smart-home') @RequirePerms('dashboard:view')
  async smartHome(@CurrentUser() u: AuthUser) {
    const { today, T, scope } = await this.ctx(u);
    const mine: Prisma.TaskWhereInput = { AND: [scope, { status: { in: OPEN } }, { OR: [{ assigneeId: u.id }, { reviewerId: u.id, status: 'WAITING_REVIEW' }, { approverId: u.id, status: 'WAITING_APPROVAL' }] }] };
    const [todo, soon, risky, missingIds, load] = await Promise.all([
      this.prisma.task.findMany({ where: { AND: [mine, { deadline: { lte: T } }] }, orderBy: [{ deadline: 'asc' }, { priority: 'desc' }], take: 15, select: TASK_LITE }),
      this.prisma.task.findMany({ where: { AND: [scope, { status: { in: OPEN } }, { deadline: { gt: T, lte: toDate(addDays(today, 3)) } }] }, orderBy: { deadline: 'asc' }, take: 15, select: TASK_LITE }),
      this.risk.companies(u),
      this.docs.missingTaskIds(u.orgId, { limit: 2000 }),
      this.workload(u),
    ]);
    const missingTasks = missingIds.length ? await this.prisma.task.findMany({ where: { AND: [scope, { id: { in: missingIds } }] }, orderBy: { deadline: 'asc' }, take: 10, select: TASK_LITE }) : [];
    const st = await this.docs.statusFor(u.orgId, missingTasks.map((t) => t.id));
    return {
      today,
      q1_today: { question: 'Hôm nay tôi cần làm gì?', items: todo.map((t) => lite(t, today)) },
      q2_soon: { question: 'Việc nào sắp trễ?', items: soon.map((t) => lite(t, today)) },
      q3_risk: { question: 'Doanh nghiệp nào đang rủi ro?', items: risky.filter((r) => r.level !== 'LOW').slice(0, 5) },
      q4_missing: { question: 'Hồ sơ nào đang thiếu?', items: missingTasks.map((t) => ({ ...lite(t, today), missing: st.get(t.id)?.missing.map((m) => m.label) ?? [] })) },
      q5_load: { question: 'Ai đang quá tải?', items: load.filter((x) => x.overloaded).slice(0, 5) },
    };
  }

  @Get('dashboard/command-center') @RequirePerms('report:view')
  async commandCenter(@CurrentUser() u: AuthUser) {
    const { today, T, scope } = await this.ctx(u);
    const w = (x: Prisma.TaskWhereInput) => ({ AND: [scope, x] });
    const [overdue, review, approval, unassigned, risk, load] = await Promise.all([
      this.prisma.task.findMany({ where: w({ status: { in: OPEN }, deadline: { lt: T } }), orderBy: { deadline: 'asc' }, take: 20, select: TASK_LITE }),
      this.prisma.task.findMany({ where: w({ status: 'WAITING_REVIEW' }), orderBy: { updatedAt: 'asc' }, take: 20, select: TASK_LITE }),
      this.prisma.task.findMany({ where: w({ status: 'WAITING_APPROVAL' }), orderBy: { updatedAt: 'asc' }, take: 20, select: TASK_LITE }),
      this.prisma.task.findMany({ where: w({ status: { in: OPEN }, assigneeId: null }), orderBy: { deadline: 'asc' }, take: 20, select: TASK_LITE }),
      this.risk.companies(u), this.workload(u),
    ]);
    return { today, overdue: overdue.map((t) => lite(t, today)), waitingReview: review.map((t) => lite(t, today)), waitingApproval: approval.map((t) => lite(t, today)), unassigned: unassigned.map((t) => lite(t, today)), riskCompanies: risk.filter((r) => r.level !== 'LOW').slice(0, 15), overloaded: load.filter((x) => x.overloaded) };
  }

  @Get('dashboard/risk') @RequirePerms('dashboard:view')
  async riskList(@CurrentUser() u: AuthUser, @Query() q: RiskQuery) {
    // Mặc định trả đủ danh sách (tương thích cũ). minLevel/limit giúp bảng điều khiển không phải tải hàng trăm KB doanh nghiệp rủi ro thấp.
    const rank: Record<string, number> = { LOW: 0, MEDIUM: 1, HIGH: 2, CRITICAL: 3 };
    let rows = await this.risk.companies(u, q.companyId ? { companyIds: [q.companyId] } : {});
    if (q.minLevel) rows = rows.filter((r) => rank[r.level] >= rank[q.minLevel!]);
    if (q.limit) rows = rows.slice(0, q.limit);
    return rows;
  }

  /** Workload & Capacity: số việc mở, quá hạn, sắp đến hạn, số công ty phụ trách so với năng lực cấu hình. */
  async workload(u: AuthUser, limit = 500) {
    const { today, T } = await this.ctx(u); const cap = await this.settings.get(u.orgId, 'capacity'); const wl = await this.settings.get(u.orgId, 'workload');
    let userFilter: Prisma.UserWhereInput = {};
    if (!u.permissions.has('report:view_all')) {
      if (u.dataScope === 'TEAM') userFilter = { OR: [{ id: u.id }, { teamMemberships: { some: { team: { members: { some: { userId: u.id } } } } } }] };
      else if (u.dataScope === 'DEPARTMENT') userFilter = { id: { in: [u.id, ...(await this.access.departmentUserIds(u.orgId, u.id))] } };
      else if (u.dataScope !== 'ALL') userFilter = { id: u.id };
    }
    const users = await this.prisma.user.findMany({ where: { organizationId: u.orgId, deletedAt: null, status: 'ACTIVE', userType: 'STAFF', ...userFilter }, select: { id: true, fullName: true, role: { select: { name: true } } }, take: limit });
    const ids = users.map((x) => x.id); const open = { organizationId: u.orgId, deletedAt: null, status: { in: OPEN }, assigneeId: { in: ids } } as Prisma.TaskWhereInput;
    const gb = async (extra: Prisma.TaskWhereInput) => new Map((await this.prisma.task.groupBy({ by: ['assigneeId'], where: { AND: [open, extra] }, _count: { _all: true } })).map((r) => [r.assigneeId!, r._count._all]));
    const [o, od, d7, rv, comp] = await Promise.all([gb({}), gb({ deadline: { lt: T } }), gb({ deadline: { gte: T, lte: toDate(addDays(today, 7)) } }), this.prisma.task.groupBy({ by: ['reviewerId'], where: { organizationId: u.orgId, deletedAt: null, status: 'WAITING_REVIEW', reviewerId: { in: ids } }, _count: { _all: true } }),
      this.prisma.companyMember.groupBy({ by: ['userId'], where: { organizationId: u.orgId, userId: { in: ids }, memberRole: { in: ['PRIMARY', 'ASSISTANT'] } }, _count: { _all: true } })]);
    const rvm = new Map(rv.map((r) => [r.reviewerId!, r._count._all])); const cm = new Map(comp.map((r) => [r.userId, r._count._all]));
    return users.map((x) => {
      const n = o.get(x.id) ?? 0; const over = od.get(x.id) ?? 0; const s7 = d7.get(x.id) ?? 0; const cmp = cm.get(x.id) ?? 0;
      const util = Math.round((n / cap.maxTasksPerUser) * 100);
      const reasons = [n > wl.overloadOpenTasks && `${n} việc đang mở (> ${wl.overloadOpenTasks})`, over > cap.maxOverduePerUser && `${over} việc quá hạn`, s7 > cap.maxDeadlines7dPerUser && `${s7} deadline trong 7 ngày`, cmp > cap.maxCompaniesPerUser && `${cmp} doanh nghiệp phụ trách`].filter(Boolean) as string[];
      return { userId: x.id, fullName: x.fullName, role: x.role.name, openTasks: n, overdue: over, due7: s7, waitingMyReview: rvm.get(x.id) ?? 0, companies: cmp, utilization: util, overloaded: reasons.length > 0, reasons };
    }).sort((a, b) => b.utilization - a.utilization);
  }
  @Get('reports/workload') @RequirePerms('report:view')
  async workloadReport(@CurrentUser() u: AuthUser, @Query() q: RangeQuery, @Res() res: Response) {
    const exp = await this.exportGuard(u, q, 'khối lượng công việc');
    const rows = await this.workload(u);
    if (exp) return sendTable(res, q.format, 'khoi-luong-cong-viec', [{ header: 'Nhân viên', key: 'fullName', width: 28 }, { header: 'Vai trò', key: 'role' }, { header: 'Việc đang mở', key: 'openTasks' }, { header: 'Quá hạn', key: 'overdue' }, { header: 'Hạn 7 ngày', key: 'due7' }, { header: 'Doanh nghiệp', key: 'companies' }, { header: '% công suất', key: 'utilization' }, { header: 'Quá tải', key: 'flag' }], rows.map((r) => ({ ...r, flag: r.overloaded ? r.reasons.join('; ') : '' })));
    return res.json(rows);
  }

  // ───────── Reports ─────────
  private periodRange(q: RangeQuery): Prisma.TaskWhereInput { return { ...(q.periodId ? { periodId: q.periodId } : {}), ...(q.from || q.to ? { deadline: { ...(q.from ? { gte: toDate(q.from) } : {}), ...(q.to ? { lte: toDate(q.to) } : {}) } } : {}) }; }

  /** Số việc hoàn thành đúng hạn & số ngày xử lý trung bình, tính trên CÙNG tập việc (phạm vi + kỳ/khoảng ngày) với các cột khác của báo cáo; ngày theo múi giờ tổ chức. */
  private async onTimeStats(where: Prisma.TaskWhereInput, tz: string) {
    const rows = await this.prisma.task.findMany({ where: { AND: [where, { status: { in: ['COMPLETED', 'LOCKED'] }, completedAt: { not: null } }] }, select: { assigneeId: true, completedAt: true, deadline: true, assignedDate: true }, take: 200_000 });
    const acc = new Map<string, { n: number; sum: number; cnt: number }>();
    for (const r of rows) {
      if (!r.assigneeId) continue;
      const day = todayIn(tz, r.completedAt!); const a = acc.get(r.assigneeId) ?? { n: 0, sum: 0, cnt: 0 };
      a.cnt++; a.sum += Math.max(0, diffDays(day, fmt(r.assignedDate)!)); if (day <= fmt(r.deadline)!) a.n++;
      acc.set(r.assigneeId, a);
    }
    return [...acc].map(([assigneeId, a]) => ({ assigneeId, n: a.n, avg: a.cnt ? a.sum / a.cnt : 0 }));
  }

  @Get('reports/employees') @RequirePerms('report:view')
  async employees(@CurrentUser() u: AuthUser, @Query() q: RangeQuery, @Res() res: Response) {
    this.checkRange(q); const exp = await this.exportGuard(u, q, 'hiệu suất nhân viên');
    const { T, scope } = await this.ctx(u); const tz = await this.settings.tz(u.orgId);
    const users = await this.workload(u); const ids = users.map((x) => x.userId);
    const where: Prisma.TaskWhereInput = { AND: [scope, this.periodRange(q), { assigneeId: { in: ids } }, { status: { not: 'CANCELLED' } }] };
    const [tot, done, onTime, over] = await Promise.all([
      this.prisma.task.groupBy({ by: ['assigneeId'], where, _count: { _all: true } }),
      this.prisma.task.groupBy({ by: ['assigneeId'], where: { AND: [where, { status: { in: ['COMPLETED', 'LOCKED'] } }] }, _count: { _all: true } }),
      this.onTimeStats(where, tz),
      this.prisma.task.groupBy({ by: ['assigneeId'], where: { AND: [where, { status: { in: OPEN }, deadline: { lt: T } }] }, _count: { _all: true } }),
    ]);
    const m = (a: { assigneeId: string | null; _count: { _all: number } }[]) => new Map(a.map((r) => [r.assigneeId!, r._count._all]));
    const [tm, dm, om] = [m(tot), m(done), m(over)]; const ot = new Map(onTime.map((r) => [r.assigneeId, r]));
    const rows = users.map((x) => { const t = tm.get(x.userId) ?? 0; const d = dm.get(x.userId) ?? 0; const on = ot.get(x.userId)?.n ?? 0; return { userId: x.userId, fullName: x.fullName, role: x.role, total: t, completed: d, open: t - d, overdue: om.get(x.userId) ?? 0, completionRate: t ? Math.round((d / t) * 100) : 0, onTimeRate: d ? Math.round((Math.min(on, d) / d) * 100) : 0, avgDays: Math.round((ot.get(x.userId)?.avg ?? 0) * 10) / 10, companies: x.companies }; });
    if (exp) return sendTable(res, q.format, 'bao-cao-nhan-vien', [{ header: 'Nhân viên', key: 'fullName', width: 28 }, { header: 'Tổng việc', key: 'total' }, { header: 'Hoàn thành', key: 'completed' }, { header: 'Đang mở', key: 'open' }, { header: 'Quá hạn', key: 'overdue' }, { header: '% hoàn thành', key: 'completionRate' }, { header: '% đúng hạn', key: 'onTimeRate' }, { header: 'TB ngày xử lý', key: 'avgDays' }, { header: 'Doanh nghiệp', key: 'companies' }], rows);
    return res.json(rows);
  }

  @Get('reports/companies') @RequirePerms('report:view')
  async companiesReport(@CurrentUser() u: AuthUser, @Query() q: RangeQuery, @Res() res: Response) {
    this.checkRange(q); const exp = await this.exportGuard(u, q, 'theo doanh nghiệp');
    const { T, scope } = await this.ctx(u);
    const where: Prisma.TaskWhereInput = { AND: [scope, this.periodRange(q), { status: { not: 'CANCELLED' } }, ...(q.companyId ? [{ companyId: q.companyId }] : [])] };
    const [tot, done, over] = await Promise.all([
      this.prisma.task.groupBy({ by: ['companyId'], where, _count: { _all: true } }),
      this.prisma.task.groupBy({ by: ['companyId'], where: { AND: [where, { status: { in: ['COMPLETED', 'LOCKED'] } }] }, _count: { _all: true } }),
      this.prisma.task.groupBy({ by: ['companyId'], where: { AND: [where, { status: { in: OPEN }, deadline: { lt: T } }] }, _count: { _all: true } }),
    ]);
    const risk = new Map((await this.risk.companies(u)).map((r) => [r.companyId, r]));
    const comps = await this.prisma.company.findMany({ where: { id: { in: tot.map((t) => t.companyId) }, organizationId: u.orgId }, select: { id: true, code: true, name: true, taxCode: true } });
    const dm = new Map(done.map((r) => [r.companyId, r._count._all])); const om = new Map(over.map((r) => [r.companyId, r._count._all])); const tm = new Map(tot.map((r) => [r.companyId, r._count._all]));
    const rows = comps.map((c) => { const t = tm.get(c.id) ?? 0; const d = dm.get(c.id) ?? 0; const r = risk.get(c.id); return { companyId: c.id, code: c.code, name: c.name, taxCode: c.taxCode, total: t, completed: d, open: t - d, overdue: om.get(c.id) ?? 0, completionRate: t ? Math.round((d / t) * 100) : 0, riskScore: r?.score ?? 0, riskLevel: r?.level ?? 'LOW', health: r?.health ?? 100 }; }).sort((a, b) => b.riskScore - a.riskScore);
    if (exp) return sendTable(res, q.format, 'bao-cao-doanh-nghiep', [{ header: 'Mã', key: 'code' }, { header: 'Doanh nghiệp', key: 'name', width: 36 }, { header: 'MST', key: 'taxCode', width: 16 }, { header: 'Tổng việc', key: 'total' }, { header: 'Hoàn thành', key: 'completed' }, { header: 'Đang mở', key: 'open' }, { header: 'Quá hạn', key: 'overdue' }, { header: '% hoàn thành', key: 'completionRate' }, { header: 'Điểm rủi ro', key: 'riskScore' }, { header: 'Sức khỏe', key: 'health' }], rows);
    if (!q.page && !q.pageSize) return res.json(rows); // tương thích cũ: không phân trang
    const pg = Math.max(q.page ?? 1, 1); const ps = Math.min(q.pageSize ?? 50, 200);
    const sum = rows.reduce((a, r) => ({ total: a.total + r.total, completed: a.completed + r.completed, overdue: a.overdue + r.overdue }), { total: 0, completed: 0, overdue: 0 });
    return res.json({ items: rows.slice((pg - 1) * ps, pg * ps), total: rows.length, page: pg, pageSize: ps, sum });
  }

  @Get('reports/management') @RequirePerms('report:view')
  async management(@CurrentUser() u: AuthUser, @Query() q: RangeQuery, @Res() res: Response) {
    this.checkRange(q); const exp = await this.exportGuard(u, q, 'tổng quan quản lý');
    const { today, T, scope } = await this.ctx(u);
    const whereAll: Prisma.TaskWhereInput = { AND: [scope, this.periodRange(q), ...(q.companyId ? [{ companyId: q.companyId }] : [])] };
    const where: Prisma.TaskWhereInput = { AND: [whereAll, { status: { not: 'CANCELLED' } }] }; // việc đã hủy không tính vào tổng/hoàn thành/đang mở
    const [byStatus, byType, overdue, total] = await Promise.all([
      this.prisma.task.groupBy({ by: ['status'], where: whereAll, _count: { _all: true } }), this.prisma.task.groupBy({ by: ['taskTypeId', 'status'], where, _count: { _all: true } }),
      this.prisma.task.count({ where: { AND: [where, { status: { in: OPEN }, deadline: { lt: T } }] } }), this.prisma.task.count({ where }),
    ]);
    const types = await this.prisma.taskType.findMany({ where: { organizationId: u.orgId }, select: { id: true, name: true, group: true } }); const tn = new Map(types.map((t) => [t.id, t]));
    const agg = new Map<string, { name: string; total: number; completed: number; open: number }>();
    for (const r of byType) { const t = tn.get(r.taskTypeId); const a = agg.get(r.taskTypeId) ?? { name: t?.name ?? '?', total: 0, completed: 0, open: 0 }; a.total += r._count._all; if (['COMPLETED', 'LOCKED'].includes(r.status)) a.completed += r._count._all; else a.open += r._count._all; agg.set(r.taskTypeId, a); }
    const cancelled = byStatus.filter((s) => s.status === 'CANCELLED').reduce((n, r) => n + r._count._all, 0);
    const doneN = byStatus.filter((s) => ['COMPLETED', 'LOCKED'].includes(s.status)).reduce((s, r) => s + r._count._all, 0);
    const rows = [...agg.values()].sort((a, b) => b.total - a.total).map((r) => ({ ...r, completionRate: r.total ? Math.round((r.completed / r.total) * 100) : 0 }));
    if (exp) return sendTable(res, q.format, 'bao-cao-quan-tri', [{ header: 'Loại công việc', key: 'name', width: 36 }, { header: 'Tổng', key: 'total' }, { header: 'Hoàn thành', key: 'completed' }, { header: 'Đang mở', key: 'open' }, { header: '% hoàn thành', key: 'completionRate' }], rows);
    return res.json({ today, total, completed: doneN, cancelled, overdue, completionRate: total ? Math.round((doneN / total) * 100) : 0, byStatus: byStatus.map((s) => ({ status: s.status, label: TASK_STATUS_LABEL[s.status as keyof typeof TASK_STATUS_LABEL], count: s._count._all })), byType: rows });
  }

  /** Tiến độ theo kỳ kê khai: mỗi kỳ bao nhiêu việc, hoàn thành, quá hạn (việc đã hủy không tính). */
  @Get('reports/periods') @RequirePerms('report:view')
  async periodsReport(@CurrentUser() u: AuthUser, @Query() q: RangeQuery, @Res() res: Response) {
    const exp = await this.exportGuard(u, q, 'tiến độ theo kỳ');
    const { T, scope } = await this.ctx(u);
    const where: Prisma.TaskWhereInput = { AND: [scope, { status: { not: 'CANCELLED' } }, ...(q.companyId ? [{ companyId: q.companyId }] : [])] };
    const [tot, done, over, periods] = await Promise.all([
      this.prisma.task.groupBy({ by: ['periodId'], where, _count: { _all: true } }),
      this.prisma.task.groupBy({ by: ['periodId'], where: { AND: [where, { status: { in: ['COMPLETED', 'LOCKED'] } }] }, _count: { _all: true } }),
      this.prisma.task.groupBy({ by: ['periodId'], where: { AND: [where, { status: { in: OPEN }, deadline: { lt: T } }] }, _count: { _all: true } }),
      this.prisma.taxPeriod.findMany({ where: { organizationId: u.orgId, deletedAt: null }, select: { id: true, label: true, type: true, year: true, index: true, startDate: true, isClosed: true } }),
    ]);
    const m = (a: { periodId: string; _count: { _all: number } }[]) => new Map(a.map((r) => [r.periodId, r._count._all]));
    const [tm, dm, om] = [m(tot), m(done), m(over)];
    const rows = periods.filter((p) => tm.has(p.id)).sort((a, b) => b.startDate.getTime() - a.startDate.getTime()).map((p) => { const t = tm.get(p.id) ?? 0; const d = dm.get(p.id) ?? 0; return { periodId: p.id, label: p.label, type: p.type, year: p.year, index: p.index, isClosed: p.isClosed, total: t, completed: d, open: t - d, overdue: om.get(p.id) ?? 0, completionRate: t ? Math.round((d / t) * 100) : 0 }; });
    if (exp) return sendTable(res, q.format, 'bao-cao-theo-ky', [{ header: 'Kỳ', key: 'label', width: 22 }, { header: 'Đã đóng', key: 'closed' }, { header: 'Tổng việc', key: 'total' }, { header: 'Hoàn thành', key: 'completed' }, { header: 'Đang mở', key: 'open' }, { header: 'Quá hạn', key: 'overdue' }, { header: '% hoàn thành', key: 'completionRate' }], rows.map((r) => ({ ...r, closed: r.isClosed ? 'Có' : '' })));
    return res.json(rows);
  }

  /** Danh sách việc đang quá hạn (chi tiết), mới trễ lâu nhất lên đầu. JSON phân trang; xuất file tối đa 20.000 dòng. */
  @Get('reports/overdue') @RequirePerms('report:view')
  async overdueReport(@CurrentUser() u: AuthUser, @Query() q: RangeQuery, @Res() res: Response) {
    this.checkRange(q); const exp = await this.exportGuard(u, q, 'việc quá hạn');
    const { today, T, scope } = await this.ctx(u);
    const where: Prisma.TaskWhereInput = { AND: [scope, this.periodRange(q), { status: { in: OPEN }, deadline: { lt: T } }, ...(q.companyId ? [{ companyId: q.companyId }] : [])] };
    const select = { id: true, code: true, title: true, status: true, priority: true, deadline: true, company: { select: { id: true, name: true, taxCode: true } }, assignee: { select: { fullName: true } }, period: { select: { label: true } } } as const;
    const map = (t: any) => ({ id: t.id, code: t.code, title: t.title, status: t.status, statusLabel: TASK_STATUS_LABEL[t.status as keyof typeof TASK_STATUS_LABEL], priority: t.priority, deadline: fmt(t.deadline)!, daysOverdue: -diffDays(fmt(t.deadline)!, today), company: t.company, companyName: t.company.name, taxCode: t.company.taxCode, assignee: t.assignee?.fullName ?? '(chưa giao)', period: t.period?.label ?? '' });
    if (exp) {
      const rows = (await this.prisma.task.findMany({ where, select, orderBy: [{ deadline: 'asc' }, { id: 'asc' }], take: 20_000 })).map(map);
      return sendTable(res, q.format, 'viec-qua-han', [{ header: 'Mã', key: 'code' }, { header: 'Công việc', key: 'title', width: 40 }, { header: 'Doanh nghiệp', key: 'companyName', width: 32 }, { header: 'MST', key: 'taxCode', width: 16 }, { header: 'Kỳ', key: 'period' }, { header: 'Người làm', key: 'assignee', width: 22 }, { header: 'Hạn', key: 'deadline' }, { header: 'Trễ (ngày)', key: 'daysOverdue' }, { header: 'Trạng thái', key: 'statusLabel' }, { header: 'Ưu tiên', key: 'priority' }], rows);
    }
    const pg = Math.max(q.page ?? 1, 1); const ps = Math.min(q.pageSize ?? 50, 200);
    const [items, total] = await Promise.all([this.prisma.task.findMany({ where, select, orderBy: [{ deadline: 'asc' }, { id: 'asc' }], take: ps, skip: (pg - 1) * ps }), this.prisma.task.count({ where })]);
    return res.json({ items: items.map(map), total, page: pg, pageSize: ps });
  }
}

@Module({ controllers: [DashboardController], providers: [RiskService], exports: [RiskService] })
export class DashboardModule {}
