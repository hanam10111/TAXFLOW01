'use client';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import Link from 'next/link';
import { CheckCircle2, Circle, Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Badge, Button, Card, CardHeader, Confirm, Drawer, Empty, ErrorBox, Field, Input, Modal, PageHeader, Pagination, Select, Spinner, Tabs, TableWrap, Td, Textarea, Th } from '@/components/ui';
import { useDebounced } from '@/lib/hooks';
import { fmtDateTime, qs } from '@/lib/utils';

const ST: Record<string, string> = { OPEN: 'Mới', PENDING: 'Chờ phản hồi', RESOLVED: 'Đã giải quyết', CLOSED: 'Đã đóng' };
const PR: Record<string, string> = { LOW: 'Thấp', NORMAL: 'Bình thường', HIGH: 'Cao', URGENT: 'Khẩn' };
const CAT: Record<string, string> = { QUESTION: 'Câu hỏi', ERROR: 'Báo lỗi', FEATURE: 'Đề xuất tính năng', BILLING: 'Thanh toán / gói', OTHER: 'Khác' };

export default function SupportPage() {
  const sp = useSearchParams(); const [tab, setTab] = useState(sp.get('tab') === 'kb' ? 'kb' : 'tickets');
  return <div className="space-y-4">
    <PageHeader title="Hỗ trợ" sub="Gửi phiếu hỗ trợ, tra cứu hướng dẫn và theo dõi các bước bắt đầu sử dụng." />
    <Onboarding />
    <Tabs tabs={[{ key: 'tickets', label: 'Phiếu hỗ trợ' }, { key: 'kb', label: 'Hướng dẫn' }]} value={tab} onChange={setTab} />
    {tab === 'tickets' ? <Tickets openId={sp.get('ticket')} /> : <Kb />}
  </div>;
}

function Onboarding() {
  const q = useQuery({ queryKey: ['onboarding'], queryFn: () => api<any>('/support/onboarding') });
  if (!q.data || q.data.done >= q.data.total) return null;
  return <Card><CardHeader title="Bắt đầu sử dụng" sub={`${q.data.done}/${q.data.total} bước hoàn tất`} />
    <ul className="divide-y">{q.data.steps.map((s: any) => <li key={s.key} className="flex items-center gap-2 px-4 py-2 text-sm">{s.done ? <CheckCircle2 className="h-4 w-4 text-success" aria-label="Đã xong" /> : <Circle className="h-4 w-4 text-muted-foreground" aria-label="Chưa làm" />}<span className={s.done ? 'text-muted-foreground line-through' : ''}>{s.title}</span>{!s.done && <Link href={s.href} className="ml-auto text-primary underline">Làm ngay</Link>}</li>)}</ul></Card>;
}

