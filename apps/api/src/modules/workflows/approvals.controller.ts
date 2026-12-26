import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { forEachGrouped } from '../../common/concurrency';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { Prisma, TaskStatus } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { AccessService } from '../../common/access.service';
import { AuthUser } from '../../common/auth.types';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { NotificationsService } from '../../common/notifications.service';
import { RequiredDocsService } from '../../common/required-docs.service';
import { addDaysIso, isIsoDate, toDate, today } from '../../common/date.util';
import { WorkflowEngine } from '../tasks/workflow-engine.service';
import { TasksService } from '../tasks/tasks.service';
import { TASK_STATUS_LABEL } from '@taxflow/shared';

const WAITING: TaskStatus[] = ['WAITING_REVIEW', 'WAITING_APPROVAL'];
const MAX_BULK = 200;
const MAX_DELEG_DAYS = 90;
const MAX_ACTIVE_DELEG = 5;

class BulkDecisionDto {
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(MAX_BULK) @IsUUID('all', { each: true }) ids: string[];
  @IsIn(['approve', 'reject']) decision: 'approve' | 'reject';
  @IsOptional() @IsString() @MaxLength(2000) note?: string;
}
class DelegationDto {
  @IsUUID() toUserId: string;
  @IsIn(['REVIEW', 'APPROVE', 'BOTH']) scope: 'REVIEW' | 'APPROVE' | 'BOTH';
  @IsString() startDate: string;
  @IsString() endDate: string;
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
  @IsOptional() @IsUUID() fromUserId?: string;
}

/**
 * Hộp thư phê duyệt: việc đang chờ TÔI kiểm tra / phê duyệt (kể cả được ủy quyền), duyệt / trả lại hàng loạt,
 * và quản lý ủy quyền khi vắng mặt. Mọi thay đổi trạng thái vẫn đi qua `TasksService.changeStatus` (cùng engine, cùng kiểm tra quyền/khóa sổ).
 */
@ApiTags('approvals') @ApiBearerAuth() @Controller('approvals')
export class ApprovalsController {
  constructor(private prisma: PrismaService, private audit: AuditService, private access: AccessService, private engine: WorkflowEngine, private tasks: TasksService, private notif: NotificationsService, private docs: RequiredDocsService) {}

  private isManager(u: AuthUser) { return u.permissions.has('task:override_status') || u.permissions.has('task:assign'); }

  private async mineWhere(u: AuthUser): Promise<Prisma.TaskWhereInput> {
    const d = await this.access.delegationsTo(u.orgId, u.id);
    const rv = [u.id, ...d.filter((x) => x.scope !== 'APPROVE').map((x) => x.fromUserId)]; const ap = [u.id, ...d.filter((x) => x.scope !== 'REVIEW').map((x) => x.fromUserId)];
    return { OR: [{ status: 'WAITING_REVIEW', reviewerId: { in: rv } }, { status: 'WAITING_APPROVAL', approverId: { in: ap } }] };
  }

