import { auth, bootApp, Boot, createCompany, createOrg, createStaff, ensurePeriod, login, taskType, uniq } from './helpers';
import { addDays, todayIn } from '@taxflow/shared';

describe('Settings, views, search, audit, trash, client requests', () => {
  let b: Boot; let orgId: string; let admin: string; let nv: { id: string; token: string }; let nv2: { id: string; token: string };
  const today = todayIn('Asia/Ho_Chi_Minh');
  beforeAll(async () => {
    b = await bootApp();
    const o = await createOrg(b); orgId = o.org.id; admin = await login(b, o.adminEmail);
    nv = await createStaff(b, orgId, admin, 'STAFF'); nv2 = await createStaff(b, orgId, admin, 'STAFF');
  });
  afterAll(async () => { await b.app.close(); });

  it('settings: validate, chặn file nguy hiểm, audit, cần quyền', async () => {
    await b.http().get('/api/settings').set(auth(nv.token)).expect(403);
    expect((await b.http().get('/api/settings/public').set(auth(nv.token)).expect(200)).body.timezone).toBeTruthy();
    await b.http().put('/api/settings/upload').set(auth(admin)).send({ value: { allowedExtensions: ['pdf', 'exe'] } }).expect(400);
    await b.http().put('/api/settings/upload').set(auth(admin)).send({ value: { maxFileMb: 9999 } }).expect(400);
    await b.http().put('/api/settings/risk').set(auth(admin)).send({ value: { thresholds: { medium: 60, high: 50, critical: 75 } } }).expect(400);
    await b.http().put('/api/settings/general').set(auth(admin)).send({ value: { timezone: 'Mars/Base' } }).expect(400);
    await b.http().put('/api/settings/alerts').set(auth(admin)).send({ value: { hack: 1 } }).expect(400);
    await b.http().put('/api/settings/nope').set(auth(admin)).send({ value: {} }).expect(404);
    const ok = await b.http().put('/api/settings/alerts').set(auth(admin)).send({ value: { days: [10, 5, 1, 0] } }).expect(200);
    expect(ok.body.days).toEqual([10, 5, 1, 0]);
    expect(await b.prisma.auditLog.count({ where: { organizationId: orgId, action: 'settings.update' } })).toBe(1);
  });

  it('saved views: riêng từng user, trùng tên bị chặn, chỉ một mặc định', async () => {
    const body = { module: 'tasks', name: 'ABC Q3 GTGT chưa xong', filters: { q: 'ABC', periodId: 'x', status: 'open' }, isDefault: true };
    const v = (await b.http().post('/api/views').set(auth(nv.token)).send(body).expect(201)).body;
    await b.http().post('/api/views').set(auth(nv.token)).send(body).expect(409);
    await b.http().post('/api/views').set(auth(nv.token)).send({ ...body, name: 'Khác', isDefault: true }).expect(201);
    expect((await b.http().get('/api/views?module=tasks').set(auth(nv.token)).expect(200)).body.filter((x: any) => x.isDefault).length).toBe(1);
    expect((await b.http().get('/api/views').set(auth(nv2.token)).expect(200)).body).toEqual([]);
    await b.http().delete(`/api/views/${v.id}`).set(auth(nv2.token)).expect(404);
    await b.http().delete(`/api/views/${v.id}`).set(auth(nv.token)).expect(200);
  });

  it('global search theo quyền dữ liệu, không phân biệt dấu', async () => {
    const name = `Công ty Đại Phát ${uniq('')}`;
    const mine = await createCompany(b, admin, { name, members: [{ userId: nv.id, memberRole: 'PRIMARY' }] });
    const hidden = await createCompany(b, admin, { name: `Công ty Đại Lộc ${uniq('')}` });
    const adm = (await b.http().get('/api/search?q=dai%20phat').set(auth(admin)).expect(200)).body;
    expect(adm.companies.map((c: any) => c.id)).toContain(mine.id);
    const st = (await b.http().get('/api/search?q=công ty đại').set(auth(nv.token)).expect(200)).body;
    expect(st.companies.map((c: any) => c.id)).toEqual([mine.id]);
    expect(st.companies.some((c: any) => c.id === hidden.id)).toBe(false);
    expect((await b.http().get('/api/search?q=a').set(auth(admin)).expect(200)).body.companies).toEqual([]);
    const o2 = await createOrg(b); const a2 = await login(b, o2.adminEmail);
    expect((await b.http().get('/api/search?q=dai%20phat').set(auth(a2)).expect(200)).body.companies).toEqual([]);
  });

  it('audit viewer: lọc, xuất file, nhân viên không có quyền', async () => {
    await b.http().get('/api/audit-logs').set(auth(nv.token)).expect(403);
    const r = (await b.http().get('/api/audit-logs?action=company.&pageSize=5').set(auth(admin)).expect(200)).body;
    expect(r.items.length).toBeGreaterThan(0); expect(r.items.every((x: any) => x.action.startsWith('company.'))).toBe(true);
    const x = await b.http().get('/api/audit-logs?format=csv').set(auth(admin)).expect(200);
    expect(x.headers['content-type']).toContain('csv');
  });

  it('thùng rác: xóa → khôi phục → xóa vĩnh viễn, bảo vệ MST trùng, cần quyền', async () => {
    const tt = await taskType(b, orgId); const per = await ensurePeriod(b, admin, 'MONTH', 2026, 9);
    const c = await createCompany(b, admin);
    const t = (await b.http().post('/api/tasks').set(auth(admin)).send({ title: 'Việc trong rác', companyId: c.id, periodId: per.id, taskTypeId: tt.id, deadline: addDays(today, 9) }).expect(201)).body;
    await b.http().delete(`/api/companies/${c.id}`).set(auth(admin)).expect(409); // còn việc mở
    await b.http().delete(`/api/tasks/${t.id}`).set(auth(admin)).expect(200);
    await b.http().delete(`/api/companies/${c.id}`).set(auth(admin)).expect(200);
    const list = (await b.http().get('/api/trash?type=company').set(auth(admin)).expect(200)).body;
    expect(list.items.map((i: any) => i.id)).toContain(c.id);
    await b.http().get('/api/trash?type=company').set(auth(nv.token)).expect(403);
    // tạo DN khác cùng MST → không thể khôi phục
    const dup = await createCompany(b, admin, { taxCode: c.taxCode });
    await b.http().post('/api/trash/restore').set(auth(admin)).send({ type: 'company', id: c.id }).expect(409);
    await b.http().delete(`/api/companies/${dup.id}`).set(auth(admin)).expect(200);
    await b.http().post('/api/trash/restore').set(auth(admin)).send({ type: 'company', id: c.id }).expect(201);
    expect((await b.http().get(`/api/companies/${c.id}`).set(auth(admin)).expect(200)).body.id).toBe(c.id);
    // việc bị xóa trước đó (timestamp khác) vẫn nằm trong thùng rác
    expect((await b.http().get('/api/trash?type=task').set(auth(admin)).expect(200)).body.items.map((i: any) => i.id)).toContain(t.id);
    await b.http().delete(`/api/trash/task/${t.id}`).set(auth(admin)).expect(200);
    expect(await b.prisma.task.count({ where: { id: t.id } })).toBe(0);
    await b.http().delete(`/api/trash/task/${t.id}`).set(auth(admin)).expect(404);
    await b.http().delete(`/api/trash/company/${c.id}`).set(auth(admin)).expect(404); // chưa ở thùng rác
  });

  it('yêu cầu khách hàng: mã tự tăng, phạm vi theo quyền, đổi trạng thái', async () => {
    const c = await createCompany(b, admin, { members: [{ userId: nv.id, memberRole: 'PRIMARY' }] }); const c2 = await createCompany(b, admin);
    const mk = (companyId: string) => b.http().post('/api/client-requests').set(auth(admin)).send({ companyId, requesterName: 'Chị Lan', title: 'Xin bảng cân đối', deadline: addDays(today, 3) });
    const r1 = (await mk(c.id).expect(201)).body; const r2 = (await mk(c2.id).expect(201)).body;
    expect(r1.code).toMatch(/^YC-\d{5}$/); expect(r1.code).not.toBe(r2.code);
    const seen = (await b.http().get('/api/client-requests').set(auth(nv.token)).expect(200)).body.items.map((i: any) => i.id);
    expect(seen).toContain(r1.id); expect(seen).not.toContain(r2.id);
    await b.http().put(`/api/client-requests/${r2.id}/status`).set(auth(nv.token)).send({ status: 'DONE' }).expect(404);
    await b.http().put(`/api/client-requests/${r1.id}/status`).set(auth(admin)).send({ status: 'DONE' }).expect(200);
    expect((await b.prisma.clientRequest.findUniqueOrThrow({ where: { id: r1.id } })).completedAt).not.toBeNull();
    await b.http().post('/api/client-requests').set(auth(admin)).send({ companyId: c.id, requesterName: 'x', title: 'y' }).expect(400);
  });
});
