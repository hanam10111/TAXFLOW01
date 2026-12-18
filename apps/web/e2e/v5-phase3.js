/**
 * V5 Phase 3 – kiểm thử trình duyệt thật: tab Chi nhánh (thêm/lỗi MST/đóng/xóa), hộp thoại xóa DN có tải bản sao hồ sơ (ZIP),
 * mốc hạn luật định bắt buộc căn cứ pháp lý (lịch), nút cài vai trò mẫu; kèm quét axe sáng/tối + mobile.
 * Cần: web (3000) + API (4000) + DB dữ liệu mẫu (đăng nhập admin@demo.local).  node e2e/v5-phase3.js [dark|mobile]
 * Dữ liệu thử tự tạo (chi nhánh, hạn) được xóa cuối bài; không xóa doanh nghiệp.
 */
const { chromium } = require('playwright'); const fs = require('fs');
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const BASE = process.env.BASE || 'http://localhost:3000';
const ADMIN = process.env.EMAIL || 'admin@demo.local', ADMIN_PW = process.env.PASSWORD || 'Demo@12345678';
const mode = process.argv[2]; const results = []; const viol = {};
const ok = (n, c, d = '') => { results.push([n, !!c]); console.log((c ? 'PASS ' : 'FAIL ') + n + (d ? ' – ' + d : '')); };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ acceptDownloads: true, viewport: mode === 'mobile' ? { width: 390, height: 800 } : { width: 1280, height: 800 }, colorScheme: mode === 'dark' ? 'dark' : 'light' }); const p = await ctx.newPage();
  const scan = async (name) => { await p.waitForTimeout(700); await p.addScriptTag({ content: AXE }).catch(() => {}); const r = await p.evaluate(async () => await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })); viol[name] = r.violations.map((v) => v.id + ':' + v.nodes.length); if (mode !== 'mobile') { const sc = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2); if (sc) viol[name].push('h-scroll'); } };
  const stamp = Date.now().toString(36);
  await p.goto(BASE + '/login'); await p.fill('input[type=email]', ADMIN); await p.fill('input[type=password]', ADMIN_PW); await p.click('button[type=submit]'); await p.waitForURL(/dashboard|tasks|companies/, { timeout: 120000, waitUntil: 'commit' });
  // 1. Tab Chi nhánh
  await p.goto(BASE + '/companies'); await p.waitForSelector('a[href^="/companies/"]'); const href = await p.locator('a[href^="/companies/"]').first().getAttribute('href'); const url = BASE + href;
  await p.goto(url + '?tab=branches'); await p.waitForSelector('text=Chi nhánh & địa điểm kinh doanh'); ok('mở được tab Chi nhánh', true); await scan('chi-nhanh');
  const name = 'Chi nhánh thử ' + stamp;
  await p.getByRole('button', { name: 'Thêm chi nhánh' }).click(); await p.getByLabel('Tên chi nhánh').fill(name); await p.getByLabel('Mã số thuế đơn vị phụ thuộc').fill('1234567890123'); await scan('chi-nhanh-form');
  await p.getByRole('button', { name: 'Lưu', exact: true }).click(); await p.waitForSelector('[role=dialog] [role=alert], form [role=alert], [role=dialog] p[role=alert]'); ok('MST đơn vị phụ thuộc sai 10 số đầu bị từ chối', /10 số đầu|mã số thuế/i.test(await p.locator('p[role=alert]').first().textContent()));
  await p.getByLabel('Mã số thuế đơn vị phụ thuộc').fill(''); await p.getByLabel('Tỉnh / thành phố').fill('Hà Nội'); await p.getByRole('button', { name: 'Lưu', exact: true }).click();
  await p.waitForSelector('text=' + name); ok('thêm chi nhánh thành công, hiện trong danh sách có mã tự sinh', /CN\d{3}/.test(await p.locator('li', { hasText: name }).textContent()));
  await p.waitForTimeout(5500); // chờ thông báo tự tắt
  await p.locator('li', { hasText: name }).getByRole('button', { name: 'Đóng', exact: true }).click(); await p.waitForSelector('li:has-text("' + name + '") >> text=Đã đóng'); ok('đóng chi nhánh hiện nhãn "Đã đóng"', true); await p.waitForTimeout(5500);
  // 2. Hộp thoại xóa DN
  await p.getByRole('button', { name: 'Xóa', exact: true }).first().click(); await p.waitForSelector('text=Bản sao hồ sơ trước khi xóa'); await scan('xoa-doanh-nghiep');
  const del = p.getByRole('button', { name: 'Chuyển vào thùng rác' }); ok('chưa tải bản sao thì nút chuyển vào thùng rác bị khóa', await del.isDisabled());
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), p.getByRole('button', { name: 'Tải bản sao hồ sơ (ZIP)' }).click()]); ok('tải được bản sao hồ sơ ZIP', /\.zip$/i.test(dl.suggestedFilename()), dl.suggestedFilename());
  await p.waitForSelector('text=Đã tải bản sao'); const blocked = await p.locator('text=Chưa thể xóa').count(); ok('sau khi tải bản sao: nút mở khi không có việc dở dang, khóa khi còn', blocked ? await del.isDisabled() : !(await del.isDisabled()));
  await p.getByRole('button', { name: 'Hủy' }).click(); await p.waitForTimeout(400);
  await p.waitForTimeout(5500);
  // dọn: xóa chi nhánh thử
  await p.locator('li', { hasText: name }).getByRole('button', { name: 'Xóa ' + name }).click(); await p.getByRole('dialog').getByRole('button', { name: 'Xóa', exact: true }).click(); await p.waitForSelector('li:has-text("' + name + '")', { state: 'detached' }); ok('xóa chi nhánh thử (dọn dữ liệu)', true);
  // 3. Lịch: hạn luật định bắt buộc căn cứ
  await p.goto(BASE + '/calendar'); await p.getByRole('button', { name: 'Thêm hạn' }).click(); const title = 'Hạn thử ' + stamp; await p.getByLabel('Tên hạn').fill(title); await p.getByLabel('Loại', { exact: true }).selectOption('STATUTORY'); await scan('lich-them-han');
  await p.getByRole('button', { name: 'Lưu', exact: true }).click(); await p.waitForSelector('p[role=alert]'); ok('hạn luật định thiếu căn cứ bị từ chối', /căn cứ/i.test(await p.locator('p[role=alert]').first().textContent()));
  await p.getByLabel('Căn cứ pháp lý').fill('Luật Quản lý thuế 38/2019/QH14, Điều 44'); await p.getByLabel('Tôi đã đối chiếu căn cứ này với văn bản gốc').check(); await p.getByRole('button', { name: 'Lưu', exact: true }).click();
  await p.waitForSelector('text=Đã lưu hạn'); ok('lưu được hạn luật định có căn cứ', true); await p.waitForTimeout(5500);
  await p.getByRole('button', { name: 'Danh sách' }).click(); await p.waitForSelector('text=' + title); ok('lịch hiển thị căn cứ pháp lý + nhãn đã đối chiếu', (await p.locator('li', { hasText: title }).textContent()).includes('Điều 44')); await scan('lich-danh-sach');
  await p.locator('li', { hasText: title }).getByRole('button', { name: 'Xóa' }).click(); await p.getByRole('dialog').getByRole('button', { name: 'Xác nhận', exact: true }).click(); await p.waitForSelector('li:has-text("' + title + '")', { state: 'detached' }); ok('xóa hạn thử (dọn dữ liệu)', true);
  // 4. Vai trò mẫu
  await p.goto(BASE + '/employees'); await p.getByRole('tab', { name: 'Vai trò & phân quyền' }).click(); await p.getByRole('button', { name: 'Cài vai trò mẫu còn thiếu' }).click(); await p.waitForSelector('[data-sonner-toast]'); ok('nút cài vai trò mẫu phản hồi', /vai trò mẫu/i.test(await p.locator('[data-sonner-toast]').first().textContent())); await p.waitForTimeout(5500);
  for (const r of ['Kế toán viên', 'Nhân viên nhập liệu', 'Kiểm soát nội bộ', 'Người chỉ xem báo cáo']) ok('có vai trò mẫu ' + r, (await p.locator('td', { hasText: r }).count()) > 0);
  await scan('vai-tro');
  console.log('AXE', JSON.stringify(viol)); const bad = Object.values(viol).flat().length; ok('axe + cuộn ngang: không vi phạm', bad === 0, bad ? JSON.stringify(viol) : '');
  await b.close(); const fail = results.filter((r) => !r[1]).length; console.log(`${results.length - fail}/${results.length} đạt`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('LỖI', e.message); process.exit(2); });
