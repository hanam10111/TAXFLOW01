import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { BillingService } from '../../common/billing.service';
import { AccessService } from '../../common/access.service';
import { CounterService } from '../../common/counter.service';
import { SettingsService } from '../../common/settings.service';
import { RequiredDocsService } from '../../common/required-docs.service';
import { AuthUser } from '../../common/auth.types';
import { csv, orderBy, pageOf, paging } from '../../common/pagination';
import { fmt, toDate, todayDate, today } from '../../common/date.util';
import { normQ, searchCompanyIds } from '../../common/search.util';
import { BulkAssignDto, BulkCompanyDto, CompanyDto, CompanyQuery, DuplicateDto } from './companies.dto';
import { OPEN_STATUSES } from '@taxflow/shared';

const COMPANY_FIELDS = ['code', 'name', 'taxCode', 'businessType', 'industry', 'address', 'legalRepresentative', 'groupName', 'servicePackage', 'serviceStartDate', 'serviceEndDate', 'status', 'notes'];

@Injectable()
export class CompaniesService {
  constructor(private prisma: PrismaService, private audit: AuditService, private access: AccessService, private counter: CounterService, private settings: SettingsService, private docs: RequiredDocsService, private billing: BillingService) {}

  // ───────── filters ─────────
  async buildWhere(u: AuthUser, q: Partial<CompanyQuery>): Promise<Prisma.CompanyWhereInput> {
    const and: Prisma.CompanyWhereInput[] = [await this.access.companyWhere(u)];
    const tz = await this.settings.tz(u.orgId);
    const status = csv(q.status); if (status) and.push({ status: { in: status as any } });
    const group = csv(q.groupName); if (group) and.push({ groupName: { in: group } });
    const industry = csv(q.industry); if (industry) and.push({ industry: { in: industry } });
    const bt = csv(q.businessType); if (bt) and.push({ businessType: { in: bt } });
    const risk = csv(q.riskLevel); if (risk) and.push({ riskLevel: { in: risk as any } });
    const tags = csv(q.tagIds); if (tags) and.push({ tags: { some: { tagId: { in: tags } } } });
    const asg = csv(q.assigneeId); if (asg) and.push({ members: { some: { userId: { in: asg } } } });
    const team = csv(q.teamId); if (team) and.push({ teams: { some: { teamId: { in: team } } } });
    if (q.unassigned === 'true') and.push({ members: { none: { memberRole: 'PRIMARY' } } });
    if (q.isLocked === 'true' || q.isLocked === 'false') and.push({ isLocked: q.isLocked === 'true' });
    if (q.hasOverdue === 'true') and.push({ tasks: { some: { deletedAt: null, status: { in: OPEN_STATUSES as any }, deadline: { lt: todayDate(tz) } } } });
    if (q.q && normQ(q.q)) and.push({ id: { in: await searchCompanyIds(this.prisma, u.orgId, q.q) } });
    return { AND: and };
  }

  private rowShape(c: any, stats?: { open: number; overdue: number; next: Date | null }) {
    return {
      id: c.id, code: c.code, name: c.name, taxCode: c.taxCode, businessType: c.businessType, industry: c.industry, groupName: c.groupName,
      servicePackage: c.servicePackage, status: c.status, isLocked: c.isLocked, riskLevel: c.riskLevel, riskScore: c.riskScore, healthScore: c.healthScore,
      tags: c.tags?.map((t: any) => t.tag), members: c.members?.map((m: any) => ({ userId: m.userId, fullName: m.user.fullName, memberRole: m.memberRole })),
      primary: c.members?.find((m: any) => m.memberRole === 'PRIMARY')?.user ? { id: c.members.find((m: any) => m.memberRole === 'PRIMARY').userId, fullName: c.members.find((m: any) => m.memberRole === 'PRIMARY').user.fullName } : null,
      openTasks: stats?.open ?? 0, overdueTasks: stats?.overdue ?? 0, nextDeadline: fmt(stats?.next),
    };
  }
  private readonly listInclude = { tags: { include: { tag: { select: { id: true, name: true, color: true } } } }, members: { include: { user: { select: { id: true, fullName: true } } } } } as const;

