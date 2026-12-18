import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Module, NotFoundException, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { TASK_STATUSES, TASK_STATUS_LABEL } from '@taxflow/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser } from '../../common/auth.types';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { WorkflowEngine } from '../tasks/workflow-engine.service';
import { TasksModule } from '../tasks/tasks.module';
import { ApprovalsController } from './approvals.controller';
import { analyseGraph, effectiveEdges, label } from '../tasks/workflow-graph';

const ACTORS = ['ASSIGNEE', 'REVIEWER', 'APPROVER', 'ASSIGNER', 'MANAGER', 'ADMIN'];
const CONDS = ['REQUIRES_REVIEW', 'NO_REVIEW', 'REQUIRES_APPROVAL', 'NO_APPROVAL'];
class StepBody {
  @IsIn(TASK_STATUSES as any) fromStatus: string;
  @IsIn(TASK_STATUSES as any) toStatus: string;
  @IsArray() @ArrayNotEmpty() @IsIn(ACTORS, { each: true }) actors: string[];
  @IsOptional() @IsArray() @IsIn(CONDS, { each: true }) conditions?: string[];
  @IsOptional() @IsBoolean() requireNote?: boolean;
}
class WorkflowBody {
  @IsString() @MinLength(2) @MaxLength(150) name: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsBoolean() requireReview: boolean;
  @IsBoolean() requireApproval: boolean;
  @IsBoolean() requireDocuments: boolean;
  @IsBoolean() requireChecklist: boolean;
  @IsOptional() @IsBoolean() separateDuties?: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(24 * 60) slaHours?: number | null;
  @IsOptional() @IsUUID() id?: string; // chỉ dùng cho /workflows/check: kiểm tra tác động lên workflow đang có
  @IsOptional() @IsArray() @ArrayMaxSize(80) @ValidateNested({ each: true }) @Type(() => StepBody) steps?: StepBody[];
}

@ApiTags('workflows') @ApiBearerAuth() @Controller('workflows')
export class WorkflowsController {
  constructor(private prisma: PrismaService, private audit: AuditService, private engine: WorkflowEngine) {}

  @Get('meta') @RequirePerms('workflow:view') meta() { return { statuses: TASK_STATUSES.map((s) => ({ key: s, label: TASK_STATUS_LABEL[s] })), actors: ACTORS, conditions: CONDS }; }

  @Get() @RequirePerms('workflow:view')
  async list(@CurrentUser() u: AuthUser) {
    const rows = await this.prisma.workflow.findMany({ where: { organizationId: u.orgId, deletedAt: null }, orderBy: [{ isDefault: 'desc' }, { name: 'asc' }], include: { steps: { orderBy: { sortOrder: 'asc' } }, _count: { select: { taskTypes: true } } } });
    // dạng đồ thị cho workflow builder: nodes = trạng thái, edges = bước chuyển
    const open = await this.prisma.task.groupBy({ by: ['workflowId'], where: { organizationId: u.orgId, deletedAt: null, workflowId: { in: rows.map((r) => r.id) }, status: { notIn: ['COMPLETED', 'CANCELLED', 'LOCKED'] } }, _count: { _all: true } });
    const openBy = new Map(open.map((o) => [o.workflowId, o._count._all]));
    return rows.map((w) => ({ ...w, openTaskCount: openBy.get(w.id) ?? 0, taskTypeCount: w._count.taskTypes, graph: { nodes: TASK_STATUSES.map((s) => ({ id: s, label: TASK_STATUS_LABEL[s] })), edges: w.steps.map((s) => ({ id: s.id, from: s.fromStatus, to: s.toStatus, actors: s.actors, conditions: s.conditions, requireNote: s.requireNote })) } }));
  }

  /** Quy tắc cứng: workflow luôn phải đi được tới COMPLETED và không có trạng thái "ngõ cụt"; trạng thái cuối không có cạnh đi ra. */
  private validateSteps(w: WorkflowBody) {
    const steps = w.steps ?? []; const seen = new Set<string>();
    if (!steps.length) throw new BadRequestException('Workflow phải có ít nhất một bước chuyển trạng thái.');
    for (const s of steps) {
      if (s.fromStatus === s.toStatus) throw new BadRequestException('Bước chuyển không được trỏ về chính nó.');
      const k = `${s.fromStatus}>${s.toStatus}`; if (seen.has(k)) throw new BadRequestException(`Trùng bước chuyển ${k}.`); seen.add(k);
    }
    if (w.requireReview && steps.some((s) => s.toStatus === 'COMPLETED' && s.actors.includes('ASSIGNEE') && s.fromStatus !== 'WAITING_REVIEW' && s.fromStatus !== 'WAITING_APPROVAL' && !(s.conditions ?? []).some((c) => c === 'NO_REVIEW')))
      throw new BadRequestException('Workflow yêu cầu kiểm tra: nhân viên thực hiện không được phép hoàn thành trực tiếp.');
    const g = analyseGraph(steps.map((s) => ({ fromStatus: s.fromStatus, toStatus: s.toStatus, conditions: s.conditions })), { requireReview: w.requireReview, requireApproval: w.requireApproval });
    if (!g.reachable.has('COMPLETED')) throw new BadRequestException('Workflow phải có đường đi từ "Chưa bắt đầu" tới "Hoàn thành" (theo cấu hình kiểm tra/phê duyệt hiện tại).');
    if (g.deadEnds.length) throw new BadRequestException(`Trạng thái ngõ cụt (việc rơi vào sẽ không đi tiếp được tới Hoàn thành/Hủy): ${g.deadEnds.map(label).join(', ')}. Hãy thêm bước đi tiếp từ các trạng thái này.`);
  }