  @Get() @RequirePerms('task:view')
  async inbox(@CurrentUser() u: AuthUser, @Query('scope') scope = 'mine', @Query('kind') kind = 'all', @Query('q') q?: string, @Query('page') pageS?: string, @Query('pageSize') sizeS?: string) {
    if (scope !== 'mine' && scope !== 'all') throw new BadRequestException('scope phải là mine hoặc all.');
    if (scope === 'all' && !this.isManager(u)) throw new ForbiddenException('Chỉ quản lý mới xem được toàn bộ việc đang chờ duyệt.');
    const page = Math.max(1, Number(pageS) || 1); const size = Math.min(100, Math.max(1, Number(sizeS) || 25));
    const statuses: TaskStatus[] = kind === 'review' ? ['WAITING_REVIEW'] : kind === 'approve' ? ['WAITING_APPROVAL'] : WAITING;
    const and: Prisma.TaskWhereInput[] = [await this.access.taskWhere(u), { status: { in: statuses } }];
    if (scope === 'mine') and.push(await this.mineWhere(u));
    if (q?.trim()) and.push({ OR: [{ code: { contains: q.trim(), mode: 'insensitive' } }, { title: { contains: q.trim(), mode: 'insensitive' } }, { company: { name: { contains: q.trim(), mode: 'insensitive' } } }] });
    const where: Prisma.TaskWhereInput = { AND: and };
    const [total, rows] = await Promise.all([
      this.prisma.task.count({ where }),
      this.prisma.task.findMany({ where, skip: (page - 1) * size, take: size, orderBy: [{ deadline: 'asc' }, { updatedAt: 'asc' }], select: {
        id: true, code: true, title: true, status: true, priority: true, deadline: true, updatedAt: true, workflowId: true, reviewerId: true, approverId: true, assigneeId: true,
        company: { select: { id: true, name: true } }, period: { select: { label: true } }, taskType: { select: { name: true } },
        assignee: { select: { fullName: true } }, reviewer: { select: { fullName: true, status: true, deletedAt: true } }, approver: { select: { fullName: true, status: true, deletedAt: true } } } }),
    ]);
    const ids = rows.map((r) => r.id);
    const [events, wfs, docSt, deleg, counts] = await Promise.all([
      this.prisma.taskEvent.findMany({ where: { organizationId: u.orgId, taskId: { in: ids }, type: 'STATUS_CHANGED', toValue: { in: WAITING } }, select: { taskId: true, toValue: true, createdAt: true }, orderBy: { createdAt: 'desc' } }),
      this.prisma.workflow.findMany({ where: { organizationId: u.orgId, id: { in: [...new Set(rows.map((r) => r.workflowId).filter(Boolean) as string[])] } }, select: { id: true, slaHours: true, separateDuties: true } }),
      this.docs.statusFor(u.orgId, ids),
      this.access.delegationsTo(u.orgId, u.id),
      Promise.all([ // số đếm cho các tab (không phụ thuộc bộ lọc kind/q)
        this.prisma.task.count({ where: { AND: [await this.access.taskWhere(u), { status: { in: WAITING } }, await this.mineWhere(u)] } }),
        this.isManager(u) ? this.prisma.task.count({ where: { AND: [await this.access.taskWhere(u), { status: { in: WAITING } }] } }) : Promise.resolve(null),
      ]),
    ]);
    const since = new Map<string, Date>(); for (const e of events) { const k = `${e.taskId}:${e.toValue}`; if (!since.has(k)) since.set(k, e.createdAt); }
    const wfBy = new Map(wfs.map((w) => [w.id, w])); const now = Date.now();
    const items = rows.map((r) => {
      const waitingSince = since.get(`${r.id}:${r.status}`) ?? r.updatedAt; const sla = r.workflowId ? wfBy.get(r.workflowId)?.slaHours ?? null : null;
      const hours = Math.max(0, Math.floor((now - waitingSince.getTime()) / 3_600_000));
      const resp = r.status === 'WAITING_REVIEW' ? r.reviewer : r.approver; const respId = r.status === 'WAITING_REVIEW' ? r.reviewerId : r.approverId;
      const via = respId === u.id ? 'DIRECT' : deleg.some((d) => d.fromUserId === respId) ? 'DELEGATED' : 'MANAGER';
      const ds = docSt.get(r.id);
      return {
        id: r.id, code: r.code, title: r.title, status: r.status, statusLabel: TASK_STATUS_LABEL[r.status], priority: r.priority, deadline: r.deadline, company: r.company, period: r.period?.label, taskType: r.taskType?.name,
        assignee: r.assignee?.fullName ?? null, reviewer: r.reviewer?.fullName ?? null, approver: r.approver?.fullName ?? null, responsible: resp?.fullName ?? null,
        waitingSince, waitingHours: hours, slaHours: sla, slaBreached: sla != null && hours > sla, via,
        missingDocs: ds && !ds.complete ? ds.missing.map((m) => m.label) : [],
        responsibleInactive: !!resp && (resp.status !== 'ACTIVE' || !!resp.deletedAt),
      };
    });
    return { items, total, page, pageSize: size, counts: { mine: counts[0], all: counts[1] } };
  }

