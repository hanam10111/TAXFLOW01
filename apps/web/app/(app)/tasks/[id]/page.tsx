'use client';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, CheckCircle2, Circle, CircleDashed, Download, Lock, Pin, Plus, Trash2 } from 'lucide-react';
import { api, download } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Breadcrumbs, Badge, Button, Card, CardHeader, Confirm, ErrorBox, Field, Input, Modal, PageHeader, PrintButton, Select, Spinner, Tabs, Textarea, Empty } from '@/components/ui';
import { Uploader } from '@/components/uploader';
import { DeadlineText, StatusBadge, priorityLabel, useEmployees } from '@/lib/hooks';
import { cn, fmtBytes, fmtDate, fmtDateTime } from '@/lib/utils';

const ITEM_NEXT: Record<string, string> = { TODO: 'DONE', IN_PROGRESS: 'DONE', DONE: 'TODO', NOT_APPLICABLE: 'TODO' };
const EVENT_LABEL: Record<string, string> = { CREATED: 'Tạo công việc', ASSIGNED: 'Giao việc', STATUS: 'Đổi trạng thái', COMMENT: 'Bình luận', UPDATED: 'Cập nhật', DEADLINE: 'Đổi deadline', DOCUMENT: 'Tài liệu', CHECKLIST: 'Checklist' };