  async list(u: AuthUser, q: CompanyQuery) {
    const p = paging(q);
    const where = await this.buildWhere(u, q);
    const [rows, total] = await Promise.all([
      this.prisma.company.findMany({
        where, take: p.take, skip: p.skip, include: this.listInclude,
        orderBy: orderBy(q, { name: (d) => ({ name: d }), code: (d) => ({ code: d }), createdAt: (d) => ({ createdAt: d }), risk: (d) => ({ riskScore: d }), health: (d) => ({ healthScore: d }), taxCode: (d) => ({ taxCode: d }) }, { name: 'asc' }),
      }),
      this.prisma.company.count({ where }),
    ]);
    const stats = await this.statsFor(u, rows.map((r) => r.id));
    return pageOf(rows.map((r) => this.rowShape(r, stats.get(r.id))), total, p);
  }

  private async statsFor(u: AuthUser, ids: string[]) {
    const m = new Map<string, { open: number; overdue: number; next: Date | null }>();
    if (!ids.length) return m;
    const tz = await this.settings.tz(u.orgId);
    const tw = await this.access.taskWhere(u);
    const open = await this.prisma.task.groupBy({ by: ['companyId'], where: { AND: [tw, { companyId: { in: ids }, status: { in: OPEN_STATUSES as any } }] }, _count: { _all: true }, _min: { deadline: true } });
    const od = await this.prisma.task.groupBy({ by: ['companyId'], where: { AND: [tw, { companyId: { in: ids }, status: { in: OPEN_STATUSES as any }, deadline: { lt: todayDate(tz) } }] }, _count: { _all: true } });
    const odMap = new Map(od.map((o) => [o.companyId, o._count._all]));
    open.forEach((o) => m.set(o.companyId, { open: o._count._all, overdue: odMap.get(o.companyId) ?? 0, next: o._min.deadline }));
    return m;
  }

  /** Quick company switcher (autocomplete). */
  async lookup(u: AuthUser, q: string) {
    const where = await this.buildWhere(u, { q, status: undefined });
    const rows = await this.prisma.company.findMany({ where, take: 15, select: { id: true, code: true, name: true, taxCode: true, status: true }, orderBy: { name: 'asc' } });
    return rows;
  }

  async facets(u: AuthUser) {
    const where = await this.access.companyWhere(u);
    const [groups, industries, types] = await Promise.all([
      this.prisma.company.findMany({ where: { ...where, groupName: { not: null } }, distinct: ['groupName'], select: { groupName: true } }),
      this.prisma.company.findMany({ where: { ...where, industry: { not: null } }, distinct: ['industry'], select: { industry: true } }),
      this.prisma.company.findMany({ where: { ...where, businessType: { not: null } }, distinct: ['businessType'], select: { businessType: true } }),
    ]);
    return { groups: groups.map((g) => g.groupName).sort(), industries: industries.map((g) => g.industry).sort(), businessTypes: types.map((g) => g.businessType).sort() };
  }

  async get(u: AuthUser, id: string) {
    await this.access.requireCompany(u, id);
    const c = await this.prisma.company.findFirstOrThrow({ where: { id, organizationId: u.orgId }, include: { ...this.listInclude, teams: { include: { team: { select: { id: true, name: true } } } } } });
    const stats = await this.statsFor(u, [id]);
    return { ...this.rowShape(c, stats.get(id)), address: c.address, legalRepresentative: c.legalRepresentative, serviceStartDate: fmt(c.serviceStartDate), serviceEndDate: fmt(c.serviceEndDate), notes: c.notes, teams: c.teams.map((t) => t.team), scoresUpdatedAt: c.scoresUpdatedAt, createdAt: c.createdAt };
  }

