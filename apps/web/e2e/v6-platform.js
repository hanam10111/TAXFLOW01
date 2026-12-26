/**
 * V6 – Trang quản trị nền tảng, xóa vĩnh viễn tổ chức, đồng ý điều khoản. Chạy trên CSDL thử (taxflow_ui).
 * Cần: API :4000, web :3000, biến PGPASSWORD, NODE_PATH, E2E_DATABASE_URL (CSDL taxflow_ui); API đã build (dist/cli/create-platform-admin.js).
 */
const { chromium, devices } = require('playwright');
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const runAxe = async (pg, sel) => { await pg.addScriptTag({ content: AXE }); return pg.evaluate(async (s) => window.axe.run(s ? { include: [s] } : document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } }), sel || null); };

const WEB = 'http://localhost:3000';
const run = Date.now().toString(36);
const PW = `Aa1${crypto.randomBytes(9).toString('hex')}`;
const paEmail = `pa-${run}@e2e.local`;
const owner = `chu-${run}@e2e.local`;
const orgName = `Tổ chức E2E ${run}`;
const sql = (q) => execFileSync('psql', ['-h', 'localhost', '-U', 'taxflow', '-d', 'taxflow_ui', '-Atc', q]).toString().trim();
let ok = 0, bad = 0;
const check = (name, cond, extra = '') => { if (cond) { ok++; console.log('  ✓', name); } else { bad++; console.log('  ✗', name, extra); } };

