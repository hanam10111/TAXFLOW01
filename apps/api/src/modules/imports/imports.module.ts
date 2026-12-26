import { PORTAL_ROLE_KEY } from '../portal/portal.common';
import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { Readable } from 'stream';
import * as ExcelJS from 'exceljs';
import { IsBoolean, IsIn, IsObject, IsOptional } from 'class-validator';
import { OBLIGATION_FREQUENCIES, OBLIGATION_FREQUENCY_LABEL, OBLIGATION_KINDS, computePeriod, validateDueRule } from '@taxflow/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser } from '../../common/auth.types';
import { CurrentUser } from '../../common/decorators';
import { StorageService } from '../../storage/storage.service';
import { checkUpload } from '../../storage/file-security';
import { toXlsx } from '../../common/excel.util';
import { toDate } from '../../common/date.util';
import { CompaniesService } from '../companies/companies.service';
import { CompanyWorkspaceService } from '../companies/company-workspace.service';
import { TasksService } from '../tasks/tasks.service';
import { PeriodsService } from '../tax-periods/tax-periods.module';
import { TasksModule } from '../tasks/tasks.module';
import { TaxPeriodsModule } from '../tax-periods/tax-periods.module';
import { CompaniesModule } from '../companies/companies.module';
import { ObligationsModule, ObligationsService } from '../obligations/obligations.module';
import { UsersModule } from '../users/users.module';
import { UsersService } from '../users/users.service';

const ENTITIES = ['companies', 'tasks', 'deadlines', 'obligations', 'employees', 'contacts'] as const;
type Entity = (typeof ENTITIES)[number];
const MAX_ROWS = 5000; const MAX_BYTES = 10 * 1024 * 1024;

