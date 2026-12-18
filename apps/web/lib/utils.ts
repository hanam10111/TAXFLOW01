import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
export const cn = (...i: ClassValue[]) => twMerge(clsx(i));
export const fmtDate = (d?: string | null) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '—');
export const fmtDateTime = (d?: string | null) => { if (!d) return '—'; const x = new Date(d); return `${String(x.getDate()).padStart(2, '0')}/${String(x.getMonth() + 1).padStart(2, '0')}/${x.getFullYear()} ${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`; };
export const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
export const qs = (o: Record<string, any>) => { const p = new URLSearchParams(); Object.entries(o).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && !v.length)) p.set(k, Array.isArray(v) ? v.join(',') : String(v)); }); const s = p.toString(); return s ? `?${s}` : ''; };
export const todayIso = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
export const STATUS_TONE: Record<string, string> = {
  NOT_STARTED: 'bg-muted text-muted-foreground', ASSIGNED: 'bg-blue-500/15 text-blue-800 dark:text-blue-300', IN_PROGRESS: 'bg-sky-500/15 text-sky-800 dark:text-sky-300',
  WAITING_DOCS: 'bg-amber-500/15 text-amber-800 dark:text-amber-300', WAITING_REVIEW: 'bg-violet-500/15 text-violet-800 dark:text-violet-300', NEEDS_REVISION: 'bg-orange-500/15 text-orange-800 dark:text-orange-300',
  WAITING_APPROVAL: 'bg-fuchsia-500/15 text-fuchsia-800 dark:text-fuchsia-300', COMPLETED: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300', LOCKED: 'bg-slate-500/20 text-slate-800 dark:text-slate-300', CANCELLED: 'bg-muted text-muted-foreground line-through',
};
export const PRIORITY_TONE: Record<string, string> = { LOW: 'text-muted-foreground', NORMAL: '', HIGH: 'text-warn font-medium', URGENT: 'text-danger font-semibold' };
export const LEVEL_TONE: Record<string, string> = { LOW: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300', MEDIUM: 'bg-amber-500/15 text-amber-800 dark:text-amber-300', HIGH: 'bg-orange-500/20 text-orange-800 dark:text-orange-300', CRITICAL: 'bg-red-500/20 text-red-800 dark:text-red-300' };
