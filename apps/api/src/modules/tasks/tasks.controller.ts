import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Put, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { IsArray, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { TASK_STATUS_LABEL, PRIORITY_LABEL } from '@taxflow/shared';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { AuthUser } from '../../common/auth.types';
import { sendTable } from '../../common/excel.util';
import { PrismaService } from '../../prisma/prisma.service';
import { fmt } from '../../common/date.util';
import { BoardQuery, BulkTaskDto, ChecklistDto, ChecklistItemDto, CommentDto, CreateTaskDto, GanttQuery, NewItemDto, StatusDto, TagIdsDto, TaskQuery, UpdateTaskDto, WorkloadQuery } from './tasks.dto';
import { TasksService } from './tasks.service';
import { ChecklistsService } from './checklists.service';
import { CommentsService } from './comments.service';

class FromTemplateDto { @IsUUID() templateId: string; }
class TemplateDto { @IsString() @MinLength(2) @MaxLength(200) name: string; @IsOptional() @IsUUID() taskTypeId?: string | null; @IsArray() @IsString({ each: true }) items: string[]; }

@ApiTags('tasks') @ApiBearerAuth() @Controller()
export class TasksController {
  constructor(private svc: TasksService, private cl: ChecklistsService, private cm: CommentsService, private prisma: PrismaService) {}

  @Get('tasks') @RequirePerms('task:view') list(@CurrentUser() u: AuthUser, @Query() q: TaskQuery) { return this.svc.list(u, q); }
  @Get('tasks/board') @RequirePerms('task:view') board(@CurrentUser() u: AuthUser, @Query() q: BoardQuery) { return this.svc.board(u, q); }
  @Get('tasks/gantt') @RequirePerms('task:view') gantt(@CurrentUser() u: AuthUser, @Query() q: GanttQuery) { return this.svc.gantt(u, q); }
  @Get('tasks/workload') @RequirePerms('task:view') workload(@CurrentUser() u: AuthUser, @Query() q: WorkloadQuery) { return this.svc.workload(u, q); }
  @Get('tasks/summary') @RequirePerms('task:view') summary(@CurrentUser() u: AuthUser, @Query() q: TaskQuery) { return this.svc.summary(u, q); }
  @Get('tasks/export') @RequirePerms('task:export') async export(@CurrentUser() u: AuthUser, @Query() q: TaskQuery, @Res() res: Response) {
    const where = await this.svc.buildWhere(u, q);
    const rows = await this.prisma.task.findMany({ where, take: 50000, orderBy: [{ deadline: 'asc' }], include: { company: true, period: true, taskType: true, assignee: true, reviewer: true, approver: true } });
    const cols = [
      { header: 'Mã việc', key: 'code', width: 12 }, { header: 'Tên công việc', key: 'title', width: 50 }, { header: 'Doanh nghiệp', key: 'company', width: 34 }, { header: 'MST', key: 'taxCode', width: 14 },
      { header: 'Kỳ', key: 'period', width: 16 }, { header: 'Loại việc', key: 'type', width: 28 }, { header: 'Người thực hiện', key: 'assignee', width: 22 }, { header: 'Người kiểm tra', key: 'reviewer', width: 22 },
      { header: 'Người duyệt', key: 'approver', width: 22 }, { header: 'Ngày giao', key: 'assignedDate' }, { header: 'Deadline', key: 'deadline' }, { header: 'Ưu tiên', key: 'priority' }, { header: 'Trạng thái', key: 'status' }, { header: '% hoàn thành', key: 'progress' },
    ];
    return sendTable(res, q.format, 'cong-viec', cols, rows.map((t) => ({ code: t.code, title: t.title, company: t.company.name, taxCode: t.company.taxCode, period: t.period.label, type: t.taskType.name, assignee: t.assignee?.fullName, reviewer: t.reviewer?.fullName, approver: t.approver?.fullName, assignedDate: fmt(t.assignedDate), deadline: fmt(t.deadline), priority: PRIORITY_LABEL[t.priority], status: TASK_STATUS_LABEL[t.status], progress: t.progress })));
  }
  @Get('tasks/bulk/jobs/:id') @RequirePerms('task:bulk') bulkJob(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.bulkJob(u, id); }
  @Post('tasks/bulk/jobs/:id/cancel') @RequirePerms('task:bulk') cancelBulk(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.cancelBulkJob(u, id); }
  @Post('tasks/bulk') @RequirePerms('task:bulk') bulk(@CurrentUser() u: AuthUser, @Body() dto: BulkTaskDto) { return this.svc.bulk(u, dto); }
  @Post('tasks') @RequirePerms('task:create') create(@CurrentUser() u: AuthUser, @Body() dto: CreateTaskDto) { return this.svc.create(u, dto); }
  @Get('tasks/:id') @RequirePerms('task:view') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u, id); }
  @Put('tasks/:id') @RequirePerms('task:update') update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateTaskDto) { return this.svc.update(u, id, dto); }
  @Delete('tasks/:id') @RequirePerms('task:delete') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.remove(u, id); }
  @Post('tasks/:id/status') @RequirePerms('task:view') status(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StatusDto) { return this.svc.changeStatus(u, id, dto); }
  @Get('tasks/:id/timeline') @RequirePerms('task:view') timeline(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.timeline(u, id); }
  @Put('tasks/:id/tags') @RequirePerms('task:update') tags(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TagIdsDto) { return this.svc.setTags(u, id, dto.tagIds); }

  // comments
  @Get('tasks/:id/comments') @RequirePerms('task:view') cList(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.cm.listForTask(u, id); }
  @Post('tasks/:id/comments') @RequirePerms('comment:create') cAdd(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CommentDto) { return this.cm.addToTask(u, id, dto.body, dto.parentId); }
  @Get('companies/:id/comments') @RequirePerms('company:view') ccList(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.cm.listForCompany(u, id); }
  @Post('companies/:id/comments') @RequirePerms('comment:create') ccAdd(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CommentDto) { return this.cm.addToCompany(u, id, dto.body, dto.parentId); }
  @Post('comments/:id/pin') @RequirePerms('comment:moderate') pin(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.cm.togglePin(u, id); }
  @Delete('comments/:id') @RequirePerms('comment:create') cDel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.cm.remove(u, id); }

  // checklists
  @Post('tasks/:id/checklists') @RequirePerms('checklist:update') addCl(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ChecklistDto) { return this.cl.addChecklist(u, id, dto); }
  @Post('tasks/:id/checklists/from-template') @RequirePerms('checklist:update') fromTpl(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: FromTemplateDto) { return this.cl.fromTemplate(u, id, dto.templateId); }
  @Delete('checklists/:id') @RequirePerms('checklist:update') delCl(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.cl.removeChecklist(u, id); }
  @Post('checklists/:id/items') @RequirePerms('checklist:update') addItem(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: NewItemDto) { return this.cl.addItem(u, id, dto.title); }
  @Put('checklist-items/:id') @RequirePerms('checklist:update') updItem(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ChecklistItemDto) { return this.cl.updateItem(u, id, dto); }
  @Delete('checklist-items/:id') @RequirePerms('checklist:update') delItem(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.cl.removeItem(u, id); }

  // checklist templates
  @Get('checklist-templates') @RequirePerms('task:view') tpls(@CurrentUser() u: AuthUser) { return this.cl.templates(u); }
  @Post('checklist-templates') @RequirePerms('checklist:manage') tplCreate(@CurrentUser() u: AuthUser, @Body() dto: TemplateDto) { return this.cl.saveTemplate(u, null, dto); }
  @Put('checklist-templates/:id') @RequirePerms('checklist:manage') tplUpdate(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TemplateDto) { return this.cl.saveTemplate(u, id, dto); }
  @Delete('checklist-templates/:id') @RequirePerms('checklist:manage') tplDel(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.cl.removeTemplate(u, id); }
}