  /** Việc ĐANG CHẠY sẽ bị kẹt nếu áp cấu hình mới (trạng thái hiện tại không còn đường tới Hoàn thành/Hủy). */
  private async stranded(orgId: string, id: string, w: WorkflowBody) {
    const g = analyseGraph((w.steps ?? []).map((s) => ({ fromStatus: s.fromStatus, toStatus: s.toStatus, conditions: s.conditions })), { requireReview: w.requireReview, requireApproval: w.requireApproval });
    const rows = await this.prisma.task.groupBy({ by: ['status'], where: { organizationId: orgId, workflowId: id, deletedAt: null, status: { notIn: ['COMPLETED', 'CANCELLED', 'LOCKED'] } }, _count: { _all: true } });
    return rows.filter((r) => !g.canFinish.has(r.status)).map((r) => ({ status: r.status, label: label(r.status), count: r._count._all }));
  }
  private strandedError(list: Array<{ label: string; count: number }>) {
    return new ConflictException({ message: `Không thể áp cấu hình này: ${list.map((x) => `${x.count} việc đang ở "${x.label}"`).join('; ')} sẽ bị kẹt (không còn bước đi tiếp). Hãy giữ lại bước đi ra từ các trạng thái đó hoặc chuyển các việc ấy trước.`, code: 'WORKFLOW_STRANDS_TASKS', stranded: list });
  }

  /** Kiểm tra trước khi lưu (không ghi): lỗi cấu hình + số việc đang chạy sẽ bị kẹt + số việc đang dùng workflow. */
  @Post('check') @RequirePerms('workflow:manage')
  async check(@CurrentUser() u: AuthUser, @Body() dto: WorkflowBody) {
    let error: string | undefined;
    try { this.validateSteps(dto); } catch (e: any) { error = e?.response?.message ?? e.message; }
    let stranded: any[] = []; let inUse = 0;
    if (dto.id) {
      if (!(await this.prisma.workflow.count({ where: { id: dto.id, organizationId: u.orgId, deletedAt: null } }))) throw new NotFoundException('Không tìm thấy workflow.');
      if (!error) stranded = await this.stranded(u.orgId, dto.id, dto);
      inUse = await this.prisma.task.count({ where: { organizationId: u.orgId, workflowId: dto.id, deletedAt: null, status: { notIn: ['COMPLETED', 'CANCELLED', 'LOCKED'] } } });
    }
    const edges = effectiveEdges((dto.steps ?? []).map((s) => ({ fromStatus: s.fromStatus, toStatus: s.toStatus, conditions: s.conditions })), { requireReview: dto.requireReview, requireApproval: dto.requireApproval }).length;
    return { ok: !error && !stranded.length, error, stranded, openTasks: inUse, effectiveSteps: edges, totalSteps: (dto.steps ?? []).length };
  }

  @Post() @RequirePerms('workflow:manage')
  async create(@CurrentUser() u: AuthUser, @Body() dto: WorkflowBody) {
    this.validateSteps(dto);
    const w = await this.prisma.workflow.create({ data: { organizationId: u.orgId, name: dto.name.trim(), description: dto.description, requireReview: dto.requireReview, requireApproval: dto.requireApproval, requireDocuments: dto.requireDocuments, requireChecklist: dto.requireChecklist, separateDuties: !!dto.separateDuties, slaHours: dto.slaHours ?? null, steps: { create: (dto.steps ?? []).map((s, i) => ({ fromStatus: s.fromStatus as any, toStatus: s.toStatus as any, actors: s.actors, conditions: s.conditions ?? [], requireNote: !!s.requireNote, sortOrder: i })) } } });
    await this.audit.record(u, { action: 'workflow.create', entityType: 'workflow', entityId: w.id, summary: `Tạo workflow "${w.name}"`, after: dto });
    return w;
  }

