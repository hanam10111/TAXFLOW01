import * as ExcelJS from 'exceljs';
import { auth, bootApp, Boot, createCompany, createOrg, createStaff, login, uniq } from './helpers';

async function xlsx(rows: any[][]) { const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet('S'); rows.forEach((r) => ws.addRow(r)); return Buffer.from(await wb.xlsx.writeBuffer()); }
const tax = () => String(Math.floor(1e9 + Math.random() * 9e9));

describe('Import Excel', () => {
  let b: Boot; let orgId: string; let admin: string; let nv: { id: string; token: string; email: string };
  beforeAll(async () => { b = await bootApp(); const o = await createOrg(b); orgId = o.org.id; admin = await login(b, o.adminEmail); nv = await createStaff(b, orgId, admin, 'STAFF'); });
  afterAll(async () => { await b.app.close(); });
  const up = (token: string, entity: string, buf: Buffer, name = 'a.xlsx') => b.http().post('/api/imports').set(auth(token)).field('entity', entity).attach('file', buf, name);

  it('companies: upload → auto-mapping → validate → confirm; lỗi/trùng được báo rõ, không import hai lần', async () => {
    const existing = await createCompany(b, admin); const t1 = tax(); const t2 = tax();
    const buf = await xlsx([
      ['Tên doanh nghiệp *', 'Mã số thuế *', 'Ngành nghề', 'Email kế toán phụ trách'],
      ['Công ty Alpha', t1, 'Xây dựng', nv.email],
      ['Công ty Beta', t2, '', ''],
      ['Công ty Lỗi', '123', '', ''],
      ['Công ty Trùng DB', existing.taxCode, '', ''],
      ['Công ty Alpha lặp', t1, '', ''],
      ['Công ty NV lạ', tax(), '', 'khongco@test.local'],
    ]);
    const u = (await up(admin, 'companies', buf).expect(201)).body;
    expect(u.totalRows).toBe(6); expect(u.mapping.name).toBe('Tên doanh nghiệp'); expect(u.mapping.taxCode).toBe('Mã số thuế'); expect(u.mapping.primaryEmail).toBeTruthy();
    const v = (await b.http().post(`/api/imports/${u.id}/validate`).set(auth(admin)).expect(201)).body;
    expect(v.valid).toBe(2); expect(v.skipped).toBe(1); expect(v.errorRows).toBe(3);
    expect(v.errors.map((e: any) => e.message).join('|')).toMatch(/10 hoặc 13 chữ số/); expect(v.errors.some((e: any) => e.message.includes('trùng trong file'))).toBe(true);
    expect(await b.prisma.company.count({ where: { organizationId: orgId, taxCode: t1 } })).toBe(0); // validate không ghi
    await b.http().post(`/api/imports/${u.id}/confirm`).set(auth(admin)).expect(400); // còn lỗi, chưa chọn bỏ qua
    const c = (await b.http().post(`/api/imports/${u.id}/confirm?skipErrors=true`).set(auth(admin)).expect(201)).body;
    expect(c.created).toBe(2); expect(c.skipped).toBe(1); expect(c.failed.length).toBe(3);
    const alpha = await b.prisma.company.findFirstOrThrow({ where: { organizationId: orgId, taxCode: t1 }, include: { members: true } });
    expect(alpha.members.some((m) => m.userId === nv.id && m.memberRole === 'PRIMARY')).toBe(true);
    await b.http().post(`/api/imports/${u.id}/confirm`).set(auth(admin)).expect(400); // không import lần 2
    expect(await b.prisma.company.count({ where: { organizationId: orgId, taxCode: t1 } })).toBe(1);
    expect(await b.prisma.auditLog.count({ where: { organizationId: orgId, action: 'import.confirm' } })).toBe(1);
  });

  it('tasks: tạo kỳ + việc từ Excel, đúng deadline & người thực hiện; thiếu cột bắt buộc bị chặn', async () => {
    const c = await createCompany(b, admin);
    const buf = await xlsx([['MST', 'Mã loại công việc', 'Loại kỳ', 'Năm', 'Tháng', 'Deadline', 'Người thực hiện'], [c.taxCode, 'GTGT_THANG', 'MONTH', 2026, 10, '20/11/2026', nv.email], [c.taxCode, 'GTGT_THANG', 'MONTH', 2026, 13, '20/11/2026', ''], [c.taxCode, 'XXX', 'MONTH', 2026, 9, '31/02/2026', '']]);
    const u = (await up(admin, 'tasks', buf).expect(201)).body;
    const v = (await b.http().put(`/api/imports/${u.id}/mapping`).set(auth(admin)).send({ mapping: u.mapping }).expect(200)).body;
    expect(v.valid).toBe(1); expect(v.errorRows).toBe(2);
    const bad = { ...u.mapping }; delete bad.deadline;
    await b.http().put(`/api/imports/${u.id}/mapping`).set(auth(admin)).send({ mapping: bad }).expect(400);
    await b.http().put(`/api/imports/${u.id}/mapping`).set(auth(admin)).send({ mapping: { ...u.mapping, deadline: 'Cột không có' } }).expect(400);
    await b.http().put(`/api/imports/${u.id}/mapping`).set(auth(admin)).send({ mapping: u.mapping }).expect(200);
    const r = (await b.http().post(`/api/imports/${u.id}/confirm?skipErrors=true`).set(auth(admin)).expect(201)).body;
    expect(r.created).toBe(1);
    const t = await b.prisma.task.findFirstOrThrow({ where: { organizationId: orgId, companyId: c.id }, include: { period: true } });
    expect(t.assigneeId).toBe(nv.id); expect(t.deadline.toISOString().slice(0, 10)).toBe('2026-11-20'); expect(t.period.label).toContain('10/2026');
  });

  it('bảo mật: sai định dạng, file giả, thiếu quyền, tenant khác, công thức độc hại', async () => {
    await up(admin, 'companies', Buffer.from('MZ\x90\x00not excel'), 'evil.xlsx').expect(400);
    await up(admin, 'companies', Buffer.from('a,b'), 'x.exe').expect(400);
    await up(admin, 'bogus', await xlsx([['a'], ['b']])).expect(400);
    await up(nv.token, 'companies', await xlsx([['Tên', 'MST'], ['A', tax()]])).expect(403);
    const u = (await up(admin, 'companies', await xlsx([['Tên doanh nghiệp', 'Mã số thuế'], ['=HYPERLINK("http://x")', tax()]])).expect(201)).body;
    const v = (await b.http().post(`/api/imports/${u.id}/validate`).set(auth(admin)).expect(201)).body; expect(v.valid).toBe(1);
    const o2 = await createOrg(b); const a2 = await login(b, o2.adminEmail);
    await b.http().get(`/api/imports/${u.id}`).set(auth(a2)).expect(404);
    await b.http().post(`/api/imports/${u.id}/confirm`).set(auth(a2)).expect(404);
    const tpl = await b.http().get('/api/imports/template/companies').set(auth(admin)).expect(200);
    expect(tpl.headers['content-type']).toContain('spreadsheetml');
    void uniq;
  });

  it('csv và deadlines', async () => {
    const csv = Buffer.from(`Tiêu đề,Ngày đến hạn,Loại,Căn cứ pháp lý\nNộp BCTC,31/03/2027,STATUTORY,Điều 44 Luật QLT 38/2019\nSai ngày,99/99/2027,CUSTOM,\n`);
    const u = (await up(admin, 'deadlines', csv, 'd.csv').expect(201)).body;
    expect(u.mapping.title).toBeTruthy(); expect(u.mapping.dueDate).toBeTruthy();
    const v = (await b.http().post(`/api/imports/${u.id}/validate`).set(auth(admin)).expect(201)).body; expect(v.valid).toBe(1); expect(v.errorRows).toBe(1);
    expect((await b.http().post(`/api/imports/${u.id}/confirm?skipErrors=true`).set(auth(admin)).expect(201)).body.created).toBe(1);
    expect(await b.prisma.deadline.count({ where: { organizationId: orgId, title: 'Nộp BCTC' } })).toBe(1);
  });
});
