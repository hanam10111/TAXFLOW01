export type PeriodType = 'MONTH' | 'QUARTER' | 'HALF_YEAR' | 'YEAR' | 'CUSTOM';
const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const ROMAN = ['', 'I', 'II', 'III', 'IV'];

export interface PeriodSpec { type: PeriodType; year: number; index: number; label: string; startDate: string; endDate: string }

/** Tính khoảng ngày + nhãn của một kỳ. Ngày trả về dạng YYYY-MM-DD. */
export function computePeriod(type: Exclude<PeriodType, 'CUSTOM'>, year: number, index: number): PeriodSpec {
  switch (type) {
    case 'MONTH':
      if (index < 1 || index > 12) throw new Error('Tháng không hợp lệ');
      return { type, year, index, label: `Tháng ${pad(index)}/${year}`, startDate: iso(year, index, 1), endDate: iso(year, index, lastDay(year, index)) };
    case 'QUARTER': {
      if (index < 1 || index > 4) throw new Error('Quý không hợp lệ');
      const m1 = (index - 1) * 3 + 1;
      return { type, year, index, label: `Quý ${ROMAN[index]}/${year}`, startDate: iso(year, m1, 1), endDate: iso(year, m1 + 2, lastDay(year, m1 + 2)) };
    }
    case 'HALF_YEAR':
      if (index < 1 || index > 2) throw new Error('Nửa năm không hợp lệ');
      return index === 1
        ? { type, year, index, label: `6 tháng đầu năm ${year}`, startDate: iso(year, 1, 1), endDate: iso(year, 6, 30) }
        : { type, year, index, label: `6 tháng cuối năm ${year}`, startDate: iso(year, 7, 1), endDate: iso(year, 12, 31) };
    case 'YEAR':
      return { type, year, index: 1, label: `Năm ${year}`, startDate: iso(year, 1, 1), endDate: iso(year, 12, 31) };
  }
}

export function customPeriod(year: number, index: number, startDate: string, endDate: string): PeriodSpec {
  const f = (s: string) => s.split('-').reverse().join('/');
  return { type: 'CUSTOM', year, index, label: `${f(startDate)} – ${f(endDate)}`, startDate, endDate };
}

/** Ngày hôm nay (YYYY-MM-DD) theo múi giờ. */
export function todayIn(tz = 'Asia/Ho_Chi_Minh', now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
export function addDays(dateIso: string, days: number): string {
  const d = new Date(`${dateIso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export function diffDays(a: string, b: string): number {
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);
}
export function deadlineLevel(deadline: string, today: string, done: boolean): 'normal' | 'soon' | 'urgent' | 'overdue' | 'done' {
  if (done) return 'done';
  const d = diffDays(deadline, today);
  if (d < 0) return 'overdue';
  if (d <= 3) return 'urgent';
  if (d <= 7) return 'soon';
  return 'normal';
}
