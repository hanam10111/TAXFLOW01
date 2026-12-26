import { BadRequestException, Body, Controller, Get, HttpCode, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsObject, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';
import type { Request } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import { Public } from '../../common/decorators';
import { BillingService } from '../../common/billing.service';
import { QueueService } from '../../queue/queue.service';
import { PlatformGuard } from './platform-admin.module';
import { SupportModule, SupportService } from '../support/support.module';

/**
 * Quản trị nền tảng – thương mại & hỗ trợ (V5 Phase 6–7). Vẫn tuân thủ nguyên tắc: KHÔNG đọc dữ liệu nghiệp vụ của tổ chức.
 * Chỉ thấy: gói/thuê bao/hóa đơn, số lượng sử dụng (đếm), và nội dung phiếu hỗ trợ mà chính người dùng đã gửi.
 */
class PlanDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(100) name?: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @IsInt() @Min(0) priceMonthly?: number;
  @IsOptional() @IsInt() @Min(0) priceYearly?: number;
  @IsOptional() @IsInt() @Min(0) trialDays?: number;
  @IsOptional() @IsObject() limits?: Record<string, number | null>;
  @IsOptional() @IsArray() @IsString({ each: true }) features?: string[];
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsBoolean() isPublic?: boolean;
  @IsOptional() @IsInt() sortOrder?: number;
}
class SubDto {
  @IsString() planKey: string;
  @IsOptional() @IsIn(['MONTHLY', 'YEARLY']) billingCycle?: 'MONTHLY' | 'YEARLY';
  @IsOptional() @IsIn(['TRIALING', 'ACTIVE', 'CANCELLED', 'EXPIRED']) status?: 'TRIALING' | 'ACTIVE' | 'CANCELLED' | 'EXPIRED';
  @IsOptional() @IsISO8601() periodEnd?: string;
  @IsOptional() @IsISO8601() trialEndsAt?: string;
}
class InvoiceDto {
  @IsString() planKey: string;
  @IsIn(['MONTHLY', 'YEARLY']) billingCycle: 'MONTHLY' | 'YEARLY';
  @IsOptional() @IsInt() @Min(0) amount?: number;
  @IsOptional() @IsInt() @Min(0) dueDays?: number;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}
class PayDto {
  @IsIn(['BANK_TRANSFER', 'CASH', 'OTHER']) method: 'BANK_TRANSFER' | 'CASH' | 'OTHER';
  @IsOptional() @IsString() @MaxLength(200) reference?: string;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}
class VoidDto { @IsOptional() @IsString() @MaxLength(500) reason?: string }
class TicketsQuery {
  @IsOptional() @IsIn(['OPEN', 'PENDING', 'RESOLVED', 'CLOSED']) status?: string;
  @IsOptional() @IsString() orgId?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) take?: number;
}
class ReplyDto {
  @IsString() @MinLength(1) @MaxLength(5000) body: string;
  @IsOptional() @IsBoolean() internal?: boolean;
  @IsOptional() @IsIn(['OPEN', 'PENDING', 'RESOLVED']) status?: string;
}

const RUNNABLE = ['billing-sweep', 'deadline-scan', 'template-generate', 'daily-briefing', 'report-schedules', 'job-runs-cleanup'];
type PAdmin = { id: string; email: string; fullName: string };
const adminOf = (req: Request) => (req as any).platformAdmin as PAdmin;

@Injectable()
class PlatformOpsService {
  constructor(private prisma: PrismaService, private billing: BillingService, private support: SupportService, private queue: QueueService) {}
  async log(a: PAdmin, action: string, summary: string, target: { type: string; id: string }, meta?: object, ip?: string) {
    await this.prisma.platformAuditLog.create({ data: { adminId: a.id, adminEmail: a.email, action, targetType: target.type, targetId: target.id, summary, meta: meta as any, ip } });
  }
  async subscription(orgId: string) {
    const o = await this.prisma.organization.findFirst({ where: { id: orgId, deletedAt: null }, select: { id: true, name: true, status: true, suspendedAt: true, suspendedReason: true, createdAt: true, termsVersion: true, termsAcceptedAt: true } });
    if (!o) throw new NotFoundException('Không tìm thấy tổ chức.');
    const [ov, invoices] = await Promise.all([this.billing.overview(orgId), this.billing.invoices(orgId)]);
    return { organization: o, ...ov, invoices };
  }
  get b() { return this.billing; }
  get q() { return this.queue; }

