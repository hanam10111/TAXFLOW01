'use client';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, FileArchive, History, RotateCcw, Trash2, Upload } from 'lucide-react';
import { api, blobUrl, download, downloadPost } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { DocAiTab } from '@/components/doc-ai-tab';
import { useGlobalFilter } from '@/lib/filters';
import { Badge, BulkBar, Button, Card, Confirm, Empty, ErrorBox, Field, Input, Modal, PageHeader, Pagination, Select, Spinner, Stat, TableWrap, Tabs, Tag, Td, Textarea, Th } from '@/components/ui';
import { CompanyPicker } from '@/components/pickers';
import { Uploader } from '@/components/uploader';
import { useDebounced, usePeriods } from '@/lib/hooks';
import { fmtBytes, fmtDateTime, qs } from '@/lib/utils';

function Inner() {
  const sp = useSearchParams(); const { can } = useAuth(); const g = useGlobalFilter(); const qc = useQueryClient();
  const [tab, setTab] = useState(sp.get('status') === 'NEEDS_CONFIRMATION' ? 'confirm' : 'all'); const [q, setQ] = useState(sp.get('q') ?? ''); const [categoryId, setCategoryId] = useState(''); const [page, setPage] = useState(1);
  const [upload, setUpload] = useState(!!sp.get('upload')); const [confirm, setConfirm] = useState<any>(null); const [detail, setDetail] = useState<string | null>(null); const [del, setDel] = useState<any>(null);
  const [sel, setSel] = useState<Set<string>>(new Set()); const [bulk, setBulk] = useState<'confirm' | 'move' | 'delete' | null>(null); const [sort, setSort] = useState('createdAt'); const [order, setOrder] = useState<'asc' | 'desc'>('desc'); const [zipping, setZipping] = useState(false);
  const dq = useDebounced(q); useEffect(() => { setPage(1); setSel(new Set()); }, [tab, dq, categoryId, g.companyId, g.periodId]); useEffect(() => setSel(new Set()), [page]);
  const params = { q: dq, categoryId, companyId: g.companyId, periodIds: g.periodId, status: tab === 'confirm' ? 'NEEDS_CONFIRMATION' : '', page, pageSize: 25, sort, order };
  const stats = useQuery({ queryKey: ['documents', 'stats', { companyId: g.companyId, periodIds: g.periodId }], queryFn: () => api<any>(`/documents/stats${qs({ companyId: g.companyId, periodIds: g.periodId })}`) });
  const sortBy = (k: string) => { if (sort === k) setOrder(order === 'asc' ? 'desc' : 'asc'); else { setSort(k); setOrder(k === 'createdAt' ? 'desc' : 'asc'); } };
  const list = useQuery({ queryKey: ['documents', params], queryFn: () => api<any>(`/documents${qs(params)}`), placeholderData: (p) => p });
  const cats = useQuery({ queryKey: ['doc-categories'], staleTime: 60_000, queryFn: () => api<any[]>('/document-categories') });
  const inv = () => { ['documents', 'vault', 'dash-summary', 'company-overview'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); setSel(new Set()); };
  const rm = useMutation({ mutationFn: (id: string) => api(`/documents/${id}`, { method: 'DELETE' }), onSuccess: () => { toast.success('Đã chuyển tài liệu vào thùng rác.'); setDel(null); inv(); }, onError: (e: any) => toast.error(e.message) });
  const items: any[] = list.data?.items ?? []; const parsed = list.data?.parsed;
  return <div>
    <PageHeader title="Tài liệu" sub={g.companyId || g.periodId ? `Đang lọc theo: ${[g.companyName, g.periodLabel].filter(Boolean).join(' · ')}` : 'Kho tài liệu toàn hệ thống'} actions={can('document:upload') && <Button onClick={() => setUpload(!upload)}><Upload className="h-4 w-4" />Tải lên</Button>} />
    {upload && can('document:upload') && <Card className="mb-3 p-3"><p className="mb-2 text-xs text-muted-foreground">{g.companyId ? <>File sẽ được lưu cho <b>{g.companyName}</b>{g.periodLabel && <> · kỳ <b>{g.periodLabel}</b></>} (theo bộ lọc toàn cục tại lúc bấm tải).</> : 'Chưa chọn doanh nghiệp: hệ thống tự nhận diện doanh nghiệp/kỳ/loại từ tên file; file độ tin cậy thấp vào mục CẦN XÁC NHẬN.'}</p><Uploader ctx={{ companyId: g.companyId || undefined, periodId: g.periodId || undefined, categoryId: categoryId || undefined }} /></Card>}
    {stats.data && <div className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-4"><Stat label="Tài liệu" value={stats.data.total} sub={`${stats.data.versions} phiên bản`} /><Stat label="Cần xác nhận" value={stats.data.needsConfirmation} tone={stats.data.needsConfirmation ? 'warn' : undefined} onClick={() => setTab('confirm')} /><Stat label="Dung lượng đang lưu" value={fmtBytes(stats.data.totalBytes)} sub="gồm mọi phiên bản" /><Stat label="Tải lên 7 ngày qua" value={stats.data.uploadedLast7Days} /></div>}
    <Card className="mb-3 p-3"><div className="flex flex-wrap items-center gap-2"><Input className="w-full sm:w-80" placeholder='Tìm: "ABC tháng 08 bảng kê mua vào"…' value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tìm tài liệu" /><Select className="w-auto" aria-label="Loại tài liệu" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}><option value="">Mọi loại</option>{cats.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></div>
      {parsed && (parsed.period || parsed.category) && <p className="mt-2 text-xs text-muted-foreground">Hiểu câu tìm: {[parsed.period && `kỳ ${parsed.period}`, parsed.category && `loại ${parsed.category}`, parsed.text && `từ khóa "${parsed.text}"`].filter(Boolean).join(' · ')}</p>}</Card>
    <Tabs value={tab} onChange={setTab} tabs={[{ key: 'all', label: 'Tất cả' }, { key: 'confirm', label: 'Cần xác nhận' }]} />
    <Card className="mt-3">{list.isLoading ? <Spinner /> : list.error ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : !items.length ? <Empty title={tab === 'confirm' ? 'Không có tài liệu cần xác nhận' : 'Không tìm thấy tài liệu'} hint="Tải file lên hoặc đổi bộ lọc." /> : <>
      <TableWrap><thead><tr><Th className="w-8"><input type="checkbox" aria-label="Chọn tất cả tài liệu trên trang" checked={items.length > 0 && sel.size === items.length} onChange={() => setSel(sel.size === items.length ? new Set() : new Set(items.map((x) => x.id)))} /></Th><Th onClick={() => sortBy('name')} sort={sort === 'name' ? order : null}>Tên file</Th><Th onClick={() => sortBy('company')} sort={sort === 'company' ? order : null}>Doanh nghiệp</Th><Th>Kỳ</Th><Th>Loại</Th><Th>Phiên bản</Th><Th onClick={() => sortBy('createdAt')} sort={sort === 'createdAt' ? order : null}>Tải lên</Th><Th /></tr></thead><tbody>{items.map((d) => <tr key={d.id} className="border-t hover:bg-muted/40"><Td><input type="checkbox" aria-label={`Chọn ${d.name}`} checked={sel.has(d.id)} onChange={() => { const n = new Set(sel); n.has(d.id) ? n.delete(d.id) : n.add(d.id); setSel(n); }} /></Td><Td className="max-w-xs"><button title={d.name} className="block max-w-[18rem] truncate text-left font-medium hover:underline" onClick={() => setDetail(d.id)}>{d.name}</button><p className="text-xs text-muted-foreground">{d.size ? fmtBytes(d.size) : ''}</p><ClientMarks d={d} /></Td><Td>{d.company?.name ?? '—'}</Td><Td>{d.period?.label ?? '—'}</Td>
        <Td>{d.status === 'NEEDS_CONFIRMATION' ? <Tag tone="warn">CẦN XÁC NHẬN{d.confidence != null && ` ${Math.round(d.confidence * 100)}%`}</Tag> : d.category?.name ?? '—'}</Td><Td>v{d.currentVersion}</Td><Td className="whitespace-nowrap text-xs">{d.uploader?.fullName}<br />{fmtDateTime(d.createdAt)}</Td>
        <Td className="whitespace-nowrap">{d.status === 'NEEDS_CONFIRMATION' && can('document:confirm') && <Button size="sm" onClick={() => setConfirm(d)}>Xác nhận</Button>}{can('document:download') && <Button size="sm" variant="ghost" aria-label={`Tải ${d.name}`} onClick={() => download(`/documents/${d.id}/download`, d.name).catch((e) => toast.error(e.message))}><Download className="h-4 w-4" /></Button>}<Button size="sm" variant="ghost" aria-label="Phiên bản" onClick={() => setDetail(d.id)}><History className="h-4 w-4" /></Button>{can('document:delete') && <Button size="sm" variant="ghost" aria-label="Xóa" onClick={() => setDel(d)}><Trash2 className="h-4 w-4" /></Button>}</Td></tr>)}</tbody></TableWrap>
      <Pagination page={page} pageSize={25} total={list.data.total} onPage={setPage} /></>}</Card>
    <BulkBar count={sel.size} onClear={() => setSel(new Set())}>
      {can('document:download') && <Button size="sm" variant="secondary" loading={zipping} onClick={async () => { setZipping(true); try { const r = await downloadPost('/documents/download-zip', { ids: [...sel] }, 'tai-lieu.zip'); toast.success(r.skipped ? `Đã tải ZIP (bỏ qua ${r.skipped} file không còn trong kho).` : 'Đã tải ZIP.'); } catch (e: any) { toast.error(e.message); } finally { setZipping(false); } }}><FileArchive className="h-3.5 w-3.5" />Tải ZIP</Button>}
      {can('document:confirm') && tab === 'confirm' && <Button size="sm" variant="secondary" onClick={() => setBulk('confirm')}>Xác nhận</Button>}
      {can('document:upload') && tab !== 'confirm' && <Button size="sm" variant="secondary" onClick={() => setBulk('move')}>Đổi loại / kỳ</Button>}
      {can('document:delete') && <Button size="sm" variant="danger" onClick={() => setBulk('delete')}>Xóa</Button>}
    </BulkBar>
    <BulkDocModal action={bulk} ids={[...sel]} cats={cats.data ?? []} onClose={() => setBulk(null)} onDone={inv} />
    <ConfirmModal doc={confirm} onClose={() => setConfirm(null)} onDone={inv} cats={cats.data ?? []} />
    <DetailModal id={detail} onClose={() => setDetail(null)} onDone={inv} />
    <Confirm open={!!del} onClose={() => setDel(null)} danger title="Xóa tài liệu" message={`Chuyển "${del?.name}" vào thùng rác? Có thể khôi phục.`} confirmLabel="Chuyển vào thùng rác" loading={rm.isPending} onConfirm={() => rm.mutate(del.id)} />
  </div>;
}

function ConfirmModal({ doc, onClose, onDone, cats }: { doc: any; onClose: () => void; onDone: () => void; cats: any[] }) {
  const periods = usePeriods(); const [f, setF] = useState<any>({});
  useEffect(() => { if (doc) { const s = doc.suggestion ?? {}; setF({ companyId: doc.company?.id ?? s.company?.id ?? '', companyName: doc.company?.name ?? s.company?.name ?? '', periodId: doc.period?.id ?? s.period?.periodId ?? '', categoryId: doc.category?.id ?? s.category?.id ?? '', taskId: doc.task?.id ?? s.task?.id ?? '' }); } }, [doc]);
  const m = useMutation({ mutationFn: () => api(`/documents/${doc.id}/confirm`, { body: { companyId: f.companyId, periodId: f.periodId || undefined, categoryId: f.categoryId, taskId: f.taskId || undefined } }), onSuccess: () => { toast.success('Đã xác nhận và xếp tài liệu.'); onDone(); onClose(); }, onError: (e: any) => toast.error(e.message) });
  const rj = useMutation({ mutationFn: () => api(`/documents/${doc.id}/reject`, { method: 'POST' }), onSuccess: () => { toast.success('Đã từ chối tài liệu.'); onDone(); onClose(); }, onError: (e: any) => toast.error(e.message) });
  const s = doc?.suggestion ?? {};
  return <Modal open={!!doc} onClose={onClose} title="Xác nhận phân loại tài liệu" wide footer={<><Button variant="danger" loading={rj.isPending} onClick={() => rj.mutate()}>Từ chối</Button><Button variant="secondary" onClick={onClose}>Đóng</Button><Button loading={m.isPending} disabled={!f.companyId || !f.categoryId} onClick={() => m.mutate()}>Xác nhận</Button></>}>
    {doc && <div className="space-y-3"><p className="text-sm"><b>{doc.name}</b></p>{(s.company || s.category || s.period) && <ul className="rounded-md bg-muted/60 p-2 text-xs text-muted-foreground">{s.company && <li>Doanh nghiệp gợi ý: {s.company.name} ({Math.round(s.company.confidence * 100)}%) — {s.company.reason}</li>}{s.period && <li>Kỳ gợi ý ({Math.round(s.period.confidence * 100)}%) — {s.period.reason}</li>}{s.category && <li>Loại gợi ý: {s.category.name} ({Math.round(s.category.confidence * 100)}%) — {s.category.reason}</li>}</ul>}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><Field label="Doanh nghiệp" required>{() => <CompanyPicker value={f.companyId} label={f.companyName} onChange={(id, n) => setF({ ...f, companyId: id, companyName: n })} />}</Field><Field label="Loại tài liệu" required>{(i) => <Select id={i} value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}><option value="">— Chọn —</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field><Field label="Kỳ kê khai">{(i) => <Select id={i} value={f.periodId} onChange={(e) => setF({ ...f, periodId: e.target.value })}><option value="">— Không theo kỳ —</option>{periods.data?.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select>}</Field></div></div>}</Modal>;
}

function BulkDocModal({ action, ids, cats, onClose, onDone }: { action: 'confirm' | 'move' | 'delete' | null; ids: string[]; cats: any[]; onClose: () => void; onDone: () => void }) {
  const periods = usePeriods(); const [f, setF] = useState<any>({}); const [res, setRes] = useState<any>(null);
  useEffect(() => { setF({}); setRes(null); }, [action]);
  const run = useMutation({ mutationFn: () => api<any>('/documents/bulk', { body: { action, ids, params: action === 'delete' ? undefined : { companyId: f.companyId || undefined, categoryId: f.categoryId || undefined, periodId: f.periodId || undefined } } }), onSuccess: (r) => { setRes(r); onDone(); if (!r.failedCount) { toast.success(`Đã xử lý ${r.ok} tài liệu.`); onClose(); } }, onError: (e: any) => toast.error(e.message) });
  const title = action === 'confirm' ? 'Xác nhận phân loại hàng loạt' : action === 'move' ? 'Đổi loại / kỳ hàng loạt' : 'Chuyển vào thùng rác';
  const valid = action === 'delete' || (action === 'confirm' ? !!f.companyId && !!f.categoryId : !!f.categoryId || !!f.periodId);
  return <Modal open={!!action} onClose={onClose} title={`${title} (${ids.length})`} footer={<><Button variant="secondary" onClick={onClose}>{res ? 'Đóng' : 'Hủy'}</Button>{!res && <Button variant={action === 'delete' ? 'danger' : 'primary'} loading={run.isPending} disabled={!valid} onClick={() => run.mutate()}>Áp dụng cho {ids.length} tài liệu</Button>}</>}>
    <div className="space-y-3 text-sm">
      {action === 'delete' && <p>Chuyển {ids.length} tài liệu vào thùng rác? Có thể khôi phục từ mục Thùng rác. Tài liệu thuộc doanh nghiệp bị khóa, kỳ đã đóng hoặc việc đã khóa sẽ bị từ chối và liệt kê bên dưới.</p>}
      {action === 'confirm' && <Field label="Doanh nghiệp" required>{() => <CompanyPicker value={f.companyId} label={f.companyName} onChange={(id, n) => setF({ ...f, companyId: id, companyName: n })} />}</Field>}
      {action !== 'delete' && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><Field label="Loại tài liệu" required={action === 'confirm'}>{(i) => <Select id={i} value={f.categoryId ?? ''} onChange={(e) => setF({ ...f, categoryId: e.target.value })}><option value="">{action === 'move' ? '— Giữ nguyên —' : '— Chọn —'}</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field><Field label="Kỳ kê khai">{(i) => <Select id={i} value={f.periodId ?? ''} onChange={(e) => setF({ ...f, periodId: e.target.value })}><option value="">{action === 'move' ? '— Giữ nguyên —' : '— Không theo kỳ —'}</option>{periods.data?.map((p: any) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select>}</Field></div>}
      {res && <div className="rounded-md border p-3" role="status"><p>Thành công: <b>{res.ok}</b> · Lỗi: <b className={res.failedCount ? 'text-danger' : ''}>{res.failedCount}</b></p>{res.failed.length > 0 && <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-xs" tabIndex={0} aria-label="Danh sách tài liệu bị từ chối">{res.failed.map((x: any) => <li key={x.id}><b>{x.name}</b>: {x.reason}</li>)}</ul>}</div>}
    </div>
  </Modal>;
}

const PREVIEWABLE = /^(application\/pdf|image\/(png|jpeg|gif|webp))$/;
function DetailModal({ id, onClose, onDone }: { id: string | null; onClose: () => void; onDone: () => void }) {
  const { can } = useAuth(); const qc = useQueryClient(); const file = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState('info'); const [rv, setRv] = useState<any>(null); const [edit, setEdit] = useState<any>(null); const [pv, setPv] = useState<{ url: string; type: string } | null>(null); const [pvErr, setPvErr] = useState('');
  const periods = usePeriods(); const cats = useQuery({ queryKey: ['doc-categories'], staleTime: 60_000, queryFn: () => api<any[]>('/document-categories') });
  const q = useQuery({ queryKey: ['document', id], queryFn: () => api<any>(`/documents/${id}`), enabled: !!id });
  const act = useQuery({ queryKey: ['document-activity', id], queryFn: () => api<any[]>(`/documents/${id}/activity`), enabled: !!id && tab === 'history' });
  const d = q.data; const canEdit = can('document:upload') && d?.status === 'CONFIRMED';
  useEffect(() => { setTab('info'); setEdit(null); setPv(null); setPvErr(''); }, [id]);
  useEffect(() => { if (d) setEdit({ name: d.name, description: d.description ?? '', categoryId: d.category?.id ?? '', periodId: d.period?.id ?? '' }); }, [d?.id, d?.updatedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (pv) URL.revokeObjectURL(pv.url); }, [pv]);
  const inv = () => { qc.invalidateQueries({ queryKey: ['document', id] }); qc.invalidateQueries({ queryKey: ['document-activity', id] }); onDone(); };
  const up = useMutation({ mutationFn: (f: File) => { const fd = new FormData(); fd.append('file', f); return api(`/documents/${id}/versions`, { form: fd }); }, onSuccess: () => { toast.success('Đã tải phiên bản mới.'); inv(); }, onError: (e: any) => toast.error(e.message) });
  const restore = useMutation({ mutationFn: (n: number) => api(`/documents/${id}/versions/${n}/restore`, { method: 'POST' }), onSuccess: () => { toast.success('Đã khôi phục thành phiên bản mới.'); setRv(null); inv(); }, onError: (e: any) => { toast.error(e.message); setRv(null); } });
  const save = useMutation({ mutationFn: () => api(`/documents/${id}`, { method: 'PUT', body: { name: edit.name, description: edit.description, categoryId: edit.categoryId || undefined, periodId: edit.periodId || undefined } }), onSuccess: () => { toast.success('Đã lưu.'); inv(); }, onError: (e: any) => toast.error(e.message) });
  const showPreview = async () => { setPvErr(''); try { const url = await blobUrl(`/documents/${id}/download?inline=1`); setPv({ url, type: d.mimeType }); } catch (e: any) { setPvErr(e.message); } };
  const dirty = !!d && !!edit && (edit.name !== d.name || edit.description !== (d.description ?? '') || (edit.categoryId || '') !== (d.category?.id ?? '') || (edit.periodId || '') !== (d.period?.id ?? ''));
  return <><Modal open={!!id} onClose={onClose} title={d?.name ?? 'Tài liệu'} wide>{!d ? <Spinner /> : <div className="space-y-3 text-sm"><p className="text-muted-foreground">{d.company?.name ?? 'Chưa gán doanh nghiệp'} · {d.period?.label ?? 'Không theo kỳ'} · {d.category?.name ?? 'Chưa phân loại'}</p>
    <Tabs value={tab} onChange={setTab} tabs={[{ key: 'info', label: 'Thông tin' }, { key: 'versions', label: 'Phiên bản', count: d.versions.length }, { key: 'preview', label: 'Xem trước' }, ...(can('ai:use') ? [{ key: 'ai', label: 'AI/OCR' }] : []), { key: 'history', label: 'Lịch sử' }]} />
    {tab === 'info' && edit && <div className="space-y-3">
      <Field label="Tên tài liệu">{(i) => <Input id={i} value={edit.name} disabled={!canEdit} maxLength={300} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />}</Field>
      <Field label="Mô tả / ghi chú">{(i) => <Textarea id={i} rows={3} value={edit.description} disabled={!canEdit} maxLength={2000} onChange={(e) => setEdit({ ...edit, description: e.target.value })} />}</Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><Field label="Loại tài liệu">{(i) => <Select id={i} value={edit.categoryId} disabled={!canEdit} onChange={(e) => setEdit({ ...edit, categoryId: e.target.value })}><option value="">— Chưa phân loại —</option>{cats.data?.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>}</Field><Field label="Kỳ kê khai">{(i) => <Select id={i} value={edit.periodId} disabled={!canEdit} onChange={(e) => setEdit({ ...edit, periodId: e.target.value })}><option value="">— Không theo kỳ —</option>{periods.data?.map((p: any) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select>}</Field></div>
      <p className="text-xs text-muted-foreground">{d.task ? <>Gắn với công việc {d.task.code} · </> : ''}Tải lên bởi {d.uploader?.fullName} lúc {fmtDateTime(d.createdAt)}{d.classificationSource === 'AUTO' && d.confidence != null ? ` · tự phân loại (${Math.round(d.confidence * 100)}%)` : ''}.{!canEdit && d.status !== 'CONFIRMED' ? ' Hãy xác nhận phân loại trước khi chỉnh sửa.' : ''}</p>
      <ClientShare d={d} onDone={inv} />
      {canEdit && <div className="text-right"><Button loading={save.isPending} disabled={!dirty || !edit.name.trim()} onClick={() => save.mutate()}>Lưu thay đổi</Button></div>}
    </div>}
    {tab === 'versions' && <><div className="flex items-center justify-between"><p className="font-semibold">Lịch sử phiên bản</p>{can('document:upload') && <><Button size="sm" variant="secondary" loading={up.isPending} onClick={() => file.current?.click()}><Upload className="h-3.5 w-3.5" />Tải phiên bản mới</Button><input ref={file} type="file" hidden aria-label="Chọn file phiên bản mới" onChange={(e) => { const f = e.target.files?.[0]; if (f) up.mutate(f); e.target.value = ''; }} /></>}</div>
      <ul className="divide-y rounded-md border">{d.versions.map((v: any, idx: number) => <li key={v.version} className="flex flex-wrap items-center gap-2 px-3 py-2"><b>v{v.version}</b>{idx === 0 && <Badge className="bg-success/15 text-success">hiện tại</Badge>}<span className="min-w-0 flex-1 truncate" title={v.changeNote ?? undefined}>{v.fileName}{v.changeNote ? <span className="text-xs text-muted-foreground"> — {v.changeNote}</span> : ''}</span><span className="text-xs text-muted-foreground">{fmtBytes(v.size)} · {v.uploader ?? v.uploaderName} · {fmtDateTime(v.createdAt)}</span>
        {can('document:download') && <Button size="sm" variant="ghost" aria-label={`Tải v${v.version}`} onClick={() => download(`/documents/${d.id}/download?version=${v.version}`, v.fileName).catch((e) => toast.error(e.message))}><Download className="h-4 w-4" /></Button>}
        {idx > 0 && canEdit && <Button size="sm" variant="ghost" aria-label={`Khôi phục v${v.version}`} title="Khôi phục thành phiên bản mới" onClick={() => setRv(v)}><RotateCcw className="h-4 w-4" /></Button>}</li>)}</ul></>}
    {tab === 'preview' && <div>{!can('document:download') ? <p className="text-muted-foreground">Bạn không có quyền tải/xem nội dung tài liệu.</p> : !PREVIEWABLE.test(d.mimeType ?? '') ? <p className="text-muted-foreground">Chỉ xem trước được PDF và ảnh (PNG, JPG, GIF, WebP). Các định dạng khác hãy tải về.</p> : pv ? (pv.type === 'application/pdf' ? <iframe title={`Xem trước ${d.name}`} src={pv.url} className="h-[60vh] w-full rounded border" /> : <img src={pv.url} alt={`Xem trước ${d.name}`} className="mx-auto max-h-[60vh] rounded border" />) : <div className="text-center"><Button variant="secondary" onClick={showPreview}>Mở xem trước (phiên bản hiện tại)</Button>{pvErr && <p className="mt-2 text-danger">{pvErr}</p>}</div>}</div>}
    {tab === 'ai' && can('ai:use') && <DocAiTab doc={d} />}
    {tab === 'history' && (act.isLoading ? <Spinner /> : !act.data?.length ? <p className="text-muted-foreground">Chưa có hoạt động.</p> : <div className="max-h-72 overflow-y-auto rounded-md border" tabIndex={0} role="region" aria-label="Lịch sử hoạt động của tài liệu"><ul className="divide-y">{act.data.map((a: any) => <li key={a.id} className="px-3 py-1.5"><p>{a.summary}</p><p className="text-xs text-muted-foreground">{a.actorName ?? 'Hệ thống'} · {fmtDateTime(a.createdAt)}</p></li>)}</ul></div>)}
  </div>}</Modal>
  <Confirm open={!!rv} onClose={() => setRv(null)} title="Khôi phục phiên bản" message={<>Tạo phiên bản <b>mới</b> có nội dung giống v{rv?.version} ({rv?.fileName})? Lịch sử cũ được giữ nguyên.</>} confirmLabel="Khôi phục" loading={restore.isPending} onConfirm={() => restore.mutate(rv.version)} /></>;
}
export default function DocumentsPage() { return <Suspense fallback={<Spinner />}><Inner /></Suspense>; }

/** Dấu hiệu liên quan Cổng khách hàng trên một tài liệu. */
function ClientMarks({ d }: { d: any }) {
  if (!d.fromClient && !d.sharedWithClient) return null;
  return <p className="mt-0.5 flex flex-wrap gap-1">{d.fromClient && <Tag tone="info">Khách gửi</Tag>}{d.sharedWithClient && <Tag tone="success">Đã chia sẻ với khách</Tag>}</p>;
}

function ClientShare({ d, onDone }: { d: any; onDone: () => void }) {
  const { can } = useAuth();
  const share = useMutation({ mutationFn: () => api(`/documents/${d.id}/share`, { method: 'PUT', body: { shared: !d.sharedWithClient } }), onSuccess: () => { toast.success(d.sharedWithClient ? 'Đã ngừng chia sẻ với khách.' : 'Đã chia sẻ với khách hàng.'); onDone(); }, onError: (e: any) => toast.error(e.message) });
  const shareable = d.status === 'CONFIRMED' && d.company && can('document:confirm');
  if (!shareable && !d.fromClient && !d.sharedWithClient) return null;
  return <div className="flex flex-wrap items-center gap-2"><ClientMarks d={d} />{shareable && <><Button size="sm" variant="secondary" loading={share.isPending} onClick={() => share.mutate()}>{d.sharedWithClient ? 'Ngừng chia sẻ với khách' : 'Chia sẻ cho khách hàng'}</Button><span className="text-xs text-muted-foreground">{d.sharedWithClient ? 'Khách đang thấy phiên bản mới nhất.' : 'Khách của doanh nghiệp này sẽ xem và tải được trong Cổng khách hàng.'}</span></>}</div>;
}
