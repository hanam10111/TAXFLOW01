import { auth, bootApp, Boot, createCompany, createOrg, createStaff, login } from './helpers';

describe('Nghĩa vụ thuế theo doanh nghiệp (Đợt 3)', () => {
  let b: Boot; let A: { orgId: string; admin: string }; let B: { orgId: string; admin: string }; let co: any; let co2: any;
  let staff: { id: string; token: string }; let mgr: { id: string; token: string };
  const rule = { monthsAfterPeriodEnd: 1, day: 20 };
  const body = (over: any = {}) => ({ kind: 'VAT', name: 'GTGT hằng tháng', frequency: 'MONTHLY', dueRule: rule, effectiveFrom: '2026-01-01', ...over });
  const post = (companyId: string, o: any = {}, tok = A.admin) => b.http().post(`/api/companies/${companyId}/obligations`).set(auth(tok)).send(body(o));
  const act = (id: string, what: string, o: any = {}, tok = A.admin) => b.http().post(`/api/obligations/${id}/${what}`).set(auth(tok)).send(o);

  beforeAll(async () => {
    b = await bootApp();
    const a = await createOrg(b); const bb = await createOrg(b);
    A = { orgId: a.org.id, admin: await login(b, a.adminEmail) }; B = { orgId: bb.org.id, admin: await login(b, bb.adminEmail) };
    staff = await createStaff(b, A.orgId, A.admin, 'STAFF'); mgr = await createStaff(b, A.orgId, A.admin, 'MANAGER');
    co = await createCompany(b, A.admin, { members: [{ userId: staff.id, memberRole: 'PRIMARY' }] }); co2 = await createCompany(b, A.admin);
  });
  afterAll(async () => { await b.app.close(); });

  it('tạo → luôn là NHÁP (chưa xác nhận); không có hạn mặc định; không tự áp sang doanh nghiệp khác', async () => {
    const r = (await post(co.id).expect(201)).body;
    expect(r).toMatchObject({ ruleStatus: 'DRAFT', confirmedById: null, effectiveFrom: '2026-01-01', effectiveTo: null, frequency: 'MONTHLY', dueRule: rule });
    expect((await b.http().get(`/api/companies/${co2.id}/obligations`).set(auth(A.admin)).expect(200)).body).toEqual([]);
    expect((await b.http().get(`/api/companies/${co.id}/obligations`).set(auth(A.admin)).expect(200)).body).toHaveLength(1);
  });

  it('kiểm tra đầu vào: loại/tần suất/quy tắc/ngày sai bị từ chối', async () => {
    await post(co.id, { kind: 'LUAT_BIA' }).expect(400);
    await post(co.id, { frequency: 'WEEKLY' }).expect(400);
    await post(co.id, { dueRule: { monthsAfterPeriodEnd: 1, day: 32 } }).expect(400);
    await post(co.id, { dueRule: { monthsAfterPeriodEnd: 25, day: 10 } }).expect(400);
    await post(co.id, { dueRule: { monthsAfterPeriodEnd: -1, day: 10 } }).expect(400);
    await post(co.id, { dueRule: undefined }).expect(400);
    await post(co.id, { effectiveFrom: '2026-02-30' }).expect(400);
    await post(co.id, { name: 'Khác', effectiveTo: '2025-12-31' }).expect(400);
    await post(co.id, { name: 'Loại việc lạ', taskTypeId: '00000000-0000-4000-8000-000000000000' }).expect(400);
  });

  it('xem trước ngày đến hạn theo quy tắc (cuối tháng, qua năm, ngày 31 → ngày cuối tháng) và đánh dấu chưa xác nhận', async () => {
    const r = (await post(co.id, { kind: 'CIT', name: 'TNDN năm', frequency: 'YEARLY', dueRule: { monthsAfterPeriodEnd: 3, day: 31 }, effectiveFrom: '2025-01-01' }).expect(201)).body;
    const d = (await b.http().get(`/api/obligations/${r.id}/due-dates?fromYear=2025&toYear=2026`).set(auth(A.admin)).expect(200)).body;
    expect(d.confirmed).toBe(false); expect(d.note).toMatch(/chưa được xác nhận/);
    expect(d.periods.map((p: any) => [p.label, p.dueDate])).toEqual([['Năm 2025', '2026-03-31'], ['Năm 2026', '2027-03-31']]);
    const q = (await post(co.id, { kind: 'VAT', name: 'GTGT quý', frequency: 'QUARTERLY', dueRule: { monthsAfterPeriodEnd: 1, day: 31 }, effectiveFrom: '2026-04-01' }).expect(201)).body;
    const dq = (await b.http().get(`/api/obligations/${q.id}/due-dates?fromYear=2026&toYear=2026`).set(auth(A.admin)).expect(200)).body;
    expect(dq.periods.map((p: any) => [p.label, p.dueDate])).toEqual([['Quý II/2026', '2026-07-31'], ['Quý III/2026', '2026-10-31'], ['Quý IV/2026', '2027-01-31']]);
    await b.http().get(`/api/obligations/${q.id}/due-dates?fromYear=2026&toYear=2060`).set(auth(A.admin)).expect(400);
  });

  it('xác nhận bắt buộc có căn cứ pháp lý; xác nhận ghi người + thời điểm; không sửa tại chỗ quy tắc đã xác nhận', async () => {
    const r = (await post(co.id, { kind: 'PIT', name: 'TNCN tháng' }).expect(201)).body;
    await act(r.id, 'confirm').expect(400); // chưa có căn cứ
    await act(r.id, 'confirm', { legalBasis: '   ' }).expect(400);
    const ok = (await act(r.id, 'confirm', { legalBasis: 'Văn bản do kế toán trưởng nhập: điều khoản X' }).expect(201)).body;
    expect(ok).toMatchObject({ ruleStatus: 'CONFIRMED', legalBasis: 'Văn bản do kế toán trưởng nhập: điều khoản X' }); expect(ok.confirmedById).toBeTruthy(); expect(ok.confirmedAt).toBeTruthy();
    await act(r.id, 'confirm', { legalBasis: 'x' }).expect(409);
    await b.http().patch(`/api/obligations/${r.id}`).set(auth(A.admin)).send({ dueRule: { monthsAfterPeriodEnd: 1, day: 25 } }).expect(409);
    await b.http().patch(`/api/obligations/${r.id}`).set(auth(A.admin)).send({ legalBasis: 'Đổi lặng lẽ' }).expect(409);
    const note = (await b.http().patch(`/api/obligations/${r.id}`).set(auth(A.admin)).send({ notes: 'Ghi chú nội bộ' }).expect(200)).body; // ghi chú thì được
    expect(note.notes).toBe('Ghi chú nội bộ'); expect(note.dueRule).toEqual(rule);
    // bản nháp thì sửa được
    const dr = (await post(co.id, { kind: 'PIT', name: 'TNCN quý nháp' }).expect(201)).body;
    expect((await b.http().patch(`/api/obligations/${dr.id}`).set(auth(A.admin)).send({ dueRule: { monthsAfterPeriodEnd: 2, day: 10 } }).expect(200)).body.dueRule).toEqual({ monthsAfterPeriodEnd: 2, day: 10 });
  });

  it('sửa đổi có hiệu lực từ ngày: dòng cũ đóng ngày hôm trước, dòng mới là NHÁP + trỏ về dòng cũ, lịch sử giữ nguyên', async () => {
    const r = (await post(co.id, { kind: 'FS', name: 'BCTC', frequency: 'YEARLY', dueRule: { monthsAfterPeriodEnd: 3, day: 31 }, effectiveFrom: '2025-01-01', legalBasis: 'Căn cứ ban đầu' }).expect(201)).body;
    await act(r.id, 'confirm').expect(201);
    await act(r.id, 'revise', { effectiveFrom: '2025-01-01', dueRule: { monthsAfterPeriodEnd: 4, day: 30 } }).expect(400); // không sau ngày bắt đầu
    const n = (await act(r.id, 'revise', { effectiveFrom: '2027-01-01', dueRule: { monthsAfterPeriodEnd: 4, day: 30 }, legalBasis: 'Căn cứ mới' }).expect(201)).body;
    expect(n).toMatchObject({ ruleStatus: 'DRAFT', supersedesId: r.id, effectiveFrom: '2027-01-01', effectiveTo: null, dueRule: { monthsAfterPeriodEnd: 4, day: 30 }, legalBasis: 'Căn cứ mới', frequency: 'YEARLY', name: 'BCTC' });
    const old = (await b.http().get(`/api/obligations/${r.id}`).set(auth(A.admin)).expect(200)).body;
    expect(old).toMatchObject({ effectiveTo: '2026-12-31', ruleStatus: 'CONFIRMED', dueRule: { monthsAfterPeriodEnd: 3, day: 31 }, legalBasis: 'Căn cứ ban đầu' }); // bản cũ nguyên vẹn
    // hiệu lực theo ngày: asOf 2026-06-01 → bản cũ, 2027-06-01 → bản mới
    const at = async (d: string) => (await b.http().get(`/api/companies/${co.id}/obligations?asOf=${d}`).set(auth(A.admin)).expect(200)).body.filter((x: any) => x.name === 'BCTC' && x.inEffect).map((x: any) => x.id);
    expect(await at('2026-06-01')).toEqual([r.id]); expect(await at('2027-06-01')).toEqual([n.id]);
    // mặc định không hiện dòng đã hết hiệu lực; history=true hiện đủ
    const hist = (await b.http().get(`/api/companies/${co.id}/obligations?history=true&asOf=2027-06-01`).set(auth(A.admin)).expect(200)).body.filter((x: any) => x.name === 'BCTC');
    expect(hist).toHaveLength(2); expect((await b.http().get(`/api/companies/${co.id}/obligations?asOf=2027-06-01`).set(auth(A.admin)).expect(200)).body.filter((x: any) => x.name === 'BCTC')).toHaveLength(1);
    // chỉ sửa đổi từ bản mới nhất; không xóa bản đã có kế tiếp; không kéo dài bản cũ đè lên bản mới
    await act(r.id, 'revise', { effectiveFrom: '2028-01-01' }).expect(409);
    await b.http().delete(`/api/obligations/${r.id}`).set(auth(A.admin)).expect(409);
    await act(r.id, 'end', { effectiveTo: '2027-03-31' }).expect(409);
    await act(n.id, 'end', { effectiveTo: '2026-12-31' }).expect(400); // trước ngày bắt đầu
    expect((await act(n.id, 'end', { effectiveTo: '2028-12-31' }).expect(201)).body.effectiveTo).toBe('2028-12-31');
  });

  it('khoảng hiệu lực không được chồng nhau trong cùng chuỗi (kể cả khi gửi đồng thời)', async () => {
    const r = (await post(co2.id, { kind: 'LICENSE', name: 'Môn bài', frequency: 'YEARLY', effectiveFrom: '2026-01-01', effectiveTo: '2026-12-31' }).expect(201)).body;
    await post(co2.id, { kind: 'LICENSE', name: 'MÔN BÀI', frequency: 'YEARLY', effectiveFrom: '2026-06-01' }).expect(409); // chồng, không phân biệt hoa/thường
    await post(co2.id, { kind: 'LICENSE', name: 'Môn bài', frequency: 'YEARLY', effectiveFrom: '2027-01-01' }).expect(201); // liền kề thì được
    await post(co2.id, { kind: 'LICENSE', name: 'Môn bài khác loại tên', frequency: 'YEARLY', effectiveFrom: '2026-06-01' }).expect(201);
    // 10 yêu cầu cùng lúc, mỗi cái một ngày bắt đầu khác nhau nhưng đều chồng nhau → đúng 1 cái được tạo
    const res = await Promise.all(Array.from({ length: 10 }, (_, i) => post(co2.id, { kind: 'INSURANCE', name: 'BHXH đồng thời', effectiveFrom: `2026-01-${String(i + 1).padStart(2, '0')}` })));
    expect(res.map((x) => x.status).sort()).toEqual([201, ...Array(9).fill(409)]);
    expect(r.id).toBeTruthy();
  });

  it('ràng buộc DB độc lập với API: đã xác nhận mà thiếu người/căn cứ, quy tắc sai hình, ngày ngược → bị CSDL từ chối', async () => {
    const ins = (cols: string, vals: any[]) => b.prisma.$executeRawUnsafe(`INSERT INTO tax_obligations ("organizationId","companyId",kind,name,frequency,"dueRule","effectiveFrom","updatedAt"${cols}) VALUES ($1::uuid,$2::uuid,'VAT','DB-test','MONTHLY',$3::jsonb,$4::date,now()${vals.length > 4 ? ',' + vals.slice(4).map((_, i) => `$${i + 5}`).join(',') : ''})`, ...vals);
    const base = (over: any = {}): any[] => [A.orgId, co2.id, JSON.stringify(over.rule ?? rule), over.from ?? '2030-01-01'];
    await expect(ins(`,"ruleStatus"`, [...base(), 'CONFIRMED'])).rejects.toThrow(); // xác nhận khống
    await expect(ins('', base({ rule: { monthsAfterPeriodEnd: 1, day: 45 } }))).rejects.toThrow();
    await expect(ins('', base({ rule: { monthsAfterPeriodEnd: 'a', day: 1 } }))).rejects.toThrow();
    await expect(ins('', base({ rule: [1, 2] }))).rejects.toThrow();
    await expect(ins(`,"effectiveTo"`, [...base(), '2029-12-31'])).rejects.toThrow();
    await expect(ins('', [A.orgId, '00000000-0000-4000-8000-000000000000', JSON.stringify(rule), '2030-01-01'])).rejects.toThrow(); // khóa ngoại công ty
    await expect(ins('', [B.orgId, co2.id, JSON.stringify(rule), '2030-01-01'])).rejects.toThrow(); // công ty của tổ chức khác
    await expect(b.prisma.$executeRawUnsafe(`UPDATE tax_obligations SET kind='LUAT_BIA' WHERE "companyId"=$1::uuid`, co2.id)).rejects.toThrow();
  });

  it('phân quyền & phạm vi dữ liệu: ngoài phạm vi → 404, nhân viên chỉ xem, tổ chức khác không đụng được, doanh nghiệp khóa không sửa được', async () => {
    const r = (await post(co.id, { kind: 'FCT', name: 'Nhà thầu phạm vi' }).expect(201)).body;
    // nhân viên được gán doanh nghiệp: xem được, không tạo/xác nhận được
    expect((await b.http().get(`/api/companies/${co.id}/obligations`).set(auth(staff.token)).expect(200)).body.length).toBeGreaterThan(0);
    await post(co.id, { name: 'NV tự tạo' }, staff.token).expect(403);
    await act(r.id, 'confirm', { legalBasis: 'x' }, staff.token).expect(403);
    // doanh nghiệp không được gán → 404 (không lộ sự tồn tại)
    await b.http().get(`/api/companies/${co2.id}/obligations`).set(auth(staff.token)).expect(404);
    const other = (await b.http().get('/api/obligations').set(auth(A.admin)).expect(200)).body.items.find((x: any) => x.companyId === co2.id);
    await b.http().get(`/api/obligations/${other.id}`).set(auth(staff.token)).expect(404);
    expect((await b.http().get('/api/obligations?pageSize=200').set(auth(staff.token)).expect(200)).body.items.every((x: any) => x.companyId === co.id)).toBe(true);
    // quản lý (phạm vi TEAM, chưa thuộc team nào) không thấy doanh nghiệp nào → 404
    await post(co.id, { name: 'QL ngoài phạm vi' }, mgr.token).expect(404);
    // tổ chức khác
    await b.http().get(`/api/obligations/${r.id}`).set(auth(B.admin)).expect(404);
    await act(r.id, 'confirm', { legalBasis: 'x' }, B.admin).expect(404);
    await b.http().delete(`/api/obligations/${r.id}`).set(auth(B.admin)).expect(404);
    await b.http().get(`/api/companies/${co.id}/obligations`).set(auth(B.admin)).expect(404);
    await post(co.id, { name: 'Tổ chức lạ' }, B.admin).expect(404);
    // doanh nghiệp bị khóa
    const lockedCo = await createCompany(b, A.admin);
    await b.http().post(`/api/companies/${lockedCo.id}/lock`).set(auth(A.admin)).expect(201);
    await post(lockedCo.id).expect(403);
  });

  it('danh sách toàn hệ thống có lọc/phân trang; xóa mềm; nhật ký ghi đủ thao tác', async () => {
    const list = (await b.http().get('/api/obligations?kind=VAT&pageSize=2&page=1').set(auth(A.admin)).expect(200)).body;
    expect(list.items.every((x: any) => x.kind === 'VAT' && x.company?.name)).toBe(true); expect(list.total).toBeGreaterThanOrEqual(2); expect(list.items.length).toBeLessThanOrEqual(2);
    expect((await b.http().get('/api/obligations?ruleStatus=CONFIRMED').set(auth(A.admin)).expect(200)).body.items.every((x: any) => x.ruleStatus === 'CONFIRMED')).toBe(true);
    await b.http().get('/api/obligations?kind=BAY').set(auth(A.admin)).expect(400);
    const r = (await post(co.id, { kind: 'OTHER', name: 'Sẽ xóa' }).expect(201)).body;
    await b.http().delete(`/api/obligations/${r.id}`).set(auth(A.admin)).expect(200);
    await b.http().get(`/api/obligations/${r.id}`).set(auth(A.admin)).expect(404);
    const acts = (await b.prisma.auditLog.findMany({ where: { organizationId: A.orgId, entityType: 'tax_obligation' }, select: { action: true } })).map((x) => x.action);
    for (const a of ['tax_obligation.create', 'tax_obligation.confirm', 'tax_obligation.revise', 'tax_obligation.end', 'tax_obligation.delete', 'tax_obligation.update']) expect(acts).toContain(a);
    expect((await b.http().get('/api/obligations/kinds').set(auth(staff.token)).expect(200)).body.kinds.map((k: any) => k.key)).toContain('VAT');
  });
  it('sao lưu & khôi phục: nghĩa vụ (kể cả chuỗi sửa đổi) được sao lưu, khôi phục đúng thứ tự khóa ngoại và lấy lại dòng đã xóa cứng', async () => {
    const c = await createCompany(b, A.admin);
    const r = (await post(c.id, { kind: 'VAT', name: 'Sao lưu', effectiveFrom: '2026-01-01', legalBasis: 'Căn cứ 1' }).expect(201)).body;
    await act(r.id, 'confirm').expect(201);
    const n = (await act(r.id, 'revise', { effectiveFrom: '2027-01-01', dueRule: { monthsAfterPeriodEnd: 2, day: 15 } }).expect(201)).body;
    const bk = (await b.http().post('/api/backups').set(auth(A.admin)).send({ scope: 'COMPANY', companyIds: [c.id] }).expect(201)).body;
    const done = (await b.http().get(`/api/backups/${bk.id}`).set(auth(A.admin)).expect(200)).body;
    expect(done.status).toBe('COMPLETED'); expect(done.stats.tax_obligations).toBe(2);
    await b.prisma.$executeRawUnsafe(`UPDATE tax_obligations SET "supersedesId" = NULL WHERE id = $1::uuid`, n.id);
    await b.prisma.$executeRawUnsafe(`DELETE FROM tax_obligations WHERE "companyId" = $1::uuid`, c.id);
    await b.http().post(`/api/backups/${bk.id}/restore`).set(auth(A.admin)).send({ confirm: true }).expect(201);
    const back = await b.prisma.taxObligation.findMany({ where: { companyId: c.id }, orderBy: { effectiveFrom: 'asc' } });
    expect(back.map((x) => x.id)).toEqual([r.id, n.id]); expect(back[1].supersedesId).toBe(r.id); expect(back[0].ruleStatus).toBe('CONFIRMED'); expect(back[0].legalBasis).toBe('Căn cứ 1');
  });
});
