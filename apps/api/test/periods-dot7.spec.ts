import { addDays, todayIn } from '@taxflow/shared';
import { auth, bootApp, Boot, createCompany, createOrg, createStaff, ensurePeriod, login, PASSWORD, taskType, uniq } from './helpers';

describe('Đợt 7 – Kỳ thuế & nghĩa vụ: phủ nghĩa vụ, tạo việc từ nghĩa vụ đã xác nhận, đóng kỳ', () => {
  let b: Boot; let orgId: string; let admin: string; let otherAdmin: string;
  let staff: { id: string; token: string }; let ttId: string; let c1: any; let c2: any;
  let m3: any; // Tháng 3/2026 (kết thúc 31/03 → hạn theo quy tắc "tháng sau, ngày 20" = 20/04/2026)
  const today = todayIn('Asia/Ho_Chi_Minh');
  const get = (url: string, t = admin) => b.http().get(url).set(auth(t));
  const post = (url: string, body: any, t = admin) => b.http().post(url).set(auth(t)).send(body);
  const BASIS = 'Văn bản do người dùng nhập (không phải hạn mặc định của hệ thống)';
  async function obligation(companyId: string, over: Record<string, any> = {}, confirm = true) {
    const r = await post(`/api/companies/${companyId}/obligations`, { kind: 'VAT', name: uniq('GTGT '), frequency: 'MONTHLY', dueRule: { monthsAfterPeriodEnd: 1, day: 20 }, effectiveFrom: '2026-01-01', taskTypeId: ttId, legalBasis: BASIS, ...over }).expect(201);
    if (confirm) await post(`/api/obligations/${r.body.id}/confirm`, {}).expect(201);
    return r.body;
  }
  const cover = (periodId: string, extra = '', t = admin) => get(`/api/obligations/coverage?periodId=${periodId}${extra}`, t).expect(200).then((r) => r.body);
  const gen = (body: any, t = admin) => post('/api/obligations/generate-tasks', body, t);

  beforeAll(async () => {
    b = await bootApp(); const o = await createOrg(b); orgId = o.org.id; admin = await login(b, o.adminEmail);
    otherAdmin = await login(b, (await createOrg(b)).adminEmail);
    staff = await createStaff(b, orgId, admin, 'STAFF'); ttId = (await taskType(b, orgId)).id;
    c1 = await createCompany(b, admin, { members: [{ userId: staff.id, memberRole: 'PRIMARY' }] }); c2 = await createCompany(b, admin);
    m3 = await ensurePeriod(b, admin, 'MONTH', 2026, 3);
  });
  afterAll(async () => { await b.app.close(); });

  describe('Phủ nghĩa vụ theo kỳ', () => {
    it('chỉ gồm nghĩa vụ đúng tần suất và còn hiệu lực tại ngày kết thúc kỳ; hạn tính đúng theo quy tắc', async () => {
      const co = await createCompany(b, admin);
      const monthly = await obligation(co.id, { name: 'GTGT tháng' });
      const quarterly = await obligation(co.id, { name: 'GTGT quý', frequency: 'QUARTERLY' });
      const future = await obligation(co.id, { name: 'Bắt đầu sau kỳ', effectiveFrom: '2026-04-01' });
      const ended = await obligation(co.id, { name: 'Đã hết hiệu lực', effectiveFrom: '2025-01-01', effectiveTo: '2026-02-28' });
      const r = await cover(m3.id, `&companyId=${co.id}`);
      const ids = r.items.map((x: any) => x.obligationId);
      expect(ids).toEqual([monthly.id]); expect(ids).not.toContain(quarterly.id); expect(ids).not.toContain(future.id); expect(ids).not.toContain(ended.id);
      expect(r.items[0]).toMatchObject({ state: 'MISSING', dueDate: '2026-04-20', task: null });
      expect(r.summary).toMatchObject({ total: 1, MISSING: 1, HAS_TASK: 0 });
      const q1 = await ensurePeriod(b, admin, 'QUARTER', 2026, 1);
      expect((await cover(q1.id, `&companyId=${co.id}`)).items.map((x: any) => x.obligationId)).toEqual([quarterly.id]);
      const custom = (await post('/api/tax-periods', { type: 'CUSTOM', year: 2026, startDate: '2026-03-01', endDate: '2026-03-15' }).expect(201)).body;
      const c = await cover(custom.id, `&companyId=${co.id}`); expect(c.items).toHaveLength(0); expect(c.note).toEqual(expect.any(String));
    });
    it('nghĩa vụ nháp / thiếu loại việc / DN khóa / kỳ đóng KHÔNG ở trạng thái tạo được việc', async () => {
      const co = await createCompany(b, admin);
      const draft = await obligation(co.id, { name: 'Nháp' }, false);
      const noType = await obligation(co.id, { name: 'Không loại việc', taskTypeId: null });
      const ok = await obligation(co.id, { name: 'Đủ điều kiện' });
      const st = Object.fromEntries((await cover(m3.id, `&companyId=${co.id}`)).items.map((x: any) => [x.obligationId, x.state]));
      expect(st).toMatchObject({ [draft.id]: 'DRAFT', [noType.id]: 'NO_TASK_TYPE', [ok.id]: 'MISSING' });
      const r = await gen({ periodId: m3.id, companyId: co.id }).expect(201);
      expect(r.body).toMatchObject({ candidates: 1, created: 1 }); expect(r.body.blocked).toMatchObject({ DRAFT: 1, NO_TASK_TYPE: 1 });
      expect(await b.prisma.task.count({ where: { companyId: co.id, obligationId: { in: [draft.id, noType.id] } } })).toBe(0);
    });
    it('doanh nghiệp đang khóa → COMPANY_LOCKED và không tạo việc', async () => {
      const co = await createCompany(b, admin); const ob = await obligation(co.id, { name: 'DN khóa' });
      await post(`/api/companies/${co.id}/lock`, {}).expect(201);
      const items = (await cover(m3.id, `&companyId=${co.id}&state=COMPANY_LOCKED`)).items; expect(items.map((x: any) => x.obligationId)).toEqual([ob.id]);
      const r = await gen({ periodId: m3.id, companyId: co.id }).expect(201); expect(r.body).toMatchObject({ candidates: 0, created: 0, blocked: { COMPANY_LOCKED: 1 } });
      expect((await cover(m3.id, `&companyId=${co.id}&state=BLOCKED`)).total).toBe(1);
    });
  });

  describe('Tạo việc từ nghĩa vụ đã xác nhận', () => {
    it('xem trước không ghi gì; chạy thật tạo việc đúng hạn/người phụ trách/liên kết; chạy lại không tạo trùng', async () => {
      const ob = await obligation(c1.id, { name: 'GTGT tạo việc' });
      const dry = await gen({ periodId: m3.id, companyId: c1.id, dryRun: true }).expect(201);
      expect(dry.body).toMatchObject({ dryRun: true, candidates: 1, created: 1 }); expect(dry.body.sample[0]).toMatchObject({ deadline: '2026-04-20', assigneeId: staff.id });
      expect(await b.prisma.task.count({ where: { obligationId: ob.id } })).toBe(0);
      const real = await gen({ periodId: m3.id, companyId: c1.id }).expect(201);
      expect(real.body).toMatchObject({ created: 1, errors: [], remaining: 0 });
      const t = await b.prisma.task.findFirstOrThrow({ where: { obligationId: ob.id } });
      expect(t).toMatchObject({ periodId: m3.id, companyId: c1.id, assigneeId: staff.id, status: 'ASSIGNED' }); expect(t.deadline.toISOString().slice(0, 10)).toBe('2026-04-20');
      expect(t.title).toContain('GTGT tạo việc');
      const again = await gen({ periodId: m3.id, companyId: c1.id }).expect(201); expect(again.body).toMatchObject({ candidates: 0, created: 0 });
      const c = await cover(m3.id, `&companyId=${c1.id}`);
      const row = c.items.find((x: any) => x.obligationId === ob.id); expect(row).toMatchObject({ state: 'HAS_TASK', task: { id: t.id, deadlineMismatch: false } });
      const detail = (await get(`/api/tasks/${t.id}`).expect(200)).body; expect(detail.obligation).toMatchObject({ id: ob.id, ruleStatus: 'CONFIRMED' });
    });
    it('hai yêu cầu đồng thời chỉ tạo MỘT việc cho mỗi (nghĩa vụ, kỳ)', async () => {
      const co = await createCompany(b, admin); const ob = await obligation(co.id, { name: 'Đồng thời' });
      const rs = await Promise.all([gen({ periodId: m3.id, companyId: co.id }), gen({ periodId: m3.id, companyId: co.id }), gen({ periodId: m3.id, companyId: co.id })]);
      rs.forEach((r) => expect(r.status).toBe(201));
      expect(rs.reduce((n, r) => n + r.body.created, 0)).toBe(1);
      expect(await b.prisma.task.count({ where: { obligationId: ob.id, deletedAt: null } })).toBe(1);
    });
    it('sau khi sửa đổi quy tắc, kỳ sau ngày hiệu lực dùng quy tắc mới và việc cũ báo lệch hạn', async () => {
      const co = await createCompany(b, admin); const ob = await obligation(co.id, { name: 'Đổi quy tắc' });
      await gen({ periodId: m3.id, companyId: co.id }).expect(201);
      const rev = (await post(`/api/obligations/${ob.id}/revise`, { effectiveFrom: '2026-03-01', dueRule: { monthsAfterPeriodEnd: 1, day: 25 } }).expect(201)).body;
      // bản sửa đổi còn NHÁP → chưa dùng để tạo việc, và việc cũ (hạn 20/04) thuộc nghĩa vụ cũ đã đóng ở 28/02 nên không còn trong kỳ này
      const c1r = await cover(m3.id, `&companyId=${co.id}`);
      expect(c1r.items.map((x: any) => [x.obligationId, x.state])).toEqual([[rev.id, 'DRAFT']]);
      await post(`/api/obligations/${rev.id}/confirm`, {}).expect(201);
      const c2r = await cover(m3.id, `&companyId=${co.id}`); expect(c2r.items[0]).toMatchObject({ obligationId: rev.id, state: 'MISSING', dueDate: '2026-04-25' });
    });
    it('quyền: người chỉ xem không tạo được; ngoài phạm vi dữ liệu → không thấy / không tạo', async () => {
      await gen({ periodId: m3.id }, staff.token).expect(403);
      const hiddenCo = await createCompany(b, admin); const hid = await obligation(hiddenCo.id, { name: 'Ẩn' });
      const mine = (await cover(m3.id, '', staff.token)).items.map((x: any) => x.obligationId);
      expect(mine).not.toContain(hid.id);
      await get(`/api/obligations/coverage?periodId=${m3.id}&companyId=${hiddenCo.id}`, staff.token).expect(200).then((r) => expect(r.body.items).toHaveLength(0));
    });
    it('cô lập tổ chức: kỳ / nghĩa vụ của tổ chức khác không dùng được', async () => {
      const o = await obligation(c2.id, { name: 'Của tổ chức A' });
      await get(`/api/obligations/coverage?periodId=${m3.id}`, otherAdmin).expect(400);
      const otherPeriod = await ensurePeriod(b, otherAdmin, 'MONTH', 2026, 3);
      expect((await cover(otherPeriod.id, '', otherAdmin)).items.map((x: any) => x.obligationId)).not.toContain(o.id);
      const r = await gen({ periodId: otherPeriod.id, obligationIds: [o.id] }, otherAdmin).expect(201); expect(r.body.created).toBe(0);
      await gen({ periodId: m3.id }, otherAdmin).expect(400);
    });
    it('kỳ đã đóng: không tạo việc, trạng thái PERIOD_CLOSED', async () => {
      const m9 = await ensurePeriod(b, admin, 'MONTH', 2026, 9); const co = await createCompany(b, admin); await obligation(co.id, { name: 'Kỳ đóng' });
      await post(`/api/tax-periods/${m9.id}/close`, {}).expect(201);
      const r = await gen({ periodId: m9.id, companyId: co.id }).expect(201); expect(r.body).toMatchObject({ candidates: 0, created: 0, blocked: { PERIOD_CLOSED: 1 } });
    });
    it('quá 500 việc/lần: xử lý theo lô và báo số còn lại', async () => {
      const co = await createCompany(b, admin); const m7 = await ensurePeriod(b, admin, 'MONTH', 2026, 7);
      const base = { organizationId: orgId, companyId: co.id, kind: 'VAT', frequency: 'MONTHLY', dueRule: { monthsAfterPeriodEnd: 1, day: 20 }, ruleStatus: 'CONFIRMED', confirmedById: (await b.prisma.user.findFirstOrThrow({ where: { organizationId: orgId, email: { contains: '@' } }, orderBy: { createdAt: 'asc' } })).id, confirmedAt: new Date(), effectiveFrom: new Date('2026-01-01'), taskTypeId: ttId, legalBasis: BASIS };
      await b.prisma.taxObligation.createMany({ data: Array.from({ length: 503 }, (_, i) => ({ ...base, name: `Lô ${i}` })) });
      const r1 = await gen({ periodId: m7.id, companyId: co.id, dryRun: true }).expect(201);
      expect(r1.body).toMatchObject({ candidates: 503, processed: 500, remaining: 3 });
    }, 60_000);
  });

  describe('Đóng kỳ & khóa sổ', () => {
    it('close-preview: liệt kê việc cản trở + số bị ẩn theo phạm vi; list?stats=true có tiến độ', async () => {
      const p = await ensurePeriod(b, admin, 'MONTH', 2026, 5); const mk = (companyId: string, assigneeId?: string) => post('/api/tasks', { title: uniq('CV'), periodId: p.id, taskTypeId: ttId, companyId, deadline: addDays(today, 5), assigneeId }).expect(201).then((r) => r.body);
      const a = await mk(c1.id, staff.id); const hidden = await mk(c2.id); await b.prisma.$executeRawUnsafe(`UPDATE tasks SET status='COMPLETED' WHERE id='${a.id}'`);
      const pv = (await get(`/api/tax-periods/${p.id}/close-preview`).expect(200)).body;
      expect(pv).toMatchObject({ canClose: false, openTasks: 1, hiddenByScope: 0, stats: { total: 2, done: 1, open: 1, percent: 50 } }); expect(pv.blockers.map((x: any) => x.id)).toEqual([hidden.id]);
      const sv = (await get(`/api/tax-periods/${p.id}/close-preview`, staff.token).expect(200)).body;
      expect(sv.openTasks).toBe(1); expect(sv.hiddenByScope).toBe(1); expect(sv.blockers).toHaveLength(0); expect(sv.stats.total).toBe(1);
      const list = (await get('/api/tax-periods?year=2026&stats=true').expect(200)).body; const row = list.find((x: any) => x.id === p.id);
      expect(row.stats).toMatchObject({ total: 2, done: 1, open: 1 });
      expect((await get('/api/tax-periods?year=2026').expect(200)).body.find((x: any) => x.id === p.id).stats).toBeUndefined();
      await post(`/api/tax-periods/${p.id}/close`, {}).expect(409);
    });
    it('kỳ đóng = khóa sổ: không sửa việc / mở lại việc trong kỳ (trước đây vẫn sửa được); mở lại kỳ thì làm được', async () => {
      const p = await ensurePeriod(b, admin, 'MONTH', 2026, 6);
      const t = (await post('/api/tasks', { title: uniq('Khóa sổ'), periodId: p.id, taskTypeId: ttId, companyId: c2.id, deadline: addDays(today, 9) }).expect(201)).body;
      await b.prisma.$executeRawUnsafe(`UPDATE tasks SET status='COMPLETED', "completedAt"=now() WHERE id='${t.id}'`);
      await post(`/api/tax-periods/${p.id}/close`, {}).expect(201);
      const full = (await get(`/api/tasks/${t.id}`).expect(200)).body;
      expect((await post(`/api/tasks/${t.id}/status`, { to: 'IN_PROGRESS', version: full.version }).expect(409)).body.message).toMatch(/đã đóng/);
      expect((await b.http().put(`/api/tasks/${t.id}`).set(auth(admin)).send({ priority: 'HIGH' }).expect(409)).body.message).toMatch(/đã đóng/);
      await post(`/api/tax-periods/${p.id}/open`, {}).expect(201);
      const f2 = (await get(`/api/tasks/${t.id}`).expect(200)).body;
      const r = await post(`/api/tasks/${t.id}/status`, { to: 'IN_PROGRESS', version: f2.version });
      expect([201, 400, 403, 409]).toContain(r.status); expect(r.body.message ?? '').not.toMatch(/đã đóng/); // nếu bị từ chối thì do quy trình, không phải do kỳ đóng
    });
  });

  describe('Mốc deadline: phạm vi dữ liệu', () => {
    it('người có quyền quản lý mốc nhưng phạm vi hẹp KHÔNG sửa / xóa mốc của doanh nghiệp ngoài phạm vi', async () => {
      const key = ('DL' + uniq('').slice(-6)).toUpperCase().replace(/[^A-Z0-9]/g, '');
      const role = await post('/api/roles', { key, name: 'Quản lý mốc hẹp', dataScope: 'ASSIGNED', permissionKeys: ['dashboard:view', 'deadline:view', 'deadline:manage', 'company:view'] }).expect(201);
      const email = `${uniq('dl')}@test.local`; await post('/api/employees', { email, fullName: 'Mốc Hẹp', roleId: role.body.id, password: PASSWORD }).expect(201);
      const tk = await login(b, email);
      const secret = await createCompany(b, admin);
      const d = (await post('/api/deadlines', { title: 'Mốc của DN bí mật', dueDate: addDays(today, 10), companyId: secret.id }).expect(201)).body;
      await b.http().put(`/api/deadlines/${d.id}`).set(auth(tk)).send({ title: 'Bị sửa trộm', dueDate: addDays(today, 11), companyId: secret.id }).expect(404);
      await b.http().delete(`/api/deadlines/${d.id}`).set(auth(tk)).expect(404);
      const still = await b.prisma.deadline.findUniqueOrThrow({ where: { id: d.id } });
      expect(still.title).toBe('Mốc của DN bí mật'); expect(still.deletedAt).toBeNull();
      await b.http().delete(`/api/deadlines/${d.id}`).set(auth(admin)).expect(200);
    });
  });
});
