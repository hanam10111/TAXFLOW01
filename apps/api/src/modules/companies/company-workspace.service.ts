import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { OPEN_STATUSES } from '@taxflow/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { AccessService } from '../../common/access.service';
import { SettingsService } from '../../common/settings.service';
import { AuthUser } from '../../common/auth.types';
import { pageOf, paging, PageQuery } from '../../common/pagination';
import { fmt, toDate, todayDate } from '../../common/date.util';
import { BranchDto, ContactDto } from './companies.dto';

/** Các tab bổ sung của workspace doanh nghiệp: người liên hệ, lịch sử, kỳ thuế, hạn nộp; và báo cáo MST trùng. */
@Injectable()
export class CompanyWorkspaceService {
  constructor(private prisma: PrismaService, private audit: AuditService, private access: AccessService, private settings: SettingsService) {}

  // ───────── người liên hệ ─────────
  async contacts(u: AuthUser, companyId: string) {
    await this.access.requireCompany(u, companyId);
    return this.prisma.companyContact.findMany({ where: { organizationId: u.orgId, companyId, deletedAt: null }, orderBy: [{ isPrimary: 'desc' }, { fullName: 'asc' }], select: { id: true, fullName: true, position: true, email: true, phone: true, isPrimary: true, notes: true, createdAt: true } });
  }
  /** Xuất toàn bộ người liên hệ của các doanh nghiệp trong phạm vi dữ liệu của người xem (đúng cột của mẫu nhập liên hệ, nhập lại được). */
  async exportContacts(u: AuthUser, q: { q?: string }) {
    const rows = await this.prisma.companyContact.findMany({
      where: { organizationId: u.orgId, deletedAt: null, company: { is: { AND: [await this.access.companyWhere(u), { deletedAt: null }, ...(q.q?.trim() ? [{ OR: [{ name: { contains: q.q.trim(), mode: 'insensitive' as const } }, { taxCode: { contains: q.q.trim() } }] }] : [])] } } },
      orderBy: [{ company: { name: 'asc' } }, { isPrimary: 'desc' }, { fullName: 'asc' }], take: 50_000, include: { company: { select: { name: true, taxCode: true } } },
    });
    const cols = [{ header: 'MST', key: 'taxCode', width: 16 }, { header: 'Doanh nghiệp', key: 'company', width: 36 }, { header: 'Họ tên người liên hệ', key: 'fullName', width: 28 }, { header: 'Chức vụ', key: 'position', width: 20 }, { header: 'Email', key: 'email', width: 28 }, { header: 'Số điện thoại', key: 'phone', width: 18 }, { header: 'Liên hệ chính (Có/Không)', key: 'isPrimary', width: 14 }, { header: 'Ghi chú', key: 'notes', width: 30 }];
    return { cols, rows: rows.map((r) => ({ taxCode: r.company.taxCode, company: r.company.name, fullName: r.fullName, position: r.position ?? '', email: r.email ?? '', phone: r.phone ?? '', isPrimary: r.isPrimary ? 'Có' : 'Không', notes: r.notes ?? '' })) };
  }
  private async writable(u: AuthUser, companyId: string, what = 'người liên hệ') {
    const c = await this.access.requireCompany(u, companyId);
    if (c.isLocked) throw new ForbiddenException(`Doanh nghiệp đang bị khóa, không thể sửa ${what}.`);
    return c;
  }
  private clean(dto: ContactDto) {
    const t = (v?: string) => (v?.trim() ? v.trim() : null);
    return { fullName: dto.fullName.trim(), position: t(dto.position), email: t(dto.email)?.toLowerCase() ?? null, phone: t(dto.phone), notes: t(dto.notes), isPrimary: !!dto.isPrimary };
  }
  async addContact(u: AuthUser, companyId: string, dto: ContactDto) {
    const c = await this.writable(u, companyId); const d = this.clean(dto);
    const row = await this.prisma.$transaction(async (tx) => {
      if (d.isPrimary) await tx.companyContact.updateMany({ where: { organizationId: u.orgId, companyId, deletedAt: null }, data: { isPrimary: false } });
      return tx.companyContact.create({ data: { ...d, organizationId: u.orgId, companyId, createdById: u.id } });
    });
    await this.audit.record(u, { action: 'company.contact_add', entityType: 'company', entityId: companyId, companyId, summary: `Thêm người liên hệ ${row.fullName} cho ${c.name}`, after: { fullName: row.fullName, position: row.position } });
    return row;
  }
  async updateContact(u: AuthUser, companyId: string, contactId: string, dto: ContactDto) {
    const c = await this.writable(u, companyId); const d = this.clean(dto);
    const cur = await this.prisma.companyContact.findFirst({ where: { id: contactId, organizationId: u.orgId, companyId, deletedAt: null } });
    if (!cur) throw new NotFoundException('Không tìm thấy người liên hệ.');
    const row = await this.prisma.$transaction(async (tx) => {
      if (d.isPrimary) await tx.companyContact.updateMany({ where: { organizationId: u.orgId, companyId, deletedAt: null, id: { not: contactId } }, data: { isPrimary: false } });
      return tx.companyContact.update({ where: { id: contactId }, data: d });
    });
    await this.audit.record(u, { action: 'company.contact_update', entityType: 'company', entityId: companyId, companyId, summary: `Sửa người liên hệ ${row.fullName} của ${c.name}` });
    return row;
  }
  async removeContact(u: AuthUser, companyId: string, contactId: string) {
    const c = await this.writable(u, companyId);
    const cur = await this.prisma.companyContact.findFirst({ where: { id: contactId, organizationId: u.orgId, companyId, deletedAt: null } });
    if (!cur) throw new NotFoundException('Không tìm thấy người liên hệ.');
    await this.prisma.companyContact.update({ where: { id: contactId }, data: { deletedAt: new Date(), isPrimary: false } });
    await this.audit.record(u, { action: 'company.contact_remove', entityType: 'company', entityId: companyId, companyId, summary: `Xóa người liên hệ ${cur.fullName} của ${c.name}` });
    return { ok: true };
  }


