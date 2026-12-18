import { auth, bootApp, Boot, createCompany, createOrg, createStaff, ensurePeriod, login, taskType } from './helpers';
import { JobsService } from '../src/modules/scheduler/scheduler.module';
import { addDays, todayIn } from '@taxflow/shared';

describe('Lịch thuế, cảnh báo deadline, thông báo', () => {
  let b: Boot; let orgId: string; let admin: string; let nv: { id: string; token: string }; let other: { id: string; token: string };
  let jobs: JobsService; const today = todayIn('Asia/Ho_Chi_Minh');
  beforeAll(async () => {
    b = await bootApp(); jobs = b.app.get(JobsService);
    const o = await createOrg(b); orgId = o.org.id; admin = await login(b, o.adminEmail);
    nv = await createStaff(b, orgId, admin, 'STAFF'); other = await createStaff(b, orgId, admin, 'STAFF');
  });
  afterAll(async () => { await b.app.close(); });

  async function mkTask(companyId: string, periodId: string, typeId: string, deadline: string, assigneeId?: string) {
    const r = await b.http().post('/api/tasks').set(auth(admin)).send({ title: `Việc ${deadline}`, companyId, periodId, taskTypeId: typeId, deadline, assigneeId }).expect(201);
    return r.body;
  }

  it('cảnh báo đúng mốc, không gửi trùng khi quét lại, quá hạn nhắc mỗi ngày', async () => {
    const tt = await taskType(b, orgId); const c = await createCompany(b, admin);
    const p = await ensurePeriod(b, admin, 'MONTH', 2026, 11);
    const t7 = await mkTask(c.id, p.id, tt.id, addDays(today, 7), nv.id);
    const t5 = await mkTask(c.id, p.id, tt.id, addDays(today, 5), nv.id); // không thuộc mốc
    const t0 = await mkTask(c.id, p.id, tt.id, today, nv.id);
    const tod = await b.prisma.task.create({ data: { organizationId: orgId, code: 'OD-1', title: 'Quá hạn', companyId: c.id, periodId: p.id, taskTypeId: tt.id, assigneeId: nv.id, deadline: new Date(`${addDays(today, -2)}T00:00:00Z`), assignedDate: new Date(`${addDays(today, -10)}T00:00:00Z`) } });
    const r1 = await jobs.deadlineScan(orgId);
    expect(r1.alerts).toBeGreaterThanOrEqual(2); expect(r1.overdue).toBeGreaterThanOrEqual(1);
    const list = (await b.http().get('/api/notifications?filter=unread').set(auth(nv.token)).expect(200)).body;
    const titles = list.items.map((n: any) => n.title);
    expect(titles.some((x: string) => x.includes('Còn 7 ngày'))).toBe(true);
    expect(titles.some((x: string) => x.includes('Hôm nay là hạn chót'))).toBe(true);
    expect(titles.some((x: string) => x.includes('Quá hạn 2 ngày'))).toBe(true);
    expect(list.items.some((n: any) => n.entityId === t5.id && n.category === 'DEADLINE')).toBe(false);
    const before = await b.prisma.notification.count({ where: { userId: nv.id } });
    await jobs.deadlineScan(orgId); // quét lại cùng ngày
    expect(await b.prisma.notification.count({ where: { userId: nv.id } })).toBe(before);
    // ngày hôm sau: quá hạn được nhắc lại
    await jobs.deadlineScan(orgId, new Date(Date.now() + 86400000));
    expect(await b.prisma.notification.count({ where: { userId: nv.id } })).toBeGreaterThan(before);
    // người khác không nhận thông báo của việc không phải của mình
    expect((await b.http().get('/api/notifications').set(auth(other.token)).expect(200)).body.items.some((n: any) => n.entityId === t7.id && n.category === 'DEADLINE')).toBe(false);
    void t0; void tod;
  });

  it('việc hoàn thành không bị cảnh báo; thông báo đọc/đọc tất cả/cách ly user', async () => {
    const tt = await taskType(b, orgId); const c = await createCompany(b, admin);
    const p = await ensurePeriod(b, admin, 'MONTH', 2026, 12);
    const t = await mkTask(c.id, p.id, tt.id, addDays(today, 3), other.id);
    await b.prisma.task.update({ where: { id: t.id }, data: { status: 'CANCELLED' } });
    await jobs.deadlineScan(orgId);
    expect(await b.prisma.notification.count({ where: { userId: other.id, entityId: t.id, category: 'DEADLINE' } })).toBe(0);
    const mine = (await b.http().get('/api/notifications').set(auth(nv.token)).expect(200)).body;
    expect(mine.unread).toBeGreaterThan(0);
    await b.http().post('/api/notifications/read').set(auth(other.token)).send({ ids: [mine.items[0].id] }).expect(201); // không đọc hộ người khác
    expect((await b.http().get('/api/notifications/unread-count').set(auth(nv.token)).expect(200)).body.unread).toBe(mine.unread);
    await b.http().post('/api/notifications/read-all').set(auth(nv.token)).expect(201);
    expect((await b.http().get('/api/notifications/unread-count').set(auth(nv.token)).expect(200)).body.unread).toBe(0);
  });

  it('lịch thuế: theo quyền dữ liệu, gộp mốc luật định, lọc & tổng hợp', async () => {
    const tt = await taskType(b, orgId); const c = await createCompany(b, admin, { members: [{ userId: nv.id, memberRole: 'PRIMARY' }] }); const c2 = await createCompany(b, admin);
    const p = await ensurePeriod(b, admin, 'MONTH', 2027, 1);
    const day = addDays(today, 10);
    const mine = await mkTask(c.id, p.id, tt.id, day, nv.id); await mkTask(c2.id, p.id, tt.id, day, other.id);
    await b.http().post('/api/deadlines').set(auth(admin)).send({ title: 'Hạn nộp TNCN', dueDate: day, kind: 'STATUTORY', legalBasis: 'Luật QLT 38/2019/QH14' }).expect(201);
    await b.http().post('/api/deadlines').set(auth(nv.token)).send({ title: 'x', dueDate: day }).expect(403);
    const q = `from=${today}&to=${addDays(today, 30)}`;
    const adminCal = (await b.http().get(`/api/calendar?${q}`).set(auth(admin)).expect(200)).body;
    expect(adminCal.items.filter((i: any) => i.kind === 'TASK').length).toBeGreaterThanOrEqual(2);
    const staffCal = (await b.http().get(`/api/calendar?${q}`).set(auth(nv.token)).expect(200)).body;
    expect(staffCal.items.filter((i: any) => i.kind === 'TASK').map((i: any) => i.id)).toContain(mine.id);
    expect(staffCal.items.some((i: any) => i.kind === 'TASK' && i.company.id === c2.id)).toBe(false);
    expect(staffCal.items.some((i: any) => i.kind === 'STATUTORY' && i.title === 'Hạn nộp TNCN')).toBe(true);
    const f = (await b.http().get(`/api/calendar?${q}&companyIds=${c.id}&kinds=tasks`).set(auth(admin)).expect(200)).body;
    expect(f.items.every((i: any) => i.company.id === c.id)).toBe(true);
    await b.http().get(`/api/calendar?from=${today}&to=${addDays(today, 900)}`).set(auth(admin)).expect(400);
    const s = (await b.http().get('/api/calendar/summary').set(auth(admin)).expect(200)).body;
    expect(s.within15).toBeGreaterThanOrEqual(s.within7);
    // tenant khác không thấy gì
    const o2 = await createOrg(b); const a2 = await login(b, o2.adminEmail);
    expect((await b.http().get(`/api/calendar?${q}`).set(auth(a2)).expect(200)).body.items).toEqual([]);
  });

  it('quy tắc thông báo: chỉ người có quyền chỉnh; tắt rule thì không gửi', async () => {
    await b.http().get('/api/notification-rules').set(auth(nv.token)).expect(403);
    const rules = (await b.http().get('/api/notification-rules').set(auth(admin)).expect(200)).body;
    expect(rules.find((r: any) => r.event === 'deadline.alert')).toBeTruthy();
    await b.http().put('/api/notification-rules').set(auth(admin)).send({ event: 'deadline.alert', inApp: true, email: false, recipients: ['ASSIGNEE'], isActive: false }).expect(200);
    const tt = await taskType(b, orgId); const c = await createCompany(b, admin);
    const p = await ensurePeriod(b, admin, 'MONTH', 2027, 2);
    const t = await mkTask(c.id, p.id, tt.id, addDays(today, 1), other.id);
    await jobs.deadlineScan(orgId);
    expect(await b.prisma.notification.count({ where: { userId: other.id, entityId: t.id, category: 'DEADLINE' } })).toBe(0);
  });
});
