import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { AccessService } from '../../common/access.service';
import { AuthUser } from '../../common/auth.types';
import { ChecklistDto, ChecklistItemDto } from './tasks.dto';
import { instantiateChecklist } from './checklist.util';

@Injectable()
export class ChecklistsService {
  constructor(private prisma: PrismaService, private audit: AuditService, private access: AccessService) {}

  private async editableTask(u: AuthUser, taskId: string) {
    const t = await this.access.requireTask(u, taskId);
    if (['LOCKED', 'CANCELLED', 'COMPLETED'].includes(t.status)) throw new ConflictException('Công việc đã đóng, không thể sửa checklist.');
    const involved = [t.assigneeId, t.reviewerId, t.approverId, t.assignerId].includes(u.id);
    if (!involved && !u.permissions.has('task:assign') && !u.permissions.has('task:override_status')) throw new ForbiddenException('Bạn không tham gia công việc này.');
    return t;
  }
  private async itemWithTask(u: AuthUser, itemId: string) {
    const item = await this.prisma.checklistItem.findFirst({ where: { id: itemId, organizationId: u.orgId } });
    if (!item) throw new NotFoundException('Không tìm thấy mục checklist.');
    const t = await this.editableTask(u, item.taskId);
    return { item, t };
  }
  /** Tiến độ công việc tự tính theo checklist (không áp dụng nếu chưa có mục nào). */
  private async syncProgress(taskId: string) {
    const items = await this.prisma.checklistItem.groupBy({ by: ['status'], where: { taskId }, _count: { _all: true } });
    const total = items.filter((i) => i.status !== 'NOT_APPLICABLE').reduce((s, i) => s + i._count._all, 0);
    if (!total) return;
    const done = items.find((i) => i.status === 'DONE')?._count._all ?? 0;
    await this.prisma.task.updateMany({ where: { id: taskId, status: { notIn: ['COMPLETED', 'LOCKED', 'CANCELLED'] } }, data: { progress: Math.round((done / total) * 100) } });
  }

  async addChecklist(u: AuthUser, taskId: string, dto: ChecklistDto) {
    const t = await this.editableTask(u, taskId);
    const n = await this.prisma.taskChecklist.count({ where: { taskId } });
    const cl = await this.prisma.taskChecklist.create({ data: { organizationId: u.orgId, taskId, name: dto.name.trim(), sortOrder: n } });
    if (dto.items?.length) await this.prisma.checklistItem.createMany({ data: dto.items.map((title, i) => ({ organizationId: u.orgId, checklistId: cl.id, taskId, title, sortOrder: i })) });
    await this.audit.record(u, { action: 'checklist.create', entityType: 'task', entityId: taskId, companyId: t.companyId, summary: `Thêm checklist "${cl.name}" vào ${t.code}` });
    await this.syncProgress(taskId);
    return cl;
  }
  async fromTemplate(u: AuthUser, taskId: string, templateId: string) {
    const t = await this.editableTask(u, taskId);
    const n = await this.prisma.$transaction((tx) => instantiateChecklist(tx, u.orgId, taskId, templateId));
    if (!n) throw new BadRequestException('Template không tồn tại hoặc không có mục nào.');
    await this.audit.record(u, { action: 'checklist.from_template', entityType: 'task', entityId: taskId, companyId: t.companyId, summary: `Áp dụng checklist template cho ${t.code} (${n} mục)` });
    await this.syncProgress(taskId);
    return { items: n };
  }
  async removeChecklist(u: AuthUser, id: string) {
    const cl = await this.prisma.taskChecklist.findFirst({ where: { id, organizationId: u.orgId } });
    if (!cl) throw new NotFoundException('Không tìm thấy checklist.');
    await this.editableTask(u, cl.taskId);
    await this.prisma.taskChecklist.delete({ where: { id } });
    await this.syncProgress(cl.taskId);
    return { ok: true };
  }
  async addItem(u: AuthUser, checklistId: string, title: string) {
    const cl = await this.prisma.taskChecklist.findFirst({ where: { id: checklistId, organizationId: u.orgId } });
    if (!cl) throw new NotFoundException('Không tìm thấy checklist.');
    await this.editableTask(u, cl.taskId);
    const n = await this.prisma.checklistItem.count({ where: { checklistId } });
    const item = await this.prisma.checklistItem.create({ data: { organizationId: u.orgId, checklistId, taskId: cl.taskId, title: title.trim(), sortOrder: n } });
    await this.syncProgress(cl.taskId);
    return item;
  }
  async updateItem(u: AuthUser, itemId: string, dto: ChecklistItemDto) {
    const { item, t } = await this.itemWithTask(u, itemId);
    if (dto.assigneeId) {
      if (!(await this.prisma.user.count({ where: { id: dto.assigneeId, organizationId: u.orgId, deletedAt: null, userType: 'STAFF', status: 'ACTIVE' } }))) throw new BadRequestException('Người thực hiện không hợp lệ.');
    }
    const data: any = {};
    if (dto.title !== undefined) data.title = dto.title.trim();
    if (dto.note !== undefined) data.note = dto.note;
    if (dto.assigneeId !== undefined) data.assigneeId = dto.assigneeId;
    if (dto.status !== undefined) {
      data.status = dto.status;
      if (dto.status === 'DONE') { data.doneById = u.id; data.doneAt = new Date(); } else { data.doneById = null; data.doneAt = null; }
    }
    const next = await this.prisma.checklistItem.update({ where: { id: itemId }, data });
    if (dto.status && dto.status !== item.status) {
      await this.prisma.taskEvent.create({ data: { organizationId: u.orgId, taskId: t.id, type: 'CHECKLIST', actorId: u.id, actorName: u.fullName, note: item.title, fromValue: item.status, toValue: dto.status } });
      await this.audit.record(u, { action: 'checklist.item', entityType: 'task', entityId: t.id, companyId: t.companyId, summary: `${t.code}: "${item.title}" → ${dto.status}`, before: { status: item.status }, after: { status: dto.status } });
    }
    await this.syncProgress(t.id);
    return next;
  }
  async removeItem(u: AuthUser, itemId: string) {
    const { item } = await this.itemWithTask(u, itemId);
    await this.prisma.checklistItem.delete({ where: { id: itemId } });
    await this.syncProgress(item.taskId);
    return { ok: true };
  }

