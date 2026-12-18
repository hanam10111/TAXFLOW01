/**
 * Khởi tạo PRODUCTION an toàn: tạo tổ chức đầu tiên + tài khoản SUPER_ADMIN + dữ liệu cấu hình mặc định
 * (vai trò, 13 thư mục tài liệu, loại công việc, workflow). KHÔNG tạo dữ liệu mẫu.
 *
 *   ORG_NAME="Công ty ABC" ADMIN_EMAIL=admin@congty.vn ADMIN_PASSWORD='Mat-khau-manh-12' npm run seed:bootstrap   (production image: node dist/cli/bootstrap.js)
 */
import 'reflect-metadata';
process.env.QUEUE_DISABLED ??= '1';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../app.module';
import { OrganizationsService } from '../modules/organizations/organizations.service';
import { PrismaService } from '../prisma/prisma.service';

(async () => {
  const { ORG_NAME, ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_NAME } = process.env;
  if (!ORG_NAME || !ADMIN_EMAIL || !ADMIN_PASSWORD) { console.error('Thiếu biến môi trường: ORG_NAME, ADMIN_EMAIL, ADMIN_PASSWORD'); process.exit(2); }
  if (ADMIN_PASSWORD.length < 12) { console.error('ADMIN_PASSWORD phải có ít nhất 12 ký tự.'); process.exit(2); }
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const prisma = app.get(PrismaService);
    if ((await prisma.organization.count()) > 0 && process.env.ALLOW_ADDITIONAL_ORG !== '1') { console.error('Đã có tổ chức trong hệ thống. Đặt ALLOW_ADDITIONAL_ORG=1 nếu thật sự muốn tạo thêm tổ chức.'); process.exit(3); }
    const { org, admin } = await app.get(OrganizationsService).create({ name: ORG_NAME, admin: { email: ADMIN_EMAIL, fullName: ADMIN_NAME || 'Quản trị hệ thống', password: ADMIN_PASSWORD } });
    console.log(`Đã tạo tổ chức "${org.name}" (${org.id}) và tài khoản SUPER_ADMIN ${admin.email}.`);
  } finally { await app.close(); }
})().catch((e) => { console.error(e?.response?.message ?? e); process.exit(1); });
