import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Module, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Prisma } from '@prisma/client';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, MaxLength, Min, MinLength } from 'class-validator';
import { OPEN_STATUSES } from '@taxflow/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access.service';
import { AuditService } from '../../common/audit.service';
import { CounterService } from '../../common/counter.service';
import { SETTING_DEFAULTS, SettingKey, SettingsService } from '../../common/settings.service';
import { AuthUser } from '../../common/auth.types';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { PageQuery, pageOf, paging } from '../../common/pagination';
import { IsIsoDate } from '../../common/validators';
import { searchCompanyIds, searchDocumentIds, searchTaskIds, searchUserIds, normQ } from '../../common/search.util';
import { sendTable } from '../../common/excel.util';
import { StorageService } from '../../storage/storage.service';
import { BLOCKED_EXT } from '../../storage/file-security';
import { fmt, toDate } from '../../common/date.util';
import { parseFilter } from '../tasks/task-filter';

// ───────────────────────── Settings ─────────────────────────
class SettingBody { @IsObject() value: Record<string, any>; }
/** So khớp cấu trúc với mặc định: không cho khóa lạ, sai kiểu; số không âm. */
function checkShape(base: any, val: any, path: string) {
  if (Array.isArray(base)) {
    if (!Array.isArray(val)) throw new BadRequestException(`"${path}" phải là danh sách.`);
    if (base.length && typeof base[0] === 'number' && val.some((x) => !Number.isInteger(x) || x < 0 || x > 3650)) throw new BadRequestException(`"${path}" chỉ gồm số nguyên 0–3650.`);
    if (base.length && typeof base[0] === 'string' && val.some((x) => typeof x !== 'string' || x.length > 20)) throw new BadRequestException(`"${path}" chỉ gồm chuỗi ngắn.`);
    return;
  }
  if (base && typeof base === 'object') {
    if (!val || typeof val !== 'object' || Array.isArray(val)) throw new BadRequestException(`"${path}" phải là đối tượng.`);
    for (const k of Object.keys(val)) { if (!(k in base)) throw new BadRequestException(`Khóa cấu hình không hợp lệ: ${path}.${k}`); checkShape(base[k], val[k], `${path}.${k}`); }
    return;
  }
  if (typeof val !== typeof base) throw new BadRequestException(`"${path}" sai kiểu dữ liệu.`);
  if (typeof val === 'number' && (!Number.isFinite(val) || val < 0 || val > 1e6)) throw new BadRequestException(`"${path}" không hợp lệ.`);
}

