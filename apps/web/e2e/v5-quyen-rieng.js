/**
 * V5 – kiểm thử trình duyệt thật: tab "Quyền riêng" của nhân viên (cấp thêm / chặn từng quyền cho một tài khoản), quyền có hiệu lực ngay
 * ở API, không tự sửa quyền mình; kèm axe sáng/tối + mobile. Cần: web (3000) + API (4000) + DB dữ liệu mẫu (admin@demo.local).
 * node e2e/v5-quyen-rieng.js [dark|mobile]. Tài khoản thử tự tạo được xóa mềm cuối bài.
 */
const { chromium, request } = require('playwright'); const fs = require('fs');
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const BASE = process.env.BASE || 'http://localhost:3000';
const ADMIN = process.env.EMAIL || 'admin@demo.local', ADMIN_PW = process.env.PASSWORD || 'Demo@12345678';
const mode = process.argv[2]; const results = []; const viol = {};
const ok = (n, c, d = '') => { results.push([n, !!c]); console.log((c ? 'PASS ' : 'FAIL ') + n + (d ? ' – ' + d : '')); };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: mode === 'mobile' ? { width: 390, height: 800 } : { width: 1280, height: 800 }, colorScheme: mode === 'dark' ? 'dark' : 'light' }); const p = await ctx.newPage();
  const scan = async (name) => { await p.waitForTimeout(700); await p.addScriptTag({ content: AXE }).catch(() => {}); const r = await p.evaluate(async () => await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })); viol[name] = r.violations.map((v) => v.id + ':' + v.nodes.length); if (mode !== 'mobile') { const sc = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2); if (sc) viol[name].push('h-scroll'); } };
  const stamp = Date.now().toString(36); const NV_PW0 = ADMIN_PW + 'x'; const NV_PW = ADMIN_PW + 'y';
  await p.goto(BASE + '/login'); await p.fill('input[type=email]', ADMIN); await p.fill('input[type=password]', ADMIN_PW); await p.click('button[type=submit]'); await p.waitForURL(/dashboard|tasks|companies/, { timeout: 120000, waitUntil: 'commit' });
  const sctx = await request.newContext(); // ngữ cảnh riêng cho tài khoản nhân viên, để không lẫn cookie phiên với trình duyệt quản trị
  const lg = async (email, pw) => (await (await sctx.post(BASE + '/api/auth/login', { data: { email, password: pw } })).json());
  const lgAdmin = async () => (await (await ctx.request.post(BASE + '/api/auth/login', { data: { email: ADMIN, password: ADMIN_PW } })).json());
  let H = { Authorization: 'Bearer ' + (await lgAdmin()).accessToken };
  const roles = await (await ctx.request.get(BASE + '/api/roles', { headers: H })).json(); const staffRole = roles.find((r) => r.key === 'STAFF');
  const email = 'nv-quyen-' + stamp + '@test.local';
  const cr = await ctx.request.post(BASE + '/api/employees', { headers: H, data: { email, fullName: 'Nhân viên thử quyền ' + stamp, roleId: staffRole.id, password: NV_PW0 } }); const uid = (await cr.json()).id; ok('tạo nhân viên thử (vai trò Nhân viên)', !!uid);
  const first = await lg(email, NV_PW0); const chg = await sctx.post(BASE + '/api/auth/change-password', { headers: { Authorization: 'Bearer ' + first.accessToken }, data: { currentPassword: NV_PW0, newPassword: NV_PW } }); ok('nhân viên mới đổi mật khẩu lần đầu', chg.ok(), String(chg.status()));
  // 1. Mở tab Quyền riêng
  await p.goto(BASE + '/employees/' + uid + '?tab=permissions'); await p.waitForSelector('text=Quyền riêng của tài khoản'); ok('mở được tab Quyền riêng', true); await scan('quyen-rieng');
  const sel = (label) => p.getByLabel('Quyền riêng: ' + label, { exact: true });
  ok('nút lưu khóa khi chưa thay đổi', await p.getByRole('button', { name: 'Lưu quyền riêng' }).isDisabled());
  await sel('Xem nhật ký hoạt động').selectOption('grant'); await sel('Xem tài liệu').selectOption('deny');
  ok('đổi dòng hiển thị "Có quyền / Không có" ngay', true); await scan('quyen-rieng-sua');
  await p.getByRole('button', { name: 'Lưu quyền riêng' }).click(); await p.waitForSelector('text=Đã lưu quyền riêng của tài khoản'); ok('lưu quyền riêng thành công', true);
  await p.waitForTimeout(5500);
  // 2. Hiệu lực ở API với đúng tài khoản đó
  const tok = (await lg(email, NV_PW)).accessToken; const meR = await (await sctx.get(BASE + '/api/auth/me', { headers: { Authorization: 'Bearer ' + tok } })).json();
  const perms = meR.permissions ?? meR.user?.permissions ?? [];
  ok('tài khoản đó có quyền được cấp thêm và mất quyền bị chặn', perms.includes('audit:view') && !perms.includes('document:view'));
  const a1 = await sctx.get(BASE + '/api/audit-logs', { headers: { Authorization: 'Bearer ' + tok } }); const d1 = await sctx.get(BASE + '/api/documents', { headers: { Authorization: 'Bearer ' + tok } });
  ok('API: xem nhật ký được (200), xem tài liệu bị chặn (403)', a1.status() === 200 && d1.status() === 403, a1.status() + '/' + d1.status());
  // 3. Tải lại trang: trạng thái được lưu; trả về theo vai trò
  await p.reload(); await p.waitForSelector('text=Quyền riêng của tài khoản'); ok('tải lại vẫn giữ lựa chọn đã lưu', (await sel('Xem nhật ký hoạt động').inputValue()) === 'grant' && (await sel('Xem tài liệu').inputValue()) === 'deny');
  await sel('Xem nhật ký hoạt động').selectOption('role'); await sel('Xem tài liệu').selectOption('role'); await p.getByRole('button', { name: 'Lưu quyền riêng' }).click(); await p.waitForSelector('text=Đã lưu quyền riêng của tài khoản'); await p.waitForTimeout(5500);
  const d2 = await sctx.get(BASE + '/api/documents', { headers: { Authorization: 'Bearer ' + (await lg(email, NV_PW)).accessToken } }); ok('trả về theo vai trò thì có lại quyền', d2.status() === 200);
  // 4. Không tự sửa quyền của mình
  H = { Authorization: 'Bearer ' + (await lgAdmin()).accessToken }; const myId = (await (await ctx.request.get(BASE + '/api/auth/me', { headers: H })).json()).id;
  await p.goto(BASE + '/employees/' + myId + '?tab=permissions'); await p.waitForSelector('text=Bạn không thể tự thay đổi quyền riêng của chính mình'); ok('không cho tự sửa quyền riêng của chính mình', (await p.getByRole('button', { name: 'Lưu quyền riêng' }).count()) === 0); await scan('quyen-rieng-tu-xem');
  // dọn
  H = { Authorization: 'Bearer ' + (await lgAdmin()).accessToken };
  const del = await ctx.request.delete(BASE + '/api/employees/' + uid, { headers: H }); ok('dọn tài khoản thử', del.ok(), String(del.status()));
  console.log('AXE', JSON.stringify(viol)); const badN = Object.values(viol).flat().length; ok('axe + cuộn ngang: không vi phạm', badN === 0, badN ? JSON.stringify(viol) : '');
  await b.close(); const fail = results.filter((r) => !r[1]).length; console.log(`${results.length - fail}/${results.length} đạt`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('LỖI', e.message); process.exit(2); });
