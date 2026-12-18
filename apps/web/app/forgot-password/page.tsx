'use client';
import { FormEvent, useState } from 'react';
import { api } from '@/lib/api';
import { Button, Field, Input } from '@/components/ui';
import { AuthShell, errBox, okBox } from '@/components/auth-shell';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState(''); const [busy, setBusy] = useState(false); const [done, setDone] = useState(''); const [err, setErr] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try { const r = await api<{ message: string }>('/auth/forgot-password', { body: { email: email.trim() } }); setDone(r.message); } catch (x: any) { setErr(x.message ?? 'Không gửi được yêu cầu.'); } finally { setBusy(false); }
  };
  return <AuthShell title="Quên mật khẩu" sub="Nhập email để nhận liên kết đặt lại mật khẩu">
    {done ? <div className="space-y-3">{okBox(done)}<p className="text-xs text-muted-foreground">Liên kết có hiệu lực 60 phút và chỉ dùng được một lần. Hãy kiểm tra cả thư rác. Nếu hệ thống chưa cấu hình gửi email, hãy nhờ quản trị viên đặt lại mật khẩu cho bạn.</p></div> :
      <form onSubmit={submit} className="space-y-3">
        <Field label="Email đăng nhập" required>{(id) => <Input id={id} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />}</Field>
        {errBox(err)}
        <Button type="submit" className="w-full" loading={busy}>Gửi liên kết đặt lại</Button>
      </form>}
  </AuthShell>;
}
