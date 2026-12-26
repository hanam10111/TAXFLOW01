/**
 * V5 Phase 9 – Kiểm thử bảo mật chủ động (đối chiếu OWASP ASVS, xem docs/06-SECURITY.md):
 *  V1/V4 kiểm soát truy cập · V2/V3 xác thực & phiên · V5 kiểm tra đầu vào/chèn mã · V7 xử lý lỗi · V8 bảo vệ dữ liệu · V14 cấu hình/tiêu đề bảo mật.
 */
import { JwtService } from '@nestjs/jwt';
import { Boot, PASSWORD, auth, bootApp, createCompany, createOrg, createStaff, login, uniq } from './helpers';

function listRoutes(b: Boot) {
  const inst: any = b.app.getHttpAdapter().getInstance(); const out: Array<{ method: string; path: string }> = [];
  const walk = (st: any[]) => { for (const l of st) { if (l.route) for (const m of Object.keys(l.route.methods)) out.push({ method: m, path: l.route.path }); else if (l.handle?.stack) walk(l.handle.stack); } };
  walk((inst.router ?? inst._router).stack); return out;
}
const UUID = '11111111-1111-4111-8111-111111111111';
/** Các route được phép gọi không cần đăng nhập (đăng nhập/đăng ký/quên mật khẩu/trạng thái/liên kết tải có chữ ký…). Thêm route công khai mới phải sửa danh sách này có chủ đích. */
const PUBLIC_OK = [
  'GET /api/health', 'GET /api/legal', 'GET /api/health/ready', 'GET /api/metrics' /* có token riêng; 404 nếu thiếu */, 'GET /api/auth/setup/status', 'POST /api/auth/setup', 'POST /api/auth/login', 'POST /api/auth/register', 'POST /api/auth/verify-email', 'POST /api/auth/resend-verification',
  'POST /api/auth/forgot-password', 'POST /api/auth/reset-password', 'POST /api/auth/accept-invite', 'POST /api/auth/refresh', 'POST /api/auth/logout', 'POST /api/platform-admin/auth/login',
  // Cổng khách hàng: đăng nhập / đăng xuất / quên mật khẩu (mọi API còn lại đòi token của khách)
  'POST /api/portal/auth/login', 'POST /api/portal/auth/logout', 'POST /api/portal/auth/forgot-password',
];

