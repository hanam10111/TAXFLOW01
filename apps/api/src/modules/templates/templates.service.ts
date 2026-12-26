import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { computePeriod, addDays, todayIn } from '@taxflow/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { SettingsService } from '../../common/settings.service';
import { AuthUser } from '../../common/auth.types';
import { fmt } from '../../common/date.util';
import { PeriodsService } from '../tax-periods/tax-periods.module';
import { TasksService } from '../tasks/tasks.service';

export interface TemplateInput {
  name: string; titlePattern?: string; taskTypeId: string; checklistTemplateId?: string | null; recurrence: string;
  generateBase?: string; generateOffsetDays?: number; deadlineBase?: string; deadlineOffsetDays?: number; fixedMonth?: number | null; fixedDay?: number | null; fixedYearOffset?: number;
  priority?: string; assigneeStrategy?: string; reviewerStrategy?: string; approverStrategy?: string; defaultAssigneeId?: string | null; defaultReviewerId?: string | null; defaultApproverId?: string | null;
  scopeMode?: string; tagIds?: string[]; companyIds?: string[]; isActive?: boolean;
}
const PERIOD_OF: Record<string, 'MONTH' | 'QUARTER' | 'HALF_YEAR' | 'YEAR' | undefined> = { MONTHLY: 'MONTH', QUARTERLY: 'QUARTER', HALF_YEARLY: 'HALF_YEAR', YEARLY: 'YEAR', ONCE: undefined };
const clampDay = (y: number, m: number, d: number) => Math.min(d, new Date(Date.UTC(y, m, 0)).getUTCDate());

@Injectable()
export class TemplatesService {
  private log = new Logger('Templates');
  constructor(private prisma: PrismaService, private audit: AuditService, private settings: SettingsService, private periods: PeriodsService, private tasks: TasksService) {}

  private include = { taskType: { select: { id: true, name: true, group: true } }, companies: { select: { companyId: true, company: { select: { name: true } } } }, checklistTemplate: { select: { id: true, name: true } } } as const;
  private shape(t: any) { return { ...t, companyIds: t.companies?.map((c: any) => c.companyId) ?? [], companyNames: Object.fromEntries((t.companies ?? []).map((c: any) => [c.companyId, c.company?.name ?? ''])), companies: undefined, lastGeneratedAt: t.lastGeneratedAt }; }

