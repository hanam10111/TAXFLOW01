import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { BillingService } from '../../common/billing.service';
import { CounterService } from '../../common/counter.service';
import { SettingsService } from '../../common/settings.service';
import { fmt, toDate, today } from '../../common/date.util';
import { StorageService } from '../../storage/storage.service';
import { checkUpload } from '../../storage/file-security';
import { ClassifierService } from '../documents/classifier.service';
type RawFile = { originalname: string; mimetype?: string; buffer: Buffer; size: number };
import { PortalNotify } from './portal-notify';
import { PortalUser } from './portal.common';

const OPEN_REQ = ['OPEN', 'IN_PROGRESS', 'WAITING_CLIENT'] as const;
const DONE_TASK = ['COMPLETED', 'LOCKED'] as const;
/** Trạng thái công việc nội bộ được gộp lại thành 3 mức dễ hiểu; khách không thấy các bước kiểm tra/phê duyệt. */
export const clientTaskStatus = (s: string) => ((DONE_TASK as readonly string[]).includes(s) ? 'DONE' : s === 'WAITING_DOCS' ? 'WAITING_DOCS' : s === 'NOT_STARTED' || s === 'ASSIGNED' ? 'PENDING' : 'WORKING');

/**
 * Mọi truy vấn ở đây BẮT BUỘC khóa theo (tổ chức, doanh nghiệp) lấy từ phiên đăng nhập – không nhận companyId từ trình duyệt.
 */
@Injectable()
export class PortalService {
  constructor(
    private prisma: PrismaService, private audit: AuditService, private billing: BillingService, private counter: CounterService,
    private settings: SettingsService, private storage: StorageService, private classifier: ClassifierService, private notify: PortalNotify,
  ) {}

  private scope(c: PortalUser) { return { organizationId: c.orgId, companyId: c.companyId }; }
  /** Khách chỉ thấy tài liệu do tài khoản khách của doanh nghiệp tải lên, hoặc tài liệu đơn vị kế toán đã chủ động chia sẻ. */
  private docWhere(c: PortalUser): Prisma.DocumentWhereInput {
    return {
      ...this.scope(c),
      OR: [
        { deletedAt: null, clientSharedAt: { not: null }, status: 'CONFIRMED' },
        { deletedAt: null, uploader: { userType: 'CLIENT' } },
        { status: 'REJECTED', uploader: { userType: 'CLIENT' } },
      ],
    };
  }
  private readonly docSelect = { id: true, name: true, status: true, createdAt: true, clientSharedAt: true, clientRequestId: true, uploader: { select: { userType: true, fullName: true } }, versions: { orderBy: { version: 'desc' as const }, take: 1, select: { size: true, mimeType: true } } } satisfies Prisma.DocumentSelect;
  private doc(d: Prisma.DocumentGetPayload<{ select: PortalService['docSelect'] }>) {
    const fromClient = d.uploader.userType === 'CLIENT';
    return {
      id: d.id, name: d.name, size: d.versions[0]?.size ?? 0, requestId: d.clientRequestId, fromClient,
      uploadedBy: fromClient ? d.uploader.fullName : null, // không lộ tên nhân viên trên tài liệu được chia sẻ
      at: fromClient ? d.createdAt : d.clientSharedAt,
      state: !fromClient ? 'SHARED' : d.status === 'REJECTED' ? 'REJECTED' : d.status === 'CONFIRMED' ? 'ACCEPTED' : 'RECEIVED',
    };
  }