  /** Duyệt (chuyển bước kế tiếp hợp lệ: chờ phê duyệt / hoàn thành) hoặc trả lại (cần sửa, bắt buộc có lý do) cho nhiều việc. */
  @Post('bulk') @RequirePerms('task:view')
  async bulk(@CurrentUser() u: AuthUser, @Body() dto: BulkDecisionDto) {
    const ids = [...new Set(dto.ids)];
    if (dto.decision === 'reject' && !dto.note?.trim()) throw new BadRequestException('Trả lại để sửa phải ghi rõ lý do.');
    const rows = await this.prisma.task.findMany({ where: { AND: [await this.access.taskWhere(u), { id: { in: ids } }] }, select: { id: true, code: true, organizationId: true, companyId: true, workflowId: true, status: true, assigneeId: true, reviewerId: true, approverId: true, assignerId: true } });
    const byId = new Map(rows.map((r) => [r.id, r])); const errors: Array<{ id: string; code?: string; reason: string } | undefined> = new Array(ids.length); let ok = 0;
    await forEachGrouped(ids, (id) => byId.get(id)?.companyId ?? id, async (id, i) => {
      const t = byId.get(id);
      if (!t) { errors[i] = { id, reason: 'Không tìm thấy công việc.' }; return; }
      if (!WAITING.includes(t.status)) { errors[i] = { id, code: t.code, reason: `Công việc không còn ở trạng thái chờ duyệt (đang "${TASK_STATUS_LABEL[t.status]}").` }; return; }
      try {
        let to: TaskStatus;
        if (dto.decision === 'reject') to = 'NEEDS_REVISION';
        else {
          const allowed = (await this.engine.allowed(u, t)).filter((x) => x.to === 'COMPLETED' || x.to === 'WAITING_APPROVAL');
          const usable = allowed.find((x) => !x.blocked);
          if (!usable) { errors[i] = { id, code: t.code, reason: allowed[0]?.blocked ?? 'Bạn không có quyền duyệt công việc này.' }; return; }
          to = usable.to as TaskStatus;
        }
        await this.tasks.changeStatus(u, id, { to, note: dto.note }, true);
        ok++;
      } catch (e: any) { errors[i] = { id, code: t.code, reason: e?.response?.message ?? e.message ?? 'Lỗi không xác định.' }; }
    });
    const failed = errors.filter((e): e is NonNullable<typeof e> => !!e);
    await this.audit.record(u, { action: 'approval.bulk', entityType: 'task', summary: `${dto.decision === 'approve' ? 'Duyệt' : 'Trả lại'} hàng loạt ${ids.length} việc: ${ok} thành công, ${failed.length} lỗi`, after: { decision: dto.decision, ok, failed: failed.length } });
    return { decision: dto.decision, matched: ids.length, ok, failedCount: failed.length, failed: failed.slice(0, 200) };
  }

  // ───────────────────────── ủy quyền ─────────────────────────
  private shape(d: any) {
    const t = today(); const state = d.revokedAt ? 'REVOKED' : d.endDate.toISOString().slice(0, 10) < t ? 'ENDED' : d.startDate.toISOString().slice(0, 10) > t ? 'UPCOMING' : 'ACTIVE';
    return { id: d.id, fromUser: { id: d.fromUserId, fullName: d.from?.fullName }, toUser: { id: d.toUserId, fullName: d.to?.fullName }, scope: d.scope, startDate: d.startDate.toISOString().slice(0, 10), endDate: d.endDate.toISOString().slice(0, 10), reason: d.reason, state, revokedAt: d.revokedAt, createdAt: d.createdAt };
  }

