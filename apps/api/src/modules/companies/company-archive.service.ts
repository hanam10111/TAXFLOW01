import { Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'crypto';
import AdmZip = require('adm-zip');
import { OPEN_STATUSES } from '@taxflow/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { AccessService } from '../../common/access.service';
import { StorageService } from '../../storage/storage.service';
import { AuthUser } from '../../common/auth.types';
import { fmt } from '../../common/date.util';
import { toXlsx } from '../../common/excel.util';
import { sanitizeFileName } from '../../storage/file-security';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/**
 * Bản sao hồ sơ doanh nghiệp (V5 §VI): gói ZIP tải được TRƯỚC khi xóa — dữ liệu có cấu trúc (JSON + Excel) + file tài liệu bản mới nhất
 * + SHA256SUMS để kiểm tra toàn vẹn. Không thay đổi dữ liệu; chỉ ghi nhật ký. File tài liệu chỉ kèm khi tổng dung lượng ≤ MAX_ARCHIVE_MB.
 */
@Injectable()
export class CompanyArchiveService {
  constructor(private prisma: PrismaService, private audit: AuditService, private access: AccessService, private storage: StorageService) {}

  /** Tóm tắt những gì sẽ bị ảnh hưởng nếu xóa doanh nghiệp (dùng cho hộp thoại cảnh báo). */
  async deletePreview(u: AuthUser, id: string) {
    const c = await this.access.requireCompany(u, id);
    const w = { organizationId: u.orgId, companyId: id };
    const [openTasks, tasks, docs, docSize, contacts, branches, obligations, requests, deadlines, comments] = await Promise.all([
      this.prisma.task.count({ where: { ...w, deletedAt: null, status: { in: OPEN_STATUSES as any } } }), this.prisma.task.count({ where: { ...w, deletedAt: null } }),
      this.prisma.document.count({ where: { ...w, deletedAt: null } }),
      this.prisma.documentVersion.aggregate({ _sum: { size: true }, where: { organizationId: u.orgId, document: { is: { companyId: id, deletedAt: null } } } }),
      this.prisma.companyContact.count({ where: { ...w, deletedAt: null } }), this.prisma.companyBranch.count({ where: { ...w, deletedAt: null } }),
      this.prisma.taxObligation.count({ where: { ...w, deletedAt: null } }), this.prisma.clientRequest.count({ where: { ...w, deletedAt: null } }),
      this.prisma.deadline.count({ where: { ...w, deletedAt: null } }), this.prisma.comment.count({ where: { ...w, deletedAt: null } }),
    ]);
    const blockers: string[] = [];
    if (c.isLocked) blockers.push('Doanh nghiệp đang bị khóa.');
    if (openTasks) blockers.push(`Còn ${openTasks} công việc chưa hoàn thành.`);
    return {
      company: { id: c.id, name: c.name, taxCode: c.taxCode }, openTasks, counts: { tasks, documents: docs, contacts, branches, obligations, requests, deadlines, comments },
      documentBytes: docSize._sum.size ?? 0, canDelete: blockers.length === 0, blockers,
      recovery: 'Doanh nghiệp được đưa vào Thùng rác cùng công việc và tài liệu; quản trị viên có thể khôi phục. Hệ thống không tự xóa vĩnh viễn.',
    };
  }

  async build(u: AuthUser, id: string, opts: { files?: boolean } = {}) {
    const c = await this.access.requireCompany(u, id);
    const w = { organizationId: u.orgId, companyId: id };
    const [branches, contacts, obligations, tasks, docs, deadlines, requests, members, tags, activity] = await Promise.all([
      this.prisma.companyBranch.findMany({ where: { ...w, deletedAt: null }, orderBy: { code: 'asc' } }),
      this.prisma.companyContact.findMany({ where: { ...w, deletedAt: null }, select: { fullName: true, position: true, email: true, phone: true, isPrimary: true, notes: true } }),
      this.prisma.taxObligation.findMany({ where: { ...w, deletedAt: null }, orderBy: [{ kind: 'asc' }, { effectiveFrom: 'asc' }], select: { kind: true, name: true, frequency: true, dueRule: true, legalBasis: true, ruleStatus: true, effectiveFrom: true, effectiveTo: true, confirmedAt: true, notes: true } }),
      this.prisma.task.findMany({
        where: { ...w, deletedAt: null }, orderBy: { deadline: 'asc' }, take: 20000,
        select: { code: true, title: true, description: true, status: true, priority: true, progress: true, assignedDate: true, deadline: true, completedAt: true, taskType: { select: { name: true } }, period: { select: { label: true } },
          assignee: { select: { fullName: true } }, reviewer: { select: { fullName: true } }, approver: { select: { fullName: true } },
          checklists: { select: { name: true, items: { select: { title: true, status: true, doneAt: true, note: true }, orderBy: { sortOrder: 'asc' } } }, orderBy: { sortOrder: 'asc' } },
          comments: { where: { deletedAt: null }, select: { body: true, createdAt: true, author: { select: { fullName: true } } }, orderBy: { createdAt: 'asc' }, take: 200 } },
      }),
      this.prisma.document.findMany({ where: { ...w, deletedAt: null }, orderBy: { createdAt: 'asc' }, take: 20000, select: { id: true, name: true, status: true, description: true, createdAt: true, category: { select: { name: true } }, period: { select: { label: true } }, task: { select: { code: true } }, uploader: { select: { fullName: true } }, versions: { orderBy: { version: 'desc' }, select: { version: true, fileName: true, size: true, sha256: true, storageKey: true, createdAt: true } } } }),
      this.prisma.deadline.findMany({ where: { ...w, deletedAt: null }, orderBy: { dueDate: 'asc' }, select: { title: true, dueDate: true, kind: true, description: true, legalBasis: true, legalSourceUrl: true } }),
      this.prisma.clientRequest.findMany({ where: { ...w, deletedAt: null }, select: { code: true, title: true, content: true, requesterName: true, status: true, deadline: true, createdAt: true, messages: { orderBy: { createdAt: 'asc' }, select: { authorName: true, fromClient: true, body: true, createdAt: true } } } }),
      this.prisma.companyMember.findMany({ where: w, select: { memberRole: true, user: { select: { fullName: true, email: true } } } }),
      this.prisma.companyTag.findMany({ where: { companyId: id }, select: { tag: { select: { name: true } } } }),
      this.prisma.auditLog.findMany({ where: { organizationId: u.orgId, companyId: id }, orderBy: { createdAt: 'desc' }, take: 2000, select: { actorName: true, action: true, summary: true, createdAt: true } }),
    ]);
    const total = docs.reduce((s, d) => s + (d.versions[0]?.size ?? 0), 0);
    const MAX = Number(process.env.MAX_ARCHIVE_MB ?? 200) * 1024 * 1024;
    const wantFiles = opts.files !== false; const withFiles = wantFiles && total <= MAX;
    const now = new Date();
    const data = {
      generatedAt: now.toISOString(), generatedBy: u.fullName, schema: 'taxflow-company-archive/1',
      company: { code: c.code, name: c.name, taxCode: c.taxCode, businessType: c.businessType, industry: c.industry, address: c.address, legalRepresentative: c.legalRepresentative, groupName: c.groupName, servicePackage: c.servicePackage, serviceStartDate: fmt(c.serviceStartDate), serviceEndDate: fmt(c.serviceEndDate), status: c.status, isLocked: c.isLocked, notes: c.notes, createdAt: c.createdAt.toISOString() },
      branches: branches.map((b) => ({ code: b.code, name: b.name, kind: b.kind, taxCode: b.taxCode, address: b.address, province: b.province, managerName: b.managerName, phone: b.phone, email: b.email, status: b.status, openedAt: fmt(b.openedAt), closedAt: fmt(b.closedAt), notes: b.notes })),
      contacts, members: members.map((m) => ({ role: m.memberRole, fullName: m.user.fullName, email: m.user.email })), tags: tags.map((t) => t.tag.name),
      obligations: obligations.map((o) => ({ ...o, effectiveFrom: fmt(o.effectiveFrom), effectiveTo: fmt(o.effectiveTo), confirmedAt: o.confirmedAt?.toISOString() ?? null })),
      deadlines: deadlines.map((d) => ({ ...d, dueDate: fmt(d.dueDate) })), requests: requests.map((r) => ({ ...r, deadline: fmt(r.deadline), createdAt: r.createdAt.toISOString() })),
      tasks: tasks.map((t) => ({ code: t.code, title: t.title, description: t.description, type: t.taskType.name, period: t.period.label, status: t.status, priority: t.priority, progress: t.progress, assignedDate: fmt(t.assignedDate), deadline: fmt(t.deadline), completedAt: t.completedAt?.toISOString() ?? null, assignee: t.assignee?.fullName ?? null, reviewer: t.reviewer?.fullName ?? null, approver: t.approver?.fullName ?? null, checklists: t.checklists.map((l) => ({ name: l.name, items: l.items.map((i) => ({ title: i.title, status: i.status, doneAt: i.doneAt?.toISOString() ?? null, note: i.note })) })), comments: t.comments.map((m) => ({ by: m.author.fullName, at: m.createdAt.toISOString(), body: m.body })) })),
      documents: docs.map((d) => ({ name: d.name, category: d.category?.name ?? null, period: d.period?.label ?? null, task: d.task?.code ?? null, status: d.status, uploader: d.uploader.fullName, createdAt: d.createdAt.toISOString(), versions: d.versions.map((v) => ({ version: v.version, fileName: v.fileName, size: v.size, sha256: v.sha256, createdAt: v.createdAt.toISOString() })) })),
      activity: activity.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })),
      counts: { branches: branches.length, contacts: contacts.length, obligations: obligations.length, tasks: tasks.length, documents: docs.length, deadlines: deadlines.length, requests: requests.length, activity: activity.length },
      truncated: { tasks: tasks.length >= 20000, documents: docs.length >= 20000, activity: activity.length >= 2000 },
    };
    const zip = new AdmZip(); const sums: string[] = []; const skipped: string[] = [];
    const add = (name: string, buf: Buffer) => { zip.addFile(name, buf); sums.push(`${sha(buf)}  ${name}`); };
    add('ho-so.json', Buffer.from(JSON.stringify(data, null, 2), 'utf8'));
    add('cong-viec.xlsx', await toXlsx('Công việc', [{ header: 'Mã', key: 'code', width: 14 }, { header: 'Tên công việc', key: 'title', width: 40 }, { header: 'Loại', key: 'type', width: 22 }, { header: 'Kỳ', key: 'period', width: 14 }, { header: 'Trạng thái', key: 'status', width: 16 }, { header: 'Hạn', key: 'deadline', width: 12 }, { header: 'Hoàn thành lúc', key: 'completedAt', width: 22 }, { header: 'Người thực hiện', key: 'assignee', width: 22 }, { header: 'Người kiểm tra', key: 'reviewer', width: 22 }], data.tasks));
    add('tai-lieu.xlsx', await toXlsx('Tài liệu', [{ header: 'Tên', key: 'name', width: 40 }, { header: 'Danh mục', key: 'category', width: 22 }, { header: 'Kỳ', key: 'period', width: 14 }, { header: 'Công việc', key: 'task', width: 14 }, { header: 'Trạng thái', key: 'status', width: 18 }, { header: 'Người tải lên', key: 'uploader', width: 22 }, { header: 'Tạo lúc', key: 'createdAt', width: 24 }], data.documents));
    if (withFiles) {
      const used = new Set<string>();
      for (const d of docs) {
        const v = d.versions[0]; if (!v) continue;
        let buf: Buffer; try { buf = await this.storage.get(v.storageKey); } catch { skipped.push(d.name); continue; }
        const folder = sanitizeFileName(d.category?.name ?? 'Chua-phan-loai').slice(0, 60);
        let base = `tai-lieu/${folder}/${sanitizeFileName(v.fileName)}`; let i = 2;
        while (used.has(base.toLowerCase())) base = `tai-lieu/${folder}/${i++}-${sanitizeFileName(v.fileName)}`;
        used.add(base.toLowerCase()); add(base, buf);
      }
    }
    const readme = [
      `BẢN SAO HỒ SƠ DOANH NGHIỆP – ${c.name} (MST ${c.taxCode})`, `Tạo lúc: ${now.toISOString()} bởi ${u.fullName}`, '',
      'ho-so.json  : toàn bộ dữ liệu có cấu trúc (doanh nghiệp, chi nhánh, liên hệ, nghĩa vụ thuế, công việc kèm checklist/bình luận, tài liệu, mốc hạn, yêu cầu, nhật ký).',
      'cong-viec.xlsx, tai-lieu.xlsx : bảng tóm tắt để mở bằng Excel.',
      withFiles ? `tai-lieu/   : file tài liệu (bản mới nhất của mỗi tài liệu)${skipped.length ? `; KHÔNG đọc được ${skipped.length} file: ${skipped.slice(0, 20).join(', ')}` : ''}.` : (wantFiles ? `File tài liệu KHÔNG được kèm vì tổng dung lượng ${Math.round(total / 1048576)} MB vượt giới hạn ${Math.round(MAX / 1048576)} MB. Hãy dùng chức năng tải ZIP tài liệu theo từng đợt.` : 'File tài liệu không được kèm theo yêu cầu.'),
      'SHA256SUMS.txt : mã băm từng tệp để kiểm tra toàn vẹn (sha256sum -c SHA256SUMS.txt).', '',
      'LƯU Ý: đây là bản sao để lưu trữ/đối chiếu. Hãy cất ở nơi an toàn vì có thông tin của khách hàng. Dữ liệu có nghĩa vụ lưu trữ theo quy định phải được giữ đủ thời hạn; hệ thống không xóa vĩnh viễn khi bạn đưa doanh nghiệp vào Thùng rác.',
    ].join('\n');
    add('README.txt', Buffer.from(readme, 'utf8'));
    zip.addFile('SHA256SUMS.txt', Buffer.from(sums.join('\n') + '\n', 'utf8'));
    await this.audit.record(u, { action: 'company.archive_export', entityType: 'company', entityId: id, companyId: id, summary: `Tải bản sao hồ sơ doanh nghiệp ${c.name} (${data.counts.tasks} việc, ${data.counts.documents} tài liệu${withFiles ? ', kèm file' : ', không kèm file'})`, after: { counts: data.counts, withFiles, skipped: skipped.length } });
    return { buffer: zip.toBuffer(), fileName: `ban-sao-${sanitizeFileName(c.taxCode)}-${now.toISOString().slice(0, 10)}.zip`, withFiles, counts: data.counts };
  }
}
