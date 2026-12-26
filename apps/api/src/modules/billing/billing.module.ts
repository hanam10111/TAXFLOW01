import { Body, ConflictException, Controller, Get, HttpCode, Module, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { AuthUser } from '../../common/auth.types';
import { AuditService } from '../../common/audit.service';
import { BillingService } from '../../common/billing.service';
import { SupportModule, SupportService } from '../support/support.module';

class ChangeRequestDto {
  @IsString() @MaxLength(32) planKey: string;
  @IsIn(['MONTHLY', 'YEARLY']) billingCycle: 'MONTHLY' | 'YEARLY';
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}

class AcceptTermsDto { @IsString() @MaxLength(32) version: string; }

@ApiTags('billing') @ApiBearerAuth() @Controller('billing')
export class BillingController {
  constructor(private svc: BillingService, private audit: AuditService, private support: SupportService) {}
  /** Mọi người dùng: dùng cho biểu ngữ nhắc dùng thử / hết hạn. */
  @Get('status') status(@CurrentUser() u: AuthUser) { return this.svc.status(u.orgId); }
  @RequirePerms('billing:view') @Get('overview') overview(@CurrentUser() u: AuthUser) { return this.svc.overview(u.orgId); }
  @RequirePerms('billing:view') @Get('plans') plans() { return this.svc.plans(true); }
  @RequirePerms('billing:view') @Get('invoices') invoices(@CurrentUser() u: AuthUser) { return this.svc.invoices(u.orgId); }

  /** Yêu cầu đổi/nâng gói: tạo phiếu hỗ trợ loại BILLING để quản trị nền tảng xử lý và lập hóa đơn. */
  @RequirePerms('billing:manage') @Post('change-request') async change(@CurrentUser() u: AuthUser, @Body() dto: ChangeRequestDto) {
    const plan = (await this.svc.plans(true)).find((p) => p.key === dto.planKey);
    if (!plan) throw new ConflictException('Gói không tồn tại hoặc không còn bán.');
    const t = await this.support.create(u, { subject: `Yêu cầu đổi gói sang "${plan.name}" (${dto.billingCycle === 'YEARLY' ? 'theo năm' : 'theo tháng'})`, description: dto.note?.trim() || `Đề nghị chuyển sang gói ${plan.name}, chu kỳ ${dto.billingCycle === 'YEARLY' ? 'năm' : 'tháng'}.`, category: 'BILLING', priority: 'NORMAL' });
    return { ok: true, ticketId: t.id, code: t.code };
  }
  @RequirePerms('billing:manage') @HttpCode(200) @Post('cancel') async cancel(@CurrentUser() u: AuthUser) {
    const s = await this.svc.cancelAtEnd(u.orgId, true);
    await this.audit.record(u, { action: 'billing.cancel_at_end', entityType: 'subscription', entityId: s.id, summary: 'Yêu cầu không gia hạn khi hết kỳ hiện tại' });
    return { ok: true, cancelAtPeriodEnd: true };
  }
  @RequirePerms('billing:manage') @HttpCode(200) @Post('resume') async resume(@CurrentUser() u: AuthUser) {
    const s = await this.svc.cancelAtEnd(u.orgId, false);
    await this.audit.record(u, { action: 'billing.resume', entityType: 'subscription', entityId: s.id, summary: 'Hủy yêu cầu không gia hạn' });
    return { ok: true, cancelAtPeriodEnd: false };
  }
  /** Người có quyền quản lý gói đồng ý điều khoản thay mặt tổ chức (phiên bản mới, hoặc tổ chức được tạo hộ). */
  @RequirePerms('billing:manage') @HttpCode(200) @Post('accept-terms') async acceptTerms(@CurrentUser() u: AuthUser, @Body() dto: AcceptTermsDto) {
    const r = await this.svc.acceptTerms(u.orgId, dto.version);
    await this.audit.record(u, { action: 'org.terms_accept', entityType: 'organization', entityId: u.orgId, summary: `Đồng ý điều khoản phiên bản ${dto.version}` });
    return r;
  }
  /** Thanh toán trực tuyến: chưa kết nối cổng nào → trả lỗi rõ ràng, KHÔNG giả lập thanh toán. */
  @RequirePerms('billing:manage') @Post('checkout') checkout() {
    throw new ConflictException({ statusCode: 409, message: 'Thanh toán trực tuyến chưa được kết nối. Hãy gửi yêu cầu đổi gói, quản trị nền tảng sẽ gửi hóa đơn chuyển khoản.', code: 'GATEWAY_NOT_INTEGRATED' });
  }
}

@Module({ imports: [SupportModule], controllers: [BillingController] })
export class BillingModule {}