  async overview(c: PortalUser) {
    const t = toDate(today());
    const [waiting, open, rejected, shared, upcoming, overdue, contacts] = await Promise.all([
      this.prisma.clientRequest.count({ where: { ...this.scope(c), deletedAt: null, status: 'WAITING_CLIENT' } }),
      this.prisma.clientRequest.count({ where: { ...this.scope(c), deletedAt: null, status: { in: [...OPEN_REQ] } } }),
      this.prisma.document.count({ where: { ...this.scope(c), status: 'REJECTED', uploader: { userType: 'CLIENT' }, updatedAt: { gte: new Date(Date.now() - 30 * 86_400_000) } } }),
      this.prisma.document.count({ where: { ...this.scope(c), deletedAt: null, status: 'CONFIRMED', clientSharedAt: { gte: new Date(Date.now() - 30 * 86_400_000) } } }),
      this.prisma.task.findMany({ where: { ...this.scope(c), deletedAt: null, status: { notIn: [...DONE_TASK, 'CANCELLED'] }, deadline: { gte: t, lte: new Date(+t + 30 * 86_400_000) } }, orderBy: { deadline: 'asc' }, take: 8, select: { id: true, title: true, deadline: true, status: true, period: { select: { label: true } } } }),
      this.prisma.task.count({ where: { ...this.scope(c), deletedAt: null, status: { notIn: [...DONE_TASK, 'CANCELLED'] }, deadline: { lt: t } } }),
      this.prisma.companyMember.findMany({ where: { ...this.scope(c), memberRole: 'PRIMARY', user: { status: 'ACTIVE', deletedAt: null } }, select: { user: { select: { fullName: true } } }, take: 5 }),
    ]);
    return {
      waitingRequests: waiting, openRequests: open, rejectedDocuments: rejected, newSharedDocuments: shared, overdueTasks: overdue,
      upcoming: upcoming.map((x) => ({ id: x.id, title: x.title, period: x.period?.label ?? null, deadline: fmt(x.deadline), status: clientTaskStatus(x.status) })),
      contacts: [...new Set(contacts.map((m) => m.user.fullName))],
    };
  }

  // ───────────── tiến độ công việc ─────────────
  async progress(c: PortalUser, page: number, view: 'open' | 'done') {
    const take = 25;
    const where: Prisma.TaskWhereInput = { ...this.scope(c), deletedAt: null, status: view === 'done' ? { in: [...DONE_TASK] } : { notIn: [...DONE_TASK, 'CANCELLED'] } };
    const [rows, total] = await Promise.all([
      this.prisma.task.findMany({ where, orderBy: [{ deadline: view === 'done' ? 'desc' : 'asc' }, { id: 'asc' }], skip: (page - 1) * take, take, select: { id: true, title: true, deadline: true, status: true, period: { select: { label: true } } } }),
      this.prisma.task.count({ where }),
    ]);
    return { items: rows.map((x) => ({ id: x.id, title: x.title, period: x.period?.label ?? null, deadline: fmt(x.deadline), status: clientTaskStatus(x.status) })), total, page, pageSize: take };
  }

  // ───────────── yêu cầu ─────────────
  private async requestOrFail(c: PortalUser, id: string) {
    const r = await this.prisma.clientRequest.findFirst({ where: { id, ...this.scope(c), deletedAt: null } });
    if (!r) throw new NotFoundException('Không tìm thấy yêu cầu.');
    return r;
  }

  async requests(c: PortalUser, page: number, view: 'open' | 'closed') {
    const take = 25;
    const where: Prisma.ClientRequestWhereInput = { ...this.scope(c), deletedAt: null, status: view === 'closed' ? { in: ['DONE', 'CANCELLED'] } : { in: [...OPEN_REQ] } };
    const [rows, total] = await Promise.all([
      this.prisma.clientRequest.findMany({ where, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * take, take, select: { id: true, code: true, title: true, status: true, deadline: true, createdAt: true, _count: { select: { messages: true } } } }),
      this.prisma.clientRequest.count({ where }),
    ]);
    return { items: rows.map(({ _count, deadline, ...r }) => ({ ...r, deadline: fmt(deadline), messages: _count.messages })), total, page, pageSize: take };
  }

  async request(c: PortalUser, id: string) {
    const r = await this.requestOrFail(c, id);
    const [messages, docs] = await Promise.all([
      this.prisma.clientRequestMessage.findMany({ where: { organizationId: c.orgId, requestId: id }, orderBy: { createdAt: 'asc' }, take: 500, select: { id: true, authorName: true, fromClient: true, body: true, createdAt: true } }),
      this.prisma.document.findMany({ where: { AND: [this.docWhere(c), { clientRequestId: id }] }, orderBy: { createdAt: 'asc' }, take: 200, select: this.docSelect }),
    ]);
    return { id: r.id, code: r.code, title: r.title, content: r.content, status: r.status, deadline: fmt(r.deadline), createdAt: r.createdAt, messages, documents: docs.map((d) => this.doc(d)) };
  }