  @Put(':id') @RequirePerms('workflow:manage')
  async update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: WorkflowBody) {
    const cur = await this.prisma.workflow.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null }, include: { steps: true } });
    if (!cur) throw new NotFoundException('Không tìm thấy workflow.');
    // không gửi `steps` = giữ nguyên các bước hiện có (chỉ đổi cờ/tên) — vẫn kiểm tra đồ thị với cờ mới
    const eff: WorkflowBody = { ...dto, steps: dto.steps ?? cur.steps.map((s) => ({ fromStatus: s.fromStatus, toStatus: s.toStatus, actors: s.actors, conditions: s.conditions, requireNote: s.requireNote })) };
    this.validateSteps(eff);
    const stranded = await this.stranded(u.orgId, id, eff);
    if (stranded.length) throw this.strandedError(stranded);
    const key = (x: { fromStatus: string; toStatus: string; actors: string[]; conditions?: string[]; requireNote?: boolean }) => `${x.fromStatus}>${x.toStatus}|${[...x.actors].sort()}|${[...(x.conditions ?? [])].sort()}|${!!x.requireNote}`;
    const oldK = new Set(cur.steps.map(key)); const newK = new Set((eff.steps ?? []).map(key));
    const added = [...newK].filter((k) => !oldK.has(k)).length; const removed = [...oldK].filter((k) => !newK.has(k)).length;
    await this.prisma.$transaction(async (tx) => {
      await tx.workflow.update({ where: { id }, data: { name: dto.name.trim(), description: dto.description, requireReview: dto.requireReview, requireApproval: dto.requireApproval, requireDocuments: dto.requireDocuments, requireChecklist: dto.requireChecklist, ...(dto.separateDuties !== undefined && { separateDuties: dto.separateDuties }), ...(dto.slaHours !== undefined && { slaHours: dto.slaHours }) } });
      if (dto.steps) {
        await tx.workflowStep.deleteMany({ where: { workflowId: id } });
        await tx.workflowStep.createMany({ data: dto.steps.map((s, i) => ({ workflowId: id, fromStatus: s.fromStatus as any, toStatus: s.toStatus as any, actors: s.actors, conditions: s.conditions ?? [], requireNote: !!s.requireNote, sortOrder: i })) });
      }
    });
    this.engine.clear();
    await this.audit.record(u, { action: 'workflow.update', entityType: 'workflow', entityId: id, summary: `Cập nhật workflow "${dto.name}" (kiểm tra=${dto.requireReview}, duyệt=${dto.requireApproval}, 4 mắt=${dto.separateDuties ?? cur.separateDuties}; +${added}/-${removed} bước)`, before: { requireReview: cur.requireReview, requireApproval: cur.requireApproval, requireDocuments: cur.requireDocuments, requireChecklist: cur.requireChecklist, separateDuties: cur.separateDuties, slaHours: cur.slaHours, steps: cur.steps.length }, after: { ...dto, steps: undefined, stepCount: eff.steps?.length, stepsAdded: added, stepsRemoved: removed } });
    return { ok: true, stepsAdded: added, stepsRemoved: removed };
  }

  @Post(':id/default') @RequirePerms('workflow:manage')
  async setDefault(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    if (!(await this.prisma.workflow.count({ where: { id, organizationId: u.orgId, deletedAt: null } }))) throw new NotFoundException('Không tìm thấy workflow.');
    await this.prisma.$transaction([this.prisma.workflow.updateMany({ where: { organizationId: u.orgId }, data: { isDefault: false } }), this.prisma.workflow.update({ where: { id }, data: { isDefault: true } })]);
    this.engine.clear();
    await this.audit.record(u, { action: 'workflow.default', entityType: 'workflow', entityId: id, summary: 'Đặt workflow mặc định' });
    return { ok: true };
  }

  @Delete(':id') @RequirePerms('workflow:manage')
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const w = await this.prisma.workflow.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null }, include: { _count: { select: { taskTypes: true } } } });
    if (!w) throw new NotFoundException('Không tìm thấy workflow.');
    if (w.isDefault) throw new BadRequestException('Không thể xóa workflow mặc định.');
    if (w._count.taskTypes || (await this.prisma.task.count({ where: { organizationId: u.orgId, workflowId: id } }))) throw new BadRequestException('Workflow đang được sử dụng.');
    await this.prisma.workflow.update({ where: { id }, data: { deletedAt: new Date() } });
    this.engine.clear();
    await this.audit.record(u, { action: 'workflow.delete', entityType: 'workflow', entityId: id, summary: `Xóa workflow "${w.name}"` });
    return { ok: true };
  }
}

@Module({ imports: [TasksModule], controllers: [WorkflowsController, ApprovalsController] })
export class WorkflowsModule {}