  // ───────── commands ─────────
  private async validateMembers(u: AuthUser, members: { userId: string; memberRole: string }[]) {
    const ids = [...new Set(members.map((m) => m.userId))];
    if (!ids.length) return;
    const n = await this.prisma.user.count({ where: { id: { in: ids }, organizationId: u.orgId, deletedAt: null, status: 'ACTIVE', userType: 'STAFF' } });
    if (n !== ids.length) throw new BadRequestException('Có nhân viên được phân công không hợp lệ hoặc đã bị khóa.');
  }
  private async validateTags(u: AuthUser, tagIds: string[]) {
    if (!tagIds.length) return;
    if ((await this.prisma.tag.count({ where: { id: { in: tagIds }, organizationId: u.orgId } })) !== new Set(tagIds).size) throw new BadRequestException('Tag không hợp lệ.');
  }
  private checkDates(dto: { serviceStartDate?: string; serviceEndDate?: string }) {
    if (dto.serviceStartDate && dto.serviceEndDate && dto.serviceEndDate < dto.serviceStartDate) throw new BadRequestException('Ngày kết thúc dịch vụ phải sau ngày bắt đầu.');
  }

  /** MST không có ràng buộc duy nhất ở CSDL (dữ liệu cũ có thể trùng) → chặn tạo/đổi thành MST đã có ở doanh nghiệp chưa xóa. So sánh 10 số đầu (chi nhánh 13 số vẫn tính là cùng pháp nhân chỉ khi trùng khớp hoàn toàn). */
  private async assertTaxCodeFree(u: AuthUser, taxCode: string, exceptId?: string) {
    const norm = taxCode.replace(/[\s-]/g, '');
    const dup = await this.prisma.company.findFirst({ where: { organizationId: u.orgId, deletedAt: null, ...(exceptId ? { id: { not: exceptId } } : {}), OR: [{ taxCode }, { taxCode: norm }, ...(norm.length === 13 ? [{ taxCode: `${norm.slice(0, 10)}-${norm.slice(10)}` }] : [])] }, select: { name: true, code: true } });
    if (dup) throw new ConflictException(`Mã số thuế ${taxCode} đã được dùng cho "${dup.name}" (${dup.code}).`);
  }
  private assertNotLocked(c: { isLocked: boolean; name: string }) {
    if (c.isLocked) throw new ForbiddenException(`Doanh nghiệp "${c.name}" đang bị khóa. Hãy mở khóa trước khi chỉnh sửa.`);
  }

  async create(u: AuthUser, dto: CompanyDto) {
    this.checkDates(dto);
    const taxCode = dto.taxCode.replace(/\s/g, '');
    await this.assertTaxCodeFree(u, taxCode);
    await this.billing.assertCanAdd(u.orgId, 'companies');
    if (dto.members) await this.validateMembers(u, dto.members);
    if (dto.tagIds) await this.validateTags(u, dto.tagIds);
    const created = await this.prisma.$transaction(async (tx) => {
      const code = dto.code?.trim() || (await this.counter.code(u.orgId, 'COMPANY', 'DN-', 5, tx));
      const { members, tagIds, serviceStartDate, serviceEndDate, ...rest } = dto;
      const c = await tx.company.create({ data: { ...rest, code, name: dto.name.trim(), taxCode, organizationId: u.orgId, serviceStartDate: serviceStartDate ? toDate(serviceStartDate) : undefined, serviceEndDate: serviceEndDate ? toDate(serviceEndDate) : undefined } });
      if (members?.length) await tx.companyMember.createMany({ data: members.map((m) => ({ organizationId: u.orgId, companyId: c.id, userId: m.userId, memberRole: m.memberRole })), skipDuplicates: true });
      if (tagIds?.length) await tx.companyTag.createMany({ data: [...new Set(tagIds)].map((tagId) => ({ companyId: c.id, tagId })) });
      await this.audit.record(u, { action: 'company.create', entityType: 'company', entityId: c.id, companyId: c.id, summary: `Thêm doanh nghiệp ${c.name} (${c.taxCode})`, after: { code: c.code, name: c.name, taxCode: c.taxCode } }, tx);
      return c;
    });
    this.access.invalidate();
    return this.get(u, created.id);
  }

