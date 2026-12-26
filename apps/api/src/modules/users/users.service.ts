import { PORTAL_ROLE_KEY } from '../portal/portal.common';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { hash } from '@node-rs/argon2';
import { randomBytes } from 'crypto';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEmail, IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { BillingService } from '../../common/billing.service';
import { AuthUser } from '../../common/auth.types';
import { AccessService } from '../../common/access.service';
import { UserContextService } from '../../common/user-context.service';
import { PageQuery, csv, orderBy, pageOf, paging } from '../../common/pagination';
import { toDate } from '../../common/date.util';
import { assertAnotherSuperAdmin, assertOutranks } from '../../common/rbac.util';
import { PASSWORD_MSG, PASSWORD_RULE } from '../auth/auth.dto';
import { ARGON } from '../organizations/organizations.service';

export class CreateEmployeeDto {
  @IsEmail({}, { message: 'Email không đúng định dạng.' }) email: string;
  @IsString() @MinLength(2, { message: 'Họ tên quá ngắn.' }) @MaxLength(200) fullName: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsString() @MaxLength(100) department?: string;
  @IsOptional() @IsUUID() departmentId?: string | null;
  @IsOptional() @IsString() @MaxLength(100) position?: string;
  @IsUUID() roleId: string;
  @IsOptional() @IsDateString() startDate?: string;
  @IsOptional() @IsString() @Matches(PASSWORD_RULE, { message: PASSWORD_MSG }) password?: string;
}
export class UpdateEmployeeDto {
  @IsOptional() @IsString() @MinLength(2) @MaxLength(200) fullName?: string;
  @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @IsOptional() @IsString() @MaxLength(100) department?: string;
  @IsOptional() @IsUUID() departmentId?: string | null;
  @IsOptional() @IsString() @MaxLength(100) position?: string;
  @IsOptional() @IsUUID() roleId?: string;
  @IsOptional() @IsDateString() startDate?: string;
}
export class EmployeeQuery extends PageQuery {
  @IsOptional() @IsString() roleId?: string;
  @IsOptional() @IsString() teamId?: string;
  @IsOptional() @IsString() departmentId?: string;
  @IsOptional() @IsIn(['ACTIVE', 'LOCKED']) status?: 'ACTIVE' | 'LOCKED';
  @IsOptional() @IsString() format?: string;
}
export class EmployeeFilter {
  @IsOptional() @IsString() q?: string;
  @IsOptional() @IsString() roleId?: string;
  @IsOptional() @IsString() teamId?: string;
  @IsOptional() @IsString() departmentId?: string;
  @IsOptional() @IsIn(['ACTIVE', 'LOCKED']) status?: 'ACTIVE' | 'LOCKED';
}
export const BULK_ACTIONS = ['lock', 'unlock', 'setRole', 'setDepartment', 'addToTeam', 'removeFromTeam', 'logoutAll'] as const;
export class BulkEmployeesDto {
  @IsIn(BULK_ACTIONS as any) action: (typeof BULK_ACTIONS)[number];
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID(undefined, { each: true }) ids?: string[];
  @IsOptional() @IsBoolean() allMatching?: boolean;
  @IsOptional() @ValidateNested() @Type(() => EmployeeFilter) filter?: EmployeeFilter;
  @IsOptional() @IsUUID() roleId?: string;
  @IsOptional() @IsUUID() departmentId?: string | null;
  @IsOptional() @IsUUID() teamId?: string;
  @IsOptional() @IsBoolean() dryRun?: boolean;
}
const BULK_MAX = 2000;
const OPEN_STATUS = ['COMPLETED', 'LOCKED', 'CANCELLED'] as any;

const SAFE = { id: true, email: true, fullName: true, phone: true, department: true, departmentId: true, position: true, status: true, startDate: true, lastLoginAt: true, createdAt: true, roleId: true, mustChangePassword: true, totpEnabledAt: true } as const;

@Injectable()
export class UsersService {
  constructor(private prisma: PrismaService, private audit: AuditService, private ctx: UserContextService, private access: AccessService, private billing: BillingService) {}

  /**
   * Phòng ban của nhân viên: ưu tiên departmentId (kiểm tra thuộc tổ chức, chưa xóa); chuỗi cũ `department` vẫn được chấp nhận
   * (khớp tên phòng ban có sẵn nếu có, không thì lưu như cũ). Cột chuỗi luôn đồng bộ theo tên phòng ban để báo cáo/nhập liệu cũ không vỡ.
   */
  private async resolveDepartment(u: AuthUser, dto: { department?: string; departmentId?: string | null }): Promise<{ department?: string | null; departmentId?: string | null }> {
    if (dto.departmentId === null) return { department: null, departmentId: null };
    if (dto.departmentId) {
      const d = await this.prisma.department.findFirst({ where: { id: dto.departmentId, organizationId: u.orgId, deletedAt: null }, select: { id: true, name: true } });
      if (!d) throw new BadRequestException('Phòng ban không hợp lệ.');
      return { department: d.name, departmentId: d.id };
    }
    if (dto.department !== undefined) {
      const name = dto.department.trim();
      if (!name) return { department: null, departmentId: null };
      const d = await this.prisma.department.findFirst({ where: { organizationId: u.orgId, deletedAt: null, name: { equals: name, mode: 'insensitive' } }, select: { id: true, name: true } });
      return d ? { department: d.name, departmentId: d.id } : { department: name, departmentId: null };
    }
    return {};
  }

