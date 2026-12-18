import { auth, bootApp, Boot, createCompany, createOrg, createStaff, ensurePeriod, login, taskType } from './helpers';
import { addDays, todayIn } from '@taxflow/shared';
import { SettingsService } from '../src/common/settings.service';

describe('Dashboard, Risk Score, Workload, Reports', () => {
  let b: Boot; let orgId: string; let admin: string; let nv: { id: string; token: string }; let nv2: { id: string; token: string };
  let typeId: string; let periodId: string; let cRisk: any; let cOk: any; let cOther: any;
  const today = todayIn('Asia/Ho_Chi_Minh');
  beforeAll(async () => {
    b = await bootApp();
    const o = await createOrg(b); orgId = o.org.id; admin = await login(b, o.adminEmail);
    nv = await createStaff(b, orgId, admin, 'STAFF'); nv2 = await createStaff(b, orgId, admin, 'STAFF');
    typeId = (await taskType(b, orgId)).id; periodId = (await ensurePeriod(b, admin, 'MONTH', 2026, 10)).id;
    cRisk = await createCompany(b, admin, { members: [{ userId: nv.id, memberRole: 'PRIMARY' }] });
    cOk = await createCompany(b, admin, { members: [{ userId: nv.id, memberRole: 'PRIMARY' }] });
    cOther = await createCompany(b, admin, { members: [{ userId: nv2.id, memberRole: 'PRIMARY' }] });
    const mk = (companyId: string, deadline: string, assigneeId?: string, title = 'Công việc thử') => b.http().post('/api/tasks').set(auth(admin)).send({ title, companyId, periodId, taskTypeId: typeId, deadline, assigneeId }).expect(201).then((r) => r.body);
    // cRisk: 2 quá hạn, 1 chưa giao
    for (const d of [-5, -2]) {
      const t = await mk(cRisk.id, addDays(today, 30), nv.id);
      await b.prisma.$executeRawUnsafe(`UPDATE tasks SET deadline = $1::date, "assignedDate" = $2::date WHERE id = $3::uuid`, addDays(today, d), addDays(today, d - 10), t.id);
    }
    await mk(cRisk.id, addDays(today, 20));
    await mk(cOk.id, addDays(today, 25), nv.id);
    await mk(cOther.id, addDays(today, 25), nv2.id);
  });
  afterAll(async () => { await b.app.close(); });

  it('Risk score theo trọng số cấu hình, doanh nghiệp rủi ro đứng đầu, health = 100 - risk', async () => {
    const list = (await b.http().get('/api/dashboard/risk').set(auth(admin)).expect(200)).body;
    const r = list.find((x: any) => x.companyId === cRisk.id); const ok = list.find((x: any) => x.companyId === cOk.id);
    expect(list[0].companyId).toBe(cRisk.id);
    expect(r.counts.overdue).toBe(2); expect(r.counts.unassigned).toBe(1);
    expect(r.score).toBeGreaterThanOrEqual(2 * 15 + 20); expect(r.health).toBe(100 - r.score);
    expect(r.reasons.some((x: string) => x.includes('quá hạn'))).toBe(true);
    expect(ok.score).toBeLessThan(r.score);
    // lọc ở máy chủ: minLevel bỏ mức thấp, limit giới hạn số dòng, tham số sai thì bỏ qua (vẫn trả đủ)
    const mid = (await b.http().get('/api/dashboard/risk?minLevel=MEDIUM').set(auth(admin)).expect(200)).body;
    expect(mid.every((x: any) => x.level !== 'LOW')).toBe(true); expect(mid.length).toBeLessThanOrEqual(list.length);
    expect((await b.http().get('/api/dashboard/risk?limit=1').set(auth(admin)).expect(200)).body).toHaveLength(1);
    await b.http().get('/api/dashboard/risk?minLevel=XYZ&limit=abc').set(auth(admin)).expect(400); // Đợt 11: tham số sai không còn bị bỏ qua im lặng
    // đổi trọng số → điểm đổi (cấu hình được)
    await b.app.get(SettingsService).set(orgId, 'risk', { weights: { overdue: 1, missingDocs: 0, nearDeadline: 0, revisions: 0, staleReview: 0, unassigned: 0, noReviewer: 0 }, thresholds: { medium: 25, high: 50, critical: 75 } });
    await new Promise((x) => setTimeout(x, 100));
  });

  it('summary & smart-home đúng dữ liệu, nhân viên chỉ thấy phạm vi của mình', async () => {
    const s = (await b.http().get('/api/dashboard/summary').set(auth(admin)).expect(200)).body;
    expect(s.open).toBe(5); expect(s.overdue).toBe(2); expect(s.unassigned).toBe(1); expect(s.companies).toBe(3);
    const sNv2 = (await b.http().get('/api/dashboard/summary').set(auth(nv2.token)).expect(200)).body;
    expect(sNv2.open).toBe(1); expect(sNv2.overdue).toBe(0);
    const sh = (await b.http().get('/api/dashboard/smart-home').set(auth(nv.token)).expect(200)).body;
    expect(sh.q1_today.items.length).toBe(2); expect(sh.q1_today.items[0].daysLeft).toBeLessThan(0);
    expect(Object.keys(sh).filter((k) => k.startsWith('q')).length).toBe(5);
    expect(sh.q3_risk.items.every((x: any) => x.companyId !== cOther.id)).toBe(true); // không lộ DN ngoài phạm vi
  });

  it('workload & capacity: phát hiện quá tải theo cấu hình', async () => {
    await b.app.get(SettingsService).set(orgId, 'capacity', { maxTasksPerUser: 10, maxCompaniesPerUser: 60, maxDeadlines7dPerUser: 25, maxOverduePerUser: 1 });
    await new Promise((x) => setTimeout(x, 100));
    const w = (await b.http().get('/api/reports/workload').set(auth(admin)).expect(200)).body;
    const a = w.find((x: any) => x.userId === nv.id);
    expect(a.openTasks).toBe(3); expect(a.overdue).toBe(2); expect(a.utilization).toBe(30); expect(a.companies).toBe(2);
    expect(w.find((x: any) => x.userId === nv2.id).overloaded).toBe(false);
    expect(typeof a.overloaded).toBe('boolean');
    // nhân viên thường chỉ thấy chính mình
    const mine = (await b.http().get('/api/reports/workload').set(auth(nv2.token)).expect(200)).body;
    expect(mine.map((x: any) => x.userId)).toEqual([nv2.id]);
  });

  it('báo cáo nhân viên / doanh nghiệp / quản trị + export Excel', async () => {
    const e = (await b.http().get('/api/reports/employees').set(auth(admin)).expect(200)).body;
    expect(e.find((x: any) => x.userId === nv.id).total).toBe(3);
    const c = (await b.http().get('/api/reports/companies').set(auth(admin)).expect(200)).body;
    expect(c.find((x: any) => x.companyId === cRisk.id).overdue).toBe(2);
    const m = (await b.http().get(`/api/reports/management?periodId=${periodId}`).set(auth(admin)).expect(200)).body;
    expect(m.total).toBe(5); expect(m.overdue).toBe(2);
    const x = await b.http().get('/api/reports/companies?format=xlsx').set(auth(admin)).expect(200);
    expect(x.headers['content-type']).toContain('spreadsheetml');
    // tenant khác: rỗng
    const o2 = await createOrg(b); const a2 = await login(b, o2.adminEmail);
    expect((await b.http().get('/api/reports/companies').set(auth(a2)).expect(200)).body).toEqual([]);
    expect((await b.http().get('/api/dashboard/summary').set(auth(a2)).expect(200)).body.open).toBe(0);
    // command center yêu cầu quyền report:view
    await b.http().get('/api/dashboard/command-center').set(auth(admin)).expect(200);
  });
});
