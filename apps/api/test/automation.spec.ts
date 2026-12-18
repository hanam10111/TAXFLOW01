import { auth, bootApp, Boot, createCompany, createOrg, createStaff, ensurePeriod, login, taskType } from './helpers';
import { JobsService } from '../src/modules/scheduler/scheduler.module';
import { addDays, todayIn } from '@taxflow/shared';

const wait = async (fn: () => Promise<boolean>, ms = 3000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 50)); } return false; };

describe('Automation & Workflow builder', () => {
  let b: Boot; let orgId: string; let admin: string; let nv: { id: string; token: string }; let tagId: string; let typeId: string; let companyId: string; let periodId: string;
  const today = todayIn('Asia/Ho_Chi_Minh');
  beforeAll(async () => {
    b = await bootApp();
    const o = await createOrg(b); orgId = o.org.id; admin = await login(b, o.adminEmail);
    nv = await createStaff(b, orgId, admin, 'STAFF');
    tagId = (await b.http().post('/api/tags').set(auth(admin)).send({ name: 'Gấp', color: '#ef4444' }).expect(201)).body.id;
    typeId = (await taskType(b, orgId)).id; companyId = (await createCompany(b, admin)).id; periodId = (await ensurePeriod(b, admin, 'MONTH', 2026, 11)).id;
  });
  afterAll(async () => { await b.app.close(); });
  const mk = (over: any = {}) => b.http().post('/api/tasks').set(auth(admin)).send({ title: 'Việc thử', companyId, periodId, taskTypeId: typeId, deadline: addDays(today, 20), assigneeId: nv.id, ...over }).then((r) => { if (r.status !== 201) throw new Error(JSON.stringify(r.body)); return r.body; });
  const rule = (over: any) => b.http().post('/api/automation/rules').set(auth(admin)).send({ conditions: [], isActive: true, ...over });

  it('TASK_CREATED + điều kiện: chỉ việc khẩn mới gắn tag & báo', async () => {
    await rule({ name: 'Việc khẩn', trigger: 'TASK_CREATED', conditions: [{ field: 'priority', op: 'eq', value: 'URGENT' }], actions: [{ type: 'ADD_TAG', params: { tagId } }, { type: 'NOTIFY', params: { recipients: ['ASSIGNEE'], title: 'Việc khẩn {{code}}' } }] }).expect(201);
    const urgent = await mk({ priority: 'URGENT' }); const normal = await mk({ priority: 'NORMAL' });
    expect(await wait(async () => (await b.prisma.taskTag.count({ where: { taskId: urgent.id } })) === 1)).toBe(true);
    await new Promise((r) => setTimeout(r, 300));
    expect(await b.prisma.taskTag.count({ where: { taskId: normal.id } })).toBe(0);
    expect(await b.prisma.notification.count({ where: { userId: nv.id, entityId: urgent.id, category: 'SYSTEM' } })).toBe(1);
  });

  it('DEADLINE_APPROACHING: chạy đúng một lần cho mỗi mốc (dedupe)', async () => {
    const r = (await rule({ name: 'Còn 3 ngày → khẩn', trigger: 'DEADLINE_APPROACHING', triggerConfig: { days: 3 }, actions: [{ type: 'SET_PRIORITY', params: { priority: 'URGENT' } }] }).expect(201)).body;
    const t = await mk({ deadline: addDays(today, 3) });
    const jobs = b.app.get(JobsService);
    await jobs.deadlineScan(orgId);
    expect(await wait(async () => (await b.prisma.task.findUniqueOrThrow({ where: { id: t.id } })).priority === 'URGENT')).toBe(true);
    await jobs.deadlineScan(orgId); await new Promise((x) => setTimeout(x, 300));
    expect((await b.prisma.automationRule.findUniqueOrThrow({ where: { id: r.id } })).runCount).toBe(1);
    expect(await b.prisma.automationRun.count({ where: { ruleId: r.id } })).toBe(1);
  });

  it('SET_STATUS không được vượt rào workflow (không tự hoàn thành)', async () => {
    const r = (await rule({ name: 'Tự hoàn thành', trigger: 'TASK_CREATED', conditions: [{ field: 'taskTypeCode', op: 'eq', value: 'GTGT_THANG' }], actions: [{ type: 'SET_STATUS', params: { to: 'COMPLETED' } }] }).expect(201)).body;
    const t = await mk();
    expect(await wait(async () => (await b.prisma.automationRun.count({ where: { ruleId: r.id, entityId: t.id } })) === 1)).toBe(true);
    expect((await b.prisma.task.findUniqueOrThrow({ where: { id: t.id } })).status).not.toBe('COMPLETED');
    const run = await b.prisma.automationRun.findFirstOrThrow({ where: { ruleId: r.id, entityId: t.id } });
    expect(run.status).toBe('SKIPPED');
  });

  it('validate + phân quyền + test chạy thử + cách ly tenant', async () => {
    await rule({ name: 'x1', trigger: 'TASK_CREATED', actions: [] }).expect(400);
    await rule({ name: 'x2', trigger: 'TASK_CREATED', actions: [{ type: 'NOTIFY', params: { recipients: ['HACKER'], title: 't' } }] }).expect(400);
    await rule({ name: 'x3', trigger: 'DEADLINE_APPROACHING', actions: [{ type: 'SET_PRIORITY', params: { priority: 'HIGH' } }] }).expect(400);
    await rule({ name: 'x4', trigger: 'TASK_CREATED', actions: [{ type: 'ADD_TAG', params: { tagId: '00000000-0000-4000-8000-000000000000' } }] }).expect(400);
    await b.http().post('/api/automation/rules').set(auth(nv.token)).send({ name: 'abc', trigger: 'TASK_CREATED', conditions: [], actions: [{ type: 'SET_PRIORITY', params: { priority: 'HIGH' } }] }).expect(403);
    const low = await mk({ priority: 'LOW' });
    const r = (await rule({ name: 'Test dry', trigger: 'TASK_CREATED', conditions: [{ field: 'priority', op: 'eq', value: 'LOW' }], actions: [{ type: 'SET_PRIORITY', params: { priority: 'HIGH' } }] }).expect(201)).body;
    expect((await b.http().post(`/api/automation/rules/${r.id}/test`).set(auth(admin)).send({ taskId: low.id }).expect(201)).body.matches).toBe(true);
    const o2 = await createOrg(b); const a2 = await login(b, o2.adminEmail);
    await b.http().put(`/api/automation/rules/${r.id}`).set(auth(a2)).send({ name: 'hack', trigger: 'TASK_CREATED', conditions: [], actions: [{ type: 'SET_PRIORITY', params: { priority: 'HIGH' } }] }).expect(404);
    expect((await b.http().get('/api/automation/rules').set(auth(a2)).expect(200)).body).toEqual([]);
  });

  it('workflow builder: đồ thị, chặn cấu hình nguy hiểm, đổi cờ có hiệu lực & có audit', async () => {
    const list = (await b.http().get('/api/workflows').set(auth(admin)).expect(200)).body;
    const wf = list.find((w: any) => w.isDefault); expect(wf.graph.edges.length).toBeGreaterThan(5);
    const base = { name: wf.name, requireReview: true, requireApproval: false, requireDocuments: true, requireChecklist: false };
    const steps = wf.steps.map((s: any) => ({ fromStatus: s.fromStatus, toStatus: s.toStatus, actors: s.actors, conditions: s.conditions, requireNote: s.requireNote }));
    await b.http().put(`/api/workflows/${wf.id}`).set(auth(admin)).send({ ...base, steps: [{ fromStatus: 'IN_PROGRESS', toStatus: 'COMPLETED', actors: ['ASSIGNEE'] }] }).expect(400); // không đường tới hoàn thành / nhân viên tự hoàn thành
    await b.http().put(`/api/workflows/${wf.id}`).set(auth(admin)).send({ ...base, steps: [{ fromStatus: 'NOT_STARTED', toStatus: 'NOT_STARTED', actors: ['ASSIGNEE'] }] }).expect(400);
    await b.http().put(`/api/workflows/${wf.id}`).set(auth(nv.token)).send({ ...base, steps }).expect(403);
    await b.http().put(`/api/workflows/${wf.id}`).set(auth(admin)).send({ ...base, requireChecklist: true, steps }).then((r) => { if (r.status !== 200) throw new Error(JSON.stringify(r.body)); });
    expect((await b.http().get('/api/workflows').set(auth(admin)).expect(200)).body.find((w: any) => w.id === wf.id).requireChecklist).toBe(true);
    expect(await b.prisma.auditLog.count({ where: { organizationId: orgId, action: 'workflow.update' } })).toBe(1);
    await b.http().delete(`/api/workflows/${wf.id}`).set(auth(admin)).expect(400); // mặc định
  });
});
