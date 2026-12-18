'use client';
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { RotateCcw, Square, Eye, FileText } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { fmtDateTime } from '@/lib/utils';
import { Badge, Button, Card, CardHeader, Empty, ErrorBox, Field, Input, Modal, PageHeader, Pagination, Select, Spinner, TableWrap, Tag, Td, Textarea, Th } from '@/components/ui';

const KIND: Record<string, string> = { OCR: 'Lấy chữ (OCR)', INVOICE_EXTRACT: 'Trích xuất hóa đơn' };
const STATUS: Record<string, { label: string; tone: 'neutral' | 'info' | 'success' | 'warn' | 'danger' }> = {
  QUEUED: { label: 'Chờ xử lý', tone: 'neutral' }, RUNNING: { label: 'Đang chạy', tone: 'info' }, DONE: { label: 'Hoàn tất', tone: 'success' },
  FAILED: { label: 'Lỗi', tone: 'danger' }, CANCELLED: { label: 'Đã dừng', tone: 'warn' },
};
const REVIEW: Record<string, { label: string; tone: 'neutral' | 'info' | 'success' | 'warn' | 'danger' }> = {
  PENDING: { label: 'Chờ xác nhận', tone: 'warn' }, APPROVED: { label: 'Đã duyệt', tone: 'success' }, EDITED: { label: 'Đã sửa & duyệt', tone: 'success' }, REJECTED: { label: 'Đã từ chối', tone: 'danger' },
};
const pct = (n?: number | null) => (n == null ? '—' : `${Math.round(n * 100)}%`);
const money = (n?: number | null) => (n == null ? '—' : n.toLocaleString('vi-VN'));

