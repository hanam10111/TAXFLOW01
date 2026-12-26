import { Body, ConflictException, Controller, Delete, Get, Injectable, Module, NotFoundException, BadRequestException, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser } from '../../common/auth.types';
import { CurrentUser, RequirePerms } from '../../common/decorators';

class DepartmentDto {
  @IsString() @MinLength(2, { message: 'Tên phòng ban quá ngắn.' }) @MaxLength(120) name: string;
  @IsOptional() @IsString() @MaxLength(30) code?: string | null;
  @IsOptional() @IsString() @MaxLength(500) description?: string | null;
  @IsOptional() @IsUUID() parentId?: string | null;
  @IsOptional() @IsUUID() headUserId?: string | null;
}
class MembersDto { @IsArray() @ArrayMaxSize(1000) @IsUUID(undefined, { each: true }) userIds: string[]; }

@Injectable()
export class DepartmentsService {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  async list(u: AuthUser) {
    const [rows, counts] = await Promise.all([
      this.prisma.department.findMany({ where: { organizationId: u.orgId, deletedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], include: { head: { select: { id: true, fullName: true } } } }),
      this.prisma.user.groupBy({ by: ['departmentId'], where: { organizationId: u.orgId, deletedAt: null, departmentId: { not: null } }, _count: { _all: true } }),
    ]);
    const cnt = new Map(counts.map((c) => [c.departmentId, c._count._all]));
    return rows.map((d) => ({ id: d.id, code: d.code, name: d.name, description: d.description, parentId: d.parentId, head: d.head, memberCount: cnt.get(d.id) ?? 0 }));
  }

  async get(u: AuthUser, id: string) {
    const d = await this.prisma.department.findFirst({ where: { id, organizationId: u.orgId, deletedAt: null }, include: { head: { select: { id: true, fullName: true } }, members: { where: { deletedAt: null }, select: { id: true, fullName: true, email: true, position: true, status: true }, orderBy: { fullName: 'asc' } } } });
    if (!d) throw new NotFoundException('Không tìm thấy phòng ban.');
    return { id: d.id, code: d.code, name: d.name, description: d.description, parentId: d.parentId, head: d.head, members: d.members };
  }

  private async validate(u: AuthUser, dto: DepartmentDto, selfId?: string) {
    const name = dto.name.trim();
    const dup = await this.prisma.department.findFirst({ where: { organizationId: u.orgId, deletedAt: null, name: { equals: name, mode: 'insensitive' }, ...(selfId ? { id: { not: selfId } } : {}) }, select: { id: true } });
    if (dup) throw new ConflictException('Đã có phòng ban trùng tên.');
    const code = dto.code?.trim() || null;
    if (code) {
      const c = await this.prisma.department.findFirst({ where: { organizationId: u.orgId, deletedAt: null, code: { equals: code, mode: 'insensitive' }, ...(selfId ? { id: { not: selfId } } : {}) }, select: { id: true } });
      if (c) throw new ConflictException('Đã có phòng ban trùng mã.');
    }
    if (dto.parentId) {
      if (dto.parentId === selfId) throw new BadRequestException('Phòng ban không thể là cấp trên của chính nó.');
      // đi ngược lên từ cấp trên mới: nếu gặp chính phòng ban này → vòng lặp
      let cur: string | null = dto.parentId; const seen = new Set<string>();
      while (cur) {
        if (seen.has(cur)) break; seen.add(cur);
        const p: { id: string; parentId: string | null } | null = await this.prisma.department.findFirst({ where: { id: cur, organizationId: u.orgId, deletedAt: null }, select: { id: true, parentId: true } });
        if (!p) throw new BadRequestException('Phòng ban cấp trên không hợp lệ.');
        if (selfId && p.parentId === selfId) throw new BadRequestException('Không thể đặt phòng ban con làm cấp trên (tạo vòng lặp).');
        cur = p.parentId;
      }
    }
    if (dto.headUserId && !(await this.prisma.user.count({ where: { id: dto.headUserId, organizationId: u.orgId, deletedAt: null, userType: 'STAFF' } }))) throw new BadRequestException('Trưởng phòng không hợp lệ.');
    return { name, code, description: dto.description?.trim() || null, parentId: dto.parentId ?? null, headUserId: dto.headUserId ?? null };
  }

