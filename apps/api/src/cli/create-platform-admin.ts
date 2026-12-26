/**
 * Tạo (hoặc đặt lại mật khẩu cho) tài khoản QUẢN TRỊ NỀN TẢNG – danh tính riêng, không thuộc tổ chức nào.
 *
 *   PLATFORM_ADMIN_EMAIL=owner@congty.vn PLATFORM_ADMIN_PASSWORD='MatKhauManh12345' PLATFORM_ADMIN_NAME='Chủ nền tảng' node dist/cli/create-platform-admin.js
 *
 * Mất điện thoại xác thực 2 bước: chạy lại với PLATFORM_ADMIN_RESET_2FA=1 (cần quyền vào máy chủ).
 * Mật khẩu chỉ đọc từ biến môi trường, không ghi ra đĩa/nhật ký. Nếu tài khoản đã có: đặt mật khẩu mới, mở khóa và thu hồi mọi phiên.
 */
import 'reflect-metadata';
process.env.QUEUE_DISABLED ??= '1';
import { NestFactory } from '@nestjs/core';
import { hash } from '@node-rs/argon2';
import { AppModule } from '../app.module';
import { ARGON } from '../modules/organizations/organizations.service';
import { PASSWORD_MSG, PASSWORD_RULE } from '../modules/auth/auth.dto';
import { PrismaService } from '../prisma/prisma.service';

(async () => {
  const email = (process.env.PLATFORM_ADMIN_EMAIL ?? '').trim().toLowerCase(); const pw = process.env.PLATFORM_ADMIN_PASSWORD ?? ''; const name = (process.env.PLATFORM_ADMIN_NAME ?? 'Quản trị nền tảng').trim();
  if (!email || !pw) { console.error('Thiếu PLATFORM_ADMIN_EMAIL hoặc PLATFORM_ADMIN_PASSWORD.'); process.exit(2); }
  if (!PASSWORD_RULE.test(pw)) { console.error(PASSWORD_MSG); process.exit(2); }
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const prisma = app.get(PrismaService); const passwordHash = await hash(pw, ARGON);
    const cur = await prisma.platformAdmin.findUnique({ where: { email } });
    if (cur) { await prisma.platformAdmin.update({ where: { id: cur.id }, data: { passwordHash, failedLogins: 0, lockedUntil: null, status: 'ACTIVE', tokenVersion: { increment: 1 }, ...(process.env.PLATFORM_ADMIN_RESET_2FA === '1' ? { totpSecret: null, totpEnabledAt: null, totpLastStep: null } : {}) } }); console.log(`Đã đặt lại mật khẩu cho quản trị nền tảng ${email}.${process.env.PLATFORM_ADMIN_RESET_2FA === '1' ? ' Đã gỡ xác thực 2 bước – hãy bật lại ngay khi đăng nhập.' : ''}`); }
    else { await prisma.platformAdmin.create({ data: { email, passwordHash, fullName: name } }); console.log(`Đã tạo quản trị nền tảng ${email}. Hãy đăng nhập và bật xác thực 2 bước.`); }
    await prisma.platformAuditLog.create({ data: { adminEmail: email, action: cur ? 'platform.admin_reset' : 'platform.admin_create', summary: `${cur ? 'Đặt lại mật khẩu' : 'Tạo'} quản trị nền tảng ${email} (qua dòng lệnh máy chủ)` } });
  } finally { await app.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
