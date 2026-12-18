import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/main';
import { OrganizationsService } from '../src/modules/organizations/organizations.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { UsersService } from '../src/modules/users/users.service';

export const PASSWORD = 'Matkhau12345';
let counter = 0;
export const uniq = (p = 'x') => `${p}${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export async function bootApp() {
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = mod.createNestApplication();
  await configureApp(app);
  await app.init();
  return { app, prisma: app.get(PrismaService), orgs: app.get(OrganizationsService), users: app.get(UsersService), http: () => request(app.getHttpServer()) };
}
export type Boot = Awaited<ReturnType<typeof bootApp>>;

export async function createOrg(b: Boot, name = uniq('Org')) {
  const email = `${uniq('admin')}@test.local`;
  const { org, admin } = await b.orgs.create({ name, admin: { email, fullName: 'Super Admin', password: PASSWORD } });
  return { org, adminEmail: admin.email };
}
/**
 * Đăng nhập lấy access token. Tài khoản mới tạo mặc định phải đổi mật khẩu (máy chủ chặn mọi API khác cho tới khi đổi) —
 * helper gỡ cờ đó trước khi đăng nhập để test nghiệp vụ dùng được ngay; muốn kiểm hành vi thật thì truyền keepMustChange.
 */
export async function login(b: Boot, email: string, password = PASSWORD, opts: { keepMustChange?: boolean } = {}): Promise<string> {
  if (!opts.keepMustChange) await b.prisma.user.updateMany({ where: { email: email.toLowerCase(), mustChangePassword: true }, data: { mustChangePassword: false } });
  const r = await b.http().post('/api/auth/login').send({ email, password }).expect(200);
  return r.body.accessToken;
}
export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Tạo nhân viên thuộc org với vai trò theo key và trả về token. */
export async function createStaff(b: Boot, orgId: string, adminToken: string, roleKey: string, name = uniq('NV')) {
  const role = await b.prisma.role.findFirstOrThrow({ where: { organizationId: orgId, key: roleKey } });
  const email = `${uniq('u')}@test.local`;
  const r = await b.http().post('/api/employees').set(auth(adminToken)).send({ email, fullName: name, roleId: role.id, password: PASSWORD }).expect(201);
  // Tài khoản mới mặc định phải đổi mật khẩu (máy chủ chặn mọi API khác); helper tạo sẵn nhân viên dùng được ngay. Luồng bắt buộc đổi mật khẩu được kiểm riêng.
  await b.prisma.user.update({ where: { id: r.body.id }, data: { mustChangePassword: false } });
  const token = await login(b, email);
  return { id: r.body.id as string, email, token, fullName: name };
}
export async function createCompany(b: Boot, token: string, over: Record<string, any> = {}) {
  const taxCode = over.taxCode ?? String(Math.floor(1e9 + Math.random() * 9e9));
  const r = await b.http().post('/api/companies').set(auth(token)).send({ name: uniq('Công ty '), taxCode, ...over }).expect(201);
  return r.body;
}
export async function ensurePeriod(b: Boot, token: string, type: string, year: number, index?: number) {
  const r = await b.http().post('/api/tax-periods').set(auth(token)).send({ type, year, index }).expect(201);
  return r.body;
}
export async function taskType(b: Boot, orgId: string, code = 'GTGT_THANG') {
  return b.prisma.taskType.findFirstOrThrow({ where: { organizationId: orgId, code } });
}
