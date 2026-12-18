'use client';
import { BACKUP_TABLE_LABEL } from '@taxflow/shared';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { api, download } from '@/lib/api';
import { Badge, Button, Card, Confirm, Empty, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner, TableWrap, Td, Th } from '@/components/ui';
import { CompanyPicker } from '@/components/pickers';
import { fmtBytes, fmtDateTime } from '@/lib/utils';

const STATUS: Record<string, [string, string]> = { PENDING: ['Đang chờ', 'bg-muted'], RUNNING: ['Đang chạy', 'bg-primary/15 text-primary'], COMPLETED: ['Hoàn tất', 'bg-success/15 text-success'], FAILED: ['Lỗi', 'bg-danger/15 text-danger'] };
const SCOPE: Record<string, string> = { ALL: 'Toàn hệ thống', COMPANY: 'Một doanh nghiệp', COMPANIES: 'Nhiều doanh nghiệp', RANGE: 'Theo khoảng thời gian' };
export default function BackupsPage() {
  const qc = useQueryClient(); const [create, setCreate] = useState(false); const [restore, setRestore] = useState<any>(null); const [del, setDel] = useState<any>(null);
  const list = useQuery({ queryKey: ['backups'], queryFn: () => api<any[]>('/backups'), refetchInterval: (q) => (q.state.data?.some((b: any) => ['PENDING', 'RUNNING'].includes(b.status)) ? 3000 : false) });
  const inv = () => qc.invalidateQueries({ queryKey: ['backups'] });
  const rm = useMutation({ mutationFn: (id: string) => api(`/backups/${id}`, { method: 'DELETE' }), onSuccess: () => { toast.success('Đã xóa bản sao lưu.'); setDel(null); inv(); }, onError: (e: any) => toast.error(e.message) });
  return <div><PageHeader title="Sao lưu & khôi phục" sub="Bản sao lưu logic (JSON nén) của dữ liệu; file tài liệu được tham chiếu theo khóa lưu trữ, không nhúng trong bản sao lưu." actions={<Button onClick={() => setCreate(true)}><Plus className="h-4 w-4" />Tạo bản sao lưu</Button>} />
    <Card>{list.isLoading ? <Spinner /> : list.error ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : !list.data?.length ? <Empty title="Chưa có bản sao lưu" /> : <TableWrap><thead><tr><Th>Tạo lúc</Th><Th>Phạm vi</Th><Th>Trạng thái</Th><Th>Dung lượng</Th><Th>Khôi phục gần nhất</Th><Th /></tr></thead><tbody>{list.data.map((b) => <tr key={b.id} className="border-t"><Td className="text-xs">{fmtDateTime(b.createdAt)}</Td><Td>{SCOPE[b.scope]}</Td><Td><Badge className={STATUS[b.status]?.[1]}>{STATUS[b.status]?.[0] ?? b.status}</Badge>{b.error && <p className="text-xs text-danger">{b.error}</p>}</Td><Td>{b.sizeBytes ? fmtBytes(b.sizeBytes) : '—'}</Td><Td className="text-xs">{b.restoredAt ? fmtDateTime(b.restoredAt) : '—'}</Td>
      <Td className="whitespace-nowrap text-right">{b.status === 'COMPLETED' && <><Button size="sm" variant="ghost" aria-label="Tải bản sao lưu" onClick={() => download(`/backups/${b.id}/download`, 'sao-luu.json.gz').catch((e) => toast.error(e.message))}><Download className="h-4 w-4" /></Button><Button size="sm" variant="secondary" onClick={() => setRestore(b)}><RotateCcw className="h-3.5 w-3.5" />Khôi phục</Button></>}<Button size="sm" variant="ghost" aria-label="Xóa" onClick={() => setDel(b)}><Trash2 className="h-4 w-4" /></Button></Td></tr>)}</tbody></TableWrap>}</Card>
    <CreateModal open={create} onClose={() => setCreate(false)} onDone={inv} /><RestoreModal b={restore} onClose={() => setRestore(null)} onDone={inv} />
    <Confirm open={!!del} onClose={() => setDel(null)} danger title="Xóa bản sao lưu" message="Xóa bản sao lưu này khỏi hệ thống lưu trữ?" loading={rm.isPending} onConfirm={() => rm.mutate(del.id)} /></div>;
}
function CreateModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const [scope, setScope] = useState('ALL'); const [co, setCo] = useState({ id: '', name: '' }); const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const m = useMutation({ mutationFn: () => api('/backups', { body: { scope, companyIds: scope === 'COMPANY' ? [co.id] : undefined, from: scope === 'RANGE' ? from : undefined, to: scope === 'RANGE' ? to : undefined } }), onSuccess: () => { toast.success('Đã bắt đầu tạo bản sao lưu.'); onDone(); onClose(); }, onError: (e: any) => toast.error(e.message) });
  return <Modal open={open} onClose={onClose} title="Tạo bản sao lưu" footer={<><Button variant="secondary" onClick={onClose}>Hủy</Button><Button loading={m.isPending} disabled={(scope === 'COMPANY' && !co.id) || (scope === 'RANGE' && (!from || !to))} onClick={() => m.mutate()}>Tạo</Button></>}><div className="space-y-3"><Field label="Phạm vi">{(i) => <Select id={i} value={scope} onChange={(e) => setScope(e.target.value)}><option value="ALL">Toàn hệ thống</option><option value="COMPANY">Một doanh nghiệp</option><option value="RANGE">Theo khoảng thời gian</option></Select>}</Field>
    {scope === 'COMPANY' && <Field label="Doanh nghiệp" required>{() => <CompanyPicker value={co.id} label={co.name} onChange={(id, name) => setCo({ id, name })} />}</Field>}{scope === 'RANGE' && <div className="grid grid-cols-2 gap-3"><Field label="Từ ngày" required>{(i) => <Input id={i} type="date" value={from} onChange={(e) => setFrom(e.target.value)} />}</Field><Field label="Đến ngày" required>{(i) => <Input id={i} type="date" value={to} onChange={(e) => setTo(e.target.value)} />}</Field></div>}</div></Modal>;
}
function RestoreModal({ b, onClose, onDone }: { b: any; onClose: () => void; onDone: () => void }) {
  const pv = useQuery({ queryKey: ['backup-preview', b?.id], queryFn: () => api<any>(`/backups/${b.id}/preview`), enabled: !!b }); const [mode, setMode] = useState('missing'); const [ok, setOk] = useState(false);
  const m = useMutation({ mutationFn: () => api<any>(`/backups/${b.id}/restore`, { body: { confirm: true, mode } }), onSuccess: () => { toast.success('Đã khôi phục dữ liệu. Hệ thống đã tạo bản sao lưu an toàn trước đó.'); onDone(); setOk(false); onClose(); }, onError: (e: any) => toast.error(e.message) });
  return <Modal open={!!b} onClose={onClose} wide title="Khôi phục từ bản sao lưu" footer={<><Button variant="secondary" onClick={onClose}>Hủy</Button><Button variant="danger" loading={m.isPending} disabled={!ok || !pv.data} onClick={() => m.mutate()}>Khôi phục</Button></>}>{pv.error ? <ErrorBox error={pv.error} /> : !pv.data ? <Spinner label="Đang kiểm tra bản sao lưu…" /> : <div className="space-y-3 text-sm"><TableWrap><thead><tr><Th>Bảng</Th><Th>Số dòng</Th><Th>Đang thiếu</Th><Th>Khác bản hiện tại</Th></tr></thead><tbody>{pv.data.tables.map((t: any) => <tr key={t.table} className="border-t"><Td className="text-xs">{BACKUP_TABLE_LABEL[t.table] ?? t.table}</Td><Td>{t.rows}</Td><Td>{t.missing}</Td><Td>{t.changed}</Td></tr>)}</tbody></TableWrap>
    <Field label="Chế độ khôi phục">{(i) => <Select id={i} value={mode} onChange={(e) => setMode(e.target.value)}><option value="missing">Chỉ khôi phục dữ liệu đang thiếu (an toàn)</option><option value="overwrite">Ghi đè dữ liệu hiện tại bằng bản sao lưu</option></Select>}</Field>
    <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={ok} onChange={(e) => setOk(e.target.checked)} />Tôi hiểu thao tác này thay đổi dữ liệu hệ thống. Hệ thống sẽ tự tạo một bản sao lưu an toàn trước khi khôi phục.</label></div>}</Modal>;
}
