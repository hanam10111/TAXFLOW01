import { computePeriod } from '@taxflow/shared';
import { Prisma } from '@prisma/client';
import { toDate } from '../../common/date.util';

export interface PeriodFilterInput {
  periodIds?: string[];
  periodType?: string; // MONTH | QUARTER | HALF_YEAR | YEAR
  year?: number;
  periodIndex?: number;
  from?: string; // YYYY-MM-DD
  to?: string;
}

/**
 * Bộ lọc kỳ dùng chung. Quy tắc "chứa trong": công việc/tài liệu có kỳ nằm TRỌN trong khoảng được chọn.
 * Vd chọn Quý III/2026 → gồm kỳ Quý III và các kỳ Tháng 07, 08, 09/2026.
 */
export function periodWhere(f: PeriodFilterInput): Prisma.TaxPeriodWhereInput | undefined {
  if (f.periodIds?.length) return { id: { in: f.periodIds } };
  if (f.periodType && f.year) {
    if (f.periodType === 'CUSTOM') return undefined;
    const spec = computePeriod(f.periodType as any, f.year, f.periodIndex ?? 1);
    return { startDate: { gte: toDate(spec.startDate) }, endDate: { lte: toDate(spec.endDate) } };
  }
  if (f.from || f.to) return { ...(f.from ? { startDate: { gte: toDate(f.from) } } : {}), ...(f.to ? { endDate: { lte: toDate(f.to) } } : {}) };
  return undefined;
}