@ApiTags('settings') @ApiBearerAuth() @Controller('settings')
export class SettingsController {
  constructor(private prisma: PrismaService, private settings: SettingsService, private audit: AuditService) {}
  @Get('public') async pub(@CurrentUser() u: AuthUser) { const g = await this.settings.get(u.orgId, 'general'); const o = await this.prisma.organization.findUnique({ where: { id: u.orgId }, select: { name: true } }); return { organization: o?.name, ...g, upload: { maxFileMb: (await this.settings.get(u.orgId, 'upload')).maxFileMb } }; }
  @Get() @RequirePerms('settings:manage') all(@CurrentUser() u: AuthUser) { return this.settings.all(u.orgId); }
  @Put(':key') @RequirePerms('settings:manage')
  async set(@CurrentUser() u: AuthUser, @Param('key') key: string, @Body() b: SettingBody) {
    if (!(key in SETTING_DEFAULTS)) throw new NotFoundException('Không có nhóm cấu hình này.');
    const base = (SETTING_DEFAULTS as any)[key];
    const before = await this.settings.get(u.orgId, key as SettingKey);
    const next = { ...(before as any), ...b.value };
    checkShape(base, next, key);
    if (key === 'upload') {
      const bad = (next.allowedExtensions as string[]).filter((e) => BLOCKED_EXT.has(e.toLowerCase().replace(/^\./, '')));
      if (bad.length) throw new BadRequestException(`Không được cho phép loại file nguy hiểm: ${bad.join(', ')}`);
      if (next.maxFileMb < 1 || next.maxFileMb > 200) throw new BadRequestException('Dung lượng tối đa 1–200 MB.');
      if (next.autoAssignThreshold < 0.5 || next.autoAssignThreshold > 1) throw new BadRequestException('Ngưỡng tự gán phải từ 0.5 đến 1.');
    }
    if (key === 'general') { try { new Intl.DateTimeFormat('en', { timeZone: next.timezone }); } catch { throw new BadRequestException('Múi giờ không hợp lệ.'); } }
    if (key === 'risk') { const t = next.thresholds; if (!(t.medium < t.high && t.high < t.critical && t.critical <= 100)) throw new BadRequestException('Ngưỡng rủi ro phải tăng dần: trung bình < cao < nghiêm trọng ≤ 100.'); }
    if (key === 'alerts') {
      const ds = next.days as number[];
      if (!ds.length) throw new BadRequestException('Cần ít nhất một mốc nhắc (ví dụ 7, 3, 1, 0).');
      if (ds.length > 12) throw new BadRequestException('Tối đa 12 mốc nhắc.');
      if (ds.some((d) => !Number.isInteger(d) || d < 0 || d > 120)) throw new BadRequestException('Mốc nhắc là số ngày nguyên từ 0 đến 120.');
      next.days = [...new Set(ds)].sort((a, c) => c - a);
    }
    if (key === 'briefing') {
      if (!Number.isInteger(next.hour) || next.hour < 0 || next.hour > 23) throw new BadRequestException('Giờ bản tin phải từ 0 đến 23.');
      if (!Number.isInteger(next.minute) || next.minute < 0 || next.minute > 59) throw new BadRequestException('Phút bản tin phải từ 0 đến 59.');
    }
    if (key === 'security') {
      if (next.require2fa && !(before as any).require2fa && !(await this.prisma.user.findUnique({ where: { id: u.id }, select: { totpEnabledAt: true } }))?.totpEnabledAt) throw new BadRequestException('Hãy bật xác thực 2 bước cho chính bạn trước khi bắt buộc toàn tổ chức (tránh tự khóa mình ngoài hệ thống).');
      if (!Number.isInteger(next.passwordMaxAgeDays) || next.passwordMaxAgeDays < 0 || next.passwordMaxAgeDays > 730) throw new BadRequestException('Số ngày hết hạn mật khẩu phải từ 0 (không hết hạn) đến 730.');
      if (next.passwordMaxAgeDays > 0 && next.passwordMaxAgeDays < 14) throw new BadRequestException('Hạn mật khẩu tối thiểu 14 ngày (tránh khóa nhân viên liên tục).');
    }
    if (key === 'ai') {
      if (!Number.isInteger(next.monthlyJobLimit) || next.monthlyJobLimit < 0 || next.monthlyJobLimit > 100000) throw new BadRequestException('Hạn mức lượt AI/OCR mỗi tháng phải là số nguyên 0–100000.');
      if (!Number.isInteger(next.maxFileMb) || next.maxFileMb < 1 || next.maxFileMb > 100) throw new BadRequestException('Dung lượng tối đa mỗi tệp AI/OCR phải từ 1 đến 100 MB.');
    }
    if (key === 'obligations') {
      const hs = next.holidays as string[];
      if (hs.length > 400) throw new BadRequestException('Tối đa 400 ngày nghỉ.');
      for (const h of hs) if (!/^\d{4}-\d{2}-\d{2}$/.test(h) || new Date(`${h}T00:00:00Z`).toISOString().slice(0, 10) !== h) throw new BadRequestException(`Ngày nghỉ không hợp lệ: "${h}" (định dạng YYYY-MM-DD).`);
      next.holidays = [...new Set(hs)].sort();
      const wd = next.weekendDays as number[];
      if (wd.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw new BadRequestException('Ngày nghỉ cuối tuần chỉ nhận 0 (Chủ nhật) đến 6 (Thứ bảy).');
      next.weekendDays = [...new Set(wd)].sort();
      if (next.weekendDays.length > 6) throw new BadRequestException('Phải còn ít nhất 1 ngày làm việc trong tuần.');
    }
    await this.settings.set(u.orgId, key as SettingKey, next);
    await this.audit.record(u, { action: 'settings.update', entityType: 'settings', entityId: undefined, summary: `Cập nhật cấu hình "${key}"`, before, after: next });
    return next;
  }
}

// ───────────────────────── Saved views ─────────────────────────
const MODULES = ['tasks', 'companies', 'documents', 'calendar'];
class ViewBody {
  @IsIn(MODULES) module: string;
  @IsString() @MinLength(1) @MaxLength(80) name: string;
  @IsObject() filters: Record<string, any>;
  @IsOptional() @IsObject() columns?: Record<string, any>;
  @IsOptional() @IsBoolean() isPinned?: boolean;
  @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsOptional() @IsBoolean() isShared?: boolean;
}
/** Bộ lọc nâng cao lưu kèm trong filters.filter (chuỗi JSON) phải qua cùng bước kiểm tra như khi truy vấn. */
function checkView(b: ViewBody) {
  if (JSON.stringify(b.filters).length > 8000) throw new BadRequestException('Bộ lọc quá lớn.');
  if (b.module === 'tasks' && typeof b.filters.filter === 'string' && b.filters.filter) parseFilter(b.filters.filter);
}
@ApiTags('views') @ApiBearerAuth() @Controller('views')
export class ViewsController {
  constructor(private prisma: PrismaService) {}
  /** Bộ lọc của tôi + bộ lọc người khác trong tổ chức đã chia sẻ (đánh dấu mine=false, kèm tên chủ sở hữu). */
  @Get() async list(@CurrentUser() u: AuthUser, @Query('module') m?: string) {
    const rows = await this.prisma.savedView.findMany({ where: { organizationId: u.orgId, OR: [{ userId: u.id }, { isShared: true }], ...(m ? { module: m } : {}) }, include: { user: { select: { fullName: true } } }, orderBy: [{ name: 'asc' }] });
    return rows.map(({ user, ...v }) => ({ ...v, mine: v.userId === u.id, ownerName: user.fullName, isPinned: v.userId === u.id ? v.isPinned : false, isDefault: v.userId === u.id ? v.isDefault : false }))
      .sort((a, b) => Number(b.mine) - Number(a.mine) || Number(b.isPinned) - Number(a.isPinned) || a.name.localeCompare(b.name, 'vi'));
  }
  @Post()
  async create(@CurrentUser() u: AuthUser, @Body() b: ViewBody) {
    checkView(b);
    if (await this.prisma.savedView.count({ where: { userId: u.id, module: b.module, name: b.name.trim() } })) throw new ConflictException('Đã có bộ lọc cùng tên.');
    return this.prisma.$transaction(async (tx) => {
      if (b.isDefault) await tx.savedView.updateMany({ where: { userId: u.id, module: b.module }, data: { isDefault: false } });
      return tx.savedView.create({ data: { organizationId: u.orgId, userId: u.id, module: b.module, name: b.name.trim(), filters: b.filters as any, columns: b.columns as any, isPinned: !!b.isPinned, isDefault: !!b.isDefault, isShared: !!b.isShared } });
    });
  }
  @Put(':id')
  async update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: ViewBody) {
    const v = await this.prisma.savedView.findFirst({ where: { id, userId: u.id } });
    if (!v) throw new NotFoundException('Không tìm thấy bộ lọc.');
    checkView(b);
    if (b.name.trim() !== v.name && (await this.prisma.savedView.count({ where: { userId: u.id, module: v.module, name: b.name.trim() } }))) throw new ConflictException('Đã có bộ lọc cùng tên.');
    return this.prisma.$transaction(async (tx) => {
      if (b.isDefault) await tx.savedView.updateMany({ where: { userId: u.id, module: v.module }, data: { isDefault: false } });
      return tx.savedView.update({ where: { id }, data: { name: b.name.trim(), filters: b.filters as any, columns: b.columns as any, isPinned: !!b.isPinned, isDefault: !!b.isDefault, isShared: !!b.isShared } });
    });
  }
  @Delete(':id') async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const r = await this.prisma.savedView.deleteMany({ where: { id, userId: u.id } });
    if (!r.count) throw new NotFoundException('Không tìm thấy bộ lọc.');
    return { ok: true };
  }
}

