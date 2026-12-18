import * as ExcelJS from 'exceljs';
import { addDays, todayIn } from '@taxflow/shared';
import { auth, bootApp, Boot, createCompany, createOrg, createStaff, ensurePeriod, login, PASSWORD, taskType, uniq } from './helpers';

async function xlsx(rows: any[][]) { const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('S'); rows.forEach((r) => ws.addRow(r)); return Buffer.from(await wb.xlsx.writeBuffer()); }
async function readXlsx(buf: Buffer) { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf as any); const ws = wb.worksheets[0]; const out: any[][] = []; ws.eachRow((r) => out.push((r.values as any[]).slice(1))); return out; }
const bin = (r: any) => new Promise<Buffer>((res) => { const c: Buffer[] = []; r.on('data', (d: Buffer) => c.push(d)); r.on('end', () => res(Buffer.concat(c))); });
const tax = () => String(Math.floor(1e9 + Math.random() * 9e9));

describe('Đợt 4 – Doanh nghiệp: workspace, import/export, thao tác hàng loạt', () => {
  let b: Boot; let orgId: string; let admin: string; let nv: { id: string; token: string; email: string };
  const today = todayIn('Asia/Ho_Chi_Minh');
  beforeAll(async () => { b = await bootApp(); const o = await createOrg(b); orgId = o.org.id; admin = await login(b, o.adminEmail); nv = await createStaff(b, orgId, admin, 'STAFF'); });
  afterAll(async () => { await b.app.close(); });
  const get = (url: string, t = admin) => b.http().get(url).set(auth(t));
  const mkTask = async (companyId: string, over: any = {}) => {
    const tt = await taskType(b, orgId); const per = await ensurePeriod(b, admin, 'MONTH', 2026, 10);
    return b.http().post('/api/tasks').set(auth(admin)).send({ title: 'Việc thử', companyId, periodId: per.id, taskTypeId: tt.id, deadline: addDays(today, 20), ...over }).expect(201).then((r) => r.body);
  };

  describe('MST & khóa', () => {
    it('không tạo/đổi sang MST đã có; doanh nghiệp đã xóa thì MST được dùng lại', async () => {
      const a = await createCompany(b, admin); const c = await createCompany(b, admin);
      const r = await b.http().post('/api/companies').set(auth(admin)).send({ name: 'Trùng MST', taxCode: a.taxCode }).expect(409); expect(r.body.message).toContain(a.taxCode);
      await b.http().put(`/api/companies/${c.id}`).set(auth(admin)).send({ name: c.name, taxCode: a.taxCode }).expect(409);
      await b.http().put(`/api/companies/${a.id}`).set(auth(admin)).send({ name: 'Đổi tên', taxCode: a.taxCode }).expect(200); // lưu lại chính mình không bị chặn
      await b.http().post(`/api/companies/${a.id}/duplicate`).set(auth(admin)).send({ name: 'Bản sao', taxCode: a.taxCode }).expect(409);
      await b.http().delete(`/api/companies/${a.id}`).set(auth(admin)).expect(200);
      await b.http().post('/api/companies').set(auth(admin)).send({ name: 'Dùng lại MST', taxCode: a.taxCode }).expect(201);
    });
    it('báo cáo MST trùng (dữ liệu cũ) phát hiện nhóm trùng', async () => {
      // CSDL chỉ chặn trùng đúng từng ký tự; "0312345678001" và "0312345678-001" là cùng một MST → báo cáo phải gom lại
      const t = tax() + '001'; const a = await createCompany(b, admin, { taxCode: t });
      await b.prisma.company.create({ data: { organizationId: orgId, code: uniq('OLD'), name: 'Bản trùng cũ', taxCode: t.slice(0, 10) + '-001' } });
      await b.http().post('/api/companies').set(auth(admin)).send({ name: 'Biến thể có gạch', taxCode: t.slice(0, 10) + '-001' }).expect(409); // API chặn cả biến thể
      const d = (await get('/api/companies/duplicates').expect(200)).body;
      const g = d.groups.find((x: any) => x.taxCode === t); expect(g.companies.length).toBe(2); expect(g.companies.some((x: any) => x.id === a.id)).toBe(true);
      expect((await get('/api/companies/duplicates', nv.token).expect(200)).body.groups.find((x: any) => x.taxCode === t)).toBeUndefined(); // NV chưa được giao: không thấy
    });
    it('doanh nghiệp bị khóa: API chặn sửa/đổi nhân sự/tag/xóa/liên hệ; mở khóa thì làm được', async () => {
      const c = await createCompany(b, admin);
      await b.http().post(`/api/companies/${c.id}/lock`).set(auth(admin)).expect(201);
      await b.http().put(`/api/companies/${c.id}`).set(auth(admin)).send({ name: 'Xy', taxCode: c.taxCode }).expect(403);
      await b.http().put(`/api/companies/${c.id}/members`).set(auth(admin)).send({ members: [{ userId: nv.id, memberRole: 'PRIMARY' }] }).expect(403);
      await b.http().put(`/api/companies/${c.id}/tags`).set(auth(admin)).send({ tagIds: [] }).expect(403);
      await b.http().post(`/api/companies/${c.id}/contacts`).set(auth(admin)).send({ fullName: 'Nguyễn Văn A' }).expect(403);
      await b.http().delete(`/api/companies/${c.id}`).set(auth(admin)).expect(403);
      await b.http().post(`/api/companies/${c.id}/unlock`).set(auth(admin)).expect(201);
      await b.http().put(`/api/companies/${c.id}`).set(auth(admin)).send({ name: 'Đã mở khóa', taxCode: c.taxCode }).expect(200);
    });
  });

  describe('Tab: người liên hệ / lịch sử / kỳ thuế / hạn nộp', () => {
    let c: any;
    beforeAll(async () => { c = await createCompany(b, admin, { members: [{ userId: nv.id, memberRole: 'PRIMARY' }] }); });
    it('người liên hệ: thêm/sửa/xóa mềm, chỉ một người chính, kiểm tra email/SĐT, có nhật ký', async () => {
      await b.http().post(`/api/companies/${c.id}/contacts`).set(auth(admin)).send({ fullName: 'A', email: 'x' }).expect(400);
      await b.http().post(`/api/companies/${c.id}/contacts`).set(auth(admin)).send({ fullName: 'Nguyễn Văn An', email: 'an@khach.vn', phone: 'abc' }).expect(400);
      const a1 = (await b.http().post(`/api/companies/${c.id}/contacts`).set(auth(admin)).send({ fullName: 'Nguyễn Văn An', position: 'Kế toán trưởng', email: 'AN@khach.vn', phone: '0901 234 567', isPrimary: true }).expect(201)).body;
      expect(a1.email).toBe('an@khach.vn');
      const a2 = (await b.http().post(`/api/companies/${c.id}/contacts`).set(auth(admin)).send({ fullName: 'Trần Thị Bình', isPrimary: true }).expect(201)).body;
      let list = (await get(`/api/companies/${c.id}/contacts`).expect(200)).body;
      expect(list.map((x: any) => x.fullName)).toEqual(['Trần Thị Bình', 'Nguyễn Văn An']); expect(list.filter((x: any) => x.isPrimary).length).toBe(1);
      await b.http().put(`/api/companies/${c.id}/contacts/${a1.id}`).set(auth(admin)).send({ fullName: 'Nguyễn Văn An', position: 'Giám đốc', isPrimary: true }).expect(200);
      list = (await get(`/api/companies/${c.id}/contacts`).expect(200)).body; expect(list[0].id).toBe(a1.id); expect(list[0].position).toBe('Giám đốc');
      await b.http().delete(`/api/companies/${c.id}/contacts/${a2.id}`).set(auth(admin)).expect(200);
      expect((await get(`/api/companies/${c.id}/contacts`).expect(200)).body.length).toBe(1);
      expect(await b.prisma.companyContact.count({ where: { id: a2.id, deletedAt: { not: null } } })).toBe(1); // xóa mềm, không mất dữ liệu
      await b.http().delete(`/api/companies/${c.id}/contacts/${a2.id}`).set(auth(admin)).expect(404);
      const act = (await get(`/api/companies/${c.id}/activity`).expect(200)).body; expect(act.items.some((x: any) => x.action === 'company.contact_add')).toBe(true);
    });
    it('phân quyền: NV không thuộc doanh nghiệp bị 404; NV không có quyền sửa không thêm được liên hệ; chéo tổ chức 404', async () => {
      const other = await createCompany(b, admin);
      for (const p of ['contacts', 'activity', 'periods', 'deadlines']) await get(`/api/companies/${other.id}/${p}`, nv.token).expect(404);
      await b.http().post(`/api/companies/${other.id}/contacts`).set(auth(nv.token)).send({ fullName: 'Hacker' }).expect(403); // thiếu quyền sửa DN
      const o2 = await createOrg(b); const t2 = await login(b, o2.adminEmail);
      for (const p of ['contacts', 'activity', 'periods', 'deadlines']) await get(`/api/companies/${c.id}/${p}`, t2).expect(404);
      await b.http().put(`/api/companies/${c.id}/contacts/${(await b.prisma.companyContact.findFirstOrThrow({ where: { companyId: c.id } })).id}`).set(auth(t2)).send({ fullName: 'Chéo tổ chức' }).expect(404);
    });
    it('kỳ thuế & hạn nộp phản ánh đúng việc của doanh nghiệp và mốc deadline đã khai', async () => {
      const t = await mkTask(c.id, { deadline: addDays(today, 5) });
      await b.http().post('/api/deadlines').set(auth(admin)).send({ title: 'Mốc riêng', dueDate: addDays(today, 3), kind: 'CUSTOM', companyId: c.id }).expect(201);
      const per = (await get(`/api/companies/${c.id}/periods`).expect(200)).body;
      expect(per.length).toBe(1); expect(per[0].total).toBe(1); expect(per[0].tasks[0].id).toBe(t.id); expect(per[0].nextDeadline).toBe(addDays(today, 5));
      const dl = (await get(`/api/companies/${c.id}/deadlines`).expect(200)).body;
      expect(dl.items.map((x: any) => x.title.includes('Mốc riêng') ? 'M' : 'T')).toEqual(['M', 'T']); // sắp theo ngày
      expect(dl.items.every((x: any) => !x.overdue)).toBe(true);
    });
  });

  describe('Thao tác hàng loạt', () => {
    it('xem trước (dryRun) không ghi; chọn tất cả theo bộ lọc; bỏ qua doanh nghiệp khóa và báo rõ', async () => {
      const grp = uniq('Nhóm'); const cs = [] as any[];
      for (let i = 0; i < 4; i++) cs.push(await createCompany(b, admin, { groupName: grp }));
      await b.http().post(`/api/companies/${cs[3].id}/lock`).set(auth(admin)).expect(201);
      const dry = (await b.http().post('/api/companies/bulk').set(auth(admin)).send({ allMatching: true, filter: { groupName: grp }, action: 'status', params: { status: 'SUSPENDED' }, dryRun: true }).expect(201)).body;
      expect(dry).toMatchObject({ dryRun: true, matched: 4, affected: 3, skippedCount: 1 }); expect(dry.skipped[0].reason).toBe('Đang khóa');
      expect(await b.prisma.company.count({ where: { organizationId: orgId, groupName: grp, status: 'SUSPENDED' } })).toBe(0);
      const real = (await b.http().post('/api/companies/bulk').set(auth(admin)).send({ allMatching: true, filter: { groupName: grp }, action: 'status', params: { status: 'SUSPENDED' } }).expect(201)).body;
      expect(real.affected).toBe(3);
      expect(await b.prisma.company.count({ where: { organizationId: orgId, groupName: grp, status: 'SUSPENDED' } })).toBe(3);
      expect((await b.prisma.company.findUniqueOrThrow({ where: { id: cs[3].id } })).status).toBe('ACTIVE'); // DN khóa không bị đụng
      const ul = (await b.http().post('/api/companies/bulk').set(auth(admin)).send({ ids: [cs[3].id], action: 'unlock' }).expect(201)).body; expect(ul.affected).toBe(1);
      expect(await b.prisma.auditLog.count({ where: { organizationId: orgId, companyId: cs[0].id, action: 'company.bulk_status' } })).toBe(1); // thấy trong lịch sử của từng DN
    });
    it('bộ lọc rỗng + allMatching chỉ trong phạm vi quyền; không chọn gì → 400; tham số sai → 400', async () => {
      await b.http().post('/api/companies/bulk').set(auth(admin)).send({ action: 'lock' }).expect(400);
      await b.http().post('/api/companies/bulk').set(auth(admin)).send({ allMatching: true, filter: { groupName: uniq('khongco') }, action: 'lock' }).expect(400);
      await b.http().post('/api/companies/bulk').set(auth(admin)).send({ ids: [(await createCompany(b, admin)).id], action: 'status', params: { status: 'XYZ' } }).expect(400);
      await b.http().post('/api/companies/bulk').set(auth(admin)).send({ ids: [(await createCompany(b, admin)).id], action: 'tag', params: { tagIds: [] } }).expect(400);
    });
    it('người dùng phạm vi ASSIGNED có quyền sửa chỉ tác động doanh nghiệp được giao; STAFF không có quyền sửa bị chặn hẳn', async () => {
      const role = (await b.http().post('/api/roles').set(auth(admin)).send({ key: uniq('SUA').toUpperCase(), name: 'Sửa DN được giao', dataScope: 'ASSIGNED', permissionKeys: ['company:view', 'company:update', 'company:export'] }).expect(201)).body;
      const email = `${uniq('sua')}@test.local`;
      const emp = (await b.http().post('/api/employees').set(auth(admin)).send({ email, fullName: 'NV sửa DN', roleId: role.id, password: PASSWORD }).expect(201)).body;
      const tk = await login(b, email);
      const grp = uniq('G'); const mine = await createCompany(b, admin, { groupName: grp, members: [{ userId: emp.id, memberRole: 'PRIMARY' }] }); const not = await createCompany(b, admin, { groupName: grp });
      const r = (await b.http().post('/api/companies/bulk').set(auth(tk)).send({ allMatching: true, filter: { groupName: grp }, action: 'group', params: { groupName: 'Mới' } }).expect(201)).body;
      expect(r.matched).toBe(1); expect(r.affected).toBe(1);
      expect((await b.prisma.company.findUniqueOrThrow({ where: { id: mine.id } })).groupName).toBe('Mới'); expect((await b.prisma.company.findUniqueOrThrow({ where: { id: not.id } })).groupName).toBe(grp);
      await b.http().post('/api/companies/bulk').set(auth(tk)).send({ ids: [not.id], action: 'group', params: { groupName: 'Lén' } }).expect(201).then((x) => expect(x.body).toMatchObject({ matched: 0, affected: 0 })); // id ngoài phạm vi: không khớp gì, không ghi gì
      expect((await b.prisma.company.findUniqueOrThrow({ where: { id: not.id } })).groupName).toBe(grp);
      const csv = await b.http().get(`/api/companies/export?format=csv&ids=${not.id},${mine.id}`).set(auth(tk)).expect(200); expect(csv.text.trim().split(/\r?\n/).length).toBe(2); expect(csv.text).not.toContain(not.taxCode);
      await b.http().post('/api/companies/bulk').set(auth(nv.token)).send({ ids: [mine.id], action: 'group', params: { groupName: 'x' } }).expect(403);
    });
    it('chuyển vào thùng rác: DN còn việc mở được báo lỗi từng dòng (không nuốt lặng), DN sạch được xử lý', async () => {
      const busy = await createCompany(b, admin); const clean = await createCompany(b, admin); await mkTask(busy.id);
      const dry = (await b.http().post('/api/companies/bulk').set(auth(admin)).send({ ids: [busy.id, clean.id], action: 'archive', dryRun: true }).expect(201)).body;
      expect(dry.affected).toBe(1); expect(dry.failedCount).toBe(1); expect(dry.failed[0].reason).toMatch(/1 công việc/);
      const r = (await b.http().post('/api/companies/bulk').set(auth(admin)).send({ ids: [busy.id, clean.id], action: 'archive' }).expect(201)).body;
      expect(r.affected).toBe(1); expect(r.failedCount).toBe(1);
      expect((await b.prisma.company.findUniqueOrThrow({ where: { id: busy.id } })).deletedAt).toBeNull(); expect((await b.prisma.company.findUniqueOrThrow({ where: { id: clean.id } })).deletedAt).not.toBeNull();
    });
    it('gắn/gỡ tag, đổi gói dịch vụ, giao người', async () => {
      const tag = (await b.http().post('/api/tags').set(auth(admin)).send({ name: uniq('VIP') }).expect(201)).body; const a = await createCompany(b, admin); const c2 = await createCompany(b, admin);
      await b.http().post('/api/companies/bulk').set(auth(admin)).send({ ids: [a.id, c2.id], action: 'tag', params: { tagIds: [tag.id] } }).expect(201);
      expect(await b.prisma.companyTag.count({ where: { tagId: tag.id } })).toBe(2);
      await b.http().post('/api/companies/bulk').set(auth(admin)).send({ ids: [a.id], action: 'untag', params: { tagIds: [tag.id] } }).expect(201); expect(await b.prisma.companyTag.count({ where: { tagId: tag.id } })).toBe(1);
      await b.http().post('/api/companies/bulk').set(auth(admin)).send({ ids: [a.id, c2.id], action: 'package', params: { servicePackage: 'Gói A' } }).expect(201);
      expect((await b.prisma.company.findUniqueOrThrow({ where: { id: c2.id } })).servicePackage).toBe('Gói A');
      await b.http().post('/api/companies/bulk').set(auth(admin)).send({ ids: [a.id], action: 'assign', params: { userId: nv.id, memberRole: 'PRIMARY' } }).expect(201);
      expect(await b.prisma.companyMember.count({ where: { companyId: a.id, userId: nv.id } })).toBe(1);
    });
  });

  describe('Export', () => {
    it('xuất đúng các dòng đã chọn và đúng các cột đã chọn; gồm người liên hệ; chống công thức', async () => {
      const a = await createCompany(b, admin, { name: '=HYPERLINK("x")' }); const c2 = await createCompany(b, admin);
      await b.http().post(`/api/companies/${a.id}/contacts`).set(auth(admin)).send({ fullName: 'Lê Văn C', email: 'c@khach.vn', phone: '0911222333', isPrimary: true }).expect(201);
      const r = await b.http().get(`/api/companies/export?format=xlsx&ids=${a.id}&columns=code,name,taxCode,contactName,contactEmail`).set(auth(admin)).buffer().parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); }).expect(200);
      const rows = await readXlsx(r.body);
      expect(rows[0]).toEqual(['Mã DN', 'Tên doanh nghiệp', 'Mã số thuế', 'Người liên hệ', 'Email liên hệ']); expect(rows.length).toBe(2);
      expect(rows[1][1]).toBe(`'=HYPERLINK("x")`); expect(rows[1][3]).toBe('Lê Văn C'); expect(rows[1][2] === a.taxCode || String(rows[1][2]) === a.taxCode).toBe(true);
      expect(c2.id).toBeTruthy();
    });
  });

  describe('Import', () => {
    const up = (buf: Buffer) => b.http().post('/api/imports').set(auth(admin)).field('entity', 'companies').attach('file', buf, 'dn.xlsx');
    it('tạo mới với ngày dịch vụ, tag, người liên hệ; tag lạ/ngày sai/email sai bị báo; tải được file dòng lỗi', async () => {
      const tag = (await b.http().post('/api/tags').set(auth(admin)).send({ name: 'ImportTag' + uniq('') }).expect(201)).body; const t1 = tax(); const t2 = tax();
      const buf = await xlsx([
        ['Tên doanh nghiệp', 'Mã số thuế', 'Bắt đầu dịch vụ', 'Kết thúc dịch vụ', 'Tag', 'Người liên hệ', 'Chức vụ người liên hệ', 'Email người liên hệ', 'SĐT người liên hệ'],
        ['Công ty Một', t1, '01/01/2026', '31/12/2026', tag.name, 'Phạm Văn D', 'Giám đốc', 'd@khach.vn', '0988 111 222'],
        ['Công ty Hai', t2, '31/12/2026', '01/01/2026', 'tag-khong-co', '', '', 'sai-email', ''],
      ]);
      const u = (await up(buf).expect(201)).body; expect(u.mapping.serviceStartDate).toBeTruthy(); expect(u.mapping.tags).toBeTruthy(); expect(u.mapping.contactName).toBeTruthy();
      const v = (await b.http().post(`/api/imports/${u.id}/validate`).set(auth(admin)).expect(201)).body;
      expect(v.valid).toBe(1); expect(v.errorRows).toBe(1); const msg = v.errors[0].message; expect(msg).toMatch(/phải sau ngày bắt đầu/); expect(msg).toMatch(/Không tìm thấy tag/); expect(msg).toMatch(/Email người liên hệ/); expect(msg).toMatch(/thiếu tên người liên hệ/);
      const rep = await b.http().get(`/api/imports/${u.id}/errors`).set(auth(admin)).buffer().parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); }).expect(200);
      const rr = await readXlsx(rep.body); expect(rr[1][0]).toBe(3); expect(String(rr[1][1])).toMatch(/tag/);
      const done = (await b.http().post(`/api/imports/${u.id}/confirm?skipErrors=true`).set(auth(admin)).expect(201)).body; expect(done.created).toBe(1); expect(done.updated).toBe(0);
      const co = await b.prisma.company.findFirstOrThrow({ where: { organizationId: orgId, taxCode: t1 }, include: { tags: true, contacts: true } });
      expect(co.serviceStartDate!.toISOString().slice(0, 10)).toBe('2026-01-01'); expect(co.tags.map((x) => x.tagId)).toEqual([tag.id]); expect(co.contacts[0]).toMatchObject({ fullName: 'Phạm Văn D', position: 'Giám đốc', email: 'd@khach.vn', isPrimary: true });
      await b.http().get(`/api/imports/${u.id}/errors`).set(auth(nv.token)).expect(403);
    });
    it('chế độ cập nhật: chỉ ghi đè ô có giá trị, ô trống KHÔNG xóa dữ liệu cũ, tag chỉ thêm, DN khóa báo lỗi; chế độ mặc định vẫn bỏ qua', async () => {
      const tagA = (await b.http().post('/api/tags').set(auth(admin)).send({ name: 'TA' + uniq('') }).expect(201)).body; const tagB = (await b.http().post('/api/tags').set(auth(admin)).send({ name: 'TB' + uniq('') }).expect(201)).body;
      const c = await createCompany(b, admin, { industry: 'Xây dựng', address: 'Địa chỉ cũ', groupName: 'G1', tagIds: [tagA.id] }); const locked = await createCompany(b, admin);
      await b.http().post(`/api/companies/${locked.id}/lock`).set(auth(admin)).expect(201);
      const mk = () => xlsx([['Tên doanh nghiệp', 'Mã số thuế', 'Ngành nghề', 'Địa chỉ', 'Nhóm', 'Tag', 'Email kế toán phụ trách'], ['Tên mới', c.taxCode, '', 'Địa chỉ mới', '', tagB.name, nv.email], ['Khóa', locked.taxCode, 'Z', '', '', '', '']]);
      const u0 = (await up(await mk()).expect(201)).body; const v0 = (await b.http().post(`/api/imports/${u0.id}/validate`).set(auth(admin)).expect(201)).body; expect(v0.skipped).toBe(2); expect(v0.valid).toBe(0); // mặc định: bỏ qua
      const u = (await up(await mk()).expect(201)).body; const v = (await b.http().post(`/api/imports/${u.id}/validate?mode=update`).set(auth(admin)).expect(201)).body; expect(v.valid).toBe(2); expect(v.updates).toBe(2); expect(v.preview[0].status).toBe('UPDATE');
      const r = (await b.http().post(`/api/imports/${u.id}/confirm?skipErrors=true&mode=update`).set(auth(admin)).expect(201)).body;
      expect(r.updated).toBe(1); expect(r.failed.length).toBe(1); expect(r.failed[0].message).toMatch(/khóa/);
      const after = await get(`/api/companies/${c.id}`).expect(200);
      expect(after.body).toMatchObject({ name: 'Tên mới', industry: 'Xây dựng', address: 'Địa chỉ mới', groupName: 'G1', taxCode: c.taxCode }); // ô trống giữ nguyên
      expect(after.body.tags.map((t: any) => t.id).sort()).toEqual([tagA.id, tagB.id].sort()); expect(after.body.primary.id).toBe(nv.id);
      expect((await b.prisma.company.findUniqueOrThrow({ where: { id: locked.id } })).industry).toBeNull();
    });
  });

  it('sao lưu có bảng người liên hệ', async () => {
    const c = await createCompany(b, admin); await b.http().post(`/api/companies/${c.id}/contacts`).set(auth(admin)).send({ fullName: 'Người sao lưu' }).expect(201);
    const bk = (await b.http().post('/api/backups').set(auth(admin)).send({ scope: 'COMPANY', companyIds: [c.id] }).expect(201)).body;
    const done = (await get(`/api/backups/${bk.id}`).expect(200)).body; expect(done.status).toBe('COMPLETED'); expect(done.stats.company_contacts).toBe(1);
  });
});
void bin;
