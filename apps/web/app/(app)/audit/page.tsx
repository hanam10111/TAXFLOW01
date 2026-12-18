'use client';
import { useState } from 'react';
import { auditActionLabel } from '@taxflow/shared';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download } from 'lucide-react';
import { api, download } from '@/lib/api';
import { Button, Card, Empty, ErrorBox, Input, Modal, PageHeader, Pagination, Select, Spinner, TableWrap, Td, Th } from '@/components/ui';
import { useDebounced } from '@/lib/hooks';
import { fmtDateTime, qs } from '@/lib/utils';

const TYPES = ['company', 'task', 'document', 'user', 'role', 'team', 'setting', 'backup', 'workflow', 'automation_rule', 'task_template', 'import'];
export default function AuditPage() {
  const [f, setF] = useState({ q: '', entityType: '', from: '', to: '' }); const [page, setPage] = useState(1); const [sel, setSel] = useState<any>(null); const dq = useDebounced(f.q);
  const params = { ...f, q: dq, page, pageSize: 50 };
  const q = useQuery({ queryKey: ['audit', params], queryFn: () => api<any>(`/audit-logs${qs(params)}`), placeholderData: (p) => p });
  const set = (k: string, v: string) => { setF({ ...f, [k]: v }); setPage(1); };
  return <div><PageHeader title="Nhật ký hoạt động" sub="Bản ghi chỉ thêm, không sửa/xóa được từ ứng dụng." actions={<Button variant="secondary" onClick={() => download(`/audit-logs${qs({ ...f, q: dq, format: 'xlsx' })}`, 'nhat-ky.xlsx').catch((e) => toast.error(e.message))}><Download className="h-4 w-4" />Xuất Excel</Button>} />
    <Card className="mb-3 flex flex-wrap items-center gap-2 p-3"><Input className="w-full sm:w-64" placeholder="Tìm trong nội dung…" value={f.q} onChange={(e) => set('q', e.target.value)} aria-label="Tìm nhật ký" /><Select className="w-auto" aria-label="Đối tượng" value={f.entityType} onChange={(e) => set('entityType', e.target.value)}><option value="">Mọi đối tượng</option>{TYPES.map((t) => <option key={t}>{t}</option>)}</Select><Input className="w-auto" type="date" aria-label="Từ ngày" value={f.from} onChange={(e) => set('from', e.target.value)} /><Input className="w-auto" type="date" aria-label="Đến ngày" value={f.to} onChange={(e) => set('to', e.target.value)} /></Card>
    <Card>{q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : !q.data.items.length ? <Empty title="Không có bản ghi" /> : <><TableWrap><thead><tr><Th>Thời gian</Th><Th>Người thực hiện</Th><Th>Hành động</Th><Th>Nội dung</Th><Th>IP</Th></tr></thead><tbody>{q.data.items.map((a: any) => <tr key={a.id} onClick={() => setSel(a)} className="cursor-pointer border-t hover:bg-muted/40"><Td className="whitespace-nowrap text-xs">{fmtDateTime(a.createdAt)}</Td><Td>{a.actorName ?? 'Hệ thống'}</Td><Td className="whitespace-nowrap text-xs" title={a.action}>{auditActionLabel(a.action)}</Td><Td>{a.summary}</Td><Td className="text-xs">{a.ip}</Td></tr>)}</tbody></TableWrap><Pagination page={page} pageSize={50} total={q.data.total} onPage={setPage} /></>}</Card>
    <Modal open={!!sel} onClose={() => setSel(null)} wide title="Chi tiết bản ghi">{sel && <div className="space-y-2 text-sm"><p><b>{auditActionLabel(sel.action)}</b> <span className="font-mono text-xs text-muted-foreground">({sel.action})</span> · {sel.actorName ?? 'Hệ thống'} · {fmtDateTime(sel.createdAt)}</p><p>{sel.summary}</p><div className="grid grid-cols-1 gap-2 md:grid-cols-2"><div><p className="mb-1 text-xs font-semibold text-muted-foreground">Trước</p><pre className="max-h-72 overflow-auto rounded bg-muted p-2 text-xs">{sel.before ? JSON.stringify(sel.before, null, 2) : '—'}</pre></div><div><p className="mb-1 text-xs font-semibold text-muted-foreground">Sau</p><pre className="max-h-72 overflow-auto rounded bg-muted p-2 text-xs">{sel.after ? JSON.stringify(sel.after, null, 2) : '—'}</pre></div></div><p className="text-xs text-muted-foreground">{sel.userAgent}</p></div>}</Modal></div>;
}