interface FieldSpec { key: string; label: string; required?: boolean; aliases: string[]; example?: string }
type Spec = { perm: string; title: string; fields: FieldSpec[] };
const SPECS = {
  companies: { perm: 'company:import', title: 'Doanh nghiệp', fields: [
    { key: 'name', label: 'Tên doanh nghiệp', required: true, aliases: ['ten doanh nghiep', 'ten cong ty', 'name', 'cong ty'], example: 'Công ty TNHH ABC' },
    { key: 'taxCode', label: 'Mã số thuế', required: true, aliases: ['ma so thue', 'mst', 'tax code', 'taxcode'], example: '0312345678' },
    { key: 'code', label: 'Mã nội bộ', aliases: ['ma', 'ma noi bo', 'code'] },
    { key: 'businessType', label: 'Loại hình', aliases: ['loai hinh', 'loai hinh doanh nghiep'] }, { key: 'industry', label: 'Ngành nghề', aliases: ['nganh nghe', 'nganh'] },
    { key: 'address', label: 'Địa chỉ', aliases: ['dia chi'] }, { key: 'legalRepresentative', label: 'Người đại diện', aliases: ['nguoi dai dien', 'dai dien phap luat'] },
    { key: 'groupName', label: 'Nhóm', aliases: ['nhom', 'nhom khach hang'] }, { key: 'servicePackage', label: 'Gói dịch vụ', aliases: ['goi dich vu', 'goi'] },
    { key: 'status', label: 'Trạng thái', aliases: ['trang thai'] }, { key: 'notes', label: 'Ghi chú', aliases: ['ghi chu'] },
    { key: 'serviceStartDate', label: 'Bắt đầu dịch vụ (dd/mm/yyyy)', aliases: ['bat dau dich vu', 'ngay bat dau dich vu'] }, { key: 'serviceEndDate', label: 'Kết thúc dịch vụ (dd/mm/yyyy)', aliases: ['ket thuc dich vu', 'ngay ket thuc dich vu'] },
    { key: 'tags', label: 'Tag (cách nhau dấu phẩy)', aliases: ['tag', 'tags', 'nhan'] },
    { key: 'contactName', label: 'Người liên hệ', aliases: ['nguoi lien he', 'lien he'] }, { key: 'contactPosition', label: 'Chức vụ người liên hệ', aliases: ['chuc vu'] },
    { key: 'contactEmail', label: 'Email người liên hệ', aliases: ['email lien he', 'email'] }, { key: 'contactPhone', label: 'SĐT người liên hệ', aliases: ['sdt', 'so dien thoai', 'dien thoai', 'sdt lien he'] },
    { key: 'primaryEmail', label: 'Email kế toán phụ trách', aliases: ['ke toan phu trach', 'email ke toan', 'nguoi phu trach'] }, { key: 'reviewerEmail', label: 'Email người kiểm tra', aliases: ['nguoi kiem tra', 'email nguoi kiem tra'] },
  ] },
  tasks: { perm: 'task:import', title: 'Công việc', fields: [
    { key: 'company', label: 'MST hoặc mã doanh nghiệp', required: true, aliases: ['mst', 'ma so thue', 'ma doanh nghiep', 'doanh nghiep', 'company'], example: '0312345678' },
    { key: 'taskTypeCode', label: 'Mã loại công việc', required: true, aliases: ['ma loai cong viec', 'loai cong viec', 'task type'], example: 'GTGT_THANG' },
    { key: 'periodType', label: 'Loại kỳ (MONTH/QUARTER/YEAR)', required: true, aliases: ['loai ky', 'ky'], example: 'MONTH' },
    { key: 'year', label: 'Năm', required: true, aliases: ['nam'], example: '2026' }, { key: 'index', label: 'Tháng/Quý', aliases: ['thang', 'quy', 'thang/quy'], example: '10' },
    { key: 'deadline', label: 'Deadline (dd/mm/yyyy)', required: true, aliases: ['deadline', 'han hoan thanh', 'han'], example: '20/11/2026' },
    { key: 'title', label: 'Tiêu đề', aliases: ['tieu de', 'ten cong viec'] }, { key: 'assigneeEmail', label: 'Email người thực hiện', aliases: ['nguoi thuc hien', 'email nguoi thuc hien'] },
    { key: 'reviewerEmail', label: 'Email người kiểm tra', aliases: ['nguoi kiem tra'] }, { key: 'priority', label: 'Ưu tiên', aliases: ['uu tien'] },
  ] },
  deadlines: { perm: 'deadline:manage', title: 'Mốc deadline', fields: [
    { key: 'title', label: 'Tiêu đề', required: true, aliases: ['tieu de', 'noi dung', 'ten'], example: 'Nộp tờ khai GTGT tháng 10' },
    { key: 'dueDate', label: 'Ngày đến hạn (dd/mm/yyyy)', required: true, aliases: ['ngay den han', 'han', 'ngay', 'deadline'], example: '20/11/2026' },
    { key: 'kind', label: 'Loại (STATUTORY/CUSTOM)', aliases: ['loai'] }, { key: 'company', label: 'MST/Mã doanh nghiệp (để trống = toàn hệ thống)', aliases: ['mst', 'doanh nghiep'] }, { key: 'description', label: 'Mô tả', aliases: ['mo ta', 'ghi chu'] },
    { key: 'legalBasis', label: 'Căn cứ pháp lý (bắt buộc với STATUTORY)', aliases: ['can cu phap ly', 'can cu'] }, { key: 'legalSourceUrl', label: 'Liên kết nguồn', aliases: ['lien ket nguon', 'nguon'] },
  ] },
} as Record<Entity, Spec>;
SPECS.obligations = { perm: 'obligation:manage', title: 'Nghĩa vụ thuế (nháp, cần xác nhận sau khi nhập)', fields: [
  { key: 'company', label: 'MST hoặc mã doanh nghiệp', required: true, aliases: ['mst', 'ma so thue', 'ma doanh nghiep', 'doanh nghiep'], example: '0312345678' },
  { key: 'kind', label: 'Loại nghĩa vụ (VAT/CIT/PIT/FCT/LICENSE/FS/INVOICE/INSURANCE/OTHER)', required: true, aliases: ['loai nghia vu', 'loai', 'kind'], example: 'VAT' },
  { key: 'name', label: 'Tên nghĩa vụ', required: true, aliases: ['ten nghia vu', 'ten', 'name'], example: 'Tờ khai GTGT tháng' },
  { key: 'frequency', label: 'Tần suất (MONTHLY/QUARTERLY/HALF_YEARLY/YEARLY)', required: true, aliases: ['tan suat', 'frequency'], example: 'MONTHLY' },
  { key: 'monthsAfterPeriodEnd', label: 'Số tháng sau khi hết kỳ', required: true, aliases: ['so thang sau ky', 'thang sau ky', 'so thang sau khi het ky'], example: '1' },
  { key: 'day', label: 'Ngày trong tháng đến hạn', required: true, aliases: ['ngay den han', 'ngay'], example: '20' },
  { key: 'effectiveFrom', label: 'Hiệu lực từ (dd/mm/yyyy)', required: true, aliases: ['hieu luc tu', 'tu ngay'], example: '01/01/2026' },
  { key: 'effectiveTo', label: 'Hiệu lực đến (dd/mm/yyyy)', aliases: ['hieu luc den', 'den ngay'] },
  { key: 'legalBasis', label: 'Căn cứ pháp lý', aliases: ['can cu phap ly', 'can cu'] },
  { key: 'taskTypeCode', label: 'Mã loại công việc để tạo việc', aliases: ['ma loai cong viec', 'loai cong viec'], example: 'GTGT_THANG' },
  { key: 'notes', label: 'Ghi chú', aliases: ['ghi chu'] },
] };
SPECS.employees = { perm: 'employee:create', title: 'Nhân viên', fields: [
  { key: 'email', label: 'Email', required: true, aliases: ['email', 'thu dien tu'], example: 'ten@congty.vn' },
  { key: 'fullName', label: 'Họ tên', required: true, aliases: ['ho ten', 'ten', 'ho va ten'], example: 'Nguyễn Văn A' },
  { key: 'role', label: 'Vai trò (tên hoặc mã)', required: true, aliases: ['vai tro', 'role', 'chuc danh he thong'], example: 'Kế toán viên' },
  { key: 'phone', label: 'Số điện thoại', aliases: ['sdt', 'so dien thoai', 'dien thoai'] },
  { key: 'department', label: 'Phòng ban', aliases: ['phong ban', 'bo phan'] },
  { key: 'position', label: 'Chức vụ', aliases: ['chuc vu'] },
  { key: 'startDate', label: 'Ngày vào làm (dd/mm/yyyy)', aliases: ['ngay vao lam', 'ngay bat dau'] },
] };
SPECS.contacts = { perm: 'company:update', title: 'Người liên hệ của doanh nghiệp', fields: [
  { key: 'company', label: 'MST hoặc mã doanh nghiệp', required: true, aliases: ['mst', 'ma so thue', 'ma doanh nghiep', 'doanh nghiep'], example: '0312345678' },
  { key: 'fullName', label: 'Họ tên người liên hệ', required: true, aliases: ['ho ten', 'nguoi lien he', 'ten'], example: 'Trần Thị B' },
  { key: 'position', label: 'Chức vụ', aliases: ['chuc vu'] }, { key: 'email', label: 'Email', aliases: ['email'] }, { key: 'phone', label: 'Số điện thoại', aliases: ['sdt', 'so dien thoai', 'dien thoai'] },
  { key: 'isPrimary', label: 'Liên hệ chính (Có/Không)', aliases: ['lien he chinh', 'chinh'] }, { key: 'notes', label: 'Ghi chú', aliases: ['ghi chu'] },
] };
const STATUS_MAP: Record<string, string> = { active: 'ACTIVE', 'dang hoat dong': 'ACTIVE', suspended: 'SUSPENDED', 'tam ngung': 'SUSPENDED', terminated: 'TERMINATED', 'ngung': 'TERMINATED', 'cham dut': 'TERMINATED' };
const PRIO_MAP: Record<string, string> = { low: 'LOW', thap: 'LOW', normal: 'NORMAL', 'binh thuong': 'NORMAL', high: 'HIGH', cao: 'HIGH', urgent: 'URGENT', khan: 'URGENT', 'khan cap': 'URGENT' };
const norm = (s: any) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/gi, 'd').toLowerCase().replace(/[^a-z0-9/ ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** MST hợp lệ có 10 hoặc 13 chữ số; Excel hay biến "0312345678" thành số 312345678 (mất số 0 đầu) → 9/12 chữ số: bù lại số 0 đầu (không thể là MST hợp lệ nên bù không gây nhầm). */
const fixTax = (v: string) => (/^\d{9}$/.test(v) || /^\d{12}$/.test(v) ? `0${v}` : v);
function cellStr(v: any): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') { if ('result' in v) return cellStr((v as any).result); if ('richText' in v) return (v as any).richText.map((r: any) => r.text).join(''); if ('text' in v) return String((v as any).text); return ''; }
  return String(v).trim();
}
function parseDate(s: string): string | null {
  if (!s) return null;
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s); let y: number, mo: number, d: number;
  if (m) { y = +m[1]; mo = +m[2]; d = +m[3]; } else if ((m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s))) { d = +m[1]; mo = +m[2]; y = +m[3]; } else return null;
  const dt = new Date(Date.UTC(y, mo - 1, d)); if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