  async update(u: AuthUser, id: string, dto: CompanyDto) {
    const cur = await this.access.requireCompany(u, id);
    this.assertNotLocked(cur);
    this.checkDates({ serviceStartDate: dto.serviceStartDate, serviceEndDate: dto.serviceEndDate });
    if (dto.taxCode.replace(/\s/g, '') !== cur.taxCode) await this.assertTaxCodeFree(u, dto.taxCode.replace(/\s/g, ''), id);
    const { members, tagIds, serviceStartDate, serviceEndDate, code, ...rest } = dto;
    const data: Prisma.CompanyUncheckedUpdateInput = { ...rest, name: dto.name.trim(), taxCode: dto.taxCode.replace(/\s/g, ''), serviceStartDate: serviceStartDate ? toDate(serviceStartDate) : null, serviceEndDate: serviceEndDate ? toDate(serviceEndDate) : null };
    if (code && code !== cur.code) data.code = code;
    const next = await this.prisma.company.update({ where: { id }, data });
    const d = this.audit.diff(cur, next, COMPANY_FIELDS);
    if (d.changed.length) await this.audit.record(u, { action: 'company.update', entityType: 'company', entityId: id, companyId: id, summary: `Cập nhật doanh nghiệp ${next.name}: ${d.changed.join(', ')}`, before: d.before, after: d.after });
    if (members) await this.setMembers(u, id, members, { skipLockCheck: true });
    if (tagIds) await this.setTags(u, id, tagIds, { skipLockCheck: true });
    return this.get(u, id);
  }

  /** Import chế độ "cập nhật": chỉ ghi đè trường có giá trị trong file (ô trống KHÔNG xóa dữ liệu cũ); không đổi MST/mã; vai trò người phụ trách chỉ thay đúng vai trò có trong file; tag chỉ thêm. */
  async updateFromImport(u: AuthUser, id: string, d: Partial<CompanyDto>) {
    const cur = await this.get(u, id);
    const keepRoles = (cur.members ?? []).filter((m: any) => !(d.members ?? []).some((x) => x.memberRole === m.memberRole)).map((m: any) => ({ userId: m.userId, memberRole: m.memberRole }));
    const body: CompanyDto = {
      code: cur.code, name: d.name ?? cur.name, taxCode: cur.taxCode,
      businessType: d.businessType ?? cur.businessType ?? undefined, industry: d.industry ?? cur.industry ?? undefined, address: d.address ?? cur.address ?? undefined,
      legalRepresentative: d.legalRepresentative ?? cur.legalRepresentative ?? undefined, groupName: d.groupName ?? cur.groupName ?? undefined, servicePackage: d.servicePackage ?? cur.servicePackage ?? undefined,
      serviceStartDate: d.serviceStartDate ?? cur.serviceStartDate ?? undefined, serviceEndDate: d.serviceEndDate ?? cur.serviceEndDate ?? undefined,
      status: (d.status ?? cur.status) as any, notes: d.notes ?? cur.notes ?? undefined,
      members: d.members ? [...keepRoles, ...d.members] : undefined,
      tagIds: d.tagIds ? [...new Set([...(cur.tags ?? []).map((t: any) => t.id), ...d.tagIds])] : undefined,
    };
    return this.update(u, id, body);
  }

