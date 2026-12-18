import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { Transform } from 'class-transformer';
import { computePeriod, customPeriod, PeriodSpec } from '@taxflow/shared';
import { PrismaService, Tx } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { AccessService } from '../../common/access.service';
import { AuthUser } from '../../common/auth.types';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { IsIsoDate } from '../../common/validators';
import { fmt, toDate } from '../../common/date.util';
import { todayIn } from '@taxflow/shared';
import { OPEN_STATUSES, DONE_STATUSES } from '@taxflow/shared';
import { SettingsService } from '../../common/settings.service';

const int = () => Transform(({ value }) => (value === undefined || value === '' ? undefined : parseInt(value, 10)));
class PeriodQuery {
  @IsOptional() @int() @IsInt() year?: number;
  @IsOptional() @IsIn(['MONTH', 'QUARTER', 'HALF_YEAR', 'YEAR', 'CUSTOM']) type?: string;
  /** true: kèm tiến độ công việc từng kỳ (theo phạm vi dữ liệu của người xem). */
  @IsOptional() @IsIn(['true', 'false']) stats?: string;
}
class CreatePeriodDto {
  @IsIn(['MONTH', 'QUARTER', 'HALF_YEAR', 'YEAR', 'CUSTOM']) type: 'MONTH' | 'QUARTER' | 'HALF_YEAR' | 'YEAR' | 'CUSTOM';
  @IsInt() @Min(2000) @Max(2100) year: number;
  @IsOptional() @IsInt() @Min(1) @Max(12) index?: number;
  @IsOptional() @IsIsoDate() startDate?: string;
  @IsOptional() @IsIsoDate() endDate?: string;
}
class YearCloseDto {
  @IsInt() @Min(2000) @Max(2100) year: number;
  @IsOptional() @IsBoolean() dryRun?: boolean;
}
class GenerateYearDto {
  @IsInt() @Min(2000) @Max(2100) year: number;
  @IsOptional() @IsIn(['MONTH', 'QUARTER', 'HALF_YEAR', 'YEAR'], { each: true }) types?: ('MONTH' | 'QUARTER' | 'HALF_YEAR' | 'YEAR')[];
}

@Injectable()
export class PeriodsService {
  constructor(private prisma: PrismaService, private audit: AuditService, private access: AccessService, private settings: SettingsService) {}

  /** Lấy hoặc tạo kỳ (idempotent). Dùng cả bởi template/generator. */
  async ensure(orgId: string, spec: PeriodSpec, tx?: Tx) {
    const db = (tx ?? this.prisma) as PrismaService;
    const where = { organizationId_type_year_index: { organizationId: orgId, type: spec.type, year: spec.year, index: spec.index } };
    const found = await db.taxPeriod.findUnique({ where });
    if (found) { if (found.deletedAt) return db.taxPeriod.update({ where: { id: found.id }, data: { deletedAt: null } }); return found; }
    return db.taxPeriod.create({ data: { organizationId: orgId, type: spec.type, year: spec.year, index: spec.index, label: spec.label, startDate: toDate(spec.startDate), endDate: toDate(spec.endDate) } });
  }
  specFor(dto: CreatePeriodDto): PeriodSpec {
    if (dto.type === 'CUSTOM') {
      if (!dto.startDate || !dto.endDate) throw new BadRequestException('Kỳ tùy chọn cần ngày bắt đầu và kết thúc.');
      if (dto.endDate < dto.startDate) throw new BadRequestException('Ngày kết thúc phải sau ngày bắt đầu.');
      return customPeriod(dto.year, dto.index ?? 1, dto.startDate, dto.endDate);
    }
    try { return computePeriod(dto.type, dto.year, dto.index ?? 1); } catch (e) { throw new BadRequestException((e as Error).message); }
  }

