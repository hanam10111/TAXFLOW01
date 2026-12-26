import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { forEachGrouped } from '../../common/concurrency';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import { OPEN_STATUSES } from '@taxflow/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { BillingService } from '../../common/billing.service';
import { AccessService } from '../../common/access.service';
import { SettingsService } from '../../common/settings.service';
import { NotificationsService } from '../../common/notifications.service';
import { RequiredDocsService } from '../../common/required-docs.service';
import { StorageService } from '../../storage/storage.service';
import { checkUpload, extOf, sanitizeFileName } from '../../storage/file-security';
import { AuthUser } from '../../common/auth.types';
import { Events } from '../../common/events';
import { csv, orderBy, pageOf, paging } from '../../common/pagination';
import { fmt, toDate } from '../../common/date.util';
import { normQ, searchCompanyIds, searchDocumentIds } from '../../common/search.util';
import { periodWhere } from '../tax-periods/period-filter';
import { PeriodsService } from '../tax-periods/tax-periods.module';
import { ClassifierService, fold } from './classifier.service';
import { BulkDocDto, ConfirmDto, DocQuery, UpdateDocDto, UploadDto } from './documents.dto';
import AdmZip = require('adm-zip');

export interface UploadResult {
  fileName: string;
  ok: boolean;
  action?: 'CREATED' | 'NEW_VERSION' | 'SKIPPED_DUPLICATE';
  documentId?: string;
  status?: 'CONFIRMED' | 'NEEDS_CONFIRMATION';
  confidence?: number;
  suggestion?: unknown;
  error?: string;
}
type RawFile = { originalname: string; mimetype?: string; buffer: Buffer; size: number };

@Injectable()
export class DocumentsService {
  private log = new Logger('Documents');
  constructor(
    private prisma: PrismaService, private audit: AuditService, private access: AccessService, private settings: SettingsService, private storage: StorageService,
    private classifier: ClassifierService, private periods: PeriodsService, private notif: NotificationsService, private docsReq: RequiredDocsService, private events: EventEmitter2, private billing: BillingService,
  ) {}

  // ───────────────────────── upload ─────────────────────────
  async upload(u: AuthUser, files: RawFile[], dto: UploadDto): Promise<{ batchId: string; results: UploadResult[]; summary: { total: number; confirmed: number; needsConfirmation: number; failed: number; versions: number; skipped: number } }> {
    if (!files?.length) throw new BadRequestException('Chưa chọn file nào.');
    await this.billing.assertCanAdd(u.orgId, 'storage', files.reduce((n, f) => n + (f.buffer?.length ?? 0), 0));
    const cfg = await this.settings.get(u.orgId, 'upload');
    const tz = await this.settings.tz(u.orgId);
    const known: { companyId?: string; periodId?: string; categoryId?: string; taskId?: string } = {};
    let item: { taskId: string } | null = null;

    if (dto.checklistItemId) {
      const ci = await this.prisma.checklistItem.findFirst({ where: { id: dto.checklistItemId, organizationId: u.orgId } });
      if (!ci) throw new BadRequestException('Mục checklist không tồn tại.');
      item = { taskId: ci.taskId };
    }
    const taskId = dto.taskId ?? item?.taskId;
    if (taskId) {
      const t = await this.access.requireTask(u, taskId);
      known.taskId = t.id; known.companyId = t.companyId; known.periodId = t.periodId;
    }
    if (dto.companyId) { if (known.companyId && known.companyId !== dto.companyId) throw new BadRequestException('Công việc không thuộc doanh nghiệp đã chọn.'); known.companyId = dto.companyId; }
    if (known.companyId) {
      const c = await this.access.requireCompany(u, known.companyId);
      if (c.isLocked) throw new ForbiddenException('Doanh nghiệp đang bị khóa, không thể upload tài liệu.');
    }
    if (dto.periodId) { if (known.periodId && known.periodId !== dto.periodId) throw new BadRequestException('Kỳ đã chọn không khớp với kỳ của công việc.'); known.periodId = dto.periodId; }
    if (known.periodId) await this.assertPeriodOpen(u.orgId, known.periodId);
    if (known.taskId) await this.assertTaskNotLocked(u.orgId, known.taskId);
    if (dto.categoryId) {
      if (!(await this.prisma.documentCategory.count({ where: { id: dto.categoryId, organizationId: u.orgId, deletedAt: null } }))) throw new BadRequestException('Loại tài liệu không tồn tại.');
      known.categoryId = dto.categoryId;
    }
    if (dto.commentId && !(await this.prisma.comment.count({ where: { id: dto.commentId, organizationId: u.orgId } }))) throw new BadRequestException('Bình luận không tồn tại.');
    if (dto.clientRequestId && !(await this.prisma.clientRequest.count({ where: { id: dto.clientRequestId, organizationId: u.orgId } }))) throw new BadRequestException('Yêu cầu khách hàng không tồn tại.');

    const batchId = randomUUID();
    const results: UploadResult[] = [];
    for (const f of files) results.push(await this.uploadOne(u, f, dto, known, item, cfg, tz).catch((e) => ({ fileName: f.originalname, ok: false, error: e?.response?.message ?? e?.message ?? 'Lỗi không xác định' } as UploadResult)));

    const confirmed = results.filter((r) => r.ok && r.status === 'CONFIRMED' && r.action !== 'NEW_VERSION').length;
    const versions = results.filter((r) => r.action === 'NEW_VERSION').length;
    const needs = results.filter((r) => r.ok && r.status === 'NEEDS_CONFIRMATION').length;
    const skipped = results.filter((r) => r.action === 'SKIPPED_DUPLICATE').length;
    const failed = results.filter((r) => !r.ok).length;
    if (needs > 0) await this.notifyNeedsConfirmation(u, needs, batchId);
    await this.audit.record(u, { action: 'document.upload', entityType: 'document', summary: `Upload ${files.length} file: ${confirmed} xác nhận, ${versions} phiên bản mới, ${needs} cần xác nhận, ${skipped} trùng, ${failed} lỗi`, companyId: known.companyId, after: { batchId } });
    return { batchId, results, summary: { total: files.length, confirmed, needsConfirmation: needs, failed, versions, skipped } };
  }

