'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Copy, ShieldCheck } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDateTime } from '@/lib/utils';
import { Button, Card, CardHeader, Field, Input, Modal, Spinner, Tag } from './ui';

/** Xác thực 2 bước (TOTP): cài đặt → quét mã QR bằng ứng dụng xác thực → nhập mã 6 số → lưu mã khôi phục. */
export function TwoFactorCard({ forced }: { forced?: boolean }) {
  const { reload } = useAuth(); const qc = useQueryClient();
  const st = useQuery({ queryKey: ['2fa'], queryFn: () => api<{ enabled: boolean; enabledAt?: string; recoveryLeft: number; required: boolean }>('/auth/2fa') });
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null); const [code, setCode] = useState(''); const [codes, setCodes] = useState<string[] | null>(null);
  const [off, setOff] = useState(false); const [pw, setPw] = useState(''); const [offCode, setOffCode] = useState('');
  const done = () => { qc.invalidateQueries({ queryKey: ['2fa'] }); reload(); };
  const start = useMutation({ mutationFn: () => api<any>('/auth/2fa/setup', { method: 'POST' }), onSuccess: (r) => { setSetup(r); setCode(''); }, onError: (e: any) => toast.error(e.message) });
  const enable = useMutation({ mutationFn: () => api<any>('/auth/2fa/enable', { body: { code } }), onSuccess: (r) => { setCodes(r.recoveryCodes); setSetup(null); done(); }, onError: (e: any) => toast.error(e.message) });
  const disable = useMutation({ mutationFn: () => api('/auth/2fa/disable', { body: { password: pw, code: offCode } }), onSuccess: () => { toast.success('Đã tắt xác thực 2 bước.'); setOff(false); setPw(''); setOffCode(''); done(); }, onError: (e: any) => toast.error(e.message) });
  const copy = (t: string) => navigator.clipboard.writeText(t).then(() => toast.success('Đã sao chép.'));
  return <Card><CardHeader title="Xác thực 2 bước" sub="Thêm một lớp bảo vệ: ngoài mật khẩu còn cần mã 6 số từ ứng dụng trên điện thoại (Google Authenticator, Microsoft Authenticator, Authy…)." />
    <div className="space-y-3 p-4 text-sm">
      {forced && <p role="alert" className="rounded-md bg-warn/10 p-2 text-warn">Tổ chức yêu cầu mọi nhân viên bật xác thực 2 bước. Hãy bật để tiếp tục sử dụng hệ thống.</p>}
      {st.isLoading ? <Spinner /> : st.data?.enabled ? <>
        <p className="flex flex-wrap items-center gap-2"><Tag tone="success"><ShieldCheck className="mr-1 inline h-3.5 w-3.5" />Đang bật</Tag><span className="text-muted-foreground">từ {fmtDateTime(st.data.enabledAt)} · còn {st.data.recoveryLeft} mã khôi phục</span></p>
        {st.data.required ? <p className="text-xs text-muted-foreground">Tổ chức đang bắt buộc xác thực 2 bước nên không thể tắt.</p> : <Button variant="secondary" onClick={() => setOff(true)}>Tắt xác thực 2 bước</Button>}
      </> : <>
        <p className="flex items-center gap-2"><Tag tone="neutral">Chưa bật</Tag></p>
        <Button loading={start.isPending} onClick={() => start.mutate()}>Bật xác thực 2 bước</Button>
      </>}
    </div>
    <Modal open={!!setup} onClose={() => setSetup(null)} title="Cài đặt xác thực 2 bước" footer={<><Button variant="secondary" onClick={() => setSetup(null)}>Hủy</Button><Button loading={enable.isPending} disabled={code.replace(/\s/g, '').length !== 6} onClick={() => enable.mutate()}>Xác nhận và bật</Button></>}>
      {setup && <div className="space-y-3 text-sm"><ol className="list-decimal space-y-1 pl-5"><li>Mở ứng dụng xác thực trên điện thoại, chọn thêm tài khoản mới.</li><li>Quét mã QR bên dưới (hoặc nhập khóa thủ công).</li><li>Nhập mã 6 số mà ứng dụng hiển thị.</li></ol>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={setup.qr} alt="Mã QR để thêm tài khoản vào ứng dụng xác thực" width={220} height={220} className="mx-auto rounded-md border bg-white p-1" />
        <div className="flex items-center gap-2 rounded-md border bg-muted p-2 font-mono text-xs"><span className="flex-1 break-all">{setup.secret}</span><Button size="sm" variant="secondary" aria-label="Sao chép khóa bí mật" onClick={() => copy(setup.secret)}><Copy className="h-4 w-4" /></Button></div>
        <Field label="Mã 6 số" required>{(i) => <Input id={i} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />}</Field></div>}
    </Modal>
    <Modal open={!!codes} onClose={() => setCodes(null)} dismissible={false} title="Lưu các mã khôi phục" footer={<Button onClick={() => setCodes(null)}>Tôi đã lưu lại</Button>}>
      {codes && <div className="space-y-2 text-sm"><p>Nếu mất điện thoại, mỗi mã dưới đây dùng được <b>một lần</b> thay cho mã 6 số. Các mã <b>chỉ hiển thị lần này</b> — hãy lưu ở nơi an toàn.</p>
        <ul className="grid grid-cols-2 gap-1 rounded-md border bg-muted p-2 font-mono text-xs">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
        <Button size="sm" variant="secondary" onClick={() => copy(codes.join('\n'))}><Copy className="h-4 w-4" />Sao chép tất cả</Button></div>}
    </Modal>
    <Modal open={off} onClose={() => setOff(false)} title="Tắt xác thực 2 bước" footer={<><Button variant="secondary" onClick={() => setOff(false)}>Hủy</Button><Button variant="danger" loading={disable.isPending} disabled={!pw || !offCode} onClick={() => disable.mutate()}>Tắt</Button></>}>
      <div className="space-y-3"><Field label="Mật khẩu hiện tại" required>{(i) => <Input id={i} type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />}</Field><Field label="Mã 6 số hiện tại (hoặc mã khôi phục)" required>{(i) => <Input id={i} value={offCode} onChange={(e) => setOffCode(e.target.value)} />}</Field></div>
    </Modal>
  </Card>;
}