  async list(u: AuthUser) {
    const rows = await this.prisma.taskTemplate.findMany({ where: { organizationId: u.orgId, deletedAt: null }, orderBy: { name: 'asc' }, include: { ...this.include, _count: { select: { tasks: true } } } });
    return rows.map((r) => ({ ...this.shape(r), generatedTasks: r._count.tasks }));
  }
  private async validate(u: AuthUser, dto: TemplateInput) {
    if (!(await this.prisma.taskType.count({ where: { id: dto.taskTypeId, organizationId: u.orgId, deletedAt: null } }))) throw new BadRequestException('Loại công việc không hợp lệ.');
    if (!PERIOD_OF[dto.recurrence] && dto.recurrence !== 'ONCE') throw new BadRequestException('Chu kỳ không hợp lệ.');
    if (dto.deadlineBase === 'FIXED' && (!dto.fixedMonth || !dto.fixedDay)) throw new BadRequestException('Deadline cố định cần tháng và ngày.');
    if (dto.fixedMonth && (dto.fixedMonth < 1 || dto.fixedMonth > 12)) throw new BadRequestException('Tháng cố định không hợp lệ.');
    if (dto.fixedDay && (dto.fixedDay < 1 || dto.fixedDay > 31)) throw new BadRequestException('Ngày cố định không hợp lệ.');
    const users = [dto.defaultAssigneeId, dto.defaultReviewerId, dto.defaultApproverId].filter(Boolean) as string[];
    if (users.length && (await this.prisma.user.count({ where: { id: { in: users }, organizationId: u.orgId, deletedAt: null, userType: 'STAFF' } })) !== new Set(users).size) throw new BadRequestException('Nhân viên mặc định không hợp lệ.');
    if (dto.scopeMode === 'SELECTED' && !dto.companyIds?.length) throw new BadRequestException('Chọn ít nhất một doanh nghiệp áp dụng.');
    if (dto.scopeMode === 'BY_TAG' && !dto.tagIds?.length) throw new BadRequestException('Chọn ít nhất một tag áp dụng.');
    if (dto.companyIds?.length && (await this.prisma.company.count({ where: { id: { in: dto.companyIds }, organizationId: u.orgId, deletedAt: null } })) !== new Set(dto.companyIds).size) throw new BadRequestException('Doanh nghiệp áp dụng không hợp lệ.');
  }
  async save(u: AuthUser, id: string | null, dto: TemplateInput) {
    await this.validate(u, dto);
    const { companyIds, ...rest } = dto;
    const data = { ...rest, name: dto.name.trim(), tagIds: dto.tagIds ?? [] } as any;
    const out = await this.prisma.$transaction(async (tx) => {
      let t;
      if (id) {
        if (!(await tx.taskTemplate.count({ where: { id, organizationId: u.orgId, deletedAt: null } }))) throw new NotFoundException('Không tìm thấy template.');
        t = await tx.taskTemplate.update({ where: { id }, data });
        await tx.taskTemplateCompany.deleteMany({ where: { templateId: id } });
      } else t = await tx.taskTemplate.create({ data: { ...data, organizationId: u.orgId } });
      if (dto.scopeMode === 'SELECTED' && companyIds?.length) await tx.taskTemplateCompany.createMany({ data: [...new Set(companyIds)].map((companyId) => ({ templateId: t.id, companyId, organizationId: u.orgId })) });
      return t;
    });
    await this.audit.record(u, { action: id ? 'template.update' : 'template.create', entityType: 'template', entityId: out.id, summary: `${id ? 'Cập nhật' : 'Tạo'} template công việc "${out.name}"`, after: dto });
    return this.shape(await this.prisma.taskTemplate.findFirstOrThrow({ where: { id: out.id }, include: this.include }));
  }
  async remove(u: AuthUser, id: string) {
    const t = await this.prisma.taskTemplate.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null } });
    if (!t) throw new NotFoundException('Không tìm thấy template.');
    await this.prisma.taskTemplate.update({ where: { id }, data: { deletedAt: new Date(), isActive: false } });
    await this.audit.record(u, { action: 'template.delete', entityType: 'template', entityId: id, summary: `Xóa template "${t.name}"` });
    return { ok: true };
  }

  // ───────────── deadline / assignment rules ─────────────
  computeDeadline(t: { deadlineBase: string; deadlineOffsetDays: number; fixedMonth: number | null; fixedDay: number | null; fixedYearOffset: number }, period: { startDate: Date; endDate: Date; year: number }): string {
    if (t.deadlineBase === 'FIXED') {
      const y = period.year + t.fixedYearOffset; const m = t.fixedMonth!;
      return `${y}-${String(m).padStart(2, '0')}-${String(clampDay(y, m, t.fixedDay!)).padStart(2, '0')}`;
    }
    return addDays(fmt(t.deadlineBase === 'PERIOD_START' ? period.startDate : period.endDate)!, t.deadlineOffsetDays);
  }
  private pick(members: { userId: string; memberRole: string }[], role: string) { return members.find((m) => m.memberRole === role)?.userId ?? null; }
  private resolveUser(strategy: string, fixed: string | null, members: { userId: string; memberRole: string }[], roles: string[]) {
    if (strategy === 'NONE') return null;
    if (strategy === 'USER') return fixed;
    for (const r of roles) { const id = this.pick(members, r); if (id) return id; }
    return null;
  }

  private async targetCompanies(orgId: string, t: any, period: { startDate: Date; endDate: Date }) {
    const base: Prisma.CompanyWhereInput = { organizationId: orgId, deletedAt: null, status: 'ACTIVE', isLocked: false, AND: [{ OR: [{ serviceStartDate: null }, { serviceStartDate: { lte: period.endDate } }] }, { OR: [{ serviceEndDate: null }, { serviceEndDate: { gte: period.startDate } }] }] };
    if (t.scopeMode === 'SELECTED') base.id = { in: (await this.prisma.taskTemplateCompany.findMany({ where: { templateId: t.id }, select: { companyId: true } })).map((c) => c.companyId) };
    if (t.scopeMode === 'BY_TAG') base.tags = { some: { tagId: { in: t.tagIds } } };
    return this.prisma.company.findMany({ where: base, select: { id: true, code: true, name: true, members: { select: { userId: true, memberRole: true } } } });
  }

  /** Sinh việc từ template cho một kỳ. dryRun=true chỉ đếm. Idempotent nhờ unique index (template, công ty, kỳ). */
  async generate(orgId: string, templateId: string, periodId: string, opts: { actor?: AuthUser | null; dryRun?: boolean } = {}) {
    const t = await this.prisma.taskTemplate.findFirst({ where: { id: templateId, organizationId: orgId, deletedAt: null }, include: { taskType: true } });
    if (!t) throw new NotFoundException('Không tìm thấy template.');
    const period = await this.prisma.taxPeriod.findFirst({ where: { id: periodId, organizationId: orgId, deletedAt: null } });
    if (!period) throw new BadRequestException('Kỳ kê khai không tồn tại.');
    const expected = PERIOD_OF[t.recurrence];
    if (expected && period.type !== expected) throw new BadRequestException(`Template chu kỳ ${t.recurrence} chỉ áp dụng cho kỳ loại ${expected}.`);
    const deadline = this.computeDeadline(t as any, period);
    const companies = await this.targetCompanies(orgId, t, period);
    const existing = new Set((await this.prisma.task.findMany({ where: { organizationId: orgId, templateId, periodId, deletedAt: null }, select: { companyId: true } })).map((x) => x.companyId));
    const res = { template: t.name, period: period.label, deadline, candidates: companies.length, created: 0, skippedExisting: 0, withoutAssignee: 0, errors: [] as { company: string; error: string }[], sample: [] as any[] };
    for (const c of companies) {
      if (existing.has(c.id)) { res.skippedExisting++; continue; }
      const assigneeId = this.resolveUser(t.assigneeStrategy, t.defaultAssigneeId, c.members, t.assigneeStrategy === 'COMPANY_ASSISTANT' ? ['ASSISTANT', 'PRIMARY'] : ['PRIMARY', 'ASSISTANT']);
      const reviewerId = this.resolveUser(t.reviewerStrategy, t.defaultReviewerId, c.members, ['REVIEWER']);
      const approverId = this.resolveUser(t.approverStrategy, t.defaultApproverId, c.members, ['APPROVER']);
      if (!assigneeId) res.withoutAssignee++;
      const title = t.titlePattern.replace('{{taskType}}', t.taskType.name).replace('{{period}}', period.label).replace('{{company}}', c.name).replace('{{code}}', c.code);
      if (opts.dryRun) { res.created++; if (res.sample.length < 5) res.sample.push({ company: c.name, title, deadline, assigneeId, reviewerId, approverId }); continue; }
      try {
        const ctx = { orgId, actor: opts.actor ?? null, actorName: 'Template tự động' };
        const task = await this.tasks.createCore(ctx, { title, companyId: c.id, periodId, taskTypeId: t.taskTypeId, deadline, assigneeId: assigneeId ?? undefined, reviewerId: reviewerId ?? undefined, approverId: approverId ?? undefined, priority: t.priority, checklistTemplateId: t.checklistTemplateId ?? undefined, templateId: t.id } as any);
        await this.tasks.afterCreate(ctx, task);
        res.created++;
      } catch (e: any) {
        if (e?.code === 'P2002') res.skippedExisting++; // đua đồng thời: đã có
        else res.errors.push({ company: c.name, error: e?.response?.message ?? e?.message ?? 'Lỗi' });
      }
    }
    if (!opts.dryRun) {
      await this.prisma.taskTemplate.update({ where: { id: t.id }, data: { lastGeneratedAt: new Date() } });
      if (res.created || res.errors.length) await this.audit.record(opts.actor ?? { orgId, fullName: 'Template tự động' }, { action: 'template.generate', entityType: 'template', entityId: t.id, summary: `Template "${t.name}" – ${period.label}: tạo ${res.created} việc, bỏ qua ${res.skippedExisting}, lỗi ${res.errors.length}`, after: { created: res.created, errors: res.errors.length } });
    }
    return res;
  }

  /** Chạy theo lịch: với mỗi template đang bật, sinh việc cho các kỳ đã đến hạn sinh trong 45 ngày gần nhất. */
  async runDue(orgId?: string, now = new Date()) {
    const out: any[] = [];
    const templates = await this.prisma.taskTemplate.findMany({ where: { isActive: true, deletedAt: null, ...(orgId ? { organizationId: orgId } : {}) } });
    for (const t of templates) {
      const type = PERIOD_OF[t.recurrence]; if (!type) continue;
      const tz = await this.settings.tz(t.organizationId);
      const t0 = todayIn(tz, now); const y = +t0.slice(0, 4);
      for (const year of [y - 1, y, y + 1]) {
        const specs = type === 'MONTH' ? Array.from({ length: 12 }, (_, i) => computePeriod('MONTH', year, i + 1)) : type === 'QUARTER' ? [1, 2, 3, 4].map((q) => computePeriod('QUARTER', year, q)) : type === 'HALF_YEAR' ? [1, 2].map((h) => computePeriod('HALF_YEAR', year, h)) : [computePeriod('YEAR', year, 1)];
        for (const s of specs) {
          const trigger = addDays(t.generateBase === 'PERIOD_START' ? s.startDate : s.endDate, t.generateOffsetDays);
          if (trigger > t0 || trigger < addDays(t0, -45)) continue;
          const p = await this.periods.ensure(t.organizationId, s);
          if (p.isClosed) continue;
          try { out.push(await this.generate(t.organizationId, t.id, p.id)); } catch (e) { this.log.error(`Template ${t.id}: ${(e as Error).message}`); }
        }
      }
    }
    return out;
  }
}
