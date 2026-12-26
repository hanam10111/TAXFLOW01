import { forEachGrouped } from '../../common/concurrency';
import { randomUUID } from 'crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma, TaskStatus } from '@prisma/client';
import { DONE_STATUSES, OPEN_STATUSES, TASK_STATUSES, TASK_STATUS_LABEL, addDays, deadlineLevel, diffDays } from '@taxflow/shared';
import { PrismaService, Tx } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { AccessService } from '../../common/access.service';
import { CounterService } from '../../common/counter.service';
import { SettingsService } from '../../common/settings.service';
import { RequiredDocsService } from '../../common/required-docs.service';
import { NotificationsService } from '../../common/notifications.service';
import { AuthUser } from '../../common/auth.types';
import { Events } from '../../common/events';
import { csv, orderBy, pageOf, paging } from '../../common/pagination';
import { fmt, toDate, today } from '../../common/date.util';
import { normQ, searchCompanyIds, searchTaskIds } from '../../common/search.util';
import { periodWhere } from '../tax-periods/period-filter';
import { WorkflowEngine } from './workflow-engine.service';
import { instantiateChecklist } from './checklist.util';
import { BoardQuery, BulkTaskDto, CreateTaskDto, GanttQuery, StatusDto, TaskQuery, UpdateTaskDto, WorkloadQuery } from './tasks.dto';
import { compileFilter, parseFilter } from './task-filter';

const OPEN = OPEN_STATUSES as unknown as TaskStatus[];

export interface TaskCtx { orgId: string; actor?: AuthUser | null; actorName?: string }

@Injectable()
export class TasksService {
  constructor(
    private prisma: PrismaService, private audit: AuditService, private access: AccessService, private counter: CounterService, private settings: SettingsService,
    private docs: RequiredDocsService, private engine: WorkflowEngine, private notif: NotificationsService, private events: EventEmitter2,
  ) {}

  // ───────────────────────── filters ─────────────────────────
  async buildWhere(u: AuthUser, q: Partial<TaskQuery>): Promise<Prisma.TaskWhereInput> {
    const and: Prisma.TaskWhereInput[] = [await this.access.taskWhere(u)];
    const tz = await this.settings.tz(u.orgId);
    const t0 = today(tz);

    const companyIds = csv(q.companyId); if (companyIds) and.push({ companyId: { in: companyIds } });
    const group = csv(q.groupName); if (group) and.push({ company: { groupName: { in: group } } });
    const cTags = csv(q.companyTagIds); if (cTags) and.push({ company: { tags: { some: { tagId: { in: cTags } } } } });
    const pw = periodWhere({ periodIds: csv(q.periodIds), periodType: q.periodType, year: q.year, periodIndex: q.periodIndex, from: q.from, to: q.to });
    if (pw) and.push({ period: pw });

    const statuses = csv(q.status);
    if (statuses) {
      const parts: Prisma.TaskWhereInput[] = []; const normal: TaskStatus[] = [];
      for (const s of statuses) {
        if (s === 'OVERDUE') parts.push({ status: { in: OPEN }, deadline: { lt: toDate(t0) } });
        else if (s === 'AT_RISK') parts.push({ OR: [{ status: { in: OPEN }, deadline: { gte: toDate(t0), lte: toDate(addDays(t0, 3)) }, progress: { lt: 60 } }, { status: 'WAITING_DOCS', deadline: { gte: toDate(t0), lte: toDate(addDays(t0, 7)) } }] });
        else if (s === 'OPEN') parts.push({ status: { in: OPEN } });
        else if (s === 'DONE') parts.push({ status: { in: ['COMPLETED', 'LOCKED'] } });
        else if ((TASK_STATUSES as readonly string[]).includes(s)) normal.push(s as TaskStatus);
      }
      if (normal.length) parts.push({ status: { in: normal } });
      if (parts.length) and.push({ OR: parts });
    }
    const asg = csv(q.assigneeId); if (asg) and.push({ assigneeId: { in: asg } });
    const rev = csv(q.reviewerId); if (rev) and.push({ reviewerId: { in: rev } });
    const apr = csv(q.approverId); if (apr) and.push({ approverId: { in: apr } });
    if (q.mine === 'true') and.push({ OR: [{ assigneeId: u.id }, { reviewerId: u.id }, { approverId: u.id }] });
    if (q.unassigned === 'true') and.push({ assigneeId: null, status: { in: OPEN } });
    if (q.noReviewer === 'true') and.push({ reviewerId: null, status: { in: OPEN } });
    const tg = csv(q.taskGroup); if (tg) and.push({ taskType: { group: { in: tg as any } } });
    const tt = csv(q.taskTypeId); if (tt) and.push({ taskTypeId: { in: tt } });
    const pr = csv(q.priority); if (pr) and.push({ priority: { in: pr as any } });
    const tags = csv(q.tagIds); if (tags) and.push({ tags: { some: { tagId: { in: tags } } } });

    const adv = parseFilter(q.filter); if (adv) { const w = compileFilter(adv, u.id, t0); if (Object.keys(w).length) and.push(w); }

    const dl = csv(q.deadline);
    if (dl) {
      const parts: Prisma.TaskWhereInput[] = dl.map((p) => {
        switch (p) {
          case 'today': return { deadline: toDate(t0) };
          case 'tomorrow': return { deadline: toDate(addDays(t0, 1)) };
          case '3d': return { deadline: { gte: toDate(t0), lte: toDate(addDays(t0, 3)) } };
          case '7d': return { deadline: { gte: toDate(t0), lte: toDate(addDays(t0, 7)) } };
          case '30d': return { deadline: { gte: toDate(t0), lte: toDate(addDays(t0, 30)) } };
          case 'overdue': return { deadline: { lt: toDate(t0) }, status: { in: OPEN } };
          default: return {};
        }
      });
      and.push({ OR: parts });
    }
    if (q.deadlineFrom) and.push({ deadline: { gte: toDate(q.deadlineFrom) } });
    if (q.deadlineTo) and.push({ deadline: { lte: toDate(q.deadlineTo) } });
    if (q.missingDocs === 'true') and.push({ id: { in: await this.docs.missingTaskIds(u.orgId) } });

    if (q.q && normQ(q.q)) {
      const [taskIds, companyIds2] = await Promise.all([searchTaskIds(this.prisma, u.orgId, q.q), searchCompanyIds(this.prisma, u.orgId, q.q)]);
      and.push({ OR: [{ id: { in: taskIds } }, { companyId: { in: companyIds2 } }] });
    }
    return { AND: and };
  }