  async setMembers(u: AuthUser, id: string, members: { userId: string; memberRole: any }[], opts: { skipLockCheck?: boolean } = {}) {
    const cur = await this.access.requireCompany(u, id);
    if (!opts.skipLockCheck) this.assertNotLocked(cur);
    await this.validateMembers(u, members);
    await this.prisma.$transaction([
      this.prisma.companyMember.deleteMany({ where: { companyId: id } }),
      this.prisma.companyMember.createMany({ data: members.map((m) => ({ organizationId: u.orgId, companyId: id, userId: m.userId, memberRole: m.memberRole })), skipDuplicates: true }),
    ]);
    this.access.invalidate();
    await this.audit.record(u, { action: 'company.members', entityType: 'company', entityId: id, companyId: id, summary: `Cập nhật nhân sự phụ trách (${members.length})`, after: { members } });
    return { ok: true };
  }
  async setTags(u: AuthUser, id: string, tagIds: string[], opts: { skipLockCheck?: boolean } = {}) {
    const cur = await this.access.requireCompany(u, id);
    if (!opts.skipLockCheck) this.assertNotLocked(cur);
    await this.validateTags(u, tagIds);
    await this.prisma.$transaction([this.prisma.companyTag.deleteMany({ where: { companyId: id } }), this.prisma.companyTag.createMany({ data: [...new Set(tagIds)].map((tagId) => ({ companyId: id, tagId })) })]);
    await this.audit.record(u, { action: 'company.tags', entityType: 'company', entityId: id, companyId: id, summary: 'Cập nhật tag doanh nghiệp', after: { tagIds } });
    return { ok: true };
  }

  async setLocked(u: AuthUser, id: string, locked: boolean) {
    const c = await this.access.requireCompany(u, id);
    await this.prisma.company.update({ where: { id }, data: { isLocked: locked } });
    await this.audit.record(u, { action: locked ? 'company.lock' : 'company.unlock', entityType: 'company', entityId: id, companyId: id, summary: `${locked ? 'Khóa' : 'Mở khóa'} doanh nghiệp ${c.name}` });
    return { ok: true };
  }

  async duplicate(u: AuthUser, id: string, dto: DuplicateDto) {
    const src = await this.access.requireCompany(u, id);
    await this.assertTaxCodeFree(u, dto.taxCode.replace(/\s/g, ''));
    await this.billing.assertCanAdd(u.orgId, 'companies');
    const members = dto.copyMembers ? await this.prisma.companyMember.findMany({ where: { companyId: id } }) : [];
    const tags = await this.prisma.companyTag.findMany({ where: { companyId: id } });
    const out = await this.prisma.$transaction(async (tx) => {
      const code = dto.code?.trim() || (await this.counter.code(u.orgId, 'COMPANY', 'DN-', 5, tx));
      const c = await tx.company.create({ data: { organizationId: u.orgId, code, name: dto.name.trim(), taxCode: dto.taxCode.replace(/\s/g, ''), businessType: src.businessType, industry: src.industry, address: src.address, legalRepresentative: src.legalRepresentative, groupName: src.groupName, servicePackage: src.servicePackage, notes: src.notes } });
      if (members.length) await tx.companyMember.createMany({ data: members.map((m) => ({ organizationId: u.orgId, companyId: c.id, userId: m.userId, memberRole: m.memberRole })) });
      if (tags.length) await tx.companyTag.createMany({ data: tags.map((t) => ({ companyId: c.id, tagId: t.tagId })) });
      await this.audit.record(u, { action: 'company.duplicate', entityType: 'company', entityId: c.id, companyId: c.id, summary: `Nhân bản từ ${src.name} → ${c.name}` }, tx);
      return c;
    });
    this.access.invalidate();
    return this.get(u, out.id);
  }

