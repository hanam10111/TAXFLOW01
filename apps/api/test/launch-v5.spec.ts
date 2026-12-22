/**
 * V5 Phase 12 – Sẵn sàng bán thương mại: điều khoản công khai, đồng ý điều khoản khi đăng ký, thông tin chuyển khoản,
 * hành trình khách hàng từ đăng ký đến thanh toán/hết hạn, và kiểm tra "sẵn sàng ra mắt" của quản trị nền tảng.
 */
import { hash } from '@node-rs/argon2';
import { Boot, PASSWORD, auth, bootApp, createCompany, createOrg, login, uniq } from './helpers';
import { ARGON } from '../src/modules/organizations/organizations.service';
import { LEGAL_VERSION, renderLegal } from '../src/modules/legal/legal.content';
import { LaunchReadinessService } from '../src/modules/platform-admin/launch-readiness';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function mailToken(b: Boot, to: string, subject: string) {
  for (let i = 0; i < 50; i++) {
    const rows = await b.prisma.emailOutbox.findMany({ where: { toEmail: to, subject: { contains: subject } }, orderBy: { createdAt: 'desc' } });
    const m = rows[0] && /token=([A-Za-z0-9_-]+)/.exec(rows[0].bodyText); if (m) return m[1];
    await sleep(100);
  }
  return null;
}
const LEGAL_ENV = { LEGAL_COMPANY_NAME: 'Công ty Thử Nghiệm', LEGAL_ADDRESS: '1 Đường Thử, Hà Nội', SUPPORT_EMAIL: 'hotro@thu.example', SUPPORT_HOURS: '8:00–17:30 T2–T6', SLA_UPTIME_TARGET: '99,5%/tháng', LEGAL_SUBPROCESSORS: 'Nhà cung cấp máy chủ X' };
const GOOD_ENV: NodeJS.ProcessEnv = { NODE_ENV: 'production', JWT_SECRET: 'x'.repeat(40), APP_URL: 'https://app.thu.example', METRICS_TOKEN: 'm'.repeat(20), ERROR_WEBHOOK_URL: 'https://hooks.thu.example/x', SMTP_HOST: 'smtp.thu.example', SELF_REGISTRATION: '1', BILLING_BANK_NAME: 'NH Thử', BILLING_BANK_ACCOUNT: '0123456789', BILLING_BANK_HOLDER: 'CONG TY THU', LEGAL_REVIEWED: '1', ...LEGAL_ENV };

