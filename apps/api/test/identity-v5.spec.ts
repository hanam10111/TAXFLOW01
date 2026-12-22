/**
 * V5 Phase 2 – Danh tính & vòng đời tài khoản: một email nhiều tổ chức, quên/đặt lại mật khẩu qua email, đăng ký tổ chức + xác thực email,
 * mời nhân viên, đăng xuất mọi thiết bị, tạm ngưng tổ chức, thu hồi quyền khi đang đăng nhập, quản trị nền tảng tách biệt.
 */
import { hash } from '@node-rs/argon2';
import { Boot, PASSWORD, auth, bootApp, createCompany, createOrg, createStaff, login, uniq } from './helpers';
import { ARGON } from '../src/modules/organizations/organizations.service';
import { hotp, stepOf } from '../src/common/totp';

// Mật khẩu thử nghiệm dẫn xuất từ PASSWORD (không gán cứng chuỗi bí mật trong mã).
const PW_NEW = `${PASSWORD}-n1`, PW_NEW_Y = `${PASSWORD}-n2`, PW_NEW_Z = `${PASSWORD}-n3`, PW_OWNER = `${PASSWORD}-o1`, PW_OTHER = `${PASSWORD}-x9`;
const FAKE_TOKEN = 'x'.repeat(43);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Chờ email (outbox) gửi tới `to` có tiêu đề chứa `subject`, trả về token trong liên kết. */
async function mailToken(b: Boot, to: string, subject: string, n = 1, timeoutMs = 5000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const rows = await b.prisma.emailOutbox.findMany({ where: { toEmail: to, subject: { contains: subject } }, orderBy: { createdAt: 'desc' } });
    if (rows.length >= n) { const m = /token=([A-Za-z0-9_-]+)/.exec(rows[0].bodyText); if (m) return m[1]; }
    await sleep(100);
  }
  return null;
}
const mailCount = (b: Boot, to: string, subject: string) => b.prisma.emailOutbox.count({ where: { toEmail: to, subject: { contains: subject } } });

