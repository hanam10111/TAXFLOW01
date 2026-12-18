/**
 * V5 Phase 4-5 – kiểm thử trình duyệt thật: bật AI/OCR trong cấu hình, tải lên hóa đơn XML (TT78), chạy trích xuất từ tab AI/OCR của tài liệu,
 * xem kết quả + cảnh báo, duyệt/sửa/từ chối, nhà cung cấp bên ngoài hiện BLOCKED; kèm quét axe sáng/tối + mobile.
 * Cần: web (3000) + API (4000) + DB dữ liệu mẫu (đăng nhập admin@demo.local).  node e2e/v5-phase45.js [dark|mobile]
 * Tài liệu thử tự tạo được xóa (vào thùng rác) cuối bài; cấu hình AI được trả về trạng thái ban đầu.
 */
const { chromium } = require('playwright'); const fs = require('fs');
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const BASE = process.env.BASE || 'http://localhost:3000';
const ADMIN = process.env.EMAIL || 'admin@demo.local', ADMIN_PW = process.env.PASSWORD || 'Demo@12345678';
const mode = process.argv[2]; const results = []; const viol = {};
const ok = (n, c, d = '') => { results.push([n, !!c]); console.log((c ? 'PASS ' : 'FAIL ') + n + (d ? ' – ' + d : '')); };
const xml = (num, total, mst) => Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><HDon><DLHDon><TTChung><PBan>2.0.0</PBan><THDon>Hóa đơn GTGT</THDon><KHMSHDon>1</KHMSHDon><KHHDon>C26TAA</KHHDon><SHDon>${num}</SHDon><NLap>2026-11-15</NLap><DVTTe>VND</DVTTe><TGia>1</TGia></TTChung><NDHDon><NBan><Ten>Công ty TNHH Bán Hàng</Ten><MST>${mst}</MST><DChi>1 Lê Lợi</DChi></NBan><NMua><Ten>Công ty Mua Hàng</Ten><MST>0109876543</MST><DChi>2 Hai Bà Trưng</DChi></NMua><DSHHDVu><HHDVu><STT>1</STT><THHDVu>Máy in</THHDVu><DVTinh>Cái</DVTinh><SLuong>2</SLuong><DGia>500000</DGia><ThTien>1000000</ThTien><TSuat>10%</TSuat></HHDVu></DSHHDVu><TToan><TgTCThue>1000000</TgTCThue><TgTThue>100000</TgTThue><TgTTTBSo>${total}</TgTTTBSo><TgTTTBChu>Một triệu một trăm nghìn đồng</TgTTTBChu></TToan></NDHDon></DLHDon></HDon>`, 'utf8');
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ acceptDownloads: true, viewport: mode === 'mobile' ? { width: 390, height: 800 } : { width: 1280, height: 800 }, colorScheme: mode === 'dark' ? 'dark' : 'light' }); const p = await ctx.newPage();
  const scan = async (name) => { await p.waitForTimeout(700); await p.addScriptTag({ content: AXE }).catch(() => {}); const r = await p.evaluate(async () => await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })); viol[name] = r.violations.map((v) => v.id + ':' + v.nodes.length); if (mode !== 'mobile') { const sc = await p.evaluate(() => document.documentElement.scrollWidth > innerWidth + 2); if (sc) viol[name].push('h-scroll'); } };
  const stamp = Date.now().toString(36);
  await p.goto(BASE + '/login'); await p.fill('input[type=email]', ADMIN); await p.fill('input[type=password]', ADMIN_PW); await p.click('button[type=submit]'); await p.waitForURL(/dashboard|tasks|companies/, { timeout: 120000, waitUntil: 'commit' });
  const lr = await ctx.request.post(BASE + '/api/auth/login', { data: { email: ADMIN, password: ADMIN_PW } }); const tok = (await lr.json()).accessToken; const H = { Authorization: 'Bearer ' + tok };
  const before = await (await ctx.request.get(BASE + '/api/ai/usage', { headers: H })).json();
  // 1. Trang AI/OCR + cấu hình
  await p.goto(BASE + '/ai'); await p.waitForSelector('text=Trạng thái & hạn mức'); ok('mở được trang Trích xuất AI/OCR', true);
  await p.waitForSelector('text=BLOCKED'); ok('liệt kê nhà cung cấp nội bộ hoạt động và dịch vụ bên ngoài BLOCKED', (await p.locator('text=BLOCKED').count()) >= 2 && (await p.locator('text=Hoạt động').count()) >= 3);
  await p.getByRole('button', { name: 'Cấu hình' }).click(); await p.getByLabel('Bật AI/OCR cho tổ chức này').check(); await p.getByLabel('Hạn mức lượt mỗi tháng').fill('200'); await scan('ai-cau-hinh');
  await p.getByRole('button', { name: 'Lưu', exact: true }).click(); await p.waitForSelector('text=Đang bật'); ok('bật AI/OCR và lưu hạn mức', /200/.test(await p.locator('text=Tháng này').first().textContent())); await p.waitForTimeout(5500);
  // 2. Tải hóa đơn XML lên (qua API với token của phiên) rồi dùng giao diện để chạy
  const cid = (await (await ctx.request.get(BASE + '/api/companies?pageSize=1', { headers: H })).json()).items?.[0]?.id;
  const up = async (name, buf) => { const r = await ctx.request.post(BASE + '/api/documents/upload', { headers: H, multipart: { companyId: cid, files: { name, mimeType: 'application/xml', buffer: buf } } }); const j = await r.json(); return j.results?.[0]?.documentId; };
  const good = 'hd-thu-' + stamp + '.xml', bad = 'hd-sai-' + stamp + '.xml';
  const idGood = await up(good, xml('1' + Math.floor(Math.random() * 9000), '1100000', '0312345678')); const idBad = await up(bad, xml('7' + Math.floor(Math.random() * 9000), '9999999', '12345'));
  ok('tải được 2 hóa đơn XML thử', !!idGood && !!idBad);
  await p.goto(BASE + '/documents'); await p.waitForSelector('text=' + good); await p.getByText(good).first().click();
  await p.getByRole('tab', { name: 'AI/OCR' }).click(); await p.waitForSelector('text=Lượt chạy gần đây'); await scan('tai-lieu-ai');
  await p.getByRole('button', { name: 'Chạy trên phiên bản hiện tại' }).click(); await p.waitForSelector('li:has-text("Hoàn tất")', { timeout: 30000 }); ok('chạy trích xuất XML từ tab tài liệu: hoàn tất', true); await p.waitForTimeout(5500);
  // 3. Xem & duyệt
  await p.goto(BASE + '/ai'); await p.waitForSelector('text=' + good.slice(0, 12)); await p.getByRole('button', { name: 'Xem lượt chạy ' + good }).click(); await p.waitForSelector('text=Hóa đơn trích xuất');
  const dlg = p.getByRole('dialog'); ok('hiện số hóa đơn, MST và tổng tiền đã đọc', /0312345678/.test(await dlg.textContent()) && /1\.100\.000|1,100,000/.test(await dlg.textContent()));
  ok('luôn cảnh báo chưa kiểm chữ ký số / cơ quan thuế', /chữ ký/i.test(await dlg.textContent())); await scan('ai-chi-tiet');
  await dlg.getByRole('button', { name: 'Xem văn bản' }).click(); await p.waitForSelector('textarea[aria-label="Văn bản trích xuất"]'); ok('xem được văn bản gốc', true);
  await dlg.getByRole('button', { name: 'Duyệt nguyên trạng' }).click(); await dlg.getByText('Đã duyệt', { exact: true }).waitFor(); ok('duyệt nguyên trạng → trạng thái Đã duyệt', true); await p.waitForTimeout(5500);
  ok('sau khi duyệt không còn nút duyệt lần hai', (await dlg.getByRole('button', { name: 'Duyệt nguyên trạng' }).count()) === 0);
  await dlg.getByRole('button', { name: /Đóng|Close/ }).first().click().catch(() => p.keyboard.press('Escape'));
  // 4. Hóa đơn sai số học: độ tin cậy thấp, sửa rồi duyệt
  await p.goto(BASE + '/documents'); await p.waitForSelector('text=' + bad); await p.getByText(bad).first().click(); await p.getByRole('tab', { name: 'AI/OCR' }).click(); await p.getByRole('button', { name: 'Chạy trên phiên bản hiện tại' }).click();
  await p.waitForSelector('li:has-text("Hoàn tất")', { timeout: 30000 }); await p.waitForTimeout(5500);
  await p.goto(BASE + '/ai'); await p.getByRole('button', { name: 'Xem lượt chạy ' + bad }).click(); await p.waitForSelector('text=Cần kiểm tra');
  ok('hóa đơn sai tổng/MST được đánh dấu cần kiểm tra', /MST|tổng/i.test(await p.getByRole('dialog').textContent()));
  await p.getByRole('dialog').getByRole('button', { name: 'Sửa rồi duyệt' }).click(); await p.getByLabel('MST người bán').fill('0312345678'); await p.getByLabel('Tổng thanh toán').fill('1100000'); await scan('ai-sua');
  await p.getByRole('button', { name: 'Lưu và duyệt' }).click(); await p.getByRole('dialog').getByText('Đã sửa & duyệt', { exact: true }).waitFor(); ok('sửa dữ liệu rồi duyệt → Đã sửa & duyệt', true); await p.waitForTimeout(5500);
  await p.keyboard.press('Escape');
  // 5. Lọc & chạy lại
  await p.getByLabel('Lọc xác nhận').selectOption('EDITED'); await p.waitForSelector('text=' + bad.slice(0, 12)); ok('lọc theo mức xác nhận hoạt động', true);
  await scan('ai-danh-sach');
  // dọn: đưa tài liệu thử vào thùng rác, trả cấu hình AI về ban đầu
  const H2 = { Authorization: 'Bearer ' + (await (await ctx.request.post(BASE + '/api/auth/login', { data: { email: ADMIN, password: ADMIN_PW } })).json()).accessToken }; // phiên cũ có thể đã bị thu hồi khi trình duyệt đăng nhập lại
  for (const id of [idGood, idBad]) { const r = await ctx.request.delete(BASE + '/api/documents/' + id, { headers: H2 }); ok('dọn tài liệu thử (vào thùng rác)', r.ok(), r.ok() ? '' : String(r.status())); }
  await ctx.request.put(BASE + '/api/settings/ai', { headers: H2, data: { value: { enabled: before.enabled, allowExternal: false, monthlyJobLimit: before.monthlyJobLimit, maxFileMb: before.maxFileMb } } });
  console.log('AXE', JSON.stringify(viol)); const badN = Object.values(viol).flat().length; ok('axe + cuộn ngang: không vi phạm', badN === 0, badN ? JSON.stringify(viol) : '');
  await b.close(); const fail = results.filter((r) => !r[1]).length; console.log(`${results.length - fail}/${results.length} đạt`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('LỖI', e.message); process.exit(2); });
