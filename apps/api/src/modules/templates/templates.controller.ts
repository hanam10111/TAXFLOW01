import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { AuthUser } from '../../common/auth.types';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { TemplatesService } from './templates.service';

class TemplateBody {
  @IsString() @MinLength(2) @MaxLength(200) name: string;
  @IsOptional() @IsString() @MaxLength(300) titlePattern?: string;
  @IsUUID() taskTypeId: string;
  @IsOptional() @IsUUID() checklistTemplateId?: string | null;
  @IsIn(['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY', 'ONCE']) recurrence: string;
  @IsOptional() @IsIn(['PERIOD_START', 'PERIOD_END']) generateBase?: string;
  @IsOptional() @IsInt() @Min(-60) @Max(365) generateOffsetDays?: number;
  @IsOptional() @IsIn(['PERIOD_START', 'PERIOD_END', 'FIXED']) deadlineBase?: string;
  @IsOptional() @IsInt() @Min(-365) @Max(730) deadlineOffsetDays?: number;
  @IsOptional() @IsInt() fixedMonth?: number | null;
  @IsOptional() @IsInt() fixedDay?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(5) fixedYearOffset?: number;
  @IsOptional() @IsIn(['LOW', 'NORMAL', 'HIGH', 'URGENT']) priority?: string;
  @IsOptional() @IsIn(['COMPANY_PRIMARY', 'COMPANY_ASSISTANT', 'USER', 'NONE']) assigneeStrategy?: string;
  @IsOptional() @IsIn(['COMPANY_REVIEWER', 'USER', 'NONE']) reviewerStrategy?: string;
  @IsOptional() @IsIn(['COMPANY_APPROVER', 'USER', 'NONE']) approverStrategy?: string;
  @IsOptional() @IsUUID() defaultAssigneeId?: string | null;
  @IsOptional() @IsUUID() defaultReviewerId?: string | null;
  @IsOptional() @IsUUID() defaultApproverId?: string | null;
  @IsOptional() @IsIn(['ALL_ACTIVE', 'SELECTED', 'BY_TAG']) scopeMode?: string;
  @IsOptional() @IsArray() @IsUUID(undefined, { each: true }) tagIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(5000) @IsUUID(undefined, { each: true }) companyIds?: string[];
  @IsOptional() @IsBoolean() isActive?: boolean;
}
class GenerateBody { @IsUUID() periodId: string; }

class ReqDocBody { @IsUUID() categoryId: string; @IsString() @MaxLength(200) label: string; @IsOptional() @IsBoolean() isMandatory?: boolean; }
class TaskTypeBody {
  @Matches(/^[A-Z0-9_]{2,40}$/, { message: 'Mã gồm chữ in hoa, số, gạch dưới.' }) code: string;
  @IsString() @MinLength(2) @MaxLength(200) name: string;
  @IsIn(['GTGT', 'TNCN', 'TNDN', 'HDDT', 'BCTC', 'QUYET_TOAN', 'LAO_DONG', 'BHXH', 'KE_TOAN', 'NGAN_HANG', 'CONG_NO', 'KHAC']) group: string;
  @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/) color?: string;
  @IsOptional() @IsUUID() workflowId?: string | null;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsInt() sortOrder?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => ReqDocBody) requiredDocs?: ReqDocBody[];
}
class CategoryBody {
  @IsString() @MinLength(2) @MaxLength(100) name: string;
  @IsOptional() @IsBoolean() requiresPeriod?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @IsString({ each: true }) keywords?: string[];
  @IsOptional() @IsInt() sortOrder?: number;
}

@ApiTags('templates') @ApiBearerAuth() @Controller()
export class TemplatesController {
  constructor(private svc: TemplatesService, private prisma: PrismaService, private audit: AuditService) {}

