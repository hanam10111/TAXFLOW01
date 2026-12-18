import { Boot, auth, bootApp, createCompany, createOrg, createStaff, ensurePeriod, login, taskType } from './helpers';

describe('Đợt 9: workflow & phê duyệt', () => {
  let b: Boot; let orgId: string; let admin: string;
  let staff: any, reviewer: any, approver: any, chief: any, company: any, period: any, free: any;
  const stepsOf = async (id?: string) => { const l = (await b.http().get('/api/workflows').set(auth(admin)).expect(200)).body; const w = id ? l.find((x: any) => x.id === id) : l.find((x: any) => x.isDefault); return w; };
  const body = (w: any, over: any = {}) => ({ name: w.name, description: w.description ?? undefined, requireReview: w.requireReview, requireApproval: w.requireApproval, requireDocuments: false, requireChecklist: false, steps: w.steps.map((s: any) => ({ fromStatus: s.fromStatus, toStatus: s.toStatus, actors: s.actors, conditions: s.conditions, requireNote: s.requireNote })), ...over });
  /** workflow phụ (bản sao mặc định) gắn vào loại việc `free` để không ảnh hưởng test khác */
  const cloneWf = async (name: string, over: any = {}) => { const def = await stepsOf(); const r = await b.http().post('/api/workflows').set(auth(admin)).send(body(def, { name, ...over })).expect(201); return r.body; };
  const mkTask = (typeId: string, over: any = {}) => b.http().post('/api/tasks').set(auth(chief.token)).send({ companyId: company.id, periodId: period.id, taskTypeId: typeId, deadline: '2026-12-20', assigneeId: staff.id, reviewerId: reviewer.id, ...over });
  const st = (id: string, to: string, tok: string, note?: string) => b.http().post(`/api/tasks/${id}/status`).set(auth(tok)).send({ to, note });

  beforeAll(async () => {
    b = await bootApp(); const o = await createOrg(b); orgId = o.org.id; admin = await login(b, o.adminEmail);
    staff = await createStaff(b, orgId, admin, 'STAFF', 'NV Thực hiện'); reviewer = await createStaff(b, orgId, admin, 'REVIEWER', 'NV Kiểm tra');
    approver = await createStaff(b, orgId, admin, 'CHIEF_ACCOUNTANT', 'KTT Duyệt'); chief = await createStaff(b, orgId, admin, 'CHIEF_ACCOUNTANT', 'KTT Giao');
    company = await createCompany(b, admin); period = await ensurePeriod(b, admin, 'MONTH', 2026, 11); free = await taskType(b, orgId, 'LAO_DONG');
  }, 120_000);
  afterAll(async () => { await b?.app.close(); });

  describe('Lỗi cấu hình workflow (phát hiện ở audit)', () => {
    it('sửa workflow với danh sách bước rỗng bị từ chối (trước đây xóa sạch bước → mọi việc kẹt)', async () => {
      const w = await cloneWf('WF bước rỗng'); const cur = await stepsOf(w.id);
      const r = await b.http().put(`/api/workflows/${w.id}`).set(auth(admin)).send(body(cur, { steps: [] }));
      expect(r.status).toBe(400); expect((await stepsOf(w.id)).steps.length).toBeGreaterThan(5);
    });
    it('tạo workflow không có bước nào bị từ chối', async () => {
      const def = await stepsOf();
      const r = await b.http().post('/api/workflows').set(auth(admin)).send(body(def, { name: 'WF trống', steps: undefined })); expect(r.status).toBe(400);
      const r2 = await b.http().post('/api/workflows').set(auth(admin)).send(body(def, { name: 'WF trống 2', steps: [] })); expect(r2.status).toBe(400);
    });
    it('bước dẫn tới trạng thái "ngõ cụt" (không có đường ra Hoàn thành/Hủy) bị từ chối', async () => {
      const w = await cloneWf('WF ngõ cụt'); const cur = await stepsOf(w.id);
      const steps = cur.steps.filter((s: any) => !(s.fromStatus === 'WAITING_DOCS')).map((s: any) => ({ fromStatus: s.fromStatus, toStatus: s.toStatus, actors: s.actors, conditions: s.conditions, requireNote: s.requireNote }));
      const r = await b.http().put(`/api/workflows/${w.id}`).set(auth(admin)).send(body(cur, { steps }));
      expect(r.status).toBe(400); expect(JSON.stringify(r.body)).toMatch(/Chờ hồ sơ|ngõ cụt/);
    });
    it('sửa workflow làm việc đang chạy bị kẹt → 409 và liệt kê số việc', async () => {
      const w = await cloneWf('WF đang dùng'); await b.prisma.taskType.update({ where: { id: free.id }, data: { workflowId: w.id } });
      try {
        const t = (await mkTask(free.id).expect(201)).body; await st(t.id, 'IN_PROGRESS', staff.token).expect(201); await st(t.id, 'WAITING_REVIEW', staff.token).expect(201);
        const cur = await stepsOf(w.id);
        const steps = cur.steps.filter((s: any) => s.fromStatus !== 'WAITING_REVIEW' && s.toStatus !== 'WAITING_REVIEW').map((s: any) => ({ fromStatus: s.fromStatus, toStatus: s.toStatus, actors: s.actors, conditions: s.conditions, requireNote: s.requireNote }));
        const r = await b.http().put(`/api/workflows/${w.id}`).set(auth(admin)).send(body(cur, { steps, requireReview: false, requireApproval: false })); // bỏ hẳn bước kiểm tra: đồ thị vẫn hợp lệ nhưng việc đang "Chờ kiểm tra" sẽ mắc kẹt
        expect(r.status).toBe(409); expect(JSON.stringify(r.body)).toMatch(/1 việc/);
        expect((await stepsOf(w.id)).steps.some((s: any) => s.fromStatus === 'WAITING_REVIEW')).toBe(true);
      } finally { await b.prisma.taskType.update({ where: { id: free.id }, data: { workflowId: null } }); }
    });
  });

  describe('Người kiểm tra / phê duyệt phải có thẩm quyền (phát hiện ở audit)', () => {
    it('giao người kiểm tra không có quyền kiểm tra → 400 (trước đây việc kẹt ở "Chờ kiểm tra")', async () => {
      const other = await createStaff(b, orgId, admin, 'STAFF', 'NV Không quyền');
      const r = await mkTask(free.id, { reviewerId: other.id }); expect(r.status).toBe(400); expect(JSON.stringify(r.body)).toMatch(/quyền kiểm tra/);
      const t = (await mkTask(free.id).expect(201)).body;
      const r2 = await b.http().put(`/api/tasks/${t.id}`).set(auth(chief.token)).send({ approverId: other.id }); expect(r2.status).toBe(400); expect(JSON.stringify(r2.body)).toMatch(/quyền phê duyệt/);
    });
  });

  const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  const toReview = async (typeId: string, over: any = {}, as = staff) => { const t = (await mkTask(typeId, over).expect(201)).body; await st(t.id, 'IN_PROGRESS', as.token).expect(201); await st(t.id, 'WAITING_REVIEW', as.token).expect(201); return t.id as string; };

  describe('Nguyên tắc 4 mắt', () => {
    let wf: any; let maker: any;
    beforeAll(async () => { wf = await cloneWf('WF 4 mắt', { separateDuties: true }); maker = await createStaff(b, orgId, admin, 'CHIEF_ACCOUNTANT', 'KTT tự làm'); await b.prisma.taskType.update({ where: { id: free.id }, data: { workflowId: wf.id } }); });
    afterAll(async () => { await b.prisma.taskType.update({ where: { id: free.id }, data: { workflowId: null } }); });
    it('không cho người thực hiện đồng thời là người kiểm tra / phê duyệt (tạo và sửa)', async () => {
      const r = await mkTask(free.id, { assigneeId: maker.id, reviewerId: maker.id }); expect(r.status).toBe(400); expect(JSON.stringify(r.body)).toMatch(/4 mắt/);
      const t = (await mkTask(free.id).expect(201)).body;
      const r2 = await b.http().put(`/api/tasks/${t.id}`).set(auth(chief.token)).send({ reviewerId: staff.id }); expect(r2.status).toBe(400); // staff đang là người thực hiện (và cũng không có quyền kiểm tra)
      const r3 = await b.http().put(`/api/tasks/${t.id}`).set(auth(chief.token)).send({ assigneeId: reviewer.id }); expect(r3.status).toBe(400); expect(JSON.stringify(r3.body)).toMatch(/4 mắt/);
    });
    it('người có quyền quản lý (task:override_status) cũng không tự duyệt việc của chính mình', async () => {
      const id = await toReview(free.id, { assigneeId: maker.id, reviewerId: reviewer.id }, maker);
      const r = await st(id, 'COMPLETED', maker.token); expect(r.status).toBe(403); expect(JSON.stringify(r.body)).toMatch(/4 mắt/);
      const info = (await b.http().get(`/api/tasks/${id}`).set(auth(maker.token)).expect(200)).body;
      expect(info.transitions.find((x: any) => x.to === 'COMPLETED')?.blocked).toMatch(/4 mắt/);
      await st(id, 'COMPLETED', reviewer.token).expect(201); // người khác duyệt thì được
    });
    it('đối chứng: workflow KHÔNG bật 4 mắt thì quản lý tự duyệt được (hành vi cũ giữ nguyên)', async () => {
      await b.prisma.taskType.update({ where: { id: free.id }, data: { workflowId: null } });
      try { const id = await toReview(free.id, { assigneeId: maker.id, reviewerId: reviewer.id }, maker); await st(id, 'COMPLETED', maker.token).expect(201); }
      finally { await b.prisma.taskType.update({ where: { id: free.id }, data: { workflowId: wf.id } }); }
    });
  });

  describe('Người kiểm tra không còn hoạt động', () => {
    it('không nộp kiểm tra cho người đã bị khóa — báo rõ lý do thay vì để việc kẹt', async () => {
      const rv = await createStaff(b, orgId, admin, 'REVIEWER', 'NV kiểm tra nghỉ việc');
      const t = (await mkTask(free.id, { reviewerId: rv.id }).expect(201)).body; await st(t.id, 'IN_PROGRESS', staff.token).expect(201);
      await b.prisma.user.update({ where: { id: rv.id }, data: { status: 'LOCKED' } });
      const r = await st(t.id, 'WAITING_REVIEW', staff.token); expect(r.status).toBe(400); expect(JSON.stringify(r.body)).toMatch(/đã bị khóa|không còn quyền/);
    });
  });

  describe('Ủy quyền kiểm tra / phê duyệt', () => {
    let sub: any;
    beforeAll(async () => {
      // vai trò chỉ có quyền KIỂM TRA (không phê duyệt) để thử phạm vi ủy quyền
      const staffKeys: string[] = (await b.http().get('/api/roles').set(auth(admin)).expect(200)).body.find((x: any) => x.key === 'STAFF').permissionKeys;
      await b.http().post('/api/roles').set(auth(admin)).send({ key: 'KTRA', name: 'Chỉ kiểm tra', dataScope: 'ASSIGNED', permissionKeys: [...staffKeys, 'task:review'] }).expect(201);
      sub = await createStaff(b, orgId, admin, 'KTRA', 'NV kiểm tra thay');
    });
    const deleg = (tok: string, over: any = {}) => b.http().post('/api/approvals/delegations').set(auth(tok)).send({ toUserId: sub.id, scope: 'REVIEW', startDate: day(-1), endDate: day(7), reason: 'Nghỉ phép', ...over });
    it('kiểm tra đầu vào: tự ủy quyền, người nhận thiếu quyền, ngày sai, quá 90 ngày, ủy quyền thay người khác', async () => {
      expect((await deleg(reviewer.token, { toUserId: reviewer.id })).status).toBe(400);
      expect((await deleg(reviewer.token, { toUserId: staff.id })).status).toBe(400);
      expect((await deleg(reviewer.token, { startDate: day(5), endDate: day(2) })).status).toBe(400);
      expect((await deleg(reviewer.token, { endDate: day(-3) })).status).toBe(400);
      expect((await deleg(reviewer.token, { startDate: day(0), endDate: day(120) })).status).toBe(400);
      expect((await deleg(reviewer.token, { scope: 'APPROVE' })).status).toBe(400); // REVIEWER không có quyền phê duyệt
      expect((await deleg(staff.token, { fromUserId: reviewer.id })).status).toBe(403);
    });
    it('luồng đầy đủ: trước ủy quyền không xử lý được → có ủy quyền xử lý được, hộp thư hiển thị "thay mặt" → thu hồi thì mất quyền', async () => {
      const id = await toReview(free.id);
      expect([403, 404]).toContain((await st(id, 'COMPLETED', sub.token)).status);
      const d = await deleg(reviewer.token).expect(201); expect(d.body.state).toBe('ACTIVE');
      expect((await deleg(reviewer.token)).status).toBe(400); // trùng khoảng thời gian
      const inbox = (await b.http().get('/api/approvals').set(auth(sub.token)).expect(200)).body;
      expect(inbox.items.find((x: any) => x.id === id)?.via).toBe('DELEGATED');
      expect((await b.http().get('/api/approvals').set(auth(reviewer.token)).expect(200)).body.items.find((x: any) => x.id === id)?.via).toBe('DIRECT');
      // người không liên quan không thấy việc này
      const other = await createStaff(b, orgId, admin, 'REVIEWER', 'NV kiểm tra khác'); expect((await b.http().get('/api/approvals').set(auth(other.token)).expect(200)).body.items.some((x: any) => x.id === id)).toBe(false);
      await b.http().delete(`/api/approvals/delegations/${d.body.id}`).set(auth(other.token)).expect(403);
      await b.http().delete(`/api/approvals/delegations/${d.body.id}`).set(auth(reviewer.token)).expect(200);
      expect([403, 404]).toContain((await st(id, 'COMPLETED', sub.token)).status);
      const d2 = await deleg(reviewer.token).expect(201);
      const done = await st(id, 'COMPLETED', sub.token); expect(done.status).toBe(201); expect(done.body.status).toBe('COMPLETED');
      await b.http().delete(`/api/approvals/delegations/${d2.body.id}`).set(auth(admin)).expect(200);
    });
    it('ủy quyền chỉ phạm vi KIỂM TRA thì không duyệt thay được ở bước phê duyệt; ủy quyền hết hạn không còn hiệu lực', async () => {
      const wf2 = await cloneWf('WF cần duyệt', { requireApproval: true }); await b.prisma.taskType.update({ where: { id: free.id }, data: { workflowId: wf2.id } });
      try {
        const id = await toReview(free.id, { approverId: approver.id });
        const d = await deleg(reviewer.token).expect(201);
        await st(id, 'WAITING_APPROVAL', sub.token).expect(201); // kiểm tra thay → đẩy lên chờ phê duyệt
        expect([403, 404]).toContain((await st(id, 'COMPLETED', sub.token)).status); // nhưng không phê duyệt thay được
        await st(id, 'COMPLETED', approver.token).expect(201);
        await b.http().delete(`/api/approvals/delegations/${d.body.id}`).set(auth(reviewer.token)).expect(200);
        // đã hết hạn (sửa thẳng DB: API không cho tạo ủy quyền đã hết hạn)
        const id2 = await toReview(free.id, { approverId: approver.id });
        const old = await b.prisma.approvalDelegation.create({ data: { organizationId: orgId, fromUserId: reviewer.id, toUserId: sub.id, scope: 'REVIEW', startDate: new Date(day(-30)), endDate: new Date(day(-10)), createdById: reviewer.id } });
        await b.http().get('/api/approvals').set(auth(sub.token)).expect(200);
        expect([403, 404]).toContain((await st(id2, 'WAITING_APPROVAL', sub.token)).status);
        const list = (await b.http().get('/api/approvals/delegations').set(auth(sub.token)).expect(200)).body; expect(list.find((x: any) => x.id === old.id)?.state).toBe('ENDED');
      } finally { await b.prisma.taskType.update({ where: { id: free.id }, data: { workflowId: null } }); }
    });
  });

  describe('Hộp thư phê duyệt & duyệt hàng loạt', () => {
    it('chỉ thấy việc chờ MÌNH; "tất cả" chỉ dành cho quản lý; SLA quá hạn được đánh dấu', async () => {
      const wf = await cloneWf('WF có SLA', { slaHours: 2 }); await b.prisma.taskType.update({ where: { id: free.id }, data: { workflowId: wf.id } });
      try {
        const id = await toReview(free.id);
        const mine = (await b.http().get('/api/approvals?kind=review').set(auth(reviewer.token)).expect(200)).body;
        const it1 = mine.items.find((x: any) => x.id === id); expect(it1).toMatchObject({ status: 'WAITING_REVIEW', via: 'DIRECT', slaBreached: false, slaHours: 2 });
        expect(mine.counts.mine).toBeGreaterThan(0);
        await b.prisma.taskEvent.updateMany({ where: { taskId: id, type: 'STATUS_CHANGED', toValue: 'WAITING_REVIEW' }, data: { createdAt: new Date(Date.now() - 5 * 3600_000) } });
        const again = (await b.http().get('/api/approvals').set(auth(reviewer.token)).expect(200)).body.items.find((x: any) => x.id === id);
        expect(again.slaBreached).toBe(true); expect(again.waitingHours).toBeGreaterThanOrEqual(5);
        expect((await b.http().get('/api/approvals?scope=all').set(auth(staff.token))).status).toBe(403);
        expect((await b.http().get('/api/approvals?scope=all').set(auth(chief.token)).expect(200)).body.items.some((x: any) => x.id === id)).toBe(true);
        expect((await b.http().get('/api/approvals?scope=khac').set(auth(chief.token))).status).toBe(400);
      } finally { await b.prisma.taskType.update({ where: { id: free.id }, data: { workflowId: null } }); }
    });
    it('duyệt hàng loạt: thành công + liệt kê việc lỗi (không có quyền / không còn chờ); trả lại bắt buộc có lý do', async () => {
      const a = await toReview(free.id); const c = await toReview(free.id); const d = await toReview(free.id);
      const bad = (await b.http().post('/api/approvals/bulk').set(auth(reviewer.token)).send({ ids: [a], decision: 'reject' })); expect(bad.status).toBe(400);
      const staffTry = (await b.http().post('/api/approvals/bulk').set(auth(staff.token)).send({ ids: [a], decision: 'approve' }).expect(201)).body; expect(staffTry).toMatchObject({ ok: 0, failedCount: 1 });
      const ok = (await b.http().post('/api/approvals/bulk').set(auth(reviewer.token)).send({ ids: [a, c], decision: 'approve' }).expect(201)).body; expect(ok).toMatchObject({ matched: 2, ok: 2, failedCount: 0 });
      const rej = (await b.http().post('/api/approvals/bulk').set(auth(reviewer.token)).send({ ids: [d, a], decision: 'reject', note: 'Thiếu chữ ký' }).expect(201)).body;
      expect(rej.ok).toBe(1); expect(rej.failed[0].reason).toMatch(/không còn ở trạng thái chờ/); // a đã hoàn thành ở bước trước
      expect((await b.http().get(`/api/tasks/${d}`).set(auth(staff.token)).expect(200)).body.status).toBe('NEEDS_REVISION');
      expect((await b.http().get(`/api/tasks/${a}`).set(auth(staff.token)).expect(200)).body.status).toBe('COMPLETED');
      expect((await b.http().post('/api/approvals/bulk').set(auth(reviewer.token)).send({ ids: [], decision: 'approve' })).status).toBe(400);
    });
    it('duyệt hàng loạt không vượt rào: kỳ đã đóng / hồ sơ chưa đủ vẫn bị chặn và được báo lý do', async () => {
      const type = await taskType(b, orgId, 'GTGT_THANG'); // loại việc yêu cầu hồ sơ bắt buộc
      const t = (await mkTask(type.id).expect(201)).body;
      await b.prisma.task.update({ where: { id: t.id }, data: { status: 'WAITING_REVIEW' } });
      const r = (await b.http().post('/api/approvals/bulk').set(auth(reviewer.token)).send({ ids: [t.id], decision: 'approve' }).expect(201)).body;
      expect(r.ok).toBe(0); expect(r.failed[0].reason).toMatch(/HỒ SƠ CHƯA ĐỦ/);
    });
  });

  describe('Kiểm tra trước khi lưu workflow', () => {
    it('/workflows/check báo lỗi cấu hình và số việc sẽ kẹt mà không ghi gì', async () => {
      const w = await cloneWf('WF để kiểm tra'); const cur = await stepsOf(w.id);
      const bad = (await b.http().post('/api/workflows/check').set(auth(admin)).send({ ...body(cur), id: w.id, steps: [] }).expect(201)).body; expect(bad.ok).toBe(false); expect(bad.error).toMatch(/ít nhất một bước/);
      const good = (await b.http().post('/api/workflows/check').set(auth(admin)).send({ ...body(cur), id: w.id }).expect(201)).body; expect(good).toMatchObject({ ok: true, stranded: [] });
      expect((await b.http().post('/api/workflows/check').set(auth(staff.token)).send(body(cur))).status).toBe(403);
    });
  });
});