function Tickets({ openId }: { openId: string | null }) {
  const { can } = useAuth(); const manage = can('support:manage'); const qc = useQueryClient();
  const [status, setStatus] = useState(''); const [q, setQ] = useState(''); const dq = useDebounced(q); const [page, setPage] = useState(1); const [mine, setMine] = useState(false);
  const [form, setForm] = useState<any>(null); const [sel, setSel] = useState<string | null>(openId);
  useEffect(() => setSel(openId), [openId]);
  const list = useQuery({ queryKey: ['tickets', status, dq, page, mine], queryFn: () => api<any>(`/support/tickets${qs({ status, q: dq, page, pageSize: 20, mine: mine ? 1 : undefined })}`), placeholderData: (p) => p });
  const create = useMutation({ mutationFn: () => api<any>('/support/tickets', { method: 'POST', body: { subject: form.subject, description: form.description, category: form.category, priority: form.priority } }), onSuccess: (t) => { toast.success(`Đã gửi phiếu ${t.code}.`); setForm(null); qc.invalidateQueries({ queryKey: ['tickets'] }); setSel(t.id); }, onError: (e: any) => toast.error(e.message) });
  return <div className="space-y-3">
    <Card className="flex flex-wrap items-center gap-2 p-3">
      <Input className="w-full sm:w-64" aria-label="Tìm phiếu" placeholder="Tìm mã hoặc tiêu đề…" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
      <Select aria-label="Lọc trạng thái" className="w-44" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}><option value="">Mọi trạng thái</option>{Object.entries(ST).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      {manage && <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={mine} onChange={(e) => { setMine(e.target.checked); setPage(1); }} />Chỉ phiếu của tôi</label>}
      <Button className="ml-auto" onClick={() => setForm({ subject: '', description: '', category: 'QUESTION', priority: 'NORMAL' })}><Plus className="h-4 w-4" />Gửi phiếu hỗ trợ</Button>
    </Card>
    <Card>{list.isLoading ? <Spinner /> : list.error ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : !list.data.items.length ? <Empty title="Chưa có phiếu hỗ trợ" hint="Gặp vấn đề hoặc cần hướng dẫn? Hãy gửi phiếu, chúng tôi sẽ phản hồi tại đây." /> :
      <TableWrap label="Danh sách phiếu hỗ trợ"><table className="w-full text-sm"><thead><tr><Th>Mã</Th><Th>Tiêu đề</Th><Th>Loại</Th><Th>Ưu tiên</Th><Th>Trạng thái</Th>{manage && <Th>Người gửi</Th>}<Th>Cập nhật</Th></tr></thead><tbody>
        {list.data.items.map((t: any) => <tr key={t.id} className="border-t"><Td className="font-mono">{t.code}</Td><Td><button className="text-left text-primary underline-offset-2 hover:underline" onClick={() => setSel(t.id)}>{t.subject}</button></Td><Td>{CAT[t.category]}</Td><Td>{PR[t.priority]}</Td><Td><Badge>{ST[t.status]}</Badge></Td>{manage && <Td>{t.requesterName}</Td>}<Td>{fmtDateTime(t.updatedAt)}</Td></tr>)}
      </tbody></table></TableWrap>}
      {list.data && <Pagination page={page} pageSize={20} total={list.data.total} onPage={setPage} />}</Card>
    <Modal open={!!form} onClose={() => setForm(null)} title="Gửi phiếu hỗ trợ" footer={<><Button variant="secondary" onClick={() => setForm(null)}>Hủy</Button><Button loading={create.isPending} disabled={!form || form.subject.trim().length < 3 || form.description.trim().length < 5} onClick={() => create.mutate()}>Gửi phiếu</Button></>}>
      {form && <div className="space-y-3">
        <Field label="Tiêu đề" required>{(id) => <Input id={id} value={form.subject} maxLength={200} onChange={(e) => setForm({ ...form, subject: e.target.value })} />}</Field>
        <div className="grid gap-3 sm:grid-cols-2"><Field label="Loại">{(id) => <Select id={id} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{Object.entries(CAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>
          <Field label="Mức ưu tiên">{(id) => <Select id={id} value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>{Object.entries(PR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field></div>
        <Field label="Mô tả vấn đề" required hint="Không nhập mật khẩu hay thông tin bí mật.">{(id) => <Textarea id={id} rows={5} value={form.description} maxLength={10000} onChange={(e) => setForm({ ...form, description: e.target.value })} />}</Field></div>}
    </Modal>
    <TicketDrawer id={sel} onClose={() => setSel(null)} manage={manage} />
  </div>;
}

function TicketDrawer({ id, onClose, manage }: { id: string | null; onClose: () => void; manage: boolean }) {
  const qc = useQueryClient(); const [body, setBody] = useState(''); const [internal, setInternal] = useState(false); const [closeAsk, setCloseAsk] = useState(false);
  const d = useQuery({ queryKey: ['ticket', id], queryFn: () => api<any>(`/support/tickets/${id}`), enabled: !!id });
  const staff = useQuery({ queryKey: ['support-staff'], queryFn: () => api<any>('/employees?pageSize=200&status=ACTIVE'), enabled: !!id && manage });
  const inv = () => { qc.invalidateQueries({ queryKey: ['ticket', id] }); qc.invalidateQueries({ queryKey: ['tickets'] }); };
  const send = useMutation({ mutationFn: () => api(`/support/tickets/${id}/comments`, { method: 'POST', body: { body, internal } }), onSuccess: () => { setBody(''); setInternal(false); inv(); }, onError: (e: any) => toast.error(e.message) });
  const upd = useMutation({ mutationFn: (v: any) => api(`/support/tickets/${id}`, { method: 'PUT', body: v }), onSuccess: () => { toast.success('Đã cập nhật phiếu.'); inv(); }, onError: (e: any) => toast.error(e.message) });
  const close = useMutation({ mutationFn: () => api(`/support/tickets/${id}/close`, { method: 'POST' }), onSuccess: () => { toast.success('Đã đóng phiếu.'); setCloseAsk(false); inv(); }, onError: (e: any) => toast.error(e.message) });
  const t = d.data;
  return <Drawer open={!!id} onClose={onClose} title={t ? `${t.code} – ${t.subject}` : 'Phiếu hỗ trợ'} width="sm:max-w-xl">
    {d.isLoading ? <Spinner /> : d.error ? <ErrorBox error={d.error} /> : t && <div className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center gap-2"><Badge>{ST[t.status]}</Badge><span>{CAT[t.category]}</span><span className="text-muted-foreground">· Ưu tiên {PR[t.priority].toLowerCase()} · Gửi bởi {t.requesterName} · {fmtDateTime(t.createdAt)}</span></div>
      <p className="whitespace-pre-wrap rounded-md bg-muted p-3">{t.description}</p>
      {manage && t.status !== 'CLOSED' && <div className="grid gap-2 sm:grid-cols-3">
        <Select aria-label="Trạng thái" value={t.status} onChange={(e) => upd.mutate({ status: e.target.value })}>{Object.entries(ST).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <Select aria-label="Ưu tiên" value={t.priority} onChange={(e) => upd.mutate({ priority: e.target.value })}>{Object.entries(PR).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <Select aria-label="Người xử lý" value={t.assigneeId ?? ''} onChange={(e) => upd.mutate({ assigneeId: e.target.value || null })}><option value="">Chưa giao</option>{(staff.data?.items ?? []).map((e: any) => <option key={e.id} value={e.id}>{e.fullName}</option>)}</Select></div>}
      <ol className="space-y-2" aria-label="Trao đổi">{t.comments.map((c: any) => <li key={c.id} className={`rounded-md border p-3 ${c.internal ? 'border-warn/40 bg-warn/10' : ''}`}><p className="mb-1 text-xs text-muted-foreground">{c.authorName} · {fmtDateTime(c.createdAt)}{c.internal && ' · Ghi chú nội bộ'}</p><p className="whitespace-pre-wrap">{c.body}</p></li>)}{!t.comments.length && <li className="text-muted-foreground">Chưa có trao đổi.</li>}</ol>
      {t.status !== 'CLOSED' ? <div className="space-y-2">
        <Textarea aria-label="Nội dung phản hồi" rows={3} value={body} maxLength={5000} onChange={(e) => setBody(e.target.value)} placeholder="Nhập phản hồi…" />
        <div className="flex items-center gap-2">{manage && <label className="flex items-center gap-1.5"><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} />Ghi chú nội bộ (người gửi không thấy)</label>}
          <Button className="ml-auto" variant="secondary" onClick={() => setCloseAsk(true)}>Đóng phiếu</Button><Button loading={send.isPending} disabled={!body.trim()} onClick={() => send.mutate()}>Gửi</Button></div>
      </div> : <p className="text-muted-foreground">Phiếu đã đóng. Cần hỗ trợ tiếp? Hãy gửi phiếu mới.</p>}
    </div>}
    <Confirm open={closeAsk} onClose={() => setCloseAsk(false)} title="Đóng phiếu" message="Sau khi đóng, phiếu không nhận thêm phản hồi." loading={close.isPending} onConfirm={() => close.mutate()} />
  </Drawer>;
}

function Kb() {
  const { can } = useAuth(); const manage = can('kb:manage'); const qc = useQueryClient();
  const [q, setQ] = useState(''); const dq = useDebounced(q); const [cat, setCat] = useState(''); const [all, setAll] = useState(false); const [form, setForm] = useState<any>(null); const [view, setView] = useState<string | null>(null); const [del, setDel] = useState<any>(null);
  const list = useQuery({ queryKey: ['kb', dq, cat, all], queryFn: () => api<any>(`/kb/articles${qs({ q: dq, category: cat, all: all ? 1 : undefined, pageSize: 100 })}`), placeholderData: (p) => p });
  const art = useQuery({ queryKey: ['kb-art', view], queryFn: () => api<any>(`/kb/articles/${view}`), enabled: !!view });
  const save = useMutation({ mutationFn: () => api(form.id ? `/kb/articles/${form.id}` : '/kb/articles', { method: form.id ? 'PUT' : 'POST', body: { title: form.title, category: form.category || undefined, body: form.body, published: !!form.published } }), onSuccess: () => { toast.success('Đã lưu bài viết.'); setForm(null); qc.invalidateQueries({ queryKey: ['kb'] }); qc.invalidateQueries({ queryKey: ['kb-art'] }); }, onError: (e: any) => toast.error(e.message) });
  const rm = useMutation({ mutationFn: (id: string) => api(`/kb/articles/${id}`, { method: 'DELETE' }), onSuccess: () => { toast.success('Đã xóa bài viết.'); setDel(null); qc.invalidateQueries({ queryKey: ['kb'] }); }, onError: (e: any) => toast.error(e.message) });
  const edit = async (id: string) => { const a = await api<any>(`/kb/articles/${id}`); setForm(a); };
  return <div className="space-y-3">
    <Card className="flex flex-wrap items-center gap-2 p-3">
      <Input className="w-full sm:w-64" aria-label="Tìm hướng dẫn" placeholder="Tìm hướng dẫn…" value={q} onChange={(e) => setQ(e.target.value)} />
      <Select aria-label="Lọc chuyên mục" className="w-44" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Mọi chuyên mục</option>{(list.data?.categories ?? []).map((c: string) => <option key={c} value={c}>{c}</option>)}</Select>
      {manage && <><label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />Hiện cả bản nháp</label><Button className="ml-auto" onClick={() => setForm({ title: '', category: '', body: '', published: false })}><Plus className="h-4 w-4" />Thêm bài</Button></>}
    </Card>
    <Card>{list.isLoading ? <Spinner /> : list.error ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : !list.data.items.length ? <Empty title="Chưa có bài hướng dẫn" hint={manage ? 'Thêm bài hướng dẫn nội bộ cho nhân viên (quy trình, mẫu biểu, quy ước đặt tên…).' : 'Quản trị viên chưa xuất bản bài nào.'} /> :
      <ul className="divide-y">{list.data.items.map((a: any) => <li key={a.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm"><button className="text-left font-medium text-primary hover:underline" onClick={() => setView(a.id)}>{a.title}</button><Badge>{a.category}</Badge>{!a.published && <Badge>Bản nháp</Badge>}
        {manage && <span className="ml-auto flex gap-1"><Button size="sm" variant="secondary" onClick={() => edit(a.id)}>Sửa</Button><Button size="sm" variant="secondary" onClick={() => setDel(a)}>Xóa</Button></span>}</li>)}</ul>}</Card>
    <Drawer open={!!view} onClose={() => setView(null)} title={art.data?.title ?? 'Hướng dẫn'} width="sm:max-w-xl">{art.error ? <ErrorBox error={art.error} /> : !art.data ? (view ? <Spinner /> : null) : <div className="space-y-2 text-sm"><Badge>{art.data.category}</Badge><p className="whitespace-pre-wrap">{art.data.body}</p></div>}</Drawer>
    <Modal open={!!form} onClose={() => setForm(null)} wide title={form?.id ? 'Sửa bài hướng dẫn' : 'Thêm bài hướng dẫn'} footer={<><Button variant="secondary" onClick={() => setForm(null)}>Hủy</Button><Button loading={save.isPending} disabled={!form || form.title.trim().length < 3 || !form.body.trim()} onClick={() => save.mutate()}>Lưu</Button></>}>
      {form && <div className="space-y-3"><Field label="Tiêu đề" required>{(id) => <Input id={id} value={form.title} maxLength={200} onChange={(e) => setForm({ ...form, title: e.target.value })} />}</Field>
        <Field label="Chuyên mục" hint="Để trống sẽ vào mục “Chung”.">{(id) => <Input id={id} value={form.category ?? ''} maxLength={80} onChange={(e) => setForm({ ...form, category: e.target.value })} />}</Field>
        <Field label="Nội dung" required>{(id) => <Textarea id={id} rows={10} value={form.body} maxLength={50000} onChange={(e) => setForm({ ...form, body: e.target.value })} />}</Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!form.published} onChange={(e) => setForm({ ...form, published: e.target.checked })} />Xuất bản (mọi nhân viên đều đọc được)</label></div>}
    </Modal>
    <Confirm open={!!del} onClose={() => setDel(null)} danger title="Xóa bài viết" message={`Xóa bài “${del?.title}”?`} loading={rm.isPending} onConfirm={() => rm.mutate(del.id)} />
  </div>;
}
