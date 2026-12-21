import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Injectable, Logger, Module, NotFoundException, OnModuleInit, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsIn, IsInt, IsObject, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as ExcelJS from 'exceljs';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { BillingService } from '../../common/billing.service';
import { AccessService } from '../../common/access.service';
import { SettingsService } from '../../common/settings.service';
import { AuthUser } from '../../common/auth.types';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { StorageService } from '../../storage/storage.service';
import { QueueService } from '../../queue/queue.service';
import { PageQuery, pageOf, paging } from '../../common/pagination';
import { toolsConfig, safeRelPath } from '../tools/tools.module';
import { sniffProblem } from '../tools/file-sniff';
import { Extraction, MST_RE, extractInvoiceXml } from './invoice-xml';
import { extractInvoiceText } from './invoice-text';

export const AI_KINDS = ['OCR', 'INVOICE_EXTRACT'] as const;
const IMG = ['.png', '.jpg', '.jpeg', '.tif', '.tiff', '.bmp', '.webp'];
const TEXTY = ['.txt', '.csv', '.xlsx'];
const MAX_TEXT = 2_000_000;
const num = (v: string | undefined, d: number) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };

/** Nhà cung cấp: ba nhà cung cấp chạy NỘI BỘ (dữ liệu không rời máy chủ); nhà cung cấp ngoài chỉ là chỗ nối, chưa kết nối. */
export const PROVIDERS = [
  { key: 'xml-invoice', title: 'Đọc hóa đơn điện tử XML (TT78)', local: true, kinds: ['INVOICE_EXTRACT'], exts: ['.xml'], note: 'Đọc trực tiếp dữ liệu XML, kiểm tra số học. Không kiểm tra chữ ký số.' },
  { key: 'text-file', title: 'Đọc văn bản từ TXT/CSV/Excel', local: true, kinds: ['OCR', 'INVOICE_EXTRACT'], exts: TEXTY, note: 'Lấy nguyên văn nội dung, không suy diễn.' },
  { key: 'worker-ocr', title: 'Lấy chữ từ PDF/ảnh (dịch vụ công cụ nội bộ)', local: true, kinds: ['OCR', 'INVOICE_EXTRACT'], exts: ['.pdf', ...IMG], note: 'PDF có lớp chữ lấy trực tiếp; bản quét/ảnh nhận dạng bằng RapidOCR nếu đã cài trên máy chủ.' },
] as const;
export const EXTERNAL_PROVIDERS = [
  { key: 'external-ocr', title: 'OCR đám mây bên thứ ba', status: 'BLOCKED', reason: 'Chưa có khóa API, hợp đồng xử lý dữ liệu cá nhân và cấu hình theo tổ chức. Hệ thống không giả lập kết nối này.' },
  { key: 'external-llm', title: 'Mô hình ngôn ngữ bên thứ ba', status: 'BLOCKED', reason: 'Chưa có khóa API và cơ sở pháp lý gửi dữ liệu khách hàng ra ngoài. Hệ thống không giả lập kết nối này.' },
] as const;

class CreateJobDto {
  @IsIn(AI_KINDS as unknown as string[]) kind: (typeof AI_KINDS)[number];
  @IsOptional() @IsString() @MaxLength(40) provider?: string;
  @IsOptional() @IsInt() @Min(1) version?: number;
  @IsOptional() @IsBoolean() force?: boolean;
}
class ReviewDto {
  @IsIn(['approve', 'edit', 'reject']) action: 'approve' | 'edit' | 'reject';
  @IsOptional() @IsObject() data?: Record<string, any>;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}
class JobQuery extends PageQuery {
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() kind?: string;
  @IsOptional() @IsString() documentId?: string;
  @IsOptional() @IsString() reviewStatus?: string;
}

const cleanName = (s: string) => s.replace(/[\u0000-\u001f]/g, '').slice(0, 200);

