import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { extractInvoiceXml } from '../src/modules/ai/invoice-xml';
import { Boot, auth, bootApp, createCompany, createOrg, createStaff, login, uniq } from './helpers';

const DIR = process.env.TOOLS_DATA_DIR!;
const jobDir = (id: string) => path.join(DIR, 'jobs', id);
const TOOLS_ROOT = path.resolve(__dirname, '../../tools');

/** Hóa đơn điện tử XML theo cấu trúc TT78 (rút gọn). */
const invoiceXml = (o: { total?: string; tax?: string; before?: string; mst?: string; extra?: string } = {}) => Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>
<HDon><DLHDon><TTChung><PBan>2.0.0</PBan><THDon>Hóa đơn GTGT</THDon><KHMSHDon>1</KHMSHDon><KHHDon>C26TAA</KHHDon><SHDon>1234</SHDon><NLap>2026-11-15</NLap><DVTTe>VND</DVTTe><TGia>1</TGia></TTChung>
<NDHDon><NBan><Ten>Công ty TNHH Bán Hàng</Ten><MST>${o.mst ?? '0312345678'}</MST><DChi>1 Lê Lợi, Q1</DChi></NBan><NMua><Ten>Công ty Mua Hàng</Ten><MST>0109876543</MST><DChi>2 Hai Bà Trưng</DChi></NMua>
<DSHHDVu><HHDVu><STT>1</STT><THHDVu>Máy in</THHDVu><DVTinh>Cái</DVTinh><SLuong>2</SLuong><DGia>500000</DGia><ThTien>1000000</ThTien><TSuat>10%</TSuat></HHDVu><HHDVu><STT>2</STT><THHDVu>Mực in</THHDVu><DVTinh>Hộp</DVTinh><SLuong>5</SLuong><DGia>100000</DGia><ThTien>500000</ThTien><TSuat>10%</TSuat></HHDVu></DSHHDVu>
<TToan><TgTCThue>${o.before ?? '1500000'}</TgTCThue><TgTThue>${o.tax ?? '150000'}</TgTThue><TgTTTBSo>${o.total ?? '1650000'}</TgTTTBSo><TgTTTBChu>Một triệu sáu trăm năm mươi nghìn đồng</TgTTTBChu></TToan></NDHDon></DLHDon>${o.extra ?? ''}</HDon>`);

const invoiceText = `CÔNG TY TNHH BÁN HÀNG\nHÓA ĐƠN GIÁ TRỊ GIA TĂNG\nNgày 15 tháng 11 năm 2026\nMẫu số: 1   Ký hiệu: C26TAA\nSố: 1234\nMã số thuế: 0312345678\nTên người mua: Công ty Mua Hàng\nMã số thuế: 0109876543\nCộng tiền hàng: 1.500.000\nTiền thuế GTGT: 150.000\nTổng cộng tiền thanh toán: 1.650.000\n`;

/** PDF tối thiểu có lớp chữ (cùng cách dựng với test Python). */
function makePdf(pages: string[]): Buffer {
  const objs: [number, Buffer][] = []; const kids: string[] = []; let n = 3;
  for (const t of pages) {
    const content = t ? Buffer.from(`BT /F1 14 Tf 72 720 Td (${t}) Tj ET`) : Buffer.alloc(0);
    objs.push([n, Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${n + 1} 0 R /Resources << /Font << /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> >> >> >>`)]);
    objs.push([n + 1, Buffer.concat([Buffer.from(`<< /Length ${content.length} >>\nstream\n`), content, Buffer.from('\nendstream')])]);
    kids.push(`${n} 0 R`); n += 2;
  }
  objs.unshift([2, Buffer.from(`<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages.length} >>`)]); objs.unshift([1, Buffer.from('<< /Type /Catalog /Pages 2 0 R >>')]);
  const parts: Buffer[] = [Buffer.from('%PDF-1.4\n')]; const offs: Record<number, number> = {}; let len = parts[0].length;
  for (const [num, body] of objs.sort((a, c) => a[0] - c[0])) { offs[num] = len; const b = Buffer.concat([Buffer.from(`${num} 0 obj\n`), body, Buffer.from('\nendobj\n')]); parts.push(b); len += b.length; }
  let x = `xref\n0 ${n}\n0000000000 65535 f \n`; for (let i = 1; i < n; i++) x += `${String(offs[i]).padStart(10, '0')} 00000 n \n`;
  parts.push(Buffer.from(`${x}trailer\n<< /Size ${n} /Root 1 0 R >>\nstartxref\n${len}\n%%EOF\n`));
  return Buffer.concat(parts);
}
const pythonOk = (() => { const r = spawnSync('python3', ['-c', 'import pdfplumber'], { encoding: 'utf8' }); return r.status === 0 && fs.existsSync(path.join(TOOLS_ROOT, 'tools_service', 'ocr.py')); })();