  // ───────── chi nhánh / đơn vị phụ thuộc ─────────
  private normBranchTax(raw: string | null | undefined, company: { taxCode: string; name: string }) {
    const t = raw?.trim(); if (!t) return null;
    const d = t.replace(/[\s.-]/g, '');
    if (!/^\d{13}$/.test(d)) throw new BadRequestException('MST đơn vị phụ thuộc phải gồm 13 chữ số (10 số MST doanh nghiệp + 3 số thứ tự), VD 0312345678-001.');
    if (d.slice(0, 10) !== company.taxCode.replace(/[\s.-]/g, '').slice(0, 10)) throw new BadRequestException(`10 số đầu của MST chi nhánh phải trùng MST doanh nghiệp (${company.taxCode}).`);
    return `${d.slice(0, 10)}-${d.slice(10)}`;
  }
  async branches(u: AuthUser, companyId: string, opts: { includeClosed?: boolean } = {}) {
    await this.access.requireCompany(u, companyId);
    return this.prisma.companyBranch.findMany({ where: { organizationId: u.orgId, companyId, deletedAt: null, ...(opts.includeClosed === false ? { status: 'ACTIVE' } : {}) }, orderBy: [{ status: 'asc' }, { code: 'asc' }], select: { id: true, code: true, name: true, kind: true, taxCode: true, address: true, province: true, managerName: true, phone: true, email: true, status: true, openedAt: true, closedAt: true, notes: true, createdAt: true } });
  }
  private async nextBranchCode(orgId: string, companyId: string) {
    const rows = await this.prisma.companyBranch.findMany({ where: { organizationId: orgId, companyId, deletedAt: null }, select: { code: true } });
    const n = Math.max(0, ...rows.map((r) => Number(/^CN(\d+)$/.exec(r.code)?.[1] ?? 0)));
    return `CN${String(n + 1).padStart(3, '0')}`;
  }
  private async branchData(u: AuthUser, c: { id: string; taxCode: string; name: string }, dto: BranchDto, cur?: { id: string; status: string; closedAt: Date | null }) {
    const t = (v?: string | null) => (v?.trim() ? v.trim() : null);
    const taxCode = this.normBranchTax(dto.taxCode, c);
    if (taxCode) {
      const dup = await this.prisma.companyBranch.findFirst({ where: { organizationId: u.orgId, taxCode, deletedAt: null, ...(cur ? { id: { not: cur.id } } : {}) }, select: { company: { select: { name: true } } } });
      if (dup) throw new ConflictException(`MST chi nhánh ${taxCode} đã được dùng cho một chi nhánh của "${dup.company.name}".`);
    }
    const status = dto.status ?? cur?.status ?? 'ACTIVE';
    const opened = dto.openedAt === undefined ? undefined : dto.openedAt ? toDate(dto.openedAt) : null;
    let closed: Date | null | undefined = dto.closedAt === undefined ? undefined : dto.closedAt ? toDate(dto.closedAt) : null;
    if (status === 'CLOSED' && !closed && !(cur?.closedAt)) closed = todayDate(await this.settings.tz(u.orgId));
    if (status === 'ACTIVE') closed = null;
    if (opened && closed && closed < opened) throw new BadRequestException('Ngày đóng không được trước ngày mở.');
    return { name: dto.name.trim(), kind: dto.kind ?? 'BRANCH', taxCode, address: t(dto.address), province: t(dto.province), managerName: t(dto.managerName), phone: t(dto.phone), email: t(dto.email)?.toLowerCase() ?? null, notes: t(dto.notes), status, ...(opened !== undefined ? { openedAt: opened } : {}), ...(closed !== undefined ? { closedAt: closed } : {}) };
  }
  async addBranch(u: AuthUser, companyId: string, dto: BranchDto) {
    const c = await this.writable(u, companyId, 'chi nhánh');
    const d = await this.branchData(u, c, dto);
    const code = dto.code?.trim() || (await this.nextBranchCode(u.orgId, companyId));
    if (await this.prisma.companyBranch.count({ where: { organizationId: u.orgId, companyId, code: { equals: code, mode: 'insensitive' }, deletedAt: null } })) throw new ConflictException(`Mã chi nhánh ${code} đã tồn tại trong doanh nghiệp này.`);
    const row = await this.prisma.companyBranch.create({ data: { ...d, code, organizationId: u.orgId, companyId, createdById: u.id } });
    await this.audit.record(u, { action: 'company.branch_add', entityType: 'company', entityId: companyId, companyId, summary: `Thêm chi nhánh ${row.name} (${row.code}) cho ${c.name}`, after: { code: row.code, name: row.name, taxCode: row.taxCode, kind: row.kind } });
    return row;
  }
  async updateBranch(u: AuthUser, companyId: string, branchId: string, dto: BranchDto) {
    const c = await this.writable(u, companyId, 'chi nhánh');
    const cur = await this.prisma.companyBranch.findFirst({ where: { id: branchId, organizationId: u.orgId, companyId, deletedAt: null } });
    if (!cur) throw new NotFoundException('Không tìm thấy chi nhánh.');
    const d = await this.branchData(u, c, dto, cur);
    let code = cur.code;
    if (dto.code?.trim() && dto.code.trim().toLowerCase() !== cur.code.toLowerCase()) {
      code = dto.code.trim();
      if (await this.prisma.companyBranch.count({ where: { organizationId: u.orgId, companyId, code: { equals: code, mode: 'insensitive' }, deletedAt: null, id: { not: branchId } } })) throw new ConflictException(`Mã chi nhánh ${code} đã tồn tại trong doanh nghiệp này.`);
    }
    const row = await this.prisma.companyBranch.update({ where: { id: branchId }, data: { ...d, code } });
    const closing = cur.status !== row.status;
    await this.audit.record(u, { action: closing ? (row.status === 'CLOSED' ? 'company.branch_close' : 'company.branch_reopen') : 'company.branch_update', entityType: 'company', entityId: companyId, companyId, summary: `${closing ? (row.status === 'CLOSED' ? 'Đóng' : 'Mở lại') : 'Sửa'} chi nhánh ${row.name} (${row.code}) của ${c.name}`, before: { name: cur.name, taxCode: cur.taxCode, status: cur.status }, after: { name: row.name, taxCode: row.taxCode, status: row.status } });
    return row;
  }
  async removeBranch(u: AuthUser, companyId: string, branchId: string) {
    const c = await this.writable(u, companyId, 'chi nhánh');
    const cur = await this.prisma.companyBranch.findFirst({ where: { id: branchId, organizationId: u.orgId, companyId, deletedAt: null } });
    if (!cur) throw new NotFoundException('Không tìm thấy chi nhánh.');
    await this.prisma.companyBranch.update({ where: { id: branchId }, data: { deletedAt: new Date() } });
    await this.audit.record(u, { action: 'company.branch_remove', entityType: 'company', entityId: companyId, companyId, summary: `Xóa chi nhánh ${cur.name} (${cur.code}) của ${c.name}`, before: { code: cur.code, name: cur.name, taxCode: cur.taxCode } });
    return { ok: true };
  }

