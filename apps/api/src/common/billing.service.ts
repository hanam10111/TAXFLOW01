import { LEGAL_VERSION } from '../modules/legal/legal.content';
import { BadRequestException, ConflictException, HttpException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CounterService } from './counter.service';
import { NotificationsService } from './notifications.service';

export type LimitKey = 'users' | 'companies' | 'storage' | 'aiJobs';
const LIMIT_FIELD: Record<LimitKey, string> = { users: 'maxUsers', companies: 'maxCompanies', storage: 'maxStorageMb', aiJobs: 'monthlyAiJobs' };
const LIMIT_LABEL: Record<LimitKey, string> = { users: 'số người dùng', companies: 'số doanh nghiệp', storage: 'dung lượng lưu trữ', aiJobs: 'lượt AI/OCR trong tháng' };
/** Quá hạn gia hạn bao nhiêu ngày thì khóa thao tác thêm mới (vẫn xem & xuất được dữ liệu). */
export const GRACE_DAYS = Number(process.env.BILLING_GRACE_DAYS ?? 7);
const DAY = 86_400_000;

export type SubState = 'NONE' | 'TRIALING' | 'ACTIVE' | 'PAST_DUE' | 'CANCELLED' | 'EXPIRED';
export interface Effective { state: SubState; blocked: boolean; endsAt: Date | null; daysLeft: number | null }

export function addMonths(d: Date, n: number) {
  const r = new Date(d.getTime());
  const day = r.getUTCDate();
  r.setUTCDate(1); r.setUTCMonth(r.getUTCMonth() + n);
  const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(day, last));
  return r;
}

/** Trạng thái thực tế của thuê bao tại thời điểm `now` (không phụ thuộc việc job quét đã chạy hay chưa). */
export function effectiveState(sub: { status: string; trialEndsAt: Date | null; currentPeriodEnd: Date | null; cancelAtPeriodEnd: boolean } | null, now = new Date()): Effective {
  if (!sub) return { state: 'NONE', blocked: false, endsAt: null, daysLeft: null };
  const left = (d: Date | null) => (d ? Math.ceil((d.getTime() - now.getTime()) / DAY) : null);
  if (sub.status === 'CANCELLED') return { state: 'CANCELLED', blocked: true, endsAt: sub.currentPeriodEnd, daysLeft: null };
  if (sub.status === 'EXPIRED') return { state: 'EXPIRED', blocked: true, endsAt: sub.trialEndsAt ?? sub.currentPeriodEnd, daysLeft: null };
  if (sub.status === 'TRIALING') {
    const end = sub.trialEndsAt;
    if (end && end <= now) return sub.cancelAtPeriodEnd ? { state: 'CANCELLED', blocked: true, endsAt: end, daysLeft: null } : { state: 'EXPIRED', blocked: true, endsAt: end, daysLeft: null };
    return { state: 'TRIALING', blocked: false, endsAt: end, daysLeft: left(end) };
  }
  const end = sub.currentPeriodEnd;
  if (end && end <= now) {
    if (sub.cancelAtPeriodEnd) return { state: 'CANCELLED', blocked: true, endsAt: end, daysLeft: null };
    if (end.getTime() + GRACE_DAYS * DAY <= now.getTime()) return { state: 'EXPIRED', blocked: true, endsAt: end, daysLeft: null };
    return { state: 'PAST_DUE', blocked: false, endsAt: end, daysLeft: left(end) };
  }
  return { state: 'ACTIVE', blocked: false, endsAt: end, daysLeft: left(end) };
}

const PaymentRequired = (msg: string, code: string) => new HttpException({ statusCode: 402, message: msg, code }, 402);

@Injectable()
export class BillingService {
  private log = new Logger('Billing');
  constructor(private prisma: PrismaService, private counter: CounterService, private notif: NotificationsService) {}

