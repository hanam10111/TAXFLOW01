import { Boot, auth, bootApp, createCompany, createOrg, createStaff, ensurePeriod, login, uniq } from './helpers';

const pdf = (s = 'x') => Buffer.from(`%PDF-1.4\n${s}\n%%EOF`);

describe('Đợt 8 – Tài liệu: khóa sổ, phạm vi gợi ý, hàng loạt, ZIP, khôi phục phiên bản', () => {
  let b: Boot; let orgId: string; let admin: string; let chief: any; let staff: any; let co: any; let co2: any; let per: any; let per2: any; let cat: any; let catNoPeriod: any;
  beforeAll(async () => {
    b = await bootApp();
    const a = await createOrg(b); orgId = a.org.id; admin = await login(b, a.adminEmail);
    chief = await createStaff(b, orgId, admin, 'CHIEF_ACCOUNTANT'); staff = await createStaff(b, orgId, admin, 'STAFF');
    co = await createCompany(b, admin, { name: 'Công ty TNHH Sao Mai', taxCode: '0312345678', members: [{ userId: staff.id, memberRole: 'PRIMARY' }] });
    co2 = await createCompany(b, admin, { name: 'Công ty Hoàng Long Phát', taxCode: '0109876543' });
    per = await ensurePeriod(b, admin, 'MONTH', 2026, 8); per2 = await ensurePeriod(b, admin, 'MONTH', 2026, 9);
    cat = await b.prisma.documentCategory.findFirstOrThrow({ where: { organizationId: orgId, key: 'PURCHASE_LIST' } });
    catNoPeriod = await b.prisma.documentCategory.findFirstOrThrow({ where: { organizationId: orgId, key: 'CONTRACT' } });
  });
  afterAll(async () => { await b.app.close(); });
  const up = (tok: string, files: { name: string; buf: Buffer }[], fields: Record<string, string> = {}) => {
    let r = b.http().post('/api/documents/upload').set(auth(tok));
    for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
    for (const f of files) r = r.attach('files', f.buf, f.name);
    return r;
  };
  const mk = async (tok: string, name: string, extra: Record<string, string> = {}) => {
    const r = await up(tok, [{ name, buf: pdf(uniq()) }], { companyId: co.id, periodId: per.id, categoryId: cat.id, ...extra }).expect(201);
    expect(r.body.results[0].ok).toBe(true); return r.body.results[0].documentId as string;
  };

  it('kỳ đã đóng = khóa sổ tài liệu (upload, phiên bản mới, sửa, xóa); mở lại thì làm được', async () => {
    const id = await mk(chief.token, 'khoa-so.pdf', { periodId: per2.id });
    await b.http().post(`/api/tax-periods/${per2.id}/close`).set(auth(admin)).expect(201);
    await up(chief.token, [{ name: 'moi.pdf', buf: pdf(uniq()) }], { companyId: co.id, periodId: per2.id, categoryId: cat.id }).expect(409);
    await b.http().post(`/api/documents/${id}/versions`).set(auth(chief.token)).attach('file', pdf(uniq()), 'v2.pdf').expect(409);
    await b.http().put(`/api/documents/${id}`).set(auth(chief.token)).send({ description: 'sửa' }).expect(409);
    await b.http().delete(`/api/documents/${id}`).set(auth(chief.token)).expect(409);
    // chuyển tài liệu từ kỳ mở sang kỳ đã đóng cũng bị chặn
    const open = await mk(chief.token, 'chuyen-ky.pdf');
    await b.http().put(`/api/documents/${open}`).set(auth(chief.token)).send({ periodId: per2.id }).expect(409);
    await b.http().post(`/api/tax-periods/${per2.id}/open`).set(auth(admin)).expect(201);
    await b.http().put(`/api/documents/${id}`).set(auth(chief.token)).send({ description: 'sửa được' }).expect(200);
    await b.http().delete(`/api/documents/${id}`).set(auth(chief.token)).expect(200);
  });

  it('doanh nghiệp bị khóa: không sửa / xóa / xác nhận / từ chối tài liệu', async () => {
    const lockCo = await createCompany(b, admin, { name: 'Công ty Khóa Thử', taxCode: '0100000011' });
    const r = await up(chief.token, [{ name: 'a.pdf', buf: pdf(uniq()) }], { companyId: lockCo.id, categoryId: catNoPeriod.id }).expect(201);
    const id = r.body.results[0].documentId;
    await b.http().post(`/api/companies/${lockCo.id}/lock`).set(auth(admin)).expect(201);
    await b.http().put(`/api/documents/${id}`).set(auth(chief.token)).send({ name: 'đổi.pdf' }).expect(403);
    await b.http().delete(`/api/documents/${id}`).set(auth(chief.token)).expect(403);
    await b.http().post(`/api/companies/${lockCo.id}/unlock`).set(auth(admin)).expect(201);
    await b.http().put(`/api/documents/${id}`).set(auth(chief.token)).send({ name: 'đổi.pdf' }).expect(200);
  });

  it('"Từ chối" chỉ cho tài liệu chờ xác nhận (không dùng để xóa lách quyền); khôi phục tài liệu bị từ chối đưa về hàng chờ', async () => {
    const id = await mk(chief.token, 'da-xac-nhan.pdf');
    await b.http().post(`/api/documents/${id}/reject`).set(auth(chief.token)).expect(409);
    const w = await up(chief.token, [{ name: 'khong-ro.pdf', buf: pdf(uniq()) }]).expect(201); // không đủ thông tin → chờ xác nhận
    const pend = w.body.results[0]; expect(pend.status).toBe('NEEDS_CONFIRMATION');
    await b.http().post(`/api/documents/${pend.documentId}/reject`).set(auth(chief.token)).expect(201);
    expect((await b.http().get(`/api/documents?status=NEEDS_CONFIRMATION&pageSize=100`).set(auth(admin)).expect(200)).body.items.find((d: any) => d.id === pend.documentId)).toBeUndefined();
    await b.http().post('/api/trash/restore').set(auth(admin)).send({ type: 'document', id: pend.documentId }).expect(201);
    const back = (await b.http().get(`/api/documents?status=NEEDS_CONFIRMATION&pageSize=100`).set(auth(admin)).expect(200)).body.items.find((d: any) => d.id === pend.documentId);
    expect(back?.status).toBe('NEEDS_CONFIRMATION');
  });

  it('gợi ý phân loại không lộ doanh nghiệp ngoài phạm vi của người xem', async () => {
    // nhân viên chỉ phụ trách "Sao Mai"; tên file chứa MST của "Hoàng Long Phát" (ngoài phạm vi)
    const r = await up(staff.token, [{ name: 'BKe_0109876543_thang_08.pdf', buf: pdf(uniq()) }]).expect(201);
    const id = r.body.results[0].documentId; expect(r.body.results[0].status).toBe('NEEDS_CONFIRMATION');
    const asStaff = (await b.http().get(`/api/documents/${id}`).set(auth(staff.token)).expect(200)).body;
    expect(JSON.stringify(asStaff.suggestion ?? {})).not.toContain('Hoàng Long');
    expect(JSON.stringify(asStaff.suggestion ?? {})).not.toContain(co2.id);
    const list = (await b.http().get('/api/documents?status=NEEDS_CONFIRMATION&pageSize=100').set(auth(staff.token)).expect(200)).body.items.find((d: any) => d.id === id);
    expect(JSON.stringify(list?.suggestion ?? {})).not.toContain(co2.id);
    const asAdmin = (await b.http().get(`/api/documents/${id}`).set(auth(admin)).expect(200)).body; // người có phạm vi ALL vẫn thấy đủ
    expect(JSON.stringify(asAdmin.suggestion)).toContain(co2.id);
  });

  it('đổi loại tài liệu sang loại bắt buộc kỳ khi chưa có kỳ → 400 rõ ràng (không phải lỗi 500 từ CSDL)', async () => {
    const r = await up(chief.token, [{ name: 'hd.pdf', buf: pdf(uniq()) }], { companyId: co.id, categoryId: catNoPeriod.id }).expect(201);
    const id = r.body.results[0].documentId;
    await b.http().put(`/api/documents/${id}`).set(auth(chief.token)).send({ categoryId: cat.id }).expect(400);
    await b.http().put(`/api/documents/${id}`).set(auth(chief.token)).send({ categoryId: cat.id, periodId: per.id }).expect(200);
  });

  it('kỳ chọn khác kỳ của công việc → 400', async () => {
    const tt = await b.prisma.taskType.findFirstOrThrow({ where: { organizationId: orgId } });
    const t = (await b.http().post('/api/tasks').set(auth(admin)).send({ companyId: co.id, periodId: per.id, taskTypeId: tt.id, title: 'Việc thử tài liệu', deadline: '2026-12-31' }).expect(201)).body;
    await up(chief.token, [{ name: 'k.pdf', buf: pdf(uniq()) }], { taskId: t.id, periodId: per2.id, categoryId: cat.id }).expect(400);
  });

  it('khôi phục phiên bản cũ tạo phiên bản MỚI (không ghi đè lịch sử)', async () => {
    const id = await mk(chief.token, 'ban-sao.pdf');
    await b.http().post(`/api/documents/${id}/versions`).set(auth(chief.token)).attach('file', pdf('noi dung v2'), 'ban-sao.pdf').expect(201);
    await b.http().post(`/api/documents/${id}/versions/2/restore`).set(auth(chief.token)).expect(409); // đang là bản hiện tại
    const r = await b.http().post(`/api/documents/${id}/versions/1/restore`).set(auth(chief.token)).expect(201);
    expect(r.body).toMatchObject({ version: 3, restoredFrom: 1 });
    const d = (await b.http().get(`/api/documents/${id}`).set(auth(chief.token)).expect(200)).body;
    expect(d.versions.map((v: any) => v.version)).toEqual([3, 2, 1]); expect(d.versions[0].changeNote).toMatch(/Khôi phục từ phiên bản v1/);
    expect(d.versions[0].sha256).toBe(d.versions[2].sha256);
    await b.http().post(`/api/documents/${id}/versions/9/restore`).set(auth(chief.token)).expect(404);
    const act = (await b.http().get(`/api/documents/${id}/activity`).set(auth(chief.token)).expect(200)).body;
    expect(act.length).toBeGreaterThanOrEqual(3);
  });

  it('hàng loạt: xóa / xác nhận / chuyển loại, đúng quyền, lỗi từng tài liệu được liệt kê', async () => {
    const ids = [await mk(chief.token, 'h1.pdf'), await mk(chief.token, 'h2.pdf'), await mk(chief.token, 'h3.pdf')];
    // STAFF không có document:delete
    await b.http().post('/api/documents/bulk').set(auth(staff.token)).send({ action: 'delete', ids }).expect(403);
    // chuyển loại
    const mv = await b.http().post('/api/documents/bulk').set(auth(chief.token)).send({ action: 'move', ids, params: { categoryId: catNoPeriod.id } }).expect(201);
    expect(mv.body).toMatchObject({ matched: 3, ok: 3, failedCount: 0 });
    // xác nhận hàng loạt trên tài liệu đã xác nhận → lỗi từng cái, không làm hỏng cả lô
    const cf = await b.http().post('/api/documents/bulk').set(auth(chief.token)).send({ action: 'confirm', ids, params: { companyId: co.id, categoryId: cat.id, periodId: per.id } }).expect(201);
    expect(cf.body.failedCount).toBe(3); expect(cf.body.failed[0].reason).toMatch(/đã được xác nhận/);
    // xác nhận hàng loạt tài liệu chờ xác nhận
    const p1 = (await up(chief.token, [{ name: 'c1.pdf', buf: pdf(uniq()) }]).expect(201)).body.results[0].documentId; const p2 = (await up(chief.token, [{ name: 'c2.pdf', buf: pdf(uniq()) }]).expect(201)).body.results[0].documentId;
    const ok = await b.http().post('/api/documents/bulk').set(auth(chief.token)).send({ action: 'confirm', ids: [p1, p2], params: { companyId: co.id, categoryId: cat.id, periodId: per.id } }).expect(201);
    expect(ok.body).toMatchObject({ ok: 2, failedCount: 0 });
    // xóa theo bộ lọc "tất cả khớp"
    const del = await b.http().post('/api/documents/bulk').set(auth(chief.token)).send({ action: 'delete', allMatching: true, filter: { categoryId: catNoPeriod.id, companyId: co.id } }).expect(201);
    expect(del.body.ok).toBeGreaterThanOrEqual(3); expect(del.body.failedCount).toBe(0);
    await b.http().post('/api/documents/bulk').set(auth(chief.token)).send({ action: 'delete', ids: [] }).expect(400);
    await b.http().post('/api/documents/bulk').set(auth(chief.token)).send({ action: 'confirm', ids, params: {} }).expect(400);
  });

  it('tải ZIP: đúng file, đúng phạm vi, có giới hạn dung lượng', async () => {
    const own = await mk(chief.token, 'zip-1.pdf'); const own2 = await mk(chief.token, 'zip-1.pdf', { periodId: per.id, categoryId: catNoPeriod.id });
    const other = (await up(chief.token, [{ name: 'khac.pdf', buf: pdf(uniq()) }], { companyId: co2.id, periodId: per.id, categoryId: cat.id }).expect(201)).body.results[0].documentId;
    const z = await b.http().post('/api/documents/download-zip').set(auth(staff.token)).send({ ids: [own, own2, other] }).buffer().parse((res, cb) => { const ch: Buffer[] = []; res.on('data', (c) => ch.push(c)); res.on('end', () => cb(null, Buffer.concat(ch))); }).expect(201);
    expect(z.headers['content-type']).toBe('application/zip');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const AdmZip = require('adm-zip'); const names = new AdmZip(z.body).getEntries().map((e: any) => e.entryName);
    expect(names).toHaveLength(2); // tài liệu của DN ngoài phạm vi bị loại
    expect(new Set(names.map((n: string) => n.toLowerCase())).size).toBe(2); // trùng tên được đánh số
    await b.http().post('/api/documents/download-zip').set(auth(staff.token)).send({ ids: [other] }).expect(404);
    await b.http().post('/api/documents/download-zip').set(auth(chief.token)).send({ ids: [] }).expect(400);
    const prev = process.env.MAX_ZIP_MB; process.env.MAX_ZIP_MB = '0';
    try { await b.http().post('/api/documents/download-zip').set(auth(chief.token)).send({ ids: [own] }).expect(400); } finally { if (prev === undefined) delete process.env.MAX_ZIP_MB; else process.env.MAX_ZIP_MB = prev; }
  });

  it('thống kê kho tài liệu theo phạm vi quyền', async () => {
    const all = (await b.http().get('/api/documents/stats').set(auth(admin)).expect(200)).body;
    const mine = (await b.http().get('/api/documents/stats').set(auth(staff.token)).expect(200)).body;
    expect(all.total).toBeGreaterThan(0); expect(all.totalBytes).toBeGreaterThan(0); expect(all.total).toBeGreaterThanOrEqual(mine.total);
    expect(Array.isArray(all.byCategory)).toBe(true);
  });

  it('một lượt upload vượt tổng dung lượng cho phép bị từ chối trước khi đọc dữ liệu (413)', async () => {
    const prev = process.env.MAX_UPLOAD_BATCH_MB; process.env.MAX_UPLOAD_BATCH_MB = '1';
    try { await up(chief.token, [{ name: 'lon.pdf', buf: Buffer.concat([pdf(), Buffer.alloc(1.5 * 1024 * 1024, 65)]) }], { companyId: co.id, categoryId: catNoPeriod.id }).expect(413); }
    finally { if (prev === undefined) delete process.env.MAX_UPLOAD_BATCH_MB; else process.env.MAX_UPLOAD_BATCH_MB = prev; }
  });

  it('thùng rác: khôi phục tài liệu tôn trọng phạm vi dữ liệu', async () => {
    const other = (await up(chief.token, [{ name: 'rac.pdf', buf: pdf(uniq()) }], { companyId: co2.id, periodId: per.id, categoryId: cat.id }).expect(201)).body.results[0].documentId;
    await b.http().delete(`/api/documents/${other}`).set(auth(chief.token)).expect(200);
    const mgr = await createStaff(b, orgId, admin, 'MANAGER');
    // MANAGER có trash:restore nhưng phạm vi TEAM: không được khôi phục tài liệu của DN không thuộc nhóm mình
    const r = await b.http().post('/api/trash/restore').set(auth(mgr.token)).send({ type: 'document', id: other });
    expect([403, 404]).toContain(r.status);
    await b.http().post('/api/trash/restore').set(auth(admin)).send({ type: 'document', id: other }).expect(201);
  });
});
