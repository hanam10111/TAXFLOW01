import { auth, bootApp, Boot, createCompany, createOrg, createStaff, ensurePeriod, login, taskType } from './helpers';
import { addDays, todayIn } from '@taxflow/shared';
import { localMidnight } from '../src/common/date.util';

const TZ = 'Asia/Ho_Chi_Minh';

describe('Đợt 11 – Dashboard & Báo cáo', () => {
  let b: Boot; let orgId: string; let admin: string; let typeId: string;
  const today = todayIn(TZ);
  beforeAll(async () => {
    b = await bootApp();
    const o = await createOrg(b); orgId = o.org.id; admin = await login(b, o.adminEmail);
    typeId = (await taskType(b, orgId)).id;
  });
  afterAll(async () => { await b.app.close(); });
  let seq = 0;
  /** Tạo việc trực tiếp trong CSDL (kiểm soát hoàn toàn ngày giờ). */
  const mkTask = (o: { companyId: string; periodId: string; assigneeId?: string | null; status?: any; deadline?: string; assigned?: string; completedAt?: Date | null; orgId?: string; typeId?: string }) =>
    b.prisma.task.create({ data: { organizationId: o.orgId ?? orgId, code: `R11-${Date.now().toString(36)}-${seq++}`, title: 'Việc báo cáo', companyId: o.companyId, periodId: o.periodId, taskTypeId: o.typeId ?? typeId, assigneeId: o.assigneeId ?? null, status: o.status ?? 'IN_PROGRESS', deadline: new Date(`${o.deadline ?? addDays(today, 10)}T00:00:00Z`), assignedDate: new Date(`${o.assigned ?? addDays(today, -40)}T00:00:00Z`), completedAt: o.completedAt ?? null } });
  const get = (path: string, token = admin) => b.http().get(`/api${path}`).set(auth(token));

  // ───────────── AUDIT: lỗi trên mã cũ ─────────────
  it('tham số sai định dạng trả 400 (không 500), khoảng ngày ngược bị từ chối', async () => {
    await get('/dashboard/summary?companyId=abc').expect(400);
    await get('/dashboard/risk?companyId=abc').expect(400);
    await get('/dashboard/risk?minLevel=XYZ').expect(400);
    await get('/dashboard/risk?limit=-5').expect(400);
    await get(`/reports/management?from=${addDays(today, 5)}&to=${today}`).expect(400);
    await get('/reports/companies?companyId=abc').expect(400);
  });

  it('"Hoàn thành tháng này" tính theo ngày đầu tháng của múi giờ tổ chức (không lệch 7 giờ)', async () => {
    const o = await createOrg(b); const a = await login(b, o.adminEmail); const tt = (await taskType(b, o.org.id)).id;
    const c = await createCompany(b, a); const p = await ensurePeriod(b, a, 'MONTH', 2032, 1);
    const first = localMidnight(`${today.slice(0, 7)}-01`, TZ);
    const base = { companyId: c.id, periodId: p.id, orgId: o.org.id, typeId: tt, status: 'COMPLETED' };
    await mkTask({ ...base, completedAt: new Date(first.getTime() + 3600_000) }); // 01:00 sáng ngày 1 (giờ VN) → thuộc tháng này
    await mkTask({ ...base, completedAt: new Date(first.getTime() - 3600_000) }); // 23:00 ngày cuối tháng trước → không
    expect((await get('/dashboard/summary', a).expect(200)).body.completedThisMonth).toBe(1);
  });

  it('"Ai đang quá tải?" xét toàn bộ nhân viên và xếp người tải nặng nhất lên đầu (không chỉ 5 người đầu danh sách)', async () => {
    const o = await createOrg(b); const a = await login(b, o.adminEmail); const tt = (await taskType(b, o.org.id)).id;
    await b.http().put('/api/settings/workload').set(auth(a)).send({ value: { overloadOpenTasks: 1 } }).expect(200);
    const staff = [] as { id: string }[]; for (let i = 0; i < 8; i++) staff.push(await createStaff(b, o.org.id, a, 'STAFF'));
    const c = await createCompany(b, a); const p = await ensurePeriod(b, a, 'MONTH', 2032, 2);
    for (let i = 0; i < 8; i++) for (let k = 0; k < i + 2; k++) await mkTask({ companyId: c.id, periodId: p.id, orgId: o.org.id, typeId: tt, assigneeId: staff[i].id });
    const items = (await get('/dashboard/smart-home', a).expect(200)).body.q5_load.items;
    expect(items).toHaveLength(5);
    expect(items[0].userId).toBe(staff[7].id); // 9 việc – nặng nhất
    expect(items.map((x: any) => x.userId)).toEqual([7, 6, 5, 4, 3].map((i) => staff[i].id));
  });

  it('việc đã hủy không bị tính là "đang mở" hay "hoàn thành" trong báo cáo', async () => {
    const o = await createOrg(b); const a = await login(b, o.adminEmail); const tt = (await taskType(b, o.org.id)).id;
    const s = await createStaff(b, o.org.id, a, 'STAFF'); const c = await createCompany(b, a, { members: [{ userId: s.id, memberRole: 'PRIMARY' }] }); const p = await ensurePeriod(b, a, 'MONTH', 2032, 3);
    const base = { companyId: c.id, periodId: p.id, orgId: o.org.id, typeId: tt, assigneeId: s.id };
    await mkTask({ ...base, status: 'COMPLETED', completedAt: new Date() }); await mkTask({ ...base, status: 'CANCELLED' }); await mkTask({ ...base, status: 'IN_PROGRESS' });
    const emp = (await get('/reports/employees', a).expect(200)).body.find((x: any) => x.userId === s.id);
    expect(emp).toMatchObject({ total: 2, completed: 1, open: 1, completionRate: 50 });
    const co = (await get('/reports/companies', a).expect(200)).body.find((x: any) => x.companyId === c.id);
    expect(co).toMatchObject({ total: 2, completed: 1, open: 1 });
    const mg = (await get('/reports/management', a).expect(200)).body;
    expect(mg).toMatchObject({ total: 2, completed: 1, completionRate: 50, cancelled: 1 });
  });

  it('% đúng hạn của nhân viên chỉ tính trong kỳ/khoảng ngày được lọc', async () => {
    const o = await createOrg(b); const a = await login(b, o.adminEmail); const tt = (await taskType(b, o.org.id)).id;
    const s = await createStaff(b, o.org.id, a, 'STAFF'); const c = await createCompany(b, a, { members: [{ userId: s.id, memberRole: 'PRIMARY' }] });
    const pA = await ensurePeriod(b, a, 'MONTH', 2032, 4); const pB = await ensurePeriod(b, a, 'MONTH', 2032, 5);
    const base = { companyId: c.id, orgId: o.org.id, typeId: tt, assigneeId: s.id, status: 'COMPLETED' };
    await mkTask({ ...base, periodId: pA.id, deadline: addDays(today, -5), assigned: addDays(today, -30), completedAt: new Date(`${addDays(today, -10)}T05:00:00Z`) }); // đúng hạn
    await mkTask({ ...base, periodId: pB.id, deadline: addDays(today, -20), assigned: addDays(today, -40), completedAt: new Date(`${addDays(today, -10)}T05:00:00Z`) }); // trễ
    const r = (await get(`/reports/employees?periodId=${pB.id}`, a).expect(200)).body.find((x: any) => x.userId === s.id);
    expect(r).toMatchObject({ total: 1, completed: 1, onTimeRate: 0 });
    const r2 = (await get(`/reports/employees?periodId=${pA.id}`, a).expect(200)).body.find((x: any) => x.userId === s.id);
    expect(r2.onTimeRate).toBe(100);
  });

  it('xuất báo cáo cần quyền report:export và được ghi nhật ký', async () => {
    const rv = await createStaff(b, orgId, admin, 'REVIEWER'); // có report:view, không có report:export
    for (const r of ['management', 'workload', 'employees', 'companies']) {
      await get(`/reports/${r}`, rv.token).expect(r === 'workload' || r === 'employees' ? 200 : 200);
      await get(`/reports/${r}?format=xlsx`, rv.token).expect(403);
      await get(`/reports/${r}?format=csv`, rv.token).expect(403);
    }
    await get('/reports/management?format=csv').expect(200);
    expect(await b.prisma.auditLog.count({ where: { organizationId: orgId, action: 'report.export' } })).toBeGreaterThanOrEqual(1);
  });

  it('bảng rủi ro không xếp doanh nghiệp đã ngừng/tạm ngưng', async () => {
    const o = await createOrg(b); const a = await login(b, o.adminEmail); const tt = (await taskType(b, o.org.id)).id;
    const live = await createCompany(b, a); const sus = await createCompany(b, a); const p = await ensurePeriod(b, a, 'MONTH', 2032, 6);
    for (const c of [live, sus]) await mkTask({ companyId: c.id, periodId: p.id, orgId: o.org.id, typeId: tt, deadline: addDays(today, -5), assigned: addDays(today, -30) });
    await b.prisma.company.update({ where: { id: sus.id }, data: { status: 'SUSPENDED' } });
    const ids = (await get('/dashboard/risk', a).expect(200)).body.map((x: any) => x.companyId);
    expect(ids).toContain(live.id); expect(ids).not.toContain(sus.id);
  });

  // ───────────── TÍNH NĂNG MỚI ─────────────
  describe('báo cáo theo kỳ & việc quá hạn', () => {
    let o: { org: { id: string } }; let a: string; let s1: { id: string; token: string }; let s2: { id: string; token: string }; let c1: any; let c2: any; let pA: any; let pB: any; let tt: string;
    beforeAll(async () => {
      o = await createOrg(b) as any; a = await login(b, (await b.prisma.user.findFirstOrThrow({ where: { organizationId: o.org.id } })).email); tt = (await taskType(b, o.org.id)).id;
      s1 = await createStaff(b, o.org.id, a, 'STAFF'); s2 = await createStaff(b, o.org.id, a, 'STAFF');
      c1 = await createCompany(b, a, { members: [{ userId: s1.id, memberRole: 'PRIMARY' }] }); c2 = await createCompany(b, a, { members: [{ userId: s2.id, memberRole: 'PRIMARY' }] });
      pA = await ensurePeriod(b, a, 'MONTH', 2033, 1); pB = await ensurePeriod(b, a, 'MONTH', 2033, 2);
      const base = { orgId: o.org.id, typeId: tt };
      await mkTask({ ...base, companyId: c1.id, periodId: pA.id, assigneeId: s1.id, status: 'COMPLETED', completedAt: new Date() });
      await mkTask({ ...base, companyId: c1.id, periodId: pA.id, assigneeId: s1.id, deadline: addDays(today, -9), assigned: addDays(today, -30) }); // quá hạn 9 ngày
      await mkTask({ ...base, companyId: c2.id, periodId: pA.id, assigneeId: s2.id, deadline: addDays(today, -3), assigned: addDays(today, -30) }); // quá hạn 3 ngày
      await mkTask({ ...base, companyId: c2.id, periodId: pB.id, deadline: addDays(today, -1), assigned: addDays(today, -30) }); // quá hạn 1 ngày, chưa giao
      await mkTask({ ...base, companyId: c2.id, periodId: pB.id, status: 'CANCELLED', deadline: addDays(today, -50), assigned: addDays(today, -60) });
    });
    const gt = (path: string, t = a) => get(path, t);

    it('reports/periods: số liệu từng kỳ, bỏ việc đã hủy, theo phạm vi dữ liệu', async () => {
      const rows = (await gt('/reports/periods').expect(200)).body;
      const A = rows.find((r: any) => r.periodId === pA.id); const B = rows.find((r: any) => r.periodId === pB.id);
      expect(A).toMatchObject({ total: 3, completed: 1, open: 2, overdue: 2, completionRate: 33, isClosed: false });
      expect(B).toMatchObject({ total: 1, completed: 0, overdue: 1 });
      const mine = (await gt('/reports/periods', s1.token).expect(200)).body; // nhân viên chỉ thấy việc của doanh nghiệp mình phụ trách
      expect(mine).toHaveLength(1); expect(mine[0]).toMatchObject({ periodId: pA.id, total: 2, overdue: 1 });
    });

    it('reports/overdue: phân trang, sắp theo trễ lâu nhất, lọc theo kỳ/DN, phạm vi dữ liệu, xuất file', async () => {
      const r = (await gt('/reports/overdue').expect(200)).body;
      expect(r.total).toBe(3); expect(r.items.map((x: any) => x.daysOverdue)).toEqual([9, 3, 1]);
      expect(r.items[2].assignee).toBe('(chưa giao)');
      expect((await gt(`/reports/overdue?periodId=${pB.id}`).expect(200)).body.total).toBe(1);
      expect((await gt(`/reports/overdue?companyId=${c1.id}`).expect(200)).body.total).toBe(1);
      expect((await gt('/reports/overdue?page=2&pageSize=2').expect(200)).body.items).toHaveLength(1);
      await gt('/reports/overdue?pageSize=500').expect(400);
      const csv = await gt('/reports/overdue?format=csv').expect(200); expect(csv.text).toContain('Trễ (ngày)'); expect(csv.text.split('\r\n').length).toBeGreaterThanOrEqual(4);
      // nhân viên chỉ thấy việc quá hạn của doanh nghiệp mình phụ trách
      const own = (await gt('/reports/overdue', s1.token).expect(200)).body; expect(own.total).toBe(1); expect(own.items[0].daysOverdue).toBe(9);
      // tenant khác không thấy gì
      const o2 = await createOrg(b); const a2 = await login(b, o2.adminEmail);
      expect((await gt('/reports/overdue', a2).expect(200)).body.total).toBe(0);
      expect((await gt('/reports/periods', a2).expect(200)).body).toEqual([]);
    });

    it('báo cáo nhận bộ lọc kỳ, và xuất file ghi nhật ký kèm bộ lọc', async () => {
      const m = (await gt(`/reports/management?periodId=${pB.id}`).expect(200)).body;
      expect(m).toMatchObject({ total: 1, completed: 0, cancelled: 1, overdue: 1 });
      const co = (await gt(`/reports/companies?periodId=${pA.id}`).expect(200)).body;
      expect(co.map((x: any) => x.companyId).sort()).toEqual([c1.id, c2.id].sort());
      await gt('/reports/periods?format=xlsx').expect(200);
      const log = await b.prisma.auditLog.findFirst({ where: { organizationId: o.org.id, action: 'report.export' }, orderBy: { createdAt: 'desc' } });
      expect(log?.summary).toContain('tiến độ theo kỳ');
    });

    it('dashboard/summary lọc theo kỳ và doanh nghiệp đúng', async () => {
      const all = (await gt('/dashboard/summary').expect(200)).body;
      const perB = (await gt(`/dashboard/summary?periodId=${pB.id}`).expect(200)).body;
      const perC1 = (await gt(`/dashboard/summary?companyId=${c1.id}`).expect(200)).body;
      expect(all.overdue).toBe(3); expect(perB.overdue).toBe(1); expect(perC1.overdue).toBe(1);
      expect(perB.unassigned).toBe(1);
    });
  });
});
