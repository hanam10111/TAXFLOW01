'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Badge, Button, Card, CardHeader, Confirm, Empty, ErrorBox, Modal, PageHeader, Progress, Select, Spinner, TableWrap, Td, Tag, Textarea, Th, Field } from '@/components/ui';
import { fmtDate } from '@/lib/utils';

const STATE: Record<string, string> = { TRIALING: 'Dùng thử', ACTIVE: 'Đang hoạt động', PAST_DUE: 'Quá hạn thanh toán', CANCELLED: 'Đã hủy', EXPIRED: 'Hết hạn' };
const INV: Record<string, string> = { OPEN: 'Chờ thanh toán', PAID: 'Đã thanh toán', VOID: 'Đã hủy' };
const money = (n: number) => `${n.toLocaleString('vi-VN')} ₫`;

function Meter({ label, used, limit, unit = '' }: { label: string; used: number; limit: number | null; unit?: string }) {
  const pct = limit ? (used / limit) * 100 : 0;
  return <div className="space-y-1">
    <div className="flex justify-between text-sm"><span>{label}</span><span className="tabular-nums">{used.toLocaleString('vi-VN')}{unit} / {limit === null ? 'Không giới hạn' : `${limit.toLocaleString('vi-VN')}${unit}`}</span></div>
    {limit !== null && <Progress value={pct} label={label} tone={pct >= 100 ? 'danger' : pct >= 80 ? 'warn' : undefined} />}
  </div>;
}

