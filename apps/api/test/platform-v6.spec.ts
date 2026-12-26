/**
 * V6 – Xóa vĩnh viễn tổ chức có kiểm soát, và đồng ý (lại) điều khoản.
 */
import { hash } from '@node-rs/argon2';
import { existsSync } from 'fs';
import * as path from 'path';
import { tmpdir } from 'os';
import { Boot, PASSWORD, auth, bootApp, createCompany, createOrg, createStaff, ensurePeriod, login, taskType, uniq } from './helpers';
import { ARGON } from '../src/modules/organizations/organizations.service';
import { LEGAL_VERSION } from '../src/modules/legal/legal.content';

describe('V6: xóa tổ chức & đồng ý điều khoản', () => {
  let b: Boot; let pt: string; let paId: string;
  const post = (p: string, t: string, body: object = {}) => b.http().post(`/api${p}`).set(auth(t)).send(body);
  const get = (p: string, t: string) => b.http().get(`/api${p}`).set(auth(t));

  beforeAll(async () => {
    b = await bootApp();
    const email = `${uniq('pa')}@test.local`;
    paId = (await b.prisma.platformAdmin.create({ data: { email, fullName: 'PA Purge', passwordHash: await hash(PASSWORD, ARGON) } })).id;
    pt = (await b.http().post('/api/platform-admin/auth/login').send({ email, password: PASSWORD }).expect(200)).body.accessToken;
    await b.prisma.plan.upsert({ where: { key: 'starter' }, update: { isActive: true }, create: { key: 'starter', name: 'Starter', priceMonthly: 490000, priceYearly: 4900000, limits: {}, features: [] } });
  }, 60_000);
  afterAll(async () => { delete process.env.PURGE_MIN_SUSPENDED_DAYS; await b.app.close(); });

  async function seed() {
    const o = await createOrg(b); const ad = await login(b, o.adminEmail);
    const c = await createCompany(b, ad); const p = await ensurePeriod(b, ad, 'MONTH', 2026, 8); const tt = await taskType(b, o.org.id);
    const t = await post('/tasks', ad, { companyId: c.id, periodId: p.id, taskTypeId: tt.id, deadline: '2026-09-20', title: 'Việc' }).expect(201);
    const cm = await post(`/tasks/${t.body.id}/comments`, ad, { body: 'bình luận' }).expect(201);
    await post(`/tasks/${t.body.id}/comments`, ad, { body: 'trả lời', parentId: cm.body.id });
    await post('/tags', ad, { name: uniq('tag'), color: '#ff0000' }); await post('/teams', ad, { name: uniq('Team') });
    await post('/deadlines', ad, { title: 'Mốc', dueDate: '2026-10-10', companyId: c.id });
    await post('/requests', ad, { companyId: c.id, requesterName: 'Khách', title: 'Yêu cầu', content: 'x' });
    await b.http().post('/api/documents/upload').set(auth(ad)).field('companyId', c.id).attach('files', Buffer.from('%PDF-1.4\npurge\n%%EOF'), 'p.pdf').expect(201);
    await post('/support/tickets', ad, { subject: 'Phiếu', description: 'Nội dung phiếu' }).expect(201);
    await post('/report-schedules', ad, { name: 'Lịch', frequency: 'WEEKLY', dayOfWeek: 1, hour: 8 }).expect(201);
    await post('/kb/articles', ad, { title: 'Bài', body: 'x', published: true }).expect(201);
    const dep = await post('/departments', ad, { name: uniq('Phòng') }).expect(201);
    await post('/departments', ad, { name: uniq('Tổ'), parentId: dep.body.id });
    await post(`/companies/${c.id}/obligations`, ad, { kind: 'VAT', name: 'GTGT', frequency: 'MONTHLY', dueRule: { monthsAfterPeriodEnd: 1, day: 20 }, effectiveFrom: '2026-01-01' }).expect(201);
    const staff = await createStaff(b, o.org.id, ad, 'STAFF');
    // vòng khóa ngoại phòng ban ↔ người dùng
    const owner = await b.prisma.user.findFirstOrThrow({ where: { organizationId: o.org.id, email: o.adminEmail } });
    await b.prisma.department.update({ where: { id: dep.body.id }, data: { headUserId: owner.id } });
    await b.prisma.user.update({ where: { id: owner.id }, data: { departmentId: dep.body.id } });
    return { orgId: o.org.id, name: o.org.name, admin: ad, staff: staff.token };
  }

  async function rowCounts(orgId: string) {
    const tabs = await b.prisma.$queryRawUnsafe<{ table_name: string }[]>(`SELECT table_name FROM information_schema.columns WHERE table_schema=current_schema() AND column_name='organizationId'`);
    const out: Record<string, number> = {};
    for (const { table_name } of tabs) {
      const [r] = await b.prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "${table_name}" WHERE "organizationId"::text = $1`, orgId);
      if (r.n) out[table_name] = r.n;
    }
    return out;
  }

  it('rào chắn đầy đủ rồi mới xóa; xóa sạch đúng một tổ chức, không đụng tổ chức khác; nhật ký vẫn chỉ-ghi-thêm', async () => {
    const A = await seed(); const B = await seed();
    const bBefore = await rowCounts(B.orgId);
    expect(Object.keys(await rowCounts(A.orgId)).length).toBeGreaterThan(20);
    const body = () => ({ confirmName: A.name, reason: 'Khách yêu cầu xóa theo phiếu HT-1', password: PASSWORD });
    const url = `/platform-admin/organizations/${A.orgId}`;

    await get(`${url}/purge-preview`, A.admin).expect(401);                         // người dùng tổ chức không dùng được
    await post(`${url}/purge`, A.admin, body()).expect(401);
    let pv = (await get(`${url}/purge-preview`, pt).expect(200)).body;
    expect(pv.canPurge).toBe(false); expect(pv.blockers.join(' ')).toMatch(/tạm ngưng/);
    await post(`${url}/purge`, pt, body()).expect(409);
    await post(`${url}/suspend`, pt, { reason: 'Chuẩn bị xóa theo yêu cầu' }).expect(200);
    delete process.env.PURGE_MIN_SUSPENDED_DAYS;
    pv = (await get(`${url}/purge-preview`, pt)).body; expect(pv.blockers.join(' ')).toMatch(/7 ngày/);
    await post(`${url}/purge`, pt, body()).expect(409);
    process.env.PURGE_MIN_SUSPENDED_DAYS = '0';
    const inv = (await post(`${url}/invoices`, pt, { planKey: 'starter', billingCycle: 'MONTHLY' }).expect(201)).body;
    expect((await get(`${url}/purge-preview`, pt)).body.blockers.join(' ')).toMatch(/hóa đơn chờ/);
    await post(`${url}/invoices/${inv.id}/void`, pt, { reason: 'xóa' }).expect(200);
    await post(`${url}/purge`, pt, { ...body(), confirmName: 'sai tên' }).expect(400);
    await post(`${url}/purge`, pt, { ...body(), reason: 'ngắn' }).expect(400);
    expect((await post(`${url}/purge`, pt, { ...body(), password: 'SaiMatKhau123' }).expect(401)).body.code).toBe('REAUTH_FAILED');
    expect((await b.prisma.organization.count({ where: { id: A.orgId } }))).toBe(1);

    const versions = await b.prisma.documentVersion.findMany({ where: { organizationId: A.orgId } });
    const files = versions.map((v) => path.resolve(process.env.STORAGE_LOCAL_DIR ?? './storage', v.storageKey));
    expect(files.length).toBeGreaterThan(0); expect(files.every((f) => existsSync(f))).toBe(true);

    const r = (await post(`${url}/purge`, pt, body()).expect(200)).body;
    expect(r).toMatchObject({ ok: true, filesFailed: 0 }); expect(r.deleted.companies).toBe(1);
    expect(await rowCounts(A.orgId)).toEqual({});
    expect(await b.prisma.organization.count({ where: { id: A.orgId } })).toBe(0);
    expect(files.some((f) => existsSync(f))).toBe(false);
    expect(r.taxaiQueued).toBe(true);                                              // yêu cầu xóa dữ liệu TaxAI cho worker
    expect(existsSync(path.join(process.env.TOOLS_DATA_DIR || path.join(tmpdir(), 'taxflow-tools'), 'purge', `${A.orgId}.json`))).toBe(true);
    await get('/companies', A.admin).expect(401);
    const log = await b.prisma.platformAuditLog.findFirstOrThrow({ where: { action: 'platform.org_purge', targetId: A.orgId } });
    expect((log.meta as any).invoices[0].number).toBe(inv.number); expect(log.summary).toContain(A.name); expect(log.adminId).toBe(paId);

    // tổ chức B nguyên vẹn; nhật ký của B vẫn không sửa/xóa được
    expect(await rowCounts(B.orgId)).toEqual(bBefore);
    await get('/companies', B.admin).expect(200);
    await expect(b.prisma.$executeRawUnsafe(`DELETE FROM audit_logs WHERE "organizationId" = $1::uuid`, B.orgId)).rejects.toThrow(/chỉ-ghi-thêm/);
    await expect(b.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('taxflow.purge_org', ${A.orgId}, true)`;   // cờ của tổ chức khác không mở được nhật ký B
      await tx.$executeRawUnsafe(`DELETE FROM audit_logs WHERE "organizationId" = $1::uuid`, B.orgId);
    })).rejects.toThrow(/chỉ-ghi-thêm/);
    await expect(b.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('taxflow.purge_org', ${B.orgId}, true)`;    // cờ cũng không cho SỬA
      await tx.$executeRawUnsafe(`UPDATE audit_logs SET summary = 'x' WHERE "organizationId" = $1::uuid`, B.orgId);
    })).rejects.toThrow(/chỉ-ghi-thêm/);
    await get(`${url}/purge-preview`, pt).expect(404);
  }, 120_000);

  it('đồng ý điều khoản: chỉ tổ chức thuê bao bị hỏi; chỉ người quản lý gói được đồng ý; đúng phiên bản', async () => {
    const o = await createOrg(b); const ad = await login(b, o.adminEmail);
    expect((await get('/billing/status', ad).expect(200)).body.termsRequired).toBe(false);      // bản tự quản
    await b.http().put(`/api/platform-admin/organizations/${o.org.id}/subscription`).set(auth(pt)).send({ planKey: 'starter', status: 'ACTIVE' }).expect(200);
    expect((await get('/billing/status', ad)).body).toMatchObject({ termsRequired: true, termsVersion: LEGAL_VERSION });
    const staff = await createStaff(b, o.org.id, ad, 'STAFF');
    await post('/billing/accept-terms', staff.token, { version: LEGAL_VERSION }).expect(403);
    await post('/billing/accept-terms', ad, { version: '2000-01-01' }).expect(400);
    await post('/billing/accept-terms', ad, { version: LEGAL_VERSION }).expect(200);
    expect((await get('/billing/status', ad)).body.termsRequired).toBe(false);
    const org = await b.prisma.organization.findUniqueOrThrow({ where: { id: o.org.id } });
    expect(org.termsVersion).toBe(LEGAL_VERSION);
    expect(await b.prisma.auditLog.count({ where: { organizationId: o.org.id, action: 'org.terms_accept' } })).toBe(1);
  });
});
