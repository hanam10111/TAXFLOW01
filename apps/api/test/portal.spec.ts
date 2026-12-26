import { auth, bootApp, Boot, createCompany, createOrg, createStaff, ensurePeriod, login, PASSWORD, taskType, uniq } from './helpers';

const PDF = (s: string) => Buffer.from(`%PDF-1.4\n${s}\n%%EOF`);
const NEW_PASS = 'Khachhang12345';

describe('Cổng khách hàng', () => {
  let b: Boot; let org: string; let admin: string; let staff: { id: string; token: string };
  let coA: any; let coB: any;
  let clientA: { id: string; email: string; token: string; cookie: string }; let clientB: typeof clientA;

  async function invite(companyId: string, token = admin) {
    const email = `${uniq('kh')}@khach.local`;
    const r = await b.http().post(`/api/companies/${companyId}/portal-users`).set(auth(token)).send({ email, fullName: 'Người Liên Hệ' }).expect(201);
    const inviteToken = new URL(r.body.link).searchParams.get('token')!;
    return { id: r.body.id as string, email, inviteToken, link: r.body.link as string };
  }
  async function portalLogin(email: string, password = NEW_PASS) {
    const r = await b.http().post('/api/portal/auth/login').send({ email, password }).expect(200);
    return { token: r.body.accessToken as string, cookie: String(r.headers['set-cookie'][0]).split(';')[0] };
  }
  async function activate(companyId: string) {
    const i = await invite(companyId);
    await b.http().post('/api/auth/accept-invite').send({ token: i.inviteToken, password: NEW_PASS }).expect(200);
    return { id: i.id, email: i.email, ...(await portalLogin(i.email)) };
  }

  beforeAll(async () => {
    b = await bootApp();
    const o = await createOrg(b); org = o.org.id;
    admin = await login(b, o.adminEmail);
    coA = await createCompany(b, admin); coB = await createCompany(b, admin);
    staff = await createStaff(b, org, admin, 'STAFF');
    await b.http().put(`/api/companies/${coA.id}/members`).set(auth(admin)).send({ members: [{ userId: staff.id, memberRole: 'PRIMARY' }] }).expect(200);
    clientA = await activate(coA.id); clientB = await activate(coB.id);
  }, 120_000);
  afterAll(async () => { await b.app.close(); });

  it('lời mời tạo đúng loại tài khoản và gửi email vào cổng khách', async () => {
    const i = await invite(coA.id);
    expect(i.link).toContain('/portal/accept?token=');
    const u = await b.prisma.user.findUniqueOrThrow({ where: { id: i.id }, include: { role: { include: { permissions: true } } } });
    expect(u).toMatchObject({ userType: 'CLIENT', clientCompanyId: coA.id, status: 'INVITED' });
    expect(u.role.key).toBe('CLIENT_PORTAL'); expect(u.role.permissions).toHaveLength(0);
    expect(await b.prisma.emailOutbox.count({ where: { toEmail: i.email } })).toBe(1);
    await b.http().post('/api/portal/auth/login').send({ email: i.email, password: NEW_PASS }).expect(401);
    const me = await b.http().get('/api/portal/me').set(auth(clientA.token)).expect(404);
    expect(me.body).toBeDefined();
  });

  it('tài khoản khách và nhân viên không dùng lẫn được nhau', async () => {
    const me = await b.http().get('/api/portal/auth/me').set(auth(clientA.token)).expect(200);
    expect(me.body.company.id).toBe(coA.id);
    for (const path of ['/api/auth/me', '/api/companies', '/api/documents', '/api/tasks', '/api/client-requests', '/api/employees', '/api/notifications']) await b.http().get(path).set(auth(clientA.token)).expect(401);
    for (const path of ['/api/portal/auth/me', '/api/portal/overview', '/api/portal/documents']) await b.http().get(path).set(auth(admin)).expect(401);
    const r = await b.http().post('/api/auth/login').send({ email: clientA.email, password: NEW_PASS }).expect(403);
    expect(r.body.code).toBe('PORTAL_ACCOUNT');
    // cookie làm mới phiên không đổi chéo được
    await b.http().post('/api/auth/refresh').set('Cookie', clientA.cookie.replace(/^prt=/, 'rt=')).expect(401);
    const staffLogin = await b.http().post('/api/auth/login').send({ email: (await b.prisma.user.findUniqueOrThrow({ where: { id: staff.id } })).email, password: PASSWORD }).expect(200);
    const rt = String(staffLogin.headers['set-cookie'][0]).split(';')[0];
    await b.http().post('/api/portal/auth/refresh').set('Cookie', rt.replace(/^rt=/, 'prt=')).expect(401);
    // phiên khách làm mới được, token cũ của họ hết hiệu lực
    const fresh = await b.http().post('/api/portal/auth/refresh').set('Cookie', clientA.cookie).expect(200);
    await b.http().get('/api/portal/auth/me').set(auth(clientA.token)).expect(401);
    clientA.token = fresh.body.accessToken; clientA.cookie = String(fresh.headers['set-cookie'][0]).split(';')[0];
    await b.http().get('/api/portal/auth/me').set(auth(clientA.token)).expect(200);
  });

  it('tài khoản khách không lẫn vào danh sách nhân viên, vai trò, giao việc', async () => {
    const emps = await b.http().get('/api/employees?pageSize=200').set(auth(admin)).expect(200);
    expect(JSON.stringify(emps.body)).not.toContain(clientA.email);
    const roles = await b.http().get('/api/roles').set(auth(admin)).expect(200);
    expect(roles.body.map((r: any) => r.key)).not.toContain('CLIENT_PORTAL');
    const role = await b.prisma.role.findFirstOrThrow({ where: { organizationId: org, key: 'CLIENT_PORTAL' } });
    await b.http().post('/api/employees').set(auth(admin)).send({ email: `${uniq('x')}@test.local`, fullName: 'Thử', roleId: role.id }).expect(400);
    await b.http().put(`/api/roles/${role.id}`).set(auth(admin)).send({ name: 'Thử đổi', dataScope: 'ALL', permissionKeys: ['company:view'] }).expect(404);
    await b.http().get(`/api/employees/${clientA.id}`).set(auth(admin)).expect(404);
    await b.http().post(`/api/employees/${clientA.id}/reset-password`).set(auth(admin)).expect(404);
    const tt = await taskType(b, org); const p = await ensurePeriod(b, admin, 'MONTH', 2026, 11);
    await b.http().post('/api/tasks').set(auth(admin)).send({ companyId: coA.id, taskTypeId: tt.id, periodId: p.id, deadline: '2026-12-20', assigneeId: clientA.id }).expect(400);
  });

  it('khách gửi yêu cầu, nhân viên trả lời, khách phản hồi', async () => {
    const c = await b.http().post('/api/portal/requests').set(auth(clientA.token)).send({ title: 'Xin xác nhận số thuế', content: 'Tháng 11' }).expect(201);
    expect(await b.prisma.notification.count({ where: { userId: staff.id, title: { contains: 'gửi yêu cầu mới' } } })).toBe(1);
    const thread = await b.http().get(`/api/client-requests/${c.body.id}`).set(auth(staff.token)).expect(200);
    expect(thread.body).toMatchObject({ code: c.body.code, portalUsers: expect.any(Number) });
    await b.http().post(`/api/client-requests/${c.body.id}/messages`).set(auth(admin)).send({ body: 'Vui lòng gửi thêm bảng lương', waitClient: true }).expect(201);
    let d = await b.http().get(`/api/portal/requests/${c.body.id}`).set(auth(clientA.token)).expect(200);
    expect(d.body.status).toBe('WAITING_CLIENT');
    expect(d.body.messages.map((m: any) => m.body)).toEqual(['Vui lòng gửi thêm bảng lương']);
    await b.http().post(`/api/portal/requests/${c.body.id}/messages`).set(auth(clientA.token)).send({ body: 'Đã gửi' }).expect(201);
    d = await b.http().get(`/api/portal/requests/${c.body.id}`).set(auth(clientA.token)).expect(200);
    expect(d.body.status).toBe('IN_PROGRESS'); expect(d.body.messages).toHaveLength(2);
    await new Promise((r) => setTimeout(r, 300));
    expect(await b.prisma.emailOutbox.count({ where: { toEmail: clientA.email, subject: { contains: c.body.code } } })).toBe(1);
    expect(await b.prisma.emailOutbox.count({ where: { toEmail: clientB.email, subject: { contains: c.body.code } } })).toBe(0);
    // doanh nghiệp khác không thấy, không trả lời, không gửi file vào được
    await b.http().get(`/api/portal/requests/${c.body.id}`).set(auth(clientB.token)).expect(404);
    await b.http().post(`/api/portal/requests/${c.body.id}/messages`).set(auth(clientB.token)).send({ body: 'x' }).expect(404);
    await b.http().post('/api/portal/documents').set(auth(clientB.token)).field('requestId', c.body.id).attach('files', PDF('b'), 'b.pdf').expect(404);
    const listB = await b.http().get('/api/portal/requests').set(auth(clientB.token)).expect(200);
    expect(listB.body.total).toBe(0);
    // yêu cầu đã đóng thì không trả lời thêm
    await b.http().put(`/api/client-requests/${c.body.id}/status`).set(auth(admin)).send({ status: 'DONE' }).expect(200);
    await b.http().post(`/api/portal/requests/${c.body.id}/messages`).set(auth(clientA.token)).send({ body: 'thêm' }).expect(409);
  });

  it('tài liệu: khách gửi → chờ xác nhận; chỉ thấy tài liệu của mình và tài liệu được chia sẻ', async () => {
    const up = await b.http().post('/api/portal/documents').set(auth(clientA.token)).attach('files', PDF('bang ke'), 'Bảng kê mua vào.pdf').attach('files', Buffer.from('MZ\x90\x00'), 'virus.pdf').expect(201);
    expect(up.body).toMatchObject({ added: 1, failed: 1 });
    const id = up.body.results[0].id;
    const doc = await b.prisma.document.findUniqueOrThrow({ where: { id } });
    expect(doc).toMatchObject({ companyId: coA.id, status: 'NEEDS_CONFIRMATION', uploaderId: clientA.id, name: 'Bảng kê mua vào.pdf' });
    const again = await b.http().post('/api/portal/documents').set(auth(clientA.token)).attach('files', PDF('bang ke'), 'Bảng kê mua vào.pdf').expect(201);
    expect(again.body.added).toBe(0);

    // tài liệu nội bộ của đơn vị kế toán không lộ ra khách
    const internal = await b.http().post('/api/documents/upload').set(auth(admin)).field('companyId', coA.id).attach('files', PDF('noi bo'), 'Ghi chú nội bộ.pdf').expect(201);
    const internalId = internal.body.results[0].documentId;
    expect((await b.prisma.document.findUniqueOrThrow({ where: { id: internalId } })).name).toBe('Ghi chú nội bộ.pdf');
    let list = await b.http().get('/api/portal/documents').set(auth(clientA.token)).expect(200);
    expect(list.body.items.map((x: any) => x.id)).toEqual([id]);
    expect(list.body.items[0]).toMatchObject({ state: 'RECEIVED', fromClient: true });
    await b.http().get(`/api/portal/documents/${internalId}/download`).set(auth(clientA.token)).expect(404);
    await b.http().get(`/api/portal/documents/${id}/download`).set(auth(clientB.token)).expect(404);
    await b.http().get(`/api/portal/documents/${id}/download`).set(auth(clientA.token)).expect(200);

    const staffList = await b.http().get(`/api/documents?companyId=${coA.id}`).set(auth(admin)).expect(200);
    expect(staffList.body.items.find((x: any) => x.id === id)).toMatchObject({ fromClient: true, sharedWithClient: false });

    const cat = await b.prisma.documentCategory.findFirstOrThrow({ where: { organizationId: org, requiresPeriod: false } });
    // chưa xác nhận thì không chia sẻ được
    await b.http().put(`/api/documents/${internalId}/share`).set(auth(admin)).send({ shared: true }).expect(409);
    await b.http().post(`/api/documents/${internalId}/confirm`).set(auth(admin)).send({ companyId: coA.id, categoryId: cat.id }).expect((r) => { if (r.status > 201) throw new Error(JSON.stringify(r.body)); });
    await b.http().put(`/api/documents/${internalId}/share`).set(auth(admin)).send({ shared: true }).expect(200);
    list = await b.http().get('/api/portal/documents').set(auth(clientA.token)).expect(200);
    const shared = list.body.items.find((x: any) => x.id === internalId);
    expect(shared).toMatchObject({ state: 'SHARED', uploadedBy: null });
    await b.http().get(`/api/portal/documents/${internalId}/download`).set(auth(clientA.token)).expect(200);
    await b.http().get(`/api/portal/documents/${internalId}/download`).set(auth(clientB.token)).expect(404);
    await b.http().put(`/api/documents/${internalId}/share`).set(auth(admin)).send({ shared: false }).expect(200);
    await b.http().get(`/api/portal/documents/${internalId}/download`).set(auth(clientA.token)).expect(404);

    // phiên bản nhân viên thêm vào tài liệu của khách là nội bộ
    await b.http().post(`/api/documents/${id}/confirm`).set(auth(admin)).send({ companyId: coA.id, categoryId: cat.id }).expect((r) => { if (r.status > 201) throw new Error(JSON.stringify(r.body)); });
    await b.http().post(`/api/documents/${id}/versions`).set(auth(admin)).attach('file', PDF('ban co ghi chu noi bo'), 'ghi-chu.pdf').expect(201);
    const dl = await b.http().get(`/api/portal/documents/${id}/download`).set(auth(clientA.token)).buffer(true).parse((res, cb) => { const chunks: Buffer[] = []; res.on('data', (x: Buffer) => chunks.push(x)); res.on('end', () => cb(null, Buffer.concat(chunks))); }).expect(200);
    expect(String(dl.body)).toContain('bang ke'); expect(String(dl.body)).not.toContain('ghi chu noi bo');
  });

  it('tài liệu bị từ chối hiện cho khách là cần gửi lại và không tải được', async () => {
    const up = await b.http().post('/api/portal/documents').set(auth(clientA.token)).attach('files', PDF('mo'), 'anh-mo.pdf').expect(201);
    const id = up.body.results[0].id;
    await b.http().post(`/api/documents/${id}/reject`).set(auth(admin)).expect((r) => { if (r.status > 201) throw new Error(JSON.stringify(r.body)); });
    const list = await b.http().get('/api/portal/documents').set(auth(clientA.token)).expect(200);
    expect(list.body.items.find((x: any) => x.id === id).state).toBe('REJECTED');
    await b.http().get(`/api/portal/documents/${id}/download`).set(auth(clientA.token)).expect(404);
    const ov = await b.http().get('/api/portal/overview').set(auth(clientA.token)).expect(200);
    expect(ov.body.rejectedDocuments).toBe(1);
  });

  it('tiến độ chỉ gồm công việc của doanh nghiệp mình, trạng thái đã đơn giản hóa', async () => {
    const tt = await taskType(b, org, 'GTGT_THANG'); const p = await ensurePeriod(b, admin, 'MONTH', 2027, 1);
    const t = await b.http().post('/api/tasks').set(auth(admin)).send({ companyId: coA.id, taskTypeId: tt.id, periodId: p.id, deadline: '2027-02-20', assigneeId: staff.id }).expect(201);
    const a = await b.http().get('/api/portal/progress').set(auth(clientA.token)).expect(200);
    const item = a.body.items.find((x: any) => x.id === t.body.id);
    expect(item.status).toBe('PENDING');
    expect(Object.keys(item).sort()).toEqual(['deadline', 'id', 'period', 'status', 'title']);
    const other = await b.http().get('/api/portal/progress').set(auth(clientB.token)).expect(200);
    expect(other.body.items.map((x: any) => x.id)).not.toContain(t.body.id);
  });

  it('phân quyền quản lý tài khoản khách', async () => {
    await b.http().get(`/api/companies/${coA.id}/portal-users`).set(auth(staff.token)).expect(403);
    await b.http().post(`/api/companies/${coA.id}/portal-users`).set(auth(staff.token)).send({ email: `${uniq('k')}@khach.local`, fullName: 'Khách' }).expect(403);
    const other = await createOrg(b); const otherAdmin = await login(b, other.adminEmail);
    await b.http().get(`/api/companies/${coA.id}/portal-users`).set(auth(otherAdmin)).expect(404);
    await b.http().delete(`/api/companies/${coB.id}/portal-users/${clientA.id}`).set(auth(admin)).expect(404);
    // email nhân viên không dùng làm tài khoản khách
    const su = await b.prisma.user.findUniqueOrThrow({ where: { id: staff.id } });
    await b.http().post(`/api/companies/${coA.id}/portal-users`).set(auth(admin)).send({ email: su.email, fullName: 'Khách' }).expect(409);
  });

  it('khóa và gỡ tài khoản có hiệu lực ngay', async () => {
    await b.http().put(`/api/companies/${coB.id}/portal-users/${clientB.id}/lock`).set(auth(admin)).send({ locked: true }).expect(200);
    await b.http().get('/api/portal/overview').set(auth(clientB.token)).expect(401);
    await b.http().post('/api/portal/auth/refresh').set('Cookie', clientB.cookie).expect(401);
    await b.http().post('/api/portal/auth/login').send({ email: clientB.email, password: NEW_PASS }).expect(403);
    await b.http().put(`/api/companies/${coB.id}/portal-users/${clientB.id}/lock`).set(auth(admin)).send({ locked: false }).expect(200);
    const again = await portalLogin(clientB.email);
    await b.http().delete(`/api/companies/${coB.id}/portal-users/${clientB.id}`).set(auth(admin)).expect(200);
    await b.http().get('/api/portal/overview').set(auth(again.token)).expect(401);
    await b.http().post('/api/portal/auth/login').send({ email: clientB.email, password: NEW_PASS }).expect(401);
    const list = await b.http().get(`/api/companies/${coB.id}/portal-users`).set(auth(admin)).expect(200);
    expect(list.body).toHaveLength(0);
  });
});
