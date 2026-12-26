'use client';
import { FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { papi, vnd } from '@/lib/platform-api';
import { fmtDate, fmtDateTime } from '@/lib/utils';
import { Button, Card, CardHeader, Confirm, Empty, ErrorBox, Field, Input, Modal, Pagination, Select, Spinner, TableWrap, Tag, Td, Th } from '@/components/ui';

const SUB: Record<string, string> = { TRIALING: 'Dùng thử', ACTIVE: 'Đang hoạt động', PAST_DUE: 'Quá hạn', CANCELLED: 'Đã hủy', EXPIRED: 'Hết hạn' };
const INV: Record<string, [string, 'warn' | 'success' | 'neutral']> = { OPEN: ['Chờ thanh toán', 'warn'], PAID: ['Đã thu', 'success'], VOID: ['Đã hủy', 'neutral'] };

export function Orgs() {
  const qc = useQueryClient();
  const [text, setText] = useState(''); const [search, setSearch] = useState(''); const [status, setStatus] = useState(''); const [page, setPage] = useState(1);
  const [create, setCreate] = useState(false); const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['platform', 'orgs', search, status, page], queryFn: () => papi(`/organizations?page=${page}&pageSize=20${search ? `&q=${encodeURIComponent(search)}` : ''}${status ? `&status=${status}` : ''}`) });
  const d = q.data as any;
  return <Card><CardHeader title="Tổ chức khách hàng" sub="Chỉ thấy thông tin chung và số lượng, không xem được dữ liệu kế toán của khách." actions={<Button size="sm" onClick={() => setCreate(true)}>Tạo tổ chức</Button>} />
    <form className="flex flex-wrap gap-2 px-4 py-3" onSubmit={(e) => { e.preventDefault(); setPage(1); setSearch(text.trim()); }}>
      <Input aria-label="Tìm tổ chức" placeholder="Tìm theo tên…" className="max-w-xs" value={text} onChange={(e) => setText(e.target.value)} />
      <Select aria-label="Lọc trạng thái" className="w-44" value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }}><option value="">Mọi trạng thái</option><option value="ACTIVE">Đang hoạt động</option><option value="SUSPENDED">Tạm ngưng</option></Select>
      <Button type="submit" variant="secondary">Tìm</Button>
    </form>
    {q.isError ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : !d ? <Spinner /> : !d.items.length ? <Empty title="Không có tổ chức nào" /> : <>
      <TableWrap label="Danh sách tổ chức"><thead><tr><Th>Tổ chức</Th><Th>Trạng thái</Th><Th>Người dùng</Th><Th>Doanh nghiệp</Th><Th>Ngày tạo</Th><Th><span className="sr-only">Thao tác</span></Th></tr></thead>
        <tbody>{d.items.map((o: any) => <tr key={o.id}><Td className="font-medium">{o.name}</Td><Td><Tag tone={o.status === 'ACTIVE' ? 'success' : 'danger'}>{o.status === 'ACTIVE' ? 'Hoạt động' : 'Tạm ngưng'}</Tag></Td><Td>{o.activeUsers}</Td><Td>{o.companies}</Td><Td>{fmtDate(o.createdAt)}</Td>
          <Td><Button size="sm" variant="secondary" onClick={() => setOpen(o.id)} aria-label={`Quản lý ${o.name}`}>Quản lý</Button></Td></tr>)}</tbody></TableWrap>
      <Pagination page={d.page} pageSize={d.pageSize} total={d.total} onPage={setPage} />
    </>}
    {create && <CreateOrg onClose={() => setCreate(false)} onDone={() => qc.invalidateQueries({ queryKey: ['platform'] })} />}
    {open && <OrgDetail id={open} onClose={() => setOpen(null)} />}
  </Card>;
}

