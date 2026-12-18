/**
 * Quét "nút chết": bấm từng nút nhìn thấy được (bỏ qua nút phá hủy/đăng xuất) và kiểm tra có phản hồi:
 * đổi URL, đổi DOM, mở hộp thoại/menu, gọi mạng hoặc tải file. In danh sách nút KHÔNG phản hồi để người xem xét.
 * Có thể là dương tính giả hợp lệ: tab đang được chọn sẵn, nút In (hộp thoại in của trình duyệt), nút chọn file (hộp thoại hệ điều hành),
 * nút minh họa trong trang Design System. Chỉ chạy trên dữ liệu mẫu (có thể tạo/đổi dữ liệu).
 *   ROUTES=dashboard,tasks node e2e/nut-chet.js
 */
const { chromium } = require('playwright'); const BASE = process.env.BASE || 'http://localhost:3000';
const SKIP = /(xóa|đăng xuất|thùng rác|hủy bỏ vĩnh viễn|xóa vĩnh viễn|dọn|khôi phục|restore|purge|reset|đặt lại mật khẩu|vô hiệu|khóa|tạm dừng|gửi lại)/i;
const routes = (process.env.ROUTES || 'dashboard,companies,tasks,calendar,documents,requests,employees,templates,workflow,automation,reports,imports,assistant,notifications,audit,backups,trash,settings,settings?tab=email,settings?tab=storage,settings?tab=audit,tools,design-system').split(',');
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1366, height: 800 }, acceptDownloads: true }); const p = await ctx.newPage();
  let reqs = 0; p.on('request', (r) => { if (['xhr', 'fetch'].includes(r.resourceType())) reqs++; }); let downloads = 0; p.on('download', () => downloads++); let popups = 0; ctx.on('page', () => popups++);
  p.on('dialog', (d) => d.dismiss().catch(() => {}));
  await p.goto(BASE + '/login'); await p.fill('input[type=email]', process.env.EMAIL || 'admin@demo.local'); await p.fill('input[type=password]', process.env.PASSWORD || 'Demo@12345678'); await p.click('button[type=submit]'); await p.waitForURL(/dashboard|companies|tasks/, { timeout: 120000, waitUntil: 'commit' }); await p.waitForTimeout(3000);
  const report = []; let total = 0;
  for (const r of routes) {
    await p.goto(BASE + '/' + r, { waitUntil: 'load', timeout: 90000 }); await p.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(500);
    const labels = await p.$$eval('main button, main [role=button], main [role=tab]', (els) => els.filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.disabled && e.getAttribute('aria-disabled') !== 'true'; }).map((e) => (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 60) || '(không nhãn)'));
    const seen = new Map();
    for (let i = 0; i < Math.min(labels.length, 45); i++) {
      const label = labels[i]; if (SKIP.test(label)) continue;
      const k = (seen.get(label) ?? 0) + 1; seen.set(label, k); if (k > 3) continue;
      const loc = p.locator('main button:visible, main [role=button]:visible, main [role=tab]:visible').filter({ hasNot: p.locator('[disabled]') });
      const el = loc.nth(i); if (!(await el.count())) continue;
      const url0 = p.url(); const before = await p.evaluate(() => document.body.innerHTML.length + '|' + document.querySelectorAll('[role=dialog],[role=menu],[role=listbox],dialog').length + '|' + (document.body.innerText.length));
      const r0 = reqs, d0 = downloads, pp0 = popups;
      await p.evaluate(() => { window.__mut = 0; window.__mo?.disconnect(); window.__mo = new MutationObserver((m) => { window.__mut += m.length; }); window.__mo.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true }); });
      await el.click({ timeout: 3000, trial: false }).catch(() => {}); await p.waitForTimeout(450);
      const after = await p.evaluate(() => ({ s: document.body.innerHTML.length + '|' + document.querySelectorAll('[role=dialog],[role=menu],[role=listbox],dialog').length + '|' + document.body.innerText.length, mut: window.__mut }));
      total++;
      const changed = p.url() !== url0 || after.mut > 0 || after.s !== before || reqs > r0 || downloads > d0 || popups > pp0;
      if (!changed) report.push({ route: r, label });
      // trả về trạng thái sạch
      await p.keyboard.press('Escape').catch(() => {}); if (p.url() !== url0 || popups > pp0) { await p.goto(BASE + '/' + r, { waitUntil: 'load' }).catch(() => {}); await p.waitForLoadState('networkidle', { timeout: 15000 }).catch(() => {}); }
    }
  }
  console.log(JSON.stringify({ totalClicked: total, noEffect: report }, null, 1)); await b.close();
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
