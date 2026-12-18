import { Controller, Get, HttpCode, Module, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { EmailService } from '../../common/email.service';
import { StorageService } from '../../storage/storage.service';
import { AuthUser } from '../../common/auth.types';
import { CurrentUser, RequirePerms } from '../../common/decorators';

const DAY = 86_400_000;

/**
 * Thông tin vận hành chỉ-đọc cho trang Cài đặt (Email / Lưu trữ / Nhật ký).
 * Không bao giờ trả mật khẩu, khóa truy cập hay đường dẫn máy chủ.
 */
@ApiTags('system') @ApiBearerAuth() @Controller('system')
export class SystemInfoController {
  constructor(private prisma: PrismaService, private email: EmailService, private storage: StorageService, private audit: AuditService) {}

  @Get('email') @RequirePerms('settings:manage')
  async emailInfo(@CurrentUser() u: AuthUser) {
    const [groups, recent] = await Promise.all([
      this.prisma.emailOutbox.groupBy({ by: ['status'], where: { organizationId: u.orgId }, _count: { _all: true } }),
      this.prisma.emailOutbox.findMany({ where: { organizationId: u.orgId, status: { in: ['FAILED', 'SKIPPED'] } }, orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, toEmail: true, subject: true, status: true, attempts: true, lastError: true, createdAt: true } }),
    ]);
    const counts: Record<string, number> = { PENDING: 0, SENT: 0, FAILED: 0, SKIPPED: 0 };
    for (const g of groups) counts[g.status] = g._count._all;
    return { ...this.email.info(), counts, recent };
  }

  /** Gửi thử một email tới chính người đang đăng nhập. Không cấu hình SMTP → trả "bỏ qua", không giả vờ đã gửi. */
  @Post('email/test') @HttpCode(200) @Throttle({ default: { limit: 5, ttl: 60_000 } }) @RequirePerms('settings:manage')
  async emailTest(@CurrentUser() u: AuthUser) {
    const row = await this.prisma.emailOutbox.create({ data: {
      organizationId: u.orgId, userId: u.id, toEmail: u.email, dedupeKey: `test:${Date.now()}:${u.id}`,
      subject: 'TaxFlow – email thử nghiệm', bodyText: 'Đây là email thử nghiệm từ trang Cài đặt TaxFlow. Nếu bạn đọc được dòng này, cấu hình SMTP hoạt động.',
      bodyHtml: '<p>Đây là email thử nghiệm từ trang Cài đặt TaxFlow. Nếu bạn đọc được dòng này, cấu hình SMTP hoạt động.</p>',
    } });
    await this.email.sendOne(row.id);
    const after = await this.prisma.emailOutbox.findUniqueOrThrow({ where: { id: row.id }, select: { status: true, lastError: true, attempts: true } });
    await this.audit.record(u, { action: 'system.email_test', entityType: 'email', entityId: row.id, summary: `Gửi email thử nghiệm: ${after.status}` });
    return { status: after.status, error: after.lastError, to: u.email };
  }

  @Get('storage') @RequirePerms('settings:manage')
  async storageInfo(@CurrentUser() u: AuthUser) {
    const [agg, byMonth, docs] = await Promise.all([
      this.prisma.documentVersion.aggregate({ where: { organizationId: u.orgId }, _sum: { size: true }, _count: { _all: true }, _max: { size: true } }),
      this.prisma.$queryRaw<{ ym: string; bytes: bigint; files: bigint }[]>`SELECT to_char("createdAt", 'YYYY-MM') AS ym, COALESCE(SUM(size),0)::bigint AS bytes, COUNT(*)::bigint AS files FROM document_versions WHERE "organizationId" = ${u.orgId}::uuid GROUP BY 1 ORDER BY 1 DESC LIMIT 12`,
      this.prisma.document.count({ where: { organizationId: u.orgId, deletedAt: null } }),
    ]);
    return {
      ...this.storage.info(),
      documents: docs, versions: agg._count._all, totalBytes: agg._sum.size ?? 0, largestBytes: agg._max.size ?? 0,
      byMonth: byMonth.map((r) => ({ month: r.ym, bytes: Number(r.bytes), files: Number(r.files) })),
      note: 'Dung lượng tính theo các phiên bản tệp đã tải lên của tổ chức này (kể cả tệp trong thùng rác chưa xóa hẳn).',
    };
  }

  @Get('audit') @RequirePerms('audit:view')
  async auditInfo(@CurrentUser() u: AuthUser) {
    const now = Date.now(); const base = { organizationId: u.orgId };
    const [total, last24h, last7d, oldest, top, actors, logins] = await Promise.all([
      this.prisma.auditLog.count({ where: base }),
      this.prisma.auditLog.count({ where: { ...base, createdAt: { gte: new Date(now - DAY) } } }),
      this.prisma.auditLog.count({ where: { ...base, createdAt: { gte: new Date(now - 7 * DAY) } } }),
      this.prisma.auditLog.findFirst({ where: base, orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
      this.prisma.auditLog.groupBy({ by: ['action'], where: { ...base, createdAt: { gte: new Date(now - 30 * DAY) } }, _count: { _all: true }, orderBy: { _count: { action: 'desc' } }, take: 10 }),
      this.prisma.auditLog.groupBy({ by: ['actorName'], where: { ...base, createdAt: { gte: new Date(now - 30 * DAY) }, actorName: { not: null } }, _count: { _all: true }, orderBy: { _count: { actorName: 'desc' } }, take: 5 }),
      this.prisma.auditLog.count({ where: { ...base, action: 'auth.login_failed', createdAt: { gte: new Date(now - 7 * DAY) } } }),
    ]);
    return {
      total, last24h, last7d, oldest: oldest?.createdAt ?? null,
      topActions: top.map((t) => ({ action: t.action, count: t._count._all })),
      topActors: actors.map((a) => ({ name: a.actorName, count: a._count._all })),
      failedLogins7d: logins,
      retention: 'Nhật ký được giữ vô thời hạn (không có tác vụ tự xóa). Sao lưu định kỳ ở mục Sao lưu.',
    };
  }
}

@Module({ controllers: [SystemInfoController] })
export class SystemInfoModule {}
