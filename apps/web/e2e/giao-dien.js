/**
 * Kiểm tra giao diện bằng trình duyệt thật: duyệt mọi màn hình, báo lỗi JS/HTTP, tràn ngang, nút thiếu nhãn.
 * Cần web + API đang chạy với dữ liệu mẫu (cd apps/api && npm run seed:dev).
 *   node e2e/giao-dien.js d     # máy tính (1366px)
 *   node e2e/giao-dien.js m     # điện thoại (390px)
 * Biến môi trường: BASE (mặc định http://localhost:3000), EMAIL, PASSWORD, OUT (thư mục ảnh chụp).
 * Thoát mã 1 nếu có lỗi JS/HTTP, tràn ngang hoặc nút thiếu nhãn; "small" (đích chạm nhỏ) chỉ để tham khảo.
 */
const { chromium } = require('playwright');
const VP = process.argv[2] === 'm' ? { width: 390, height: 844 } : { width: 1366, height: 800 };
const tag = process.argv[2] === 'm' ? 'm' : 'd';
const BASE = process.env.BASE || 'http://localhost:3000'; const OUT = process.env.OUT || '/tmp/taxflow-ui';
require('fs').mkdirSync(OUT, { recursive: true });
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: VP, deviceScaleFactor: 1 }); const p = await ctx.newPage();
  const errs = []; let cur = '-';
  p.on('console', (m) => { if (m.type() === 'error' && cur !== '-')  // trước đăng nhập, 401 của /auth/refresh là bình thường
    errs.push([cur, 'console', m.text().slice(0, 160)]); });
  p.on('pageerror', (e) => errs.push([cur, 'pageerror', e.message.slice(0, 160)]));
  p.on('response', (r) => { if (r.status() >= 400 && !r.url().includes('/_next/') && !r.url().endsWith('/api/auth/refresh')) errs.push([cur, r.status(), r.url().replace(BASE, '')]); });
  await p.goto(BASE + '/login');
  await p.fill('input[type=email]', process.env.EMAIL || 'admin@demo.local'); await p.fill('input[type=password]', process.env.PASSWORD || 'Demo@12345678'); await p.click('button[type=submit]'); await p.waitForURL('**/dashboard', { timeout: 60000 });
  const routes = ['dashboard','companies','tasks','calendar','obligations','documents','approvals','requests','employees','templates','workflow','automation','reports','imports','assistant','notifications','audit','backups','trash','settings','tools','design-system'];
  const rep = [];
  const visit = async (path) => {
    cur = path; const t0 = Date.now();
    await p.goto(BASE + '/' + path, { waitUntil: 'load', timeout: 90000 }); await p.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(500);
    const r = await p.evaluate(() => { const W = document.documentElement.clientWidth; const over = []; document.querySelectorAll('main *').forEach((e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); if (r.width && r.right > W + 2 && cs.position !== 'fixed') { let a = e, clipped = false; while ((a = a.parentElement) && a.tagName !== 'MAIN') { const o = getComputedStyle(a).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') { clipped = true; break; } } if (!clipped) over.push(e.tagName + '.' + String(e.className).slice(0, 40)); } });
      const unlabeled = [...document.querySelectorAll('button,a[href]')].filter((e) => !(e.textContent || '').trim() && !e.getAttribute('aria-label') && !e.getAttribute('title')).length;
      const small = [...document.querySelectorAll('button,a[href],input,select')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.height && (r.height < 28 || r.width < 28) && getComputedStyle(e).visibility !== 'hidden'; }).length;
      const noH1 = document.querySelectorAll('h1').length !== 1; const emptyBtn = [...document.querySelectorAll('button')].filter((e) => e.disabled === false && !e.onclick && !e.getAttribute('type') && !e.closest('form') && false).length;
      return { scrollW: document.documentElement.scrollWidth, W, over: over.slice(0, 3), unlabeled, small, h1: document.querySelectorAll('h1').length, text: document.body.innerText.length }; });
    r.path = path; r.ms = Date.now() - t0; rep.push(r);
    await p.screenshot({ path: `${OUT}/${tag}-${path.replace(/\//g, '_')}.png` });
  };
  for (const r of routes) await visit(r);
  // chi tiết
  await p.goto(BASE + '/companies'); await p.waitForTimeout(1500);
  const hc = await p.$eval('a[href^="/companies/"]', (a) => a.getAttribute('href')).catch(() => null); if (hc) await visit(hc.slice(1));
  await p.goto(BASE + '/tasks'); await p.waitForTimeout(1500);
  const ht = await p.$eval('a[href^="/tasks/"]', (a) => a.getAttribute('href')).catch(() => null); if (ht) await visit(ht.slice(1));
  console.log(JSON.stringify(rep.map((r) => ({ p: r.path, ms: r.ms, ovf: r.scrollW > r.W + 1 ? r.scrollW + '>' + r.W : 0, over: r.over, unl: r.unlabeled, small: r.small, h1: r.h1, len: r.text })), null, 0).replace(/\},/g, '},\n'));
  console.log('ERRORS', JSON.stringify(errs, null, 0).replace(/\],/g, '],\n'));
  await b.close();
  const bad = errs.length || rep.some((r) => r.scrollW > r.W + 1 || r.over.length || r.unlabeled || r.h1 !== 1);
  if (bad) { console.error('CÓ LỖI GIAO DIỆN'); process.exit(1); }
  console.log('GIAO DIỆN SẠCH');
})().catch((e) => { console.error('FAIL', e.message.split('\n')[0]); process.exit(1); });