  private order(q: TaskQuery): Prisma.TaskOrderByWithRelationInput[] {
    const o = orderBy(q, {
      deadline: (d) => [{ deadline: d }, { priority: 'desc' }], priority: (d) => [{ priority: d }, { deadline: 'asc' }], createdAt: (d) => [{ createdAt: d }], status: (d) => [{ status: d }, { deadline: 'asc' }],
      title: (d) => [{ title: d }], code: (d) => [{ code: d }], progress: (d) => [{ progress: d }], company: (d) => [{ company: { name: d } }], assignee: (d) => [{ assignee: { fullName: d } }],
    }, [{ deadline: 'asc' }, { priority: 'desc' }]);
    return [...o, { id: 'asc' }];
  }

  private readonly listSelect = {
    id: true, code: true, title: true, status: true, priority: true, progress: true, deadline: true, assignedDate: true, version: true, companyId: true, periodId: true, createdAt: true,
    company: { select: { id: true, code: true, name: true, taxCode: true } }, period: { select: { id: true, label: true } },
    taskType: { select: { id: true, name: true, group: true, color: true } },
    assignee: { select: { id: true, fullName: true } }, reviewer: { select: { id: true, fullName: true } }, approver: { select: { id: true, fullName: true } },
    tags: { select: { tag: { select: { id: true, name: true, color: true } } } },
  } satisfies Prisma.TaskSelect;

  private async decorate(orgId: string, rows: any[]) {
    const tz = await this.settings.tz(orgId);
    const t0 = today(tz);
    const ids = rows.map((r) => r.id);
    const [docs, cl] = await Promise.all([
      this.docs.statusFor(orgId, ids),
      ids.length ? this.prisma.checklistItem.groupBy({ by: ['taskId', 'status'], where: { taskId: { in: ids } }, _count: { _all: true } }) : [],
    ]);
    const clMap = new Map<string, { done: number; total: number }>();
    for (const g of cl) {
      const e = clMap.get(g.taskId) ?? { done: 0, total: 0 };
      if (g.status !== 'NOT_APPLICABLE') { e.total += g._count._all; if (g.status === 'DONE') e.done += g._count._all; }
      clMap.set(g.taskId, e);
    }
    return rows.map((r) => {
      const dl = fmt(r.deadline)!;
      const done = DONE_STATUSES.includes(r.status);
      const dayDiff = diffDays(dl, t0);
      const d = docs.get(r.id);
      return {
        ...r, tags: r.tags?.map((t: any) => t.tag), deadline: dl, assignedDate: fmt(r.assignedDate),
        daysLeft: done ? null : dayDiff, level: deadlineLevel(dl, t0, done), overdue: !done && dayDiff < 0,
        docs: { required: d?.required ?? 0, present: d?.present ?? 0, missing: d?.missing ?? [] }, checklist: clMap.get(r.id) ?? { done: 0, total: 0 },
      };
    });
  }

  async list(u: AuthUser, q: TaskQuery) {
    const p = paging(q);
    const where = await this.buildWhere(u, q);
    const [rows, total] = await Promise.all([
      this.prisma.task.findMany({ where, take: p.take, skip: p.skip, select: this.listSelect, orderBy: this.order(q) }),
      this.prisma.task.count({ where }),
    ]);
    return pageOf(await this.decorate(u.orgId, rows), total, p);
  }


  // ───────────────────────── các chế độ xem: Kanban / Timeline / Workload ─────────────────────────
  /** Kanban: đếm ĐỦ theo từng trạng thái (không bị giới hạn trang) + N việc đầu mỗi cột; "xem thêm" dùng GET /tasks?status=… */
  async board(u: AuthUser, q: BoardQuery) {
    const where = await this.buildWhere(u, q);
    const per = q.perColumn ?? 30;
    const counts = await this.prisma.task.groupBy({ by: ['status'], where, _count: { _all: true } });
    const total = new Map(counts.map((c) => [c.status as string, c._count._all]));
    const order = this.order(q);
    const columns = await Promise.all(TASK_STATUSES.map(async (status) => {
      const n = total.get(status) ?? 0;
      if (!n) return { status, total: 0, items: [] as any[] };
      const rows = await this.prisma.task.findMany({ where: { AND: [where, { status }] }, take: per, select: this.listSelect, orderBy: order });
      return { status, total: n, items: await this.decorate(u.orgId, rows) };
    }));
    return { columns, total: counts.reduce((s, c) => s + c._count._all, 0), perColumn: per };
  }

  /** Timeline (Gantt): các việc có khoảng [ngày giao, deadline] giao với [rangeFrom, rangeTo]. */
  async gantt(u: AuthUser, q: GanttQuery) {
    if (q.rangeFrom > q.rangeTo) throw new BadRequestException('Khoảng xem không hợp lệ: ngày bắt đầu sau ngày kết thúc.');
    if (diffDays(q.rangeTo, q.rangeFrom) > 400) throw new BadRequestException('Khoảng xem tối đa 400 ngày.');
    const base = await this.buildWhere(u, q);
    const where: Prisma.TaskWhereInput = { AND: [base, { assignedDate: { lte: toDate(q.rangeTo) }, deadline: { gte: toDate(q.rangeFrom) } }] };
    const LIMIT = 600;
    const [rows, total] = await Promise.all([
      this.prisma.task.findMany({ where, take: LIMIT, orderBy: [{ deadline: 'asc' }, { id: 'asc' }], select: { id: true, code: true, title: true, status: true, priority: true, progress: true, assignedDate: true, deadline: true, version: true, company: { select: { id: true, name: true } }, assignee: { select: { id: true, fullName: true } }, period: { select: { label: true } } } }),
      this.prisma.task.count({ where }),
    ]);
    const t0 = today(await this.settings.tz(u.orgId));
    const items = rows.map((r) => {
      const dl = fmt(r.deadline)!; const done = DONE_STATUSES.includes(r.status);
      return { ...r, assignedDate: fmt(r.assignedDate)!, deadline: dl, overdue: !done && dl < t0, level: deadlineLevel(dl, t0, done), done };
    });
    return { items, total, truncated: total > rows.length, rangeFrom: q.rangeFrom, rangeTo: q.rangeTo, today: t0 };
  }