  async create(u: AuthUser, dto: DepartmentDto) {
    const data = await this.validate(u, dto);
    const d = await this.prisma.department.create({ data: { organizationId: u.orgId, ...data } });
    await this.audit.record(u, { action: 'department.create', entityType: 'department', entityId: d.id, summary: `Tạo phòng ban ${d.name}`, after: data });
    return d;
  }

  async update(u: AuthUser, id: string, dto: DepartmentDto) {
    const cur = await this.get(u, id);
    const data = await this.validate(u, dto, id);
    const d = await this.prisma.$transaction(async (tx) => {
      const upd = await tx.department.update({ where: { id }, data });
      // giữ cột chuỗi cũ của nhân viên đồng bộ với tên mới
      if (upd.name !== cur.name) await tx.user.updateMany({ where: { organizationId: u.orgId, departmentId: id }, data: { department: upd.name } });
      return upd;
    });
    await this.audit.record(u, { action: 'department.update', entityType: 'department', entityId: id, summary: `Cập nhật phòng ban ${d.name}`, before: { name: cur.name, code: cur.code, parentId: cur.parentId, headUserId: cur.head?.id ?? null }, after: data });
    return d;
  }

  async remove(u: AuthUser, id: string) {
    const d = await this.get(u, id);
    const [members, children] = await Promise.all([
      this.prisma.user.count({ where: { organizationId: u.orgId, departmentId: id, deletedAt: null } }),
      this.prisma.department.count({ where: { organizationId: u.orgId, parentId: id, deletedAt: null } }),
    ]);
    if (members) throw new ConflictException(`Phòng ban còn ${members} nhân viên. Hãy chuyển họ sang phòng ban khác trước khi xóa.`);
    if (children) throw new ConflictException(`Phòng ban còn ${children} phòng ban con. Hãy chuyển hoặc xóa chúng trước.`);
    await this.prisma.department.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.record(u, { action: 'department.delete', entityType: 'department', entityId: id, summary: `Xóa phòng ban ${d.name}` });
    return { ok: true };
  }

  /** Chuyển các nhân viên vào phòng ban (mỗi nhân viên chỉ thuộc 1 phòng ban). Không gỡ người khác. */
  async addMembers(u: AuthUser, id: string, dto: MembersDto) {
    const d = await this.get(u, id);
    const ids = [...new Set(dto.userIds)];
    if (await this.prisma.user.count({ where: { id: { in: ids }, organizationId: u.orgId, deletedAt: null, userType: 'STAFF' } }) !== ids.length) throw new BadRequestException('Có nhân viên không hợp lệ.');
    await this.prisma.user.updateMany({ where: { id: { in: ids }, organizationId: u.orgId }, data: { departmentId: id, department: d.name } });
    await this.audit.record(u, { action: 'department.members', entityType: 'department', entityId: id, summary: `Chuyển ${ids.length} nhân viên vào phòng ban ${d.name}`, after: { userIds: ids } });
    return { ok: true, count: ids.length };
  }
}

@ApiTags('departments') @ApiBearerAuth() @Controller('departments')
export class DepartmentsController {
  constructor(private svc: DepartmentsService) {}
  @Get() @RequirePerms('department:view') list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }
  @Get(':id') @RequirePerms('department:view') get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.get(u, id); }
  @Post() @RequirePerms('department:manage') create(@CurrentUser() u: AuthUser, @Body() dto: DepartmentDto) { return this.svc.create(u, dto); }
  @Put(':id') @RequirePerms('department:manage') update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DepartmentDto) { return this.svc.update(u, id, dto); }
  @Delete(':id') @RequirePerms('department:manage') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.remove(u, id); }
  @Post(':id/members') @RequirePerms('department:manage', 'employee:update') members(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MembersDto) { return this.svc.addMembers(u, id, dto); }
}

@Module({ controllers: [DepartmentsController], providers: [DepartmentsService] })
export class DepartmentsModule {}