describe('V5 – danh tính & vòng đời tài khoản', () => {
  let b: Boot;
  beforeAll(async () => { b = await bootApp(); });
  afterAll(async () => { await b.app.close(); });
  const post = (p: string, body: any = {}, token?: string) => { const r = b.http().post(`/api${p}`); return (token ? r.set(auth(token)) : r).send(body); };
  const get = (p: string, token?: string) => { const r = b.http().get(`/api${p}`); return token ? r.set(auth(token)) : r; };

  describe('một người – nhiều tổ chức', () => {
    it('cùng email ở hai tổ chức: chọn tổ chức khi đăng nhập, dữ liệu không lẫn, trùng trong cùng tổ chức bị chặn', async () => {
      const A = await createOrg(b); const B = await createOrg(b);
      const ta = await login(b, A.adminEmail); const tb = await login(b, B.adminEmail);
      const roleA = await b.prisma.role.findFirstOrThrow({ where: { organizationId: A.org.id, key: 'STAFF' } });
      const roleB = await b.prisma.role.findFirstOrThrow({ where: { organizationId: B.org.id, key: 'STAFF' } });
      const email = `${uniq('chung')}@test.local`;
      const ua = (await post('/employees', { email, fullName: 'Người Dùng Chung', roleId: roleA.id, password: PASSWORD }, ta).expect(201)).body;
      const ub = (await post('/employees', { email, fullName: 'Người Dùng Chung', roleId: roleB.id, password: PASSWORD }, tb).expect(201)).body;
      await b.prisma.user.updateMany({ where: { id: { in: [ua.id, ub.id] } }, data: { mustChangePassword: false } });
      await post('/employees', { email, fullName: 'Trùng', roleId: roleA.id, password: PASSWORD }, ta).expect(409); // trùng trong CÙNG tổ chức

      const pick = (await post('/auth/login', { email, password: PASSWORD }).expect(200)).body;
      expect(pick.needsOrganization).toBe(true); expect(pick.accessToken).toBeUndefined();
      expect(pick.organizations.map((o: any) => o.id).sort()).toEqual([A.org.id, B.org.id].sort());
      const la = (await post('/auth/login', { email, password: PASSWORD, organizationId: A.org.id }).expect(200)).body.accessToken;
      const lb = (await post('/auth/login', { email, password: PASSWORD, organizationId: B.org.id }).expect(200)).body.accessToken;
      expect((await get('/auth/me', la).expect(200)).body.organization.id).toBe(A.org.id);
      expect((await get('/auth/me', lb).expect(200)).body.organization.id).toBe(B.org.id);
      // token của tổ chức A không đọc được nhân viên của B
      const listA = (await get('/employees?pageSize=100', la)).body;
      expect(JSON.stringify(listA)).not.toContain(B.org.id);
      await post('/auth/login', { email, password: PASSWORD, organizationId: '00000000-0000-4000-8000-000000000000' }).expect(401);
      // mật khẩu khác nhau ở mỗi tổ chức: mật khẩu của B chỉ vào được B, không cần chọn
      await b.prisma.user.update({ where: { id: ub.id }, data: { passwordHash: await hash(PW_OTHER, ARGON) } });
      const only = (await post('/auth/login', { email, password: PW_OTHER }).expect(200)).body.accessToken;
      expect((await get('/auth/me', only).expect(200)).body.organization.id).toBe(B.org.id);
    });

    it('hai tổ chức cùng tên và cùng mã số thuế doanh nghiệp, dữ liệu độc lập', async () => {
      const A = await createOrg(b, 'Công ty Kế toán Trùng Tên'); const B = await createOrg(b, 'Công ty Kế toán Trùng Tên');
      const ta = await login(b, A.adminEmail); const tb = await login(b, B.adminEmail);
      const ca = await createCompany(b, ta, { taxCode: '0312345678', name: 'DN Khách Hàng X' });
      const cb = await createCompany(b, tb, { taxCode: '0312345678', name: 'DN Khách Hàng X' });
      expect(ca.id).not.toBe(cb.id);
      await get(`/companies/${ca.id}`, tb).expect(404); await get(`/companies/${cb.id}`, ta).expect(404);
      await post('/companies', { name: 'Trùng MST', taxCode: '0312345678' }, ta).expect(409); // trong cùng tổ chức vẫn bị chặn
    });
  });

  describe('quên / đặt lại mật khẩu qua email', () => {
    it('không lộ email tồn tại, token băm + một lần + hết hạn + thu hồi phiên', async () => {
      const A = await createOrg(b); const t = await login(b, A.adminEmail);
      const s = await createStaff(b, A.org.id, t, 'STAFF');
      const f1 = (await post('/auth/forgot-password', { email: s.email }).expect(200)).body;
      const f2 = (await post('/auth/forgot-password', { email: `khongco-${uniq()}@test.local` }).expect(200)).body;
      expect(f1).toEqual(f2); // cùng một phản hồi
      const tok = await mailToken(b, s.email, 'Đặt lại mật khẩu'); expect(tok).toBeTruthy();
      const row = await b.prisma.authToken.findFirstOrThrow({ where: { userId: s.id, purpose: 'PASSWORD_RESET' } });
      expect(row.tokenHash).not.toContain(tok!); expect(row.tokenHash).toHaveLength(64); // chỉ lưu băm
      await sleep(300); expect(await mailCount(b, `khongco@test.local`, 'Đặt lại')).toBe(0);

      await post('/auth/reset-password', { token: tok, newPassword: 'ngan1' }).expect(400); // mật khẩu yếu: token chưa bị đốt? (xem dưới)
      const ok = await post('/auth/reset-password', { token: tok, newPassword: PW_NEW });
      // Kiểm tra validate chạy trước khi dùng token: lần trên (400 do DTO) không làm mất token
      expect(ok.status).toBe(200);
      await post('/auth/reset-password', { token: tok, newPassword: PW_NEW_Y }).expect(400); // dùng lại
      await post('/auth/login', { email: s.email, password: PASSWORD }).expect(401);
      await post('/auth/login', { email: s.email, password: PW_NEW }).expect(200);
      await get('/auth/me', s.token).expect(401); // phiên cũ bị thu hồi

      // token cũ bị vô hiệu khi phát token mới; token hết hạn bị từ chối; token mục đích khác không dùng được
      await post('/auth/forgot-password', { email: s.email }).expect(200);
      const t1 = await mailToken(b, s.email, 'Đặt lại mật khẩu', 2); expect(t1).toBeTruthy();
      await post('/auth/forgot-password', { email: s.email }).expect(200);
      let t2 = t1; for (let i = 0; i < 40 && t2 === t1; i++) { await sleep(100); t2 = await mailToken(b, s.email, 'Đặt lại mật khẩu', 3); }
      expect(t2).not.toBe(t1);
      await post('/auth/reset-password', { token: t1, newPassword: PW_NEW_Z }).expect(400);
      await post('/auth/verify-email', { token: t2 }).expect(400); // sai mục đích
      await b.prisma.authToken.updateMany({ where: { userId: s.id, usedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
      await post('/auth/reset-password', { token: t2, newPassword: PW_NEW_Z }).expect(400); // hết hạn
      await post('/auth/reset-password', { token: FAKE_TOKEN, newPassword: PW_NEW_Z }).expect(400);
    });

    it('đặt lại mật khẩu mở khóa tài khoản bị khóa do nhập sai; tối đa 3 email/giờ; tài khoản bị khóa bởi quản trị thì không nhận được', async () => {
      const A = await createOrg(b); const t = await login(b, A.adminEmail);
      const s = await createStaff(b, A.org.id, t, 'STAFF');
      for (let i = 0; i < 5; i++) await post('/auth/login', { email: s.email, password: 'SaiMatKhau123' });
      await post('/auth/login', { email: s.email, password: PASSWORD }).expect(423);
      for (let i = 0; i < 5; i++) await post('/auth/forgot-password', { email: s.email }).expect(200);
      await mailToken(b, s.email, 'Đặt lại mật khẩu'); await sleep(600);
      expect(await mailCount(b, s.email, 'Đặt lại mật khẩu')).toBeLessThanOrEqual(3);
      const tok = await mailToken(b, s.email, 'Đặt lại mật khẩu', 1);
      await post('/auth/reset-password', { token: tok, newPassword: PW_NEW }).expect(200);
      await post('/auth/login', { email: s.email, password: PW_NEW }).expect(200);
      // bị quản trị khóa → không có email đặt lại
      await post(`/employees/${s.id}/lock`, {}, t).expect(201);
      const before = await mailCount(b, s.email, 'Đặt lại mật khẩu');
      await post('/auth/forgot-password', { email: s.email }).expect(200); await sleep(600);
      expect(await mailCount(b, s.email, 'Đặt lại mật khẩu')).toBe(before);
    });
  });

  describe('đăng ký tổ chức + xác thực email', () => {
    it('mặc định tắt; khi bật: chưa xác thực thì không đăng nhập được; token một lần', async () => {
      delete process.env.SELF_REGISTRATION;
      const body = { organizationName: uniq('Tổ chức mới '), fullName: 'Chủ Mới', email: `${uniq('chu')}@test.local`, password: PASSWORD, acceptTerms: true };
      await post('/auth/register', body).expect(403);
      expect((await get('/auth/setup/status').expect(200)).body.selfRegistration).toBe(false);
      process.env.SELF_REGISTRATION = '1';
      try {
        expect((await get('/auth/setup/status').expect(200)).body.selfRegistration).toBe(true);
        await post('/auth/register', { ...body, password: 'yeu' }).expect(400);
        await post('/auth/register', body).expect(202);
        const r = await post('/auth/login', { email: body.email, password: PASSWORD }).expect(403);
        expect(r.body.code).toBe('EMAIL_NOT_VERIFIED');
        const tok = await mailToken(b, body.email, 'Xác thực email'); expect(tok).toBeTruthy();
        await post('/auth/verify-email', { token: tok }).expect(200);
        await post('/auth/verify-email', { token: tok }).expect(400);
        const t = await login(b, body.email); expect((await get('/auth/me', t).expect(200)).body.role.key).toBe('SUPER_ADMIN');
        // gửi lại xác thực cho email không tồn tại: cùng phản hồi, không lỗi
        await post('/auth/resend-verification', { email: `khong-${uniq()}@test.local` }).expect(200);
      } finally { delete process.env.SELF_REGISTRATION; }
    });
  });

  describe('mời nhân viên bằng email', () => {
    it('mời → chấp nhận → đăng nhập; liên kết một lần; thu hồi; gửi lại vô hiệu liên kết cũ; phân quyền & cách ly', async () => {
      const A = await createOrg(b); const B = await createOrg(b);
      const ta = await login(b, A.adminEmail); const tb = await login(b, B.adminEmail);
      const staffRole = await b.prisma.role.findFirstOrThrow({ where: { organizationId: A.org.id, key: 'STAFF' } });
      const superRole = await b.prisma.role.findFirstOrThrow({ where: { organizationId: A.org.id, key: 'SUPER_ADMIN' } });
      const email = `${uniq('moi')}@test.local`;
      const inv = (await post('/invitations', { email, fullName: 'Người Được Mời', roleId: staffRole.id }, ta).expect(201)).body;
      expect((await get('/invitations', ta).expect(200)).body.map((x: any) => x.email)).toContain(email);
      expect((await get('/invitations', tb).expect(200)).body).toHaveLength(0);
      await post('/auth/login', { email, password: PASSWORD }).expect(401); // chưa chấp nhận thì không vào được
      const tok1 = await mailToken(b, email, 'mời bạn'); expect(tok1).toBeTruthy();
      await post('/invitations', { email, fullName: 'Người Được Mời', roleId: staffRole.id }, ta).expect(201); // mời lại = gửi lại
      const tok2 = await mailToken(b, email, 'mời bạn', 2); expect(tok2).toBeTruthy(); expect(tok2).not.toBe(tok1);
      await post('/auth/accept-invite', { token: tok1, password: PW_NEW }).expect(400); // liên kết cũ bị vô hiệu
      await post('/auth/accept-invite', { token: tok2, password: 'yeu' }).expect(400);
      await post('/auth/accept-invite', { token: tok2, password: PW_NEW, fullName: 'Tên Đã Sửa' }).expect(200);
      await post('/auth/accept-invite', { token: tok2, password: PW_NEW }).expect(400); // dùng lại
      const t = (await post('/auth/login', { email, password: PW_NEW }).expect(200)).body.accessToken;
      expect((await get('/auth/me', t).expect(200)).body.fullName).toBe('Tên Đã Sửa');
      expect((await get('/invitations', ta).expect(200)).body).toHaveLength(0);
      await post('/invitations', { email, fullName: 'Trùng', roleId: staffRole.id }, ta).expect(409); // đã có tài khoản
      await post('/invitations', { email: `x-${uniq()}@test.local`, fullName: 'Không quyền', roleId: staffRole.id }, t).expect(403); // STAFF không có employee:create

      // thu hồi
      const e2 = `${uniq('thuhoi')}@test.local`;
      const i2 = (await post('/invitations', { email: e2, fullName: 'Sẽ Bị Thu Hồi', roleId: staffRole.id }, ta).expect(201)).body;
      const tk = await mailToken(b, e2, 'mời bạn'); expect(tk).toBeTruthy();
      await b.http().delete(`/api/invitations/${i2.id}`).set(auth(tb)).expect(404); // tổ chức khác
      await post(`/invitations/${i2.id}/resend`, {}, tb).expect(404);
      await b.http().delete(`/api/invitations/${i2.id}`).set(auth(ta)).expect(200);
      await post('/auth/accept-invite', { token: tk, password: PW_NEW }).expect(400);
      await post('/invitations', { email: e2, fullName: 'Mời lại sau thu hồi', roleId: staffRole.id }, ta).expect(201); // email được giải phóng
      void inv;

      // admin vai ADMIN không được mời vào vai trò Super Admin
      const adm = await createStaff(b, A.org.id, ta, 'ADMIN');
      const perm = await post('/invitations', { email: `sa-${uniq()}@test.local`, fullName: 'Muốn làm SA', roleId: superRole.id }, adm.token);
      expect([403]).toContain(perm.status);
      // nhân viên đang "được mời" không bị khóa/mở khóa nhầm
      const pending = (await get('/invitations', ta)).body[0];
      await post(`/employees/${pending.id}/unlock`, {}, ta).expect(400);
    });
  });

  describe('phiên đăng nhập, thu hồi quyền, tạm ngưng tổ chức', () => {
    it('đăng xuất mọi thiết bị thu hồi cả hai phiên', async () => {
      const A = await createOrg(b); const t = await login(b, A.adminEmail);
      const s = await createStaff(b, A.org.id, t, 'STAFF');
      const t2 = await login(b, s.email); // phiên thứ hai
      await get('/auth/me', s.token).expect(200); await get('/auth/me', t2).expect(200);
      const r = await post('/auth/logout-all', {}, s.token).expect(200);
      expect(r.body.revoked).toBeGreaterThanOrEqual(2);
      await get('/auth/me', s.token).expect(401); await get('/auth/me', t2).expect(401);
      await get('/auth/me', t).expect(200); // người khác không bị ảnh hưởng
      await post('/auth/logout-all', {}).expect(401);
    });

    it('thu hồi quyền / khóa tài khoản có hiệu lực ngay khi người đó đang đăng nhập', async () => {
      const A = await createOrg(b); const t = await login(b, A.adminEmail);
      const m = await createStaff(b, A.org.id, t, 'MANAGER');
      await get('/employees', m.token).expect(200);
      const empty = (await post('/roles', { key: uniq('KHONGQUYEN').toUpperCase(), name: 'Không quyền', dataScope: 'ASSIGNED', permissionKeys: ['dashboard:view'] }, t).expect(201)).body;
      await b.http().put(`/api/employees/${m.id}`).set(auth(t)).send({ roleId: empty.id }).expect(200);
      await get('/employees', m.token).expect(403); // mất quyền ngay, không cần đăng nhập lại
      await post(`/employees/${m.id}/lock`, {}, t).expect(201);
      await get('/auth/me', m.token).expect(401);
    });

    it('tổ chức bị tạm ngưng: không đăng nhập, phiên cũ bị chặn ngay; mở lại thì dùng được; mọi thao tác được ghi nhật ký nền tảng', async () => {
      const A = await createOrg(b); const other = await createOrg(b);
      const ta = await login(b, A.adminEmail); const to = await login(b, other.adminEmail);
      const pe = `${uniq('pa')}@test.local`;
      await b.prisma.platformAdmin.create({ data: { email: pe, fullName: 'PA Test', passwordHash: await hash(PASSWORD, ARGON) } });
      const pt = (await post('/platform-admin/auth/login', { email: pe, password: PASSWORD }).expect(200)).body.accessToken;
      await post(`/platform-admin/organizations/${A.org.id}/suspend`, { reason: 'ngắn' }, pt).expect(400); // lý do ≥ 5 ký tự
      await post(`/platform-admin/organizations/${A.org.id}/suspend`, { reason: 'Quá hạn thanh toán gói dịch vụ' }, pt).expect(200);
      await post(`/platform-admin/organizations/${A.org.id}/suspend`, { reason: 'Lần hai không hợp lệ' }, pt).expect(409);
      await get('/auth/me', ta).expect(401);
      const l = await post('/auth/login', { email: A.adminEmail, password: PASSWORD }).expect(403); expect(l.body.code).toBe('ORG_SUSPENDED');
      await get('/auth/me', to).expect(200); // tổ chức khác không bị ảnh hưởng
      await post(`/platform-admin/organizations/${A.org.id}/activate`, {}, pt).expect(200);
      const ta2 = await login(b, A.adminEmail); await get('/auth/me', ta2).expect(200);
      const logs = (await get('/platform-admin/audit-logs', pt).expect(200)).body.map((x: any) => x.action);
      expect(logs).toEqual(expect.arrayContaining(['platform.login', 'platform.org_suspend', 'platform.org_activate']));
    });
  });

  describe('quản trị nền tảng tách biệt', () => {
    let pe: string; let pt: string;
    beforeAll(async () => {
      pe = `${uniq('pa')}@test.local`;
      await b.prisma.platformAdmin.create({ data: { email: pe, fullName: 'PA', passwordHash: await hash(PASSWORD, ARGON) } });
      pt = (await post('/platform-admin/auth/login', { email: pe, password: PASSWORD }).expect(200)).body.accessToken;
    });

    it('token nền tảng không dùng được ở API tổ chức và ngược lại; không có API đọc dữ liệu nghiệp vụ', async () => {
      const A = await createOrg(b); const ta = await login(b, A.adminEmail);
      await createCompany(b, ta);
      for (const p of ['/employees', '/companies', '/tasks', '/documents', '/dashboard/summary', '/auth/me']) await get(p, pt).expect(401);
      for (const p of ['/platform-admin/organizations', '/platform-admin/me', '/platform-admin/audit-logs']) { await get(p, ta).expect(401); await get(p).expect(401); }
      const list = (await get(`/platform-admin/organizations?q=${encodeURIComponent(A.org.name)}`, pt).expect(200)).body;
      const row = list.items.find((o: any) => o.id === A.org.id);
      expect(row.companies).toBe(1); expect(row.activeUsers).toBe(1);
      expect(Object.keys(row).sort()).toEqual(['activeUsers', 'companies', 'createdAt', 'id', 'name', 'slug', 'status', 'suspendedAt', 'suspendedReason'].sort());
    });

    it('tạo tổ chức bằng lời mời cho chủ; chủ đặt mật khẩu rồi đăng nhập', async () => {
      const ownerEmail = `${uniq('owner')}@test.local`;
      const o = (await post('/platform-admin/organizations', { name: uniq('Tổ chức do nền tảng tạo '), ownerEmail, ownerFullName: 'Chủ Tổ Chức' }, pt).expect(201)).body;
      await post('/auth/login', { email: ownerEmail, password: PASSWORD }).expect(401);
      const tok = await mailToken(b, ownerEmail, 'đã được tạo'); expect(tok).toBeTruthy();
      await post('/auth/accept-invite', { token: tok, password: PW_OWNER }).expect(200);
      const t = (await post('/auth/login', { email: ownerEmail, password: PW_OWNER }).expect(200)).body.accessToken;
      const me = (await get('/auth/me', t).expect(200)).body; expect(me.organization.id).toBe(o.id); expect(me.role.key).toBe('SUPER_ADMIN');
    });

    it('khóa sau nhiều lần sai, 2FA bắt buộc mã khi đã bật, đăng xuất mọi thiết bị thu hồi token', async () => {
      const e = `${uniq('pa2')}@test.local`;
      await b.prisma.platformAdmin.create({ data: { email: e, fullName: 'PA2', passwordHash: await hash(PASSWORD, ARGON) } });
      const tk = (await post('/platform-admin/auth/login', { email: e, password: PASSWORD }).expect(200)).body.accessToken;
      const s = (await post('/platform-admin/auth/2fa/setup', {}, tk).expect(200)).body;
      const step = stepOf();
      await post('/platform-admin/auth/2fa/enable', { code: '000000' }, tk).expect(400);
      await post('/platform-admin/auth/2fa/enable', { code: hotp(s.secret, step) }, tk).expect(200);
      expect((await post('/platform-admin/auth/login', { email: e, password: PASSWORD }).expect(401)).body.code).toBe('TOTP_REQUIRED');
      await post('/platform-admin/auth/login', { email: e, password: PASSWORD, otp: hotp(s.secret, step) }).expect(401); // mã đã dùng (chống phát lại)
      const ok = await post('/platform-admin/auth/login', { email: e, password: PASSWORD, otp: hotp(s.secret, step + 1) }).expect(200);
      await get('/platform-admin/me', ok.body.accessToken).expect(200);
      await post('/platform-admin/auth/logout-all', {}, ok.body.accessToken).expect(200);
      await get('/platform-admin/me', ok.body.accessToken).expect(401);
      await get('/platform-admin/me', tk).expect(401);
      const e3 = `${uniq('pa3')}@test.local`;
      await b.prisma.platformAdmin.create({ data: { email: e3, fullName: 'PA3', passwordHash: await hash(PASSWORD, ARGON) } });
      for (let i = 0; i < 5; i++) await post('/platform-admin/auth/login', { email: e3, password: 'SaiMatKhau123' }).expect(401);
      await post('/platform-admin/auth/login', { email: e3, password: PASSWORD }).expect(423);
    });
  });
});
