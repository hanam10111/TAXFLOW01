'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, Send } from 'lucide-react';
import { api, download } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Badge, Button, Drawer, Empty, ErrorBox, Spinner, Tag, Textarea } from '@/components/ui';
import { cn, fmtDate, fmtDateTime } from '@/lib/utils';

/** Phía nhân viên: xem nội dung yêu cầu, trao đổi với khách và tài liệu khách gửi kèm. */
export function RequestThread({ id, onClose }: { id: string | null; onClose: () => void }) {
  return <Drawer open={!!id} onClose={onClose} title="Chi tiết yêu cầu" width="sm:max-w-xl">{id && <Body key={id} id={id} />}</Drawer>;
}

function Body({ id }: { id: string }) {
  const { can } = useAuth(); const qc = useQueryClient(); const [body, setBody] = useState(''); const [wait, setWait] = useState(false);
  const q = useQuery({ queryKey: ['request-thread', id], queryFn: () => api<any>(`/client-requests/${id}`), refetchInterval: 60_000 });
  const send = useMutation({ mutationFn: () => api(`/client-requests/${id}/messages`, { body: { body, waitClient: wait } }), onSuccess: () => { setBody(''); setWait(false); ['request-thread', 'requests', 'company-requests'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); }, onError: (e: any) => toast.error(e.message) });
  if (q.isLoading) return <Spinner />; if (q.error) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const r = q.data;
  return <div className="space-y-4 text-sm">
    <div><p className="text-xs text-muted-foreground">{r.code} · {r.company.name} · {r.requesterName}{r.deadline ? ` · hạn ${fmtDate(r.deadline)}` : ''}</p><h3 className="font-semibold">{r.title}</h3>{r.content && <p className="mt-1 whitespace-pre-wrap break-words">{r.content}</p>}</div>
    <section aria-label="Trao đổi"><h4 className="mb-2 text-xs font-semibold text-muted-foreground">Trao đổi</h4>
      {!r.messages.length ? <Empty title="Chưa có trao đổi" /> : <ul className="space-y-2">{r.messages.map((m: any) => <li key={m.id} className={cn('max-w-[90%] rounded-lg border p-2.5', m.fromClient ? 'bg-muted/50' : 'ml-auto bg-primary/10')}><p className="text-xs text-muted-foreground"><b className="text-foreground">{m.authorName}</b>{m.fromClient && ' (khách)'} · {fmtDateTime(m.createdAt)}</p><p className="mt-1 whitespace-pre-wrap break-words">{m.body}</p></li>)}</ul>}
    </section>
    {can('request:manage') && <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (body.trim()) send.mutate(); }}>
      <Textarea rows={3} maxLength={5000} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Trả lời khách…" aria-label="Trả lời khách" />
      <label className="flex items-center gap-2"><input type="checkbox" checked={wait} onChange={(e) => setWait(e.target.checked)} />Chuyển sang “Chờ khách hàng” (khách cần bổ sung)</label>
      <Button type="submit" loading={send.isPending} disabled={!body.trim()}><Send className="h-4 w-4" />Gửi trả lời</Button>
      {!r.portalUsers && <p className="text-xs text-muted-foreground">Doanh nghiệp này chưa có tài khoản Cổng khách hàng đang dùng, nên khách chưa đọc được trả lời. <Link href={`/companies/${r.company.id}?tab=portal`} className="text-primary underline">Mời tại đây</Link>.</p>}
    </form>}
    <section aria-label="Tài liệu kèm theo"><h4 className="mb-2 text-xs font-semibold text-muted-foreground">Tài liệu kèm theo</h4>
      {!r.documents.length ? <p className="text-muted-foreground">Chưa có tài liệu.</p> : <ul className="divide-y rounded-md border">{r.documents.map((d: any) => <li key={d.id} className="flex items-center gap-2 px-3 py-2"><span className="min-w-0 flex-1 break-all">{d.name}<span className="block text-xs text-muted-foreground">{fmtDateTime(d.createdAt)}</span></span>{d.status === 'NEEDS_CONFIRMATION' ? <Link href="/documents?status=NEEDS_CONFIRMATION"><Tag tone="warn">Cần xác nhận</Tag></Link> : <Badge>Đã xác nhận</Badge>}{can('document:download') && <Button size="sm" variant="ghost" aria-label={`Tải ${d.name}`} onClick={() => download(`/documents/${d.id}/download`, d.name).catch((e) => toast.error(e.message))}><Download className="h-4 w-4" /></Button>}</li>)}</ul>}
    </section>
  </div>;
}
