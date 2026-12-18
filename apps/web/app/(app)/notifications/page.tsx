'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CheckCheck, Star, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button, Card, Empty, ErrorBox, PageHeader, Pagination, Select, Spinner, Tabs } from '@/components/ui';
import { cn, fmtDateTime, qs } from '@/lib/utils';

const CAT: Record<string, string> = { TASK: 'Công việc', DEADLINE: 'Deadline', DOCUMENT: 'Tài liệu', APPROVAL: 'Phê duyệt', SYSTEM: 'Hệ thống' };
export default function NotificationsPage() {
  const router = useRouter(); const qc = useQueryClient(); const { me, reload } = useAuth();
  const [filter, setFilter] = useState('all'); const [category, setCategory] = useState(''); const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['notif-page', filter, category, page], queryFn: () => api<any>(`/notifications${qs({ filter, category, page, pageSize: 25 })}`), placeholderData: (p) => p });
  const inv = () => ['notif-page', 'notif-count', 'notif-list'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const readAll = useMutation({ mutationFn: () => api('/notifications/read-all', { method: 'POST' }), onSuccess: () => { toast.success('Đã đánh dấu đã đọc tất cả.'); inv(); } });
  const star = useMutation({ mutationFn: (v: { id: string; on: boolean }) => api(`/notifications/${v.id}/important`, { method: 'PATCH', body: { isImportant: v.on } }), onSuccess: inv });
  const del = useMutation({ mutationFn: (id: string) => api(`/notifications/${id}`, { method: 'DELETE' }), onSuccess: inv, onError: (e: any) => toast.error(e.message) });
  const email = useMutation({ mutationFn: (on: boolean) => api('/notifications/preferences', { method: 'PUT', body: { emailNotifications: on } }), onSuccess: async () => { toast.success('Đã lưu tùy chọn email.'); await reload(); } });
  return <div>
    <PageHeader title="Trung tâm thông báo" sub={q.data ? `${q.data.unread} chưa đọc` : undefined} actions={<Button variant="secondary" onClick={() => readAll.mutate()} loading={readAll.isPending}><CheckCheck className="h-4 w-4" />Đọc tất cả</Button>} />
    <div className="mb-3 flex flex-wrap items-center gap-3"><Tabs value={filter} onChange={(k) => { setFilter(k); setPage(1); }} tabs={[{ key: 'all', label: 'Tất cả' }, { key: 'unread', label: 'Chưa đọc', count: q.data?.unread }, { key: 'important', label: 'Quan trọng' }]} />
      <Select className="ml-auto w-auto" aria-label="Loại thông báo" value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }}><option value="">Mọi loại</option>{Object.entries(CAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={(me?.preferences as any)?.emailNotifications !== false} onChange={(e) => email.mutate(e.target.checked)} />Nhận email thông báo</label></div>
    <Card>{q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : !q.data.items.length ? <Empty title="Không có thông báo" /> : <><ul className="divide-y">{q.data.items.map((n: any) => <li key={n.id} className={cn('flex items-start gap-3 px-4 py-3', !n.isRead && 'bg-primary/5')}><button className="min-w-0 flex-1 text-left" onClick={async () => { if (!n.isRead) { await api('/notifications/read', { body: { ids: [n.id] } }); inv(); } if (n.link) router.push(n.link); }}><p className="text-sm font-medium">{!n.isRead && <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-primary" />}{n.title}</p>{n.body && <p className="text-sm text-muted-foreground">{n.body}</p>}<p className="mt-0.5 text-xs text-muted-foreground">{CAT[n.category]} · {fmtDateTime(n.createdAt)}</p></button><Button size="sm" variant="ghost" aria-label={n.isImportant ? 'Bỏ đánh dấu quan trọng' : 'Đánh dấu quan trọng'} onClick={() => star.mutate({ id: n.id, on: !n.isImportant })}><Star className={cn('h-4 w-4', n.isImportant && 'fill-warn text-warn')} /></Button><Button size="sm" variant="ghost" aria-label="Xóa" onClick={() => del.mutate(n.id)}><Trash2 className="h-4 w-4" /></Button></li>)}</ul><Pagination page={page} pageSize={25} total={q.data.total} onPage={setPage} /></>}</Card>
  </div>;
}
