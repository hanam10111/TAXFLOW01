'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Command } from 'cmdk';
import { useTheme } from 'next-themes';
import { toast } from 'sonner';
import { Activity, Bell, Building2, CalendarCheck, CalendarDays, CheckCheck, ChevronDown, ClipboardList, DatabaseBackup, FileText, FileUp, GitBranch, History, LayoutDashboard, ListChecks, LogOut, Menu, Moon, Search, Settings, Sparkles, Sun, Trash2, Users, Workflow, Zap, BarChart3, MessageSquareWarning, X, Layers, Wrench, ScanText, PanelLeft, Rows3, Palette as PaletteIcon, LifeBuoy, CreditCard } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useGlobalFilter } from '@/lib/filters';
import { cn, fmtDateTime, qs } from '@/lib/utils';
import { Button, Modal } from './ui';
import { ChangePasswordForm } from './change-password';
import { TwoFactorCard } from './two-factor';

const NAV: { href: string; label: string; icon: any; perm?: string; group?: string }[] = [
  { href: '/dashboard', label: 'Tổng quan', icon: LayoutDashboard, perm: 'dashboard:view' },
  { href: '/companies', label: 'Doanh nghiệp', icon: Building2, perm: 'company:view' },
  { href: '/tasks', label: 'Công việc', icon: ListChecks, perm: 'task:view' },
  { href: '/approvals', label: 'Phê duyệt', icon: CheckCheck, perm: 'task:view' },
  { href: '/calendar', label: 'Lịch thuế', icon: CalendarDays, perm: 'deadline:view' },
  { href: '/obligations', label: 'Nghĩa vụ theo kỳ', icon: CalendarCheck, perm: 'obligation:view' },
  { href: '/documents', label: 'Tài liệu', icon: FileText, perm: 'document:view' },
  { href: '/requests', label: 'Yêu cầu khách hàng', icon: MessageSquareWarning, perm: 'request:view' },
  { href: '/tools', label: 'Công cụ', icon: Wrench, perm: 'tool:use' },
  { href: '/ai', label: 'Trích xuất AI/OCR', icon: ScanText, perm: 'ai:use' },
  { href: '/reports', label: 'Báo cáo', icon: BarChart3, perm: 'report:view', group: 'Quản lý' },
  { href: '/employees', label: 'Nhân viên & Team', icon: Users, perm: 'employee:view', group: 'Quản lý' },
  { href: '/templates', label: 'Template & loại việc', icon: Layers, perm: 'template:view', group: 'Quản lý' },
  { href: '/workflow', label: 'Workflow', icon: Workflow, perm: 'workflow:view', group: 'Quản lý' },
  { href: '/automation', label: 'Automation', icon: Zap, perm: 'automation:view', group: 'Quản lý' },
  { href: '/imports', label: 'Import Excel', icon: FileUp, perm: 'company:import', group: 'Quản lý' },
  { href: '/assistant', label: 'Trợ lý AI', icon: Sparkles, perm: 'ai:use', group: 'Quản lý' },
  { href: '/design-system', label: 'Design System', icon: PaletteIcon, perm: 'audit:view', group: 'Hệ thống' },
  { href: '/audit', label: 'Nhật ký hoạt động', icon: History, perm: 'audit:view', group: 'Hệ thống' },
  { href: '/trash', label: 'Thùng rác', icon: Trash2, perm: 'trash:view', group: 'Hệ thống' },
  { href: '/backups', label: 'Sao lưu', icon: DatabaseBackup, perm: 'backup:manage', group: 'Hệ thống' },
  { href: '/background-jobs', label: 'Tác vụ nền', icon: Activity, perm: 'settings:manage', group: 'Hệ thống' },
  { href: '/billing', label: 'Gói dịch vụ', icon: CreditCard, perm: 'billing:view', group: 'Hệ thống' },
  { href: '/support', label: 'Hỗ trợ', icon: LifeBuoy, group: 'Hệ thống' },
  { href: '/settings', label: 'Cài đặt', icon: Settings, group: 'Hệ thống' },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { me, can, logout, reload } = useAuth(); const path = usePathname(); const [open, setOpen] = useState(false); const [palette, setPalette] = useState(false);
  const [slim, setSlim] = useState(false); const [dense, setDense] = useState(false);
  useEffect(() => { try { setSlim(localStorage.getItem('tf-nav') === 'slim'); const d = localStorage.getItem('tf-density') === 'compact'; setDense(d); document.documentElement.dataset.density = d ? 'compact' : 'comfortable'; } catch {} }, []);
  const toggleSlim = () => setSlim((v) => { try { localStorage.setItem('tf-nav', v ? 'full' : 'slim'); } catch {} return !v; });
  const toggleDense = () => setDense((v) => { const n = !v; try { localStorage.setItem('tf-density', n ? 'compact' : 'comfortable'); } catch {} document.documentElement.dataset.density = n ? 'compact' : 'comfortable'; return n; });
  const items = NAV.filter((n) => !n.perm || can(n.perm));
  useEffect(() => setOpen(false), [path]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => !p); } }; document.addEventListener('keydown', k); return () => document.removeEventListener('keydown', k); }, []);
  const renderNav = (sl: boolean) => (
    <nav className="flex-1 space-y-0.5 overflow-y-auto p-2" aria-label="Điều hướng chính">
      {items.map((n, i) => <div key={n.href}>{n.group && n.group !== items[i - 1]?.group && (sl ? <hr className="my-2" /> : <p className="px-3 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{n.group}</p>)}
        <Link href={n.href} aria-current={path.startsWith(n.href) ? 'page' : undefined} title={sl ? n.label : undefined} aria-label={sl ? n.label : undefined} className={cn('flex items-center gap-2.5 rounded-md py-2 text-sm', sl ? 'justify-center px-2' : 'px-3', path.startsWith(n.href) ? 'bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}><n.icon className="h-4 w-4 shrink-0" />{!sl && n.label}</Link></div>)}
    </nav>);
  const nav = renderNav(false);
  return <div className="flex min-h-screen">
    <a href="#noi-dung" className="skip-link">Bỏ qua điều hướng, tới nội dung</a>
    <aside className={cn('sticky top-0 hidden h-screen shrink-0 flex-col border-r bg-card transition-[width] lg:flex', slim ? 'w-14' : 'w-60')}>{slim ? <div className="flex h-14 items-center justify-center border-b"><GitBranch className="h-5 w-5 text-primary" aria-hidden="true" /></div> : <Brand org={me?.organization.name} />}{renderNav(slim)}</aside>
    {open && <div className="fixed inset-0 z-40 lg:hidden"><div className="absolute inset-0 bg-black/50" onClick={() => setOpen(false)} /><aside className="relative flex h-full w-64 flex-col bg-card shadow-xl"><Brand org={me?.organization.name} /><button className="absolute right-2 top-3 p-1" onClick={() => setOpen(false)} aria-label="Đóng menu"><X className="h-4 w-4" /></button>{nav}</aside></div>}
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-card/95 px-3 backdrop-blur sm:px-4">
        <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setOpen(true)} aria-label="Mở menu"><Menu className="h-5 w-5" /></Button>
        <Button variant="ghost" size="icon" className="hidden lg:inline-flex" onClick={toggleSlim} aria-label={slim ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'} aria-pressed={slim}><PanelLeft className="h-4 w-4" /></Button>
        <button onClick={() => setPalette(true)} className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md border bg-background px-3 text-sm text-muted-foreground sm:max-w-sm"><Search className="h-4 w-4 shrink-0" /><span className="truncate">Tìm kiếm / lệnh nhanh…</span><kbd className="ml-auto hidden rounded border px-1.5 text-[10px] sm:block">Ctrl K</kbd></button>
        <div className="ml-auto flex items-center gap-1.5"><Switchers /><Notifications /><Button variant="ghost" size="icon" className="hidden sm:inline-flex" onClick={toggleDense} aria-pressed={dense} aria-label={dense ? 'Bảng: chuyển sang mật độ thoải mái' : 'Bảng: chuyển sang mật độ gọn'} title={dense ? 'Mật độ gọn (đang bật)' : 'Mật độ thoải mái (đang bật)'}><Rows3 className="h-4 w-4" /></Button><ThemeToggle /><UserMenu onLogout={logout} /></div>
      </header>
      <main id="noi-dung" tabIndex={-1} className="min-w-0 flex-1 p-3 outline-none sm:p-5"><TermsBanner /><SubscriptionBanner />{children}</main>
    </div>
    {me && !me.mustChangePassword && me.mustSetup2fa && <Modal open onClose={() => {}} title="Bật xác thực 2 bước" dismissible={false}><TwoFactorCard forced /></Modal>}
    {me?.mustChangePassword && <Modal open onClose={() => {}} title="Đổi mật khẩu" dismissible={false}><ChangePasswordForm forced onDone={() => reload()} /></Modal>}
    <Palette open={palette} onClose={() => setPalette(false)} items={items} />
  </div>;
}
const Brand = ({ org }: { org?: string }) => <div className="flex h-14 items-center gap-2 border-b px-4"><div className="grid h-8 w-8 place-items-center rounded-lg bg-primary text-primary-foreground"><GitBranch className="h-4 w-4" /></div><div className="min-w-0"><p className="text-sm font-semibold leading-tight">TaxFlow</p><p className="truncate text-[11px] text-muted-foreground">{org}</p></div></div>;

function ThemeToggle() { const { resolvedTheme, setTheme } = useTheme(); const [m, setM] = useState(false); useEffect(() => setM(true), []); return <Button variant="ghost" size="icon" aria-label="Đổi giao diện sáng/tối" onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}>{m && resolvedTheme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}</Button>; }

function UserMenu({ onLogout }: { onLogout: () => void }) {
  const { me } = useAuth(); const [o, setO] = useState(false); const r = useRef<HTMLDivElement>(null);
  useEffect(() => { const c = (e: MouseEvent) => { if (!r.current?.contains(e.target as Node)) setO(false); }; document.addEventListener('mousedown', c); return () => document.removeEventListener('mousedown', c); }, []);
  const ini = (me?.fullName ?? '?').split(' ').slice(-2).map((s) => s[0]).join('').toUpperCase();
  return <div className="relative" ref={r}><button onClick={() => setO(!o)} className="flex items-center gap-1.5 rounded-md p-1 hover:bg-muted" aria-haspopup="menu" aria-expanded={o}><span className="grid h-8 w-8 place-items-center rounded-full bg-primary/15 text-xs font-semibold text-primary">{ini}</span><ChevronDown className="hidden h-3 w-3 sm:block" /></button>
    {o && <div role="menu" className="absolute right-0 mt-1 w-60 rounded-lg border bg-card p-1 shadow-lg"><div className="border-b px-3 py-2"><p className="truncate text-sm font-medium">{me?.fullName}</p><p className="truncate text-xs text-muted-foreground">{me?.email}</p><p className="text-xs text-muted-foreground">{me?.role.name}</p></div><Link role="menuitem" href="/settings" className="block rounded px-3 py-2 text-sm hover:bg-muted" onClick={() => setO(false)}>Tài khoản & cài đặt</Link><button role="menuitem" onClick={onLogout} className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-sm hover:bg-muted"><LogOut className="h-4 w-4" />Đăng xuất</button></div>}</div>;
}

function Notifications() {
  const qc = useQueryClient(); const [o, setO] = useState(false); const r = useRef<HTMLDivElement>(null); const router = useRouter();
  const count = useQuery({ queryKey: ['notif-count'], queryFn: () => api<{ unread: number }>('/notifications/unread-count'), refetchInterval: 60_000 });
  const list = useQuery({ queryKey: ['notif-list'], queryFn: () => api<any>('/notifications?pageSize=15'), enabled: o });
  useEffect(() => { const c = (e: MouseEvent) => { if (!r.current?.contains(e.target as Node)) setO(false); }; document.addEventListener('mousedown', c); return () => document.removeEventListener('mousedown', c); }, []);
  const readAll = async () => { await api('/notifications/read-all', { method: 'POST' }); qc.invalidateQueries({ queryKey: ['notif-count'] }); qc.invalidateQueries({ queryKey: ['notif-list'] }); };
  const n = count.data?.unread ?? 0;
  return <div className="relative" ref={r}><Button variant="ghost" size="icon" onClick={() => setO(!o)} aria-label={`Thông báo${n ? `, ${n} chưa đọc` : ''}`} className="relative"><Bell className="h-4 w-4" />{n > 0 && <span className="absolute right-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] font-semibold text-white dark:text-background">{n > 99 ? '99+' : n}</span>}</Button>
    {o && <div className="absolute right-0 mt-1 w-[min(92vw,24rem)] rounded-lg border bg-card shadow-lg"><div className="flex items-center justify-between border-b px-3 py-2"><p className="text-sm font-semibold">Thông báo</p><div className="flex gap-1"><Button size="sm" variant="ghost" onClick={readAll} disabled={!n}><CheckCheck className="h-3.5 w-3.5" />Đọc tất cả</Button><Button size="sm" variant="ghost" onClick={() => { setO(false); router.push('/notifications'); }}>Xem tất cả</Button></div></div>
      <div className="max-h-96 overflow-y-auto">{list.isLoading ? <p className="p-6 text-center text-sm text-muted-foreground">Đang tải…</p> : !list.data?.items.length ? <p className="p-6 text-center text-sm text-muted-foreground">Chưa có thông báo</p> : list.data.items.map((x: any) => <button key={x.id} className={cn('block w-full border-b px-3 py-2.5 text-left hover:bg-muted', !x.isRead && 'bg-primary/5')} onClick={async () => { setO(false); if (!x.isRead) { await api('/notifications/read', { body: { ids: [x.id] } }); qc.invalidateQueries({ queryKey: ['notif-count'] }); } if (x.link) router.push(x.link); }}><p className="flex items-center gap-1.5 text-sm font-medium">{x.isImportant && <span className="h-1.5 w-1.5 rounded-full bg-danger" />}{x.title}</p>{x.body && <p className="line-clamp-2 text-xs text-muted-foreground">{x.body}</p>}<p className="mt-0.5 text-[11px] text-muted-foreground">{fmtDateTime(x.createdAt)}</p></button>)}</div></div>}</div>;
}

/** Quick switcher doanh nghiệp + kỳ (Global Filter Context). */
function Switchers() {
  const g = useGlobalFilter(); const { can } = useAuth(); const [o, setO] = useState(false); const [q, setQ] = useState(''); const r = useRef<HTMLDivElement>(null);
  const comp = useQuery({ queryKey: ['lookup', q], queryFn: () => api<any[]>(`/companies/lookup${qs({ q })}`), enabled: o && can('company:view') });
  const per = useQuery({ queryKey: ['periods-all'], queryFn: () => api<any[]>('/tax-periods'), enabled: can('period:view'), staleTime: 60_000 });
  useEffect(() => { const c = (e: MouseEvent) => { if (!r.current?.contains(e.target as Node)) setO(false); }; document.addEventListener('mousedown', c); return () => document.removeEventListener('mousedown', c); }, []);
  return <div className="hidden items-center gap-1.5 md:flex" ref={r}>
    <div className="relative"><button onClick={() => setO(!o)} className={cn('flex h-9 max-w-44 items-center gap-1.5 rounded-md border px-2.5 text-xs', g.companyId ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground')} aria-haspopup="listbox"><Building2 className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{g.companyName || 'Tất cả DN'}</span></button>
      {o && <div className="absolute right-0 mt-1 w-72 rounded-lg border bg-card p-2 shadow-lg"><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm tên / MST / mã…" className="mb-1 h-8 w-full rounded border bg-background px-2 text-sm" /><div className="max-h-64 overflow-y-auto" role="listbox"><button className="block w-full rounded px-2 py-1.5 text-left text-sm hover:bg-muted" onClick={() => { g.setCompany(''); setO(false); }}>Tất cả doanh nghiệp</button>{comp.data?.map((c) => <button key={c.id} role="option" aria-selected={g.companyId === c.id} className="block w-full rounded px-2 py-1.5 text-left text-sm hover:bg-muted" onClick={() => { g.setCompany(c.id, c.name); setO(false); }}><span className="block truncate">{c.name}</span><span className="text-xs text-muted-foreground">{c.code} · {c.taxCode}</span></button>)}{comp.isLoading && <p className="p-2 text-xs text-muted-foreground">Đang tìm…</p>}</div></div>}</div>
    <select aria-label="Kỳ kê khai" value={g.periodId} onChange={(e) => g.setPeriod(e.target.value, per.data?.find((p) => p.id === e.target.value)?.label)} className="h-9 max-w-36 rounded-md border bg-card px-2 text-xs"><option value="">Tất cả kỳ</option>{per.data?.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
    {(g.companyId || g.periodId) && <Button variant="ghost" size="icon" className="h-8 w-8" onClick={g.clear} aria-label="Xóa bộ lọc toàn cục"><X className="h-3.5 w-3.5" /></Button>}
  </div>;
}

function Palette({ open, onClose, items }: { open: boolean; onClose: () => void; items: typeof NAV }) {
  const router = useRouter(); const { can } = useAuth(); const [q, setQ] = useState('');
  const res = useQuery({ queryKey: ['gsearch', q], queryFn: () => api<any>(`/search${qs({ q })}`), enabled: open && q.trim().length >= 2 });
  useEffect(() => { if (!open) setQ(''); }, [open]);
  const go = (href: string) => { onClose(); router.push(href); };
  const actions = useMemo(() => [can('task:create') && { label: 'Tạo công việc mới', href: '/tasks?new=1' }, can('company:create') && { label: 'Thêm doanh nghiệp', href: '/companies?new=1' }, can('document:upload') && { label: 'Tải tài liệu lên', href: '/documents?upload=1' }].filter(Boolean) as { label: string; href: string }[], [can]);
  if (!open) return null;
  return <div className="fixed inset-0 z-[60] flex items-start justify-center bg-black/50 p-4 pt-[12vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
    <Command shouldFilter={!q.trim() || q.trim().length < 2} label="Lệnh nhanh" className="w-full max-w-xl overflow-hidden rounded-xl border bg-card shadow-2xl" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <Command.Input autoFocus value={q} onValueChange={setQ} placeholder="Gõ để tìm doanh nghiệp, công việc, tài liệu, nhân viên… hoặc chọn lệnh" className="h-12 w-full border-b bg-transparent px-4 text-sm outline-none" />
      <Command.List className="max-h-[60vh] overflow-y-auto p-2">
        <Command.Empty className="p-6 text-center text-sm text-muted-foreground">{res.isFetching ? 'Đang tìm…' : 'Không có kết quả'}</Command.Empty>
        {q.trim().length >= 2 && res.data && <>
          {res.data.companies.length > 0 && <Command.Group heading="Doanh nghiệp">{res.data.companies.map((c: any) => <Item key={c.id} v={`c${c.id}`} onSelect={() => go(`/companies/${c.id}`)}><Building2 className="h-4 w-4" />{c.name}<small>{c.taxCode}</small></Item>)}</Command.Group>}
          {res.data.tasks.length > 0 && <Command.Group heading="Công việc">{res.data.tasks.map((t: any) => <Item key={t.id} v={`t${t.id}`} onSelect={() => go(`/tasks/${t.id}`)}><ClipboardList className="h-4 w-4" />{t.code} – {t.title}<small>{t.company?.name}</small></Item>)}</Command.Group>}
          {res.data.documents.length > 0 && <Command.Group heading="Tài liệu">{res.data.documents.map((d: any) => <Item key={d.id} v={`d${d.id}`} onSelect={() => go(`/documents?q=${encodeURIComponent(d.name)}`)}><FileText className="h-4 w-4" />{d.name}<small>{d.category?.name}</small></Item>)}</Command.Group>}
          {res.data.employees.length > 0 && <Command.Group heading="Nhân viên">{res.data.employees.map((e: any) => <Item key={e.id} v={`e${e.id}`} onSelect={() => go(`/employees`)}><Users className="h-4 w-4" />{e.fullName}<small>{e.email}</small></Item>)}</Command.Group>}
        </>}
        {actions.length > 0 && <Command.Group heading="Thao tác nhanh">{actions.map((a) => <Item key={a.href} v={a.label} onSelect={() => go(a.href)}><Zap className="h-4 w-4" />{a.label}</Item>)}</Command.Group>}
        <Command.Group heading="Đi tới">{items.map((n) => <Item key={n.href} v={`đi tới ${n.label}`} onSelect={() => go(n.href)}><n.icon className="h-4 w-4" />{n.label}</Item>)}</Command.Group>
      </Command.List>
    </Command></div>;
}
const Item = ({ children, onSelect, v }: { children: React.ReactNode; onSelect: () => void; v: string }) => <Command.Item value={v} onSelect={onSelect} className="flex cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-sm aria-selected:bg-muted [&_small]:ml-auto [&_small]:truncate [&_small]:text-xs [&_small]:text-muted-foreground">{children}</Command.Item>;
export { toast };

/** Điều khoản có phiên bản mới (hoặc tổ chức được tạo hộ, chưa đồng ý): người quản lý gói được mời đọc và đồng ý. Không chặn công việc. */
function TermsBanner() {
  const { can } = useAuth(); const qc = useQueryClient(); const [checked, setChecked] = useState(false);
  const q = useQuery({ queryKey: ['billing', 'status'], queryFn: () => api<any>('/billing/status'), staleTime: 300_000 });
  const m = useMutation({ mutationFn: () => api('/billing/accept-terms', { body: { version: q.data.termsVersion } }), onSuccess: () => { toast.success('Đã ghi nhận đồng ý điều khoản.'); qc.invalidateQueries({ queryKey: ['billing', 'status'] }); }, onError: (e: any) => toast.error(e.message) });
  if (!q.data?.termsRequired || !can('billing:manage')) return null;
  const link = (href: string, text: string) => <Link href={href} target="_blank" className="font-medium underline">{text}</Link>;
  return <div role="region" aria-label="Đồng ý điều khoản" className="mb-3 flex flex-wrap items-center gap-3 rounded-md border border-warn bg-card p-3 text-sm">
    <label className="flex min-w-0 flex-1 items-start gap-2"><input type="checkbox" className="mt-1" checked={checked} onChange={(e) => setChecked(e.target.checked)} /><span>Thay mặt tổ chức, tôi đã đọc và đồng ý {link('/terms', 'Điều khoản sử dụng')}, {link('/privacy', 'Chính sách quyền riêng tư')} (bản {q.data.termsVersion}).</span></label>
    <Button size="sm" disabled={!checked} loading={m.isPending} onClick={() => m.mutate()}>Đồng ý</Button>
  </div>;
}

/** Nhắc dùng thử sắp hết / thuê bao hết hạn (chỉ hiện khi tổ chức dùng thuê bao). */
function SubscriptionBanner() {
  const { can } = useAuth(); const q = useQuery({ queryKey: ['billing', 'status'], queryFn: () => api<any>('/billing/status'), staleTime: 300_000 });
  const s = q.data; if (!s?.managed) return null;
  const warn = s.blocked || s.state === 'PAST_DUE' || (s.state === 'TRIALING' && s.daysLeft !== null && s.daysLeft <= 7) || (s.state === 'ACTIVE' && s.daysLeft !== null && s.daysLeft <= 3);
  if (!warn) return null;
  const msg = s.blocked ? 'Thuê bao đã hết hạn hoặc bị hủy: bạn vẫn xem và xuất được dữ liệu nhưng chưa thêm mới được.' : s.state === 'PAST_DUE' ? 'Thuê bao đã quá hạn thanh toán. Hãy gia hạn để không bị khóa thao tác thêm mới.' : s.state === 'TRIALING' ? `Dùng thử còn ${s.daysLeft} ngày.` : `Gói dịch vụ còn ${s.daysLeft} ngày.`;
  return <div role={s.blocked ? 'alert' : 'status'} className={cn('mb-3 flex flex-wrap items-center gap-2 rounded-md border p-3 text-sm', 'bg-card', s.blocked ? 'border-danger' : 'border-warn')}><span>{msg}</span>{can('billing:view') ? <Link href="/billing" className="font-medium underline">Xem gói dịch vụ</Link> : <span className="text-muted-foreground">Hãy báo quản trị viên của tổ chức.</span>}</div>;
}
