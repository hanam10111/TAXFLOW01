'use client';
import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { GitBranch } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button, Card, Field, Input, Select } from '@/components/ui';

export default function LoginPage() {
  const { me, loading, login } = useAuth(); const router = useRouter();
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [otp, setOtp] = useState(''); const [needOtp, setNeedOtp] = useState(false); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [orgs, setOrgs] = useState<{ id: string; name: string }[] | null>(null); const [orgId, setOrgId] = useState('');
  const [portal, setPortal] = useState(false);
  const [setup, setSetup] = useState<{ needsSetup: boolean; requiresToken: boolean; setupDisabled: boolean; selfRegistration?: boolean } | null>(null);
  const [org, setOrg] = useState(''); const [name, setName] = useState(''); const [token, setToken] = useState('');
  useEffect(() => { if (!loading && me) router.replace('/dashboard'); }, [loading, me, router]);
  useEffect(() => { api('/auth/setup/status').then(setSetup).catch(() => setSetup(null)); }, []);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(''); setPortal(false); setBusy(true);
    try {
      if (setup?.needsSetup) { await api('/auth/setup', { body: { organizationName: org, fullName: name, email, password, setupToken: token || undefined } }); const t = await api('/auth/refresh', { method: 'POST' }).catch(() => null); void t; await login(email, password); }
      else {
        const r = await login(email, password, needOtp ? otp.trim() : undefined, orgId || undefined);
        if (r && 'needsOrganization' in r) { setOrgs(r.organizations); setOrgId(r.organizations[0]?.id ?? ''); return; }
      }
      router.replace('/dashboard');
    } catch (x: any) { if (x?.code === 'TOTP_REQUIRED') { setNeedOtp(true); setErr(''); } else if (x?.code === 'EMAIL_NOT_VERIFIED') setErr('Email chưa được xác thực. Hãy mở liên kết trong email xác thực đã gửi cho bạn.'); else if (x?.code === 'ORG_SUSPENDED') setErr('Tổ chức này đang tạm ngưng. Hãy liên hệ quản trị viên hoặc nhà cung cấp dịch vụ.'); else if (x?.code === 'INVITE_PENDING') setErr('Bạn chưa kích hoạt tài khoản. Hãy mở liên kết trong email mời để đặt mật khẩu.'); else { setErr(x.message ?? 'Đăng nhập thất bại.'); setPortal(x?.code === 'PORTAL_ACCOUNT'); } } finally { setBusy(false); }
  };
  const first = !!setup?.needsSetup;
  return <div className="grid min-h-screen place-items-center p-4"><Card className="w-full max-w-sm p-6">
    <div className="mb-5 flex items-center gap-3"><div className="grid h-10 w-10 place-items-center rounded-xl bg-primary text-primary-foreground"><GitBranch className="h-5 w-5" /></div><div><h1 className="text-lg font-semibold">TaxFlow</h1><p className="text-xs text-muted-foreground">{first ? 'Khởi tạo hệ thống lần đầu' : 'Đăng nhập để tiếp tục'}</p></div></div>
    {first && setup?.setupDisabled ? <p role="alert" className="rounded-md border border-warn/40 bg-warn/10 p-3 text-sm">Khởi tạo qua web đang bị tắt. Hãy dùng lệnh bootstrap hoặc đặt biến SETUP_TOKEN trên máy chủ.</p> :
    <form onSubmit={submit} className="space-y-3">
      {first && <><Field label="Tên tổ chức / văn phòng kế toán" required>{(id) => <Input id={id} value={org} onChange={(e) => setOrg(e.target.value)} required minLength={2} />}</Field><Field label="Họ tên quản trị viên" required>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} required minLength={2} />}</Field></>}
      <Field label="Email" required>{(id) => <Input id={id} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />}</Field>
      <Field label="Mật khẩu" required hint={first ? 'Tối thiểu 10 ký tự, gồm cả chữ và số.' : undefined}>{(id) => <Input id={id} type="password" autoComplete={first ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} required />}</Field>
      {orgs && <Field label="Chọn tổ chức" required hint="Email này thuộc nhiều tổ chức. Chọn nơi bạn muốn làm việc.">{(id) => <Select id={id} value={orgId} onChange={(e) => setOrgId(e.target.value)}>{orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select>}</Field>}
      {needOtp && <Field label="Mã xác thực 2 bước" required hint="6 số từ ứng dụng xác thực, hoặc một mã khôi phục.">{(id) => <Input id={id} inputMode="numeric" autoComplete="one-time-code" autoFocus value={otp} onChange={(e) => setOtp(e.target.value)} required />}</Field>}
      {first && setup?.requiresToken && <Field label="Mã khởi tạo (SETUP_TOKEN)" required>{(id) => <Input id={id} value={token} onChange={(e) => setToken(e.target.value)} required />}</Field>}
      {err && <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 p-2 text-sm text-danger">{err}</p>}
      {portal && <Link href="/portal/login" className="block text-center text-sm font-medium text-primary underline">Mở Cổng khách hàng</Link>}
      <Button type="submit" className="w-full" loading={busy}>{first ? 'Khởi tạo & đăng nhập' : 'Đăng nhập'}</Button>
    </form>}
    {!first && <div className="mt-4 flex flex-wrap justify-between gap-2 text-sm"><Link href="/forgot-password" className="text-primary underline-offset-2 hover:underline">Quên mật khẩu?</Link>{setup?.selfRegistration && <Link href="/register" className="text-primary underline-offset-2 hover:underline">Đăng ký tổ chức mới</Link>}</div>}
    <p className="mt-4 flex flex-wrap justify-center gap-x-3 gap-y-1 border-t pt-3 text-xs text-muted-foreground"><Link href="/terms" className="hover:underline">Điều khoản</Link><Link href="/privacy" className="hover:underline">Quyền riêng tư</Link><Link href="/sla" className="hover:underline">Hỗ trợ & cam kết dịch vụ</Link></p>
  </Card></div>;
}
