import { BadRequestException, Body, Controller, Delete, Get, Module, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsObject, IsOptional, IsString, IsUUID } from 'class-validator';
import { NOTIFICATION_EVENTS } from '@taxflow/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit.service';
import { AuthUser } from '../../common/auth.types';
import { CurrentUser, RequirePerms } from '../../common/decorators';
import { DEFAULT_RULES, NotificationsService } from '../../common/notifications.service';
import { PageQuery, pageOf, paging } from '../../common/pagination';

class NQuery extends PageQuery {
  @IsOptional() @IsIn(['all', 'unread', 'important']) filter?: string;
  @IsOptional() @IsIn(['TASK', 'DEADLINE', 'DOCUMENT', 'APPROVAL', 'SYSTEM']) category?: string;
}
class IdsBody { @IsArray() @ArrayMaxSize(500) @IsUUID(undefined, { each: true }) ids: string[]; }
class RuleBody {
  @IsString() event: string;
  @IsBoolean() inApp: boolean;
  @IsBoolean() email: boolean;
  @IsArray() @IsIn(['ASSIGNEE', 'REVIEWER', 'APPROVER', 'ASSIGNER', 'CHIEF', 'MANAGER'], { each: true }) recipients: string[];
  @IsBoolean() isActive: boolean;
}
class PrefsBody { @IsOptional() @IsBoolean() emailNotifications?: boolean; }
void IsObject;

@ApiTags('notifications') @ApiBearerAuth() @Controller()
export class NotificationsController {
  constructor(private prisma: PrismaService, private notif: NotificationsService, private audit: AuditService) {}

  @Get('notifications')
  async list(@CurrentUser() u: AuthUser, @Query() q: NQuery) {
    const p = paging(q);
    const where: any = { userId: u.id, organizationId: u.orgId, ...(q.filter === 'unread' ? { isRead: false } : {}), ...(q.filter === 'important' ? { isImportant: true } : {}), ...(q.category ? { category: q.category } : {}), ...(q.q ? { title: { contains: q.q, mode: 'insensitive' } } : {}) };
    const [items, total, unread] = await Promise.all([
      this.prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, take: p.take, skip: p.skip }),
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({ where: { userId: u.id, organizationId: u.orgId, isRead: false } }),
    ]);
    return { ...pageOf(items, total, p), unread };
  }
  @Get('notifications/unread-count') async unread(@CurrentUser() u: AuthUser) { return { unread: await this.prisma.notification.count({ where: { userId: u.id, organizationId: u.orgId, isRead: false } }) }; }
  @Post('notifications/read') async read(@CurrentUser() u: AuthUser, @Body() b: IdsBody) {
    const r = await this.prisma.notification.updateMany({ where: { id: { in: b.ids }, userId: u.id, isRead: false }, data: { isRead: true, readAt: new Date() } });
    return { updated: r.count };
  }
  @Post('notifications/read-all') async readAll(@CurrentUser() u: AuthUser) {
    const r = await this.prisma.notification.updateMany({ where: { userId: u.id, organizationId: u.orgId, isRead: false }, data: { isRead: true, readAt: new Date() } });
    return { updated: r.count };
  }
  @Patch('notifications/:id/important') async important(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body('isImportant') v: boolean) {
    const r = await this.prisma.notification.updateMany({ where: { id, userId: u.id }, data: { isImportant: !!v } });
    if (!r.count) throw new NotFoundException('Không tìm thấy thông báo.');
    return { ok: true };
  }
  @Delete('notifications/:id') async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const r = await this.prisma.notification.deleteMany({ where: { id, userId: u.id } });
    if (!r.count) throw new NotFoundException('Không tìm thấy thông báo.');
    return { ok: true };
  }
  @Put('notifications/preferences') async prefs(@CurrentUser() u: AuthUser, @Body() b: PrefsBody) {
    const cur = await this.prisma.user.findFirstOrThrow({ where: { id: u.id, organizationId: u.orgId }, select: { preferences: true } });
    await this.prisma.user.update({ where: { id: u.id }, data: { preferences: { ...(cur.preferences as object), ...(b.emailNotifications !== undefined ? { emailNotifications: b.emailNotifications } : {}) } } });
    return { ok: true };
  }

  // Quy tắc thông báo của tổ chức
  @Get('notification-rules') @RequirePerms('notification:manage')
  async rules(@CurrentUser() u: AuthUser) {
    const rows = await this.prisma.notificationRule.findMany({ where: { organizationId: u.orgId } });
    const by = new Map(rows.map((r) => [r.event, r]));
    const events = new Set([...Object.keys(DEFAULT_RULES), ...Object.keys(NOTIFICATION_EVENTS)]);
    return [...events].map((e) => { const r = by.get(e); const d = DEFAULT_RULES[e]; return { event: e, label: (NOTIFICATION_EVENTS as any)[e] ?? e, inApp: r?.inApp ?? d?.inApp ?? true, email: r?.email ?? d?.email ?? false, recipients: r?.recipients ?? d?.recipients ?? [], isActive: r?.isActive ?? true, customized: !!r }; });
  }
  @Put('notification-rules') @RequirePerms('notification:manage')
  async saveRule(@CurrentUser() u: AuthUser, @Body() b: RuleBody) {
    if (!(b.event in NOTIFICATION_EVENTS) && !(b.event in DEFAULT_RULES)) throw new BadRequestException('Sự kiện thông báo không tồn tại.');
    await this.prisma.notificationRule.upsert({ where: { organizationId_event: { organizationId: u.orgId, event: b.event } }, update: { inApp: b.inApp, email: b.email, recipients: b.recipients, isActive: b.isActive }, create: { organizationId: u.orgId, event: b.event, inApp: b.inApp, email: b.email, recipients: b.recipients, isActive: b.isActive } });
    this.notif.clearRuleCache();
    await this.audit.record(u, { action: 'notification_rule.update', entityType: 'notification_rule', summary: `Cập nhật quy tắc thông báo ${b.event}`, after: b });
    return { ok: true };
  }
}

@Module({ controllers: [NotificationsController] })
export class NotificationsModule {}
