/**
 * Đặt lại mật khẩu khi quên (kể cả tài khoản quản trị duy nhất). Chạy trực tiếp trên máy chủ nên không cần đăng nhập.
 *
 *   ADMIN_EMAIL=ketoan@congty.vn NEW_PASSWORD='MatKhauMoi12345' node dist/cli/reset-password.js
 *
 * Tài khoản được mở khóa (nếu đang bị khóa do nhập sai), mọi phiên đăng nhập cũ bị thu hồi, việc này được ghi vào nhật ký hoạt động.
 */
import 'reflect-metadata';
process.env.QUEUE_DISABLED ??= '1';
import { NestFactory } from '@nestjs/core';
import { hash } from '@node-rs/argon2';
import { AppModule } from '../app.module';
import { AuditService } from '../common/audit.service';
import { ARGON } from '../modules/organizations/organizations.service';
import { PASSWORD_MSG, PASSWORD_RULE } from '../modules/auth/auth.dto';
import { PrismaService } from '../prisma/prisma.service';

(async () => {
  const email = (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase(); const pw = process.env.NEW_PASSWORD ?? '';
  if (!email || !pw) { console.error('Thiếu ADMIN_EMAIL hoặc NEW_PASSWORD.'); process.exit(2); }
  if (!PASSWORD_RULE.test(pw)) { console.error(PASSWORD_MSG); process.exit(2); }
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  try {
    const prisma = app.get(PrismaService);
    const matches = await prisma.user.findMany({ where: { email, deletedAt: null }, include: { organization: { select: { slug: true, name: true } } } });
    const slug = (process.env.ORG_SLUG ?? '').trim();
    if (matches.length > 1 && !slug) { console.error(`Email "${email}" có tài khoản ở ${matches.length} tổ chức. Hãy thêm biến ORG_SLUG, một trong: ${matches.map((m) => m.organization.slug).join(', ')}`); process.exit(4); }
    const user = slug ? matches.find((m) => m.organization.slug === slug) : matches[0];
    if (!user) { console.error(`Không tìm thấy tài khoản có email "${email}". Hãy kiểm tra lại chính tả email.`); process.exit(3); }
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hash(pw, ARGON), mustChangePassword: false, failedLogins: 0, lockedUntil: null, status: user.status === 'LOCKED' ? 'ACTIVE' : user.status } });
    await prisma.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
    await app.get(AuditService).record({ orgId: user.organizationId, id: user.id, fullName: user.fullName }, { action: 'auth.change_password', entityType: 'user', entityId: user.id, summary: `Đặt lại mật khẩu bằng công cụ dòng lệnh cho ${user.fullName}` });
    console.log(`Đã đặt mật khẩu mới cho ${user.email}. Bạn có thể đăng nhập ngay.`);
  } finally { await app.close(); }
})().catch((e) => { console.error(e?.response?.message ?? e); process.exit(1); });