  @Get('delegations') @RequirePerms('task:view')
  async delegations(@CurrentUser() u: AuthUser, @Query('scope') scope = 'mine') {
    if (scope === 'all' && !u.permissions.has('workflow:manage')) throw new ForbiddenException('Chỉ người quản lý workflow mới xem toàn bộ ủy quyền.');
    const where: Prisma.ApprovalDelegationWhereInput = { organizationId: u.orgId, ...(scope === 'all' ? {} : { OR: [{ fromUserId: u.id }, { toUserId: u.id }] }) };
    const rows = await this.prisma.approvalDelegation.findMany({ where, orderBy: [{ endDate: 'desc' }], take: 200, include: { from: { select: { fullName: true } }, to: { select: { fullName: true } } } });
    return rows.map((r) => this.shape(r));
  }

  /** Người có thể nhận ủy quyền (đang hoạt động, đủ quyền theo phạm vi) — dùng cho ô chọn người; không cần quyền xem nhân viên. */
  @Get('delegates') @RequirePerms('task:view')
  async delegates(@CurrentUser() u: AuthUser, @Query('scope') scope = 'REVIEW') {
    if (!['REVIEW', 'APPROVE', 'BOTH'].includes(scope)) throw new BadRequestException('scope không hợp lệ.');
    const need = scope === 'REVIEW' ? ['task:review'] : scope === 'APPROVE' ? ['task:approve'] : ['task:review', 'task:approve'];
    const rows = await this.prisma.user.findMany({ where: { organizationId: u.orgId, deletedAt: null, status: 'ACTIVE', userType: 'STAFF', id: { not: u.id }, AND: need.map((k) => ({ role: { permissions: { some: { permission: { key: k } } } } })) }, select: { id: true, fullName: true, role: { select: { name: true } } }, orderBy: { fullName: 'asc' }, take: 500 });
    return rows.map((r) => ({ id: r.id, fullName: r.fullName, role: r.role.name }));
  }