  /**
   * Workload: mỗi người bao nhiêu việc ĐANG MỞ, quá hạn, và deadline rơi vào từng tuần sắp tới (đối chiếu năng lực cấu hình).
   * Chỉ tính các việc người xem có quyền thấy; "chưa giao" là một dòng riêng. Người không có việc chỉ hiện khi người xem có phạm vi ALL + quyền xem nhân viên.
   */
  async workload(u: AuthUser, q: WorkloadQuery) {
    const weeks = q.weeks ?? 6;
    const tz = await this.settings.tz(u.orgId); const t0 = today(tz);
    const dow = (new Date(`${t0}T00:00:00Z`).getUTCDay() + 6) % 7; // 0 = Thứ Hai
    const start = addDays(t0, -dow);
    const edges = Array.from({ length: weeks }, (_, i) => ({ start: addDays(start, i * 7), end: addDays(start, i * 7 + 6) }));
    const end = edges[edges.length - 1].end;
    const where: Prisma.TaskWhereInput = { AND: [await this.buildWhere(u, { ...q, status: undefined }), { status: { in: OPEN } }] };
    const [grid, cap] = await Promise.all([
      this.prisma.task.groupBy({ by: ['assigneeId', 'deadline'], where, _count: { _all: true } }),
      this.settings.get(u.orgId, 'capacity'),
    ]);
    type Row = { userId: string | null; open: number; overdue: number; weeks: number[]; later: number };
    const rows = new Map<string | null, Row>();
    const row = (id: string | null) => { let r = rows.get(id); if (!r) { r = { userId: id, open: 0, overdue: 0, weeks: Array(weeks).fill(0), later: 0 }; rows.set(id, r); } return r; };
    for (const g of grid) {
      const r = row(g.assigneeId); const n = g._count._all; const dl = fmt(g.deadline)!;
      r.open += n;
      if (dl < t0) r.overdue += n;
      if (dl < start) continue; // quá hạn từ tuần trước: tính ở cột "Quá hạn", không nằm trong lưới tuần
      if (dl > end) { r.later += n; continue; }
      r.weeks[Math.floor(diffDays(dl, start) / 7)] += n;
    }
    const ids = [...rows.keys()].filter((x): x is string => !!x);
    let idle: { id: string; fullName: string }[] = [];
    if (u.dataScope === 'ALL' && u.permissions.has('employee:view')) idle = await this.prisma.user.findMany({ where: { organizationId: u.orgId, deletedAt: null, status: 'ACTIVE', userType: 'STAFF', id: { notIn: ids } }, select: { id: true, fullName: true }, take: 500 });
    const users = await this.prisma.user.findMany({ where: { organizationId: u.orgId, id: { in: ids } }, select: { id: true, fullName: true, status: true, role: { select: { name: true } } } });
    const nameOf = new Map(users.map((x) => [x.id, x]));
    const level = (n: number) => (n > cap.maxDeadlines7dPerUser ? 'over' : n > cap.maxDeadlines7dPerUser * 0.7 ? 'high' : n > 0 ? 'ok' : 'none');
    const out = [...rows.values()].filter((r) => r.userId).map((r) => {
      const usr = nameOf.get(r.userId!);
      return { userId: r.userId, fullName: usr?.fullName ?? '—', role: usr?.role.name ?? null, locked: usr?.status === 'LOCKED', open: r.open, overdue: r.overdue, weeks: r.weeks, weekLevels: r.weeks.map(level), later: r.later, loadPct: Math.round((r.open / cap.maxTasksPerUser) * 100), overloaded: r.open > cap.maxTasksPerUser || r.overdue > cap.maxOverduePerUser || r.weeks.some((n) => n > cap.maxDeadlines7dPerUser) };
    });
    for (const i of idle) out.push({ userId: i.id, fullName: i.fullName, role: null, locked: false, open: 0, overdue: 0, weeks: Array(weeks).fill(0), weekLevels: Array(weeks).fill('none'), later: 0, loadPct: 0, overloaded: false });
    out.sort((a, b) => b.loadPct - a.loadPct || a.fullName.localeCompare(b.fullName, 'vi'));
    const un = rows.get(null);
    return { today: t0, weeks: edges, capacity: { maxOpen: cap.maxTasksPerUser, maxPerWeek: cap.maxDeadlines7dPerUser, maxOverdue: cap.maxOverduePerUser }, rows: out, unassigned: un ? { open: un.open, overdue: un.overdue, weeks: un.weeks, later: un.later } : null };
  }

  async summary(u: AuthUser, q: TaskQuery) {
    const where = await this.buildWhere(u, { ...q, status: undefined });
    const tz = await this.settings.tz(u.orgId);
    const t0 = today(tz);
    const [by, overdue, atRisk, dueToday, due7] = await Promise.all([
      this.prisma.task.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.task.count({ where: { AND: [where, { status: { in: OPEN }, deadline: { lt: toDate(t0) } }] } }),
      this.prisma.task.count({ where: { AND: [where, { OR: [{ status: { in: OPEN }, deadline: { gte: toDate(t0), lte: toDate(addDays(t0, 3)) }, progress: { lt: 60 } }, { status: 'WAITING_DOCS', deadline: { gte: toDate(t0), lte: toDate(addDays(t0, 7)) } }] }] } }),
      this.prisma.task.count({ where: { AND: [where, { status: { in: OPEN }, deadline: toDate(t0) }] } }),
      this.prisma.task.count({ where: { AND: [where, { status: { in: OPEN }, deadline: { gte: toDate(t0), lte: toDate(addDays(t0, 7)) } }] } }),
    ]);
    const byStatus = Object.fromEntries(by.map((b) => [b.status, b._count._all]));
    return { total: by.reduce((s, b) => s + b._count._all, 0), byStatus, overdue, atRisk, dueToday, due7 };
  }

  async get(u: AuthUser, id: string) {
    const t = await this.access.requireTask(u, id);
    const full = await this.prisma.task.findFirstOrThrow({
      where: { id, organizationId: u.orgId },
      include: {
        company: { select: { id: true, code: true, name: true, taxCode: true, isLocked: true, status: true } }, period: true, taskType: true, obligation: { select: { id: true, name: true, kind: true, ruleStatus: true } },
        assignee: { select: { id: true, fullName: true, email: true } }, assigner: { select: { id: true, fullName: true } }, reviewer: { select: { id: true, fullName: true } }, approver: { select: { id: true, fullName: true } },
        tags: { include: { tag: true } }, requiredDocs: true,
        checklists: { orderBy: { sortOrder: 'asc' }, include: { items: { orderBy: { sortOrder: 'asc' }, include: { documents: { where: { deletedAt: null }, select: { id: true, name: true } } } } } },
      },
    });
    const [row] = await this.decorate(u.orgId, [{ ...full, tags: full.tags }]);
    const transitions = await this.engine.allowed(u, t);
    const wf = await this.engine.workflowFor(u.orgId, t.workflowId);
    return {
      ...row, description: full.description, period: { id: full.period.id, label: full.period.label, startDate: fmt(full.period.startDate), endDate: fmt(full.period.endDate), isClosed: full.period.isClosed },
      taskType: full.taskType, obligation: full.obligation, assigner: full.assigner, completedAt: full.completedAt, lockedAt: full.lockedAt,
      checklists: full.checklists.map((c) => ({ id: c.id, name: c.name, items: c.items.map((i) => ({ id: i.id, title: i.title, status: i.status, note: i.note, assigneeId: i.assigneeId, doneById: i.doneById, doneAt: i.doneAt, documents: i.documents })) })),
      transitions, workflow: { id: wf.id, name: wf.name, requireReview: wf.requireReview, requireApproval: wf.requireApproval, requireDocuments: wf.requireDocuments },
      can: { update: u.permissions.has('task:update'), assign: u.permissions.has('task:assign'), delete: u.permissions.has('task:delete') },
    };
  }