function CreateOrg({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(''); const [ownerFullName, setOwner] = useState(''); const [ownerEmail, setEmail] = useState('');
  const m = useMutation({ mutationFn: () => papi('/organizations', { body: { name, ownerFullName, ownerEmail } }), onSuccess: () => { toast.success('Đã tạo tổ chức. Email mời đặt mật khẩu đã được đưa vào hàng gửi.'); onDone(); onClose(); }, onError: (e: any) => toast.error(e.message) });
  return <Modal open onClose={onClose} title="Tạo tổ chức mới"><form className="space-y-3" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
    <Field label="Tên tổ chức" required>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} required minLength={2} />}</Field>
    <Field label="Họ tên chủ tổ chức" required>{(id) => <Input id={id} value={ownerFullName} onChange={(e) => setOwner(e.target.value)} required minLength={2} />}</Field>
    <Field label="Email chủ tổ chức" required hint="Cần cấu hình email (SMTP) trên máy chủ để người này nhận được lời mời.">{(id) => <Input id={id} type="email" value={ownerEmail} onChange={(e) => setEmail(e.target.value)} required />}</Field>
    <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Hủy</Button><Button type="submit" loading={m.isPending}>Tạo & gửi lời mời</Button></div>
  </form></Modal>;
}

/** Một cửa sổ cho mọi việc với một tổ chức. Hộp xác nhận con mở thay cho cửa sổ này để bàn phím không bị lẫn. */
function OrgDetail({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['platform', 'org', id], queryFn: () => papi(`/organizations/${id}/subscription`) });
  const plans = useQuery({ queryKey: ['platform', 'plans'], queryFn: () => papi<any[]>('/plans') });
  const [sub, setSub] = useState<{ planKey: string; status: string; billingCycle: string; periodEnd: string }>({ planKey: '', status: 'ACTIVE', billingCycle: 'MONTHLY', periodEnd: '' });
  const [inv, setInv] = useState<{ planKey: string; billingCycle: string; amount: string }>({ planKey: '', billingCycle: 'MONTHLY', amount: '' });
  const [dialog, setDialog] = useState<null | { kind: 'pay'; invoice: any } | { kind: 'void'; invoice: any } | { kind: 'suspend' } | { kind: 'activate' } | { kind: 'purge' }>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['platform'] });
  const done = (msg: string) => () => { toast.success(msg); setDialog(null); refresh(); };
  const fail = (e: any) => toast.error(e.message);
  const assign = useMutation({ mutationFn: () => papi(`/organizations/${id}/subscription`, { method: 'PUT', body: { planKey: sub.planKey, status: sub.status, billingCycle: sub.billingCycle, ...(sub.periodEnd && sub.status === 'ACTIVE' ? { periodEnd: sub.periodEnd } : {}), ...(sub.periodEnd && sub.status === 'TRIALING' ? { trialEndsAt: sub.periodEnd } : {}) } }), onSuccess: done('Đã gán gói.'), onError: fail });
  const invoice = useMutation({ mutationFn: () => papi(`/organizations/${id}/invoices`, { body: { planKey: inv.planKey, billingCycle: inv.billingCycle, ...(inv.amount !== '' ? { amount: Number(inv.amount) } : {}) } }), onSuccess: done('Đã lập hóa đơn.'), onError: fail });
  const activate = useMutation({ mutationFn: () => papi(`/organizations/${id}/activate`, { method: 'POST' }), onSuccess: done('Đã mở lại tổ chức.'), onError: fail });
  const d = q.data as any; const o = d?.organization; const s = d?.subscription;
  const planOptions = <><option value="">– Chọn gói –</option>{(plans.data ?? []).filter((p) => p.isActive).map((p) => <option key={p.key} value={p.key}>{p.name}</option>)}</>;
  const back = () => setDialog(null);

  if (o && dialog?.kind === 'pay') return <PayDialog orgId={id} invoice={dialog.invoice} onClose={back} onDone={done('Đã ghi nhận thanh toán, thuê bao được gia hạn.')} />;
  if (o && dialog?.kind === 'void') return <ReasonDialog title={`Hủy hóa đơn ${dialog.invoice.number}`} label="Lý do hủy" min={0} submit="Hủy hóa đơn" run={(reason) => papi(`/organizations/${id}/invoices/${dialog.invoice.id}/void`, { body: { reason } })} onClose={back} onDone={done('Đã hủy hóa đơn.')} />;
  if (o && dialog?.kind === 'suspend') return <ReasonDialog title={`Tạm ngưng ${o.name}`} label="Lý do tạm ngưng" min={5} submit="Tạm ngưng" note="Mọi người dùng của tổ chức sẽ không đăng nhập được cho tới khi mở lại. Dữ liệu vẫn giữ nguyên." run={(reason) => papi(`/organizations/${id}/suspend`, { body: { reason } })} onClose={back} onDone={done('Đã tạm ngưng.')} />;
  if (o && dialog?.kind === 'purge') return <PurgeDialog orgId={id} onClose={back} onDone={() => { refresh(); onClose(); }} />;

  return <><Modal open wide onClose={onClose} title={o ? o.name : 'Tổ chức'}>
    {q.isError ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : !d ? <Spinner /> : <div className="space-y-5 text-sm">
      <section className="space-y-2">
        <p className="flex flex-wrap items-center gap-2"><Tag tone={o.status === 'ACTIVE' ? 'success' : 'danger'}>{o.status === 'ACTIVE' ? 'Hoạt động' : 'Tạm ngưng'}</Tag><span className="text-muted-foreground">Tạo ngày {fmtDate(o.createdAt)} · Điều khoản: {o.termsVersion ? `đã đồng ý bản ${o.termsVersion}` : 'chưa ghi nhận'}</span></p>
        {o.suspendedReason && <p className="text-muted-foreground">Tạm ngưng từ {fmtDateTime(o.suspendedAt)}: {o.suspendedReason}</p>}
        <div>{o.status === 'ACTIVE' ? <Button size="sm" variant="danger" onClick={() => setDialog({ kind: 'suspend' })}>Tạm ngưng</Button> : <Button size="sm" onClick={() => setDialog({ kind: 'activate' })}>Mở lại</Button>}</div>
      </section>
      <section className="space-y-2 border-t pt-4"><h3 className="font-semibold">Gói đang dùng</h3>
        <p>{s ? <>{s.planName} · {SUB[s.effectiveState] ?? s.effectiveState}{s.currentPeriodEnd ? ` · đến ${fmtDate(s.currentPeriodEnd)}` : s.trialEndsAt ? ` · thử đến ${fmtDate(s.trialEndsAt)}` : ''}</> : 'Chưa gán gói (không giới hạn).'}</p>
        <p className="text-muted-foreground">Đang dùng: {d.usage.users.used} người dùng, {d.usage.companies.used} doanh nghiệp, {d.usage.storageMb.used} MB, {d.usage.aiJobs.used} lượt AI tháng này.</p>
        <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); assign.mutate(); }}>
          <Field label="Gói" required>{(f) => <Select id={f} required value={sub.planKey} onChange={(e) => setSub({ ...sub, planKey: e.target.value })}>{planOptions}</Select>}</Field>
          <Field label="Trạng thái">{(f) => <Select id={f} value={sub.status} onChange={(e) => setSub({ ...sub, status: e.target.value })}><option value="ACTIVE">Đang hoạt động</option><option value="TRIALING">Dùng thử</option><option value="CANCELLED">Đã hủy</option><option value="EXPIRED">Hết hạn</option></Select>}</Field>
          <Field label="Chu kỳ">{(f) => <Select id={f} value={sub.billingCycle} onChange={(e) => setSub({ ...sub, billingCycle: e.target.value })}><option value="MONTHLY">Theo tháng</option><option value="YEARLY">Theo năm</option></Select>}</Field>
          <Field label="Hết hạn ngày" hint="Để trống = tự tính">{(f) => <Input id={f} type="date" value={sub.periodEnd} onChange={(e) => setSub({ ...sub, periodEnd: e.target.value })} />}</Field>
          <div className="sm:col-span-2"><Button type="submit" size="sm" variant="secondary" loading={assign.isPending}>Gán gói (không lập hóa đơn)</Button></div>
        </form>
      </section>
      <section className="space-y-2 border-t pt-4"><h3 className="font-semibold">Hóa đơn</h3>
        {!d.invoices.length ? <p className="text-muted-foreground">Chưa có hóa đơn.</p> : <ul className="divide-y rounded-md border">{d.invoices.map((i: any) => <li key={i.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
          <span className="font-medium">{i.number}</span><Tag tone={INV[i.status]?.[1] ?? 'neutral'}>{INV[i.status]?.[0] ?? i.status}</Tag><span className="tabular-nums">{vnd(i.amount)}</span><span className="text-xs text-muted-foreground">{fmtDate(i.periodStart)} – {fmtDate(i.periodEnd)}{i.status === 'OPEN' ? ` · hạn trả ${fmtDate(i.dueDate)}` : ''}</span>
          {i.status === 'OPEN' && <span className="ml-auto flex gap-2"><Button size="sm" onClick={() => setDialog({ kind: 'pay', invoice: i })} aria-label={`Ghi nhận đã thu ${i.number}`}>Đã nhận tiền</Button><Button size="sm" variant="ghost" onClick={() => setDialog({ kind: 'void', invoice: i })} aria-label={`Hủy hóa đơn ${i.number}`}>Hủy</Button></span>}
        </li>)}</ul>}
        <form className="grid gap-2 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); invoice.mutate(); }}>
          <Field label="Lập hóa đơn cho gói" required>{(f) => <Select id={f} required value={inv.planKey} onChange={(e) => setInv({ ...inv, planKey: e.target.value })}>{planOptions}</Select>}</Field>
          <Field label="Kỳ thanh toán">{(f) => <Select id={f} value={inv.billingCycle} onChange={(e) => setInv({ ...inv, billingCycle: e.target.value })}><option value="MONTHLY">1 tháng</option><option value="YEARLY">1 năm</option></Select>}</Field>
          <Field label="Số tiền (đ)" hint="Để trống = theo giá gói">{(f) => <Input id={f} type="number" min={0} value={inv.amount} onChange={(e) => setInv({ ...inv, amount: e.target.value })} />}</Field>
          <div className="sm:col-span-3"><Button type="submit" size="sm" loading={invoice.isPending}>Lập hóa đơn</Button></div>
        </form>
      </section>
      <section className="space-y-2 border-t pt-4"><h3 className="font-semibold text-danger">Xóa vĩnh viễn</h3>
        <p className="text-muted-foreground">Chỉ dùng khi khách yêu cầu xóa hoặc đã hết thời hạn lưu giữ. Không khôi phục được.</p>
        <Button size="sm" variant="secondary" onClick={() => setDialog({ kind: 'purge' })}>Kiểm tra điều kiện xóa…</Button>
      </section>
    </div>}
  </Modal>
    <Confirm open={dialog?.kind === 'activate'} title="Mở lại tổ chức" message="Người dùng của tổ chức sẽ đăng nhập lại được." confirmLabel="Mở lại" loading={activate.isPending} onConfirm={() => activate.mutate()} onClose={back} />
  </>;
}

