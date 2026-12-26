'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Copy, Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { Button, Card, CardHeader, Confirm, Empty, ErrorBox, Field, Input, Modal, Spinner, Tag } from '@/components/ui';
import { fmtDateTime } from '@/lib/utils';

const STATUS: Record<string, { label: string; tone: 'success' | 'warn' | 'neutral' }> = { ACTIVE: { label: 'Đang dùng', tone: 'success' }, INVITED: { label: 'Chờ kích hoạt', tone: 'warn' }, LOCKED: { label: 'Đã khóa', tone: 'neutral' } };

/** Tab "Cổng khách hàng" trong hồ sơ doanh nghiệp: mời, khóa, gỡ tài khoản của người bên khách. */
export function PortalAccounts({ company }: { company: { id: string; name: string } }) {
  const qc = useQueryClient(); const base = `/companies/${company.id}/portal-users`;
  const q = useQuery({ queryKey: ['portal-users', company.id], queryFn: () => api<any[]>(base) });
  const [form, setForm] = useState<{ email: string; fullName: string } | null>(null); const [err, setErr] = useState(''); const [link, setLink] = useState(''); const [del, setDel] = useState<any>(null);
  const done = () => qc.invalidateQueries({ queryKey: ['portal-users', company.id] });
  const fail = (e: any) => toast.error(e.message);
  const invite = useMutation({ mutationFn: () => api<any>(base, { body: form }), onSuccess: (r) => { setForm(null); setLink(r.link); done(); }, onError: (e: any) => setErr(e.message) });
  const resend = useMutation({ mutationFn: (id: string) => api<any>(`${base}/${id}/resend`, { method: 'POST' }), onSuccess: (r) => { setLink(r.link); done(); }, onError: fail });
  const lock = useMutation({ mutationFn: (v: { id: string; locked: boolean }) => api(`${base}/${v.id}/lock`, { method: 'PUT', body: { locked: v.locked } }), onSuccess: (_, v) => { toast.success(v.locked ? 'Đã khóa tài khoản.' : 'Đã mở khóa.'); done(); }, onError: fail });
  const rm = useMutation({ mutationFn: (id: string) => api(`${base}/${id}`, { method: 'DELETE' }), onSuccess: () => { toast.success('Đã gỡ tài khoản.'); setDel(null); done(); }, onError: fail });
  return <Card>
    <CardHeader title="Cổng khách hàng" sub="Người của doanh nghiệp đăng nhập tại /portal để gửi chứng từ, trao đổi và xem tiến độ. Họ chỉ thấy dữ liệu của doanh nghiệp này." actions={<Button size="sm" onClick={() => { setErr(''); setForm({ email: '', fullName: '' }); }}><Plus className="h-3.5 w-3.5" />Mời người dùng</Button>} />
    {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : !q.data!.length ? <Empty title="Chưa có tài khoản khách" hint="Mời kế toán hoặc chủ doanh nghiệp để họ tự gửi chứng từ thay vì gửi qua Zalo/email." /> :
      <ul className="divide-y">{q.data!.map((a) => <li key={a.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm">
        <div className="min-w-0 flex-1"><p className="font-medium">{a.fullName}</p><p className="break-all text-xs text-muted-foreground">{a.email} · {a.lastLoginAt ? `đăng nhập gần nhất ${fmtDateTime(a.lastLoginAt)}` : 'chưa đăng nhập'}</p></div>
        <Tag tone={STATUS[a.status]?.tone ?? 'neutral'}>{STATUS[a.status]?.label ?? a.status}</Tag>
        {a.status === 'INVITED' ? <Button size="sm" variant="ghost" loading={resend.isPending && resend.variables === a.id} onClick={() => resend.mutate(a.id)}>Gửi lại lời mời</Button> : <Button size="sm" variant="ghost" onClick={() => lock.mutate({ id: a.id, locked: a.status !== 'LOCKED' })}>{a.status === 'LOCKED' ? 'Mở khóa' : 'Khóa'}</Button>}
        <Button size="sm" variant="ghost" onClick={() => setDel(a)}>Gỡ</Button>
      </li>)}</ul>}
    <Modal open={!!form} onClose={() => setForm(null)} title={`Mời người của ${company.name}`} footer={<><Button variant="secondary" onClick={() => setForm(null)}>Hủy</Button><Button loading={invite.isPending} onClick={() => { setErr(''); invite.mutate(); }}>Gửi lời mời</Button></>}>
      {form && <div className="space-y-3"><Field label="Họ tên" required>{(i) => <Input id={i} value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} />}</Field><Field label="Email" required>{(i) => <Input id={i} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />}</Field>{err && <p role="alert" className="text-sm text-danger">{err}</p>}</div>}
    </Modal>
    <Modal open={!!link} onClose={() => setLink('')} title="Liên kết kích hoạt" footer={<Button onClick={() => setLink('')}>Đóng</Button>}>
      <div className="space-y-2 text-sm"><p>Hệ thống đã gửi email mời (nếu máy chủ đã cấu hình email). Bạn cũng có thể gửi liên kết này cho đúng người qua Zalo. Liên kết dùng một lần, hết hạn sau 7 ngày.</p>
        <div className="flex gap-2"><Input readOnly value={link} aria-label="Liên kết kích hoạt" onFocus={(e) => e.target.select()} /><Button variant="secondary" onClick={() => navigator.clipboard?.writeText(link).then(() => toast.success('Đã sao chép.'), () => toast.error('Không sao chép được, hãy chọn và chép thủ công.'))}><Copy className="h-4 w-4" />Chép</Button></div></div>
    </Modal>
    <Confirm open={!!del} onClose={() => setDel(null)} danger title="Gỡ tài khoản khách" message={`Gỡ ${del?.email}? Người này sẽ không đăng nhập được nữa. Tài liệu họ đã gửi vẫn được giữ.`} loading={rm.isPending} onConfirm={() => rm.mutate(del.id)} />
  </Card>;
}
