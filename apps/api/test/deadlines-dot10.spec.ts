import { auth, bootApp, Boot, createCompany, createOrg, createStaff, ensurePeriod, login, taskType } from './helpers';
import { JobsService } from '../src/modules/scheduler/scheduler.module';
import { AutomationService } from '../src/modules/automation/automation.module';
import { addDays, todayIn } from '@taxflow/shared';

const wait = async (fn: () => Promise<boolean>, ms = 3000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 50)); } return false; };
const UUID0 = '00000000-0000-4000-8000-000000000000';

describe('Đợt 10 – Deadline & Automation', () => {
  let b: Boot; let orgId: string; let admin: string; let nv: { id: string; token: string }; let chief: { id: string; token: string }; let typeId: string; let jobs: JobsService; let auto: AutomationService;
  const today = todayIn('Asia/Ho_Chi_Minh');
  let pn = 0;
  beforeAll(async () => {
    b = await bootApp(); jobs = b.app.get(JobsService); auto = b.app.get(AutomationService);
    const o = await createOrg(b); orgId = o.org.id; admin = await login(b, o.adminEmail);
    nv = await createStaff(b, orgId, admin, 'STAFF'); chief = await createStaff(b, orgId, admin, 'CHIEF_ACCOUNTANT');
    typeId = (await taskType(b, orgId)).id;
  });
  afterAll(async () => { await b.app.close(); });
  const period = () => ensurePeriod(b, admin, 'MONTH', 2030, 1 + (pn++ % 12));
  const mk = async (companyId: string, periodId: string, deadline: string, over: any = {}) => (await b.http().post('/api/tasks').set(auth(admin)).send({ title: 'Việc thử', companyId, periodId, taskTypeId: typeId, deadline, ...over }).expect(201)).body;
  const rule = (over: any) => b.http().post('/api/automation/rules').set(auth(admin)).send({ conditions: [], isActive: true, ...over });
  const notified = (userId: string, taskId: string) => b.prisma.notification.count({ where: { userId, entityId: taskId, category: 'DEADLINE' } });

  // ───────────── AUDIT: các lỗi phát hiện trên mã cũ ─────────────
  describe('quét deadline', () => {
    it('không nhắc việc của doanh nghiệp tạm ngưng / ngừng hoạt động / đã xóa', async () => {
      const p = await period();
      const ok = await createCompany(b, admin); const sus = await createCompany(b, admin); const term = await createCompany(b, admin); const del = await createCompany(b, admin);
      const t = [] as any[];
      for (const c of [ok, sus, term, del]) t.push(await mk(c.id, p.id, addDays(today, 3), { assigneeId: nv.id }));
      await b.prisma.company.update({ where: { id: sus.id }, data: { status: 'SUSPENDED' } });
      await b.prisma.company.update({ where: { id: term.id }, data: { status: 'TERMINATED' } });
      await b.prisma.company.update({ where: { id: del.id }, data: { deletedAt: new Date() } });
      await jobs.deadlineScan(orgId);
      expect(await notified(nv.id, t[0].id)).toBe(1);
      expect(await notified(nv.id, t[1].id)).toBe(0);
      expect(await notified(nv.id, t[2].id)).toBe(0);
      expect(await notified(nv.id, t[3].id)).toBe(0);
    });

    it('việc chưa giao / người làm đã bị khóa: nhắc chuyển cho kế toán trưởng thay vì bỏ sót', async () => {
      const p = await period(); const c = await createCompany(b, admin);
      const unassigned = await mk(c.id, p.id, addDays(today, 7));
      const gone = await createStaff(b, orgId, admin, 'STAFF');
      const orphan = await mk(c.id, p.id, addDays(today, 7), { assigneeId: gone.id });
      await b.prisma.user.update({ where: { id: gone.id }, data: { status: 'LOCKED' } });
      await jobs.deadlineScan(orgId);
      expect(await notified(chief.id, unassigned.id)).toBe(1);
      expect(await notified(chief.id, orphan.id)).toBe(1);
    });

    it('cấu hình cảnh báo & bản tin được kiểm tra giá trị', async () => {
      const put = (k: string, value: any) => b.http().put(`/api/settings/${k}`).set(auth(admin)).send({ value });
      await put('alerts', { days: [-1, 3] }).expect(400);
      await put('alerts', { days: [3, 1.5] }).expect(400);
      await put('alerts', { days: [999] }).expect(400);
      await put('alerts', { days: [] }).expect(400);
      await put('alerts', { days: Array.from({ length: 20 }, (_, i) => i) }).expect(400);
      await put('briefing', { hour: 25 }).expect(400);
      await put('briefing', { minute: 61 }).expect(400);
      await put('alerts', { days: [14, 7, 3, 1, 0] }).expect(200);
      await put('alerts', { days: [30, 15, 7, 3, 1, 0] }).expect(200);
    });

    it('quét lại cùng ngày không tạo thêm email trong outbox', async () => {
      const p = await period(); const c = await createCompany(b, admin);
      const t = await mk(c.id, p.id, addDays(today, 1), { assigneeId: nv.id });
      await jobs.deadlineScan(orgId);
      const n1 = await b.prisma.emailOutbox.count({ where: { organizationId: orgId, userId: nv.id } });
      await jobs.deadlineScan(orgId);
      expect(await b.prisma.emailOutbox.count({ where: { organizationId: orgId, userId: nv.id } })).toBe(n1);
      void t;
    });
  });

  describe('automation', () => {
    it('quy tắc "quá hạn" vẫn chạy khi thông báo quá hạn bị tắt', async () => {
      await b.http().put('/api/notification-rules').set(auth(admin)).send({ event: 'task.overdue', inApp: true, email: false, recipients: ['ASSIGNEE'], isActive: false }).expect(200);
      const p = await period(); const c = await createCompany(b, admin);
      const t = await mk(c.id, p.id, addDays(today, 10), { assigneeId: nv.id, priority: 'LOW' });
      await b.prisma.task.update({ where: { id: t.id }, data: { assignedDate: new Date(`${addDays(today, -20)}T00:00:00Z`), deadline: new Date(`${addDays(today, -3)}T00:00:00Z`) } });
      const r = (await rule({ name: 'Quá hạn → khẩn', trigger: 'TASK_OVERDUE', conditions: [{ field: 'companyId', op: 'eq', value: c.id }], actions: [{ type: 'SET_PRIORITY', params: { priority: 'URGENT' } }] }).expect(201)).body;
      await jobs.deadlineScan(orgId);
      expect(await wait(async () => (await b.prisma.task.findUniqueOrThrow({ where: { id: t.id } })).priority === 'URGENT')).toBe(true);
      await b.http().put('/api/notification-rules').set(auth(admin)).send({ event: 'task.overdue', inApp: true, email: true, recipients: ['ASSIGNEE', 'REVIEWER', 'CHIEF', 'MANAGER'], isActive: true }).expect(200);
      void r;
    });

    it('kiểm tra đầy đủ tham số hành động & điều kiện', async () => {
      const base = { name: 'Kiểm tra', trigger: 'TASK_CREATED' };
      await rule({ ...base, actions: [{ type: 'ADD_TAG', params: {} }] }).expect(400); // thiếu tagId
      await rule({ ...base, actions: [{ type: 'ADD_TAG', params: { tagId: 'khong-phai-uuid' } }] }).expect(400);
      await rule({ ...base, actions: [{ type: 'ASSIGN_REVIEWER', params: {} }] }).expect(400); // thiếu userId
      await rule({ ...base, actions: [{ type: 'ASSIGN_REVIEWER', params: { userId: nv.id } }] }).expect(400); // STAFF không có quyền kiểm tra
      await rule({ ...base, actions: [{ type: 'SET_PRIORITY', params: { priority: 'HIGH' } }], conditions: [{ field: 'priority', op: 'in', value: 'HIGH' }] }).expect(400); // 'in' cần danh sách
      await rule({ ...base, actions: [{ type: 'SET_PRIORITY', params: { priority: 'HIGH' } }], conditions: [{ field: 'priority', op: 'lte', value: 3 }] }).expect(400); // so sánh số trên trường chữ
      await rule({ ...base, actions: [{ type: 'SET_PRIORITY', params: { priority: 'HIGH' } }], conditions: [{ field: 'daysLeft', op: 'lte', value: 'abc' }] }).expect(400);
      await rule({ ...base, actions: [{ type: 'SET_PRIORITY', params: { priority: 'HIGH' } }], conditions: [{ field: 'priority', op: 'eq', value: 'SIEU_KHAN' }] }).expect(400);
      await rule({ ...base, actions: [{ type: 'SET_PRIORITY', params: { priority: 'HIGH' } }], conditions: [{ field: 'hasAssignee', op: 'eq', value: 'co' }] }).expect(400);
      await rule({ name: 'Đổi trạng thái', trigger: 'STATUS_CHANGED', triggerConfig: { from: 'XYZ' }, actions: [{ type: 'SET_PRIORITY', params: { priority: 'HIGH' } }] }).expect(400);
      await rule({ ...base, actions: [{ type: 'SET_PRIORITY', params: { priority: 'HIGH' } }], conditions: [{ field: 'priority', op: 'in', value: ['LOW', 'NORMAL'] }, { field: 'daysLeft', op: 'lte', value: 5 }] }).expect(201);
    });

    it('chạy thử: bắt buộc taskId hợp lệ; nhật ký lọc theo quy tắc không lỗi 500', async () => {
      const r = (await rule({ name: 'Thử', isActive: false, trigger: 'TASK_CREATED', actions: [{ type: 'SET_PRIORITY', params: { priority: 'HIGH' } }] }).expect(201)).body;
      await b.http().post(`/api/automation/rules/${r.id}/test`).set(auth(admin)).send({}).expect(400);
      await b.http().post(`/api/automation/rules/${r.id}/test`).set(auth(admin)).send({ taskId: 'abc' }).expect(400);
      await b.http().post(`/api/automation/rules/${r.id}/test`).set(auth(admin)).send({ taskId: UUID0 }).expect(404);
      await b.http().get('/api/automation/runs?ruleId=abc').set(auth(admin)).expect(400);
      await b.http().patch(`/api/automation/rules/${r.id}/toggle`).set(auth(admin)).send({}).expect(400);
    });

    it('automation không sửa việc đã hoàn thành/khóa/hủy, kỳ đã đóng, doanh nghiệp ngưng hoạt động', async () => {
      const c = await createCompany(b, admin); const p = await period();
      const mkLow = () => mk(c.id, p.id, addDays(today, 20), { priority: 'LOW' });
      const done = await mkLow(); const cancelled = await mkLow(); const live = await mkLow();
      await b.prisma.task.update({ where: { id: done.id }, data: { status: 'COMPLETED' } });
      await b.prisma.task.update({ where: { id: cancelled.id }, data: { status: 'CANCELLED' } });
      await rule({ name: 'Mọi việc → cao', trigger: 'TASK_CREATED', conditions: [{ field: 'companyId', op: 'eq', value: c.id }], actions: [{ type: 'SET_PRIORITY', params: { priority: 'HIGH' } }] }).expect(201);
      const ctx = (taskId: string) => ({ orgId, taskId, trigger: 'TASK_CREATED', dedupe: `t:${taskId}` });
      await auto.run(ctx(done.id)); await auto.run(ctx(cancelled.id));
      expect((await b.prisma.task.findUniqueOrThrow({ where: { id: done.id } })).priority).toBe('LOW');
      expect((await b.prisma.task.findUniqueOrThrow({ where: { id: cancelled.id } })).priority).toBe('LOW');
      await b.prisma.taxPeriod.update({ where: { id: p.id }, data: { isClosed: true } });
      await auto.run(ctx(live.id));
      expect((await b.prisma.task.findUniqueOrThrow({ where: { id: live.id } })).priority).toBe('LOW');
      await b.prisma.taxPeriod.update({ where: { id: p.id }, data: { isClosed: false } });
      await b.prisma.company.update({ where: { id: c.id }, data: { status: 'SUSPENDED' } });
      await auto.run({ ...ctx(live.id), dedupe: 'again' });
      expect((await b.prisma.task.findUniqueOrThrow({ where: { id: live.id } })).priority).toBe('LOW');
      await b.prisma.company.update({ where: { id: c.id }, data: { status: 'ACTIVE' } });
      await auto.run({ ...ctx(live.id), dedupe: 'third' });
      expect((await b.prisma.task.findUniqueOrThrow({ where: { id: live.id } })).priority).toBe('HIGH');
    });
  });

  describe('API lịch & thông báo', () => {
    it('calendar/summary & notification-rules kiểm tra đầu vào', async () => {
      await b.http().get('/api/calendar/summary?companyId=abc').set(auth(admin)).expect(400);
      await b.http().get('/api/deadlines?year=abc').set(auth(admin)).expect(400);
      await b.http().put('/api/notification-rules').set(auth(admin)).send({ event: 'su.kien.la', inApp: true, email: false, recipients: ['ASSIGNEE'], isActive: true }).expect(400);
    });
    it('mốc deadline: sửa không làm mất loại/ liên kết, ngày hợp lệ, ngoài phạm vi 404', async () => {
      const c = await createCompany(b, admin); const p = await period();
      const d = (await b.http().post('/api/deadlines').set(auth(admin)).send({ title: 'Mốc A', dueDate: addDays(today, 5), kind: 'STATUTORY', legalBasis: 'Luật QLT 38/2019/QH14', companyId: c.id, periodId: p.id, taskTypeId: typeId }).expect(201)).body;
      await b.http().put(`/api/deadlines/${d.id}`).set(auth(admin)).send({ title: 'Mốc A (sửa)', dueDate: addDays(today, 6) }).expect(200);
      const row = await b.prisma.deadline.findUniqueOrThrow({ where: { id: d.id } });
      expect(row.kind).toBe('STATUTORY'); expect(row.companyId).toBe(c.id); expect(row.periodId).toBe(p.id); expect(row.taskTypeId).toBe(typeId);
      await b.http().post('/api/deadlines').set(auth(admin)).send({ title: 'Mốc xa', dueDate: '1900-01-01' }).expect(400);
    });
  });

  // ───────────── TÍNH NĂNG MỚI ─────────────
  describe('mốc deadline gửi nhắc', () => {
    it('mốc gắn doanh nghiệp nhắc thành viên; mốc toàn tổ chức nhắc kế toán trưởng; không gửi lại; bỏ qua DN ngưng hoạt động', async () => {
      const c = await createCompany(b, admin, { members: [{ userId: nv.id, memberRole: 'PRIMARY' }] });
      const sus = await createCompany(b, admin, { members: [{ userId: nv.id, memberRole: 'PRIMARY' }] });
      const mCo = (await b.http().post('/api/deadlines').set(auth(admin)).send({ title: 'Hạn nộp BCTC', dueDate: addDays(today, 3), kind: 'STATUTORY', legalBasis: 'Luật QLT 38/2019/QH14', companyId: c.id }).expect(201)).body;
      const mOrg = (await b.http().post('/api/deadlines').set(auth(admin)).send({ title: 'Hạn quyết toán TNCN', dueDate: addDays(today, 1), kind: 'STATUTORY', legalBasis: 'Luật QLT 38/2019/QH14' }).expect(201)).body;
      const mSus = (await b.http().post('/api/deadlines').set(auth(admin)).send({ title: 'Hạn của DN ngưng', dueDate: addDays(today, 3), companyId: sus.id }).expect(201)).body;
      const mFar = (await b.http().post('/api/deadlines').set(auth(admin)).send({ title: 'Chưa tới mốc', dueDate: addDays(today, 5), companyId: c.id }).expect(201)).body;
      await b.prisma.company.update({ where: { id: sus.id }, data: { status: 'SUSPENDED' } });
      const r = await jobs.deadlineScan(orgId);
      expect(r.milestones).toBeGreaterThanOrEqual(2);
      const cnt = (userId: string, id: string) => b.prisma.notification.count({ where: { userId, entityType: 'deadline', entityId: id } });
      expect(await cnt(nv.id, mCo.id)).toBe(1);
      expect(await cnt(chief.id, mCo.id)).toBe(1);
      expect(await cnt(chief.id, mOrg.id)).toBe(1);
      expect(await cnt(nv.id, mOrg.id)).toBe(0);
      expect(await cnt(nv.id, mSus.id)).toBe(0);
      expect(await cnt(nv.id, mFar.id)).toBe(0);
      const again = await jobs.deadlineScan(orgId);
      expect(again.milestones).toBe(0);
      expect(await cnt(nv.id, mCo.id)).toBe(1);
    });
  });

  describe('bản tin đầu ngày theo giờ cài đặt', () => {
    it('chỉ gửi khi đã đến giờ & ngày làm việc, tối đa 1 lần/ngày', async () => {
      const c = await createCompany(b, admin); const p = await period();
      const user = await createStaff(b, orgId, admin, 'STAFF');
      await mk(c.id, p.id, today, { assigneeId: user.id });
      const put = (k: string, value: any) => b.http().put(`/api/settings/${k}`).set(auth(admin)).send({ value }).expect(200);
      await put('obligations', { weekendDays: [] });
      await put('briefing', { enabled: true, hour: 23, minute: 59 });
      const key = `brief:${today}`; const got = () => b.prisma.notification.count({ where: { userId: user.id, dedupeKey: key } });
      await jobs.briefingTick(new Date(`${today}T00:30:00+07:00`), orgId);
      expect(await got()).toBe(0); // chưa tới 23:59
      await put('briefing', { enabled: true, hour: 8, minute: 0 });
      await jobs.briefingTick(new Date(`${today}T07:59:00+07:00`), orgId);
      expect(await got()).toBe(0);
      await jobs.briefingTick(new Date(`${today}T08:00:30+07:00`), orgId);
      expect(await got()).toBe(1);
      await jobs.briefingTick(new Date(`${today}T08:10:30+07:00`), orgId);
      expect(await got()).toBe(1); // không gửi lại
      await put('briefing', { enabled: false, hour: 8, minute: 0 });
      await put('obligations', { weekendDays: [0, 6] });
      await put('briefing', { enabled: true, hour: 7, minute: 30 });
    });
  });

  describe('tổng quan deadline & quét thủ công', () => {
    it('overview đúng số liệu, theo phạm vi dữ liệu; quét thủ công cần quyền', async () => {
      const o = await createOrg(b); const a = await login(b, o.adminEmail); const tt = (await taskType(b, o.org.id)).id;
      const s1 = await createStaff(b, o.org.id, a, 'STAFF'); const s2 = await createStaff(b, o.org.id, a, 'STAFF');
      const co1 = await createCompany(b, a, { members: [{ userId: s1.id, memberRole: 'PRIMARY' }] }); const co2 = await createCompany(b, a, { members: [{ userId: s2.id, memberRole: 'PRIMARY' }] });
      const pr = await ensurePeriod(b, a, 'MONTH', 2031, 3);
      const mkT = async (companyId: string, dl: string, assigneeId?: string) => { const r = await b.http().post('/api/tasks').set(auth(a)).send({ title: 'Việc T', companyId, periodId: pr.id, taskTypeId: tt, deadline: dl, assigneeId }); if (r.status !== 201) throw new Error(JSON.stringify(r.body)); return r.body; };
      const od = await mkT(co1.id, addDays(today, 5), s1.id);
      await b.prisma.task.update({ where: { id: od.id }, data: { assignedDate: new Date(`${addDays(today, -20)}T00:00:00Z`), deadline: new Date(`${addDays(today, -2)}T00:00:00Z`) } });
      await mkT(co1.id, today, s1.id); await mkT(co2.id, addDays(today, 2)); await mkT(co2.id, addDays(today, 20), s2.id);
      await b.http().post('/api/deadlines').set(auth(a)).send({ title: 'Mốc tháng', dueDate: addDays(today, 10), kind: 'STATUTORY', legalBasis: 'Luật QLT 38/2019/QH14' }).expect(201);
      const ov = (await b.http().get('/api/deadlines/overview').set(auth(a)).expect(200)).body;
      expect(ov.counts).toMatchObject({ overdue: 1, today: 1, within3: 2, within7: 2, within30: 3, unassignedUrgent: 1 });
      expect(ov.byAssignee[0]).toMatchObject({ userId: s1.id, urgent: 2, overdue: 1 });
      expect(ov.byCompany[0]).toMatchObject({ companyId: co1.id, urgent: 2, overdue: 1 });
      expect(ov.milestones.map((m: any) => m.title)).toContain('Mốc tháng');
      const mine = (await b.http().get('/api/deadlines/overview').set(auth(s1.token)).expect(200)).body;
      expect(mine.counts.overdue).toBe(1); expect(mine.counts.unassignedUrgent).toBe(0); // thấy việc của DN mình phụ trách, không thấy DN kia
      expect(mine.byCompany.every((x: any) => x.companyId === co1.id)).toBe(true);
      await b.http().get('/api/deadlines/overview?companyId=abc').set(auth(a)).expect(400);
      await b.http().post('/api/deadlines/scan').set(auth(s1.token)).expect(403);
      const scan = (await b.http().post('/api/deadlines/scan').set(auth(a)).expect(201)).body;
      expect(scan).toHaveProperty('milestones');
      expect(await b.prisma.auditLog.count({ where: { organizationId: o.org.id, action: 'deadline.scan' } })).toBe(1);
    });
  });

  describe('automation: giải thích, xem trước, nhật ký', () => {
    it('chạy thử giải thích từng điều kiện, kể cả quy tắc đang tắt; ngoài phạm vi → 404', async () => {
      const c = await createCompany(b, admin); const p = await period();
      const t = await mk(c.id, p.id, addDays(today, 20), { priority: 'LOW' });
      const r = (await rule({ name: 'Giải thích', isActive: false, trigger: 'TASK_CREATED', conditions: [{ field: 'priority', op: 'eq', value: 'URGENT' }, { field: 'hasAssignee', op: 'eq', value: false }], actions: [{ type: 'SET_PRIORITY', params: { priority: 'HIGH' } }] }).expect(201)).body;
      const res = (await b.http().post(`/api/automation/rules/${r.id}/test`).set(auth(admin)).send({ taskId: t.id }).expect(201)).body;
      expect(res.matches).toBe(false);
      expect(res.detail[0].conditions).toEqual([expect.objectContaining({ field: 'priority', actual: 'LOW', pass: false }), expect.objectContaining({ field: 'hasAssignee', actual: false, pass: true })]);
      const o2 = await createOrg(b); const a2 = await login(b, o2.adminEmail);
      await b.http().post(`/api/automation/rules/${r.id}/test`).set(auth(a2)).send({ taskId: t.id }).expect(404);
    });

    it('xem trước đếm việc đang mở khớp điều kiện, phân biệt việc bị "đóng băng"', async () => {
      const c = await createCompany(b, admin); const p = await period();
      for (let i = 0; i < 3; i++) await mk(c.id, p.id, addDays(today, 30), { priority: 'LOW' });
      await mk(c.id, p.id, addDays(today, 30), { priority: 'URGENT' });
      const r = (await rule({ name: 'Xem trước', isActive: false, trigger: 'TASK_CREATED', conditions: [{ field: 'companyId', op: 'eq', value: c.id }, { field: 'priority', op: 'eq', value: 'LOW' }], actions: [{ type: 'SET_PRIORITY', params: { priority: 'HIGH' } }] }).expect(201)).body;
      const pv = (await b.http().post(`/api/automation/rules/${r.id}/preview`).set(auth(admin)).expect(201)).body;
      expect(pv.matched).toBe(3); expect(pv.frozen).toBe(0); expect(pv.sample).toHaveLength(3);
      await b.prisma.taxPeriod.update({ where: { id: p.id }, data: { isClosed: true } });
      expect((await b.http().post(`/api/automation/rules/${r.id}/preview`).set(auth(admin)).expect(201)).body.frozen).toBe(3);
      await b.prisma.taxPeriod.update({ where: { id: p.id }, data: { isClosed: false } });
      await b.http().post(`/api/automation/rules/${r.id}/preview`).set(auth(nv.token)).expect(403);
    });

    it('nhật ký có mã việc và lọc theo trạng thái; tối đa 100 quy tắc', async () => {
      const c = await createCompany(b, admin); const p = await period();
      const r = (await rule({ name: 'Nhật ký', trigger: 'TASK_CREATED', conditions: [{ field: 'companyId', op: 'eq', value: c.id }], actions: [{ type: 'SET_PRIORITY', params: { priority: 'HIGH' } }] }).expect(201)).body;
      const t = await mk(c.id, p.id, addDays(today, 30), { priority: 'LOW' });
      expect(await wait(async () => (await b.prisma.automationRun.count({ where: { ruleId: r.id } })) === 1)).toBe(true);
      const runs = (await b.http().get(`/api/automation/runs?ruleId=${r.id}`).set(auth(admin)).expect(200)).body;
      expect(runs.items[0].task).toMatchObject({ id: t.id, code: t.code });
      expect((await b.http().get(`/api/automation/runs?ruleId=${r.id}&status=FAILED`).set(auth(admin)).expect(200)).body.items).toHaveLength(0);
      await b.http().get('/api/automation/runs?status=XYZ').set(auth(admin)).expect(400);
      const o = await createOrg(b); const a = await login(b, o.adminEmail);
      await b.prisma.automationRule.createMany({ data: Array.from({ length: 100 }, (_, i) => ({ organizationId: o.org.id, name: `r${i}`, trigger: 'TASK_CREATED', actions: [], isActive: false })) });
      await b.http().post('/api/automation/rules').set(auth(a)).send({ name: 'Quá giới hạn', trigger: 'TASK_CREATED', conditions: [], actions: [{ type: 'SET_PRIORITY', params: { priority: 'HIGH' } }] }).expect(400);
    });
  });
});