  async createRequest(c: PortalUser, dto: { title: string; content?: string }) {
    if ((await this.prisma.clientRequest.count({ where: { ...this.scope(c), createdById: c.id, createdAt: { gte: new Date(Date.now() - 86_400_000) } } })) >= 20) throw new ConflictException('Bạn đã gửi nhiều yêu cầu trong 24 giờ qua. Vui lòng trao đổi tiếp trong các yêu cầu đã có.');
    const primary = await this.prisma.companyMember.findFirst({ where: { ...this.scope(c), memberRole: 'PRIMARY', user: { status: 'ACTIVE', deletedAt: null, userType: 'STAFF' } }, select: { userId: true }, orderBy: { createdAt: 'asc' } });
    const r = await this.prisma.$transaction(async (tx) => tx.clientRequest.create({ data: { organizationId: c.orgId, companyId: c.companyId, code: await this.counter.code(c.orgId, 'client_request', 'YC-', 5, tx), requesterName: c.fullName, title: dto.title.trim(), content: dto.content?.trim() || null, assigneeId: primary?.userId ?? null, createdById: c.id } }));
    await this.audit.record(c, { action: 'portal.request_create', entityType: 'client_request', entityId: r.id, companyId: c.companyId, summary: `Khách hàng gửi yêu cầu ${r.code}: ${r.title}` });
    await this.notify.toStaff({ orgId: c.orgId, companyId: c.companyId, assigneeId: r.assigneeId, title: `${c.companyName} gửi yêu cầu mới`, body: `${r.code} – ${r.title}`, link: `/requests?open=${r.id}`, dedupeKey: `portal-req:${r.id}` });
    return { id: r.id, code: r.code };
  }

  async reply(c: PortalUser, id: string, body: string) {
    const r = await this.requestOrFail(c, id);
    if (!(OPEN_REQ as readonly string[]).includes(r.status)) throw new ConflictException('Yêu cầu đã đóng. Hãy tạo yêu cầu mới nếu bạn cần hỗ trợ thêm.');
    if ((await this.prisma.clientRequestMessage.count({ where: { organizationId: c.orgId, authorId: c.id, createdAt: { gte: new Date(Date.now() - 3600_000) } } })) >= 60) throw new ConflictException('Bạn đã gửi quá nhiều tin nhắn trong 1 giờ qua. Vui lòng thử lại sau.');
    const m = await this.prisma.clientRequestMessage.create({ data: { organizationId: c.orgId, requestId: id, authorId: c.id, authorName: c.fullName, fromClient: true, body: body.trim() } });
    // Khách đã phản hồi → đưa yêu cầu trở lại hàng xử lý của nhân viên.
    await this.prisma.clientRequest.update({ where: { id }, data: r.status === 'WAITING_CLIENT' ? { status: 'IN_PROGRESS' } : { updatedAt: new Date() } });
    await this.notify.toStaff({ orgId: c.orgId, companyId: c.companyId, assigneeId: r.assigneeId, title: `${c.companyName} phản hồi ${r.code}`, body: body.trim().slice(0, 200), link: `/requests?open=${id}`, dedupeKey: `portal-msg:${m.id}` });
    return { id: m.id };
  }