  // ───────── công việc nền (cấp nền tảng) ─────────
  async jobs() {
    const since = new Date(Date.now() - 24 * 3600_000);
    const [last, recent, failed24h, runs24h] = await Promise.all([
      this.prisma.jobRun.findMany({ distinct: ['name'], orderBy: [{ name: 'asc' }, { startedAt: 'desc' }] }),
      this.prisma.jobRun.findMany({ orderBy: { startedAt: 'desc' }, take: 50 }),
      this.prisma.jobRun.count({ where: { status: 'FAILED', startedAt: { gte: since } } }),
      this.prisma.jobRun.count({ where: { startedAt: { gte: since } } }),
    ]);
    const schedules = this.queue.listSchedules().map((s) => ({ ...s, last: last.find((l) => l.name === s.name) ?? null, runnable: RUNNABLE.includes(s.name) }));
    return { inline: this.queue.inline, schedules, recent, failed24h, runs24h, note: 'email-flush chỉ được ghi nhật ký khi lỗi (chạy mỗi phút).' };
  }
  async runJob(name: string) {
    if (!RUNNABLE.includes(name) || !this.queue.hasHandler(name)) throw new BadRequestException('Công việc không hợp lệ hoặc không cho chạy tay.');
    await this.queue.add(name, {}, { jobId: `manual-${name}-${Math.floor(Date.now() / 60_000)}` });
    return { ok: true, queued: !this.queue.inline };
  }

  // ───────── phân tích nền tảng (chỉ số tổng hợp, không đọc dữ liệu nghiệp vụ) ─────────
  async analytics() {
    const now = new Date(); const d30 = new Date(now.getTime() - 30 * 86_400_000); const d7 = new Date(now.getTime() + 7 * 86_400_000);
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const from12 = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1));
    const [orgTotal, orgActive, orgNew, subStatus, subs, trialSoon, expiredTrials, open, overdue, tkStatus, tkOld, users, companies, storage, ai, failed24h, revenue] = await Promise.all([
      this.prisma.organization.count({ where: { deletedAt: null } }), this.prisma.organization.count({ where: { deletedAt: null, status: 'ACTIVE' } }), this.prisma.organization.count({ where: { deletedAt: null, createdAt: { gte: d30 } } }),
      this.prisma.subscription.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.subscription.findMany({ where: { status: { in: ['ACTIVE', 'PAST_DUE'] } }, select: { billingCycle: true, planKey: true, plan: { select: { priceMonthly: true, priceYearly: true } } } }),
      this.prisma.subscription.count({ where: { status: 'TRIALING', trialEndsAt: { gte: now, lte: d7 } } }),
      this.prisma.subscription.count({ where: { status: 'EXPIRED', planKey: 'trial' } }),
      this.prisma.billingInvoice.aggregate({ where: { status: 'OPEN' }, _count: { _all: true }, _sum: { amount: true } }),
      this.prisma.billingInvoice.count({ where: { status: 'OPEN', dueDate: { lt: now } } }),
      this.prisma.supportTicket.groupBy({ by: ['status'], _count: { _all: true } }),
      this.prisma.supportTicket.count({ where: { status: { in: ['OPEN', 'PENDING'] }, updatedAt: { lt: new Date(now.getTime() - 3 * 86_400_000) } } }),
      this.prisma.user.count({ where: { deletedAt: null, userType: 'STAFF' } }), this.prisma.company.count({ where: { deletedAt: null } }),
      this.prisma.documentVersion.aggregate({ _sum: { size: true } }), this.prisma.aiJob.count({ where: { createdAt: { gte: monthStart }, deletedAt: null } }),
      this.prisma.jobRun.count({ where: { status: 'FAILED', startedAt: { gte: new Date(now.getTime() - 24 * 3600_000) } } }),
      this.prisma.$queryRaw<{ m: string; total: bigint; n: bigint }[]>`SELECT to_char(date_trunc('month', "paidAt"), 'YYYY-MM') AS m, SUM(amount)::bigint AS total, COUNT(*)::bigint AS n FROM billing_invoices WHERE status = 'PAID' AND "paidAt" >= ${from12} GROUP BY 1 ORDER BY 1`,
    ]);
    const byStatus = Object.fromEntries(subStatus.map((r) => [r.status, r._count._all]));
    const mrr = subs.reduce((a, s) => a + (s.billingCycle === 'YEARLY' ? Math.round(s.plan.priceYearly / 12) : s.plan.priceMonthly), 0);
    const byPlan: Record<string, number> = {}; for (const s of subs) byPlan[s.planKey] = (byPlan[s.planKey] ?? 0) + 1;
    const paying = subs.filter((s) => s.planKey !== 'trial').length;
    return {
      generatedAt: now,
      organizations: { total: orgTotal, active: orgActive, suspended: orgTotal - orgActive, newLast30d: orgNew },
      subscriptions: { byStatus, payingByPlan: byPlan, paying, trialing: byStatus.TRIALING ?? 0, trialsEndingIn7d: trialSoon, expiredTrials, mrrVnd: mrr, note: 'MRR = tổng giá theo tháng của thuê bao ACTIVE/PAST_DUE (gói năm chia 12); chưa trừ khuyến mãi/ghi nhận thủ công khác.' },
      billing: { openInvoices: open._count._all, openAmountVnd: open._sum.amount ?? 0, overdueInvoices: overdue, revenueByMonth: revenue.map((r) => ({ month: r.m, amountVnd: Number(r.total), invoices: Number(r.n) })) },
      support: { byStatus: Object.fromEntries(tkStatus.map((r) => [r.status, r._count._all])), staleOver3d: tkOld },
      usage: { users, companies, storageBytes: storage._sum.size ?? 0, aiJobsThisMonth: ai },
      jobs: { failedLast24h: failed24h },
    };
  }
  get s() { return this.support; }
}