  /** Xóa mềm: đưa công ty (và công việc/tài liệu đã đóng của nó) vào thùng rác. Từ chối nếu còn việc đang mở. */
  async remove(u: AuthUser, id: string) {
    const c = await this.access.requireCompany(u, id);
    this.assertNotLocked(c);
    const open = await this.prisma.task.count({ where: { organizationId: u.orgId, companyId: id, deletedAt: null, status: { in: OPEN_STATUSES as any } } });
    if (open) throw new ConflictException(`Doanh nghiệp còn ${open} công việc chưa hoàn thành. Hãy hoàn thành/hủy các việc này hoặc chuyển doanh nghiệp sang trạng thái Tạm ngừng.`);
    const ts = new Date();
    await this.prisma.$transaction([
      this.prisma.company.update({ where: { id }, data: { deletedAt: ts } }),
      this.prisma.task.updateMany({ where: { companyId: id, deletedAt: null }, data: { deletedAt: ts } }),
      this.prisma.document.updateMany({ where: { companyId: id, deletedAt: null }, data: { deletedAt: ts } }),
    ]);
    this.access.invalidate();
    await this.audit.record(u, { action: 'company.delete', entityType: 'company', entityId: id, companyId: id, summary: `Đưa doanh nghiệp ${c.name} vào thùng rác` });
    return { ok: true };
  }

  // ───────── bulk ─────────
  /** Danh sách mục tiêu: theo id đã chọn, hoặc "tất cả kết quả của bộ lọc" (máy chủ tự tính, luôn giao với quyền truy cập của người dùng). */
  private async resolveTargets(u: AuthUser, dto: { ids?: string[]; allMatching?: boolean; filter?: Record<string, string> }) {
    const select = { id: true, name: true, code: true, isLocked: true } as const;
    if (dto.allMatching) {
      const where = await this.buildWhere(u, (dto.filter ?? {}) as any);
      const rows = await this.prisma.company.findMany({ where, select, take: 20001, orderBy: { name: 'asc' } });
      if (rows.length > 20000) throw new BadRequestException('Bộ lọc khớp quá 20.000 doanh nghiệp. Hãy thu hẹp bộ lọc trước khi thao tác hàng loạt.');
      if (!rows.length) throw new BadRequestException('Không có doanh nghiệp nào khớp bộ lọc.');
      return rows;
    }
    if (!dto.ids?.length) throw new BadRequestException('Chưa chọn doanh nghiệp nào.');
    const where = await this.access.companyWhere(u);
    return this.prisma.company.findMany({ where: { AND: [where, { id: { in: dto.ids } }] }, select });
  }
  private async resolveIds(u: AuthUser, ids?: string[]) { return (await this.resolveTargets(u, { ids })).map((r) => r.id); }

  async bulkAssign(u: AuthUser, dto: BulkAssignDto) {
    let rows: { id: string; isLocked: boolean }[];
    if (dto.companyIds?.length) rows = await this.resolveTargets(u, { ids: dto.companyIds });
    else if (dto.groupName || dto.industry) {
      const where = await this.access.companyWhere(u);
      rows = await this.prisma.company.findMany({ where: { AND: [where, { ...(dto.groupName ? { groupName: dto.groupName } : {}), ...(dto.industry ? { industry: dto.industry } : {}) }] }, select: { id: true, isLocked: true } });
    } else throw new BadRequestException('Chọn doanh nghiệp, nhóm hoặc ngành nghề cần giao.');
    const ids = rows.filter((r) => !r.isLocked).map((r) => r.id); const lockedSkipped = rows.length - ids.length;
    await this.validateMembers(u, [{ userId: dto.userId, memberRole: dto.memberRole }]);
    await this.prisma.$transaction(async (tx) => {
      if (dto.mode === 'replace') await tx.companyMember.deleteMany({ where: { companyId: { in: ids }, memberRole: dto.memberRole } });
      await tx.companyMember.createMany({ data: ids.map((companyId) => ({ organizationId: u.orgId, companyId, userId: dto.userId, memberRole: dto.memberRole })), skipDuplicates: true });
      await this.audit.record(u, { action: 'company.bulk_assign', entityType: 'company', summary: `Giao ${ids.length} doanh nghiệp (${dto.memberRole}) cho nhân viên${lockedSkipped ? `; bỏ qua ${lockedSkipped} doanh nghiệp đang khóa` : ''}`, after: { userId: dto.userId, count: ids.length, mode: dto.mode ?? 'add', lockedSkipped } }, tx);
    });
    this.access.invalidate();
    return { affected: ids.length, skippedCount: lockedSkipped };
  }

