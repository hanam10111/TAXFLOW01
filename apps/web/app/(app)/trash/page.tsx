'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { RotateCcw, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button, Card, Confirm, Empty, ErrorBox, PageHeader, Pagination, Spinner, TableWrap, Tabs, Td, Th } from '@/components/ui';
import { fmtDateTime } from '@/lib/utils';

export default function TrashPage() {
  const { can } = useAuth(); const qc = useQueryClient(); const [type, setType] = useState('company'); const [page, setPage] = useState(1); const [purge, setPurge] = useState<any>(null);
  const q = useQuery({ queryKey: ['trash', type, page], queryFn: () => api<any>(`/trash?type=${type}&page=${page}&pageSize=25`), placeholderData: (p) => p });
  const inv = () => ['trash', 'companies', 'tasks', 'documents', 'lookup'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const restore = useMutation({ mutationFn: (id: string) => api('/trash/restore', { body: { type, id } }), onSuccess: () => { toast.success('Đã khôi phục.'); inv(); }, onError: (e: any) => toast.error(e.message) });
  const rm = useMutation({ mutationFn: (id: string) => api(`/trash/${type}/${id}`, { method: 'DELETE' }), onSuccess: () => { toast.success('Đã xóa vĩnh viễn.'); setPurge(null); inv(); }, onError: (e: any) => { toast.error(e.message); setPurge(null); } });
  return <div><PageHeader title="Thùng rác" sub="Mục bị xóa được giữ lại và có thể khôi phục. Xóa vĩnh viễn không thể hoàn tác." />
    <Tabs value={type} onChange={(k) => { setType(k); setPage(1); }} tabs={[{ key: 'company', label: 'Doanh nghiệp' }, { key: 'task', label: 'Công việc' }, { key: 'document', label: 'Tài liệu' }]} />
    <Card className="mt-3">{q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : !q.data.items.length ? <Empty title="Thùng rác trống" /> : <><TableWrap><thead><tr><Th>Mục</Th><Th>Thuộc</Th><Th>Xóa lúc</Th><Th /></tr></thead><tbody>{q.data.items.map((i: any) => <tr key={i.id} className="border-t"><Td><b>{i.code && `${i.code} · `}{i.label}</b></Td><Td>{i.sub ?? '—'}{i.blockedBy && <p className="text-xs text-warn">{i.blockedBy}</p>}</Td><Td className="text-xs">{fmtDateTime(i.deletedAt)}</Td><Td className="whitespace-nowrap text-right">{can('trash:restore') && <Button size="sm" variant="secondary" onClick={() => restore.mutate(i.id)} loading={restore.isPending && restore.variables === i.id}><RotateCcw className="h-3.5 w-3.5" />Khôi phục</Button>}{can('trash:purge') && <Button size="sm" variant="ghost" aria-label="Xóa vĩnh viễn" onClick={() => setPurge(i)}><Trash2 className="h-4 w-4" /></Button>}</Td></tr>)}</tbody></TableWrap><Pagination page={page} pageSize={25} total={q.data.total} onPage={setPage} /></>}</Card>
    <Confirm open={!!purge} onClose={() => setPurge(null)} danger title="Xóa vĩnh viễn" message={`Xóa vĩnh viễn "${purge?.label}"? Không thể khôi phục.`} confirmLabel="Xóa vĩnh viễn" loading={rm.isPending} onConfirm={() => rm.mutate(purge.id)} /></div>;
}
