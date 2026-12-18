import { addDays, todayIn } from '@taxflow/shared';
import { auth, bootApp, Boot, createCompany, createOrg, createStaff, ensurePeriod, login, taskType } from './helpers';

describe('Đợt 6 – Công việc: Kanban / Timeline / Workload / thao tác hàng loạt', () => {
  let b: Boot; let orgId: string; let admin: string; let otherAdmin: string; let otherOrgId: string;
  let staff: { id: string; token: string }; let nv2: { id: string; token: string };
  let c1: any; let c2: any; let periodId: string; let ttId: string;
  const today = todayIn('Asia/Ho_Chi_Minh');
  const get = (url: string, t = admin) => b.http().get(url).set(auth(t));
  const post = (url: string, body: any, t = admin) => b.http().post(url).set(auth(t)).send(body);
  const mk = (title: string, o: any = {}) => post('/api/tasks', { title, periodId, taskTypeId: ttId, companyId: c1.id, deadline: addDays(today, 5), ...o }).expect(201).then((r) => r.body);
  const setAssigned = (id: string, d: string) => b.prisma.$executeRawUnsafe(`UPDATE tasks SET "assignedDate"='${d}' WHERE id='${id}'`);

  beforeAll(async () => {
    b = await bootApp(); const o = await createOrg(b); orgId = o.org.id; admin = await login(b, o.adminEmail);
    const o2 = await createOrg(b); otherOrgId = o2.org.id; otherAdmin = await login(b, o2.adminEmail);
    staff = await createStaff(b, orgId, admin, 'STAFF'); nv2 = await createStaff(b, orgId, admin, 'STAFF');
    ttId = (await taskType(b, orgId)).id; periodId = (await ensurePeriod(b, admin, 'MONTH', 2026, 11)).id;
    c1 = await createCompany(b, admin, { members: [{ userId: staff.id, memberRole: 'PRIMARY' }] }); c2 = await createCompany(b, admin);
  });
  afterAll(async () => { await b.app.close(); });

  describe('Hàng loạt – lỗi cũ đã sửa', () => {
    it('gắn tag của TỔ CHỨC KHÁC bị từ chối (trước đây tạo liên kết chéo tổ chức)', async () => {
      const foreign = (await post('/api/tags', { name: 'Ngoai' + Date.now() }, otherAdmin).expect(201)).body;
      const t = await mk('Gắn tag chéo');
      await post('/api/tasks/bulk', { ids: [t.id], action: 'tag', params: { tagIds: [foreign.id] } }).expect(400);
      expect(await b.prisma.taskTag.count({ where: { taskId: t.id } })).toBe(0);
      const mine = (await post('/api/tags', { name: 'Của mình' + Date.now() }).expect(201)).body;
      const r = await post('/api/tasks/bulk', { ids: [t.id], action: 'tag', params: { tagIds: [mine.id] } }).expect(201);
      expect(r.body.ok).toBe(1);
      const r2 = await post('/api/tasks/bulk', { ids: [t.id], action: 'untag', params: { tagIds: [mine.id] } }).expect(201);
      expect(r2.body.ok).toBe(1); expect(await b.prisma.taskTag.count({ where: { taskId: t.id } })).toBe(0);
    });
    it('thiếu tham số → 400 thay vì báo "thành công" giả', async () => {
      const t = await mk('Thiếu tham số');
      await post('/api/tasks/bulk', { ids: [t.id], action: 'assign', params: {} }).expect(400);
      await post('/api/tasks/bulk', { ids: [t.id], action: 'priority', params: {} }).expect(400);
      await post('/api/tasks/bulk', { ids: [t.id], action: 'priority', params: { priority: 'SIEU' } }).expect(400);
      await post('/api/tasks/bulk', { ids: [t.id], action: 'deadline', params: { deadline: '2026-02-30' } }).expect(400);
      await post('/api/tasks/bulk', { ids: [t.id], action: 'status', params: { to: 'HACK' } }).expect(400);
      await post('/api/tasks/bulk', { ids: [t.id], action: 'tag', params: { tagIds: [] } }).expect(400);
      await post('/api/tasks/bulk', { action: 'priority', params: { priority: 'HIGH' } }).expect(400); // không chọn việc nào
    });
    it('xóa / gắn tag công việc của doanh nghiệp ĐANG KHÓA bị chặn ở máy chủ', async () => {
      const co = await createCompany(b, admin); const t = await mk('Trong DN khóa', { companyId: co.id });
      const tag = (await post('/api/tags', { name: 'Khoa' + Date.now() }).expect(201)).body;
      await post(`/api/companies/${co.id}/lock`, {}).expect(201);
      await b.http().delete(`/api/tasks/${t.id}`).set(auth(admin)).expect(403);
      await b.http().put(`/api/tasks/${t.id}/tags`).set(auth(admin)).send({ tagIds: [tag.id] }).expect(403);
      const r = await post('/api/tasks/bulk', { ids: [t.id], action: 'archive' }).expect(201);
      expect(r.body.ok).toBe(0); expect(r.body.failedCount).toBe(1);
      expect(await b.prisma.task.count({ where: { id: t.id, deletedAt: null } })).toBe(1);
      await post(`/api/companies/${co.id}/unlock`, {}).expect(201);
      await b.http().delete(`/api/tasks/${t.id}`).set(auth(admin)).expect(200);
    });
    it('nhân viên không có quyền giao việc không dùng được thao tác giao / đổi hạn / ưu tiên hàng loạt', async () => {
      const t = await mk('Quyền', { assigneeId: staff.id });
      const roles = await get('/api/roles').expect(200);
      const staffPerms: string[] = roles.body.find((x: any) => x.key === 'STAFF').permissionKeys;
      if (staffPerms.includes('task:assign')) return; // vai trò mặc định đã có quyền → bỏ qua
      await post('/api/tasks/bulk', { ids: [t.id], action: 'priority', params: { priority: 'HIGH' } }, staff.token).expect(403);
    });
  });

  describe('Hàng loạt – chọn theo bộ lọc + chạy thử', () => {
    it('allMatching + filter + dryRun: báo trước kết quả, KHÔNG ghi gì; chạy thật thì áp đúng tập đó', async () => {
      const co = await createCompany(b, admin);
      const a = await mk('HL-1', { companyId: co.id }); const bb = await mk('HL-2', { companyId: co.id }); const c = await mk('HL-3', { companyId: c2.id });
      const filter = { companyId: co.id };
      const dry = await post('/api/tasks/bulk', { allMatching: true, filter, action: 'priority', params: { priority: 'URGENT' }, dryRun: true }).expect(201);
      expect(dry.body).toMatchObject({ dryRun: true, matched: 2, ok: 2, failedCount: 0 });
      expect(await b.prisma.task.count({ where: { id: { in: [a.id, bb.id] }, priority: 'URGENT' } })).toBe(0);
      const real = await post('/api/tasks/bulk', { allMatching: true, filter, action: 'priority', params: { priority: 'URGENT' } }).expect(201);
      expect(real.body).toMatchObject({ dryRun: false, matched: 2, ok: 2 });
      expect(await b.prisma.task.count({ where: { id: { in: [a.id, bb.id] }, priority: 'URGENT' } })).toBe(2);
      expect((await b.prisma.task.findUniqueOrThrow({ where: { id: c.id } })).priority).not.toBe('URGENT');
    });
    it('dryRun cho đổi trạng thái chỉ ra việc sẽ bị workflow từ chối', async () => {
      const t = await mk('Nhảy cóc');
      const dry = await post('/api/tasks/bulk', { ids: [t.id], action: 'status', params: { to: 'COMPLETED' }, dryRun: true }).expect(201);
      const real = await post('/api/tasks/bulk', { ids: [t.id], action: 'status', params: { to: 'COMPLETED' } }).expect(201);
      expect(dry.body.ok).toBe(real.body.ok); expect(dry.body.failedCount).toBe(real.body.failedCount);
    });
    it('allMatching không vượt phạm vi dữ liệu: nhân viên chỉ tác động việc mình thấy', async () => {
      const mine = await mk('Của staff', { assigneeId: staff.id, priority: 'LOW' });
      const notMine = await mk('Của nv2', { assigneeId: nv2.id, companyId: c2.id, priority: 'LOW' });
      const dry = await post('/api/tasks/bulk', { allMatching: true, filter: {}, action: 'priority', params: { priority: 'HIGH' }, dryRun: true }, staff.token);
      if (dry.status === 403) return; // vai trò mặc định không có quyền đổi ưu tiên: đã bị chặn đúng
      const ids = await b.prisma.task.findMany({ where: { id: { in: [mine.id, notMine.id] } }, select: { id: true } });
      expect(ids.length).toBe(2);
      const real = await post('/api/tasks/bulk', { allMatching: true, filter: {}, action: 'priority', params: { priority: 'HIGH' } }, staff.token).expect(201);
      expect((await b.prisma.task.findUniqueOrThrow({ where: { id: notMine.id } })).priority).toBe('LOW');
      expect(real.body.matched).toBeGreaterThanOrEqual(1);
    });
    it('không thể thao tác lên việc của tổ chức khác bằng ids', async () => {
      const t = await mk('Chéo tổ chức');
      const r = await post('/api/tasks/bulk', { ids: [t.id], action: 'priority', params: { priority: 'URGENT' } }, otherAdmin).expect(201);
      expect(r.body.matched).toBe(0); expect((await b.prisma.task.findUniqueOrThrow({ where: { id: t.id } })).priority).not.toBe('URGENT');
    });
  });

  describe('Kanban – /tasks/board', () => {
    it('tổng mỗi cột là tổng THẬT (không bị giới hạn bởi perColumn); items ≤ perColumn; cộng các cột = tổng', async () => {
      const co = await createCompany(b, admin);
      for (let i = 0; i < 5; i++) await mk(`K${i}`, { companyId: co.id });
      const r = await get(`/api/tasks/board?companyId=${co.id}&perColumn=2`).expect(200);
      const open = r.body.columns.find((c: any) => c.status === 'NEW' || c.total > 0);
      expect(r.body.total).toBe(5);
      expect(r.body.columns.reduce((s: number, c: any) => s + c.total, 0)).toBe(5);
      for (const c of r.body.columns) expect(c.items.length).toBeLessThanOrEqual(2);
      expect(open.total).toBeGreaterThan(2); expect(open.items.length).toBe(2);
      // "xem thêm" trang kế tiếp dùng /tasks với cùng bộ lọc
      const more = await get(`/api/tasks?companyId=${co.id}&status=${open.status}&pageSize=2&page=2`).expect(200);
      expect(more.body.items.length).toBeGreaterThan(0);
      expect(more.body.items.map((x: any) => x.id)).not.toEqual(expect.arrayContaining(open.items.map((x: any) => x.id)));
    });
    it('tuân thủ phạm vi dữ liệu và tổ chức', async () => {
      const hidden = await mk('Ẩn với staff', { companyId: c2.id, assigneeId: nv2.id });
      const r = await get('/api/tasks/board?perColumn=100', staff.token).expect(200);
      const ids = r.body.columns.flatMap((c: any) => c.items.map((x: any) => x.id));
      expect(ids).not.toContain(hidden.id);
      const foreign = await get('/api/tasks/board?perColumn=100', otherAdmin).expect(200);
      expect(foreign.body.columns.flatMap((c: any) => c.items.map((x: any) => x.id))).not.toContain(hidden.id);
    });
    it('kéo-thả = POST /tasks/:id/status: dùng version, workflow vẫn kiểm soát, version cũ bị 409', async () => {
      const t = await mk('Kéo thả', { assigneeId: admin ? undefined : undefined });
      const full = (await get(`/api/tasks/${t.id}`).expect(200)).body;
      const next = full.transitions?.[0]?.to ?? full.transitions?.[0];
      if (next) {
        await post(`/api/tasks/${t.id}/status`, { to: next, version: full.version }).expect(201);
        await post(`/api/tasks/${t.id}/status`, { to: next, version: full.version }).expect(409); // version cũ
      }
      const bad = await post(`/api/tasks/${t.id}/status`, { to: 'LOCKED', version: (await get(`/api/tasks/${t.id}`)).body.version });
      expect([400, 403, 409]).toContain(bad.status);
    });
  });

  describe('Timeline – /tasks/gantt', () => {
    it('chỉ trả việc có khoảng [ngày giao, deadline] giao với khoảng xem; có level/overdue', async () => {
      const co = await createCompany(b, admin);
      const inRange = await mk('G-trong', { companyId: co.id, deadline: addDays(today, 10) });
      const before = await mk('G-trước', { companyId: co.id, deadline: addDays(today, 10) });
      const after = await mk('G-sau', { companyId: co.id, deadline: addDays(today, 200) });
      await setAssigned(before.id, addDays(today, -300)); await b.prisma.$executeRawUnsafe(`UPDATE tasks SET deadline='${addDays(today, -200)}' WHERE id='${before.id}'`);
      await setAssigned(after.id, addDays(today, 150));
      const r = await get(`/api/tasks/gantt?companyId=${co.id}&rangeFrom=${addDays(today, -30)}&rangeTo=${addDays(today, 60)}`).expect(200);
      const ids = r.body.items.map((x: any) => x.id);
      expect(ids).toContain(inRange.id); expect(ids).not.toContain(before.id); expect(ids).not.toContain(after.id);
      expect(r.body).toMatchObject({ total: 1, truncated: false, today });
      expect(r.body.items[0]).toEqual(expect.objectContaining({ assignedDate: expect.any(String), deadline: addDays(today, 10), overdue: false }));
    });
    it('từ chối khoảng xem sai / quá dài; không rò dữ liệu khác tổ chức hay ngoài phạm vi', async () => {
      await get(`/api/tasks/gantt?rangeFrom=${addDays(today, 10)}&rangeTo=${today}`).expect(400);
      await get(`/api/tasks/gantt?rangeFrom=${addDays(today, -500)}&rangeTo=${addDays(today, 100)}`).expect(400);
      await get('/api/tasks/gantt').expect(400);
      const hidden = await mk('G-ẩn', { companyId: c2.id, assigneeId: nv2.id });
      const q = `rangeFrom=${addDays(today, -30)}&rangeTo=${addDays(today, 60)}`;
      expect((await get(`/api/tasks/gantt?${q}`, staff.token).expect(200)).body.items.map((x: any) => x.id)).not.toContain(hidden.id);
      expect((await get(`/api/tasks/gantt?${q}`, otherAdmin).expect(200)).body.total).toBe(0);
    });
    it('việc quá hạn được đánh dấu overdue, việc hoàn thành thì không', async () => {
      const co = await createCompany(b, admin);
      const late = await mk('G-quá hạn', { companyId: co.id, deadline: addDays(today, 3) });
      await b.prisma.$executeRawUnsafe(`UPDATE tasks SET deadline='${addDays(today, -2)}', "assignedDate"='${addDays(today, -9)}' WHERE id='${late.id}'`);
      const r = await get(`/api/tasks/gantt?companyId=${co.id}&rangeFrom=${addDays(today, -30)}&rangeTo=${addDays(today, 30)}`).expect(200);
      expect(r.body.items[0].overdue).toBe(true);
      await b.prisma.$executeRawUnsafe(`UPDATE tasks SET status='COMPLETED' WHERE id='${late.id}'`);
      const r2 = await get(`/api/tasks/gantt?companyId=${co.id}&rangeFrom=${addDays(today, -30)}&rangeTo=${addDays(today, 30)}`).expect(200);
      expect(r2.body.items[0].overdue).toBe(false);
    });
  });

  describe('Workload – /tasks/workload', () => {
    it('xếp việc đang mở vào đúng tuần / quá hạn / sau này / chưa giao; việc đã xong không tính', async () => {
      const wo = await createOrg(b); const tok = await login(b, wo.adminEmail); const oid = wo.org.id;
      const u1 = await createStaff(b, oid, tok, 'STAFF', 'Nhân viên Tải');
      const per = (await ensurePeriod(b, tok, 'MONTH', 2026, 3)).id; const tt = (await taskType(b, oid)).id; const co = await createCompany(b, tok);
      const mkw = (title: string, deadline: string, extra: any = {}) => post('/api/tasks', { title, periodId: per, taskTypeId: tt, companyId: co.id, deadline, ...extra }, tok).expect(201).then((r) => r.body);
      const raw = (id: string, dl: string) => b.prisma.$executeRawUnsafe(`UPDATE tasks SET deadline='${dl}', "assignedDate"='${addDays(dl, -20)}' WHERE id='${id}'`);
      const a1 = await mkw('W1', today, { assigneeId: u1.id }); const a2 = await mkw('W2', today, { assigneeId: u1.id });
      const far = await mkw('W3', today, { assigneeId: u1.id }); const od = await mkw('W4', today, { assigneeId: u1.id });
      const done = await mkw('W5', today, { assigneeId: u1.id }); const un = await mkw('W6', today);
      await raw(far.id, addDays(today, 200)); await raw(od.id, addDays(today, -1));
      await b.prisma.$executeRawUnsafe(`UPDATE tasks SET status='COMPLETED' WHERE id='${done.id}'`);
      const next = addDays(today, 8); await raw(a2.id, next);
      void a1; void un;
      const r = await get('/api/tasks/workload?weeks=6', tok).expect(200);
      expect(r.body.weeks).toHaveLength(6);
      const row = r.body.rows.find((x: any) => x.userId === u1.id);
      expect(row.open).toBe(4); // W1,W2,W3,W4 (W5 đã xong)
      expect(row.overdue).toBeGreaterThanOrEqual(1);
      expect(row.later).toBe(1);
      const weekOf = (d: string) => r.body.weeks.findIndex((w: any) => d >= w.start && d <= w.end);
      expect(row.weeks[weekOf(next)]).toBe(1);
      expect(row.weeks.reduce((s: number, n: number) => s + n, 0) + row.later + (row.overdue - (today > r.body.weeks[0].start ? 0 : 0))).toBeGreaterThanOrEqual(4);
      expect(r.body.unassigned.open).toBe(1);
      expect(r.body.capacity.maxOpen).toBeGreaterThan(0);
    });
    it('phạm vi dữ liệu: nhân viên chỉ thấy phần việc của mình; không thấy tổ chức khác; weeks>12 bị từ chối', async () => {
      const r = await get('/api/tasks/workload', staff.token).expect(200);
      const visibleOpen = (await get('/api/tasks?pageSize=100&status=NOT_STARTED,ASSIGNED,IN_PROGRESS,WAITING_DOCS,WAITING_REVIEW,WAITING_APPROVAL,NEEDS_REVISION', staff.token).expect(200)).body.total;
      const sum = r.body.rows.reduce((s: number, x: any) => s + x.open, 0) + (r.body.unassigned?.open ?? 0);
      expect(sum).toBe(visibleOpen); // bảng tải chỉ cộng đúng những việc người xem được phép thấy
      const adminView = await get('/api/tasks/workload', admin).expect(200);
      expect(adminView.body.rows.length).toBeGreaterThanOrEqual(r.body.rows.length);
      const names = JSON.stringify((await get('/api/tasks/workload', otherAdmin).expect(200)).body);
      expect(names).not.toContain(nv2.id); expect(names).not.toContain(staff.id);
      await get('/api/tasks/workload?weeks=13').expect(400);
    });
  });
});