  // ───────── gói ─────────
  plans(publicOnly = true) {
    return this.prisma.plan.findMany({ where: publicOnly ? { isActive: true, isPublic: true } : {}, orderBy: { sortOrder: 'asc' } });
  }
  async upsertPlan(key: string, d: { name?: string; description?: string | null; priceMonthly?: number; priceYearly?: number; trialDays?: number; limits?: Record<string, number | null>; features?: string[]; isActive?: boolean; isPublic?: boolean; sortOrder?: number }) {
    if (!/^[a-z][a-z0-9_-]{1,31}$/.test(key)) throw new BadRequestException('Mã gói chỉ gồm chữ thường, số, "-" hoặc "_" (2–32 ký tự).');
    if (d.limits) for (const [k, v] of Object.entries(d.limits)) {
      if (!Object.values(LIMIT_FIELD).includes(k)) throw new BadRequestException(`Hạn mức không hợp lệ: ${k}.`);
      if (v !== null && (!Number.isInteger(v) || v < 0)) throw new BadRequestException(`Hạn mức ${k} phải là số nguyên không âm hoặc để trống (không giới hạn).`);
    }
    const ex = await this.prisma.plan.findUnique({ where: { key } });
    if (!ex && !d.name) throw new BadRequestException('Gói mới cần có tên.');
    const data: Prisma.PlanUncheckedUpdateInput = { ...d, limits: d.limits as Prisma.InputJsonValue | undefined, features: d.features as Prisma.InputJsonValue | undefined };
    return ex
      ? this.prisma.plan.update({ where: { key }, data })
      : this.prisma.plan.create({ data: { key, name: d.name!, description: d.description ?? null, priceMonthly: d.priceMonthly ?? 0, priceYearly: d.priceYearly ?? 0, trialDays: d.trialDays ?? 0, limits: (d.limits ?? {}) as Prisma.InputJsonValue, features: (d.features ?? []) as Prisma.InputJsonValue, isActive: d.isActive ?? true, isPublic: d.isPublic ?? true, sortOrder: d.sortOrder ?? 0 } });
  }

  // ───────── thuê bao ─────────
  /** Tổ chức tự đăng ký: bắt đầu dùng thử. Tổ chức tạo bằng đường khác (cài tự quản, test) không bị gán thuê bao. */
  async startTrial(orgId: string, now = new Date()) {
    const plan = await this.prisma.plan.findUnique({ where: { key: 'trial' } });
    if (!plan || !plan.isActive) return null;
    return this.prisma.subscription.upsert({
      where: { organizationId: orgId }, update: {},
      create: { organizationId: orgId, planKey: plan.key, status: 'TRIALING', billingCycle: 'MONTHLY', trialEndsAt: new Date(now.getTime() + plan.trialDays * DAY) },
    });
  }

  async get(orgId: string) {
    const sub = await this.prisma.subscription.findUnique({ where: { organizationId: orgId }, include: { plan: true } });
    return { sub, eff: effectiveState(sub), limits: ((sub?.plan.limits ?? {}) as Record<string, number | null>) };
  }

  /** Dạng gọn cho mọi người dùng đã đăng nhập (hiện biểu ngữ nhắc dùng thử / hết hạn). */
  async status(orgId: string) {
    const { sub, eff } = await this.get(orgId);
    // Chỉ tổ chức dùng dịch vụ thuê bao mới cần chấp nhận điều khoản (bản cài tự quản thì không).
    const org = sub ? await this.prisma.organization.findUnique({ where: { id: orgId }, select: { termsVersion: true } }) : null;
    return { termsRequired: !!sub && org?.termsVersion !== LEGAL_VERSION, termsVersion: LEGAL_VERSION, managed: !!sub, state: eff.state, blocked: eff.blocked, daysLeft: eff.daysLeft, endsAt: eff.endsAt, planName: sub?.plan.name ?? null, planKey: sub?.planKey ?? null };
  }

  async acceptTerms(orgId: string, version: string) {
    if (version !== LEGAL_VERSION) throw new BadRequestException('Điều khoản đã có phiên bản khác. Hãy tải lại trang và đọc bản mới.');
    await this.prisma.organization.update({ where: { id: orgId }, data: { termsVersion: version, termsAcceptedAt: new Date() } });
    return { ok: true, version };
  }

  async usage(orgId: string, now = new Date()) {
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const [users, companies, storage, aiJobs] = await Promise.all([
      this.prisma.user.count({ where: { organizationId: orgId, deletedAt: null, userType: 'STAFF' } }),
      this.prisma.company.count({ where: { organizationId: orgId, deletedAt: null } }),
      this.prisma.documentVersion.aggregate({ where: { organizationId: orgId }, _sum: { size: true } }),
      this.prisma.aiJob.count({ where: { organizationId: orgId, createdAt: { gte: monthStart }, deletedAt: null } }),
    ]);
    return { users, companies, storageBytes: storage._sum.size ?? 0, aiJobs };
  }