describe('V5 Phase 4–5 – AI/OCR có kiểm soát (job, kết quả, người xác nhận)', () => {
  let b: Boot; let orgId: string; let admin: string; let chief: any; let staff: any; let outsider: any; let entry: any; let co: any; let co2: any; let other: string;
  beforeAll(async () => {
    b = await bootApp();
    const a = await createOrg(b); orgId = a.org.id; admin = await login(b, a.adminEmail);
    chief = await createStaff(b, orgId, admin, 'CHIEF_ACCOUNTANT'); staff = await createStaff(b, orgId, admin, 'STAFF'); outsider = await createStaff(b, orgId, admin, 'STAFF'); entry = await createStaff(b, orgId, admin, 'DATA_ENTRY');
    co = await createCompany(b, admin, { members: [{ userId: staff.id, memberRole: 'PRIMARY' }] }); co2 = await createCompany(b, admin);
    other = await login(b, (await createOrg(b)).adminEmail);
  });
  afterAll(async () => { await b.app.close(); });

  const up = async (tok: string, name: string, buf: Buffer, companyId = co.id) => {
    const r = await b.http().post('/api/documents/upload').set(auth(tok)).field('companyId', companyId).attach('files', buf, name).expect(201);
    expect(r.body.results[0].ok).toBe(true); return r.body.results[0].documentId as string;
  };
  const run = (tok: string, docId: string, body: any) => b.http().post(`/api/documents/${docId}/ai-jobs`).set(auth(tok)).send(body);
  const get = (tok: string, p: string) => b.http().get(`/api/${p}`).set(auth(tok));
  const enable = (v: any = { enabled: true, monthlyJobLimit: 500 }) => b.http().put('/api/settings/ai').set(auth(admin)).send({ value: v });

  it('mặc định TẮT; chỉ người có quyền cấu hình bật; giá trị sai bị từ chối', async () => {
    const id = await up(chief.token, 'hd.xml', invoiceXml());
    expect((await get(staff.token, 'ai/settings').expect(200)).body.enabled).toBe(false);
    const r = await run(chief.token, id, { kind: 'INVOICE_EXTRACT' }).expect(403); expect(r.body.message).toContain('tắt');
    await b.http().put('/api/settings/ai').set(auth(chief.token)).send({ value: { enabled: true } }).expect(403);
    await enable({ monthlyJobLimit: -1 }).expect(400); await enable({ maxFileMb: 0 }).expect(400); await enable({ lạ: 1 }).expect(400);
    await enable().expect(200);
    expect((await get(staff.token, 'ai/settings').expect(200)).body.enabled).toBe(true);
    await get(entry.token, 'ai/settings').expect(403);            // nhân viên nhập liệu không có quyền ai:use
    await get(admin, 'ai/providers').expect(200).then((r) => { expect(r.body.local.map((p: any) => p.key)).toEqual(['xml-invoice', 'text-file', 'worker-ocr']); expect(r.body.external.every((p: any) => p.status === 'BLOCKED')).toBe(true); });
  });

  it('hóa đơn XML hợp lệ: trích đúng, không có điểm cần kiểm tra, lưu văn bản, chạy lại cùng tệp thì dùng lại kết quả', async () => {
    await enable().expect(200);
    const id = await up(chief.token, 'hd-hop-le.xml', invoiceXml());
    const j = (await run(chief.token, id, { kind: 'INVOICE_EXTRACT' }).expect(201)).body;
    expect(j.status).toBe('DONE'); expect(j.provider).toBe('xml-invoice');
    const r = j.results[0]; expect(r.kind).toBe('INVOICE'); expect(r.reviewStatus).toBe('PENDING');
    expect(r.data.number).toBe('1234'); expect(r.data.series).toBe('C26TAA'); expect(r.data.issueDate).toBe('2026-11-15');
    expect(r.data.seller).toMatchObject({ name: 'Công ty TNHH Bán Hàng', taxCode: '0312345678' }); expect(r.data.buyer.taxCode).toBe('0109876543');
    expect(r.data.totals).toMatchObject({ beforeTax: 1500000, tax: 150000, total: 1650000 }); expect(r.data.items).toHaveLength(2);
    expect(r.fieldsToCheck).toEqual([]); expect(r.confidence).toBeGreaterThanOrEqual(0.9);
    expect(r.warnings.join(' ')).toContain('chữ ký số');            // nói rõ phần CHƯA kiểm tra
    expect(j.inputSha256).toMatch(/^[0-9a-f]{64}$/); expect(j.ocr.engine).toBe('fast-xml-parser');
    const t = (await get(chief.token, `documents/${id}/ocr-text`).expect(200)).body; expect(t.text).toContain('<SHDon>1234</SHDon>'); expect(t.textSha256).toBe(j.ocr.textSha256);
    const again = (await run(chief.token, id, { kind: 'INVOICE_EXTRACT' }).expect(201)).body; expect(again.reused).toBe(true); expect(again.id).toBe(j.id);
    const forced = (await run(chief.token, id, { kind: 'INVOICE_EXTRACT', force: true }).expect(201)).body; expect(forced.id).not.toBe(j.id);
    expect(await b.prisma.auditLog.count({ where: { organizationId: orgId, action: 'ai.job_create', entityId: j.id } })).toBe(1);
  });

  it('hóa đơn XML sai số học / MST: độ tin cậy giảm và nêu đúng trường cần kiểm tra', async () => {
    await enable().expect(200);
    const id = await up(chief.token, 'hd-sai.xml', invoiceXml({ total: '1700000', mst: '03123' }));
    const j = (await run(chief.token, id, { kind: 'INVOICE_EXTRACT' }).expect(201)).body; const r = j.results[0];
    const fields = r.fieldsToCheck.map((f: any) => f.field);
    expect(fields).toEqual(expect.arrayContaining(['totals.total', 'seller.taxCode'])); expect(r.confidence).toBeLessThan(0.7);
  });

  it('XML nguy hiểm/không phải hóa đơn bị từ chối rõ ràng, không tạo kết quả', async () => {
    await enable().expect(200);
    // XML có DOCTYPE/ENTITY bị chặn ngay từ lúc tải lên (lớp bảo mật tệp), và bộ đọc hóa đơn cũng tự từ chối nếu nhận được
    const evilBuf = Buffer.from('<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa">]><HDon><DLHDon>&a;</DLHDon></HDon>');
    expect(() => extractInvoiceXml(evilBuf)).toThrow(/DOCTYPE/);
    expect(() => extractInvoiceXml(Buffer.alloc(6 * 1024 * 1024, 32))).toThrow(/quá lớn/);
    const j1 = { status: 'FAILED', error: 'DOCTYPE', results: [] as any[] };
    const nothd = await up(chief.token, 'khac.xml', Buffer.from('<a><b>1</b></a>'));
    const j2 = (await run(chief.token, nothd, { kind: 'INVOICE_EXTRACT' }).expect(201)).body; expect(j2.status).toBe('FAILED'); expect(j2.error).toContain('TT78');
  });

  it('văn bản thường: chỉ là gợi ý (≤0.6, mọi trường phải đối chiếu); duyệt/sửa/từ chối có kiểm soát, chỉ một lần, có nhật ký', async () => {
    await enable().expect(200);
    const id = await up(chief.token, 'hd.txt', Buffer.from(invoiceText));
    const j = (await run(chief.token, id, { kind: 'INVOICE_EXTRACT' }).expect(201)).body; expect(j.provider).toBe('text-file'); const r = j.results[0];
    expect(r.data.format).toBe('TEXT_HEURISTIC'); expect(r.confidence).toBeLessThanOrEqual(0.6);
    expect(r.data).toMatchObject({ number: '1234', series: 'C26TAA', issueDate: '2026-11-15' }); expect(r.data.seller.taxCode).toBe('0312345678'); expect(r.data.buyer.taxCode).toBe('0109876543'); expect(r.data.totals.total).toBe(1650000);
    expect(r.fieldsToCheck.some((f: any) => /cần đối chiếu/.test(f.reason))).toBe(true);
    // người không có quyền xác nhận
    await b.http().post(`/api/ai/results/${r.id}/review`).set(auth(staff.token)).send({ action: 'approve' }).expect(403);
    // duyệt nguyên trạng một kết quả suy đoán mà không ghi đã đối chiếu → từ chối
    await b.http().post(`/api/ai/results/${r.id}/review`).set(auth(chief.token)).send({ action: 'approve' }).expect(400);
    await b.http().post(`/api/ai/results/${r.id}/review`).set(auth(chief.token)).send({ action: 'reject' }).expect(400);
    await b.http().post(`/api/ai/results/${r.id}/review`).set(auth(chief.token)).send({ action: 'edit', data: { ...r.data, seller: { ...r.data.seller, taxCode: 'abc' } } }).expect(400);
    await b.http().post(`/api/ai/results/${r.id}/review`).set(auth(chief.token)).send({ action: 'edit', data: { ...r.data, bậy: 1 } }).expect(400);
    await b.http().post(`/api/ai/results/${r.id}/review`).set(auth(chief.token)).send({ action: 'edit', data: { ...r.data, issueDate: '2026-02-31' } }).expect(400);
    const fixed = { ...r.data, number: '1235', items: [{ no: '1', name: 'Máy in', unit: 'Cái', qty: 2, unitPrice: 500000, amount: 1000000, vatRate: '10%' }] };
    const done = (await b.http().post(`/api/ai/results/${r.id}/review`).set(auth(chief.token)).send({ action: 'edit', data: fixed, note: 'Đã đối chiếu bản gốc' }).expect(201)).body;
    expect(done.reviewStatus).toBe('EDITED'); expect(done.finalData.number).toBe('1235'); expect(done.data.number).toBe('1234');        // bản máy đoán vẫn được giữ nguyên
    await b.http().post(`/api/ai/results/${r.id}/review`).set(auth(chief.token)).send({ action: 'reject', note: 'x' }).expect(409);
    expect(await b.prisma.auditLog.count({ where: { organizationId: orgId, action: 'ai.review_edit', entityId: r.id } })).toBe(1);
    // XML hợp lệ: duyệt nguyên trạng được; từ chối cần lý do
    const xid = await up(chief.token, 'hd2.xml', invoiceXml({ mst: '0301111111' }));
    const xr = (await run(chief.token, xid, { kind: 'INVOICE_EXTRACT' }).expect(201)).body.results[0];
    const ap = (await b.http().post(`/api/ai/results/${xr.id}/review`).set(auth(chief.token)).send({ action: 'approve' }).expect(201)).body; expect(ap.reviewStatus).toBe('APPROVED'); expect(ap.finalData.number).toBe('1234');
    const xid3 = await up(chief.token, 'hd3.xml', invoiceXml({ mst: '0302222222' }));
    const xr3 = (await run(chief.token, xid3, { kind: 'INVOICE_EXTRACT' }).expect(201)).body.results[0];
    expect((await b.http().post(`/api/ai/results/${xr3.id}/review`).set(auth(chief.token)).send({ action: 'reject', note: 'Hóa đơn của kỳ khác' }).expect(201)).body.reviewStatus).toBe('REJECTED');
    // lọc danh sách theo trạng thái duyệt
    const list = (await get(chief.token, 'ai/jobs?reviewStatus=APPROVED&pageSize=100').expect(200)).body; expect(list.items.some((x: any) => x.id === (xr as any).jobId || x.results.some((q: any) => q.id === xr.id))).toBe(true);
  });

  it('phân quyền, phạm vi dữ liệu và cách ly tổ chức; nhà cung cấp ngoài bị chặn; loại tệp/hạn mức', async () => {
    await enable().expect(200);
    const id = await up(chief.token, 'rieng.xml', invoiceXml({ mst: '0303333333' }), co2.id);       // công ty staff KHÔNG được giao
    await run(staff.token, id, { kind: 'INVOICE_EXTRACT' }).expect(404);
    await run(other, id, { kind: 'INVOICE_EXTRACT' }).expect(404);
    await run(entry.token, id, { kind: 'INVOICE_EXTRACT' }).expect(403);
    const j = (await run(chief.token, id, { kind: 'INVOICE_EXTRACT' }).expect(201)).body;
    await get(outsider.token, `ai/jobs/${j.id}`).expect(404); await get(other, `ai/jobs/${j.id}`).expect(404); await get(staff.token, `ai/jobs/${j.id}`).expect(404);
    await get(outsider.token, `documents/${id}/ocr-text`).expect(404); await get(other, `documents/${id}/ocr-text`).expect(404);
    await b.http().post(`/api/ai/results/${j.results[0].id}/review`).set(auth(other)).send({ action: 'approve' }).expect(404);
    expect((await get(outsider.token, 'ai/jobs?pageSize=100').expect(200)).body.items.some((x: any) => x.id === j.id)).toBe(false);
    expect((await get(other, 'ai/jobs?pageSize=100').expect(200)).body.items).toHaveLength(0);
    // nhà cung cấp ngoài: KHÔNG giả lập
    const e = await run(chief.token, id, { kind: 'INVOICE_EXTRACT', provider: 'external-llm' }).expect(409); expect(e.body.message).toContain('BLOCKED');
    await run(chief.token, id, { kind: 'INVOICE_EXTRACT', provider: 'worker-ocr' }).expect(400);      // XML không đi qua OCR
    const zip = await up(chief.token, 'a.gif', Buffer.from('GIF89a\u0001\u0000\u0001\u0000'));
    await run(chief.token, zip, { kind: 'OCR' }).expect(400);
    // hạn mức
    await enable({ enabled: true, monthlyJobLimit: 0 }).expect(200);
    await run(chief.token, id, { kind: 'INVOICE_EXTRACT', force: true }).expect(403);
    expect((await get(chief.token, 'ai/usage').expect(200)).body.remaining).toBe(0);
    await enable({ monthlyJobLimit: 500 }).expect(200);
  });

  it('PDF/ảnh qua dịch vụ công cụ: xếp hàng → đang chạy → xong (tệp nguồn không để lại); lỗi, hết giờ, dừng, chạy lại', async () => {
    await enable().expect(200);
    const id = await up(chief.token, 'quet.pdf', makePdf([`Hoa don so 1234 ky hieu C26TAA`, 'trang hai']));
    const j = (await run(chief.token, id, { kind: 'INVOICE_EXTRACT' }).expect(201)).body;
    expect(j.status).toBe('QUEUED'); expect(j.provider).toBe('worker-ocr');
    const jd = jobDir(j.id); const req = JSON.parse(fs.readFileSync(path.join(jd, 'request.json'), 'utf8'));
    expect(req.mode).toBe('ocr'); expect(fs.readdirSync(path.join(jd, 'in'))).toEqual(['file.pdf']);
    expect((await run(chief.token, id, { kind: 'INVOICE_EXTRACT' }).expect(201)).body.reused).toBe(true);          // đang chờ → không xếp trùng
    fs.writeFileSync(path.join(jd, 'status.json'), JSON.stringify({ state: 'running', progress: { done: 0, total: 2 }, log: [] }));
    expect((await get(chief.token, `ai/jobs/${j.id}`).expect(200)).body.status).toBe('RUNNING');
    fs.mkdirSync(path.join(jd, 'out'), { recursive: true });
    fs.writeFileSync(path.join(jd, 'out', 'ocr.json'), JSON.stringify({ engine: 'pdfplumber+rapidocr', avgConfidence: 0.8, warnings: [], pages: [{ n: 1, source: 'text-layer', confidence: 1, text: invoiceText }, { n: 2, source: 'ocr', confidence: 0.6, text: 'ghi chú' }] }));
    fs.writeFileSync(path.join(jd, 'status.json'), JSON.stringify({ state: 'done', result: { file: 'ocr.json' } }));
    const d = (await get(chief.token, `ai/jobs/${j.id}`).expect(200)).body;
    expect(d.status).toBe('DONE'); expect(d.ocr.pageCount).toBe(2); expect(d.ocr.engine).toBe('pdfplumber+rapidocr');
    expect(d.results[0].data.number).toBe('1234'); expect(d.results[0].confidence).toBeLessThanOrEqual(0.6);        // không vượt độ tin cậy OCR
    expect(fs.existsSync(jd)).toBe(false);
    expect((await get(chief.token, `documents/${id}/ocr-text`).expect(200)).body.text).toContain('ghi chú');
    await get(chief.token, `ai/jobs/${j.id}`).expect(200);                                                        // gọi lại không ghi trùng
    expect(await b.prisma.ocrResult.count({ where: { jobId: j.id } })).toBe(1); expect(await b.prisma.aiResult.count({ where: { jobId: j.id } })).toBe(1);
    // lỗi từ dịch vụ
    const j2 = (await run(chief.token, id, { kind: 'OCR', force: true }).expect(201)).body;
    fs.writeFileSync(path.join(jobDir(j2.id), 'status.json'), JSON.stringify({ state: 'error', error: 'PDF bị hỏng' }));
    const e2 = (await get(chief.token, `ai/jobs/${j2.id}`).expect(200)).body; expect(e2.status).toBe('FAILED'); expect(e2.error).toBe('PDF bị hỏng');
    // chạy lại → lượt mới, đếm lần thử
    const rt = (await b.http().post(`/api/ai/jobs/${j2.id}/retry`).set(auth(chief.token)).expect(201)).body; expect(rt.id).not.toBe(j2.id); expect(rt.retryOfId).toBe(j2.id); expect(rt.attempts).toBe(2); expect(rt.status).toBe('QUEUED');
    await b.http().post(`/api/ai/jobs/${rt.id}/retry`).set(auth(chief.token)).expect(409);                         // đang chạy thì không chạy lại
    // dừng
    const c = (await b.http().post(`/api/ai/jobs/${rt.id}/cancel`).set(auth(chief.token)).expect(201)).body; expect(c.status).toBe('CANCELLED'); expect(fs.existsSync(jobDir(rt.id))).toBe(false);
    // dịch vụ không bao giờ nhận việc → hết giờ chờ, báo lỗi rõ
    const j3 = (await run(chief.token, id, { kind: 'OCR', force: true }).expect(201)).body;
    await b.prisma.aiJob.update({ where: { id: j3.id }, data: { createdAt: new Date(Date.now() - 3600_000) } });
    const e3 = (await get(chief.token, `ai/jobs/${j3.id}`).expect(200)).body; expect(e3.status).toBe('FAILED'); expect(e3.error).toContain('không phản hồi');
  });

  (pythonOk ? it : it.skip)('chạy THẬT bằng dịch vụ Python: PDF có lớp chữ → văn bản đúng, kết quả hóa đơn gợi ý, tệp nguồn bị xóa', async () => {
    await enable().expect(200);
    const id = await up(chief.token, 'that.pdf', makePdf(['Hoa don So: 4321 Ngay 15/11/2026', 'Tong cong tien thanh toan: 2.500.000']));
    const j = (await run(chief.token, id, { kind: 'INVOICE_EXTRACT', force: true }).expect(201)).body; expect(j.status).toBe('QUEUED');
    const r = spawnSync('python3', ['-m', 'tools_service.run_job', jobDir(j.id)], { cwd: TOOLS_ROOT, env: { ...process.env, TOOLS_DATA: DIR, APPDATA: path.join(DIR, 'state'), PYTHONPATH: `${TOOLS_ROOT}:${path.join(TOOLS_ROOT, 'vendor', 'double_n_tool')}` }, encoding: 'utf8', timeout: 120000 });
    expect(r.status).toBe(0);
    const d = (await get(chief.token, `ai/jobs/${j.id}`).expect(200)).body;
    expect(d.status).toBe('DONE'); expect(d.ocr.pageCount).toBe(2); expect(d.ocr.avgConfidence).toBe(1);
    const t = (await get(chief.token, `documents/${id}/ocr-text`).expect(200)).body.text as string; expect(t).toContain('4321'); expect(t).toContain('2.500.000');
    expect(d.results[0].data.number).toBe('4321'); expect(d.results[0].data.totals.total).toBe(2500000); expect(d.results[0].data.issueDate).toBe('2026-11-15');
  }, 150000);
});
