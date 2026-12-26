'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FileText, Home, ListChecks, LogOut, MessageSquare, UserRound } from 'lucide-react';
import { capi, onPortalExpired, portalRefresh, setPortalToken } from '@/lib/portal-api';
import { Spinner } from '@/components/ui';
import { cn } from '@/lib/utils';
import { PortalContext as Ctx, PortalMe } from '@/components/portal/context';

const PUBLIC = ['/portal/login', '/portal/accept', '/portal/forgot', '/portal/reset'];
const NAV = [
  { href: '/portal', label: 'Tổng quan', icon: Home }, { href: '/portal/requests', label: 'Yêu cầu', icon: MessageSquare },
  { href: '/portal/documents', label: 'Tài liệu', icon: FileText }, { href: '/portal/progress', label: 'Tiến độ', icon: ListChecks },
  { href: '/portal/account', label: 'Tài khoản', icon: UserRound },
];

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname(); const router = useRouter(); const qc = useQueryClient();
  const [me, setMe] = useState<PortalMe | null>(null); const [loading, setLoading] = useState(true);
  const isPublic = PUBLIC.includes(pathname);
  const signedIn = useCallback(async () => { setMe(await capi<PortalMe>('/portal/auth/me')); }, []);
  useEffect(() => { onPortalExpired(() => { setMe(null); qc.clear(); }); }, [qc]);
  useEffect(() => { (async () => { try { if (await portalRefresh()) await signedIn(); } catch { setMe(null); } finally { setLoading(false); } })(); }, [signedIn]);
  useEffect(() => { if (!loading && !me && !isPublic) router.replace('/portal/login'); }, [loading, me, isPublic, router]);
  const logout = useCallback(async () => { try { await capi('/portal/auth/logout', { method: 'POST' }); } catch { /* bỏ qua */ } setPortalToken(null); setMe(null); qc.clear(); router.replace('/portal/login'); }, [qc, router]);

  if (isPublic) return <Ctx.Provider value={{ me, signedIn, logout }}>{children}</Ctx.Provider>;
  if (loading || !me) return <Spinner label="Đang mở Cổng khách hàng…" />;
  const active = (h: string) => (h === '/portal' ? pathname === h : pathname.startsWith(h));
  return <Ctx.Provider value={{ me, signedIn, logout }}>
    <a href="#portal-main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-card focus:p-2">Bỏ qua đến nội dung</a>
    <header className="border-b bg-card">
      <div className="mx-auto flex max-w-4xl items-center gap-3 px-4 py-3">
        <div className="min-w-0 flex-1"><p className="truncate font-semibold">{me.company.name}</p><p className="truncate text-xs text-muted-foreground">Cổng khách hàng · {me.organizationName}</p></div>
        <button onClick={logout} className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-muted"><LogOut className="h-4 w-4" />Đăng xuất</button>
      </div>
      <nav aria-label="Cổng khách hàng" className="mx-auto flex max-w-4xl gap-1 overflow-x-auto px-2">{NAV.map((n) => <Link key={n.href} href={n.href} aria-current={active(n.href) ? 'page' : undefined} className={cn('inline-flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-sm', active(n.href) ? 'border-primary font-medium text-primary' : 'border-transparent text-muted-foreground hover:text-foreground')}><n.icon className="h-4 w-4" />{n.label}</Link>)}</nav>
    </header>
    <main id="portal-main" className="mx-auto max-w-4xl p-4">{children}</main>
  </Ctx.Provider>;
}