  async overview(orgId: string) {
    const { sub, eff, limits } = await this.get(orgId);
    const usage = await this.usage(orgId);
    const lim = (k: LimitKey) => (sub ? (limits[LIMIT_FIELD[k]] ?? null) : null);
    return {
      managed: !!sub,
      subscription: sub && { planKey: sub.planKey, planName: sub.plan.name, status: sub.status, effectiveState: eff.state, blocked: eff.blocked, billingCycle: sub.billingCycle, trialEndsAt: sub.trialEndsAt, currentPeriodStart: sub.currentPeriodStart, currentPeriodEnd: sub.currentPeriodEnd, cancelAtPeriodEnd: sub.cancelAtPeriodEnd, daysLeft: eff.daysLeft, priceMonthly: sub.plan.priceMonthly, priceYearly: sub.plan.priceYearly, features: sub.plan.features },
      usage: {
        users: { used: usage.users, limit: lim('users') },
        companies: { used: usage.companies, limit: lim('companies') },
        storageMb: { used: Math.round((usage.storageBytes / 1048576) * 10) / 10, limit: lim('storage') },
        aiJobs: { used: usage.aiJobs, limit: lim('aiJobs') },
      },
      gateways: this.gateways(),
      payment: this.payment(),
    };
  }

  /** Thông tin chuyển khoản (đặt qua biến môi trường BILLING_BANK_*). Chưa khai báo → configured=false, giao diện hướng dẫn liên hệ hỗ trợ. */
  payment() {
    const e = process.env; const bank = e.BILLING_BANK_NAME?.trim(), account = e.BILLING_BANK_ACCOUNT?.trim(), holder = e.BILLING_BANK_HOLDER?.trim();
    const configured = !!(bank && account && holder);
    return { method: 'BANK_TRANSFER', configured, bank: configured ? bank : null, account: configured ? account : null, holder: configured ? holder : null, memoHint: 'Ghi số hóa đơn (ví dụ HD-00001) vào nội dung chuyển khoản.', gateway: 'NOT_INTEGRATED' };
  }

  /** Cổng thanh toán trực tuyến: CHƯA kết nối (cần hợp đồng/khóa của nhà cung cấp). Không giả lập thanh toán. */
  gateways() {
    return ['VNPAY', 'MOMO', 'STRIPE'].map((key) => ({ key, status: 'NOT_INTEGRATED', note: 'Chưa kết nối – cần tài khoản merchant và khóa API của nhà cung cấp. Hiện thanh toán bằng chuyển khoản, quản trị nền tảng ghi nhận thủ công.' }));
  }

  /** Chặn thêm mới khi hết hạn / vượt hạn mức. Tổ chức không có thuê bao: không giới hạn. */
  async assertCanAdd(orgId: string, key: LimitKey, extra = 1) {
    const { sub, eff, limits } = await this.get(orgId);
    if (!sub) return;
    if (eff.blocked) {
      throw PaymentRequired(eff.state === 'CANCELLED' ? 'Thuê bao đã hủy. Vẫn xem và xuất dữ liệu được; hãy liên hệ để kích hoạt lại gói trước khi thêm mới.' : 'Thuê bao đã hết hạn. Vẫn xem và xuất dữ liệu được; hãy gia hạn hoặc nâng cấp gói trước khi thêm mới.', 'SUBSCRIPTION_INACTIVE');
    }
    const max = limits[LIMIT_FIELD[key]];
    if (max === null || max === undefined) return;
    const u = await this.usage(orgId);
    const used = key === 'users' ? u.users : key === 'companies' ? u.companies : key === 'aiJobs' ? u.aiJobs : Math.ceil(u.storageBytes / 1048576);
    const add = key === 'storage' ? Math.ceil(extra / 1048576) : extra; // storage: extra tính bằng byte
    if (used + add > max) throw PaymentRequired(`Đã đạt hạn mức ${LIMIT_LABEL[key]} của gói ${sub.plan.name} (${used}/${max}${key === 'storage' ? ' MB' : ''}). Hãy nâng cấp gói để tiếp tục.`, 'PLAN_LIMIT_REACHED');
  }

  async cancelAtEnd(orgId: string, on: boolean) {
    const { sub, eff } = await this.get(orgId);
    if (!sub) throw new NotFoundException('Tổ chức không dùng thuê bao (không có gì để hủy).');
    if (eff.blocked) throw new ConflictException('Thuê bao đã kết thúc; hãy liên hệ để kích hoạt lại.');
    return this.prisma.subscription.update({ where: { organizationId: orgId }, data: { cancelAtPeriodEnd: on } });
  }