export default function AiPage() {
  const { can } = useAuth(); const qc = useQueryClient();
  const [page, setPage] = useState(1); const [status, setStatus] = useState(''); const [kind, setKind] = useState(''); const [review, setReview] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const usage = useQuery({ queryKey: ['ai-usage'], queryFn: () => api('/ai/usage') });
  const providers = useQuery({ queryKey: ['ai-providers'], queryFn: () => api('/ai/providers') });
  const qs = new URLSearchParams({ page: String(page), pageSize: '20', ...(status && { status }), ...(kind && { kind }), ...(review && { reviewStatus: review }) }).toString();
  const list = useQuery({ queryKey: ['ai-jobs', qs], queryFn: () => api(`/ai/jobs?${qs}`), refetchInterval: (q) => ((q.state.data as any)?.items ?? []).some((j: any) => j.status === 'QUEUED' || j.status === 'RUNNING') ? 4000 : false });
  const inv = () => { qc.invalidateQueries({ queryKey: ['ai-jobs'] }); qc.invalidateQueries({ queryKey: ['ai-usage'] }); };
  const retry = useMutation({ mutationFn: (id: string) => api(`/ai/jobs/${id}/retry`, { method: 'POST' }), onSuccess: () => { toast.success('Đã tạo lượt chạy mới.'); inv(); }, onError: (e: any) => toast.error(e.message) });
  const cancel = useMutation({ mutationFn: (id: string) => api(`/ai/jobs/${id}/cancel`, { method: 'POST' }), onSuccess: () => { toast.success('Đã dừng lượt chạy.'); inv(); }, onError: (e: any) => toast.error(e.message) });
  const items: any[] = list.data?.items ?? [];

  return <div>
    <PageHeader title="Trích xuất AI / OCR" sub="Đọc hóa đơn XML, lấy chữ từ PDF/ảnh bằng dịch vụ nội bộ. Mọi kết quả đều phải được người có quyền xác nhận — hệ thống không tự ghi sổ." />
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <UsageCard usage={usage} can={can('settings:manage')} onSaved={inv} />
      <Card className="lg:col-span-2"><CardHeader title="Nhà cung cấp xử lý" sub="Chỉ nhà cung cấp nội bộ đang hoạt động. Dịch vụ bên ngoài chưa được kết nối nên bị khóa." />
        <div className="space-y-2 p-4 text-sm">
          {providers.isLoading ? <Spinner rows={2} /> : providers.error ? <ErrorBox error={providers.error} /> : <>
            {providers.data.local.map((p: any) => <div key={p.key} className="flex flex-wrap items-start gap-2"><Tag tone="success">Hoạt động</Tag><div className="min-w-0 flex-1"><p className="font-medium">{p.title}</p><p className="text-xs text-muted-foreground">{p.note} Loại tệp: {p.exts.join(' ')}</p></div></div>)}
            {providers.data.external.map((p: any) => <div key={p.key} className="flex flex-wrap items-start gap-2"><Tag tone="danger">BLOCKED</Tag><div className="min-w-0 flex-1"><p className="font-medium">{p.title}</p><p className="text-xs text-muted-foreground">{p.reason}</p></div></div>)}
          </>}
        </div></Card>
    </div>

    <Card className="mt-4"><CardHeader title="Lượt chạy" sub="Để chạy mới: mở Tài liệu → chọn tài liệu → “Trích xuất AI/OCR”." actions={<div className="flex flex-wrap gap-2">
      <Select aria-label="Lọc trạng thái" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">Mọi trạng thái</option>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select>
      <Select aria-label="Lọc loại" value={kind} onChange={(e) => { setKind(e.target.value); setPage(1); }}><option value="">Mọi loại</option>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      <Select aria-label="Lọc xác nhận" value={review} onChange={(e) => { setReview(e.target.value); setPage(1); }}><option value="">Mọi mức xác nhận</option>{Object.entries(REVIEW).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select>
    </div>} />
      {list.isLoading ? <Spinner /> : list.error ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : !items.length ? <Empty title="Chưa có lượt chạy nào" hint="Vào Tài liệu, chọn một hóa đơn XML, PDF hoặc ảnh rồi bấm “Trích xuất AI/OCR”." /> : <>
        <TableWrap label="Danh sách lượt chạy AI/OCR"><thead><tr><Th>Tài liệu</Th><Th>Loại</Th><Th>Trạng thái</Th><Th>Độ tin cậy</Th><Th>Xác nhận</Th><Th>Thời điểm</Th><Th className="text-right">Thao tác</Th></tr></thead><tbody>
          {items.map((j) => { const r = j.results?.[0]; const st = STATUS[j.status]; return <tr key={j.id} className="hover:bg-muted/40">
            <Td><p className="max-w-[260px] truncate font-medium" title={j.inputName}>{j.document?.name ?? j.inputName}</p><p className="text-xs text-muted-foreground">{j.document?.company?.name ?? '—'}</p></Td>
            <Td>{KIND[j.kind] ?? j.kind}{j.attempts > 1 && <span className="text-xs text-muted-foreground"> · lần {j.attempts}</span>}</Td>
            <Td><Tag tone={st?.tone ?? 'neutral'}>{st?.label ?? j.status}</Tag>{j.error && <p className="mt-0.5 max-w-[220px] truncate text-xs text-danger" title={j.error}>{j.error}</p>}</Td>
            <Td>{r ? pct(r.confidence) : '—'}</Td>
            <Td>{r ? <Tag tone={REVIEW[r.reviewStatus]?.tone ?? 'neutral'}>{REVIEW[r.reviewStatus]?.label ?? r.reviewStatus}</Tag> : '—'}</Td>
            <Td className="whitespace-nowrap">{fmtDateTime(j.createdAt)}</Td>
            <Td className="text-right whitespace-nowrap">
              <Button size="sm" variant="ghost" aria-label={`Xem lượt chạy ${j.inputName}`} title="Xem chi tiết" onClick={() => setOpen(j.id)}><Eye className="h-4 w-4" /></Button>
              {(j.status === 'QUEUED' || j.status === 'RUNNING') ? <Button size="sm" variant="ghost" aria-label={`Dừng lượt chạy ${j.inputName}`} title="Dừng" loading={cancel.isPending && cancel.variables === j.id} onClick={() => cancel.mutate(j.id)}><Square className="h-4 w-4" /></Button>
                : <Button size="sm" variant="ghost" aria-label={`Chạy lại ${j.inputName}`} title="Chạy lại" loading={retry.isPending && retry.variables === j.id} onClick={() => retry.mutate(j.id)}><RotateCcw className="h-4 w-4" /></Button>}
            </Td></tr>; })}
        </tbody></TableWrap>
        <Pagination page={page} pageSize={20} total={list.data.total} onPage={setPage} /></>}
    </Card>
    {open && <JobModal id={open} onClose={() => setOpen(null)} onChanged={inv} canReview={can('document:confirm')} />}
  </div>;
}

function UsageCard({ usage, can, onSaved }: { usage: any; can: boolean; onSaved: () => void }) {
  const u = usage.data; const [edit, setEdit] = useState(false);
  const [f, setF] = useState({ enabled: false, monthlyJobLimit: '500', maxFileMb: '25' });
  useEffect(() => { if (u) setF({ enabled: u.enabled, monthlyJobLimit: String(u.monthlyJobLimit), maxFileMb: String(u.maxFileMb) }); }, [u]);
  const save = useMutation({
    mutationFn: () => api('/settings/ai', { method: 'PUT', body: { value: { enabled: f.enabled, allowExternal: false, monthlyJobLimit: Number(f.monthlyJobLimit), maxFileMb: Number(f.maxFileMb) } } }),
    onSuccess: () => { toast.success('Đã lưu cấu hình AI/OCR.'); setEdit(false); onSaved(); }, onError: (e: any) => toast.error(e.message),
  });
  const bad = !Number.isInteger(Number(f.monthlyJobLimit)) || Number(f.monthlyJobLimit) < 0 || Number(f.monthlyJobLimit) > 100000 || !Number.isInteger(Number(f.maxFileMb)) || Number(f.maxFileMb) < 1 || Number(f.maxFileMb) > 100;
  return <Card><CardHeader title="Trạng thái & hạn mức" actions={can && !edit && u ? <Button size="sm" variant="secondary" onClick={() => setEdit(true)}>Cấu hình</Button> : undefined} />
    <div className="space-y-2 p-4 text-sm">
      {usage.isLoading ? <Spinner rows={2} /> : usage.error ? <ErrorBox error={usage.error} /> : !edit ? <>
        <p>Tính năng: {u.enabled ? <Tag tone="success">Đang bật</Tag> : <Tag tone="warn">Đang tắt</Tag>}</p>
        {!u.enabled && <p className="text-xs text-muted-foreground">Mặc định tắt. {can ? 'Bấm “Cấu hình” để bật.' : 'Nhờ quản trị viên bật.'}</p>}
        <p>Tháng này: <b>{u.usedThisMonth}</b> / {u.monthlyJobLimit} lượt (còn {u.remaining})</p>
        <p>Tệp tối đa: {u.maxFileMb} MB</p>
      </> : <div className="space-y-3">
        <label className="flex items-center gap-2"><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} className="h-4 w-4" />Bật AI/OCR cho tổ chức này</label>
        <Field label="Hạn mức lượt mỗi tháng" hint="0–100.000">{(i) => <Input id={i} type="number" min={0} max={100000} value={f.monthlyJobLimit} onChange={(e) => setF({ ...f, monthlyJobLimit: e.target.value })} />}</Field>
        <Field label="Dung lượng tệp tối đa (MB)" hint="1–100">{(i) => <Input id={i} type="number" min={1} max={100} value={f.maxFileMb} onChange={(e) => setF({ ...f, maxFileMb: e.target.value })} />}</Field>
        <div className="flex justify-end gap-2"><Button variant="secondary" onClick={() => setEdit(false)}>Hủy</Button><Button loading={save.isPending} disabled={bad} onClick={() => save.mutate()}>Lưu</Button></div>
      </div>}
    </div></Card>;
}