  @Post('delegations') @RequirePerms('task:view')
  async createDelegation(@CurrentUser() u: AuthUser, @Body() dto: DelegationDto) {
    const fromId = dto.fromUserId ?? u.id;
    if (fromId !== u.id && !u.permissions.has('workflow:manage')) throw new ForbiddenException('Bạn chỉ được tự ủy quyền cho người khác; ủy quyền thay người khác cần quyền quản lý workflow.');
    if (!isIsoDate(dto.startDate) || !isIsoDate(dto.endDate)) throw new BadRequestException('Ngày không hợp lệ (định dạng YYYY-MM-DD).');
    if (dto.endDate < dto.startDate) throw new BadRequestException('Ngày kết thúc không được trước ngày bắt đầu.');
    if (dto.endDate < today()) throw new BadRequestException('Ngày kết thúc đã qua.');
    if (dto.endDate > addDaysIso(dto.startDate, MAX_DELEG_DAYS - 1)) throw new BadRequestException(`Mỗi lần ủy quyền tối đa ${MAX_DELEG_DAYS} ngày.`);
    if (dto.toUserId === fromId) throw new BadRequestException('Không thể tự ủy quyền cho chính mình.');
    const need = dto.scope === 'REVIEW' ? ['task:review'] : dto.scope === 'APPROVE' ? ['task:approve'] : ['task:review', 'task:approve'];
    const [from, to] = await Promise.all([
      this.prisma.user.findFirst({ where: { id: fromId, organizationId: u.orgId, deletedAt: null, status: 'ACTIVE', userType: 'STAFF' }, select: { id: true, fullName: true } }),
      this.prisma.user.findFirst({ where: { id: dto.toUserId, organizationId: u.orgId, deletedAt: null, status: 'ACTIVE', userType: 'STAFF' }, select: { id: true, fullName: true } }),
    ]);
    if (!from) throw new NotFoundException('Người ủy quyền không tồn tại hoặc đã bị khóa.');
    if (!to) throw new BadRequestException('Người được ủy quyền không tồn tại hoặc đã bị khóa.');
    for (const perm of need) {
      const badTo = await this.engine.unableToAct(u.orgId, [to.id], perm); if (badTo.length) throw new BadRequestException(`${to.fullName} không có quyền ${perm === 'task:review' ? 'kiểm tra' : 'phê duyệt'} nên không thể nhận ủy quyền.`);
    }
    const start = toDate(dto.startDate); const end = toDate(dto.endDate);
    const clash = await this.prisma.approvalDelegation.count({ where: { organizationId: u.orgId, fromUserId: from.id, toUserId: to.id, revokedAt: null, startDate: { lte: end }, endDate: { gte: start }, scope: dto.scope === 'BOTH' ? undefined : { in: [dto.scope, 'BOTH'] } } });
    if (clash) throw new BadRequestException('Đã có ủy quyền cho người này trùng khoảng thời gian — hãy thu hồi ủy quyền cũ trước.');
    const active = await this.prisma.approvalDelegation.count({ where: { organizationId: u.orgId, fromUserId: from.id, revokedAt: null, endDate: { gte: toDate(today()) } } });
    if (active >= MAX_ACTIVE_DELEG) throw new BadRequestException(`Mỗi người chỉ có tối đa ${MAX_ACTIVE_DELEG} ủy quyền còn hiệu lực.`);
    const row = await this.prisma.approvalDelegation.create({ data: { organizationId: u.orgId, fromUserId: from.id, toUserId: to.id, scope: dto.scope, startDate: start, endDate: end, reason: dto.reason?.trim() || null, createdById: u.id }, include: { from: { select: { fullName: true } }, to: { select: { fullName: true } } } });
    this.access.invalidate(); this.engine.clear();
    await this.audit.record(u, { action: 'delegation.create', entityType: 'delegation', entityId: row.id, summary: `${from.fullName} ủy quyền ${dto.scope === 'REVIEW' ? 'kiểm tra' : dto.scope === 'APPROVE' ? 'phê duyệt' : 'kiểm tra + phê duyệt'} cho ${to.fullName} (${dto.startDate} → ${dto.endDate})`, after: { ...dto, fromUserId: from.id } });
    await this.notif.notify({ orgId: u.orgId, event: 'delegation.created', category: 'APPROVAL', userIds: [to.id], title: `${from.fullName} ủy quyền ${dto.scope === 'REVIEW' ? 'kiểm tra' : dto.scope === 'APPROVE' ? 'phê duyệt' : 'kiểm tra và phê duyệt'} cho bạn`, body: `Từ ${dto.startDate} đến ${dto.endDate}${dto.reason ? ` — ${dto.reason}` : ''}`, link: '/approvals', entityType: 'delegation', entityId: row.id, actorId: u.id, force: true }).catch(() => 0);
    return this.shape(row);
  }

  @Delete('delegations/:id') @RequirePerms('task:view')
  async revoke(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const d = await this.prisma.approvalDelegation.findFirst({ where: { id, organizationId: u.orgId } });
    if (!d) throw new NotFoundException('Không tìm thấy ủy quyền.');
    if (![d.fromUserId, d.toUserId, d.createdById].includes(u.id) && !u.permissions.has('workflow:manage')) throw new ForbiddenException('Bạn không có quyền thu hồi ủy quyền này.');
    if (d.revokedAt) return { ok: true };
    await this.prisma.approvalDelegation.update({ where: { id }, data: { revokedAt: new Date() } });
    this.access.invalidate(); this.engine.clear();
    await this.audit.record(u, { action: 'delegation.revoke', entityType: 'delegation', entityId: id, summary: 'Thu hồi ủy quyền kiểm tra/phê duyệt' });
    return { ok: true };
  }
}