  // ───────── lịch sử hoạt động ─────────
  async activity(u: AuthUser, companyId: string, q: PageQuery) {
    await this.access.requireCompany(u, companyId); const p = paging(q);
    const where: Prisma.AuditLogWhereInput = { organizationId: u.orgId, companyId };
    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, take: p.take, skip: p.skip, select: { id: true, actorName: true, action: true, summary: true, createdAt: true } }),
      this.prisma.auditLog.count({ where }),
    ]);
    return pageOf(items, total, p);
  }

  // ───────── kỳ thuế: mỗi kỳ có việc của doanh nghiệp này, tiến độ & hạn ─────────
  async periods(u: AuthUser, companyId: string) {
    await this.access.requireCompany(u, companyId);
    const tz = await this.settings.tz(u.orgId); const t0 = todayDate(tz);
    const tw = await this.access.taskWhere(u);
    const tasks = await this.prisma.task.findMany({ where: { AND: [tw, { companyId }] }, select: { id: true, code: true, status: true, deadline: true, taskType: { select: { name: true, code: true } }, period: { select: { id: true, label: true, type: true, year: true, index: true, startDate: true } } }, take: 5000, orderBy: { deadline: 'desc' } });
    const m = new Map<string, any>();
    for (const t of tasks) {
      let g = m.get(t.period.id);
      if (!g) { g = { periodId: t.period.id, label: t.period.label, type: t.period.type, year: t.period.year, index: t.period.index, startDate: fmt(t.period.startDate), total: 0, done: 0, overdue: 0, nextDeadline: null as string | null, tasks: [] as any[] }; m.set(t.period.id, g); }
      const done = ['COMPLETED', 'LOCKED', 'CANCELLED'].includes(t.status); const open = (OPEN_STATUSES as readonly string[]).includes(t.status);
      g.total++; if (t.status === 'COMPLETED' || t.status === 'LOCKED') g.done++;
      const over = open && t.deadline < t0; if (over) g.overdue++;
      const dl = fmt(t.deadline); if (open && (!g.nextDeadline || dl! < g.nextDeadline)) g.nextDeadline = dl;
      g.tasks.push({ id: t.id, code: t.code, type: t.taskType.name, status: t.status, deadline: dl, overdue: over, finished: done });
    }
    return [...m.values()].sort((a, b) => (b.startDate as string).localeCompare(a.startDate as string)).map((g) => ({ ...g, tasks: g.tasks.slice(0, 20) }));
  }

  // ───────── hạn nộp: việc đang mở + mốc deadline gắn doanh nghiệp (không tự sinh hạn pháp lý) ─────────
  async deadlines(u: AuthUser, companyId: string) {
    await this.access.requireCompany(u, companyId);
    const tz = await this.settings.tz(u.orgId); const t0 = todayDate(tz);
    const tw = await this.access.taskWhere(u);
    const [tasks, marks] = await Promise.all([
      this.prisma.task.findMany({ where: { AND: [tw, { companyId, status: { in: OPEN_STATUSES as any } }] }, orderBy: { deadline: 'asc' }, take: 200, select: { id: true, code: true, title: true, deadline: true, status: true, assignee: { select: { fullName: true } } } }),
      this.prisma.deadline.findMany({ where: { organizationId: u.orgId, companyId, deletedAt: null }, orderBy: { dueDate: 'asc' }, take: 200, select: { id: true, title: true, dueDate: true, kind: true, description: true, legalBasis: true, sourceVerifiedAt: true } }),
    ]);
    const rows = [
      ...tasks.map((t) => ({ kind: 'TASK' as const, id: t.id, title: `${t.code} · ${t.title}`, date: fmt(t.deadline)!, status: t.status, assignee: t.assignee?.fullName ?? null, overdue: t.deadline < t0 })),
      ...marks.map((d) => ({ kind: (d.kind === 'STATUTORY' ? 'STATUTORY' : 'CUSTOM') as 'STATUTORY' | 'CUSTOM', id: d.id, title: d.title, date: fmt(d.dueDate)!, status: null as string | null, assignee: null as string | null, overdue: d.dueDate < t0, description: d.description })),
    ].sort((a, b) => a.date.localeCompare(b.date));
    return { today: fmt(t0), items: rows };
  }

  // ───────── MST trùng (chất lượng dữ liệu) ─────────
  async duplicates(u: AuthUser) {
    const where = await this.access.companyWhere(u);
    const rows = await this.prisma.company.findMany({ where, select: { id: true, code: true, name: true, taxCode: true, status: true } });
    const g = new Map<string, typeof rows>();
    for (const r of rows) { const k = r.taxCode.replace(/[\s.-]/g, ''); g.set(k, [...(g.get(k) ?? []), r]); }
    const groups = [...g.entries()].filter(([, v]) => v.length > 1).map(([taxCode, companies]) => ({ taxCode, companies }));
    return { total: groups.length, groups: groups.slice(0, 200) };
  }

  /**
   * Gộp doanh nghiệp trùng MST: chuyển toàn bộ việc, tài liệu, bình luận, mốc hạn, nghĩa vụ, người liên hệ, yêu cầu khách hàng,
   * thành viên phụ trách, tag, nhóm, mẫu việc của các bản trùng sang bản giữ lại, rồi đưa bản trùng vào thùng rác (không xóa vĩnh viễn).
   * Nhật ký cũ (bất biến) vẫn nằm ở bản trùng. Có xem trước (dryRun) và các điều kiện chặn rõ ràng. Toàn bộ trong một giao dịch.
   */
  async merge(u: AuthUser, dto: { keepId: string; mergeIds: string[]; dryRun?: boolean }) {
    const mergeIds = [...new Set(dto.mergeIds)].filter((x) => x !== dto.keepId);
    if (!mergeIds.length) throw new BadRequestException('Chọn ít nhất một doanh nghiệp trùng để gộp vào bản giữ lại.');
    if (mergeIds.length > 10) throw new BadRequestException('Mỗi lần gộp tối đa 10 bản trùng.');
    const keep = await this.access.requireCompany(u, dto.keepId);
    const merged = await Promise.all(mergeIds.map((id) => this.access.requireCompany(u, id)));
    const norm = (t: string) => t.replace(/[\s.-]/g, '');
    const blockers: string[] = [];
    if (keep.isLocked) blockers.push(`"${keep.name}" (bản giữ lại) đang bị khóa.`);
    for (const m of merged) {
      if (m.isLocked) blockers.push(`"${m.name}" đang bị khóa.`);
      if (norm(m.taxCode) !== norm(keep.taxCode)) blockers.push(`"${m.name}" có MST ${m.taxCode} khác bản giữ lại (${keep.taxCode}) — chỉ gộp các doanh nghiệp cùng MST.`);
    }
    const all = [dto.keepId, ...mergeIds]; const org = u.orgId;
    // nghĩa vụ thuế trùng hiệu lực (cùng loại + tên) giữa các bản → không tự gộp để tránh hai quy tắc chồng nhau
    const obls = await this.prisma.taxObligation.findMany({ where: { organizationId: org, companyId: { in: all }, deletedAt: null }, select: { id: true, companyId: true, kind: true, name: true, effectiveFrom: true, effectiveTo: true } });
    const keepObl = obls.filter((o) => o.companyId === dto.keepId);
    for (const o of obls.filter((x) => x.companyId !== dto.keepId)) {
      const hit = keepObl.find((k) => k.kind === o.kind && k.name.trim().toLowerCase() === o.name.trim().toLowerCase() && fmt(k.effectiveFrom)! <= (fmt(o.effectiveTo) ?? '9999-12-31') && fmt(o.effectiveFrom)! <= (fmt(k.effectiveTo) ?? '9999-12-31'));
      if (hit) blockers.push(`Nghĩa vụ "${o.name}" có ở cả bản giữ lại và bản trùng với thời gian hiệu lực chồng nhau. Hãy kết thúc/xóa một bên trước khi gộp.`);
    }
    const w = { organizationId: org, companyId: { in: mergeIds } };
    const [tasks, documents, comments, deadlines, contacts, requests, members, tags, teams, templates, obligations, branches] = await Promise.all([
      this.prisma.task.count({ where: w }), this.prisma.document.count({ where: w }), this.prisma.comment.count({ where: w }), this.prisma.deadline.count({ where: w }),
      this.prisma.companyContact.count({ where: { ...w, deletedAt: null } }), this.prisma.clientRequest.count({ where: w }), this.prisma.companyMember.count({ where: w }),
      this.prisma.companyTag.count({ where: { companyId: { in: mergeIds } } }), this.prisma.teamCompany.count({ where: { companyId: { in: mergeIds } } }), this.prisma.taskTemplateCompany.count({ where: { companyId: { in: mergeIds } } }),
      this.prisma.taxObligation.count({ where: { ...w, deletedAt: null } }), this.prisma.companyBranch.count({ where: { ...w, deletedAt: null } }),
    ]);
    const counts = { tasks, documents, comments, deadlines, contacts, requests, members, tags, teams, templates, obligations, branches };
    const out = { dryRun: !!dto.dryRun, keep: { id: keep.id, name: keep.name, taxCode: keep.taxCode }, merge: merged.map((m) => ({ id: m.id, name: m.name, taxCode: m.taxCode })), counts, blockers, done: false };
    if (dto.dryRun) return out;
    if (blockers.length) throw new ConflictException(`Chưa thể gộp: ${blockers[0]}${blockers.length > 1 ? ` (và ${blockers.length - 1} lý do khác — xem trước để biết đủ)` : ''}`);
    await this.prisma.$transaction(async (tx) => {
      const mv = { companyId: dto.keepId };
      await tx.task.updateMany({ where: w, data: mv }); await tx.document.updateMany({ where: w, data: mv }); await tx.comment.updateMany({ where: w, data: mv });
      await tx.deadline.updateMany({ where: w, data: mv }); await tx.clientRequest.updateMany({ where: w, data: mv }); await tx.user.updateMany({ where: { organizationId: org, userType: 'CLIENT', clientCompanyId: { in: mergeIds } }, data: { clientCompanyId: dto.keepId } }); await tx.taxObligation.updateMany({ where: { ...w, deletedAt: null }, data: mv });
      const hasPrimary = (await tx.companyContact.count({ where: { organizationId: org, companyId: dto.keepId, deletedAt: null, isPrimary: true } })) > 0;
      if (hasPrimary) await tx.companyContact.updateMany({ where: { ...w, isPrimary: true }, data: { isPrimary: false } });
      await tx.companyContact.updateMany({ where: { ...w, deletedAt: null }, data: mv });
      // chi nhánh: chuyển sang bản giữ lại; mã trùng được đánh lại để không va chạm
      const keepCodes = new Set((await tx.companyBranch.findMany({ where: { organizationId: org, companyId: dto.keepId, deletedAt: null }, select: { code: true } })).map((b) => b.code.toLowerCase()));
      for (const b of await tx.companyBranch.findMany({ where: { ...w, deletedAt: null } })) {
        let code = b.code; let i = 2; while (keepCodes.has(code.toLowerCase())) code = `${b.code}-${i++}`;
        keepCodes.add(code.toLowerCase()); await tx.companyBranch.update({ where: { id: b.id }, data: { companyId: dto.keepId, code } });
      }
      // các bảng có khóa duy nhất: chỉ chuyển dòng chưa có ở bản giữ lại
      const km = await tx.companyMember.findMany({ where: { organizationId: org, companyId: dto.keepId }, select: { userId: true, memberRole: true } });
      for (const m of await tx.companyMember.findMany({ where: w })) {
        if (km.some((k) => k.userId === m.userId && k.memberRole === m.memberRole)) await tx.companyMember.delete({ where: { id: m.id } });
        else { await tx.companyMember.update({ where: { id: m.id }, data: mv }); km.push({ userId: m.userId, memberRole: m.memberRole }); }
      }
      const kt = new Set((await tx.companyTag.findMany({ where: { companyId: dto.keepId } })).map((x) => x.tagId));
      for (const t of await tx.companyTag.findMany({ where: { companyId: { in: mergeIds } } })) { if (!kt.has(t.tagId)) { await tx.companyTag.create({ data: { companyId: dto.keepId, tagId: t.tagId } }); kt.add(t.tagId); } }
      await tx.companyTag.deleteMany({ where: { companyId: { in: mergeIds } } });
      const kteam = new Set((await tx.teamCompany.findMany({ where: { companyId: dto.keepId } })).map((x) => x.teamId));
      for (const t of await tx.teamCompany.findMany({ where: { companyId: { in: mergeIds } } })) { if (!kteam.has(t.teamId)) { await tx.teamCompany.create({ data: { organizationId: org, teamId: t.teamId, companyId: dto.keepId } as any }); kteam.add(t.teamId); } }
      await tx.teamCompany.deleteMany({ where: { companyId: { in: mergeIds } } });
      const ktpl = new Set((await tx.taskTemplateCompany.findMany({ where: { companyId: dto.keepId } })).map((x) => x.templateId));
      for (const t of await tx.taskTemplateCompany.findMany({ where: { companyId: { in: mergeIds } } })) { if (!ktpl.has(t.templateId)) { await tx.taskTemplateCompany.create({ data: { organizationId: org, templateId: t.templateId, companyId: dto.keepId } as any }); ktpl.add(t.templateId); } }
      await tx.taskTemplateCompany.deleteMany({ where: { companyId: { in: mergeIds } } });
      for (const m of merged) await tx.company.update({ where: { id: m.id }, data: { deletedAt: new Date(), notes: `${m.notes ? m.notes + '\n' : ''}[Đã gộp vào "${keep.name}" (${keep.code}) ngày ${new Date().toISOString().slice(0, 10)}]` } });
      await this.audit.record(u, { action: 'company.merge', entityType: 'company', entityId: dto.keepId, companyId: dto.keepId, summary: `Gộp ${merged.length} doanh nghiệp trùng MST ${keep.taxCode} vào "${keep.name}" (${tasks} việc, ${documents} tài liệu, ${obligations} nghĩa vụ)`, before: { merged: merged.map((m) => ({ id: m.id, code: m.code, name: m.name })) }, after: counts }, tx);
    }, { timeout: 60_000 });
    this.access.invalidate();
    return { ...out, done: true };
  }
}
