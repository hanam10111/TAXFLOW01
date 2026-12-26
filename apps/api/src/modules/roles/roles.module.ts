import { PORTAL_ROLE_KEY } from '../portal/portal.common';
import { BadRequestException, Body, Controller, Delete, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post, Put, ForbiddenException } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { PERMISSIONS, SYSTEM_ROLES } from '@taxflow/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser } from '../../common/auth.types';
import { AccessService } from '../../common/access.service';
import { UserContextService } from '../../common/user-context.service';
import { CurrentUser, RequireAnyPerm, RequirePerms } from '../../common/decorators';
import { SCOPE_RANK, assertOutranks } from '../../common/rbac.util';

class RoleDto {
  @IsString() @MinLength(2) @MaxLength(100) name: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsIn(['ALL', 'TEAM', 'DEPARTMENT', 'ASSIGNED']) dataScope: 'ALL' | 'TEAM' | 'DEPARTMENT' | 'ASSIGNED';
  @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) permissionKeys: string[];
}
class CloneRoleDto { @Matches(/^[A-Z][A-Z0-9_]{2,40}$/, { message: 'Mã vai trò gồm chữ in hoa, số, gạch dưới.' }) key: string; @IsString() @MinLength(2) @MaxLength(100) name: string; }
class CreateRoleDto extends RoleDto { @Matches(/^[A-Z][A-Z0-9_]{2,40}$/, { message: 'Mã vai trò gồm chữ in hoa, số, gạch dưới.' }) key: string; }