  // ───────────────────────── create ─────────────────────────
  private async validateUsers(orgId: string, ids: (string | null | undefined)[]) {
    const list = [...new Set(ids.filter(Boolean) as string[])];
    if (!list.length) return;
    const n = await this.prisma.user.count({ where: { id: { in: list }, organizationId: orgId, deletedAt: null, status: 'ACTIVE', userType: 'STAFF' } });
    if (n !== list.length) throw new BadRequestException('Nhân viên được chọn không tồn tại hoặc đã bị khóa.');
  }
  /** Người kiểm tra/phê duyệt phải có quyền tương ứng (nếu không việc kẹt ở "Chờ kiểm tra"); workflow bật 4 mắt thì không trùng người thực hiện. */
  private async validateApprovers(orgId: string, workflowId: string | null, next: { assigneeId?: string | null; reviewerId?: string | null; approverId?: string | null }, changed: { reviewerId?: boolean; approverId?: boolean; assigneeId?: boolean } = { reviewerId: true, approverId: true, assigneeId: true }) {
    if (changed.reviewerId && next.reviewerId) { const bad = await this.engine.unableToAct(orgId, [next.reviewerId], 'task:review'); if (bad.length) throw new BadRequestException(`${bad[0]} không có quyền kiểm tra công việc (hoặc đã bị khóa) nên không thể làm người kiểm tra.`); }
    if (changed.approverId && next.approverId) { const bad = await this.engine.unableToAct(orgId, [next.approverId], 'task:approve'); if (bad.length) throw new BadRequestException(`${bad[0]} không có quyền phê duyệt công việc (hoặc đã bị khóa) nên không thể làm người phê duyệt.`); }
    if (next.assigneeId && (changed.assigneeId || changed.reviewerId || changed.approverId)) {
      const wf = await this.engine.workflowFor(orgId, workflowId);
      if (wf.separateDuties && (next.assigneeId === next.reviewerId || next.assigneeId === next.approverId)) throw new BadRequestException('Workflow này áp dụng nguyên tắc 4 mắt: người thực hiện không được đồng thời là người kiểm tra / phê duyệt.');
    }
  }
  private async ensureMembers(tx: Tx, orgId: string, companyId: string, pairs: [string | null | undefined, 'ASSISTANT' | 'REVIEWER' | 'APPROVER'][]) {
    let added = false;
    for (const [userId, role] of pairs) {
      if (!userId) continue;
      const has = await tx.companyMember.findFirst({ where: { companyId, userId } });
      if (!has) { await tx.companyMember.create({ data: { organizationId: orgId, companyId, userId, memberRole: role } }); added = true; }
    }
    if (added) this.access.invalidate();
  }

  /** Lõi tạo task – dùng cho API, template generator, import. Không kiểm tra scope (caller lo). */
  async createCore(ctx: TaskCtx, dto: CreateTaskDto & { templateId?: string; obligationId?: string }, tx0?: Tx) {
    const { orgId } = ctx;
    const [company, period, type] = await Promise.all([
      this.prisma.company.findFirst({ where: { id: dto.companyId, organizationId: orgId, deletedAt: null } }),
      this.prisma.taxPeriod.findFirst({ where: { id: dto.periodId, organizationId: orgId, deletedAt: null } }),
      this.prisma.taskType.findFirst({ where: { id: dto.taskTypeId, organizationId: orgId, deletedAt: null }, include: { requiredDocs: true, checklistTemplates: { where: { deletedAt: null }, take: 1 } } }),
    ]);
    if (!company) throw new BadRequestException('Doanh nghiệp không tồn tại.');
    if (company.isLocked) throw new ForbiddenException('Doanh nghiệp đang bị khóa, không thể tạo công việc.');
    if (company.status === 'TERMINATED') throw new BadRequestException('Doanh nghiệp đã kết thúc dịch vụ.');
    if (!period) throw new BadRequestException('Kỳ kê khai không tồn tại.');
    if (period.isClosed) throw new BadRequestException(`Kỳ ${period.label} đã đóng.`);
    if (!type || !type.isActive) throw new BadRequestException('Loại công việc không hợp lệ.');
    await this.validateUsers(orgId, [dto.assigneeId, dto.reviewerId, dto.approverId]);
    await this.validateApprovers(orgId, type.workflowId, dto);
    const tz = await this.settings.tz(orgId);
    const t0 = today(tz);
    const assignedDate = dto.assignedDate ?? (dto.deadline < t0 ? dto.deadline : t0);
    if (dto.deadline < assignedDate) throw new BadRequestException('Deadline không được trước ngày giao việc.');
    const wf = await this.engine.workflowFor(orgId, type.workflowId);
    const title = dto.title?.trim() || `${type.name} – ${period.label} – ${company.name}`;
    const run = async (tx: Tx) => {
      const code = await this.counter.code(orgId, 'TASK', 'CV-', 6, tx);
      const task = await tx.task.create({
        data: {
          organizationId: orgId, code, title, description: dto.description, companyId: company.id, periodId: period.id, taskTypeId: type.id, templateId: dto.templateId, obligationId: dto.obligationId, workflowId: wf.id,
          assignerId: ctx.actor?.id, assigneeId: dto.assigneeId, reviewerId: dto.reviewerId, approverId: dto.approverId, assignedDate: toDate(assignedDate), deadline: toDate(dto.deadline),
          priority: dto.priority ?? 'NORMAL', status: dto.assigneeId ? 'ASSIGNED' : 'NOT_STARTED',
        },
      });
      if (type.requiredDocs.length) await tx.taskRequiredDocument.createMany({ data: type.requiredDocs.map((r) => ({ taskId: task.id, categoryId: r.categoryId, label: r.label, isMandatory: r.isMandatory })) });
      await instantiateChecklist(tx, orgId, task.id, dto.checklistTemplateId ?? type.checklistTemplates[0]?.id);
      if (dto.tagIds?.length) await tx.taskTag.createMany({ data: [...new Set(dto.tagIds)].map((tagId) => ({ taskId: task.id, tagId })), skipDuplicates: true });
      await this.ensureMembers(tx, orgId, company.id, [[dto.assigneeId, 'ASSISTANT'], [dto.reviewerId, 'REVIEWER'], [dto.approverId, 'APPROVER']]);
      await tx.taskEvent.create({ data: { organizationId: orgId, taskId: task.id, type: 'CREATED', actorId: ctx.actor?.id, actorName: ctx.actor?.fullName ?? ctx.actorName ?? 'Hệ thống', note: dto.obligationId ? 'Tạo từ nghĩa vụ thuế đã xác nhận' : dto.templateId ? 'Tạo tự động từ template' : undefined } });
      if (dto.assigneeId) await tx.taskEvent.create({ data: { organizationId: orgId, taskId: task.id, type: 'ASSIGNED', actorId: ctx.actor?.id, actorName: ctx.actor?.fullName ?? 'Hệ thống', toValue: dto.assigneeId } });
      await this.audit.record(ctx.actor ?? { orgId, fullName: ctx.actorName ?? 'Hệ thống' }, { action: 'task.create', entityType: 'task', entityId: task.id, companyId: company.id, summary: `Tạo công việc ${code}: ${title}`, after: { code, deadline: dto.deadline, assigneeId: dto.assigneeId } }, tx);
      return task;
    };
    const task = tx0 ? await run(tx0) : await this.prisma.$transaction(run, { timeout: 30_000 });
    return task;
  }