  @Get('task-templates') @RequirePerms('template:view') list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }
  @Post('task-templates') @RequirePerms('template:manage') create(@CurrentUser() u: AuthUser, @Body() dto: TemplateBody) { return this.svc.save(u, null, dto as any); }
  @Put('task-templates/:id') @RequirePerms('template:manage') update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TemplateBody) { return this.svc.save(u, id, dto as any); }
  @Delete('task-templates/:id') @RequirePerms('template:manage') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.remove(u, id); }
  @Post('task-templates/run-due') @RequirePerms('template:manage') runDue(@CurrentUser() u: AuthUser) { return this.svc.runDue(u.orgId); }
  @Post('task-templates/:id/preview') @RequirePerms('template:manage') preview(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: GenerateBody) { return this.svc.generate(u.orgId, id, dto.periodId, { dryRun: true }); }
  @Post('task-templates/:id/generate') @RequirePerms('template:manage', 'task:create') generate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: GenerateBody) { return this.svc.generate(u.orgId, id, dto.periodId, { actor: u }); }

  // ───── task types (Danh mục thuế / loại việc) ─────
  @Get('task-types') @RequirePerms('task:view')
  async types(@CurrentUser() u: AuthUser) {
    const rows = await this.prisma.taskType.findMany({ where: { organizationId: u.orgId, deletedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], include: { requiredDocs: { include: { category: { select: { id: true, name: true } } } }, workflow: { select: { id: true, name: true } } } });
    return rows.map((r) => ({ id: r.id, code: r.code, name: r.name, group: r.group, color: r.color, isActive: r.isActive, sortOrder: r.sortOrder, workflow: r.workflow, requiredDocs: r.requiredDocs.map((d) => ({ categoryId: d.categoryId, label: d.label, isMandatory: d.isMandatory, categoryName: d.category.name })) }));
  }
  private async checkWorkflowAndDocs(u: AuthUser, dto: TaskTypeBody) {
    if (dto.workflowId && !(await this.prisma.workflow.count({ where: { id: dto.workflowId, organizationId: u.orgId, deletedAt: null } }))) throw new BadRequestException('Workflow không tồn tại.');
    const ids = dto.requiredDocs?.map((d) => d.categoryId) ?? [];
    if (ids.length && (await this.prisma.documentCategory.count({ where: { id: { in: ids }, organizationId: u.orgId, deletedAt: null } })) !== new Set(ids).size) throw new BadRequestException('Loại tài liệu bắt buộc không hợp lệ.');
  }
  @Post('task-types') @RequirePerms('template:manage')
  async createType(@CurrentUser() u: AuthUser, @Body() dto: TaskTypeBody) {
    await this.checkWorkflowAndDocs(u, dto);
    const { requiredDocs, ...rest } = dto;
    const t = await this.prisma.taskType.create({ data: { ...rest, group: rest.group as any, workflowId: rest.workflowId ?? undefined, organizationId: u.orgId, requiredDocs: { create: (requiredDocs ?? []).map((d) => ({ categoryId: d.categoryId, label: d.label, isMandatory: d.isMandatory ?? true })) } } });
    await this.audit.record(u, { action: 'task_type.create', entityType: 'task_type', entityId: t.id, summary: `Tạo loại công việc ${t.name}` });
    return t;
  }
  @Put('task-types/:id') @RequirePerms('template:manage')
  async updateType(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TaskTypeBody) {
    if (!(await this.prisma.taskType.count({ where: { id, organizationId: u.orgId, deletedAt: null } }))) throw new BadRequestException('Không tìm thấy loại công việc.');
    await this.checkWorkflowAndDocs(u, dto);
    const { requiredDocs, ...rest } = dto;
    await this.prisma.$transaction(async (tx) => {
      await tx.taskType.update({ where: { id }, data: { ...rest, group: rest.group as any, workflowId: rest.workflowId ?? null } as any });
      if (requiredDocs) { await tx.taskTypeRequiredDoc.deleteMany({ where: { taskTypeId: id } }); await tx.taskTypeRequiredDoc.createMany({ data: requiredDocs.map((d) => ({ taskTypeId: id, categoryId: d.categoryId, label: d.label, isMandatory: d.isMandatory ?? true })) }); }
    });
    await this.audit.record(u, { action: 'task_type.update', entityType: 'task_type', entityId: id, summary: `Cập nhật loại công việc ${dto.name} (áp dụng cho việc tạo mới)`, after: dto });
    return { ok: true };
  }
  @Delete('task-types/:id') @RequirePerms('template:manage')
  async deleteType(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    if (!(await this.prisma.taskType.count({ where: { id, organizationId: u.orgId, deletedAt: null } }))) throw new NotFoundException('Không tìm thấy loại công việc.');
    const used = await this.prisma.task.count({ where: { organizationId: u.orgId, taskTypeId: id } });
    if (used) { await this.prisma.taskType.updateMany({ where: { id, organizationId: u.orgId }, data: { isActive: false } }); return { ok: true, deactivated: true }; }
    await this.prisma.taskType.updateMany({ where: { id, organizationId: u.orgId }, data: { deletedAt: new Date(), isActive: false } });
    return { ok: true };
  }

  // ───── document categories ─────
  @Get('document-categories') @RequirePerms('document:view')
  categories(@CurrentUser() u: AuthUser) { return this.prisma.documentCategory.findMany({ where: { organizationId: u.orgId, deletedAt: null }, orderBy: { sortOrder: 'asc' }, select: { id: true, key: true, name: true, requiresPeriod: true, keywords: true, isSystem: true, sortOrder: true } }); }
  @Post('document-categories') @RequirePerms('document:category_manage')
  async createCat(@CurrentUser() u: AuthUser, @Body() dto: CategoryBody) {
    const key = `C_${Date.now().toString(36).toUpperCase()}`;
    const c = await this.prisma.documentCategory.create({ data: { organizationId: u.orgId, key, name: dto.name.trim(), requiresPeriod: dto.requiresPeriod ?? true, keywords: dto.keywords ?? [], sortOrder: dto.sortOrder ?? 100 } });
    await this.audit.record(u, { action: 'doc_category.create', entityType: 'document_category', entityId: c.id, summary: `Tạo loại tài liệu ${c.name}` });
    return c;
  }
  @Put('document-categories/:id') @RequirePerms('document:category_manage')
  async updateCat(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CategoryBody) {
    const cur = await this.prisma.documentCategory.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null } });
    if (!cur) throw new BadRequestException('Không tìm thấy loại tài liệu.');
    await this.prisma.documentCategory.update({ where: { id }, data: { name: dto.name.trim(), requiresPeriod: dto.requiresPeriod ?? cur.requiresPeriod, keywords: dto.keywords ?? cur.keywords, sortOrder: dto.sortOrder ?? cur.sortOrder } });
    await this.audit.record(u, { action: 'doc_category.update', entityType: 'document_category', entityId: id, summary: `Cập nhật loại tài liệu ${dto.name}` });
    return { ok: true };
  }
  @Delete('document-categories/:id') @RequirePerms('document:category_manage')
  async deleteCat(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const cur = await this.prisma.documentCategory.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null } });
    if (!cur) throw new BadRequestException('Không tìm thấy loại tài liệu.');
    if (cur.isSystem) throw new BadRequestException('Không được xóa loại tài liệu hệ thống.');
    if (await this.prisma.document.count({ where: { categoryId: id } })) throw new BadRequestException('Loại tài liệu đang được sử dụng.');
    await this.prisma.documentCategory.update({ where: { id }, data: { deletedAt: new Date() } });
    return { ok: true };
  }
}