@Injectable()
export class RolesService {
  constructor(private prisma: PrismaService, private audit: AuditService, private ctx: UserContextService, private access: AccessService) {}
  catalog() { return PERMISSIONS; }
  async list(u: AuthUser) {
    const roles = await this.prisma.role.findMany({ where: { organizationId: u.orgId, key: { not: PORTAL_ROLE_KEY } }, include: { permissions: { include: { permission: { select: { key: true } } } }, _count: { select: { users: true } } }, orderBy: { createdAt: 'asc' } });
    return roles.map((r) => ({ id: r.id, key: r.key, name: r.name, description: r.description, dataScope: r.dataScope, isSystem: r.isSystem, userCount: r._count.users, permissionKeys: r.permissions.map((p) => p.permission.key).sort() }));
  }
  /**
   * Cài các vai trò mẫu còn thiếu (Kế toán viên, Nhân viên nhập liệu, Kiểm soát nội bộ, Người chỉ xem báo cáo…) cho tổ chức ĐÃ có từ trước.
   * Chỉ THÊM vai trò chưa có theo mã; không đụng tới vai trò/quyền hiện có. Người không có đủ quyền của một mẫu thì không cài được mẫu đó.
   */
  async installTemplates(u: AuthUser) {
    const have = new Set((await this.prisma.role.findMany({ where: { organizationId: u.orgId }, select: { key: true } })).map((r) => r.key));
    const perms = await this.prisma.permission.findMany(); const pid = new Map(perms.map((p) => [p.key, p.id]));
    const created: string[] = []; const skipped: { key: string; reason: string }[] = [];
    for (const r of SYSTEM_ROLES) {
      if (have.has(r.key)) continue;
      if (u.roleKey !== 'SUPER_ADMIN') {
        if ((SCOPE_RANK[r.dataScope] ?? 0) > (SCOPE_RANK[u.dataScope] ?? 0)) { skipped.push({ key: r.key, reason: 'Phạm vi dữ liệu rộng hơn phạm vi của bạn.' }); continue; }
        const over = r.permissions.filter((k) => !u.permissions.has(k)); if (over.length) { skipped.push({ key: r.key, reason: `Bạn chưa có quyền: ${over.slice(0, 3).join(', ')}${over.length > 3 ? '…' : ''}` }); continue; }
      }
      const role = await this.prisma.role.create({ data: { organizationId: u.orgId, key: r.key, name: r.name, description: r.description, dataScope: r.dataScope, isSystem: true, permissions: { create: r.permissions.filter((k) => pid.has(k)).map((k) => ({ permissionId: pid.get(k)! })) } } });
      created.push(r.key);
      await this.audit.record(u, { action: 'role.install_template', entityType: 'role', entityId: role.id, summary: `Cài vai trò mẫu ${r.name}`, after: { key: r.key, permissions: r.permissions.length } });
    }
    return { created, skipped, alreadyHad: SYSTEM_ROLES.filter((r) => have.has(r.key)).map((r) => r.key) };
  }
  private async resolveKeys(u: AuthUser, keys: string[]) {
    const known = new Set(PERMISSIONS.map((p) => p.key));
    const bad = keys.filter((k) => !known.has(k));
    if (bad.length) throw new BadRequestException(`Quyền không tồn tại: ${bad.join(', ')}`);
    // Không được cấp quyền mà bản thân không có (trừ Super Admin)
    if (u.roleKey !== 'SUPER_ADMIN') { const over = keys.filter((k) => !u.permissions.has(k)); if (over.length) throw new ForbiddenException(`Bạn không thể cấp quyền mà bạn chưa có: ${over.join(', ')}`); }
    const rows = await this.prisma.permission.findMany({ where: { key: { in: keys } } });
    return rows.map((r) => r.id);
  }
  private assertScope(u: AuthUser, scope: string) {
    if (u.roleKey !== 'SUPER_ADMIN' && (SCOPE_RANK[scope] ?? 0) > (SCOPE_RANK[u.dataScope] ?? 0)) throw new ForbiddenException('Bạn không thể tạo / cấp vai trò có phạm vi dữ liệu rộng hơn phạm vi của chính bạn.');
  }
  /** Nhân bản vai trò (kể cả vai trò hệ thống) thành vai trò tùy chỉnh mới — chỉ được sao chép quyền mà bản thân có. */
  async clone(u: AuthUser, id: string, dto: CloneRoleDto) {
    const src = await this.prisma.role.findFirst({ where: { id, organizationId: u.orgId, key: { not: PORTAL_ROLE_KEY } }, include: { permissions: { include: { permission: { select: { key: true } } } } } });
    if (!src) throw new NotFoundException('Không tìm thấy vai trò.');
    if (src.key === 'SUPER_ADMIN' && u.roleKey !== 'SUPER_ADMIN') throw new ForbiddenException('Chỉ Super Admin được nhân bản vai trò Super Admin.');
    return this.create(u, { key: dto.key, name: dto.name, description: src.description ?? undefined, dataScope: src.dataScope, permissionKeys: src.permissions.map((p) => p.permission.key) });
  }
  async create(u: AuthUser, dto: CreateRoleDto) {
    this.assertScope(u, dto.dataScope);
    if (dto.key === PORTAL_ROLE_KEY) throw new BadRequestException('Mã vai trò này dành riêng cho hệ thống.');
    if (await this.prisma.role.findUnique({ where: { organizationId_key: { organizationId: u.orgId, key: dto.key } } })) throw new BadRequestException('Mã vai trò đã tồn tại.');
    const ids = await this.resolveKeys(u, dto.permissionKeys);
    const role = await this.prisma.role.create({ data: { organizationId: u.orgId, key: dto.key, name: dto.name, description: dto.description, dataScope: dto.dataScope, permissions: { create: ids.map((permissionId) => ({ permissionId })) } } });
    await this.audit.record(u, { action: 'role.create', entityType: 'role', entityId: role.id, summary: `Tạo vai trò ${role.name}`, after: { ...dto } });
    return role;
  }
  async update(u: AuthUser, id: string, dto: RoleDto) {
    const role = await this.prisma.role.findFirst({ where: { id, organizationId: u.orgId, key: { not: PORTAL_ROLE_KEY } }, include: { permissions: { include: { permission: true } } } });
    if (!role) throw new NotFoundException('Không tìm thấy vai trò.');
    if (role.key === 'SUPER_ADMIN') throw new ForbiddenException('Không được sửa vai trò Super Admin.');
    if (role.key === u.roleKey && u.roleKey !== 'SUPER_ADMIN') throw new ForbiddenException('Không được sửa vai trò của chính mình.');
    await assertOutranks(this.prisma, u, role, 'Không thể sửa vai trò này');
    this.assertScope(u, dto.dataScope);
    const ids = await this.resolveKeys(u, dto.permissionKeys);
    await this.prisma.$transaction([
      this.prisma.role.update({ where: { id }, data: { name: dto.name, description: dto.description, dataScope: dto.dataScope } }),
      this.prisma.rolePermission.deleteMany({ where: { roleId: id } }),
      this.prisma.rolePermission.createMany({ data: ids.map((permissionId) => ({ roleId: id, permissionId })) }),
    ]);
    this.ctx.invalidateAll(); this.access.invalidate();
    const before = role.permissions.map((p) => p.permission.key).sort();
    await this.audit.record(u, { action: 'role.update', entityType: 'role', entityId: id, summary: `Cập nhật vai trò ${dto.name}`, before: { dataScope: role.dataScope, permissionKeys: before }, after: { dataScope: dto.dataScope, permissionKeys: [...dto.permissionKeys].sort() } });
    return { ok: true };
  }
  async remove(u: AuthUser, id: string) {
    const role = await this.prisma.role.findFirst({ where: { id, organizationId: u.orgId, key: { not: PORTAL_ROLE_KEY } }, include: { _count: { select: { users: true } } } });
    if (!role) throw new NotFoundException('Không tìm thấy vai trò.');
    if (role.isSystem) throw new ForbiddenException('Không được xóa vai trò hệ thống.');
    await assertOutranks(this.prisma, u, role, 'Không thể xóa vai trò này');
    if (role._count.users) throw new BadRequestException(`Vai trò đang được gán cho ${role._count.users} người dùng.`);
    await this.prisma.role.delete({ where: { id } });
    await this.audit.record(u, { action: 'role.delete', entityType: 'role', entityId: id, summary: `Xóa vai trò ${role.name}` });
    return { ok: true };
  }
}

@ApiTags('roles') @ApiBearerAuth() @Controller()
export class RolesController {
  constructor(private svc: RolesService) {}
  @Get('roles') @RequireAnyPerm('role:manage', 'employee:view') list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }
  @Get('permissions') @RequireAnyPerm('role:manage', 'employee:view') catalog() { return this.svc.catalog(); }
  @Post('roles/install-templates') @RequirePerms('role:manage') installTemplates(@CurrentUser() u: AuthUser) { return this.svc.installTemplates(u); }
  @Post('roles') @RequirePerms('role:manage') create(@CurrentUser() u: AuthUser, @Body() dto: CreateRoleDto) { return this.svc.create(u, dto); }
  @Post('roles/:id/clone') @RequirePerms('role:manage') clone(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CloneRoleDto) { return this.svc.clone(u, id, dto); }
  @Put('roles/:id') @RequirePerms('role:manage') update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RoleDto) { return this.svc.update(u, id, dto); }
  @Delete('roles/:id') @RequirePerms('role:manage') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.remove(u, id); }
}

@Module({ controllers: [RolesController], providers: [RolesService] })
export class RolesModule {}
