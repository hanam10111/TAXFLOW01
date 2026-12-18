import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from './auth.types';
import { today } from './date.util';

/**
 * Phạm vi dữ liệu (data scope) dùng chung cho company / task / document / report.
 *  ALL      – mọi công ty trong tổ chức
 *  TEAM     – công ty của team mình + công ty mình được gán
 *  DEPARTMENT – công ty mình được gán + công ty được gán cho nhân viên cùng phòng ban (kể cả phòng ban con). Chưa có phòng ban → chỉ công ty mình được gán
 *  ASSIGNED – chỉ công ty mình được gán; công việc chỉ những việc mình liên quan
 */
@Injectable()
export class AccessService {
  private cache = new Map<string, { ids: string[]; exp: number }>();
  private delegCache = new Map<string, { rows: Array<{ fromUserId: string; scope: string }>; exp: number }>();
  constructor(private prisma: PrismaService) {}

  /** Ủy quyền kiểm tra/phê duyệt đang có hiệu lực mà `userId` là người ĐƯỢC ỦY QUYỀN (không bắc cầu). Có đệm 10 giây; `invalidate()` xóa đệm. */
  async delegationsTo(orgId: string, userId: string) {
    const key = `${orgId}:${userId}`; const hit = this.delegCache.get(key);
    if (hit && hit.exp > Date.now()) return hit.rows;
    const d = new Date(`${today()}T00:00:00.000Z`);
    const rows = await this.prisma.approvalDelegation.findMany({ where: { organizationId: orgId, toUserId: userId, revokedAt: null, startDate: { lte: d }, endDate: { gte: d } }, select: { fromUserId: true, scope: true } });
    this.delegCache.set(key, { rows, exp: Date.now() + 10_000 });
    return rows;
  }

  async companyIds(u: AuthUser): Promise<string[] | 'ALL'> {
    if (u.dataScope === 'ALL') return 'ALL';
    const ck = `${u.orgId}:${u.id}:${u.dataScope}`;
    const hit = this.cache.get(ck);
    if (hit && hit.exp > Date.now()) return hit.ids;
    const own = await this.prisma.companyMember.findMany({ where: { organizationId: u.orgId, userId: u.id }, select: { companyId: true } });
    const ids = new Set(own.map((m) => m.companyId));
    if (u.dataScope === 'TEAM') {
      const viaTeam = await this.prisma.teamCompany.findMany({
        where: { organizationId: u.orgId, team: { deletedAt: null, members: { some: { userId: u.id } } } }, select: { companyId: true },
      });
      viaTeam.forEach((t) => ids.add(t.companyId));
    }
    if (u.dataScope === 'DEPARTMENT') {
      const mates = await this.departmentUserIds(u.orgId, u.id);
      if (mates.length) (await this.prisma.companyMember.findMany({ where: { organizationId: u.orgId, userId: { in: mates } }, select: { companyId: true }, distinct: ['companyId'] })).forEach((m) => ids.add(m.companyId));
    }
    const arr = [...ids];
    this.cache.set(ck, { ids: arr, exp: Date.now() + 5_000 });
    return arr;
  }
  /** Mọi nhân viên (chưa xóa) thuộc phòng ban của `userId` và các phòng ban con. Chưa có phòng ban → []. */
  async departmentUserIds(orgId: string, userId: string): Promise<string[]> {
    const me = await this.prisma.user.findFirst({ where: { id: userId, organizationId: orgId, deletedAt: null }, select: { departmentId: true } });
    if (!me?.departmentId) return [];
    const deps = await this.prisma.$queryRaw<{ id: string }[]>`WITH RECURSIVE t AS (
      SELECT id FROM departments WHERE id = ${me.departmentId}::uuid AND "organizationId" = ${orgId}::uuid AND "deletedAt" IS NULL
      UNION SELECT d.id FROM departments d JOIN t ON d."parentId" = t.id WHERE d."organizationId" = ${orgId}::uuid AND d."deletedAt" IS NULL) SELECT id FROM t`;
    if (!deps.length) return [];
    return (await this.prisma.user.findMany({ where: { organizationId: orgId, deletedAt: null, departmentId: { in: deps.map((d) => d.id) } }, select: { id: true } })).map((x) => x.id);
  }
  invalidate(userId?: string) { this.delegCache.clear(); if (!userId) return this.cache.clear(); for (const k of this.cache.keys()) if (k.includes(`:${userId}:`)) this.cache.delete(k); }

  async companyWhere(u: AuthUser): Promise<Prisma.CompanyWhereInput> {
    const ids = await this.companyIds(u);
    return { organizationId: u.orgId, deletedAt: null, ...(ids === 'ALL' ? {} : { id: { in: ids } }) };
  }

