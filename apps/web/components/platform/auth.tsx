'use client';
import { FormEvent, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { papi, setPlatformToken } from '@/lib/platform-api';
import { AuthShell, errBox } from '@/components/auth-shell';
import { Button, Card, CardHeader, Field, Input, Tag } from '@/components/ui';

export function PlatformLogin({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [otp, setOtp] = useState(''); const [needOtp, setNeedOtp] = useState(false);
  const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const r = await papi<{ accessToken: string }>('/auth/login', { body: { email, password, ...(needOtp ? { otp: otp.trim() } : {}) } });
      setPlatformToken(r.accessToken); onDone();
    } catch (x: any) { if (x?.code === 'TOTP_REQUIRED') setNeedOtp(true); else setErr(x.message); }
    finally { setBusy(false); }
  };
  return <AuthShell title="Quản trị nền tảng" sub="Dành cho người vận hành TaxFlow" back={false}>
    <form onSubmit={submit} className="space-y-3">
      <Field label="Email quản trị" required>{(id) => <Input id={id} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />}</Field>
      <Field label="Mật khẩu" required>{(id) => <Input id={id} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />}</Field>
      {needOtp && <Field label="Mã xác thực 2 bước" required hint="6 số từ ứng dụng xác thực trên điện thoại.">{(id) => <Input id={id} inputMode="numeric" autoComplete="one-time-code" value={otp} onChange={(e) => setOtp(e.target.value)} required autoFocus />}</Field>}
      {errBox(err)}
      <Button type="submit" className="w-full" loading={busy}>Đăng nhập quản trị</Button>
    </form>
    <p className="mt-4 text-xs text-muted-foreground">Tài khoản này tách riêng với tài khoản của tổ chức, chỉ tạo được bằng lệnh trên máy chủ (xem hướng dẫn cài đặt). Tải lại trang sẽ phải đăng nhập lại.</p>
  </AuthShell>;
}

export function PlatformSecurity({ me, onChanged, onLogout }: { me: { email: string; fullName: string; totpEnabled: boolean }; onChanged: () => void; onLogout: () => void }) {
  const qc = useQueryClient();
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null); const [code, setCode] = useState('');
  const start = useMutation({ mutationFn: () => papi('/auth/2fa/setup', { method: 'POST' }), onSuccess: (r: any) => setSetup(r), onError: (e: any) => toast.error(e.message) });
  const enable = useMutation({ mutationFn: () => papi('/auth/2fa/enable', { body: { code: code.trim() } }), onSuccess: () => { toast.success('Đã bật xác thực 2 bước.'); setSetup(null); onChanged(); qc.invalidateQueries({ queryKey: ['platform'] }); }, onError: (e: any) => toast.error(e.message) });
  const all = useMutation({ mutationFn: () => papi('/auth/logout-all', { method: 'POST' }), onSuccess: () => { toast.success('Đã đăng xuất mọi thiết bị.'); onLogout(); }, onError: (e: any) => toast.error(e.message) });
  return <div className="max-w-xl space-y-4">
    <Card><CardHeader title="Xác thực 2 bước" sub="Bắt buộc khi chạy thật (production) trước khi dùng các chức năng quản trị." />
      <div className="space-y-3 p-4 text-sm">
        {me.totpEnabled ? <p><Tag tone="success">Đang bật</Tag></p> : <><p><Tag tone="warn">Chưa bật</Tag></p>
          {!setup ? <Button loading={start.isPending} onClick={() => start.mutate()}>Bật xác thực 2 bước</Button> : <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); enable.mutate(); }}>
            <p>1. Mở Google Authenticator (hoặc Microsoft Authenticator) và quét mã:</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={setup.qr} alt="Mã QR cài đặt xác thực 2 bước" width={220} height={220} className="rounded-md border" />
            <p className="text-xs text-muted-foreground">Không quét được thì nhập khóa: <code className="break-all font-mono">{setup.secret}</code></p>
            <Field label="2. Nhập mã 6 số đang hiện trong ứng dụng" required>{(id) => <Input id={id} inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} required />}</Field>
            <Button type="submit" loading={enable.isPending}>Xác nhận</Button>
          </form>}
          <p className="text-xs text-muted-foreground">Nếu mất điện thoại: chạy lại lệnh tạo quản trị trên máy chủ kèm PLATFORM_ADMIN_RESET_2FA=1 để gỡ xác thực 2 bước.</p>
        </>}
      </div></Card>
    <Card><CardHeader title="Phiên đăng nhập" /><div className="p-4"><Button variant="secondary" loading={all.isPending} onClick={() => all.mutate()}>Đăng xuất mọi thiết bị</Button></div></Card>
  </div>;
}
