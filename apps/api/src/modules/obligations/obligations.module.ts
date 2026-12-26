import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { forEachGrouped } from '../../common/concurrency';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';
import { DONE_STATUSES, OBLIGATION_FREQUENCIES, OBLIGATION_FREQUENCY_LABEL, OBLIGATION_KINDS, OBLIGATION_KIND_KEYS, DueRule, ObligationFrequency, addDays, dueDateFor, obligationPeriods, validateDueRule } from '@taxflow/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser } from '../../common/auth.types';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { PageQuery, pageOf, paging } from '../../common/pagination';
import { IsIsoDate } from '../../common/validators';
import { fmt, toDate, today } from '../../common/date.util';
import { SettingsService } from '../../common/settings.service';
import { TasksModule } from '../tasks/tasks.module';
import { TasksService } from '../tasks/tasks.service';
import { ArrayMaxSize, IsArray, IsBoolean } from 'class-validator';

/**
 * Nghĩa vụ thuế theo từng doanh nghiệp.
 *  - Không có hạn "mặc định theo luật": quy tắc hạn do người dùng nhập + căn cứ pháp lý, rồi người có quyền XÁC NHẬN.
 *  - Quy tắc đã xác nhận không sửa tại chỗ: muốn đổi phải "sửa đổi có hiệu lực từ ngày" → tạo dòng mới, dòng cũ tự đóng.
 *  - Không bao giờ tự áp sang doanh nghiệp khác.
 */
class DueRuleDto { @Type(() => Number) @IsInt() @Min(0) @Max(24) monthsAfterPeriodEnd: number; @Type(() => Number) @IsInt() @Min(1) @Max(31) day: number; }
class ObligationBase {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(200) name?: string;
  @IsOptional() @IsIn(OBLIGATION_FREQUENCIES as any) frequency?: ObligationFrequency;
  @IsOptional() @IsObject() @Type(() => DueRuleDto) dueRule?: DueRuleDto;
  @IsOptional() @IsString() @MaxLength(2000) legalBasis?: string | null;
  @IsOptional() @IsUUID() taskTypeId?: string | null;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string | null;
}
class CreateObligationDto extends ObligationBase {
  @IsIn(OBLIGATION_KIND_KEYS) kind: string;
  @IsString() @MinLength(2) @MaxLength(200) declare name: string;
  @IsIn(OBLIGATION_FREQUENCIES as any) declare frequency: ObligationFrequency;
  @IsObject() @Type(() => DueRuleDto) declare dueRule: DueRuleDto;
  @IsIsoDate() effectiveFrom: string;
  @IsOptional() @IsIsoDate() effectiveTo?: string | null;
}
class UpdateObligationDto extends ObligationBase {}
class ReviseDto extends ObligationBase { @IsIsoDate() effectiveFrom: string; @IsOptional() @IsIsoDate() effectiveTo?: string | null; }
class EndDto { @IsIsoDate() effectiveTo: string; }
class ConfirmDto { @IsOptional() @IsString() @MaxLength(2000) legalBasis?: string; }
class ListQuery extends PageQuery {
  @IsOptional() @IsUUID() companyId?: string;
  @IsOptional() @IsIn(OBLIGATION_KIND_KEYS) kind?: string;
  @IsOptional() @IsIn(['DRAFT', 'CONFIRMED']) ruleStatus?: string;
  @IsOptional() @IsIsoDate() asOf?: string;
  @IsOptional() @IsIn(['true', 'false']) history?: string;
}
class DueQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(2000) @Max(2100) fromYear?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(2000) @Max(2100) toYear?: number;
}

class CoverageQuery extends PageQuery {
  @IsUUID() periodId: string;
  @IsOptional() @IsUUID() companyId?: string;
  @IsOptional() @IsIn(OBLIGATION_KIND_KEYS) kind?: string;
  @IsOptional() @IsIn(['MISSING', 'HAS_TASK', 'BLOCKED', 'DRAFT', 'NO_TASK_TYPE', 'COMPANY_LOCKED', 'COMPANY_INACTIVE', 'PERIOD_CLOSED']) state?: string;
}
class GenerateDto {
  @IsUUID() periodId: string;
  @IsOptional() @IsUUID() companyId?: string;
  @IsOptional() @IsIn(OBLIGATION_KIND_KEYS) kind?: string;
  /** Chỉ tạo cho các nghĩa vụ này (mặc định: mọi nghĩa vụ còn thiếu việc khớp bộ lọc). */
  @IsOptional() @IsArray() @ArrayMaxSize(1000) @IsUUID(undefined, { each: true }) obligationIds?: string[];
  @IsOptional() @IsBoolean() dryRun?: boolean;
}
class SyncDto {
  @IsUUID() periodId: string;
  @IsOptional() @IsUUID() companyId?: string;
  @IsOptional() @IsIn(OBLIGATION_KIND_KEYS) kind?: string;
  @IsOptional() @IsBoolean() dryRun?: boolean;
}
class MatrixQuery extends PageQuery {
  @Type(() => Number) @IsInt() @Min(2000) @Max(2100) year: number;
  @IsIn(['MONTH', 'QUARTER', 'HALF_YEAR', 'YEAR']) type: 'MONTH' | 'QUARTER' | 'HALF_YEAR' | 'YEAR';
  @IsOptional() @IsIn(OBLIGATION_KIND_KEYS) kind?: string;
}
const PERIOD_FREQ: Record<string, ObligationFrequency> = { MONTH: 'MONTHLY', QUARTER: 'QUARTERLY', HALF_YEAR: 'HALF_YEARLY', YEAR: 'YEARLY' };
const GENERATE_BATCH = 500;

