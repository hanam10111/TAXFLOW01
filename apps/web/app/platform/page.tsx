'use client';
import { useCallback, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { onPlatformExpired, papi, setPlatformToken } from '@/lib/platform-api';
import { Button, ErrorBox, Spinner, Tabs } from '@/components/ui';
import { PlatformLogin, PlatformSecurity } from '@/components/platform/auth';
import { Overview } from '@/components/platform/overview';
import { Orgs } from '@/components/platform/orgs';
import { Plans } from '@/components/platform/plans';
import { Tickets } from '@/components/platform/tickets';
import { System } from '@/components/platform/system';

const TABS = [{ key: 'overview', label: 'Tổng quan' }, { key: 'orgs', label: 'Tổ chức & thu tiền' }, { key: 'plans', label: 'Gói dịch vụ' }, { key: 'tickets', label: 'Hỗ trợ' }, { key: 'system', label: 'Hệ thống' }, { key: 'security', label: 'Bảo mật' }];

export default function PlatformPage() {
  const qc = useQueryClient();
  const [signed, setSigned] = useState(false); const [tab, setTab] = useState('overview');
  const leave = useCallback(() => { setPlatformToken(null); setSigned(false); setTab('overview'); qc.removeQueries({ queryKey: ['platform'] }); }, [qc]);
  useEffect(() => { onPlatformExpired(leave); return () => { setPlatformToken(null); qc.removeQueries({ queryKey: ['platform'] }); }; }, [leave, qc]);
  const me = useQuery({ queryKey: ['platform', 'me'], queryFn: () => papi('/me'), enabled: signed });
  if (!signed) return <PlatformLogin onDone={() => setSigned(true)} />;
  if (me.isError) return <main className="p-4"><ErrorBox error={me.error} retry={() => me.refetch()} /><Button variant="secondary" onClick={leave}>Đăng xuất</Button></main>;
  const u = me.data as any;
  if (!u) return <div className="grid min-h-screen place-items-center"><Spinner label="Đang xác thực…" /></div>;
  // Production: máy chủ từ chối mọi chức năng cho tới khi bật 2 bước → đưa thẳng tới phần cài đặt.
  const current = !u.totpEnabled && u.twoFactorRequired ? 'security' : tab;
  return <div className="min-h-screen">
    <header className="border-b bg-card"><div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 px-3 py-3 sm:px-5">
      <div className="grid h-9 w-9 place-items-center rounded-lg bg-primary text-primary-foreground"><ShieldCheck className="h-5 w-5" /></div>
      <div className="min-w-0 flex-1"><h1 className="text-base font-semibold">Quản trị nền tảng</h1><p className="truncate text-xs text-muted-foreground">{u.fullName} · {u.email}</p></div>
      <Button variant="secondary" size="sm" onClick={leave}>Đăng xuất</Button></div></header>
    <main className="mx-auto max-w-6xl space-y-4 p-3 sm:p-5">
      <Tabs tabs={TABS} value={current} onChange={setTab} />
      {!u.totpEnabled && current !== 'security' && <p role="status" className="rounded-md border border-warn p-3 text-sm">Tài khoản quản trị chưa bật xác thực 2 bước. <button className="font-medium underline" onClick={() => setTab('security')}>Bật ngay</button></p>}
      {!u.totpEnabled && u.twoFactorRequired && <p role="alert" className="rounded-md border border-danger p-3 text-sm">Máy chủ đang chạy thật: cần bật xác thực 2 bước trước khi dùng các chức năng khác.</p>}
      {current === 'overview' && <Overview go={setTab} />}
      {current === 'orgs' && <Orgs />}
      {current === 'plans' && <Plans />}
      {current === 'tickets' && <Tickets />}
      {current === 'system' && <System />}
      {current === 'security' && <PlatformSecurity me={u} onChanged={() => me.refetch()} onLogout={leave} />}
    </main>
  </div>;
}
