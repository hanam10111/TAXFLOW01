import { BadRequestException, Body, Controller, Delete, Get, Injectable, Logger, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { Prisma } from '@prisma/client';
import { ArrayMaxSize, IsArray, IsBoolean, IsDefined, IsIn, IsObject, IsOptional, IsString, IsUUID, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { AUTOMATION_ACTIONS, AUTOMATION_TRIGGERS, NOTIFY_RECIPIENTS, OPEN_STATUSES, TASK_STATUSES, TASK_STATUS_LABEL, addDays, diffDays, todayIn } from '@taxflow/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { SettingsService } from '../../common/settings.service';
import { NotificationsService } from '../../common/notifications.service';
import { WorkflowEngine } from '../tasks/workflow-engine.service';
import { AccessService } from '../../common/access.service';
import { AuthUser } from '../../common/auth.types';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { Events, TaskEventPayload } from '../../common/events';
import { PageQuery, pageOf, paging } from '../../common/pagination';
import { fmt } from '../../common/date.util';
import { TasksModule } from '../tasks/tasks.module';

const FIELDS = ['priority', 'status', 'taskTypeCode', 'taskTypeGroup', 'companyId', 'hasAssignee', 'hasReviewer', 'daysLeft'] as const;
const OPS = ['eq', 'neq', 'in', 'lte', 'gte'] as const;
const ACTIONS = Object.keys(AUTOMATION_ACTIONS);
const PRIORITIES = ['LOW', 'NORMAL', 'HIGH', 'URGENT'];

class Cond { @IsIn(FIELDS as any) field: string; @IsIn(OPS as any) op: string; @IsDefined() value: any; }
class Act { @IsIn(ACTIONS) type: string; @IsOptional() @IsObject() params?: Record<string, any>; }
class RuleBody {
  @IsString() @MinLength(2) @MaxLength(200) name: string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @IsIn(Object.keys(AUTOMATION_TRIGGERS)) trigger: string;
  @IsOptional() @IsObject() triggerConfig?: Record<string, any>;
  @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => Cond) conditions: Cond[];
  @IsArray() @ArrayMaxSize(10) @ValidateNested({ each: true }) @Type(() => Act) actions: Act[];
  @IsOptional() @IsBoolean() isActive?: boolean;
}
class RunQuery extends PageQuery { @IsOptional() @IsUUID() ruleId?: string; @IsOptional() @IsIn(['SUCCESS', 'SKIPPED', 'FAILED']) status?: string; }
class TaskRef { @IsUUID() taskId: string; }
class ToggleBody { @IsBoolean() isActive: boolean; }
const MAX_RULES = 100;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Ctx { orgId: string; taskId: string; trigger: string; dedupe: string; from?: string; to?: string; daysLeft?: number; via?: boolean }

@Injectable()
export class AutomationService {
  private log = new Logger('Automation');
  constructor(private prisma: PrismaService, private audit: AuditService, private notif: NotificationsService, private engine: WorkflowEngine, private settings: SettingsService, private events: EventEmitter2) {}

  // ───────── validation ─────────
  async validate(orgId: string, dto: RuleBody) {
    if (!dto.actions.length) throw new BadRequestException('Cần ít nhất một hành động.');
    if (dto.trigger === 'DEADLINE_APPROACHING' && !(Number.isInteger(dto.triggerConfig?.days) && dto.triggerConfig!.days >= 0 && dto.triggerConfig!.days <= 365)) throw new BadRequestException('Trigger "sắp đến hạn" cần số ngày (0–365).');
    if (dto.trigger === 'STATUS_CHANGED') for (const k of ['from', 'to']) if (dto.triggerConfig?.[k] && !(TASK_STATUSES as readonly string[]).includes(dto.triggerConfig[k])) throw new BadRequestException(`Trạng thái ${k === 'to' ? 'đích' : 'nguồn'} không hợp lệ.`);
    for (const c of dto.conditions) this.checkCondition(c);
    for (const a of dto.actions) {
      const p = a.params ?? {};
      if (a.type === 'NOTIFY') {
        if (!Array.isArray(p.recipients) || !p.recipients.length || p.recipients.some((r: string) => !(NOTIFY_RECIPIENTS as readonly string[]).includes(r))) throw new BadRequestException('Hành động thông báo cần danh sách người nhận hợp lệ.')
        if (!String(p.title ?? '').trim()) throw new BadRequestException('Hành động thông báo cần tiêu đề.');
      }
      if (a.type === 'SET_STATUS' && !(TASK_STATUSES as readonly string[]).includes(p.to)) throw new BadRequestException('Trạng thái đích không hợp lệ.');
      if (a.type === 'SET_PRIORITY' && !PRIORITIES.includes(p.priority)) throw new BadRequestException('Mức ưu tiên không hợp lệ.');
      if (a.type === 'ADD_TAG' && !(typeof p.tagId === 'string' && UUID_RE.test(p.tagId) && (await this.prisma.tag.count({ where: { id: p.tagId, organizationId: orgId } })))) throw new BadRequestException('Tag không tồn tại.');
      if (a.type === 'ASSIGN_REVIEWER') {
        if (!(typeof p.userId === 'string' && UUID_RE.test(p.userId) && (await this.prisma.user.count({ where: { id: p.userId, organizationId: orgId, deletedAt: null, userType: 'STAFF', status: 'ACTIVE' } })))) throw new BadRequestException('Người kiểm tra không hợp lệ.');
        if ((await this.engine.unableToAct(orgId, [p.userId], 'task:review')).length) throw new BadRequestException('Người được chọn không có quyền kiểm tra công việc.');
      }
    }
  }

  /** Điều kiện phải đúng kiểu theo từng trường (trước đây "in" với chuỗi, "≤" với chữ… được lưu rồi âm thầm không bao giờ khớp). */
  private checkCondition(c: Cond) {
    const ENUM: Record<string, readonly string[]> = { priority: PRIORITIES, status: TASK_STATUSES };
    const { field: f, op, value: v } = c;
    if (op === 'in' && (!Array.isArray(v) || !v.length || v.length > 50)) throw new BadRequestException('Điều kiện "thuộc" cần danh sách 1–50 giá trị.');
    const vals: any[] = op === 'in' ? v : [v];
    if (f === 'daysLeft') { if (!vals.every((x) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= 3650)) throw new BadRequestException('"Số ngày còn lại" phải là số.'); return; }
    if (op === 'lte' || op === 'gte') throw new BadRequestException('Chỉ so sánh ≤ / ≥ với "Số ngày còn lại".');
    if (f === 'hasAssignee' || f === 'hasReviewer') { if (op === 'in' || typeof v !== 'boolean') throw new BadRequestException('Điều kiện có/không phải là đúng hoặc sai.'); return; }
    if (ENUM[f]) { if (!vals.every((x) => ENUM[f].includes(x))) throw new BadRequestException(`Giá trị không hợp lệ cho "${f}".`); return; }
    if (f === 'companyId' && !vals.every((x) => typeof x === 'string' && UUID_RE.test(x))) throw new BadRequestException('Mã doanh nghiệp không hợp lệ.');
    if (!vals.every((x) => typeof x === 'string' && x.trim().length > 0 && x.length <= 100)) throw new BadRequestException(`Giá trị không hợp lệ cho "${f}".`);
  }

  // ───────── event listeners ─────────
  @OnEvent(Events.TASK_CREATED) onCreated(p: TaskEventPayload) { return this.safe({ orgId: p.orgId, taskId: p.taskId, trigger: 'TASK_CREATED', dedupe: 'created' }); }
  @OnEvent(Events.TASK_STATUS_CHANGED) async onStatus(p: TaskEventPayload & { auto?: boolean }) {
    if (p.auto) return; // chống vòng lặp: thay đổi do automation không kích hoạt lại automation
    const v = await this.prisma.task.findFirst({ where: { id: p.taskId, organizationId: p.orgId }, select: { version: true } });
    return this.safe({ orgId: p.orgId, taskId: p.taskId, trigger: 'STATUS_CHANGED', dedupe: `${p.from}>${p.to}@${v?.version}`, from: p.from, to: p.to });
  }
  @OnEvent(Events.TASK_OVERDUE) async onOverdue(p: TaskEventPayload) { return this.safe({ orgId: p.orgId, taskId: p.taskId, trigger: 'TASK_OVERDUE', dedupe: `od:${todayIn(await this.settings.tz(p.orgId))}`, daysLeft: p.daysLeft }); }
  @OnEvent(Events.TASK_DEADLINE_APPROACHING) onApproach(p: TaskEventPayload) { return this.safe({ orgId: p.orgId, taskId: p.taskId, trigger: 'DEADLINE_APPROACHING', dedupe: `dl:${p.daysLeft}`, daysLeft: p.daysLeft }); }
  @OnEvent(Events.DOCS_COMPLETE) onDocsComplete(p: TaskEventPayload) { return this.safe({ orgId: p.orgId, taskId: p.taskId, trigger: 'DOCS_COMPLETE', dedupe: `docs:${Date.now()}` }); }
  @OnEvent(Events.DOCUMENT_UPLOADED) async onDoc(p: { orgId: string; documentId: string }) {
    const d = await this.prisma.document.findFirst({ where: { id: p.documentId, organizationId: p.orgId }, select: { companyId: true, periodId: true } });
    if (!d?.companyId || !d.periodId) return;
    const tasks = await this.prisma.task.findMany({ where: { organizationId: p.orgId, companyId: d.companyId, periodId: d.periodId, deletedAt: null, status: { notIn: ['COMPLETED', 'LOCKED', 'CANCELLED'] } }, select: { id: true }, take: 50 });
    for (const t of tasks) await this.safe({ orgId: p.orgId, taskId: t.id, trigger: 'DOCUMENT_UPLOADED', dedupe: `doc:${p.documentId}` });
  }
  private async safe(c: Ctx) { try { await this.run(c); } catch (e) { this.log.error(`${c.trigger}: ${(e as Error).message}`); } }

  // ───────── engine ─────────
  async run(c: Ctx, opts: { onlyRuleId?: string; dryRun?: boolean } = {}) {
    const rules = await this.prisma.automationRule.findMany({ where: { organizationId: c.orgId, trigger: c.trigger, ...(opts.dryRun ? {} : { isActive: true }), deletedAt: null, ...(opts.onlyRuleId ? { id: opts.onlyRuleId } : {}) } });
    if (!rules.length) return [];
    const task = await this.prisma.task.findFirst({ where: { id: c.taskId, organizationId: c.orgId, deletedAt: null }, include: { taskType: { select: { code: true, group: true } }, company: { select: { status: true, deletedAt: true } }, period: { select: { isClosed: true } } } });
    if (!task) return [];
    const today = todayIn(await this.settings.tz(c.orgId));
    const out: any[] = [];
    for (const r of rules) {
      const cfg = (r.triggerConfig ?? {}) as any;
      const trigOk = !((r.trigger === 'DEADLINE_APPROACHING' && c.daysLeft !== cfg.days) || (r.trigger === 'STATUS_CHANGED' && ((cfg.to && cfg.to !== c.to) || (cfg.from && cfg.from !== c.from))));
      const conds = this.evaluate(task, (r.conditions as any[]) ?? [], c, today);
      const matches = trigOk && conds.every((x) => x.pass);
      if (opts.dryRun) { out.push({ ruleId: r.id, name: r.name, matches, triggerOk: trigOk, conditions: conds, wouldRun: matches ? (r.actions as any[]).map((a) => a.type) : [], blocked: this.frozen(task) }); continue; }
      if (!matches) continue;
      // Dedupe: mỗi (rule, việc, sự kiện) chỉ chạy một lần – chặn trùng & vòng lặp
      const claim = await this.prisma.automationRun.createMany({ data: [{ organizationId: c.orgId, ruleId: r.id, entityType: 'task', entityId: task.id, dedupeKey: c.dedupe, status: 'SUCCESS' }], skipDuplicates: true });
      if (!claim.count) continue;
      const msgs: string[] = []; let failed = false;
      for (const a of (r.actions as any[])) {
        try { msgs.push(await this.act(a, task, c)); } catch (e: any) { failed = true; msgs.push(`${a.type}: ${e?.response?.message ?? e?.message}`); }
      }
      await this.prisma.automationRun.updateMany({ where: { ruleId: r.id, entityId: task.id, dedupeKey: c.dedupe }, data: { status: failed ? 'FAILED' : msgs.every((m) => m.startsWith('Bỏ qua')) ? 'SKIPPED' : 'SUCCESS', message: msgs.join(' | ').slice(0, 1000) } });
      await this.prisma.automationRule.update({ where: { id: r.id }, data: { runCount: { increment: 1 }, lastRunAt: new Date() } });
      out.push({ ruleId: r.id, name: r.name, messages: msgs });
    }
    return out;
  }

  /** Lý do việc này không được tự động sửa (thông báo vẫn gửi bình thường). */
  frozen(t: any): string | null {
    if (['COMPLETED', 'LOCKED', 'CANCELLED'].includes(t.status)) return 'việc đã hoàn thành/khóa/hủy';
    if (t.period?.isClosed) return 'kỳ kê khai đã đóng';
    if (t.company && (t.company.deletedAt || t.company.status !== 'ACTIVE')) return 'doanh nghiệp không còn hoạt động';
    return null;
  }

  evaluate(t: any, conds: any[], c: Pick<Ctx, 'daysLeft'>, today: string) {
    return conds.map((cd) => {
      const v = { priority: t.priority, status: t.status, taskTypeCode: t.taskType.code, taskTypeGroup: t.taskType.group, companyId: t.companyId, hasAssignee: !!t.assigneeId, hasReviewer: !!t.reviewerId, daysLeft: c.daysLeft ?? diffDays(fmt(t.deadline)!, today) }[cd.field as string];
      let pass = false;
      switch (cd.op) {
        case 'eq': pass = v === cd.value; break; case 'neq': pass = v !== cd.value; break;
        case 'in': pass = Array.isArray(cd.value) && cd.value.includes(v); break;
        case 'lte': pass = typeof v === 'number' && v <= Number(cd.value); break; case 'gte': pass = typeof v === 'number' && v >= Number(cd.value); break;
      }
      return { field: cd.field, op: cd.op, value: cd.value, actual: v ?? null, pass };
    });
  }

  private async act(a: { type: string; params?: any }, task: any, c: Ctx): Promise<string> {
    const p = a.params ?? {}; const sys = { orgId: c.orgId, fullName: 'Automation' };
    const why = a.type === 'NOTIFY' ? null : this.frozen(task);
    if (why) return `Bỏ qua: ${why}`;
    switch (a.type) {
      case 'NOTIFY': {
        const ids = await this.notif.taskRecipients(c.orgId, task, p.recipients);
        const n = await this.notif.notify({ orgId: c.orgId, event: 'automation', category: 'SYSTEM', userIds: ids, title: String(p.title).replace('{{code}}', task.code), body: p.body ?? `${task.code} – ${task.title}`, link: `/tasks/${task.id}`, entityType: 'task', entityId: task.id, dedupeKey: `auto:${c.trigger}:${task.id}:${c.dedupe}:${p.title}`, force: true });
        return `Đã gửi ${n} thông báo`;
      }
      case 'SET_PRIORITY': {
        if (task.priority === p.priority) return 'Bỏ qua: ưu tiên đã đúng';
        await this.prisma.task.update({ where: { id: task.id }, data: { priority: p.priority, version: { increment: 1 } } });
        await this.prisma.taskEvent.create({ data: { organizationId: c.orgId, taskId: task.id, type: 'UPDATED', actorName: 'Automation', fromValue: task.priority, toValue: p.priority, note: 'Đổi ưu tiên tự động' } });
        await this.audit.record(sys, { action: 'automation.set_priority', entityType: 'task', entityId: task.id, companyId: task.companyId, summary: `Automation: ${task.code} ưu tiên ${task.priority} → ${p.priority}` });
        return `Ưu tiên → ${p.priority}`;
      }
      case 'ADD_TAG': {
        const r = await this.prisma.taskTag.createMany({ data: [{ taskId: task.id, tagId: p.tagId }], skipDuplicates: true });
        return r.count ? 'Đã gắn tag' : 'Bỏ qua: đã có tag';
      }
      case 'ASSIGN_REVIEWER': {
        if (task.reviewerId) return 'Bỏ qua: đã có người kiểm tra';
        await this.prisma.task.update({ where: { id: task.id }, data: { reviewerId: p.userId, version: { increment: 1 } } });
        await this.prisma.companyMember.createMany({ data: [{ organizationId: c.orgId, companyId: task.companyId, userId: p.userId, memberRole: 'REVIEWER' }], skipDuplicates: true });
        await this.audit.record(sys, { action: 'automation.assign_reviewer', entityType: 'task', entityId: task.id, companyId: task.companyId, summary: `Automation: gán người kiểm tra cho ${task.code}` });
        return 'Đã gán người kiểm tra';
      }
      case 'SET_STATUS': {
        // Automation KHÔNG được vượt rào workflow: phải có cạnh from→to và qua mọi cổng (hồ sơ/checklist/người kiểm tra).
        const to = p.to as any; const wf = await this.engine.workflowFor(c.orgId, task.workflowId);
        const edge = (wf.steps as any[]).find((s) => s.fromStatus === task.status && s.toStatus === to);
        if (!edge) return `Bỏ qua: không có đường chuyển ${TASK_STATUS_LABEL[task.status as keyof typeof TASK_STATUS_LABEL]} → ${TASK_STATUS_LABEL[to as keyof typeof TASK_STATUS_LABEL]}`;
        if (['COMPLETED', 'LOCKED'].includes(to) && (wf.requireReview || wf.requireApproval)) return 'Bỏ qua: workflow yêu cầu kiểm tra/phê duyệt, automation không được tự hoàn thành';
        const blocked = await this.engine.gate(task, to, wf); if (blocked) return `Bỏ qua: ${blocked}`;
        const r = await this.prisma.task.updateMany({ where: { id: task.id, organizationId: c.orgId, version: task.version }, data: { status: to, version: { increment: 1 }, ...(to === 'COMPLETED' ? { completedAt: new Date(), progress: 100 } : {}) } });
        if (!r.count) return 'Bỏ qua: việc vừa được cập nhật';
        await this.prisma.taskEvent.create({ data: { organizationId: c.orgId, taskId: task.id, type: 'STATUS_CHANGED', actorName: 'Automation', fromValue: task.status, toValue: to, note: 'Chuyển trạng thái tự động' } });
        await this.audit.record(sys, { action: 'automation.set_status', entityType: 'task', entityId: task.id, companyId: task.companyId, summary: `Automation: ${task.code} ${task.status} → ${to}` });
        this.events.emit(Events.TASK_STATUS_CHANGED, { orgId: c.orgId, taskId: task.id, from: task.status, to, auto: true });
        return `Trạng thái → ${to}`;
      }
      default: throw new BadRequestException('Hành động không hỗ trợ');
    }
  }
}

@ApiTags('automation') @ApiBearerAuth() @Controller('automation')
export class AutomationController {
  constructor(private prisma: PrismaService, private svc: AutomationService, private audit: AuditService, private access: AccessService, private settings: SettingsService) {}
  @Get('meta') @RequirePerms('automation:view') meta() { return { triggers: AUTOMATION_TRIGGERS, actions: AUTOMATION_ACTIONS, fields: FIELDS, ops: OPS, recipients: NOTIFY_RECIPIENTS, statuses: TASK_STATUSES }; }
  @Get('rules') @RequirePerms('automation:view') list(@CurrentUser() u: AuthUser) { return this.prisma.automationRule.findMany({ where: { organizationId: u.orgId, deletedAt: null }, orderBy: { createdAt: 'desc' } }); }
  @Post('rules') @RequirePerms('automation:manage')
  async create(@CurrentUser() u: AuthUser, @Body() dto: RuleBody) {
    await this.svc.validate(u.orgId, dto);
    if ((await this.prisma.automationRule.count({ where: { organizationId: u.orgId, deletedAt: null } })) >= MAX_RULES) throw new BadRequestException(`Tối đa ${MAX_RULES} quy tắc. Hãy xóa bớt quy tắc không dùng.`);
    const r = await this.prisma.automationRule.create({ data: { organizationId: u.orgId, name: dto.name.trim(), description: dto.description, trigger: dto.trigger, triggerConfig: (dto.triggerConfig ?? {}) as any, conditions: dto.conditions as any, actions: dto.actions as any, isActive: dto.isActive ?? true, createdById: u.id } });
    await this.audit.record(u, { action: 'automation.create', entityType: 'automation_rule', entityId: r.id, summary: `Tạo quy tắc automation "${r.name}"`, after: dto });
    return r;
  }
  @Put('rules/:id') @RequirePerms('automation:manage')
  async update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RuleBody) {
    if (!(await this.prisma.automationRule.count({ where: { id, organizationId: u.orgId, deletedAt: null } }))) throw new NotFoundException('Không tìm thấy quy tắc.');
    await this.svc.validate(u.orgId, dto);
    const r = await this.prisma.automationRule.update({ where: { id }, data: { name: dto.name.trim(), description: dto.description, trigger: dto.trigger, triggerConfig: (dto.triggerConfig ?? {}) as any, conditions: dto.conditions as any, actions: dto.actions as any, isActive: dto.isActive ?? true } });
    await this.audit.record(u, { action: 'automation.update', entityType: 'automation_rule', entityId: id, summary: `Sửa quy tắc automation "${r.name}"`, after: dto });
    return r;
  }
  @Patch('rules/:id/toggle') @RequirePerms('automation:manage')
  async toggle(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: ToggleBody) {
    const v = b.isActive;
    const r = await this.prisma.automationRule.updateMany({ where: { id, organizationId: u.orgId, deletedAt: null }, data: { isActive: !!v } });
    if (!r.count) throw new NotFoundException('Không tìm thấy quy tắc.');
    await this.audit.record(u, { action: 'automation.toggle', entityType: 'automation_rule', entityId: id, summary: `${v ? 'Bật' : 'Tắt'} quy tắc automation` });
    return { ok: true };
  }
  @Delete('rules/:id') @RequirePerms('automation:manage')
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const r = await this.prisma.automationRule.updateMany({ where: { id, organizationId: u.orgId, deletedAt: null }, data: { deletedAt: new Date(), isActive: false } });
    if (!r.count) throw new NotFoundException('Không tìm thấy quy tắc.');
    await this.audit.record(u, { action: 'automation.delete', entityType: 'automation_rule', entityId: id, summary: 'Xóa quy tắc automation' });
    return { ok: true };
  }
  /** Chạy thử (không thực thi): cho biết quy tắc có khớp công việc đã chọn hay không và từng điều kiện đúng/sai ra sao. */
  @Post('rules/:id/test') @RequirePerms('automation:manage')
  async test(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() b: TaskRef) {
    const r = await this.prisma.automationRule.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null } });
    if (!r) throw new NotFoundException('Không tìm thấy quy tắc.');
    await this.access.requireTask(u, b.taskId); // ngoài phạm vi dữ liệu → 404
    const res = await this.svc.run({ orgId: u.orgId, taskId: b.taskId, trigger: r.trigger, dedupe: 'test', daysLeft: (r.triggerConfig as any)?.days, to: (r.triggerConfig as any)?.to, from: (r.triggerConfig as any)?.from }, { onlyRuleId: id, dryRun: true });
    return { matches: res.some((x) => x.matches), detail: res };
  }
  /**
   * Xem trước: trong các việc ĐANG MỞ mà người dùng được thấy, bao nhiêu việc khớp điều kiện của quy tắc ngay lúc này
   * (không chạy hành động nào). Giúp biết quy tắc sẽ "đụng" tới bao nhiêu việc trước khi bật.
   */
  @Post('rules/:id/preview') @RequirePerms('automation:manage')
  async preview(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const r = await this.prisma.automationRule.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null } });
    if (!r) throw new NotFoundException('Không tìm thấy quy tắc.');
    const today = todayIn(await this.settings.tz(u.orgId)); const cfg = (r.triggerConfig ?? {}) as any;
    const where: Prisma.TaskWhereInput = { organizationId: u.orgId, deletedAt: null, status: { in: OPEN_STATUSES as any }, AND: [await this.access.taskWhere(u)] };
    if (r.trigger === 'DEADLINE_APPROACHING') where.deadline = new Date(`${addDays(today, Number(cfg.days))}T00:00:00Z`);
    if (r.trigger === 'TASK_OVERDUE') where.deadline = { lt: new Date(`${today}T00:00:00Z`) };
    if (r.trigger === 'STATUS_CHANGED' && cfg.to) where.status = cfg.to;
    const LIMIT = 5000;
    const tasks = await this.prisma.task.findMany({ where, take: LIMIT, orderBy: { deadline: 'asc' }, include: { taskType: { select: { code: true, group: true } }, company: { select: { name: true, status: true, deletedAt: true } }, period: { select: { isClosed: true } } } });
    const hit = tasks.filter((t) => this.svc.evaluate(t, (r.conditions as any[]) ?? [], {}, today).every((x) => x.pass));
    return {
      scanned: tasks.length, truncated: tasks.length >= LIMIT, matched: hit.length, frozen: hit.filter((t) => this.svc.frozen(t)).length,
      sample: hit.slice(0, 20).map((t) => ({ id: t.id, code: t.code, title: t.title, company: t.company.name, status: t.status, deadline: fmt(t.deadline), frozen: this.svc.frozen(t) })),
      note: r.trigger === 'DEADLINE_APPROACHING' || r.trigger === 'TASK_OVERDUE' || r.trigger === 'STATUS_CHANGED' ? undefined : 'Quy tắc này kích hoạt theo sự kiện nên con số chỉ mang tính tham khảo: những việc đang mở khớp điều kiện.',
    };
  }
  @Get('runs') @RequirePerms('automation:view')
  async runs(@CurrentUser() u: AuthUser, @Query() q: RunQuery) {
    const p = paging(q); const where: Prisma.AutomationRunWhereInput = { organizationId: u.orgId, ...(q.ruleId ? { ruleId: q.ruleId } : {}), ...(q.status ? { status: q.status as any } : {}) };
    const [items, total] = await Promise.all([this.prisma.automationRun.findMany({ where, orderBy: { createdAt: 'desc' }, take: p.take, skip: p.skip, include: { rule: { select: { name: true } } } }), this.prisma.automationRun.count({ where })]);
    const tasks = await this.prisma.task.findMany({ where: { organizationId: u.orgId, id: { in: [...new Set(items.filter((i) => i.entityType === 'task').map((i) => i.entityId))] } }, select: { id: true, code: true, title: true } });
    const by = new Map(tasks.map((t) => [t.id, t]));
    return pageOf(items.map((i) => ({ ...i, task: by.get(i.entityId) ?? null })), total, p);
  }
}

@Module({ imports: [TasksModule], controllers: [AutomationController], providers: [AutomationService], exports: [AutomationService] })
export class AutomationModule {}
