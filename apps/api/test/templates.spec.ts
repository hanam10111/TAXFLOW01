import { auth, bootApp, Boot, createCompany, createOrg, createStaff, ensurePeriod, login, taskType } from './helpers';

describe('Template & sinh việc tự động', () => {
  let b: Boot; let orgId: string; let admin: string; let nv: { id: string; token: string }; let rv: { id: string };
  beforeAll(async () => {
    b = await bootApp();
    const o = await createOrg(b); orgId = o.org.id; admin = await login(b, o.adminEmail);
    nv = await createStaff(b, orgId, admin, 'STAFF'); rv = await createStaff(b, orgId, admin, 'REVIEWER');
  });
  afterAll(async () => { await b.app.close(); });

  const body = (typeId: string, over: any = {}) => ({ name: 'GTGT tháng', titlePattern: '{{taskType}} – {{period}} – {{company}}', taskTypeId: typeId, recurrence: 'MONTHLY', generateBase: 'PERIOD_END', generateOffsetDays: 1, deadlineBase: 'PERIOD_END', deadlineOffsetDays: 20, assigneeStrategy: 'COMPANY_PRIMARY', reviewerStrategy: 'COMPANY_REVIEWER', ...over });

  it('sinh việc đúng deadline/người phụ trách và idempotent', async () => {
    const tt = await taskType(b, orgId);
    const members = [{ userId: nv.id, memberRole: 'PRIMARY' }, { userId: rv.id, memberRole: 'REVIEWER' }];
    const c1 = await createCompany(b, admin, { members }); const c2 = await createCompany(b, admin, { members });
    const noOwner = await createCompany(b, admin);
    const per = await ensurePeriod(b, admin, 'MONTH', 2026, 10);
    const t = (await b.http().post('/api/task-templates').set(auth(admin)).send(body(tt.id)).expect(201)).body;

    const prev = (await b.http().post(`/api/task-templates/${t.id}/preview`).set(auth(admin)).send({ periodId: per.id }).expect(201)).body;
    expect(prev.candidates).toBe(3); expect(prev.deadline).toBe('2026-11-20');
    expect(await b.prisma.task.count({ where: { organizationId: orgId, templateId: t.id } })).toBe(0);

    const r1 = (await b.http().post(`/api/task-templates/${t.id}/generate`).set(auth(admin)).send({ periodId: per.id }).expect(201)).body;
    expect(r1.created).toBe(3); expect(r1.withoutAssignee).toBe(1); expect(r1.errors).toEqual([]);
    const task = await b.prisma.task.findFirstOrThrow({ where: { organizationId: orgId, templateId: t.id, companyId: c1.id } });
    expect(task.assigneeId).toBe(nv.id); expect(task.reviewerId).toBe(rv.id); expect(task.title).toContain('Tháng 10/2026');

    const r2 = (await b.http().post(`/api/task-templates/${t.id}/generate`).set(auth(admin)).send({ periodId: per.id }).expect(201)).body;
    expect(r2.created).toBe(0); expect(r2.skippedExisting).toBe(3);
    expect(await b.prisma.task.count({ where: { organizationId: orgId, templateId: t.id } })).toBe(3);
    void c2; void noOwner;
  });

  it('chỉ sinh cho công ty đang hoạt động, bỏ qua công ty bị khóa; kỳ sai loại bị từ chối', async () => {
    const tt = await taskType(b, orgId, 'GTGT_QUY');
    const c = await createCompany(b, admin); const locked = await createCompany(b, admin);
    await b.prisma.company.update({ where: { id: locked.id }, data: { isLocked: true } });
    const q = await ensurePeriod(b, admin, 'QUARTER', 2026, 3);
    const m = await ensurePeriod(b, admin, 'MONTH', 2026, 9);
    const t = (await b.http().post('/api/task-templates').set(auth(admin)).send(body(tt.id, { name: 'GTGT quý', recurrence: 'QUARTERLY', scopeMode: 'SELECTED', companyIds: [c.id, locked.id] })).expect(201)).body;
    await b.http().post(`/api/task-templates/${t.id}/generate`).set(auth(admin)).send({ periodId: m.id }).expect(400);
    const r = (await b.http().post(`/api/task-templates/${t.id}/generate`).set(auth(admin)).send({ periodId: q.id }).expect(201)).body;
    expect(r.created).toBe(1);
    expect(await b.prisma.task.count({ where: { organizationId: orgId, templateId: t.id, companyId: locked.id } })).toBe(0);
  });

  it('deadline cố định (31/3 năm sau kỳ) và kẹp ngày cuối tháng', async () => {
    const svc = (b.app.get as any)(require('../src/modules/templates/templates.service').TemplatesService);
    const p = { startDate: new Date('2026-01-01'), endDate: new Date('2026-12-31'), year: 2026 };
    expect(svc.computeDeadline({ deadlineBase: 'FIXED', deadlineOffsetDays: 0, fixedMonth: 3, fixedDay: 31, fixedYearOffset: 1 }, p)).toBe('2027-03-31');
    expect(svc.computeDeadline({ deadlineBase: 'FIXED', deadlineOffsetDays: 0, fixedMonth: 2, fixedDay: 30, fixedYearOffset: 1 }, p)).toBe('2027-02-28');
  });

  it('runDue theo lịch: không tạo trùng, cách ly tenant, phân quyền', async () => {
    const tt = await taskType(b, orgId);
    const c = await createCompany(b, admin);
    const t = (await b.http().post('/api/task-templates').set(auth(admin)).send(body(tt.id, { name: 'Tự động', scopeMode: 'SELECTED', companyIds: [c.id], generateOffsetDays: 0 })).expect(201)).body;
    const svc = (b.app.get as any)(require('../src/modules/templates/templates.service').TemplatesService);
    const now = new Date('2026-11-05T03:00:00Z'); // 1 tháng sau khi kỳ T10 kết thúc
    await svc.runDue(orgId, now); await svc.runDue(orgId, now);
    const n = await b.prisma.task.count({ where: { organizationId: orgId, templateId: t.id, companyId: c.id } });
    expect(n).toBeGreaterThanOrEqual(1);
    const dup = await b.prisma.$queryRawUnsafe<any[]>(`SELECT "periodId", count(*)::int c FROM tasks WHERE "templateId"=$1::uuid AND "companyId"=$2::uuid AND "deletedAt" IS NULL GROUP BY "periodId" HAVING count(*)>1`, t.id, c.id);
    expect(dup).toEqual([]);
    // org khác không thấy / không dùng được template
    const o2 = await createOrg(b); const a2 = await login(b, o2.adminEmail);
    expect((await b.http().get('/api/task-templates').set(auth(a2)).expect(200)).body.find((x: any) => x.id === t.id)).toBeUndefined();
    await b.http().post(`/api/task-templates/${t.id}/preview`).set(auth(a2)).send({ periodId: (await ensurePeriod(b, a2, 'MONTH', 2026, 10)).id }).expect(404);
    // nhân viên thường không quản lý template
    await b.http().post('/api/task-templates').set(auth(nv.token)).send(body(tt.id)).expect(403);
  });
});