  /** Thông báo & sự kiện sau khi tạo task (gọi ngoài transaction). */
  async afterCreate(ctx: TaskCtx, task: { id: string; code: string; assigneeId: string | null; reviewerId: string | null; approverId: string | null }) {
    this.events.emit(Events.TASK_CREATED, { orgId: ctx.orgId, taskId: task.id, actorId: ctx.actor?.id });
    if (task.assigneeId || task.reviewerId || task.approverId) {
      await this.notif.notifyTask({ orgId: ctx.orgId, taskId: task.id, event: 'task.assigned', category: 'TASK', title: `Bạn được giao công việc ${task.code}`, actorId: ctx.actor?.id, dedupeKey: `assigned:${task.id}:${task.assigneeId}:${task.reviewerId}:${task.approverId}` });
    }
  }

  async create(u: AuthUser, dto: CreateTaskDto) {
    await this.access.requireCompany(u, dto.companyId);
    if ((dto.assigneeId || dto.reviewerId || dto.approverId) && !u.permissions.has('task:assign')) throw new ForbiddenException('Bạn không có quyền giao việc.');
    const task = await this.createCore({ orgId: u.orgId, actor: u }, dto);
    await this.afterCreate({ orgId: u.orgId, actor: u }, task);
    return this.get(u, task.id);
  }

  // ───────────────────────── update ─────────────────────────
  private async guardMutable(u: AuthUser, t: any) {
    if (t.status === 'LOCKED') throw new ConflictException('Công việc đã khóa. Hãy mở khóa trước khi chỉnh sửa.');
    if (t.status === 'CANCELLED') throw new ConflictException('Công việc đã hủy.');
    if (t.status === 'COMPLETED' && !u.permissions.has('task:override_status')) throw new ConflictException('Công việc đã hoàn thành.');
    const c = await this.prisma.company.findFirst({ where: { id: t.companyId, organizationId: u.orgId }, select: { isLocked: true } });
    if (c?.isLocked) throw new ForbiddenException('Doanh nghiệp đang bị khóa.');
    await this.assertPeriodOpen(u.orgId, t.periodId);
  }
  /** Kỳ đã đóng = khóa sổ kỳ đó: không sửa việc trong kỳ (phải mở lại kỳ trước). */
  private async assertPeriodOpen(orgId: string, periodId: string) {
    const p = await this.prisma.taxPeriod.findFirst({ where: { id: periodId, organizationId: orgId }, select: { isClosed: true, label: true } });
    if (p?.isClosed) throw new ConflictException(`Kỳ ${p.label} đã đóng. Hãy mở lại kỳ trước khi chỉnh sửa công việc trong kỳ.`);
  }

