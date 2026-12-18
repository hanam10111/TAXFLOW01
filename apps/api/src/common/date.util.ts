import { addDays as sAdd, todayIn } from '@taxflow/shared';

/** 'YYYY-MM-DD' → Date (UTC midnight) – dùng cho cột @db.Date. */
export const toDate = (s: string): Date => new Date(`${s}T00:00:00.000Z`);
export const fmt = (d: Date | null | undefined): string | null => (d ? d.toISOString().slice(0, 10) : null);
export const today = (tz = 'Asia/Ho_Chi_Minh') => todayIn(tz);
export const todayDate = (tz?: string) => toDate(today(tz));
export const addDaysIso = sAdd;
export const isIsoDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));

/** Thời điểm 00:00 của ngày `day` theo múi giờ `tz` (dùng cho cột timestamp, khác cột @db.Date). */
export function localMidnight(day: string, tz: string): Date {
  const guess = new Date(`${day}T00:00:00Z`);
  const name = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' }).formatToParts(guess).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
  const m = /GMT([+-])(\d{2}):?(\d{2})?/.exec(name);
  const off = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 0;
  return new Date(guess.getTime() - off * 60_000);
}
