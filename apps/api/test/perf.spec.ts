/**
 * Đo hiệu năng cơ sở (baseline) với dữ liệu lớn. Chỉ chạy khi PERF=1 (mất vài chục giây, ghi nhiều dữ liệu):
 *   PERF=1 npx jest --runInBand test/perf.spec.ts
 * Mục đích: có SỐ ĐO THẬT trước khi tuyên bố hệ thống chịu được quy mô nào. Không phải bài test chức năng.
 */
import { randomUUID } from 'crypto';
import { JobsService } from '../src/modules/scheduler/scheduler.module';
import { Boot, auth, bootApp, createOrg, createStaff, login, uniq } from './helpers';

const RUN = process.env.PERF === '1';
const COMPANIES = Number(process.env.PERF_COMPANIES ?? 1000);
const BUDGET_MS = Number(process.env.PERF_BUDGET_MS ?? 3000);
(RUN ? describe : describe.skip)(`perf: ${COMPANIES} doanh nghiệp`, () => {
  let b: Boot; let admin: string; let staff: string; let orgId: string; let staffId: string;
  const rows: Array<[string, number, number]> = [];
  beforeAll(async () => {
    b = await bootApp();
    const { org, adminEmail } = await createOrg(b); orgId = org.id; admin = await login(b, adminEmail);
    const s = await createStaff(b, orgId, admin, 'STAFF'); staff = s.token; staffId = s.id;
    const users = [s.id]; for (let i = 0; i < 24; i++) users.push((await createStaff(b, orgId, admin, 'STAFF')).id);
    const types = await b.prisma.taskType.findMany({ where: { organizationId: orgId }, take: 4 });
    const periods = [] as string[];
    for (let m = 1; m <= 12; m++) periods.push((await b.prisma.taxPeriod.create({ data: { organizationId: orgId, type: 'MONTH', year: 2026, index: m, label: `Tháng ${m}/2026`, startDate: new Date(Date.UTC(2026, m - 1, 1)), endDate: new Date(Date.UTC(2026, m, 0)) } })).id);
    const companies = Array.from({ length: COMPANIES }, (_, i) => ({ id: randomUUID(), organizationId: orgId, code: `P${String(i).padStart(5, '0')}`, name: `Công ty hiệu năng ${i}`, taxCode: String(3000000000 + i), groupName: `Nhóm ${i % 10}`, status: 'ACTIVE' as const, riskScore: i % 100 }));
    await b.prisma.company.createMany({ data: companies });
    await b.prisma.companyMember.createMany({ data: companies.map((c, i) => ({ organizationId: orgId, companyId: c.id, userId: users[i % users.length], memberRole: 'PRIMARY' as const })) });
    const today = Date.now(); const statuses = ['NOT_STARTED', 'IN_PROGRESS', 'WAITING_REVIEW', 'WAITING_APPROVAL', 'COMPLETED'] as const;
    let n = 0; const tasks: any[] = [];
    for (const c of companies) for (let m = 0; m < 12; m++) for (let t = 0; t < 3; t++) {
      n++; tasks.push({ id: randomUUID(), organizationId: orgId, code: `PT${n}`, title: `${types[t].name} T${m + 1}`, companyId: c.id, periodId: periods[m], taskTypeId: types[t].id, assigneeId: users[(n + t) % users.length], reviewerId: users[(n + 1) % users.length], assignedDate: new Date(today - 120 * 86400000), deadline: new Date(today + ((n % 90) - 30) * 86400000), status: statuses[n % 5], priority: 'NORMAL' });
    }
    for (let i = 0; i < tasks.length; i += 5000) await b.prisma.task.createMany({ data: tasks.slice(i, i + 5000) });
    await b.prisma.$executeRawUnsafe('ANALYZE');
    console.log(`Đã tạo ${COMPANIES} doanh nghiệp, ${tasks.length} công việc, ${users.length} nhân viên.`);
  }, 600_000);
  afterAll(async () => {
    console.table(rows.map(([p, ms, bytes]) => ({ endpoint: p, ms, kb: Math.round(bytes / 1024) })));
    await b?.app.close();
  });
  const timed = (name: string, path: string, who: () => string) => it(name, async () => {
    await b.http().get(`/api${path}`).set(auth(who())).expect(200); // làm nóng
    const t0 = Date.now(); const r = await b.http().get(`/api${path}`).set(auth(who())).expect(200); const ms = Date.now() - t0;
    rows.push([`${name} :: ${path}`, ms, JSON.stringify(r.body).length]);
    expect(ms).toBeLessThan(BUDGET_MS);
  }, 60_000);
  const A = () => admin, S = () => staff;
  it('đúng đắn ở quy mô lớn: tìm theo MST / tên, phạm vi dữ liệu của nhân viên, lịch', async () => {
    const r = await b.http().get('/api/search?q=3000000500').set(auth(admin)).expect(200);
    expect(r.body.companies.map((c: any) => c.taxCode)).toContain('3000000500');
    const byName = await b.http().get('/api/search?q=' + encodeURIComponent('hiệu năng 777')).set(auth(admin)).expect(200);
    expect(byName.body.companies.length).toBeGreaterThan(0);
    const total = (await b.http().get('/api/companies?pageSize=1').set(auth(admin)).expect(200)).body.total;
    const mine = (await b.http().get('/api/companies?pageSize=1').set(auth(staff)).expect(200)).body.total;
    expect(total).toBe(COMPANIES); expect(mine).toBe(Math.ceil(COMPANIES / 25)); // nhân viên chỉ thấy phần được gán
    const cal = await b.http().get(`/api/calendar?from=${new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10)}&to=${new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10)}`).set(auth(admin)).expect(200);
    expect(JSON.stringify(cal.body).length).toBeGreaterThan(1000);
  }, 60_000);
  timed('admin  dashboard', '/dashboard/summary', A);
  timed('admin  command-center', '/dashboard/command-center', A);
  timed('admin  smart-home', '/dashboard/smart-home', A);
  timed('admin  risk', '/dashboard/risk', A);
  timed('admin  risk (minLevel=MEDIUM&limit=50)', '/dashboard/risk?minLevel=MEDIUM&limit=50', A);
  timed('admin  tasks trang 1', '/tasks?page=1&pageSize=50', A);
  timed('admin  tasks lọc trạng thái+hạn', '/tasks?status=IN_PROGRESS&deadline=7d&pageSize=50', A);
  timed('admin  tasks summary', '/tasks/summary', A);
  timed('admin  companies trang 1', '/companies?page=1&pageSize=50', A);
  timed('admin  companies tìm MST', '/companies?q=3000000500', A);
  timed('admin  tìm kiếm toàn cục', '/search?q=hieu%20nang%20500', A);
  timed('admin  workload', '/reports/workload', A);
  timed('admin  employees report', '/reports/employees', A);
  timed('admin  companies report (toàn bộ)', '/reports/companies', A);
  timed('admin  companies report (trang 1/50)', '/reports/companies?page=1&pageSize=50', A);
  const d = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  timed('admin  lịch 30 ngày tới (gọn)', `/calendar?from=${d(0)}&to=${d(30)}`, A);
  timed('admin  lịch 30 ngày tới (đầy đủ)', `/calendar?from=${d(0)}&to=${d(30)}&detail=full`, A);
  timed('staff  dashboard', '/dashboard/summary', S);
  timed('staff  tasks trang 1', '/tasks?page=1&pageSize=50', S);
  timed('staff  companies trang 1', '/companies?page=1&pageSize=50', S);
  it('Đợt 4: workspace doanh nghiệp, xuất Excel và thao tác hàng loạt (xem trước) ở quy mô lớn', async () => {
    const c = await b.prisma.company.findFirstOrThrow({ where: { organizationId: orgId, code: 'P00007' } });
    for (const [name, path] of [['company periods', `/companies/${c.id}/periods`], ['company deadlines', `/companies/${c.id}/deadlines`], ['company activity', `/companies/${c.id}/activity`], ['company contacts', `/companies/${c.id}/contacts`]] as const) {
      await b.http().get(`/api${path}`).set(auth(admin)).expect(200); const t0 = Date.now(); const r = await b.http().get(`/api${path}`).set(auth(admin)).expect(200); const ms = Date.now() - t0;
      rows.push([`Đợt 4 ${name} :: ${path}`, ms, JSON.stringify(r.body).length]); expect(ms).toBeLessThan(BUDGET_MS);
    }
    let t0 = Date.now(); const dry = await b.http().post('/api/companies/bulk').set(auth(admin)).send({ allMatching: true, filter: {}, action: 'status', params: { status: 'ACTIVE' }, dryRun: true }).expect(201); let ms = Date.now() - t0;
    rows.push(['Đợt 4 bulk dryRun toàn bộ :: POST /companies/bulk', ms, JSON.stringify(dry.body).length]); expect(dry.body.matched).toBe(COMPANIES); expect(ms).toBeLessThan(BUDGET_MS);
    t0 = Date.now(); const ex = await b.http().get('/api/companies/export?format=xlsx').set(auth(admin)).buffer().parse((res, cb) => { const ch: Buffer[] = []; res.on('data', (d: Buffer) => ch.push(d)); res.on('end', () => cb(null, Buffer.concat(ch))); }).expect(200); ms = Date.now() - t0;
    rows.push(['Đợt 4 xuất Excel toàn bộ :: GET /companies/export', ms, (ex.body as Buffer).length]); expect(ms).toBeLessThan(BUDGET_MS * 5);
  }, 120_000);
  it('Đợt 6: Kanban / Timeline / Workload / hàng loạt (xem trước) với toàn bộ công việc', async () => {
    const from = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10); const to = new Date(Date.now() + 120 * 864e5).toISOString().slice(0, 10);
    const total = await b.prisma.task.count({ where: { organizationId: orgId, deletedAt: null } });
    const run = async (name: string, path: string, method: 'get' | 'post' = 'get', body?: any) => {
      const call = () => (method === 'get' ? b.http().get(`/api${path}`).set(auth(admin)) : b.http().post(`/api${path}`).set(auth(admin)).send(body));
      await call().expect(method === 'get' ? 200 : 201); const t0 = Date.now(); const r = await call().expect(method === 'get' ? 200 : 201); const ms = Date.now() - t0;
      rows.push([`Đợt 6 ${name} :: ${path.slice(0, 60)}`, ms, JSON.stringify(r.body).length]); expect(ms).toBeLessThan(BUDGET_MS * 3); return r.body;
    };
    const board = await run('kanban toàn bộ', '/tasks/board?perColumn=30');
    expect(board.total).toBe(total); expect(board.columns.reduce((n: number, c: any) => n + c.total, 0)).toBe(total);
    { const call = () => b.http().get('/api/tasks/board?perColumn=30').set(auth(staff)).expect(200); await call(); const t0 = Date.now(); const r = await call(); const ms = Date.now() - t0; rows.push(['Đợt 6 kanban nhân viên (bị giới hạn phạm vi) :: /tasks/board', ms, JSON.stringify(r.body).length]); expect(ms).toBeLessThan(BUDGET_MS * 3); }
    expect((await b.http().post('/api/tasks/bulk').set(auth(admin)).send({ allMatching: true, filter: {}, action: 'priority', params: { priority: 'HIGH' }, dryRun: true })).status).toBe(400); // > 2000 việc phải thu hẹp bộ lọc
    const g = await run('timeline 6 tuần', `/tasks/gantt?rangeFrom=${from}&rangeTo=${to}`); expect(g.items.length).toBeLessThanOrEqual(600);
    const w = await run('workload 8 tuần', '/tasks/workload?weeks=8'); expect(w.rows.length).toBeGreaterThan(0);
    const open = w.rows.reduce((n: number, r: any) => n + r.open, 0) + (w.unassigned?.open ?? 0);
    expect(open).toBe(await b.prisma.task.count({ where: { organizationId: orgId, deletedAt: null, status: { notIn: ['COMPLETED', 'LOCKED', 'CANCELLED'] } } }));
    const dry = await run('hàng loạt xem trước ~1.400 việc của 1 người', '/tasks/bulk', 'post', { allMatching: true, filter: { assigneeId: staffId }, action: 'priority', params: { priority: 'HIGH' }, dryRun: true });
    expect(dry.dryRun).toBe(true); expect(dry.matched).toBeGreaterThan(0); expect(dry.matched).toBeLessThanOrEqual(2000);
    { const t0 = Date.now(); const real = await b.http().post('/api/tasks/bulk').set(auth(admin)).send({ allMatching: true, filter: { assigneeId: staffId }, action: 'priority', params: { priority: 'HIGH' } }).expect(201); const ms = Date.now() - t0; rows.push(['Đợt 6 hàng loạt THẬT ~1.400 việc :: /tasks/bulk', ms, JSON.stringify(real.body).length]); expect(real.body.ok + real.body.failedCount).toBe(real.body.matched); expect(ms).toBeLessThan(120_000); }
  }, 300_000);
  it('Đợt 7: phủ nghĩa vụ / tạo việc từ nghĩa vụ / tiến độ kỳ với 3.000 nghĩa vụ của 1.000 doanh nghiệp', async () => {
    const taskTypeId = (await b.prisma.taskType.findFirstOrThrow({ where: { organizationId: orgId } })).id;
    const adminRow = await b.prisma.user.findFirstOrThrow({ where: { organizationId: orgId }, orderBy: { createdAt: 'asc' } });
    const cos = await b.prisma.company.findMany({ where: { organizationId: orgId }, select: { id: true } });
    const eff = new Date('2026-01-01');
    await b.prisma.taxObligation.createMany({ data: cos.flatMap((c, i) => [0, 1, 2].map((k) => ({ organizationId: orgId, companyId: c.id, kind: 'VAT', name: `NV ${i}-${k}`, frequency: 'MONTHLY', dueRule: { monthsAfterPeriodEnd: 1, day: 20 }, ruleStatus: 'CONFIRMED', confirmedById: adminRow.id, confirmedAt: new Date(), effectiveFrom: eff, taskTypeId, legalBasis: 'Căn cứ thử nghiệm' }))) });
    const p = await b.prisma.taxPeriod.findFirstOrThrow({ where: { organizationId: orgId, type: 'MONTH', year: 2026, index: 12 } });
    const timedGet = async (name: string, path: string) => { await b.http().get(`/api${path}`).set(auth(admin)).expect(200); const t0 = Date.now(); const r = await b.http().get(`/api${path}`).set(auth(admin)).expect(200); const ms = Date.now() - t0; rows.push([`Đợt 7 ${name} :: ${path.slice(0, 60)}`, ms, JSON.stringify(r.body).length]); expect(ms).toBeLessThan(BUDGET_MS * 3); return r.body; };
    const cov = await timedGet('phủ nghĩa vụ trang 1', `/obligations/coverage?periodId=${p.id}&pageSize=25`); expect(cov.summary.total).toBe(3000); expect(cov.summary.MISSING).toBe(3000);
    await timedGet('phủ nghĩa vụ lọc "chưa có việc"', `/obligations/coverage?periodId=${p.id}&state=MISSING&page=40&pageSize=25`);
    await timedGet('danh sách kỳ kèm tiến độ', '/tax-periods?year=2026&stats=true');
    await timedGet('xem trước đóng kỳ', `/tax-periods/${p.id}/close-preview`);
    let t0 = Date.now(); const dry = await b.http().post('/api/obligations/generate-tasks').set(auth(admin)).send({ periodId: p.id, dryRun: true }).expect(201); rows.push(['Đợt 7 tạo việc xem trước (3.000 ứng viên) :: POST /obligations/generate-tasks', Date.now() - t0, JSON.stringify(dry.body).length]);
    expect(dry.body).toMatchObject({ candidates: 3000, processed: 500, remaining: 2500 });
    t0 = Date.now(); const real = await b.http().post('/api/obligations/generate-tasks').set(auth(admin)).send({ periodId: p.id }).expect(201); const ms = Date.now() - t0; rows.push(['Đợt 7 tạo việc THẬT 500 việc :: POST /obligations/generate-tasks', ms, JSON.stringify(real.body).length]);
    expect(real.body.created + real.body.errors.length + real.body.skippedExisting).toBe(500); expect(real.body.errors).toEqual([]); expect(ms).toBeLessThan(120_000);
    expect((await b.http().post('/api/obligations/generate-tasks').set(auth(admin)).send({ periodId: p.id, dryRun: true }).expect(201)).body.candidates).toBe(2500); // chạy lại không tạo trùng
    // Bù Đợt 7: ma trận DN × kỳ, đồng bộ hạn (xem trước), đóng cả năm (xem trước), MST trùng
    const mx = await timedGet('ma trận DN × tháng trang 1 (1.000 DN)', '/obligations/matrix?year=2026&type=MONTH&pageSize=25'); expect(mx.total).toBe(1000);
    await timedGet('ma trận lọc theo tên', '/obligations/matrix?year=2026&type=MONTH&q=Hi%E1%BB%87u&pageSize=25');
    t0 = Date.now(); const sy = await b.http().post('/api/obligations/sync-deadlines').set(auth(admin)).send({ periodId: p.id, dryRun: true }).expect(201); rows.push(['Bù Đợt 7 đồng bộ hạn xem trước (500 việc mới tạo)', Date.now() - t0, JSON.stringify(sy.body).length]); expect(sy.body.candidates).toBe(0);
    t0 = Date.now(); await b.http().post('/api/tax-periods/close-year').set(auth(admin)).send({ year: 2026, dryRun: true }).expect(201); rows.push(['Bù Đợt 7 đóng cả năm xem trước', Date.now() - t0, 0]);
    await timedGet('MST trùng (1.000 DN)', '/companies/duplicates');
  }, 300_000);
  it('Đợt 8: danh sách / thống kê / hàng loạt / ZIP tài liệu với 20.000 tài liệu', async () => {
    const cat = await b.prisma.documentCategory.findFirstOrThrow({ where: { organizationId: orgId, key: 'CONTRACT' } });
    const cos = await b.prisma.company.findMany({ where: { organizationId: orgId }, select: { id: true }, take: 1000 });
    const N = 20000; const base = Date.now();
    const docs = Array.from({ length: N }, (_, i) => ({ id: randomUUID(), organizationId: orgId, companyId: cos[i % cos.length].id, categoryId: cat.id, name: `Hợp đồng hiệu năng ${i}.pdf`, status: (i % 20 === 0 ? 'NEEDS_CONFIRMATION' : 'CONFIRMED') as 'NEEDS_CONFIRMATION' | 'CONFIRMED', uploaderId: staffId, createdAt: new Date(base - i * 60000) }));
    for (let i = 0; i < N; i += 5000) await b.prisma.document.createMany({ data: docs.slice(i, i + 5000) });
    await b.prisma.documentVersion.createMany({ data: docs.map((d, i) => ({ organizationId: orgId, documentId: d.id, version: 1, fileName: d.name, mimeType: 'application/pdf', size: 1000 + i, sha256: String(i).padStart(64, '0'), storageKey: `perf/${d.id}`, uploaderId: staffId })) });
    await b.prisma.$executeRawUnsafe('ANALYZE');
    const timedDoc = async (name: string, path: string, who = admin) => { await b.http().get(`/api${path}`).set(auth(who)).expect(200); const t0 = Date.now(); const r = await b.http().get(`/api${path}`).set(auth(who)).expect(200); const ms = Date.now() - t0; rows.push([`Đợt 8 ${name} :: ${path.slice(0, 60)}`, ms, JSON.stringify(r.body).length]); expect(ms).toBeLessThan(BUDGET_MS * 3); return r.body; };
    const l1 = await timedDoc('danh sách trang 1', '/documents?page=1&pageSize=25'); expect(l1.total).toBeGreaterThanOrEqual(N);
    await timedDoc('danh sách trang cuối-ish', '/documents?page=700&pageSize=25');
    await timedDoc('danh sách lọc "cần xác nhận"', '/documents?status=NEEDS_CONFIRMATION&pageSize=25');
    await timedDoc('danh sách sắp theo tên', '/documents?sort=name&order=asc&pageSize=25');
    await timedDoc('danh sách tìm tên', '/documents?q=hi%E1%BB%87u%20n%C4%83ng%20777');
    await timedDoc('danh sách nhân viên (bị giới hạn phạm vi)', '/documents?page=1&pageSize=25', staff);
    const st = await timedDoc('thống kê', '/documents/stats'); expect(st.total).toBeGreaterThanOrEqual(N);
    await timedDoc('thống kê nhân viên', '/documents/stats', staff);
    // hàng loạt THẬT: xác nhận 500 (đang chờ) và xóa mềm 500 theo bộ lọc
    let t0 = Date.now(); const cf = await b.http().post('/api/documents/bulk').set(auth(admin)).send({ action: 'delete', allMatching: true, filter: { status: 'NEEDS_CONFIRMATION' } }).expect(201); let ms = Date.now() - t0;
    rows.push(['Đợt 8 hàng loạt THẬT xóa mềm ~1.000 tài liệu chờ xác nhận :: POST /documents/bulk', ms, JSON.stringify(cf.body).length]); expect(cf.body.ok + cf.body.failedCount).toBe(cf.body.matched); expect(ms).toBeLessThan(120_000);
    // ZIP 60 tệp thật
    const ids: string[] = [];
    for (let i = 0; i < 60; i++) { const r = await b.http().post('/api/documents/upload').set(auth(admin)).field('companyId', cos[0].id).field('categoryId', cat.id).attach('files', Buffer.from(`%PDF-1.4\n${base} ${i} ${'x'.repeat(20000)}\n%%EOF`), `zip-perf-${i}.pdf`).expect(201); ids.push(r.body.results[0].documentId); }
    t0 = Date.now(); const z = await b.http().post('/api/documents/download-zip').set(auth(admin)).send({ ids }).buffer().parse((res, cb) => { const ch: Buffer[] = []; res.on('data', (c: Buffer) => ch.push(c)); res.on('end', () => cb(null, Buffer.concat(ch))); }).expect(201); ms = Date.now() - t0;
    rows.push(['Đợt 8 ZIP 60 tệp (~1,2 MB) :: POST /documents/download-zip', ms, (z.body as Buffer).length]); expect(z.headers['x-zip-count']).toBe('60'); expect(ms).toBeLessThan(BUDGET_MS * 3);
  }, 600_000);
  it('Đợt 9: hộp thư phê duyệt / kiểm tra workflow / duyệt hàng loạt với 36.000 việc', async () => {
    const wf = await b.prisma.workflow.findFirstOrThrow({ where: { organizationId: orgId, isDefault: true }, include: { steps: true } });
    await b.prisma.task.updateMany({ where: { organizationId: orgId, workflowId: null }, data: { workflowId: wf.id } });
    const reviewable = await b.prisma.task.count({ where: { organizationId: orgId, status: { in: ['WAITING_REVIEW', 'WAITING_APPROVAL'] } } });
    await b.prisma.$executeRawUnsafe('ANALYZE');
    const timedGet = async (name: string, path: string, who = admin) => { await b.http().get(`/api${path}`).set(auth(who)).expect(200); const t0 = Date.now(); const r = await b.http().get(`/api${path}`).set(auth(who)).expect(200); const ms = Date.now() - t0; rows.push([`Đợt 9 ${name} :: ${path.slice(0, 60)}`, ms, JSON.stringify(r.body).length]); expect(ms).toBeLessThan(BUDGET_MS * 3); return r.body; };
    const all = await timedGet('hộp thư toàn bộ (quản lý)', '/approvals?scope=all&page=1&pageSize=25'); expect(all.total).toBe(reviewable);
    await timedGet('hộp thư toàn bộ lọc chờ phê duyệt, trang 10', '/approvals?scope=all&kind=approve&page=10&pageSize=25');
    await timedGet('hộp thư của admin (chờ tôi)', '/approvals?scope=mine&page=1&pageSize=25');
    await timedGet('hộp thư của nhân viên (bị giới hạn phạm vi)', '/approvals?scope=mine&page=1&pageSize=25', staff);
    await timedGet('danh sách workflow kèm số việc đang chạy', '/workflows');
    let t0 = Date.now(); const chk = await b.http().post('/api/workflows/check').set(auth(admin)).send({ id: wf.id, name: wf.name, requireReview: wf.requireReview, requireApproval: wf.requireApproval, requireDocuments: false, requireChecklist: false, steps: wf.steps.map((s) => ({ fromStatus: s.fromStatus, toStatus: s.toStatus, actors: s.actors, conditions: s.conditions, requireNote: s.requireNote })) }).expect(201);
    rows.push(['Đợt 9 kiểm tra workflow (đếm việc đang chạy) :: POST /workflows/check', Date.now() - t0, JSON.stringify(chk.body).length]); expect(chk.body.ok).toBe(true); expect(chk.body.openTasks).toBeGreaterThan(1000);
    const ids = all.items.slice(0, 25).map((x: any) => x.id);
    const pick = (await b.http().get('/api/approvals?scope=all&kind=review&page=2&pageSize=100').set(auth(admin)).expect(200)).body.items.map((x: any) => x.id).slice(0, 100);
    t0 = Date.now(); const bulk = await b.http().post('/api/approvals/bulk').set(auth(admin)).send({ ids: pick, decision: 'approve' }).expect(201); const ms = Date.now() - t0;
    rows.push([`Đợt 9 duyệt hàng loạt THẬT ${pick.length} việc :: POST /approvals/bulk`, ms, JSON.stringify(bulk.body).length]); expect(bulk.body.ok + bulk.body.failedCount).toBe(pick.length); expect(ms).toBeLessThan(120_000);
    expect(ids.length).toBeGreaterThan(0);
  }, 300_000);
  it('Đợt 10: tổng quan deadline / xem trước automation / quét deadline với 36.000 việc', async () => {
    await b.prisma.$executeRawUnsafe('ANALYZE');
    const timedGet = async (name: string, path: string, who = admin) => { await b.http().get(`/api${path}`).set(auth(who)).expect(200); const t0 = Date.now(); const r = await b.http().get(`/api${path}`).set(auth(who)).expect(200); const ms = Date.now() - t0; rows.push([`Đợt 10 ${name} :: ${path.slice(0, 60)}`, ms, JSON.stringify(r.body).length]); expect(ms).toBeLessThan(BUDGET_MS * 3); return r.body; };
    const ov = await timedGet('tổng quan deadline (quản trị)', '/deadlines/overview'); expect(ov.counts.within30).toBeGreaterThan(0);
    await timedGet('tổng quan deadline (nhân viên, giới hạn phạm vi)', '/deadlines/overview', staff);
    await timedGet('bộ đếm lịch', '/calendar/summary');
    const rule = (await b.http().post('/api/automation/rules').set(auth(admin)).send({ name: 'Perf xem trước', trigger: 'TASK_OVERDUE', isActive: false, conditions: [{ field: 'priority', op: 'in', value: ['LOW', 'NORMAL'] }], actions: [{ type: 'SET_PRIORITY', params: { priority: 'HIGH' } }] }).expect(201)).body;
    let t0 = Date.now(); const pv = await b.http().post(`/api/automation/rules/${rule.id}/preview`).set(auth(admin)).expect(201);
    rows.push(['Đợt 10 xem trước quy tắc (quét tối đa 5.000 việc mở) :: POST /automation/rules/:id/preview', Date.now() - t0, JSON.stringify(pv.body).length]); expect(pv.body.scanned).toBeGreaterThan(0);
    t0 = Date.now(); const scan = await b.http().post('/api/deadlines/scan').set(auth(admin)).expect(201);
    rows.push([`Đợt 10 quét deadline thủ công (${scan.body.alerts} nhắc, ${scan.body.overdue} quá hạn) :: POST /deadlines/scan`, Date.now() - t0, JSON.stringify(scan.body).length]);
    t0 = Date.now(); const again = await b.app.get(JobsService).deadlineScan(orgId);
    rows.push(['Đợt 10 quét lần 2 cùng ngày (idempotent, không gửi thêm) :: deadlineScan', Date.now() - t0, JSON.stringify(again).length]); expect(again.alerts + again.overdue + again.milestones).toBe(0);
  }, 300_000);
  it('Đợt 11: dashboard / báo cáo (theo kỳ, quá hạn, nhân viên, xuất file) với 36.000 việc', async () => {
    await b.prisma.$executeRawUnsafe('ANALYZE');
    const timedGet = async (name: string, path: string, who = admin) => { await b.http().get(`/api${path}`).set(auth(who)).expect(200); const t0 = Date.now(); const r = await b.http().get(`/api${path}`).set(auth(who)).expect(200); const ms = Date.now() - t0; rows.push([`Đợt 11 ${name} :: ${path.slice(0, 60)}`, ms, JSON.stringify(r.body).length]); expect(ms).toBeLessThan(BUDGET_MS * 3); return r.body; };
    const sum = await timedGet('dashboard summary (quản trị)', '/dashboard/summary'); expect(sum.open).toBeGreaterThan(0);
    await timedGet('dashboard summary (nhân viên)', '/dashboard/summary', staff);
    await timedGet('smart-home (tính tải mọi nhân viên)', '/dashboard/smart-home');
    await timedGet('rủi ro DN (đang hoạt động)', '/dashboard/risk?minLevel=MEDIUM&limit=50');
    await timedGet('báo cáo quản lý', '/reports/management');
    await timedGet('báo cáo theo kỳ', '/reports/periods');
    await timedGet('báo cáo nhân viên (đúng hạn / TB ngày xử lý)', '/reports/employees');
    await timedGet('báo cáo khối lượng', '/reports/workload');
    const od = await timedGet('việc quá hạn trang 1', '/reports/overdue?page=1&pageSize=50'); expect(od.total).toBeGreaterThan(0);
    await timedGet('việc quá hạn trang 20 (nhân viên)', '/reports/overdue?page=20&pageSize=50', staff);
    const t0 = Date.now(); const ex = await b.http().get('/api/reports/overdue?format=csv').set(auth(admin)).buffer().parse((res, cb) => { const ch: Buffer[] = []; res.on('data', (d: Buffer) => ch.push(d)); res.on('end', () => cb(null, Buffer.concat(ch))); }).expect(200);
    rows.push(['Đợt 11 xuất CSV việc quá hạn (tối đa 20.000 dòng) :: /reports/overdue?format=csv', Date.now() - t0, (ex.body as Buffer).length]); expect(Date.now() - t0).toBeLessThan(BUDGET_MS * 6);
  }, 300_000);
  it('Đợt 5: danh sách / xuất / hàng loạt (xem trước) / hồ sơ nhân viên với ~1.500 nhân viên', async () => {
    const role = await b.prisma.role.findFirstOrThrow({ where: { organizationId: orgId, key: 'STAFF' } });
    const stub = (await b.prisma.user.findFirstOrThrow({ where: { id: staffId } })).passwordHash;
    await b.prisma.user.createMany({ data: Array.from({ length: 1500 }, (_, i) => ({ organizationId: orgId, email: `perf5-${i}-${Date.now()}@perf.local`, passwordHash: stub, fullName: `Nhân viên hiệu năng ${i}`, roleId: role.id, position: i % 3 ? 'Kế toán' : null })) });
    const total = await b.prisma.user.count({ where: { organizationId: orgId, deletedAt: null } });
    const run = async (name: string, path: string, method: 'get' | 'post' = 'get', body?: any, expectStatus = 200) => {
      const call = () => (method === 'get' ? b.http().get(`/api${path}`).set(auth(admin)) : b.http().post(`/api${path}`).set(auth(admin)).send(body)).buffer().parse((res, cb) => { const ch: Buffer[] = []; res.on('data', (d: Buffer) => ch.push(d)); res.on('end', () => cb(null, Buffer.concat(ch))); });
      await call().expect(expectStatus); const t0 = Date.now(); const r = await call().expect(expectStatus); const ms = Date.now() - t0;
      rows.push([`Đợt 5 ${name} :: ${path}`, ms, (r.body as Buffer).length]); expect(ms).toBeLessThan(BUDGET_MS * 3);
    };
    await run('danh sách trang 1', '/employees?page=1&pageSize=25');
    await run('danh sách sắp theo vai trò', '/employees?sort=role&order=desc&pageSize=100');
    await run('danh sách tìm "hiệu năng 77"', '/employees?q=hi%E1%BB%87u%20n%C4%83ng%2077');
    await run('xuất Excel toàn bộ', '/employees/export?format=xlsx');
    await run('hàng loạt dryRun theo bộ lọc', '/employees/bulk', 'post', { action: 'setRole', roleId: role.id, allMatching: true, filter: { status: 'ACTIVE' }, dryRun: true }, 201);
    await run('hồ sơ nhân viên (~1.400 việc)', `/employees/${staffId}/workspace`);
    expect(total).toBeGreaterThan(1500);
  }, 180_000);
  it('Phase 10: MỌI route GET không tham số (danh sách/tổng quan) với dữ liệu lớn: <3 giây, <3 MB, không lỗi 5xx; phân trang chặn pageSize quá cỡ', async () => {
    const inst: any = b.app.getHttpAdapter().getInstance(); const paths = new Set<string>();
    const walk = (st: any[]) => { for (const l of st) { if (l.route && l.route.methods.get && !l.route.path.includes(':')) paths.add(l.route.path); else if (l.handle?.stack) walk(l.handle.stack); } };
    walk((inst.router ?? inst._router).stack);
    const skip = /(\/auth\/|\/docs|\/export|\/download|\/platform-admin|\/tools|\/backups\/|\/health)/;
    const slow: string[] = []; const big: string[] = []; const err: string[] = []; let n = 0; const t00 = Date.now();
    for (const path of [...paths].filter((x) => !skip.test(x)).sort()) {
      const t0 = Date.now(); const r = await b.http().get(path).set(auth(admin)); const ms = Date.now() - t0; n++;
      rows.push([`Phase10 GET ${path}`, ms, JSON.stringify(r.body ?? '').length]);
      if (r.status >= 500) err.push(`${path} → ${r.status}`);
      if (ms > 3000) slow.push(`${path} ${ms}ms`);
      if (JSON.stringify(r.body ?? '').length > 3_000_000) big.push(`${path} ${Math.round(JSON.stringify(r.body).length / 1024)}KB`);
    }
    console.log(`Phase 10: đã gọi ${n} route GET trong ${Date.now() - t00}ms; chậm: ${slow.length}, lớn: ${big.length}`);
    expect({ err, slow, big }).toEqual({ err: [], slow: [], big: [] });
    // pageSize quá cỡ: hoặc bị từ chối (400), hoặc bị cắt về trần (≤500 dòng) – không bao giờ trả cả bảng.
    for (const p of ['/companies', '/tasks', '/documents', '/employees', '/approvals', '/audit-logs', '/reports/overdue', '/reports/companies']) {
      const r = await b.http().get(`/api${p}?pageSize=100000`).set(auth(admin));
      if (r.status !== 400) { expect(r.status).toBe(200); const arr = Array.isArray(r.body) ? r.body : (r.body.items ?? r.body.rows ?? []); expect({ p, n: arr.length <= 500 }).toEqual({ p, n: true }); }
    }
  }, 300_000);
});
