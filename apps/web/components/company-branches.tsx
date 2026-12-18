'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, Pencil, Plus, Trash2 } from 'lucide-react';
import { api, download } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button, Card, CardHeader, Confirm, Empty, ErrorBox, Field, Input, Modal, Select, Spinner, Tag, Textarea } from './ui';
import { fmtBytes, fmtDate } from '@/lib/utils';

export const BRANCH_KIND_LABEL: Record<string, string> = { BRANCH: 'Chi nhánh', REP_OFFICE: 'Văn phòng đại diện', BUSINESS_LOCATION: 'Địa điểm kinh doanh', WAREHOUSE: 'Kho', FACTORY: 'Nhà máy / xưởng', OTHER: 'Khác' };
const EMPTY = { name: '', code: '', kind: 'BRANCH', taxCode: '', address: '', province: '', managerName: '', phone: '', email: '', openedAt: '', notes: '' };
const FIELDS = ['name', 'code', 'kind', 'taxCode', 'address', 'province', 'managerName', 'phone', 'email', 'openedAt', 'notes'];
const toInput = (v: any) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v) ? v.slice(0, 10) : v ?? '');

/** Tab "Chi nhánh": đơn vị phụ thuộc / địa điểm kinh doanh của doanh nghiệp (mã tự sinh, MST đơn vị phụ thuộc 13 số). */
export function CompanyBranches({ company }: { company: any }) {
  const { can } = useAuth(); const qc = useQueryClient(); const canEdit = can('company:update') && !company.isLocked;
  const [edit, setEdit] = useState<any | null>(null); const [del, setDel] = useState<any | null>(null); const [err, setErr] = useState('');
  const key = ['company-branches', company.id];
  const q = useQuery({ queryKey: key, queryFn: () => api<any[]>(`/companies/${company.id}/branches`) });
  const done = () => { qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ['company-activity', company.id] }); };
  const save = useMutation({
    mutationFn: () => { const body = Object.fromEntries(FIELDS.filter((k) => typeof edit[k] === 'string' && edit[k].trim() !== '' && !(k === 'code' && !edit.id)).map((k) => [k, edit[k].trim()])); return edit.id ? api(`/companies/${company.id}/branches/${edit.id}`, { method: 'PUT', body }) : api(`/companies/${company.id}/branches`, { body }); },
    onSuccess: () => { toast.success('Đã lưu chi nhánh.'); setEdit(null); done(); }, onError: (e: any) => setErr(e.message),
  });
  const toggle = useMutation({ mutationFn: (b: any) => api(`/companies/${company.id}/branches/${b.id}`, { method: 'PUT', body: { ...Object.fromEntries(FIELDS.filter((k) => k !== 'code').map((k) => [k, toInput(b[k])]).filter(([, v]) => typeof v === 'string' && v.trim() !== '')), status: b.status === 'ACTIVE' ? 'CLOSED' : 'ACTIVE' } }), onSuccess: (_, b: any) => { toast.success(b.status === 'ACTIVE' ? 'Đã đóng chi nhánh.' : 'Đã mở lại chi nhánh.'); done(); }, onError: (e: any) => toast.error(e.message) });
  const remove = useMutation({ mutationFn: () => api(`/companies/${company.id}/branches/${del.id}`, { method: 'DELETE' }), onSuccess: () => { toast.success('Đã xóa chi nhánh.'); setDel(null); done(); }, onError: (e: any) => toast.error(e.message) });
  const set = (k: string, v: any) => setEdit((x: any) => ({ ...x, [k]: v }));
  return <Card><CardHeader title="Chi nhánh & địa điểm kinh doanh" sub="Đơn vị phụ thuộc của doanh nghiệp" actions={canEdit ? <Button size="sm" onClick={() => { setErr(''); setEdit({ ...EMPTY }); }}><Plus className="h-4 w-4" />Thêm chi nhánh</Button> : undefined} />
    {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} /> : !q.data?.length ? <Empty title="Chưa có chi nhánh" hint="Lưu chi nhánh, văn phòng đại diện, địa điểm kinh doanh, kho… của doanh nghiệp này." /> :
      <ul className="divide-y">{q.data.map((b) => <li key={b.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
        <div className="min-w-0 flex-1"><p className="flex flex-wrap items-center gap-2 font-medium"><span className="tabular-nums">{b.code}</span>{b.name}<Tag tone="neutral">{BRANCH_KIND_LABEL[b.kind] ?? b.kind}</Tag>{b.status === 'CLOSED' && <Tag tone="warn">Đã đóng{b.closedAt ? ` ${fmtDate(b.closedAt)}` : ''}</Tag>}</p>
          <p className="text-xs text-muted-foreground">{[b.taxCode && `MST ${b.taxCode}`, b.address, b.province].filter(Boolean).join(' · ') || '—'}</p>
          {(b.managerName || b.phone || b.email) && <p className="text-xs text-muted-foreground">{[b.managerName && `Phụ trách: ${b.managerName}`, b.phone, b.email].filter(Boolean).join(' · ')}</p>}{b.notes && <p className="mt-1 text-xs">{b.notes}</p>}</div>
        {canEdit && <div className="flex gap-1"><Button size="sm" variant="ghost" loading={toggle.isPending && toggle.variables?.id === b.id} onClick={() => toggle.mutate(b)}>{b.status === 'ACTIVE' ? 'Đóng' : 'Mở lại'}</Button>
          <Button size="icon" variant="ghost" aria-label={`Sửa ${b.name}`} onClick={() => { setErr(''); setEdit({ ...EMPTY, ...Object.fromEntries(FIELDS.map((k) => [k, toInput(b[k])])), id: b.id }); }}><Pencil className="h-4 w-4" /></Button>
          <Button size="icon" variant="ghost" aria-label={`Xóa ${b.name}`} onClick={() => setDel(b)}><Trash2 className="h-4 w-4" /></Button></div>}</li>)}</ul>}
    <Modal open={!!edit} onClose={() => setEdit(null)} wide title={edit?.id ? 'Sửa chi nhánh' : 'Thêm chi nhánh'} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Hủy</Button><Button loading={save.isPending} disabled={!edit?.name?.trim() || edit.name.trim().length < 2} onClick={() => { setErr(''); save.mutate(); }}>Lưu</Button></>}>
      {edit && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2"><Field label="Tên chi nhánh" required>{(i) => <Input id={i} value={edit.name} onChange={(e) => set('name', e.target.value)} autoFocus />}</Field></div>
        <Field label="Loại đơn vị">{(i) => <Select id={i} value={edit.kind} onChange={(e) => set('kind', e.target.value)}>{Object.entries(BRANCH_KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>
        <Field label="Mã chi nhánh" hint={edit.id ? undefined : 'Để trống: hệ thống tự sinh CN001, CN002…'}>{(i) => <Input id={i} value={edit.code} disabled={!edit.id} onChange={(e) => set('code', e.target.value)} />}</Field>
        <Field label="Mã số thuế đơn vị phụ thuộc" hint="13 số, 10 số đầu trùng MST doanh nghiệp">{(i) => <Input id={i} inputMode="numeric" value={edit.taxCode} onChange={(e) => set('taxCode', e.target.value)} placeholder={`${company.taxCode}-001`} />}</Field>
        <Field label="Tỉnh / thành phố">{(i) => <Input id={i} value={edit.province} onChange={(e) => set('province', e.target.value)} />}</Field>
        <div className="sm:col-span-2"><Field label="Địa chỉ">{(i) => <Input id={i} value={edit.address} onChange={(e) => set('address', e.target.value)} />}</Field></div>
        <Field label="Người phụ trách">{(i) => <Input id={i} value={edit.managerName} onChange={(e) => set('managerName', e.target.value)} />}</Field>
        <Field label="Số điện thoại">{(i) => <Input id={i} inputMode="tel" value={edit.phone} onChange={(e) => set('phone', e.target.value)} />}</Field>
        <Field label="Email">{(i) => <Input id={i} type="email" value={edit.email} onChange={(e) => set('email', e.target.value)} />}</Field>
        <Field label="Ngày hoạt động">{(i) => <Input id={i} type="date" value={edit.openedAt} onChange={(e) => set('openedAt', e.target.value)} />}</Field>
        <div className="sm:col-span-2"><Field label="Ghi chú">{(i) => <Textarea id={i} rows={2} value={edit.notes} onChange={(e) => set('notes', e.target.value)} />}</Field></div></div>}
      {err && <p role="alert" className="mt-3 rounded-md border border-danger/40 bg-danger/10 p-2 text-sm text-danger">{err}</p>}</Modal>
    <Confirm open={!!del} onClose={() => setDel(null)} danger title="Xóa chi nhánh" message={`Xóa "${del?.name}" khỏi danh sách? (Lưu vết trong nhật ký.)`} confirmLabel="Xóa" loading={remove.isPending} onConfirm={() => remove.mutate()} /></Card>;
}

/** Hộp thoại xóa doanh nghiệp: xem hậu quả, tải bản sao hồ sơ (ZIP), rồi mới cho chuyển vào thùng rác. */
export function DeleteCompanyDialog({ open, onClose, companyId, loading, onConfirm }: { open: boolean; onClose: () => void; companyId: string; loading?: boolean; onConfirm: () => void }) {
  const [saved, setSaved] = useState(false); const [skip, setSkip] = useState(false); const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ['company-delete-preview', companyId], queryFn: () => api<any>(`/companies/${companyId}/delete-preview`), enabled: open, staleTime: 0, gcTime: 0 });
  const p = q.data; const labels: [string, string][] = [['tasks', 'công việc'], ['documents', 'tài liệu'], ['contacts', 'người liên hệ'], ['branches', 'chi nhánh'], ['obligations', 'nghĩa vụ thuế'], ['deadlines', 'hạn nộp'], ['requests', 'yêu cầu khách hàng'], ['comments', 'ghi chú']];
  const get = async () => { setBusy(true); try { await download(`/companies/${companyId}/archive`, 'ban-sao-ho-so.zip'); setSaved(true); toast.success('Đã tải bản sao hồ sơ.'); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); } };
  const close = () => { setSaved(false); setSkip(false); onClose(); };
  return <Modal open={open} onClose={close} title="Xóa doanh nghiệp" footer={<><Button variant="secondary" onClick={close}>Hủy</Button><Button variant="danger" loading={loading} disabled={!p?.canDelete || (!saved && !skip)} onClick={onConfirm}>Chuyển vào thùng rác</Button></>}>
    {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : p && <div className="space-y-3 text-sm">
      <p>Doanh nghiệp <b>{p.company.name}</b> (MST {p.company.taxCode}) sẽ được chuyển vào thùng rác cùng dữ liệu liên quan:</p>
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1">{labels.map(([k, l]) => <li key={k} className="flex justify-between border-b py-1"><span className="text-muted-foreground">{l}</span><span className="tabular-nums">{p.counts[k]}</span></li>)}<li className="col-span-2 flex justify-between py-1"><span className="text-muted-foreground">Dung lượng tài liệu</span><span className="tabular-nums">{fmtBytes(p.documentBytes)}</span></li></ul>
      {p.blockers.length > 0 && <div role="alert" className="rounded-md border border-danger/40 bg-danger/10 p-2 text-danger"><p className="font-medium">Chưa thể xóa:</p><ul className="list-disc pl-5">{p.blockers.map((b: string) => <li key={b}>{b}</li>)}</ul></div>}
      <p className="text-xs text-muted-foreground">{p.recovery}</p>
      <div className="rounded-md border p-3"><p className="mb-2 font-medium">Bản sao hồ sơ trước khi xóa</p><p className="mb-2 text-xs text-muted-foreground">Tệp ZIP gồm hồ sơ, công việc, tài liệu (kèm file gốc nếu không quá lớn) và mã kiểm tra toàn vẹn.</p>
        <Button variant="secondary" size="sm" loading={busy} onClick={get}><Download className="h-4 w-4" />Tải bản sao hồ sơ (ZIP)</Button>
        {saved ? <p className="mt-2 text-xs text-emerald-700 dark:text-emerald-300">Đã tải bản sao — có thể tiếp tục xóa.</p> : <label className="mt-2 flex items-center gap-2 text-xs"><input type="checkbox" checked={skip} onChange={(e) => setSkip(e.target.checked)} />Tôi xác nhận không cần bản sao</label>}</div></div>}
  </Modal>;
}
