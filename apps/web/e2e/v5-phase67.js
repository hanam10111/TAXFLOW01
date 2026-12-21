/**
 * V5 Phase 6–7 – kiểm thử trình duyệt thật: biểu ngữ thuê bao, trang Gói dịch vụ (mức sử dụng, đổi gói, hóa đơn), phiếu hỗ trợ (tạo, trả lời,
 * ghi chú nội bộ, đổi trạng thái, đóng), kho hướng dẫn (thêm/xem/xóa), chặn thêm mới khi hết hạn; kèm axe sáng/tối + mobile.
 * Cần: web (3000) + API (4000) + DB dữ liệu mẫu (admin@demo.local) + psql (PGPASSWORD). Dữ liệu thử tự tạo, được xóa cuối bài.
 * node e2e/v5-phase67.js [dark|mobile]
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
  const org = sql(`select id from users where email='${ADMIN}' limit 1`.replace('select id', 'select "organizationId"'));
  ok('tìm được tổ chức mẫu', /^[0-9a-f-]{36}$/.test(org));
  const had = sql(`select count(*) from subscriptions where "organizationId"='${org}'`); ok('tổ chức mẫu chưa có thuê bao (không đè dữ liệu thật)', had === '0');
  if (had !== '0') process.exit(2);
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: mode === 'mobile' ? { width: 390, height: 800 } : { width: 1280, height: 800 }, colorScheme: mode === 'dark' ? 'dark' : 'light' }); const p = await ctx.newPage();
  const scan = async (name) => { await p.waitForTimeout(700); await p.addScriptTag({ content: AXE }).catch(() => {}); const r = await p.evaluate(async () => await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })); const bad = r.violations.map((v) => `${v.id}(${v.nodes.length})` + (process.env.DBG ? ' ' + v.nodes.map((n) => n.html.slice(0, 140) + ' ' + (n.any[0] && n.any[0].message)).join(' | ') : '')); const sc = await p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1); if (sc) bad.push('cuộn-ngang'); if (bad.length) viol[name] = bad; };
  const toastGone = () => p.waitForFunction(() => !document.querySelector('[data-sonner-toast]'), null, { timeout: 20000 }).catch(() => {});
  const cleanup = () => {
    sql(`delete from subscriptions where "organizationId"='${org}'`); sql(`delete from billing_invoices where "organizationId"='${org}'`);
    sql(`delete from support_tickets where "organizationId"='${org}'`); sql(`delete from kb_articles where "organizationId"='${org}'`);
    sql(`delete from counters where "organizationId"='${org}' and key in ('TICKET','BILLING_INVOICE')`);
    sql(`delete from notifications where "organizationId"='${org}' and (title like 'Phiếu hỗ trợ mới%' or title like 'Phản hồi mới ở phiếu%')`);
  };
  try {
    // Dữ liệu thử: thuê bao dùng thử còn 5 ngày + một hóa đơn chờ thanh toán
    sql(`insert into subscriptions ("organizationId","planKey",status,"billingCycle","trialEndsAt","updatedAt") values ('${org}','trial','TRIALING','MONTHLY', now() + interval '5 days', now())`);
    sql(`insert into billing_invoices ("organizationId",number,"planKey","billingCycle","periodStart","periodEnd",amount,status,"dueDate") values ('${org}','HD-E2E-${stamp}','starter','MONTHLY',now(),now() + interval '1 month',490000,'OPEN', now() + interval '7 days')`);
    await p.goto(BASE + '/login'); await p.fill('input[type=email]', ADMIN); await p.fill('input[type=password]', ADMIN_PW); await p.click('button[type=submit]'); await p.waitForURL(/dashboard|tasks|companies/, { timeout: 120000, waitUntil: 'commit' });
    await p.goto(BASE + '/dashboard'); await p.waitForSelector('text=Dùng thử còn 5 ngày', { timeout: 30000 }); ok('biểu ngữ nhắc dùng thử hiện ra', true);
    // 1. Gói dịch vụ
    await p.goto(BASE + '/billing'); await p.waitForSelector('text=Mức sử dụng'); ok('trang Gói dịch vụ hiện gói Dùng thử + mức sử dụng', (await p.getByText('Gói Dùng thử').count()) > 0 && (await p.getByText('Người dùng', { exact: true }).count()) > 0);
    ok('hóa đơn chờ thanh toán hiện trong bảng', (await p.getByText('HD-E2E-' + stamp).count()) === 1);
    await scan('billing');
    await p.getByRole('button', { name: 'Chọn gói' }).first().click(); await p.waitForSelector('text=Gửi yêu cầu đổi / gia hạn gói'); await scan('billing-modal');
    await p.getByRole('button', { name: 'Gửi yêu cầu' }).click(); await p.waitForSelector('text=Đã gửi yêu cầu (phiếu'); ok('gửi yêu cầu đổi gói → tạo phiếu hỗ trợ', true);
    await p.waitForTimeout(5500);
    // 2. Phiếu hỗ trợ
    await p.goto(BASE + '/support'); await p.waitForSelector('text=Yêu cầu đổi gói sang', { timeout: 30000 }).catch(() => {}); ok('phiếu yêu cầu đổi gói có trong danh sách', (await p.getByText('Yêu cầu đổi gói sang').count()) > 0);
    await p.getByRole('button', { name: 'Gửi phiếu hỗ trợ' }).click(); await p.waitForSelector('text=Mô tả vấn đề');
    const subj = 'Không xuất được báo cáo ' + stamp; await p.getByLabel('Tiêu đề').fill(subj); await p.getByLabel('Mô tả vấn đề').fill('Bấm xuất Excel nhưng không thấy file tải về.'); await scan('support-form');
    await p.getByRole('button', { name: 'Gửi phiếu', exact: true }).click(); await p.waitForSelector('text=Đã gửi phiếu TK-'); ok('tạo phiếu hỗ trợ', true);
    await p.waitForSelector('role=dialog >> text=' + subj); await toastGone(); await scan('support-ticket');
    await p.getByLabel('Nội dung phản hồi').fill('Đã nhận, đang kiểm tra giúp bạn.'); await p.getByRole('button', { name: 'Gửi', exact: true }).click(); await p.waitForSelector('text=Đã nhận, đang kiểm tra giúp bạn.'); ok('trả lời phiếu', true);
    await p.getByLabel('Nội dung phản hồi').fill('Nội bộ: nghi lỗi cache.'); await p.getByLabel(/Ghi chú nội bộ/).check(); await p.getByRole('button', { name: 'Gửi', exact: true }).click(); await p.waitForSelector('text=Nội bộ: nghi lỗi cache.'); ok('ghi chú nội bộ hiện cho người xử lý', (await p.getByText('Ghi chú nội bộ', { exact: false }).count()) > 0);
    await p.getByLabel('Trạng thái', { exact: true }).selectOption('RESOLVED'); await p.waitForSelector('text=Đã cập nhật phiếu'); await p.waitForFunction(() => document.querySelector('select[aria-label="Trạng thái"]')?.value === 'RESOLVED', null, { timeout: 8000 }).catch(() => {}); ok('đổi trạng thái phiếu', (await p.getByLabel('Trạng thái', { exact: true }).inputValue()) === 'RESOLVED');
    await p.waitForTimeout(5500);
    await p.getByRole('button', { name: 'Đóng phiếu' }).click(); await p.getByRole('button', { name: 'Xác nhận' }).click(); await p.waitForSelector('text=Phiếu đã đóng'); ok('đóng phiếu → không nhận phản hồi thêm', (await p.getByLabel('Nội dung phản hồi').count()) === 0);
    await p.waitForTimeout(5500);
    // 3. Hướng dẫn
    await p.goto(BASE + '/support?tab=kb'); await p.waitForSelector('text=Hướng dẫn'); await p.getByRole('button', { name: 'Thêm bài' }).click(); await p.waitForSelector('text=Thêm bài hướng dẫn');
    const kbt = 'Quy ước đặt tên file ' + stamp; const dlg = p.getByRole('dialog'); await dlg.getByLabel('Tiêu đề').fill(kbt); await dlg.getByLabel('Chuyên mục').fill('Quy trình'); await dlg.getByLabel('Nội dung').fill('MST_TenCongTy_Thang.pdf'); await dlg.getByLabel(/Xuất bản/).check(); await scan('kb-form');
    await dlg.getByRole('button', { name: 'Lưu', exact: true }).click(); await p.waitForSelector('text=Đã lưu bài viết'); ok('thêm bài hướng dẫn', (await p.getByText(kbt).count()) > 0);
    await p.getByText(kbt).first().click(); await p.waitForSelector('text=MST_TenCongTy_Thang.pdf'); ok('mở xem bài hướng dẫn', true); await toastGone(); await scan('kb-view'); await p.keyboard.press('Escape');
    await p.waitForTimeout(5500);
    // 4. Hết hạn: biểu ngữ báo động + API chặn thêm mới nhưng vẫn đọc được
    sql(`update subscriptions set status='EXPIRED' where "organizationId"='${org}'`);
    await p.waitForTimeout(300); await p.goto(BASE + '/billing'); await p.waitForSelector('text=Thuê bao không còn hiệu lực', { timeout: 30000 }); ok('trang Gói dịch vụ báo thuê bao hết hạn', true); await scan('billing-expired');
    const tok = (await (await ctx.request.post(BASE + '/api/auth/login', { data: { email: ADMIN, password: ADMIN_PW } })).json()).accessToken; const H = { Authorization: 'Bearer ' + tok };
    const add = await ctx.request.post(BASE + '/api/companies', { headers: H, data: { name: 'Không được thêm ' + stamp, taxCode: '9' + String(Date.now()).slice(-9) } }); const body = await add.json();
    ok('hết hạn: thêm doanh nghiệp bị chặn 402', add.status() === 402 && body.code === 'SUBSCRIPTION_INACTIVE', add.status() + ' ' + body.code);
    const rd = await ctx.request.get(BASE + '/api/companies?pageSize=1', { headers: H }); ok('hết hạn: vẫn xem được dữ liệu', rd.status() === 200);
  } finally {
    try { cleanup(); ok('dọn dữ liệu thử', sql(`select count(*) from support_tickets where "organizationId"='${org}'`) === '0' && sql(`select count(*) from subscriptions where "organizationId"='${org}'`) === '0'); } catch (e) { ok('dọn dữ liệu thử', false, e.message); }
  }
  console.log('AXE', JSON.stringify(viol)); const badN = Object.values(viol).flat().length; ok('axe + cuộn ngang: không vi phạm', badN === 0, badN ? JSON.stringify(viol) : '');
  await b.close(); const fail = results.filter((r) => !r[1]).length; console.log(`${results.length - fail}/${results.length} đạt`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('LỖI', e.message); process.exit(2); });