class MappingBody { @IsObject() mapping: Record<string, string>; }
class ConfirmBody { @IsOptional() @IsBoolean() skipErrors?: boolean; }
class UploadBody { @IsIn(ENTITIES as any) entity: Entity; }
void ConfirmBody;

@Injectable()
export class ImportsService {
  constructor(private prisma: PrismaService, private storage: StorageService, private audit: AuditService, private companies: CompaniesService, private ws: CompanyWorkspaceService, private tasks: TasksService, private periods: PeriodsService, private obligations: ObligationsService, private users: UsersService) {}

  private spec(entity: string, u: AuthUser) {
    const s = (SPECS as any)[entity] as (typeof SPECS)[Entity] | undefined;
    if (!s) throw new BadRequestException('Loại dữ liệu import không hợp lệ.');
    if (!u.permissions.has(s.perm)) throw new ForbiddenException('Bạn không có quyền import dữ liệu này.');
    return s;
  }
  async template(u: AuthUser, entity: string) {
    const s = this.spec(entity, u);
    return toXlsx(`Mẫu ${s.title}`, s.fields.map((f) => ({ header: f.label + (f.required ? ' *' : ''), key: f.key, width: 28 })), [Object.fromEntries(s.fields.map((f) => [f.key, f.example ?? '']))]);
  }

  async parse(buf: Buffer, ext: string): Promise<{ headers: string[]; rows: string[][] }> {
    const wb = new ExcelJS.Workbook();
    try { if (ext === 'csv') await wb.csv.read(Readable.from(buf), { map: (v: any) => v }); else await wb.xlsx.load(buf as any); } catch { throw new BadRequestException('Không đọc được file. Hãy dùng file Excel (.xlsx) hoặc CSV hợp lệ.'); }
    const ws = wb.worksheets[0]; if (!ws) throw new BadRequestException('File không có dữ liệu.');
    const all: string[][] = [];
    ws.eachRow({ includeEmpty: false }, (row) => { const vals: string[] = []; const n = Math.max(row.cellCount, ws.columnCount); for (let i = 1; i <= n; i++) vals.push(cellStr(row.getCell(i).value)); all.push(vals); });
    if (all.length < 2) throw new BadRequestException('File cần có dòng tiêu đề và ít nhất 1 dòng dữ liệu.');
    const headers = all[0].map((h) => h.replace(/\s*\*$/, '').trim());
    if (headers.filter(Boolean).length < 1) throw new BadRequestException('Dòng đầu tiên phải là tiêu đề cột.');
    const rows = all.slice(1).filter((r) => r.some((c) => c !== ''));
    if (rows.length > MAX_ROWS) throw new BadRequestException(`Tối đa ${MAX_ROWS} dòng mỗi lần import. File có ${rows.length} dòng.`);
    return { headers, rows };
  }

