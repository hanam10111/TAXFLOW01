import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { OPEN_STATUSES, addDays, todayIn } from '@taxflow/shared';
import { PrismaService } from '../../prisma/prisma.service';
import { AccessService } from '../../common/access.service';
import { SettingsService } from '../../common/settings.service';
import { RequiredDocsService } from '../../common/required-docs.service';
import { AuthUser } from '../../common/auth.types';
import { toDate } from '../../common/date.util';

export interface CompanyRisk {
  companyId: string; code: string; name: string; score: number; level: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'; health: number;
  counts: { open: number; overdue: number; missingDocs: number; nearDeadline: number; revisions: number; staleReview: number; unassigned: number; noReviewer: number };
  reasons: string[];
}
const LABEL: Record<string, string> = { overdue: 'việc quá hạn', missingDocs: 'việc thiếu hồ sơ', nearDeadline: 'việc sắp đến hạn (≤3 ngày)', revisions: 'việc cần sửa', staleReview: 'việc chờ kiểm tra/duyệt quá lâu', unassigned: 'việc chưa có người thực hiện', noReviewer: 'việc chưa có người kiểm tra' };

/** Risk Score & Client Health Score – công thức cấu hình được trong settings.risk (trọng số × số lượng, tối đa 100). */
@Injectable()
export class RiskService {
  constructor(private prisma: PrismaService, private access: AccessService, private settings: SettingsService, private docs: RequiredDocsService) {}

  async companies(u: AuthUser, opts: { companyIds?: string[]; now?: Date } = {}): Promise<CompanyRisk[]> {
    const cfg = await this.settings.get(u.orgId, 'risk');
    const today = todayIn(await this.settings.tz(u.orgId), opts.now); const T = toDate(today);
    const scope = await this.access.taskWhere(u);
    const open: Prisma.TaskWhereInput = { AND: [scope, { status: { in: OPEN_STATUSES as any } }, ...(opts.companyIds ? [{ companyId: { in: opts.companyIds } }] : [])] };
    const g = async (extra: Prisma.TaskWhereInput) => new Map((await this.prisma.task.groupBy({ by: ['companyId'], where: { AND: [open, extra] }, _count: { _all: true } })).map((r) => [r.companyId, r._count._all]));
    const stale = new Date((opts.now ?? new Date()).getTime() - 3 * 86400000);
    const [all, overdue, near, rev, staleM, unas, noRev, missing] = await Promise.all([
      g({}), g({ deadline: { lt: T } }), g({ deadline: { gte: T, lte: toDate(addDays(today, 3)) } }), g({ status: 'NEEDS_REVISION' }),
      g({ status: { in: ['WAITING_REVIEW', 'WAITING_APPROVAL'] }, updatedAt: { lt: stale } }), g({ assigneeId: null }), g({ reviewerId: null }),
      this.missingByCompany(u, open),
    ]);
    const ids = [...all.keys()];
    const comps = await this.prisma.company.findMany({ where: { id: { in: ids }, organizationId: u.orgId, deletedAt: null, ...(opts.companyIds ? {} : { status: 'ACTIVE' }) }, select: { id: true, code: true, name: true } }); // xếp hạng chung chỉ gồm doanh nghiệp đang hoạt động
    const w = cfg.weights as Record<string, number>; const th = cfg.thresholds;
    return comps.map((c) => {
      const counts = { open: all.get(c.id) ?? 0, overdue: overdue.get(c.id) ?? 0, missingDocs: missing.get(c.id) ?? 0, nearDeadline: near.get(c.id) ?? 0, revisions: rev.get(c.id) ?? 0, staleReview: staleM.get(c.id) ?? 0, unassigned: unas.get(c.id) ?? 0, noReviewer: noRev.get(c.id) ?? 0 };
      let score = 0; const reasons: { k: string; v: number }[] = [];
      for (const k of Object.keys(LABEL)) { const n = (counts as any)[k] as number; if (n > 0 && w[k]) { const pts = n * w[k]; score += pts; reasons.push({ k, v: pts }); } }
      score = Math.min(100, Math.round(score));
      const level = score >= th.critical ? 'CRITICAL' : score >= th.high ? 'HIGH' : score >= th.medium ? 'MEDIUM' : 'LOW';
      reasons.sort((a, b) => b.v - a.v);
      return { companyId: c.id, code: c.code, name: c.name, score, level, health: 100 - score, counts, reasons: reasons.map((r) => `${(counts as any)[r.k]} ${LABEL[r.k]}`) } as CompanyRisk;
    }).sort((a, b) => b.score - a.score || b.counts.overdue - a.counts.overdue);
  }

  private async missingByCompany(u: AuthUser, open: Prisma.TaskWhereInput) {
    const ids = await this.docs.missingTaskIds(u.orgId, { limit: 20000 });
    if (!ids.length) return new Map<string, number>();
    const rows = await this.prisma.task.groupBy({ by: ['companyId'], where: { AND: [open, { id: { in: ids } }] }, _count: { _all: true } });
    return new Map(rows.map((r) => [r.companyId, r._count._all]));
  }
}
