'use client';
import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { Button, Field, Input } from '@/components/ui';
import { AuthShell, PASSWORD_HINT, errBox, okBox, readParam } from '@/components/auth-shell';

export default function PortalResetPage() {
  const [token, setToken] = useState<string | null>(null); const [pw, setPw] = useState(''); const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [done, setDone] = useState(false);
  useEffect(() => { setToken(readParam('token')); }, []);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr('');
    if (pw !== pw2) { setErr('Hai mật khẩu không khớp.'); return; }
    setBusy(true);
    try { await api('/auth/reset-password', { body: { token, newPassword: pw } }); setDone(true); } catch (x: any) { setErr(x.message ?? 'Không đặt lại được mật khẩu.'); } finally { setBusy(false); }
  };
  return <AuthShell title="Đặt lại mật khẩu" sub="Cổng khách hàng" back={false}>
    {token === null ? null : !token ? errBox('Liên kết không hợp lệ.') :
      done ? <div className="space-y-3">{okBox('Đã đổi mật khẩu.')}<Link href="/portal/login" className="inline-flex h-9 w-full items-center justify-center rounded-md bg-primary text-sm font-medium text-primary-foreground">Đăng nhập</Link></div> :
      <form onSubmit={submit} className="space-y-3">
        <Field label="Mật khẩu mới" required hint={PASSWORD_HINT}>{(id) => <Input id={id} type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} required minLength={10} autoFocus />}</Field>
        <Field label="Nhập lại mật khẩu" required>{(id) => <Input id={id} type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} required minLength={10} />}</Field>
        {errBox(err)}
        <Button type="submit" className="w-full" loading={busy}>Lưu mật khẩu mới</Button>
      </form>}
  </AuthShell>;
}
