import { Body, Controller, Get, HttpCode, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsInt, IsISO8601, IsObject, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';
import type { Request } from 'express';
import { PrismaService } from '../../prisma/prisma.service';
import { Public } from '../../common/decorators';
import { BillingService } from '../../common/billing.service';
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

type PAdmin = { id: string; email: string; fullName: string };
const adminOf = (req: Request) => (req as any).platformAdmin as PAdmin;

@Injectable()
class PlatformOpsService {
  constructor(private prisma: PrismaService, private billing: BillingService, private support: SupportService) {}
  async log(a: PAdmin, action: string, summary: string, target: { type: string; id: string }, meta?: object, ip?: string) {
    await this.prisma.platformAuditLog.create({ data: { adminId: a.id, adminEmail: a.email, action, targetType: target.type, targetId: target.id, summary, meta: meta as any, ip } });
  }
  async subscription(orgId: string) {
    const o = await this.prisma.organization.findFirst({ where: { id: orgId, deletedAt: null }, select: { id: true, name: true } });
    if (!o) throw new NotFoundException('Không tìm thấy tổ chức.');
    const [ov, invoices] = await Promise.all([this.billing.overview(orgId), this.billing.invoices(orgId)]);
    return { organization: o, ...ov, invoices };
  }
  get b() { return this.billing; }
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
