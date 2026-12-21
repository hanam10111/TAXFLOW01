/**
 * V5 Phase 8 – Báo cáo định kỳ (lịch gửi, chống gửi trùng), nhật ký công việc nền, tổng quan tác vụ nền của tổ chức,
 * phân tích nền tảng (MRR, doanh thu, phiếu, mức sử dụng) và quyền/cách ly.
 */
import { hash } from '@node-rs/argon2';
import { todayIn } from '@taxflow/shared';
import { Boot, PASSWORD, auth, bootApp, createCompany, createOrg, createStaff, ensurePeriod, login, taskType, uniq } from './helpers';
import { ARGON } from '../src/modules/organizations/organizations.service';
import { QueueService } from '../src/queue/queue.service';
import { ReportSchedulesService } from '../src/modules/report-schedules/report-schedules.module';
import { localParts } from '../src/modules/scheduler/scheduler.module';

describe('V5 Phase 8: báo cáo định kỳ, công việc nền, phân tích', () => {
  let b: Boot; let pt: string; let svc: ReportSchedulesService; let queue: QueueService;
  const get = (p: string, t: string) => b.http().get(`/api${p}`).set(auth(t));
  const post = (p: string, t: string, body: object = {}) => b.http().post(`/api${p}`).set(auth(t)).send(body);
  const put = (p: string, t: string, body: object = {}) => b.http().put(`/api${p}`).set(auth(t)).send(body);
  const del = (p: string, t: string) => b.http().delete(`/api${p}`).set(auth(t));
  const dowNow = () => localParts('Asia/Ho_Chi_Minh').dow;

  beforeAll(async () => {
    b = await bootApp(); svc = b.app.get(ReportSchedulesService); queue = b.app.get(QueueService);
    const pe = `${uniq('pa')}@test.local`;
    await b.prisma.platformAdmin.create({ data: { email: pe, fullName: 'PA P8', passwordHash: await hash(PASSWORD, ARGON) } });
    pt = (await b.http().post('/api/platform-admin/auth/login').send({ email: pe, password: PASSWORD }).expect(200)).body.accessToken;
  }, 60_000);
  afterAll(async () => { await b.app.close(); });

  describe('báo cáo định kỳ', () => {
    let orgId: string; let admin: string; let adminId: string; let nv: { id: string; token: string };
    beforeAll(async () => {
      const o = await createOrg(b); orgId = o.org.id; admin = await login(b, o.adminEmail);
      adminId = (await b.prisma.user.findFirstOrThrow({ where: { organizationId: orgId, email: o.adminEmail } })).id;
      nv = await createStaff(b, orgId, admin, 'STAFF');
      // 2 việc quá hạn của 1 doanh nghiệp + 1 việc chưa tới hạn
      const c = await createCompany(b, admin, { name: 'Công ty Quá Hạn ' + uniq('') }); const p = await ensurePeriod(b, admin, 'MONTH', 2026, 1); const tt = await taskType(b, orgId);
      for (const [d, t] of [['2026-01-10', 'Quá hạn 1'], ['2026-01-11', 'Quá hạn 2'], ['2099-01-01', 'Còn xa']]) await post('/tasks', admin, { companyId: c.id, periodId: p.id, taskTypeId: tt.id, deadline: d, title: t, assigneeId: adminId }).expect(201);
    });

    it('quyền: nhân viên thường không dùng được; tạo lịch có kiểm tra giá trị và giới hạn 5 lịch', async () => {
      await get('/report-schedules', nv.token).expect(403);
      await post('/report-schedules', nv.token, { name: 'x', frequency: 'WEEKLY', dayOfWeek: 1, hour: 8 }).expect(403);
      await post('/report-schedules', admin, { name: 'Thiếu thứ', frequency: 'WEEKLY', hour: 8 }).expect(400);
      await post('/report-schedules', admin, { name: 'Thiếu ngày', frequency: 'MONTHLY', hour: 8 }).expect(400);
      await post('/report-schedules', admin, { name: 'Giờ sai', frequency: 'WEEKLY', dayOfWeek: 1, hour: 24 }).expect(400);
      await post('/report-schedules', admin, { name: 'Ngày 31', frequency: 'MONTHLY', dayOfMonth: 31, hour: 8 }).expect(400);
      const made: string[] = [];
      for (let i = 0; i < 5; i++) made.push((await post('/report-schedules', admin, { name: `Lịch ${i}`, frequency: 'WEEKLY', dayOfWeek: i, hour: 8, active: false }).expect(201)).body.id);
      await post('/report-schedules', admin, { name: 'Lịch thứ 6', frequency: 'WEEKLY', dayOfWeek: 1, hour: 8 }).expect(409);
      for (const id of made) await del(`/report-schedules/${id}`, admin).expect(200);
      expect((await get('/report-schedules', admin).expect(200)).body).toEqual([]);
    });

    it('gửi đúng giờ: email + thông báo có số liệu đúng; chạy lại / chạy song song không gửi trùng; ngày khác không đến hạn thì không gửi', async () => {
      const s = (await post('/report-schedules', admin, { name: 'Báo cáo tuần Test', frequency: 'WEEKLY', dayOfWeek: dowNow(), hour: 0 }).expect(201)).body;
      const other = (await post('/report-schedules', admin, { name: 'Không phải hôm nay', frequency: 'WEEKLY', dayOfWeek: (dowNow() + 3) % 7, hour: 0 }).expect(201)).body;
      const r = await Promise.all([svc.runDue(new Date(), orgId), svc.runDue(new Date(), orgId)]);
      expect(r[0].sent + r[1].sent).toBe(1);
      const mails = await b.prisma.emailOutbox.findMany({ where: { organizationId: orgId, dedupeKey: { startsWith: `rpt:${s.id}:` } } });
      expect(mails.length).toBe(1);
      expect(mails[0].subject).toContain('Báo cáo tuần Test'); expect(mails[0].bodyText).toContain('Quá hạn: 2'); expect(mails[0].bodyText).toContain('Công ty Quá Hạn');
      expect(await b.prisma.notification.count({ where: { organizationId: orgId, userId: adminId, dedupeKey: { startsWith: `rpt:${s.id}:` } } })).toBe(1);
      expect(await b.prisma.emailOutbox.count({ where: { organizationId: orgId, dedupeKey: { startsWith: `rpt:${other.id}:` } } })).toBe(0);
      expect((await svc.runDue(new Date(), orgId)).sent).toBe(0); // cùng ngày: không gửi lần hai
      const row = (await get('/report-schedules', admin).expect(200)).body.find((x: any) => x.id === s.id);
      expect(row.lastStatus).toBe('SENT'); expect(row.lastRunKey).toBe(todayIn('Asia/Ho_Chi_Minh'));
      // ngày hôm sau (giả lập) thì gửi tiếp
      expect((await svc.runDue(new Date(Date.now() + 86_400_000 * 7), orgId)).sent).toBe(1);
      await del(`/report-schedules/${s.id}`, admin); await del(`/report-schedules/${other.id}`, admin);
    });

    it('lịch hằng tháng đúng ngày; gửi thử; người nhận mất quyền thì bỏ qua và ghi rõ; chỉ sửa/xóa lịch của chính mình', async () => {
      const dom = Number(todayIn('Asia/Ho_Chi_Minh').slice(8, 10));
      const m = (await post('/report-schedules', admin, { name: 'Tháng', frequency: 'MONTHLY', dayOfMonth: Math.min(dom, 28), hour: 0 }).expect(201)).body;
      if (dom <= 28) expect((await svc.runDue(new Date(), orgId)).sent).toBe(1);
      const t = (await post(`/report-schedules/${m.id}/send-now`, admin).expect(200)).body; expect(t.ok).toBe(true);
      // admin khác trong cùng tổ chức không đụng được lịch này
      const adm2 = await createStaff(b, orgId, admin, 'ADMIN');
      await put(`/report-schedules/${m.id}`, adm2.token, { name: 'hack' }).expect(404);
      await del(`/report-schedules/${m.id}`, adm2.token).expect(404);
      await post(`/report-schedules/${m.id}/send-now`, adm2.token).expect(404);
      // người nhận mất quyền xem báo cáo toàn tổ chức → bỏ qua, có ghi chú, không gửi mail
      const mine = (await post('/report-schedules', adm2.token, { name: 'Của admin 2', frequency: 'WEEKLY', dayOfWeek: dowNow(), hour: 0 }).expect(201)).body;
      await b.prisma.userPermissionOverride.create({ data: { userId: adm2.id, organizationId: orgId, permissionKey: 'report:view_all', effect: 'DENY' } });
      const before = await b.prisma.emailOutbox.count({ where: { organizationId: orgId, dedupeKey: { startsWith: `rpt:${mine.id}:` } } });
      await svc.runDue(new Date(), orgId);
      expect(await b.prisma.emailOutbox.count({ where: { organizationId: orgId, dedupeKey: { startsWith: `rpt:${mine.id}:` } } })).toBe(before);
      const st = await b.prisma.reportSchedule.findUniqueOrThrow({ where: { id: mine.id } }); expect(st.lastStatus).toBe('SKIPPED'); expect(st.lastNote).toMatch(/quyền/);
      await b.prisma.reportSchedule.deleteMany({ where: { organizationId: orgId } });
    });

    it('cách ly: tổ chức khác không thấy/không đụng lịch; tổng quan tác vụ nền đúng quyền và đúng tổ chức', async () => {
      const s = (await post('/report-schedules', admin, { name: 'Của A', frequency: 'WEEKLY', dayOfWeek: 2, hour: 9 }).expect(201)).body;
      const o2 = await createOrg(b); const a2 = await login(b, o2.adminEmail);
      expect((await get('/report-schedules', a2).expect(200)).body).toEqual([]);
      await put(`/report-schedules/${s.id}`, a2, { name: 'hack' }).expect(404);
      await del(`/report-schedules/${s.id}`, a2).expect(404);
      await get('/system/background-jobs', nv.token).expect(403);
      // tạo một lượt AI lỗi cho A để thấy trong tổng quan
      await b.prisma.aiJob.create({ data: { organizationId: orgId, kind: 'OCR', provider: 'text-file', status: 'FAILED', inputName: 'loi.pdf', inputBytes: 1, inputSha256: 'x', error: 'Tệp hỏng', createdById: adminId } });
      const a = (await get('/system/background-jobs', admin).expect(200)).body;
      const ai = a.kinds.find((k: any) => k.key === 'ai'); expect(ai.counts.FAILED).toBe(1); expect(ai.failures[0].text).toContain('Tệp hỏng');
      expect(a.kinds.find((k: any) => k.key === 'reports').counts).toBeDefined();
      const bb = (await get('/system/background-jobs', a2).expect(200)).body;
      expect(bb.kinds.find((k: any) => k.key === 'ai').counts).toEqual({});
      await b.prisma.aiJob.deleteMany({ where: { organizationId: orgId } });
    });
  });

  describe('nhật ký công việc nền (nền tảng)', () => {
    it('ghi nhận chạy thành công và lỗi; liệt kê lịch; chạy tay chỉ với công việc cho phép; dọn bản cũ', async () => {
      await b.prisma.jobRun.deleteMany({});
      await queue.add('billing-sweep');
      queue.register('test-fail-job', async () => { throw new Error('Hỏng có chủ đích'); });
      await expect(queue.add('test-fail-job')).rejects.toThrow('Hỏng có chủ đích');
      const runs = await b.prisma.jobRun.findMany({ orderBy: { startedAt: 'asc' } });
      expect(runs.map((r) => `${r.name}:${r.status}`)).toEqual(['billing-sweep:DONE', 'test-fail-job:FAILED']);
      expect(runs[1].error).toContain('Hỏng có chủ đích'); expect(runs[0].durationMs).toBeGreaterThanOrEqual(0);
      const j = (await get('/platform-admin/jobs', pt).expect(200)).body;
      expect(j.failed24h).toBe(1); expect(j.schedules.some((s: any) => s.name === 'billing-sweep' && s.pattern === '15 6 * * *')).toBe(true);
      expect(j.schedules.some((s: any) => s.name === 'report-schedules')).toBe(true);
      expect(j.schedules.find((s: any) => s.name === 'billing-sweep').last.status).toBe('DONE');
      await post('/platform-admin/jobs/billing-sweep/run', pt).expect(200);
      await post('/platform-admin/jobs/email-flush/run', pt).expect(400);
      await post('/platform-admin/jobs/khong-co/run', pt).expect(400);
      await queue.add('email-flush'); // chạy êm: không ghi khi thành công
      expect(await b.prisma.jobRun.count({ where: { name: 'email-flush' } })).toBe(0);
      await b.prisma.jobRun.updateMany({ where: { name: 'test-fail-job' }, data: { createdAt: new Date(Date.now() - 40 * 86_400_000) } });
      expect((await svc.cleanup()).deleted).toBe(1);
      const logs = (await get('/platform-admin/audit-logs', pt).expect(200)).body.map((x: any) => x.action); expect(logs).toContain('platform.job_run');
    });
    it('token tổ chức không dùng được API nền tảng', async () => {
      const o = await createOrg(b); const ad = await login(b, o.adminEmail);
      await get('/platform-admin/jobs', ad).expect(401); await get('/platform-admin/analytics', ad).expect(401); await post('/platform-admin/jobs/billing-sweep/run', ad).expect(401);
    });
  });

  describe('phân tích nền tảng', () => {
    it('MRR, thuê bao, doanh thu theo tháng, hóa đơn, phiếu, mức sử dụng – số liệu khớp dữ liệu thật', async () => {
      const base = (await get('/platform-admin/analytics', pt).expect(200)).body;
      const o = await createOrg(b); const id = o.org.id;
      const inv = (await post(`/platform-admin/organizations/${id}/invoices`, pt, { planKey: 'pro', billingCycle: 'YEARLY' }).expect(201)).body;
      await post(`/platform-admin/organizations/${id}/invoices/${inv.id}/pay`, pt, { method: 'BANK_TRANSFER' }).expect(200);
      const o2 = await createOrg(b);
      const inv2 = (await post(`/platform-admin/organizations/${o2.org.id}/invoices`, pt, { planKey: 'starter', billingCycle: 'MONTHLY' }).expect(201)).body; // chưa trả
      const ad = await login(b, o.adminEmail);
      await post('/support/tickets', ad, { subject: 'Phiếu phân tích', description: 'Nội dung phiếu' }).expect(201);
      const a = (await get('/platform-admin/analytics', pt).expect(200)).body;
      expect(a.organizations.total - base.organizations.total).toBe(2);
      expect(a.subscriptions.mrrVnd - base.subscriptions.mrrVnd).toBe(Math.round(14_900_000 / 12));
      expect(a.subscriptions.paying - base.subscriptions.paying).toBe(1);
      expect(a.billing.openInvoices - base.billing.openInvoices).toBe(1);
      expect(a.billing.openAmountVnd - base.billing.openAmountVnd).toBe(inv2.amount);
      const thisMonth = new Date().toISOString().slice(0, 7);
      const cur = (a.billing.revenueByMonth.find((m: any) => m.month === thisMonth)?.amountVnd ?? 0) - (base.billing.revenueByMonth.find((m: any) => m.month === thisMonth)?.amountVnd ?? 0);
      expect(cur).toBe(14_900_000);
      expect((a.support.byStatus.OPEN ?? 0) - (base.support.byStatus.OPEN ?? 0)).toBe(1);
      expect(a.usage.users).toBeGreaterThanOrEqual(2);
      expect(JSON.stringify(a)).not.toMatch(/Phiếu phân tích|@test\.local/); // chỉ số tổng hợp, không lộ nội dung/email
    });
  });
});