  // ───────────── tài liệu ─────────────
  async documents(c: PortalUser, page: number) {
    const take = 25; const where = this.docWhere(c);
    const [rows, total] = await Promise.all([
      this.prisma.document.findMany({ where, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], skip: (page - 1) * take, take, select: this.docSelect }),
      this.prisma.document.count({ where }),
    ]);
    return { items: rows.map((d) => this.doc(d)), total, page, pageSize: take };
  }

  /** File khách gửi luôn vào hàng "cần xác nhận" để nhân viên kiểm tra; không tự ghi đè hay tạo phiên bản của tài liệu nội bộ. */
  async upload(c: PortalUser, files: RawFile[], dto: { requestId?: string; note?: string }) {
    if (!files?.length) throw new BadRequestException('Chưa chọn file nào.');
    if (c.companyLocked) throw new ForbiddenException('Hồ sơ doanh nghiệp đang bị khóa. Vui lòng liên hệ đơn vị kế toán.');
    const request = dto.requestId ? await this.requestOrFail(c, dto.requestId) : null;
    if (request && !(OPEN_REQ as readonly string[]).includes(request.status)) throw new ConflictException('Yêu cầu đã đóng. Hãy gửi tài liệu ở mục Tài liệu hoặc tạo yêu cầu mới.');
    if ((await this.prisma.document.count({ where: { ...this.scope(c), uploaderId: c.id, createdAt: { gte: new Date(Date.now() - 86_400_000) } } })) + files.length > 500) throw new ConflictException('Bạn đã tải lên quá nhiều tài liệu trong 24 giờ qua. Vui lòng thử lại vào ngày mai.');
    await this.billing.assertCanAdd(c.orgId, 'storage', files.reduce((n, f) => n + (f.buffer?.length ?? 0), 0));
    const cfg = await this.settings.get(c.orgId, 'upload');
    const tz = await this.settings.tz(c.orgId);
    const results: { fileName: string; ok: boolean; id?: string; error?: string }[] = [];
    for (const f of files) {
      try {
        const chk = checkUpload(f, { maxBytes: cfg.maxFileMb * 1024 * 1024, allowedExt: [...cfg.allowedExtensions] });
        const sha = createHash('sha256').update(f.buffer).digest('hex');
        const dup = await this.prisma.documentVersion.findFirst({ where: { organizationId: c.orgId, sha256: sha, document: { companyId: c.companyId, deletedAt: null, uploader: { userType: 'CLIENT' }, clientRequestId: request?.id ?? null } }, select: { documentId: true } });
        if (dup) { results.push({ fileName: chk.fileName, ok: true, id: dup.documentId, error: 'File này bạn đã gửi rồi.' }); continue; }
        const sug = await this.classifier.classify(c.orgId, tz, { fileName: chk.fileName, ext: chk.ext, buffer: f.buffer }, { companyId: c.companyId }).catch(() => ({}));
        const docId = randomUUID();
        const storageKey = `orgs/${c.orgId}/companies/${c.companyId}/${docId}/v1-${randomUUID()}.${chk.ext}`;
        await this.storage.put(storageKey, f.buffer, chk.mime);
        try {
          await this.prisma.$transaction(async (tx) => {
            await tx.document.create({ data: { id: docId, organizationId: c.orgId, companyId: c.companyId, clientRequestId: request?.id, name: chk.fileName, description: dto.note?.trim() || null, status: 'NEEDS_CONFIRMATION', classificationSource: 'AUTO', uploaderId: c.id, suggestion: JSON.parse(JSON.stringify({ ...sug, thresholds: cfg.autoAssignThreshold })) } });
            await tx.documentVersion.create({ data: { organizationId: c.orgId, documentId: docId, version: 1, fileName: chk.fileName, mimeType: chk.mime, size: chk.size, sha256: sha, storageKey, uploaderId: c.id, changeNote: 'Khách hàng gửi qua Cổng khách hàng' } });
            await this.audit.record(c, { action: 'portal.upload', entityType: 'document', entityId: docId, companyId: c.companyId, summary: `Khách hàng gửi tài liệu ${chk.fileName}` }, tx);
          });
        } catch (e) { await this.storage.remove(storageKey).catch(() => undefined); throw e; }
        results.push({ fileName: chk.fileName, ok: true, id: docId });
      } catch (e: any) {
        results.push({ fileName: f.originalname, ok: false, error: e?.response?.message ?? 'Không tải lên được file này.' });
      }
    }
    const added = results.filter((r) => r.ok && !r.error).length;
    if (added) {
      if (request) await this.prisma.clientRequest.update({ where: { id: request.id }, data: request.status === 'WAITING_CLIENT' ? { status: 'IN_PROGRESS' } : { updatedAt: new Date() } });
      await this.notify.toStaff({ orgId: c.orgId, companyId: c.companyId, assigneeId: request?.assigneeId, title: `${c.companyName} gửi ${added} tài liệu`, body: request ? `Theo yêu cầu ${request.code} – ${request.title}` : 'Chờ xác nhận phân loại.', link: request ? `/requests?open=${request.id}` : `/documents?status=NEEDS_CONFIRMATION`, dedupeKey: `portal-up:${results.find((r) => r.ok && !r.error)!.id}` });
    }
    return { results, added, failed: results.filter((r) => !r.ok).length };
  }

  async file(c: PortalUser, id: string) {
    const d = await this.prisma.document.findFirst({ where: { AND: [this.docWhere(c), { id, deletedAt: null, status: { not: 'REJECTED' } }] }, include: { versions: { orderBy: { version: 'desc' } } } });
    // Tài liệu đã chia sẻ → bản mới nhất. Tài liệu chỉ do khách gửi → đúng bản khách đã gửi (phiên bản nhân viên chỉnh thêm là nội bộ).
    const v = d?.clientSharedAt ? d.versions[0] : d?.versions.at(-1);
    if (!d || !v) throw new NotFoundException('Không tìm thấy tài liệu.');
    const stream = await this.storage.stream(v.storageKey).catch(() => { throw new NotFoundException('File không còn trong kho lưu trữ. Vui lòng liên hệ đơn vị kế toán.'); });
    await this.audit.record(c, { action: 'portal.download', entityType: 'document', entityId: id, companyId: c.companyId, summary: `Khách hàng tải tài liệu ${d.name}` });
    return { stream, fileName: v.fileName };
  }
}