type Row = Prisma.TaxObligationGetPayload<{}>;
const view = (r: Row, asOf: string) => {
  const from = fmt(r.effectiveFrom)!; const to = fmt(r.effectiveTo);
  return {
    id: r.id, companyId: r.companyId, kind: r.kind, kindLabel: OBLIGATION_KINDS.find((k) => k.key === r.kind)?.label ?? r.kind, name: r.name,
    frequency: r.frequency, frequencyLabel: OBLIGATION_FREQUENCY_LABEL[r.frequency as ObligationFrequency] ?? r.frequency, dueRule: r.dueRule as unknown as DueRule,
    legalBasis: r.legalBasis, ruleStatus: r.ruleStatus, confirmedById: r.confirmedById, confirmedAt: r.confirmedAt, effectiveFrom: from, effectiveTo: to,
    inEffect: from <= asOf && (!to || to >= asOf), taskTypeId: r.taskTypeId, notes: r.notes, supersedesId: r.supersedesId, createdAt: r.createdAt, updatedAt: r.updatedAt,
  };
};
const rangesOverlap = (aFrom: string, aTo: string | null, bFrom: string, bTo: string | null) => aFrom <= (bTo ?? '9999-12-31') && bFrom <= (aTo ?? '9999-12-31');

@Injectable()
export class ObligationsService {
  constructor(private prisma: PrismaService, private access: AccessService, private audit: AuditService, private settings: SettingsService, private tasks: TasksService) {}

  kinds() { return { kinds: OBLIGATION_KINDS, frequencies: OBLIGATION_FREQUENCIES.map((k) => ({ key: k, label: OBLIGATION_FREQUENCY_LABEL[k] })) }; }