  async upload(u: AuthUser, file: Express.Multer.File | undefined, entity: string) {
    const s = this.spec(entity, u);
    if (!file) throw new BadRequestException('Vui lòng chọn file.');
    const chk = checkUpload(file, { maxBytes: MAX_BYTES, allowedExt: ['xlsx', 'csv'] });
    const { headers, rows } = await this.parse(file.buffer, chk.ext);
    const mapping: Record<string, string> = {};
    for (const f of s.fields) { const h = headers.find((x) => [norm(f.label), ...f.aliases].includes(norm(x))); if (h) mapping[f.key] = h; }
    const job = await this.prisma.importJob.create({ data: { organizationId: u.orgId, entity, fileName: chk.fileName, storageKey: 'pending', headers: headers as any, mapping: mapping as any, createdById: u.id } });
    const key = `imports/${u.orgId}/${job.id}.${chk.ext}`;
    await this.storage.put(key, file.buffer, chk.mime);
    await this.prisma.importJob.update({ where: { id: job.id }, data: { storageKey: key } });
    return { id: job.id, entity, fileName: chk.fileName, totalRows: rows.length, headers, mapping, sample: rows.slice(0, 5), fields: s.fields.map((f) => ({ key: f.key, label: f.label, required: !!f.required })) };
  }

  private async load(u: AuthUser, id: string) {
    const job = await this.prisma.importJob.findFirst({ where: { id, organizationId: u.orgId } });
    if (!job) throw new NotFoundException('Không tìm thấy phiên import.');
    this.spec(job.entity, u);
    return job;
  }
  private async rowsOf(job: { storageKey: string; mapping: any; headers: any }) {
    const ext = job.storageKey.split('.').pop()!;
    const { headers, rows } = await this.parse(await this.storage.get(job.storageKey), ext);
    const idx = (h?: string) => (h ? headers.indexOf(h) : -1);
    const m = (job.mapping ?? {}) as Record<string, string>;
    return rows.map((r) => Object.fromEntries(Object.entries(m).map(([k, h]) => [k, idx(h) >= 0 ? (r[idx(h)] ?? '').trim() : ''])));
  }

  async setMapping(u: AuthUser, id: string, mapping: Record<string, string>) {
    const job = await this.load(u, id); const s = this.spec(job.entity, u);
    if (job.status === 'IMPORTED') throw new BadRequestException('Phiên import đã hoàn tất.');
    const headers = job.headers as string[]; const clean: Record<string, string> = {};
    for (const [k, h] of Object.entries(mapping)) { if (!s.fields.some((f) => f.key === k)) throw new BadRequestException(`Trường không hợp lệ: ${k}`); if (h) { if (!headers.includes(h)) throw new BadRequestException(`Cột "${h}" không có trong file.`); clean[k] = h; } }
    const missing = s.fields.filter((f) => f.required && !clean[f.key]).map((f) => f.label);
    if (missing.length) throw new BadRequestException(`Chưa ghép cột bắt buộc: ${missing.join(', ')}`);
    await this.prisma.importJob.update({ where: { id }, data: { mapping: clean as any, status: 'UPLOADED' } });
    return this.validate(u, id);
  }

