'use client';
import { Suspense, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowLeft, Plus, Send } from 'lucide-react';
import { capi } from '@/lib/portal-api';
import { Button, Card, CardHeader, Empty, ErrorBox, Field, Input, Modal, PageHeader, Pagination, Segmented, Spinner, Textarea } from '@/components/ui';
import { PortalDocList, PortalUploader, RequestBadge } from '@/components/portal/common';
import { cn, fmtDate, fmtDateTime } from '@/lib/utils';

export default function PortalRequestsPage() { return <Suspense fallback={<Spinner />}><Requests /></Suspense>; }

function Requests() {
  const router = useRouter(); const id = useSearchParams().get('id');
  if (id) return <Detail id={id} back={() => router.push('/portal/requests')} />;
  return <List open={(x) => router.push(`/portal/requests?id=${x}`)} />;
}

function List({ open }: { open: (id: string) => void }) {
  const qc = useQueryClient(); const [view, setView] = useState<'open' | 'closed'>('open'); const [page, setPage] = useState(1);
  const [form, setForm] = useState<{ title: string; content: string } | null>(null); const [err, setErr] = useState('');
  const q = useQuery({ queryKey: ['portal-requests', view, page], queryFn: () => capi<any>(`/portal/requests?view=${view}&page=${page}`), placeholderData: (p) => p });
  const create = useMutation({ mutationFn: () => capi<any>('/portal/requests', { body: { title: form!.title, content: form!.content || undefined } }), onSuccess: (r) => { toast.success(`Đã gửi yêu cầu ${r.code}.`); setForm(null); qc.invalidateQueries({ queryKey: ['portal-requests'] }); open(r.id); }, onError: (e: any) => setErr(e.message) });
  return <div>
    <PageHeader title="Yêu cầu" sub="Trao đổi với đơn vị kế toán" actions={<Button onClick={() => { setErr(''); setForm({ title: '', content: '' }); }}><Plus className="h-4 w-4" />Gửi yêu cầu mới</Button>} />
    <div className="mb-3"><Segmented label="Lọc yêu cầu" value={view} onChange={(v) => { setView(v); setPage(1); }} options={[{ key: 'open', label: 'Đang mở' }, { key: 'closed', label: 'Đã đóng' }]} /></div>
    <Card>{q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : !q.data.items.length ? <Empty title={view === 'open' ? 'Không có yêu cầu đang mở' : 'Chưa có yêu cầu đã đóng'} /> : <>
      <ul className="divide-y">{q.data.items.map((r: any) => <li key={r.id}><button onClick={() => open(r.id)} className="flex w-full flex-wrap items-center gap-2 px-4 py-3 text-left text-sm hover:bg-muted/60"><span className="min-w-0 flex-1"><span className="block font-medium">{r.title}</span><span className="text-xs text-muted-foreground">{r.code} · {fmtDateTime(r.createdAt)}{r.deadline ? ` · hạn ${fmtDate(r.deadline)}` : ''}{r.messages ? ` · ${r.messages} trao đổi` : ''}</span></span><RequestBadge status={r.status} /></button></li>)}</ul>
      <Pagination page={page} pageSize={25} total={q.data.total} onPage={setPage} /></>}</Card>
    <Modal open={!!form} onClose={() => setForm(null)} title="Gửi yêu cầu mới" footer={<><Button variant="secondary" onClick={() => setForm(null)}>Hủy</Button><Button loading={create.isPending} disabled={(form?.title.trim().length ?? 0) < 2} onClick={() => { setErr(''); create.mutate(); }}>Gửi</Button></>}>
      {form && <div className="space-y-3"><Field label="Tiêu đề" required>{(i) => <Input id={i} value={form.title} maxLength={300} onChange={(e) => setForm({ ...form, title: e.target.value })} />}</Field><Field label="Nội dung">{(i) => <Textarea id={i} rows={5} maxLength={5000} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} />}</Field>{err && <p role="alert" className="text-sm text-danger">{err}</p>}</div>}
    </Modal>
  </div>;
}

function Detail({ id, back }: { id: string; back: () => void }) {
  const qc = useQueryClient(); const [body, setBody] = useState('');
  const q = useQuery({ queryKey: ['portal-request', id], queryFn: () => capi<any>(`/portal/requests/${id}`), refetchInterval: 60_000 });
  const send = useMutation({ mutationFn: () => capi(`/portal/requests/${id}/messages`, { body: { body } }), onSuccess: () => { setBody(''); ['portal-request', 'portal-requests', 'portal-overview'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); }, onError: (e: any) => toast.error(e.message) });
  if (q.isLoading) return <Spinner />; if (q.error) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const r = q.data; const closed = r.status === 'DONE' || r.status === 'CANCELLED';
  return <div className="space-y-4">
    <Button variant="ghost" size="sm" onClick={back}><ArrowLeft className="h-4 w-4" />Tất cả yêu cầu</Button>
    <PageHeader title={r.title} sub={<span className="flex flex-wrap items-center gap-2">{r.code} · {fmtDateTime(r.createdAt)}{r.deadline && <span>· hạn {fmtDate(r.deadline)}</span>}<RequestBadge status={r.status} /></span>} />
    {r.content && <Card className="p-4 text-sm"><p className="whitespace-pre-wrap">{r.content}</p></Card>}
    <Card><CardHeader title="Trao đổi" />
      {!r.messages.length ? <Empty title="Chưa có trao đổi" /> : <ul className="space-y-3 p-4">{r.messages.map((m: any) => <li key={m.id} className={cn('max-w-[85%] rounded-lg border p-3 text-sm', m.fromClient ? 'ml-auto bg-primary/10' : 'bg-muted/50')}><p className="text-xs text-muted-foreground"><b className="text-foreground">{m.authorName}</b> · {fmtDateTime(m.createdAt)}</p><p className="mt-1 whitespace-pre-wrap break-words">{m.body}</p></li>)}</ul>}
      {!closed ? <form className="space-y-2 border-t p-4" onSubmit={(e) => { e.preventDefault(); if (body.trim()) send.mutate(); }}><Textarea rows={3} maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Nhập nội dung trả lời…" aria-label="Nội dung trả lời" /><Button type="submit" loading={send.isPending} disabled={!body.trim()}><Send className="h-4 w-4" />Gửi</Button></form> : <p className="border-t p-4 text-sm text-muted-foreground">Yêu cầu đã đóng. Nếu cần hỗ trợ thêm, hãy gửi yêu cầu mới.</p>}
    </Card>
    <Card><CardHeader title="Tài liệu kèm theo" />{r.documents.length ? <PortalDocList items={r.documents} /> : <Empty title="Chưa có tài liệu" />}{!closed && <div className="border-t p-4"><PortalUploader requestId={r.id} /></div>}</Card>
  </div>;
}