export default function TaskDetail() {
  const { id } = useParams<{ id: string }>(); const router = useRouter(); const qc = useQueryClient(); const { me, can } = useAuth(); const emps = useEmployees();
  const [tab, setTab] = useState('checklist'); const [trans, setTrans] = useState<any>(null); const [note, setNote] = useState(''); const [edit, setEdit] = useState(false); const [del, setDel] = useState(false);
  const task = useQuery({ queryKey: ['task', id], queryFn: () => api<any>(`/tasks/${id}`) });
  const docs = useQuery({ queryKey: ['documents', 'task', id], queryFn: () => api<any>(`/documents?taskId=${id}&pageSize=100`) });
  const comments = useQuery({ queryKey: ['task', id, 'comments'], queryFn: () => api<any[]>(`/tasks/${id}/comments`), enabled: tab === 'comments' });
  const timeline = useQuery({ queryKey: ['task', id, 'timeline'], queryFn: () => api<any[]>(`/tasks/${id}/timeline`), enabled: tab === 'timeline' });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['task', id] }); qc.invalidateQueries({ queryKey: ['tasks'] }); qc.invalidateQueries({ queryKey: ['documents'] }); };
  const status = useMutation({ mutationFn: (v: { to: string; note?: string }) => api(`/tasks/${id}/status`, { body: { ...v, version: task.data.version } }), onSuccess: () => { toast.success('Đã cập nhật trạng thái.'); setTrans(null); setNote(''); refresh(); }, onError: (e: any) => { toast.error(e.message); refresh(); } });
  const item = useMutation({ mutationFn: (v: { id: string; status: string }) => api(`/checklist-items/${v.id}`, { method: 'PUT', body: { status: v.status } }), onSuccess: refresh, onError: (e: any) => toast.error(e.message) });
  const remove = useMutation({ mutationFn: () => api(`/tasks/${id}`, { method: 'DELETE' }), onSuccess: () => { toast.success('Đã chuyển công việc vào thùng rác.'); qc.invalidateQueries({ queryKey: ['tasks'] }); router.replace('/tasks'); }, onError: (e: any) => toast.error(e.message) });

  if (task.isLoading) return <Spinner />;
  if (task.error) return <ErrorBox error={task.error} retry={() => task.refetch()} />;
  const t = task.data; const done = ['COMPLETED', 'LOCKED', 'CANCELLED'].includes(t.status); const locked = t.status === 'LOCKED' || t.company.isLocked;
  const allItems = t.checklists.flatMap((c: any) => c.items);
  return <div>
    <Breadcrumbs items={[{ label: 'Công việc', href: '/tasks' }, { label: t.code ?? t.title }]} />
    <PageHeader title={t.title} sub={<span className="flex flex-wrap items-center gap-x-3 gap-y-1"><span>{t.code}</span><Link href={`/companies/${t.company.id}`} className="text-primary hover:underline">{t.company.name}</Link><span>{t.period.label}</span>{t.obligation && <span title={`Tạo từ nghĩa vụ thuế ${t.obligation.ruleStatus === 'CONFIRMED' ? 'đã xác nhận' : ''}`}>Nghĩa vụ: <Link href={`/companies/${t.company.id}?tab=obligations`} className="text-primary hover:underline">{t.obligation.name}</Link></span>}<Badge className="bg-muted text-muted-foreground">{t.taskType.name}</Badge></span>} actions={<><PrintButton />
      {can('task:update') && !locked && <Button variant="secondary" onClick={() => setEdit(true)}>Chỉnh sửa</Button>}
      {can('task:delete') && !locked && <Button variant="ghost" onClick={() => setDel(true)} aria-label="Xóa công việc"><Trash2 className="h-4 w-4" /></Button>}</>} />
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        <Card className="p-4"><div className="flex flex-wrap items-center gap-3"><StatusBadge status={t.status} />{locked && <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Lock className="h-3 w-3" />Đã khóa</span>}<span className={cn('text-sm', t.priority === 'URGENT' && 'font-semibold text-danger')}>Ưu tiên: {priorityLabel(t.priority)}</span><span className="text-sm">Deadline: <DeadlineText deadline={t.deadline} daysLeft={t.daysLeft} overdue={t.overdue} done={done} /></span><span className="text-sm text-muted-foreground">Tiến độ {t.progress}%</span></div>
          <div className="mt-3 h-1.5 overflow-hidden rounded bg-muted"><div className="h-full bg-primary" style={{ width: `${t.progress}%` }} /></div>
          {t.docs.missing.length > 0 && !done && <p className="mt-3 flex items-start gap-2 rounded-md bg-warn/10 p-2 text-sm text-warn"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />Thiếu hồ sơ bắt buộc: {t.docs.missing.map((m: any) => m.label).join(', ')}. Cần đủ hồ sơ trước khi hoàn thành.</p>}
          {t.transitions.length > 0 && !locked && <div className="mt-3 flex flex-wrap gap-2">{t.transitions.map((x: any) => <Button key={x.to} size="sm" variant={x.to === 'CANCELLED' ? 'ghost' : x.to === 'COMPLETED' ? 'primary' : 'secondary'} onClick={() => (x.requireNote ? (setTrans(x), setNote('')) : status.mutate({ to: x.to }))} loading={status.isPending && status.variables?.to === x.to}>{x.label}</Button>)}</div>}
          {t.transitions.length === 0 && !done && <p className="mt-3 text-xs text-muted-foreground">Bạn không có thao tác chuyển trạng thái nào ở bước này (đang chờ người khác xử lý hoặc không đủ quyền).</p>}
          {t.description && <p className="mt-3 whitespace-pre-wrap text-sm">{t.description}</p>}</Card>
        <Card><div className="px-4 pt-2"><Tabs value={tab} onChange={setTab} tabs={[{ key: 'checklist', label: 'Checklist', count: allItems.length }, { key: 'docs', label: 'Hồ sơ', count: docs.data?.total }, { key: 'comments', label: 'Bình luận' }, { key: 'timeline', label: 'Lịch sử' }]} /></div>
          {tab === 'checklist' && <div className="p-4">{!t.checklists.length ? <Empty title="Chưa có checklist" /> : t.checklists.map((c: any) => <div key={c.id} className="mb-4"><p className="mb-1 text-sm font-semibold">{c.name} <span className="font-normal text-muted-foreground">({c.items.filter((i: any) => i.status === 'DONE').length}/{c.items.length})</span></p><ul className="space-y-0.5">{c.items.map((i: any) => <li key={i.id}><button disabled={!can('checklist:update') || locked || item.isPending} onClick={() => item.mutate({ id: i.id, status: ITEM_NEXT[i.status] })} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted disabled:opacity-60">{i.status === 'DONE' ? <CheckCircle2 className="h-4 w-4 shrink-0 text-success" /> : i.status === 'IN_PROGRESS' ? <CircleDashed className="h-4 w-4 shrink-0 text-primary" /> : <Circle className="h-4 w-4 shrink-0 text-muted-foreground" />}<span className={cn(i.status === 'DONE' && 'text-muted-foreground line-through')}>{i.title}</span></button></li>)}</ul><AddItem checklistId={c.id} onDone={refresh} disabled={!can('checklist:update') || locked} /></div>)}</div>}
          {tab === 'docs' && <div className="space-y-4 p-4">
            {t.requiredDocs.length > 0 && <div><p className="mb-1 text-sm font-semibold">Hồ sơ bắt buộc</p><ul className="space-y-1 text-sm">{t.requiredDocs.map((r: any) => { const miss = t.docs.missing.some((m: any) => m.categoryId === r.categoryId); return <li key={r.id} className="flex items-center gap-2">{miss ? <AlertTriangle className="h-4 w-4 text-warn" /> : <CheckCircle2 className="h-4 w-4 text-success" />}{r.label}{!r.isMandatory && <span className="text-xs text-muted-foreground">(tùy chọn)</span>}<span className={cn('ml-auto text-xs', miss ? 'text-warn' : 'text-success')}>{miss ? 'Còn thiếu' : 'Đã có'}</span></li>; })}</ul></div>}
            {can('document:upload') && !locked && <Uploader ctx={{ companyId: t.companyId, periodId: t.periodId, taskId: t.id }} compact hint="Hệ thống tự phân loại; file độ tin cậy thấp sẽ vào mục CẦN XÁC NHẬN." />}
            {docs.isLoading ? <Spinner /> : !docs.data?.items.length ? <Empty title="Chưa có tài liệu cho công việc này" /> : <ul className="divide-y rounded-md border">{docs.data.items.map((d: any) => <li key={d.id} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm"><div className="min-w-0 flex-1"><p className="truncate font-medium">{d.name}</p><p className="text-xs text-muted-foreground">{d.category?.name ?? 'Chưa phân loại'} · v{d.currentVersion} · {d.size ? fmtBytes(d.size) : ''} · {fmtDateTime(d.createdAt)}</p></div>{d.status === 'NEEDS_CONFIRMATION' && <Badge className="bg-warn/15 text-warn">CẦN XÁC NHẬN</Badge>}{can('document:download') && <Button size="sm" variant="ghost" aria-label={`Tải ${d.name}`} onClick={() => download(`/documents/${d.id}/download`, d.name).catch((e) => toast.error(e.message))}><Download className="h-4 w-4" /></Button>}</li>)}</ul>}</div>}
          {tab === 'comments' && <Comments taskId={t.id} q={comments} meId={me!.id} locked={locked} />}
          {tab === 'timeline' && <div className="p-4">{timeline.isLoading ? <Spinner /> : <ol className="space-y-3 border-l pl-4">{timeline.data?.map((e) => <li key={e.id} className="relative text-sm"><span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-primary" /><p><b>{EVENT_LABEL[e.type] ?? e.type}</b>{e.from && e.to && e.type === 'STATUS' ? `: ${e.from} → ${e.to}` : ''} <span className="text-muted-foreground">— {e.actorName}</span></p>{e.note && <p className="text-muted-foreground">{e.note}</p>}<p className="text-xs text-muted-foreground">{fmtDateTime(e.createdAt)}</p></li>)}</ol>}</div>}
        </Card>
      </div>
      <Card className="h-fit"><CardHeader title="Thông tin" /><dl className="divide-y text-sm">
        {([['Người thực hiện', t.assignee?.fullName ?? 'Chưa giao'], ['Người kiểm tra', t.reviewer?.fullName ?? '—'], ['Người phê duyệt', t.approver?.fullName ?? '—'], ['Người giao', t.assigner?.fullName ?? '—'], ['Ngày giao', fmtDate(t.assignedDate)], ['Deadline', fmtDate(t.deadline)], ['Hoàn thành lúc', t.completedAt ? fmtDateTime(t.completedAt) : '—'], ['Mã số thuế', t.company.taxCode]] as [string, string][]).map(([k, v]) => <div key={k} className="flex justify-between gap-3 px-4 py-2"><dt className="text-muted-foreground">{k}</dt><dd className="text-right font-medium">{v}</dd></div>)}
        {t.tags.length > 0 && <div className="flex flex-wrap gap-1 px-4 py-2">{t.tags.map((x: any) => <Badge key={x.id} className="bg-primary/10 text-primary">{x.name}</Badge>)}</div>}</dl></Card>
    </div>
    <Modal open={!!trans} onClose={() => setTrans(null)} title={trans?.label ?? ''} footer={<><Button variant="secondary" onClick={() => setTrans(null)}>Hủy</Button><Button loading={status.isPending} disabled={!note.trim()} onClick={() => status.mutate({ to: trans.to, note })}>Xác nhận</Button></>}><Field label="Lý do / ghi chú" required>{(i) => <Textarea id={i} rows={3} value={note} onChange={(e) => setNote(e.target.value)} autoFocus />}</Field></Modal>
    <EditModal open={edit} onClose={() => setEdit(false)} t={t} emps={emps.data ?? []} onDone={refresh} />
    <Confirm open={del} onClose={() => setDel(false)} danger title="Xóa công việc" message="Công việc sẽ được chuyển vào thùng rác và có thể khôi phục." confirmLabel="Chuyển vào thùng rác" loading={remove.isPending} onConfirm={() => remove.mutate()} />
  </div>;
}

function AddItem({ checklistId, onDone, disabled }: { checklistId: string; onDone: () => void; disabled?: boolean }) {
  const [v, setV] = useState('');
  const m = useMutation({ mutationFn: () => api(`/checklists/${checklistId}/items`, { body: { title: v } }), onSuccess: () => { setV(''); onDone(); }, onError: (e: any) => toast.error(e.message) });
  if (disabled) return null;
  return <form className="mt-1 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (v.trim()) m.mutate(); }}><Input value={v} onChange={(e) => setV(e.target.value)} placeholder="Thêm mục checklist…" maxLength={500} aria-label="Mục checklist mới" /><Button type="submit" size="md" variant="secondary" aria-label="Thêm mục checklist" loading={m.isPending} disabled={!v.trim()}><Plus className="h-4 w-4" /></Button></form>;
}

function Comments({ taskId, q, meId, locked }: { taskId: string; q: any; meId: string; locked: boolean }) {
  const { can } = useAuth(); const qc = useQueryClient(); const [body, setBody] = useState(''); const [reply, setReply] = useState<string | null>(null);
  const done = () => qc.invalidateQueries({ queryKey: ['task', taskId, 'comments'] });
  const add = useMutation({ mutationFn: () => api(`/tasks/${taskId}/comments`, { body: { body, parentId: reply ?? undefined } }), onSuccess: () => { setBody(''); setReply(null); done(); }, onError: (e: any) => toast.error(e.message) });
  const del = useMutation({ mutationFn: (id: string) => api(`/comments/${id}`, { method: 'DELETE' }), onSuccess: done, onError: (e: any) => toast.error(e.message) });
  const pin = useMutation({ mutationFn: (id: string) => api(`/comments/${id}/pin`, { method: 'POST' }), onSuccess: done, onError: (e: any) => toast.error(e.message) });
  const one = (c: any, reply?: boolean) => <div key={c.id} className={cn('rounded-md border p-3 text-sm', reply && 'ml-6 mt-2')}><div className="flex items-center gap-2 text-xs text-muted-foreground"><b className="text-foreground">{c.author.fullName}</b>{fmtDateTime(c.createdAt)}{c.isPinned && <Pin className="h-3 w-3" />}<span className="ml-auto flex gap-2">{!reply && can('comment:create') && !locked && <button className="hover:text-primary" onClick={() => setReply(c.id)}>Trả lời</button>}{can('comment:moderate') && !reply && <button className="hover:text-primary" onClick={() => pin.mutate(c.id)}>{c.isPinned ? 'Bỏ ghim' : 'Ghim'}</button>}{!c.deleted && (c.author.id === meId || can('comment:moderate')) && <button className="hover:text-danger" onClick={() => del.mutate(c.id)}>Xóa</button>}</span></div><p className={cn('mt-1 whitespace-pre-wrap', c.deleted && 'italic text-muted-foreground')}>{c.body}</p></div>;
  return <div className="space-y-3 p-4">{q.isLoading ? <Spinner /> : !q.data?.length ? <Empty title="Chưa có bình luận" hint="Dùng @[tên] để nhắc người liên quan." /> : q.data.map((c: any) => <div key={c.id}>{one(c)}{c.replies.map((r: any) => one(r, true))}</div>)}
    {can('comment:create') && !locked && <form onSubmit={(e) => { e.preventDefault(); if (body.trim()) add.mutate(); }} className="space-y-2">{reply && <p className="text-xs text-muted-foreground">Đang trả lời bình luận · <button type="button" className="text-primary" onClick={() => setReply(null)}>hủy</button></p>}<Textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Viết bình luận…" aria-label="Nội dung bình luận" /><Button type="submit" loading={add.isPending} disabled={!body.trim()}>Gửi</Button></form>}</div>;
}

function EditModal({ open, onClose, t, emps, onDone }: { open: boolean; onClose: () => void; t: any; emps: any[]; onDone: () => void }) {
  const [f, setF] = useState<any>(null); const [err, setErr] = useState('');
  const cur = f ?? { title: t.title, deadline: t.deadline.slice(0, 10), priority: t.priority, assigneeId: t.assigneeId ?? '', reviewerId: t.reviewerId ?? '', approverId: t.approverId ?? '', description: t.description ?? '', reason: '' };
  const set = (k: string, v: any) => setF({ ...cur, [k]: v });
  const m = useMutation({ mutationFn: () => api(`/tasks/${t.id}`, { method: 'PUT', body: { title: cur.title, deadline: cur.deadline, priority: cur.priority, assigneeId: cur.assigneeId || null, reviewerId: cur.reviewerId || null, approverId: cur.approverId || null, description: cur.description, reason: cur.reason || undefined, version: t.version } }), onSuccess: () => { toast.success('Đã lưu thay đổi.'); setF(null); onDone(); onClose(); }, onError: (e: any) => setErr(e.message) });
  const dl = cur.deadline !== t.deadline.slice(0, 10);
  const sel = (k: string) => <Select value={cur[k]} onChange={(e) => set(k, e.target.value)}><option value="">— Không —</option>{emps.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</Select>;
  return <Modal open={open} onClose={() => { setF(null); onClose(); }} title="Chỉnh sửa công việc" wide footer={<><Button variant="secondary" onClick={() => { setF(null); onClose(); }}>Hủy</Button><Button loading={m.isPending} onClick={() => { setErr(''); m.mutate(); }}>Lưu</Button></>}>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><div className="sm:col-span-2"><Field label="Tiêu đề">{(i) => <Input id={i} value={cur.title} onChange={(e) => set('title', e.target.value)} />}</Field></div>
      <Field label="Deadline">{(i) => <Input id={i} type="date" value={cur.deadline} onChange={(e) => set('deadline', e.target.value)} />}</Field>
      <Field label="Ưu tiên">{(i) => <Select id={i} value={cur.priority} onChange={(e) => set('priority', e.target.value)}><option value="LOW">Thấp</option><option value="NORMAL">Bình thường</option><option value="HIGH">Cao</option><option value="URGENT">Khẩn cấp</option></Select>}</Field>
      {emps.length > 0 && <><Field label="Người thực hiện">{() => sel('assigneeId')}</Field><Field label="Người kiểm tra">{() => sel('reviewerId')}</Field><Field label="Người phê duyệt">{() => sel('approverId')}</Field></>}
      {dl && <Field label="Lý do đổi deadline" hint="Được ghi vào nhật ký.">{(i) => <Input id={i} value={cur.reason} onChange={(e) => set('reason', e.target.value)} />}</Field>}
      <div className="sm:col-span-2"><Field label="Mô tả">{(i) => <Textarea id={i} rows={3} value={cur.description} onChange={(e) => set('description', e.target.value)} />}</Field></div></div>
    {err && <p role="alert" className="mt-3 rounded-md border border-danger/40 bg-danger/10 p-2 text-sm text-danger">{err}</p>}</Modal>;
}