  /**
   * Thao tác hàng loạt. Quy tắc: doanh nghiệp đang KHÓA bị bỏ qua (trừ thao tác "mở khóa"); lỗi từng doanh nghiệp được báo lại, không nuốt lặng.
   * dryRun=true: chỉ đếm, không ghi.
   */
  async bulk(u: AuthUser, dto: BulkCompanyDto) {
    const targets = await this.resolveTargets(u, dto);
    const p = dto.params ?? {};
    const skipped: { id: string; name: string; reason: string }[] = []; const failed: { id: string; name: string; reason: string }[] = [];
    const lockedOk = dto.action === 'unlock';
    const live = targets.filter((t) => { if (t.isLocked && !lockedOk && dto.action !== 'lock') { skipped.push({ id: t.id, name: t.name, reason: 'Đang khóa' }); return false; } return true; });
    const ids = live.map((t) => t.id);
    // Kiểm tra tham số trước khi làm (cả khi xem trước)
    if (dto.action === 'status' && !['ACTIVE', 'SUSPENDED', 'TERMINATED'].includes(p.status)) throw new BadRequestException('Trạng thái không hợp lệ.');
    if (dto.action === 'assign') await this.validateMembers(u, [{ userId: p.userId, memberRole: p.memberRole ?? 'PRIMARY' }]);
    if (dto.action === 'tag' || dto.action === 'untag') { if (!Array.isArray(p.tagIds) || !p.tagIds.length) throw new BadRequestException('Chưa chọn tag.'); await this.validateTags(u, p.tagIds); }
    if (dto.action === 'archive') {
      const open = await this.prisma.task.groupBy({ by: ['companyId'], where: { organizationId: u.orgId, companyId: { in: ids }, deletedAt: null, status: { in: OPEN_STATUSES as any } }, _count: { _all: true } });
      const openMap = new Map(open.map((o) => [o.companyId, o._count._all]));
      for (const t of live) if (openMap.has(t.id)) failed.push({ id: t.id, name: t.name, reason: `Còn ${openMap.get(t.id)} công việc chưa hoàn thành` });
    }
    const blocked = new Set(failed.map((f) => f.id)); const doIds = ids.filter((i) => !blocked.has(i));
    const out = (n: number) => ({ dryRun: !!dto.dryRun, matched: targets.length, affected: n, skippedCount: skipped.length, skipped: skipped.slice(0, 50), failedCount: failed.length, failed: failed.slice(0, 50) });
    if (dto.dryRun) return out(doIds.length);
    if (!doIds.length) return out(0);
    switch (dto.action) {
      case 'assign': await this.bulkAssign(u, { companyIds: doIds, userId: p.userId, memberRole: p.memberRole ?? 'PRIMARY', mode: p.mode }); break;
      case 'unassign':
        await this.prisma.companyMember.deleteMany({ where: { companyId: { in: doIds }, ...(p.userId ? { userId: p.userId } : {}) } });
        this.access.invalidate(); break;
      case 'tag': await this.prisma.companyTag.createMany({ data: doIds.flatMap((companyId) => p.tagIds.map((tagId: string) => ({ companyId, tagId }))), skipDuplicates: true }); break;
      case 'untag': await this.prisma.companyTag.deleteMany({ where: { companyId: { in: doIds }, tagId: { in: p.tagIds } } }); break;
      case 'status': await this.prisma.company.updateMany({ where: { id: { in: doIds } }, data: { status: p.status } }); break;
      case 'lock': case 'unlock': await this.prisma.company.updateMany({ where: { id: { in: doIds } }, data: { isLocked: dto.action === 'lock' } }); break;
      case 'group': await this.prisma.company.updateMany({ where: { id: { in: doIds } }, data: { groupName: p.groupName?.trim() || null } }); break;
      case 'package': await this.prisma.company.updateMany({ where: { id: { in: doIds } }, data: { servicePackage: p.servicePackage?.trim() || null } }); break;
      case 'archive': { let n = 0; for (const id of doIds) { try { await this.remove(u, id); n++; } catch (e: any) { const t = live.find((x) => x.id === id)!; failed.push({ id, name: t.name, reason: e?.response?.message ?? 'Lỗi không xác định' }); } } return { ...out(n), failedCount: failed.length, failed: failed.slice(0, 50) }; }
    }
    // Nhật ký: 1 dòng tổng + dòng riêng cho từng doanh nghiệp (tối đa 200) để tab "Lịch sử" của doanh nghiệp thấy được
    await this.audit.record(u, { action: `company.bulk_${dto.action}`, entityType: 'company', summary: `Thao tác hàng loạt "${dto.action}" trên ${doIds.length} doanh nghiệp${skipped.length ? `, bỏ qua ${skipped.length} (khóa)` : ''}`, after: { params: p, count: doIds.length, skipped: skipped.length, allMatching: !!dto.allMatching } });
    if (dto.action !== 'archive' && doIds.length <= 200) for (const id of doIds) await this.audit.record(u, { action: `company.bulk_${dto.action}`, entityType: 'company', entityId: id, companyId: id, summary: `Hàng loạt: ${dto.action}`, after: { params: p } });
    return out(doIds.length);
  }

