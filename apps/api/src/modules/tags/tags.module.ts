import { Body, Controller, Delete, Get, Injectable, Module, NotFoundException, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser } from '../../common/auth.types';
import { CurrentUser, RequirePerms } from '../../common/decorators';

class TagDto { @IsString() @MinLength(1) @MaxLength(50) name: string; @IsOptional() @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'Màu phải dạng #RRGGBB.' }) color?: string; }

@Injectable()
export class TagsService {
  constructor(private prisma: PrismaService, private audit: AuditService) {}
  async list(u: AuthUser) {
    const tags = await this.prisma.tag.findMany({ where: { organizationId: u.orgId }, orderBy: { name: 'asc' }, include: { _count: { select: { companies: true, tasks: true } } } });
    return tags.map((t) => ({ id: t.id, name: t.name, color: t.color, companyCount: t._count.companies, taskCount: t._count.tasks }));
  }
  async create(u: AuthUser, dto: TagDto) {
    const t = await this.prisma.tag.create({ data: { organizationId: u.orgId, name: dto.name.trim(), color: dto.color ?? '#64748b' } });
    await this.audit.record(u, { action: 'tag.create', entityType: 'tag', entityId: t.id, summary: `Tạo tag ${t.name}` });
    return t;
  }
  async update(u: AuthUser, id: string, dto: TagDto) {
    const cur = await this.prisma.tag.findFirst({ where: { id, organizationId: u.orgId } });
    if (!cur) throw new NotFoundException('Không tìm thấy tag.');
    return this.prisma.tag.update({ where: { id }, data: { name: dto.name.trim(), color: dto.color ?? cur.color } });
  }
  async remove(u: AuthUser, id: string) {
    const cur = await this.prisma.tag.findFirst({ where: { id, organizationId: u.orgId } });
    if (!cur) throw new NotFoundException('Không tìm thấy tag.');
    await this.prisma.tag.delete({ where: { id } });
    await this.audit.record(u, { action: 'tag.delete', entityType: 'tag', entityId: id, summary: `Xóa tag ${cur.name}` });
    return { ok: true };
  }
}

@ApiTags('tags') @ApiBearerAuth() @Controller('tags')
export class TagsController {
  constructor(private svc: TagsService) {}
  @Get() list(@CurrentUser() u: AuthUser) { return this.svc.list(u); }
  @Post() @RequirePerms('tag:manage') create(@CurrentUser() u: AuthUser, @Body() dto: TagDto) { return this.svc.create(u, dto); }
  @Put(':id') @RequirePerms('tag:manage') update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: TagDto) { return this.svc.update(u, id, dto); }
  @Delete(':id') @RequirePerms('tag:manage') remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.svc.remove(u, id); }
}

@Module({ controllers: [TagsController], providers: [TagsService] })
export class TagsModule {}