  // ───────── kiểm tra từng dòng (không ghi dữ liệu) ─────────
  private async lookups(u: AuthUser) {
    const [cs, ts, us, tg, rl, au] = await Promise.all([
      this.prisma.company.findMany({ where: { organizationId: u.orgId, deletedAt: null }, select: { id: true, code: true, taxCode: true } }),
      this.prisma.taskType.findMany({ where: { organizationId: u.orgId, deletedAt: null }, select: { id: true, code: true } }),
      this.prisma.user.findMany({ where: { organizationId: u.orgId, deletedAt: null, status: 'ACTIVE', userType: 'STAFF' }, select: { id: true, email: true } }),
      this.prisma.tag.findMany({ where: { organizationId: u.orgId }, select: { id: true, name: true } }),
      this.prisma.role.findMany({ where: { organizationId: u.orgId, key: { not: PORTAL_ROLE_KEY } }, select: { id: true, key: true, name: true } }),
      this.prisma.user.findMany({ where: { organizationId: u.orgId, deletedAt: null }, select: { email: true } }),
    ]);
    return { company: new Map(cs.flatMap((c) => [[c.taxCode.replace(/-/g, ''), c.id], [c.code.toLowerCase(), c.id], [c.taxCode, c.id]] as [string, string][])), type: new Map(ts.map((t) => [t.code.toLowerCase(), t.id])), user: new Map(us.map((x) => [x.email.toLowerCase(), x.id])), tag: new Map(tg.map((x) => [x.name.trim().toLowerCase(), x.id])), role: new Map(rl.flatMap((x) => [[norm(x.name), x.id], [norm(x.key), x.id]] as [string, string][])), anyEmail: new Set(au.map((x) => x.email.toLowerCase())), autoTags: false };
  }
  private async check(u: AuthUser, entity: Entity, r: Record<string, string>, lk: Awaited<ReturnType<ImportsService['lookups']>>, seen: Set<string>, mode: 'skip' | 'update' = 'skip'): Promise<{ errors: string[]; dto?: any; skip?: string; existingId?: string }> {
    const e: string[] = [];
    const company = (v: string) => lk.company.get(fixTax(v).replace(/-/g, '')) ?? lk.company.get(v.toLowerCase());
    if (entity === 'companies') {
      if (!r.name || r.name.length < 2) e.push('Thiếu tên doanh nghiệp');
      const tc = fixTax((r.taxCode ?? '').replace(/[\s.]/g, ''));
      if (!/^\d{10}(-?\d{3})?$/.test(tc)) e.push('Mã số thuế phải gồm 10 hoặc 13 chữ số');
      if (tc && seen.has(tc)) return { errors: [...e, 'MST bị trùng trong file'] };
      seen.add(tc);
      const existingId = tc ? lk.company.get(tc.replace(/-/g, '')) : undefined;
      if (existingId && mode === 'skip') return { errors: [], skip: 'MST đã tồn tại – bỏ qua' };
      const status = r.status ? STATUS_MAP[norm(r.status)] : undefined; if (r.status && !status) e.push(`Trạng thái không hợp lệ: ${r.status}`);
      const members: any[] = [];
      for (const [k, role] of [['primaryEmail', 'PRIMARY'], ['reviewerEmail', 'REVIEWER']] as const) if (r[k]) { const id = lk.user.get(r[k].toLowerCase()); if (!id) e.push(`Không tìm thấy nhân viên ${r[k]}`); else members.push({ userId: id, memberRole: role }); }
      const sd = r.serviceStartDate ? parseDate(r.serviceStartDate) : undefined; if (r.serviceStartDate && !sd) e.push('Ngày bắt đầu dịch vụ không hợp lệ (dd/mm/yyyy)');
      const ed = r.serviceEndDate ? parseDate(r.serviceEndDate) : undefined; if (r.serviceEndDate && !ed) e.push('Ngày kết thúc dịch vụ không hợp lệ (dd/mm/yyyy)');
      if (sd && ed && ed < sd) e.push('Ngày kết thúc dịch vụ phải sau ngày bắt đầu');
      const tagIds: string[] = []; const newTags: string[] = [];
      for (const n of (r.tags ?? '').split(/[,;]/).map((x) => x.trim()).filter(Boolean)) { const id = lk.tag.get(n.toLowerCase()); if (!id) { if (lk.autoTags) newTags.push(n); else e.push(`Không tìm thấy tag "${n}" (hãy tạo tag trước trong Cài đặt, hoặc chọn "tự tạo tag mới" khi nhập)`); } else tagIds.push(id); }
      if (r.contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.contactEmail)) e.push('Email người liên hệ không hợp lệ');
      if (r.contactPhone && !/^[0-9 +().-]{6,40}$/.test(r.contactPhone)) e.push('SĐT người liên hệ không hợp lệ');
      if ((r.contactEmail || r.contactPhone || r.contactPosition) && !r.contactName) e.push('Có thông tin liên hệ nhưng thiếu tên người liên hệ');
      const contact = r.contactName ? { fullName: r.contactName, position: r.contactPosition || undefined, email: r.contactEmail || undefined, phone: r.contactPhone || undefined, isPrimary: true } : undefined;
      return { errors: e, existingId, dto: { name: r.name, taxCode: tc, code: r.code || undefined, businessType: r.businessType || undefined, industry: r.industry || undefined, address: r.address || undefined, legalRepresentative: r.legalRepresentative || undefined, groupName: r.groupName || undefined, servicePackage: r.servicePackage || undefined, serviceStartDate: sd || undefined, serviceEndDate: ed || undefined, status, notes: r.notes || undefined, members: members.length ? members : undefined, tagIds: tagIds.length ? tagIds : undefined, newTags, contact } };
    }
    if (entity === 'tasks') {
      const cid = company(r.company ?? ''); if (!cid) e.push(`Không tìm thấy doanh nghiệp "${r.company}"`);
      const tid = lk.type.get((r.taskTypeCode ?? '').toLowerCase()); if (!tid) e.push(`Không tìm thấy loại công việc "${r.taskTypeCode}"`);
      const pt = (r.periodType ?? '').toUpperCase(); if (!['MONTH', 'QUARTER', 'HALF_YEAR', 'YEAR'].includes(pt)) e.push('Loại kỳ phải là MONTH, QUARTER, HALF_YEAR hoặc YEAR');
      const year = parseInt(r.year, 10); if (!(year >= 2000 && year <= 2100)) e.push('Năm không hợp lệ');
      const index = pt === 'YEAR' ? 1 : parseInt(r.index, 10); const maxI = pt === 'MONTH' ? 12 : pt === 'QUARTER' ? 4 : pt === 'HALF_YEAR' ? 2 : 1; if (!(index >= 1 && index <= maxI)) e.push(`Tháng/Quý không hợp lệ (1–${maxI})`);
      const dl = parseDate(r.deadline ?? ''); if (!dl) e.push('Deadline không hợp lệ (dd/mm/yyyy)');
      const prio = r.priority ? PRIO_MAP[norm(r.priority)] : undefined; if (r.priority && !prio) e.push(`Ưu tiên không hợp lệ: ${r.priority}`);
      const ids: Record<string, string | undefined> = {};
      for (const [k, f] of [['assigneeEmail', 'assigneeId'], ['reviewerEmail', 'reviewerId']] as const) if (r[k]) { ids[f] = lk.user.get(r[k].toLowerCase()); if (!ids[f]) e.push(`Không tìm thấy nhân viên ${r[k]}`); }
      const key = `${cid}|${tid}|${pt}|${year}|${index}`; if (cid && tid && seen.has(key)) e.push('Dòng trùng (cùng DN + loại việc + kỳ) trong file'); seen.add(key);
      return { errors: e, dto: { companyId: cid, taskTypeId: tid, periodType: pt, year, index, deadline: dl, title: r.title || undefined, priority: prio, ...ids } };
    }
    if (entity === 'obligations') {
      const cid = company(r.company ?? ''); if (!cid) e.push(`Không tìm thấy doanh nghiệp "${r.company}"`);
      const kn = norm(r.kind); const kind = OBLIGATION_KINDS.find((k) => norm(k.key) === kn || norm(k.label) === kn)?.key; if (!kind) e.push(`Loại nghĩa vụ không hợp lệ: ${r.kind}`);
      if (!r.name || r.name.length < 2) e.push('Thiếu tên nghĩa vụ');
      const fn = norm(r.frequency).replace(/ /g, '_'); const FM: Record<string, string> = { thang: 'MONTHLY', 'hang_thang': 'MONTHLY', quy: 'QUARTERLY', 'hang_quy': 'QUARTERLY', '6_thang': 'HALF_YEARLY', nam: 'YEARLY', 'hang_nam': 'YEARLY' };
      const freq = (OBLIGATION_FREQUENCIES as readonly string[]).find((f) => norm(f).replace(/ /g, '_') === fn) ?? FM[fn] ?? Object.entries(OBLIGATION_FREQUENCY_LABEL).find(([, l]) => norm(l).replace(/ /g, '_') === fn)?.[0]; if (!freq) e.push(`Tần suất không hợp lệ: ${r.frequency}`);
      const monthsAfterPeriodEnd = /^\d+$/.test(r.monthsAfterPeriodEnd ?? '') ? parseInt(r.monthsAfterPeriodEnd, 10) : NaN; const day = /^\d+$/.test(r.day ?? '') ? parseInt(r.day, 10) : NaN;
      if (Number.isNaN(monthsAfterPeriodEnd) || Number.isNaN(day)) e.push('Số tháng sau kỳ và ngày đến hạn phải là số nguyên');
      else { const ve = validateDueRule({ monthsAfterPeriodEnd, day }); if (ve) e.push(ve); }
      const from = parseDate(r.effectiveFrom ?? ''); if (!from) e.push('Hiệu lực từ không hợp lệ (dd/mm/yyyy)');
      const to = r.effectiveTo ? parseDate(r.effectiveTo) : null; if (r.effectiveTo && !to) e.push('Hiệu lực đến không hợp lệ (dd/mm/yyyy)'); if (from && to && to < from) e.push('Hiệu lực đến phải sau hiệu lực từ');
      let taskTypeId: string | undefined; if (r.taskTypeCode) { taskTypeId = lk.type.get(r.taskTypeCode.toLowerCase()); if (!taskTypeId) e.push(`Không tìm thấy loại công việc "${r.taskTypeCode}"`); }
      const key = `${cid}|${kind}|${norm(r.name)}|${from}`; if (cid && kind && seen.has(key)) return { errors: [...e, 'Dòng trùng (cùng DN + loại + tên + hiệu lực từ) trong file'] }; seen.add(key);
      if (!e.length && cid && kind && from && (await this.prisma.taxObligation.count({ where: { organizationId: u.orgId, companyId: cid, kind, name: { equals: r.name.trim(), mode: 'insensitive' }, effectiveFrom: toDate(from), deletedAt: null } }))) return { errors: [], skip: 'Nghĩa vụ đã có – bỏ qua' };
      return { errors: e, dto: { companyId: cid, kind, name: r.name, frequency: freq, dueRule: { monthsAfterPeriodEnd, day }, effectiveFrom: from, effectiveTo: to ?? undefined, legalBasis: r.legalBasis || undefined, taskTypeId, notes: r.notes || undefined } };
    }
    if (entity === 'employees') {
      const email = (r.email ?? '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) e.push('Email không đúng định dạng');
      if (!r.fullName || r.fullName.length < 2) e.push('Họ tên quá ngắn');
      const roleId = lk.role.get(norm(r.role)); if (!roleId) e.push(`Không tìm thấy vai trò "${r.role}"`);
      if (r.phone && !/^[0-9 +().-]{6,30}$/.test(r.phone)) e.push('Số điện thoại không hợp lệ');
      const sd = r.startDate ? parseDate(r.startDate) : undefined; if (r.startDate && !sd) e.push('Ngày vào làm không hợp lệ (dd/mm/yyyy)');
      if (email && seen.has(email)) return { errors: [...e, 'Email bị trùng trong file'] }; seen.add(email);
      if (email && lk.anyEmail.has(email)) return { errors: [], skip: 'Email đã có tài khoản – bỏ qua' };
      return { errors: e, dto: { email, fullName: r.fullName, roleId, phone: r.phone || undefined, department: r.department || undefined, position: r.position || undefined, startDate: sd || undefined } };
    }
    if (entity === 'contacts') {
      const cid = company(r.company ?? ''); if (!cid) e.push(`Không tìm thấy doanh nghiệp "${r.company}"`);
      if (!r.fullName || r.fullName.length < 2) e.push('Họ tên người liên hệ quá ngắn');
      if (r.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email)) e.push('Email không hợp lệ');
      if (r.phone && !/^[0-9 +().-]{6,40}$/.test(r.phone)) e.push('Số điện thoại không hợp lệ');
      const ip = norm(r.isPrimary ?? ''); const isPrimary = ['co', 'x', 'true', '1', 'yes', 'chinh'].includes(ip); if (ip && !isPrimary && !['khong', 'false', '0', 'no'].includes(ip)) e.push('Liên hệ chính phải là Có hoặc Không');
      const key = `${cid}|${norm(r.fullName)}|${(r.email ?? '').toLowerCase()}`; if (cid && seen.has(key)) return { errors: [...e, 'Dòng trùng trong file'] }; seen.add(key);
      if (!e.length && cid) { const have = await this.ws.contacts(u, cid); if (have.some((x) => x.fullName.toLowerCase() === r.fullName.toLowerCase() && (x.email ?? '') === (r.email?.toLowerCase() ?? ''))) return { errors: [], skip: 'Người liên hệ đã có – bỏ qua' }; }
      return { errors: e, dto: { companyId: cid, fullName: r.fullName, position: r.position || undefined, email: r.email ? r.email.toLowerCase() : undefined, phone: r.phone || undefined, isPrimary, notes: r.notes || undefined } };
    }
    if (!r.title || r.title.length < 2) e.push('Thiếu tiêu đề');
    const due = parseDate(r.dueDate ?? ''); if (!due) e.push('Ngày đến hạn không hợp lệ (dd/mm/yyyy)');
    const kind = r.kind ? r.kind.toUpperCase() : 'CUSTOM'; if (!['STATUTORY', 'CUSTOM'].includes(kind)) e.push('Loại phải là STATUTORY hoặc CUSTOM');
    let companyId: string | undefined; if (r.company) { companyId = company(r.company); if (!companyId) e.push(`Không tìm thấy doanh nghiệp "${r.company}"`); }
    const legalBasis = r.legalBasis?.trim() || undefined; const legalSourceUrl = r.legalSourceUrl?.trim() || undefined;
    if (kind === 'STATUTORY' && !legalBasis) e.push('Mốc luật định (STATUTORY) phải có Căn cứ pháp lý');
    if (legalSourceUrl && !/^https?:\/\/\S+$/i.test(legalSourceUrl)) e.push('Liên kết nguồn phải bắt đầu bằng http:// hoặc https://');
    return { errors: e, dto: { title: r.title, dueDate: due, kind, companyId, description: r.description || undefined, legalBasis, legalSourceUrl } };
  }

  async validate(u: AuthUser, id: string, mode: 'skip' | 'update' = 'skip', createTags = false) {
    const job = await this.load(u, id); const entity = job.entity as Entity;
    const rows = await this.rowsOf(job as any); const lk = await this.lookups(u); lk.autoTags = createTags; const seen = new Set<string>();
    const errors: { row: number; message: string }[] = []; let valid = 0; let skipped = 0; let updates = 0; const preview: any[] = [];
    for (let i = 0; i < rows.length; i++) {
      const r = await this.check(u, entity, rows[i], lk, seen, mode);
      if (r.skip) { skipped++; if (preview.length < 20) preview.push({ row: i + 2, status: 'SKIP', note: r.skip, data: rows[i] }); continue; }
      if (r.errors.length) { if (errors.length < 500) errors.push({ row: i + 2, message: r.errors.join('; ') }); if (preview.length < 20) preview.push({ row: i + 2, status: 'ERROR', note: r.errors.join('; '), data: rows[i] }); continue; }
      valid++; if (r.existingId) updates++; if (preview.length < 20) preview.push({ row: i + 2, status: r.existingId ? 'UPDATE' : 'OK', data: rows[i] });
    }
    const errorRows = rows.length - valid - skipped;
    const summary = { total: rows.length, valid, skipped, updates, mode, errorRows, errors, preview };
    await this.prisma.importJob.update({ where: { id }, data: { status: 'VALIDATED', summary: summary as any } });
    return { id, status: 'VALIDATED', ...summary };
  }

  async confirm(u: AuthUser, id: string, skipErrors: boolean, mode: 'skip' | 'update' = 'skip', createTags = false) {
    const job = await this.load(u, id); const entity = job.entity as Entity;
    if (job.status === 'IMPORTED') throw new BadRequestException('Phiên import này đã được thực hiện.');
    if (job.status !== 'VALIDATED') throw new BadRequestException('Hãy kiểm tra dữ liệu trước khi import.');
    const claim = await this.prisma.importJob.updateMany({ where: { id, status: 'VALIDATED' }, data: { status: 'IMPORTED' } }); // chặn bấm 2 lần / chạy đồng thời
    if (!claim.count) throw new BadRequestException('Phiên import đang/đã được thực hiện.');
    const sm = job.summary as any;
    if (sm?.errorRows > 0 && !skipErrors) { await this.prisma.importJob.update({ where: { id }, data: { status: 'VALIDATED' } }); throw new BadRequestException(`Còn ${sm.errorRows} dòng lỗi. Hãy sửa file hoặc chọn bỏ qua dòng lỗi.`); }
    const rows = await this.rowsOf(job as any); const lk = await this.lookups(u); lk.autoTags = createTags; const seen = new Set<string>();
    const credentials: { row: number; email: string; fullName: string; temporaryPassword: string }[] = []; const res = { created: 0, updated: 0, skipped: 0, failed: [] as { row: number; message: string }[] };
    for (let i = 0; i < rows.length; i++) {
      const r = await this.check(u, entity, rows[i], lk, seen, mode);
      if (r.skip) { res.skipped++; continue; }
      if (r.errors.length) { res.failed.push({ row: i + 2, message: r.errors.join('; ') }); continue; }
      try {
        if (entity === 'companies') {
          const { contact, newTags, ...dto } = r.dto;
          for (const n of (newTags ?? []) as string[]) { // tag mới (chỉ khi người dùng chọn tự tạo)
            let id = lk.tag.get(n.toLowerCase());
            if (!id) { const t = await this.prisma.tag.upsert({ where: { organizationId_name: { organizationId: u.orgId, name: n } }, create: { organizationId: u.orgId, name: n }, update: {} }); id = t.id; lk.tag.set(n.toLowerCase(), id); }
            dto.tagIds = [...(dto.tagIds ?? []), id];
          }
          let cid: string = r.existingId as string;
          if (cid) { await this.companies.updateFromImport(u, cid, dto); res.updated++; }
          else { const c = await this.companies.create(u, dto); cid = c.id as string; lk.company.set(r.dto.taxCode.replace(/-/g, ''), c.id); res.created++; }
          if (contact) { const have = await this.ws.contacts(u, cid); if (!have.some((x) => x.fullName.toLowerCase() === contact.fullName.toLowerCase() && (x.email ?? '') === (contact.email?.toLowerCase() ?? ''))) await this.ws.addContact(u, cid, contact); }
          continue;
        }
        else if (entity === 'obligations') {
          const { companyId, ...d } = r.dto; await this.obligations.create(u, companyId, d);
        } else if (entity === 'employees') {
          const c: any = await this.users.create(u, r.dto);
          if (c.temporaryPassword) credentials.push({ row: i + 2, email: c.email, fullName: c.fullName, temporaryPassword: c.temporaryPassword });
        } else if (entity === 'contacts') {
          const { companyId, ...d } = r.dto; await this.ws.addContact(u, companyId, d);
        }
        else if (entity === 'tasks') {
          const d = r.dto; const p = await this.periods.ensure(u.orgId, computePeriod(d.periodType, d.year, d.index));
          await this.tasks.create(u, { companyId: d.companyId, taskTypeId: d.taskTypeId, periodId: p.id, deadline: d.deadline, title: d.title, priority: d.priority, assigneeId: d.assigneeId, reviewerId: d.reviewerId } as any);
        } else {
          const d = r.dto; await this.prisma.deadline.create({ data: { organizationId: u.orgId, title: d.title, dueDate: toDate(d.dueDate), kind: d.kind, companyId: d.companyId ?? null, description: d.description, legalBasis: d.legalBasis ?? null, legalSourceUrl: d.legalSourceUrl ?? null, createdById: u.id } });
        }
        res.created++;
      } catch (e: any) { res.failed.push({ row: i + 2, message: e?.response?.message ? [].concat(e.response.message).join('; ') : e?.code === 'P2002' ? 'Dữ liệu đã tồn tại' : 'Lỗi không xác định' }); }
    }
    await this.prisma.importJob.update({ where: { id }, data: { status: 'IMPORTED', summary: { ...sm, result: res } as any } });
    await this.audit.record(u, { action: 'import.confirm', entityType: 'import', entityId: id, summary: `Import ${SPECS[entity].title} từ "${job.fileName}": tạo ${res.created}, cập nhật ${res.updated}, bỏ qua ${res.skipped}, lỗi ${res.failed.length}`, after: { created: res.created, updated: res.updated, mode, skipped: res.skipped, failed: res.failed.length } });
    // Mật khẩu tạm CHỈ trả về một lần trong phản hồi này – không lưu vào phiên import, nhật ký hay CSDL (ngoài băm).
    return { id, status: 'IMPORTED', ...res, failed: res.failed.slice(0, 500), ...(credentials.length ? { credentials } : {}) };
  }

  /** File Excel liệt kê các dòng lỗi (từ lần kiểm tra và kết quả import) để người dùng sửa và nhập lại. */
  async errorReport(u: AuthUser, id: string) {
    const j = await this.load(u, id); const sm = (j.summary ?? {}) as any;
    const rows = [...(sm.errors ?? []), ...(sm.result?.failed ?? [])].map((e: any) => ({ row: e.row, message: e.message }));
    if (!rows.length) throw new BadRequestException('Phiên import này không có dòng lỗi.');
    return toXlsx('Dòng lỗi', [{ header: 'Dòng trong file', key: 'row', width: 16 }, { header: 'Lý do lỗi', key: 'message', width: 90 }], rows);
  }

  async get(u: AuthUser, id: string) { const j = await this.load(u, id); return { id: j.id, entity: j.entity, status: j.status, fileName: j.fileName, headers: j.headers, mapping: j.mapping, summary: j.summary, createdAt: j.createdAt }; }
  async list(u: AuthUser) { return this.prisma.importJob.findMany({ where: { organizationId: u.orgId, createdById: u.id }, orderBy: { createdAt: 'desc' }, take: 30, select: { id: true, entity: true, status: true, fileName: true, createdAt: true } }); }
}

