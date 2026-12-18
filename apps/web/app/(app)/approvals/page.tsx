'use client';
import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CheckCheck, CornerUpLeft, Plus, Undo2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { BulkBar, Button, Card, Confirm, Empty, ErrorBox, Field, Input, Modal, PageHeader, Pagination, Select, Spinner, Stat, TableWrap, Tabs, Tag, Td, Textarea, Th } from '@/components/ui';
import { useDebounced } from '@/lib/hooks';
import { fmtDate, fmtDateTime, qs } from '@/lib/utils';

const SCOPE_LABEL: Record<string, string> = { REVIEW: 'Kiểm tra', APPROVE: 'Phê duyệt', BOTH: 'Kiểm tra + phê duyệt' };
const STATE: Record<string, { label: string; tone: 'success' | 'info' | 'neutral' | 'danger' }> = { ACTIVE: { label: 'Đang hiệu lực', tone: 'success' }, UPCOMING: { label: 'Sắp tới', tone: 'info' }, ENDED: { label: 'Đã hết hạn', tone: 'neutral' }, REVOKED: { label: 'Đã thu hồi', tone: 'danger' } };
const waitText = (h: number) => (h < 1 ? 'vừa nộp' : h < 48 ? `${h} giờ` : `${Math.floor(h / 24)} ngày`);

