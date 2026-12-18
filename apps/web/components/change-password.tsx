'use client';
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { Button, Field, Input } from './ui';

export function ChangePasswordForm({ onDone, forced }: { onDone?: () => void; forced?: boolean }) {
  const [cur, setCur] = useState(''); const [pw, setPw] = useState(''); const [pw2, setPw2] = useState(''); const [err, setErr] = useState('');
  const m = useMutation({ mutationFn: () => api('/auth/change-password', { body: { currentPassword: cur, newPassword: pw } }), onSuccess: () => { toast.success('Đã đổi mật khẩu.'); setCur(''); setPw(''); setPw2(''); onDone?.(); }, onError: (e: any) => setErr(e.message) });
  const mismatch = pw2 !== '' && pw !== pw2;
  return <form className="max-w-sm space-y-3" onSubmit={(e) => { e.preventDefault(); setErr(''); if (!mismatch) m.mutate(); }}>
    {forced && <p className="rounded-md bg-warn/10 p-2 text-sm text-warn">Bạn đang dùng mật khẩu tạm. Hãy đặt mật khẩu mới để tiếp tục.</p>}
    <Field label="Mật khẩu hiện tại" required>{(i) => <Input id={i} type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required />}</Field>
    <Field label="Mật khẩu mới" required hint="Tối thiểu 10 ký tự, gồm cả chữ và số.">{(i) => <Input id={i} type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} required />}</Field>
    <Field label="Nhập lại mật khẩu mới" required error={mismatch ? 'Mật khẩu nhập lại không khớp.' : undefined}>{(i) => <Input id={i} type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} required />}</Field>
    {err && <p role="alert" className="text-sm text-danger">{err}</p>}<Button type="submit" loading={m.isPending} disabled={!cur || !pw || mismatch}>Đổi mật khẩu</Button></form>;
}

