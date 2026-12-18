import { PeriodType, computePeriod } from './period';

/**
 * Nghĩa vụ thuế / báo cáo của từng doanh nghiệp.
 * QUAN TRỌNG: hệ thống KHÔNG có sẵn hạn nộp "theo luật". Quy tắc hạn do người dùng nhập, kèm căn cứ pháp lý,
 * và chỉ được dùng để tạo việc sau khi người có quyền xác nhận (ruleStatus = CONFIRMED).
 */
export const OBLIGATION_KINDS = [
  { key: 'VAT', label: 'Thuế GTGT' }, { key: 'CIT', label: 'Thuế TNDN' }, { key: 'PIT', label: 'Thuế TNCN' }, { key: 'FCT', label: 'Thuế nhà thầu' },
  { key: 'LICENSE', label: 'Lệ phí môn bài' }, { key: 'FS', label: 'Báo cáo tài chính' }, { key: 'INVOICE', label: 'Báo cáo sử dụng hóa đơn' },
  { key: 'INSURANCE', label: 'Bảo hiểm xã hội' }, { key: 'OTHER', label: 'Khác' },
] as const;
export const OBLIGATION_KIND_KEYS = OBLIGATION_KINDS.map((k) => k.key) as string[];

export const OBLIGATION_FREQUENCIES = ['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY'] as const;
export type ObligationFrequency = (typeof OBLIGATION_FREQUENCIES)[number];
export const OBLIGATION_FREQUENCY_LABEL: Record<ObligationFrequency, string> = { MONTHLY: 'Hằng tháng', QUARTERLY: 'Hằng quý', HALF_YEARLY: '6 tháng', YEARLY: 'Hằng năm' };

/** Hạn = ngày `day` của tháng thứ `monthsAfterPeriodEnd` sau tháng kết thúc kỳ (0 = ngay trong tháng kết thúc kỳ). Ngày vượt quá số ngày của tháng → ngày cuối tháng. */
export interface DueRule { monthsAfterPeriodEnd: number; day: number }

export function validateDueRule(r: any): string | null {
  if (!r || typeof r !== 'object') return 'Thiếu quy tắc hạn.';
  if (!Number.isInteger(r.monthsAfterPeriodEnd) || r.monthsAfterPeriodEnd < 0 || r.monthsAfterPeriodEnd > 24) return 'Số tháng sau kỳ phải từ 0 đến 24.';
  if (!Number.isInteger(r.day) || r.day < 1 || r.day > 31) return 'Ngày hạn phải từ 1 đến 31.';
  return null;
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Lịch làm việc do TỔ CHỨC tự khai (ngày nghỉ/lễ nhập tay). Hệ thống không có sẵn danh sách ngày lễ pháp định:
 * nếu tổ chức chưa nhập thì chỉ ngày cuối tuần được coi là ngày nghỉ.
 */
export interface BusinessCalendar { roll: boolean; holidays?: readonly string[]; weekendDays?: readonly number[] }
const dow = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const plus1 = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
export function isBusinessDay(iso: string, cal: Pick<BusinessCalendar, 'holidays' | 'weekendDays'>): boolean {
  return !(cal.weekendDays ?? [0, 6]).includes(dow(iso)) && !(cal.holidays ?? []).includes(iso);
}
/** Ngày làm việc đầu tiên từ `iso` trở đi (chính nó nếu đã là ngày làm việc). Tối đa dò 400 ngày rồi trả nguyên ngày gốc (cấu hình vô lý). */
export function nextBusinessDay(iso: string, cal: Pick<BusinessCalendar, 'holidays' | 'weekendDays'>): string {
  let d = iso;
  for (let i = 0; i < 400; i++) { if (isBusinessDay(d, cal)) return d; d = plus1(d); }
  return iso;
}

export function dueDateFor(periodEnd: string, rule: DueRule, cal?: BusinessCalendar): string {
  const [y, m] = periodEnd.split('-').map(Number);
  const idx = y * 12 + (m - 1) + rule.monthsAfterPeriodEnd; const yy = Math.floor(idx / 12); const mm = (idx % 12) + 1;
  const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  const raw = `${yy}-${pad(mm)}-${pad(Math.min(rule.day, last))}`;
  return cal?.roll ? nextBusinessDay(raw, cal) : raw;
}

/** `rawDueDate` chỉ có khi hạn bị dời sang ngày làm việc kế tiếp (là hạn theo quy tắc gốc). */
export interface DuePeriod { label: string; periodStart: string; periodEnd: string; dueDate: string; rawDueDate?: string }

/**
 * Các kỳ thuộc phạm vi hiệu lực [effectiveFrom, effectiveTo]: kỳ nào có NGÀY KẾT THÚC nằm trong khoảng hiệu lực.
 * Chỉ trả những kỳ có kết thúc trong [fromYear, toYear] để tránh liệt kê vô hạn (tối đa 20 năm).
 */
export function obligationPeriods(freq: ObligationFrequency, rule: DueRule, effectiveFrom: string, effectiveTo: string | null, fromYear: number, toYear: number, cal?: BusinessCalendar): DuePeriod[] {
  if (toYear < fromYear || toYear - fromYear > 20) throw new Error('Khoảng năm không hợp lệ (tối đa 20 năm).');
  const type: Exclude<PeriodType, 'CUSTOM'> = { MONTHLY: 'MONTH', QUARTERLY: 'QUARTER', HALF_YEARLY: 'HALF_YEAR', YEARLY: 'YEAR' }[freq] as any;
  const n = { MONTHLY: 12, QUARTERLY: 4, HALF_YEARLY: 2, YEARLY: 1 }[freq];
  const out: DuePeriod[] = [];
  for (let y = fromYear; y <= toYear; y++) for (let i = 1; i <= n; i++) {
    const p = computePeriod(type, y, i);
    if (p.endDate < effectiveFrom || (effectiveTo && p.endDate > effectiveTo)) continue;
    const raw = dueDateFor(p.endDate, rule); const due = cal?.roll ? dueDateFor(p.endDate, rule, cal) : raw;
    out.push({ label: p.label, periodStart: p.startDate, periodEnd: p.endDate, dueDate: due, ...(due !== raw ? { rawDueDate: raw } : {}) });
  }
  return out;
}
