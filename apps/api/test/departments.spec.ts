import { readFileSync } from 'fs';
import { join } from 'path';
import { auth, bootApp, Boot, createOrg, createStaff, login, PASSWORD, uniq } from './helpers';

describe('Phòng ban (Đợt 3)', () => {
  let b: Boot; let A: { orgId: string; admin: string }; let B: { orgId: string; admin: string }; let staff: { id: string; token: string };
  beforeAll(async () => {
    b = await bootApp();
    const a = await createOrg(b); const bb = await createOrg(b);
    A = { orgId: a.org.id, admin: await login(b, a.adminEmail) }; B = { orgId: bb.org.id, admin: await login(b, bb.adminEmail) };
    staff = await createStaff(b, A.orgId, A.admin, 'STAFF');
  });
  afterAll(async () => { await b.app.close(); });
  const mk = (name: string, extra: any = {}, tok = A.admin) => b.http().post('/api/departments').set(auth(tok)).send({ name, ...extra });
  const roleId = async (key: string) => (await b.prisma.role.findFirstOrThrow({ where: { organizationId: A.orgId, key } })).id;

  it('tạo, trùng tên (không phân biệt hoa/thường) → 409, vòng lặp cấp trên → 400', async () => {
    const root = (await mk('Khối Kế toán').expect(201)).body;
    await mk('khối kế TOÁN').expect(409);
    const child = (await mk('Tổ Thuế', { parentId: root.id }).expect(201)).body;
    await b.http().put(`/api/departments/${root.id}`).set(auth(A.admin)).send({ name: 'Khối Kế toán', parentId: child.id }).expect(400); // con làm cha
    await b.http().put(`/api/departments/${root.id}`).set(auth(A.admin)).send({ name: 'Khối Kế toán', parentId: root.id }).expect(400); // tự làm cha
    await mk('Mã trùng 1', { code: 'KT' }).expect(201); await mk('Mã trùng 2', { code: 'kt' }).expect(409);
  });

  it('gán nhân viên bằng departmentId → cột chuỗi cũ đồng bộ; đổi tên phòng → chuỗi của nhân viên đổi theo', async () => {
    const d = (await mk(uniq('Phòng ')).expect(201)).body;
    const e = await b.http().post('/api/employees').set(auth(A.admin)).send({ email: `${uniq('e')}@test.local`, fullName: 'NV Phòng', roleId: await roleId('STAFF'), password: PASSWORD, departmentId: d.id }).expect(201);
    expect(e.body.departmentId).toBe(d.id); expect(e.body.department).toBe(d.name);
    await b.http().put(`/api/departments/${d.id}`).set(auth(A.admin)).send({ name: `${d.name} (mới)` }).expect(200);
    const after = await b.prisma.user.findUniqueOrThrow({ where: { id: e.body.id } });
    expect(after.department).toBe(`${d.name} (mới)`);
    const det = (await b.http().get(`/api/departments/${d.id}`).set(auth(A.admin)).expect(200)).body;
    expect(det.members.map((m: any) => m.id)).toContain(e.body.id);
    expect((await b.http().get('/api/departments').set(auth(A.admin)).expect(200)).body.find((x: any) => x.id === d.id).memberCount).toBe(1);
  });

  it('chuỗi cũ khớp tên phòng ban có sẵn → tự gắn departmentId; không khớp → giữ chuỗi; departmentId lạ → 400; null → bỏ phòng ban', async () => {
    const d = (await mk(uniq('PB ')).expect(201)).body;
    const id1 = (await b.http().post('/api/employees').set(auth(A.admin)).send({ email: `${uniq('e')}@test.local`, fullName: 'Chuỗi khớp', roleId: await roleId('STAFF'), password: PASSWORD, department: d.name.toLowerCase() }).expect(201)).body;
    expect(id1.departmentId).toBe(d.id);
    const id2 = (await b.http().post('/api/employees').set(auth(A.admin)).send({ email: `${uniq('e')}@test.local`, fullName: 'Chuỗi lạ', roleId: await roleId('STAFF'), password: PASSWORD, department: 'Bộ phận chưa có' }).expect(201)).body;
    expect(id2.departmentId).toBeNull(); expect(id2.department).toBe('Bộ phận chưa có');
    await b.http().put(`/api/employees/${id2.id}`).set(auth(A.admin)).send({ departmentId: '00000000-0000-4000-8000-000000000000' }).expect(400);
    const cleared = (await b.http().put(`/api/employees/${id1.id}`).set(auth(A.admin)).send({ departmentId: null }).expect(200)).body;
    expect(cleared.departmentId).toBeNull(); expect(cleared.department).toBeNull();
  });

  it('không xóa được phòng ban còn nhân viên / còn phòng con; xóa được sau khi chuyển hết', async () => {
    const p = (await mk(uniq('Cha ')).expect(201)).body; const c = (await mk(uniq('Con '), { parentId: p.id }).expect(201)).body;
    await b.http().delete(`/api/departments/${p.id}`).set(auth(A.admin)).expect(409);
    await b.http().post(`/api/departments/${c.id}/members`).set(auth(A.admin)).send({ userIds: [staff.id] }).expect(201);
    await b.http().delete(`/api/departments/${c.id}`).set(auth(A.admin)).expect(409);
    await b.http().put(`/api/employees/${staff.id}`).set(auth(A.admin)).send({ departmentId: null }).expect(200);
    await b.http().delete(`/api/departments/${c.id}`).set(auth(A.admin)).expect(200);
    await b.http().delete(`/api/departments/${p.id}`).set(auth(A.admin)).expect(200);
    await b.http().get(`/api/departments/${p.id}`).set(auth(A.admin)).expect(404);
    // tên đã xóa dùng lại được
    await mk(p.name).expect(201);
  });

  it('quyền: nhân viên xem được, không tạo/xóa được; tổ chức khác không thấy và không chuyển người vào phòng của tổ chức mình', async () => {
    const d = (await mk(uniq('PQ ')).expect(201)).body;
    await b.http().get('/api/departments').set(auth(staff.token)).expect(200);
    await mk(uniq('X'), {}, staff.token).expect(403);
    await b.http().delete(`/api/departments/${d.id}`).set(auth(staff.token)).expect(403);
    await b.http().get(`/api/departments/${d.id}`).set(auth(B.admin)).expect(404);
    await b.http().put(`/api/departments/${d.id}`).set(auth(B.admin)).send({ name: 'Chiếm quyền' }).expect(404);
    expect((await b.http().get('/api/departments').set(auth(B.admin)).expect(200)).body.some((x: any) => x.id === d.id)).toBe(false);
    // ghim phòng ban của tổ chức A cho nhân viên của B → bị từ chối
    const sb = await createStaff(b, B.orgId, B.admin, 'STAFF');
    await b.http().put(`/api/employees/${sb.id}`).set(auth(B.admin)).send({ departmentId: d.id }).expect(400);
  });

  it('ràng buộc DB: khóa ngoại ghép chặn gán phòng ban của tổ chức khác; tên phòng ban duy nhất theo tổ chức', async () => {
    const d = (await mk(uniq('DB ')).expect(201)).body; const sb = await createStaff(b, B.orgId, B.admin, 'STAFF');
    await expect(b.prisma.$executeRawUnsafe(`UPDATE users SET "departmentId" = $1::uuid WHERE id = $2::uuid`, d.id, sb.id)).rejects.toThrow();
    await expect(b.prisma.$executeRawUnsafe(`INSERT INTO departments ("organizationId", name, "updatedAt") VALUES ($1::uuid, $2, now())`, A.orgId, d.name.toUpperCase())).rejects.toThrow();
    // tổ chức khác dùng cùng tên thì được
    await mk(d.name, {}, B.admin).expect(201);
  });

  it('chuyển dữ liệu của migration: chuỗi cũ → phòng ban, gộp biến thể hoa/thường & khoảng trắng, bỏ chuỗi rỗng, chạy lại không nhân đôi', async () => {
    const o = await createOrg(b); const tok = await login(b, o.adminEmail); const role = (await b.prisma.role.findFirstOrThrow({ where: { organizationId: o.org.id, key: 'STAFF' } })).id;
    const mkUser = async (department: string) => (await b.http().post('/api/employees').set(auth(tok)).send({ email: `${uniq('m')}@test.local`, fullName: 'NV', roleId: role, password: PASSWORD, department }).expect(201)).body.id as string;
    const u1 = await mkUser('Kế toán'); const u2 = await mkUser('  kế toán '); const u3 = await mkUser('Thuế'); const u4 = await mkUser('Kho');
    await b.prisma.$executeRawUnsafe(`UPDATE users SET department = '   ' WHERE id = $1::uuid`, u4);
    await b.prisma.$executeRawUnsafe(`UPDATE users SET department = '  kế toán ' WHERE id = $1::uuid`, u2); // dữ liệu cũ nhập tay, có khoảng trắng thừa
    const sql = readFileSync(join(__dirname, '../prisma/migrations/20261215090000_departments_obligations/migration.sql'), 'utf8');
    const part = sql.slice(sql.indexOf('INSERT INTO departments ("organizationId", name'), sql.indexOf('-- ─────────────── Quyền mới'));
    for (let i = 0; i < 2; i++) for (const stmt of part.split(/;\s*\n/).map((x) => x.trim()).filter((x) => x && !x.startsWith('--'))) await b.prisma.$executeRawUnsafe(stmt);
    const deps = await b.prisma.department.findMany({ where: { organizationId: o.org.id, deletedAt: null } });
    expect(deps.map((d) => d.name).sort()).toEqual(['Kế toán', 'Thuế']);
    const us = await b.prisma.user.findMany({ where: { id: { in: [u1, u2, u3, u4] } } });
    const byId = new Map(us.map((u) => [u.id, u])); const dep = (n: string) => deps.find((d) => d.name === n)!.id;
    expect(byId.get(u1)!.departmentId).toBe(dep('Kế toán')); expect(byId.get(u2)!.departmentId).toBe(dep('Kế toán')); expect(byId.get(u3)!.departmentId).toBe(dep('Thuế'));
    expect(byId.get(u4)!.departmentId).toBeNull();
    expect(byId.get(u2)!.department).toBe('  kế toán '); // dữ liệu cũ không bị sửa/mất
  });
});
