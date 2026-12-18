import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { TaskStatus } from '@prisma/client';
import { TASK_STATUS_LABEL } from '@taxflow/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthUser } from '../../common/auth.types';
import { RequiredDocsService } from '../../common/required-docs.service';
import { AccessService } from '../../common/access.service';
import { conditionOk as condOk } from './workflow-graph';

export interface TaskLite { id: string; organizationId: string; companyId: string; workflowId: string | null; status: TaskStatus; assigneeId: string | null; reviewerId: string | null; approverId: string | null; assignerId: string | null }
export interface Transition { to: TaskStatus; label: string; requireNote: boolean; blocked?: string }

/**
 * Máy trạng thái công việc. Đồ thị cạnh nằm trong DB (workflow_steps); engine đọc và áp quy tắc:
 *  - actor (ASSIGNEE/REVIEWER/APPROVER/ASSIGNER/MANAGER/ADMIN) phải khớp với người dùng + có quyền tương ứng
 *  - điều kiện theo cấu hình workflow (cần kiểm tra / cần duyệt)
 *  - cổng chặn: đủ hồ sơ bắt buộc, checklist, đã có người kiểm tra/duyệt
 */
@Injectable()
export class WorkflowEngine {
  private cache = new Map<string, { wf: any; exp: number }>();
  constructor(private prisma: PrismaService, private docs: RequiredDocsService, private access: AccessService) {}

  async workflowFor(orgId: string, workflowId: string | null) {
    const key = `${orgId}:${workflowId ?? 'default'}`;
    const hit = this.cache.get(key);
    if (hit && hit.exp > Date.now()) return hit.wf;
    let wf = workflowId ? await this.prisma.workflow.findFirst({ where: { id: workflowId, organizationId: orgId, deletedAt: null }, include: { steps: true } }) : null;
    wf ??= await this.prisma.workflow.findFirst({ where: { organizationId: orgId, isDefault: true, deletedAt: null }, include: { steps: true } });
    if (!wf) throw new BadRequestException('Chưa cấu hình workflow cho tổ chức.');
    this.cache.set(key, { wf, exp: Date.now() + 15_000 });
    return wf;
  }
  clear() { this.cache.clear(); this.access.invalidate(); }

  private async actorsOf(u: AuthUser, t: TaskLite): Promise<Set<string>> {
    const s = new Set<string>();
    if (t.assigneeId === u.id && u.permissions.has('task:update')) s.add('ASSIGNEE');
    if (t.reviewerId === u.id && u.permissions.has('task:review')) s.add('REVIEWER');
    if (t.approverId === u.id && u.permissions.has('task:approve')) s.add('APPROVER');
    if (u.permissions.has('task:assign')) s.add('ASSIGNER');
    if (u.permissions.has('task:override_status')) s.add('MANAGER');
    if (u.roleKey === 'SUPER_ADMIN' || u.roleKey === 'ADMIN') s.add('ADMIN');
    // ủy quyền: người được ủy quyền hành động thay người kiểm tra / phê duyệt được giao (vẫn phải có quyền tương ứng)
    if ((t.reviewerId || t.approverId) && (u.permissions.has('task:review') || u.permissions.has('task:approve'))) {
      for (const d of await this.access.delegationsTo(t.organizationId, u.id)) {
        if (t.reviewerId === d.fromUserId && d.scope !== 'APPROVE' && u.permissions.has('task:review')) s.add('REVIEWER');
        if (t.approverId === d.fromUserId && d.scope !== 'REVIEW' && u.permissions.has('task:approve')) s.add('APPROVER');
      }
    }
    return s;
  }

  private conditionOk(c: string, wf: { requireReview: boolean; requireApproval: boolean }) { return condOk(c, wf); }

  /** Các chuyển trạng thái user được phép thực hiện (kèm lý do bị chặn nếu có, để UI hiển thị). */
  async allowed(u: AuthUser, t: TaskLite): Promise<Transition[]> {
    const wf = await this.workflowFor(t.organizationId, t.workflowId);
    const actors = await this.actorsOf(u, t);
    const steps = (wf.steps as any[]).filter((s) => s.fromStatus === t.status && s.actors.some((a: string) => actors.has(a)) && s.conditions.every((c: string) => this.conditionOk(c, wf)));
    const out: Transition[] = [];
    for (const s of steps) {
      const blocked = this.fourEyes(u, t, s.toStatus, wf) ?? await this.gate(t, s.toStatus, wf);
      out.push({ to: s.toStatus, label: TASK_STATUS_LABEL[s.toStatus as keyof typeof TASK_STATUS_LABEL], requireNote: s.requireNote, ...(blocked ? { blocked } : {}) });
    }
    return out;
  }