export default function BillingPage() {
  const { can } = useAuth(); const qc = useQueryClient(); const manage = can('billing:manage');
  const ov = useQuery({ queryKey: ['billing', 'overview'], queryFn: () => api<any>('/billing/overview') });
  const plans = useQuery({ queryKey: ['billing', 'plans'], queryFn: () => api<any[]>('/billing/plans') });
  const invs = useQuery({ queryKey: ['billing', 'invoices'], queryFn: () => api<any[]>('/billing/invoices') });
  const [req, setReq] = useState<{ planKey: string; billingCycle: string; note: string } | null>(null); const [cancel, setCancel] = useState(false);
  const inv = () => { qc.invalidateQueries({ queryKey: ['billing'] }); };
  const change = useMutation({ mutationFn: () => api<any>('/billing/change-request', { method: 'POST', body: { planKey: req!.planKey, billingCycle: req!.billingCycle, note: req!.note || undefined } }), onSuccess: (r) => { toast.success(`Đã gửi yêu cầu (phiếu ${r.code}). Quản trị nền tảng sẽ gửi hóa đơn chuyển khoản.`); setReq(null); }, onError: (e: any) => toast.error(e.message) });
  const toggle = useMutation({ mutationFn: (on: boolean) => api(`/billing/${on ? 'cancel' : 'resume'}`, { method: 'POST' }), onSuccess: () => { toast.success('Đã cập nhật.'); setCancel(false); inv(); }, onError: (e: any) => toast.error(e.message) });
  if (ov.isLoading) return <Spinner />;
  if (ov.error) return <ErrorBox error={ov.error} retry={() => ov.refetch()} />;
  const o = ov.data; const s = o.subscription;
  return <div className="space-y-4">
    <PageHeader title="Gói dịch vụ" sub="Gói đang dùng, mức sử dụng và hóa đơn của tổ chức." />
    {!o.managed ? <Card className="p-4"><p>Tổ chức này chạy ở chế độ <strong>không giới hạn</strong> (cài đặt tự quản, không gắn gói thuê bao). Mức sử dụng hiện tại được hiển thị bên dưới để tham khảo.</p></Card> :
      <Card><CardHeader title={<>Gói {s.planName} <Tag tone={s.blocked ? 'danger' : s.effectiveState === 'TRIALING' || s.effectiveState === 'PAST_DUE' ? 'warn' : 'success'}>{STATE[s.effectiveState]}</Tag></>}
        actions={manage && s.effectiveState !== 'EXPIRED' && s.effectiveState !== 'CANCELLED' && (s.cancelAtPeriodEnd ? <Button variant="secondary" size="sm" onClick={() => toggle.mutate(false)}>Tiếp tục gia hạn</Button> : <Button variant="secondary" size="sm" onClick={() => setCancel(true)}>Không gia hạn nữa</Button>)} />
        <div className="grid gap-3 p-4 text-sm sm:grid-cols-3">
          <div><p className="text-muted-foreground">{s.status === 'TRIALING' ? 'Hết hạn dùng thử' : 'Hết kỳ hiện tại'}</p><p className="font-medium">{fmtDate(s.status === 'TRIALING' ? s.trialEndsAt : s.currentPeriodEnd)}{s.daysLeft !== null && s.daysLeft >= 0 && <span className="text-muted-foreground"> (còn {s.daysLeft} ngày)</span>}</p></div>
          <div><p className="text-muted-foreground">Chu kỳ thanh toán</p><p className="font-medium">{s.billingCycle === 'YEARLY' ? 'Theo năm' : 'Theo tháng'}</p></div>
          <div><p className="text-muted-foreground">Giá</p><p className="font-medium">{s.priceMonthly ? `${money(s.priceMonthly)}/tháng` : 'Miễn phí'}</p></div>
        </div>
        {s.cancelAtPeriodEnd && <p role="status" className="mx-4 mb-4 rounded-md border border-warn/40 bg-warn/10 p-3 text-sm">Thuê bao sẽ kết thúc khi hết kỳ hiện tại. Sau đó vẫn xem và xuất được dữ liệu nhưng không thêm mới được.</p>}
        {s.blocked && <p role="alert" className="mx-4 mb-4 rounded-md border border-danger/40 bg-danger/10 p-3 text-sm">Thuê bao không còn hiệu lực: bạn vẫn xem và xuất được dữ liệu, nhưng chưa thêm mới được. Hãy gửi yêu cầu gia hạn bên dưới.</p>}
      </Card>}
    <Card><CardHeader title="Mức sử dụng" />
      <div className="space-y-3 p-4">
        <Meter label="Người dùng" used={o.usage.users.used} limit={o.usage.users.limit} />
        <Meter label="Doanh nghiệp khách hàng" used={o.usage.companies.used} limit={o.usage.companies.limit} />
        <Meter label="Dung lượng lưu trữ" used={o.usage.storageMb.used} limit={o.usage.storageMb.limit} unit=" MB" />
        <Meter label="Lượt AI/OCR trong tháng" used={o.usage.aiJobs.used} limit={o.usage.aiJobs.limit} />
      </div></Card>
    {o.managed && <Card><CardHeader title="Các gói có thể chọn" sub="Thanh toán trực tuyến chưa được kết nối: bạn gửi yêu cầu, quản trị nền tảng gửi hóa đơn chuyển khoản và ghi nhận khi nhận tiền." />
      {plans.isLoading ? <Spinner /> : plans.error ? <ErrorBox error={plans.error} /> : <TableWrap label="Bảng các gói"><table className="w-full text-sm"><thead><tr><Th>Gói</Th><Th>Giá/tháng</Th><Th>Giá/năm</Th><Th>Người dùng</Th><Th>Doanh nghiệp</Th><Th>Lưu trữ</Th><Th>AI/OCR/tháng</Th><Th><span className="sr-only">Thao tác</span></Th></tr></thead><tbody>
        {plans.data!.filter((p) => p.key !== 'trial').map((p) => { const l = p.limits ?? {}; const f = (v: any, u = '') => (v === null || v === undefined ? 'Không giới hạn' : `${Number(v).toLocaleString('vi-VN')}${u}`);
          return <tr key={p.key} className="border-t"><Td><span className="font-medium">{p.name}</span>{s?.planKey === p.key && <Badge className="ml-2">Đang dùng</Badge>}</Td><Td>{money(p.priceMonthly)}</Td><Td>{money(p.priceYearly)}</Td><Td>{f(l.maxUsers)}</Td><Td>{f(l.maxCompanies)}</Td><Td>{f(l.maxStorageMb, ' MB')}</Td><Td>{f(l.monthlyAiJobs)}</Td>
            <Td>{manage && <Button size="sm" variant="secondary" onClick={() => setReq({ planKey: p.key, billingCycle: 'MONTHLY', note: '' })}>{s?.planKey === p.key ? 'Gia hạn' : 'Chọn gói'}</Button>}</Td></tr>; })}
      </tbody></table></TableWrap>}</Card>}
    <Card><CardHeader title="Cách thanh toán" sub="Hiện thanh toán bằng chuyển khoản; thuê bao có hiệu lực khi đã ghi nhận tiền." />
      <div className="p-4 text-sm">{o.payment?.configured ? <div className="space-y-2"><dl className="grid gap-2 sm:grid-cols-3"><div><dt className="text-muted-foreground">Ngân hàng</dt><dd className="font-medium">{o.payment.bank}</dd></div><div><dt className="text-muted-foreground">Số tài khoản</dt><dd className="font-mono font-medium">{o.payment.account}</dd></div><div><dt className="text-muted-foreground">Chủ tài khoản</dt><dd className="font-medium">{o.payment.holder}</dd></div></dl><p className="text-xs text-muted-foreground">{o.payment.memoHint}</p></div>
        : <p>Thông tin chuyển khoản sẽ được gửi kèm hóa đơn. Cần hỏi thêm? <Link href="/support" className="underline">Gửi phiếu hỗ trợ</Link>.</p>}</div></Card>
    <Card><CardHeader title="Hóa đơn" />
      {invs.isLoading ? <Spinner /> : invs.error ? <ErrorBox error={invs.error} /> : !invs.data!.length ? <Empty title="Chưa có hóa đơn" hint="Hóa đơn xuất hiện khi quản trị nền tảng lập sau yêu cầu đổi gói/gia hạn." /> :
        <TableWrap label="Bảng hóa đơn"><table className="w-full text-sm"><thead><tr><Th>Số</Th><Th>Gói</Th><Th>Kỳ</Th><Th>Số tiền</Th><Th>Hạn thanh toán</Th><Th>Trạng thái</Th></tr></thead><tbody>
          {invs.data!.map((i) => <tr key={i.id} className="border-t"><Td className="font-mono">{i.number}</Td><Td>{i.planKey}</Td><Td>{fmtDate(i.periodStart)} – {fmtDate(i.periodEnd)}</Td><Td>{money(i.amount)}</Td><Td>{fmtDate(i.dueDate)}</Td><Td>{INV[i.status]}{i.paidAt ? ` (${fmtDate(i.paidAt)})` : ''}</Td></tr>)}
        </tbody></table></TableWrap>}</Card>
    <p className="text-xs text-muted-foreground">Cần hỗ trợ về thanh toán? <Link href="/support" className="underline">Gửi phiếu hỗ trợ</Link>.</p>
    <Modal open={!!req} onClose={() => setReq(null)} title="Gửi yêu cầu đổi / gia hạn gói" footer={<><Button variant="secondary" onClick={() => setReq(null)}>Hủy</Button><Button loading={change.isPending} onClick={() => change.mutate()}>Gửi yêu cầu</Button></>}>
      {req && <div className="space-y-3"><Field label="Gói">{(id) => <Select id={id} value={req.planKey} onChange={(e) => setReq({ ...req, planKey: e.target.value })}>{plans.data!.filter((p) => p.key !== 'trial').map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}</Select>}</Field>
        <Field label="Chu kỳ">{(id) => <Select id={id} value={req.billingCycle} onChange={(e) => setReq({ ...req, billingCycle: e.target.value })}><option value="MONTHLY">Theo tháng</option><option value="YEARLY">Theo năm</option></Select>}</Field>
        <Field label="Ghi chú (không bắt buộc)">{(id) => <Textarea id={id} rows={3} value={req.note} maxLength={1000} onChange={(e) => setReq({ ...req, note: e.target.value })} />}</Field></div>}
    </Modal>
    <Confirm open={cancel} onClose={() => setCancel(false)} title="Không gia hạn nữa" message="Thuê bao sẽ kết thúc khi hết kỳ hiện tại. Bạn vẫn xem và xuất được dữ liệu, nhưng không thêm mới được. Có thể hoàn tác trước khi hết kỳ." confirmLabel="Không gia hạn" danger loading={toggle.isPending} onConfirm={() => toggle.mutate(true)} />
  </div>;
}
