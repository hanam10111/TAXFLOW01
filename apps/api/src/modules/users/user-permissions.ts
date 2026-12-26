import { BadRequestException, Body, Controller, ForbiddenException, Get, Injectable, NotFoundException, Param, ParseUUIDPipe, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsOptional, IsString, MaxLength } from 'class-validator';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { AuthUser } from '../../common/auth.types';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { UserContextService, effectivePermissions } from '../../common/user-context.service';
import { assertOutranks } from '../../common/rbac.util';

class SetOverridesDto {
  @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) grant: string[];
  @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) deny: string[];
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

/** Quyền riêng từng tài khoản: cộng/trừ lên quyền của vai trò. */
@Injectable()
export class UserPermissionsService {
  constructor(private prisma: PrismaService, private audit: AuditService, private ctx: UserContextService) {}

  private async target(u: AuthUser, id: string) {
    const t = await this.prisma.user.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null, userType: 'STAFF' }, include: { role: { include: { permissions: { include: { permission: { select: { key: true } } } } } }, permissionOverrides: true } });
    if (!t) throw new NotFoundException('Không tìm thấy nhân viên.');
    return t;
  }

  private shape(t: any) {
    const roleKeys: string[] = t.role.permissions.map((p: any) => p.permission.key).sort();
    const grant = t.permissionOverrides.filter((o: any) => o.effect === 'GRANT').map((o: any) => o.permissionKey).sort();
    const deny = t.permissionOverrides.filter((o: any) => o.effect === 'DENY').map((o: any) => o.permissionKey).sort();
    const effective = [...effectivePermissions(roleKeys, t.permissionOverrides)].sort();
    return { userId: t.id, role: { id: t.role.id, key: t.role.key, name: t.role.name, dataScope: t.role.dataScope }, rolePermissions: roleKeys, grant, deny, effective, note: t.permissionOverrides[0]?.note ?? null };
  }

  async get(u: AuthUser, id: string) {
    const t = await this.target(u, id);
    // Chỉ người có quyền quản lý vai trò mới xem được chi tiết; ai cũng xem được quyền của chính mình.
    if (t.id !== u.id && !u.permissions.has('role:manage')) throw new ForbiddenException('Bạn không có quyền xem quyền chi tiết của tài khoản này.');
    return this.shape(t);
  }

  async set(u: AuthUser, id: string, dto: SetOverridesDto) {
    const t = await this.target(u, id);
    if (t.id === u.id) throw new ForbiddenException('Không thể tự thay đổi quyền riêng của chính mình.');
    if (t.role.key === 'SUPER_ADMIN') throw new BadRequestException('Super Admin luôn có đầy đủ quyền; không đặt quyền riêng cho tài khoản này.');
    await assertOutranks(this.prisma, u, t.role, 'Không thể đặt quyền riêng');
    const grant = [...new Set(dto.grant)]; const deny = [...new Set(dto.deny)];
    const both = grant.filter((k) => deny.includes(k));
    if (both.length) throw new BadRequestException(`Quyền ${both[0]} không thể vừa cấp thêm vừa chặn.`);
    const known = new Set((await this.prisma.permission.findMany({ select: { key: true } })).map((p) => p.key));
    const unknown = [...grant, ...deny].filter((k) => !known.has(k));
    if (unknown.length) throw new BadRequestException(`Quyền không tồn tại: ${unknown[0]}.`);
    // Chống leo thang: chỉ được cấp thêm quyền mà chính mình đang có.
    if (u.roleKey !== 'SUPER_ADMIN') { const over = grant.filter((k) => !u.permissions.has(k)); if (over.length) throw new ForbiddenException(`Bạn chưa có quyền ${over[0]} nên không thể cấp cho người khác.`); }
    const roleKeys = new Set(t.role.permissions.map((p) => p.permission.key));
    const grantEff = grant.filter((k) => !roleKeys.has(k)); // đã có sẵn theo vai trò thì không cần cấp thêm
    const before = this.shape(t);
    const note = dto.note?.trim() || null;
    await this.prisma.$transaction([
      this.prisma.userPermissionOverride.deleteMany({ where: { userId: id } }),
      this.prisma.userPermissionOverride.createMany({ data: [...grantEff.map((k) => ({ k, e: 'GRANT' })), ...deny.map((k) => ({ k, e: 'DENY' }))].map((x) => ({ userId: id, organizationId: u.orgId, permissionKey: x.k, effect: x.e, note, createdById: u.id })) }),
    ]);
    this.ctx.invalidateUser(id);
    const after = this.shape(await this.target(u, id));
    await this.audit.record(u, { action: 'user.permissions_set', entityType: 'user', entityId: id, summary: `Đặt quyền riêng cho ${t.fullName}: thêm ${grantEff.length}, chặn ${deny.length}`, before: { grant: before.grant, deny: before.deny }, after: { grant: after.grant, deny: after.deny, note } });
    return { ...after, ignoredGrant: grant.filter((k) => roleKeys.has(k)) };
  }
}

@ApiTags('employees') @ApiBearerAuth() @Controller('employees')
export class UserPermissionsController {
  constructor(private svc: UserPermissionsService) {}
  @Get(':id/permissions') @RequirePerms('employee:view') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u, id); }
  @Put(':id/permissions') @RequirePerms('employee:update', 'role:manage') set(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SetOverridesDto) { return this.svc.set(u, id, dto); }
}
