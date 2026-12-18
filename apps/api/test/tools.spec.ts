import * as fs from 'fs';
import * as path from 'path';
import { createHmac } from 'crypto';
import { auth, bootApp, Boot, createOrg, createStaff, login } from './helpers';

const DIR = process.env.TOOLS_DATA_DIR!;
const jobDir = (id: string) => path.join(DIR, 'jobs', id);
const xlsx = Buffer.from('PK\u0003\u0004fake-but-ok');
const pdf = Buffer.from('%PDF-1.4\nfake-but-ok');

describe('Công cụ (tờ khai, hóa đơn, tỷ giá, TaxAI)', () => {
  let b: Boot; let orgId: string; let admin: string; let staff: { id: string; token: string }; let staff2: { id: string; token: string };
  let other: string;
  beforeAll(async () => {
    b = await bootApp();
    const o = await createOrg(b); orgId = o.org.id; admin = await login(b, o.adminEmail);
    staff = await createStaff(b, orgId, admin, 'STAFF'); staff2 = await createStaff(b, orgId, admin, 'STAFF');
    other = await login(b, (await createOrg(b)).adminEmail);
  });
  afterAll(async () => { await b.app.close(); });

  const run = (token: string, mode = 'tokhai', files: [string, Buffer][] = [['a.xlsx', xlsx]], fields: Record<string, string> = {}) => {
    let r = b.http().post('/api/tools/jobs').set(auth(token)).field('mode', mode);
    for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
    for (const [n, buf] of files) r = r.attach('files', buf, { filename: n });
    return r;
  };

  it('vai trò hệ thống đều có quyền tool:use (kể cả vai trò sinh từ migration/seed)', async () => {
    const me = (await b.http().get('/api/auth/me').set(auth(staff.token)).expect(200)).body;
    expect(JSON.stringify(me)).toContain('tool:use');
    const cfg = (await b.http().get('/api/tools/config').set(auth(staff.token)).expect(200)).body;
    expect(Object.keys(cfg.modes)).toEqual(expect.arrayContaining(['tokhai', 'fct', 'tygia', 'vat']));
    expect(cfg.taxai).toBe(true);
  });

  it('vòng đời: xếp hàng → chạy → xong → tải kết quả; nhật ký kiểm toán', async () => {
    const r = (await run(staff.token).expect(201)).body;
    expect(r.status).toBe('QUEUED'); expect(r.fileCount).toBe(1);
    const jd = jobDir(r.id);
    const req = JSON.parse(fs.readFileSync(path.join(jd, 'request.json'), 'utf8'));
    expect(req.mode).toBe('tokhai'); expect(fs.existsSync(path.join(jd, 'in', 'a.xlsx'))).toBe(true);
    expect(fs.existsSync(path.join(jd, 'request.tmp'))).toBe(false);

    // worker (giả lập) nhận việc
    fs.writeFileSync(path.join(jd, 'status.json'), JSON.stringify({ state: 'running', progress: { done: 1, total: 4 }, log: ['Tìm thấy 4 file Excel.'] }));
    let g = (await b.http().get(`/api/tools/jobs/${r.id}`).set(auth(staff.token)).expect(200)).body;
    expect(g.status).toBe('RUNNING'); expect(g.progress).toEqual({ done: 1, total: 4 }); expect(g.log).toEqual(['Tìm thấy 4 file Excel.']);
    await b.http().get(`/api/tools/jobs/${r.id}/download`).set(auth(staff.token)).expect(404);

    fs.mkdirSync(path.join(jd, 'out'), { recursive: true });
    fs.writeFileSync(path.join(jd, 'out', 'result.xlsx'), xlsx);
    fs.writeFileSync(path.join(jd, 'status.json'), JSON.stringify({ state: 'done', message: 'Đã trích xuất 4 tờ khai', finishedAt: Date.now() / 1000, log: [], result: { file: 'result.xlsx', name: 'THEO_DOI_HO_SO_XNK.xlsx', size: xlsx.length } }));
    g = (await b.http().get(`/api/tools/jobs/${r.id}`).set(auth(staff.token)).expect(200)).body;
    expect(g.status).toBe('DONE'); expect(g.message).toContain('4 tờ khai'); expect(g.expiresAt).toBeTruthy();
    const dl = await b.http().get(`/api/tools/jobs/${r.id}/download`).set(auth(staff.token)).buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); }).expect(200);
    expect(dl.headers['content-disposition']).toContain('THEO_DOI_HO_SO_XNK.xlsx');
    expect(Buffer.from(dl.body).equals(xlsx)).toBe(true);
    // tải bằng ?access_token (thẻ <a>)
    await b.http().get(`/api/tools/jobs/${r.id}/download?access_token=${staff.token}`).expect(200);
    const logs = await b.prisma.auditLog.findMany({ where: { organizationId: orgId, action: { in: ['tool.run', 'tool.download'] } } });
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(['tool.run', 'tool.download']));

    // hết hạn lưu: file bị dọn → EXPIRED
    fs.rmSync(path.join(jd, 'out'), { recursive: true });
    g = (await b.http().get(`/api/tools/jobs/${r.id}`).set(auth(staff.token)).expect(200)).body;
    expect(g.status).toBe('EXPIRED');
    await b.http().delete(`/api/tools/jobs/${r.id}`).set(auth(staff.token)).expect(200);
    expect(fs.existsSync(jd)).toBe(false);
  });

  it('cách ly: người khác cùng tổ chức không thấy; quản trị thấy; tổ chức khác không thấy', async () => {
    const r = (await run(staff.token).expect(201)).body;
    await b.http().get(`/api/tools/jobs/${r.id}`).set(auth(staff2.token)).expect(404);
    await b.http().get(`/api/tools/jobs/${r.id}`).set(auth(other)).expect(404);
    await b.http().post(`/api/tools/jobs/${r.id}/cancel`).set(auth(other)).expect(404);
    await b.http().get(`/api/tools/jobs/${r.id}`).set(auth(admin)).expect(200);
    expect((await b.http().get('/api/tools/jobs').set(auth(staff2.token)).expect(200)).body.map((j: any) => j.id)).not.toContain(r.id);
    expect((await b.http().get('/api/tools/jobs').set(auth(admin)).expect(200)).body.map((j: any) => j.id)).toContain(r.id);
    expect((await b.http().get('/api/tools/jobs').set(auth(other)).expect(200)).body.map((j: any) => j.id)).not.toContain(r.id);
    await b.http().post(`/api/tools/jobs/${r.id}/cancel`).set(auth(staff.token)).expect(201);
    expect(fs.existsSync(path.join(jobDir(r.id), 'cancel'))).toBe(true);
  });

  it('từ chối file đội lốt: nội dung không khớp đuôi (exe/HTML/văn bản đổi thành .xlsx/.pdf/.zip), file rỗng', async () => {
    const exe = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
    const elf = Buffer.concat([Buffer.from([0x7f, 0x45, 0x4c, 0x46]), Buffer.alloc(16)]);
    const html = Buffer.from('<html><script>alert(1)</script></html>');
    const sh = Buffer.from('#!/bin/sh\nrm -rf /\n');
    for (const [n, buf] of [['a.xlsx', exe], ['b.pdf', elf], ['c.pdf', html], ['d.zip', sh], ['e.xlsx', Buffer.from('just text, not a zip')], ['f.pdf', Buffer.alloc(0)]] as [string, Buffer][]) {
      const mode = n.endsWith('.xlsx') ? 'tokhai' : 'vat';
      const r = await run(staff.token, mode === 'vat' && n.endsWith('.zip') ? 'vat' : mode, [[n, buf]]).expect(400);
      expect(JSON.stringify(r.body)).toContain(n);
    }
    // file thật vẫn qua
    const ok1 = (await run(staff.token, 'vat', [['ok.pdf', pdf]]).expect(201)).body;
    const ok2 = (await run(staff.token, 'tygia', [['rates.csv', Buffer.from('USD,25000\n')]]).expect(201)).body;
    for (const j of [ok1, ok2]) await b.http().delete(`/api/tools/jobs/${j.id}`).set(auth(staff.token)).expect(200);   // dọn, để không chiếm hạn mức tác vụ đang chạy
    await run(staff.token, 'tygia', [['bin.csv', Buffer.from([0x55, 0x00, 0x01, 0x02])]]).expect(400);
  });

  it('từ chối đầu vào xấu: sai đuôi, công cụ lạ, MST sai, không có file; đường dẫn lén ra ngoài bị vô hiệu', async () => {
    await run(staff.token, 'tokhai', [['a.exe', xlsx]]).expect(400);
    await run(staff.token, 'tokhai', [['a.pdf', xlsx]]).expect(400);   // đuôi .pdf không dùng cho công cụ tờ khai
    await run(staff.token, 'hack').expect(400);
    await run(staff.token, 'vat', [['a.pdf', pdf]], { mst: '12ab' }).expect(400);
    await b.http().post('/api/tools/jobs').set(auth(staff.token)).field('mode', 'tokhai').expect(400);
    const r = (await run(staff.token, 'tokhai', [['x.xlsx', xlsx]], { paths: JSON.stringify(['../../../etc/Hồ sơ/..\\..\\evil.xlsx']) }).expect(201)).body;
    const found = fs.readdirSync(path.join(jobDir(r.id), 'in'), { recursive: true }).map(String);
    expect(found.some((f) => f.endsWith('evil.xlsx'))).toBe(true);
    expect(fs.existsSync(path.join(DIR, 'evil.xlsx'))).toBe(false);
    expect(found.join('|')).toContain('Hồ sơ');
  });

  it('thư mục lồng nhau và trùng tên không ghi đè nhau; fx từ tổ chức khác bị từ chối', async () => {
    const r = (await run(staff.token, 'tygia', [['a.pdf', pdf], ['b.pdf', pdf]], { paths: JSON.stringify(['VCB/2026-01-02.pdf', 'VCB/2026-01-02.pdf']) }).expect(201)).body;
    const files = fs.readdirSync(path.join(jobDir(r.id), 'in', 'VCB'));
    expect(files.length).toBe(2);
    // kết quả tỷ giá của tổ chức khác
    const fx = (await run(other, 'tygia', [['a.pdf', pdf]]).expect(201)).body;
    const jd = jobDir(fx.id); fs.mkdirSync(path.join(jd, 'out'), { recursive: true }); fs.writeFileSync(path.join(jd, 'out', 'result.xlsx'), xlsx);
    fs.writeFileSync(path.join(jd, 'status.json'), JSON.stringify({ state: 'done', finishedAt: 1, result: { name: 'x.xlsx', size: 1 } }));
    await b.http().get(`/api/tools/jobs/${fx.id}`).set(auth(other)).expect(200);   // đồng bộ sang DONE
    await run(staff.token, 'fct', [['inv.pdf', pdf]], { fxJobId: fx.id }).expect(400);
  });

  it('giới hạn số tác vụ đang chạy mỗi tổ chức', async () => {
    const o2 = await createOrg(b); const t = await login(b, o2.adminEmail);
    for (let i = 0; i < 3; i++) await run(t).expect(201);
    const r = await run(t).expect(400);
    expect(JSON.stringify(r.body)).toContain('Đang có 3 tác vụ');
  });

  it('cổng TaxAI: cấp cookie SSO ký HMAC, vai trò admin theo quyền', async () => {
    const res = await b.http().post('/api/tools/taxai/open').set(auth(staff.token)).expect(201);
    const c = String(res.headers['set-cookie'][0]);
    expect(c).toMatch(/^taxai_sso=.+; Path=\/taxai; Max-Age=28800; HttpOnly; SameSite=Lax/);
    const [body, mac] = c.split(';')[0].replace('taxai_sso=', '').split('.');
    const key = createHmac('sha256', process.env.JWT_SECRET!).update('taxflow-taxai-sso').digest();
    expect(createHmac('sha256', key).update(body).digest('hex')).toBe(mac);
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    expect(p.r).toBe('user'); expect(p.k).toBe(`${orgId}:${staff.id}`); expect(p.e).toBeGreaterThan(Date.now() / 1000);
    const adm = await b.http().post('/api/tools/taxai/open').set(auth(admin)).expect(201);
    expect(JSON.parse(Buffer.from(String(adm.headers['set-cookie'][0]).split(';')[0].replace('taxai_sso=', '').split('.')[0], 'base64url').toString()).r).toBe('admin');
  });

  it('vai trò không có tool:use bị từ chối', async () => {
    const role = await b.prisma.role.create({ data: { organizationId: orgId, key: 'NOTOOL', name: 'Không công cụ', dataScope: 'ASSIGNED' } });
    const email = `nt${Date.now()}@test.local`;
    await b.http().post('/api/employees').set(auth(admin)).send({ email, fullName: 'NT', roleId: role.id, password: 'Matkhau12345' }).expect(201);
    const t = await login(b, email);
    await b.http().get('/api/tools/jobs').set(auth(t)).expect(403);
    await b.http().post('/api/tools/taxai/open').set(auth(t)).expect(403);
  });
});
