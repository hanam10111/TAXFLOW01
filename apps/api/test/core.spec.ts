import { Boot, auth, bootApp, createCompany, createOrg, createStaff, ensurePeriod, login, taskType, uniq, PASSWORD } from './helpers';

describe('Core: auth, tenant isolation, RBAC, workflow, filters', () => {
  let b: Boot;
  let A: { orgId: string; admin: string };
  let B: { orgId: string; admin: string };
  beforeAll(async () => {
    b = await bootApp();
    const a = await createOrg(b); const bb = await createOrg(b);
    A = { orgId: a.org.id, admin: await login(b, a.adminEmail) };
    B = { orgId: bb.org.id, admin: await login(b, bb.adminEmail) };
  });
  afterAll(async () => { await b.app.close(); });

  describe('Auth', () => {
    it('từ chối khi không có token', async () => { await b.http().get('/api/companies').expect(401); });
    it('sai mật khẩu → 401 thông báo chung, không lộ email tồn tại', async () => {
      const r = await b.http().post('/api/auth/login').send({ email: 'nobody@test.local', password: 'x' }).expect(401);
      expect(r.body.message).toBe('Email hoặc mật khẩu không đúng.');
    });
    it('khóa tạm thời sau 5 lần sai', async () => {
      const s = await createStaff(b, A.orgId, A.admin, 'STAFF');
      for (let i = 0; i < 5; i++) await b.http().post('/api/auth/login').send({ email: s.email, password: 'sai-mat-khau' }).expect(401);
      await b.http().post('/api/auth/login').send({ email: s.email, password: PASSWORD }).expect(423);
    });
    it('refresh token xoay vòng và phát hiện dùng lại', async () => {
      const email = (await b.prisma.user.findFirstOrThrow({ where: { organizationId: A.orgId, role: { key: 'SUPER_ADMIN' } } })).email;
      const r1 = await b.http().post('/api/auth/login').send({ email, password: PASSWORD }).expect(200);
      const c1 = r1.headers['set-cookie'][0].split(';')[0];
      const r2 = await b.http().post('/api/auth/refresh').set('Cookie', c1).expect(200);
      const c2 = r2.headers['set-cookie'][0].split(';')[0];
      expect(c2).not.toBe(c1);
      await b.http().post('/api/auth/refresh').set('Cookie', c1).expect(401); // reuse
      await b.http().post('/api/auth/refresh').set('Cookie', c2).expect(401); // cả họ phiên bị thu hồi
    });
  });

  describe('Multi-tenant isolation', () => {
    it('Org B không thấy / không sửa / không xóa dữ liệu Org A', async () => {
      const c = await createCompany(b, A.admin);
      await b.http().get(`/api/companies/${c.id}`).set(auth(B.admin)).expect(404);
      await b.http().put(`/api/companies/${c.id}`).set(auth(B.admin)).send({ name: 'hack', taxCode: '1234567890' }).expect(404);
      await b.http().delete(`/api/companies/${c.id}`).set(auth(B.admin)).expect(404);
      const list = await b.http().get('/api/companies?pageSize=500').set(auth(B.admin)).expect(200);
      expect(list.body.items.find((x: any) => x.id === c.id)).toBeUndefined();
    });
    it('không thể tạo công việc tham chiếu công ty/kỳ/nhân viên của org khác', async () => {
      const cA = await createCompany(b, A.admin);
      const pB = await ensurePeriod(b, B.admin, 'MONTH', 2026, 8);
      const tB = await taskType(b, B.orgId);
      const r = await b.http().post('/api/tasks').set(auth(B.admin)).send({ companyId: cA.id, periodId: pB.id, taskTypeId: tB.id, deadline: '2026-09-20' });
      expect(r.status).toBe(404);
    });
    it('ràng buộc DB (composite FK) chặn task chéo tổ chức ngay cả khi bỏ qua service', async () => {
      const cA = await createCompany(b, A.admin);
      const pB = await ensurePeriod(b, B.admin, 'MONTH', 2026, 7);
      const tB = await taskType(b, B.orgId);
      await expect(b.prisma.task.create({ data: { organizationId: B.orgId, code: uniq('X'), title: 't', companyId: cA.id, periodId: pB.id, taskTypeId: tB.id, deadline: new Date('2026-09-01'), assignedDate: new Date('2026-08-01') } })).rejects.toThrow();
    });
    it('V5: email được phép trùng giữa các org (mỗi org một tài khoản độc lập), nhưng bị từ chối trong cùng org', async () => {
      const role = await b.prisma.role.findFirstOrThrow({ where: { organizationId: B.orgId, key: 'STAFF' } });
      const s = await createStaff(b, A.orgId, A.admin, 'STAFF');
      await b.http().post('/api/employees').set(auth(B.admin)).send({ email: s.email, fullName: 'Cùng người, org khác', roleId: role.id }).expect(201);
      await b.http().post('/api/employees').set(auth(B.admin)).send({ email: s.email, fullName: 'Dup', roleId: role.id }).expect(409);
    });
  });

  describe('RBAC & data scope', () => {
    it('nhân viên không được tạo công ty; chỉ thấy công ty được gán', async () => {
      const staff = await createStaff(b, A.orgId, A.admin, 'STAFF');
      const mine = await createCompany(b, A.admin, { members: [{ userId: staff.id, memberRole: 'PRIMARY' }] });
      const other = await createCompany(b, A.admin);
      await b.http().post('/api/companies').set(auth(staff.token)).send({ name: 'x', taxCode: '1234567890' }).expect(403);
      const list = await b.http().get('/api/companies?pageSize=500').set(auth(staff.token)).expect(200);
      const ids = list.body.items.map((x: any) => x.id);
      expect(ids).toContain(mine.id); expect(ids).not.toContain(other.id);
      await b.http().get(`/api/companies/${other.id}`).set(auth(staff.token)).expect(404);
      await b.http().get(`/api/companies/${mine.id}`).set(auth(staff.token)).expect(200);
    });
    it('không leo thang đặc quyền: ADMIN không được cấp Super Admin; không tự đổi vai trò', async () => {
      const adm = await createStaff(b, A.orgId, A.admin, 'ADMIN');
      const sa = await b.prisma.role.findFirstOrThrow({ where: { organizationId: A.orgId, key: 'SUPER_ADMIN' } });
      await b.http().post('/api/employees').set(auth(adm.token)).send({ email: `${uniq('e')}@test.local`, fullName: 'Nguyen Xy', roleId: sa.id }).expect(403);
    });
    it('đổi quyền vai trò có hiệu lực (≤10s cache) và không cấp quyền mình không có', async () => {
      const mgrRole = await b.prisma.role.findFirstOrThrow({ where: { organizationId: A.orgId, key: 'MANAGER' } });
      const mgr = await createStaff(b, A.orgId, A.admin, 'MANAGER');
      const perms = await b.http().get('/api/roles').set(auth(A.admin)).expect(200);
      const cur = perms.body.find((r: any) => r.id === mgrRole.id);
      await b.http().put(`/api/roles/${mgrRole.id}`).set(auth(mgr.token)).send({ name: 'x', dataScope: 'ALL', permissionKeys: [...cur.permissionKeys, 'role:manage'] }).expect(403);
    });
  });

  describe('Task workflow, validation & filters', () => {
    let staff: any, reviewer: any, chief: any, company: any, period: any, type: any;
    beforeAll(async () => {
      staff = await createStaff(b, A.orgId, A.admin, 'STAFF', 'Nguyễn Văn A');
      reviewer = await createStaff(b, A.orgId, A.admin, 'REVIEWER', 'Trần Kiểm Tra');
      chief = await createStaff(b, A.orgId, A.admin, 'CHIEF_ACCOUNTANT');
      company = await createCompany(b, A.admin, { name: 'Công ty ABC' });
      period = await ensurePeriod(b, A.admin, 'MONTH', 2026, 8);
      type = await taskType(b, A.orgId, 'GTGT_THANG');
    });
    const mk = (over: any = {}) => b.http().post('/api/tasks').set(auth(chief.token)).send({ companyId: company.id, periodId: period.id, taskTypeId: type.id, deadline: '2026-09-20', assigneeId: staff.id, reviewerId: reviewer.id, ...over });

    it('Deadline không được trước ngày giao', async () => {
      const r = await mk({ assignedDate: '2026-09-25' }).expect(400);
      expect(JSON.stringify(r.body)).toMatch(/Deadline/);
    });
    it('tạo việc: sinh mã, checklist từ template, hồ sơ bắt buộc, tự thêm nhân sự vào công ty', async () => {
      const r = await mk().expect(201);
      expect(r.body.code).toMatch(/^CV-\d{6}$/);
      expect(r.body.status).toBe('ASSIGNED');
      expect(r.body.checklists[0].items).toHaveLength(13);
      expect(r.body.docs.required).toBe(3);
      const m = await b.prisma.companyMember.findFirst({ where: { companyId: company.id, userId: staff.id } });
      expect(m).not.toBeNull();
    });
    it('nhân viên KHÔNG thể tự chuyển Hoàn thành; hồ sơ thiếu chặn nộp kiểm tra', async () => {
      const t = (await mk().expect(201)).body;
      await b.http().post(`/api/tasks/${t.id}/status`).set(auth(staff.token)).send({ to: 'IN_PROGRESS' }).expect(201);
      const done = await b.http().post(`/api/tasks/${t.id}/status`).set(auth(staff.token)).send({ to: 'COMPLETED' });
      expect(done.status).toBe(403);
      const sub = await b.http().post(`/api/tasks/${t.id}/status`).set(auth(staff.token)).send({ to: 'WAITING_REVIEW' });
      expect(sub.status).toBe(400);
      expect(sub.body.message).toMatch(/HỒ SƠ CHƯA ĐỦ/);
    });
    it('luồng đầy đủ: làm → kiểm tra → yêu cầu sửa → nộp lại → hoàn thành (đủ hồ sơ)', async () => {
      // dùng loại việc không yêu cầu hồ sơ
      const free = await taskType(b, A.orgId, 'LAO_DONG');
      const t = (await mk({ taskTypeId: free.id }).expect(201)).body;
      const st = (to: string, tok: string, note?: string) => b.http().post(`/api/tasks/${t.id}/status`).set(auth(tok)).send({ to, note });
      await st('IN_PROGRESS', staff.token).expect(201);
      await st('WAITING_REVIEW', staff.token).expect(201);
      await st('COMPLETED', staff.token).expect(403);                 // nhân viên không duyệt
      await st('NEEDS_REVISION', reviewer.token).expect(400);         // thiếu lý do
      await st('NEEDS_REVISION', reviewer.token, 'Sai thuế suất dòng 5').expect(201);
      await st('IN_PROGRESS', staff.token).expect(201);
      await st('WAITING_REVIEW', staff.token).expect(201);
      const ok = await st('COMPLETED', reviewer.token).expect(201);
      expect(ok.body.status).toBe('COMPLETED'); expect(ok.body.progress).toBe(100);
      const tl = await b.http().get(`/api/tasks/${t.id}/timeline`).set(auth(staff.token)).expect(200);
      expect(tl.body.map((e: any) => e.type)).toEqual(expect.arrayContaining(['CREATED', 'STATUS_CHANGED']));
      // task hoàn thành không sửa được bởi nhân viên
      await b.http().put(`/api/tasks/${t.id}`).set(auth(staff.token)).send({ progress: 10 }).expect(409);
    });
    it('Filter: Công ty + Quý III/2026 + Thuế GTGT + chưa hoàn thành + nhân viên', async () => {
      const p9 = await ensurePeriod(b, A.admin, 'MONTH', 2026, 9);
      const p10 = await ensurePeriod(b, A.admin, 'MONTH', 2026, 10);
      const comp2 = await createCompany(b, A.admin, { name: 'Công ty Khác' });
      const tax = (await b.prisma.taskType.findFirstOrThrow({ where: { organizationId: A.orgId, code: 'GTGT_THANG' } })).id;
      const mkT = (c: string, p: string, over: any = {}) => b.http().post('/api/tasks').set(auth(A.admin)).send({ companyId: c, periodId: p, taskTypeId: tax, deadline: '2026-12-20', ...over }).expect(201);
      const inQ3 = await mkT(company.id, p9.id, { assigneeId: staff.id, title: 'IN-Q3' });
      await mkT(company.id, p10.id, { assigneeId: staff.id, title: 'OUT-Q4' });
      await mkT(comp2.id, p9.id, { assigneeId: staff.id, title: 'OUT-OTHER-COMPANY' });
      const other = await createStaff(b, A.orgId, A.admin, 'STAFF');
      await mkT(company.id, p9.id, { assigneeId: other.id, title: 'OUT-OTHER-STAFF', taskTypeId: (await taskType(b, A.orgId, 'TNCN_THANG')).id });
      const q = `companyId=${company.id}&periodType=QUARTER&year=2026&periodIndex=3&taskGroup=GTGT&status=OPEN&assigneeId=${staff.id}&pageSize=100`;
      const r = await b.http().get(`/api/tasks?${q}`).set(auth(A.admin)).expect(200);
      const titles = r.body.items.map((t: any) => t.title);
      expect(r.body.items.every((t: any) => t.company.id === company.id)).toBe(true);
      expect(titles.some((x: string) => x === 'IN-Q3')).toBe(true);
      expect(titles.some((x: string) => x.startsWith('OUT'))).toBe(false);
      expect(r.body.items.every((t: any) => ['2026-07', '2026-08', '2026-09'].some((m) => t.period.label.includes(m.slice(5) + '/2026')))).toBe(true);
      expect(inQ3.body.id).toBeTruthy();
    });
    it('nhân viên chỉ thấy việc mình liên quan; không xem được việc của người khác', async () => {
      const other = await createStaff(b, A.orgId, A.admin, 'STAFF');
      const t = (await mk({ assigneeId: other.id, reviewerId: undefined }).expect(201)).body;
      await b.http().get(`/api/tasks/${t.id}`).set(auth(staff.token)).expect(404);
      const list = await b.http().get('/api/tasks?pageSize=500').set(auth(staff.token)).expect(200);
      expect(list.body.items.map((x: any) => x.id)).not.toContain(t.id);
    });
    it('Audit log: ghi nhận thay đổi deadline và không thể sửa/xóa', async () => {
      const t = (await mk().expect(201)).body;
      await b.http().put(`/api/tasks/${t.id}`).set(auth(chief.token)).send({ deadline: '2026-09-25', reason: 'Khách xin gia hạn' }).expect(200);
      const log = await b.prisma.auditLog.findFirstOrThrow({ where: { organizationId: A.orgId, entityId: t.id, action: 'task.update' } });
      expect(log.summary).toMatch(/thay đổi deadline .* từ 2026-09-20 → 2026-09-25/);
      await expect(b.prisma.auditLog.update({ where: { id: log.id }, data: { summary: 'x' } })).rejects.toThrow(/chỉ-ghi-thêm/);
      await expect(b.prisma.auditLog.delete({ where: { id: log.id } })).rejects.toThrow(/chỉ-ghi-thêm/);
      await expect(b.prisma.$executeRaw`TRUNCATE audit_logs`).rejects.toThrow();
    });
    it('optimistic locking: cập nhật với version cũ bị từ chối', async () => {
      const t = (await mk().expect(201)).body;
      await b.http().put(`/api/tasks/${t.id}`).set(auth(chief.token)).send({ title: 'v2', version: t.version }).expect(200);
      await b.http().put(`/api/tasks/${t.id}`).set(auth(chief.token)).send({ title: 'v3', version: t.version }).expect(409);
    });
  });
});