describe('Bảo mật chủ động (OWASP ASVS)', () => {
  let b: Boot; let orgId: string; let admin: string; let adminEmail: string; let staff: { id: string; token: string; email: string };
  const get = (p: string, t?: string) => { const r = b.http().get(p); return t ? r.set(auth(t)) : r; };
  beforeAll(async () => {
    b = await bootApp(); const o = await createOrg(b); orgId = o.org.id; adminEmail = o.adminEmail; admin = await login(b, adminEmail); staff = await createStaff(b, orgId, admin, 'STAFF');
  }, 60_000);
  afterAll(async () => { await b.app.close(); });

  // ───────── V1/V4: mọi route đều yêu cầu đăng nhập trừ danh sách công khai ─────────
  it('V4.1 – không route nào mở công khai ngoài danh sách cho phép (quét toàn bộ route, mọi phương thức, không token)', async () => {
    const open: string[] = [];
    for (const r of listRoutes(b)) {
      if (!r.path.startsWith('/api')) continue;
      const url = r.path.replace(/:[A-Za-z]+/g, UUID); const m = r.method;
      const req = (b.http() as any)[m](url); const res = ['post', 'put', 'patch', 'delete'].includes(m) ? await req.send({}) : await req;
      if (res.status !== 401 && res.status !== 404) open.push(`${m.toUpperCase()} ${r.path} → ${res.status}`);
      if (res.status === 404 && !/\/:/.test(r.path)) open.push(`${m.toUpperCase()} ${r.path} → 404 (route tĩnh bị 404 khi chưa đăng nhập: kiểm tra lại)`);
    }
    const unexpected = open.filter((o) => !PUBLIC_OK.some((p) => o.startsWith(p + ' ') || o.startsWith(p.replace(/ /, ' ') + ' →')));
    // /api/docs bị tắt ở Caddy; trong ứng dụng Swagger không nằm trong router Express của Nest controller
    expect(unexpected).toEqual([]);
  }, 300_000);

  // ───────── V14: tiêu đề bảo mật & cấu hình ─────────
  it('V14.4 – tiêu đề bảo mật trên mọi phản hồi, không lộ công nghệ', async () => {
    const r = await get('/api/auth/setup/status');
    expect(r.headers['x-content-type-options']).toBe('nosniff'); expect(r.headers['x-powered-by']).toBeUndefined();
    expect(r.headers['content-security-policy']).toContain("default-src 'self'"); expect(r.headers['x-frame-options'] ?? r.headers['content-security-policy']).toBeTruthy();
    expect(r.headers['strict-transport-security']).toBeDefined(); expect(r.headers['cross-origin-resource-policy']).toBe('same-site');
    expect(r.headers['referrer-policy']).toBeDefined();
  });
  it('V14.5 – CORS chỉ cho origin trong danh sách; origin lạ không được ACAO', async () => {
    const ok = await b.http().options('/api/auth/me').set('Origin', 'http://localhost:3000').set('Access-Control-Request-Method', 'GET');
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:3000');
    const bad = await b.http().options('/api/auth/me').set('Origin', 'https://evil.example').set('Access-Control-Request-Method', 'GET');
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
    const evilGet = await get('/api/auth/setup/status').set('Origin', 'https://evil.example'); expect(evilGet.headers['access-control-allow-origin']).toBeUndefined();
  });
  it('V4.2 – CSRF: đăng nhập/refresh/đăng xuất từ origin lạ bị chặn 403; cookie refresh HttpOnly + SameSite=Strict + path hẹp', async () => {
    for (const p of ['/api/auth/login', '/api/auth/refresh', '/api/auth/logout']) await b.http().post(p).set('Origin', 'https://evil.example').send({ email: adminEmail, password: PASSWORD }).expect(403);
    const r = await b.http().post('/api/auth/login').send({ email: adminEmail, password: PASSWORD }).expect(200);
    const ck = (r.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('rt='))!; expect(ck).toBeDefined();
    expect(ck).toMatch(/HttpOnly/i); expect(ck).toMatch(/SameSite=Strict/i); expect(ck).toMatch(/Path=\/api\/auth/i);
    expect(JSON.stringify(r.body)).not.toMatch(/refresh/i); // refresh token không bao giờ nằm trong JSON (JS không đọc được)
  });

  // ───────── V2/V3: xác thực, phiên, JWT ─────────
  it('V3.5 – JWT giả mạo bị từ chối: sai chữ ký, alg=none, hết hạn, sai tổ chức, phiên không tồn tại', async () => {
    const good = admin; const [h, p, s] = good.split('.');
    const bad: Record<string, string> = {
      'sai chữ ký': `${h}.${p}.${s.slice(0, -2)}AA`,
      'alg=none': `${Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')}.${p}.`,
      'payload bị sửa': `${h}.${Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url').toString()), org: UUID })).toString('base64url')}.${s}`,
      'rác': 'abc.def.ghi',
    };
    const jwt = b.app.get(JwtService); const claims: any = jwt.decode(good);
    bad['hết hạn'] = await jwt.signAsync({ sub: claims.sub, org: claims.org, sid: claims.sid }, { expiresIn: -10 });
    bad['phiên không tồn tại'] = await jwt.signAsync({ sub: claims.sub, org: claims.org, sid: UUID });
    bad['ký bằng khóa khác'] = await new JwtService({ secret: (process.env.JWT_SECRET ?? '') + '-khac' }).signAsync({ sub: claims.sub, org: claims.org, sid: claims.sid });
    for (const [name, tk] of Object.entries(bad)) { const r = await get('/api/auth/me', tk); expect([name, r.status]).toEqual([name, 401]); }
    await get('/api/auth/me', good).expect(200);
    await get('/api/auth/me').set('Authorization', 'Basic YWJjOmRlZg==').expect(401);
  });
  it('V3.3 – đăng xuất / đổi mật khẩu / khóa tài khoản làm vô hiệu token đang dùng', async () => {
    const e = `${uniq('s')}@test.local`; const role = await b.prisma.role.findFirstOrThrow({ where: { organizationId: orgId, key: 'STAFF' } });
    await b.http().post('/api/employees').set(auth(admin)).send({ email: e, fullName: 'Phiên', roleId: role.id, password: PASSWORD }).expect(201);
    const t1 = await login(b, e); await get('/api/auth/me', t1).expect(200);
    await b.http().post('/api/auth/logout-all').set(auth(t1)).expect(200); await get('/api/auth/me', t1).expect(401);
    const t2 = await login(b, e); const t2b = await login(b, e); await get('/api/auth/me', t2b).expect(200);
    await b.http().post('/api/auth/change-password').set(auth(t2)).send({ currentPassword: PASSWORD, newPassword: 'MatKhauMoi98765' }).expect(200);
    await get('/api/auth/me', t2b).expect(401); // đổi mật khẩu thu hồi mọi phiên khác (phiên đang đổi được giữ)
    const t3 = await login(b, e, 'MatKhauMoi98765'); await get('/api/auth/me', t3).expect(200);
    const u = await b.prisma.user.findFirstOrThrow({ where: { email: e } });
    await b.http().post(`/api/employees/${u.id}/lock`).set(auth(admin)).expect(201); await get('/api/auth/me', t3).expect(401);
  });
  it('V2.2 – khóa tài khoản sau 5 lần sai; thông báo không phân biệt "sai email" và "sai mật khẩu"', async () => {
    const o = await createOrg(b); const wrongPw = await b.http().post('/api/auth/login').send({ email: o.adminEmail, password: 'SaiMatKhau123' }); const noUser = await b.http().post('/api/auth/login').send({ email: `${uniq('no')}@test.local`, password: 'SaiMatKhau123' });
    expect(wrongPw.status).toBe(401); expect(noUser.status).toBe(401); expect(wrongPw.body.message).toBe(noUser.body.message);
    for (let i = 0; i < 5; i++) await b.http().post('/api/auth/login').send({ email: o.adminEmail, password: 'SaiMatKhau123' });
    const locked = await b.http().post('/api/auth/login').send({ email: o.adminEmail, password: PASSWORD }); expect(locked.status).toBe(423);
  });
  it('V2.1 – chính sách mật khẩu: từ chối mật khẩu yếu khi đổi/đặt lại/tạo nhân viên/đăng ký', async () => {
    const weak = ['12345678', 'abcdefgh', 'Matkhau', 'a', 'password1234', ''];
    for (const w of weak) { const r = await b.http().post('/api/auth/change-password').set(auth(staff.token)).send({ currentPassword: PASSWORD, newPassword: w }); expect([w, r.status]).toEqual([w, 400]); }
    const role = await b.prisma.role.findFirstOrThrow({ where: { organizationId: orgId, key: 'STAFF' } });
    await b.http().post('/api/employees').set(auth(admin)).send({ email: `${uniq('w')}@test.local`, fullName: 'Yếu', roleId: role.id, password: '12345678' }).expect(400);
  });
  it('V3.7 – refresh token: dùng lại token đã quay vòng bị phát hiện và thu hồi cả họ phiên', async () => {
    const r = await b.http().post('/api/auth/login').send({ email: adminEmail, password: PASSWORD }).expect(200);
    const c1 = (r.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    const r2 = await b.http().post('/api/auth/refresh').set('Cookie', c1).expect(200); const c2 = (r2.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    await b.http().post('/api/auth/refresh').set('Cookie', c1).expect(401); // tái sử dụng token cũ
    await b.http().post('/api/auth/refresh').set('Cookie', c2).expect(401); // cả họ bị thu hồi
    await b.http().post('/api/auth/refresh').expect(401);
  });

  // ───────── V4: phân quyền dọc & ngang ─────────
  it('V4.3 – nhân viên thường không leo thang: không tự cấp quyền, không tạo/sửa vai trò, không đọc nhật ký/sao lưu/thuê bao', async () => {
    for (const [m, p, body] of [['get', '/api/audit-logs', undefined], ['get', '/api/backups', undefined], ['get', '/api/billing/overview', undefined], ['get', '/api/employees', undefined], ['post', '/api/roles', { key: 'X', name: 'X', permissions: ['company:view'] }], ['post', '/api/backups', {}]] as const) {
      const r = await (b.http() as any)[m](p).set(auth(staff.token)).send(body ?? {}); expect([m, p, r.status]).toEqual([m, p, 403]);
    }
    const adminRole = await b.prisma.role.findFirstOrThrow({ where: { organizationId: orgId, key: 'SUPER_ADMIN' } });
    expect((await b.http().put(`/api/employees/${staff.id}`).set(auth(staff.token)).send({ roleId: adminRole.id }).catch((e) => e)).status).toBe(403);
    const after = await b.prisma.user.findUniqueOrThrow({ where: { id: staff.id } }); expect(after.roleId).not.toBe(adminRole.id);
  });
  it('V5.1 – mass assignment: trường lạ (organizationId, isActive, passwordHash, role…) bị từ chối, không ghi đè', async () => {
    const c = await b.http().post('/api/companies').set(auth(admin)).send({ name: 'MA ' + uniq(), taxCode: '0' + String(Date.now()).slice(-9), organizationId: UUID });
    expect(c.status).toBe(400);
    const e = await b.http().put(`/api/employees/${staff.id}`).set(auth(admin)).send({ passwordHash: 'x', organizationId: UUID }); expect(e.status).toBe(400);
    await b.http().post('/api/auth/register').send({ organizationName: 'X', email: `${uniq('r')}@test.local`, fullName: 'R', password: PASSWORD, planKey: 'enterprise', isPlatformAdmin: true }).expect(400);
  });

  // ───────── V5: chống chèn mã / đầu vào độc hại ─────────
  it('V5.3 – chèn SQL/ký tự đặc biệt vào mọi tham số lọc của mọi route GET danh sách: không bao giờ 5xx và không rò dữ liệu', async () => {
    const payloads = ["' OR '1'='1", "'; DROP TABLE users; --", '%', '_', '\\', '\u0000', '"', '{"$ne":null}', '../../etc/passwd', 'a'.repeat(3000), '1e999', '-1', '9999999999'];
    const params = ['q', 'search', 'status', 'sort', 'sortBy', 'order', 'dir', 'page', 'pageSize', 'companyId', 'periodId', 'assigneeId', 'from', 'to', 'type', 'kind', 'mine', 'category', 'priority', 'minLevel', 'limit', 'year', 'month'];
    const routes = listRoutes(b).filter((r) => r.method === 'get' && r.path.startsWith('/api') && !r.path.includes(':') && !/(auth|download|export|docs)/.test(r.path));
    const bad: string[] = []; let n = 0;
    for (const r of routes) for (const p of params) for (const pl of payloads.slice(0, 7)) {
      const res = await get(`${r.path}?${p}=${encodeURIComponent(pl)}`, admin); n++;
      if (res.status >= 500) bad.push(`${r.path}?${p}=${pl.slice(0, 20)} → ${res.status}`);
    }
    console.log(`Đã thử ${n} tổ hợp (${routes.length} route × ${params.length} tham số × 7 payload).`);
    expect(bad).toEqual([]);
    const users = await b.prisma.user.count(); expect(users).toBeGreaterThan(0); // bảng users còn nguyên
  }, 600_000);
  it('V5.2 – XSS lưu trữ: nội dung có thẻ script được lưu như văn bản và API trả JSON (không HTML); tên file độc hại bị chuẩn hóa', async () => {
    const xss = '<script>alert(1)</script><img src=x onerror=alert(1)>';
    const c = await createCompany(b, admin, { name: xss }); const r = await get(`/api/companies/${c.id}`, admin).expect(200);
    expect(r.headers['content-type']).toMatch(/application\/json/); expect(r.body.name).toBe(xss);
    const up = await b.http().post('/api/documents/upload').set(auth(admin)).field('companyId', c.id).attach('files', Buffer.from('%PDF-1.4\nx\n%%EOF'), '../../../etc/<script>x.pdf');
    expect(up.status).toBe(201); const doc = (up.body.items ?? up.body)[0] ?? up.body; const stored = JSON.stringify(up.body);
    expect(stored).not.toMatch(/\.\.\//); expect(stored).not.toMatch(/<script>/);
  });
  it('V5.4 – JSON hỏng / kiểu sai / body quá lớn → 4xx có thông điệp gọn, không lộ stack trace', async () => {
    const r1 = await b.http().post('/api/companies').set(auth(admin)).set('Content-Type', 'application/json').send('{"name":'); expect(r1.status).toBe(400);
    const r2 = await b.http().post('/api/companies').set(auth(admin)).send({ name: { $gt: '' } }); expect(r2.status).toBe(400);
    const r3 = await b.http().post('/api/auth/login').send({ email: ['a'], password: {} }); expect(r3.status).toBe(400);
    for (const r of [r1, r2, r3]) expect(JSON.stringify(r.body)).not.toMatch(/at \w+.*\(.*\.(ts|js):\d+|node_modules|prisma|SELECT |\/home\//i);
    const big = await b.http().post('/api/companies').set(auth(admin)).send({ name: 'x'.repeat(2_000_000) }); expect([400, 413]).toContain(big.status);
  });

  // ───────── V7/V8: lỗi và bảo vệ dữ liệu ─────────
  it('V7.4 – lỗi 404/405/ID sai định dạng trả thông điệp chung, không lộ đường dẫn/SQL/stack', async () => {
    for (const p of ['/api/khong-co', '/api/companies/khong-phai-uuid', `/api/companies/${UUID}`, '/api/tasks/%00', '/api/documents/..%2f..%2fetc%2fpasswd']) {
      const r = await get(p, admin); expect(r.status).toBeLessThan(500); expect(JSON.stringify(r.body)).not.toMatch(/\.ts:|node_modules|prisma|SELECT |\/home\/|stack/i);
    }
  });
  it('V8.1 – không lộ băm mật khẩu, bí mật 2FA, token trong bất kỳ phản hồi nào (danh sách nhân viên, hồ sơ, phiên, nhật ký)', async () => {
    const dump = JSON.stringify([(await get('/api/employees?pageSize=100', admin)).body, (await get('/api/auth/me', admin)).body, (await get('/api/auth/sessions', admin)).body, (await get('/api/audit-logs?pageSize=100', admin)).body, (await get('/api/roles', admin)).body]);
    expect(dump).not.toMatch(/\$argon2|passwordHash|totpSecret|tokenHash|refreshToken|twoFactorSecret/i);
  });
  it('V8.3 – nhật ký kiểm toán không ghi mật khẩu/băm/token khi đổi mật khẩu hoặc tạo nhân viên', async () => {
    const rows = await b.prisma.auditLog.findMany({ where: { organizationId: orgId }, select: { before: true, after: true, summary: true } });
    expect(JSON.stringify(rows)).not.toMatch(/\$argon2|MatKhauMoi98765|Matkhau12345|passwordHash/);
  });
  it('V8.2 – tệp trong kho: không tải được nếu thuộc tổ chức khác (đã quét ở tenant-sweep) và tải về luôn là attachment + nosniff', async () => {
    const c = await createCompany(b, admin); const up = await b.http().post('/api/documents/upload').set(auth(admin)).field('companyId', c.id).attach('files', Buffer.from('%PDF-1.4\nx\n%%EOF'), 'a.pdf').expect(201);
    const id = up.body.results[0].documentId; const dl = await get(`/api/documents/${id}/download`, admin).expect(200);
    expect(dl.headers['content-disposition']).toMatch(/attachment/i); expect(dl.headers['x-content-type-options']).toBe('nosniff');
  });
});