/** Dữ liệu người sửa tay phải đúng khuôn hóa đơn (không nhận khóa lạ, MST/ngày/số tiền hợp lệ). */
export function validateInvoiceEdit(d: any): string | null {
  const top = ['format', 'invoiceForm', 'series', 'number', 'issueDate', 'currency', 'exchangeRate', 'seller', 'buyer', 'items', 'totals', 'signaturePresent'];
  if (!d || typeof d !== 'object' || Array.isArray(d)) return 'Dữ liệu phải là một đối tượng.';
  for (const k of Object.keys(d)) if (!top.includes(k)) return `Trường lạ: ${k}`;
  const s = (v: any, n: string, max = 300) => (v === null || v === undefined || (typeof v === 'string' && v.length <= max) ? null : `${n} không hợp lệ.`);
  const nn = (v: any, n: string) => (v === null || v === undefined || (typeof v === 'number' && Number.isFinite(v)) ? null : `${n} phải là số.`);
  for (const k of ['invoiceForm', 'series', 'number', 'currency', 'format']) { const e = s(d[k], k, 40); if (e) return e; }
  if (d.issueDate !== null && d.issueDate !== undefined) { if (typeof d.issueDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d.issueDate) || new Date(`${d.issueDate}T00:00:00Z`).toISOString().slice(0, 10) !== d.issueDate) return 'Ngày lập phải dạng YYYY-MM-DD hợp lệ.'; }
  for (const side of ['seller', 'buyer']) {
    const p = d[side]; if (p === undefined) continue; if (!p || typeof p !== 'object') return `${side} không hợp lệ.`;
    for (const k of Object.keys(p)) if (!['name', 'taxCode', 'address'].includes(k)) return `Trường lạ: ${side}.${k}`;
    for (const k of ['name', 'taxCode', 'address']) { const e = s(p[k], `${side}.${k}`); if (e) return e; }
    if (p.taxCode && !MST_RE.test(p.taxCode)) return `MST ${side === 'seller' ? 'người bán' : 'người mua'} phải gồm 10 hoặc 13 số.`;
  }
  if (d.totals !== undefined) {
    if (!d.totals || typeof d.totals !== 'object') return 'totals không hợp lệ.';
    for (const k of Object.keys(d.totals)) if (!['beforeTax', 'tax', 'total', 'inWords'].includes(k)) return `Trường lạ: totals.${k}`;
    for (const k of ['beforeTax', 'tax', 'total']) { const e = nn(d.totals[k], `totals.${k}`); if (e) return e; }
  }
  if (d.items !== undefined) {
    if (!Array.isArray(d.items) || d.items.length > 500) return 'Danh sách dòng hàng tối đa 500 dòng.';
    for (const [i, it] of d.items.entries()) { if (!it || typeof it !== 'object') return `Dòng ${i + 1} không hợp lệ.`; for (const k of ['qty', 'unitPrice', 'amount']) { const e = nn(it[k], `Dòng ${i + 1}.${k}`); if (e) return e; } }
  }
  return null;
}

@Injectable()
export class AiService implements OnModuleInit {
  private log = new Logger('AI');
  private cfg = toolsConfig();
  private queueTimeoutMin = num(process.env.AI_QUEUE_TIMEOUT_MIN, 10);
  private maxActive = num(process.env.AI_MAX_ACTIVE_PER_ORG, 3);
  constructor(private prisma: PrismaService, private audit: AuditService, private access: AccessService, private settings: SettingsService, private storage: StorageService, private queue: QueueService, private billing: BillingService) {}

  onModuleInit() {
    this.queue.register('ai-reconcile', () => this.reconcileAll());
    this.queue.schedule('ai-reconcile', '* * * * *');
  }
  private jobDir(id: string) { return path.join(this.cfg.dir, 'jobs', id); }

  async getSettings(orgId: string) { return this.settings.get(orgId, 'ai'); }
  providers() { return { local: PROVIDERS, external: EXTERNAL_PROVIDERS }; }
  async usage(u: AuthUser) {
    const st = await this.getSettings(u.orgId);
    const from = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
    const used = await this.prisma.aiJob.count({ where: { organizationId: u.orgId, createdAt: { gte: from } } });
    return { enabled: st.enabled, monthlyJobLimit: st.monthlyJobLimit, usedThisMonth: used, remaining: Math.max(0, st.monthlyJobLimit - used), maxFileMb: st.maxFileMb };
  }

