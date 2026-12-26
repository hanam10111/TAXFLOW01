'use client';
import { FormEvent, useState } from 'react';
import { toast } from 'sonner';
import { capi } from '@/lib/portal-api';
import { Button, Card, CardHeader, Field, Input, PageHeader } from '@/components/ui';
import { PASSWORD_HINT, errBox } from '@/components/auth-shell';
import { usePortal } from '@/components/portal/context';

export default function PortalAccountPage() {
  const { me } = usePortal();
  const [cur, setCur] = useState(''); const [pw, setPw] = useState(''); const [pw2, setPw2] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr('');
    if (pw !== pw2) { setErr('Hai mật khẩu không khớp.'); return; }
    setBusy(true);
    try { await capi('/portal/auth/change-password', { body: { currentPassword: cur, newPassword: pw } }); toast.success('Đã đổi mật khẩu.'); setCur(''); setPw(''); setPw2(''); } catch (x: any) { setErr(x.message); } finally { setBusy(false); }
  };
  return <div className="space-y-4">
    <PageHeader title="Tài khoản" sub={`${me?.fullName} · ${me?.email}`} />
    <Card className="max-w-md"><CardHeader title="Đổi mật khẩu" /><form onSubmit={submit} className="space-y-3 p-4">
      <Field label="Mật khẩu hiện tại" required>{(i) => <Input id={i} type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required />}</Field>
      <Field label="Mật khẩu mới" required hint={PASSWORD_HINT}>{(i) => <Input id={i} type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} required minLength={10} />}</Field>
      <Field label="Nhập lại mật khẩu mới" required>{(i) => <Input id={i} type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} required minLength={10} />}</Field>
      {errBox(err)}
      <Button type="submit" loading={busy}>Đổi mật khẩu</Button>
    </form></Card>
  </div>;
}
