/**
 * V5 Phase 2 – kiểm thử trình duyệt thật cho vòng đời tài khoản: quên mật khẩu → đặt lại, đăng ký tổ chức → xác thực email → đăng nhập,
 * mời nhân viên → chấp nhận → đăng nhập, chọn tổ chức khi một email thuộc nhiều tổ chức, đăng xuất mọi thiết bị; kèm quét axe sáng/tối + mobile.
 * Cần: web (3000) + API (4000, SELF_REGISTRATION=1, APP_URL=http://localhost:3000) + DB dữ liệu mẫu; PSQL_URL trỏ tới cùng DB (đọc token trong hộp thư đi).
 *   node e2e/v5-tai-khoan.js [dark|mobile]
 */
const { chromium } = require('playwright'); const fs = require('fs'); const { execFileSync } = require('child_process');
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const BASE = process.env.BASE || 'http://localhost:3000';
const DB = process.env.PSQL_URL || 'postgresql://taxflow@localhost:5432/taxflow_ui'; // mật khẩu lấy từ biến PGPASSWORD
const ADMIN = process.env.EMAIL || 'admin@demo.local', ADMIN_PW = process.env.PASSWORD || 'Demo@12345678';
const NEWPW = 'MatKhauMoi' + Date.now().toString().slice(-6) + 'x';
const sql = (q) => execFileSync('psql', [DB, '-At', '-c', q], { encoding: 'utf8' }).trim();
const tokenFor = (email, like) => { for (let i = 0; i < 30; i++) { const r = sql(`select "bodyText" from email_outbox where "toEmail"='${email}' and subject like '%${like}%' order by "createdAt" desc limit 1`); const m = /token=([\w-]+)/.exec(r); if (m) return m[1]; execFileSync('sleep', ['0.5']); } throw new Error('không thấy email ' + like + ' cho ' + email); };
const mode = process.argv[2]; const results = []; const viol = {};
const ok = (n, c, d = '') => { results.push([n, !!c]); console.log((c ? 'PASS ' : 'FAIL ') + n + (d ? ' – ' + d : '')); };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: mode === 'mobile' ? { width: 390, height: 800 } : { width: 1280, height: 800 }, colorScheme: mode === 'dark' ? 'dark' : 'light' }); const p = await ctx.newPage();
  const scan = async (name) => { await p.addScriptTag({ content: AXE }).catch(() => {}); const r = await p.evaluate(async () => await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })); viol[name] = r.violations.map((v) => v.id + ':' + v.nodes.length); if (mode !== 'mobile') { const sc = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2); if (sc) viol[name].push('h-scroll'); } };
  const stamp = Date.now().toString(36);
  // 1. Đăng nhập: có liên kết quên mật khẩu + đăng ký
  await p.goto(BASE + '/login'); await p.waitForSelector('text=Quên mật khẩu?'); await p.waitForTimeout(500);
  ok('login có "Quên mật khẩu?" và "Đăng ký tổ chức mới"', await p.locator('text=Đăng ký tổ chức mới').count() === 1); await scan('login');
  // 2. Quên mật khẩu → email → đặt lại
  const staffEmail = `v5ui-${stamp}@test.local`;
  sql(`insert into users (id,"organizationId",email,"passwordHash","fullName","roleId",status,"createdAt","updatedAt") select gen_random_uuid(), o.id, '${staffEmail}', u."passwordHash", 'Nhân Viên UI', u."roleId", 'ACTIVE', now(), now() from users u join organizations o on o.id=u."organizationId" where u.email='${ADMIN}' limit 1`);
  await p.click('text=Quên mật khẩu?'); await p.waitForURL(/forgot-password/); await p.fill('input[type=email]', staffEmail); await scan('forgot-password'); await p.click('button[type=submit]');
  await p.waitForSelector('[role=status]'); ok('quên mật khẩu hiện thông báo trung lập', /Nếu email có tài khoản/.test(await p.textContent('[role=status]')));
  const rt = tokenFor(staffEmail, 'Đặt lại'); await p.goto(BASE + '/reset-password?token=' + rt); await p.waitForSelector('input[type=password]'); await scan('reset-password');
  const pws = p.locator('input[type=password]'); await pws.nth(0).fill(NEWPW); await pws.nth(1).fill('khac-nhau-123'); await p.click('button[type=submit]'); await p.waitForSelector('form [role=alert]'); ok('mật khẩu nhập lại không khớp bị báo', /không khớp/.test(await p.textContent('form [role=alert]')));
  await pws.nth(1).fill(NEWPW); await p.click('button[type=submit]'); await p.waitForSelector('text=Đã đặt lại mật khẩu'); ok('đặt lại mật khẩu thành công', true);
  await p.goto(BASE + '/reset-password?token=' + rt); await p.waitForSelector('input[type=password]'); await p.locator('input[type=password]').nth(0).fill(NEWPW); await p.locator('input[type=password]').nth(1).fill(NEWPW); await p.click('button[type=submit]'); await p.waitForSelector('form [role=alert]'); ok('dùng lại liên kết đặt lại bị từ chối', /không hợp lệ|hết hạn/.test(await p.textContent('form [role=alert]')));
  await p.goto(BASE + '/login'); await p.fill('input[type=email]', staffEmail); await p.fill('input[type=password]', NEWPW); await p.click('button[type=submit]'); await p.waitForURL(/dashboard|tasks|companies/, { timeout: 120000, waitUntil: 'commit' }); ok('đăng nhập bằng mật khẩu mới', true);
  // 3. Đăng xuất mọi thiết bị
  await p.goto(BASE + '/settings?tab=security'); await p.waitForLoadState('networkidle').catch(() => {}); let btn = p.getByRole('button', { name: 'Đăng xuất tất cả thiết bị' });
  if (!(await btn.count())) { await p.goto(BASE + '/settings'); await p.waitForTimeout(1500); for (const t of ['Bảo mật', 'Tài khoản']) { const tab = p.getByRole('tab', { name: t }); if (await tab.count()) { await tab.click(); break; } } btn = p.getByRole('button', { name: 'Đăng xuất tất cả thiết bị' }); }
  await btn.waitFor({ timeout: 20000 }); await btn.click(); await scan('settings-logout-all-confirm'); await p.getByRole('button', { name: 'Đăng xuất tất cả', exact: true }).click(); await p.waitForURL(/login/, { timeout: 30000 }); ok('đăng xuất mọi thiết bị đưa về trang đăng nhập', true);
  // 4. Đăng ký tổ chức → chưa xác thực không vào được → xác thực → vào được
  const regEmail = `v5reg-${stamp}@test.local`;
  await p.goto(BASE + '/register'); await p.waitForSelector('input'); const fs_ = p.locator('input'); await fs_.nth(0).fill('Văn phòng kế toán thử ' + stamp); await fs_.nth(1).fill('Chủ Thử Nghiệm'); await fs_.nth(2).fill(regEmail); await fs_.nth(3).fill(NEWPW); await scan('register'); await p.click('button[type=submit]');
  await p.waitForSelector('[role=status]'); ok('đăng ký tổ chức báo đã gửi email xác thực', true);
  await p.goto(BASE + '/login'); await p.fill('input[type=email]', regEmail); await p.fill('input[type=password]', NEWPW); await p.click('button[type=submit]'); await p.waitForSelector('form [role=alert]'); { const t = await p.textContent('form [role=alert]'); ok('chưa xác thực email thì không đăng nhập được', /chưa được xác thực/.test(t), t); }
  const vt = tokenFor(regEmail, 'Xác thực'); await p.goto(BASE + '/verify-email?token=' + vt); await p.waitForSelector('text=Email đã được xác thực'); await scan('verify-email'); ok('xác thực email thành công', true);
  await p.goto(BASE + '/login'); await p.fill('input[type=email]', regEmail); await p.fill('input[type=password]', NEWPW); await p.click('button[type=submit]'); await p.waitForURL(/dashboard|tasks|companies/, { timeout: 120000, waitUntil: 'commit' }); ok('đăng nhập sau khi xác thực', true);
  // 5. Mời nhân viên từ giao diện → chấp nhận
  await p.goto(BASE + '/employees'); await p.getByRole('button', { name: 'Mời qua email' }).click(); await p.waitForSelector('[role=dialog]');
  const invEmail = `v5inv-${stamp}@test.local`; const dlg = p.locator('[role=dialog]'); await dlg.locator('input[type=email]').fill(invEmail); await dlg.locator('input:not([type=email])').first().fill('Người Được Mời UI'); await dlg.locator('select').selectOption({ index: 1 });
  await dlg.getByRole('button', { name: 'Gửi lời mời' }).click(); await dlg.locator('text=' + invEmail).waitFor({ timeout: 15000 }); ok('lời mời hiện trong danh sách chờ', true); await p.waitForTimeout(6500); /* chờ thông báo (toast) tắt để axe không đo giữa lúc hiệu ứng */ await scan('employees-invite-modal');
  const it = tokenFor(invEmail, 'mời bạn'); const ctx2 = await b.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: mode === 'dark' ? 'dark' : 'light' }); const p2 = await ctx2.newPage();
  await p2.goto(BASE + '/accept-invite?token=' + it); await p2.waitForSelector('input[type=password]'); await p2.addScriptTag({ content: AXE }).catch(() => {}); const r2 = await p2.evaluate(async () => await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })); viol['accept-invite'] = r2.violations.map((v) => v.id + ':' + v.nodes.length);
  await p2.locator('input[type=password]').nth(0).fill(NEWPW); await p2.locator('input[type=password]').nth(1).fill(NEWPW); await p2.click('button[type=submit]'); await p2.waitForSelector('text=Tài khoản đã được kích hoạt'); await p2.goto(BASE + '/login'); await p2.fill('input[type=email]', invEmail); await p2.fill('input[type=password]', NEWPW); await p2.click('button[type=submit]'); await p2.waitForURL(/dashboard|tasks|companies/, { timeout: 120000, waitUntil: 'commit' }); ok('người được mời kích hoạt rồi đăng nhập', true);
  // 6. Cùng email ở 2 tổ chức → chọn tổ chức
  const shared = `v5two-${stamp}@test.local`;
  sql(`insert into users (id,"organizationId",email,"passwordHash","fullName","roleId",status,"createdAt","updatedAt") select gen_random_uuid(), u."organizationId", '${shared}', u."passwordHash", 'Hai Tổ Chức', u."roleId", 'ACTIVE', now(), now() from users u where u.email='${regEmail}'`);
  sql(`insert into users (id,"organizationId",email,"passwordHash","fullName","roleId",status,"createdAt","updatedAt") select gen_random_uuid(), u."organizationId", '${shared}', u."passwordHash", 'Hai Tổ Chức', u."roleId", 'ACTIVE', now(), now() from users u where u.email='${staffEmail}'`);
  const ctx3 = await b.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: mode === 'dark' ? 'dark' : 'light' }); const p3 = await ctx3.newPage();
  await p3.goto(BASE + '/login'); await p3.fill('input[type=email]', shared); await p3.fill('input[type=password]', NEWPW); await p3.click('button[type=submit]'); await p3.waitForSelector('select'); ok('email thuộc 2 tổ chức → hiện ô chọn tổ chức', (await p3.locator('select option').count()) === 2);
  await p3.addScriptTag({ content: AXE }).catch(() => {}); const r3 = await p3.evaluate(async () => await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })); viol['login-org-picker'] = r3.violations.map((v) => v.id + ':' + v.nodes.length);
  await p3.click('button[type=submit]'); await p3.waitForURL(/dashboard|tasks|companies/, { timeout: 120000, waitUntil: 'commit' }); ok('chọn tổ chức rồi đăng nhập', true);
  // dọn dữ liệu thử (chỉ các dòng do script này tạo)
  console.log('AXE', JSON.stringify(viol)); const bad = Object.values(viol).flat().length; ok('axe + cuộn ngang: không vi phạm', bad === 0, bad ? JSON.stringify(viol) : '');
  await b.close(); const fail = results.filter((r) => !r[1]).length; console.log(`${results.length - fail}/${results.length} đạt`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('LỖI', e.message); process.exit(2); });
