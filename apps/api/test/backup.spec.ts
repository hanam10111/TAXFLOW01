import { auth, bootApp, Boot, createCompany, createOrg, createStaff, ensurePeriod, login, taskType } from './helpers';
import { addDays, todayIn } from '@taxflow/shared';

describe('Backup / Restore', () => {
  let b: Boot; let orgId: string; let admin: string; let nv: { token: string };
  const today = todayIn('Asia/Ho_Chi_Minh');
  beforeAll(async () => { b = await bootApp(); const o = await createOrg(b); orgId = o.org.id; admin = await login(b, o.adminEmail); nv = await createStaff(b, orgId, admin, 'STAFF'); });
  afterAll(async () => { await b.app.close(); });

  it('sao lưu theo doanh nghiệp, khôi phục dữ liệu bị xóa/sửa, tự tạo bản an toàn, rollback khi lỗi', async () => {
    const tt = await taskType(b, orgId); const per = await ensurePeriod(b, admin, 'MONTH', 2026, 10);
    const c1 = await createCompany(b, admin); const c2 = await createCompany(b, admin);
    const mk = (companyId: string, title: string) => b.http().post('/api/tasks').set(auth(admin)).send({ title, companyId, periodId: per.id, taskTypeId: tt.id, deadline: addDays(today, 10) }).expect(201).then((r) => r.body);
    const t1 = await mk(c1.id, 'Việc gốc 1'); await mk(c2.id, 'Việc DN2');
    await b.http().post('/api/backups').set(auth(nv.token)).send({ scope: 'ALL' }).expect(403);
    await b.http().post('/api/backups').set(auth(admin)).send({ scope: 'COMPANY', companyIds: [] }).expect(400);
    const bk = (await b.http().post('/api/backups').set(auth(admin)).send({ scope: 'COMPANY', companyIds: [c1.id] }).expect(201)).body;
    const done = (await b.http().get(`/api/backups/${bk.id}`).set(auth(admin)).expect(200)).body;
    expect(done.status).toBe('COMPLETED'); expect(done.stats.companies).toBe(1); expect(done.stats.tasks).toBe(1); expect(done.sizeBytes).toBeGreaterThan(100);
    const dl = await b.http().get(`/api/backups/${bk.id}/download`).set(auth(admin)).expect(200); expect(dl.headers['content-type']).toContain('gzip');

    // phá hoại: sửa tiêu đề, xóa mềm công ty, xóa cứng việc
    await b.prisma.task.update({ where: { id: t1.id }, data: { title: 'ĐÃ BỊ SỬA' } });
    await b.prisma.company.update({ where: { id: c1.id }, data: { deletedAt: new Date() } });
    const pv = (await b.http().get(`/api/backups/${bk.id}/preview`).set(auth(admin)).expect(200)).body;
    expect(pv.tables.find((t: any) => t.table === 'tasks').changed).toBe(1); expect(pv.tables.find((t: any) => t.table === 'companies').changed).toBe(1);
    await b.http().post(`/api/backups/${bk.id}/restore`).set(auth(admin)).send({ confirm: false }).expect(400);
    const r = (await b.http().post(`/api/backups/${bk.id}/restore`).set(auth(admin)).send({ confirm: true, mode: 'overwrite' }).expect(201)).body;
    expect(r.safetyBackupId).toBeTruthy();
    expect((await b.prisma.task.findUniqueOrThrow({ where: { id: t1.id } })).title).toBe('Việc gốc 1');
    expect((await b.prisma.company.findUniqueOrThrow({ where: { id: c1.id } })).deletedAt).toBeNull();
    expect((await b.prisma.task.count({ where: { companyId: c2.id } }))).toBe(1); // DN khác không bị đụng
    expect((await b.http().get(`/api/backups/${r.safetyBackupId}`).set(auth(admin)).expect(200)).body.status).toBe('COMPLETED');
    expect(await b.prisma.auditLog.count({ where: { organizationId: orgId, action: 'backup.restore' } })).toBe(1);

    // chế độ "missing": khôi phục dòng đã bị xóa cứng nhưng KHÔNG ghi đè dòng đang có
    await b.prisma.task.update({ where: { id: t1.id }, data: { title: 'Sửa hợp lệ sau backup' } });
    await b.prisma.$executeRawUnsafe(`DELETE FROM task_events WHERE "taskId"=$1::uuid`, t1.id);
    await b.http().post(`/api/backups/${bk.id}/restore`).set(auth(admin)).send({ confirm: true }).expect(201);
    expect((await b.prisma.task.findUniqueOrThrow({ where: { id: t1.id } })).title).toBe('Sửa hợp lệ sau backup');
    expect(await b.prisma.taskEvent.count({ where: { taskId: t1.id } })).toBeGreaterThan(0);

    // sai checksum → từ chối, dữ liệu không đổi
    const rec = await b.prisma.backup.findUniqueOrThrow({ where: { id: bk.id } });
    await b.prisma.backup.update({ where: { id: bk.id }, data: { stats: { ...(rec.stats as any), sha256: 'bad' } } });
    await b.http().post(`/api/backups/${bk.id}/restore`).set(auth(admin)).send({ confirm: true }).expect(400);
  });

  it('Đợt 7: việc tạo từ nghĩa vụ vẫn khôi phục được sau khi mất cả việc lẫn nghĩa vụ (thứ tự bảng đúng, giữ liên kết)', async () => {
    const tt = await taskType(b, orgId); const per = await ensurePeriod(b, admin, 'MONTH', 2026, 2); const co = await createCompany(b, admin);
    const ob = (await b.http().post(`/api/companies/${co.id}/obligations`).set(auth(admin)).send({ kind: 'VAT', name: 'GTGT sao lưu', frequency: 'MONTHLY', dueRule: { monthsAfterPeriodEnd: 1, day: 20 }, effectiveFrom: '2026-01-01', taskTypeId: tt.id, legalBasis: 'Căn cứ thử nghiệm' }).expect(201)).body;
    await b.http().post(`/api/obligations/${ob.id}/confirm`).set(auth(admin)).send({}).expect(201);
    await b.http().post('/api/obligations/generate-tasks').set(auth(admin)).send({ periodId: per.id, companyId: co.id }).expect(201);
    const task = await b.prisma.task.findFirstOrThrow({ where: { obligationId: ob.id } });
    const bk = (await b.http().post('/api/backups').set(auth(admin)).send({ scope: 'COMPANY', companyIds: [co.id] }).expect(201)).body;
    expect((await b.http().get(`/api/backups/${bk.id}`).set(auth(admin)).expect(200)).body.status).toBe('COMPLETED');
    await b.prisma.task.deleteMany({ where: { companyId: co.id } }); await b.prisma.taxObligation.deleteMany({ where: { companyId: co.id } });
    await b.http().post(`/api/backups/${bk.id}/restore`).set(auth(admin)).send({ confirm: true, mode: 'missing' }).expect(201);
    expect((await b.prisma.task.findUniqueOrThrow({ where: { id: task.id } })).obligationId).toBe(ob.id);
    expect(await b.prisma.taxObligation.count({ where: { id: ob.id } })).toBe(1);
  });
  it('khôi phục lỗi (tham chiếu nhân viên đã xóa) → rollback toàn bộ; tenant khác không truy cập được', async () => {
    const tt = await taskType(b, orgId); const per = await ensurePeriod(b, admin, 'MONTH', 2026, 11);
    const worker = await createStaff(b, orgId, admin, 'STAFF');
    const c = await createCompany(b, admin, { members: [{ userId: worker.id, memberRole: 'PRIMARY' }] });
    await b.http().post('/api/tasks').set(auth(admin)).send({ title: 'Việc có người', companyId: c.id, periodId: per.id, taskTypeId: tt.id, deadline: addDays(today, 5), assigneeId: worker.id }).expect(201);
    const bk = (await b.http().post('/api/backups').set(auth(admin)).send({ scope: 'COMPANY', companyIds: [c.id] }).expect(201)).body;
    await b.prisma.$executeRawUnsafe(`DELETE FROM tasks WHERE "companyId"=$1::uuid`, c.id);
    await b.prisma.$executeRawUnsafe(`DELETE FROM company_members WHERE "companyId"=$1::uuid`, c.id);
    await b.prisma.user.delete({ where: { id: worker.id } }).catch(async () => { await b.prisma.$executeRawUnsafe(`UPDATE users SET "deletedAt"=now() WHERE id=$1::uuid`, worker.id); });
    const still = await b.prisma.user.count({ where: { id: worker.id } });
    expect(still).toBe(0); // nhân viên đã bị xóa cứng → bản sao lưu tham chiếu tới người không còn tồn tại
    await b.http().post(`/api/backups/${bk.id}/restore`).set(auth(admin)).send({ confirm: true }).expect(400);
    expect(await b.prisma.task.count({ where: { companyId: c.id } })).toBe(0); // rollback: không còn dữ liệu dở dang
    expect(await b.prisma.company.count({ where: { id: c.id } })).toBe(1);
    const o2 = await createOrg(b); const a2 = await login(b, o2.adminEmail);
    await b.http().get(`/api/backups/${bk.id}`).set(auth(a2)).expect(404);
    await b.http().post(`/api/backups/${bk.id}/restore`).set(auth(a2)).send({ confirm: true }).expect(404);
    await b.http().get(`/api/backups/${bk.id}/download`).set(auth(a2)).expect(404);
  });
});
