'use client';
import { FormEvent, useState } from 'react';
import Link from 'next/link';
import { capi } from '@/lib/portal-api';
import { Button, Field, Input } from '@/components/ui';
import { AuthShell, errBox, okBox } from '@/components/auth-shell';

export default function PortalForgotPage() {
  const [email, setEmail] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try { setMsg((await capi<any>('/portal/auth/forgot-password', { body: { email } })).message); } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  return <AuthShell title="Quên mật khẩu" sub="Cổng khách hàng" back={false}>
    {msg ? okBox(msg) : <form onSubmit={submit} className="space-y-3">
      <Field label="Email" required>{(id) => <Input id={id} type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />}</Field>
      {errBox(err)}
      <Button type="submit" className="w-full" loading={busy}>Gửi liên kết đặt lại</Button>
    </form>}
    <p className="mt-4 text-center text-sm"><Link href="/portal/login" className="text-primary underline-offset-2 hover:underline">← Quay lại đăng nhập</Link></p>
  </AuthShell>;
}
