import { BadRequestException, Injectable } from '@nestjs/common';
import { AuthTokenPurpose } from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from './email.service';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export const TOKEN_TTL_MS: Record<AuthTokenPurpose, number> = { EMAIL_VERIFY: 48 * 3600_000, PASSWORD_RESET: 60 * 60_000, INVITE: 7 * 86400_000 };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/**
 * Token dùng một lần cho xác thực email / đặt lại mật khẩu / lời mời.
 * - Chỉ lưu BĂM SHA-256; token thật chỉ nằm trong email gửi cho chủ tài khoản (không bao giờ ghi nhật ký, không trả qua API).
 * - Phát hành token mới sẽ vô hiệu hóa token cũ cùng mục đích của người đó.
 * - Dùng token là thao tác nguyên tử (updateMany có điều kiện) nên không dùng lại được kể cả khi gọi song song.
 */
@Injectable()
export class AuthTokensService {
  constructor(private prisma: PrismaService, private email: EmailService) {}

  private chains = new Map<string, Promise<unknown>>();
  /** Xếp hàng các thao tác cùng khóa (vd. cùng một tài khoản) để kiểm tra hạn mức rồi phát token không bị chạy song song vượt hạn mức. */
  serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.chains.get(key) ?? Promise.resolve();
    const run = prev.catch(() => undefined).then(fn);
    const tail = run.catch(() => undefined);
    this.chains.set(key, tail);
    void tail.then(() => { if (this.chains.get(key) === tail) this.chains.delete(key); });
    return run;
  }

  appUrl() { return (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, ''); }

  async issue(user: { id: string; organizationId: string }, purpose: AuthTokenPurpose, createdById?: string): Promise<string> {
    const raw = randomBytes(32).toString('base64url');
    await this.prisma.$transaction([
      this.prisma.authToken.updateMany({ where: { userId: user.id, purpose, usedAt: null }, data: { usedAt: new Date() } }),
      this.prisma.authToken.create({ data: { organizationId: user.organizationId, userId: user.id, purpose, tokenHash: sha(raw), expiresAt: new Date(Date.now() + TOKEN_TTL_MS[purpose]), createdById } }),
    ]);
    return raw;
  }

  /** Số token cùng mục đích đã phát trong khoảng thời gian gần đây (chống làm ngập hộp thư). */
  recentCount(userId: string, purpose: AuthTokenPurpose, sinceMs: number) {
    return this.prisma.authToken.count({ where: { userId, purpose, createdAt: { gt: new Date(Date.now() - sinceMs) } } });
  }

  /** Dùng token: trả về user nếu hợp lệ; ngược lại báo lỗi chung (không tiết lộ hết hạn / đã dùng / sai). */
  async consume(raw: string, purpose: AuthTokenPurpose) {
    const bad = new BadRequestException('Liên kết không hợp lệ hoặc đã hết hạn. Hãy yêu cầu liên kết mới.');
    if (!raw || raw.length < 20 || raw.length > 200) throw bad;
    const t = await this.prisma.authToken.findUnique({ where: { tokenHash: sha(raw) } });
    if (!t || t.purpose !== purpose) throw bad;
    const r = await this.prisma.authToken.updateMany({ where: { id: t.id, usedAt: null, expiresAt: { gt: new Date() } }, data: { usedAt: new Date() } });
    if (r.count !== 1) throw bad;
    const user = await this.prisma.user.findFirst({ where: { id: t.userId, organizationId: t.organizationId, deletedAt: null }, include: { organization: { select: { id: true, name: true, status: true, deletedAt: true } } } });
    if (!user || user.organization.deletedAt) throw bad;
    return user;
  }

  /** Đưa email vào outbox và gửi ngay (nếu chưa cấu hình SMTP, outbox ghi SKIPPED – không giả vờ đã gửi). */
  async mail(user: { id: string; organizationId: string; email: string }, subject: string, paragraphs: string[], link: { label: string; url: string }, dedupe: string) {
    const text = `${paragraphs.join('\n\n')}\n\n${link.label}: ${link.url}\n`;
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5">${paragraphs.map((p) => `<p>${esc(p)}</p>`).join('')}<p><a href="${esc(link.url)}">${esc(link.label)}</a></p><p style="color:#666;font-size:12px">Nếu nút không bấm được, sao chép địa chỉ này vào trình duyệt:<br>${esc(link.url)}</p></div>`;
    const row = await this.prisma.emailOutbox.create({ data: { organizationId: user.organizationId, userId: user.id, toEmail: user.email, subject, bodyText: text, bodyHtml: html, dedupeKey: dedupe } });
    await this.email.sendOne(row.id).catch(() => undefined);
    return row.id;
  }
}
