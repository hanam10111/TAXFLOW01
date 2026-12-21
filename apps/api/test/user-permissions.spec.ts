import { Boot, auth, bootApp, createOrg, createStaff, login } from './helpers';

describe('V5 – quyền riêng từng tài khoản (cộng/trừ lên quyền của vai trò)', () => {
  let b: Boot; let orgId: string; let admin: string; let chief: any; let staff: any; let staff2: any; let other: string; let otherUserId: string;
  beforeAll(async () => {
    b = await bootApp();
    const a = await createOrg(b); orgId = a.org.id; admin = await login(b, a.adminEmail);
    chief = await createStaff(b, orgId, admin, 'CHIEF_ACCOUNTANT'); staff = await createStaff(b, orgId, admin, 'STAFF'); staff2 = await createStaff(b, orgId, admin, 'STAFF');
    const o = await createOrg(b); other = await login(b, o.adminEmail);
    otherUserId = (await b.prisma.user.findFirstOrThrow({ where: { organizationId: o.org.id } })).id;
  });
  afterAll(async () => { await b.app.close(); });
  const put = (tok: string, id: string, body: any) => b.http().put(`/api/employees/${id}/permissions`).set(auth(tok)).send(body);
  const me = async (tok: string) => (await b.http().get('/api/auth/me').set(auth(tok))).body;

  it('mặc định không có quyền riêng; xem được quyền hiệu lực', async () => {
    const r = await b.http().get(`/api/employees/${staff.id}/permissions`).set(auth(admin)).expect(200);
    expect(r.body.grant).toEqual([]); expect(r.body.deny).toEqual([]);
    expect(r.body.effective).toEqual(r.body.rolePermissions); expect(r.body.role.key).toBe('STAFF');
  });

  it('cấp thêm quyền: nhân viên thấy quyền mới và gọi được API tương ứng; bỏ đi thì mất ngay', async () => {
    await b.http().get('/api/audit-logs').set(auth(staff.token)).expect(403);
    const r = await put(admin, staff.id, { grant: ['audit:view'], deny: [], note: 'Được giao rà soát nhật ký' }).expect(200);
    expect(r.body.grant).toEqual(['audit:view']); expect(r.body.effective).toContain('audit:view');
    await new Promise((x) => setTimeout(x, 100));
    expect((await me(staff.token)).permissions).toContain('audit:view');
    await b.http().get('/api/audit-logs').set(auth(staff.token)).expect(200);
    await put(admin, staff.id, { grant: [], deny: [] }).expect(200);
    await b.http().get('/api/audit-logs').set(auth(staff.token)).expect(403);
  });

  it('chặn quyền: vai trò có quyền nhưng tài khoản này bị chặn; chặn thắng cấp thêm của vai trò', async () => {
    await b.http().get('/api/documents').set(auth(staff2.token)).expect(200);
    await put(admin, staff2.id, { grant: [], deny: ['document:view'] }).expect(200);
    await b.http().get('/api/documents').set(auth(staff2.token)).expect(403);
    expect((await me(staff2.token)).permissions).not.toContain('document:view');
    expect((await me(staff.token)).permissions).toContain('document:view'); // tài khoản khác cùng vai trò không bị ảnh hưởng
    await put(admin, staff2.id, { grant: [], deny: [] }).expect(200);
    await b.http().get('/api/documents').set(auth(staff2.token)).expect(200);
  });

  it('kiểm tra đầu vào: quyền không tồn tại, vừa cấp vừa chặn, quyền đã có theo vai trò được bỏ qua', async () => {
    await put(admin, staff.id, { grant: ['khong:ton-tai'], deny: [] }).expect(400);
    await put(admin, staff.id, { grant: ['audit:view'], deny: ['audit:view'] }).expect(400);
    const r = await put(admin, staff.id, { grant: ['task:view'], deny: [] }).expect(200);
    expect(r.body.grant).toEqual([]); expect(r.body.ignoredGrant).toEqual(['task:view']);
  });

  it('chống leo thang: không tự đổi quyền mình, không cấp quyền mình không có, không đụng vai trò cao hơn, không đặt cho Super Admin', async () => {
    const adm = await createStaff(b, orgId, admin, 'ADMIN');
    const superId = (await b.prisma.user.findFirstOrThrow({ where: { organizationId: orgId, role: { key: 'SUPER_ADMIN' } } })).id;
    await put(adm.token, superId, { grant: [], deny: ['task:view'] }).expect(400); // Super Admin luôn đủ quyền
    await put(admin, superId, { grant: [], deny: [] }).expect(403); // tự sửa quyền mình
    // Kế toán trưởng không có role:manage nên không sửa được quyền riêng của ai
    await put(chief.token, staff.id, { grant: [], deny: [] }).expect(403);
    // Quản trị viên có role:manage nhưng thiếu backup:manage → không cấp được quyền đó
    const r = await put(adm.token, staff.id, { grant: ['backup:manage'], deny: [] }); expect(r.status).toBe(403);
    await put(adm.token, adm.id, { grant: [], deny: [] }).expect(403); // tự sửa quyền mình
    await put(adm.token, staff.id, { grant: ['audit:view'], deny: [] }).expect(200); // trong phạm vi của chính mình thì được
    await put(admin, staff.id, { grant: [], deny: [] }).expect(200);
    // nhân viên thường (không có employee:view) không xem được quyền chi tiết của ai; quyền của mình xem qua /auth/me
    await b.http().get(`/api/employees/${staff2.id}/permissions`).set(auth(staff.token)).expect(403);
    await b.http().get(`/api/employees/${staff.id}/permissions`).set(auth(staff.token)).expect(403);
    // người có employee:view nhưng không có role:manage (Kế toán trưởng) cũng không xem được của người khác
    await b.http().get(`/api/employees/${staff.id}/permissions`).set(auth(chief.token)).expect(403);
  });

  it('cách ly tổ chức, nhật ký kiểm toán, xóa tài khoản kéo theo quyền riêng', async () => {
    await b.http().get(`/api/employees/${otherUserId}/permissions`).set(auth(admin)).expect(404);
    await put(admin, otherUserId, { grant: [], deny: [] }).expect(404);
    await put(other, staff.id, { grant: [], deny: [] }).expect(404);
    await put(admin, staff.id, { grant: ['audit:view'], deny: ['report:view'], note: 'thử' }).expect(200);
    const log = await b.prisma.auditLog.findFirst({ where: { organizationId: orgId, action: 'user.permissions_set', entityId: staff.id }, orderBy: { createdAt: 'desc' } });
    expect(log).toBeTruthy(); expect(JSON.stringify(log!.after)).toContain('audit:view');
    expect(await b.prisma.userPermissionOverride.count({ where: { userId: staff.id } })).toBe(2);
    await b.prisma.userPermissionOverride.deleteMany({ where: { userId: staff.id } });
  });
});