// ───────────────────────── Global search (Ctrl+K) ─────────────────────────
@ApiTags('search') @ApiBearerAuth() @Controller('search')
export class SearchController {
  constructor(private prisma: PrismaService, private access: AccessService) {}
  /** Tìm toàn hệ thống theo quyền: doanh nghiệp, công việc, tài liệu, nhân viên. */
  @Get()
  async search(@CurrentUser() u: AuthUser, @Query('q') raw?: string) {
    const q = normQ(raw); if (q.length < 2) return { q, companies: [], tasks: [], documents: [], employees: [] };
    const can = (p: string) => u.permissions.has(p);
    const [cIds, tIds, dIds, uIds] = await Promise.all([
      can('company:view') ? searchCompanyIds(this.prisma, u.orgId, q, 200) : [], can('task:view') ? searchTaskIds(this.prisma, u.orgId, q, 200) : [],
      can('document:view') ? searchDocumentIds(this.prisma, u.orgId, q, 200) : [], can('employee:view') ? searchUserIds(this.prisma, u.orgId, q, 50) : [],
    ]);
    const [companies, tasks, documents, employees] = await Promise.all([
      cIds.length ? this.prisma.company.findMany({ where: { AND: [await this.access.companyWhere(u), { id: { in: cIds } }] }, take: 8, select: { id: true, code: true, name: true, taxCode: true, status: true } }) : [],
      tIds.length ? this.prisma.task.findMany({ where: { AND: [await this.access.taskWhere(u), { id: { in: tIds } }] }, take: 8, orderBy: { deadline: 'asc' }, select: { id: true, code: true, title: true, status: true, company: { select: { name: true } } } }) : [],
      dIds.length ? this.prisma.document.findMany({ where: { AND: [await this.access.documentWhere(u), { id: { in: dIds } }] }, take: 8, select: { id: true, name: true, status: true, companyId: true, category: { select: { name: true } } } }) : [],
      uIds.length ? this.prisma.user.findMany({ where: { id: { in: uIds }, organizationId: u.orgId, deletedAt: null, userType: 'STAFF' }, take: 8, select: { id: true, fullName: true, email: true } }) : [],
    ]);
    return { q, companies, tasks, documents, employees };
  }
}

