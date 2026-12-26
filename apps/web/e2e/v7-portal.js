/**
 * V7 – Cổng khách hàng: mời → kích hoạt → khách gửi yêu cầu và chứng từ → nhân viên trả lời, chia sẻ → khách nhận.
 * Cần: API :4000, web :3000, NODE_PATH (playwright, axe-core), locale UTF-8 (LANG=C.UTF-8, để kiểm tra tên file tiếng Việt khi tải).
 * Tài khoản nhân viên: EMAIL / PASSWORD (mặc định tài khoản demo).
 * Đối số: light (mặc định) | dark | mobile (khung điện thoại cho phần của khách).
 */
const { chromium, devices } = require('playwright');
const crypto = require('crypto');
const fs = require('fs');
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const WEB = process.env.BASE || 'http://localhost:3000';
const run = Date.now().toString(36);
const clientEmail = `kh-${run}@khach.local`;
const PW = `Aa1${crypto.randomBytes(9).toString('hex')}`;
const mode = process.argv[2] || 'light';
const SHOTS = process.env.SHOTS;
let ok = 0, bad = 0;
const check = (name, cond, extra = '') => { if (cond) { ok++; console.log('  ✓', name); } else { bad++; console.log('  ✗', name, extra); } };

(async () => {
  const browser = await chromium.launch();
  const scheme = mode === 'dark' ? 'dark' : 'light';
  const staffCtx = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: scheme });
  const clientCtx = await browser.newContext(mode === 'mobile' ? { ...devices['iPhone 13'], defaultBrowserType: undefined } : { viewport: { width: 1100, height: 850 }, colorScheme: scheme });
  const staff = await staffCtx.newPage(); const client = await clientCtx.newPage();
  const errors = [];
  for (const p of [staff, client]) p.on('pageerror', (e) => errors.push(e.message));
  const axe = async (pg, label) => {
    await pg.waitForTimeout(500);
    await pg.addScriptTag({ content: AXE });
    const r = await pg.evaluate(() => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } }));
    check(`axe sạch: ${label}`, r.violations.length === 0, r.violations.map((v) => `${v.id} ${v.nodes[0].target}`).join('; '));
  };
  const fits = async (pg, label) => check(`không tràn ngang: ${label}`, await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  const shot = async (pg, name) => { if (SHOTS) await pg.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };

  // ── nhân viên mời khách ──
  await staff.goto(`${WEB}/login`);
  await staff.fill('input[type=email]', process.env.EMAIL || 'admin@demo.local');
  await staff.fill('input[type=password]', process.env.PASSWORD || 'Demo@12345678');
  await staff.click('button[type=submit]');
  await staff.waitForURL(/dashboard|companies|tasks/, { timeout: 60000 });
  await staff.goto(`${WEB}/companies`);
  const href = await staff.locator('a[href^="/companies/"]').first().getAttribute('href');
  await staff.goto(`${WEB}${href}?tab=portal`);
  await staff.getByRole('button', { name: 'Mời người dùng' }).click();
  await staff.getByLabel('Họ tên').fill('Nguyễn Thị Kế');
  await staff.getByRole('dialog').getByLabel('Email').fill(clientEmail);
  await staff.getByRole('button', { name: 'Gửi lời mời' }).click();
  const link = await staff.getByRole('textbox', { name: 'Liên kết kích hoạt' }).inputValue();
  check('mời khách và nhận liên kết kích hoạt', link.includes('/portal/accept?token='), link);
  await axe(staff, 'tab Cổng khách hàng (hộp liên kết)'); await shot(staff, 'nv-moi');
  await staff.getByRole('dialog').getByRole('button', { name: 'Đóng' }).last().click();

  // ── khách kích hoạt và đăng nhập ──
  await client.goto(link.replace(/^https?:\/\/[^/]+/, WEB));
  await client.getByLabel('Mật khẩu', { exact: false }).first().fill(PW);
  await client.getByLabel('Nhập lại mật khẩu').fill(PW);
  await axe(client, 'kích hoạt');
  await client.getByRole('button', { name: 'Kích hoạt tài khoản' }).click();
  await client.getByRole('link', { name: 'Đăng nhập Cổng khách hàng' }).click();
  await client.getByLabel('Email').fill(clientEmail);
  await axe(client, 'đăng nhập khách');
  await client.getByLabel('Mật khẩu').fill('SaiMatKhau12345');
  await client.getByRole('button', { name: 'Đăng nhập' }).click();
  await client.getByRole('alert').filter({ hasText: 'không đúng' }).waitFor();
  check('sai mật khẩu báo lỗi', true);
  await client.getByLabel('Mật khẩu').fill(PW);
  await client.getByRole('button', { name: 'Đăng nhập' }).click();
  await client.getByRole('heading', { name: /Xin chào Nguyễn Thị Kế/ }).waitFor();
  check('khách vào được trang tổng quan', true);
  await axe(client, 'tổng quan'); await fits(client, 'tổng quan'); await shot(client, 'kh-tong-quan');
  await client.reload();
  await client.getByRole('heading', { name: /Xin chào/ }).waitFor();
  check('tải lại trang vẫn giữ phiên', true);

  // ── khách gửi yêu cầu + chứng từ ──
  const nav = (n) => client.getByRole('navigation', { name: 'Cổng khách hàng' }).getByRole('link', { name: n }).click();
  await nav('Yêu cầu');
  await client.getByRole('button', { name: 'Gửi yêu cầu mới' }).click();
  await client.getByLabel('Tiêu đề').fill(`Hỏi về thuế GTGT ${run}`);
  await client.getByLabel('Nội dung').fill('Nhờ kiểm tra giúp hóa đơn đầu vào.');
  await client.getByRole('dialog').getByRole('button', { name: 'Gửi' }).click();
  await client.getByRole('heading', { name: `Hỏi về thuế GTGT ${run}` }).waitFor();
  await client.getByLabel('Chọn file để gửi').setInputFiles({ name: `Bảng kê ${run}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from(`%PDF-1.4\n${run}\n%%EOF`) });
  await client.getByText(`Bảng kê ${run}.pdf`).waitFor();
  check('gửi chứng từ tên tiếng Việt giữ đúng tên', true);
  await axe(client, 'chi tiết yêu cầu'); await fits(client, 'chi tiết yêu cầu'); await shot(client, 'kh-yeu-cau');
  const requestUrl = client.url();

  // ── nhân viên trả lời ──
  await staff.goto(`${WEB}/requests?open=${new URL(requestUrl).searchParams.get('id')}`);
  const drawer = staff.getByRole('dialog', { name: 'Chi tiết yêu cầu' });
  await drawer.getByText(`Bảng kê ${run}.pdf`).waitFor();
  check('nhân viên thấy tài liệu khách gửi', true);
  await drawer.getByLabel('Trả lời khách').fill('Vui lòng gửi thêm sao kê ngân hàng.');
  await drawer.getByRole('checkbox').check();
  await drawer.getByRole('button', { name: 'Gửi trả lời' }).click();
  await drawer.getByText('Vui lòng gửi thêm sao kê ngân hàng.').waitFor();
  await axe(staff, 'ngăn chi tiết yêu cầu'); await shot(staff, 'nv-yeu-cau');

  await client.reload();
  await client.getByText('Vui lòng gửi thêm sao kê ngân hàng.').waitFor();
  check('khách thấy trả lời', true);
  check('trạng thái chuyển sang Chờ bạn bổ sung', await client.getByText('Chờ bạn bổ sung').isVisible());
  await client.getByLabel('Nội dung trả lời').fill('Em gửi sau nhé.');
  await client.getByRole('button', { name: 'Gửi', exact: true }).click();
  await client.getByText('Em gửi sau nhé.').waitFor();
  check('khách trả lời được', true);

  // ── nhân viên xác nhận rồi chia sẻ một tài liệu ──
  await staff.goto(`${WEB}/documents`);
  await staff.getByPlaceholder(/Tìm/).first().fill(`Bảng kê ${run}`);
  await staff.getByRole('button', { name: `Bảng kê ${run}.pdf`, exact: true }).waitFor();
  check('danh sách tài liệu gắn nhãn Khách gửi', await staff.getByText('Khách gửi').first().isVisible());
  await shot(staff, 'nv-tai-lieu');

  await nav('Tài liệu');
  await client.getByText(`Bảng kê ${run}.pdf`).waitFor();
  const [dl] = await Promise.all([client.waitForEvent('download'), client.getByRole('button', { name: `Tải Bảng kê ${run}.pdf` }).click()]);
  check('khách tải lại được file đã gửi', dl.suggestedFilename().endsWith('.pdf'), dl.suggestedFilename());
  await axe(client, 'tài liệu'); await fits(client, 'tài liệu'); await shot(client, 'kh-tai-lieu');
  await nav('Tiến độ'); await client.getByRole('heading', { name: 'Tiến độ hồ sơ' }).waitFor();
  await axe(client, 'tiến độ'); await fits(client, 'tiến độ'); await shot(client, 'kh-tien-do');
  await nav('Tài khoản'); await client.getByRole('heading', { name: 'Tài khoản', exact: true }).waitFor();
  await axe(client, 'tài khoản'); await fits(client, 'tài khoản');

  // ── đăng xuất ──
  await client.getByRole('button', { name: 'Đăng xuất' }).click();
  await client.getByRole('button', { name: 'Đăng nhập' }).waitFor();
  await client.goto(`${WEB}/portal/documents`);
  await client.getByRole('button', { name: 'Đăng nhập' }).waitFor();
  check('đăng xuất xong không xem lại được', client.url().endsWith('/portal/login'), client.url());

  // tài khoản khách đăng nhập nhầm trang nhân viên được chỉ đường
  await client.goto(`${WEB}/login`);
  await client.getByLabel('Email').fill(clientEmail); await client.getByLabel('Mật khẩu').fill(PW);
  await client.getByRole('button', { name: 'Đăng nhập' }).click();
  await client.getByRole('link', { name: 'Mở Cổng khách hàng' }).waitFor();
  check('trang nhân viên chỉ đường sang Cổng khách hàng', true);

  check('không có lỗi JavaScript trên trang', errors.length === 0, errors.join(' | '));
  await browser.close();
  console.log(`\n${ok} đạt, ${bad} lỗi (${mode})`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
