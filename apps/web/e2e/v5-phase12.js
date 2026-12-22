/**
 * V5 Phase 12 – kiểm thử trình duyệt thật: văn bản pháp lý công khai (/terms /privacy /sla), liên kết ở trang đăng nhập,
 * đăng ký phải tick đồng ý điều khoản (ghi nhận phiên bản vào DB), khung "Cách thanh toán" ở Gói dịch vụ; axe sáng/tối + mobile.
 * Cần: web (3000) + API (4000) chạy với SELF_REGISTRATION=1, LEGAL_* và BILLING_BANK_* (không đặt LEGAL_REVIEWED) + DB mẫu + psql.
 * Tổ chức đăng ký thử (tên e2e-…) được giữ lại trong DB thử, không đụng dữ liệu mẫu.  node e2e/v5-phase12.js [dark|mobile]
 */
const { chromium } = require('playwright'); const fs = require('fs'); const { execFileSync } = require('child_process');
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const BASE = process.env.BASE || 'http://localhost:3000';
const ADMIN = process.env.EMAIL || 'admin@demo.local', ADMIN_PW = process.env.PASSWORD || 'Demo@12345678';
const DB = process.env.UI_DB || 'taxflow_ui';
const sql = (q) => execFileSync('psql', ['-h', 'localhost', '-U', 'taxflow', '-d', DB, '-At', '-c', q], { encoding: 'utf8' }).trim();
const mode = process.argv[2]; const results = []; const viol = {};
const ok = (n, c, d = '') => { results.push([n, !!c]); console.log((c ? 'PASS ' : 'FAIL ') + n + (d ? ' – ' + d : '')); };
(async () => {
  const stamp = Date.now().toString(36);
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: mode === 'mobile' ? { width: 390, height: 800 } : { width: 1280, height: 800 }, colorScheme: mode === 'dark' ? 'dark' : 'light' }); const p = await ctx.newPage();
  const scan = async (name) => { await p.waitForTimeout(700); await p.addScriptTag({ content: AXE }).catch(() => {}); const r = await p.evaluate(async () => await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })); const bad = r.violations.map((v) => `${v.id}(${v.nodes.length})` + (process.env.DBG ? ' ' + v.nodes.map((n) => n.html.slice(0, 140)).join(' | ') : '')); const sc = await p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1); if (sc) bad.push('cuộn-ngang'); if (bad.length) viol[name] = bad; };
  // 1. Văn bản pháp lý khi CHƯA đăng nhập
  await p.goto(BASE + '/terms'); await p.waitForSelector('h1', { timeout: 60000 });
  ok('/terms: tiêu đề + phiên bản', (await p.locator('h1').innerText()) === 'Điều khoản sử dụng dịch vụ' && (await p.getByText(/Phiên bản \d{4}-\d{2}-\d{2}/).count()) === 1);
  ok('/terms: tên đơn vị lấy từ cấu hình, không còn chỗ trống', (await p.getByText('Công ty E2E').count()) > 0 && (await p.getByText('CHƯA KHAI BÁO').count()) === 0);
  ok('/terms: cảnh báo "bản mẫu chưa rà soát" (chưa đặt LEGAL_REVIEWED)', (await p.getByText('bản mẫu chưa được luật sư rà soát').count()) === 1);
  ok('/terms: có 12 mục', (await p.locator('h2').count()) === 12); await scan('terms');
  await p.getByRole('link', { name: 'Chính sách bảo mật' }).click(); await p.waitForURL(/\/privacy$/); await p.waitForSelector('h1:has-text("Chính sách bảo mật")');
  ok('/privacy: nêu rõ bên kiểm soát/bên xử lý dữ liệu', (await p.getByText('bên kiểm soát dữ liệu').count()) > 0 && (await p.getByText('bên xử lý dữ liệu').count()) > 0); await scan('privacy');
  await p.getByRole('link', { name: 'Cam kết dịch vụ & hỗ trợ' }).click(); await p.waitForURL(/\/sla$/); await p.waitForSelector('h1:has-text("Cam kết dịch vụ")');
  ok('/sla: hiện mục tiêu sẵn sàng đã cấu hình (99,5%)', (await p.getByText('99,5%/tháng').count()) > 0); await scan('sla');
  // 2. Trang đăng nhập có liên kết
  await p.goto(BASE + '/login'); await p.waitForSelector('input[type=email]', { timeout: 60000 });
  ok('đăng nhập: có 3 liên kết pháp lý', (await p.getByRole('link', { name: 'Điều khoản' }).count()) === 1 && (await p.getByRole('link', { name: 'Quyền riêng tư' }).count()) === 1 && (await p.getByRole('link', { name: /Hỗ trợ & cam kết/ }).count()) === 1);
  ok('đăng nhập: có liên kết Đăng ký tổ chức mới (đang mở)', (await p.getByRole('link', { name: 'Đăng ký tổ chức mới' }).count()) === 1);
  // 3. Đăng ký phải đồng ý điều khoản
  await p.goto(BASE + '/register'); await p.waitForSelector('text=Tên tổ chức', { timeout: 60000 });
  const email = `e2e-${stamp}@example.test`; const orgName = `E2E văn phòng ${stamp}`;
  await p.getByLabel(/Tên tổ chức/).fill(orgName); await p.getByLabel(/Họ tên người quản trị/).fill('Chủ E2E'); await p.getByLabel('Email').fill(email); await p.getByLabel(/^Mật khẩu/).fill(process.env.E2E_NEWPW || 'Kiemtra' + stamp + '9');
  const submit = p.getByRole('button', { name: 'Đăng ký' });
  ok('chưa tick đồng ý: nút Đăng ký bị khóa', await submit.isDisabled());
  ok('có liên kết tới Điều khoản & Chính sách (mở tab mới)', (await p.locator('a[href="/terms"][target=_blank]').count()) === 1 && (await p.locator('a[href="/privacy"][target=_blank]').count()) === 1);
  await scan('register');
  await p.getByRole('checkbox', { name: /đồng ý/ }).check(); ok('tick đồng ý: nút Đăng ký mở', await submit.isEnabled());
  await submit.click(); await p.waitForSelector('text=Đã tạo tổ chức', { timeout: 30000 }); ok('đăng ký xong: nhắc xác thực email', (await p.getByText('xác thực địa chỉ').count()) > 0);
  ok('DB: lưu phiên bản điều khoản + thời điểm đồng ý', /^\d{4}-\d{2}-\d{2}\|(t|true)$/.test(sql(`select "termsVersion"||'|'||("termsAcceptedAt" is not null) from organizations where name='${orgName}'`)));
  ok('DB: nhật ký ghi việc đồng ý điều khoản', sql(`select count(*) from audit_logs where action='org.register' and summary like '%đồng ý điều khoản%' and "organizationId"=(select id from organizations where name='${orgName}')`) === '1');
  // 4. Gói dịch vụ: khung Cách thanh toán
  await p.goto(BASE + '/login'); await p.fill('input[type=email]', ADMIN); await p.fill('input[type=password]', ADMIN_PW); await p.click('button[type=submit]'); await p.waitForURL(/dashboard|tasks|companies/, { timeout: 60000 });
  await p.goto(BASE + '/billing'); await p.waitForSelector('text=Cách thanh toán', { timeout: 60000 });
  ok('Gói dịch vụ: hiện ngân hàng, số tài khoản, chủ tài khoản đã cấu hình', (await p.getByText('NH E2E').count()) === 1 && (await p.getByText('0123456789').count()) === 1 && (await p.getByText('CONG TY E2E').count()) === 1);
  ok('Gói dịch vụ: hướng dẫn ghi số hóa đơn vào nội dung chuyển khoản', (await p.getByText(/Ghi số hóa đơn/).count()) === 1); await scan('billing');
  console.log('AXE', JSON.stringify(viol)); const badN = Object.values(viol).flat().length; ok('axe + cuộn ngang: không vi phạm', badN === 0, badN ? JSON.stringify(viol) : '');
  await b.close(); const fail = results.filter((r) => !r[1]).length; console.log(`${results.length - fail}/${results.length} đạt`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('LỖI', e.message); process.exit(2); });