  /** `quiet`: dùng trong thao tác hàng loạt – bỏ bước đọc lại toàn bộ chi tiết việc (kết quả không ai dùng). */
  async update(u: AuthUser, id: string, dto: UpdateTaskDto, quiet = false) {
    const t = await this.access.requireTask(u, id);
    await this.guardMutable(u, t);
    if (dto.version !== undefined && dto.version !== t.version) throw new ConflictException('Công việc vừa được người khác cập nhật. Vui lòng tải lại.');
    const assignFields = ['deadline', 'assigneeId', 'reviewerId', 'approverId', 'priority'] as const;
    const touched = assignFields.filter((f) => (dto as any)[f] !== undefined && (dto as any)[f] !== (f === 'deadline' ? fmt(t.deadline) : t[f]));
    if (touched.length && !u.permissions.has('task:assign')) throw new ForbiddenException('Bạn không có quyền đổi deadline, người phụ trách hoặc mức ưu tiên.');
    const isInvolved = [t.assigneeId, t.assignerId, t.reviewerId].includes(u.id);
    if ((dto.title !== undefined || dto.description !== undefined) && !u.permissions.has('task:assign') && !isInvolved) throw new ForbiddenException('Bạn không có quyền sửa nội dung công việc này.');
    await this.validateUsers(u.orgId, [dto.assigneeId, dto.reviewerId, dto.approverId]);
    { const ch = { assigneeId: dto.assigneeId !== undefined && dto.assigneeId !== t.assigneeId, reviewerId: dto.reviewerId !== undefined && dto.reviewerId !== t.reviewerId, approverId: dto.approverId !== undefined && dto.approverId !== t.approverId };
      if (ch.assigneeId || ch.reviewerId || ch.approverId) await this.validateApprovers(u.orgId, t.workflowId, { assigneeId: dto.assigneeId !== undefined ? dto.assigneeId : t.assigneeId, reviewerId: dto.reviewerId !== undefined ? dto.reviewerId : t.reviewerId, approverId: dto.approverId !== undefined ? dto.approverId : t.approverId }, ch); }
    const newDeadline = dto.deadline ?? fmt(t.deadline)!;
    if (newDeadline < fmt(t.assignedDate)!) throw new BadRequestException('Deadline không được trước ngày giao việc.');

    const data: Prisma.TaskUncheckedUpdateManyInput = { version: { increment: 1 } };
    if (dto.title !== undefined) data.title = dto.title.trim();
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.priority !== undefined) data.priority = dto.priority;
    if (dto.deadline !== undefined) data.deadline = toDate(dto.deadline);
    if (dto.progress !== undefined) data.progress = dto.progress;
    if (dto.assigneeId !== undefined) data.assigneeId = dto.assigneeId;
    if (dto.reviewerId !== undefined) data.reviewerId = dto.reviewerId;
    if (dto.approverId !== undefined) data.approverId = dto.approverId;
    if (dto.assigneeId !== undefined) {
      if (dto.assigneeId && t.status === 'NOT_STARTED') data.status = 'ASSIGNED';
      if (!dto.assigneeId && t.status === 'ASSIGNED') data.status = 'NOT_STARTED';
    }
    const res = await this.prisma.$transaction(async (tx) => {
      const r = await tx.task.updateMany({ where: { id, organizationId: u.orgId, version: t.version }, data });
      if (r.count === 0) throw new ConflictException('Công việc vừa được người khác cập nhật. Vui lòng tải lại.');
      const next = await tx.task.findFirstOrThrow({ where: { id } });
      const d = this.audit.diff(t, next, ['title', 'description', 'priority', 'deadline', 'progress', 'assigneeId', 'reviewerId', 'approverId', 'status']);
      for (const f of d.changed) {
        if (f === 'deadline') await tx.taskEvent.create({ data: { organizationId: u.orgId, taskId: id, type: 'DEADLINE_CHANGED', actorId: u.id, actorName: u.fullName, fromValue: d.before.deadline, toValue: d.after.deadline, note: dto.reason } });
        else if (['assigneeId', 'reviewerId', 'approverId'].includes(f)) await tx.taskEvent.create({ data: { organizationId: u.orgId, taskId: id, type: f === 'assigneeId' ? 'ASSIGNED' : f === 'reviewerId' ? 'REVIEWER_CHANGED' : 'APPROVER_CHANGED', actorId: u.id, actorName: u.fullName, fromValue: d.before[f], toValue: d.after[f] } });
      }
      await this.ensureMembers(tx, u.orgId, t.companyId, [[dto.assigneeId, 'ASSISTANT'], [dto.reviewerId, 'REVIEWER'], [dto.approverId, 'APPROVER']]);
      if (d.changed.length) {
        const summary = d.changed.includes('deadline')
          ? `${u.fullName} thay đổi deadline ${t.code} từ ${d.before.deadline} → ${d.after.deadline}`
          : `Cập nhật công việc ${t.code}: ${d.changed.join(', ')}`;
        await this.audit.record(u, { action: 'task.update', entityType: 'task', entityId: id, companyId: t.companyId, summary, before: d.before, after: d.after }, tx);
      }
      return { next, changed: d.changed };
    });
    if (res.changed.some((c) => ['assigneeId', 'reviewerId', 'approverId'].includes(c))) {
      this.events.emit(Events.TASK_ASSIGNED, { orgId: u.orgId, taskId: id, actorId: u.id });
      await this.notif.notifyTask({ orgId: u.orgId, taskId: id, event: 'task.assigned', category: 'TASK', title: `Bạn được giao công việc ${t.code}`, actorId: u.id, dedupeKey: `assigned:${id}:${res.next.assigneeId}:${res.next.reviewerId}:${res.next.approverId}` });
    }
    if (res.changed.includes('deadline')) await this.notif.notifyTask({ orgId: u.orgId, taskId: id, event: 'deadline.alert', category: 'DEADLINE', title: `Deadline ${t.code} đã đổi sang ${dto.deadline}`, actorId: u.id, dedupeKey: `deadline-changed:${id}:${dto.deadline}` });
    if (res.changed.length) this.events.emit(Events.TASK_UPDATED, { orgId: u.orgId, taskId: id, actorId: u.id });
    return quiet ? undefined : this.get(u, id);
  }

  // ───────────────────────── workflow ─────────────────────────
  async changeStatus(u: AuthUser, id: string, dto: StatusDto, quiet = false) {
    const t = await this.access.requireTask(u, id);
    if (!(TASK_STATUSES as readonly string[]).includes(dto.to)) throw new BadRequestException('Trạng thái không hợp lệ.');
    const to = dto.to as TaskStatus;
    const comp = await this.prisma.company.findFirst({ where: { id: t.companyId, organizationId: u.orgId }, select: { isLocked: true } });
    if (comp?.isLocked) throw new ForbiddenException('Doanh nghiệp đang bị khóa.');
    if (to !== 'LOCKED') await this.assertPeriodOpen(u.orgId, t.periodId); // kỳ đóng: chỉ cho khóa việc đã xong, không mở lại/đổi trạng thái
    if (dto.version !== undefined && dto.version !== t.version) throw new ConflictException('Công việc vừa được người khác cập nhật. Vui lòng tải lại.');
    await this.engine.assert(u, t, to, dto.note);
    const from = t.status as TaskStatus;
    await this.prisma.$transaction(async (tx) => {
      const data: Prisma.TaskUncheckedUpdateManyInput = { status: to, version: { increment: 1 } };
      if (to === 'COMPLETED') { data.completedAt = new Date(); data.progress = 100; }
      if (from === 'COMPLETED' && to !== 'LOCKED') data.completedAt = null;
      if (to === 'LOCKED') data.lockedAt = new Date();
      if (from === 'LOCKED') data.lockedAt = null;
      const r = await tx.task.updateMany({ where: { id, organizationId: u.orgId, version: t.version }, data });
      if (r.count === 0) throw new ConflictException('Công việc vừa được người khác cập nhật. Vui lòng tải lại.');
      await tx.taskEvent.create({ data: { organizationId: u.orgId, taskId: id, type: 'STATUS_CHANGED', actorId: u.id, actorName: u.fullName, fromValue: from, toValue: to, note: dto.note } });
      if (dto.note?.trim() && (to === 'NEEDS_REVISION' || dto.note.length > 0)) {
        await tx.comment.create({ data: { organizationId: u.orgId, taskId: id, companyId: t.companyId, authorId: u.id, body: `[${TASK_STATUS_LABEL[from]} → ${TASK_STATUS_LABEL[to]}] ${dto.note.trim()}` } });
      }
      await this.audit.record(u, { action: 'task.status', entityType: 'task', entityId: id, companyId: t.companyId, summary: `${t.code}: ${TASK_STATUS_LABEL[from]} → ${TASK_STATUS_LABEL[to]}`, before: { status: from }, after: { status: to, note: dto.note } }, tx);
    });
    this.events.emit(Events.TASK_STATUS_CHANGED, { orgId: u.orgId, taskId: id, actorId: u.id, from, to });
    await this.notifyStatus(u, t, to, dto.note);
    return quiet ? undefined : this.get(u, id);
  }

  private async notifyStatus(u: AuthUser, t: { id: string; code: string; reviewerId?: string | null; approverId?: string | null }, to: TaskStatus, note?: string) {
    const map: Partial<Record<TaskStatus, { event: string; cat: any; title: string }>> = {
      WAITING_REVIEW: { event: 'task.review_requested', cat: 'APPROVAL', title: `Công việc ${t.code} chờ kiểm tra` },
      WAITING_APPROVAL: { event: 'task.approval_requested', cat: 'APPROVAL', title: `Công việc ${t.code} chờ phê duyệt` },
      NEEDS_REVISION: { event: 'task.needs_revision', cat: 'TASK', title: `Công việc ${t.code} cần sửa` },
      COMPLETED: { event: 'task.completed', cat: 'TASK', title: `Công việc ${t.code} đã hoàn thành` },
    };
    const m = map[to];
    // người được ủy quyền thay người kiểm tra / phê duyệt cũng nhận thông báo "chờ xử lý"
    const extra = to === 'WAITING_REVIEW' && t.reviewerId ? await this.access.delegatesOf(u.orgId, t.reviewerId, 'REVIEW') : to === 'WAITING_APPROVAL' && t.approverId ? await this.access.delegatesOf(u.orgId, t.approverId, 'APPROVE') : [];
    if (m) await this.notif.notifyTask({ orgId: u.orgId, taskId: t.id, event: m.event, category: m.cat, title: m.title, body: note, actorId: u.id, dedupeKey: `${m.event}:${t.id}:${Date.now()}`, important: to === 'NEEDS_REVISION', extra });
  }

  // ───────────────────────── delete / tags / timeline ─────────────────────────
  private async assertCompanyOpen(u: AuthUser, companyId: string) {
    const c = await this.prisma.company.findFirst({ where: { id: companyId, organizationId: u.orgId }, select: { isLocked: true } });
    if (c?.isLocked) throw new ForbiddenException('Doanh nghiệp đang bị khóa.');
  }
  async remove(u: AuthUser, id: string) {
    const t = await this.access.requireTask(u, id);
    await this.assertCompanyOpen(u, t.companyId);
    if (['COMPLETED', 'LOCKED'].includes(t.status) && !u.permissions.has('task:override_status')) throw new ConflictException('Không thể xóa công việc đã hoàn thành/khóa.');
    await this.prisma.task.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.record(u, { action: 'task.delete', entityType: 'task', entityId: id, companyId: t.companyId, summary: `Đưa công việc ${t.code} vào thùng rác` });
    return { ok: true };
  }
  async setTags(u: AuthUser, id: string, tagIds: string[]) {
    const t = await this.access.requireTask(u, id);
    await this.assertCompanyOpen(u, t.companyId);
    if ((await this.prisma.tag.count({ where: { id: { in: tagIds }, organizationId: u.orgId } })) !== new Set(tagIds).size) throw new BadRequestException('Tag không hợp lệ.');
    await this.prisma.$transaction([this.prisma.taskTag.deleteMany({ where: { taskId: id } }), this.prisma.taskTag.createMany({ data: [...new Set(tagIds)].map((tagId) => ({ taskId: id, tagId })) })]);
    await this.audit.record(u, { action: 'task.tags', entityType: 'task', entityId: id, companyId: t.companyId, summary: `Cập nhật tag công việc ${t.code}`, after: { tagIds } });
    return { ok: true };
  }
  async timeline(u: AuthUser, id: string) {
    await this.access.requireTask(u, id);
    const ev = await this.prisma.taskEvent.findMany({ where: { taskId: id, organizationId: u.orgId }, orderBy: { createdAt: 'asc' } });
    return ev.map((e) => ({ id: e.id, type: e.type, actorName: e.actorName, from: e.fromValue, to: e.toValue, note: e.note, meta: e.meta, createdAt: e.createdAt }));
  }

  // ───────────────────────── bulk ─────────────────────────
  /** Kiểm tra tham số của thao tác hàng loạt TRƯỚC khi chạm vào dữ liệu (trước đây thiếu tham số vẫn báo "thành công"). */
  private async validateBulk(u: AuthUser, action: string, p: Record<string, any>) {
    const need = (perm: string) => { if (!u.permissions.has(perm)) throw new ForbiddenException('Bạn không có quyền thực hiện thao tác hàng loạt này.'); };
    const isUuid = (x: any) => typeof x === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
    switch (action) {
      case 'assign': {
        need('task:assign');
        const keys = ['assigneeId', 'reviewerId', 'approverId'].filter((k) => p[k] !== undefined);
        if (!keys.length) throw new BadRequestException('Chưa chọn người thực hiện / kiểm tra / phê duyệt.');
        for (const k of keys) if (p[k] !== null && !isUuid(p[k])) throw new BadRequestException('Người được chọn không hợp lệ.');
        await this.validateUsers(u.orgId, keys.map((k) => p[k]));
        break;
      }
      case 'deadline': { need('task:assign'); if (typeof p.deadline !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(p.deadline) || fmt(toDate(p.deadline)) !== p.deadline) throw new BadRequestException('Deadline không hợp lệ.'); break; }
      case 'priority': need('task:assign'); if (!['LOW', 'NORMAL', 'HIGH', 'URGENT'].includes(p.priority)) throw new BadRequestException('Mức ưu tiên không hợp lệ.'); break;
      case 'status': if (!(TASK_STATUSES as readonly string[]).includes(p.to)) throw new BadRequestException('Trạng thái không hợp lệ.'); break;
      case 'archive': need('task:delete'); break;
      case 'tag': case 'untag': {
        need('task:update');
        const ids: unknown = p.tagIds;
        if (!Array.isArray(ids) || !ids.length || ids.length > 30 || !ids.every(isUuid)) throw new BadRequestException('Chưa chọn tag hợp lệ.');
        // Tag phải thuộc tổ chức của người dùng (trước đây có thể gắn tag của tổ chức khác).
        if ((await this.prisma.tag.count({ where: { id: { in: ids as string[] }, organizationId: u.orgId } })) !== new Set(ids as string[]).size) throw new BadRequestException('Tag không hợp lệ.');
        break;
      }
    }
  }

  /** Chạy thử đúng các kiểm tra của thao tác thật cho một việc; ném lỗi nếu việc này sẽ bị từ chối. Không ghi gì. */
  private async precheck(u: AuthUser, t: any, action: string, p: Record<string, any>) {
    if (action === 'status') { await this.assertCompanyOpen(u, t.companyId); await this.engine.assert(u, t, p.to, p.note); return; }
    if (action === 'archive') { await this.assertCompanyOpen(u, t.companyId); if (['COMPLETED', 'LOCKED'].includes(t.status) && !u.permissions.has('task:override_status')) throw new ConflictException('Không thể xóa công việc đã hoàn thành/khóa.'); return; }
    if (action === 'tag' || action === 'untag') { await this.assertCompanyOpen(u, t.companyId); return; }
    await this.guardMutable(u, t);
    if (action === 'deadline' && p.deadline < fmt(t.assignedDate)!) throw new BadRequestException('Deadline không được trước ngày giao việc.');
  }

  /**
   * Hàng loạt trên công việc. Chọn theo `ids` hoặc `allMatching` + `filter` (tối đa 2000, luôn trong phạm vi dữ liệu).
   * `dryRun` chạy các kiểm tra của thao tác thật rồi dừng. Kết quả: { ok, failed[], matched, dryRun }.
   */
  async bulk(u: AuthUser, dto: BulkTaskDto) {
    const p = dto.params ?? {};
    await this.validateBulk(u, dto.action, p);
    const scope = await this.access.taskWhere(u);
    const MAX = dto.background || dto.dryRun ? 10_000 : 2000;
    let where: Prisma.TaskWhereInput;
    if (dto.allMatching) where = await this.buildWhere(u, dto.filter ?? {});
    else { if (!dto.ids?.length) throw new BadRequestException('Chưa chọn công việc nào.'); where = { AND: [scope, { id: { in: dto.ids } }] }; }
    const tasks = await this.prisma.task.findMany({ where, take: MAX + 1, select: { id: true, organizationId: true, code: true, status: true, version: true, companyId: true, workflowId: true, assigneeId: true, reviewerId: true, approverId: true, assignerId: true, assignedDate: true, deadline: true, priority: true } });
    if (tasks.length > MAX) throw new BadRequestException(`Tối đa ${MAX} công việc mỗi lần${dto.background || dto.dryRun ? '' : ' (chạy nền được tới 10.000)'} — hãy thu hẹp bộ lọc.`);
    if (dto.background && !dto.dryRun && tasks.length > 0) return this.startBulkJob(u, dto, tasks);
    const errors: (string | undefined)[] = new Array(tasks.length);
    await forEachGrouped(tasks, (t) => t.companyId, async (t, i) => {
      try {
        if (dto.dryRun) await this.precheck(u, t, dto.action, p);
        else await this.bulkOne(u, dto.action, p, t);
      } catch (e: any) { errors[i] = e?.response?.message ?? e?.message ?? 'Lỗi'; }
    });
    const ok: string[] = []; const failed: { id: string; code: string; reason: string }[] = [];
    tasks.forEach((t, i) => { if (errors[i] === undefined) ok.push(t.id); else failed.push({ id: t.id, code: t.code, reason: errors[i]! }); });
    if (!dto.dryRun) await this.audit.record(u, { action: `task.bulk_${dto.action}`, entityType: 'task', summary: `Thao tác hàng loạt "${dto.action}": thành công ${ok.length}, lỗi ${failed.length}`, after: { params: p, ok: ok.length, failed: failed.length } });
    return { ok: ok.length, failed: failed.slice(0, 200), failedCount: failed.length, matched: tasks.length, dryRun: !!dto.dryRun };
  }

  private async bulkOne(u: AuthUser, action: string, p: Record<string, any>, t: { id: string; companyId: string }) {
    switch (action) {
          case 'assign': await this.update(u, t.id, { assigneeId: p.assigneeId, reviewerId: p.reviewerId, approverId: p.approverId }, true); break;
          case 'status': await this.changeStatus(u, t.id, { to: p.to, note: p.note }, true); break;
          case 'deadline': await this.update(u, t.id, { deadline: p.deadline, reason: p.reason }, true); break;
          case 'priority': await this.update(u, t.id, { priority: p.priority }, true); break;
          case 'tag': case 'untag': {
            await this.assertCompanyOpen(u, t.companyId);
            const ids: string[] = p.tagIds;
            if (action === 'tag') await this.prisma.taskTag.createMany({ data: ids.map((tagId) => ({ taskId: t.id, tagId })), skipDuplicates: true });
            else await this.prisma.taskTag.deleteMany({ where: { taskId: t.id, tagId: { in: ids } } });
            break;
          }
          case 'archive': await this.remove(u, t.id); break;
        }
  }

  // ───────── hàng loạt chạy nền (theo dõi tiến độ) ─────────
  /** Trạng thái các lần chạy nền được giữ trong bộ nhớ tiến trình API (1 giờ). Khởi động lại API giữa chừng: việc đã xử lý vẫn giữ, phần còn lại dừng. */
  private static bulkJobs = new Map<string, { id: string; userId: string; orgId: string; action: string; status: 'RUNNING' | 'DONE' | 'CANCELLED'; total: number; processed: number; ok: number; failedCount: number; failed: { id: string; code: string; reason: string }[]; startedAt: number; finishedAt?: number; cancel?: boolean }>();
  private async startBulkJob(u: AuthUser, dto: BulkTaskDto, tasks: any[]) {
    const jobs = TasksService.bulkJobs; const now = Date.now();
    for (const [k, j] of jobs) if (j.finishedAt && j.finishedAt < now - 3600_000) jobs.delete(k);
    if ([...jobs.values()].some((j) => j.userId === u.id && j.status === 'RUNNING')) throw new ConflictException('Bạn đang có một thao tác hàng loạt chạy nền. Hãy chờ nó xong hoặc dừng nó trước.');
    const job = { id: randomUUID(), userId: u.id, orgId: u.orgId, action: dto.action, status: 'RUNNING' as const, total: tasks.length, processed: 0, ok: 0, failedCount: 0, failed: [] as { id: string; code: string; reason: string }[], startedAt: now, finishedAt: undefined as number | undefined, cancel: false } as any;
    jobs.set(job.id, job);
    void (async () => {
      await forEachGrouped(tasks, (t: any) => t.companyId, async (t: any) => {
        if (job.cancel) return;
        try { await this.bulkOne(u, dto.action, dto.params ?? {}, t); job.ok++; }
        catch (e: any) { job.failedCount++; if (job.failed.length < 200) job.failed.push({ id: t.id, code: t.code, reason: e?.response?.message ?? e?.message ?? 'Lỗi' }); }
        job.processed++;
      });
      job.status = job.cancel ? 'CANCELLED' : 'DONE'; job.finishedAt = Date.now();
      await this.audit.record(u, { action: `task.bulk_${dto.action}`, entityType: 'task', summary: `Thao tác hàng loạt chạy nền "${dto.action}": thành công ${job.ok}, lỗi ${job.failedCount}${job.cancel ? ' (đã dừng giữa chừng)' : ''}`, after: { params: dto.params, ok: job.ok, failed: job.failedCount, total: job.total } }).catch(() => undefined);
    })();
    return { jobId: job.id, total: job.total, background: true, dryRun: false };
  }
  bulkJob(u: AuthUser, id: string) {
    const j = TasksService.bulkJobs.get(id);
    if (!j || j.userId !== u.id) throw new NotFoundException('Không tìm thấy tiến trình (có thể đã hết hạn lưu hoặc API đã khởi động lại).');
    return { id: j.id, action: j.action, status: j.status, total: j.total, processed: j.processed, ok: j.ok, failedCount: j.failedCount, failed: j.failed, percent: j.total ? Math.round((j.processed / j.total) * 100) : 100, startedAt: j.startedAt, finishedAt: j.finishedAt };
  }
  cancelBulkJob(u: AuthUser, id: string) {
    const j = TasksService.bulkJobs.get(id);
    if (!j || j.userId !== u.id) throw new NotFoundException('Không tìm thấy tiến trình.');
    if (j.status === 'RUNNING') j.cancel = true;
    return { ok: true };
  }
}