@ApiTags('imports') @ApiBearerAuth() @Controller('imports')
export class ImportsController {
  constructor(private svc: ImportsService) {}
  @Get() list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }
  @Get('template/:entity') async template(@CurrentUser() u: AuthUser, @Param('entity') entity: string, @Res() res: Response) {
    const buf = await this.svc.template(u, entity);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', `attachment; filename="mau-import-${entity}.xlsx"`); res.send(buf);
  }
  @Post() @ApiConsumes('multipart/form-data') @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1 }, defParamCharset: 'utf8' } as any))
  upload(@CurrentUser() u: AuthUser, @UploadedFile() file: Express.Multer.File, @Body() b: UploadBody) { return this.svc.upload(u, file, b.entity); }
  @Get(':id') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u, id); }
  @Put(':id/mapping') mapping(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: MappingBody) { return this.svc.setMapping(u, id, b.mapping); }
  @Post(':id/validate') validate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('mode') mode?: string, @Query('createTags') createTags?: string) { return this.svc.validate(u, id, mode === 'update' ? 'update' : 'skip', createTags === 'true'); }
  @Get(':id/errors') async errors(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const buf = await this.svc.errorReport(u, id);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'); res.setHeader('Content-Disposition', 'attachment; filename="dong-loi-import.xlsx"'); res.send(buf);
  }
  @Post(':id/confirm') confirm(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('skipErrors') skip?: string, @Query('mode') mode?: string, @Query('createTags') createTags?: string) { return this.svc.confirm(u, id, skip === 'true', mode === 'update' ? 'update' : 'skip', createTags === 'true'); }
}

@Module({ imports: [CompaniesModule, TasksModule, TaxPeriodsModule, ObligationsModule, UsersModule], controllers: [ImportsController], providers: [ImportsService] })
export class ImportsModule {}
void IsIn;
