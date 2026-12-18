import { nextBusinessDay, dueDateFor, obligationPeriods } from '@taxflow/shared';
import { AccessService } from '../src/common/access.service';
import { auth, bootApp, Boot, createCompany, createOrg, createStaff, ensurePeriod, login, PASSWORD, taskType, uniq } from './helpers';

describe('Bù Đợt 3: lịch làm việc, 4 mắt, phạm vi PHÒNG BAN, sao lưu phòng ban', () => {
  let b: Boot; let orgId: string; let admin: string; let other: string;
  beforeAll(async () => {
    b = await bootApp(); const o = await createOrg(b); orgId = o.org.id; admin = await login(b, o.adminEmail);
    other = await login(b, (await createOrg(b)).adminEmail);
  });
  afterAll(async () => { await b.app.close(); });
  const setObl = (v: any, tok = admin) => b.http().put('/api/settings/obligations').set(auth(tok)).send({ value: v });

  describe('hàm lịch làm việc (shared)', () => {
    it('không dời khi không bật; dời qua cuối tuần và ngày nghỉ liên tiếp; không có danh sách lễ sẵn', () => {
      expect(dueDateFor('2026-11-30', { monthsAfterPeriodEnd: 1, day: 20 })).toBe('2026-12-20'); // Chủ nhật, không bật → giữ nguyên
      expect(dueDateFor('2026-11-30', { monthsAfterPeriodEnd: 1, day: 20 }, { roll: true })).toBe('2026-12-21'); // Thứ hai
      expect(dueDateFor('2026-11-30', { monthsAfterPeriodEnd: 1, day: 20 }, { roll: true, holidays: ['2026-12-21'] })).toBe('2026-12-22');
      expect(nextBusinessDay('2026-10-20', { holidays: [] })).toBe('2026-10-20'); // Thứ ba: giữ
      expect(nextBusinessDay('2026-12-19', { weekendDays: [0], holidays: [] })).toBe('2026-12-19'); // chỉ nghỉ Chủ nhật → Thứ bảy vẫn làm việc
      expect(nextBusinessDay('2026-12-20', { weekendDays: [0, 6], holidays: ['2026-12-21', '2026-12-22'] })).toBe('2026-12-23');
      const p = obligationPeriods('MONTHLY', { monthsAfterPeriodEnd: 1, day: 20 }, '2026-11-01', null, 2026, 2026, { roll: true }).find((x) => x.periodEnd === '2026-11-30')!;
      expect(p).toMatchObject({ dueDate: '2026-12-21', rawDueDate: '2026-12-20' });
    });
    it('cấu hình vô lý (mọi ngày trong tuần đều nghỉ) không treo: trả lại ngày gốc', () => {
      expect(nextBusinessDay('2026-12-20', { holidays: [], weekendDays: [0, 1, 2, 3, 4, 5, 6] })).toBe('2026-12-20');
    });
  });

  describe('cài đặt + xem trước hạn qua API', () => {
    let co: any; let ob: any;
    beforeAll(async () => {
      co = await createCompany(b, admin);
      ob = (await b.http().post(`/api/companies/${co.id}/obligations`).set(auth(admin)).send({ kind: 'VAT', name: 'GTGT tháng', frequency: 'MONTHLY', dueRule: { monthsAfterPeriodEnd: 1, day: 20 }, effectiveFrom: '2026-11-01', effectiveTo: '2026-11-30' }).expect(201)).body;
    });
    const periods = async () => (await b.http().get(`/api/obligations/${ob.id}/due-dates?fromYear=2026&toYear=2026`).set(auth(admin)).expect(200)).body;
    it('mặc định: không dời, danh sách ngày nghỉ rỗng (không điền sẵn ngày lễ)', async () => {
      const s = (await b.http().get('/api/settings').set(auth(admin)).expect(200)).body.obligations;
      expect(s).toEqual({ rollToBusinessDay: false, holidays: [], weekendDays: [0, 6], requireDifferentConfirmer: false });
      const r = await periods(); expect(r.periods[0]).toMatchObject({ periodEnd: '2026-11-30', dueDate: '2026-12-20' }); expect(r.periods[0].rawDueDate).toBeUndefined();
    });
    it('kiểm tra đầu vào ngày nghỉ', async () => {
      await setObl({ holidays: ['2026-02-30'] }).expect(400); await setObl({ holidays: ['26-1-1'] }).expect(400);
      await setObl({ weekendDays: [0, 1, 2, 3, 4, 5, 6] }).expect(400); await setObl({ weekendDays: [7] }).expect(400);
      await setObl({ holidays: Array.from({ length: 401 }, (_, i) => new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10)) }).expect(400);
      const staff = await createStaff(b, orgId, admin, 'STAFF'); await setObl({ rollToBusinessDay: true }, staff.token).expect(403);
    });
    it('bật dời hạn: Chủ nhật 20/12 → Thứ hai 21/12; thêm ngày nghỉ 21/12 → 22/12; có rawDueDate; tổ chức khác không bị ảnh hưởng', async () => {
      const s = (await setObl({ rollToBusinessDay: true, holidays: ['2026-12-21', '2026-12-21'] }).expect(200)).body; expect(s.holidays).toEqual(['2026-12-21']);
      const r = await periods(); expect(r.calendar).toEqual({ roll: true, holidayCount: 1 });
      expect(r.periods[0]).toMatchObject({ dueDate: '2026-12-22', rawDueDate: '2026-12-20' });
      const oc = (await b.http().get('/api/settings').set(auth(other)).expect(200)).body.obligations; expect(oc.rollToBusinessDay).toBe(false);
      expect(await b.prisma.auditLog.count({ where: { organizationId: orgId, action: 'settings.update', summary: { contains: 'obligations' } } })).toBeGreaterThan(0);
    });
    it('nguyên tắc 4 mắt: bật → người tạo không tự xác nhận được; người khác có quyền thì được', async () => {
      await setObl({ requireDifferentConfirmer: true }).expect(200);
      await b.http().post(`/api/obligations/${ob.id}/confirm`).set(auth(admin)).send({ legalBasis: 'Điều X, văn bản Y (nhập thử)' }).expect(403);
      const second = await createStaff(b, orgId, admin, 'ADMIN');
      const ok = await b.http().post(`/api/obligations/${ob.id}/confirm`).set(auth(second.token)).send({ legalBasis: 'Điều X, văn bản Y (nhập thử)' }).expect(201);
      expect(ok.body.ruleStatus).toBe('CONFIRMED'); expect(ok.body.confirmedById).toBe(second.id);
    });
    it('tắt 4 mắt (mặc định) → người tạo tự xác nhận được', async () => {
      await setObl({ requireDifferentConfirmer: false }).expect(200);
      const o2 = (await b.http().post(`/api/companies/${co.id}/obligations`).set(auth(admin)).send({ kind: 'CIT', name: 'TNDN', frequency: 'QUARTERLY', dueRule: { monthsAfterPeriodEnd: 1, day: 30 }, effectiveFrom: '2026-01-01' }).expect(201)).body;
      await b.http().post(`/api/obligations/${o2.id}/confirm`).set(auth(admin)).send({ legalBasis: 'Căn cứ thử' }).expect(201);
    });
  });

  describe('phạm vi dữ liệu DEPARTMENT', () => {
    let root: any; let child: any; let sibling: any; let roleId: string;
    let m: { id: string; token: string }; let kid: { id: string; token: string }; let sib: { id: string }; let loner: { id: string; token: string };
    const cs: Record<string, any> = {}; const tasks: Record<string, any> = {};
    const mkUser = async (departmentId?: string) => {
      const email = `${uniq('d')}@test.local`;
      const r = await b.http().post('/api/employees').set(auth(admin)).send({ email, fullName: uniq('NV '), roleId, password: PASSWORD, departmentId }).expect(201);
      return { id: r.body.id as string, token: await login(b, email) };
    };
    const ids = async (tok: string) => (await b.http().get('/api/companies?pageSize=100').set(auth(tok)).expect(200)).body.items.map((c: any) => c.id).sort();
    beforeAll(async () => {
      const dep = (name: string, parentId?: string) => b.http().post('/api/departments').set(auth(admin)).send({ name: uniq(name), parentId }).expect(201).then((r) => r.body);
      root = await dep('Khối KT'); child = await dep('Tổ Thuế', root.id); sibling = await dep('Khối Khác');
      const permissionKeys = ['company:view', 'task:view', 'dashboard:view', 'report:view', 'document:view'];
      roleId = (await b.http().post('/api/roles').set(auth(admin)).send({ key: 'PB_VIEW', name: 'Xem theo phòng ban', dataScope: 'DEPARTMENT', permissionKeys }).expect(201)).body.id;
      m = await mkUser(root.id); kid = await mkUser(child.id); sib = await mkUser(sibling.id); loner = await mkUser();
      const mem = (uid: string) => [{ userId: uid, memberRole: 'PRIMARY' }];
      cs.mine = await createCompany(b, admin, { members: mem(m.id) }); cs.kid = await createCompany(b, admin, { members: mem(kid.id) });
      cs.sib = await createCompany(b, admin, { members: mem(sib.id) }); cs.none = await createCompany(b, admin); cs.loner = await createCompany(b, admin, { members: mem(loner.id) });
      const tt = await taskType(b, orgId); const per = await ensurePeriod(b, admin, 'MONTH', 2026, 11);
      for (const k of ['kid', 'sib']) tasks[k] = (await b.http().post('/api/tasks').set(auth(admin)).send({ title: `Việc ${k}`, companyId: cs[k].id, periodId: per.id, taskTypeId: tt.id, deadline: '2026-12-30' }).expect(201)).body;
      b.app.get(AccessService).invalidate();
    });
    it('quản lý khối thấy DN của mình + DN của nhân viên phòng con; không thấy phòng khác / DN không ai phụ trách', async () => {
      expect(await ids(m.token)).toEqual([cs.mine.id, cs.kid.id].sort());
    });
    it('nhân viên phòng con chỉ thấy cùng phòng con (không đi ngược lên phòng cha)', async () => {
      expect(await ids(kid.token)).toEqual([cs.kid.id]);
    });
    it('chưa có phòng ban → chỉ DN của mình', async () => { expect(await ids(loner.token)).toEqual([cs.loner.id]); });
    it('công việc: thấy việc của DN phòng con, truy cập chéo → 404', async () => {
      await b.http().get(`/api/tasks/${tasks.kid.id}`).set(auth(m.token)).expect(200);
      await b.http().get(`/api/tasks/${tasks.sib.id}`).set(auth(m.token)).expect(404);
      await b.http().get(`/api/companies/${cs.sib.id}`).set(auth(m.token)).expect(404);
      const list = (await b.http().get('/api/tasks?pageSize=100').set(auth(m.token)).expect(200)).body.items.map((t: any) => t.id);
      expect(list).toContain(tasks.kid.id); expect(list).not.toContain(tasks.sib.id);
    });
    it('chuyển nhân viên sang phòng khác → quản lý khối mất quyền xem DN đó ngay (sau khi xóa bộ nhớ đệm 5 giây)', async () => {
      await b.http().put(`/api/employees/${kid.id}`).set(auth(admin)).send({ departmentId: sibling.id }).expect(200);
      b.app.get(AccessService).invalidate();
      expect(await ids(m.token)).toEqual([cs.mine.id]);
    });
    it('báo cáo workload chỉ liệt kê nhân viên cùng phòng ban (kể cả phòng con) khi không có report:view_all', async () => {
      await b.http().put(`/api/employees/${kid.id}`).set(auth(admin)).send({ departmentId: child.id }).expect(200); b.app.get(AccessService).invalidate();
      const w = (await b.http().get('/api/reports/workload').set(auth(m.token)).expect(200)).body.map((x: any) => x.userId);
      expect(w.sort()).toEqual([m.id, kid.id].sort());
    });
    it('vai trò DEPARTMENT hiện đúng trong danh sách vai trò; giá trị lạ bị từ chối', async () => {
      const r = (await b.http().get('/api/roles').set(auth(admin)).expect(200)).body.find((x: any) => x.key === 'PB_VIEW'); expect(r.dataScope).toBe('DEPARTMENT');
      await b.http().post('/api/roles').set(auth(admin)).send({ key: 'XYZ', name: 'x', dataScope: 'COMPANY', permissionKeys: [] }).expect(400);
    });
  });

  describe('sao lưu phòng ban', () => {
    it('sao lưu TOÀN BỘ có phòng ban theo thứ tự cha→con; khôi phục tạo lại phòng đã mất với đúng quan hệ cha-con', async () => {
      const mk = (name: string, parentId?: string) => b.http().post('/api/departments').set(auth(admin)).send({ name: uniq(name), parentId }).expect(201).then((r) => r.body);
      const root = await mk('Gốc BK'); const kid = await mk('Con BK', root.id); const grand = await mk('Cháu BK', kid.id);
      const bk = (await b.http().post('/api/backups').set(auth(admin)).send({ scope: 'ALL' }).expect(201)).body;
      const done = (await b.http().get(`/api/backups/${bk.id}`).set(auth(admin)).expect(200)).body;
      expect(done.status).toBe('COMPLETED'); expect(done.stats.departments).toBeGreaterThanOrEqual(3);
      await b.prisma.department.deleteMany({ where: { id: { in: [grand.id, kid.id, root.id] } } }); // xóa cứng (ngoài hệ thống) để mô phỏng mất dữ liệu
      expect(await b.prisma.department.count({ where: { id: { in: [grand.id, kid.id, root.id] } } })).toBe(0);
      await b.http().post(`/api/backups/${bk.id}/restore`).set(auth(admin)).send({ confirm: true }).expect(201);
      const back = await b.prisma.department.findMany({ where: { id: { in: [grand.id, kid.id, root.id] } } });
      expect(back).toHaveLength(3);
      expect(back.find((d) => d.id === grand.id)!.parentId).toBe(kid.id); expect(back.find((d) => d.id === kid.id)!.parentId).toBe(root.id);
    });
    it('sao lưu theo doanh nghiệp KHÔNG kèm phòng ban (là cấu hình tổ chức)', async () => {
      const c = await createCompany(b, admin);
      const bk = (await b.http().post('/api/backups').set(auth(admin)).send({ scope: 'COMPANY', companyIds: [c.id] }).expect(201)).body;
      expect((await b.http().get(`/api/backups/${bk.id}`).set(auth(admin)).expect(200)).body.stats.departments).toBeUndefined();
    });
  });
});
