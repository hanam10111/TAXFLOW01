'use client';
import { FormEvent, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { Button, Field, Input } from '@/components/ui';
import { AuthShell, PASSWORD_HINT, errBox, okBox } from '@/components/auth-shell';

export default function RegisterPage() {
  const [open, setOpen] = useState<boolean | null>(null);
  const [f, setF] = useState({ organizationName: '', fullName: '', email: '', password: '' });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [done, setDone] = useState('');
  useEffect(() => { api('/auth/setup/status').then((s) => setOpen(!!s.selfRegistration)).catch(() => setOpen(false)); }, []);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try { const r = await api<{ message: string }>('/auth/register', { body: { ...f, email: f.email.trim() } }); setDone(r.message); } catch (x: any) { setErr(x.message ?? 'Không đăng ký được.'); } finally { setBusy(false); }
  };
  return <AuthShell title="Đăng ký tổ chức" sub="Tạo không gian làm việc riêng cho văn phòng kế toán của bạn">
    {open === null ? null : !open ? <p role="alert" className="rounded-md border border-warn/40 bg-warn/10 p-3 text-sm">Đăng ký tự phục vụ đang tắt. Hãy liên hệ quản trị hệ thống để được tạo tổ chức hoặc nhận lời mời.</p> :
      done ? okBox(done) :
      <form onSubmit={submit} className="space-y-3">
        <Field label="Tên tổ chức / văn phòng kế toán" required>{(id) => <Input id={id} value={f.organizationName} onChange={set('organizationName')} required minLength={2} autoFocus />}</Field>
        <Field label="Họ tên người quản trị" required>{(id) => <Input id={id} value={f.fullName} onChange={set('fullName')} required minLength={2} autoComplete="name" />}</Field>
        <Field label="Email" required>{(id) => <Input id={id} type="email" value={f.email} onChange={set('email')} required autoComplete="username" />}</Field>
        <Field label="Mật khẩu" required hint={PASSWORD_HINT}>{(id) => <Input id={id} type="password" value={f.password} onChange={set('password')} required minLength={10} autoComplete="new-password" />}</Field>
        {errBox(err)}
        <Button type="submit" className="w-full" loading={busy}>Đăng ký</Button>
      </form>}
  </AuthShell>;
}
