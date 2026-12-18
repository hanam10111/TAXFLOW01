import { Injectable } from '@nestjs/common';
import { hash } from '@node-rs/argon2';
import { PERMISSIONS, SYSTEM_ROLES } from '@taxflow/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { DEFAULT_CATEGORIES, DEFAULT_NOTIFICATION_RULES, DEFAULT_STEPS, DEFAULT_TASK_TYPES, GTGT_CHECKLIST } from './bootstrap-data';
import { DEFAULT_RULES } from '../../common/notifications.service';

export const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 };

@Injectable()
export class OrganizationsService {
  constructor(private prisma: PrismaService) {}

  /** Đồng bộ danh mục quyền toàn cục (idempotent). */
  async syncPermissions() {
    for (const p of PERMISSIONS) {
      await this.prisma.permission.upsert({ where: { key: p.key }, create: { key: p.key, module: p.module, action: p.key.split(':')[1], description: p.description }, update: { description: p.description } });
    }
  }

  /** Tạo tổ chức mới + cấu hình hệ thống mặc định + Super Admin. KHÔNG tạo dữ liệu demo. */
  async create(input: { name: string; slug?: string; admin: { email: string; fullName: string; password: string; emailVerified?: boolean; status?: 'ACTIVE' | 'INVITED' } }) {
    await this.syncPermissions();
    const slug = (input.slug ?? input.name).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'org';
    const email = input.admin.email.trim().toLowerCase();
    const passwordHash = await hash(input.admin.password, ARGON);
    const perms = await this.prisma.permission.findMany();
    const permId = new Map(perms.map((p) => [p.key, p.id]));

    return this.prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({ data: { name: input.name, slug: await this.uniqueSlug(slug) } });
      const roles: Record<string, string> = {};
      for (const r of SYSTEM_ROLES) {
        const role = await tx.role.create({ data: { organizationId: org.id, key: r.key, name: r.name, description: r.description, dataScope: r.dataScope, isSystem: true } });
        roles[r.key] = role.id;
        await tx.rolePermission.createMany({ data: r.permissions.map((k) => ({ roleId: role.id, permissionId: permId.get(k)! })) });
      }
      const admin = await tx.user.create({
        data: { organizationId: org.id, email, passwordHash, fullName: input.admin.fullName, roleId: roles.SUPER_ADMIN, position: 'Super Admin', startDate: new Date(), ...(input.admin.emailVerified === false ? { emailVerifiedAt: null } : {}), ...(input.admin.status ? { status: input.admin.status } : {}) },
      });

      // Document categories
      const cats: Record<string, string> = {};
      for (const [i, c] of DEFAULT_CATEGORIES.entries()) {
        const row = await tx.documentCategory.create({ data: { organizationId: org.id, key: c.key, name: c.name, requiresPeriod: c.requiresPeriod, keywords: c.keywords, sortOrder: i, isSystem: true } });
        cats[c.key] = row.id;
      }
      // Default workflow
      const wf = await tx.workflow.create({
        data: { organizationId: org.id, name: 'Quy trình chuẩn (Làm → Kiểm tra → Hoàn thành)', description: 'Nhân viên không tự hoàn thành; phải qua kiểm tra. Phê duyệt tùy chọn.', isDefault: true, requireReview: true, requireApproval: false, requireDocuments: true, requireChecklist: false },
      });
      await tx.workflowStep.createMany({
        data: DEFAULT_STEPS.map((s, i) => ({ workflowId: wf.id, fromStatus: s.from, toStatus: s.to, actors: s.actors, conditions: s.conditions ?? [], requireNote: !!s.requireNote, sortOrder: i })),
      });
      // Task types + required documents
      for (const [i, t] of DEFAULT_TASK_TYPES.entries()) {
        const tt = await tx.taskType.create({ data: { organizationId: org.id, code: t.code, name: t.name, group: t.group, color: t.color, sortOrder: i } });
        if (t.docs.length) {
          await tx.taskTypeRequiredDoc.createMany({ data: t.docs.map((k) => ({ taskTypeId: tt.id, categoryId: cats[k], label: DEFAULT_CATEGORIES.find((c) => c.key === k)!.name, isMandatory: true })) });
        }
        if (t.code === 'GTGT_THANG') {
          const ct = await tx.checklistTemplate.create({ data: { organizationId: org.id, name: t.name, taskTypeId: tt.id } });
          await tx.checklistTemplateItem.createMany({ data: GTGT_CHECKLIST.map((title, sortOrder) => ({ templateId: ct.id, title, sortOrder })) });
        }
      }
      // Notification rules
      await tx.notificationRule.createMany({
        data: DEFAULT_NOTIFICATION_RULES.map((event) => ({ organizationId: org.id, event, inApp: DEFAULT_RULES[event].inApp, email: DEFAULT_RULES[event].email, recipients: DEFAULT_RULES[event].recipients })),
      });
      return { org, admin: { id: admin.id, email: admin.email } };
    }, { timeout: 60_000 });
  }

  private async uniqueSlug(base: string) {
    let s = base; let i = 1;
    while (await this.prisma.organization.findUnique({ where: { slug: s } })) s = `${base}-${++i}`;
    return s;
  }

  async count() { return this.prisma.organization.count(); }
}