  async list(u: AuthUser, q: PeriodQuery) {
    const rows = await this.prisma.taxPeriod.findMany({ where: { organizationId: u.orgId, deletedAt: null, ...(q.year ? { year: q.year } : {}), ...(q.type ? { type: q.type as any } : {}) }, orderBy: [{ startDate: 'desc' }, { type: 'asc' }] });
    if (q.stats !== 'true' || !rows.length) return rows.map((r) => ({ ...r, startDate: fmt(r.startDate), endDate: fmt(r.endDate) }));
    const stats = await this.statsFor(u, rows.map((r) => r.id));
    return rows.map((r) => ({ ...r, startDate: fmt(r.startDate), endDate: fmt(r.endDate), stats: stats.get(r.id) ?? { total: 0, done: 0, open: 0, overdue: 0, percent: 0 } }));
  }
  /** Tiến độ công việc theo kỳ, chỉ tính các việc người xem được phép thấy. */
  private async statsFor(u: AuthUser, periodIds: string[]) {
    const t0 = todayIn(await this.settings.tz(u.orgId));
    const where = { AND: [await this.access.taskWhere(u), { periodId: { in: periodIds } }] };
    const [by, over] = await Promise.all([
      this.prisma.task.groupBy({ by: ['periodId', 'status'], where, _count: { _all: true } }),
      this.prisma.task.groupBy({ by: ['periodId'], where: { AND: [where, { status: { in: OPEN_STATUSES as any }, deadline: { lt: toDate(t0) } }] }, _count: { _all: true } }),
    ]);
    const out = new Map<string, { total: number; done: number; open: number; overdue: number; percent: number }>();
    for (const g of by) {
      const e = out.get(g.periodId) ?? { total: 0, done: 0, open: 0, overdue: 0, percent: 0 };
      e.total += g._count._all; if ((DONE_STATUSES as readonly string[]).includes(g.status)) e.done += g._count._all; else e.open += g._count._all;
      out.set(g.periodId, e);
    }
    for (const g of over) { const e = out.get(g.periodId); if (e) e.overdue = g._count._all; }
    for (const e of out.values()) e.percent = e.total ? Math.round((e.done / e.total) * 100) : 0;
    return out;
  }
  /** Xem trước khi đóng kỳ: số việc còn mở (toàn tổ chức) và danh sách việc cản trở (trong phạm vi người xem). */
  async closePreview(u: AuthUser, id: string) {
    const p = await this.prisma.taxPeriod.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null } });
    if (!p) throw new NotFoundException('Không tìm thấy kỳ.');
    const openAll = await this.prisma.task.count({ where: { organizationId: u.orgId, periodId: id, deletedAt: null, status: { in: OPEN_STATUSES as any } } });
    const scoped = { AND: [await this.access.taskWhere(u), { periodId: id, status: { in: OPEN_STATUSES as any } }] };
    const [visible, blockers, stats] = await Promise.all([
      this.prisma.task.count({ where: scoped }),
      this.prisma.task.findMany({ where: scoped, take: 20, orderBy: { deadline: 'asc' }, select: { id: true, code: true, title: true, status: true, deadline: true, company: { select: { id: true, name: true } }, assignee: { select: { id: true, fullName: true } } } }),
      this.statsFor(u, [id]),
    ]);
    return { id, label: p.label, isClosed: p.isClosed, canClose: openAll === 0, openTasks: openAll, hiddenByScope: openAll - visible, stats: stats.get(id) ?? { total: 0, done: 0, open: 0, overdue: 0, percent: 0 }, blockers: blockers.map((b) => ({ ...b, deadline: fmt(b.deadline) })) };
  }
  async create(u: AuthUser, dto: CreatePeriodDto) {
    const spec = this.specFor(dto);
    if (dto.type === 'CUSTOM') {
      const n = await this.prisma.taxPeriod.count({ where: { organizationId: u.orgId, type: 'CUSTOM', year: dto.year } });
      spec.index = n + 1;
    }
    const p = await this.ensure(u.orgId, spec);
    await this.audit.record(u, { action: 'period.create', entityType: 'period', entityId: p.id, summary: `Tạo kỳ kê khai ${p.label}` });
    return { ...p, startDate: fmt(p.startDate), endDate: fmt(p.endDate) };
  }
  async generateYear(u: AuthUser, dto: GenerateYearDto) {
    const types = dto.types ?? ['MONTH', 'QUARTER', 'HALF_YEAR', 'YEAR'];
    const specs: PeriodSpec[] = [];
    if (types.includes('MONTH')) for (let m = 1; m <= 12; m++) specs.push(computePeriod('MONTH', dto.year, m));
    if (types.includes('QUARTER')) for (let q = 1; q <= 4; q++) specs.push(computePeriod('QUARTER', dto.year, q));
    if (types.includes('HALF_YEAR')) for (let h = 1; h <= 2; h++) specs.push(computePeriod('HALF_YEAR', dto.year, h));
    if (types.includes('YEAR')) specs.push(computePeriod('YEAR', dto.year, 1));
    for (const s of specs) await this.ensure(u.orgId, s);
    await this.audit.record(u, { action: 'period.generate_year', entityType: 'period', summary: `Tạo các kỳ kê khai năm ${dto.year} (${specs.length} kỳ)` });
    return { count: specs.length };
  }
  async setClosed(u: AuthUser, id: string, closed: boolean) {
    const p = await this.prisma.taxPeriod.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null } });
    if (!p) throw new NotFoundException('Không tìm thấy kỳ.');
    if (closed) {
      const open = await this.prisma.task.count({ where: { organizationId: u.orgId, periodId: id, deletedAt: null, status: { in: OPEN_STATUSES as any } } });
      if (open) throw new ConflictException(`Kỳ còn ${open} công việc chưa hoàn thành, không thể đóng kỳ.`);
    }
    await this.prisma.taxPeriod.update({ where: { id }, data: { isClosed: closed } });
    await this.audit.record(u, { action: closed ? 'period.close' : 'period.open', entityType: 'period', entityId: id, summary: `${closed ? 'Đóng' : 'Mở lại'} kỳ ${p.label}` });
    return { ok: true };
  }
  /**
   * Đóng/mở cả năm: đóng mọi kỳ chưa đóng của năm mà KHÔNG còn việc mở; kỳ còn việc mở được liệt kê (không đóng).
   * Mở lại: mở mọi kỳ đang đóng của năm. Có chế độ xem trước (dryRun).
   */
  async closeYear(u: AuthUser, dto: YearCloseDto, closed: boolean) {
    const periods = await this.prisma.taxPeriod.findMany({ where: { organizationId: u.orgId, deletedAt: null, year: dto.year, isClosed: !closed }, orderBy: { startDate: 'asc' } });
    const res = { year: dto.year, action: closed ? 'close' : 'open', dryRun: !!dto.dryRun, changed: [] as string[], blocked: [] as { id: string; label: string; openTasks: number }[] };
    const openBy = closed && periods.length ? await this.prisma.task.groupBy({ by: ['periodId'], where: { organizationId: u.orgId, deletedAt: null, periodId: { in: periods.map((p) => p.id) }, status: { in: OPEN_STATUSES as any } }, _count: { _all: true } }) : [];
    const openMap = new Map(openBy.map((g) => [g.periodId, g._count._all]));
    const okIds: string[] = [];
    for (const p of periods) {
      const n = openMap.get(p.id) ?? 0;
      if (closed && n > 0) res.blocked.push({ id: p.id, label: p.label, openTasks: n });
      else { okIds.push(p.id); res.changed.push(p.label); }
    }
    if (!dto.dryRun && okIds.length) {
      await this.prisma.taxPeriod.updateMany({ where: { organizationId: u.orgId, id: { in: okIds }, isClosed: !closed }, data: { isClosed: closed } });
      await this.audit.record(u, { action: closed ? 'period.close_year' : 'period.open_year', entityType: 'period', summary: `${closed ? 'Đóng' : 'Mở lại'} ${okIds.length} kỳ của năm ${dto.year}${res.blocked.length ? ` (${res.blocked.length} kỳ còn việc mở nên chưa đóng)` : ''}`, after: { labels: res.changed, blocked: res.blocked.map((b) => b.label) } });
    }
    return res;
  }
  async remove(u: AuthUser, id: string) {
    const p = await this.prisma.taxPeriod.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null } });
    if (!p) throw new NotFoundException('Không tìm thấy kỳ.');
    const [t, d] = await Promise.all([this.prisma.task.count({ where: { periodId: id } }), this.prisma.document.count({ where: { periodId: id } })]);
    if (t || d) throw new ConflictException('Kỳ đã có công việc/tài liệu, không thể xóa.');
    await this.prisma.taxPeriod.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.record(u, { action: 'period.delete', entityType: 'period', entityId: id, summary: `Xóa kỳ ${p.label}` });
    return { ok: true };
  }
  /** Tab "Kỳ kê khai" của doanh nghiệp: các kỳ + tiến độ công việc. */
  async forCompany(u: AuthUser, companyId: string) {
    await this.access.requireCompany(u, companyId);
    const tw = await this.access.taskWhere(u);
    const groups = await this.prisma.task.groupBy({ by: ['periodId', 'status'], where: { AND: [tw, { companyId }] }, _count: { _all: true } });
    const ids = [...new Set(groups.map((g) => g.periodId))];
    const periods = await this.prisma.taxPeriod.findMany({ where: { id: { in: ids } }, orderBy: { startDate: 'desc' } });
    return periods.map((p) => {
      const g = groups.filter((x) => x.periodId === p.id);
      const total = g.reduce((s, x) => s + x._count._all, 0);
      const done = g.filter((x) => x.status === 'COMPLETED' || x.status === 'LOCKED').reduce((s, x) => s + x._count._all, 0);
      return { id: p.id, label: p.label, type: p.type, startDate: fmt(p.startDate), endDate: fmt(p.endDate), isClosed: p.isClosed, total, done, percent: total ? Math.round((done / total) * 100) : 0 };
    });
  }
}