(async () => {
  execFileSync('node', ['dist/cli/create-platform-admin.js'], { cwd: path.join(__dirname, '../../api'), stdio: 'pipe', env: { ...process.env, PLATFORM_ADMIN_EMAIL: paEmail, PLATFORM_ADMIN_PASSWORD: PW, DATABASE_URL: process.env.E2E_DATABASE_URL || process.env.DATABASE_URL, REDIS_URL: process.env.REDIS_URL || 'redis://localhost:6379', JWT_SECRET: process.env.JWT_SECRET || crypto.randomBytes(24).toString('hex') } });
  const browser = await chromium.launch();
  const mode = process.argv[2] || 'light';
  const opts = mode === 'mobile' ? { ...devices['iPhone 13'], defaultBrowserType: undefined } : { viewport: { width: 1280, height: 900 }, colorScheme: mode === 'dark' ? 'dark' : 'light' };
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const axe = async (label) => {
    await page.waitForTimeout(350);
    const r = await runAxe(page);
    check(`axe sạch: ${label}`, r.violations.length === 0, r.violations.map((v) => `${v.id} ${v.nodes[0].target}`).join('; '));
  };
  const noOverflow = async (label) => check(`không tràn ngang: ${label}`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  const dialog = () => page.getByRole('dialog');
  const tab = (n) => page.getByRole('tab', { name: n }).click();
  // Trên điện thoại thông báo nổi nằm đè nút ở đáy cửa sổ → đóng như người dùng vẫn làm.
  const closeToasts = async () => { for (let i = 0; i < 10 && (await page.locator('[data-sonner-toast]').count()); i++) { await page.locator('[data-sonner-toast] [data-close-button]').first().click({ timeout: 2000 }).catch(() => {}); await page.waitForTimeout(400); } };

  await page.goto(`${WEB}/platform`);
  await page.getByLabel('Email quản trị').fill(paEmail);
  await page.getByLabel('Mật khẩu').fill('SaiMatKhau12345');
  await page.getByRole('button', { name: 'Đăng nhập quản trị' }).click();
  await page.getByRole('alert').filter({ hasText: 'không đúng' }).waitFor();
  check('sai mật khẩu báo lỗi', true);
  await axe('đăng nhập');
  await page.getByLabel('Mật khẩu').fill(PW);
  await page.getByRole('button', { name: 'Đăng nhập quản trị' }).click();
  await page.getByText('Sẵn sàng bán').waitFor({ timeout: 60000 });
  await page.getByText('Đang trả tiền').waitFor();
  check('đăng nhập, thấy tổng quan và mục sẵn sàng bán', true);
  await axe('tổng quan'); await noOverflow('tổng quan');

  // gói
  await tab('Gói dịch vụ');
  await page.getByRole('button', { name: /^Sửa gói/ }).first().click();
  await dialog().getByRole('button', { name: 'Lưu gói' }).click();
  await page.getByText('Đã lưu gói.').waitFor();
  check('sửa và lưu gói', true);
  await axe('gói'); await noOverflow('gói');

  // tạo tổ chức
  await tab('Tổ chức & thu tiền');
  await page.getByRole('button', { name: 'Tạo tổ chức' }).click();
  await dialog().getByLabel('Tên tổ chức').fill(orgName);
  await dialog().getByLabel('Họ tên chủ tổ chức').fill('Chủ E2E');
  await dialog().getByLabel('Email chủ tổ chức').fill(owner);
  await dialog().getByRole('button', { name: 'Tạo & gửi lời mời' }).click();
  await page.getByLabel('Tìm tổ chức').fill(orgName);
  await page.getByRole('button', { name: 'Tìm', exact: true }).click();
  await page.getByRole('button', { name: `Quản lý ${orgName}` }).click();
  check('tạo tổ chức và mở chi tiết', true);
  const orgId = sql(`select id from organizations where name='${orgName}'`);

  // hóa đơn → thu tiền
  await dialog().getByLabel('Lập hóa đơn cho gói').selectOption({ index: 2 });
  await dialog().getByLabel('Số tiền (đ)').fill('490000');
  await dialog().getByRole('button', { name: 'Lập hóa đơn', exact: true }).click();
  await dialog().getByRole('button', { name: /^Ghi nhận đã thu/ }).waitFor();
  await axe('chi tiết tổ chức'); await noOverflow('chi tiết tổ chức');
  await dialog().getByRole('button', { name: /^Ghi nhận đã thu/ }).click();
  await dialog().getByLabel('Mã giao dịch ngân hàng').fill('FT-E2E');
  await dialog().getByRole('button', { name: 'Xác nhận đã thu' }).click();
  await dialog().getByText('Đã thu', { exact: true }).waitFor();
  check('ghi nhận thanh toán → thuê bao hoạt động', sql(`select status from subscriptions where "organizationId"='${orgId}'`) === 'ACTIVE');

  // tạm ngưng → điều kiện xóa → xóa
  await closeToasts();
  await dialog().getByRole('button', { name: 'Kiểm tra điều kiện xóa…' }).click();
  await dialog().getByText('Tổ chức phải được tạm ngưng trước.').waitFor();
  check('chưa tạm ngưng thì không cho xóa', true);
  await dialog().getByRole('button', { name: 'Đóng' }).last().click();
  await dialog().getByRole('button', { name: 'Tạm ngưng', exact: true }).click();
  await dialog().getByLabel('Lý do tạm ngưng').fill('Khách yêu cầu chấm dứt');
  await dialog().getByRole('button', { name: 'Tạm ngưng', exact: true }).click();
  await dialog().getByRole('button', { name: 'Mở lại' }).waitFor();
  await closeToasts();
  await dialog().getByRole('button', { name: 'Kiểm tra điều kiện xóa…' }).click();
  await dialog().getByText(/Phải chờ đủ 7 ngày/).waitFor();
  check('mới tạm ngưng thì phải chờ 7 ngày', true);
  await dialog().getByRole('button', { name: 'Đóng' }).last().click();
  sql(`update organizations set "suspendedAt" = now() - interval '8 days' where id='${orgId}'`);
  await dialog().getByRole('button', { name: 'Kiểm tra điều kiện xóa…' }).click();
  await dialog().getByLabel(/Gõ lại tên tổ chức/).fill('sai');
  check('gõ sai tên thì nút xóa khóa', await dialog().getByRole('button', { name: 'Xóa vĩnh viễn' }).isDisabled());
  await dialog().getByLabel(/Gõ lại tên tổ chức/).fill(orgName);
  await dialog().getByLabel(/Lý do/).fill('Khách yêu cầu xóa theo phiếu E2E');
  await dialog().getByLabel('Mật khẩu quản trị của bạn').fill('SaiMatKhau12345');
  await axe('xác nhận xóa'); await noOverflow('xác nhận xóa');
  await dialog().getByRole('button', { name: 'Xóa vĩnh viễn' }).click();
  await page.getByText('Mật khẩu quản trị không đúng.').waitFor();
  check('sai mật khẩu xác nhận: không xóa, không mất phiên', sql(`select count(*) from organizations where id='${orgId}'`) === '1' && await dialog().isVisible());
  await closeToasts();
  await dialog().getByLabel('Mật khẩu quản trị của bạn').fill(PW);
  await dialog().getByRole('button', { name: 'Xóa vĩnh viễn' }).click();
  await page.getByText('Đã xóa vĩnh viễn tổ chức.').waitFor();
  check('xóa vĩnh viễn tổ chức thử', sql(`select count(*) from organizations where id='${orgId}'`) === '0' && sql(`select count(*) from users where "organizationId"='${orgId}'`) === '0');

  await tab('Hỗ trợ'); await page.getByText('Phiếu hỗ trợ khách gửi').waitFor(); await axe('hỗ trợ'); await noOverflow('hỗ trợ');
  await tab('Hệ thống'); await page.getByText(`XÓA VĨNH VIỄN tổ chức "${orgName}"`, { exact: false }).waitFor();
  check('nhật ký quản trị ghi việc xóa', true);
  await axe('hệ thống'); await noOverflow('hệ thống');
  await tab('Bảo mật'); await page.getByRole('button', { name: 'Bật xác thực 2 bước' }).click();
  await page.getByAltText('Mã QR cài đặt xác thực 2 bước').waitFor(); check('hiện mã QR cài đặt 2 bước', true);
  await axe('bảo mật'); await noOverflow('bảo mật');
  await page.getByRole('button', { name: 'Đăng xuất', exact: true }).click();
  await page.getByLabel('Email quản trị').waitFor(); check('đăng xuất', true);

  // ── đồng ý điều khoản ở phía tổ chức
  const t = await ctx.newPage();
  t.on('pageerror', (e) => errors.push(e.message));
  await t.goto(`${WEB}/login`);
  await t.getByLabel('Email').fill('admin@demo.local');
  await t.getByLabel('Mật khẩu').fill('Demo@12345678');
  await t.getByRole('button', { name: 'Đăng nhập' }).click();
  await t.waitForURL('**/dashboard', { timeout: 60000 });
  const demo = sql(`select "organizationId" from users where email='admin@demo.local'`);
  const had = sql(`select count(*) from subscriptions where "organizationId"='${demo}'`);
  if (had === '0') sql(`insert into subscriptions (id, "organizationId", "planKey", status, "billingCycle", "cancelAtPeriodEnd", "currentPeriodEnd", "createdAt", "updatedAt") select gen_random_uuid(), '${demo}', key, 'ACTIVE', 'MONTHLY', false, now() + interval '200 days', now(), now() from plans where key <> 'trial' limit 1`);
  sql(`update organizations set "termsVersion"=null, "termsAcceptedAt"=null where id='${demo}'`);
  try {
    await t.reload();
    const region = t.getByRole('region', { name: 'Đồng ý điều khoản' });
    await region.waitFor({ timeout: 60000 });
    check('tổ chức thuê bao thấy lời mời đồng ý điều khoản', await region.getByRole('button', { name: 'Đồng ý' }).isDisabled());
    await t.waitForTimeout(600);
    const r = await runAxe(t, '[aria-label="Đồng ý điều khoản"]');
    check('axe sạch: banner điều khoản', r.violations.length === 0, r.violations.map((v) => v.id).join());
    await region.getByRole('checkbox').check();
    await region.getByRole('button', { name: 'Đồng ý' }).click();
    await region.waitFor({ state: 'detached' });
    check('đồng ý xong thì ẩn và được ghi lại', sql(`select "termsVersion" is not null from organizations where id='${demo}'`) === 't');
  } finally {
    if (had === '0') sql(`delete from subscriptions where "organizationId"='${demo}'`);
  }
  check('không có lỗi JavaScript trên trang', errors.length === 0, errors.join('; '));
  await browser.close();
  console.log(`\n[${mode}] ${ok} đạt, ${bad} lỗi`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('LỖI:', e.message.split('\n').slice(0, 20).join('\n')); process.exit(1); });