  // ───── checklist templates (Settings) ─────
  async templates(u: AuthUser) {
    const rows = await this.prisma.checklistTemplate.findMany({ where: { organizationId: u.orgId, deletedAt: null }, orderBy: { name: 'asc' }, include: { items: { orderBy: { sortOrder: 'asc' } }, taskType: { select: { id: true, name: true } } } });
    return rows.map((r) => ({ id: r.id, name: r.name, taskType: r.taskType, items: r.items.map((i) => i.title) }));
  }
  async saveTemplate(u: AuthUser, id: string | null, dto: { name: string; taskTypeId?: string | null; items: string[] }) {
    if (dto.taskTypeId && !(await this.prisma.taskType.count({ where: { id: dto.taskTypeId, organizationId: u.orgId } }))) throw new BadRequestException('Loại công việc không hợp lệ.');
    const items = dto.items.map((s) => s.trim()).filter(Boolean);
    if (!items.length) throw new BadRequestException('Checklist cần ít nhất một mục.');
    const out = await this.prisma.$transaction(async (tx) => {
      let tpl;
      if (id) {
        const cur = await tx.checklistTemplate.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null } });
        if (!cur) throw new NotFoundException('Không tìm thấy template.');
        tpl = await tx.checklistTemplate.update({ where: { id }, data: { name: dto.name.trim(), taskTypeId: dto.taskTypeId ?? null } });
        await tx.checklistTemplateItem.deleteMany({ where: { templateId: id } });
      } else tpl = await tx.checklistTemplate.create({ data: { organizationId: u.orgId, name: dto.name.trim(), taskTypeId: dto.taskTypeId ?? null } });
      await tx.checklistTemplateItem.createMany({ data: items.map((title, sortOrder) => ({ templateId: tpl.id, title, sortOrder })) });
      return tpl;
    });
    await this.audit.record(u, { action: id ? 'checklist_template.update' : 'checklist_template.create', entityType: 'checklist_template', entityId: out.id, summary: `${id ? 'Cập nhật' : 'Tạo'} checklist template ${out.name}` });
    return out;
  }
  async removeTemplate(u: AuthUser, id: string) {
    const cur = await this.prisma.checklistTemplate.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null } });
    if (!cur) throw new NotFoundException('Không tìm thấy template.');
    await this.prisma.checklistTemplate.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.record(u, { action: 'checklist_template.delete', entityType: 'checklist_template', entityId: id, summary: `Xóa checklist template ${cur.name}` });
    return { ok: true };
  }
}