  private async owned(u: AuthUser, id: string): Promise<Row> {
    const r = await this.prisma.taxObligation.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null } });
    if (!r) throw new NotFoundException('Không tìm thấy nghĩa vụ thuế.');
    await this.access.requireCompany(u, r.companyId); // ngoài phạm vi dữ liệu → 404
    return r;
  }
  private async writableCompany(u: AuthUser, companyId: string) {
    const c = await this.access.requireCompany(u, companyId);
    if (c.isLocked) throw new ForbiddenException('Doanh nghiệp đang bị khóa, không thể sửa nghĩa vụ thuế.');
    return c;
  }
  private checkRule(rule: unknown) { const e = validateDueRule(rule); if (e) throw new BadRequestException(e); }
  private async checkTaskType(u: AuthUser, id?: string | null) {
    if (id && !(await this.prisma.taskType.count({ where: { id, organizationId: u.orgId, deletedAt: null } }))) throw new BadRequestException('Loại công việc không hợp lệ.');
  }
  /** Khóa theo chuỗi (doanh nghiệp, loại, tên) để hai yêu cầu đồng thời không tạo hai khoảng hiệu lực chồng nhau. */
  private async lockSeries(tx: Prisma.TransactionClient, companyId: string, kind: string, name: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`obl:${companyId}:${kind}:${name.trim().toLowerCase()}`}))`;
  }
  private async assertNoOverlap(tx: Prisma.TransactionClient, u: AuthUser, companyId: string, kind: string, name: string, from: string, to: string | null, ignoreId?: string) {
    const others = await tx.taxObligation.findMany({ where: { organizationId: u.orgId, companyId, kind, name: { equals: name.trim(), mode: 'insensitive' }, deletedAt: null, ...(ignoreId ? { id: { not: ignoreId } } : {}) } });
    const hit = others.find((o) => rangesOverlap(from, to, fmt(o.effectiveFrom)!, fmt(o.effectiveTo)));
    if (hit) throw new ConflictException(`Khoảng hiệu lực trùng với một dòng đã có (${fmt(hit.effectiveFrom)} → ${fmt(hit.effectiveTo) ?? 'không giới hạn'}). Hãy dùng "Sửa đổi có hiệu lực từ ngày" để đổi quy tắc.`);
  }

  async listForCompany(u: AuthUser, companyId: string, q: { asOf?: string; history?: string }) {
    await this.access.requireCompany(u, companyId);
    const asOf = q.asOf ?? today();
    const rows = await this.prisma.taxObligation.findMany({
      where: { organizationId: u.orgId, companyId, deletedAt: null, ...(q.history === 'true' ? {} : { OR: [{ effectiveTo: null }, { effectiveTo: { gte: toDate(asOf) } }] }) },
      orderBy: [{ kind: 'asc' }, { name: 'asc' }, { effectiveFrom: 'desc' }],
    });
    return rows.map((r) => view(r, asOf));
  }

  async list(u: AuthUser, q: ListQuery) {
    const asOf = q.asOf ?? today(); const p = paging(q);
    const and: Prisma.TaxObligationWhereInput[] = [{ organizationId: u.orgId, deletedAt: null, company: { is: { ...(await this.access.companyWhere(u)), deletedAt: null } } }];
    if (q.companyId) and.push({ companyId: q.companyId });
    if (q.kind) and.push({ kind: q.kind });
    if (q.ruleStatus) and.push({ ruleStatus: q.ruleStatus });
    if (q.history !== 'true') and.push({ OR: [{ effectiveTo: null }, { effectiveTo: { gte: toDate(asOf) } }] });
    if (q.q?.trim()) and.push({ OR: [{ name: { contains: q.q.trim(), mode: 'insensitive' } }, { company: { is: { OR: [{ name: { contains: q.q.trim(), mode: 'insensitive' } }, { taxCode: { contains: q.q.trim() } }, { code: { contains: q.q.trim(), mode: 'insensitive' } }] } } }] });
    const where = { AND: and };
    const [total, rows] = await Promise.all([
      this.prisma.taxObligation.count({ where }),
      this.prisma.taxObligation.findMany({ where, orderBy: [{ company: { name: 'asc' } }, { kind: 'asc' }, { effectiveFrom: 'desc' }], skip: p.skip, take: p.take, include: { company: { select: { id: true, code: true, name: true, taxCode: true } } } }),
    ]);
    return pageOf(rows.map((r) => ({ ...view(r, asOf), company: r.company })), total, { page: p.page, pageSize: p.pageSize });
  }

  async get(u: AuthUser, id: string) { const r = await this.owned(u, id); return view(r, today()); }

  async create(u: AuthUser, companyId: string, dto: CreateObligationDto) {
    await this.writableCompany(u, companyId);
    this.checkRule(dto.dueRule); await this.checkTaskType(u, dto.taskTypeId);
    const to = dto.effectiveTo ?? null;
    if (to && to < dto.effectiveFrom) throw new BadRequestException('Ngày hết hiệu lực phải sau ngày bắt đầu.');
    const r = await this.prisma.$transaction(async (tx) => {
      await this.lockSeries(tx, companyId, dto.kind, dto.name);
      await this.assertNoOverlap(tx, u, companyId, dto.kind, dto.name, dto.effectiveFrom, to);
      return tx.taxObligation.create({ data: { organizationId: u.orgId, companyId, kind: dto.kind, name: dto.name.trim(), frequency: dto.frequency, dueRule: { monthsAfterPeriodEnd: dto.dueRule.monthsAfterPeriodEnd, day: dto.dueRule.day }, legalBasis: dto.legalBasis?.trim() || null, effectiveFrom: toDate(dto.effectiveFrom), effectiveTo: to ? toDate(to) : null, taskTypeId: dto.taskTypeId ?? null, notes: dto.notes?.trim() || null, createdById: u.id } });
    });
    await this.audit.record(u, { action: 'tax_obligation.create', entityType: 'tax_obligation', entityId: r.id, summary: `Thêm nghĩa vụ "${r.name}" (nháp, chưa xác nhận)`, after: view(r, today()) });
    return view(r, today());
  }

  async update(u: AuthUser, id: string, dto: UpdateObligationDto) {
    const cur = await this.owned(u, id); await this.writableCompany(u, cur.companyId);
    const ruleChange = dto.name !== undefined || dto.frequency !== undefined || dto.dueRule !== undefined || dto.legalBasis !== undefined;
    if (cur.ruleStatus === 'CONFIRMED' && ruleChange) throw new ConflictException('Quy tắc đã xác nhận không được sửa tại chỗ. Hãy dùng "Sửa đổi có hiệu lực từ ngày" để giữ lịch sử.');
    if (dto.dueRule) this.checkRule(dto.dueRule);
    await this.checkTaskType(u, dto.taskTypeId);
    const r = await this.prisma.$transaction(async (tx) => {
      if (dto.name !== undefined && dto.name.trim().toLowerCase() !== cur.name.toLowerCase()) {
        await this.lockSeries(tx, cur.companyId, cur.kind, dto.name);
        await this.assertNoOverlap(tx, u, cur.companyId, cur.kind, dto.name, fmt(cur.effectiveFrom)!, fmt(cur.effectiveTo), id);
      }
      return tx.taxObligation.update({ where: { id }, data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}), ...(dto.frequency ? { frequency: dto.frequency } : {}),
        ...(dto.dueRule ? { dueRule: { monthsAfterPeriodEnd: dto.dueRule.monthsAfterPeriodEnd, day: dto.dueRule.day } } : {}),
        ...(dto.legalBasis !== undefined ? { legalBasis: dto.legalBasis?.trim() || null } : {}), ...(dto.taskTypeId !== undefined ? { taskTypeId: dto.taskTypeId } : {}), ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
      } });
    });
    await this.audit.record(u, { action: 'tax_obligation.update', entityType: 'tax_obligation', entityId: id, summary: `Cập nhật nghĩa vụ "${r.name}"`, before: view(cur, today()), after: view(r, today()) });
    return view(r, today());
  }

  async confirm(u: AuthUser, id: string, dto: ConfirmDto) {
    const cur = await this.owned(u, id); await this.writableCompany(u, cur.companyId);
    if (cur.ruleStatus === 'CONFIRMED') throw new ConflictException('Quy tắc đã được xác nhận.');
    if ((await this.settings.get(u.orgId, 'obligations')).requireDifferentConfirmer && cur.createdById && cur.createdById === u.id) throw new ForbiddenException('Tổ chức đang bật nguyên tắc 4 mắt: người xác nhận quy tắc hạn phải khác người tạo/sửa quy tắc đó.');
    const basis = (dto.legalBasis ?? cur.legalBasis ?? '').trim();
    if (!basis) throw new BadRequestException('Cần nêu căn cứ pháp lý (văn bản, điều khoản) trước khi xác nhận quy tắc hạn.');
    const r = await this.prisma.taxObligation.update({ where: { id }, data: { ruleStatus: 'CONFIRMED', legalBasis: basis, confirmedById: u.id, confirmedAt: new Date() } });
    await this.audit.record(u, { action: 'tax_obligation.confirm', entityType: 'tax_obligation', entityId: id, summary: `Xác nhận quy tắc hạn "${r.name}" – căn cứ: ${basis.slice(0, 120)}`, after: view(r, today()) });
    return view(r, today());
  }

  /** Đổi quy tắc có hiệu lực từ ngày X: dòng hiện tại đóng lại ngày X-1, tạo dòng mới ở trạng thái nháp (phải xác nhận lại). */
  async revise(u: AuthUser, id: string, dto: ReviseDto) {
    const cur = await this.owned(u, id); await this.writableCompany(u, cur.companyId);
    if (dto.dueRule) this.checkRule(dto.dueRule);
    await this.checkTaskType(u, dto.taskTypeId);
    const curFrom = fmt(cur.effectiveFrom)!; const curTo = fmt(cur.effectiveTo);
    if (dto.effectiveFrom <= curFrom) throw new BadRequestException('Ngày hiệu lực mới phải sau ngày bắt đầu của quy tắc hiện tại.');
    const name = (dto.name ?? cur.name).trim();
    const out = await this.prisma.$transaction(async (tx) => {
      await this.lockSeries(tx, cur.companyId, cur.kind, cur.name); if (name.toLowerCase() !== cur.name.toLowerCase()) await this.lockSeries(tx, cur.companyId, cur.kind, name);
      const later = await tx.taxObligation.count({ where: { organizationId: u.orgId, companyId: cur.companyId, kind: cur.kind, name: { equals: cur.name, mode: 'insensitive' }, deletedAt: null, effectiveFrom: { gt: cur.effectiveFrom } } });
      if (later) throw new ConflictException('Đã có bản sửa đổi mới hơn. Hãy sửa đổi từ bản mới nhất.');
      const newTo = dto.effectiveTo !== undefined ? dto.effectiveTo : curTo;
      if (newTo && newTo < dto.effectiveFrom) throw new BadRequestException('Ngày hết hiệu lực phải sau ngày bắt đầu.');
      const prevEnd = addDays(dto.effectiveFrom, -1);
      const closeTo = curTo && curTo < prevEnd ? curTo : prevEnd;
      await tx.taxObligation.update({ where: { id }, data: { effectiveTo: toDate(closeTo) } });
      await this.assertNoOverlap(tx, u, cur.companyId, cur.kind, name, dto.effectiveFrom, newTo ?? null, id);
      const created = await tx.taxObligation.create({ data: {
        organizationId: u.orgId, companyId: cur.companyId, kind: cur.kind, name, frequency: dto.frequency ?? cur.frequency,
        dueRule: dto.dueRule ? { monthsAfterPeriodEnd: dto.dueRule.monthsAfterPeriodEnd, day: dto.dueRule.day } : (cur.dueRule as Prisma.InputJsonValue),
        legalBasis: dto.legalBasis !== undefined ? (dto.legalBasis?.trim() || null) : cur.legalBasis, effectiveFrom: toDate(dto.effectiveFrom), effectiveTo: newTo ? toDate(newTo) : null,
        taskTypeId: dto.taskTypeId !== undefined ? dto.taskTypeId : cur.taskTypeId, notes: dto.notes !== undefined ? (dto.notes?.trim() || null) : cur.notes, supersedesId: cur.id, createdById: u.id } });
      return created;
    });
    await this.audit.record(u, { action: 'tax_obligation.revise', entityType: 'tax_obligation', entityId: out.id, summary: `Sửa đổi nghĩa vụ "${out.name}" có hiệu lực từ ${dto.effectiveFrom} (bản nháp, cần xác nhận lại)`, before: view(cur, today()), after: view(out, today()) });
    return view(out, today());
  }

  async end(u: AuthUser, id: string, dto: EndDto) {
    const cur = await this.owned(u, id); await this.writableCompany(u, cur.companyId);
    if (dto.effectiveTo < fmt(cur.effectiveFrom)!) throw new BadRequestException('Ngày kết thúc không được trước ngày bắt đầu hiệu lực.');
    const later = await this.prisma.taxObligation.count({ where: { organizationId: u.orgId, companyId: cur.companyId, kind: cur.kind, name: { equals: cur.name, mode: 'insensitive' }, deletedAt: null, effectiveFrom: { gt: cur.effectiveFrom } } });
    if (later && (!cur.effectiveTo || dto.effectiveTo > fmt(cur.effectiveTo)!)) throw new ConflictException('Không thể kéo dài hiệu lực vì đã có bản sửa đổi mới hơn.');
    const r = await this.prisma.taxObligation.update({ where: { id }, data: { effectiveTo: toDate(dto.effectiveTo) } });
    await this.audit.record(u, { action: 'tax_obligation.end', entityType: 'tax_obligation', entityId: id, summary: `Kết thúc nghĩa vụ "${r.name}" ngày ${dto.effectiveTo}`, before: view(cur, today()), after: view(r, today()) });
    return view(r, today());
  }

  async remove(u: AuthUser, id: string) {
    const cur = await this.owned(u, id); await this.writableCompany(u, cur.companyId);
    if (await this.prisma.taxObligation.count({ where: { organizationId: u.orgId, supersedesId: id, deletedAt: null } })) throw new ConflictException('Dòng này đã có bản sửa đổi kế tiếp nên không xóa được (để giữ lịch sử).');
    await this.prisma.taxObligation.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.record(u, { action: 'tax_obligation.delete', entityType: 'tax_obligation', entityId: id, summary: `Xóa nghĩa vụ "${cur.name}"`, before: view(cur, today()) });
    return { ok: true };
  }


  // ───────────────────────── Phủ nghĩa vụ theo kỳ & tạo việc từ nghĩa vụ đã xác nhận ─────────────────────────
  /**
   * Với một kỳ: mỗi nghĩa vụ có hiệu lực (tần suất khớp loại kỳ, NGÀY KẾT THÚC kỳ nằm trong khoảng hiệu lực) đã có việc chưa,
   * hạn tính theo quy tắc + lịch làm việc của tổ chức. Chỉ quy tắc ĐÃ XÁC NHẬN mới được dùng để tạo việc.
   */
  private async coverage(u: AuthUser, periodId: string, f: { companyId?: string; kind?: string; obligationIds?: string[] }) {
    const period = await this.prisma.taxPeriod.findFirst({ where: { id: periodId, organizationId: u.orgId, deletedAt: null } });
    if (!period) throw new BadRequestException('Kỳ kê khai không tồn tại.');
    const freq = PERIOD_FREQ[period.type];
    const pEnd = fmt(period.endDate)!;
    const t0 = today(await this.settings.tz(u.orgId));
    if (!freq) return { period, rows: [] as any[], note: 'Kỳ tùy chọn không gắn với tần suất nghĩa vụ nào.', t0 };
    const st = await this.settings.get(u.orgId, 'obligations');
    const cal = { roll: st.rollToBusinessDay, holidays: st.holidays as string[], weekendDays: st.weekendDays as number[] };
    const obls = await this.prisma.taxObligation.findMany({
      where: { organizationId: u.orgId, deletedAt: null, frequency: freq, effectiveFrom: { lte: period.endDate }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: period.endDate } }],
        ...(f.companyId ? { companyId: f.companyId } : {}), ...(f.kind ? { kind: f.kind } : {}), ...(f.obligationIds ? { id: { in: f.obligationIds } } : {}),
        company: { is: { ...(await this.access.companyWhere(u)), deletedAt: null } } },
      orderBy: [{ company: { name: 'asc' } }, { kind: 'asc' }, { name: 'asc' }], take: 20_000,
      include: { company: { select: { id: true, code: true, name: true, taxCode: true, isLocked: true, status: true, members: { select: { userId: true, memberRole: true } } } } },
    });
    const tasks = await this.prisma.task.findMany({ where: { organizationId: u.orgId, periodId, deletedAt: null, obligationId: { in: obls.map((o) => o.id) } }, select: { id: true, code: true, status: true, deadline: true, obligationId: true, assignee: { select: { id: true, fullName: true } } } });
    const byObl = new Map(tasks.map((t) => [t.obligationId!, t]));
    const rows = obls.map((o) => {
      const dueDate = dueDateFor(pEnd, o.dueRule as unknown as DueRule, cal);
      const task = byObl.get(o.id);
      let state = 'MISSING';
      if (task) state = 'HAS_TASK';
      else if (o.ruleStatus !== 'CONFIRMED') state = 'DRAFT';
      else if (!o.taskTypeId) state = 'NO_TASK_TYPE';
      else if (o.company.isLocked) state = 'COMPANY_LOCKED';
      else if (o.company.status !== 'ACTIVE') state = 'COMPANY_INACTIVE';
      else if (period.isClosed) state = 'PERIOD_CLOSED';
      const done = task ? (DONE_STATUSES as readonly string[]).includes(task.status) : false;
      return {
        obligationId: o.id, kind: o.kind, name: o.name, ruleStatus: o.ruleStatus, taskTypeId: o.taskTypeId, legalBasis: o.legalBasis, dueRule: o.dueRule as unknown as DueRule,
        company: { id: o.company.id, code: o.company.code, name: o.company.name, taxCode: o.company.taxCode }, members: o.company.members,
        dueDate, rawOverdue: !task && dueDate < t0, state,
        task: task ? { id: task.id, code: task.code, status: task.status, deadline: fmt(task.deadline)!, assignee: task.assignee, overdue: !done && fmt(task.deadline)! < t0, deadlineMismatch: fmt(task.deadline) !== dueDate } : null,
      };
    });
    return { period, rows, note: null as string | null, t0 };
  }

  async periodCoverage(u: AuthUser, q: CoverageQuery) {
    const c = await this.coverage(u, q.periodId, q); const p = paging(q);
    const sum: Record<string, number> = { total: c.rows.length, MISSING: 0, HAS_TASK: 0, DRAFT: 0, NO_TASK_TYPE: 0, COMPANY_LOCKED: 0, COMPANY_INACTIVE: 0, PERIOD_CLOSED: 0 };
    let overdueMissing = 0; let mismatch = 0;
    for (const r of c.rows) { sum[r.state]++; if (r.state !== 'HAS_TASK' && r.rawOverdue) overdueMissing++; if (r.task?.deadlineMismatch) mismatch++; }
    const filtered = q.state === 'BLOCKED' ? c.rows.filter((r) => !['MISSING', 'HAS_TASK'].includes(r.state)) : q.state ? c.rows.filter((r) => r.state === q.state) : c.rows;
    const page = filtered.slice(p.skip, p.skip + p.take).map(({ members, ...r }) => r);
    return { period: { id: c.period.id, label: c.period.label, type: c.period.type, startDate: fmt(c.period.startDate), endDate: fmt(c.period.endDate), isClosed: c.period.isClosed }, today: c.t0, note: c.note, summary: { ...sum, overdueWithoutTask: overdueMissing, deadlineMismatch: mismatch }, ...pageOf(page, filtered.length, { page: p.page, pageSize: p.pageSize }) };
  }

  /** Tạo việc cho các nghĩa vụ ĐÃ XÁC NHẬN còn thiếu việc trong kỳ. Idempotent (chỉ mục duy nhất nghĩa vụ + kỳ), tối đa 500 việc/lần. */
  async generateTasks(u: AuthUser, dto: GenerateDto) {
    if (dto.companyId) await this.access.requireCompany(u, dto.companyId);
    const c = await this.coverage(u, dto.periodId, dto);
    const missing = c.rows.filter((r) => r.state === 'MISSING');
    const blocked: Record<string, number> = {};
    for (const r of c.rows) if (!['MISSING', 'HAS_TASK'].includes(r.state)) blocked[r.state] = (blocked[r.state] ?? 0) + 1;
    const batch = missing.slice(0, GENERATE_BATCH);
    const res = { period: c.period.label, dryRun: !!dto.dryRun, candidates: missing.length, processed: batch.length, remaining: missing.length - batch.length, created: 0, skippedExisting: 0, withoutAssignee: 0, blocked, errors: [] as { company: string; obligation: string; error: string }[], sample: [] as any[] };
    await forEachGrouped(batch, (r) => r.company.id, async (r) => {
      const pick = (roles: string[]) => { for (const role of roles) { const m = r.members.find((x: { memberRole: string }) => x.memberRole === role); if (m) return m.userId; } return undefined; };
      const assigneeId = pick(['PRIMARY', 'ASSISTANT']); const reviewerId = pick(['REVIEWER']); const approverId = pick(['APPROVER']);
      if (!assigneeId) res.withoutAssignee++;
      const title = `${r.name} – ${c.period.label} – ${r.company.name}`;
      if (dto.dryRun) { res.created++; if (res.sample.length < 8) res.sample.push({ company: r.company.name, title, deadline: r.dueDate, assigneeId: assigneeId ?? null }); return; }
      try {
        const ctx = { orgId: u.orgId, actor: u };
        const task = await this.tasks.createCore(ctx, { title, companyId: r.company.id, periodId: dto.periodId, taskTypeId: r.taskTypeId!, deadline: r.dueDate, assigneeId, reviewerId, approverId, obligationId: r.obligationId });
        await this.tasks.afterCreate(ctx, task);
        res.created++;
      } catch (e: any) {
        if (e?.code === 'P2002') res.skippedExisting++; else res.errors.push({ company: r.company.name, obligation: r.name, error: e?.response?.message ?? e?.message ?? 'Lỗi' });
      }
    }, dto.dryRun ? 1 : undefined);
    if (!dto.dryRun) await this.audit.record(u, { action: 'tax_obligation.generate_tasks', entityType: 'tax_period', entityId: dto.periodId, summary: `Tạo việc từ nghĩa vụ đã xác nhận – ${c.period.label}: tạo ${res.created}, bỏ qua ${res.skippedExisting}, lỗi ${res.errors.length}`, after: { created: res.created, errors: res.errors.length } });
    return res;
  }

  /**
   * Đồng bộ hạn: các việc ĐANG MỞ có hạn lệch so với quy tắc đã xác nhận → đặt lại hạn theo quy tắc (ghi lịch sử đổi hạn + nhật ký).
   * Không đụng việc đã xong, việc trong kỳ đã đóng hay doanh nghiệp bị khóa. Tối đa 500 việc/lần.
   */
  async syncDeadlines(u: AuthUser, dto: SyncDto) {
    if (dto.companyId) await this.access.requireCompany(u, dto.companyId);
    const c = await this.coverage(u, dto.periodId, dto);
    const res = { period: c.period.label, dryRun: !!dto.dryRun, candidates: 0, processed: 0, remaining: 0, updated: 0, skipped: { done: 0, periodClosed: 0, companyLocked: 0, draftRule: 0 }, errors: [] as { task: string; error: string }[], sample: [] as any[] };
    const todo: typeof c.rows = [];
    for (const r of c.rows) {
      if (!r.task?.deadlineMismatch) continue;
      if ((DONE_STATUSES as readonly string[]).includes(r.task.status)) { res.skipped.done++; continue; }
      if (c.period.isClosed) { res.skipped.periodClosed++; continue; }
      if (r.ruleStatus !== 'CONFIRMED') { res.skipped.draftRule++; continue; }
      todo.push(r);
    }
    res.candidates = todo.length;
    const batch = todo.slice(0, GENERATE_BATCH); res.processed = batch.length; res.remaining = todo.length - batch.length;
    const lockedCo = new Set((await this.prisma.company.findMany({ where: { organizationId: u.orgId, id: { in: batch.map((b) => b.company.id) }, isLocked: true }, select: { id: true } })).map((x) => x.id));
    for (const r of batch) {
      if (lockedCo.has(r.company.id)) { res.skipped.companyLocked++; continue; }
      if (res.sample.length < 8) res.sample.push({ task: r.task!.code, company: r.company.name, from: r.task!.deadline, to: r.dueDate });
      if (dto.dryRun) { res.updated++; continue; }
      try { await this.tasks.update(u, r.task!.id, { deadline: r.dueDate, reason: `Đồng bộ theo quy tắc nghĩa vụ "${r.name}"` } as any, true); res.updated++; }
      catch (e: any) { res.errors.push({ task: r.task!.code, error: [].concat(e?.response?.message ?? e?.message ?? 'Lỗi').join('; ') }); }
    }
    if (!dto.dryRun) await this.audit.record(u, { action: 'tax_obligation.sync_deadlines', entityType: 'tax_period', entityId: dto.periodId, summary: `Đồng bộ hạn theo quy tắc nghĩa vụ – ${c.period.label}: cập nhật ${res.updated}, lỗi ${res.errors.length}`, after: { updated: res.updated, errors: res.errors.length } });
    return res;
  }

  /**
   * Ma trận doanh nghiệp × kỳ trong một năm cho một loại kỳ: mỗi ô là tổng hợp trạng thái các nghĩa vụ có hiệu lực ở kỳ đó
   * (xong / đang làm / quá hạn / chưa có việc / bị chặn). Phân trang theo doanh nghiệp.
   */
  async matrix(u: AuthUser, q: MatrixQuery) {
    const freq = PERIOD_FREQ[q.type]; const p = paging(q);
    const periods = await this.prisma.taxPeriod.findMany({ where: { organizationId: u.orgId, deletedAt: null, type: q.type, year: q.year }, orderBy: { startDate: 'asc' } });
    const t0 = today(await this.settings.tz(u.orgId));
    const empty = { periods: periods.map((x) => ({ id: x.id, label: x.label, startDate: fmt(x.startDate)!, endDate: fmt(x.endDate)!, isClosed: x.isClosed })), today: t0 };
    if (!periods.length) return { ...empty, ...pageOf([], 0, { page: p.page, pageSize: p.pageSize }), note: 'Chưa có kỳ nào của năm này. Hãy tạo kỳ ở Cài đặt → Kỳ kê khai.' };
    const yStart = periods[0].startDate; const yEnd = periods[periods.length - 1].endDate;
    const oblWhere: Prisma.TaxObligationWhereInput = { organizationId: u.orgId, deletedAt: null, frequency: freq, effectiveFrom: { lte: yEnd }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: yStart } }], ...(q.kind ? { kind: q.kind } : {}) };
    const cWhere: Prisma.CompanyWhereInput = { AND: [await this.access.companyWhere(u), { deletedAt: null, obligations: { some: oblWhere } }, ...(q.q?.trim() ? [{ OR: [{ name: { contains: q.q.trim(), mode: 'insensitive' as const } }, { taxCode: { contains: q.q.trim() } }, { code: { contains: q.q.trim(), mode: 'insensitive' as const } }] }] : [])] };
    const [total, companies] = await Promise.all([
      this.prisma.company.count({ where: cWhere }),
      this.prisma.company.findMany({ where: cWhere, orderBy: { name: 'asc' }, skip: p.skip, take: p.take, select: { id: true, code: true, name: true, taxCode: true, isLocked: true, status: true } }),
    ]);
    const ids = companies.map((c) => c.id);
    const obls = await this.prisma.taxObligation.findMany({ where: { ...oblWhere, companyId: { in: ids } }, select: { id: true, companyId: true, ruleStatus: true, taskTypeId: true, effectiveFrom: true, effectiveTo: true, dueRule: true } });
    const tasks = await this.prisma.task.findMany({ where: { organizationId: u.orgId, deletedAt: null, periodId: { in: periods.map((x) => x.id) }, obligationId: { in: obls.map((o) => o.id) } }, select: { obligationId: true, periodId: true, status: true, deadline: true } });
    const tk = new Map(tasks.map((t) => [`${t.obligationId}|${t.periodId}`, t]));
    const st = await this.settings.get(u.orgId, 'obligations');
    const cal = { roll: st.rollToBusinessDay, holidays: st.holidays as string[], weekendDays: st.weekendDays as number[] };
    const coMap = new Map(companies.map((c) => [c.id, c]));
    const rows = companies.map((c) => ({ company: { id: c.id, code: c.code, name: c.name, taxCode: c.taxCode, isLocked: c.isLocked }, cells: {} as Record<string, { total: number; done: number; open: number; overdue: number; missing: number; missingOverdue: number; blocked: number }> }));
    const byCo = new Map(rows.map((r) => [r.company.id, r]));
    for (const o of obls) {
      const row = byCo.get(o.companyId)!; const co = coMap.get(o.companyId)!;
      for (const per of periods) {
        const pEnd = fmt(per.endDate)!;
        if (!(fmt(o.effectiveFrom)! <= pEnd && (!o.effectiveTo || fmt(o.effectiveTo)! >= pEnd))) continue;
        const cell = (row.cells[per.id] ??= { total: 0, done: 0, open: 0, overdue: 0, missing: 0, missingOverdue: 0, blocked: 0 });
        cell.total++;
        const t = tk.get(`${o.id}|${per.id}`);
        if (t) {
          if ((DONE_STATUSES as readonly string[]).includes(t.status)) cell.done++;
          else { cell.open++; if (fmt(t.deadline)! < t0) cell.overdue++; }
        } else if (o.ruleStatus !== 'CONFIRMED' || !o.taskTypeId || co.isLocked || co.status !== 'ACTIVE' || per.isClosed) cell.blocked++;
        else { cell.missing++; if (dueDateFor(pEnd, o.dueRule as unknown as DueRule, cal) < t0) cell.missingOverdue++; }
      }
    }
    return { ...empty, note: null as string | null, ...pageOf(rows, total, { page: p.page, pageSize: p.pageSize }) };
  }

  /** Xem trước các kỳ + hạn theo quy tắc. Bản nháp vẫn xem được nhưng đánh dấu "chưa xác nhận". */
  async dueDates(u: AuthUser, id: string, q: DueQuery) {
    const r = await this.owned(u, id);
    const y = Number(today().slice(0, 4)); const fromYear = q.fromYear ?? y; const toYear = q.toYear ?? fromYear + 1;
    if (toYear < fromYear || toYear - fromYear > 20) throw new BadRequestException('Khoảng năm không hợp lệ (tối đa 20 năm).');
    const st = await this.settings.get(u.orgId, 'obligations');
    const cal = { roll: st.rollToBusinessDay, holidays: st.holidays as string[], weekendDays: st.weekendDays as number[] };
    const periods = obligationPeriods(r.frequency as ObligationFrequency, r.dueRule as unknown as DueRule, fmt(r.effectiveFrom)!, fmt(r.effectiveTo), fromYear, toYear, cal);
    return { obligationId: id, calendar: { roll: cal.roll, holidayCount: cal.holidays.length },  confirmed: r.ruleStatus === 'CONFIRMED', note: r.ruleStatus === 'CONFIRMED' ? null : 'Quy tắc chưa được xác nhận – chỉ để xem trước, chưa dùng để tạo việc.', periods };
  }
}

@ApiTags('obligations') @ApiBearerAuth() @Controller()
export class ObligationsController {
  constructor(private svc: ObligationsService) {}
  @Get('obligations/kinds') @RequirePerms('obligation:view') kinds() { return this.svc.kinds(); }
  @Get('obligations') @RequirePerms('obligation:view') list(@CurrentUser() u: AuthUser, @Query() q: ListQuery) { return this.svc.list(u, q); }
  @Get('companies/:companyId/obligations') @RequirePerms('obligation:view') forCompany(@CurrentUser() u: AuthUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Query() q: ListQuery) { return this.svc.listForCompany(u, companyId, q); }
  @Post('companies/:companyId/obligations') @RequirePerms('obligation:manage') create(@CurrentUser() u: AuthUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() dto: CreateObligationDto) { return this.svc.create(u, companyId, dto); }
  @Get('obligations/coverage') @RequirePerms('obligation:view') coverage(@CurrentUser() u: AuthUser, @Query() q: CoverageQuery) { return this.svc.periodCoverage(u, q); }
  @Post('obligations/generate-tasks') @RequirePerms('obligation:manage', 'task:create') generate(@CurrentUser() u: AuthUser, @Body() dto: GenerateDto) { return this.svc.generateTasks(u, dto); }
  @Post('obligations/sync-deadlines') @RequirePerms('obligation:manage', 'task:assign') sync(@CurrentUser() u: AuthUser, @Body() dto: SyncDto) { return this.svc.syncDeadlines(u, dto); }
  @Get('obligations/matrix') @RequirePerms('obligation:view') matrix(@CurrentUser() u: AuthUser, @Query() q: MatrixQuery) { return this.svc.matrix(u, q); }
  @Get('obligations/:id') @RequirePerms('obligation:view') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u, id); }
  @Get('obligations/:id/due-dates') @RequirePerms('obligation:view') due(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query() q: DueQuery) { return this.svc.dueDates(u, id, q); }
  @Patch('obligations/:id') @RequirePerms('obligation:manage') update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateObligationDto) { return this.svc.update(u, id, dto); }
  @Post('obligations/:id/confirm') @RequirePerms('obligation:manage') confirm(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ConfirmDto) { return this.svc.confirm(u, id, dto); }
  @Post('obligations/:id/revise') @RequirePerms('obligation:manage') revise(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviseDto) { return this.svc.revise(u, id, dto); }
  @Post('obligations/:id/end') @RequirePerms('obligation:manage') end(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: EndDto) { return this.svc.end(u, id, dto); }
  @Delete('obligations/:id') @RequirePerms('obligation:manage') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.remove(u, id); }
}

@Module({ imports: [TasksModule], controllers: [ObligationsController], providers: [ObligationsService], exports: [ObligationsService] })
export class ObligationsModule {}
