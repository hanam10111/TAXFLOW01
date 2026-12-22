import { Controller, Get, Injectable, Module, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators';
import { PrismaService } from '../../prisma/prisma.service';
import { PlatformGuard } from './platform-admin.module';
import { legalMissing, legalReviewed, LEGAL_VERSION } from '../legal/legal.content';

export type CheckStatus = 'OK' | 'WARN' | 'FAIL' | 'MANUAL';
export interface Check { key: string; group: string; label: string; status: CheckStatus; detail: string; fix?: string }

/**
 * Kiểm tra "sẵn sàng bán" (V5 Phase 12) – chỉ đọc cấu hình & đếm số liệu nền tảng, KHÔNG đọc dữ liệu nghiệp vụ của tổ chức.
 * FAIL = chặn ra mắt; WARN = nên xử lý; MANUAL = việc con người phải xác nhận (hệ thống không tự kiểm tra được).
 */
@Injectable()
export class LaunchReadinessService {
  constructor(private prisma: PrismaService) {}

  async run(env: NodeJS.ProcessEnv = process.env) {
    const c: Check[] = [];
    const add = (key: string, group: string, label: string, ok: boolean, detail: string, fix?: string, level: 'FAIL' | 'WARN' = 'FAIL') =>
      c.push({ key, group, label, status: ok ? 'OK' : level, detail, ...(ok ? {} : { fix }) });
    const manual = (key: string, label: string, detail: string) => c.push({ key, group: 'Việc cần người xác nhận', label, status: 'MANUAL', detail });

    // ── Cấu hình & bảo mật
    add('env.production', 'Cấu hình & bảo mật', 'Chạy ở chế độ production', env.NODE_ENV === 'production', `NODE_ENV=${env.NODE_ENV ?? '(trống)'}`, 'Đặt NODE_ENV=production (docker-compose đã đặt sẵn).');
    add('env.jwt', 'Cấu hình & bảo mật', 'JWT_SECRET đủ mạnh (≥32 ký tự)', (env.JWT_SECRET ?? '').length >= 32, `${(env.JWT_SECRET ?? '').length} ký tự`, 'Tạo chuỗi ngẫu nhiên dài trong .env (scripts/may-chu.sh tự tạo).');
    add('env.throttle', 'Cấu hình & bảo mật', 'Giới hạn tần suất (chống dò mật khẩu) đang bật', env.THROTTLE_DISABLED !== '1', env.THROTTLE_DISABLED === '1' ? 'THROTTLE_DISABLED=1' : 'bật', 'Bỏ THROTTLE_DISABLED khỏi .env.');
    add('env.queue', 'Cấu hình & bảo mật', 'Hàng đợi tác vụ nền đang bật', env.QUEUE_DISABLED !== '1', env.QUEUE_DISABLED === '1' ? 'QUEUE_DISABLED=1' : 'bật', 'Bỏ QUEUE_DISABLED khỏi .env.');
    add('env.https', 'Cấu hình & bảo mật', 'APP_URL dùng https', /^https:\/\//i.test(env.APP_URL ?? ''), env.APP_URL || '(trống)', 'Đặt APP_URL=https://tên-miền-của-bạn.');
    add('env.metrics', 'Cấu hình & bảo mật', 'Số liệu giám sát có khóa riêng (METRICS_TOKEN ≥16 ký tự)', (env.METRICS_TOKEN ?? '').length >= 16, (env.METRICS_TOKEN ?? '').length >= 16 ? 'đã đặt' : 'chưa đặt', 'Đặt METRICS_TOKEN rồi cấu hình Prometheus/giám sát.', 'WARN');
    add('env.alerts', 'Cấu hình & bảo mật', 'Có kênh cảnh báo lỗi (ERROR_WEBHOOK_URL)', !!env.ERROR_WEBHOOK_URL, env.ERROR_WEBHOOK_URL ? 'đã đặt' : 'chưa đặt', 'Đặt webhook Slack/Teams/Discord để biết ngay khi hệ thống lỗi 5xx.', 'WARN');

    // ── Đăng ký & email
    const selfReg = env.SELF_REGISTRATION === '1';
    const smtp = !!env.SMTP_HOST;
    add('reg.mode', 'Đăng ký & email', 'Chế độ đăng ký', true, selfReg ? 'Tự đăng ký đang MỞ (người lạ tự tạo tổ chức dùng thử)' : 'Tự đăng ký đang TẮT (tạo tổ chức qua quản trị nền tảng/ lời mời)');
    add('reg.smtp', 'Đăng ký & email', 'Máy chủ email (SMTP) đã cấu hình', smtp, smtp ? `${env.SMTP_HOST}` : 'chưa có SMTP_HOST', 'Khai báo SMTP_* trong .env – cần để gửi xác thực email, quên mật khẩu, mời nhân viên.', selfReg ? 'FAIL' : 'WARN');
    const [failedMail, pendingOld] = await Promise.all([
      this.prisma.emailOutbox.count({ where: { status: 'FAILED', createdAt: { gt: new Date(Date.now() - 86400_000) } } }),
      this.prisma.emailOutbox.count({ where: { status: 'PENDING', createdAt: { lt: new Date(Date.now() - 3600_000) } } }),
    ]);
    add('reg.outbox', 'Đăng ký & email', 'Không có email lỗi/kẹt trong 24 giờ', failedMail === 0 && pendingOld === 0, `lỗi: ${failedMail}, kẹt >1 giờ: ${pendingOld}`, 'Xem Cài đặt → Email của từng tổ chức hoặc log SMTP.', 'WARN');

    // ── Pháp lý
    const missing = legalMissing(env);
    add('legal.info', 'Pháp lý', 'Đã khai báo thông tin đơn vị trong điều khoản', missing.length === 0, missing.length ? `thiếu: ${missing.join(', ')}` : `phiên bản ${LEGAL_VERSION}`, 'Điền các biến LEGAL_*/SUPPORT_EMAIL/SUPPORT_HOURS/SLA_UPTIME_TARGET trong .env.');
    add('legal.review', 'Pháp lý', 'Luật sư đã rà soát điều khoản/chính sách', legalReviewed(env), legalReviewed(env) ? 'LEGAL_REVIEWED=1' : 'văn bản hiện là BẢN MẪU chưa rà soát', 'Nhờ luật sư xem docs/09-LAUNCH.md mục Pháp lý, chỉnh văn bản, rồi đặt LEGAL_REVIEWED=1.');

    // ── Thương mại
    const plans = await this.prisma.plan.findMany({ where: { isActive: true, isPublic: true } });
    const paid = plans.filter((p) => p.priceMonthly > 0);
    add('biz.plans', 'Thương mại', 'Có ít nhất 1 gói trả phí đang bán công khai', paid.length > 0, `${plans.length} gói công khai, ${paid.length} gói có giá`, 'Đặt giá gói trong quản trị nền tảng (PUT /platform-admin/plans/:key).');
    const bank = !!(env.BILLING_BANK_NAME && env.BILLING_BANK_ACCOUNT && env.BILLING_BANK_HOLDER);
    add('biz.bank', 'Thương mại', 'Đã khai báo tài khoản nhận chuyển khoản', bank, bank ? 'đã khai báo' : 'thiếu BILLING_BANK_NAME/ACCOUNT/HOLDER', 'Khai báo 3 biến BILLING_BANK_* để khách thấy nơi chuyển tiền trên màn Gói dịch vụ.');
    c.push({ key: 'biz.gateway', group: 'Thương mại', label: 'Cổng thanh toán trực tuyến (VNPay/MoMo/Stripe)', status: 'WARN', detail: 'CHƯA kết nối – thu tiền bằng chuyển khoản, ghi nhận thủ công', fix: 'Cần hợp đồng merchant + khóa API; làm sau khi có lượng khách đủ lớn.' });

    // ── Vận hành nền tảng
    const [admins, admins2fa, demoAdmins, demoUsers, jobFail] = await Promise.all([
      this.prisma.platformAdmin.count({ where: { status: 'ACTIVE' } }),
      this.prisma.platformAdmin.count({ where: { status: 'ACTIVE', totpEnabledAt: { not: null } } }),
      this.prisma.platformAdmin.count({ where: { status: 'ACTIVE', OR: [{ email: { endsWith: '@demo.local' } }, { email: { endsWith: '@test.local' } }, { email: { endsWith: '@example.com' } }] } }),
      this.prisma.user.count({ where: { deletedAt: null, status: 'ACTIVE', OR: [{ email: { endsWith: '@demo.local' } }, { email: { endsWith: '@test.local' } }] } }),
      this.prisma.jobRun.count({ where: { status: 'FAILED', startedAt: { gt: new Date(Date.now() - 86400_000) } } }),
    ]);
    add('ops.admin', 'Vận hành nền tảng', 'Có tài khoản quản trị nền tảng', admins > 0, `${admins} tài khoản`, 'Tạo bằng lệnh bootstrap trong HUONG-DAN-DAT-LEN-MAY-CHU.md.');
    add('ops.admin2fa', 'Vận hành nền tảng', 'Mọi quản trị nền tảng đã bật xác thực 2 bước', admins > 0 && admins2fa === admins, `${admins2fa}/${admins}`, 'Bật 2FA cho từng quản trị nền tảng.', 'WARN');
    add('ops.demo', 'Vận hành nền tảng', 'Không còn tài khoản demo/thử (@demo.local, @test.local, @example.com)', demoAdmins + demoUsers === 0, `quản trị nền tảng: ${demoAdmins}, người dùng: ${demoUsers}`, 'Khóa hoặc xóa tài khoản demo trước khi mở cho khách thật.');
    add('ops.jobs', 'Vận hành nền tảng', 'Không có tác vụ nền lỗi trong 24 giờ', jobFail === 0, `${jobFail} lượt lỗi`, 'Xem GET /platform-admin/jobs.', 'WARN');

    manual('m.backup', 'Sao lưu đêm đang chạy và đã diễn tập khôi phục trong 30 ngày', 'Chạy `bash scripts/kiem-tra-khoi-phuc-db.sh` và kiểm tra thư mục sao lưu có file mới mỗi ngày; chép bản sao ra ngoài máy chủ.');
    manual('m.deploy', 'Đã thử cài đặt, cập nhật và hoàn tác trên máy chủ thật', 'Các script đã thử bằng lệnh giả; cần một lần chạy thật trên máy chủ staging.');
    manual('m.payment', 'Đã thử trọn vòng thu tiền thật: yêu cầu gói → hóa đơn → chuyển khoản → ghi nhận', 'Dùng một tổ chức thử và khoản nhỏ; kiểm tra email và trạng thái thuê bao.');
    manual('m.pentest', 'Kiểm thử xâm nhập/DAST độc lập', 'Hệ thống chỉ có kiểm thử tự động nội bộ (docs/06-SECURITY.md).');
    manual('m.monitor', 'Giám sát bên ngoài (uptime) trên /api/health/ready và người nhận cảnh báo', 'Đặt dịch vụ giám sát ngoài và ghi rõ ai trực.');
    manual('m.privacy', 'Rà soát dữ liệu cá nhân (Nghị định 13/2023): hồ sơ đánh giá tác động, danh sách bên xử lý phụ', 'Cần người chịu trách nhiệm pháp lý của đơn vị vận hành xác nhận.');

    const count = (s: CheckStatus) => c.filter((x) => x.status === s).length;
    return { generatedAt: new Date().toISOString(), summary: { ok: count('OK'), warn: count('WARN'), fail: count('FAIL'), manual: count('MANUAL') }, canLaunch: count('FAIL') === 0, checks: c };
  }
}

@ApiTags('platform-admin') @Public() @UseGuards(PlatformGuard) @Controller('platform-admin')
export class LaunchReadinessController {
  constructor(private svc: LaunchReadinessService) {}
  @Get('launch-readiness') run() { return this.svc.run(); }
}

@Module({ controllers: [LaunchReadinessController], providers: [LaunchReadinessService, PlatformGuard] })
export class LaunchReadinessModule {}
