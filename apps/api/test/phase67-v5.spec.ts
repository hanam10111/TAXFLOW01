/**
 * V5 Phase 6–7 – Thuê bao SaaS (gói, hạn mức, hóa đơn ghi nhận thủ công) và hỗ trợ khách hàng (phiếu, kho kiến thức, bắt đầu sử dụng).
 */
import { hash } from '@node-rs/argon2';
import { Boot, PASSWORD, auth, bootApp, createCompany, createOrg, createStaff, login, uniq } from './helpers';
import { ARGON } from '../src/modules/organizations/organizations.service';
import { addMonths, effectiveState } from '../src/common/billing.service';

describe('V5 Phase 6–7: thuê bao & hỗ trợ', () => {
  let b: Boot; let pt: string;
  const get = (p: string, t: string) => b.http().get(`/api${p}`).set(auth(t));
  const post = (p: string, t: string, body: object = {}) => b.http().post(`/api${p}`).set(auth(t)).send(body);
  const put = (p: string, t: string, body: object = {}) => b.http().put(`/api${p}`).set(auth(t)).send(body);

  beforeAll(async () => {
    b = await bootApp();
    const pe = `${uniq('pa')}@test.local`;
    await b.prisma.platformAdmin.create({ data: { email: pe, fullName: 'PA Billing', passwordHash: await hash(PASSWORD, ARGON) } });
    pt = (await b.http().post('/api/platform-admin/auth/login').send({ email: pe, password: PASSWORD }).expect(200)).body.accessToken;
    await b.prisma.plan.upsert({ where: { key: 'test-small' }, update: {}, create: { key: 'test-small', name: 'Gói thử', priceMonthly: 100000, priceYearly: 1000000, limits: { maxUsers: 2, maxCompanies: 1, maxStorageMb: 1, monthlyAiJobs: 1 }, isPublic: true } });
  }, 60_000);
  afterAll(async () => { await b.app.close(); });

  describe('hàm thuần', () => {
    it('addMonths giữ ngày cuối tháng; effectiveState theo thời điểm', () => {
      expect(addMonths(new Date('2026-01-31T00:00:00Z'), 1).toISOString().slice(0, 10)).toBe('2026-02-28');
      expect(addMonths(new Date('2026-03-15T00:00:00Z'), 12).toISOString().slice(0, 10)).toBe('2027-03-15');
      const now = new Date('2026-06-10T00:00:00Z');
      const d = (s: string) => new Date(`${s}T00:00:00Z`);
      expect(effectiveState(null, now).state).toBe('NONE');
      expect(effectiveState({ status: 'TRIALING', trialEndsAt: d('2026-06-15'), currentPeriodEnd: null, cancelAtPeriodEnd: false }, now)).toMatchObject({ state: 'TRIALING', blocked: false, daysLeft: 5 });
      expect(effectiveState({ status: 'TRIALING', trialEndsAt: d('2026-06-09'), currentPeriodEnd: null, cancelAtPeriodEnd: false }, now)).toMatchObject({ state: 'EXPIRED', blocked: true });
      expect(effectiveState({ status: 'ACTIVE', trialEndsAt: null, currentPeriodEnd: d('2026-06-05'), cancelAtPeriodEnd: false }, now)).toMatchObject({ state: 'PAST_DUE', blocked: false });
      expect(effectiveState({ status: 'ACTIVE', trialEndsAt: null, currentPeriodEnd: d('2026-05-20'), cancelAtPeriodEnd: false }, now)).toMatchObject({ state: 'EXPIRED', blocked: true });
      expect(effectiveState({ status: 'ACTIVE', trialEndsAt: null, currentPeriodEnd: d('2026-06-05'), cancelAtPeriodEnd: true }, now)).toMatchObject({ state: 'CANCELLED', blocked: true });
    });
  });

  describe('Phase 6 – thuê bao', () => {
    it('tổ chức không có thuê bao: không giới hạn, không bị ảnh hưởng', async () => {
      const o = await createOrg(b); const ad = await login(b, o.adminEmail);
      const st = (await get('/billing/status', ad).expect(200)).body;
      expect(st).toMatchObject({ managed: false, state: 'NONE', blocked: false });
      for (let i = 0; i < 3; i++) await createCompany(b, ad);
      const ov = (await get('/billing/overview', ad).expect(200)).body;
      expect(ov.managed).toBe(false); expect(ov.usage.companies.used).toBe(3); expect(ov.usage.companies.limit).toBeNull();
    });

    it('đăng ký tự phục vụ → bắt đầu dùng thử 14 ngày; vẫn tạo được dữ liệu', async () => {
      process.env.SELF_REGISTRATION = '1';
      const email = `${uniq('reg')}@test.local`;
      await b.http().post('/api/auth/register').send({ organizationName: uniq('Công ty đăng ký'), fullName: 'Chủ', email, password: PASSWORD, acceptTerms: true }).expect(202);
      const u = await b.prisma.user.findFirstOrThrow({ where: { email } });
      const sub = await b.prisma.subscription.findUniqueOrThrow({ where: { organizationId: u.organizationId } });
      expect(sub.status).toBe('TRIALING'); expect(sub.planKey).toBe('trial');
      const days = Math.round((sub.trialEndsAt!.getTime() - Date.now()) / 86400000);
      expect(days).toBeGreaterThanOrEqual(13); expect(days).toBeLessThanOrEqual(14);
    });

    it('hạn mức: chặn khi vượt (402, mã rõ), cho thêm lại sau khi nâng gói; chặn thêm khi hết hạn nhưng vẫn đọc được', async () => {
      const o = await createOrg(b); const ad = await login(b, o.adminEmail);
      await put(`/platform-admin/organizations/${o.org.id}/subscription`, pt, { planKey: 'test-small', status: 'ACTIVE' }).expect(200);
      // 1 doanh nghiệp tối đa
      await createCompany(b, ad);
      const r = await post('/companies', ad, { name: uniq('DN2'), taxCode: String(Math.floor(1e9 + Math.random() * 9e9)) }).expect(402);
      expect(r.body.code).toBe('PLAN_LIMIT_REACHED'); expect(r.body.message).toMatch(/hạn mức/);
      // người dùng: đã có 1 (chủ) + 1 → đủ 2, người thứ 3 bị chặn (cả tạo trực tiếp lẫn mời)
      await createStaff(b, o.org.id, ad, 'STAFF');
      const role = await b.prisma.role.findFirstOrThrow({ where: { organizationId: o.org.id, key: 'STAFF' } });
      await post('/employees', ad, { email: `${uniq('x')}@test.local`, fullName: 'Thừa', roleId: role.id, password: PASSWORD }).expect(402);
      await post('/invitations', ad, { email: `${uniq('y')}@test.local`, fullName: 'Thừa 2', roleId: role.id }).expect(402);
      // nâng gói → thêm được
      await put(`/platform-admin/organizations/${o.org.id}/subscription`, pt, { planKey: 'pro', status: 'ACTIVE' }).expect(200);
      await createCompany(b, ad);
      // hết hạn: không thêm được nhưng vẫn xem
      await put(`/platform-admin/organizations/${o.org.id}/subscription`, pt, { planKey: 'pro', status: 'EXPIRED' }).expect(200);
      const e = await post('/companies', ad, { name: uniq('DN3'), taxCode: String(Math.floor(1e9 + Math.random() * 9e9)) }).expect(402);
      expect(e.body.code).toBe('SUBSCRIPTION_INACTIVE');
      expect((await get('/companies', ad).expect(200)).body.items.length).toBe(2);
      expect((await get('/billing/status', ad).expect(200)).body).toMatchObject({ state: 'EXPIRED', blocked: true });
    });

    it('lưu trữ: upload vượt dung lượng gói bị chặn 402', async () => {
      const o = await createOrg(b); const ad = await login(b, o.adminEmail);
      await put(`/platform-admin/organizations/${o.org.id}/subscription`, pt, { planKey: 'test-small', status: 'ACTIVE' }).expect(200);
      const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(1_200_000, 32), Buffer.from('\n%%EOF')]);
      const c = await createCompany(b, ad);
      const r = await b.http().post('/api/documents/upload').set(auth(ad)).field('companyId', c.id).attach('files', big, 'to.pdf').expect(402);
      expect(r.body.code).toBe('PLAN_LIMIT_REACHED');
      await b.http().post('/api/documents/upload').set(auth(ad)).field('companyId', c.id).attach('files', Buffer.from('%PDF-1.4\nnho\n%%EOF'), 'nho.pdf').expect(201);
    });

    it('hóa đơn: lập → ghi nhận thanh toán → thuê bao ACTIVE theo kỳ; không ghi nhận hai lần; hủy hóa đơn; đổi gói nối kỳ đúng', async () => {
      const o = await createOrg(b); const ad = await login(b, o.adminEmail); const id = o.org.id;
      const inv = (await post(`/platform-admin/organizations/${id}/invoices`, pt, { planKey: 'starter', billingCycle: 'MONTHLY' }).expect(201)).body;
      expect(inv).toMatchObject({ status: 'OPEN', amount: 490000, number: 'HD-00001' });
      // chưa trả thì chưa có thuê bao
      expect(await b.prisma.subscription.count({ where: { organizationId: id } })).toBe(0);
      const paid = (await post(`/platform-admin/organizations/${id}/invoices/${inv.id}/pay`, pt, { method: 'BANK_TRANSFER', reference: 'CK-001' }).expect(200)).body;
      expect(paid.status).toBe('PAID'); expect(paid.paidAt).toBeTruthy();
      const sub = await b.prisma.subscription.findUniqueOrThrow({ where: { organizationId: id } });
      expect(sub).toMatchObject({ status: 'ACTIVE', planKey: 'starter' });
      expect(sub.currentPeriodEnd!.toISOString()).toBe(inv.periodEnd);
      await post(`/platform-admin/organizations/${id}/invoices/${inv.id}/pay`, pt, { method: 'CASH' }).expect(409);
      // gia hạn cùng gói khi còn hạn → nối tiếp kỳ cũ
      const inv2 = (await post(`/platform-admin/organizations/${id}/invoices`, pt, { planKey: 'starter', billingCycle: 'YEARLY', amount: 4000000 }).expect(201)).body;
      expect(inv2.amount).toBe(4000000); expect(inv2.number).toBe('HD-00002'); expect(inv2.periodStart).toBe(inv.periodEnd);
      await post(`/platform-admin/organizations/${id}/invoices/${inv2.id}/void`, pt, {}).expect(200);
      await post(`/platform-admin/organizations/${id}/invoices/${inv2.id}/pay`, pt, { method: 'CASH' }).expect(409);
      await post(`/platform-admin/organizations/${id}/invoices`, pt, { planKey: 'khong-co', billingCycle: 'MONTHLY' }).expect(400);
      await post(`/platform-admin/organizations/${id}/invoices`, pt, { planKey: 'starter', billingCycle: 'MONTHLY', amount: -5 }).expect(400);
      // tổ chức thấy hóa đơn của mình
      const list = (await get('/billing/invoices', ad).expect(200)).body;
      expect(list.map((x: any) => x.status).sort()).toEqual(['PAID', 'VOID']);
      // thanh toán đồng thời: chỉ một yêu cầu thắng
      const inv3 = (await post(`/platform-admin/organizations/${id}/invoices`, pt, { planKey: 'starter', billingCycle: 'MONTHLY' }).expect(201)).body;
      const rs = await Promise.all([1, 2, 3].map(() => post(`/platform-admin/organizations/${id}/invoices/${inv3.id}/pay`, pt, { method: 'CASH' })));
      expect(rs.filter((r) => r.status === 200).length).toBe(1);
      const logs = (await get('/platform-admin/audit-logs', pt).expect(200)).body.map((x: any) => x.action);
      expect(logs).toEqual(expect.arrayContaining(['platform.invoice_create', 'platform.invoice_paid', 'platform.invoice_void']));
    });

    it('phân quyền: nhân viên thường không xem được gói/hóa đơn; token tổ chức không dùng được API nền tảng; cổng thanh toán báo chưa kết nối', async () => {
      const o = await createOrg(b); const ad = await login(b, o.adminEmail);
      const st = await createStaff(b, o.org.id, ad, 'STAFF');
      await get('/billing/overview', st.token).expect(403);
      await get('/billing/invoices', st.token).expect(403);
      await get('/billing/status', st.token).expect(200); // biểu ngữ cho mọi người
      await get('/platform-admin/plans', ad).expect(401);
      await put(`/platform-admin/organizations/${o.org.id}/subscription`, ad, { planKey: 'pro' }).expect(401);
      const c = await post('/billing/checkout', ad, {}).expect(409);
      expect(c.body.code).toBe('GATEWAY_NOT_INTEGRATED');
      expect((await get('/billing/overview', ad).expect(200)).body.gateways.every((g: any) => g.status === 'NOT_INTEGRATED')).toBe(true);
    });

    it('hủy gia hạn / tiếp tục; quét định kỳ chuyển trạng thái và nhắc một lần', async () => {
      const o = await createOrg(b); const ad = await login(b, o.adminEmail); const id = o.org.id;
      await post('/billing/cancel', ad).expect(404); // chưa có thuê bao
      const soon = new Date(Date.now() + 3 * 86400000 - 3600_000);
      await put(`/platform-admin/organizations/${id}/subscription`, pt, { planKey: 'starter', status: 'ACTIVE', periodEnd: soon.toISOString() }).expect(200);
      await post('/billing/cancel', ad).expect(200);
      expect((await get('/billing/overview', ad).expect(200)).body.subscription.cancelAtPeriodEnd).toBe(true);
      await post('/billing/resume', ad).expect(200);
      // nhắc còn 3 ngày: đúng 1 thông báo dù quét 2 lần
      await post('/platform-admin/billing/sweep', pt).expect(200); await post('/platform-admin/billing/sweep', pt).expect(200);
      const n1 = await b.prisma.notification.count({ where: { organizationId: id, title: { contains: 'còn' } } });
      expect(n1).toBe(1);
      // quá hạn + quá thời gian ân hạn → EXPIRED được ghi vào DB
      await b.prisma.subscription.update({ where: { organizationId: id }, data: { currentPeriodEnd: new Date(Date.now() - 30 * 86400000) } });
      await post('/platform-admin/billing/sweep', pt).expect(200);
      expect((await b.prisma.subscription.findUniqueOrThrow({ where: { organizationId: id } })).status).toBe('EXPIRED');
      await post('/billing/cancel', ad).expect(409);
    });

    it('yêu cầu đổi gói tạo phiếu hỗ trợ loại BILLING; gói không bán bị từ chối', async () => {
      const o = await createOrg(b); const ad = await login(b, o.adminEmail);
      await post('/billing/change-request', ad, { planKey: 'khong-co', billingCycle: 'MONTHLY' }).expect(409);
      const r = (await post('/billing/change-request', ad, { planKey: 'pro', billingCycle: 'YEARLY', note: 'Cần thêm người dùng' }).expect(201)).body;
      const t = (await get(`/support/tickets/${r.ticketId}`, ad).expect(200)).body;
      expect(t.category).toBe('BILLING'); expect(t.subject).toMatch(/Chuyên nghiệp/);
    });

    it('quản lý gói: tạo/sửa gói, kiểm tra giá trị hạn mức', async () => {
      const k = `t${Date.now().toString(36)}`;
      await put(`/platform-admin/plans/${k}`, pt, { name: 'Gói tạm', priceMonthly: 1, limits: { maxUsers: 3, maxCompanies: null } }).expect(200);
      await put(`/platform-admin/plans/${k}`, pt, { limits: { maxUsers: -1 } }).expect(400);
      await put(`/platform-admin/plans/${k}`, pt, { limits: { hack: 1 } }).expect(400);
      await put('/platform-admin/plans/A!', pt, { name: 'x' }).expect(400);
      expect((await put(`/platform-admin/plans/${k}`, pt, { isPublic: false }).expect(200)).body.isPublic).toBe(false);
      const o = await createOrg(b); const ad = await login(b, o.adminEmail);
      expect((await get('/billing/plans', ad).expect(200)).body.map((p: any) => p.key)).not.toContain(k);
    });
  });

  describe('Phase 7 – hỗ trợ', () => {
    let orgId: string; let admin: string; let nv: { id: string; token: string }; let nv2: { id: string; token: string };
    beforeAll(async () => {
      const o = await createOrg(b); orgId = o.org.id; admin = await login(b, o.adminEmail);
      nv = await createStaff(b, orgId, admin, 'STAFF'); nv2 = await createStaff(b, orgId, admin, 'STAFF');
    });

    it('phiếu: ai cũng tạo & chỉ thấy phiếu của mình; người có support:manage thấy cả tổ chức; phiếu người khác trả 404', async () => {
      const t1 = (await post('/support/tickets', nv.token, { subject: 'Không tải được file', description: 'Báo lỗi khi tải', category: 'ERROR' }).expect(201)).body;
      expect(t1.code).toMatch(/^TK-\d{5}$/);
      const t2 = (await post('/support/tickets', nv2.token, { subject: 'Hỏi về kỳ thuế', description: 'Cách đóng kỳ', category: 'QUESTION' }).expect(201)).body;
      expect((await get('/support/tickets', nv.token).expect(200)).body.items.map((x: any) => x.id)).toEqual([t1.id]);
      await get(`/support/tickets/${t2.id}`, nv.token).expect(404);
      const all = (await get('/support/tickets', admin).expect(200)).body;
      expect(all.total).toBe(2);
      expect((await get('/support/tickets?mine=1', admin).expect(200)).body.total).toBe(0);
      await post('/support/tickets', nv.token, { subject: 'a', description: 'bb' }).expect(400);
      await post('/support/tickets', nv.token, { subject: 'Hợp lệ', description: 'Mô tả đủ dài', companyId: '00000000-0000-4000-8000-000000000000' }).expect(404);
      // nhân viên thường không đổi được trạng thái/giao việc
      await put(`/support/tickets/${t1.id}`, nv.token, { status: 'RESOLVED' }).expect(404);
      // người xử lý nhận thông báo phiếu mới
      let n = 0; for (let i = 0; i < 30 && !n; i++) { n = await b.prisma.notification.count({ where: { organizationId: orgId, title: { contains: t1.code } } }); if (!n) await new Promise((r) => setTimeout(r, 100)); }
      expect(n).toBeGreaterThanOrEqual(1);
    });

    it('trao đổi: ghi chú nội bộ ẩn với người gửi; trả lời → Chờ phản hồi; người gửi trả lời lại → Mở; đóng rồi không bình luận được', async () => {
      const t = (await post('/support/tickets', nv.token, { subject: 'Cần hỗ trợ xuất báo cáo', description: 'Xuất Excel bị lỗi' }).expect(201)).body;
      await post(`/support/tickets/${t.id}/comments`, nv.token, { body: 'Ghi chú', internal: true }).expect(400);
      await post(`/support/tickets/${t.id}/comments`, admin, { body: 'Đã nhận, đang kiểm tra' }).expect(201);
      await post(`/support/tickets/${t.id}/comments`, admin, { body: 'Nội bộ: lỗi do cache', internal: true }).expect(201);
      let d = (await get(`/support/tickets/${t.id}`, nv.token).expect(200)).body;
      expect(d.status).toBe('PENDING'); expect(d.comments.map((c: any) => c.body)).toEqual(['Đã nhận, đang kiểm tra']);
      expect((await get(`/support/tickets/${t.id}`, admin).expect(200)).body.comments.length).toBe(2);
      await post(`/support/tickets/${t.id}/comments`, nv.token, { body: 'Vẫn lỗi' }).expect(201);
      expect((await get(`/support/tickets/${t.id}`, nv.token).expect(200)).body.status).toBe('OPEN');
      const up = (await put(`/support/tickets/${t.id}`, admin, { status: 'RESOLVED', priority: 'HIGH', assigneeId: nv2.id }).expect(200)).body;
      expect(up).toMatchObject({ status: 'RESOLVED', priority: 'HIGH', assigneeId: nv2.id }); expect(up.resolvedAt).toBeTruthy();
      await put(`/support/tickets/${t.id}`, admin, { assigneeId: '00000000-0000-4000-8000-000000000000' }).expect(400);
      await post(`/support/tickets/${t.id}/comments`, nv.token, { body: 'Lỗi lại rồi' }).expect(201); // mở lại
      expect((await get(`/support/tickets/${t.id}`, nv.token).expect(200)).body.status).toBe('OPEN');
      await post(`/support/tickets/${t.id}/close`, nv.token).expect(201);
      await post(`/support/tickets/${t.id}/close`, nv.token).expect(409);
      await post(`/support/tickets/${t.id}/comments`, nv.token, { body: 'Sau khi đóng' }).expect(409);
      expect(await b.prisma.auditLog.count({ where: { organizationId: orgId, action: { in: ['support.ticket_create', 'support.ticket_update', 'support.ticket_close'] } } })).toBeGreaterThanOrEqual(3);
    });

    it('quản trị nền tảng trả lời phiếu: người dùng thấy, ghi chú nội bộ nền tảng thì không; không đọc được dữ liệu nghiệp vụ', async () => {
      const t = (await post('/support/tickets', nv.token, { subject: 'Lỗi đăng nhập', description: 'Không vào được' }).expect(201)).body;
      const q = (await get(`/platform-admin/tickets?orgId=${orgId}&status=OPEN`, pt).expect(200)).body;
      expect(q.some((x: any) => x.id === t.id && x.organizationName)).toBe(true);
      await post(`/platform-admin/organizations/${orgId}/tickets/${t.id}/reply`, pt, { body: 'Đã reset phiên của bạn' }).expect(201);
      await post(`/platform-admin/organizations/${orgId}/tickets/${t.id}/reply`, pt, { body: 'Ghi chú nền tảng', internal: true }).expect(201);
      const d = (await get(`/support/tickets/${t.id}`, nv.token).expect(200)).body;
      expect(d.comments.map((c: any) => c.authorType)).toEqual(['PLATFORM']); expect(d.status).toBe('PENDING');
      const other = await createOrg(b);
      await get(`/platform-admin/organizations/${other.org.id}/tickets/${t.id}`, pt).expect(404); // sai tổ chức
      await get(`/platform-admin/tickets`, nv.token).expect(401);
    });

    it('kho kiến thức: chỉ người có kb:manage viết; người dùng chỉ đọc bài đã xuất bản; bản nháp ẩn; tìm kiếm; xóa mềm', async () => {
      await post('/kb/articles', nv.token, { title: 'Không được', body: 'x' }).expect(403);
      const draft = (await post('/kb/articles', admin, { title: 'Quy trình khóa sổ', category: 'Kế toán', body: 'Các bước khóa sổ cuối kỳ' }).expect(201)).body;
      const pub = (await post('/kb/articles', admin, { title: 'Cách tải tài liệu', category: 'Tài liệu', body: 'Bấm nút Tải lên', published: true }).expect(201)).body;
      const list = (await get('/kb/articles', nv.token).expect(200)).body;
      expect(list.items.map((x: any) => x.id)).toEqual([pub.id]); expect(list.categories).toEqual(['Tài liệu']);
      await get(`/kb/articles/${draft.id}`, nv.token).expect(404);
      await get(`/kb/articles/${pub.id}`, nv.token).expect(200);
      expect((await get('/kb/articles?all=1', admin).expect(200)).body.total).toBe(2);
      expect((await get('/kb/articles?all=1&q=khóa%20sổ', admin).expect(200)).body.total).toBe(1);
      await put(`/kb/articles/${draft.id}`, nv.token, { published: true }).expect(403);
      await put(`/kb/articles/${draft.id}`, admin, { published: true }).expect(200);
      expect((await get('/kb/articles', nv.token).expect(200)).body.total).toBe(2);
      await b.http().delete(`/api/kb/articles/${draft.id}`).set(auth(admin)).expect(200);
      await get(`/kb/articles/${draft.id}`, admin).expect(404);
    });

    it('bắt đầu sử dụng: danh sách việc tính từ dữ liệu thật và đổi khi có dữ liệu', async () => {
      const o = await createOrg(b); const ad = await login(b, o.adminEmail);
      let ob = (await get('/support/onboarding', ad).expect(200)).body;
      expect(ob.total).toBe(5); expect(ob.steps.find((s: any) => s.key === 'company').done).toBe(false);
      await createCompany(b, ad);
      ob = (await get('/support/onboarding', ad).expect(200)).body;
      expect(ob.steps.find((s: any) => s.key === 'company').done).toBe(true);
    });

    it('cách ly: tổ chức khác không thấy/không sửa phiếu và bài viết', async () => {
      const t = (await post('/support/tickets', nv.token, { subject: 'Riêng tư của tổ chức A', description: 'Nội dung' }).expect(201)).body;
      const kb = (await post('/kb/articles', admin, { title: 'Bài nội bộ của A', body: 'x', published: true }).expect(201)).body;
      const o2 = await createOrg(b); const a2 = await login(b, o2.adminEmail);
      await get(`/support/tickets/${t.id}`, a2).expect(404);
      await post(`/support/tickets/${t.id}/comments`, a2, { body: 'xâm nhập' }).expect(404);
      await put(`/support/tickets/${t.id}`, a2, { status: 'CLOSED' }).expect(404);
      await get(`/kb/articles/${kb.id}`, a2).expect(404);
      await put(`/kb/articles/${kb.id}`, a2, { title: 'hack' }).expect(404);
      expect((await get('/support/tickets', a2).expect(200)).body.total).toBe(0);
      expect((await get('/kb/articles?all=1', a2).expect(200)).body.total).toBe(0);
    });
  });
});
