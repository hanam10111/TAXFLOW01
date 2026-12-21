/**
 * Quét trợ năng tự động bằng axe-core (WCAG 2.0/2.1 mức A và AA) trên mọi màn hình + ngăn kéo bộ lọc nâng cao.
 *   node e2e/truy-cap.js          # giao diện sáng
 *   node e2e/truy-cap.js dark     # giao diện tối
 * Cần web + API đang chạy với dữ liệu mẫu. In JSON các vi phạm theo màn hình; thoát mã 1 nếu còn vi phạm.
 * LƯU Ý: axe chỉ phát hiện được một phần lỗi trợ năng (khoảng 30–50%); vẫn cần thử tay bằng bàn phím và trình đọc màn hình.
 */
const { chromium } = require('playwright'); const fs = require('fs');
const AXE = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const BASE = process.env.BASE || 'http://localhost:3000';
const routes = ['dashboard','companies','tasks','calendar','obligations','documents','approvals','requests','employees','templates','workflow','automation','reports','imports','assistant','notifications','audit','backups','trash','billing','background-jobs','support','support?tab=kb','settings','settings?tab=email','settings?tab=storage','settings?tab=audit','settings?tab=system','tools','design-system'];
(async () => {
  const b = await chromium.launch(); const dark = process.argv[2] === 'dark';
  const ctx = await b.newContext({ viewport: { width: 1366, height: 800 }, colorScheme: dark ? 'dark' : 'light' }); const p = await ctx.newPage();
  await p.goto(BASE + '/login'); await p.fill('input[type=email]', process.env.EMAIL || 'admin@demo.local'); await p.fill('input[type=password]', process.env.PASSWORD || 'Demo@12345678'); await p.click('button[type=submit]'); await p.waitForURL(/dashboard|companies|tasks/, { timeout: 120000, waitUntil: 'commit' }); await p.waitForTimeout(3000);
  if (dark) await p.evaluate(() => { document.documentElement.classList.add('dark'); });
  const all = {};
  const scan = async (name) => {
    await p.addScriptTag({ content: AXE }).catch(() => {});
    const r = await p.evaluate(async () => await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } }));
    all[name] = r.violations.map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length, help: v.help, sample: v.nodes.slice(0, 2).map((n) => n.target.join(' ') + ' :: ' + (n.failureSummary || '').split('\n')[1]?.trim().slice(0, 140)) }));
  };
  const more = [];
  for (const r of routes) { await p.goto(BASE + '/' + r, { waitUntil: 'load', timeout: 90000 }); await p.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(600); await scan(r); }
  // chi tiết + ngăn kéo bộ lọc nâng cao
  await p.goto(BASE + '/companies'); await p.waitForTimeout(1500); const hc = await p.$eval('a[href^="/companies/"]', (a) => a.getAttribute('href')).catch(() => null);
  if (hc) {
    await p.goto(BASE + hc); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(800); await scan('company-detail');
    for (const t of ['profile', 'contacts', 'members', 'obligations', 'periods', 'deadlines', 'tasks', 'docs', 'requests', 'notes', 'activity']) { await p.goto(BASE + hc + '?tab=' + t); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(700); await scan('company-tab-' + t); }
    await p.goto(BASE + hc + '?tab=contacts'); await p.waitForTimeout(800); await p.click('text=Thêm người liên hệ'); await p.waitForTimeout(400); await scan('company-contact-modal');
  }
  await p.goto(BASE + '/companies'); await p.waitForSelector('table'); await p.waitForTimeout(600); await p.getByRole('checkbox', { name: 'Chọn tất cả' }).check(); await p.getByRole('button', { name: 'Thao tác hàng loạt' }).click(); await p.waitForTimeout(400); await scan('companies-bulk-modal');
  await p.keyboard.press('Escape'); await p.getByRole('button', { name: 'Xuất Excel' }).click(); await p.waitForTimeout(400); await scan('companies-export-modal');
  await p.goto(BASE + '/imports?entity=companies'); await p.waitForSelector('text=Khi mã số thuế đã có'); await p.waitForTimeout(400); await scan('imports-companies-mode');
  await p.goto(BASE + '/tasks'); await p.waitForTimeout(1500); const ht = await p.$eval('a[href^="/tasks/"]', (a) => a.getAttribute('href')).catch(() => null);
  if (ht) { await p.goto(BASE + ht); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(800); await scan('task-detail'); }
  await p.goto(BASE + '/tasks'); await p.waitForTimeout(1200); await p.click('text=Bộ lọc nâng cao'); await p.waitForTimeout(500); await p.click('text=Thêm điều kiện'); await p.waitForTimeout(300); await p.click('text=Thêm nhóm'); await p.waitForTimeout(300); await scan('tasks+filter-drawer');
  // Đợt 7: phủ nghĩa vụ theo kỳ (trạng thái + hộp thoại tạo việc), kỳ kê khai có tiến độ + hộp thoại đóng kỳ
  await p.goto(BASE + '/obligations'); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(1500);
  const gb = p.getByRole('button', { name: /^Tạo việc cho/ }); if (await gb.count()) { await gb.click(); await p.waitForSelector('[role=dialog] >> text=/còn thiếu việc/', { timeout: 15000 }).catch(() => {}); await scan('obligations-generate-modal'); await p.keyboard.press('Escape'); }
  await p.goto(BASE + '/settings?tab=periods'); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(1200); await scan('settings-periods');
  const cb = p.getByRole('button', { name: 'Đóng kỳ' }).first(); if (await cb.count()) { await cb.click(); await p.waitForTimeout(1200); await scan('settings-period-close-modal'); await p.keyboard.press('Escape'); }
  // Bù Đợt 4–7: ma trận, đồng bộ hạn, đóng cả năm, MST trùng, giới hạn WIP, đổi hạn trên timeline, thẻ 2FA
  await p.goto(BASE + '/obligations?view=matrix'); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(1200); await scan('obligations-matrix');
  const sb = p.getByRole('button', { name: /^Đồng bộ hạn/ }); if (await sb.count()) { await sb.click(); await p.waitForTimeout(1200); await scan('obligations-sync-modal'); await p.keyboard.press('Escape'); }
  await p.goto(BASE + '/settings?tab=periods'); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(1000);
  const yc = p.getByRole('button', { name: /^Đóng cả năm/ }); if (await yc.count()) { await yc.click(); await p.waitForTimeout(1200); await scan('settings-year-close-modal'); await p.keyboard.press('Escape'); }
  await p.goto(BASE + '/companies'); await p.waitForSelector('table'); const dp = p.getByRole('button', { name: 'MST trùng' }); if (await dp.count()) { await dp.click(); await p.waitForTimeout(1200); await scan('companies-duplicates-modal'); await p.keyboard.press('Escape'); }
  await p.goto(BASE + '/tasks?view=kanban'); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(1200); await p.getByText('Giới hạn việc đang làm').click().catch(() => {}); await scan('tasks-kanban-wip');
  await p.goto(BASE + '/tasks'); await p.waitForSelector('table tbody tr'); await p.getByLabel('Chọn cột hiển thị').click().catch(() => {}); await scan('tasks-columns-menu'); await p.keyboard.press('Escape');
  await p.goto(BASE + '/tasks?view=timeline'); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(1200); const sl = p.getByRole('slider').first(); if (await sl.count()) { await sl.focus(); await p.keyboard.press('ArrowRight'); await p.waitForTimeout(400); await scan('tasks-timeline-move-modal'); await p.keyboard.press('Escape'); }
  await p.goto(BASE + '/settings'); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(1000); await scan('settings-account-2fa');
  const tf = p.getByRole('button', { name: /Bật xác thực 2 bước/ }); if (await tf.count()) { await tf.click(); await p.waitForTimeout(1500); await scan('settings-2fa-setup'); await p.keyboard.press('Escape'); }
  // Đợt 6: các chế độ xem công việc + hộp thoại hàng loạt có xem trước
  for (const v of ['kanban', 'timeline', 'workload']) { await p.goto(BASE + '/tasks?view=' + v); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(1500); await scan('tasks-view-' + v); }
  await p.goto(BASE + '/tasks'); await p.waitForSelector('table tbody tr'); await p.getByRole('checkbox', { name: 'Chọn tất cả' }).check(); await p.getByRole('button', { name: 'Đổi ưu tiên' }).click(); await p.getByRole('dialog').getByLabel('Ưu tiên').selectOption('HIGH'); await p.getByRole('button', { name: 'Kiểm tra trước' }).click(); await p.waitForTimeout(1200); await scan('tasks-bulk-preview');
  await p.keyboard.press('Escape');
  // Đợt 5: hồ sơ nhân viên (các tab), hàng loạt nhân viên, ma trận quyền, nhân bản vai trò, xóa kèm bàn giao
  await p.goto(BASE + '/employees'); await p.waitForSelector('table tbody a'); await p.waitForTimeout(600); const he = await p.$eval('table tbody a[href^="/employees/"]', (a) => a.getAttribute('href')).catch(() => null);
  if (he) {
    for (const t of ['', '?tab=companies', '?tab=tasks', '?tab=security', '?tab=activity']) { await p.goto(BASE + he + t); await p.waitForSelector('nav[aria-label="Đường dẫn"]', { timeout: 60000 }); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(900); await scan('employee-ws' + (t || '-overview')); }
  }
  await p.goto(BASE + '/employees'); await p.waitForSelector('table tbody tr'); await p.waitForTimeout(500); await p.getByRole('checkbox', { name: 'Chọn tất cả' }).check(); await p.getByRole('button', { name: 'Thao tác hàng loạt' }).click(); await p.waitForTimeout(400); await p.getByRole('dialog').getByLabel('Thao tác', { exact: true }).selectOption('setRole'); await p.waitForTimeout(300); await scan('employees-bulk-modal'); await p.keyboard.press('Escape');
  await p.getByRole('button', { name: 'Xóa', exact: true }).first().click(); await p.waitForTimeout(400); await scan('employees-delete-modal'); await p.keyboard.press('Escape');
  await p.getByRole('tab', { name: 'Vai trò & phân quyền' }).click(); await p.waitForTimeout(500); await scan('roles-list'); await p.getByRole('button', { name: 'Ma trận quyền' }).click(); await p.waitForTimeout(600); await scan('roles-matrix');
  await p.getByRole('button', { name: 'Danh sách' }).click(); await p.getByRole('button', { name: 'Nhân bản' }).first().click(); await p.waitForTimeout(400); await scan('roles-clone-modal');
  // --- Đợt 8: Tài liệu ---
  await p.goto(BASE + '/documents'); await p.waitForSelector('table tbody tr', { timeout: 60000 }); await p.waitForTimeout(800); await scan('documents-stats');
  await p.getByLabel('Chọn tất cả tài liệu trên trang').check(); await p.waitForTimeout(300); await scan('documents-bulkbar');
  await p.getByRole('button', { name: 'Đổi loại / kỳ' }).click(); await p.waitForSelector('[role=dialog]'); await p.waitForTimeout(300); await scan('documents-bulk-move-modal'); await p.keyboard.press('Escape');
  await p.getByRole('region', { name: 'Thao tác hàng loạt' }).getByRole('button', { name: 'Xóa' }).click(); await p.waitForSelector('[role=dialog]'); await p.waitForTimeout(300); await scan('documents-bulk-delete-modal'); await p.keyboard.press('Escape');
  await p.getByLabel('Chọn tất cả tài liệu trên trang').uncheck();
  await p.locator('table tbody tr td button').first().click(); await p.waitForSelector('[role=dialog]'); await p.waitForTimeout(500); await scan('document-detail-info');
  for (const [tab, nm] of [[/Phiên bản/, 'versions'], ['Xem trước', 'preview'], ['Lịch sử', 'activity']]) { await p.getByRole('tab', { name: tab }).click(); await p.waitForTimeout(600); await scan('document-detail-' + nm); }
  await p.keyboard.press('Escape');
  await p.getByRole('tab', { name: 'Cần xác nhận' }).click(); await p.waitForTimeout(800);
  if (await p.locator('table tbody tr').count()) { await p.getByLabel('Chọn tất cả tài liệu trên trang').check(); await p.getByRole('region', { name: 'Thao tác hàng loạt' }).getByRole('button', { name: 'Xác nhận' }).click(); await p.waitForSelector('[role=dialog]'); await p.waitForTimeout(400); await scan('documents-bulk-confirm-modal'); await p.keyboard.press('Escape'); }
  // --- Đợt 9: Phê duyệt & workflow ---
  await p.goto(BASE + '/approvals'); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(1000); await scan('approvals-inbox');
  if (await p.locator('table tbody tr').count()) {
    await p.getByLabel('Chọn tất cả việc trên trang').check(); await p.waitForTimeout(300); await scan('approvals-bulkbar');
    await p.getByRole('region', { name: 'Thao tác hàng loạt' }).getByRole('button', { name: 'Duyệt', exact: true }).click(); await p.waitForSelector('[role=dialog]'); await p.waitForTimeout(300); await scan('approvals-approve-modal'); await p.keyboard.press('Escape');
    await p.getByRole('region', { name: 'Thao tác hàng loạt' }).getByRole('button', { name: 'Trả lại để sửa' }).click(); await p.waitForSelector('[role=dialog]'); await p.waitForTimeout(300); await scan('approvals-reject-modal'); await p.keyboard.press('Escape');
  }
  await p.getByRole('tab', { name: 'Tất cả đang chờ' }).click().catch(() => {}); await p.waitForTimeout(800); await scan('approvals-all');
  await p.getByRole('tab', { name: 'Ủy quyền' }).click(); await p.waitForTimeout(800); await scan('approvals-delegations');
  await p.getByRole('button', { name: 'Thêm ủy quyền' }).click(); await p.waitForSelector('[role=dialog]'); await p.waitForTimeout(600); await scan('approvals-delegation-form'); await p.keyboard.press('Escape');
  await p.goto(BASE + '/workflow'); await p.waitForSelector('text=Workflow công việc'); await p.waitForTimeout(800); await scan('workflow-list');
  await p.getByRole('button', { name: 'Sửa' }).first().click(); await p.waitForSelector('[role=dialog]'); await p.getByRole('button', { name: 'Kiểm tra trước khi lưu' }).click(); await p.waitForSelector('text=/Cấu hình hợp lệ/', { timeout: 15000 }); await p.waitForTimeout(300); await scan('workflow-edit-modal-checked');
  // --- Đợt 10: Deadline & Automation ---
  await p.goto(BASE + '/calendar'); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(800);
  await p.getByRole('button', { name: 'Tổng quan & điểm nóng' }).click(); await p.waitForSelector('text=/Nhân viên nhiều việc gấp nhất/', { timeout: 15000 }); await p.waitForTimeout(500); await scan('calendar-overview');
  await p.getByRole('button', { name: /Quét & nhắc ngay/ }).click(); await p.waitForSelector('[role=dialog]'); await p.waitForTimeout(500); await scan('calendar-scan-confirm'); await p.keyboard.press('Escape');
  await p.goto(BASE + '/automation'); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(800);
  if (await p.getByRole('button', { name: 'Xem trước' }).count()) { await p.getByRole('button', { name: 'Xem trước' }).first().click(); await p.waitForSelector('text=/Chỉ xem, không thay đổi dữ liệu/', { timeout: 15000 }); await p.waitForTimeout(500); await scan('automation-preview'); await p.keyboard.press('Escape'); }
  await p.getByRole('tab', { name: 'Nhật ký chạy' }).click(); await p.waitForTimeout(900); await scan('automation-runs');
  // --- Đợt 11: Dashboard & Báo cáo ---
  await p.goto(BASE + '/reports'); await p.waitForSelector('text=Tổng số việc', { timeout: 20000 }); await p.waitForTimeout(500); await scan('reports-management-d11');
  for (const [t, name] of [['Theo kỳ', 'reports-periods'], ['Khối lượng công việc', 'reports-workload'], ['Hiệu suất nhân viên', 'reports-employees'], ['Theo doanh nghiệp', 'reports-companies'], ['Việc quá hạn', 'reports-overdue']]) { await p.getByRole('tab', { name: t }).click(); await p.waitForTimeout(900); await scan(name); }
  await p.getByLabel('Hạn từ ngày').fill('2026-12-31'); await p.getByLabel('Hạn đến ngày').fill('2026-01-01'); await p.waitForTimeout(500); await scan('reports-bad-range');
  await p.getByRole('button', { name: 'Xóa khoảng ngày' }).click(); await p.waitForTimeout(500);
  await p.goto(BASE + '/dashboard'); await p.waitForSelector('text=Việc đang mở', { timeout: 20000 });
  await p.evaluate(() => localStorage.setItem('tf.global', JSON.stringify({ companyId: '', companyName: '', periodId: '00000000-0000-0000-0000-000000000000', periodLabel: 'Kỳ thử' })));
  await p.reload(); await p.waitForSelector('text=Các số liệu bên dưới đang lọc', { timeout: 30000 }).catch(() => {}); await p.waitForTimeout(600); await scan('dashboard-filtered');
  await p.evaluate(() => localStorage.removeItem('tf.global'));
  console.log(JSON.stringify(all, null, 1));
  const tot = {}; for (const [k, v] of Object.entries(all)) for (const x of v) { tot[x.id] = tot[x.id] || { impact: x.impact, help: x.help, pages: [], nodes: 0 }; tot[x.id].pages.push(k); tot[x.id].nodes += x.n; }
  console.log('=== TÓM TẮT ==='); console.log(JSON.stringify(tot, null, 1));
  await b.close();
  if (Object.keys(tot).length) { console.error('CÒN VI PHẠM TRỢ NĂNG'); process.exit(1); }
  console.log('TRỢ NĂNG SẠCH (theo axe-core)');
})().catch((e) => { console.error('FAIL', e.message); process.exit(1); });