  private pickProvider(kind: string, ext: string, wanted?: string) {
    if (wanted && EXTERNAL_PROVIDERS.some((p) => p.key === wanted)) throw new ConflictException('Nhà cung cấp bên ngoài chưa được kết nối (BLOCKED). Hãy dùng nhà cung cấp nội bộ.');
    const ok = PROVIDERS.filter((p) => (p.kinds as readonly string[]).includes(kind) && (p.exts as readonly string[]).includes(ext));
    if (wanted) { const p = ok.find((x) => x.key === wanted); if (!p) throw new BadRequestException('Nhà cung cấp này không xử lý được loại tệp/tác vụ đã chọn.'); return p.key; }
    if (!ok.length) {
      if (kind === 'INVOICE_EXTRACT' && ['.xlsx', '.xls'].includes(ext)) throw new BadRequestException('Bảng kê Excel hãy dùng công cụ "Bảng kê hóa đơn GTGT" ở mục Công cụ.');
      throw new BadRequestException(`Chưa hỗ trợ loại tệp "${ext || '(không đuôi)'}" cho tác vụ này.`);
    }
    return ok[0].key;
  }

  /** Tạo lượt chạy cho một phiên bản tài liệu. */
  async create(u: AuthUser, documentId: string, dto: CreateJobDto, retryOfId?: string) {
    const doc = await this.access.requireDocument(u, documentId);
    const st = await this.getSettings(u.orgId);
    if (!st.enabled) throw new ForbiddenException('Tính năng AI/OCR đang tắt cho tổ chức này. Quản trị viên bật tại Cài đặt → AI/OCR.');
    const ver = await this.prisma.documentVersion.findFirst({ where: { organizationId: u.orgId, documentId, version: dto.version ?? doc.currentVersion } });
    if (!ver) throw new NotFoundException('Không tìm thấy phiên bản tài liệu.');
    const ext = path.extname(ver.fileName).toLowerCase();
    const provider = this.pickProvider(dto.kind, ext, dto.provider);
    if (ver.size > st.maxFileMb * 1024 * 1024) throw new BadRequestException(`Tệp lớn hơn giới hạn ${st.maxFileMb} MB của tính năng AI/OCR.`);
    await this.billing.assertCanAdd(u.orgId, 'aiJobs');
    const us = await this.usage(u);
    if (us.remaining <= 0) throw new ForbiddenException(`Đã dùng hết hạn mức ${us.monthlyJobLimit} lượt AI/OCR của tháng này.`);
    if (provider === 'worker-ocr') {
      const active = await this.prisma.aiJob.count({ where: { organizationId: u.orgId, provider, status: { in: ['QUEUED', 'RUNNING'] }, deletedAt: null } });
      if (active >= this.maxActive) throw new BadRequestException(`Đang có ${active} tác vụ nhận dạng chạy. Hãy đợi chúng xong.`);
    }
    let buf: Buffer;
    try { buf = await this.storage.get(ver.storageKey); } catch { throw new NotFoundException('File không còn trong kho lưu trữ.'); }
    const sha = createHash('sha256').update(buf).digest('hex');
    if (sha !== ver.sha256) throw new ConflictException('Mã băm tệp trong kho không khớp bản ghi (tệp có thể đã bị thay đổi). Không xử lý.');
    if (!dto.force) {
      const prev = await this.prisma.aiJob.findFirst({ where: { organizationId: u.orgId, documentId, inputSha256: sha, kind: dto.kind, provider, status: { in: ['DONE', 'QUEUED', 'RUNNING'] }, deletedAt: null }, orderBy: { createdAt: 'desc' } });
      if (prev) return { ...(await this.view(u, prev.id)), reused: true };
    }
    const sniff = sniffProblem(buf.subarray(0, 4096), ext);
    if (sniff) throw new BadRequestException(`Tệp bị từ chối: ${sniff}.`);
    const id = randomUUID();
    await this.prisma.aiJob.create({ data: { id, organizationId: u.orgId, kind: dto.kind, provider, documentId, documentVersion: ver.version, companyId: doc.companyId, periodId: doc.periodId, taskId: doc.taskId, inputName: cleanName(ver.fileName), inputBytes: ver.size, inputSha256: sha, createdById: u.id, retryOfId: retryOfId ?? null, attempts: retryOfId ? ((await this.prisma.aiJob.findUnique({ where: { id: retryOfId }, select: { attempts: true } }))?.attempts ?? 0) + 1 : 1 } });
    await this.audit.record(u, { action: 'ai.job_create', entityType: 'ai_job', entityId: id, companyId: doc.companyId ?? undefined, summary: `Chạy ${dto.kind === 'OCR' ? 'lấy chữ' : 'trích hóa đơn'} (${provider}) cho tài liệu "${doc.name}"` });
    if (provider === 'worker-ocr') {
      const rel = safeRelPath(`file${ext}`)!;
      const jd = this.jobDir(id);
      try {
        fs.mkdirSync(path.join(jd, 'in'), { recursive: true });
        fs.writeFileSync(path.join(jd, 'in', rel), buf);
        fs.writeFileSync(path.join(jd, 'request.tmp'), JSON.stringify({ mode: 'ocr', options: {}, createdAt: Date.now() }));
        fs.renameSync(path.join(jd, 'request.tmp'), path.join(jd, 'request.json'));
      } catch (e: any) { fs.rmSync(jd, { recursive: true, force: true }); await this.fail(id, `Không gửi được tác vụ cho dịch vụ nhận dạng: ${String(e.message ?? e).slice(0, 150)}`); }
    } else {
      await this.runInline(id, provider, dto.kind, ext, buf, ver.fileName);
    }
    return this.view(u, id);
  }