// ───────────────────────── Audit log viewer (read-only) ─────────────────────────
class AuditQuery extends PageQuery {
  @IsOptional() @IsString() action?: string; @IsOptional() @IsString() entityType?: string; @IsOptional() @IsString() entityId?: string;
  @IsOptional() @IsUUID() actorId?: string; @IsOptional() @IsUUID() companyId?: string; @IsOptional() @IsIsoDate() from?: string; @IsOptional() @IsIsoDate() to?: string; @IsOptional() @IsIn(['json', 'xlsx', 'csv']) format?: string;
}
@ApiTags('audit') @ApiBearerAuth() @Controller('audit-logs')
export class AuditController {
  constructor(private prisma: PrismaService, private access: AccessService) {}
  @Get() @RequirePerms('audit:view')
  async list(@CurrentUser() u: AuthUser, @Query() q: AuditQuery, @Res() res: Response) {
    const p = paging(q);
    const and: Prisma.AuditLogWhereInput[] = [{ organizationId: u.orgId }];
    if (u.dataScope !== 'ALL') { const ids = await this.access.companyIds(u); and.push({ OR: [{ actorId: u.id }, { companyId: { in: ids === 'ALL' ? [] : ids } }] }); }
    if (q.action) and.push({ action: { startsWith: q.action } }); if (q.entityType) and.push({ entityType: q.entityType }); if (q.entityId) and.push({ entityId: q.entityId });
    if (q.actorId) and.push({ actorId: q.actorId }); if (q.companyId) and.push({ companyId: q.companyId });
    if (q.from) and.push({ createdAt: { gte: toDate(q.from) } }); if (q.to) and.push({ createdAt: { lt: new Date(toDate(q.to).getTime() + 86400000) } });
    if (q.q) and.push({ summary: { contains: normQ(q.q), mode: 'insensitive' } });
    const where = { AND: and };
    if (q.format && q.format !== 'json') {
      const rows = await this.prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, take: 20000 });
      return sendTable(res, q.format, 'nhat-ky-hoat-dong', [{ header: 'Thời gian', key: 't', width: 20 }, { header: 'Người thực hiện', key: 'actorName', width: 24 }, { header: 'Hành động', key: 'action', width: 24 }, { header: 'Nội dung', key: 'summary', width: 70 }, { header: 'IP', key: 'ip' }], rows.map((r) => ({ ...r, t: r.createdAt.toISOString().replace('T', ' ').slice(0, 19) })));
    }
    const [items, total] = await Promise.all([this.prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, take: p.take, skip: p.skip }), this.prisma.auditLog.count({ where })]);
    return res.json(pageOf(items, total, p));
  }
}