  /** Trả về lý do chặn (nếu có) cho việc chuyển tới `to`. */
  async gate(t: TaskLite, to: TaskStatus, wf: any): Promise<string | undefined> {
    if (['IN_PROGRESS', 'WAITING_DOCS', 'WAITING_REVIEW', 'WAITING_APPROVAL', 'COMPLETED'].includes(to) && !t.assigneeId) return 'Công việc chưa có người thực hiện.';
    if (to === 'WAITING_REVIEW' && !t.reviewerId) return 'Công việc chưa có người kiểm tra.';
    if (to === 'WAITING_APPROVAL' && !t.approverId) return 'Công việc chưa có người phê duyệt.';
    if (to === 'WAITING_REVIEW' || to === 'WAITING_APPROVAL') { // người nhận việc phải còn hoạt động và có quyền, nếu không việc sẽ kẹt (chỉ quản lý mới gỡ được)
      const who = to === 'WAITING_REVIEW' ? t.reviewerId! : t.approverId!; const perm = to === 'WAITING_REVIEW' ? 'task:review' : 'task:approve';
      const bad = await this.unableToAct(t.organizationId, [who], perm);
      if (bad.length) return `${to === 'WAITING_REVIEW' ? 'Người kiểm tra' : 'Người phê duyệt'} (${bad[0]}) đã bị khóa hoặc không còn quyền ${to === 'WAITING_REVIEW' ? 'kiểm tra' : 'phê duyệt'} — hãy đổi người trước khi nộp.`;
    }
    if (['WAITING_REVIEW', 'WAITING_APPROVAL', 'COMPLETED'].includes(to) && t.status !== 'COMPLETED') {
      if (wf.requireDocuments) {
        const st = (await this.docs.statusFor(t.organizationId, [t.id])).get(t.id)!;
        if (!st.complete) return `HỒ SƠ CHƯA ĐỦ: còn thiếu ${st.missing.map((m) => m.label).join(', ')}.`;
      }
      if (wf.requireChecklist) {
        const left = await this.prisma.checklistItem.count({ where: { taskId: t.id, status: { in: ['TODO', 'IN_PROGRESS'] } } });
        if (left) return `Checklist còn ${left} mục chưa hoàn thành.`;
      }
    }
    return undefined;
  }

  /** Xác thực chuyển trạng thái. Ném lỗi nếu không hợp lệ; trả về step khớp. */
  async assert(u: AuthUser, t: TaskLite, to: TaskStatus, note?: string) {
    if (t.status === to) throw new BadRequestException('Công việc đã ở trạng thái này.');
    const wf = await this.workflowFor(t.organizationId, t.workflowId);
    const edge = (wf.steps as any[]).find((s) => s.fromStatus === t.status && s.toStatus === to);
    if (!edge || !edge.conditions.every((c: string) => this.conditionOk(c, wf))) {
      if (to === 'COMPLETED' && (wf.requireReview || wf.requireApproval)) throw new ForbiddenException('Công việc này phải qua kiểm tra/phê duyệt trước khi hoàn thành.');
      throw new BadRequestException(`Không thể chuyển từ "${TASK_STATUS_LABEL[t.status]}" sang "${TASK_STATUS_LABEL[to]}".`);
    }
    const actors = await this.actorsOf(u, t);
    if (!edge.actors.some((a: string) => actors.has(a))) {
      if (to === 'COMPLETED' && (wf.requireReview || wf.requireApproval)) throw new ForbiddenException('Bạn không có quyền hoàn thành công việc này. Công việc phải được kiểm tra/phê duyệt bởi người có thẩm quyền.');
      throw new ForbiddenException('Bạn không có quyền chuyển trạng thái này.');
    }
    if (edge.requireNote && !note?.trim()) throw new BadRequestException('Vui lòng nhập lý do / ghi chú cho thao tác này.');
    const four = this.fourEyes(u, t, to, wf); if (four) throw new ForbiddenException(four);
    const blocked = await this.gate(t, to, wf);
    if (blocked) throw new BadRequestException(blocked);
    return edge;
  }

  /** Nguyên tắc 4 mắt (workflow bật `separateDuties`): người thực hiện không tự kiểm tra / phê duyệt việc của mình. */
  fourEyes(u: AuthUser, t: TaskLite, to: TaskStatus, wf: any): string | undefined {
    if (!wf.separateDuties || !t.assigneeId || t.assigneeId !== u.id) return undefined;
    if (['WAITING_REVIEW', 'WAITING_APPROVAL'].includes(t.status) && ['WAITING_APPROVAL', 'COMPLETED', 'NEEDS_REVISION'].includes(to))
      return 'Nguyên tắc 4 mắt: người thực hiện không được tự kiểm tra / phê duyệt công việc của chính mình.';
    return undefined;
  }

  /** Trả về TÊN những người (trong `ids`) không thể đảm nhiệm: bị khóa / đã xóa / vai trò không có quyền `perm`. */
  async unableToAct(orgId: string, ids: string[], perm: string): Promise<string[]> {
    const list = [...new Set(ids.filter(Boolean))]; if (!list.length) return [];
    const ok = await this.prisma.user.findMany({ where: { id: { in: list }, organizationId: orgId, deletedAt: null, status: 'ACTIVE', role: { permissions: { some: { permission: { key: perm } } } } }, select: { id: true } });
    const okIds = new Set(ok.map((x) => x.id));
    const bad = list.filter((i) => !okIds.has(i)); if (!bad.length) return [];
    return (await this.prisma.user.findMany({ where: { id: { in: bad }, organizationId: orgId }, select: { fullName: true } })).map((x) => x.fullName);
  }
}
