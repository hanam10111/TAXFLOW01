import { Body, Controller, Delete, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post, Put, BadRequestException } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, IsUUID, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { ConflictException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { AccessService } from '../../common/access.service';
import { AuthUser } from '../../common/auth.types';
import { CurrentUser, RequirePerms } from '../../common/decorators';

class TeamDto { @IsString() @MinLength(2) @MaxLength(120) name: string; @IsOptional() @IsString() @MaxLength(500) description?: string; }
class MemberDto { @IsUUID() userId: string; @IsIn(['LEAD', 'MEMBER']) role: 'LEAD' | 'MEMBER'; }
class MembersDto { @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => MemberDto) members: MemberDto[]; }
class CompaniesDto { @IsArray() @ArrayMaxSize(5000) @IsUUID(undefined, { each: true }) companyIds: string[]; }

@Injectable()
export class TeamsService {
  constructor(private prisma: PrismaService, private audit: AuditService, private access: AccessService) {}
  async list(u: AuthUser) {
    const rows = await this.prisma.team.findMany({
      where: { organizationId: u.orgId, deletedAt: null }, orderBy: { name: 'asc' },
      include: { _count: { select: { members: true, companies: true } }, members: { where: { role: 'LEAD' }, select: { user: { select: { id: true, fullName: true } } } } },
    });
    return rows.map((t) => ({ id: t.id, name: t.name, description: t.description, memberCount: t._count.members, companyCount: t._count.companies, leads: t.members.map((m) => m.user) }));
  }
  async get(u: AuthUser, id: string) {
    const t = await this.prisma.team.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null }, include: { members: { include: { user: { select: { id: true, fullName: true, email: true, position: true } } } }, companies: { include: { company: { select: { id: true, code: true, name: true, taxCode: true } } } } } });
    if (!t) throw new NotFoundException('Không tìm thấy team.');
    return { id: t.id, name: t.name, description: t.description, members: t.members.map((m) => ({ ...m.user, role: m.role })), companies: t.companies.map((c) => c.company) };
  }
  private async assertNameFree(u: AuthUser, name: string, exceptId?: string) {
    const dup = await this.prisma.team.findFirst({ where: { organizationId: u.orgId, deletedAt: null, name: { equals: name.trim(), mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) }, select: { id: true } });
    if (dup) throw new ConflictException('Đã có team trùng tên.');
  }
  async create(u: AuthUser, dto: TeamDto) {
    await this.assertNameFree(u, dto.name);
    const t = await this.prisma.team.create({ data: { organizationId: u.orgId, name: dto.name.trim(), description: dto.description } });
    await this.audit.record(u, { action: 'team.create', entityType: 'team', entityId: t.id, summary: `Tạo team ${t.name}` });
    return t;
  }
  async update(u: AuthUser, id: string, dto: TeamDto) {
    await this.get(u, id);
    await this.assertNameFree(u, dto.name, id);
    const t = await this.prisma.team.update({ where: { id }, data: { name: dto.name.trim(), description: dto.description } });
    await this.audit.record(u, { action: 'team.update', entityType: 'team', entityId: id, summary: `Cập nhật team ${t.name}` });
    return t;
  }
  async remove(u: AuthUser, id: string) {
    const t = await this.get(u, id);
    await this.prisma.team.update({ where: { id }, data: { deletedAt: new Date() } });
    this.access.invalidate();
    await this.audit.record(u, { action: 'team.delete', entityType: 'team', entityId: id, summary: `Xóa team ${t.name}` });
    return { ok: true };
  }
  async setMembers(u: AuthUser, id: string, dto: MembersDto) {
    await this.get(u, id);
    const ids = [...new Set(dto.members.map((m) => m.userId))];
    const valid = await this.prisma.user.count({ where: { id: { in: ids }, organizationId: u.orgId, deletedAt: null, userType: 'STAFF' } });
    if (valid !== ids.length) throw new BadRequestException('Có nhân viên không hợp lệ.');
    await this.prisma.$transaction([
      this.prisma.teamMember.deleteMany({ where: { teamId: id } }),
      this.prisma.teamMember.createMany({ data: dto.members.map((m) => ({ teamId: id, userId: m.userId, organizationId: u.orgId, role: m.role })), skipDuplicates: true }),
    ]);
    this.access.invalidate();
    await this.audit.record(u, { action: 'team.members', entityType: 'team', entityId: id, summary: `Cập nhật thành viên team (${ids.length} người)`, after: { userIds: ids } });
    return { ok: true, count: ids.length };
  }
  async setCompanies(u: AuthUser, id: string, dto: CompaniesDto) {
    await this.get(u, id);
    const ids = [...new Set(dto.companyIds)];
    const valid = await this.prisma.company.count({ where: { id: { in: ids }, organizationId: u.orgId, deletedAt: null } });
    if (valid !== ids.length) throw new BadRequestException('Có doanh nghiệp không hợp lệ.');
    await this.prisma.$transaction([
      this.prisma.teamCompany.deleteMany({ where: { teamId: id } }),
      this.prisma.teamCompany.createMany({ data: ids.map((companyId) => ({ teamId: id, companyId, organizationId: u.orgId })), skipDuplicates: true }),
    ]);
    this.access.invalidate();
    await this.audit.record(u, { action: 'team.companies', entityType: 'team', entityId: id, summary: `Giao ${ids.length} doanh nghiệp cho team` });
    return { ok: true, count: ids.length };
  }
}

@ApiTags('teams') @ApiBearerAuth() @Controller('teams')
export class TeamsController {
  constructor(private svc: TeamsService) {}
  @Get() @RequirePerms('team:view') list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }
  @Get(':id') @RequirePerms('team:view') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u, id); }
  @Post() @RequirePerms('team:manage') create(@CurrentUser() u: AuthUser, @Body() dto: TeamDto) { return this.svc.create(u, dto); }
  @Put(':id') @RequirePerms('team:manage') update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TeamDto) { return this.svc.update(u, id, dto); }
  @Delete(':id') @RequirePerms('team:manage') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.remove(u, id); }
  @Put(':id/members') @RequirePerms('team:manage') members(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MembersDto) { return this.svc.setMembers(u, id, dto); }
  @Put(':id/companies') @RequirePerms('team:manage', 'company:assign') companies(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CompaniesDto) { return this.svc.setCompanies(u, id, dto); }
}

@Module({ controllers: [TeamsController], providers: [TeamsService] })
export class TeamsModule {}
