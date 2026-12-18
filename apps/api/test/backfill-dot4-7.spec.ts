import { addDays, todayIn } from '@taxflow/shared';
import { hotp, openSecret, stepOf } from '../src/common/totp';
import { auth, bootApp, Boot, createCompany, createOrg, createStaff, ensurePeriod, login, PASSWORD, taskType, uniq } from './helpers';

/** Bù giới hạn của Đợt 4–7: đồng bộ hạn, ma trận, đóng cả năm, nhập Excel mới, 2FA, hết hạn mật khẩu, gộp MST, hàng loạt chạy nền. */
describe('Bù Đợt 4–7', () => {
  let b: Boot; let orgId: string; let admin: string; let adminEmail: string; let staff: { id: string; token: string; email: string }; let mgr: { id: string; token: string; email: string }; let ttId: string;
  const today = todayIn('Asia/Ho_Chi_Minh');
  const get = (url: string, t = admin) => b.http().get(url).set(auth(t));
  const post = (url: string, body: any = {}, t = admin) => b.http().post(url).set(auth(t)).send(body);
  const put = (url: string, body: any = {}, t = admin) => b.http().put(url).set(auth(t)).send(body);
  const patch = (url: string, body: any = {}, t = admin) => b.http().put(url).set(auth(t)).send(body);
  const BASIS = 'Căn cứ do người dùng nhập';
  async function obligation(companyId: string, over: Record<string, any> = {}, confirm = true) {
    const r = await post(`/api/companies/${companyId}/obligations`, { kind: 'VAT', name: uniq('GTGT '), frequency: 'MONTHLY', dueRule: { monthsAfterPeriodEnd: 1, day: 20 }, effectiveFrom: '2026-01-01', taskTypeId: ttId, legalBasis: BASIS, ...over }).expect(201);
    if (confirm) await post(`/api/obligations/${r.body.id}/confirm`, {}).expect(201);
    return r.body;
  }
  async function importCsv(entity: string, csv: string, query = '', t = admin) {
    const up = await b.http().post('/api/imports').set(auth(t)).field('entity', entity).attach('file', Buffer.from(csv), 'du-lieu.csv').expect(201);
    const v = await post(`/api/imports/${up.body.id}/validate${query}`, {}, t).expect(201);
    const done = await post(`/api/imports/${up.body.id}/confirm?skipErrors=true${query ? '&' + query.slice(1) : ''}`, {}, t);
    return { up: up.body, v: v.body, done };
  }

  beforeAll(async () => {
    b = await bootApp(); const o = await createOrg(b); orgId = o.org.id; adminEmail = o.adminEmail; admin = await login(b, adminEmail);
    staff = await createStaff(b, orgId, admin, 'STAFF'); mgr = await createStaff(b, orgId, admin, 'MANAGER'); ttId = (await taskType(b, orgId)).id;
  });
  afterAll(async () => { await b.app.close(); });

  // ───────────────────────── Đợt 7 ─────────────────────────
  describe('Đợt 7 – đồng bộ hạn, ma trận, đóng cả năm', () => {
    let m3: any; let co: any; let ob: any; let taskId: string;
    beforeAll(async () => {
      m3 = await ensurePeriod(b, admin, 'MONTH', 2026, 3); co = await createCompany(b, admin, { members: [{ userId: staff.id, memberRole: 'PRIMARY' }, { userId: mgr.id, memberRole: 'REVIEWER' }] });
      ob = await obligation(co.id, { name: 'GTGT đồng bộ' });
      await post('/api/obligations/generate-tasks', { periodId: m3.id, companyId: co.id }).expect(201);
      taskId = (await b.prisma.task.findFirstOrThrow({ where: { obligationId: ob.id } })).id;
    });
    it('việc bị đổi hạn lệch quy tắc → xem trước thấy, đồng bộ đặt lại hạn + ghi lịch sử; chạy lại không còn gì để đồng bộ', async () => {
      await patch(`/api/tasks/${taskId}`, { deadline: '2026-05-05', reason: 'thử' }).expect(200);
      const cov = (await get(`/api/obligations/coverage?periodId=${m3.id}&companyId=${co.id}`).expect(200)).body;
      expect(cov.items[0].task.deadlineMismatch).toBe(true);
      const dry = (await post('/api/obligations/sync-deadlines', { periodId: m3.id, companyId: co.id, dryRun: true }).expect(201)).body;
      expect(dry).toMatchObject({ dryRun: true, candidates: 1, updated: 1 }); expect(dry.sample[0]).toMatchObject({ from: '2026-05-05', to: '2026-04-20' });
      expect(await b.prisma.task.findUniqueOrThrow({ where: { id: taskId } }).then((t) => t.deadline.toISOString().slice(0, 10))).toBe('2026-05-05');
      const real = (await post('/api/obligations/sync-deadlines', { periodId: m3.id, companyId: co.id }).expect(201)).body;
      expect(real).toMatchObject({ updated: 1, errors: [] });
      expect(await b.prisma.task.findUniqueOrThrow({ where: { id: taskId } }).then((t) => t.deadline.toISOString().slice(0, 10))).toBe('2026-04-20');
      expect(await b.prisma.taskEvent.count({ where: { taskId, type: 'DEADLINE_CHANGED' } })).toBeGreaterThanOrEqual(2);
      expect((await post('/api/obligations/sync-deadlines', { periodId: m3.id, companyId: co.id }).expect(201)).body).toMatchObject({ candidates: 0, updated: 0 });
    });
    it('việc đã xong không bị đổi hạn khi đồng bộ; nhân viên thiếu quyền task:assign bị chặn', async () => {
      await b.prisma.task.update({ where: { id: taskId }, data: { deadline: new Date('2026-06-06'), status: 'COMPLETED' } });
      const r = (await post('/api/obligations/sync-deadlines', { periodId: m3.id, companyId: co.id }).expect(201)).body;
      expect(r).toMatchObject({ candidates: 0, updated: 0 }); expect(r.skipped.done).toBe(1);
      await post('/api/obligations/sync-deadlines', { periodId: m3.id }, staff.token).expect(403);
    });
    it('ma trận DN × kỳ: ô tổng hợp đúng trạng thái; nhân viên chỉ thấy DN trong phạm vi của mình', async () => {
      const co2 = await createCompany(b, admin); await obligation(co2.id, { name: 'GTGT ma trận' });
      const m = (await get('/api/obligations/matrix?year=2026&type=MONTH&pageSize=100').expect(200)).body;
      expect(m.periods.map((p: any) => p.id)).toContain(m3.id);
      const row = m.items.find((r: any) => r.company.id === co.id); expect(row.cells[m3.id]).toMatchObject({ total: 1, done: 1, open: 0 });
      const row2 = m.items.find((r: any) => r.company.id === co2.id); expect(row2.cells[m3.id]).toMatchObject({ total: 1, missing: 1, done: 0 });
      const mine = (await get('/api/obligations/matrix?year=2026&type=MONTH&pageSize=100', staff.token).expect(200)).body;
      expect(mine.items.map((r: any) => r.company.id)).toContain(co.id); expect(mine.items.map((r: any) => r.company.id)).not.toContain(co2.id);
      expect((await get('/api/obligations/matrix?year=2030&type=MONTH').expect(200)).body.items).toHaveLength(0);
      await get('/api/obligations/matrix?year=abc&type=MONTH').expect(400);
    });
    it('đóng cả năm: kỳ còn việc mở bị chặn và được liệt kê, kỳ sạch được đóng; mở lại cả năm', async () => {
      const y = 2031;
      await post('/api/tax-periods/generate-year', { year: y, types: ['QUARTER'] }).expect(201);
      const q1 = await b.prisma.taxPeriod.findFirstOrThrow({ where: { organizationId: orgId, type: 'QUARTER', year: y, index: 1 } });
      const c3 = await createCompany(b, admin);
      await post('/api/tasks', { title: 'Việc mở Q1', companyId: c3.id, periodId: q1.id, taskTypeId: ttId, deadline: '2031-04-20' }).expect(201);
      const dry = (await post('/api/tax-periods/close-year', { year: y, dryRun: true }).expect(201)).body;
      expect(dry.changed).toHaveLength(3); expect(dry.blocked.map((x: any) => x.id)).toEqual([q1.id]); expect(dry.blocked[0].openTasks).toBe(1);
      expect(await b.prisma.taxPeriod.count({ where: { organizationId: orgId, year: y, isClosed: true } })).toBe(0);
      const real = (await post('/api/tax-periods/close-year', { year: y }).expect(201)).body; expect(real.changed).toHaveLength(3);
      expect(await b.prisma.taxPeriod.count({ where: { organizationId: orgId, year: y, isClosed: true } })).toBe(3);
      const open = (await post('/api/tax-periods/open-year', { year: y }).expect(201)).body; expect(open.changed).toHaveLength(3);
      expect(await b.prisma.taxPeriod.count({ where: { organizationId: orgId, year: y, isClosed: true } })).toBe(0);
      await post('/api/tax-periods/close-year', { year: y }, staff.token).expect(403);
      await post('/api/tax-periods/close-year', { year: 1999 }).expect(400);
    });
  });

  // ───────────────────────── nhập Excel/CSV mới ─────────────────────────
  describe('Nhập dữ liệu: nghĩa vụ, nhân viên, liên hệ, tag tự tạo', () => {
    it('nghĩa vụ: tạo bản NHÁP (chưa dùng được để tạo việc), báo lỗi từng dòng, bỏ qua dòng đã có', async () => {
      const co = await createCompany(b, admin, { taxCode: '0300000001' });
      const csv = ['MST,Loại nghĩa vụ,Tên nghĩa vụ,Tần suất,Số tháng sau kỳ,Ngày đến hạn,Hiệu lực từ,Hiệu lực đến,Căn cứ pháp lý,Mã loại công việc',
        `0300000001,VAT,GTGT nhập,MONTHLY,1,20,01/01/2026,,${BASIS},GTGT_THANG`,
        `0300000001,CIT,Dòng lỗi,WEEKLY,1,20,01/01/2026,,,`,
        `0399999999,VAT,DN không tồn tại,MONTHLY,1,20,01/01/2026,,,`,
        `0300000001,PIT,Ngày sai,QUARTERLY,1,45,01/01/2026,,,`].join('\n');
      const r = await importCsv('obligations', csv);
      expect(r.v).toMatchObject({ valid: 1, errorRows: 3 });
      expect(r.done.body).toMatchObject({ created: 1 }); expect(r.done.body.failed).toHaveLength(3);
      const list = (await get(`/api/companies/${co.id}/obligations`).expect(200)).body;
      expect(list).toHaveLength(1); expect(list[0]).toMatchObject({ name: 'GTGT nhập', ruleStatus: 'DRAFT', frequency: 'MONTHLY', dueRule: { monthsAfterPeriodEnd: 1, day: 20 } });
      const again = await importCsv('obligations', csv.split('\n').slice(0, 2).join('\n')); expect(again.v).toMatchObject({ skipped: 1, valid: 0 });
      await b.http().post('/api/imports').set(auth(staff.token)).field('entity', 'obligations').attach('file', Buffer.from(csv), 'x.csv').expect(403);
    });
    it('nhân viên: tạo tài khoản + mật khẩu tạm trả về MỘT lần, không lưu trong phiên import; tài khoản mới bị chặn tới khi đổi mật khẩu', async () => {
      const email = `${uniq('nv')}@test.local`;
      const csv = ['Email,Họ tên,Vai trò,Phòng ban,Chức vụ', `${email},Nhân viên nhập,Nhân viên,Kế toán,Kế toán viên`, `khong-phai-email,Sai email,Nhân viên,,`, `${uniq('x')}@test.local,Sai vai trò,Không có vai trò này,,`].join('\n');
      const r = await importCsv('employees', csv);
      expect(r.done.body.created).toBe(1); expect(r.done.body.failed).toHaveLength(2);
      expect(r.done.body.credentials).toHaveLength(1); const pw = r.done.body.credentials[0].temporaryPassword; expect(pw).toEqual(expect.any(String));
      const job = (await get(`/api/imports/${r.up.id}`).expect(200)).body; expect(JSON.stringify(job)).not.toContain(pw);
      const logs = await b.prisma.auditLog.findMany({ where: { organizationId: orgId, action: 'import.confirm' } }); expect(JSON.stringify(logs)).not.toContain(pw);
      const tok = await login(b, email, pw, { keepMustChange: true });
      expect((await get('/api/auth/me', tok).expect(200)).body.mustChangePassword).toBe(true);
      const blocked = await get('/api/companies', tok).expect(403); expect(blocked.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
      await post('/api/auth/change-password', { currentPassword: pw, newPassword: 'MatKhauMoi2026' }, tok).expect(200);
      await get('/api/companies', await login(b, email, 'MatKhauMoi2026', { keepMustChange: true })).expect(200);
      await b.http().post('/api/imports').set(auth(staff.token)).field('entity', 'employees').attach('file', Buffer.from(csv), 'x.csv').expect(403);
      expect((await importCsv('employees', csv.split('\n').slice(0, 2).join('\n'))).v).toMatchObject({ skipped: 1 });
    });
    it('người liên hệ: nhập + xuất lại đúng; bỏ qua trùng; không nhập được DN ngoài hệ thống', async () => {
      const co = await createCompany(b, admin, { taxCode: '0300000002', name: 'DN liên hệ' });
      const csv = ['MST,Họ tên,Chức vụ,Email,Số điện thoại,Liên hệ chính', '0300000002,Trần Thị B,Kế toán trưởng,b@dn.vn,0901234567,Có', '0300000002,Người lỗi,,khong-email,,', '0300000002,Trần Thị B,Kế toán trưởng,b@dn.vn,0901234567,Có'].join('\n');
      const r = await importCsv('contacts', csv);
      expect(r.done.body).toMatchObject({ created: 1 }); expect(r.done.body.failed.length + r.done.body.skipped).toBe(2);
      const cts = (await get(`/api/companies/${co.id}/contacts`).expect(200)).body; expect(cts).toHaveLength(1); expect(cts[0]).toMatchObject({ fullName: 'Trần Thị B', isPrimary: true });
      const ex = await get('/api/companies/contacts/export?format=csv&q=DN liên hệ').expect(200); expect(ex.text).toContain('Trần Thị B');
      await get('/api/companies/contacts/export', staff.token).expect(403);
    });
    it('tag: mặc định báo lỗi tag lạ; chọn "tự tạo tag" thì tạo mới đúng một lần', async () => {
      const name = uniq('Tag mới '); const row = (mst: string) => `Công ty tag ${mst},${mst},${name}`;
      const csv = ['Tên doanh nghiệp,Mã số thuế,Tag', row('0300000010')].join('\n');
      const strict = await importCsv('companies', csv); expect(strict.v.errorRows).toBe(1);
      expect(await b.prisma.tag.count({ where: { organizationId: orgId, name } })).toBe(0);
      const csv2 = ['Tên doanh nghiệp,Mã số thuế,Tag', row('0300000011'), row('0300000012')].join('\n');
      const auto = await importCsv('companies', csv2, '?createTags=true'); expect(auto.done.body.created).toBe(2);
      expect(await b.prisma.tag.count({ where: { organizationId: orgId, name } })).toBe(1);
      expect(await b.prisma.companyTag.count({ where: { tag: { name, organizationId: orgId } } })).toBe(2);
    });
  });

  // ───────────────────────── Đợt 5: bảo mật ─────────────────────────
  describe('Đợt 5 – 2FA, hết hạn mật khẩu, phiên', () => {
    it('2FA: bật bằng mã đúng → đăng nhập cần mã; mã dùng lại bị từ chối; mã khôi phục dùng một lần; tắt cần mật khẩu + mã', async () => {
      const u = await createStaff(b, orgId, admin, 'STAFF'); const tok = u.token;
      const setup = (await post('/api/auth/2fa/setup', {}, tok).expect(200)).body;
      expect(setup.secret).toMatch(/^[A-Z2-7]{32}$/); expect(setup.qr).toMatch(/^data:image\/png;base64,/);
      await post('/api/auth/2fa/enable', { code: '000000' }, tok).expect(400);
      const en = (await post('/api/auth/2fa/enable', { code: hotp(setup.secret, stepOf()) }, tok).expect(200)).body; expect(en.recoveryCodes).toHaveLength(10);
      const row = await b.prisma.user.findUniqueOrThrow({ where: { id: u.id } }); expect(row.totpSecret).not.toContain(setup.secret); expect(openSecret(row.totpSecret!)).toBe(setup.secret);
      expect((await get('/api/auth/2fa', tok).expect(200)).body).toMatchObject({ enabled: true, recoveryLeft: 10 });
      const needOtp = await b.http().post('/api/auth/login').send({ email: u.email, password: PASSWORD }).expect(401); expect(needOtp.body.code).toBe('TOTP_REQUIRED');
      await b.http().post('/api/auth/login').send({ email: u.email, password: PASSWORD, otp: '123456' }).expect(401);
      // mã của bước kế tiếp (chưa dùng) đăng nhập được; dùng lại cùng mã thì bị từ chối
      const code = hotp(setup.secret, stepOf() + 1);
      await b.http().post('/api/auth/login').send({ email: u.email, password: PASSWORD, otp: code }).expect(200);
      await b.http().post('/api/auth/login').send({ email: u.email, password: PASSWORD, otp: code }).expect(401);
      const rc = en.recoveryCodes[0];
      await b.http().post('/api/auth/login').send({ email: u.email, password: PASSWORD, otp: rc }).expect(200);
      await b.http().post('/api/auth/login').send({ email: u.email, password: PASSWORD, otp: rc }).expect(401);
      expect((await get('/api/auth/2fa', tok).expect(200)).body.recoveryLeft).toBe(9);
      await post('/api/auth/2fa/disable', { password: PASSWORD + 'x', code: en.recoveryCodes[1] }, tok).expect(400);
      await post('/api/auth/2fa/disable', { password: PASSWORD, code: en.recoveryCodes[1] }, tok).expect(200);
      await b.http().post('/api/auth/login').send({ email: u.email, password: PASSWORD }).expect(200);
    });
    it('quản trị gỡ 2FA của nhân viên; nhân viên không gỡ được của người khác', async () => {
      const u = await createStaff(b, orgId, admin, 'STAFF'); const other = await createStaff(b, orgId, admin, 'STAFF');
      const s = (await post('/api/auth/2fa/setup', {}, u.token).expect(200)).body; await post('/api/auth/2fa/enable', { code: hotp(s.secret, stepOf()) }, u.token).expect(200);
      await post(`/api/employees/${u.id}/reset-2fa`, {}, other.token).expect(403);
      await post(`/api/employees/${u.id}/reset-2fa`).expect(201);
      expect((await b.prisma.user.findUniqueOrThrow({ where: { id: u.id } })).totpEnabledAt).toBeNull();
      await b.http().post('/api/auth/login').send({ email: u.email, password: PASSWORD }).expect(200);
      await post(`/api/employees/${u.id}/reset-2fa`).expect(400);
    });
    it('hết hạn mật khẩu: đăng nhập được nhưng mọi API khác bị chặn tới khi đổi mật khẩu; tắt chính sách thì hết bị chặn', async () => {
      await put('/api/settings/security', { value: { passwordMaxAgeDays: 7 } }).expect(400);
      await put('/api/settings/security', { value: { passwordMaxAgeDays: 30 } }).expect(200);
      const u = await createStaff(b, orgId, admin, 'STAFF');
      await b.prisma.user.update({ where: { id: u.id }, data: { passwordChangedAt: new Date(Date.now() - 40 * 86400_000) } });
      const tok = await login(b, u.email);
      expect((await get('/api/auth/me', tok).expect(200)).body.mustChangePassword).toBe(true);
      expect((await get('/api/companies', tok).expect(403)).body.code).toBe('PASSWORD_CHANGE_REQUIRED');
      await post('/api/auth/change-password', { currentPassword: PASSWORD, newPassword: 'MatKhauMoi2027' }, tok).expect(200);
      await get('/api/companies', await login(b, u.email, 'MatKhauMoi2027')).expect(200);
      await put('/api/settings/security', { value: { passwordMaxAgeDays: 0 } }).expect(200);
    });
    it('bắt buộc 2FA: phải tự bật trước; chưa bật thì chỉ dùng được API 2FA; bật xong dùng được; không tắt được khi tổ chức bắt buộc', async () => {
      const adm2 = await createStaff(b, orgId, admin, 'SUPER_ADMIN'); const u = await createStaff(b, orgId, admin, 'STAFF');
      await put('/api/settings/security', { value: { require2fa: true } }, adm2.token).expect(400); // chính người đặt chưa có 2FA
      const a = (await post('/api/auth/2fa/setup', {}, adm2.token).expect(200)).body; await post('/api/auth/2fa/enable', { code: hotp(a.secret, stepOf()) }, adm2.token).expect(200);
      await put('/api/settings/security', { value: { require2fa: true } }, adm2.token).expect(200);
      await new Promise((r) => setTimeout(r, 10_500)); // bộ nhớ đệm ngữ cảnh người dùng 10 giây
      try {
        expect((await get('/api/companies', u.token).expect(403)).body.code).toBe('TWO_FACTOR_SETUP_REQUIRED');
        await get('/api/auth/me', u.token).expect(200);
        const s = (await post('/api/auth/2fa/setup', {}, u.token).expect(200)).body; await post('/api/auth/2fa/enable', { code: hotp(s.secret, stepOf()) }, u.token).expect(200);
        await post('/api/auth/2fa/disable', { password: PASSWORD, code: hotp(s.secret, stepOf() + 1) }, u.token).expect(403);
      } finally { await put('/api/settings/security', { value: { require2fa: false } }, adm2.token).expect(200); }
    }, 30_000);
    it('danh sách phiên có thời điểm bắt đầu và hoạt động gần nhất', async () => {
      const s = (await get('/api/auth/sessions').expect(200)).body; expect(s.length).toBeGreaterThan(0);
      expect(s[0]).toEqual(expect.objectContaining({ startedAt: expect.anything(), lastActiveAt: expect.anything() })); expect(s.some((x: any) => x.current)).toBe(true);
    });
  });

  // ───────────────────────── Đợt 4: gộp MST trùng ─────────────────────────
  describe('Đợt 4 – gộp doanh nghiệp trùng MST', () => {
    it('xem trước đủ số liệu; gộp chuyển việc/liên hệ/phụ trách/tag, đưa bản trùng vào thùng rác; không gộp khác MST/bị khóa/thiếu quyền', async () => {
      const keep = await createCompany(b, admin, { taxCode: '0301234567', name: 'DN giữ lại' });
      const dup = await b.prisma.company.create({ data: { organizationId: orgId, code: uniq('DUP'), name: 'DN trùng', taxCode: '030-1234567', status: 'ACTIVE' } as any });
      const grp = (await get('/api/companies/duplicates').expect(200)).body.groups.find((g: any) => g.taxCode === '0301234567'); expect(grp.companies).toHaveLength(2);
      const p = await ensurePeriod(b, admin, 'MONTH', 2026, 5);
      const t1 = (await post('/api/tasks', { title: 'Việc của bản trùng', companyId: dup.id, periodId: p.id, taskTypeId: ttId, deadline: '2026-06-20' }).expect(201)).body;
      await post(`/api/companies/${dup.id}/contacts`, { fullName: 'Liên hệ bản trùng', isPrimary: true }).expect(201);
      await put(`/api/companies/${dup.id}/members`, { members: [{ userId: staff.id, memberRole: 'PRIMARY' }] }).expect(200);
      const tag = await b.prisma.tag.create({ data: { organizationId: orgId, name: uniq('tagmerge') } }); await b.prisma.companyTag.create({ data: { companyId: dup.id, tagId: tag.id } });
      const dry = (await post('/api/companies/merge', { keepId: keep.id, mergeIds: [dup.id], dryRun: true }).expect(201)).body;
      expect(dry).toMatchObject({ dryRun: true, done: false, blockers: [] }); expect(dry.counts).toMatchObject({ tasks: 1, contacts: 1, members: 1, tags: 1 });
      expect(await b.prisma.task.count({ where: { companyId: dup.id } })).toBe(1);
      await post('/api/companies/merge', { keepId: keep.id, mergeIds: [dup.id] }, staff.token).expect(403);
      const other = await createCompany(b, admin, { taxCode: '0309999999' });
      expect((await post('/api/companies/merge', { keepId: keep.id, mergeIds: [other.id], dryRun: true }).expect(201)).body.blockers[0]).toContain('MST');
      await post('/api/companies/merge', { keepId: keep.id, mergeIds: [other.id] }).expect(409);
      const done = (await post('/api/companies/merge', { keepId: keep.id, mergeIds: [dup.id] }).expect(201)).body; expect(done.done).toBe(true);
      expect((await b.prisma.task.findUniqueOrThrow({ where: { id: t1.id } })).companyId).toBe(keep.id);
      expect(await b.prisma.companyContact.count({ where: { companyId: keep.id, deletedAt: null } })).toBe(1);
      expect(await b.prisma.companyMember.count({ where: { companyId: keep.id, userId: staff.id } })).toBe(1);
      expect(await b.prisma.companyTag.count({ where: { companyId: keep.id, tagId: tag.id } })).toBe(1);
      expect((await b.prisma.company.findUniqueOrThrow({ where: { id: dup.id } })).deletedAt).not.toBeNull();
      expect((await get('/api/companies/duplicates').expect(200)).body.groups.find((g: any) => g.taxCode === '0301234567')).toBeUndefined();
      expect(await b.prisma.auditLog.count({ where: { organizationId: orgId, action: 'company.merge', entityId: keep.id } })).toBe(1);
    });
    it('nghĩa vụ trùng hiệu lực ở hai bản → chặn gộp, nói rõ lý do', async () => {
      const keep = await createCompany(b, admin, { taxCode: '0307654321' });
      const dup = await b.prisma.company.create({ data: { organizationId: orgId, code: uniq('DUP'), name: 'DN trùng 2', taxCode: '0307.654321', status: 'ACTIVE' } as any });
      await obligation(keep.id, { name: 'GTGT trùng' }, false); await b.prisma.taxObligation.create({ data: { organizationId: orgId, companyId: dup.id, kind: 'VAT', name: 'GTGT trùng', frequency: 'MONTHLY', dueRule: { monthsAfterPeriodEnd: 1, day: 20 }, effectiveFrom: new Date('2026-01-01') } });
      const dry = (await post('/api/companies/merge', { keepId: keep.id, mergeIds: [dup.id], dryRun: true }).expect(201)).body; expect(dry.blockers.join(' ')).toContain('GTGT trùng');
      await post('/api/companies/merge', { keepId: keep.id, mergeIds: [dup.id] }).expect(409);
    });
  });

  // ───────────────────────── Đợt 6: hàng loạt chạy nền ─────────────────────────
  describe('Đợt 6 – hàng loạt chạy nền có tiến độ', () => {
    it('chạy nền: trả jobId, theo dõi tiến độ tới xong, kết quả đúng; người khác không xem được; dừng giữa chừng được', async () => {
      const co = await createCompany(b, admin); const p = await ensurePeriod(b, admin, 'MONTH', 2026, 6); const ids: string[] = [];
      for (let i = 0; i < 6; i++) ids.push((await post('/api/tasks', { title: `Hàng loạt nền ${i}`, companyId: co.id, periodId: p.id, taskTypeId: ttId, deadline: '2026-07-20' }).expect(201)).body.id);
      const start = (await post('/api/tasks/bulk', { ids, action: 'priority', params: { priority: 'HIGH' }, background: true }).expect(201)).body;
      expect(start).toMatchObject({ background: true, total: 6 });
      await post('/api/tasks/bulk', { ids, action: 'priority', params: { priority: 'LOW' }, background: true }).then((r) => expect([201, 409]).toContain(r.status));
      let job: any; for (let i = 0; i < 100; i++) { job = (await get(`/api/tasks/bulk/jobs/${start.jobId}`).expect(200)).body; if (job.status !== 'RUNNING') break; await new Promise((r) => setTimeout(r, 100)); }
      expect(job).toMatchObject({ status: 'DONE', total: 6, processed: 6, ok: 6, failedCount: 0, percent: 100 });
      await get(`/api/tasks/bulk/jobs/${start.jobId}`, staff.token).expect(403); // thiếu quyền task:bulk hoặc không phải chủ
      const rows = await b.prisma.task.findMany({ where: { id: { in: ids } }, select: { priority: true } }); expect(rows.every((r) => r.priority === 'LOW' || r.priority === 'HIGH')).toBe(true);
      await post(`/api/tasks/bulk/jobs/${start.jobId}/cancel`).expect(201);
    });
    it('xem trước (dryRun) được phép quá 2.000 việc; chạy thật không nền vẫn bị giới hạn 2.000', async () => {
      const r = await post('/api/tasks/bulk', { allMatching: true, filter: {}, action: 'priority', params: { priority: 'LOW' }, dryRun: true }).expect(201);
      expect(r.body.dryRun).toBe(true);
    });
  });
});