function JobModal({ id, onClose, onChanged, canReview }: { id: string; onClose: () => void; onChanged: () => void; canReview: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['ai-job', id], queryFn: () => api(`/ai/jobs/${id}`), refetchInterval: (s) => ['QUEUED', 'RUNNING'].includes((s.state.data as any)?.status) ? 3000 : false });
  const j = q.data; const [showText, setShowText] = useState(false);
  const txt = useQuery({ queryKey: ['ai-text', j?.document?.id, id], enabled: showText && !!j?.document?.id && j?.status === 'DONE', queryFn: () => api(`/documents/${j.document.id}/ocr-text`) });
  const done = () => { qc.invalidateQueries({ queryKey: ['ai-job', id] }); onChanged(); };
  return <Modal open onClose={onClose} wide title="Chi tiết lượt chạy AI/OCR">
    {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : j && <div className="space-y-4 text-sm">
      <div className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
        <p><span className="text-muted-foreground">Tệp:</span> {j.inputName} (v{j.documentVersion})</p>
        <p><span className="text-muted-foreground">Loại:</span> {KIND[j.kind]} · {j.provider}</p>
        <p><span className="text-muted-foreground">Trạng thái:</span> <Tag tone={STATUS[j.status]?.tone ?? 'neutral'}>{STATUS[j.status]?.label ?? j.status}</Tag></p>
        <p><span className="text-muted-foreground">Công cụ:</span> {j.engineVersion ?? '—'}</p>
        <p className="sm:col-span-2 break-all"><span className="text-muted-foreground">SHA-256 đầu vào:</span> <span className="font-mono text-xs">{j.inputSha256}</span></p>
      </div>
      {j.error && <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 p-2 text-danger">{j.error}</p>}
      {j.status === 'RUNNING' || j.status === 'QUEUED' ? <p className="text-muted-foreground">Đang xử lý… cửa sổ sẽ tự cập nhật.</p> : null}
      {j.ocr && <div className="rounded-md border p-3"><p className="font-medium">Văn bản trích xuất</p>
        <p className="text-xs text-muted-foreground">{j.ocr.engine} · {j.ocr.pageCount} trang · độ tin cậy trung bình {pct(j.ocr.avgConfidence)}</p>
        <Button size="sm" variant="secondary" className="mt-2" onClick={() => setShowText(!showText)}><FileText className="h-3.5 w-3.5" />{showText ? 'Ẩn văn bản' : 'Xem văn bản'}</Button>
        {showText && (txt.isLoading ? <Spinner rows={2} /> : txt.error ? <ErrorBox error={txt.error} /> : <Textarea readOnly aria-label="Văn bản trích xuất" rows={10} className="mt-2 font-mono text-xs" value={txt.data?.text ?? ''} />)}
      </div>}
      {(j.results ?? []).map((r: any) => <ResultCard key={r.id} r={r} canReview={canReview} onDone={done} />)}
      {j.status === 'DONE' && !(j.results ?? []).length && j.kind === 'OCR' && <p className="text-muted-foreground">Lượt lấy chữ không tạo dữ liệu có cấu trúc; văn bản nằm ở trên.</p>}
    </div>}
  </Modal>;
}

