/**
 * V5 Phase 8 – kiểm thử trình duyệt thật: tab "Gửi định kỳ" ở Báo cáo (thêm lịch, bật/tắt, gửi thử, xóa), trang "Tác vụ nền" (tổng quan 7 ngày),
 * kèm axe sáng/tối + mobile. Cần: web (3000) + API (4000) + DB mẫu (admin@demo.local) + psql (PGPASSWORD). Dữ liệu thử tự tạo, được xóa cuối bài.
 * node e2e/v5-phase8.js [dark|mobile]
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
  const had = sql(`select count(*) from report_schedules where "organizationId"='${org}'`); ok('tổ chức mẫu chưa có lịch báo cáo (không đè dữ liệu thật)', had === '0');
  if (had !== '0') process.exit(2);
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: mode === 'mobile' ? { width: 390, height: 800 } : { width: 1280, height: 800 }, colorScheme: mode === 'dark' ? 'dark' : 'light' }); const p = await ctx.newPage();
  const scan = async (name) => { await p.waitForTimeout(700); await p.addScriptTag({ content: AXE }).catch(() => {}); const r = await p.evaluate(async () => await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })); const bad = r.violations.map((v) => `${v.id}(${v.nodes.length})` + (process.env.DBG ? ' ' + v.nodes.map((n) => n.html.slice(0, 140) + ' ' + (n.any[0] && n.any[0].message)).join(' | ') : '')); const sc = await p.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1); if (sc) bad.push('cuộn-ngang'); if (bad.length) viol[name] = bad; };
  const toastGone = () => p.waitForFunction(() => !document.querySelector('[data-sonner-toast]'), null, { timeout: 20000 }).catch(() => {});
  const cleanup = () => { sql(`delete from report_schedules where "organizationId"='${org}'`); sql(`delete from email_outbox where "organizationId"='${org}' and "dedupeKey" like 'rpt:%'`); sql(`delete from notifications where "organizationId"='${org}' and "dedupeKey" like 'rpt:%'`); };
  try {
    await p.goto(BASE + '/login'); await p.fill('input[type=email]', ADMIN); await p.fill('input[type=password]', ADMIN_PW); await p.click('button[type=submit]'); await p.waitForURL(/dashboard|tasks|companies/, { timeout: 120000, waitUntil: 'commit' });
    // 1. Báo cáo → tab Gửi định kỳ
    await p.goto(BASE + '/reports'); await p.getByRole('tab', { name: 'Gửi định kỳ' }).click(); await p.waitForSelector('text=Chưa có lịch gửi báo cáo', { timeout: 30000 }); ok('tab Gửi định kỳ hiện trạng thái trống', true); await scan('reports-schedules-empty');
    await p.getByRole('button', { name: 'Thêm lịch' }).first().click(); const dlg = p.getByRole('dialog'); const nm = 'E2E báo cáo ' + stamp;
    await dlg.getByLabel('Tên lịch').fill(''); ok('thiếu tên: nút Lưu bị khóa', await dlg.getByRole('button', { name: 'Lưu lịch' }).isDisabled());
    await dlg.getByLabel('Tên lịch').fill(nm); await dlg.getByLabel('Tần suất').selectOption('MONTHLY'); await dlg.getByLabel('Ngày trong tháng').selectOption('15'); await dlg.getByLabel(/Giờ gửi/).selectOption('9'); await scan('reports-schedules-dialog');
    await dlg.getByRole('button', { name: 'Lưu lịch' }).click(); await p.waitForSelector('text=Đã tạo lịch gửi báo cáo'); await p.waitForSelector('text=' + nm);
    ok('lịch mới hiện ra: Hằng tháng · ngày 15 · 09:00', (await p.getByText('Hằng tháng · ngày 15 · 09:00').count()) === 1);
    ok('DB: lịch lưu đúng', sql(`select frequency||'/'||"dayOfMonth"||'/'||hour||'/'||active from report_schedules where "organizationId"='${org}' and name='${nm}'`) === 'MONTHLY/15/9/true'); await toastGone();
    await p.getByRole('checkbox', { name: 'Bật lịch ' + nm }).click(); await p.waitForFunction(() => !document.querySelector('input[aria-label^="Bật lịch"]:checked'), null, { timeout: 15000 }); ok('tắt lịch', sql(`select active from report_schedules where "organizationId"='${org}' and name='${nm}'`) === 'f');
    await p.getByRole('checkbox', { name: 'Bật lịch ' + nm }).click(); await p.waitForFunction(() => !!document.querySelector('input[aria-label^="Bật lịch"]:checked'), null, { timeout: 15000 }); ok('bật lại lịch', sql(`select active from report_schedules where "organizationId"='${org}' and name='${nm}'`) === 't');
    await p.getByRole('button', { name: 'Gửi thử ngay' }).click(); await p.waitForSelector('text=Đã gửi thử');
    ok('gửi thử không tính vào lịch (trạng thái lần gần nhất vẫn trống)', sql(`select coalesce("lastStatus",'-') from report_schedules where "organizationId"='${org}' and name='${nm}'`) === '-');
    ok('gửi thử: có thông báo trong ứng dụng', Number(sql(`select count(*) from notifications where "organizationId"='${org}' and "dedupeKey" like 'rpt:%'`)) >= 1); await toastGone(); await scan('reports-schedules-list');
    // 2. Tác vụ nền
    await p.goto(BASE + '/background-jobs'); await p.waitForSelector('text=Báo cáo định kỳ (đang bật)', { timeout: 30000 }); ok('trang Tác vụ nền hiện đủ nhóm', (await p.getByText('AI / OCR').count()) > 0 && (await p.getByText('Sao lưu').count()) > 0);
    ok('nhóm báo cáo định kỳ đếm lịch đang bật (chưa gửi: 1)', (await p.getByText('Chưa gửi: 1').count()) === 1); await scan('background-jobs');
    ok('menu có mục Tác vụ nền', mode === 'mobile' || (await p.getByRole('link', { name: 'Tác vụ nền' }).count()) > 0);
    // 3. Xóa lịch
    await p.goto(BASE + '/reports'); await p.getByRole('tab', { name: 'Gửi định kỳ' }).click(); await p.waitForSelector('text=' + nm); await p.getByRole('button', { name: 'Xóa lịch ' + nm }).click(); await p.getByRole('dialog').getByRole('button', { name: 'Xóa', exact: true }).click(); await p.waitForSelector('text=Đã xóa lịch');
    ok('xóa lịch', sql(`select count(*) from report_schedules where "organizationId"='${org}'`) === '0');
  } finally {
    try { cleanup(); ok('dọn dữ liệu thử', sql(`select count(*) from report_schedules where "organizationId"='${org}'`) === '0'); } catch (e) { ok('dọn dữ liệu thử', false, e.message); }
  }
  console.log('AXE', JSON.stringify(viol)); const badN = Object.values(viol).flat().length; ok('axe + cuộn ngang: không vi phạm', badN === 0, badN ? JSON.stringify(viol) : '');
  await b.close(); const fail = results.filter((r) => !r[1]).length; console.log(`${results.length - fail}/${results.length} đạt`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('LỖI', e.message); process.exit(2); });
