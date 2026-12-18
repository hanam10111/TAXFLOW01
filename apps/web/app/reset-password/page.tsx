'use client';
import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { Button, Field, Input } from '@/components/ui';
import { AuthShell, PASSWORD_HINT, errBox, okBox, readParam } from '@/components/auth-shell';

export default function ResetPasswordPage() {
  const [token, setToken] = useState<string | null>(null); const [pw, setPw] = useState(''); const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [done, setDone] = useState(false);
  useEffect(() => { setToken(readParam('token')); }, []);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr('');
    if (pw !== pw2) { setErr('Hai mật khẩu không khớp.'); return; }
    setBusy(true);
    try { await api('/auth/reset-password', { body: { token, newPassword: pw } }); setDone(true); } catch (x: any) { setErr(x.message ?? 'Không đặt lại được mật khẩu.'); } finally { setBusy(false); }
  };
  return <AuthShell title="Đặt lại mật khẩu" sub="Tạo mật khẩu mới cho tài khoản của bạn" back={!done}>
    {token === null ? null : !token ? <div className="space-y-3">{errBox('Liên kết không hợp lệ.')}<Link className="text-sm text-primary" href="/forgot-password">Yêu cầu liên kết mới</Link></div> :
      done ? <div className="space-y-3">{okBox('Đã đặt lại mật khẩu. Mọi thiết bị đang đăng nhập đã bị đăng xuất.')}<Link href="/login" className="inline-flex h-9 w-full items-center justify-center rounded-md bg-primary text-sm font-medium text-primary-foreground">Đăng nhập</Link></div> :
      <form onSubmit={submit} className="space-y-3">
        <Field label="Mật khẩu mới" required hint={PASSWORD_HINT}>{(id) => <Input id={id} type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} required minLength={10} autoFocus />}</Field>
        <Field label="Nhập lại mật khẩu mới" required>{(id) => <Input id={id} type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} required minLength={10} />}</Field>
        {errBox(err)}
        {err && <p className="text-xs text-muted-foreground"><Link className="text-primary" href="/forgot-password">Yêu cầu liên kết mới</Link></p>}
        <Button type="submit" className="w-full" loading={busy}>Đặt mật khẩu mới</Button>
      </form>}
  </AuthShell>;
}
