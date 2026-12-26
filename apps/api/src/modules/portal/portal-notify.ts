import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthTokensService } from '../../common/auth-tokens.service';
import { NotificationsService } from '../../common/notifications.service';

/** Thông báo hai chiều của Cổng khách hàng: khách gửi → nhân viên phụ trách; nhân viên trả lời/chia sẻ → khách (email). */
@Injectable()
export class PortalNotify {
  private log = new Logger('Portal');
  constructor(private prisma: PrismaService, private notif: NotificationsService, private tokens: AuthTokensService) {}

  /** Người phụ trách yêu cầu; nếu không có thì người được phân công doanh nghiệp; nếu vẫn không có thì người quản lý yêu cầu toàn tổ chức. */
  private async staffFor(orgId: string, companyId: string, assigneeId?: string | null) {
    const live = { organizationId: orgId, deletedAt: null, status: 'ACTIVE' as const, userType: 'STAFF' as const };
    if (assigneeId && (await this.prisma.user.count({ where: { ...live, id: assigneeId } }))) return [assigneeId];
    const members = await this.prisma.companyMember.findMany({ where: { organizationId: orgId, companyId }, select: { userId: true } });
    const ids = members.length ? (await this.prisma.user.findMany({ where: { ...live, id: { in: members.map((m) => m.userId) } }, select: { id: true } })).map((x) => x.id) : [];
    if (ids.length) return ids;
    return (await this.prisma.user.findMany({ where: { ...live, role: { dataScope: 'ALL', permissions: { some: { permission: { key: 'request:manage' } } } } }, select: { id: true }, take: 20 })).map((x) => x.id);
  }

  async toStaff(p: { orgId: string; companyId: string; assigneeId?: string | null; title: string; body: string; link: string; dedupeKey: string }) {
    try {
      await this.notif.notify({ orgId: p.orgId, event: 'client.submitted', category: 'DOCUMENT', userIds: await this.staffFor(p.orgId, p.companyId, p.assigneeId), title: p.title, body: p.body, link: p.link, dedupeKey: p.dedupeKey, important: true });
    } catch (e) { this.log.error(`Không tạo được thông báo cho nhân viên: ${(e as Error).message}`); }
  }

  /** Gửi email cho mọi tài khoản khách đang hoạt động của doanh nghiệp. Chạy nền – lỗi gửi thư không làm hỏng thao tác chính. */
  toClients(p: { orgId: string; companyId: string; subject: string; lines: string[]; path: string; dedupe: string }) {
    void (async () => {
      const users = await this.prisma.user.findMany({ where: { organizationId: p.orgId, clientCompanyId: p.companyId, userType: 'CLIENT', status: 'ACTIVE', deletedAt: null }, select: { id: true, organizationId: true, email: true }, take: 50 });
      for (const u of users) await this.tokens.mail(u, p.subject, p.lines, { label: 'Mở Cổng khách hàng', url: `${this.tokens.appUrl()}${p.path}` }, p.dedupe).catch((e) => this.log.warn(`Không gửi được email cho khách: ${(e as Error).message}`));
    })().catch((e) => this.log.error(`Thông báo khách hàng thất bại: ${(e as Error).message}`));
  }
}