  /** Những người đang được `fromUserId` ủy quyền (còn hiệu lực hôm nay) theo phạm vi REVIEW/APPROVE — để báo họ khi có việc chờ xử lý thay. */
  async delegatesOf(orgId: string, fromUserId: string, kind: 'REVIEW' | 'APPROVE') {
    const d = new Date(`${today()}T00:00:00.000Z`);
    const rows = await this.prisma.approvalDelegation.findMany({ where: { organizationId: orgId, fromUserId, revokedAt: null, startDate: { lte: d }, endDate: { gte: d }, scope: { in: [kind, 'BOTH'] } }, select: { toUserId: true } });
    return rows.map((r) => r.toUserId);
  }
  private involvement(u: AuthUser, deleg: Array<{ fromUserId: string; scope: string }> = []): Prisma.TaskWhereInput[] {
    const rv = deleg.filter((d) => d.scope !== 'APPROVE').map((d) => d.fromUserId); const ap = deleg.filter((d) => d.scope !== 'REVIEW').map((d) => d.fromUserId);
    return [{ assigneeId: u.id }, { reviewerId: u.id }, { approverId: u.id }, { assignerId: u.id }, ...(rv.length ? [{ reviewerId: { in: rv } }] : []), ...(ap.length ? [{ approverId: { in: ap } }] : [])];
  }
  async taskWhere(u: AuthUser): Promise<Prisma.TaskWhereInput> {
    const base: Prisma.TaskWhereInput = { organizationId: u.orgId, deletedAt: null };
    if (u.dataScope === 'ALL') return base;
    const deleg = await this.delegationsTo(u.orgId, u.id); // người được ủy quyền thấy các việc của người ủy quyền (đang giao cho họ kiểm tra/duyệt) trong thời gian ủy quyền
    if (u.dataScope === 'ASSIGNED') return { ...base, OR: this.involvement(u, deleg) };
    const ids = (await this.companyIds(u)) as string[];
    return { ...base, OR: [{ companyId: { in: ids } }, ...this.involvement(u, deleg)] };
  }
  async documentWhere(u: AuthUser): Promise<Prisma.DocumentWhereInput> {
    const base: Prisma.DocumentWhereInput = { organizationId: u.orgId, deletedAt: null };
    if (u.dataScope === 'ALL') return base;
    const ids = (await this.companyIds(u)) as string[];
    return { ...base, OR: [{ companyId: { in: ids } }, { uploaderId: u.id }, { task: { OR: this.involvement(u) as any } }] };
  }

  /** Lấy công ty nếu user có quyền; ngược lại 404 (không lộ sự tồn tại). */
  async requireCompany(u: AuthUser, companyId: string) {
    const where = await this.companyWhere(u);
    const c = await this.prisma.company.findFirst({ where: { AND: [where, { id: companyId }] } });
    if (!c) throw new NotFoundException('Không tìm thấy doanh nghiệp.');
    return c;
  }
  async requireTask<T extends Prisma.TaskInclude | undefined = undefined>(u: AuthUser, id: string, include?: T) {
    const where = await this.taskWhere(u);
    const t = await this.prisma.task.findFirst({ where: { AND: [where, { id }] }, ...(include ? { include } : {}) });
    if (!t) throw new NotFoundException('Không tìm thấy công việc.');
    return t as any;
  }
  async requireDocument(u: AuthUser, id: string) {
    const where = await this.documentWhere(u);
    const d = await this.prisma.document.findFirst({ where: { AND: [where, { id }] } });
    if (!d) throw new NotFoundException('Không tìm thấy tài liệu.');
    // Tài liệu chưa gán công ty chỉ người upload hoặc người có quyền xác nhận mới xem được.
    if (!d.companyId && d.uploaderId !== u.id && !u.permissions.has('document:confirm')) throw new NotFoundException('Không tìm thấy tài liệu.');
    return d;
  }
  assertCan(u: AuthUser, perm: string) { if (!u.permissions.has(perm)) throw new ForbiddenException('Bạn không có quyền thực hiện thao tác này.'); }

  /** Kiểm tra một user bất kỳ (vd người được @mention) có xem được công việc không. */
  async userCanSeeTask(orgId: string, userId: string, t: { companyId: string; assigneeId: string | null; reviewerId: string | null; approverId: string | null; assignerId: string | null }) {
    const user = await this.prisma.user.findFirst({ where: { id: userId, organizationId: orgId, deletedAt: null, status: 'ACTIVE' }, select: { role: { select: { dataScope: true } } } });
    if (!user) return false;
    if (user.role.dataScope === 'ALL') return true;
    if ([t.assigneeId, t.reviewerId, t.approverId, t.assignerId].includes(userId)) return true;
    if (user.role.dataScope === 'ASSIGNED') return false;
    const ids = await this.companyIds({ id: userId, orgId, dataScope: user.role.dataScope } as AuthUser);
    return ids === 'ALL' || ids.includes(t.companyId);
  }
}