// ───────────────────────── Trash ─────────────────────────
const TRASH_TYPES = ['company', 'task', 'document'] as const;
class TrashQuery extends PageQuery { @IsOptional() @IsIn(TRASH_TYPES as any) type?: string; }
class RestoreBody { @IsIn(TRASH_TYPES as any) type: string; @IsUUID() id: string; }
@ApiTags('trash') @ApiBearerAuth() @Controller('trash')
export class TrashController {
  constructor(private prisma: PrismaService, private access: AccessService, private audit: AuditService, private storage: StorageService) {}

  @Get() @RequirePerms('trash:view')
  async list(@CurrentUser() u: AuthUser, @Query() q: TrashQuery) {
    const type = q.type ?? 'company'; const p = paging(q); const del = { not: null } as const;
    if (type === 'company') {
      const w: Prisma.CompanyWhereInput = { organizationId: u.orgId, deletedAt: del, ...(u.dataScope !== 'ALL' ? { id: { in: ((await this.access.companyIds(u)) as string[]) } } : {}) };
      const [items, total] = await Promise.all([this.prisma.company.findMany({ where: w, orderBy: { deletedAt: 'desc' }, take: p.take, skip: p.skip, select: { id: true, code: true, name: true, taxCode: true, deletedAt: true } }), this.prisma.company.count({ where: w })]);
      return pageOf(items.map((i) => ({ ...i, label: i.name, sub: i.taxCode })), total, p);
    }
    if (type === 'task') {
      const scope = u.dataScope === 'ALL' ? {} : await this.access.taskWhere(u);
      const w: Prisma.TaskWhereInput = { AND: [{ organizationId: u.orgId, deletedAt: del }, scope] };
      const [items, total] = await Promise.all([this.prisma.task.findMany({ where: w, orderBy: { deletedAt: 'desc' }, take: p.take, skip: p.skip, select: { id: true, code: true, title: true, deletedAt: true, company: { select: { name: true, deletedAt: true } } } }), this.prisma.task.count({ where: w })]);
      return pageOf(items.map((i) => ({ id: i.id, code: i.code, label: i.title, sub: i.company.name, deletedAt: i.deletedAt, blockedBy: i.company.deletedAt ? 'Doanh nghiệp đang trong thùng rác' : undefined })), total, p);
    }
    if (type === 'document') {
      const w: Prisma.DocumentWhereInput = { AND: [{ organizationId: u.orgId, deletedAt: del }, u.dataScope === 'ALL' ? {} : (({ deletedAt, ...rest }) => rest)((await this.access.documentWhere(u)) as any)] };
      const [items, total] = await Promise.all([this.prisma.document.findMany({ where: w, orderBy: { deletedAt: 'desc' }, take: p.take, skip: p.skip, select: { id: true, name: true, deletedAt: true, companyId: true } }), this.prisma.document.count({ where: w })]);
      const cn = new Map((await this.prisma.company.findMany({ where: { id: { in: items.map((i) => i.companyId).filter(Boolean) as string[] } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]));
      return pageOf(items.map((i) => ({ id: i.id, label: i.name, sub: i.companyId ? cn.get(i.companyId) : undefined, deletedAt: i.deletedAt })), total, p);
    }
    throw new BadRequestException('Loại không hợp lệ.');
  }

  @Post('restore') @RequirePerms('trash:restore')
  async restore(@CurrentUser() u: AuthUser, @Body() b: RestoreBody) {
    const org = u.orgId;
    if (b.type === 'company') {
      const c = await this.prisma.company.findFirst({ where: { id: b.id, organizationId: org, deletedAt: { not: null } } });
      if (!c) throw new NotFoundException('Không tìm thấy mục trong thùng rác.');
      if (u.dataScope !== 'ALL' && !(((await this.access.companyIds(u)) as string[]).includes(b.id))) throw new NotFoundException('Không tìm thấy mục trong thùng rác.');
      if (await this.prisma.company.count({ where: { organizationId: org, taxCode: c.taxCode, deletedAt: null } })) throw new ConflictException('Đã có doanh nghiệp khác dùng mã số thuế này. Không thể khôi phục.');
      // chỉ khôi phục việc/tài liệu bị xóa cùng đợt với doanh nghiệp (cùng timestamp)
      await this.prisma.$transaction([
        this.prisma.company.update({ where: { id: b.id }, data: { deletedAt: null } }),
        this.prisma.task.updateMany({ where: { companyId: b.id, deletedAt: c.deletedAt }, data: { deletedAt: null } }),
        this.prisma.document.updateMany({ where: { companyId: b.id, deletedAt: c.deletedAt }, data: { deletedAt: null } }),
      ]);
      this.access.invalidate();
      await this.audit.record(u, { action: 'trash.restore', entityType: 'company', entityId: b.id, companyId: b.id, summary: `Khôi phục doanh nghiệp ${c.name}` });
    } else if (b.type === 'task') {
      const t = await this.prisma.task.findFirst({ where: { id: b.id, organizationId: org, deletedAt: { not: null } }, include: { company: { select: { deletedAt: true } } } });
      if (!t) throw new NotFoundException('Không tìm thấy mục trong thùng rác.');
      if (t.company.deletedAt) throw new ConflictException('Hãy khôi phục doanh nghiệp trước.');
      if (u.dataScope !== 'ALL') { const { deletedAt: _d, ...rest } = (await this.access.taskWhere(u)) as any; if (!(await this.prisma.task.count({ where: { AND: [rest, { id: b.id }] } }))) throw new NotFoundException('Không tìm thấy mục trong thùng rác.'); }
      await this.prisma.task.update({ where: { id: b.id }, data: { deletedAt: null } });
      await this.audit.record(u, { action: 'trash.restore', entityType: 'task', entityId: b.id, companyId: t.companyId, summary: `Khôi phục công việc ${t.code}` });
    } else {
      const d = await this.prisma.document.findFirst({ where: { id: b.id, organizationId: org, deletedAt: { not: null } } });
      if (!d) throw new NotFoundException('Không tìm thấy mục trong thùng rác.');
      if (u.dataScope !== 'ALL') { const { deletedAt: _d, ...rest } = (await this.access.documentWhere(u)) as any; if (!(await this.prisma.document.count({ where: { AND: [rest, { id: b.id }] } }))) throw new NotFoundException('Không tìm thấy mục trong thùng rác.'); }
      if (d.companyId && (await this.prisma.company.count({ where: { id: d.companyId, deletedAt: { not: null } } }))) throw new ConflictException('Hãy khôi phục doanh nghiệp trước.');
      // Tài liệu đã bị "từ chối" khi khôi phục quay lại hàng chờ xác nhận (nếu không sẽ biến mất khỏi mọi danh sách).
      await this.prisma.document.update({ where: { id: b.id }, data: d.status === 'REJECTED' ? { deletedAt: null, status: 'NEEDS_CONFIRMATION' } : { deletedAt: null } });
      await this.audit.record(u, { action: 'trash.restore', entityType: 'document', entityId: b.id, companyId: d.companyId ?? undefined, summary: `Khôi phục tài liệu ${d.name}` });
    }
    return { ok: true };
  }

  /** Xóa vĩnh viễn – không thể hoàn tác. Chỉ áp dụng cho mục đang trong thùng rác. */
  @Delete(':type/:id') @RequirePerms('trash:purge')
  async purge(@CurrentUser() u: AuthUser, @Param('type') type: string, @Param('id', ParseUUIDPipe) id: string) {
    const org = u.orgId;
    try {
      if (type === 'document') {
        const d = await this.prisma.document.findFirst({ where: { id, organizationId: org, deletedAt: { not: null } }, include: { versions: true } });
        if (!d) throw new NotFoundException('Không tìm thấy mục trong thùng rác.');
        await this.prisma.document.delete({ where: { id } });
        for (const v of d.versions) await this.storage.remove(v.storageKey).catch(() => undefined);
        await this.audit.record(u, { action: 'trash.purge', entityType: 'document', entityId: id, summary: `Xóa vĩnh viễn tài liệu ${d.name}` });
      } else if (type === 'task') {
        const t = await this.prisma.task.findFirst({ where: { id, organizationId: org, deletedAt: { not: null } } });
        if (!t) throw new NotFoundException('Không tìm thấy mục trong thùng rác.');
        await this.prisma.$transaction([this.prisma.document.updateMany({ where: { taskId: id }, data: { taskId: null } }), this.prisma.task.delete({ where: { id } })]);
        await this.audit.record(u, { action: 'trash.purge', entityType: 'task', entityId: id, companyId: t.companyId, summary: `Xóa vĩnh viễn công việc ${t.code}` });
      } else if (type === 'company') {
        const c = await this.prisma.company.findFirst({ where: { id, organizationId: org, deletedAt: { not: null } } });
        if (!c) throw new NotFoundException('Không tìm thấy mục trong thùng rác.');
        const docs = await this.prisma.document.findMany({ where: { companyId: id }, include: { versions: { select: { storageKey: true } } } });
        await this.prisma.$transaction([
          this.prisma.document.deleteMany({ where: { companyId: id } }), this.prisma.task.deleteMany({ where: { companyId: id } }),
          this.prisma.company.delete({ where: { id } }),
          // Gỡ tài khoản khách của doanh nghiệp (giữ lại bản ghi cho nhật ký, giải phóng email).
          this.prisma.$executeRaw`UPDATE users SET "deletedAt" = now(), status = 'LOCKED', email = 'deleted+' || id || '@deleted.invalid' WHERE "organizationId" = ${org}::uuid AND "userType" = 'CLIENT' AND "clientCompanyId" = ${id}::uuid AND "deletedAt" IS NULL`,
        ]);
        for (const d of docs) for (const v of d.versions) await this.storage.remove(v.storageKey).catch(() => undefined);
        await this.audit.record(u, { action: 'trash.purge', entityType: 'company', entityId: id, summary: `Xóa vĩnh viễn doanh nghiệp ${c.name} (${c.taxCode})` });
      } else throw new BadRequestException('Loại không hợp lệ.');
    } catch (e: any) {
      if (e?.code === 'P2003' || e?.code === 'P2014') throw new ConflictException('Không thể xóa vĩnh viễn vì còn dữ liệu liên quan.');
      throw e;
    }
    return { ok: true };
  }
}

// ───────────────────────── Client requests ─────────────────────────
class RequestBody {
  @IsUUID() companyId: string; @IsString() @MinLength(2) @MaxLength(200) requesterName: string; @IsString() @MinLength(2) @MaxLength(300) title: string;
  @IsOptional() @IsString() @MaxLength(5000) content?: string; @IsOptional() @IsIsoDate() deadline?: string; @IsOptional() @IsUUID() assigneeId?: string;
  @IsOptional() @IsIn(['LOW', 'NORMAL', 'HIGH', 'URGENT']) priority?: string;
}
class RequestStatusBody { @IsIn(['OPEN', 'IN_PROGRESS', 'WAITING_CLIENT', 'DONE', 'CANCELLED']) status: string; }
class RequestQuery extends PageQuery { @IsOptional() @IsString() status?: string; @IsOptional() @IsUUID() companyId?: string; @IsOptional() @IsUUID() assigneeId?: string; }
@ApiTags('requests') @ApiBearerAuth() @Controller('client-requests')
export class RequestsController {
  constructor(private prisma: PrismaService, private access: AccessService, private audit: AuditService, private counter: CounterService) {}
  private async scope(u: AuthUser): Promise<Prisma.ClientRequestWhereInput> { const ids = await this.access.companyIds(u); return { organizationId: u.orgId, deletedAt: null, ...(ids === 'ALL' ? {} : { OR: [{ companyId: { in: ids } }, { assigneeId: u.id }] }) }; }
  @Get() @RequirePerms('request:view')
  async list(@CurrentUser() u: AuthUser, @Query() q: RequestQuery) {
    const p = paging(q);
    const where: Prisma.ClientRequestWhereInput = { AND: [await this.scope(u), q.status ? { status: q.status as any } : {}, q.companyId ? { companyId: q.companyId } : {}, q.assigneeId ? { assigneeId: q.assigneeId } : {}, q.q ? { OR: [{ title: { contains: normQ(q.q), mode: 'insensitive' } }, { code: { contains: normQ(q.q), mode: 'insensitive' } }] } : {}] };
    const [items, total] = await Promise.all([this.prisma.clientRequest.findMany({ where, orderBy: [{ status: 'asc' }, { deadline: 'asc' }, { createdAt: 'desc' }], take: p.take, skip: p.skip, include: { company: { select: { id: true, name: true } } } }), this.prisma.clientRequest.count({ where })]);
    return pageOf(items.map((i) => ({ ...i, deadline: fmt(i.deadline) })), total, p);
  }
  private async check(u: AuthUser, b: RequestBody) {
    await this.access.requireCompany(u, b.companyId);
    if (b.assigneeId && !(await this.prisma.user.count({ where: { id: b.assigneeId, organizationId: u.orgId, deletedAt: null, userType: 'STAFF', status: 'ACTIVE' } }))) throw new BadRequestException('Người xử lý không hợp lệ.');
  }
  @Post() @RequirePerms('request:manage')
  async create(@CurrentUser() u: AuthUser, @Body() b: RequestBody) {
    await this.check(u, b);
    const r = await this.prisma.$transaction(async (tx) => this.prisma.clientRequest.create({ data: { organizationId: u.orgId, code: await this.counter.code(u.orgId, 'client_request', 'YC-', 5, tx), companyId: b.companyId, requesterName: b.requesterName.trim(), title: b.title.trim(), content: b.content, deadline: b.deadline ? toDate(b.deadline) : null, assigneeId: b.assigneeId, priority: (b.priority as any) ?? 'NORMAL', createdById: u.id } }));
    await this.audit.record(u, { action: 'request.create', entityType: 'client_request', entityId: r.id, companyId: b.companyId, summary: `Ghi nhận yêu cầu khách hàng ${r.code}: ${r.title}` });
    return { ...r, deadline: fmt(r.deadline) };
  }
  @Put(':id') @RequirePerms('request:manage')
  async update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: RequestBody) {
    const cur = await this.prisma.clientRequest.findFirst({ where: { AND: [{ id }, await this.scope(u)] } });
    if (!cur) throw new NotFoundException('Không tìm thấy yêu cầu.');
    await this.check(u, b);
    await this.prisma.clientRequest.update({ where: { id }, data: { companyId: b.companyId, requesterName: b.requesterName.trim(), title: b.title.trim(), content: b.content, deadline: b.deadline ? toDate(b.deadline) : null, assigneeId: b.assigneeId ?? null, priority: (b.priority as any) ?? cur.priority } });
    await this.audit.record(u, { action: 'request.update', entityType: 'client_request', entityId: id, companyId: b.companyId, summary: `Cập nhật yêu cầu ${cur.code}` });
    return { ok: true };
  }
  @Put(':id/status') @RequirePerms('request:manage')
  async status(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: RequestStatusBody) {
    const cur = await this.prisma.clientRequest.findFirst({ where: { AND: [{ id }, await this.scope(u)] } });
    if (!cur) throw new NotFoundException('Không tìm thấy yêu cầu.');
    await this.prisma.clientRequest.update({ where: { id }, data: { status: b.status as any, completedAt: b.status === 'DONE' ? new Date() : null } });
    await this.audit.record(u, { action: 'request.status', entityType: 'client_request', entityId: id, companyId: cur.companyId, summary: `Yêu cầu ${cur.code}: ${cur.status} → ${b.status}` });
    return { ok: true };
  }
  @Delete(':id') @RequirePerms('request:manage')
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const cur = await this.prisma.clientRequest.findFirst({ where: { AND: [{ id }, await this.scope(u)] } });
    if (!cur) throw new NotFoundException('Không tìm thấy yêu cầu.');
    await this.prisma.clientRequest.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.record(u, { action: 'request.delete', entityType: 'client_request', entityId: id, companyId: cur.companyId, summary: `Xóa yêu cầu ${cur.code}` });
    return { ok: true };
  }
}
void ArrayMaxSize; void IsArray; void IsInt; void Min; void OPEN_STATUSES;

@Module({ controllers: [SettingsController, ViewsController, SearchController, AuditController, TrashController, RequestsController] })
export class PlatformModule {}