describe('V5 Phase 12: sẵn sàng bán thương mại', () => {
  let b: Boot; let pt: string; let pe: string;
  const get = (p: string, t?: string) => { const r = b.http().get(`/api${p}`); return t ? r.set(auth(t)) : r; };
  const post = (p: string, t: string | null, body: object = {}) => { const r = b.http().post(`/api${p}`); return (t ? r.set(auth(t)) : r).send(body); };
  const saved: Record<string, string | undefined> = {};
  const setEnv = (e: Record<string, string>) => { for (const [k, v] of Object.entries(e)) { if (!(k in saved)) saved[k] = process.env[k]; process.env[k] = v; } };
  const restoreEnv = () => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; delete saved[k]; } };

  beforeAll(async () => {
    b = await bootApp();
    pe = `${uniq('pa')}@test.local`;
    await b.prisma.platformAdmin.create({ data: { email: pe, fullName: 'PA Launch', passwordHash: await hash(PASSWORD, ARGON) } });
    pt = (await post('/platform-admin/auth/login', null, { email: pe, password: PASSWORD }).expect(200)).body.accessToken;
    await b.prisma.plan.upsert({ where: { key: 'starter' }, update: {}, create: { key: 'starter', name: 'Starter', priceMonthly: 490000, priceYearly: 4900000, limits: {}, features: [] } });
  }, 60_000);
  afterAll(async () => { restoreEnv(); await b.app.close(); });
  afterEach(() => restoreEnv());

  describe('văn bản pháp lý công khai', () => {
    it('xem được khi chưa đăng nhập; chỗ chưa khai báo hiện rõ, không bịa thông tin; 404 cho khóa lạ', async () => {
      for (const k of ['LEGAL_COMPANY_NAME', 'LEGAL_ADDRESS', 'SUPPORT_EMAIL', 'SUPPORT_HOURS', 'SLA_UPTIME_TARGET', 'LEGAL_SUBPROCESSORS', 'LEGAL_REVIEWED']) { saved[k] = process.env[k]; delete process.env[k]; }
      const list = (await get('/legal').expect(200)).body;
      expect(list).toMatchObject({ version: LEGAL_VERSION, reviewed: false, complete: false });
      expect(list.documents.map((d: any) => d.key)).toEqual(['terms', 'privacy', 'sla']);
      const t = (await get('/legal/terms').expect(200)).body;
      expect(t).toMatchObject({ key: 'terms', complete: false, reviewed: false }); expect(t.text).toContain('[CHƯA KHAI BÁO LEGAL_COMPANY_NAME]'); expect(t.text).toContain('30 ngày');
      await get('/legal/khong-co').expect(404);
      await get('/legal/..%2f..%2fetc').expect(404);
    });
    it('đủ thông tin → không còn chỗ trống; cờ đã rà soát theo LEGAL_REVIEWED; nội dung có đủ các điều khoản then chốt', async () => {
      setEnv({ ...LEGAL_ENV, LEGAL_REVIEWED: '1' } as Record<string, string>);
      for (const k of ['terms', 'privacy', 'sla']) {
        const d = (await get(`/legal/${k}`).expect(200)).body;
        expect(d.text).not.toContain('CHƯA KHAI BÁO'); expect(d.text).not.toContain('{{'); expect(d).toMatchObject({ complete: true, reviewed: true });
      }
      expect((await get('/legal/terms')).body.text).toContain('Công ty Thử Nghiệm');
      const priv = renderLegal('privacy').text; expect(priv).toMatch(/bên kiểm soát dữ liệu/); expect(priv).toMatch(/bên xử lý dữ liệu/); expect(priv).toContain('Nhà cung cấp máy chủ X');
      expect(renderLegal('terms').text).toMatch(/Giới hạn trách nhiệm/); expect(renderLegal('sla').text).toContain('99,5%/tháng');
    });
  });

  describe('hành trình khách hàng', () => {
    it('đăng ký bắt buộc đồng ý điều khoản → ghi nhận phiên bản → xác thực email → dùng thử → yêu cầu gói → hóa đơn → chuyển khoản → ACTIVE', async () => {
      setEnv({ SELF_REGISTRATION: '1', ...LEGAL_ENV } as Record<string, string>);
      const email = `${uniq('kh')}@test.local`;
      const body = { organizationName: uniq('Văn phòng KT '), fullName: 'Chủ Văn Phòng', email, password: PASSWORD };
      await post('/auth/register', null, body).expect(400);                           // thiếu cờ
      await post('/auth/register', null, { ...body, acceptTerms: false }).expect(400); // từ chối
      await post('/auth/register', null, { ...body, acceptTerms: 'true' }).expect(400); // sai kiểu
      expect(await b.prisma.user.count({ where: { email } })).toBe(0);                   // chưa tạo gì
      await post('/auth/register', null, { ...body, acceptTerms: true }).expect(202);
      const u = await b.prisma.user.findFirstOrThrow({ where: { email } });
      const org = await b.prisma.organization.findUniqueOrThrow({ where: { id: u.organizationId } });
      expect(org.termsVersion).toBe(LEGAL_VERSION); expect(org.termsAcceptedAt).toBeTruthy();
      expect(await b.prisma.auditLog.count({ where: { organizationId: org.id, action: 'org.register', summary: { contains: LEGAL_VERSION } } })).toBe(1);
      // chưa xác thực → chưa đăng nhập
      expect((await post('/auth/login', null, { email, password: PASSWORD }).expect(403)).body.code).toBe('EMAIL_NOT_VERIFIED');
      await post('/auth/verify-email', null, { token: await mailToken(b, email, 'Xác thực email') }).expect(200);
      const ad = await login(b, email);
      expect((await get('/billing/status', ad).expect(200)).body).toMatchObject({ state: 'TRIALING', blocked: false });
      await createCompany(b, ad);                                                       // dùng thử vẫn tạo được dữ liệu

      // thông tin chuyển khoản: chưa khai báo → configured=false; khai báo → hiện đủ, không lộ thông tin khác
      let ov = (await get('/billing/overview', ad).expect(200)).body;
      expect(ov.payment).toMatchObject({ method: 'BANK_TRANSFER', configured: false, bank: null, gateway: 'NOT_INTEGRATED' });
      setEnv({ BILLING_BANK_NAME: 'NH Thử', BILLING_BANK_ACCOUNT: '0123456789', BILLING_BANK_HOLDER: 'CONG TY THU' });
      ov = (await get('/billing/overview', ad).expect(200)).body;
      expect(ov.payment).toMatchObject({ configured: true, bank: 'NH Thử', account: '0123456789', holder: 'CONG TY THU' }); expect(ov.payment.memoHint).toContain('HD-');
      expect((await post('/billing/checkout', ad).expect(409)).body.code).toBe('GATEWAY_NOT_INTEGRATED'); // không giả lập thanh toán

      // yêu cầu gói → phiếu BILLING → quản trị nền tảng lập hóa đơn & ghi nhận chuyển khoản
      const cr = (await post('/billing/change-request', ad, { planKey: 'starter', billingCycle: 'MONTHLY' }).expect(201)).body; expect(cr.ticketId).toBeTruthy();
      const inv = (await post(`/platform-admin/organizations/${org.id}/invoices`, pt, { planKey: 'starter', billingCycle: 'MONTHLY' }).expect(201)).body;
      expect((await get('/billing/invoices', ad)).body.find((i: any) => i.id === inv.id).status).toBe('OPEN');
      await post(`/platform-admin/organizations/${org.id}/invoices/${inv.id}/pay`, pt, { method: 'BANK_TRANSFER', reference: 'CK-LAUNCH' }).expect(200);
      expect((await get('/billing/status', ad).expect(200)).body).toMatchObject({ state: 'ACTIVE', blocked: false });
      expect((await get('/billing/invoices', ad)).body.find((i: any) => i.id === inv.id).status).toBe('PAID');

      // thôi gia hạn rồi hết hạn: xem & xuất dữ liệu vẫn được, thêm mới bị chặn có mã rõ
      await post('/billing/cancel', ad).expect(200);
      await b.http().put(`/api/platform-admin/organizations/${org.id}/subscription`).set(auth(pt)).send({ planKey: 'starter', status: 'EXPIRED' }).expect(200);
      expect((await post('/companies', ad, { name: uniq('DN'), taxCode: String(Math.floor(1e9 + Math.random() * 9e9)) }).expect(402)).body.code).toBe('SUBSCRIPTION_INACTIVE');
      expect((await get('/companies', ad).expect(200)).body.items.length).toBe(1);
      await get('/backups', ad).expect(200);                                            // vẫn truy cập sao lưu/xuất dữ liệu
      expect((await get('/billing/status', ad)).body.blocked).toBe(true);

      // tạm ngừng tổ chức: không đăng nhập mới được, token cũ cũng hết hiệu lực
      await post(`/platform-admin/organizations/${org.id}/suspend`, pt, { reason: 'thử nghiệm' }).expect(200);
      await post('/auth/login', null, { email, password: PASSWORD }).expect(403);
      await get('/companies', ad).expect(401);
    }, 60_000);
  });

  describe('kiểm tra sẵn sàng ra mắt', () => {
    it('chỉ quản trị nền tảng xem được; người dùng tổ chức và khách vãng lai bị từ chối', async () => {
      const o = await createOrg(b); const ad = await login(b, o.adminEmail);
      await get('/platform-admin/launch-readiness').expect(401);
      await get('/platform-admin/launch-readiness', ad).expect(401);
      const r = (await get('/platform-admin/launch-readiness', pt).expect(200)).body;
      expect(r.checks.length).toBeGreaterThan(20); expect(typeof r.canLaunch).toBe('boolean');
      expect(JSON.stringify(r)).not.toMatch(/JWT_SECRET=|"password|hash/i); // không lộ bí mật
    });
    it('môi trường test → CHƯA sẵn sàng, nêu đúng điểm sai; có việc cần người xác nhận', async () => {
      const svc = b.app.get(LaunchReadinessService);
      const r = await svc.run({ NODE_ENV: 'test', THROTTLE_DISABLED: '1', QUEUE_DISABLED: '1', JWT_SECRET: 'ngan', APP_URL: 'http://localhost:3000', SELF_REGISTRATION: '1' } as NodeJS.ProcessEnv);
      const st = Object.fromEntries(r.checks.map((c) => [c.key, c.status]));
      expect(r.canLaunch).toBe(false);
      expect(st).toMatchObject({ 'env.production': 'FAIL', 'env.jwt': 'FAIL', 'env.throttle': 'FAIL', 'env.queue': 'FAIL', 'env.https': 'FAIL', 'reg.smtp': 'FAIL', 'legal.info': 'FAIL', 'legal.review': 'FAIL', 'biz.bank': 'FAIL', 'env.metrics': 'WARN', 'env.alerts': 'WARN', 'biz.gateway': 'WARN', 'm.backup': 'MANUAL', 'm.pentest': 'MANUAL' });
      expect(r.summary.manual).toBeGreaterThanOrEqual(5);
      // SMTP thiếu chỉ là cảnh báo khi KHÔNG mở tự đăng ký
      const r2 = await svc.run({ NODE_ENV: 'production' } as NodeJS.ProcessEnv);
      expect(r2.checks.find((c) => c.key === 'reg.smtp')!.status).toBe('WARN');
    });
    it('cấu hình đầy đủ → các mục cấu hình đều OK; tài khoản demo (@test.local) vẫn bị bắt; thiếu gói trả phí bị bắt', async () => {
      const svc = b.app.get(LaunchReadinessService);
      const r = await svc.run(GOOD_ENV);
      const cfg = r.checks.filter((c) => /^(env|reg\.(mode|smtp)|legal|biz\.(bank|plans))/.test(c.key));
      expect(cfg.filter((c) => c.status !== 'OK').map((c) => c.key)).toEqual([]);
      expect(r.checks.find((c) => c.key === 'ops.demo')!.status).toBe('FAIL'); // test dùng @test.local
      expect(r.canLaunch).toBe(false);
      const only = await b.prisma.plan.findMany({ where: { priceMonthly: { gt: 0 } } });
      await b.prisma.plan.updateMany({ where: { key: { in: only.map((p) => p.key) } }, data: { isPublic: false } });
      try { expect((await svc.run(GOOD_ENV)).checks.find((c) => c.key === 'biz.plans')!.status).toBe('FAIL'); }
      finally { for (const p of only) await b.prisma.plan.update({ where: { key: p.key }, data: { isPublic: p.isPublic } }); }
    });
  });
});