  invoices(orgId: string) {
    return this.prisma.billingInvoice.findMany({ where: { organizationId: orgId }, orderBy: { createdAt: 'desc' }, take: 200 });
  }

  // ───────── quản trị nền tảng ─────────
  /** Gán gói/trạng thái thủ công (ví dụ tặng gói, gia hạn đặc biệt). Không tạo hóa đơn. */
  async setSubscription(orgId: string, d: { planKey: string; billingCycle?: 'MONTHLY' | 'YEARLY'; status?: 'TRIALING' | 'ACTIVE' | 'CANCELLED' | 'EXPIRED'; periodEnd?: Date; trialEndsAt?: Date }) {
    await this.orgOrFail(orgId);
    const plan = await this.prisma.plan.findUnique({ where: { key: d.planKey } });
    if (!plan) throw new BadRequestException('Gói không tồn tại.');
    const now = new Date();
    const status = d.status ?? 'ACTIVE';
    const cycle = d.billingCycle ?? 'MONTHLY';
    const data = {
      planKey: plan.key, status, billingCycle: cycle, cancelAtPeriodEnd: false,
      ...(status === 'ACTIVE' ? { currentPeriodStart: now, currentPeriodEnd: d.periodEnd ?? addMonths(now, cycle === 'YEARLY' ? 12 : 1), trialEndsAt: null } : {}),
      ...(status === 'TRIALING' ? { trialEndsAt: d.trialEndsAt ?? new Date(now.getTime() + Math.max(plan.trialDays, 1) * DAY) } : {}),
      ...(status === 'CANCELLED' ? { cancelledAt: now } : {}),
    };
    return this.prisma.subscription.upsert({ where: { organizationId: orgId }, update: data, create: { organizationId: orgId, ...data } });
  }

  async createInvoice(adminId: string | undefined, orgId: string, d: { planKey: string; billingCycle: 'MONTHLY' | 'YEARLY'; amount?: number; dueDays?: number; note?: string }) {
    await this.orgOrFail(orgId);
    const plan = await this.prisma.plan.findUnique({ where: { key: d.planKey } });
    if (!plan || !plan.isActive) throw new BadRequestException('Gói không tồn tại hoặc đã ngừng bán.');
    const amount = d.amount ?? (d.billingCycle === 'YEARLY' ? plan.priceYearly : plan.priceMonthly);
    if (!Number.isInteger(amount) || amount < 0) throw new BadRequestException('Số tiền phải là số nguyên không âm (VND).');
    const sub = await this.prisma.subscription.findUnique({ where: { organizationId: orgId } });
    const now = new Date();
    // Gia hạn cùng gói khi còn hạn thì nối tiếp; đổi gói hoặc đã hết hạn thì tính từ hôm nay.
    const start = sub && sub.status === 'ACTIVE' && sub.planKey === plan.key && sub.currentPeriodEnd && sub.currentPeriodEnd > now ? sub.currentPeriodEnd : now;
    const end = addMonths(start, d.billingCycle === 'YEARLY' ? 12 : 1);
    return this.prisma.$transaction(async (tx) => {
      const number = await this.counter.code(orgId, 'BILLING_INVOICE', 'HD-', 5, tx);
      return tx.billingInvoice.create({ data: { organizationId: orgId, number, planKey: plan.key, billingCycle: d.billingCycle, periodStart: start, periodEnd: end, amount, dueDate: new Date(now.getTime() + (d.dueDays ?? 7) * DAY), note: d.note, createdBy: adminId } });
    });
  }

  /** Ghi nhận đã nhận tiền (chuyển khoản/tiền mặt) → kích hoạt/gia hạn thuê bao theo hóa đơn. */
  async payInvoice(orgId: string, invoiceId: string, d: { method: 'BANK_TRANSFER' | 'CASH' | 'OTHER'; reference?: string; note?: string }) {
    const inv = await this.prisma.billingInvoice.findFirst({ where: { id: invoiceId, organizationId: orgId } });
    if (!inv) throw new NotFoundException('Không tìm thấy hóa đơn.');
    if (inv.status !== 'OPEN') throw new ConflictException(inv.status === 'PAID' ? 'Hóa đơn đã được thanh toán.' : 'Hóa đơn đã bị hủy.');
    return this.prisma.$transaction(async (tx) => {
      // updateMany có điều kiện trạng thái → hai yêu cầu ghi nhận đồng thời chỉ một cái thắng.
      const r = await tx.billingInvoice.updateMany({ where: { id: inv.id, organizationId: orgId, status: 'OPEN' }, data: { status: 'PAID', paidAt: new Date(), method: d.method, reference: d.reference, note: d.note ?? inv.note } });
      if (r.count !== 1) throw new ConflictException('Hóa đơn vừa được xử lý.');
      const data = { planKey: inv.planKey, status: 'ACTIVE', billingCycle: inv.billingCycle, currentPeriodStart: inv.periodStart, currentPeriodEnd: inv.periodEnd, trialEndsAt: null, cancelAtPeriodEnd: false, cancelledAt: null };
      await tx.subscription.upsert({ where: { organizationId: orgId }, update: data, create: { organizationId: orgId, ...data } });
      return tx.billingInvoice.findUniqueOrThrow({ where: { id: inv.id } });
    });
  }