  // ───────── overview (workspace) ─────────
  async overview(u: AuthUser, id: string) {
    const company = await this.get(u, id);
    const tz = await this.settings.tz(u.orgId);
    const tw = await this.access.taskWhere(u);
    const base: Prisma.TaskWhereInput = { AND: [tw, { companyId: id }] };
    const t0 = todayDate(tz);
    const [byStatus, overdue, upcoming, openTasks, recentAudit] = await Promise.all([
      this.prisma.task.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
      this.prisma.task.count({ where: { AND: [base, { status: { in: OPEN_STATUSES as any }, deadline: { lt: t0 } }] } }),
      this.prisma.task.findMany({ where: { AND: [base, { status: { in: OPEN_STATUSES as any } }] }, orderBy: { deadline: 'asc' }, take: 6, select: { id: true, code: true, title: true, deadline: true, status: true, priority: true, assignee: { select: { fullName: true } }, period: { select: { label: true } } } }),
      this.prisma.task.findMany({ where: { AND: [base, { status: { in: OPEN_STATUSES as any } }] }, select: { id: true, code: true, title: true, deadline: true } }),
      this.prisma.auditLog.findMany({ where: { organizationId: u.orgId, companyId: id }, orderBy: { createdAt: 'desc' }, take: 8, select: { id: true, actorName: true, summary: true, createdAt: true, action: true } }),
    ]);
    const docStatus = await this.docs.statusFor(u.orgId, openTasks.map((t) => t.id));
    const missing = openTasks.filter((t) => docStatus.get(t.id)!.missing.length).map((t) => ({ taskId: t.id, code: t.code, title: t.title, deadline: fmt(t.deadline), missing: docStatus.get(t.id)!.missing }));
    const pendingConfirm = await this.prisma.document.count({ where: { organizationId: u.orgId, companyId: id, status: 'NEEDS_CONFIRMATION', deletedAt: null } });
    return {
      company, today: today(tz),
      tasks: { total: byStatus.reduce((s, x) => s + x._count._all, 0), byStatus: Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])), overdue },
      upcoming: upcoming.map((t) => ({ ...t, deadline: fmt(t.deadline), assignee: t.assignee?.fullName, period: t.period.label })),
      missingDocs: missing, pendingConfirm, recentActivity: recentAudit,
    };
  }
}