  private async fail(id: string, error: string) {
    await this.prisma.aiJob.updateMany({ where: { id, status: { in: ['QUEUED', 'RUNNING'] } }, data: { status: 'FAILED', error: error.slice(0, 500), finishedAt: new Date() } });
  }

  /** Nhà cung cấp chạy ngay trong tiến trình API (nhanh, không ra ngoài). */
  private async runInline(id: string, provider: string, kind: string, ext: string, buf: Buffer, fileName: string) {
    const job = await this.prisma.aiJob.findUniqueOrThrow({ where: { id } });
    await this.prisma.aiJob.updateMany({ where: { id, status: 'QUEUED' }, data: { status: 'RUNNING', startedAt: new Date() } });
    try {
      if (provider === 'xml-invoice') {
        const ex = extractInvoiceXml(buf);
        await this.complete(job, { engine: 'fast-xml-parser', pages: [{ n: 1, source: 'text-layer', confidence: 1, text: buf.toString('utf8').slice(0, MAX_TEXT) }], avgConfidence: 1, warnings: [] }, ex, false);
      } else {
        let text = '';
        if (ext === '.xlsx') {
          const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf as any);
          const parts: string[] = [];
          wb.eachSheet((ws) => { parts.push(`# ${ws.name}`); let n = 0; ws.eachRow((row) => { if (n++ > 5000) return; parts.push((row.values as any[]).slice(1).map((c) => (c && typeof c === 'object' ? (c.text ?? c.result ?? '') : c ?? '')).join('\t')); }); });
          text = parts.join('\n');
        } else text = buf.toString('utf8').replace(/^\uFEFF/, '');
        await this.complete(job, { engine: ext === '.xlsx' ? 'exceljs' : 'utf8', pages: [{ n: 1, source: 'text-layer', confidence: 1, text }], avgConfidence: 1, warnings: [] }, null, kind === 'INVOICE_EXTRACT');
      }
    } catch (e: any) { await this.fail(id, `${String(e.message ?? e)}`); }
  }

  /** Ghi kết quả (một giao dịch, chỉ khi job còn đang chờ/chạy → chống ghi trùng khi nhiều tiến trình cùng đối chiếu). */
  private async complete(job: { id: string; organizationId: string; kind: string; documentId: string | null }, r: { engine: string; pages: { n: number; source: string; confidence: number | null; text: string }[]; avgConfidence: number | null; warnings: string[] }, ex: Extraction | null, heuristic: boolean) {
    let text = r.pages.map((p) => p.text).join('\f');
    const warnings = [...r.warnings];
    if (text.length > MAX_TEXT) { text = text.slice(0, MAX_TEXT); warnings.push('Văn bản quá dài, đã cắt ở 2 triệu ký tự.'); }
    if (heuristic) ex = extractInvoiceText(text, r.avgConfidence);
    await this.prisma.$transaction(async (tx) => {
      const upd = await tx.aiJob.updateMany({ where: { id: job.id, status: { in: ['QUEUED', 'RUNNING'] } }, data: { status: 'DONE', finishedAt: new Date(), engineVersion: r.engine, error: null } });
      if (!upd.count) return;
      await tx.ocrResult.create({ data: { organizationId: job.organizationId, jobId: job.id, documentId: job.documentId, engine: r.engine, pageCount: r.pages.length, avgConfidence: r.avgConfidence, text, textSha256: createHash('sha256').update(text).digest('hex'), pages: r.pages.map((p) => ({ n: p.n, source: p.source, confidence: p.confidence, chars: p.text.length })) as any } });
      if (job.kind === 'INVOICE_EXTRACT' && ex) await tx.aiResult.create({ data: { organizationId: job.organizationId, jobId: job.id, kind: 'INVOICE', data: ex.data as any, confidence: ex.confidence, fieldsToCheck: ex.fieldsToCheck as any, warnings: [...warnings, ...ex.warnings] as any } });
    });
  }

  // ───────────── đối chiếu job chạy ở dịch vụ công cụ ─────────────
  async reconcile(id: string) {
    const job = await this.prisma.aiJob.findFirst({ where: { id, provider: 'worker-ocr', status: { in: ['QUEUED', 'RUNNING'] } } });
    if (!job) return;
    const jd = this.jobDir(id);
    let st: any = null;
    try { st = JSON.parse(fs.readFileSync(path.join(jd, 'status.json'), 'utf8')); } catch { st = null; }
    const ageMin = (Date.now() - job.createdAt.getTime()) / 60000;
    if (!st) { if (ageMin > this.queueTimeoutMin) { await this.fail(id, 'Dịch vụ nhận dạng chữ không phản hồi (chưa chạy?). Hãy kiểm tra dịch vụ công cụ rồi chạy lại.'); fs.rmSync(jd, { recursive: true, force: true }); } return; }
    if (st.state === 'running') {
      await this.prisma.aiJob.updateMany({ where: { id, status: 'QUEUED' }, data: { status: 'RUNNING', startedAt: new Date() } });
      if (ageMin > 60) { await this.fail(id, 'Quá thời gian xử lý (60 phút).'); fs.writeFileSync(path.join(jd, 'cancel'), ''); }
      return;
    }
    if (st.state === 'done') {
      let out: any = null;
      try { out = JSON.parse(fs.readFileSync(path.join(jd, 'out', 'ocr.json'), 'utf8')); } catch { out = null; }
      if (!out || !Array.isArray(out.pages)) { await this.fail(id, 'Dịch vụ nhận dạng không trả kết quả hợp lệ.'); return; }
      await this.complete(job, { engine: String(out.engine ?? 'worker'), pages: out.pages.map((p: any) => ({ n: Number(p.n) || 1, source: String(p.source ?? 'none'), confidence: typeof p.confidence === 'number' ? p.confidence : null, text: String(p.text ?? '') })), avgConfidence: typeof out.avgConfidence === 'number' ? out.avgConfidence : null, warnings: (out.warnings ?? []).map(String).slice(0, 20) }, null, job.kind === 'INVOICE_EXTRACT');
      fs.rmSync(jd, { recursive: true, force: true });
      return;
    }
    if (st.state === 'cancelled') await this.prisma.aiJob.updateMany({ where: { id, status: { in: ['QUEUED', 'RUNNING'] } }, data: { status: 'CANCELLED', finishedAt: new Date() } });
    else await this.fail(id, String(st.error ?? 'Dịch vụ nhận dạng báo lỗi.'));
    fs.rmSync(jd, { recursive: true, force: true });
  }
  async reconcileAll() {
    const pend = await this.prisma.aiJob.findMany({ where: { provider: 'worker-ocr', status: { in: ['QUEUED', 'RUNNING'] }, deletedAt: null }, select: { id: true }, take: 200 });
    for (const j of pend) { try { await this.reconcile(j.id); } catch (e: any) { this.log.warn(`reconcile ${j.id}: ${e.message}`); } }
    return { checked: pend.length };
  }

  // ───────────── đọc ─────────────
  private async scoped(u: AuthUser, id: string) {
    const where = await this.access.documentWhere(u);
    const j = await this.prisma.aiJob.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null, document: { is: where } } });
    if (!j) throw new NotFoundException('Không tìm thấy lượt chạy AI/OCR.');
    return j;
  }
  async view(u: AuthUser, id: string) {
    const j0 = await this.scoped(u, id);
    await this.reconcile(j0.id);
    const j = await this.prisma.aiJob.findUniqueOrThrow({ where: { id }, include: { results: { orderBy: { createdAt: 'asc' } }, ocr: { select: { engine: true, pageCount: true, avgConfidence: true, textSha256: true, pages: true, createdAt: true } }, document: { select: { id: true, name: true, company: { select: { id: true, name: true } } } } } });
    return this.shape(j);
  }
  private shape(j: any) {
    return { id: j.id, kind: j.kind, provider: j.provider, status: j.status, error: j.error, document: j.document ? { id: j.document.id, name: j.document.name, company: j.document.company ?? null } : null, documentVersion: j.documentVersion, inputName: j.inputName, inputBytes: j.inputBytes, inputSha256: j.inputSha256, engineVersion: j.engineVersion, attempts: j.attempts, retryOfId: j.retryOfId, createdAt: j.createdAt, finishedAt: j.finishedAt,
      ocr: j.ocr ?? null, results: (j.results ?? []).map((r: any) => ({ id: r.id, kind: r.kind, data: r.data, confidence: r.confidence, fieldsToCheck: r.fieldsToCheck, warnings: r.warnings, reviewStatus: r.reviewStatus, finalData: r.finalData, reviewedAt: r.reviewedAt, reviewNote: r.reviewNote })) };
  }
  async list(u: AuthUser, q: JobQuery) {
    const dw = await this.access.documentWhere(u); const p = paging(q);
    const and: Prisma.AiJobWhereInput[] = [{ organizationId: u.orgId, deletedAt: null, document: { is: dw } }];
    if (q.status) and.push({ status: { in: q.status.split(',') } });
    if (q.kind) and.push({ kind: q.kind });
    if (q.documentId) and.push({ documentId: q.documentId });
    if (q.reviewStatus) and.push({ results: { some: { reviewStatus: q.reviewStatus } } });
    const where = { AND: and };
    await this.reconcileAll().catch(() => undefined);
    const [rows, total] = await Promise.all([this.prisma.aiJob.findMany({ where, orderBy: { createdAt: 'desc' }, take: p.take, skip: p.skip, include: { results: { select: { id: true, kind: true, confidence: true, reviewStatus: true } }, document: { select: { id: true, name: true, company: { select: { id: true, name: true } } } } } }), this.prisma.aiJob.count({ where })]);
    return pageOf(rows.map((j) => ({ id: j.id, kind: j.kind, provider: j.provider, status: j.status, error: j.error, document: j.document, inputName: j.inputName, attempts: j.attempts, createdAt: j.createdAt, finishedAt: j.finishedAt, results: j.results })), total, p);
  }
  async ocrText(u: AuthUser, documentId: string) {
    await this.access.requireDocument(u, documentId);
    const r = await this.prisma.ocrResult.findFirst({ where: { organizationId: u.orgId, documentId }, orderBy: { createdAt: 'desc' }, include: { job: { select: { id: true, documentVersion: true, provider: true } } } });
    if (!r) throw new NotFoundException('Tài liệu này chưa có văn bản trích xuất.');
    return { jobId: r.jobId, documentVersion: r.job.documentVersion, provider: r.job.provider, engine: r.engine, pageCount: r.pageCount, avgConfidence: r.avgConfidence, pages: r.pages, text: r.text, textSha256: r.textSha256, createdAt: r.createdAt };
  }

  async retry(u: AuthUser, id: string) {
    const j = await this.scoped(u, id);
    if (['QUEUED', 'RUNNING'].includes(j.status)) throw new ConflictException('Lượt chạy này vẫn đang xử lý.');
    if (!j.documentId) throw new BadRequestException('Lượt chạy không còn gắn tài liệu.');
    return this.create(u, j.documentId, { kind: j.kind as any, provider: j.provider, version: j.documentVersion ?? undefined, force: true }, j.id);
  }
  async cancel(u: AuthUser, id: string) {
    const j = await this.scoped(u, id);
    if (!['QUEUED', 'RUNNING'].includes(j.status)) throw new ConflictException('Lượt chạy đã kết thúc.');
    const jd = this.jobDir(id);
    try { fs.writeFileSync(path.join(jd, 'cancel'), ''); } catch { /* chưa có thư mục */ }
    if (!fs.existsSync(path.join(jd, 'status.json'))) fs.rmSync(jd, { recursive: true, force: true });
    await this.prisma.aiJob.updateMany({ where: { id, status: { in: ['QUEUED', 'RUNNING'] } }, data: { status: 'CANCELLED', finishedAt: new Date() } });
    await this.audit.record(u, { action: 'ai.job_cancel', entityType: 'ai_job', entityId: id, companyId: j.companyId ?? undefined, summary: `Dừng lượt chạy AI/OCR "${j.inputName}"` });
    return this.view(u, id);
  }

  /** Người xác nhận kết quả: duyệt nguyên trạng / sửa rồi duyệt / từ chối. Chỉ xử lý một lần; muốn làm lại thì chạy lại lượt mới. */
  async review(u: AuthUser, resultId: string, dto: ReviewDto) {
    const dw = await this.access.documentWhere(u);
    const r = await this.prisma.aiResult.findFirst({ where: { id: resultId, organizationId: u.orgId, job: { is: { deletedAt: null, document: { is: dw } } } }, include: { job: { select: { id: true, companyId: true, inputName: true } } } });
    if (!r) throw new NotFoundException('Không tìm thấy kết quả.');
    if (r.reviewStatus !== 'PENDING') throw new ConflictException('Kết quả này đã được xử lý. Muốn làm lại hãy chạy lượt mới.');
    let status: string; let finalData: any = null;
    if (dto.action === 'reject') { if (!dto.note?.trim()) throw new BadRequestException('Từ chối phải ghi lý do.'); status = 'REJECTED'; }
    else if (dto.action === 'approve') {
      if (dto.data) throw new BadRequestException('Duyệt nguyên trạng thì không kèm dữ liệu; nếu có chỉnh sửa hãy chọn "sửa và duyệt".');
      if (r.kind === 'INVOICE' && (r.fieldsToCheck as any[]).some((f) => /cần đối chiếu/.test(f.reason)) && !dto.note?.trim()) throw new BadRequestException('Kết quả suy đoán từ văn bản: hãy sửa/đối chiếu từng trường rồi chọn "sửa và duyệt", hoặc ghi chú rằng đã đối chiếu với bản gốc.');
      status = 'APPROVED'; finalData = r.data;
    } else {
      if (!dto.data) throw new BadRequestException('Thiếu dữ liệu đã sửa.');
      if (r.kind === 'INVOICE') { const e = validateInvoiceEdit(dto.data); if (e) throw new BadRequestException(e); }
      status = 'EDITED'; finalData = dto.data;
    }
    const upd = await this.prisma.aiResult.updateMany({ where: { id: resultId, reviewStatus: 'PENDING' }, data: { reviewStatus: status, finalData, reviewedById: u.id, reviewedAt: new Date(), reviewNote: dto.note?.trim() || null } });
    if (!upd.count) throw new ConflictException('Kết quả này vừa được người khác xử lý.');
    await this.audit.record(u, { action: `ai.review_${dto.action}`, entityType: 'ai_result', entityId: resultId, companyId: r.job.companyId ?? undefined, summary: `${dto.action === 'reject' ? 'Từ chối' : dto.action === 'edit' ? 'Sửa và duyệt' : 'Duyệt'} kết quả trích xuất "${r.job.inputName}"`, before: dto.action === 'edit' ? (r.data as any) : undefined, after: dto.action === 'edit' ? dto.data : undefined });
    return this.prisma.aiResult.findUniqueOrThrow({ where: { id: resultId } });
  }
}