  async voidInvoice(orgId: string, invoiceId: string, reason?: string) {
    const inv = await this.prisma.billingInvoice.findFirst({ where: { id: invoiceId, organizationId: orgId } });
    if (!inv) throw new NotFoundException('Không tìm thấy hóa đơn.');
    if (inv.status !== 'OPEN') throw new ConflictException('Chỉ hủy được hóa đơn chưa thanh toán.');
    return this.prisma.billingInvoice.update({ where: { id: inv.id }, data: { status: 'VOID', note: reason ?? inv.note } });
  }

  private async orgOrFail(orgId: string) {
    const o = await this.prisma.organization.findFirst({ where: { id: orgId, deletedAt: null } });
    if (!o) throw new NotFoundException('Không tìm thấy tổ chức.');
    return o;
  }

  // ───────── quét định kỳ ─────────
  /** Cập nhật trạng thái đã lưu theo trạng thái thực tế + nhắc sắp hết hạn (1 lần cho mỗi mốc 7/3/1/0 ngày). */
  async sweep(now = new Date()) {
    const subs = await this.prisma.subscription.findMany({ include: { organization: { select: { id: true, status: true, deletedAt: true } } } });
    let changed = 0, warned = 0;
    for (const s of subs) {
      const e = effectiveState(s, now);
      if (e.state !== 'NONE' && e.state !== s.status) {
        await this.prisma.subscription.update({ where: { id: s.id }, data: { status: e.state, ...(e.state === 'CANCELLED' ? { cancelledAt: now } : {}) } });
        changed++;
      }
      if (s.organization.deletedAt || s.organization.status !== 'ACTIVE') continue;
      const warnAt = [7, 3, 1];
      const dl = e.daysLeft;
      if ((e.state === 'TRIALING' || e.state === 'ACTIVE') && dl !== null && warnAt.includes(dl) && !s.cancelAtPeriodEnd) {
        warned += await this.notifyAdmins(s.organizationId, `sub-warn:${s.id}:${dl}:${(e.endsAt ?? now).toISOString().slice(0, 10)}`, e.state === 'TRIALING' ? `Dùng thử còn ${dl} ngày` : `Gói dịch vụ còn ${dl} ngày`, 'Vào Gói dịch vụ để xem hạn mức và liên hệ gia hạn/nâng cấp.');
      } else if (e.state === 'PAST_DUE' || e.state === 'EXPIRED') {
        warned += await this.notifyAdmins(s.organizationId, `sub-${e.state}:${s.id}:${(e.endsAt ?? now).toISOString().slice(0, 10)}`, e.state === 'EXPIRED' ? 'Thuê bao đã hết hạn' : 'Thuê bao quá hạn thanh toán', e.state === 'EXPIRED' ? 'Bạn vẫn xem và xuất được dữ liệu, nhưng không thêm mới được cho đến khi gia hạn.' : `Vui lòng gia hạn trong ${GRACE_DAYS} ngày để không bị khóa thao tác thêm mới.`);
      }
    }
    this.log.log(`billing-sweep: ${changed} đổi trạng thái, ${warned} thông báo`);
    return { changed, warned };
  }

  private async notifyAdmins(orgId: string, dedupeKey: string, title: string, body: string) {
    const admins = await this.prisma.user.findMany({ where: { organizationId: orgId, deletedAt: null, status: 'ACTIVE', userType: 'STAFF', role: { key: { in: ['SUPER_ADMIN', 'ADMIN'] } } }, select: { id: true } });
    return this.notif.notify({ orgId, event: 'billing.subscription', category: 'SYSTEM', userIds: admins.map((a) => a.id), title, body, link: '/billing', dedupeKey, important: true, force: true });
  }
}
