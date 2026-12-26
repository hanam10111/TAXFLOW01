'use client';
import { FormEvent, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { capi, setPortalToken } from '@/lib/portal-api';
import { Button, Field, Input, Select } from '@/components/ui';
import { AuthShell, errBox } from '@/components/auth-shell';
import { usePortal } from '@/components/portal/context';

export default function PortalLoginPage() {
  const { me, signedIn } = usePortal(); const router = useRouter();
  const [email, setEmail] = useState(''); const [password, setPassword] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const [orgs, setOrgs] = useState<{ id: string; name: string }[] | null>(null); const [orgId, setOrgId] = useState('');
  useEffect(() => { if (me) router.replace('/portal'); }, [me, router]);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const r = await capi<any>('/portal/auth/login', { body: { email, password, ...(orgId ? { organizationId: orgId } : {}) } });
      if (r.needsOrganization) { setOrgs(r.organizations); setOrgId(r.organizations[0]?.id ?? ''); return; }
      setPortalToken(r.accessToken); await signedIn(); router.replace('/portal');
    } catch (x: any) { setErr(x.message ?? 'Đăng nhập thất bại.'); } finally { setBusy(false); }
  };
  return <AuthShell title="Cổng khách hàng" sub="Gửi chứng từ và theo dõi hồ sơ kế toán – thuế" back={false}>
    <form onSubmit={submit} className="space-y-3">
      <Field label="Email" required>{(id) => <Input id={id} type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required />}</Field>
      <Field label="Mật khẩu" required>{(id) => <Input id={id} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />}</Field>
      {orgs && <Field label="Chọn đơn vị kế toán" required>{(id) => <Select id={id} value={orgId} onChange={(e) => setOrgId(e.target.value)}>{orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</Select>}</Field>}
      {errBox(err)}
      <Button type="submit" className="w-full" loading={busy}>Đăng nhập</Button>
    </form>
    <p className="mt-4 text-center text-sm"><Link href="/portal/forgot" className="text-primary underline-offset-2 hover:underline">Quên mật khẩu?</Link></p>
    <p className="mt-3 flex justify-center gap-3 border-t pt-3 text-xs text-muted-foreground"><Link href="/terms" className="hover:underline">Điều khoản</Link><Link href="/privacy" className="hover:underline">Quyền riêng tư</Link><Link href="/login" className="hover:underline">Dành cho nhân viên</Link></p>
  </AuthShell>;
}
