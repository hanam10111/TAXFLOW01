'use client';
import { ButtonHTMLAttributes, CSSProperties, forwardRef, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes, useEffect, useId, useRef, useState } from 'react';
import { Loader2, X, Inbox, ChevronLeft, ChevronRight, Printer, ChevronRight as Crumb } from 'lucide-react';
import Link from 'next/link';
import { cn } from '@/lib/utils';

export function Button({ variant = 'primary', size = 'md', loading, className, children, disabled, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'sm' | 'md' | 'icon'; loading?: boolean }) {
  const v = { primary: 'bg-primary text-primary-foreground hover:opacity-90', secondary: 'border bg-card hover:bg-muted', ghost: 'hover:bg-muted', danger: 'bg-danger text-white dark:text-background hover:opacity-90' }[variant];
  const s = { sm: 'h-8 px-2.5 text-xs', md: 'h-9 px-3.5 text-sm', icon: 'h-9 w-9' }[size];
  return <button {...p} disabled={disabled || loading} className={cn('inline-flex items-center justify-center gap-1.5 rounded-md font-medium transition disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap', v, s, className)}>{loading && <Loader2 className="h-4 w-4 animate-spin" />}{children}</button>;
}
const field = 'w-full rounded-md border bg-card px-3 text-sm placeholder:text-muted-foreground disabled:opacity-60';
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, r) => <input ref={r} {...p} className={cn(field, 'h-9', className)} />);
Input.displayName = 'Input';
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, r) => <textarea ref={r} {...p} className={cn(field, 'py-2 min-h-20', className)} />);
Textarea.displayName = 'Textarea';
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(({ className, children, ...p }, r) => <select ref={r} {...p} className={cn(field, 'h-9 pr-8', className)}>{children}</select>);
Select.displayName = 'Select';
export function Field({ label, error, hint, required, children }: { label: string; error?: string; hint?: string; required?: boolean; children: (id: string) => ReactNode }) {
  const id = useId();
  return <div className="space-y-1"><label htmlFor={id} className="text-xs font-medium text-muted-foreground">{label}{required && <span className="text-danger"> *</span>}</label>{children(id)}{hint && !error && <p className="text-xs text-muted-foreground">{hint}</p>}{error && <p role="alert" className="text-xs text-danger">{error}</p>}</div>;
}
export const Card = ({ className, children }: { className?: string; children: ReactNode }) => <div className={cn('rounded-lg border bg-card shadow-sm', className)}>{children}</div>;
export const CardHeader = ({ title, actions, sub }: { title: ReactNode; actions?: ReactNode; sub?: ReactNode }) => <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3"><div><h3 className="text-sm font-semibold">{title}</h3>{sub && <p className="text-xs text-muted-foreground">{sub}</p>}</div>{actions}</div>;
export const Badge = ({ className, children }: { className?: string; children: ReactNode }) => <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap', className ?? 'bg-muted text-muted-foreground')}>{children}</span>;
export function Spinner({ label = 'Đang tải…', rows = 5 }: { label?: string; rows?: number }) {
  // Nhãn mặc định → khung xương (không giật bố cục); nhãn riêng (ví dụ "Đang mở TaxAI…") → vòng quay có chữ.
  if (label !== 'Đang tải…') return <div role="status" className="flex items-center justify-center gap-2 p-8 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{label}</div>;
  return <div role="status" aria-live="polite" className="space-y-2.5 p-4"><span className="sr-only">{label}</span>{Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-9" style={{ width: `${100 - ((i * 7) % 28)}%` }} />)}</div>;
}
export const Empty = ({ title = 'Chưa có dữ liệu', hint, action }: { title?: string; hint?: string; action?: ReactNode }) => <div className="flex flex-col items-center gap-2 p-10 text-center"><Inbox className="h-8 w-8 text-muted-foreground" /><p className="text-sm font-medium">{title}</p>{hint && <p className="max-w-md text-xs text-muted-foreground">{hint}</p>}{action}</div>;
export const ErrorBox = ({ error, retry }: { error: unknown; retry?: () => void }) => <div role="alert" className="m-4 rounded-md border border-danger/40 bg-danger/10 p-3 text-sm text-danger">{(error as Error)?.message ?? 'Đã xảy ra lỗi.'}{retry && <button onClick={retry} className="ml-3 underline">Thử lại</button>}</div>;
export const PageHeader = ({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) => <div className="mb-4 flex flex-wrap items-end justify-between gap-3"><div><h1 className="text-xl font-semibold tracking-tight">{title}</h1>{sub && <p className="text-sm text-muted-foreground">{sub}</p>}</div><div className="flex flex-wrap gap-2" data-noprint>{actions}</div></div>;

export function Modal({ open, onClose, title, children, wide, footer, dismissible = true }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean; footer?: ReactNode; dismissible?: boolean }) {
  const ref = useRef<HTMLDivElement>(null); const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && dismissible) close.current(); };
    document.addEventListener('keydown', k);
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input:not([type=hidden]),select,textarea')?.focus();
    return () => { document.removeEventListener('keydown', k); prev?.focus?.(); };
  }, [open, dismissible]);
  if (!open) return null;
  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4" onMouseDown={(e) => dismissible && e.target === e.currentTarget && onClose()}>
    <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className={cn('flex max-h-[92vh] w-full flex-col rounded-t-xl border bg-card shadow-xl sm:rounded-xl', wide ? 'sm:max-w-3xl' : 'sm:max-w-lg')}>
      <div className="flex items-center justify-between border-b px-4 py-3"><h2 className="font-semibold">{title}</h2>{dismissible && <Button variant="ghost" size="icon" onClick={onClose} aria-label="Đóng"><X className="h-4 w-4" /></Button>}</div>
      <div className="overflow-y-auto p-4">{children}</div>{footer && <div className="flex justify-end gap-2 border-t px-4 py-3">{footer}</div>}
    </div></div>;
}
export function Confirm({ open, title, message, confirmLabel = 'Xác nhận', danger, loading, onConfirm, onClose }: { open: boolean; title: string; message: ReactNode; confirmLabel?: string; danger?: boolean; loading?: boolean; onConfirm: () => void; onClose: () => void }) {
  return <Modal open={open} onClose={onClose} title={title} footer={<><Button variant="secondary" onClick={onClose}>Hủy</Button><Button variant={danger ? 'danger' : 'primary'} loading={loading} onClick={onConfirm}>{confirmLabel}</Button></>}><div className="text-sm">{message}</div></Modal>;
}
export function Pagination({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return <div className="flex items-center justify-between gap-2 border-t px-4 py-2 text-xs text-muted-foreground"><span>{total === 0 ? '0 kết quả' : `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, total)} / ${total}`}</span>
    <div className="flex items-center gap-1"><Button variant="ghost" size="icon" className="h-7 w-7" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Trang trước"><ChevronLeft className="h-4 w-4" /></Button><span>Trang {page}/{pages}</span><Button variant="ghost" size="icon" className="h-7 w-7" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Trang sau"><ChevronRight className="h-4 w-4" /></Button></div></div>;
}
export function Tabs({ tabs, value, onChange }: { tabs: { key: string; label: string; count?: number }[]; value: string; onChange: (k: string) => void }) {
  return <div role="tablist" className="flex gap-1 overflow-x-auto border-b">{tabs.map((t) => <button key={t.key} role="tab" aria-selected={value === t.key} onClick={() => onChange(t.key)} className={cn('whitespace-nowrap border-b-2 px-3 py-2 text-sm', value === t.key ? 'border-primary font-medium text-primary' : 'border-transparent text-muted-foreground hover:text-foreground')}>{t.label}{t.count !== undefined && <span className="ml-1.5 rounded-full bg-muted px-1.5 text-xs">{t.count}</span>}</button>)}</div>;
}
/** `label`: khi bảng có thể cuộn ngang trên màn nhỏ mà không có phần tử bấm được bên trong, đặt nhãn để người dùng bàn phím cuộn được (axe: scrollable-region-focusable). */
export const TableWrap = ({ children, label }: { children: ReactNode; label?: string }) => <div className="relative overflow-x-auto" {...(label ? { tabIndex: 0, role: 'region', 'aria-label': label } : {})}><table className="w-full text-sm">{children}</table></div>;
export const Th = ({ children, className, onClick, sort }: { children?: ReactNode; className?: string; onClick?: () => void; sort?: 'asc' | 'desc' | null }) => <th onClick={onClick} className={cn('whitespace-nowrap border-b bg-muted/40 px-3 py-2 text-left text-xs font-medium text-muted-foreground', onClick && 'cursor-pointer select-none hover:text-foreground', className)}>{children}{sort && <span aria-hidden> {sort === 'asc' ? '▲' : '▼'}</span>}</th>;
export const Td = ({ children, className, ...p }: { children?: ReactNode; className?: string } & React.TdHTMLAttributes<HTMLTableCellElement>) => <td {...p} className={cn('border-b px-3 py-2 align-middle', className)}>{children}</td>;
export function Stat({ label, value, tone, onClick, sub }: { label: string; value: ReactNode; tone?: 'danger' | 'warn' | 'success'; onClick?: () => void; sub?: string }) {
  const C = onClick ? 'button' : 'div';
  return <C onClick={onClick} className={cn('rounded-lg border bg-card p-4 text-left shadow-sm', onClick && 'transition hover:border-primary')}><p className="text-xs text-muted-foreground">{label}</p><p className={cn('mt-1 text-2xl font-semibold tabular-nums', tone === 'danger' && 'text-danger', tone === 'warn' && 'text-warn', tone === 'success' && 'text-success')}>{value}</p>{sub && <p className="text-xs text-muted-foreground">{sub}</p>}</C>;
}

/** In trang hiện tại; trong hộp thoại in chọn "Lưu dưới dạng PDF". */
export const PrintButton = ({ label = 'In / PDF' }: { label?: string }) => <Button variant="secondary" onClick={() => window.print()}><Printer className="h-4 w-4" />{label}</Button>;


/* ───────────────────────── Design System – bổ sung (Đợt 2) ───────────────────────── */

/** Khung xương khi đang tải. Tôn trọng prefers-reduced-motion (globals.css). */
export const Skeleton = ({ className, style }: { className?: string; style?: CSSProperties }) => <div aria-hidden="true" style={style} className={cn('animate-pulse rounded-md bg-muted', className)} />;

/** Ảnh đại diện chữ cái đầu; màu ổn định theo tên. */
const AV = ['bg-blue-500/20 text-blue-800 dark:text-blue-300', 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-300', 'bg-violet-500/20 text-violet-800 dark:text-violet-300', 'bg-amber-500/20 text-amber-800 dark:text-amber-300', 'bg-rose-500/20 text-rose-800 dark:text-rose-300', 'bg-sky-500/20 text-sky-800 dark:text-sky-300'];
export function Avatar({ name, size = 'md', className }: { name?: string | null; size?: 'sm' | 'md' | 'lg'; className?: string }) {
  const n = (name ?? '?').trim() || '?'; const ini = n.split(/\s+/).slice(-2).map((x) => x[0]).join('').toUpperCase();
  const h = [...n].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % AV.length;
  return <span title={n} aria-label={n} className={cn('inline-grid shrink-0 place-items-center rounded-full font-semibold', { sm: 'h-6 w-6 text-[10px]', md: 'h-8 w-8 text-xs', lg: 'h-10 w-10 text-sm' }[size], AV[h], className)}>{ini}</span>;
}

/** Thanh tiến độ 0–100, có nhãn đọc được cho trình đọc màn hình. */
export function Progress({ value, tone, label, className }: { value: number; tone?: 'danger' | 'warn' | 'success'; label?: string; className?: string }) {
  const v = Math.max(0, Math.min(100, Math.round(Number.isFinite(value) ? value : 0)));
  return <div role="progressbar" aria-valuenow={v} aria-valuemin={0} aria-valuemax={100} aria-label={label ?? 'Tiến độ'} className={cn('h-1.5 w-full overflow-hidden rounded-full bg-muted', className)}><div className={cn('h-full rounded-full transition-all', tone === 'danger' ? 'bg-danger' : tone === 'warn' ? 'bg-warn' : tone === 'success' ? 'bg-success' : 'bg-primary')} style={{ width: `${v}%` }} /></div>;
}

export const Kbd = ({ children }: { children: ReactNode }) => <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">{children}</kbd>;

/** Đường dẫn phân cấp. Mục cuối là trang hiện tại. */
export function Breadcrumbs({ items }: { items: { label: string; href?: string }[] }) {
  return <nav aria-label="Đường dẫn" className="mb-2 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">{items.map((it, i) => <span key={i} className="flex items-center gap-1">{i > 0 && <Crumb className="h-3 w-3" aria-hidden="true" />}{it.href && i < items.length - 1 ? <Link href={it.href} className="hover:text-foreground hover:underline">{it.label}</Link> : <span aria-current={i === items.length - 1 ? 'page' : undefined} className={i === items.length - 1 ? 'font-medium text-foreground' : ''}>{it.label}</span>}</span>)}</nav>;
}

/** Nút chọn 1 trong vài lựa chọn (chế độ xem, mật độ…). */
export function Segmented<T extends string>({ options, value, onChange, label }: { options: { key: T; label: ReactNode; title?: string }[]; value: T; onChange: (k: T) => void; label: string }) {
  return <div role="radiogroup" aria-label={label} className="inline-flex rounded-md border bg-card p-0.5">{options.map((o) => <button key={o.key} type="button" role="radio" aria-checked={value === o.key} title={o.title} onClick={() => onChange(o.key)} className={cn('inline-flex h-7 items-center gap-1 rounded px-2.5 text-xs font-medium transition', value === o.key ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted')}>{o.label}</button>)}</div>;
}

/** Ngăn kéo bên phải (xem nhanh chi tiết mà không rời danh sách). Esc/nhấp nền để đóng; trả lại tiêu điểm. */
export function Drawer({ open, onClose, title, children, footer, width = 'sm:max-w-md' }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; width?: string }) {
  const ref = useRef<HTMLDivElement>(null); const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    document.addEventListener('keydown', k); const prev = document.activeElement as HTMLElement | null; ref.current?.focus();
    return () => { document.removeEventListener('keydown', k); prev?.focus?.(); };
  }, [open]);
  if (!open) return null;
  return <div className="fixed inset-0 z-50 flex justify-end bg-black/40" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
    <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className={cn('flex h-full w-full flex-col border-l bg-card shadow-xl outline-none', width)}>
      <div className="flex items-center justify-between border-b px-4 py-3"><h2 className="font-semibold">{title}</h2><Button variant="ghost" size="icon" onClick={onClose} aria-label="Đóng"><X className="h-4 w-4" /></Button></div>
      <div className="flex-1 overflow-y-auto p-4">{children}</div>{footer && <div className="flex justify-end gap-2 border-t px-4 py-3">{footer}</div>}
    </div></div>;
}

/** Menu thao tác (⋯). Bàn phím: Enter/Space mở, ↑/↓ chọn, Esc đóng; nhấp ra ngoài đóng. */
export function Menu({ label = 'Thao tác', trigger, items, align = 'right' }: { label?: string; trigger?: ReactNode; align?: 'left' | 'right'; items: { label: string; onClick: () => void; danger?: boolean; disabled?: boolean; icon?: ReactNode }[] }) {
  const [o, setO] = useState(false); const r = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!o) return; const c = (e: MouseEvent) => { if (!r.current?.contains(e.target as Node)) setO(false); }; document.addEventListener('mousedown', c); return () => document.removeEventListener('mousedown', c); }, [o]);
  const move = (e: React.KeyboardEvent) => {
    const els = [...(r.current?.querySelectorAll<HTMLElement>('[role=menuitem]:not([disabled])') ?? [])]; const i = els.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') { setO(false); r.current?.querySelector<HTMLElement>('button')?.focus(); } else if (e.key === 'ArrowDown') { e.preventDefault(); els[(i + 1) % els.length]?.focus(); } else if (e.key === 'ArrowUp') { e.preventDefault(); els[(i - 1 + els.length) % els.length]?.focus(); }
  };
  return <div className="relative inline-block" ref={r} onKeyDown={move}>
    <Button variant="ghost" size="icon" aria-label={label} aria-haspopup="menu" aria-expanded={o} onClick={() => setO(!o)}>{trigger ?? <span aria-hidden="true" className="text-lg leading-none">⋯</span>}</Button>
    {o && <div role="menu" className={cn('absolute z-40 mt-1 min-w-44 rounded-lg border bg-card p-1 shadow-lg', align === 'right' ? 'right-0' : 'left-0')}>{items.map((it, i) => <button key={i} role="menuitem" disabled={it.disabled} onClick={() => { setO(false); it.onClick(); }} className={cn('flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-muted focus:bg-muted focus:outline-none disabled:opacity-50', it.danger && 'text-danger')}>{it.icon}{it.label}</button>)}</div>}
  </div>;
}

/** Thanh thao tác hàng loạt – hiện khi có dòng được chọn; dính đáy màn hình. */
export function BulkBar({ count, onClear, children }: { count: number; onClear: () => void; children: ReactNode }) {
  if (!count) return null;
  return <div role="region" aria-label="Thao tác hàng loạt" data-noprint className="sticky bottom-3 z-30 mx-auto mt-3 flex w-fit max-w-full flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-2 shadow-lg"><span className="text-sm font-medium">Đã chọn {count}</span>{children}<Button size="sm" variant="ghost" onClick={onClear}>Bỏ chọn</Button></div>;
}

/** Huy hiệu chuẩn hóa cho trạng thái / ưu tiên / rủi ro: một nơi quyết định màu và nhãn. */
export function Tag({ tone, children }: { tone: 'neutral' | 'info' | 'success' | 'warn' | 'danger'; children: ReactNode }) {
  const c = { neutral: 'bg-muted text-muted-foreground', info: 'bg-sky-500/15 text-sky-800 dark:text-sky-300', success: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300', warn: 'bg-amber-500/15 text-amber-800 dark:text-amber-300', danger: 'bg-red-500/15 text-red-800 dark:text-red-300' }[tone];
  return <Badge className={c}>{children}</Badge>;
}
