'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { papi } from '@/lib/platform-api';
import { fmtDateTime } from '@/lib/utils';
import { Button, Card, CardHeader, Empty, ErrorBox, Field, Modal, Select, Spinner, Tag, Textarea } from '@/components/ui';

const ST: Record<string, [string, 'info' | 'warn' | 'success' | 'neutral']> = { OPEN: ['Mới', 'info'], PENDING: ['Đang xử lý', 'warn'], RESOLVED: ['Đã giải quyết', 'success'], CLOSED: ['Đã đóng', 'neutral'] };

export function Tickets() {
  const [status, setStatus] = useState('OPEN'); const [open, setOpen] = useState<any | null>(null);
  const q = useQuery({ queryKey: ['platform', 'tickets', status], queryFn: () => papi<any[]>(`/tickets?take=100${status ? `&status=${status}` : ''}`) });
  return <Card><CardHeader title="Phiếu hỗ trợ khách gửi" actions={<Select aria-label="Lọc theo trạng thái" className="w-44" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Tất cả</option>{Object.entries(ST).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}</Select>} />
    {q.isError ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : !q.data ? <Spinner /> : !q.data.length ? <Empty title="Không có phiếu nào" /> : <ul className="divide-y">{q.data.map((t) => <li key={t.id}><button className="flex w-full flex-wrap items-center gap-2 px-4 py-3 text-left text-sm hover:bg-muted" onClick={() => setOpen(t)}>
      <Tag tone={ST[t.status]?.[1] ?? 'neutral'}>{ST[t.status]?.[0] ?? t.status}</Tag><span className="font-medium">{t.code} · {t.subject}</span><span className="ml-auto text-xs text-muted-foreground">{t.organizationName} · {fmtDateTime(t.updatedAt)}</span></button></li>)}</ul>}
    {open && <Ticket orgId={open.organizationId} id={open.id} onClose={() => setOpen(null)} />}
  </Card>;
}

function Ticket({ orgId, id, onClose }: { orgId: string; id: string; onClose: () => void }) {
  const qc = useQueryClient(); const [body, setBody] = useState(''); const [internal, setInternal] = useState(false); const [status, setStatus] = useState('');
  const q = useQuery({ queryKey: ['platform', 'ticket', id], queryFn: () => papi(`/organizations/${orgId}/tickets/${id}`) });
  const reply = useMutation({ mutationFn: () => papi(`/organizations/${orgId}/tickets/${id}/reply`, { body: { body, internal, ...(status ? { status } : {}) } }), onSuccess: () => { toast.success(internal ? 'Đã lưu ghi chú nội bộ.' : 'Đã gửi trả lời.'); setBody(''); setStatus(''); qc.invalidateQueries({ queryKey: ['platform'] }); }, onError: (e: any) => toast.error(e.message) });
  const t = q.data as any;
  return <Modal open wide onClose={onClose} title={t ? `${t.code} · ${t.subject}` : 'Phiếu hỗ trợ'}>
    {q.isError ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : !t ? <Spinner /> : <div className="space-y-3 text-sm">
      <p className="whitespace-pre-wrap rounded-md bg-muted p-3">{t.description}</p>
      {t.comments.map((c: any) => <div key={c.id} className="rounded-md border p-3"><p className="text-xs text-muted-foreground">{c.authorName} · {fmtDateTime(c.createdAt)} {c.internal && <Tag tone="warn">Ghi chú nội bộ – khách không thấy</Tag>}</p><p className="whitespace-pre-wrap">{c.body}</p></div>)}
      {t.status === 'CLOSED' ? <p className="text-muted-foreground">Phiếu đã đóng.</p> : <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); reply.mutate(); }}>
        <Field label="Trả lời" required>{(fid) => <Textarea id={fid} value={body} onChange={(e) => setBody(e.target.value)} required maxLength={5000} />}</Field>
        <div className="flex flex-wrap items-center gap-3"><label className="flex items-center gap-2"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} />Chỉ ghi chú nội bộ</label>
          <Select aria-label="Đổi trạng thái sau khi trả lời" className="w-52" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Trạng thái: tự động</option><option value="OPEN">Mới</option><option value="PENDING">Đang xử lý</option><option value="RESOLVED">Đã giải quyết</option></Select>
          <Button type="submit" className="ml-auto" loading={reply.isPending}>Gửi</Button></div>
      </form>}
    </div>}
  </Modal>;
}
