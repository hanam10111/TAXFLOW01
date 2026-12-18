import { addDays, todayIn } from '@taxflow/shared';
import { auth, bootApp, Boot, createCompany, createOrg, createStaff, ensurePeriod, login, PASSWORD, taskType, uniq } from './helpers';

const bin = (r: any) => new Promise<Buffer>((res) => { const c: Buffer[] = []; r.on('data', (d: Buffer) => c.push(d)); r.on('end', () => res(Buffer.concat(c))); });

describe('Đợt 5 – Nhân viên & phân quyền', () => {
  let b: Boot; let orgId: string; let admin: string; let adminId: string;
  const today = todayIn('Asia/Ho_Chi_Minh');
  beforeAll(async () => { b = await bootApp(); const o = await createOrg(b); orgId = o.org.id; admin = await login(b, o.adminEmail); adminId = (await b.prisma.user.findFirstOrThrow({ where: { email: o.adminEmail } })).id; });
  afterAll(async () => { await b.app.close(); });
  const get = (url: string, t = admin) => b.http().get(url).set(auth(t));
  const post = (url: string, body: any, t = admin) => b.http().post(url).set(auth(t)).send(body);
  const role = (key: string) => b.prisma.role.findFirstOrThrow({ where: { organizationId: orgId, key } });
  /** Vai trò "Nhân sự": quản lý nhân viên nhưng KHÔNG phải Admin. */
  async function hrUser() {
    const key = uniq('HR').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const staffKeys: string[] = (await get('/api/roles').expect(200)).body.find((x: any) => x.key === 'STAFF').permissionKeys; // phải gồm mọi quyền của STAFF thì mới quản lý được STAFF
    const r = await post('/api/roles', { key: `R${key}`.slice(0, 20), name: 'Nhân sự', dataScope: 'ALL', permissionKeys: [...staffKeys, 'dashboard:view', 'employee:view', 'employee:create', 'employee:update', 'employee:lock', 'employee:delete', 'role:manage', 'team:view', 'team:manage', 'company:view', 'company:assign'] }).expect(201);
    const email = `${uniq('hr')}@test.local`;
    const c = await post('/api/employees', { email, fullName: 'Nhân Sự Một', roleId: r.body.id, password: PASSWORD }).expect(201);
    return { id: c.body.id as string, token: await login(b, email), roleId: r.body.id as string };
  }

  describe('Chống leo thang đặc quyền', () => {
    it('người có quyền sửa nhân viên KHÔNG đặt lại mật khẩu / khóa / sửa / xóa / bàn giao tài khoản có quyền cao hơn', async () => {
      const hr = await hrUser(); const adm = await createStaff(b, orgId, admin, 'ADMIN'); const staff = await createStaff(b, orgId, admin, 'STAFF');
      await post(`/api/employees/${adm.id}/reset-password`, {}, hr.token).expect(403);
      await post(`/api/employees/${adm.id}/lock`, {}, hr.token).expect(403);
      await post(`/api/employees/${adm.id}/logout-all`, {}, hr.token).expect(403);
      await b.http().put(`/api/employees/${adm.id}`).set(auth(hr.token)).send({ fullName: 'Bị Sửa Trộm' }).expect(403);
      await b.http().delete(`/api/employees/${adm.id}`).set(auth(hr.token)).expect(403);
      await post(`/api/employees/${adm.id}/transfer`, { toUserId: staff.id }, hr.token).expect(403);
      // tài khoản cấp thấp hơn thì vẫn quản lý bình thường
      await post(`/api/employees/${staff.id}/reset-password`, {}, hr.token).expect(201);
      await post(`/api/employees/${staff.id}/lock`, {}, hr.token).expect(201);
      await post(`/api/employees/${staff.id}/unlock`, {}, hr.token).expect(201);
      // bản ghi Admin không đổi
      expect((await b.prisma.user.findUniqueOrThrow({ where: { id: adm.id } })).fullName).toBe(adm.fullName);
    });
    it('không gán / tạo / sửa vai trò vượt quyền hoặc phạm vi dữ liệu của mình', async () => {
      const hr = await hrUser(); const staff = await createStaff(b, orgId, admin, 'STAFF'); const adminRole = await role('ADMIN');
      await b.http().put(`/api/employees/${staff.id}`).set(auth(hr.token)).send({ roleId: adminRole.id }).expect(403);
      await post('/api/employees', { email: `${uniq('e')}@test.local`, fullName: 'Nguyen Xy', roleId: adminRole.id }, hr.token).expect(403);
      await b.http().put(`/api/roles/${adminRole.id}`).set(auth(hr.token)).send({ name: 'Admin', dataScope: 'ALL', permissionKeys: ['dashboard:view'] }).expect(403); // hạ quyền Admin
      await b.http().delete(`/api/roles/${adminRole.id}`).set(auth(hr.token)).expect(403);
      await post(`/api/roles/${adminRole.id}/clone`, { key: 'ADMIN_COPY', name: 'Admin 2' }, hr.token).expect(403); // sao chép quyền mình không có
      // vai trò có phạm vi ALL do người phạm vi TEAM tạo → từ chối
      const mgrLike = await post('/api/roles', { key: 'TEAMHR', name: 'Nhân sự team', dataScope: 'TEAM', permissionKeys: ['dashboard:view', 'role:manage', 'company:view'] }).expect(201);
      const email = `${uniq('t')}@test.local`; await post('/api/employees', { email, fullName: 'Team HR', roleId: mgrLike.body.id, password: PASSWORD }).expect(201);
      const tk = await login(b, email);
      await post('/api/roles', { key: 'WIDE', name: 'Rộng', dataScope: 'ALL', permissionKeys: ['dashboard:view'] }, tk).expect(403);
      await post('/api/roles', { key: 'NARROW', name: 'Hẹp', dataScope: 'ASSIGNED', permissionKeys: ['dashboard:view'] }, tk).expect(201);
    });
    it('mật khẩu đặt khi tạo nhân viên phải đạt chính sách (chữ + số, ≥10 ký tự)', async () => {
      const r = await role('STAFF');
      await post('/api/employees', { email: `${uniq('w')}@test.local`, fullName: 'Yếu Mật Khẩu', roleId: r.id, password: 'abcdefghijkl' }).expect(400);
      await post('/api/employees', { email: `${uniq('w')}@test.local`, fullName: 'Mạnh Mật Khẩu', roleId: r.id, password: PASSWORD }).expect(201);
    });
    it('không tự đặt lại mật khẩu của chính mình qua API quản trị; không tự khóa / xóa', async () => {
      await post(`/api/employees/${adminId}/reset-password`, {}).expect(400);
      await post(`/api/employees/${adminId}/lock`, {}).expect(400);
      await b.http().delete(`/api/employees/${adminId}`).set(auth(admin)).expect(400);
    });
    it('từ chối bị ghi vào nhật ký bảo mật', async () => {
      const staff = await createStaff(b, orgId, admin, 'STAFF');
      await post('/api/employees', { email: `${uniq('d')}@test.local`, fullName: 'Nguyen Xy', roleId: (await role('STAFF')).id }, staff.token).expect(403);
      let n = 0; for (let i = 0; i < 20 && !n; i++) { n = await b.prisma.auditLog.count({ where: { organizationId: orgId, actorId: staff.id, action: 'security.permission_denied' } }); if (!n) await new Promise((r) => setTimeout(r, 100)); }
      expect(n).toBe(1);
      await post('/api/employees', { email: `${uniq('d')}@test.local`, fullName: 'Nguyen Xy', roleId: (await role('STAFF')).id }, staff.token).expect(403);
      await new Promise((r) => setTimeout(r, 300));
      expect(await b.prisma.auditLog.count({ where: { organizationId: orgId, actorId: staff.id, action: 'security.permission_denied' } })).toBe(1); // chống làm đầy nhật ký
    });
  });

  describe('Danh sách, lọc, sắp xếp, xuất', () => {
    it('lọc theo phòng ban, sắp xếp theo vai trò / đăng nhập gần nhất; có số việc đang mở và tên phòng ban', async () => {
      const dep = (await post('/api/departments', { name: uniq('Phòng KT ') }).expect(201)).body;
      const a = await createStaff(b, orgId, admin, 'STAFF'); const c = await createStaff(b, orgId, admin, 'REVIEWER');
      await b.http().put(`/api/employees/${a.id}`).set(auth(admin)).send({ departmentId: dep.id }).expect(200);
      const r = (await get(`/api/employees?departmentId=${dep.id}`).expect(200)).body;
      expect(r.total).toBe(1); expect(r.items[0].id).toBe(a.id); expect(r.items[0].departmentName).toBe(dep.name); expect(r.items[0].openTasks).toBe(0);
      for (const sort of ['role', 'lastLoginAt', 'status', 'position', 'department', 'email']) { await get(`/api/employees?sort=${sort}&order=desc`).expect(200); }
      const asc = (await get('/api/employees?sort=role&order=asc&pageSize=100').expect(200)).body.items.map((x: any) => x.role.name);
      const desc = (await get('/api/employees?sort=role&order=desc&pageSize=100').expect(200)).body.items.map((x: any) => x.role.name);
      expect(asc.length).toBeGreaterThan(2); expect(asc[0]).not.toBe(desc[0]); expect(asc[0]).toBe(desc[desc.length - 1]); // sắp xếp theo vai trò có tác dụng thật
      expect(c.id).toBeTruthy();
    });
    it('xuất Excel/CSV theo bộ lọc, cần quyền employee:export, có ghi nhật ký', async () => {
      const mgr = await createStaff(b, orgId, admin, 'MANAGER');
      await get('/api/employees/export', mgr.token).expect(403);
      const x = await get('/api/employees/export?status=ACTIVE').buffer().parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); }).expect(200);
      expect(x.headers['content-type']).toContain('spreadsheetml'); expect((x.body as Buffer).slice(0, 2).toString()).toBe('PK');
      const csv = (await get('/api/employees/export?format=csv&q=Super').expect(200)).text;
      expect(csv).toContain('Họ tên'); expect(csv).toContain('Super Admin'); expect(csv.split('\n').length).toBeLessThan(5);
      expect(await b.prisma.auditLog.count({ where: { organizationId: orgId, action: 'employee.export' } })).toBeGreaterThanOrEqual(2);
    });
  });

  describe('Hồ sơ nhân viên (workspace), phiên đăng nhập', () => {
    let nv: any; let co: any; let other: any; let taskId: string;
    beforeAll(async () => {
      nv = await createStaff(b, orgId, admin, 'STAFF', 'Lê Hồ Sơ');
      co = await createCompany(b, admin, { name: 'DN Hồ Sơ', members: [{ userId: nv.id, memberRole: 'PRIMARY' }] }); other = await createCompany(b, admin, { name: 'DN Khác' });
      await post('/api/companies/bulk', { ids: [other.id], action: 'assign', params: { userId: nv.id, memberRole: 'ASSISTANT' } });
      const tt = await taskType(b, orgId); const per = await ensurePeriod(b, admin, 'MONTH', 2026, 9);
      const t = await post('/api/tasks', { title: 'Việc hồ sơ', companyId: co.id, periodId: per.id, taskTypeId: tt.id, deadline: addDays(today, 5), assigneeId: nv.id }).expect(201); taskId = t.body.id;
      await b.prisma.$executeRawUnsafe(`UPDATE tasks SET deadline=$1::date, "assignedDate"=$2::date WHERE id=$3::uuid`, addDays(today, -2), addDays(today, -10), taskId);
    });
    it('trả hồ sơ đầy đủ cho người có quyền (DN, việc, quá hạn, phiên, nhật ký)', async () => {
      const w = (await get(`/api/employees/${nv.id}/workspace`).expect(200)).body;
      expect(w.fullName).toBe('Lê Hồ Sơ'); expect(w.role.key).toBe('STAFF'); expect(w.role.permissionCount).toBeGreaterThan(5);
      expect(w.companies.map((c: any) => c.name).sort()).toEqual(['DN Hồ Sơ', 'DN Khác']);
      expect(w.tasks.open).toBe(1); expect(w.tasks.overdue).toBe(1); expect(w.tasks.upcoming[0].title).toBe('Việc hồ sơ');
      expect(w.security.activeSessions).toBeGreaterThanOrEqual(1); expect(Array.isArray(w.activity)).toBe(true);
      expect(JSON.stringify(w)).not.toMatch(/passwordHash|tokenHash/);
    });
    it('người chỉ có phạm vi TEAM không thấy DN ngoài phạm vi, không thấy phiên/nhật ký', async () => {
      const mgr = await createStaff(b, orgId, admin, 'MANAGER');
      const w = (await get(`/api/employees/${nv.id}/workspace`, mgr.token).expect(200)).body;
      expect(w.companies).toEqual([]); expect(w.tasks.open).toBe(0); expect(w.security).toBeUndefined(); expect(w.activity).toBeUndefined(); expect(w.permissionKeys).toBeUndefined();
      await get(`/api/employees/${nv.id}/sessions`, mgr.token).expect(403);
    });
    it('cô lập tổ chức: org khác không xem / thao tác được', async () => {
      const o2 = await createOrg(b); const t2 = await login(b, o2.adminEmail);
      await get(`/api/employees/${nv.id}/workspace`, t2).expect(404);
      await post(`/api/employees/${nv.id}/logout-all`, {}, t2).expect(404);
      const r = (await post('/api/employees/bulk', { action: 'lock', ids: [nv.id], dryRun: true }, t2).expect(201)).body;
      expect(r.matched).toBe(0); expect(r.skipped[0].reason).toMatch(/Không tìm thấy/);
    });
    it('buộc đăng xuất: thu hồi một phiên và mọi phiên, hiệu lực ngay', async () => {
      const s = await createStaff(b, orgId, admin, 'STAFF');
      const second = await login(b, s.email);
      await get('/api/auth/me', s.token).expect(200); await get('/api/auth/me', second).expect(200);
      const list = (await get(`/api/employees/${s.id}/sessions`).expect(200)).body; expect(list.length).toBe(2);
      const sid = (await b.prisma.session.findMany({ where: { userId: s.id }, orderBy: { createdAt: 'asc' } }))[0].id;
      expect((await b.http().delete(`/api/employees/${s.id}/sessions/${sid}`).set(auth(admin)).expect(200)).body.revoked).toBe(1);
      await get('/api/auth/me', s.token).expect(401); await get('/api/auth/me', second).expect(200);
      expect((await post(`/api/employees/${s.id}/logout-all`, {}).expect(201)).body.revoked).toBe(1);
      await get('/api/auth/me', second).expect(401);
      expect(await b.prisma.auditLog.count({ where: { organizationId: orgId, action: 'employee.force_logout', entityId: s.id } })).toBe(2);
    });
  });

  describe('Thao tác hàng loạt', () => {
    it('xem trước (dryRun) không ghi gì; thật thì ghi + nhật ký; có lý do bỏ qua', async () => {
      const a = await createStaff(b, orgId, admin, 'STAFF'); const c = await createStaff(b, orgId, admin, 'STAFF');
      const dry = (await post('/api/employees/bulk', { action: 'lock', ids: [a.id, c.id, adminId], dryRun: true }).expect(201)).body;
      expect(dry.dryRun).toBe(true); expect(dry.matched).toBe(2); expect(dry.affected).toBe(0); expect(dry.skipped.find((x: any) => x.id === adminId).reason).toMatch(/tự khóa/);
      expect((await b.prisma.user.findUniqueOrThrow({ where: { id: a.id } })).status).toBe('ACTIVE');
      const real = (await post('/api/employees/bulk', { action: 'lock', ids: [a.id, c.id, adminId] }).expect(201)).body;
      expect(real.affected).toBe(2); expect((await b.prisma.user.findUniqueOrThrow({ where: { id: a.id } })).status).toBe('LOCKED');
      await get('/api/auth/me', a.token).expect(401); // phiên bị thu hồi
      expect(await b.prisma.auditLog.count({ where: { organizationId: orgId, action: 'employee.bulk_lock' } })).toBe(2);
      const again = (await post('/api/employees/bulk', { action: 'lock', ids: [a.id], dryRun: true }).expect(201)).body; expect(again.matched).toBe(0); expect(again.skipped[0].reason).toMatch(/Đã bị khóa/);
      expect((await post('/api/employees/bulk', { action: 'unlock', ids: [a.id, c.id] }).expect(201)).body.affected).toBe(2);
    });
    it('đổi vai trò / phòng ban / team hàng loạt; chọn theo bộ lọc; không vượt quyền', async () => {
      const x = await createStaff(b, orgId, admin, 'STAFF', uniq('Bulk')); const y = await createStaff(b, orgId, admin, 'STAFF', uniq('Bulk'));
      const reviewer = await role('REVIEWER'); const adminRole = await role('ADMIN');
      const r1 = (await post('/api/employees/bulk', { action: 'setRole', ids: [x.id, y.id, adminId], roleId: reviewer.id }).expect(201)).body;
      expect(r1.affected).toBe(2); expect(r1.skipped.find((s: any) => s.id === adminId)).toBeTruthy();
      expect((await b.prisma.user.findUniqueOrThrow({ where: { id: x.id } })).roleId).toBe(reviewer.id);
      const hr = await hrUser();
      await post('/api/employees/bulk', { action: 'setRole', ids: [x.id], roleId: adminRole.id }, hr.token).expect(403);
      const team = (await post('/api/teams', { name: uniq('Team ') }).expect(201)).body;
      const add = (await post('/api/employees/bulk', { action: 'addToTeam', teamId: team.id, ids: [x.id, y.id] }).expect(201)).body; expect(add.affected).toBe(2);
      const again = (await post('/api/employees/bulk', { action: 'addToTeam', teamId: team.id, ids: [x.id], dryRun: true }).expect(201)).body; expect(again.skipped[0].reason).toMatch(/Đã là thành viên/);
      const byFilter = (await post('/api/employees/bulk', { action: 'removeFromTeam', teamId: team.id, allMatching: true, filter: { teamId: team.id } }).expect(201)).body; expect(byFilter.affected).toBe(2);
      const dep = (await post('/api/departments', { name: uniq('PB ') }).expect(201)).body;
      expect((await post('/api/employees/bulk', { action: 'setDepartment', ids: [x.id, y.id], departmentId: dep.id }).expect(201)).body.affected).toBe(2);
      expect((await get(`/api/employees?departmentId=${dep.id}`).expect(200)).body.total).toBe(2);
      expect((await post('/api/employees/bulk', { action: 'setDepartment', ids: [x.id], departmentId: null }).expect(201)).body.affected).toBe(1);
      await post('/api/employees/bulk', { action: 'lock', ids: [] }).expect(400);
      await post('/api/employees/bulk', { action: 'nuke', ids: [x.id] }).expect(400);
    });
    it('không có quyền thì không chạy hàng loạt', async () => {
      const mgr = await createStaff(b, orgId, admin, 'MANAGER'); const x = await createStaff(b, orgId, admin, 'STAFF');
      await post('/api/employees/bulk', { action: 'lock', ids: [x.id] }, mgr.token).expect(403);
      await post('/api/employees/bulk', { action: 'setRole', ids: [x.id], roleId: (await role('REVIEWER')).id }, mgr.token).expect(403);
    });
  });

  describe('Nghỉ việc, vai trò, team', () => {
    it('xóa kèm bàn giao: việc + DN chuyển người nhận, trưởng phòng được gỡ, phiên thu hồi', async () => {
      const leaver = await createStaff(b, orgId, admin, 'STAFF'); const heir = await createStaff(b, orgId, admin, 'STAFF');
      const co = await createCompany(b, admin, { name: 'DN Bàn Giao', members: [{ userId: leaver.id, memberRole: 'PRIMARY' }] });
      const tt = await taskType(b, orgId); const per = await ensurePeriod(b, admin, 'MONTH', 2026, 7);
      const t = (await post('/api/tasks', { title: 'Việc bàn giao', companyId: co.id, periodId: per.id, taskTypeId: tt.id, deadline: addDays(today, 9), assigneeId: leaver.id }).expect(201)).body;
      const dep = (await post('/api/departments', { name: uniq('PB '), headUserId: leaver.id }).expect(201)).body;
      await b.http().delete(`/api/employees/${leaver.id}`).set(auth(admin)).expect(409); // còn việc
      await b.http().delete(`/api/employees/${leaver.id}?transferTo=${leaver.id}`).set(auth(admin)).expect(400); // chuyển cho chính mình
      await b.http().delete(`/api/employees/${leaver.id}?transferTo=${heir.id}`).set(auth(admin)).expect(200);
      expect((await b.prisma.task.findUniqueOrThrow({ where: { id: t.id } })).assigneeId).toBe(heir.id);
      expect(await b.prisma.companyMember.count({ where: { companyId: co.id, userId: heir.id } })).toBe(1);
      expect((await b.prisma.department.findUniqueOrThrow({ where: { id: dep.id } })).headUserId).toBeNull();
      await get('/api/auth/me', leaver.token).expect(401);
      await get(`/api/employees/${leaver.id}/workspace`).expect(404);
    });
    it('nhân bản vai trò: sao chép quyền + phạm vi; trùng mã bị từ chối; vai trò mới sửa được', async () => {
      const staffRole = await role('STAFF');
      const key = `S${uniq('C').toUpperCase().replace(/[^A-Z0-9]/g, '')}`.slice(0, 20);
      const c = (await post(`/api/roles/${staffRole.id}/clone`, { key, name: 'Nhân viên (bản sao)' }).expect(201)).body;
      const roles = (await get('/api/roles').expect(200)).body;
      const src = roles.find((r: any) => r.id === staffRole.id); const cp = roles.find((r: any) => r.id === c.id);
      expect(cp.permissionKeys).toEqual(src.permissionKeys); expect(cp.dataScope).toBe(src.dataScope); expect(cp.isSystem).toBe(false);
      await post(`/api/roles/${staffRole.id}/clone`, { key, name: 'Trùng' }).expect(400);
      await b.http().delete(`/api/roles/${c.id}`).set(auth(admin)).expect(200);
    });
    it('team trùng tên bị từ chối (không phân biệt hoa thường)', async () => {
      const n = uniq('Team'); await post('/api/teams', { name: n }).expect(201);
      await post('/api/teams', { name: n.toUpperCase() }).expect(409);
      const other = (await post('/api/teams', { name: uniq('Team') }).expect(201)).body;
      await b.http().put(`/api/teams/${other.id}`).set(auth(admin)).send({ name: n }).expect(409);
    });
  });
});