@ApiTags('platform-admin') @Public() @UseGuards(PlatformGuard) @Controller('platform-admin')
export class PlatformOpsController {
  constructor(private ops: PlatformOpsService) {}
  @Get('plans') plans() { return this.ops.b.plans(false); }
  @Put('plans/:key') async plan(@Req() req: Request, @Param('key') key: string, @Body() dto: PlanDto) {
    const p = await this.ops.b.upsertPlan(key, dto);
    await this.ops.log(adminOf(req), 'platform.plan_upsert', `Lưu gói "${key}"`, { type: 'plan', id: key }, dto, req.ip);
    return p;
  }
  @Get('organizations/:id/subscription') sub(@Param('id', ParseUUIDPipe) id: string) { return this.ops.subscription(id); }
  @Put('organizations/:id/subscription') async setSub(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SubDto) {
    const s = await this.ops.b.setSubscription(id, { ...dto, periodEnd: dto.periodEnd ? new Date(dto.periodEnd) : undefined, trialEndsAt: dto.trialEndsAt ? new Date(dto.trialEndsAt) : undefined });
    await this.ops.log(adminOf(req), 'platform.subscription_set', `Gán gói ${dto.planKey} (${dto.status ?? 'ACTIVE'}) cho tổ chức`, { type: 'organization', id }, dto, req.ip);
    return s;
  }
  @Throttle({ default: { limit: 30, ttl: 60_000 } }) @Post('organizations/:id/invoices') async invoice(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Body() dto: InvoiceDto) {
    const inv = await this.ops.b.createInvoice(adminOf(req).id, id, dto);
    await this.ops.log(adminOf(req), 'platform.invoice_create', `Lập hóa đơn ${inv.number} (${inv.amount} VND)`, { type: 'organization', id }, { invoiceId: inv.id }, req.ip);
    return inv;
  }
  @HttpCode(200) @Post('organizations/:id/invoices/:invoiceId/pay') async pay(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Param('invoiceId', ParseUUIDPipe) invoiceId: string, @Body() dto: PayDto) {
    const inv = await this.ops.b.payInvoice(id, invoiceId, dto);
    await this.ops.log(adminOf(req), 'platform.invoice_paid', `Ghi nhận thanh toán hóa đơn ${inv.number} (${dto.method})`, { type: 'organization', id }, { invoiceId, reference: dto.reference }, req.ip);
    return inv;
  }
  @HttpCode(200) @Post('organizations/:id/invoices/:invoiceId/void') async voidInv(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Param('invoiceId', ParseUUIDPipe) invoiceId: string, @Body() dto: VoidDto) {
    const inv = await this.ops.b.voidInvoice(id, invoiceId, dto.reason);
    await this.ops.log(adminOf(req), 'platform.invoice_void', `Hủy hóa đơn ${inv.number}`, { type: 'organization', id }, { invoiceId }, req.ip);
    return inv;
  }
  @HttpCode(200) @Post('billing/sweep') sweep() { return this.ops.b.sweep(); }

  @Get('analytics') analytics() { return this.ops.analytics(); }
  @Get('jobs') jobs() { return this.ops.jobs(); }
  @HttpCode(200) @Post('jobs/:name/run') async runJob(@Req() req: Request, @Param('name') name: string) {
    const r = await this.ops.runJob(name);
    await this.ops.log(adminOf(req), 'platform.job_run', `Chạy tay công việc nền "${name}"`, { type: 'job', id: name }, undefined, req.ip);
    return r;
  }

  @Get('tickets') tickets(@Query() q: TicketsQuery) { return this.ops.s.platformList(q); }
  @Get('organizations/:id/tickets/:ticketId') ticket(@Param('id', ParseUUIDPipe) id: string, @Param('ticketId', ParseUUIDPipe) tid: string) { return this.ops.s.platformGet(id, tid); }
  @Post('organizations/:id/tickets/:ticketId/reply') async reply(@Req() req: Request, @Param('id', ParseUUIDPipe) id: string, @Param('ticketId', ParseUUIDPipe) tid: string, @Body() dto: ReplyDto) {
    const c = await this.ops.s.platformReply(adminOf(req), id, tid, dto.body.trim(), !!dto.internal, dto.status);
    await this.ops.log(adminOf(req), 'platform.ticket_reply', `Trả lời phiếu hỗ trợ`, { type: 'support_ticket', id: tid }, { orgId: id, internal: !!dto.internal, status: dto.status }, req.ip);
    return c;
  }
}

@Module({ imports: [SupportModule], controllers: [PlatformOpsController], providers: [PlatformOpsService, PlatformGuard] })
export class PlatformOpsModule {}