function Inner() {
  const { can } = useAuth(); const qc = useQueryClient(); const manager = can('task:override_status') || can('task:assign');
  const [tab, setTab] = useState('mine'); const [kind, setKind] = useState('all'); const [q, setQ] = useState(''); const dq = useDebounced(q); const [page, setPage] = useState(1);
  const [sel, setSel] = useState<Set<string>>(new Set()); const [dec, setDec] = useState<'approve' | 'reject' | null>(null);
  const inboxTab = tab === 'mine' || tab === 'all';
  const list = useQuery({ queryKey: ['approvals', tab, kind, dq, page], enabled: inboxTab, queryFn: () => api<any>(`/approvals${qs({ scope: tab, kind, q: dq, page, pageSize: 25 })}`), placeholderData: (p) => p });
  useEffect(() => { setSel(new Set()); setPage(1); }, [tab, kind, dq]);
  const items: any[] = list.data?.items ?? [];
  const done = () => { setSel(new Set()); qc.invalidateQueries({ queryKey: ['approvals'] }); qc.invalidateQueries({ queryKey: ['tasks'] }); };
  const counts = list.data?.counts;
  return <div>
    <PageHeader title="Phê duyệt" sub="Công việc đang chờ bạn kiểm tra / phê duyệt (kể cả việc được ủy quyền). Duyệt hoặc trả lại nhiều việc cùng lúc; mọi quy tắc của workflow vẫn áp dụng cho từng việc." />
    {counts && <div className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-4"><Stat label="Chờ tôi xử lý" value={counts.mine} tone={counts.mine ? 'warn' : undefined} onClick={() => setTab('mine')} />{counts.all != null && <Stat label="Toàn bộ đang chờ duyệt" value={counts.all} onClick={() => setTab('all')} />}</div>}
    <Tabs value={tab} onChange={setTab} tabs={[{ key: 'mine', label: 'Chờ tôi xử lý' }, ...(manager ? [{ key: 'all', label: 'Tất cả đang chờ' }] : []), { key: 'deleg', label: 'Ủy quyền' }]} />
    {inboxTab && <>
      <Card className="mt-3 p-3"><div className="flex flex-wrap items-center gap-2"><Input className="w-full sm:w-72" placeholder="Tìm mã việc, tiêu đề, doanh nghiệp…" aria-label="Tìm việc chờ duyệt" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select aria-label="Loại chờ" className="w-auto" value={kind} onChange={(e) => setKind(e.target.value)}><option value="all">Chờ kiểm tra + chờ phê duyệt</option><option value="review">Chỉ chờ kiểm tra</option><option value="approve">Chỉ chờ phê duyệt</option></Select></div></Card>
      <Card className="mt-3">{list.isLoading ? <Spinner /> : list.error ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : !items.length ? <Empty title={tab === 'mine' ? 'Không có việc nào đang chờ bạn' : 'Không có việc nào đang chờ duyệt'} hint="Khi nhân viên nộp việc để kiểm tra / phê duyệt, việc sẽ hiện ở đây." /> : <>
        <TableWrap><thead><tr><Th className="w-8"><input type="checkbox" aria-label="Chọn tất cả việc trên trang" checked={items.length > 0 && sel.size === items.length} onChange={() => setSel(sel.size === items.length ? new Set() : new Set(items.map((x) => x.id)))} /></Th><Th>Công việc</Th><Th>Doanh nghiệp</Th><Th>Đang chờ</Th><Th>Người xử lý</Th><Th>Chờ đã</Th><Th>Hạn</Th><Th>Lưu ý</Th></tr></thead>
          <tbody>{items.map((r) => <tr key={r.id} className="border-t hover:bg-muted/40"><Td><input type="checkbox" aria-label={`Chọn ${r.code}`} checked={sel.has(r.id)} onChange={() => { const n = new Set(sel); n.has(r.id) ? n.delete(r.id) : n.add(r.id); setSel(n); }} /></Td>
            <Td><Link href={`/tasks/${r.id}`} className="font-medium text-primary hover:underline">{r.code}</Link><p className="max-w-xs truncate text-xs text-muted-foreground" title={r.title}>{r.title}</p></Td>
            <Td className="max-w-[12rem] truncate" title={r.company?.name}>{r.company?.name}<p className="text-xs text-muted-foreground">{r.period}</p></Td>
            <Td><Tag tone="info">{r.statusLabel}</Tag></Td>
            <Td>{r.responsible ?? '—'}{r.via === 'DELEGATED' && <p><Tag tone="neutral">Thay mặt (ủy quyền)</Tag></p>}{r.via === 'MANAGER' && <p className="text-xs text-muted-foreground">Bạn xem với tư cách quản lý</p>}</Td>
            <Td className="whitespace-nowrap">{waitText(r.waitingHours)}{r.slaBreached && <p><Tag tone="danger">Quá hạn xử lý ({r.slaHours} giờ)</Tag></p>}</Td>
            <Td className="whitespace-nowrap">{fmtDate(r.deadline)}</Td>
            <Td className="text-xs">{r.responsibleInactive && <p><Tag tone="danger">Người xử lý đã bị khóa</Tag></p>}{r.missingDocs.length > 0 && <p><Tag tone="warn">Thiếu hồ sơ</Tag> <span title={r.missingDocs.join(', ')} className="text-muted-foreground">{r.missingDocs.length} loại</span></p>}</Td></tr>)}</tbody></TableWrap>
        <Pagination page={page} pageSize={25} total={list.data.total} onPage={setPage} /></>}</Card>
      <BulkBar count={sel.size} onClear={() => setSel(new Set())}><Button size="sm" onClick={() => setDec('approve')}><CheckCheck className="h-4 w-4" />Duyệt</Button><Button size="sm" variant="secondary" onClick={() => setDec('reject')}><CornerUpLeft className="h-4 w-4" />Trả lại để sửa</Button></BulkBar>
      <DecisionModal decision={dec} ids={[...sel]} onClose={() => setDec(null)} onDone={done} />
    </>}
    {tab === 'deleg' && <Delegations />}
  </div>;
}

function DecisionModal({ decision, ids, onClose, onDone }: { decision: 'approve' | 'reject' | null; ids: string[]; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState(''); const [res, setRes] = useState<any>(null);
  useEffect(() => { setNote(''); setRes(null); }, [decision]);
  const run = useMutation({ mutationFn: () => api<any>('/approvals/bulk', { body: { ids, decision, note: note.trim() || undefined } }), onSuccess: (r) => { setRes(r); onDone(); if (!r.failedCount) { toast.success(`Đã ${decision === 'approve' ? 'duyệt' : 'trả lại'} ${r.ok} việc.`); onClose(); } }, onError: (e: any) => toast.error(e.message) });
  const reject = decision === 'reject';
  return <Modal open={!!decision} onClose={onClose} title={`${reject ? 'Trả lại để sửa' : 'Duyệt'} ${ids.length} việc`} footer={<><Button variant="secondary" onClick={onClose}>{res ? 'Đóng' : 'Hủy'}</Button>{!res && <Button loading={run.isPending} disabled={reject && !note.trim()} onClick={() => run.mutate()}>{reject ? 'Trả lại' : 'Duyệt'}</Button>}</>}>
    <div className="space-y-3 text-sm">
      {!reject && <p>Mỗi việc chuyển sang bước kế tiếp hợp lệ của workflow (chờ phê duyệt hoặc hoàn thành). Việc thiếu hồ sơ bắt buộc, bị khóa sổ hoặc bạn không có thẩm quyền sẽ bị bỏ qua và liệt kê bên dưới.</p>}
      {reject && <p>Việc được chuyển về <b>Cần sửa</b>; người thực hiện nhận thông báo kèm lý do bên dưới.</p>}
      {!res && <Field label={reject ? 'Lý do trả lại' : 'Ghi chú (tùy chọn)'} required={reject}>{(i) => <Textarea id={i} rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />}</Field>}
      {res && <div className="rounded-md border p-3" role="status"><p>Thành công: <b>{res.ok}</b> · Lỗi: <b className={res.failedCount ? 'text-danger' : ''}>{res.failedCount}</b></p>{res.failed.length > 0 && <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto text-xs" tabIndex={0} aria-label="Danh sách việc bị từ chối">{res.failed.map((f: any) => <li key={f.id}><b>{f.code ?? f.id.slice(0, 8)}</b>: {f.reason}</li>)}</ul>}</div>}
    </div>
  </Modal>;
}

function Delegations() {
  const { can } = useAuth(); const qc = useQueryClient(); const [form, setForm] = useState<any>(null); const [rev, setRev] = useState<any>(null); const [all, setAll] = useState(false);
  const list = useQuery({ queryKey: ['delegations', all], queryFn: () => api<any[]>(`/approvals/delegations?scope=${all ? 'all' : 'mine'}`) });
  const inv = () => qc.invalidateQueries({ queryKey: ['delegations'] });
  const revoke = useMutation({ mutationFn: (id: string) => api(`/approvals/delegations/${id}`, { method: 'DELETE' }), onSuccess: () => { toast.success('Đã thu hồi ủy quyền.'); setRev(null); inv(); qc.invalidateQueries({ queryKey: ['approvals'] }); }, onError: (e: any) => { toast.error(e.message); setRev(null); } });
  return <div className="mt-3 space-y-3">
    <Card className="flex flex-wrap items-center gap-2 p-3"><p className="min-w-0 flex-1 text-sm text-muted-foreground">Khi vắng mặt, ủy quyền cho đồng nghiệp có quyền tương ứng kiểm tra / phê duyệt thay bạn trong tối đa 90 ngày. Người được ủy quyền chỉ thấy và xử lý các việc đang giao cho bạn, mọi thao tác được ghi nhật ký; bạn có thể thu hồi bất cứ lúc nào.</p>
      {can('workflow:manage') && <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />Xem của mọi người</label>}
      <Button onClick={() => setForm({ toUserId: '', scope: 'REVIEW', startDate: new Date().toISOString().slice(0, 10), endDate: '', reason: '' })}><Plus className="h-4 w-4" />Thêm ủy quyền</Button></Card>
    <Card>{list.isLoading ? <Spinner /> : list.error ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : !list.data!.length ? <Empty title="Chưa có ủy quyền nào" hint="Bấm “Thêm ủy quyền” trước khi nghỉ phép." /> :
      <TableWrap><thead><tr><Th>Người ủy quyền</Th><Th>Người được ủy quyền</Th><Th>Phạm vi</Th><Th>Từ</Th><Th>Đến</Th><Th>Trạng thái</Th><Th>Lý do</Th><Th>{' '}</Th></tr></thead>
        <tbody>{list.data!.map((d) => <tr key={d.id} className="border-t"><Td>{d.fromUser.fullName}</Td><Td>{d.toUser.fullName}</Td><Td>{SCOPE_LABEL[d.scope]}</Td><Td>{fmtDate(d.startDate)}</Td><Td>{fmtDate(d.endDate)}</Td><Td><Tag tone={STATE[d.state].tone}>{STATE[d.state].label}</Tag></Td><Td className="max-w-[14rem] truncate" title={d.reason ?? ''}>{d.reason ?? '—'}</Td>
          <Td>{(d.state === 'ACTIVE' || d.state === 'UPCOMING') && <Button size="sm" variant="ghost" aria-label={`Thu hồi ủy quyền ${d.fromUser.fullName} → ${d.toUser.fullName}`} onClick={() => setRev(d)}><Undo2 className="h-4 w-4" />Thu hồi</Button>}</Td></tr>)}</tbody></TableWrap>}</Card>
    <DelegationForm form={form} setForm={setForm} onDone={() => { inv(); qc.invalidateQueries({ queryKey: ['approvals'] }); }} />
    <Confirm open={!!rev} onClose={() => setRev(null)} danger title="Thu hồi ủy quyền" message={`Thu hồi ủy quyền từ ${rev?.fromUser.fullName} cho ${rev?.toUser.fullName}? Người được ủy quyền sẽ không còn xử lý được các việc này.`} confirmLabel="Thu hồi" loading={revoke.isPending} onConfirm={() => revoke.mutate(rev.id)} />
  </div>;
}

function DelegationForm({ form, setForm, onDone }: { form: any; setForm: (f: any) => void; onDone: () => void }) {
  const [err, setErr] = useState(''); const set = (k: string, v: any) => setForm({ ...form, [k]: v });
  const people = useQuery({ queryKey: ['delegates', form?.scope], enabled: !!form, queryFn: () => api<any[]>(`/approvals/delegates?scope=${form.scope}`) });
  const save = useMutation({ mutationFn: () => api('/approvals/delegations', { body: { toUserId: form.toUserId, scope: form.scope, startDate: form.startDate, endDate: form.endDate, reason: form.reason.trim() || undefined } }), onSuccess: () => { toast.success('Đã tạo ủy quyền.'); setForm(null); onDone(); }, onError: (e: any) => setErr(e.message) });
  useEffect(() => setErr(''), [form?.scope]);
  return <Modal open={!!form} onClose={() => setForm(null)} title="Thêm ủy quyền kiểm tra / phê duyệt" footer={<><Button variant="secondary" onClick={() => setForm(null)}>Hủy</Button><Button loading={save.isPending} disabled={!form?.toUserId || !form?.endDate} onClick={() => { setErr(''); save.mutate(); }}>Tạo ủy quyền</Button></>}>{form && <div className="space-y-3">
    <Field label="Phạm vi" required>{(i) => <Select id={i} value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value, toUserId: '' })}><option value="REVIEW">Chỉ kiểm tra</option><option value="APPROVE">Chỉ phê duyệt</option><option value="BOTH">Kiểm tra + phê duyệt</option></Select>}</Field>
    <Field label="Người được ủy quyền" required hint="Chỉ liệt kê người đang hoạt động và có đủ quyền theo phạm vi.">{(i) => <Select id={i} value={form.toUserId} onChange={(e) => set('toUserId', e.target.value)}><option value="">— Chọn người —</option>{(people.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.fullName} ({p.role})</option>)}</Select>}</Field>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><Field label="Từ ngày" required>{(i) => <Input id={i} type="date" value={form.startDate} onChange={(e) => set('startDate', e.target.value)} />}</Field><Field label="Đến ngày" required hint="Tối đa 90 ngày.">{(i) => <Input id={i} type="date" value={form.endDate} min={form.startDate} onChange={(e) => set('endDate', e.target.value)} />}</Field></div>
    <Field label="Lý do (tùy chọn)">{(i) => <Input id={i} value={form.reason} maxLength={500} onChange={(e) => set('reason', e.target.value)} placeholder="Ví dụ: nghỉ phép" />}</Field>
    {err && <p role="alert" className="text-sm text-danger">{err}</p>}</div>}</Modal>;
}
export default function ApprovalsPage() { return <Suspense fallback={<Spinner />}><Inner /></Suspense>; }
