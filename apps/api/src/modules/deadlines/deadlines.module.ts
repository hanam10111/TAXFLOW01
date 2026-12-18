import { BadRequestException, Body, Controller, Delete, Get, Module, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { IsBoolean, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { DONE_STATUSES, OPEN_STATUSES, TASK_STATUS_LABEL, addDays, deadlineLevel, diffDays, todayIn } from '@taxflow/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access.service';
import { AuditService } from '../../common/audit.service';
import { SettingsService } from '../../common/settings.service';
import { AuthUser } from '../../common/auth.types';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { csv } from '../../common/pagination';
import { IsIsoDate } from '../../common/validators';
import { fmt, toDate } from '../../common/date.util';
import { JobsService, SchedulerModule } from '../scheduler/scheduler.module';

class CalendarQuery {
  @IsIsoDate() from: string;
  @IsIsoDate() to: string;
  @IsOptional() @IsString() companyIds?: string;
  @IsOptional() @IsString() assigneeIds?: string;
  @IsOptional() @IsString() taskTypeIds?: string;
  @IsOptional() @IsString() statuses?: string;
  @IsOptional() @IsIn(['all', 'open', 'done']) state?: string;
  @IsOptional() @IsIn(['all', 'tasks', 'deadlines']) kinds?: string;
  /** lite (mặc định): chỉ các trường lịch cần hiển thị; full: đầy đủ (loại việc, kỳ, tiến độ…). */
  @IsOptional() @IsIn(['lite', 'full']) detail?: string;
}
class SummaryQuery { @IsOptional() @IsUUID() companyId?: string; @IsOptional() @IsIn(['true', 'false']) mine?: string; }
class YearQuery { @IsOptional() @IsString() @Matches(/^\d{4}$/, { message: 'Năm không hợp lệ.' }) year?: string; }
class OverviewQuery { @IsOptional() @IsUUID() companyId?: string; }
const MIN_DATE = '2000-01-01'; const MAX_DATE = '2100-12-31';
class DeadlineBody {
  @IsString() @MinLength(2) @MaxLength(300) title: string;
  @IsIsoDate() dueDate: string;
  @IsOptional() @IsIn(['STATUTORY', 'CUSTOM']) kind?: string;
  @IsOptional() @IsUUID() companyId?: string | null;
  @IsOptional() @IsUUID() periodId?: string | null;
  @IsOptional() @IsUUID() taskTypeId?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  /** Căn cứ pháp lý (số/ký hiệu văn bản, điều khoản). BẮT BUỘC với mốc luật định (STATUTORY). */
  @IsOptional() @IsString() @MaxLength(1000) legalBasis?: string | null;
  @IsOptional() @IsString() @MaxLength(500) @Matches(/^https?:\/\/[^\s]+$/i, { message: 'Liên kết nguồn phải bắt đầu bằng http:// hoặc https://' }) legalSourceUrl?: string | null;
  /** Đánh dấu "đã đối chiếu với nguồn chính thức" (ghi người xác minh + thời điểm). */
  @IsOptional() @IsBoolean() verifySource?: boolean;
}

@ApiTags('calendar') @ApiBearerAuth() @Controller()
export class DeadlinesController {
  constructor(private prisma: PrismaService, private access: AccessService, private audit: AuditService, private settings: SettingsService, private jobs: JobsService) {}

  /** Lịch thuế hợp nhất: deadline công việc (theo quyền dữ liệu) + mốc luật định/tùy chỉnh. */
  @Get('calendar') @RequirePerms('deadline:view')
  async calendar(@CurrentUser() u: AuthUser, @Query() q: CalendarQuery) {
    if (q.from > q.to) throw new BadRequestException('Khoảng ngày không hợp lệ.');
    if (diffDays(q.to, q.from) > 400) throw new BadRequestException('Khoảng xem tối đa 400 ngày.');
    const tz = await this.settings.tz(u.orgId); const today = todayIn(tz);
    const items: any[] = []; let truncated = false;
    const companyIds = csv(q.companyIds);
    if (q.kinds !== 'deadlines') {
      const and: Prisma.TaskWhereInput[] = [await this.access.taskWhere(u)];
      const where: Prisma.TaskWhereInput = { organizationId: u.orgId, deletedAt: null, deadline: { gte: toDate(q.from), lte: toDate(q.to) }, AND: and };
      if (companyIds) where.companyId = { in: companyIds };
      if (csv(q.assigneeIds)) where.assigneeId = { in: csv(q.assigneeIds)! };
      if (csv(q.taskTypeIds)) where.taskTypeId = { in: csv(q.taskTypeIds)! };
      if (csv(q.statuses)) where.status = { in: csv(q.statuses) as any };
      else if (q.state === 'open') where.status = { in: OPEN_STATUSES as any };
      else if (q.state === 'done') where.status = { in: DONE_STATUSES as any };
      const lite = q.detail !== 'full';
      const tasks = (await this.prisma.task.findMany({ where, take: 5000, orderBy: [{ deadline: 'asc' }, { priority: 'desc' }], select: lite
        ? { id: true, title: true, status: true, deadline: true, company: { select: { id: true, name: true } }, assignee: { select: { fullName: true } } }
        : { id: true, code: true, title: true, status: true, priority: true, deadline: true, progress: true, company: { select: { id: true, code: true, name: true } }, taskType: { select: { id: true, name: true, group: true, color: true } }, period: { select: { label: true } }, assignee: { select: { id: true, fullName: true } } } })) as any[];
      truncated = tasks.length >= 5000;
      for (const t of tasks) {
        const d = fmt(t.deadline)!; const done = DONE_STATUSES.includes(t.status as any);
        items.push(lite
          ? { kind: 'TASK', id: t.id, title: t.title, date: d, status: t.status, level: deadlineLevel(d, today, done), daysLeft: diffDays(d, today), company: t.company, assignee: t.assignee }
          : { kind: 'TASK', id: t.id, title: t.title, code: t.code, date: d, status: t.status, statusLabel: TASK_STATUS_LABEL[t.status as keyof typeof TASK_STATUS_LABEL], priority: t.priority, progress: t.progress, level: deadlineLevel(d, today, done), daysLeft: diffDays(d, today), company: t.company, taskType: t.taskType, period: t.period.label, assignee: t.assignee, color: t.taskType.color });
      }
    }
    if (q.kinds !== 'tasks' && q.state !== 'done') {
      const visible = await this.access.companyIds(u);
      const dl = await this.prisma.deadline.findMany({
        where: { organizationId: u.orgId, deletedAt: null, dueDate: { gte: toDate(q.from), lte: toDate(q.to) }, ...(companyIds ? { companyId: { in: companyIds } } : {}), AND: visible === 'ALL' ? [] : [{ OR: [{ companyId: null }, { companyId: { in: visible } }] }] },
        take: 2000, orderBy: { dueDate: 'asc' }, include: { company: { select: { id: true, code: true, name: true } }, taskType: { select: { id: true, name: true, group: true, color: true } } },
      });
      for (const d of dl) { const ds = fmt(d.dueDate)!; items.push({ kind: d.kind === 'STATUTORY' ? 'STATUTORY' : 'CUSTOM', id: d.id, title: d.title, date: ds, level: deadlineLevel(ds, today, false), daysLeft: diffDays(ds, today), company: d.company, taskType: d.taskType, description: d.description, legalBasis: d.legalBasis, legalSourceUrl: d.legalSourceUrl, sourceVerified: !!d.sourceVerifiedAt, legalBasisMissing: d.kind === 'STATUTORY' && !d.legalBasis }); }
    }
    items.sort((a, b) => a.date.localeCompare(b.date));
    return { today, from: q.from, to: q.to, items, truncated };
  }

  /** Bộ đếm cho widget "Quá hạn / Hôm nay / 3 / 7 / 15 / 30 ngày". */
  @Get('calendar/summary') @RequirePerms('deadline:view')
  async summary(@CurrentUser() u: AuthUser, @Query() q: SummaryQuery) {
    const { companyId, mine } = q;
    const today = todayIn(await this.settings.tz(u.orgId));
    const base: Prisma.TaskWhereInput = { organizationId: u.orgId, deletedAt: null, status: { in: OPEN_STATUSES as any }, AND: [await this.access.taskWhere(u)], ...(companyId ? { companyId } : {}), ...(mine === 'true' ? { assigneeId: u.id } : {}) };
    const c = (gte?: string, lte?: string) => this.prisma.task.count({ where: { ...base, deadline: { ...(gte ? { gte: toDate(gte) } : {}), ...(lte ? { lte: toDate(lte) } : {}) } } });
    const [overdue, d0, d3, d7, d15, d30] = await Promise.all([c(undefined, addDays(today, -1)), c(today, today), c(today, addDays(today, 3)), c(today, addDays(today, 7)), c(today, addDays(today, 15)), c(today, addDays(today, 30))]);
    return { today, overdue, today_: d0, within3: d3, within7: d7, within15: d15, within30: d30 };
  }

  @Get('deadlines') @RequirePerms('deadline:view')
  async list(@CurrentUser() u: AuthUser, @Query() q: YearQuery) {
    const y = Number(q.year) || new Date().getUTCFullYear();
    const visible = await this.access.companyIds(u);
    const rows = await this.prisma.deadline.findMany({ where: { organizationId: u.orgId, deletedAt: null, dueDate: { gte: toDate(`${y}-01-01`), lte: toDate(`${y}-12-31`) }, AND: visible === 'ALL' ? [] : [{ OR: [{ companyId: null }, { companyId: { in: visible } }] }] }, orderBy: { dueDate: 'asc' }, include: { company: { select: { id: true, name: true } }, taskType: { select: { id: true, name: true } } } });
    return rows.map((r) => ({ ...r, dueDate: fmt(r.dueDate), legalBasisMissing: r.kind === 'STATUTORY' && !r.legalBasis, sourceVerified: !!r.sourceVerifiedAt }));
  }
  /** Mốc luật định phải có căn cứ pháp lý; thay đổi căn cứ thì mất dấu "đã xác minh". */
  private legal(dto: DeadlineBody, cur?: { kind: string; legalBasis: string | null; legalSourceUrl: string | null; sourceVerifiedAt: Date | null; sourceVerifiedById: string | null }, uid?: string) {
    const kind = (dto.kind ?? cur?.kind ?? 'CUSTOM');
    const basis = dto.legalBasis === undefined ? (cur?.legalBasis ?? null) : (dto.legalBasis?.trim() || null);
    const url = dto.legalSourceUrl === undefined ? (cur?.legalSourceUrl ?? null) : (dto.legalSourceUrl?.trim() || null);
    if (kind === 'STATUTORY' && !basis) throw new BadRequestException('Mốc luật định phải ghi căn cứ pháp lý (số/ký hiệu văn bản, điều khoản). Hệ thống không tự đặt hạn theo luật khi chưa có nguồn.');
    if (dto.verifySource && !basis) throw new BadRequestException('Cần ghi căn cứ pháp lý trước khi đánh dấu đã đối chiếu nguồn.');
    const changed = !!cur && (basis !== cur.legalBasis || url !== cur.legalSourceUrl);
    const verify = dto.verifySource ? { sourceVerifiedAt: new Date(), sourceVerifiedById: uid ?? null } : changed ? { sourceVerifiedAt: null, sourceVerifiedById: null } : {};
    return { legalBasis: basis, legalSourceUrl: url, ...verify };
  }
  private async check(u: AuthUser, dto: DeadlineBody) {
    if (dto.dueDate < MIN_DATE || dto.dueDate > MAX_DATE) throw new BadRequestException('Ngày hạn phải trong khoảng 2000–2100.');
    if (dto.companyId) await this.access.requireCompany(u, dto.companyId);
    if (dto.periodId && !(await this.prisma.taxPeriod.count({ where: { id: dto.periodId, organizationId: u.orgId } }))) throw new BadRequestException('Kỳ kê khai không hợp lệ.');
    if (dto.taskTypeId && !(await this.prisma.taskType.count({ where: { id: dto.taskTypeId, organizationId: u.orgId } }))) throw new BadRequestException('Loại công việc không hợp lệ.');
  }
  /**
   * Tổng quan deadline cho trưởng nhóm: con số theo mốc, việc chưa giao đang gấp, "điểm nóng" theo người và theo doanh nghiệp,
   * mốc luật định/tùy chỉnh 30 ngày tới. Chỉ tính trong phạm vi dữ liệu người xem được thấy.
   */
  @Get('deadlines/overview') @RequirePerms('deadline:view')
  async overview(@CurrentUser() u: AuthUser, @Query() q: OverviewQuery) {
    const today = todayIn(await this.settings.tz(u.orgId)); const t0 = toDate(today); const t7 = toDate(addDays(today, 7)); const t30 = toDate(addDays(today, 30));
    const base: Prisma.TaskWhereInput = { organizationId: u.orgId, deletedAt: null, status: { in: OPEN_STATUSES as any }, company: { deletedAt: null, status: 'ACTIVE' }, AND: [await this.access.taskWhere(u)], ...(q.companyId ? { companyId: q.companyId } : {}) };
    const n = (extra: Prisma.TaskWhereInput) => this.prisma.task.count({ where: { ...base, ...extra } });
    const [overdue, due0, due3, due7, due30, unassignedUrgent, noReviewerSoon, hotUsers, hotUsersOver, hotCos, hotCosOver] = await Promise.all([
      n({ deadline: { lt: t0 } }), n({ deadline: t0 }), n({ deadline: { gte: t0, lte: toDate(addDays(today, 3)) } }), n({ deadline: { gte: t0, lte: t7 } }), n({ deadline: { gte: t0, lte: t30 } }),
      n({ assigneeId: null, deadline: { lte: t7 } }), n({ reviewerId: null, deadline: { gte: t0, lte: t7 } }),
      this.prisma.task.groupBy({ by: ['assigneeId'], where: { ...base, assigneeId: { not: null }, deadline: { lte: t7 } }, _count: { _all: true }, orderBy: { _count: { assigneeId: 'desc' } }, take: 10 }),
      this.prisma.task.groupBy({ by: ['assigneeId'], where: { ...base, assigneeId: { not: null }, deadline: { lt: t0 } }, _count: { _all: true } }),
      this.prisma.task.groupBy({ by: ['companyId'], where: { ...base, deadline: { lte: t7 } }, _count: { _all: true }, orderBy: { _count: { companyId: 'desc' } }, take: 10 }),
      this.prisma.task.groupBy({ by: ['companyId'], where: { ...base, deadline: { lt: t0 } }, _count: { _all: true } }),
    ]);
    const uOver = new Map(hotUsersOver.map((g) => [g.assigneeId, g._count._all])); const cOver = new Map(hotCosOver.map((g) => [g.companyId, g._count._all]));
    const [users, cos] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: hotUsers.map((g) => g.assigneeId!) }, organizationId: u.orgId }, select: { id: true, fullName: true } }),
      this.prisma.company.findMany({ where: { id: { in: hotCos.map((g) => g.companyId) }, organizationId: u.orgId }, select: { id: true, name: true } }),
    ]);
    const un = new Map(users.map((x) => [x.id, x.fullName])); const cn = new Map(cos.map((x) => [x.id, x.name]));
    const visible = await this.access.companyIds(u);
    const ms = await this.prisma.deadline.findMany({
      where: { organizationId: u.orgId, deletedAt: null, dueDate: { gte: t0, lte: t30 }, ...(q.companyId ? { companyId: q.companyId } : {}), AND: visible === 'ALL' ? [] : [{ OR: [{ companyId: null }, { companyId: { in: visible } }] }] },
      orderBy: { dueDate: 'asc' }, take: 10, select: { id: true, title: true, dueDate: true, kind: true, legalBasis: true, sourceVerifiedAt: true, company: { select: { name: true } } },
    });
    return {
      today, counts: { overdue, today: due0, within3: due3, within7: due7, within30: due30, unassignedUrgent, noReviewerSoon },
      byAssignee: hotUsers.map((g) => ({ userId: g.assigneeId, name: un.get(g.assigneeId!) ?? '—', urgent: g._count._all, overdue: uOver.get(g.assigneeId) ?? 0 })),
      byCompany: hotCos.map((g) => ({ companyId: g.companyId, name: cn.get(g.companyId) ?? '—', urgent: g._count._all, overdue: cOver.get(g.companyId) ?? 0 })),
      milestones: ms.map((m) => ({ id: m.id, title: m.title, date: fmt(m.dueDate)!, daysLeft: diffDays(fmt(m.dueDate)!, today), kind: m.kind, legalBasis: m.legalBasis, sourceVerified: !!m.sourceVerifiedAt, company: m.company?.name ?? null })),
    };
  }

  /** Quét & gửi nhắc ngay (thay vì chờ 07:00). An toàn khi bấm nhiều lần: nhắc đã gửi trong ngày không gửi lại. */
  @Post('deadlines/scan') @RequirePerms('deadline:manage')
  async scanNow(@CurrentUser() u: AuthUser) {
    const r = await this.jobs.scanNow(u.orgId);
    await this.audit.record(u, { action: 'deadline.scan', entityType: 'deadline', summary: r.queued ? 'Yêu cầu quét deadline thủ công (chạy nền)' : `Quét deadline thủ công: ${r.alerts} nhắc sắp hạn, ${r.overdue} quá hạn, ${r.milestones} mốc` });
    return r;
  }

  @Post('deadlines') @RequirePerms('deadline:manage')
  async create(@CurrentUser() u: AuthUser, @Body() dto: DeadlineBody) {
    await this.check(u, dto);
    const legal = this.legal(dto, undefined, u.id);
    const d = await this.prisma.deadline.create({ data: { ...legal, organizationId: u.orgId, title: dto.title.trim(), dueDate: toDate(dto.dueDate), kind: (dto.kind as any) ?? 'CUSTOM', companyId: dto.companyId ?? null, periodId: dto.periodId ?? null, taskTypeId: dto.taskTypeId ?? null, description: dto.description, createdById: u.id } });
    await this.audit.record(u, { action: 'deadline.create', entityType: 'deadline', entityId: d.id, companyId: d.companyId ?? undefined, summary: `Tạo mốc ${dto.title} (${dto.dueDate})` });
    return { ...d, dueDate: fmt(d.dueDate) };
  }
  @Put('deadlines/:id') @RequirePerms('deadline:manage')
  async update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DeadlineBody) {
    const cur = await this.prisma.deadline.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null } });
    if (!cur) throw new NotFoundException('Không tìm thấy mốc deadline.');
    if (cur.companyId) await this.access.requireCompany(u, cur.companyId); // mốc của doanh nghiệp ngoài phạm vi dữ liệu → 404
    await this.check(u, { ...dto, companyId: dto.companyId === undefined ? cur.companyId : dto.companyId });
    const legal = this.legal(dto, cur, u.id);
    await this.prisma.deadline.update({ where: { id }, data: { ...legal, title: dto.title.trim(), dueDate: toDate(dto.dueDate), kind: (dto.kind as any) ?? cur.kind, companyId: dto.companyId === undefined ? cur.companyId : dto.companyId, periodId: dto.periodId === undefined ? cur.periodId : dto.periodId, taskTypeId: dto.taskTypeId === undefined ? cur.taskTypeId : dto.taskTypeId, description: dto.description } });
    await this.audit.record(u, { action: 'deadline.update', entityType: 'deadline', entityId: id, summary: `Sửa mốc ${dto.title}: ${fmt(cur.dueDate)} → ${dto.dueDate}`, before: { dueDate: fmt(cur.dueDate) }, after: { dueDate: dto.dueDate } });
    return { ok: true };
  }
  @Delete('deadlines/:id') @RequirePerms('deadline:manage')
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const cur = await this.prisma.deadline.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null }, select: { companyId: true } });
    if (!cur) throw new NotFoundException('Không tìm thấy mốc deadline.');
    if (cur.companyId) await this.access.requireCompany(u, cur.companyId);
    await this.prisma.deadline.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.record(u, { action: 'deadline.delete', entityType: 'deadline', entityId: id, summary: 'Xóa mốc deadline' });
    return { ok: true };
  }
}

@Module({ imports: [SchedulerModule], controllers: [DeadlinesController] })
export class DeadlinesModule {}
