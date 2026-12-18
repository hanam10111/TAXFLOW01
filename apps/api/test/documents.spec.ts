import { Boot, auth, bootApp, createCompany, createOrg, createStaff, ensurePeriod, login, taskType, uniq } from './helpers';
import * as fs from 'fs';

let xlsxCache: Buffer | null = null; // dựng 1 lần: AdmZip ghi giờ hiện tại vào zip → hai lần dựng cách nhau qua mốc 2 giây sẽ khác nội dung (test chập chờn)
const xlsxBuf = () => xlsxCache ??= buildXlsx();
const buildXlsx = (): Buffer => { // file xlsx tối thiểu hợp lệ (zip có [Content_Types].xml)
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const AdmZip = require('adm-zip'); const z = new AdmZip();
  z.addFile('[Content_Types].xml', Buffer.from('<Types/>')); z.addFile('xl/sharedStrings.xml', Buffer.from('<sst/>'));
  return z.toBuffer();
};
const pdf = (s = 'x') => Buffer.from(`%PDF-1.4\n${s}\n%%EOF`);

describe('Documents: upload security, classification, versions, required docs', () => {
  let b: Boot; let A: any; let B: any; let chief: any; let staff: any; let co: any; let co2: any;
  beforeAll(async () => {
    b = await bootApp();
    const a = await createOrg(b); const bb = await createOrg(b);
    A = { orgId: a.org.id, admin: await login(b, a.adminEmail) }; B = { orgId: bb.org.id, admin: await login(b, bb.adminEmail) };
    chief = await createStaff(b, A.orgId, A.admin, 'CHIEF_ACCOUNTANT');
    staff = await createStaff(b, A.orgId, A.admin, 'STAFF');
    co = await createCompany(b, A.admin, { name: 'Công ty TNHH Sao Mai', taxCode: '0312345678', members: [{ userId: staff.id, memberRole: 'PRIMARY' }] });
    co2 = await createCompany(b, A.admin, { name: 'Công ty Hoàng Long', taxCode: '0109876543' });
    await ensurePeriod(b, A.admin, 'MONTH', 2026, 8);
  });
  afterAll(async () => { await b.app.close(); });
  const up = (tok: string, files: { name: string; buf: Buffer }[], fields: Record<string, string> = {}) => {
    let r = b.http().post('/api/documents/upload').set(auth(tok));
    for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
    for (const f of files) r = r.attach('files', f.buf, f.name);
    return r;
  };

  it('bảo mật file: chặn file thực thi, đuôi kép, sai magic bytes, macro', async () => {
    const r = await up(chief.token, [
      { name: 'virus.exe', buf: Buffer.from('MZ\x90\x00') }, { name: 'hoadon.pdf.exe', buf: pdf() }, { name: 'fake.pdf', buf: Buffer.from('this is not a pdf') },
      { name: 'script.js', buf: Buffer.from('alert(1)') }, { name: 'disguised.xlsx', buf: Buffer.from('MZ\x90\x00PE') }, { name: 'page.html', buf: Buffer.from('<html>') },
    ], { companyId: co.id }).expect(201);
    expect(r.body.results.every((x: any) => x.ok === false)).toBe(true);
    expect(r.body.summary.failed).toBe(6);
  });
  it('zip chứa file thực thi bị chặn', async () => {
    const AdmZip = require('adm-zip'); const z = new AdmZip(); z.addFile('a/readme.txt', Buffer.from('hi')); z.addFile('b/run.exe', Buffer.from('MZ'));
    const r = await up(chief.token, [{ name: 'data.zip', buf: z.toBuffer() }], { companyId: co.id }).expect(201);
    expect(r.body.results[0].ok).toBe(false);
  });
  it('upload chọn tay đủ thông tin → CONFIRMED (tin cậy 100%), có phiên bản, đúng công ty/kỳ', async () => {
    const cats = await b.prisma.documentCategory.findMany({ where: { organizationId: A.orgId } });
    const cat = cats.find((c) => c.key === 'PURCHASE_LIST')!; const per = await b.prisma.taxPeriod.findFirstOrThrow({ where: { organizationId: A.orgId, label: 'Tháng 08/2026' } });
    const r = await up(chief.token, [{ name: 'Bang_ke_mua_vao.xlsx', buf: xlsxBuf() }], { companyId: co.id, periodId: per.id, categoryId: cat.id }).expect(201);
    const x = r.body.results[0];
    expect(x).toMatchObject({ ok: true, status: 'CONFIRMED', confidence: 1, action: 'CREATED' });
    // tải lại cùng tên, nội dung khác → phiên bản v2 (không ghi đè)
    const z = require('adm-zip'); const zz = new z(); zz.addFile('[Content_Types].xml', Buffer.from('<Types2/>'));
    const r2 = await up(chief.token, [{ name: 'Bang_ke_mua_vao.xlsx', buf: zz.toBuffer() }], { companyId: co.id, periodId: per.id, categoryId: cat.id, changeNote: 'Sửa dòng 12' }).expect(201);
    expect(r2.body.results[0]).toMatchObject({ action: 'NEW_VERSION', documentId: x.documentId });
    const d = await b.http().get(`/api/documents/${x.documentId}`).set(auth(chief.token)).expect(200);
    expect(d.body.versions.map((v: any) => v.version)).toEqual([2, 1]);
    expect(d.body.versions[0].changeNote).toBe('Sửa dòng 12');
    // tải lại bản cũ v1
    const dl = await b.http().get(`/api/documents/${x.documentId}/download?version=1`).set(auth(chief.token)).expect(200);
    expect(dl.headers['content-disposition']).toMatch(/attachment/);
    // trùng nội dung hoàn toàn → bỏ qua
    const r3 = await up(chief.token, [{ name: 'khac-ten.xlsx', buf: xlsxBuf() }], { companyId: co.id, periodId: per.id, categoryId: cat.id }).expect(201);
    expect(r3.body.results[0].action).toBe('SKIPPED_DUPLICATE');
  });
  it('phân loại tự động: tên file chứa MST + tháng/năm + loại → gán đúng công ty/kỳ/loại với confidence cao', async () => {
    const r = await up(chief.token, [{ name: '0312345678_bang ke ban ra_thang 08-2026.xlsx', buf: (() => { const z = new (require('adm-zip'))(); z.addFile('[Content_Types].xml', Buffer.from('<T/>')); z.addFile('x', Buffer.from(uniq())); return z.toBuffer(); })() }]).expect(201);
    const x = r.body.results[0];
    expect(x.status).toBe('CONFIRMED'); expect(x.confidence).toBeGreaterThanOrEqual(0.85);
    const d = await b.http().get(`/api/documents/${x.documentId}`).set(auth(chief.token)).expect(200);
    expect(d.body.company.id).toBe(co.id); expect(d.body.period.label).toBe('Tháng 08/2026'); expect(d.body.category.name).toBe('Bảng kê bán ra');
  });
  it('độ tin cậy thấp → CẦN XÁC NHẬN, KHÔNG tự gán công ty/kỳ', async () => {
    const mk = (n: string) => { const z = new (require('adm-zip'))(); z.addFile('[Content_Types].xml', Buffer.from('<T/>')); z.addFile('x', Buffer.from(n)); return z.toBuffer(); };
    const r = await up(chief.token, [
      { name: 'scan_0001.xlsx', buf: mk('1') },                               // không có thông tin
      { name: 'bang ke mua vao thang 8.xlsx', buf: mk('2') },                 // không có công ty, không ghi năm
      { name: 'Hoang Long hoa don.xlsx', buf: mk('3') },                      // có công ty nhưng không kỳ
    ]).expect(201);
    for (const x of r.body.results) expect(x.status).toBe('NEEDS_CONFIRMATION');
    const d1 = await b.http().get(`/api/documents/${r.body.results[0].documentId}`).set(auth(chief.token)).expect(200);
    expect(d1.body.company).toBeNull(); expect(d1.body.category).toBeNull(); expect(d1.body.period).toBeNull();
    const d2 = await b.http().get(`/api/documents/${r.body.results[1].documentId}`).set(auth(chief.token)).expect(200);
    expect(d2.body.company).toBeNull();                                          // KHÔNG gán sai công ty
    // tài liệu chưa xác nhận không được tính vào hồ sơ đủ
    const pending = await b.http().get('/api/documents?status=NEEDS_CONFIRMATION').set(auth(chief.token)).expect(200);
    expect(pending.body.total).toBeGreaterThanOrEqual(3);
    // xác nhận thủ công
    const cat = await b.prisma.documentCategory.findFirstOrThrow({ where: { organizationId: A.orgId, key: 'INVOICE' } });
    const per = await b.prisma.taxPeriod.findFirstOrThrow({ where: { organizationId: A.orgId, label: 'Tháng 08/2026' } });
    await b.http().post(`/api/documents/${r.body.results[0].documentId}/confirm`).set(auth(chief.token)).send({ companyId: co2.id, categoryId: cat.id, periodId: per.id }).expect(201);
    // thiếu kỳ khi loại bắt buộc có kỳ → 400
    await b.http().post(`/api/documents/${r.body.results[1].documentId}/confirm`).set(auth(chief.token)).send({ companyId: co2.id, categoryId: cat.id }).expect(400);
  });
  it('ràng buộc DB: tài liệu CONFIRMED thiếu công ty / loại cần kỳ mà thiếu kỳ bị từ chối', async () => {
    const cat = await b.prisma.documentCategory.findFirstOrThrow({ where: { organizationId: A.orgId, key: 'INVOICE' } });
    await expect(b.prisma.document.create({ data: { organizationId: A.orgId, name: 'x', status: 'CONFIRMED', uploaderId: chief.id } })).rejects.toThrow();
    await expect(b.prisma.document.create({ data: { organizationId: A.orgId, name: 'x', status: 'CONFIRMED', uploaderId: chief.id, companyId: co.id, categoryId: cat.id } })).rejects.toThrow(/kỳ kê khai/);
  });
  it('phân quyền & cách ly: nhân viên không xem tài liệu công ty khác; org B không truy cập được', async () => {
    const per = await b.prisma.taxPeriod.findFirstOrThrow({ where: { organizationId: A.orgId, label: 'Tháng 08/2026' } });
    const cat = await b.prisma.documentCategory.findFirstOrThrow({ where: { organizationId: A.orgId, key: 'PAYROLL' } });
    const r = await up(chief.token, [{ name: 'luong.pdf', buf: pdf(uniq()) }], { companyId: co2.id, periodId: per.id, categoryId: cat.id }).expect(201);
    const id = r.body.results[0].documentId;
    await b.http().get(`/api/documents/${id}`).set(auth(staff.token)).expect(404);
    await b.http().get(`/api/documents/${id}/download`).set(auth(staff.token)).expect(404);
    await b.http().get(`/api/documents/${id}`).set(auth(B.admin)).expect(404);
    await b.http().get(`/api/documents/${id}/download`).set(auth(B.admin)).expect(404);
    await up(staff.token, [{ name: 'x.pdf', buf: pdf(uniq()) }], { companyId: co2.id }).expect(404);   // không upload vào công ty không có quyền
    const list = await b.http().get('/api/documents?pageSize=500').set(auth(B.admin)).expect(200);
    expect(list.body.items.find((d: any) => d.id === id)).toBeUndefined();
  });
  it('hồ sơ bắt buộc: thiếu → chặn nộp kiểm tra; upload đủ → cho nộp', async () => {
    const per = await b.prisma.taxPeriod.findFirstOrThrow({ where: { organizationId: A.orgId, label: 'Tháng 08/2026' } });
    const reviewer = await createStaff(b, A.orgId, A.admin, 'REVIEWER');
    const company = await createCompany(b, A.admin, { name: 'Công ty Kiểm Thử Hồ Sơ' });
    const type = await taskType(b, A.orgId, 'TNCN_THANG'); // yêu cầu: Bảng lương
    const t = (await b.http().post('/api/tasks').set(auth(chief.token)).send({ companyId: company.id, periodId: per.id, taskTypeId: type.id, deadline: '2026-09-20', assigneeId: staff.id, reviewerId: reviewer.id }).expect(201)).body;
    await b.http().post(`/api/tasks/${t.id}/status`).set(auth(staff.token)).send({ to: 'IN_PROGRESS' }).expect(201);
    const blocked = await b.http().post(`/api/tasks/${t.id}/status`).set(auth(staff.token)).send({ to: 'WAITING_REVIEW' }).expect(400);
    expect(blocked.body.message).toMatch(/HỒ SƠ CHƯA ĐỦ.*Bảng lương/);
    const req0 = await b.http().get(`/api/documents/required/${t.id}`).set(auth(staff.token)).expect(200);
    expect(req0.body[0]).toMatchObject({ label: 'Bảng lương', present: false });
    const cat = await b.prisma.documentCategory.findFirstOrThrow({ where: { organizationId: A.orgId, key: 'PAYROLL' } });
    const u = await up(staff.token, [{ name: 'bang-luong.pdf', buf: pdf(uniq()) }], { taskId: t.id, categoryId: cat.id }).expect(201);
    expect(u.body.results[0].status).toBe('CONFIRMED');
    const ok = await b.http().post(`/api/tasks/${t.id}/status`).set(auth(staff.token)).send({ to: 'WAITING_REVIEW' }).expect(201);
    expect(ok.body.status).toBe('WAITING_REVIEW');
  });
  it('tìm kiếm tài liệu bằng câu tự nhiên "tên công ty tháng 08 bảng kê mua vào"', async () => {
    const r = await b.http().get('/api/documents').query({ q: 'sao mai tháng 08 bảng kê mua vào' }).set(auth(chief.token)).expect(200);
    expect(r.body.parsed).toMatchObject({ period: 'Tháng 08', category: 'Bảng kê mua vào' });
    expect(r.body.items.length).toBeGreaterThan(0);
    expect(r.body.items.every((d: any) => d.company?.id === co.id && d.category.name === 'Bảng kê mua vào' && d.period.label === 'Tháng 08/2026')).toBe(true);
    const none = await b.http().get('/api/documents').query({ q: 'hoàng long tháng 08 bảng kê mua vào' }).set(auth(chief.token)).expect(200);
    expect(none.body.items.length).toBe(0);
  });
  it('Document Vault trả cây loại tài liệu của công ty', async () => {
    const v = await b.http().get(`/api/documents/vault/${co.id}`).set(auth(chief.token)).expect(200);
    expect(v.body).toHaveLength(13);
    expect(v.body.find((c: any) => c.name === 'Bảng kê mua vào').count).toBe(1);
  });
});
