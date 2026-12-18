import { FILTER_LIMITS, validateFilter, countConditions } from '@taxflow/shared';
import { auth, bootApp, Boot, createCompany, createOrg, createStaff, ensurePeriod, login, taskType } from './helpers';
import { addDays, todayIn } from '@taxflow/shared';

const G = (op: 'AND' | 'OR', ...children: any[]) => ({ op, children });
const C = (field: string, cmp: string, value?: unknown) => ({ field, cmp, value });

describe('Bộ lọc nâng cao AND/OR cho công việc', () => {
  let b: Boot; let orgId: string; let admin: string; let other: string; let staff: { id: string; token: string }; let nv2: { id: string };
  const today = todayIn('Asia/Ho_Chi_Minh');
  const T: Record<string, any> = {}; let c1: any; let c2: any; let secret: any; let tag: any;
  const mk = (title: string, o: any) => b.http().post('/api/tasks').set(auth(admin)).send({ title, ...o }).expect(201).then((r) => r.body);
  const run = async (f: any, tok = admin, extra = '') => {
    const r = await b.http().get(`/api/tasks?pageSize=100${extra}&filter=${encodeURIComponent(JSON.stringify(f))}`).set(auth(tok)).expect(200);
    return r.body.items.map((x: any) => x.title).sort();
  };
  beforeAll(async () => {
    b = await bootApp(); const o = await createOrg(b); orgId = o.org.id; admin = await login(b, o.adminEmail);
    other = await login(b, (await createOrg(b)).adminEmail);
    staff = await createStaff(b, orgId, admin, 'STAFF'); nv2 = await createStaff(b, orgId, admin, 'STAFF');
    const tt = await taskType(b, orgId); const per = await ensurePeriod(b, admin, 'MONTH', 2026, 10);
    c1 = await createCompany(b, admin, { members: [{ userId: staff.id, memberRole: 'PRIMARY' }] }); c2 = await createCompany(b, admin); secret = await createCompany(b, admin);
    const base = { periodId: per.id, taskTypeId: tt.id };
    T.a = await mk('A hạn tới', { ...base, companyId: c1.id, deadline: addDays(today, 5), assigneeId: staff.id, priority: 'HIGH' });
    T.b = await mk('B hạn xa', { ...base, companyId: c1.id, deadline: addDays(today, 40), assigneeId: nv2.id, priority: 'LOW' });
    T.c = await mk('C chưa giao', { ...base, companyId: c2.id, deadline: addDays(today, 10), priority: 'URGENT' });
    T.d = await mk('D quá hạn', { ...base, companyId: c2.id, deadline: addDays(today, -3), assigneeId: nv2.id });
    T.s = await mk('S bí mật', { ...base, companyId: secret.id, deadline: addDays(today, 7), assigneeId: nv2.id });
    tag = (await b.http().post('/api/tags').set(auth(admin)).send({ name: 'Gấp', color: '#ef4444' }).expect(201)).body;
    await b.http().put(`/api/tasks/${T.c.id}/tags`).set(auth(admin)).send({ tagIds: [tag.id] }).expect(200);
  });
  afterAll(async () => { await b.app.close(); });

  describe('kiểm tra hợp lệ (shared + API)', () => {
    it('chấp nhận cây hợp lệ, đếm điều kiện', () => {
      const f = G('AND', C('status', 'in', ['IN_PROGRESS']), G('OR', C('priority', 'in', ['HIGH']), C('overdue', 'isTrue')));
      expect(validateFilter(f)).toBeNull(); expect(countConditions(f)).toBe(3);
    });
    it.each([
      ['trường lạ', G('AND', C('passwordHash', 'contains', 'x'))], ['phép lạ', G('AND', C('status', 'contains', 'x'))], ['enum sai', G('AND', C('status', 'in', ['HACK']))],
      ['uuid sai', G('AND', C('companyId', 'in', ['1 OR 1=1']))], ['gốc không phải nhóm', C('status', 'in', ['COMPLETED'])], ['op sai', { op: 'XOR', children: [] }],
      ['ngày sai', G('AND', C('deadline', 'eq', '2026-02-30'))], ['số ngoài khoảng', G('AND', C('progress', 'gt', 500))], ['trống', G('AND', C('status', 'in', []))],
      ['quá sâu', G('AND', G('AND', G('AND', G('AND', G('AND', C('overdue', 'isTrue'))))))],
      ['quá nhiều điều kiện', G('AND', ...Array.from({ length: FILTER_LIMITS.maxConditions + 1 }, () => C('overdue', 'isTrue')))],
      ['@me ở trường không phải người', G('AND', C('companyId', 'in', ['@me']))],
    ])('từ chối: %s', async (_n, f) => {
      expect(validateFilter(f)).toEqual(expect.any(String));
      if (typeof (f as any).op === 'string' && (f as any).op !== 'XOR' && Array.isArray((f as any).children)) await b.http().get(`/api/tasks?filter=${encodeURIComponent(JSON.stringify(f))}`).set(auth(admin)).expect(400);
    });
    it('JSON hỏng / quá dài → 400', async () => {
      await b.http().get('/api/tasks?filter=%7Bnot-json').set(auth(admin)).expect(400);
      await b.http().get(`/api/tasks?filter=${'x'.repeat(6001)}`).set(auth(admin)).expect(400);
    });
  });

  describe('ngữ nghĩa AND / OR / lồng nhau', () => {
    it('AND thu hẹp, OR mở rộng', async () => {
      expect(await run(G('AND', C('companyId', 'in', [c1.id]), C('priority', 'in', ['HIGH'])))).toEqual(['A hạn tới']);
      expect(await run(G('OR', C('priority', 'in', ['HIGH']), C('priority', 'in', ['URGENT'])))).toEqual(['A hạn tới', 'C chưa giao']);
    });
    it('lồng: (DN1 hoặc DN2) VÀ không quá hạn', async () => {
      const f = G('AND', G('OR', C('companyId', 'in', [c1.id]), C('companyId', 'in', [c2.id])), C('overdue', 'isFalse'));
      expect(await run(f)).toEqual(['A hạn tới', 'B hạn xa', 'C chưa giao']);
    });
    it('"không phải người X" gồm cả việc chưa giao; isNull/notNull', async () => {
      expect(await run(G('AND', C('assigneeId', 'notIn', [nv2.id]), C('companyId', 'in', [c1.id, c2.id])))).toEqual(['A hạn tới', 'C chưa giao']);
      expect(await run(G('AND', C('assigneeId', 'isNull')))).toEqual(['C chưa giao']);
      expect((await run(G('AND', C('assigneeId', 'notNull')))).length).toBe(4);
    });
    it('@me, khoảng ngày, tiến độ, tiêu đề, tag, quá hạn', async () => {
      expect(await run(G('AND', C('assigneeId', 'in', ['@me'])), staff.token)).toEqual(['A hạn tới']);
      expect(await run(G('AND', C('deadline', 'between', [addDays(today, 4), addDays(today, 11)]), C('companyId', 'in', [c1.id, c2.id])))).toEqual(['A hạn tới', 'C chưa giao']);
      expect(await run(G('AND', C('deadline', 'gt', addDays(today, 30))))).toEqual(['B hạn xa']);
      expect(await run(G('AND', C('title', 'contains', 'chưa GIAO')))).toEqual(['C chưa giao']);
      expect(await run(G('AND', C('overdue', 'isTrue')))).toEqual(['D quá hạn']);
      expect(await run(G('AND', C('progress', 'lte', 0), C('companyId', 'in', [c2.id])))).toEqual(['C chưa giao', 'D quá hạn']);
      expect(await run(G('AND', C('tagId', 'in', [tag.id])))).toEqual(['C chưa giao']);
      expect(await run(G('AND', C('tagId', 'notIn', [tag.id]), C('companyId', 'in', [c2.id])))).toEqual(['D quá hạn']);
    });
    it('nhóm rỗng = không ràng buộc; kết hợp với bộ lọc phẳng cũ bằng AND', async () => {
      expect((await run(G('AND'))).length).toBe(5);
      expect(await run(G('OR', C('priority', 'in', ['HIGH']), C('priority', 'in', ['URGENT'])), admin, `&companyId=${c2.id}`)).toEqual(['C chưa giao']);
    });
    it('tổng số / tóm tắt / xuất file dùng cùng bộ lọc', async () => {
      const f = encodeURIComponent(JSON.stringify(G('AND', C('companyId', 'in', [c1.id]))));
      expect((await b.http().get(`/api/tasks/summary?filter=${f}`).set(auth(admin)).expect(200)).body.total).toBe(2);
      const csv = await b.http().get(`/api/tasks/export?format=csv&filter=${f}`).set(auth(admin)).expect(200);
      expect(csv.text).toContain('A hạn tới'); expect(csv.text).not.toContain('S bí mật');
    });
  });

  describe('bảo mật: bộ lọc chỉ thu hẹp, không mở rộng quyền xem', () => {
    it('nhân viên ASSIGNED: lọc "mọi thứ" hoặc nhắm DN bí mật vẫn không thấy việc ngoài phạm vi', async () => {
      expect(await run(G('OR', C('companyId', 'in', [secret.id]), C('overdue', 'isFalse')), staff.token)).toEqual(['A hạn tới']);
      expect(await run(G('AND', C('companyId', 'in', [secret.id])), staff.token)).toEqual([]);
      expect(await run(G('AND', C('assigneeId', 'in', [nv2.id])), staff.token)).toEqual([]);
    });
    it('tổ chức khác: lọc theo ID của tổ chức này không ra gì', async () => {
      expect(await run(G('OR', C('companyId', 'in', [c1.id]), C('status', 'in', ['NOT_STARTED', 'ASSIGNED'])), other)).toEqual([]);
    });
    it('chuỗi kiểu SQL injection chỉ được xem là văn bản', async () => {
      expect(await run(G('AND', C('title', 'contains', "'; DROP TABLE tasks; --")))).toEqual([]);
      expect((await run(G('AND'))).length).toBe(5);
    });
  });

  describe('bộ lọc đã lưu / ghim / chia sẻ', () => {
    const adv = JSON.stringify(G('AND', C('overdue', 'isTrue')));
    let shared: any; let priv: any;
    it('lưu bộ lọc nâng cao; cây không hợp lệ → 400', async () => {
      priv = (await b.http().post('/api/views').set(auth(admin)).send({ module: 'tasks', name: 'Riêng quá hạn', filters: { filter: adv }, isPinned: true }).expect(201)).body;
      shared = (await b.http().post('/api/views').set(auth(admin)).send({ module: 'tasks', name: 'Chung quá hạn', filters: { filter: adv }, isShared: true }).expect(201)).body;
      await b.http().post('/api/views').set(auth(admin)).send({ module: 'tasks', name: 'Hỏng', filters: { filter: JSON.stringify(G('AND', C('x', 'in', ['y']))) } }).expect(400);
    });
    it('đồng nghiệp thấy bộ lọc chia sẻ (mine=false, tên chủ) nhưng không thấy bộ lọc riêng; tổ chức khác không thấy gì', async () => {
      const l = (await b.http().get('/api/views?module=tasks').set(auth(staff.token)).expect(200)).body;
      expect(l.map((v: any) => v.name)).toEqual(['Chung quá hạn']); expect(l[0]).toMatchObject({ mine: false, isPinned: false }); expect(l[0].ownerName).toBeTruthy();
      expect((await b.http().get('/api/views?module=tasks').set(auth(other)).expect(200)).body).toEqual([]);
      const mine = (await b.http().get('/api/views?module=tasks').set(auth(admin)).expect(200)).body;
      expect(mine.map((v: any) => v.name)).toEqual(['Riêng quá hạn', 'Chung quá hạn']); // ghim lên đầu
    });
    it('chỉ chủ sở hữu được sửa/xóa bộ lọc chia sẻ', async () => {
      await b.http().put(`/api/views/${shared.id}`).set(auth(staff.token)).send({ module: 'tasks', name: 'Hack', filters: {} }).expect(404);
      await b.http().delete(`/api/views/${shared.id}`).set(auth(staff.token)).expect(404);
      await b.http().put(`/api/views/${shared.id}`).set(auth(admin)).send({ module: 'tasks', name: 'Chung quá hạn', filters: { filter: adv }, isShared: false }).expect(200);
      expect((await b.http().get('/api/views?module=tasks').set(auth(staff.token)).expect(200)).body).toEqual([]);
    });
    it('người nhận bộ lọc chia sẻ vẫn bị giới hạn bởi quyền dữ liệu của chính họ', async () => {
      expect(await run(JSON.parse(adv), staff.token)).toEqual([]); // việc quá hạn "D" của DN2 không thuộc phạm vi staff
      expect(await run(JSON.parse(adv))).toEqual(['D quá hạn']);
    });
  });
});