  private tempPassword() { return `Tf${randomBytes(6).toString('base64url')}9`; }

  private async roleOrFail(u: AuthUser, roleId: string) {
    const role = await this.prisma.role.findFirst({ where: { id: roleId, organizationId: u.orgId } });
    if (!role || role.key === PORTAL_ROLE_KEY) throw new BadRequestException('Vai trò không tồn tại.');
    // Chống leo thang đặc quyền: chỉ Super Admin được cấp vai trò Super Admin.
    if (role.key === 'SUPER_ADMIN' && u.roleKey !== 'SUPER_ADMIN') throw new ForbiddenException('Chỉ Super Admin mới được cấp vai trò Super Admin.');
    await assertOutranks(this.prisma, u, role, 'Không thể gán vai trò');
    return role;
  }

  /** Người thao tác có đủ thẩm quyền trên tài khoản đích không (xem assertOutranks). */
  private async assertCanManage(u: AuthUser, target: { id: string; role: { id: string; key: string; dataScope: string; name: string } }, what: string) {
    if (target.id === u.id) return;
    await assertOutranks(this.prisma, u, target.role, what);
  }

  private async revokeSessions(userId: string) {
    const r = await this.prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    this.ctx.invalidateUser(userId);
    return r.count;
  }

  private where(u: AuthUser, q: { q?: string; roleId?: string; teamId?: string; departmentId?: string; status?: 'ACTIVE' | 'LOCKED' }): Prisma.UserWhereInput {
    const where: Prisma.UserWhereInput = { organizationId: u.orgId, deletedAt: null, userType: 'STAFF' };
    if (q.status) where.status = q.status;
    const roleIds = csv(q.roleId); if (roleIds) where.roleId = { in: roleIds };
    const teamIds = csv(q.teamId); if (teamIds) where.teamMemberships = { some: { teamId: { in: teamIds } } };
    const depIds = csv(q.departmentId); if (depIds) where.departmentId = { in: depIds };
    if (q.q) where.OR = [{ fullName: { contains: q.q, mode: 'insensitive' } }, { email: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: q.q } }, { position: { contains: q.q, mode: 'insensitive' } }];
    return where;
  }

  async list(u: AuthUser, q: EmployeeQuery) {
    const p = paging(q);
    const where = this.where(u, q);
    const [items, total] = await Promise.all([
      this.prisma.user.findMany({
        where, take: p.take, skip: p.skip,
        select: { ...SAFE, role: { select: { id: true, key: true, name: true } }, departmentRef: { select: { id: true, name: true } }, teamMemberships: { select: { team: { select: { id: true, name: true } } } }, _count: { select: { companyMembers: true } } },
        orderBy: orderBy(q, { fullName: (d) => ({ fullName: d }), email: (d) => ({ email: d }), createdAt: (d) => ({ createdAt: d }), lastLoginAt: (d) => ({ lastLoginAt: { sort: d, nulls: 'last' } }), role: (d) => ({ role: { name: d } }), status: (d) => ({ status: d }), position: (d) => ({ position: { sort: d, nulls: 'last' } }), department: (d) => ({ department: { sort: d, nulls: 'last' } }) }, { fullName: 'asc' }),
      }),
      this.prisma.user.count({ where }),
    ]);
    const ids = items.map((i) => i.id);
    const open = ids.length ? await this.prisma.task.groupBy({ by: ['assigneeId'], where: { organizationId: u.orgId, deletedAt: null, assigneeId: { in: ids }, status: { notIn: OPEN_STATUS } }, _count: { _all: true } }) : [];
    const openBy = new Map(open.map((o) => [o.assigneeId, o._count._all]));
    return pageOf(items.map(({ teamMemberships, _count, departmentRef, ...r }) => ({ ...r, departmentName: departmentRef?.name ?? r.department ?? null, teams: teamMemberships.map((t) => t.team), companyCount: _count.companyMembers, openTasks: openBy.get(r.id) ?? 0 })), total, p);
  }

  /** Xuất danh sách nhân viên theo đúng bộ lọc đang áp dụng. */
  async exportRows(u: AuthUser, q: EmployeeQuery) {
    const rows = await this.prisma.user.findMany({
      where: this.where(u, q), orderBy: { fullName: 'asc' }, take: 5000,
      select: { ...SAFE, role: { select: { name: true, dataScope: true } }, departmentRef: { select: { name: true } }, teamMemberships: { select: { team: { select: { name: true } } } }, _count: { select: { companyMembers: true } } },
    });
    const open = await this.prisma.task.groupBy({ by: ['assigneeId'], where: { organizationId: u.orgId, deletedAt: null, assigneeId: { not: null }, status: { notIn: OPEN_STATUS } }, _count: { _all: true } });
    const openBy = new Map(open.map((o) => [o.assigneeId, o._count._all]));
    const SCOPE: Record<string, string> = { ALL: 'Toàn công ty', TEAM: 'Theo team', DEPARTMENT: 'Theo phòng ban', ASSIGNED: 'Được giao' };
    const day = (d?: Date | null) => (d ? d.toISOString().slice(0, 10) : '');
    const out = rows.map((r) => ({
      fullName: r.fullName, email: r.email, phone: r.phone ?? '', role: r.role.name, scope: SCOPE[r.role.dataScope] ?? r.role.dataScope, department: r.departmentRef?.name ?? r.department ?? '', position: r.position ?? '',
      teams: r.teamMemberships.map((t) => t.team.name).join('; '), companies: r._count.companyMembers, openTasks: openBy.get(r.id) ?? 0,
      status: r.status === 'ACTIVE' ? 'Đang hoạt động' : r.status === 'INVITED' ? 'Đang mời' : 'Đã khóa', startDate: day(r.startDate), lastLogin: r.lastLoginAt ? r.lastLoginAt.toISOString().replace('T', ' ').slice(0, 16) : '',
    }));
    await this.audit.record(u, { action: 'employee.export', entityType: 'user', summary: `Xuất danh sách ${out.length} nhân viên` });
    return out;
  }

  async get(u: AuthUser, id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, organizationId: u.orgId, deletedAt: null, userType: 'STAFF' },
      select: { ...SAFE, role: { select: { id: true, key: true, name: true, dataScope: true } }, teamMemberships: { select: { role: true, team: { select: { id: true, name: true } } } }, _count: { select: { companyMembers: true } } },
    });
    if (!user) throw new NotFoundException('Không tìm thấy nhân viên.');
    return user;
  }

  async create(u: AuthUser, dto: CreateEmployeeDto) {
    const email = dto.email.trim().toLowerCase();
    if (await this.prisma.user.findFirst({ where: { organizationId: u.orgId, email } })) throw new ConflictException('Email đã được sử dụng trong tổ chức này.');
    await this.roleOrFail(u, dto.roleId);
    await this.billing.assertCanAdd(u.orgId, 'users');
    const temp = dto.password ?? this.tempPassword();
    const created = await this.prisma.user.create({
      data: { organizationId: u.orgId, email, fullName: dto.fullName.trim(), phone: dto.phone, ...(await this.resolveDepartment(u, dto)), position: dto.position, roleId: dto.roleId, startDate: dto.startDate ? toDate(dto.startDate) : new Date(), passwordHash: await hash(temp, ARGON), ...(dto.password ? { passwordChangedAt: new Date() } : {}), mustChangePassword: true },
      select: SAFE,
    });
    await this.audit.record(u, { action: 'employee.create', entityType: 'user', entityId: created.id, summary: `Thêm nhân viên ${created.fullName} (${created.email})`, after: created });
    return { ...created, temporaryPassword: dto.password ? undefined : temp };
  }

  async update(u: AuthUser, id: string, dto: UpdateEmployeeDto) {
    const cur = await this.prisma.user.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null, userType: 'STAFF' }, include: { role: true } });
    if (!cur) throw new NotFoundException('Không tìm thấy nhân viên.');
    if (cur.role.key === 'SUPER_ADMIN' && u.roleKey !== 'SUPER_ADMIN') throw new ForbiddenException('Không được sửa Super Admin.');
    if (dto.roleId && dto.roleId !== cur.roleId) {
      if (id === u.id) throw new ForbiddenException('Không thể tự đổi vai trò của chính mình.');
      const nr = await this.roleOrFail(u, dto.roleId);
      await this.assertCanManage(u, cur, 'Không thể đổi vai trò của nhân viên này');
      if (cur.role.key === 'SUPER_ADMIN' && nr.key !== 'SUPER_ADMIN') await assertAnotherSuperAdmin(this.prisma, u.orgId, id);
    } else if (id !== u.id && (dto.fullName !== undefined || dto.phone !== undefined || dto.position !== undefined || dto.departmentId !== undefined || dto.department !== undefined || dto.startDate !== undefined)) {
      // sửa hồ sơ người khác: không được sửa tài khoản có quyền cao hơn mình
      await this.assertCanManage(u, cur, 'Không thể sửa nhân viên này');
    }
    const { startDate, department: _d, departmentId: _di, ...rest } = dto;
    const next = await this.prisma.user.update({ where: { id }, data: { ...rest, ...(await this.resolveDepartment(u, dto)), ...(startDate ? { startDate: toDate(startDate) } : {}) }, select: SAFE });
    const d = this.audit.diff(cur, next, ['fullName', 'phone', 'department', 'departmentId', 'position', 'roleId']);
    if (d.changed.length) await this.audit.record(u, { action: 'employee.update', entityType: 'user', entityId: id, summary: `Cập nhật nhân viên ${next.fullName}: ${d.changed.join(', ')}`, before: d.before, after: d.after });
    if (dto.roleId) { this.ctx.invalidateUser(id); this.access.invalidate(id); }
    return next;
  }

  async setLocked(u: AuthUser, id: string, locked: boolean) {
    if (id === u.id) throw new BadRequestException('Không thể tự khóa chính mình.');
    const cur = await this.prisma.user.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null, userType: 'STAFF' }, include: { role: true } });
    if (!cur) throw new NotFoundException('Không tìm thấy nhân viên.');
    if (cur.status === 'INVITED') throw new BadRequestException('Tài khoản đang chờ chấp nhận lời mời. Hãy thu hồi hoặc gửi lại lời mời ở mục Lời mời.');
    if (cur.role.key === 'SUPER_ADMIN' && u.roleKey !== 'SUPER_ADMIN') throw new ForbiddenException('Không được khóa Super Admin.');
    await this.assertCanManage(u, cur, 'Không thể khóa / mở khóa nhân viên này');
    if (locked && cur.role.key === 'SUPER_ADMIN') await assertAnotherSuperAdmin(this.prisma, u.orgId, id);
    await this.prisma.user.update({ where: { id }, data: { status: locked ? 'LOCKED' : 'ACTIVE', failedLogins: 0, lockedUntil: null } });
    if (locked) await this.revokeSessions(id);
    this.ctx.invalidateUser(id);
    await this.audit.record(u, { action: locked ? 'employee.lock' : 'employee.unlock', entityType: 'user', entityId: id, summary: `${locked ? 'Khóa' : 'Mở khóa'} tài khoản ${cur.fullName}` });
    return { ok: true };
  }

  async resetPassword(u: AuthUser, id: string) {
    const cur = await this.prisma.user.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null, userType: 'STAFF' }, include: { role: true } });
    if (!cur) throw new NotFoundException('Không tìm thấy nhân viên.');
    if (cur.role.key === 'SUPER_ADMIN' && u.roleKey !== 'SUPER_ADMIN') throw new ForbiddenException('Không được đặt lại mật khẩu Super Admin.');
    if (id === u.id) throw new BadRequestException('Hãy dùng "Đổi mật khẩu" trong hồ sơ cá nhân để đổi mật khẩu của chính bạn.');
    await this.assertCanManage(u, cur, 'Không thể đặt lại mật khẩu nhân viên này');
    const temp = this.tempPassword();
    await this.prisma.user.update({ where: { id }, data: { passwordHash: await hash(temp, ARGON), mustChangePassword: true, failedLogins: 0, lockedUntil: null } });
    await this.revokeSessions(id);
    await this.audit.record(u, { action: 'employee.reset_password', entityType: 'user', entityId: id, summary: `Đặt lại mật khẩu cho ${cur.fullName}` });
    return { temporaryPassword: temp };
  }

  /** Xóa mềm nhân viên. Có thể kèm `transferToId` để bàn giao việc + doanh nghiệp trong cùng thao tác (nghỉ việc). */
  async remove(u: AuthUser, id: string, transferToId?: string) {
    if (id === u.id) throw new BadRequestException('Không thể tự xóa chính mình.');
    const cur = await this.prisma.user.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null, userType: 'STAFF' }, include: { role: true } });
    if (!cur) throw new NotFoundException('Không tìm thấy nhân viên.');
    if (cur.role.key === 'SUPER_ADMIN') throw new ForbiddenException('Không được xóa Super Admin.');
    await this.assertCanManage(u, cur, 'Không thể xóa nhân viên này');
    if (transferToId) await this.transfer(u, id, transferToId);
    const open = await this.prisma.task.count({ where: { organizationId: u.orgId, deletedAt: null, status: { notIn: OPEN_STATUS }, OR: [{ assigneeId: id }, { reviewerId: id }, { approverId: id }] } });
    if (open) throw new ConflictException(`Nhân viên còn ${open} công việc đang xử lý. Hãy chuyển giao trước khi xóa.`);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id }, data: { deletedAt: new Date(), status: 'LOCKED', email: `deleted+${id}@deleted.invalid` } }),
      this.prisma.session.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } }),
      this.prisma.companyMember.deleteMany({ where: { userId: id } }),
      this.prisma.teamMember.deleteMany({ where: { userId: id } }),
      // Không để phòng ban trỏ tới trưởng phòng đã nghỉ việc
      this.prisma.department.updateMany({ where: { organizationId: u.orgId, headUserId: id }, data: { headUserId: null } }),
    ]);
    this.ctx.invalidateUser(id); this.access.invalidate(id);
    await this.audit.record(u, { action: 'employee.delete', entityType: 'user', entityId: id, summary: `Xóa nhân viên ${cur.fullName}${transferToId ? ' (đã bàn giao)' : ''}`, before: { email: cur.email } });
    return { ok: true };
  }

  // ───────────────────────── Hồ sơ nhân viên (workspace) ─────────────────────────

  /** Tổng hợp một nhân viên: hồ sơ, vai trò & quyền, team, doanh nghiệp phụ trách, khối lượng việc, (nếu có quyền) phiên đăng nhập và nhật ký. */
  async workspace(u: AuthUser, id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, organizationId: u.orgId, deletedAt: null, userType: 'STAFF' },
      select: { ...SAFE, failedLogins: true, lockedUntil: true, role: { select: { id: true, key: true, name: true, description: true, dataScope: true, permissions: { select: { permission: { select: { key: true } } } } } }, departmentRef: { select: { id: true, name: true } }, teamMemberships: { select: { role: true, team: { select: { id: true, name: true } } } } },
    });
    if (!user) throw new NotFoundException('Không tìm thấy nhân viên.');
    const cw = await this.access.companyWhere(u);
    const tw = await this.access.taskWhere(u);
    const today = new Date(); today.setUTCHours(0, 0, 0, 0);
    const since = new Date(Date.now() - 30 * 86400_000);
    const mine = { OR: [{ assigneeId: id }, { reviewerId: id }, { approverId: id }] } as Prisma.TaskWhereInput;
    const base: Prisma.TaskWhereInput = { AND: [tw, { organizationId: u.orgId, deletedAt: null }, mine] };
    const openW: Prisma.TaskWhereInput = { AND: [base, { status: { notIn: OPEN_STATUS } }] };
    const canSecurity = u.permissions.has('employee:lock');
    const canAudit = u.permissions.has('audit:view');
    const [members, byStatus, overdue, doneRecent, upcoming, sessions, logs] = await Promise.all([
      this.prisma.companyMember.findMany({ where: { organizationId: u.orgId, userId: id, company: { AND: [cw, { deletedAt: null }] } }, select: { memberRole: true, company: { select: { id: true, code: true, name: true, taxCode: true, status: true } } }, orderBy: { company: { name: 'asc' } }, take: 300 }),
      this.prisma.task.groupBy({ by: ['status'], where: { AND: [base, { assigneeId: id }] }, _count: { _all: true } }),
      this.prisma.task.count({ where: { AND: [openW, { assigneeId: id, deadline: { lt: today } }] } }),
      this.prisma.task.count({ where: { AND: [base, { assigneeId: id, status: { in: ['COMPLETED', 'LOCKED'] }, completedAt: { gte: since } }] } }),
      this.prisma.task.findMany({ where: { AND: [openW, { assigneeId: id }] }, orderBy: [{ deadline: 'asc' }], take: 15, select: { id: true, code: true, title: true, status: true, deadline: true, priority: true, company: { select: { id: true, name: true } } } }),
      canSecurity ? this.prisma.session.findMany({ where: { userId: id, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, familyId: true, ip: true, userAgent: true, createdAt: true, expiresAt: true } }) : Promise.resolve(null),
      canAudit ? this.prisma.auditLog.findMany({ where: { organizationId: u.orgId, OR: [{ actorId: id }, { entityType: 'user', entityId: id }] }, orderBy: { createdAt: 'desc' }, take: 40, select: { id: true, action: true, summary: true, actorName: true, createdAt: true, ip: true } }) : Promise.resolve(null),
    ]);
    const counts: Record<string, number> = {}; byStatus.forEach((r) => { counts[r.status] = r._count._all; });
    const openAssigned = Object.entries(counts).filter(([k]) => !OPEN_STATUS.includes(k)).reduce((a, [, n]) => a + n, 0);
    const asReviewer = await this.prisma.task.count({ where: { AND: [openW, { reviewerId: id }] } });
    const asApprover = await this.prisma.task.count({ where: { AND: [openW, { approverId: id }] } });
    const { role, departmentRef, teamMemberships, ...rest } = user;
    const permissionKeys = role.permissions.map((p) => p.permission.key).sort();
    return {
      ...rest, role: { id: role.id, key: role.key, name: role.name, description: role.description, dataScope: role.dataScope, permissionCount: permissionKeys.length },
      permissionKeys: u.permissions.has('role:manage') || id === u.id ? permissionKeys : undefined,
      department: departmentRef ?? (user.department ? { id: null, name: user.department } : null),
      teams: teamMemberships.map((t) => ({ ...t.team, role: t.role })),
      companies: members.map((m) => ({ ...m.company, memberRole: m.memberRole })),
      tasks: { byStatus: counts, open: openAssigned, overdue, completedLast30Days: doneRecent, asReviewer, asApprover, upcoming },
      security: canSecurity ? { failedLogins: user.failedLogins, lockedUntil: user.lockedUntil, activeSessions: sessions!.length, sessions: await this.withStart(sessions!), totpEnabled: !!user.totpEnabledAt } : undefined,
      activity: logs ?? undefined,
    };
  }

  /** Gắn thời điểm bắt đầu phiên (dòng đầu của họ refresh) và hoạt động gần nhất (dòng hiện tại). */
  private async withStart<T extends { familyId: string; createdAt: Date }>(rows: T[]) {
    const starts = rows.length ? await this.prisma.session.groupBy({ by: ['familyId'], where: { familyId: { in: rows.map((r) => r.familyId) } }, _min: { createdAt: true } }) : [];
    const sm = new Map(starts.map((x) => [x.familyId, x._min.createdAt]));
    return rows.map(({ familyId, ...r }) => ({ ...r, startedAt: sm.get(familyId) ?? r.createdAt, lastActiveAt: r.createdAt }));
  }

  async sessions(u: AuthUser, id: string) {
    const t = await this.prisma.user.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null, userType: 'STAFF' }, select: { id: true } });
    if (!t) throw new NotFoundException('Không tìm thấy nhân viên.');
    const rows = await this.prisma.session.findMany({ where: { userId: id, revokedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, familyId: true, ip: true, userAgent: true, createdAt: true, expiresAt: true } });
    const starts = rows.length ? await this.prisma.session.groupBy({ by: ['familyId'], where: { familyId: { in: rows.map((r) => r.familyId) } }, _min: { createdAt: true } }) : [];
    const sm = new Map(starts.map((x) => [x.familyId, x._min.createdAt]));
    return rows.map(({ familyId, ...r }) => ({ ...r, startedAt: sm.get(familyId) ?? r.createdAt, lastActiveAt: r.createdAt }));
  }

  /** Quản trị viên gỡ xác thực 2 bước của nhân viên (mất điện thoại…): xóa khóa + mã khôi phục, buộc đăng xuất. */
  async reset2fa(u: AuthUser, id: string) {
    const cur = await this.prisma.user.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null, userType: 'STAFF' }, include: { role: true } });
    if (!cur) throw new NotFoundException('Không tìm thấy nhân viên.');
    if (id === u.id) throw new BadRequestException('Hãy tự tắt xác thực 2 bước trong hồ sơ cá nhân.');
    if (cur.role.key === 'SUPER_ADMIN' && u.roleKey !== 'SUPER_ADMIN') throw new ForbiddenException('Không được đặt lại 2FA của Super Admin.');
    await this.assertCanManage(u, cur, 'Không thể đặt lại xác thực 2 bước của nhân viên này');
    if (!cur.totpEnabledAt) throw new BadRequestException('Nhân viên này chưa bật xác thực 2 bước.');
    await this.prisma.user.update({ where: { id }, data: { totpEnabledAt: null, totpSecret: null, totpLastStep: null, totpRecovery: Prisma.DbNull } });
    await this.revokeSessions(id);
    await this.audit.record(u, { action: 'employee.reset_2fa', entityType: 'user', entityId: id, summary: `Gỡ xác thực 2 bước của ${cur.fullName}` });
    return { ok: true };
  }

  /** Buộc đăng xuất: thu hồi một phiên (kèm cả họ refresh token) hoặc mọi phiên của nhân viên. */
  async forceLogout(u: AuthUser, id: string, sessionId?: string) {
    const cur = await this.prisma.user.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null, userType: 'STAFF' }, include: { role: true } });
    if (!cur) throw new NotFoundException('Không tìm thấy nhân viên.');
    await this.assertCanManage(u, cur, 'Không thể buộc đăng xuất nhân viên này');
    let n: number;
    if (sessionId) {
      const s = await this.prisma.session.findFirst({ where: { id: sessionId, userId: id } });
      if (!s) throw new NotFoundException('Không tìm thấy phiên.');
      n = (await this.prisma.session.updateMany({ where: { familyId: s.familyId, revokedAt: null }, data: { revokedAt: new Date() } })).count;
      this.ctx.invalidateUser(id);
    } else n = await this.revokeSessions(id);
    await this.audit.record(u, { action: 'employee.force_logout', entityType: 'user', entityId: id, summary: `Buộc đăng xuất ${cur.fullName} (${n} phiên)` });
    return { revoked: n };
  }

  // ───────────────────────── Thao tác hàng loạt (có xem trước) ─────────────────────────

  /**
   * Hàng loạt trên nhân viên. `dryRun` chạy đúng các kiểm tra của thao tác thật nhưng không ghi gì;
   * từng người bị bỏ qua đều có lý do. Chọn theo `ids` (tối đa 500) hoặc `allMatching` + `filter` (tối đa 2000).
   */
  async bulk(u: AuthUser, dto: BulkEmployeesDto) {
    const need: Record<string, string> = { lock: 'employee:lock', unlock: 'employee:lock', logoutAll: 'employee:lock', setRole: 'employee:update', setDepartment: 'employee:update', addToTeam: 'team:manage', removeFromTeam: 'team:manage' };
    if (!u.permissions.has(need[dto.action])) throw new ForbiddenException('Bạn không có quyền thực hiện thao tác này.');
    if (dto.action === 'setRole' && !u.permissions.has('employee:update')) throw new ForbiddenException('Bạn không có quyền thực hiện thao tác này.');
    let ids: string[];
    if (dto.allMatching) ids = (await this.prisma.user.findMany({ where: this.where(u, dto.filter ?? {}), select: { id: true }, take: BULK_MAX + 1 })).map((x) => x.id);
    else ids = [...new Set(dto.ids ?? [])];
    if (!ids.length) throw new BadRequestException('Chưa chọn nhân viên nào.');
    if (ids.length > BULK_MAX) throw new BadRequestException(`Tối đa ${BULK_MAX} nhân viên mỗi lần — hãy thu hẹp bộ lọc.`);

    let role: Awaited<ReturnType<UsersService['roleOrFail']>> | undefined; let dep: { department?: string | null; departmentId?: string | null } = {}; let team: { id: string; name: string } | null = null;
    if (dto.action === 'setRole') { if (!dto.roleId) throw new BadRequestException('Chọn vai trò.'); role = await this.roleOrFail(u, dto.roleId); }
    if (dto.action === 'setDepartment') { if (dto.departmentId === undefined) throw new BadRequestException('Chọn phòng ban (hoặc bỏ phòng ban).'); dep = await this.resolveDepartment(u, { departmentId: dto.departmentId }); }
    if (dto.action === 'addToTeam' || dto.action === 'removeFromTeam') {
      if (!dto.teamId) throw new BadRequestException('Chọn team.');
      team = await this.prisma.team.findFirst({ where: { id: dto.teamId, organizationId: u.orgId, deletedAt: null }, select: { id: true, name: true } });
      if (!team) throw new BadRequestException('Team không hợp lệ.');
    }
    const users = await this.prisma.user.findMany({ where: { id: { in: ids }, organizationId: u.orgId, deletedAt: null, userType: 'STAFF' }, include: { role: true, teamMemberships: { select: { teamId: true } } } });
    const found = new Map(users.map((x) => [x.id, x]));
    const skipped: { id: string; name: string; reason: string }[] = []; const ok: typeof users = [];
    for (const id of ids) {
      const cur = found.get(id);
      if (!cur) { skipped.push({ id, name: '—', reason: 'Không tìm thấy nhân viên (hoặc ngoài phạm vi).' }); continue; }
      try {
        if (dto.action === 'lock' || dto.action === 'unlock') {
          if (id === u.id) throw new Error('Không thể tự khóa chính mình.');
          if (cur.status === 'INVITED') throw new Error('Đang chờ chấp nhận lời mời.');
          if (dto.action === 'lock' && cur.status === 'LOCKED') throw new Error('Đã bị khóa.');
          if (dto.action === 'unlock' && cur.status === 'ACTIVE') throw new Error('Đang hoạt động.');
          await this.assertCanManage(u, cur, 'Không đủ thẩm quyền');
          if (cur.role.key === 'SUPER_ADMIN') { if (u.roleKey !== 'SUPER_ADMIN') throw new Error('Chỉ Super Admin quản lý Super Admin.'); if (dto.action === 'lock') throw new Error('Không khóa hàng loạt Super Admin — làm riêng từng người.'); }
        } else if (dto.action === 'logoutAll') {
          await this.assertCanManage(u, cur, 'Không đủ thẩm quyền');
        } else if (dto.action === 'setRole') {
          if (id === u.id) throw new Error('Không thể tự đổi vai trò của chính mình.');
          if (cur.roleId === role!.id) throw new Error('Đã đúng vai trò này.');
          await this.assertCanManage(u, cur, 'Không đủ thẩm quyền');
          if (cur.role.key === 'SUPER_ADMIN') throw new Error('Không đổi vai trò Super Admin hàng loạt — làm riêng từng người.');
        } else if (dto.action === 'setDepartment') {
          if (id !== u.id) await this.assertCanManage(u, cur, 'Không đủ thẩm quyền');
          if ((cur.departmentId ?? null) === (dep.departmentId ?? null) && (dep.departmentId || !cur.department)) throw new Error('Đã thuộc phòng ban này.');
        } else if (dto.action === 'addToTeam') {
          if (cur.teamMemberships.some((m) => m.teamId === team!.id)) throw new Error('Đã là thành viên team.');
          if (cur.status !== 'ACTIVE') throw new Error('Tài khoản đang bị khóa.');
        } else if (dto.action === 'removeFromTeam') {
          if (!cur.teamMemberships.some((m) => m.teamId === team!.id)) throw new Error('Không phải thành viên team.');
        }
        ok.push(cur);
      } catch (e) { skipped.push({ id, name: cur.fullName, reason: (e as Error).message }); }
    }
    const result = { action: dto.action, requested: ids.length, matched: ok.length, affected: dto.dryRun ? 0 : ok.length, dryRun: !!dto.dryRun, skipped: skipped.slice(0, 200), skippedCount: skipped.length, sample: ok.slice(0, 10).map((x) => x.fullName) };
    if (dto.dryRun || !ok.length) return result;
    const okIds = ok.map((x) => x.id);
    switch (dto.action) {
      case 'lock': await this.prisma.user.updateMany({ where: { id: { in: okIds } }, data: { status: 'LOCKED', failedLogins: 0, lockedUntil: null } }); for (const id of okIds) await this.revokeSessions(id); break;
      case 'unlock': await this.prisma.user.updateMany({ where: { id: { in: okIds } }, data: { status: 'ACTIVE', failedLogins: 0, lockedUntil: null } }); break;
      case 'logoutAll': for (const id of okIds) await this.revokeSessions(id); break;
      case 'setRole': await this.prisma.user.updateMany({ where: { id: { in: okIds } }, data: { roleId: role!.id } }); break;
      case 'setDepartment': await this.prisma.user.updateMany({ where: { id: { in: okIds } }, data: dep as any }); break;
      case 'addToTeam': await this.prisma.teamMember.createMany({ data: okIds.map((userId) => ({ teamId: team!.id, userId, organizationId: u.orgId, role: 'MEMBER' as const })), skipDuplicates: true }); break;
      case 'removeFromTeam': await this.prisma.teamMember.deleteMany({ where: { teamId: team!.id, userId: { in: okIds } } }); break;
    }
    for (const id of okIds) { this.ctx.invalidateUser(id); }
    this.access.invalidate();
    const label: Record<string, string> = { lock: 'Khóa', unlock: 'Mở khóa', logoutAll: 'Buộc đăng xuất', setRole: `Đổi vai trò → ${role?.name}`, setDepartment: 'Đổi phòng ban', addToTeam: `Thêm vào team ${team?.name}`, removeFromTeam: `Gỡ khỏi team ${team?.name}` };
    for (const x of ok) await this.audit.record(u, { action: `employee.bulk_${dto.action}`, entityType: 'user', entityId: x.id, summary: `${label[dto.action]}: ${x.fullName} (hàng loạt ${ok.length})` });
    return result;
  }

  /** Chuyển toàn bộ việc đang mở + phụ trách công ty sang người khác. */
  async transfer(u: AuthUser, fromId: string, toId: string) {
    if (fromId === toId) throw new BadRequestException('Người nhận phải khác người chuyển.');
    const from = await this.prisma.user.findFirst({ where: { id: fromId, organizationId: u.orgId, deletedAt: null, userType: 'STAFF' }, include: { role: true } });
    if (!from) throw new NotFoundException('Không tìm thấy nhân viên.');
    await this.assertCanManage(u, from, 'Không thể bàn giao công việc của nhân viên này');
    const to = await this.prisma.user.findFirst({ where: { id: toId, organizationId: u.orgId, deletedAt: null, userType: 'STAFF', status: 'ACTIVE' } });
    if (!to) throw new BadRequestException('Người nhận không hợp lệ.');
    const open = { organizationId: u.orgId, deletedAt: null, status: { notIn: ['COMPLETED', 'LOCKED', 'CANCELLED'] as any } };
    const [a, r, p] = await this.prisma.$transaction([
      this.prisma.task.updateMany({ where: { ...open, assigneeId: fromId }, data: { assigneeId: toId } }),
      this.prisma.task.updateMany({ where: { ...open, reviewerId: fromId }, data: { reviewerId: toId } }),
      this.prisma.task.updateMany({ where: { ...open, approverId: fromId }, data: { approverId: toId } }),
    ]);
    const members = await this.prisma.companyMember.findMany({ where: { organizationId: u.orgId, userId: fromId } });
    for (const m of members) {
      await this.prisma.companyMember.upsert({ where: { companyId_userId_memberRole: { companyId: m.companyId, userId: toId, memberRole: m.memberRole } }, create: { organizationId: u.orgId, companyId: m.companyId, userId: toId, memberRole: m.memberRole }, update: {} });
    }
    await this.prisma.companyMember.deleteMany({ where: { organizationId: u.orgId, userId: fromId } });
    this.access.invalidate();
    await this.audit.record(u, { action: 'employee.transfer', entityType: 'user', entityId: fromId, summary: `Chuyển giao ${a.count + r.count + p.count} vai trò công việc và ${members.length} công ty sang ${to.fullName}` });
    return { tasks: a.count + r.count + p.count, companies: members.length };
  }
}
