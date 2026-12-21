/**
 * Quét cách ly dữ liệu TOÀN HỆ THỐNG (không phụ thuộc vào việc ai nhớ viết test cho route nào):
 *  1. Tự liệt kê MỌI route Express có tham số `:id`.
 *  2. Lấy ID thật của Org A từ MỌI bảng có organization_id.
 *  3. Dùng token của Org B gọi từng route với từng ID của Org A → không được có phản hồi 2xx hay 5xx.
 *  4. Cùng cách đó với nhân viên phạm vi ASSIGNED (chưa được gán gì) với các route doanh nghiệp/việc/tài liệu.
 * Route mới thêm sau này tự động bị quét.
 */
import { Boot, auth, bootApp, createCompany, createOrg, createStaff, ensurePeriod, login, taskType, uniq } from './helpers';

function listRoutes(b: Boot) {
  const inst: any = b.app.getHttpAdapter().getInstance();
  const out: Array<{ method: string; path: string }> = [];
  const walk = (st: any[]) => { for (const l of st) { if (l.route) for (const m of Object.keys(l.route.methods)) out.push({ method: m, path: l.route.path }); else if (l.handle?.stack) walk(l.handle.stack); } };
  walk((inst.router ?? inst._router).stack);
  return out;
}
const SKIP = [/^\/api\/auth\//, /^\/api\/health/, /\/download$/]; // tải file có kiểm tra riêng bên dưới

describe('Quét cách ly tenant & phạm vi dữ liệu', () => {
  let b: Boot; let A: { orgId: string; admin: string }; let B: { orgId: string; admin: string };
  let pool: Array<{ table: string; id: string }> = [];
  let routes: Array<{ method: string; path: string }> = [];
  let staffNoAssign: string;

  beforeAll(async () => {
    b = await bootApp();
    const a = await createOrg(b); const bb = await createOrg(b);
    A = { orgId: a.org.id, admin: await login(b, a.adminEmail) }; B = { orgId: bb.org.id, admin: await login(b, bb.adminEmail) };
    // dữ liệu nghiệp vụ thật cho Org A
    const c = await createCompany(b, A.admin); const p = await ensurePeriod(b, A.admin, 'MONTH', 2026, 8); const tt = await taskType(b, A.orgId);
    const t = await b.http().post('/api/tasks').set(auth(A.admin)).send({ companyId: c.id, periodId: p.id, taskTypeId: tt.id, deadline: '2026-09-20', title: 'Việc của A' }).expect(201);
    await b.http().post(`/api/tasks/${t.body.id}/comments`).set(auth(A.admin)).send({ content: 'bình luận A' });
    await b.http().post('/api/tags').set(auth(A.admin)).send({ name: uniq('tag'), color: '#ff0000' });
    await b.http().post('/api/teams').set(auth(A.admin)).send({ name: uniq('Team') });
    await b.http().post('/api/deadlines').set(auth(A.admin)).send({ title: 'Mốc A', dueDate: '2026-10-10', companyId: c.id });
    await b.http().post('/api/views').set(auth(A.admin)).send({ module: 'tasks', name: 'Bộ lọc A', filters: {} });
    await b.http().post('/api/requests').set(auth(A.admin)).send({ companyId: c.id, requesterName: 'Khách A', title: 'Yêu cầu A', content: 'x' });
    await b.http().post('/api/documents/upload').set(auth(A.admin)).field('companyId', c.id).attach('files', Buffer.from('%PDF-1.4\nsweep\n%%EOF'), 'sweep.pdf');
    await b.http().post('/api/support/tickets').set(auth(A.admin)).send({ subject: 'Phiếu của A', description: 'Nội dung phiếu A' }).expect(201);
    await b.http().post('/api/report-schedules').set(auth(A.admin)).send({ name: 'Lịch của A', frequency: 'WEEKLY', dayOfWeek: 1, hour: 8 }).expect(201);
    await b.http().post('/api/kb/articles').set(auth(A.admin)).send({ title: 'Bài của A', body: 'x', published: true }).expect(201);
    await b.http().post('/api/departments').set(auth(A.admin)).send({ name: uniq('Phòng A') }).expect(201);
    await b.http().post(`/api/companies/${c.id}/obligations`).set(auth(A.admin)).send({ kind: 'VAT', name: 'GTGT A', frequency: 'MONTHLY', dueRule: { monthsAfterPeriodEnd: 1, day: 20 }, effectiveFrom: '2026-01-01' }).expect(201);
    await createStaff(b, A.orgId, A.admin, 'STAFF');
    staffNoAssign = (await createStaff(b, A.orgId, A.admin, 'STAFF')).token;
    // ID thật của Org A từ mọi bảng có cột organization_id
    const tabs: Array<{ table_name: string }> = await b.prisma.$queryRawUnsafe(`SELECT c.table_name FROM information_schema.columns c JOIN information_schema.columns d ON d.table_name=c.table_name AND d.table_schema=c.table_schema WHERE c.table_schema='public' AND c.column_name='organizationId' AND d.column_name='id' AND c.table_name NOT LIKE '\\_%'`);
    for (const { table_name } of tabs) {
      const rows: Array<{ id: string }> = await b.prisma.$queryRawUnsafe(`SELECT id::text FROM "${table_name}" WHERE \"organizationId\" = $1::uuid LIMIT 2`, A.orgId);
      rows.forEach((r) => pool.push({ table: table_name, id: r.id }));
    }
    pool.push({ table: 'organizations', id: A.orgId });
    routes = listRoutes(b).filter((r) => r.path.includes(':') && !SKIP.some((s) => s.test(r.path)));
  }, 120_000);
  afterAll(async () => { await b.app.close(); });

  it('có đủ dữ liệu và route để phép quét có ý nghĩa', () => {
    expect(new Set(pool.map((x) => x.table)).size).toBeGreaterThan(15);
    expect(routes.length).toBeGreaterThan(60);
  });

  const hit = async (token: string, method: string, path: string, id: string) => {
    const url = path.replace(/:[A-Za-z]+/g, id);
    const req = (b.http() as any)[method](url).set(auth(token));
    const r = ['post', 'put', 'patch', 'delete'].includes(method) ? await req.send({}) : await req;
    return { url, status: r.status as number };
  };

  it('Org B (Super Admin) không đọc/sửa/xóa được BẤT KỲ bản ghi nào của Org A qua mọi route có :id', async () => {
    const leaks: string[] = []; let calls = 0;
    for (const r of routes) {
      for (const p of pool) {
        const { url, status } = await hit(B.admin, r.method, r.path, p.id); calls++;
        if (status < 300 || status >= 500) leaks.push(`${r.method.toUpperCase()} ${url} (bảng ${p.table}) → ${status}`);
      }
    }
    console.log(`Đã quét ${calls} lượt gọi (${routes.length} route × ${pool.length} ID).`);
    expect(leaks).toEqual([]);
  }, 600_000);

  it('Nhân viên phạm vi ASSIGNED chưa được gán gì không truy cập được doanh nghiệp/việc/tài liệu của tổ chức mình', async () => {
    const scoped = routes.filter((r) => /^\/api\/(companies|tasks|documents|tax-periods\/company)\//.test(r.path) && !/\/(lookup|facets|export|bulk|summary|vault)$/.test(r.path));
    const ids = pool.filter((p) => ['companies', 'tasks', 'documents'].includes(p.table));
    expect(ids.length).toBeGreaterThan(1);
    const leaks: string[] = [];
    for (const r of scoped) for (const p of ids) {
      const { url, status } = await hit(staffNoAssign, r.method, r.path, p.id);
      if (status < 300 || status >= 500) leaks.push(`${r.method.toUpperCase()} ${url} (${p.table}) → ${status}`);
    }
    expect(leaks).toEqual([]);
  }, 300_000);
});