@ApiTags('tax-periods') @ApiBearerAuth() @Controller('tax-periods')
export class PeriodsController {
  constructor(private svc: PeriodsService) {}
  @Get() @RequirePerms('period:view') list(@CurrentUser() u: AuthUser, @Query() q: PeriodQuery) { return this.svc.list(u, q); }
  @Get('company/:companyId') @RequirePerms('period:view') forCompany(@CurrentUser() u: AuthUser, @Param('companyId', ParseUUIDPipe) id: string) { return this.svc.forCompany(u, id); }
  @Get(':id/close-preview') @RequirePerms('period:view') closePreview(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.closePreview(u, id); }
  @Post() @RequirePerms('period:manage') create(@CurrentUser() u: AuthUser, @Body() dto: CreatePeriodDto) { return this.svc.create(u, dto); }
  @Post('generate-year') @RequirePerms('period:manage') gen(@CurrentUser() u: AuthUser, @Body() dto: GenerateYearDto) { return this.svc.generateYear(u, dto); }
  @Post('close-year') @RequirePerms('period:manage') closeYear(@CurrentUser() u: AuthUser, @Body() dto: YearCloseDto) { return this.svc.closeYear(u, dto, true); }
  @Post('open-year') @RequirePerms('period:manage') openYear(@CurrentUser() u: AuthUser, @Body() dto: YearCloseDto) { return this.svc.closeYear(u, dto, false); }
  @Post(':id/close') @RequirePerms('period:manage') close(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.setClosed(u, id, true); }
  @Post(':id/open') @RequirePerms('period:manage') open(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.setClosed(u, id, false); }
  @Delete(':id') @RequirePerms('period:manage') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.remove(u, id); }
}

@Module({ controllers: [PeriodsController], providers: [PeriodsService], exports: [PeriodsService] })
export class TaxPeriodsModule {}