  private async notifyNeedsConfirmation(u: AuthUser, count: number, batchId: string) {
    const approvers = await this.prisma.user.findMany({ where: { organizationId: u.orgId, deletedAt: null, status: 'ACTIVE', role: { dataScope: 'ALL', permissions: { some: { permission: { key: 'document:confirm' } } } } }, select: { id: true } });
    await this.notif.notify({ orgId: u.orgId, event: 'document.needs_confirmation', category: 'DOCUMENT', userIds: [...approvers.map((a) => a.id), u.id], title: `Có ${count} tài liệu cần xác nhận phân loại`, body: 'Hệ thống chưa đủ độ tin cậy để tự gán doanh nghiệp/kỳ/loại tài liệu.', link: '/documents?status=NEEDS_CONFIRMATION', dedupeKey: `needs-confirm:${batchId}`, important: true, actorId: undefined });
  }

  private async uploadOne(u: AuthUser, f: RawFile, dto: UploadDto, known: { companyId?: string; periodId?: string; categoryId?: string; taskId?: string }, item: { taskId: string } | null, cfg: any, tz: string): Promise<UploadResult> {
    const chk = checkUpload(f, { maxBytes: cfg.maxFileMb * 1024 * 1024, allowedExt: [...cfg.allowedExtensions] });
    const sha = createHash('sha256').update(f.buffer).digest('hex');
    const th: number = cfg.autoAssignThreshold;

    const sug = await this.classifier.classify(u.orgId, tz, { fileName: chk.fileName, ext: chk.ext, buffer: f.buffer }, known);
    let companyId = known.companyId ?? null; let categoryId = known.categoryId ?? null; let periodId = known.periodId ?? null;
    const comps: number[] = [];
    if (!companyId && sug.company && sug.company.confidence >= th) {
      // Phân loại tự động chỉ được gán công ty mà người upload có quyền truy cập
      const okScope = await this.access.companyIds(u);
      if (okScope === 'ALL' || okScope.includes(sug.company.id)) { companyId = sug.company.id; comps.push(sug.company.confidence); }
    } else if (companyId) comps.push(1);
    if (!categoryId && sug.category && sug.category.confidence >= th) { categoryId = sug.category.id; comps.push(sug.category.confidence); } else if (categoryId) comps.push(1);
    const cat = categoryId ? await this.prisma.documentCategory.findFirst({ where: { id: categoryId, organizationId: u.orgId } }) : null;
    if (!periodId && sug.period && sug.period.confidence >= th) {
      periodId = (await this.periods.ensure(u.orgId, sug.period.spec)).id; comps.push(sug.period.confidence);
    } else if (periodId) comps.push(1);
    else if (cat && !cat.requiresPeriod) comps.push(1);

    if (periodId) await this.assertPeriodOpen(u.orgId, periodId); // cả kỳ do hệ thống tự nhận diện
    const complete = !!companyId && !!categoryId && (!cat?.requiresPeriod || !!periodId);
    const status = complete ? 'CONFIRMED' : 'NEEDS_CONFIRMATION';
    const explicitAll = !!known.companyId && !!known.categoryId && (!!known.periodId || !cat?.requiresPeriod);
    const confidence = explicitAll ? 1 : complete ? Math.min(...comps) : Math.min(...[sug.company?.confidence ?? 0, sug.category?.confidence ?? 0, sug.period?.confidence ?? (cat && !cat.requiresPeriod ? 1 : 0)].filter((x) => x !== undefined));
    const source = explicitAll ? 'USER' : 'AUTO';

    // Trùng nội dung / phiên bản mới
    if (complete) {
      const dup = await this.prisma.documentVersion.findFirst({ where: { organizationId: u.orgId, sha256: sha, document: { companyId, categoryId, periodId, deletedAt: null } }, select: { documentId: true } });
      if (dup && dto.allowDuplicate !== 'true') return { fileName: chk.fileName, ok: true, action: 'SKIPPED_DUPLICATE', documentId: dup.documentId, status: 'CONFIRMED', confidence, error: 'File trùng nội dung với tài liệu đã có – bỏ qua.' };
      const same = await this.prisma.document.findFirst({ where: { organizationId: u.orgId, companyId, categoryId, periodId, name: chk.fileName, deletedAt: null, status: 'CONFIRMED' } });
      if (same) {
        const v = await this.addVersionCore(u, same.id, f, chk, sha, dto.changeNote ?? 'Tải lên phiên bản mới');
        return { fileName: chk.fileName, ok: true, action: 'NEW_VERSION', documentId: same.id, status: 'CONFIRMED', confidence, suggestion: { version: v } };
      }
    }
    // Tự liên kết công việc nếu duy nhất
    let taskId = known.taskId ?? null;
    if (complete && !taskId && periodId) {
      const cands = await this.prisma.task.findMany({ where: { organizationId: u.orgId, companyId: companyId!, periodId, deletedAt: null, status: { in: OPEN_STATUSES as any }, requiredDocs: { some: { categoryId: categoryId! } } }, select: { id: true }, take: 2 });
      if (cands.length === 1) taskId = cands[0].id;
    }

    const before = complete ? await this.incompleteTaskIds(u.orgId, companyId!, periodId) : new Set<string>();
    const docId = randomUUID();
    const storageKey = `orgs/${u.orgId}/${companyId ? `companies/${companyId}` : 'inbox'}/${docId}/v1-${randomUUID()}.${chk.ext}`;
    await this.storage.put(storageKey, f.buffer, chk.mime);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.document.create({
          data: {
            id: docId, organizationId: u.orgId, companyId, periodId, categoryId, taskId, checklistItemId: dto.checklistItemId, commentId: dto.commentId, clientRequestId: dto.clientRequestId,
            name: chk.fileName, status, classificationSource: source, confidence, uploaderId: u.id,
            suggestion: complete && explicitAll ? undefined : (JSON.parse(JSON.stringify({ ...sug, thresholds: th })) as any),
          },
        });
        await tx.documentVersion.create({ data: { organizationId: u.orgId, documentId: docId, version: 1, fileName: chk.fileName, mimeType: chk.mime, size: chk.size, sha256: sha, storageKey, uploaderId: u.id, changeNote: dto.changeNote } });
        if (taskId) await tx.taskEvent.create({ data: { organizationId: u.orgId, taskId, type: 'DOC_UPLOADED', actorId: u.id, actorName: u.fullName, note: chk.fileName } });
        await this.audit.record(u, { action: 'document.create', entityType: 'document', entityId: docId, companyId, summary: `Upload tài liệu ${chk.fileName} (${status}, tin cậy ${Math.round(confidence * 100)}%)`, after: { status, confidence, companyId, periodId, categoryId } }, tx);
      });
    } catch (e) { await this.storage.remove(storageKey).catch(() => undefined); throw e; }
    if (complete) await this.afterConfirmed(u.orgId, docId, companyId!, periodId, before);
    return { fileName: chk.fileName, ok: true, action: 'CREATED', documentId: docId, status, confidence, suggestion: status === 'NEEDS_CONFIRMATION' ? sug : undefined };
  }

  private async incompleteTaskIds(orgId: string, companyId: string, periodId: string | null) {
    const tasks = await this.prisma.task.findMany({ where: { organizationId: orgId, companyId, deletedAt: null, status: { in: OPEN_STATUSES as any }, ...(periodId ? { periodId } : {}) }, select: { id: true } });
    const st = await this.docsReq.statusFor(orgId, tasks.map((t) => t.id));
    return new Set(tasks.filter((t) => st.get(t.id)!.required > 0 && !st.get(t.id)!.complete).map((t) => t.id));
  }
  private async afterConfirmed(orgId: string, docId: string, companyId: string, periodId: string | null, before: Set<string>) {
    const after = await this.incompleteTaskIds(orgId, companyId, periodId);
    for (const id of before) if (!after.has(id)) this.events.emit(Events.DOCS_COMPLETE, { orgId, taskId: id });
    this.events.emit(Events.DOCUMENT_UPLOADED, { orgId, documentId: docId, companyId });
  }

  private async addVersionCore(u: AuthUser, docId: string, f: RawFile, chk: { fileName: string; ext: string; mime: string; size: number }, sha: string, changeNote?: string) {
    const doc = await this.prisma.document.findFirstOrThrow({ where: { id: docId, organizationId: u.orgId } });
    const last = await this.prisma.documentVersion.aggregate({ where: { documentId: docId }, _max: { version: true } });
    const n = (last._max.version ?? 0) + 1;
    const key = `orgs/${u.orgId}/${doc.companyId ? `companies/${doc.companyId}` : 'inbox'}/${docId}/v${n}-${randomUUID()}.${chk.ext}`;
    await this.storage.put(key, f.buffer, chk.mime);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.documentVersion.create({ data: { organizationId: u.orgId, documentId: docId, version: n, fileName: chk.fileName, mimeType: chk.mime, size: chk.size, sha256: sha, storageKey: key, uploaderId: u.id, changeNote } });
        await tx.document.update({ where: { id: docId }, data: { currentVersion: n } });
        if (doc.taskId) await tx.taskEvent.create({ data: { organizationId: u.orgId, taskId: doc.taskId, type: 'DOC_UPLOADED', actorId: u.id, actorName: u.fullName, note: `${chk.fileName} (v${n})` } });
        await this.audit.record(u, { action: 'document.version', entityType: 'document', entityId: docId, companyId: doc.companyId, summary: `Tải lên phiên bản v${n} của ${doc.name}`, after: { version: n, changeNote } }, tx);
      });
    } catch (e) { await this.storage.remove(key).catch(() => undefined); throw e; }
    return n;
  }

  async addVersion(u: AuthUser, id: string, f: RawFile, changeNote?: string) {
    const doc = await this.access.requireDocument(u, id);
    await this.assertMutable(u, doc);
    const cfg = await this.settings.get(u.orgId, 'upload');
    const chk = checkUpload(f, { maxBytes: cfg.maxFileMb * 1024 * 1024, allowedExt: [...cfg.allowedExtensions] });
    const sha = createHash('sha256').update(f.buffer).digest('hex');
    const dup = await this.prisma.documentVersion.findFirst({ where: { documentId: id, sha256: sha } });
    if (dup) throw new ConflictException(`Nội dung trùng với phiên bản v${dup.version}.`);
    const v = await this.addVersionCore(u, id, f, chk, sha, changeNote);
    return { documentId: id, version: v };
  }

  // ───────────────────────── quy tắc khóa sổ (kỳ đóng / DN khóa / việc đã khóa) ─────────────────────────
  private async assertPeriodOpen(orgId: string, periodId: string) {
    const p = await this.prisma.taxPeriod.findFirst({ where: { id: periodId, organizationId: orgId, deletedAt: null }, select: { isClosed: true, label: true } });
    if (!p) throw new BadRequestException('Kỳ kê khai không tồn tại.');
    if (p.isClosed) throw new ConflictException(`Kỳ ${p.label} đã đóng. Hãy mở lại kỳ trước khi thêm hoặc sửa tài liệu trong kỳ.`);
  }
  private async assertTaskNotLocked(orgId: string, taskId: string) {
    const t = await this.prisma.task.findFirst({ where: { id: taskId, organizationId: orgId }, select: { status: true, code: true } });
    if (t?.status === 'LOCKED') throw new ConflictException(`Công việc ${t.code} đã khóa, không thêm hoặc sửa tài liệu của việc này.`);
  }
  /** Chặn sửa/xóa/chuyển tài liệu khi doanh nghiệp bị khóa, kỳ (hiện tại hoặc kỳ đích) đã đóng, hoặc việc gắn kèm đã khóa. */
  private async assertMutable(u: AuthUser, doc: { companyId: string | null; periodId: string | null; taskId: string | null }, targetPeriodId?: string | null) {
    if (doc.companyId) {
      const c = await this.prisma.company.findFirst({ where: { id: doc.companyId, organizationId: u.orgId }, select: { isLocked: true } });
      if (c?.isLocked) throw new ForbiddenException('Doanh nghiệp đang bị khóa.');
    }
    for (const pid of new Set([doc.periodId, targetPeriodId].filter(Boolean) as string[])) await this.assertPeriodOpen(u.orgId, pid);
    if (doc.taskId) await this.assertTaskNotLocked(u.orgId, doc.taskId);
  }

  // ───────────────────────── confirm / update / delete ─────────────────────────
  async confirm(u: AuthUser, id: string, dto: ConfirmDto, quiet = false) {
    const doc = await this.access.requireDocument(u, id);
    if (doc.status === 'CONFIRMED') throw new ConflictException('Tài liệu đã được xác nhận.');
    const target = await this.access.requireCompany(u, dto.companyId);
    if (target.isLocked) throw new ForbiddenException('Doanh nghiệp đang bị khóa.');
    const cat = await this.prisma.documentCategory.findFirst({ where: { id: dto.categoryId, organizationId: u.orgId, deletedAt: null } });
    if (!cat) throw new BadRequestException('Loại tài liệu không tồn tại.');
    const periodId = dto.periodId ?? doc.periodId ?? undefined;
    if (cat.requiresPeriod && !periodId) throw new BadRequestException('Loại tài liệu này bắt buộc chọn kỳ kê khai.');
    if (periodId) await this.assertPeriodOpen(u.orgId, periodId);
    if (dto.taskId) { const t = await this.access.requireTask(u, dto.taskId); if (t.companyId !== dto.companyId) throw new BadRequestException('Công việc không thuộc doanh nghiệp này.'); await this.assertTaskNotLocked(u.orgId, t.id); }
    const before = await this.incompleteTaskIds(u.orgId, dto.companyId, periodId ?? null);
    await this.prisma.document.update({ where: { id }, data: { status: 'CONFIRMED', companyId: dto.companyId, categoryId: dto.categoryId, periodId: periodId ?? null, taskId: dto.taskId ?? doc.taskId, classificationSource: 'USER', confidence: 1 } });
    await this.audit.record(u, { action: 'document.confirm', entityType: 'document', entityId: id, companyId: dto.companyId, summary: `Xác nhận phân loại tài liệu ${doc.name}`, before: { companyId: doc.companyId, categoryId: doc.categoryId, periodId: doc.periodId, confidence: doc.confidence }, after: dto });
    await this.afterConfirmed(u.orgId, id, dto.companyId, periodId ?? null, before);
    return quiet ? undefined : this.get(u, id);
  }
  async reject(u: AuthUser, id: string) {
    const doc = await this.access.requireDocument(u, id);
    // Từ chối chỉ dành cho tài liệu đang chờ xác nhận; tài liệu đã xác nhận phải xóa (cần quyền document:delete).
    if (doc.status !== 'NEEDS_CONFIRMATION') throw new ConflictException('Chỉ từ chối được tài liệu đang chờ xác nhận. Tài liệu đã xác nhận thì dùng chức năng Xóa.');
    await this.assertMutable(u, doc);
    await this.prisma.document.update({ where: { id }, data: { status: 'REJECTED', deletedAt: new Date() } });
    await this.audit.record(u, { action: 'document.reject', entityType: 'document', entityId: id, companyId: doc.companyId, summary: `Từ chối tài liệu ${doc.name}` });
    return { ok: true };
  }
  async update(u: AuthUser, id: string, dto: UpdateDocDto, quiet = false) {
    const doc = await this.access.requireDocument(u, id);
    if (doc.status !== 'CONFIRMED') throw new BadRequestException('Hãy xác nhận phân loại trước khi chỉnh sửa.');
    await this.assertMutable(u, doc, dto.periodId);
    const data: Prisma.DocumentUncheckedUpdateInput = {};
    if (dto.name !== undefined) { if (dto.name.trim().length < 1) throw new BadRequestException('Tên tài liệu không được để trống.'); data.name = dto.name.trim(); }
    if (dto.description !== undefined) data.description = dto.description;
    if (dto.categoryId || dto.periodId) {
      const cat = await this.prisma.documentCategory.findFirst({ where: { id: dto.categoryId ?? doc.categoryId ?? undefined, organizationId: u.orgId, deletedAt: null } });
      if (dto.categoryId && !cat) throw new BadRequestException('Loại tài liệu không tồn tại.');
      if (cat?.requiresPeriod && !(dto.periodId ?? doc.periodId)) throw new BadRequestException('Loại tài liệu này bắt buộc chọn kỳ kê khai.');
      if (dto.categoryId) data.categoryId = dto.categoryId;
    }
    if (dto.periodId) { if (!(await this.prisma.taxPeriod.count({ where: { id: dto.periodId, organizationId: u.orgId } }))) throw new BadRequestException('Kỳ không tồn tại.'); data.periodId = dto.periodId; }
    if (dto.taskId) { const t = await this.access.requireTask(u, dto.taskId); if (t.companyId !== doc.companyId) throw new BadRequestException('Công việc không thuộc doanh nghiệp của tài liệu.'); data.taskId = dto.taskId; }
    await this.prisma.document.update({ where: { id }, data });
    await this.audit.record(u, { action: 'document.update', entityType: 'document', entityId: id, companyId: doc.companyId, summary: `Cập nhật tài liệu ${doc.name}`, before: { name: doc.name, categoryId: doc.categoryId, periodId: doc.periodId }, after: dto });
    return quiet ? undefined : this.get(u, id);
  }
  async remove(u: AuthUser, id: string) {
    const doc = await this.access.requireDocument(u, id);
    await this.assertMutable(u, doc);
    await this.prisma.document.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.record(u, { action: 'document.delete', entityType: 'document', entityId: id, companyId: doc.companyId, summary: `Đưa tài liệu ${doc.name} vào thùng rác` });
    return { ok: true };
  }

  // ───────────────────────── query ─────────────────────────
  private readonly listInclude = {
    company: { select: { id: true, code: true, name: true } }, period: { select: { id: true, label: true } }, category: { select: { id: true, name: true } },
    task: { select: { id: true, code: true, title: true } }, uploader: { select: { id: true, fullName: true, userType: true } },
    versions: { orderBy: { version: 'desc' as const }, take: 1, select: { version: true, size: true, mimeType: true, fileName: true, createdAt: true } },
  } satisfies Prisma.DocumentInclude;

  /** Gợi ý phân loại do hệ thống tạo từ toàn bộ DN của tổ chức: chỉ trả về những DN người xem có quyền thấy (không lộ tên DN ngoài phạm vi). */
  private scopeSuggestion(sug: any, scope: 'ALL' | string[]) {
    if (!sug || scope === 'ALL') return sug;
    const ok = new Set(scope); const out = { ...sug };
    if (out.company && !ok.has(out.company.id)) delete out.company;
    if (out.task && !out.company && out.task.companyId && !ok.has(out.task.companyId)) delete out.task;
    if (out.candidates) out.candidates = { ...out.candidates, companies: (out.candidates.companies ?? []).filter((c: any) => ok.has(c.id)) };
    return out;
  }

  private shape(d: any, scope: 'ALL' | string[] = 'ALL') {
    const v = d.versions?.[0];
    return {
      id: d.id, name: d.name, description: d.description, status: d.status, confidence: d.confidence, classificationSource: d.classificationSource, currentVersion: d.currentVersion,
      size: v?.size, mimeType: v?.mimeType, company: d.company, period: d.period, category: d.category, task: d.task, uploader: d.uploader && { id: d.uploader.id, fullName: d.uploader.fullName }, fromClient: d.uploader?.userType === 'CLIENT', sharedWithClient: !!d.clientSharedAt, clientRequestId: d.clientRequestId, createdAt: d.createdAt, updatedAt: d.updatedAt,
      suggestion: d.status === 'NEEDS_CONFIRMATION' ? this.scopeSuggestion(d.suggestion, scope) : undefined,
    };
  }

  /** Phân tích câu tìm kiếm tự nhiên: "ABC tháng 08 bảng kê mua vào" → công ty + kỳ + loại. */
  async parseSmart(orgId: string, q: string) {
    let rest = ` ${fold(q)} `;
    const parsed: { period?: string; category?: string; text: string } = { text: '' };
    const periodCond: Prisma.TaxPeriodWhereInput[] = [];
    let m: RegExpMatchArray | null;
    if ((m = rest.match(/ (?:thang|th|t) ?0?(\d{1,2}) ?(?:(20\d{2}) )?/)) && +m[1] >= 1 && +m[1] <= 12) { periodCond.push({ type: 'MONTH', index: +m[1], ...(m[2] ? { year: +m[2] } : {}) }); parsed.period = `Tháng ${String(m[1]).padStart(2, '0')}${m[2] ? '/' + m[2] : ''}`; rest = rest.replace(m[0], ' '); }
    else if ((m = rest.match(/ (?:quy|q) ?(iv|iii|ii|i|[1-4]) ?(?:(20\d{2}) )?/))) { const qn = ({ i: 1, ii: 2, iii: 3, iv: 4 } as any)[m[1]] ?? +m[1]; periodCond.push({ type: 'QUARTER', index: qn, ...(m[2] ? { year: +m[2] } : {}) }); parsed.period = `Quý ${qn}${m[2] ? '/' + m[2] : ''}`; rest = rest.replace(m[0], ' '); }
    else if ((m = rest.match(/ (?:nam )?(20\d{2}) /))) { periodCond.push({ year: +m[1] }); parsed.period = `Năm ${m[1]}`; rest = rest.replace(m[0], ' '); }
    const cats = await this.prisma.documentCategory.findMany({ where: { organizationId: orgId, deletedAt: null } });
    let bestCat: { id: string; name: string; len: number; phrase: string } | undefined;
    for (const c of cats) for (const phrase of [fold(c.name), ...c.keywords.map(fold)]) if (phrase && rest.includes(` ${phrase} `) && (!bestCat || phrase.length > bestCat.len)) bestCat = { id: c.id, name: c.name, len: phrase.length, phrase };
    if (bestCat) { parsed.category = bestCat.name; rest = rest.replace(` ${bestCat.phrase} `, ' '); }
    parsed.text = rest.trim();
    return { parsed, periodCond, categoryId: bestCat?.id };
  }

  async buildWhere(u: AuthUser, q: Partial<DocQuery>): Promise<{ where: Prisma.DocumentWhereInput; parsed?: any }> {
    const and: Prisma.DocumentWhereInput[] = [await this.access.documentWhere(u)];
    let parsed: any;
    const status = csv(q.status);
    and.push(status ? { status: { in: status as any } } : { status: { in: ['CONFIRMED', 'NEEDS_CONFIRMATION'] } });
    const cid = csv(q.companyId); if (cid) and.push({ companyId: { in: cid } });
    const pw = periodWhere({ periodIds: csv(q.periodIds), periodType: q.periodType, year: q.year ? +q.year : undefined, periodIndex: q.periodIndex ? +q.periodIndex : undefined, from: q.from, to: q.to });
    if (pw) and.push({ period: pw });
    const cat = csv(q.categoryId); if (cat) and.push({ categoryId: { in: cat } });
    if (q.taskId) and.push({ taskId: q.taskId });
    const up = csv(q.uploaderId); if (up) and.push({ uploaderId: { in: up } });
    if (q.uploadedFrom) and.push({ createdAt: { gte: toDate(q.uploadedFrom) } });
    if (q.uploadedTo) and.push({ createdAt: { lt: new Date(toDate(q.uploadedTo).getTime() + 86400000) } });
    if (q.unassigned === 'true') and.push({ companyId: null });
    if (q.q && normQ(q.q)) {
      if (q.smart === 'false') {
        const [cids, dids] = await Promise.all([searchCompanyIds(this.prisma, u.orgId, q.q), searchDocumentIds(this.prisma, u.orgId, q.q)]);
        and.push({ OR: [{ id: { in: dids } }, { companyId: { in: cids } }] });
      } else {
        const s = await this.parseSmart(u.orgId, q.q);
        parsed = s.parsed;
        if (s.periodCond.length) and.push({ period: { OR: s.periodCond } });
        if (s.categoryId) and.push({ categoryId: s.categoryId });
        if (s.parsed.text) {
          const [cids, dids] = await Promise.all([searchCompanyIds(this.prisma, u.orgId, s.parsed.text), searchDocumentIds(this.prisma, u.orgId, s.parsed.text)]);
          and.push({ OR: [{ id: { in: dids } }, { companyId: { in: cids } }] });
          parsed.matchedCompanies = cids.length;
        }
      }
    }
    return { where: { AND: and }, parsed };
  }

  async list(u: AuthUser, q: DocQuery) {
    const p = paging(q);
    const { where, parsed } = await this.buildWhere(u, q);
    const [rows, total] = await Promise.all([
      this.prisma.document.findMany({ where, take: p.take, skip: p.skip, include: this.listInclude, orderBy: [...[orderBy(q, { name: (d) => ({ name: d }), createdAt: (d) => ({ createdAt: d }), company: (d) => ({ company: { name: d } }) }, { createdAt: 'desc' })], { id: 'asc' }] }),
      this.prisma.document.count({ where }),
    ]);
    const scope = (await this.access.companyIds(u)) as 'ALL' | string[];
    return { ...pageOf(rows.map((r) => this.shape(r, scope)), total, p), parsed };
  }

  async get(u: AuthUser, id: string) {
    await this.access.requireDocument(u, id);
    const d = await this.prisma.document.findFirstOrThrow({ where: { id, organizationId: u.orgId }, include: { ...this.listInclude, versions: { orderBy: { version: 'desc' } } } });
    const users = await this.prisma.user.findMany({ where: { id: { in: [...new Set(d.versions.map((v) => v.uploaderId))] } }, select: { id: true, fullName: true } });
    const nm = new Map(users.map((x) => [x.id, x.fullName]));
    const scope = (await this.access.companyIds(u)) as 'ALL' | string[];
    return { ...this.shape({ ...d, versions: [d.versions[0]] }, scope), suggestion: this.scopeSuggestion(d.suggestion, scope), versions: d.versions.map((v) => ({ version: v.version, fileName: v.fileName, size: v.size, mimeType: v.mimeType, sha256: v.sha256, changeNote: v.changeNote, uploader: nm.get(v.uploaderId) ?? null, createdAt: v.createdAt })) };
  }

  async fileFor(u: AuthUser, id: string, version?: number) {
    const doc = await this.access.requireDocument(u, id);
    const v = await this.prisma.documentVersion.findFirst({ where: { documentId: id, organizationId: u.orgId, version: version ?? doc.currentVersion } });
    if (!v) throw new NotFoundException('Không tìm thấy phiên bản.');
    let stream;
    try { stream = await this.storage.stream(v.storageKey); } catch { throw new NotFoundException('File không còn trong kho lưu trữ.'); }
    await this.audit.record(u, { action: 'document.download', entityType: 'document', entityId: id, companyId: doc.companyId, summary: `Tải tài liệu ${doc.name} (v${v.version})` });
    return { stream, version: v, doc };
  }

  /** Document Vault: cây thư mục theo công ty → loại tài liệu → kỳ. */
  async vault(u: AuthUser, companyId: string) {
    await this.access.requireCompany(u, companyId);
    const [cats, groups] = await Promise.all([
      this.prisma.documentCategory.findMany({ where: { organizationId: u.orgId, deletedAt: null }, orderBy: { sortOrder: 'asc' } }),
      this.prisma.document.groupBy({ by: ['categoryId', 'periodId'], where: { organizationId: u.orgId, companyId, deletedAt: null, status: 'CONFIRMED' }, _count: { _all: true } }),
    ]);
    const periods = await this.prisma.taxPeriod.findMany({ where: { id: { in: groups.map((g) => g.periodId).filter(Boolean) as string[] } }, orderBy: { startDate: 'desc' } });
    return cats.map((c) => {
      const g = groups.filter((x) => x.categoryId === c.id);
      return { id: c.id, name: c.name, requiresPeriod: c.requiresPeriod, count: g.reduce((s, x) => s + x._count._all, 0), periods: periods.filter((p) => g.some((x) => x.periodId === p.id)).map((p) => ({ id: p.id, label: p.label, count: g.find((x) => x.periodId === p.id)!._count._all })), withoutPeriod: g.find((x) => !x.periodId)?._count._all ?? 0 };
    });
  }

  /** Document checklist của một công việc. */
  async requiredFor(u: AuthUser, taskId: string) {
    const t = await this.access.requireTask(u, taskId);
    const req = await this.prisma.taskRequiredDocument.findMany({ where: { taskId }, include: { category: { select: { id: true, name: true, requiresPeriod: true } } } });
    const docs = await this.prisma.document.findMany({ where: { organizationId: u.orgId, companyId: t.companyId, deletedAt: null, status: 'CONFIRMED', categoryId: { in: req.map((r) => r.categoryId) }, OR: [{ taskId }, { periodId: t.periodId }, { category: { requiresPeriod: false } }] }, include: { uploader: { select: { fullName: true } }, versions: { orderBy: { version: 'desc' }, take: 1 } }, orderBy: { createdAt: 'desc' } });
    return req.map((r) => ({ categoryId: r.categoryId, label: r.label, isMandatory: r.isMandatory, category: r.category, present: docs.some((d) => d.categoryId === r.categoryId), documents: docs.filter((d) => d.categoryId === r.categoryId).map((d) => ({ id: d.id, name: d.name, version: d.currentVersion, uploader: d.uploader.fullName, createdAt: d.createdAt })) }));
  }

  // ───────────────────────── khôi phục phiên bản cũ ─────────────────────────
  /** Tạo phiên bản MỚI có nội dung của phiên bản cũ (không ghi đè lịch sử). */
  async restoreVersion(u: AuthUser, id: string, n: number) {
    const doc = await this.access.requireDocument(u, id);
    await this.assertMutable(u, doc);
    const old = await this.prisma.documentVersion.findFirst({ where: { documentId: id, organizationId: u.orgId, version: n } });
    if (!old) throw new NotFoundException('Không tìm thấy phiên bản.');
    if (old.version === doc.currentVersion) throw new ConflictException('Đây đã là phiên bản hiện tại.');
    let buffer: Buffer;
    try { buffer = await this.storage.get(old.storageKey); } catch { throw new NotFoundException('File của phiên bản này không còn trong kho lưu trữ.'); }
    const ext = extOf(old.fileName);
    const v = await this.addVersionCore(u, id, { originalname: old.fileName, mimetype: old.mimeType, buffer, size: buffer.length }, { fileName: old.fileName, ext, mime: old.mimeType, size: buffer.length }, old.sha256, `Khôi phục từ phiên bản v${old.version}`);
    return { documentId: id, version: v, restoredFrom: old.version };
  }

  // ───────────────────────── thao tác hàng loạt ─────────────────────────
  /** Mỗi tài liệu đi qua đúng các hàm đơn lẻ (xác nhận / sửa / xóa) nên mọi kiểm tra quyền, phạm vi, khóa sổ vẫn áp dụng; lỗi từng tài liệu được liệt kê. */
  async bulk(u: AuthUser, dto: BulkDocDto) {
    const need = dto.action === 'delete' ? 'document:delete' : dto.action === 'confirm' ? 'document:confirm' : 'document:upload';
    this.access.assertCan(u, need);
    let ids: string[];
    if (dto.allMatching) {
      const { where } = await this.buildWhere(u, (dto.filter ?? {}) as DocQuery);
      ids = (await this.prisma.document.findMany({ where, take: 2001, select: { id: true }, orderBy: { id: 'asc' } })).map((d) => d.id);
      if (ids.length > 2000) throw new BadRequestException('Bộ lọc khớp hơn 2.000 tài liệu. Hãy thu hẹp bộ lọc.');
    } else ids = [...new Set(dto.ids ?? [])];
    if (!ids.length) throw new BadRequestException('Chưa chọn tài liệu nào.');
    const p = dto.params ?? {};
    if (dto.action === 'confirm' && (!p.companyId || !p.categoryId)) throw new BadRequestException('Xác nhận hàng loạt cần chọn doanh nghiệp và loại tài liệu.');
    if (dto.action === 'move' && !p.categoryId && !p.periodId && !p.taskId) throw new BadRequestException('Chọn loại tài liệu, kỳ hoặc công việc cần chuyển tới.');
    const names = new Map((await this.prisma.document.findMany({ where: { organizationId: u.orgId, id: { in: ids } }, select: { id: true, name: true, companyId: true } })).map((d) => [d.id, d]));
    const errors: ({ id: string; name: string; reason: string } | undefined)[] = new Array(ids.length); let ok = 0;
    // Xác nhận dồn về một doanh nghiệp đích nên chạy tuần tự; xóa/chuyển thì song song giữa các doanh nghiệp khác nhau.
    await forEachGrouped(ids, (id) => (dto.action === 'confirm' ? p.companyId! : names.get(id)?.companyId ?? id), async (id, i) => {
      try {
        if (dto.action === 'delete') await this.remove(u, id);
        else if (dto.action === 'confirm') await this.confirm(u, id, { companyId: p.companyId!, categoryId: p.categoryId!, periodId: p.periodId, taskId: p.taskId }, true);
        else await this.update(u, id, { categoryId: p.categoryId, periodId: p.periodId, taskId: p.taskId }, true);
        ok++;
      } catch (e: any) { errors[i] = { id, name: names.get(id)?.name ?? id, reason: e?.response?.message ?? e?.message ?? 'Lỗi' }; }
    });
    const failed = errors.filter((e): e is NonNullable<typeof e> => !!e);
    await this.audit.record(u, { action: 'document.bulk', entityType: 'document', summary: `Hàng loạt ${dto.action} ${ids.length} tài liệu: ${ok} thành công, ${failed.length} lỗi`, after: { action: dto.action, params: p, total: ids.length, ok, failed: failed.length } });
    return { action: dto.action, matched: ids.length, ok, failedCount: failed.length, failed: failed.slice(0, 200) };
  }

  // ───────────────────────── tải nhiều file (ZIP) ─────────────────────────
  async zip(u: AuthUser, ids: string[]) {
    const uniq = [...new Set(ids)];
    if (!uniq.length) throw new BadRequestException('Chưa chọn tài liệu nào.');
    const rows = await this.prisma.document.findMany({ where: { AND: [await this.access.documentWhere(u), { id: { in: uniq } }, { status: { in: ['CONFIRMED', 'NEEDS_CONFIRMATION'] } }] }, include: { company: { select: { name: true } }, versions: { orderBy: { version: 'desc' }, take: 1 } } });
    const vis = rows.filter((d) => d.companyId || d.uploaderId === u.id || u.permissions.has('document:confirm'));
    if (!vis.length) throw new NotFoundException('Không tìm thấy tài liệu.');
    const MAX = Number(process.env.MAX_ZIP_MB ?? 200) * 1024 * 1024;
    const total = vis.reduce((s, d) => s + (d.versions[0]?.size ?? 0), 0);
    if (total > MAX) throw new BadRequestException(`Tổng dung lượng ${Math.round(total / 1048576)} MB vượt giới hạn ${Math.round(MAX / 1048576)} MB mỗi lần tải ZIP. Hãy chọn ít file hơn.`);
    const zip = new AdmZip(); const used = new Set<string>(); const skipped: string[] = [];
    for (const d of vis) {
      const v = d.versions[0]; if (!v) continue;
      let buf: Buffer; try { buf = await this.storage.get(v.storageKey); } catch { skipped.push(d.name); continue; }
      const folder = sanitizeFileName(d.company?.name ?? 'Chua-phan-loai').slice(0, 60);
      let base = `${folder}/${sanitizeFileName(v.fileName)}`; let i = 2;
      while (used.has(base.toLowerCase())) base = `${folder}/${i++}-${sanitizeFileName(v.fileName)}`;
      used.add(base.toLowerCase()); zip.addFile(base, buf);
    }
    await this.audit.record(u, { action: 'document.zip', entityType: 'document', summary: `Tải ZIP ${vis.length - skipped.length} tài liệu`, after: { ids: vis.map((d) => d.id), skipped } });
    return { buffer: zip.toBuffer(), count: vis.length - skipped.length, skipped };
  }

  // ───────────────────────── thống kê & lịch sử ─────────────────────────
  async stats(u: AuthUser, q: Partial<DocQuery>) {
    const { where } = await this.buildWhere(u, { ...q, status: undefined, q: undefined, categoryId: undefined });
    const [byStatus, size, byCategory, week] = await Promise.all([
      this.prisma.document.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.documentVersion.aggregate({ where: { organizationId: u.orgId, document: where }, _sum: { size: true }, _count: { _all: true } }),
      this.prisma.document.groupBy({ by: ['categoryId'], where, _count: { _all: true }, orderBy: { _count: { categoryId: 'desc' } }, take: 8 }),
      this.prisma.document.count({ where: { AND: [where, { createdAt: { gte: new Date(Date.now() - 7 * 86400000) } }] } }),
    ]);
    const cats = await this.prisma.documentCategory.findMany({ where: { organizationId: u.orgId, id: { in: byCategory.map((c) => c.categoryId).filter(Boolean) as string[] } }, select: { id: true, name: true } });
    const n = (st: string) => byStatus.find((x) => x.status === st)?._count._all ?? 0;
    return { total: n('CONFIRMED') + n('NEEDS_CONFIRMATION'), confirmed: n('CONFIRMED'), needsConfirmation: n('NEEDS_CONFIRMATION'), versions: size._count._all, totalBytes: size._sum.size ?? 0, uploadedLast7Days: week,
      byCategory: byCategory.map((c) => ({ id: c.categoryId, name: cats.find((x) => x.id === c.categoryId)?.name ?? 'Chưa phân loại', count: c._count._all })) };
  }

  async activity(u: AuthUser, id: string) {
    await this.access.requireDocument(u, id);
    const rows = await this.prisma.auditLog.findMany({ where: { organizationId: u.orgId, entityType: 'document', entityId: id }, orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, action: true, actorName: true, summary: true, createdAt: true } });
    return rows;
  }
}