@ApiTags('ai') @ApiBearerAuth() @Controller()
export class AiController {
  constructor(private s: AiService) {}
  @Get('ai/settings') @RequirePerms('ai:use') settings(@CurrentUser() u: AuthUser) { return this.s.getSettings(u.orgId); }
  @Get('ai/providers') @RequirePerms('ai:use') providers() { return this.s.providers(); }
  @Get('ai/usage') @RequirePerms('ai:use') usage(@CurrentUser() u: AuthUser) { return this.s.usage(u); }
  @Get('ai/jobs') @RequirePerms('ai:use') list(@CurrentUser() u: AuthUser, @Query() q: JobQuery) { return this.s.list(u, q); }
  @Get('ai/jobs/:id') @RequirePerms('ai:use') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.s.view(u, id); }
  @Post('ai/jobs/:id/retry') @RequirePerms('ai:use') retry(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.s.retry(u, id); }
  @Post('ai/jobs/:id/cancel') @RequirePerms('ai:use') cancel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.s.cancel(u, id); }
  @Post('ai/results/:id/review') @RequirePerms('ai:use', 'document:confirm') review(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: ReviewDto) { return this.s.review(u, id, b); }
  @Post('documents/:id/ai-jobs') @RequirePerms('ai:use', 'document:view') create(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: CreateJobDto) { return this.s.create(u, id, b); }
  @Get('documents/:id/ocr-text') @RequirePerms('ai:use', 'document:view') text(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.s.ocrText(u, id); }
}

@Module({ controllers: [AiController], providers: [AiService] })
export class AiModule {}