function ReasonDialog({ title, label, min, submit, note, run, onClose, onDone }: { title: string; label: string; min: number; submit: string; note?: string; run: (reason: string) => Promise<unknown>; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const m = useMutation({ mutationFn: () => run(reason), onSuccess: onDone, onError: (e: any) => toast.error(e.message) });
  return <Modal open onClose={onClose} title={title}><form className="space-y-3 text-sm" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
    {note && <p>{note}</p>}
    <Field label={label} required={min > 0}>{(f) => <Input id={f} value={reason} onChange={(e) => setReason(e.target.value)} required={min > 0} minLength={min || undefined} maxLength={500} />}</Field>
    <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Quay lại</Button><Button type="submit" variant="danger" loading={m.isPending}>{submit}</Button></div>
  </form></Modal>;
}

function PayDialog({ orgId, invoice, onClose, onDone }: { orgId: string; invoice: any; onClose: () => void; onDone: () => void }) {
  const [method, setMethod] = useState('BANK_TRANSFER'); const [reference, setRef] = useState('');
  const m = useMutation({ mutationFn: () => papi(`/organizations/${orgId}/invoices/${invoice.id}/pay`, { body: { method, ...(reference ? { reference } : {}) } }), onSuccess: onDone, onError: (e: any) => toast.error(e.message) });
  return <Modal open onClose={onClose} title={`Đã nhận tiền – ${invoice.number}`}><form className="space-y-3 text-sm" onSubmit={(e: FormEvent) => { e.preventDefault(); m.mutate(); }}>
    <p>Số tiền: <b>{vnd(invoice.amount)}</b>. Chỉ xác nhận sau khi đã thấy tiền trong tài khoản.</p>
    <Field label="Hình thức">{(f) => <Select id={f} value={method} onChange={(e) => setMethod(e.target.value)}><option value="BANK_TRANSFER">Chuyển khoản</option><option value="CASH">Tiền mặt</option><option value="OTHER">Khác</option></Select>}</Field>
    <Field label="Mã giao dịch ngân hàng">{(f) => <Input id={f} value={reference} onChange={(e) => setRef(e.target.value)} maxLength={200} />}</Field>
    <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Quay lại</Button><Button type="submit" loading={m.isPending}>Xác nhận đã thu</Button></div>
  </form></Modal>;
}

function PurgeDialog({ orgId, onClose, onDone }: { orgId: string; onClose: () => void; onDone: () => void }) {
  const q = useQuery({ queryKey: ['platform', 'purge', orgId], queryFn: () => papi(`/organizations/${orgId}/purge-preview`), gcTime: 0 });
  const [confirmName, setName] = useState(''); const [reason, setReason] = useState(''); const [password, setPassword] = useState(''); const [otp, setOtp] = useState('');
  const m = useMutation({ mutationFn: () => papi(`/organizations/${orgId}/purge`, { body: { confirmName, reason, password, ...(otp ? { otp: otp.trim() } : {}) } }), onSuccess: (r: any) => { toast.success(r.filesFailed ? `Đã xóa dữ liệu; còn ${r.filesFailed} tệp chưa xóa được – xem nhật ký.` : 'Đã xóa vĩnh viễn tổ chức.'); onDone(); }, onError: (e: any) => toast.error(e.message) });
  const p = q.data as any;
  return <Modal open onClose={onClose} title="Xóa vĩnh viễn tổ chức">
    {q.isError ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : !p ? <Spinner /> : <div className="space-y-3 text-sm">
      <p>Sẽ xóa <b>{p.name}</b>: {p.counts.users} tài khoản, {p.counts.companies} doanh nghiệp, {p.counts.tasks} công việc, {p.counts.documents} tài liệu cùng toàn bộ tệp. Hóa đơn được chép lại vào nhật ký quản trị.</p>
      {!p.canPurge ? <><ul role="alert" className="list-disc space-y-1 rounded-md border border-warn/40 bg-warn/10 p-3 pl-7">{p.blockers.map((b: string) => <li key={b}>{b}</li>)}</ul>{p.eligibleAt && <p className="text-muted-foreground">Sớm nhất: {fmtDateTime(p.eligibleAt)}.</p>}<div className="flex justify-end"><Button variant="secondary" onClick={onClose}>Đóng</Button></div></>
        : <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
          <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 p-3 text-danger">Không thể hoàn tác. Hãy chắc rằng khách đã nhận bản xuất dữ liệu nếu họ cần.</p>
          <Field label={`Gõ lại tên tổ chức: ${p.name}`} required>{(f) => <Input id={f} value={confirmName} onChange={(e) => setName(e.target.value)} required autoComplete="off" />}</Field>
          <Field label="Lý do (ví dụ số phiếu yêu cầu của khách)" required>{(f) => <Input id={f} value={reason} onChange={(e) => setReason(e.target.value)} required minLength={10} maxLength={500} />}</Field>
          <Field label="Mật khẩu quản trị của bạn" required>{(f) => <Input id={f} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />}</Field>
          <Field label="Mã 2 bước (nếu đã bật)" hint="Dùng mã mới, không dùng lại mã vừa đăng nhập.">{(f) => <Input id={f} inputMode="numeric" value={otp} onChange={(e) => setOtp(e.target.value)} />}</Field>
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Không xóa</Button><Button type="submit" variant="danger" loading={m.isPending} disabled={confirmName.trim() !== p.name}>Xóa vĩnh viễn</Button></div>
        </form>}
    </div>}
  </Modal>;
}
