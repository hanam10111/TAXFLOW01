/**
 * DỮ LIỆU MẪU CHO PHÁT TRIỂN – tuyệt đối không dùng cho production (bị chặn khi NODE_ENV=production).
 * Tạo tổ chức "Demo" với nhân viên, doanh nghiệp, kỳ và công việc để phát triển/giới thiệu giao diện.
 */
import 'reflect-metadata';
if (process.env.NODE_ENV === 'production') { console.error('Từ chối: dev-seed bị chặn trong production.'); process.exit(1); }
process.env.QUEUE_DISABLED ??= '1';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../src/app.module';
import { OrganizationsService } from '../src/modules/organizations/organizations.service';
import { UsersService } from '../src/modules/users/users.service';
import { CompaniesService } from '../src/modules/companies/companies.service';
import { PeriodsService } from '../src/modules/tax-periods/tax-periods.module';
import { TemplatesService } from '../src/modules/templates/templates.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { computePeriod, todayIn } from '@taxflow/shared';

const PASSWORD = 'Demo@12345678';
const NAMES = ['Alpha', 'Bình Minh', 'Cát Tiên', 'Đại Phát', 'Hoa Sen', 'Kim Long', 'Lạc Hồng', 'Minh Anh', 'Nam Việt', 'Phương Đông', 'Quang Huy', 'Sao Mai', 'Thành Công', 'Việt Tiến', 'Xuân An'];

(async () => {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const prisma = app.get(PrismaService);
    if (await prisma.user.findFirst({ where: { email: 'admin@demo.local', deletedAt: null } })) { console.log('Dữ liệu demo đã tồn tại (admin@demo.local).'); return; }
    const { org, admin } = await app.get(OrganizationsService).create({ name: 'Demo Kế toán (DEV)', admin: { email: 'admin@demo.local', fullName: 'Quản trị Demo', password: PASSWORD } });
    const orgId = org.id; const adminUser = await prisma.user.findFirstOrThrow({ where: { email: admin.email }, include: { role: true } });
    const au: any = { id: adminUser.id, orgId, email: adminUser.email, fullName: adminUser.fullName, roleId: adminUser.roleId, roleKey: 'SUPER_ADMIN', dataScope: 'ALL', permissions: new Set((await prisma.rolePermission.findMany({ where: { roleId: adminUser.roleId }, include: { permission: true } })).map((r) => r.permission.key)), sessionId: 'seed' };
    const roleId = async (key: string) => (await prisma.role.findFirstOrThrow({ where: { organizationId: orgId, key } })).id;
    const users = app.get(UsersService); const staff: string[] = [];
    for (const [i, [key, name]] of ([['CHIEF_ACCOUNTANT', 'Trần Kế Toán Trưởng'], ['MANAGER', 'Lê Quản Lý'], ['STAFF', 'Nguyễn Văn An'], ['STAFF', 'Phạm Thị Bình'], ['STAFF', 'Hoàng Minh Châu'], ['REVIEWER', 'Vũ Kiểm Tra']] as const).entries()) {
      const u: any = await users.create(au, { email: `user${i + 1}@demo.local`, fullName: name, roleId: await roleId(key), password: PASSWORD } as any); staff.push(u.id);
    }
    const companies = app.get(CompaniesService); const ids: string[] = [];
    for (const [i, n] of NAMES.entries()) {
      const c: any = await companies.create(au, { name: `Công ty TNHH ${n}`, taxCode: String(3100000000 + i * 7919), businessType: 'TNHH', groupName: i % 3 === 0 ? 'Nhóm A' : 'Nhóm B', members: [{ userId: staff[2 + (i % 3)], memberRole: 'PRIMARY' }, { userId: staff[5], memberRole: 'REVIEWER' }] } as any); ids.push(c.id);
    }
    const periods = app.get(PeriodsService); const t0 = todayIn(); const y = +t0.slice(0, 4); const m = +t0.slice(5, 7);
    const pm = m === 1 ? computePeriod('MONTH', y - 1, 12) : computePeriod('MONTH', y, m - 1); const period = await periods.ensure(orgId, pm);
    const type = await prisma.taskType.findFirstOrThrow({ where: { organizationId: orgId, code: 'GTGT_THANG' } });
    const tpl = await prisma.taskTemplate.create({ data: { organizationId: orgId, name: 'Tờ khai GTGT tháng (demo)', titlePattern: '{{taskType}} – {{period}} – {{company}}', taskTypeId: type.id, recurrence: 'MONTHLY', deadlineBase: 'PERIOD_END', deadlineOffsetDays: 20, assigneeStrategy: 'COMPANY_PRIMARY', reviewerStrategy: 'COMPANY_REVIEWER' } });
    const r = await app.get(TemplatesService).generate(orgId, tpl.id, period.id, { actor: au });
    console.log(`Đã tạo tổ chức demo: ${staff.length} nhân viên, ${ids.length} doanh nghiệp, ${r.created} công việc kỳ ${period.label}.`);
    console.log(`Đăng nhập: admin@demo.local / ${PASSWORD}  (user1..user6@demo.local cùng mật khẩu)`);
  } finally { await app.close(); }
})().catch((e) => { console.error(e?.response?.message ?? e); process.exit(1); });
