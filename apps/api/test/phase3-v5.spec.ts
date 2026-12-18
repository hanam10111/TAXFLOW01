/**
 * V5 Phase 3 – Quản lý công việc lõi: chi nhánh doanh nghiệp, vai trò mẫu V5, bản sao hồ sơ trước khi xóa, căn cứ pháp lý cho mốc hạn.
 */
import AdmZip = require('adm-zip');
import { createHash } from 'crypto';
import { Boot, auth, bootApp, createCompany, createOrg, createStaff, ensurePeriod, login, taskType, uniq } from './helpers';

const pdf = (s = 'x') => Buffer.from(`%PDF-1.4\n${s}\n%%EOF`);
const bin = (res: any, cb: (e: Error | null, b: Buffer) => void) => { const d: Buffer[] = []; res.on('data', (c: Buffer) => d.push(c)); res.on('end', () => cb(null, Buffer.concat(d))); };
const day = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);

describe('V5 Phase 3 – chi nhánh, vai trò mẫu, bản sao hồ sơ, nguồn pháp lý của hạn', () => {
  let b: Boot; let orgId: string; let admin: string; let other: string;
  beforeAll(async () => {
    b = await bootApp();
    const A = await createOrg(b); orgId = A.org.id; admin = await login(b, A.adminEmail);
    const B = await createOrg(b); other = await login(b, B.adminEmail);
  });
  afterAll(async () => { await b.app.close(); });
  const post = (p: string, body: any, t = admin) => b.http().post(`/api${p}`).set(auth(t)).send(body);
  const put = (p: string, body: any, t = admin) => b.http().put(`/api${p}`).set(auth(t)).send(body);
  const get = (p: string, t = admin) => b.http().get(`/api${p}`).set(auth(t));

  describe('chi nhánh', () => {
    it('tạo (mã tự sinh), kiểm tra MST đơn vị phụ thuộc, trùng, sửa, đóng/mở lại, xóa mềm, nhật ký', async () => {
      const co = await createCompany(b, admin, { taxCode: '0312345678' });
      const b1 = (await post(`/companies/${co.id}/branches`, { name: 'Chi nhánh Hà Nội', taxCode: '0312345678-001', province: 'Hà Nội', kind: 'BRANCH' }).expect(201)).body;
      expect(b1.code).toBe('CN001'); expect(b1.taxCode).toBe('0312345678-001'); expect(b1.status).toBe('ACTIVE');
      const b2 = (await post(`/companies/${co.id}/branches`, { name: 'Kho Bình Dương', kind: 'WAREHOUSE', taxCode: '0312345678002' }).expect(201)).body;
      expect(b2.code).toBe('CN002'); expect(b2.taxCode).toBe('0312345678-002'); // chuẩn hóa dấu gạch
      await post(`/companies/${co.id}/branches`, { name: 'MST sai tiền tố', taxCode: '0999999999-001' }).expect(400);
      await post(`/companies/${co.id}/branches`, { name: 'MST sai độ dài', taxCode: '0312345678-01' }).expect(400);
      await post(`/companies/${co.id}/branches`, { name: 'Trùng MST', taxCode: '0312345678-001' }).expect(409);
      await post(`/companies/${co.id}/branches`, { name: 'Trùng mã', code: 'cn001' }).expect(409);
      await post(`/companies/${co.id}/branches`, { name: 'Loại sai', kind: 'XYZ' }).expect(400);
      await post(`/companies/${co.id}/branches`, { name: 'Email sai', email: 'khong-hop-le' }).expect(400);
      await post(`/companies/${co.id}/branches`, { name: 'Ngày đảo', status: 'CLOSED', openedAt: '2026-05-01', closedAt: '2026-04-01' }).expect(400);

      const upd = (await put(`/companies/${co.id}/branches/${b1.id}`, { name: 'CN Hà Nội (đổi tên)', taxCode: '0312345678-001', managerName: 'Nguyễn Văn A' }).expect(200)).body;
      expect(upd.name).toContain('đổi tên'); expect(upd.managerName).toBe('Nguyễn Văn A');
      const closed = (await put(`/companies/${co.id}/branches/${b1.id}`, { name: upd.name, status: 'CLOSED' }).expect(200)).body;
      expect(closed.status).toBe('CLOSED'); expect(closed.closedAt).toBeTruthy(); // tự điền ngày đóng
      const reopened = (await put(`/companies/${co.id}/branches/${b1.id}`, { name: upd.name, status: 'ACTIVE' }).expect(200)).body;
      expect(reopened.status).toBe('ACTIVE'); expect(reopened.closedAt).toBeNull();

      expect((await get(`/companies/${co.id}/branches`).expect(200)).body).toHaveLength(2);
      await b.http().delete(`/api/companies/${co.id}/branches/${b2.id}`).set(auth(admin)).expect(200);
      expect((await get(`/companies/${co.id}/branches`).expect(200)).body.map((x: any) => x.code)).toEqual(['CN001']);
      expect(await b.prisma.companyBranch.count({ where: { id: b2.id, deletedAt: { not: null } } })).toBe(1); // xóa mềm
      // MST của chi nhánh đã xóa dùng lại được
      await post(`/companies/${co.id}/branches`, { name: 'Dùng lại MST', taxCode: '0312345678-002' }).expect(201);
      const acts = (await b.prisma.auditLog.findMany({ where: { organizationId: orgId, companyId: co.id, action: { startsWith: 'company.branch_' } } })).map((a) => a.action);
      expect(acts).toEqual(expect.arrayContaining(['company.branch_add', 'company.branch_update', 'company.branch_close', 'company.branch_reopen', 'company.branch_remove']));
    });

    it('phân quyền, cách ly tổ chức, doanh nghiệp bị khóa, gộp doanh nghiệp chuyển cả chi nhánh', async () => {
      const co = await createCompany(b, admin, { taxCode: '0108888888' });
      const br = (await post(`/companies/${co.id}/branches`, { name: 'Chi nhánh X' }).expect(201)).body;
      const staff = await createStaff(b, orgId, admin, 'STAFF');
      await post(`/companies/${co.id}/branches`, { name: 'Không quyền' }, staff.token).expect(403);
      await get(`/companies/${co.id}/branches`, other).expect(404);
      await post(`/companies/${co.id}/branches`, { name: 'Tổ chức khác' }, other).expect(404);
      await put(`/companies/${co.id}/branches/${br.id}`, { name: 'x y z' }, other).expect(404);
      await b.http().delete(`/api/companies/${co.id}/branches/${br.id}`).set(auth(other)).expect(404);
      await post(`/companies/${co.id}/lock`, {}).expect(201);
      await post(`/companies/${co.id}/branches`, { name: 'Đang khóa' }).expect(403);
      await post(`/companies/${co.id}/unlock`, {}).expect(201);
      // gộp: bản trùng MST chuyển chi nhánh sang bản giữ lại, mã trùng được đánh lại
      const dupTax = '0107777777';
      const keep = await createCompany(b, admin, { taxCode: dupTax }); const dup = await b.prisma.company.create({ data: { organizationId: orgId, code: uniq('DUP'), name: 'Bản trùng', taxCode: '010-7777777' } });
      await post(`/companies/${keep.id}/branches`, { name: 'CN giữ lại' }).expect(201);
      await b.prisma.companyBranch.create({ data: { organizationId: orgId, companyId: dup.id, code: 'CN001', name: 'CN của bản trùng' } });
      await post('/companies/merge', { keepId: keep.id, mergeIds: [dup.id] }).expect(201);
      const after = (await get(`/companies/${keep.id}/branches`).expect(200)).body;
      expect(after.map((x: any) => x.code).sort()).toEqual(['CN001', 'CN001-2']);
    });
  });

  describe('vai trò mẫu V5', () => {
    it('tổ chức mới có đủ vai trò mẫu; tổ chức cũ cài thêm được, chạy lại không tạo trùng, không đụng vai trò hiện có', async () => {
      const keys = (await get('/roles').expect(200)).body.map((r: any) => r.key);
      expect(keys).toEqual(expect.arrayContaining(['SUPER_ADMIN', 'ADMIN', 'CHIEF_ACCOUNTANT', 'MANAGER', 'REVIEWER', 'ACCOUNTANT', 'DATA_ENTRY', 'INTERNAL_AUDITOR', 'REPORT_VIEWER', 'STAFF']));
      // mô phỏng tổ chức tạo trước V5: gỡ 4 vai trò mẫu mới + sửa quyền của STAFF để chứng minh không bị ghi đè
      const O = await createOrg(b); const tok = await login(b, O.adminEmail);
      const newKeys = ['ACCOUNTANT', 'DATA_ENTRY', 'INTERNAL_AUDITOR', 'REPORT_VIEWER'];
      const roles = await b.prisma.role.findMany({ where: { organizationId: O.org.id, key: { in: newKeys } } });
      await b.prisma.rolePermission.deleteMany({ where: { roleId: { in: roles.map((r) => r.id) } } }); await b.prisma.role.deleteMany({ where: { id: { in: roles.map((r) => r.id) } } });
      const staffRole = await b.prisma.role.findFirstOrThrow({ where: { organizationId: O.org.id, key: 'STAFF' } });
      const staffPerms = await b.prisma.rolePermission.count({ where: { roleId: staffRole.id } });
      const r1 = (await post('/roles/install-templates', {}, tok).expect(201)).body;
      expect(r1.created.sort()).toEqual(newKeys.sort());
      const r2 = (await post('/roles/install-templates', {}, tok).expect(201)).body;
      expect(r2.created).toEqual([]); expect(r2.alreadyHad).toEqual(expect.arrayContaining(newKeys));
      expect(await b.prisma.rolePermission.count({ where: { roleId: staffRole.id } })).toBe(staffPerms);
      expect(await b.prisma.role.count({ where: { organizationId: O.org.id, key: { in: newKeys } } })).toBe(4);
      const staff = await createStaff(b, O.org.id, tok, 'STAFF');
      await post('/roles/install-templates', {}, staff.token).expect(403); // cần quyền role:manage
    });

    it('quyền thực tế của từng vai trò mẫu đúng như mô tả', async () => {
      const co = await createCompany(b, admin);
      const per = await ensurePeriod(b, admin, 'MONTH', 2026, 11); const tt = await taskType(b, orgId);
      const entry = await createStaff(b, orgId, admin, 'DATA_ENTRY'); const viewer = await createStaff(b, orgId, admin, 'REPORT_VIEWER');
      const audit = await createStaff(b, orgId, admin, 'INTERNAL_AUDITOR'); const acc = await createStaff(b, orgId, admin, 'ACCOUNTANT');
      await post('/companies', { name: 'Không được', taxCode: '0300000001' }, entry.token).expect(403);
      await post('/companies', { name: 'Không được', taxCode: '0300000002' }, viewer.token).expect(403);
      await post('/companies', { name: 'Không được', taxCode: '0300000003' }, audit.token).expect(403);
      // người chỉ xem báo cáo: xem được báo cáo/dashboard, không xuất, không thấy việc
      await get('/dashboard/summary', viewer.token).expect(200); await get('/reports/management', viewer.token).expect(200);
      await get('/companies', viewer.token).expect(200);
      await get('/audit-logs', viewer.token).expect(403); await get('/tasks', viewer.token).expect(403);
      // kiểm soát nội bộ: xem nhật ký + mọi việc, không sửa
      await get('/audit-logs', audit.token).expect(200); await get('/tasks', audit.token).expect(200);
      const t = (await post('/tasks', { title: 'Việc thử vai trò', companyId: co.id, periodId: per.id, taskTypeId: tt.id, deadline: day(20), assigneeId: entry.id }).expect(201)).body;
      await put(`/tasks/${t.id}`, { title: 'Sửa trái phép' }, audit.token).expect(403);
      await post('/tasks', { title: 'Không được tạo', companyId: co.id, periodId: per.id, taskTypeId: tt.id, deadline: day(20) }, audit.token).expect(403);
      // nhập liệu: tải lên được, không tải xuống, không dùng công cụ
      await get('/tools/config', entry.token).expect(403);
      // kế toán viên: tạo được việc trong phạm vi được giao
      await b.prisma.companyMember.create({ data: { organizationId: orgId, companyId: co.id, userId: acc.id, memberRole: 'PRIMARY' } });
      const t2 = await post('/tasks', { title: 'KTV tự tạo', companyId: co.id, periodId: per.id, taskTypeId: tt.id, deadline: day(20) }, acc.token);
      expect(t2.status).toBe(201);
      // nhưng không được giao việc cho người khác (không có task:assign)
      await post('/tasks', { title: 'KTV giao việc', companyId: co.id, periodId: per.id, taskTypeId: tt.id, deadline: day(20), assigneeId: entry.id }, acc.token).expect(403);
    });
  });

  describe('bản sao hồ sơ trước khi xóa', () => {
    it('xem trước hậu quả, tải ZIP đầy đủ (JSON, Excel, file, mã băm khớp), nhật ký, phân quyền, cách ly', async () => {
      const co = await createCompany(b, admin, { taxCode: '0316666666', name: 'Công ty Bản Sao' });
      const per = await ensurePeriod(b, admin, 'MONTH', 2026, 12); const tt = await taskType(b, orgId);
      await post(`/companies/${co.id}/branches`, { name: 'CN trong bản sao', taxCode: '0316666666-001' }).expect(201);
      await post(`/companies/${co.id}/contacts`, { fullName: 'Liên Hệ Một', email: 'lh@test.local' }).expect(201);
      const task = (await post('/tasks', { title: 'Việc có checklist', companyId: co.id, periodId: per.id, taskTypeId: tt.id, deadline: day(10) }).expect(201)).body;
      const up = await b.http().post('/api/documents/upload').set(auth(admin)).field('companyId', co.id).field('periodId', per.id).attach('files', pdf(uniq('noi-dung')), 'chung-tu.pdf').expect(201);
      expect(up.body.results[0].ok).toBe(true);

      const pv = (await get(`/companies/${co.id}/delete-preview`).expect(200)).body;
      expect(pv.openTasks).toBe(1); expect(pv.canDelete).toBe(false); expect(pv.blockers.join(' ')).toMatch(/chưa hoàn thành/);
      expect(pv.counts.branches).toBe(1); expect(pv.counts.documents).toBe(1); expect(pv.counts.contacts).toBe(1); expect(pv.documentBytes).toBeGreaterThan(0);
      await b.http().delete(`/api/companies/${co.id}`).set(auth(admin)).expect(409); // còn việc mở → chưa xóa được (hành vi cũ giữ nguyên)

      const res = await b.http().get(`/api/companies/${co.id}/archive`).set(auth(admin)).buffer(true).parse(bin as any).expect(200);
      expect(res.headers['content-type']).toContain('application/zip'); expect(res.headers['x-archive-files']).toBe('included');
      expect(res.headers['content-disposition']).toContain('ban-sao-0316666666');
      const zip = new AdmZip(res.body as Buffer); const names = zip.getEntries().map((e) => e.entryName);
      expect(names).toEqual(expect.arrayContaining(['ho-so.json', 'cong-viec.xlsx', 'tai-lieu.xlsx', 'README.txt', 'SHA256SUMS.txt']));
      expect(names.some((n) => n.startsWith('tai-lieu/') && n.endsWith('chung-tu.pdf'))).toBe(true);
      const data = JSON.parse(zip.readAsText('ho-so.json'));
      expect(data.company.taxCode).toBe('0316666666'); expect(data.branches[0].taxCode).toBe('0316666666-001'); expect(data.contacts[0].fullName).toBe('Liên Hệ Một');
      expect(data.tasks.map((t: any) => t.title)).toContain('Việc có checklist'); expect(data.documents[0].versions[0].sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(data.counts.documents).toBe(1);
      // SHA256SUMS khớp từng tệp
      for (const line of zip.readAsText('SHA256SUMS.txt').trim().split('\n')) { const [h, ...n] = line.split('  '); expect(createHash('sha256').update(zip.readFile(n.join('  '))!).digest('hex')).toBe(h); }
      expect(await b.prisma.auditLog.count({ where: { organizationId: orgId, companyId: co.id, action: 'company.archive_export' } })).toBe(1);

      const meta = await b.http().get(`/api/companies/${co.id}/archive?files=false`).set(auth(admin)).buffer(true).parse(bin as any).expect(200);
      expect(meta.headers['x-archive-files']).toBe('metadata-only'); expect(new AdmZip(meta.body as Buffer).getEntries().some((e) => e.entryName.startsWith('tai-lieu/'))).toBe(false);

      const staff = await createStaff(b, orgId, admin, 'STAFF');
      await get(`/companies/${co.id}/archive`, staff.token).expect(403);
      await get(`/companies/${co.id}/archive`, other).expect(404); await get(`/companies/${co.id}/delete-preview`, other).expect(404);

      // hoàn tất việc → xóa được; dữ liệu chỉ chuyển vào thùng rác (không xóa vật lý) và vẫn tải bản sao được sau khi khôi phục
      await b.prisma.task.update({ where: { id: task.id }, data: { status: 'CANCELLED' } });
      expect((await get(`/companies/${co.id}/delete-preview`).expect(200)).body.canDelete).toBe(true);
      await b.http().delete(`/api/companies/${co.id}`).set(auth(admin)).expect(200);
      expect(await b.prisma.company.count({ where: { id: co.id, deletedAt: { not: null } } })).toBe(1);
      expect(await b.prisma.companyBranch.count({ where: { companyId: co.id, deletedAt: null } })).toBe(1);
      expect(await b.prisma.document.count({ where: { companyId: co.id, deletedAt: { not: null } } })).toBe(1);
    });
  });

  describe('căn cứ pháp lý của mốc hạn', () => {
    it('mốc luật định bắt buộc có căn cứ; đổi căn cứ thì mất dấu đã xác minh; mốc tùy chỉnh không bắt buộc', async () => {
      const base = { title: 'Hạn nộp thử V5', dueDate: day(30) };
      await post('/deadlines', { ...base, kind: 'STATUTORY' }).expect(400);
      await post('/deadlines', { ...base, kind: 'STATUTORY', legalBasis: '   ' }).expect(400);
      await post('/deadlines', { ...base, kind: 'STATUTORY', legalBasis: 'Điều 44 Luật Quản lý thuế 38/2019/QH14', legalSourceUrl: 'javascript:alert(1)' }).expect(400);
      const ok = (await post('/deadlines', { ...base, kind: 'STATUTORY', legalBasis: 'Điều 44 Luật Quản lý thuế 38/2019/QH14', legalSourceUrl: 'https://thuvienphapluat.vn/van-ban/x' }).expect(201)).body;
      expect(ok.legalBasis).toContain('Điều 44'); expect(ok.sourceVerifiedAt).toBeNull();
      await post('/deadlines', { ...base, title: 'Mốc nội bộ', kind: 'CUSTOM' }).expect(201); // CUSTOM không bắt buộc
      await post('/deadlines', { ...base, title: 'Xác minh không căn cứ', kind: 'CUSTOM', verifySource: true }).expect(400);
      await put(`/deadlines/${ok.id}`, { ...base, kind: 'STATUTORY', verifySource: true }).expect(200);
      const ver = (await get(`/deadlines?year=${base.dueDate.slice(0, 4)}`).expect(200)).body.find((d: any) => d.id === ok.id);
      expect(ver.sourceVerified).toBe(true); expect(ver.legalBasisMissing).toBe(false);
      await put(`/deadlines/${ok.id}`, { ...base, kind: 'STATUTORY', legalBasis: 'Điều 44 sửa đổi' }).expect(200); // đổi căn cứ → phải xác minh lại
      const re = (await get(`/deadlines?year=${base.dueDate.slice(0, 4)}`).expect(200)).body.find((d: any) => d.id === ok.id);
      expect(re.sourceVerified).toBe(false); expect(re.legalBasis).toBe('Điều 44 sửa đổi');
      await put(`/deadlines/${ok.id}`, { ...base, kind: 'STATUTORY', legalBasis: '' }).expect(400); // không được xóa căn cứ của mốc luật định
      // lịch thuế trả căn cứ ra cho người xem
      const cal = (await get(`/calendar?from=${day(0)}&to=${day(60)}&kinds=deadlines`).expect(200)).body.items.find((i: any) => i.id === ok.id);
      expect(cal.legalBasis).toBe('Điều 44 sửa đổi'); expect(cal.legalBasisMissing).toBe(false);
    });

    it('dữ liệu cũ (luật định không căn cứ) được gắn cờ thay vì bị xóa; sửa phải bổ sung căn cứ; nhập Excel cũng phải có căn cứ', async () => {
      const legacy = await b.prisma.deadline.create({ data: { organizationId: orgId, title: 'Mốc cũ chưa có căn cứ', dueDate: new Date(day(40)), kind: 'STATUTORY' } });
      const y = day(40).slice(0, 4);
      const row = (await get(`/deadlines?year=${y}`).expect(200)).body.find((d: any) => d.id === legacy.id);
      expect(row.legalBasisMissing).toBe(true);
      const cal = (await get(`/calendar?from=${day(35)}&to=${day(45)}&kinds=deadlines`).expect(200)).body.items.find((i: any) => i.id === legacy.id);
      expect(cal.legalBasisMissing).toBe(true);
      await put(`/deadlines/${legacy.id}`, { title: 'Mốc cũ chưa có căn cứ', dueDate: day(40), kind: 'STATUTORY' }).expect(400);
      await put(`/deadlines/${legacy.id}`, { title: 'Mốc cũ chưa có căn cứ', dueDate: day(40), kind: 'STATUTORY', legalBasis: 'Thông tư 80/2021/TT-BTC' }).expect(200);
      // Excel: dòng STATUTORY thiếu căn cứ bị báo lỗi, dòng đủ căn cứ vào được
      const csv = Buffer.from(`Tiêu đề,Ngày đến hạn,Loại,Căn cứ pháp lý\nThiếu căn cứ,31/03/2027,STATUTORY,\nĐủ căn cứ,31/03/2027,STATUTORY,Điều 44 Luật QLT\nNội bộ,31/03/2027,CUSTOM,\n`);
      const j = (await b.http().post('/api/imports').set(auth(admin)).field('entity', 'deadlines').attach('file', csv, 'han.csv').expect(201)).body;
      const v = (await b.http().post(`/api/imports/${j.id}/validate`).set(auth(admin)).expect(201)).body;
      expect(v.valid).toBe(2); expect(v.errors.some((e: any) => /căn cứ pháp lý/i.test(e.message))).toBe(true);
    });
  });
});
