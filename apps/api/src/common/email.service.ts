import { Injectable, Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class EmailService {
  private log = new Logger('Email');
  private transport?: nodemailer.Transporter;
  constructor(private prisma: PrismaService) {
    if (process.env.SMTP_HOST) {
      this.transport = nodemailer.createTransport({
        host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT ?? 587), secure: process.env.SMTP_SECURE === 'true',
        auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
      });
    }
  }
  get configured() { return !!this.transport; }
  /** Cấu hình hiện hành để hiển thị (tuyệt đối không trả mật khẩu). */
  info() {
    return { configured: this.configured, host: process.env.SMTP_HOST ?? null, port: process.env.SMTP_HOST ? Number(process.env.SMTP_PORT ?? 587) : null, secure: process.env.SMTP_SECURE === 'true', from: process.env.SMTP_FROM ?? 'TaxFlow <no-reply@localhost>', authConfigured: !!process.env.SMTP_USER };
  }

  /** Gửi các email đang chờ trong outbox. Không có SMTP → đánh dấu SKIPPED (không giả vờ đã gửi). */
  async flushOutbox(limit = 100) {
    const rows = await this.prisma.emailOutbox.findMany({ where: { status: 'PENDING', attempts: { lt: 5 } }, orderBy: { createdAt: 'asc' }, take: limit });
    let sent = 0; let failed = 0; let skipped = 0;
    for (const r of rows) { const o = await this.deliver(r); if (o === 'SENT') sent++; else if (o === 'SKIPPED') skipped++; else failed++; }
    if (rows.length) this.log.log(`Outbox: sent=${sent} failed=${failed} skipped=${skipped}`);
    return { sent, failed, skipped };
  }

  /** Gửi đúng một email trong outbox (dùng cho "gửi thử", không phụ thuộc hàng đợi chung). */
  async sendOne(id: string) {
    const r = await this.prisma.emailOutbox.findUnique({ where: { id } });
    if (r && r.status === 'PENDING') await this.deliver(r);
  }

  private async deliver(r: { id: string; toEmail: string; subject: string; bodyText: string; bodyHtml: string; attempts: number }): Promise<'SENT' | 'SKIPPED' | 'FAILED' | 'RETRY'> {
    if (!this.transport) {
      await this.prisma.emailOutbox.update({ where: { id: r.id }, data: { status: 'SKIPPED', lastError: 'SMTP chưa được cấu hình' } });
      return 'SKIPPED';
    }
    try {
      await this.transport.sendMail({ from: process.env.SMTP_FROM ?? 'TaxFlow <no-reply@localhost>', to: r.toEmail, subject: r.subject, text: r.bodyText, html: r.bodyHtml });
      await this.prisma.emailOutbox.update({ where: { id: r.id }, data: { status: 'SENT', sentAt: new Date(), attempts: { increment: 1 }, lastError: null } });
      return 'SENT';
    } catch (e) {
      const attempts = r.attempts + 1;
      await this.prisma.emailOutbox.update({ where: { id: r.id }, data: { attempts, status: attempts >= 5 ? 'FAILED' : 'PENDING', lastError: (e as Error).message.slice(0, 500) } });
      return attempts >= 5 ? 'FAILED' : 'RETRY';
    }
  }
}