function ResultCard({ r, canReview, onDone }: { r: any; canReview: boolean; onDone: () => void }) {
  const d = r.finalData ?? r.data; const rv = REVIEW[r.reviewStatus];
  const [mode, setMode] = useState<null | 'edit' | 'reject' | 'approve'>(null);
  const [note, setNote] = useState('');
  const [e, setE] = useState<any>(null);
  const start = () => { setE({ series: d.series ?? '', number: d.number ?? '', issueDate: d.issueDate ?? '', currency: d.currency ?? '', sName: d.seller?.name ?? '', sTax: d.seller?.taxCode ?? '', sAddr: d.seller?.address ?? '', bName: d.buyer?.name ?? '', bTax: d.buyer?.taxCode ?? '', bAddr: d.buyer?.address ?? '', beforeTax: d.totals?.beforeTax ?? '', tax: d.totals?.tax ?? '', total: d.totals?.total ?? '' }); setMode('edit'); };
  const nv = (v: any) => (v === '' || v === null || v === undefined ? null : v);
  const num = (v: any) => (v === '' || v === null || v === undefined ? null : Number(v));
  const edited = useMemo(() => e && ({ ...r.data, series: nv(e.series), number: nv(e.number), issueDate: nv(e.issueDate), currency: nv(e.currency),
    seller: { name: nv(e.sName), taxCode: nv(e.sTax), address: nv(e.sAddr) }, buyer: { name: nv(e.bName), taxCode: nv(e.bTax), address: nv(e.bAddr) },
    totals: { ...(r.data.totals ?? {}), beforeTax: num(e.beforeTax), tax: num(e.tax), total: num(e.total) } }), [e, r.data]);
  const send = useMutation({
    mutationFn: (action: 'approve' | 'edit' | 'reject') => api(`/ai/results/${r.id}/review`, { method: 'POST', body: { action, note: note.trim() || undefined, ...(action === 'edit' ? { data: edited } : {}) } }),
    onSuccess: () => { toast.success('Đã ghi nhận xác nhận.'); setMode(null); onDone(); }, onError: (er: any) => toast.error(er.message),
  });
  const needNote = r.fieldsToCheck?.some((f: any) => /cần đối chiếu/.test(f.reason));
  const inp = (k: string, label: string, type = 'text') => <Field label={label}>{(i) => <Input id={i} type={type} value={e[k]} onChange={(ev) => setE({ ...e, [k]: ev.target.value })} />}</Field>;
  return <div className="rounded-md border p-3" aria-label="Kết quả trích xuất">
    <div className="mb-2 flex flex-wrap items-center gap-2"><p className="font-medium">Hóa đơn trích xuất</p><Badge>Độ tin cậy {pct(r.confidence)}</Badge><Tag tone={rv?.tone ?? 'neutral'}>{rv?.label ?? r.reviewStatus}</Tag></div>
    {!!r.warnings?.length && <ul className="mb-2 list-disc space-y-0.5 pl-5 text-xs text-warn">{r.warnings.map((w: string, i: number) => <li key={i}>{w}</li>)}</ul>}
    {!!r.fieldsToCheck?.length && <div className="mb-2 rounded-md border border-warn/40 bg-warn/10 p-2"><p className="text-xs font-medium">Cần kiểm tra ({r.fieldsToCheck.length})</p><ul className="list-disc pl-5 text-xs">{r.fieldsToCheck.map((f: any, i: number) => <li key={i}><b>{f.field}</b>: {f.reason}</li>)}</ul></div>}
    {mode !== 'edit' && <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
      <div><dt className="text-xs text-muted-foreground">Ký hiệu / Số</dt><dd>{d.series ?? '—'} / {d.number ?? '—'}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Ngày lập</dt><dd>{d.issueDate ?? '—'} · {d.currency ?? '—'}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Người bán</dt><dd>{d.seller?.name ?? '—'} · MST {d.seller?.taxCode ?? '—'}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Người mua</dt><dd>{d.buyer?.name ?? '—'} · MST {d.buyer?.taxCode ?? '—'}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Tiền hàng / Thuế</dt><dd>{money(d.totals?.beforeTax)} / {money(d.totals?.tax)}</dd></div>
      <div><dt className="text-xs text-muted-foreground">Tổng thanh toán</dt><dd className="font-semibold">{money(d.totals?.total)}</dd></div>
    </dl>}
    {mode !== 'edit' && !!d.items?.length && <TableWrap label="Dòng hàng"><thead><tr><Th>Tên hàng</Th><Th className="text-right">SL</Th><Th className="text-right">Đơn giá</Th><Th className="text-right">Thành tiền</Th><Th>Thuế</Th></tr></thead><tbody>{d.items.map((it: any, i: number) => <tr key={i}><Td>{it.name ?? '—'}</Td><Td className="text-right">{it.qty ?? '—'}</Td><Td className="text-right">{money(it.unitPrice)}</Td><Td className="text-right">{money(it.amount)}</Td><Td>{it.vatRate ?? '—'}</Td></tr>)}</tbody></TableWrap>}
    {r.reviewNote && <p className="mt-2 text-xs text-muted-foreground">Ghi chú xác nhận: {r.reviewNote}</p>}
    {r.reviewStatus === 'PENDING' && canReview && <div className="mt-3 space-y-3 border-t pt-3">
      {mode === 'edit' && e && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {inp('series', 'Ký hiệu')}{inp('number', 'Số hóa đơn')}{inp('issueDate', 'Ngày lập (YYYY-MM-DD)')}{inp('currency', 'Tiền tệ')}
        {inp('sName', 'Người bán')}{inp('sTax', 'MST người bán')}{inp('bName', 'Người mua')}{inp('bTax', 'MST người mua')}
        {inp('beforeTax', 'Tiền hàng', 'number')}{inp('tax', 'Tiền thuế', 'number')}{inp('total', 'Tổng thanh toán', 'number')}
        <p className="text-xs text-muted-foreground sm:col-span-2">Các dòng hàng giữ nguyên như máy đọc được; bản gốc của máy vẫn được lưu để đối chiếu.</p>
      </div>}
      {mode && <Field label={mode === 'reject' ? 'Lý do từ chối (bắt buộc)' : needNote && mode === 'approve' ? 'Ghi chú đối chiếu (bắt buộc với kết quả suy đoán)' : 'Ghi chú (không bắt buộc)'}>{(i) => <Textarea id={i} rows={2} maxLength={1000} value={note} onChange={(ev) => setNote(ev.target.value)} />}</Field>}
      <div className="flex flex-wrap justify-end gap-2">
        {!mode ? <>
          <Button variant="danger" onClick={() => setMode('reject')}>Từ chối</Button>
          <Button variant="secondary" onClick={start}>Sửa rồi duyệt</Button>
          <Button onClick={() => (needNote ? setMode('approve') : send.mutate('approve'))} loading={send.isPending}>Duyệt nguyên trạng</Button>
        </> : <>
          <Button variant="secondary" onClick={() => { setMode(null); setNote(''); }}>Hủy</Button>
          {mode === 'reject' && <Button variant="danger" loading={send.isPending} disabled={!note.trim()} onClick={() => send.mutate('reject')}>Xác nhận từ chối</Button>}
          {mode === 'edit' && <Button loading={send.isPending} onClick={() => send.mutate('edit')}>Lưu và duyệt</Button>}
          {mode === 'approve' && <Button loading={send.isPending} disabled={!note.trim()} onClick={() => send.mutate('approve')}>Duyệt nguyên trạng</Button>}
        </>}
      </div>
    </div>}
    {r.reviewStatus === 'PENDING' && !canReview && <p className="mt-2 text-xs text-muted-foreground">Bạn không có quyền xác nhận kết quả (cần quyền xác nhận tài liệu).</p>}
  </div>;
}
