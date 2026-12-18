import { auth, bootApp, Boot, createCompany, createOrg, createStaff, ensurePeriod, login, taskType } from './helpers';
import { addDays, todayIn } from '@taxflow/shared';

describe('Bù Đợt 1: Cài đặt Email/Lưu trữ/Nhật ký, lịch gọn, báo cáo DN phân trang, nén gzip', () => {
  let b: Boot; let orgId: string; let admin: string; let staff: { token: string }; let other: string;
  const today = todayIn('Asia/Ho_Chi_Minh');
  const mk = (over: any) => b.http().post('/api/tasks').set(auth(admin)).send(over).expect(201).then((r) => r.body);
  beforeAll(async () => {
    b = await bootApp(); const o = await createOrg(b); orgId = o.org.id; admin = await login(b, o.adminEmail); staff = await createStaff(b, orgId, admin, 'STAFF');
    const o2 = await createOrg(b); other = await login(b, o2.adminEmail);
    const tt = await taskType(b, orgId); const per = await ensurePeriod(b, admin, 'MONTH', 2026, 10);
    for (let i = 0; i < 3; i++) { const c = await createCompany(b, admin); await mk({ title: `Việc ${i}`, companyId: c.id, periodId: per.id, taskTypeId: tt.id, deadline: addDays(today, 5) }); }
  });
  afterAll(async () => { await b.app.close(); });

  describe('system/*', () => {
    it('chỉ quản trị (settings:manage / audit:view) xem được; nhân viên → 403', async () => {
      for (const p of ['email', 'storage', 'audit']) await b.http().get(`/api/system/${p}`).set(auth(staff.token)).expect(403);
      await b.http().post('/api/system/email/test').set(auth(staff.token)).expect(403);
    });
    it('email: không lộ mật khẩu SMTP; chưa cấu hình → "SKIPPED" thật, không giả vờ đã gửi', async () => {
      const keep = { ...process.env };
      const r = (await b.http().get('/api/system/email').set(auth(admin)).expect(200)).body;
      expect(JSON.stringify(r)).not.toMatch(/pass|secret/i);
      expect(r.configured).toBe(false); expect(r.counts).toEqual(expect.objectContaining({ SENT: 0 }));
      const t = (await b.http().post('/api/system/email/test').set(auth(admin)).expect(200)).body;
      expect(t.status).toBe('SKIPPED'); expect(t.error).toMatch(/SMTP/);
      const r2 = (await b.http().get('/api/system/email').set(auth(admin)).expect(200)).body;
      expect(r2.counts.SKIPPED).toBeGreaterThanOrEqual(1); expect(r2.recent[0].status).toBe('SKIPPED');
      expect(process.env.SMTP_HOST).toBe(keep.SMTP_HOST);
    });
    it('email: số liệu hàng đợi chỉ của tổ chức mình', async () => {
      const other_ = (await b.http().get('/api/system/email').set(auth(other)).expect(200)).body;
      expect(other_.counts.SKIPPED).toBe(0); expect(other_.recent).toEqual([]);
    });
    let file: Buffer;
    it('lưu trữ: đếm đúng phiên bản & dung lượng của tổ chức, không lộ đường dẫn máy chủ', async () => {
      const cmp = await createCompany(b, admin);
      file = Buffer.from('%PDF-1.4\nlưu trữ\n%%EOF');
      await b.http().post('/api/documents/upload').set(auth(admin)).field('companyId', cmp.id).attach('files', file, 'thu.pdf').expect(201);
      const s = (await b.http().get('/api/system/storage').set(auth(admin)).expect(200)).body;
      expect(s.driver).toBe('local'); expect(s.versions).toBe(1); expect(s.totalBytes).toBe(file.length); expect(s.byMonth).toHaveLength(1);
      expect(JSON.stringify(s)).not.toMatch(/\/home|storage\//);
      const o = (await b.http().get('/api/system/storage').set(auth(other)).expect(200)).body;
      expect(o.versions).toBe(0); expect(o.totalBytes).toBe(0);
    });
    it('nhật ký: thống kê của tổ chức, gồm cả hành động gửi thử email', async () => {
      const a = (await b.http().get('/api/system/audit').set(auth(admin)).expect(200)).body;
      expect(a.total).toBeGreaterThan(0); expect(a.last24h).toBeGreaterThan(0);
      expect(a.topActions.map((x: any) => x.action)).toContain('system.email_test');
      const o = (await b.http().get('/api/system/audit').set(auth(other)).expect(200)).body;
      expect(o.topActions.map((x: any) => x.action)).not.toContain('system.email_test');
    });
  });

  describe('lịch gọn', () => {
    const range = () => `from=${today}&to=${addDays(today, 30)}`;
    it('mặc định gọn: đủ trường hiển thị, không kèm loại việc/kỳ; detail=full có đầy đủ; gọn nhỏ hơn rõ rệt', async () => {
      const lite = await b.http().get(`/api/calendar?${range()}&kinds=tasks`).set(auth(admin)).expect(200);
      const full = await b.http().get(`/api/calendar?${range()}&kinds=tasks&detail=full`).set(auth(admin)).expect(200);
      expect(lite.body.items).toHaveLength(3); expect(full.body.items).toHaveLength(3);
      const i = lite.body.items[0];
      expect(Object.keys(i).sort()).toEqual(['assignee', 'company', 'date', 'daysLeft', 'id', 'kind', 'level', 'status', 'title']);
      expect(i.company.name).toBeTruthy(); expect(full.body.items[0].taskType).toBeTruthy();
      expect(JSON.stringify(lite.body).length).toBeLessThan(JSON.stringify(full.body).length * 0.6);
      expect(lite.body.truncated).toBe(false);
    });
    it('vẫn theo quyền dữ liệu: nhân viên không được giao việc → lịch trống', async () => {
      const r = await b.http().get(`/api/calendar?${range()}&kinds=tasks`).set(auth(staff.token)).expect(200);
      expect(r.body.items).toHaveLength(0);
    });
  });

  describe('báo cáo doanh nghiệp', () => {
    it('không tham số: mảng đầy đủ (tương thích cũ); có page/pageSize: {items,total,sum}', async () => {
      const all = (await b.http().get('/api/reports/companies').set(auth(admin)).expect(200)).body;
      expect(Array.isArray(all)).toBe(true); expect(all).toHaveLength(3);
      const p1 = (await b.http().get('/api/reports/companies?page=1&pageSize=2').set(auth(admin)).expect(200)).body;
      const p2 = (await b.http().get('/api/reports/companies?page=2&pageSize=2').set(auth(admin)).expect(200)).body;
      expect(p1.items).toHaveLength(2); expect(p2.items).toHaveLength(1); expect(p1.total).toBe(3); expect(p1.sum.total).toBe(3);
      expect(new Set([...p1.items, ...p2.items].map((x: any) => x.companyId)).size).toBe(3);
    });
    it('xuất CSV luôn đầy đủ dù có phân trang; pageSize > 200 bị từ chối', async () => {
      const csv = await b.http().get('/api/reports/companies?format=csv&page=1&pageSize=1').set(auth(admin)).expect(200);
      expect(csv.text.trim().split('\n').length).toBeGreaterThanOrEqual(4);
      await b.http().get('/api/reports/companies?page=1&pageSize=201').set(auth(admin)).expect(400);
    });
  });

  it('API nén gzip khi phản hồi đủ lớn (danh mục quyền > 1 KB)', async () => {
    const r = await b.http().get('/api/permissions').set(auth(admin)).set('Accept-Encoding', 'gzip').expect(200);
    expect(r.headers['content-encoding']).toBe('gzip');
    expect(Array.isArray(r.body) || typeof r.body === 'object').toBe(true);
  });

  describe('xu hướng theo tuần (biểu đồ tổng quan)', () => {
    it('12 tuần mặc định, tuần hiện tại có đúng 3 việc vừa tạo; tuần liên tiếp cách nhau 7 ngày', async () => {
      const r = (await b.http().get('/api/dashboard/trend').set(auth(admin)).expect(200)).body;
      expect(r.weeks).toHaveLength(12);
      for (let i = 1; i < 12; i++) expect((Date.parse(r.weeks[i].start) - Date.parse(r.weeks[i - 1].start)) / 86400000).toBe(7);
      expect(new Date(`${r.weeks[0].start}T00:00:00Z`).getUTCDay()).toBe(1); // thứ Hai
      expect(r.weeks.filter((w: any) => w.current)).toHaveLength(1);
      expect(r.weeks.reduce((s: number, w: any) => s + w.created, 0)).toBe(3);
      expect(r.weeks[11].completed).toBe(0);
    });
    it('đếm hoàn thành theo tuần; chỉ trong phạm vi dữ liệu; tổ chức khác = 0; tham số ngoài khoảng → 400', async () => {
      const t = await b.prisma.task.findFirstOrThrow({ where: { organizationId: orgId } });
      await b.prisma.task.update({ where: { id: t.id }, data: { status: 'COMPLETED', completedAt: new Date() } });
      expect((await b.http().get('/api/dashboard/trend?weeks=4').set(auth(admin)).expect(200)).body.weeks.at(-1).completed).toBe(1);
      expect((await b.http().get('/api/dashboard/trend').set(auth(staff.token)).expect(200)).body.weeks.reduce((s: number, w: any) => s + w.created, 0)).toBe(0);
      expect((await b.http().get('/api/dashboard/trend').set(auth(other)).expect(200)).body.weeks.reduce((s: number, w: any) => s + w.created, 0)).toBe(0);
      await b.http().get('/api/dashboard/trend?weeks=3').set(auth(admin)).expect(400); await b.http().get('/api/dashboard/trend?weeks=27').set(auth(admin)).expect(400);
    });
  });
});
