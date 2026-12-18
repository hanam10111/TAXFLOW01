'use client';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { BellRing, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { TASK_STATUSES, TASK_STATUS_LABEL } from '@taxflow/shared';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useGlobalFilter } from '@/lib/filters';
import { Button, Card, Confirm, Empty, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner, Stat, Tag, Textarea } from '@/components/ui';
import { CompanyPicker } from '@/components/pickers';
import { DeadlineText, StatusBadge } from '@/lib/hooks';
import { cn, fmtDate, qs, todayIso } from '@/lib/utils';

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const DOW = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const LEVEL_DOT: Record<string, string> = { overdue: 'bg-danger', urgent: 'bg-orange-500', soon: 'bg-warn', normal: 'bg-primary', done: 'bg-success' };

export default function CalendarPage() {
  const { can } = useAuth(); const g = useGlobalFilter(); const qc = useQueryClient(); const now = new Date();
  const [ym, setYm] = useState({ y: now.getFullYear(), m: now.getMonth() }); const [view, setView] = useState<'month' | 'list' | 'timeline' | 'kanban'>('month');
  const [state, setState] = useState('open'); const [kinds, setKinds] = useState('all'); const [status, setStatus] = useState(''); const [day, setDay] = useState<string | null>(null);
  const [form, setForm] = useState<any>(null); const [del, setDel] = useState<any>(null);
  const first = new Date(ym.y, ym.m, 1); const lead = (first.getDay() + 6) % 7; const days = new Date(ym.y, ym.m + 1, 0).getDate();
  const from = iso(ym.y, ym.m, 1); const to = iso(ym.y, ym.m, days);
  const params = { from, to, state, kinds, statuses: status, companyIds: g.companyId };
  const q = useQuery({ queryKey: ['calendar', params], queryFn: () => api<any>(`/calendar${qs(params)}`), placeholderData: (p) => p });
  const sum = useQuery({ queryKey: ['calendar-summary'], queryFn: () => api<any>('/calendar/summary') });
  const items: any[] = q.data?.items ?? [];
  const byDay = useMemo(() => { const m: Record<string, any[]> = {}; items.forEach((i) => (m[i.date] ??= []).push(i)); return m; }, [items]);
  const today = todayIso(); const go = (d: number) => setYm(({ y, m }) => { const x = new Date(y, m + d, 1); return { y: x.getFullYear(), m: x.getMonth() }; });
  const rm = useMutation({ mutationFn: (id: string) => api(`/deadlines/${id}`, { method: 'DELETE' }), onSuccess: () => { toast.success('Đã xóa hạn.'); setDel(null); qc.invalidateQueries({ queryKey: ['calendar'] }); }, onError: (e: any) => toast.error(e.message) });
  const chip = (i: any) => i.kind === 'TASK' ? <Link key={i.id} href={`/tasks/${i.id}`} title={i.title} className="flex items-center gap-1 truncate rounded px-1 py-0.5 text-[11px] hover:bg-muted"><span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', LEVEL_DOT[i.level])} />{i.company?.name ?? i.title}</Link> : <button key={i.id} title={i.title} onClick={() => setDay(i.date)} className="flex w-full items-center gap-1 truncate rounded bg-violet-500/10 px-1 py-0.5 text-left text-[11px]"><span className="h-1.5 w-1.5 shrink-0 rounded-full bg-violet-500" />{i.title}</button>;
  const row = (i: any) => <li key={i.kind + i.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm"><span className={cn('h-2 w-2 shrink-0 rounded-full', LEVEL_DOT[i.level])} /><div className="min-w-0 flex-1">{i.kind === 'TASK' ? <Link href={`/tasks/${i.id}`} className="font-medium hover:underline">{i.title}</Link> : <span className="font-medium">{i.kind === 'STATUTORY' ? 'Hạn luật định: ' : 'Hạn tùy chỉnh: '}{i.title}</span>}{i.kind === 'STATUTORY' && (i.legalBasisMissing ? <span className="ml-2"><Tag tone="warn">Chưa ghi căn cứ pháp lý</Tag></span> : i.sourceVerified ? <span className="ml-2"><Tag tone="success">Đã đối chiếu nguồn</Tag></span> : null)}{i.kind !== 'TASK' && i.legalBasis && <p className="text-xs">Căn cứ: {i.legalSourceUrl ? <a href={i.legalSourceUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline">{i.legalBasis}</a> : i.legalBasis}</p>}<p className="truncate text-xs text-muted-foreground">{i.company?.name ?? 'Tất cả doanh nghiệp'}{i.assignee && ` · ${i.assignee.fullName}`}</p></div>{i.status && <StatusBadge status={i.status} />}<DeadlineText deadline={i.date} daysLeft={i.daysLeft} overdue={i.level === 'overdue'} done={i.level === 'done'} />{i.kind !== 'TASK' && can('deadline:manage') && <span className="flex gap-1"><Button size="sm" variant="ghost" onClick={() => setForm({ ...i, dueDate: i.date, companyId: i.company?.id ?? '', companyName: i.company?.name })}>Sửa</Button><Button size="sm" variant="ghost" onClick={() => setDel(i)}>Xóa</Button></span>}</li>;
  return <div>
    <PageHeader title="Lịch thuế & deadline" sub={`${items.length} mục trong tháng ${ym.m + 1}/${ym.y}`} actions={can('deadline:manage') ? <Button onClick={() => setForm({ title: '', dueDate: today, kind: 'CUSTOM', companyId: g.companyId, companyName: g.companyName })}><Plus className="h-4 w-4" />Thêm hạn</Button> : undefined} />
    {sum.data && <div className="mb-3 grid grid-cols-3 gap-2 md:grid-cols-6"><Stat label="Quá hạn" value={sum.data.overdue} tone={sum.data.overdue ? 'danger' : undefined} /><Stat label="Hôm nay" value={sum.data.today_} tone={sum.data.today_ ? 'warn' : undefined} /><Stat label="≤ 3 ngày" value={sum.data.within3} /><Stat label="≤ 7 ngày" value={sum.data.within7} /><Stat label="≤ 15 ngày" value={sum.data.within15} /><Stat label="≤ 30 ngày" value={sum.data.within30} /></div>}
    <Overview companyId={g.companyId} canScan={can('deadline:manage')} />
    <Card className="mb-3 flex flex-wrap items-center gap-2 p-3">
      <Button variant="secondary" size="icon" aria-label="Tháng trước" onClick={() => go(-1)}><ChevronLeft className="h-4 w-4" /></Button><b className="w-28 text-center text-sm">Tháng {ym.m + 1}/{ym.y}</b><Button variant="secondary" size="icon" aria-label="Tháng sau" onClick={() => go(1)}><ChevronRight className="h-4 w-4" /></Button><Button variant="ghost" size="sm" onClick={() => setYm({ y: now.getFullYear(), m: now.getMonth() })}>Hôm nay</Button>
      <Select className="w-auto" aria-label="Trạng thái hoàn thành" value={state} onChange={(e) => setState(e.target.value)}><option value="all">Tất cả</option><option value="open">Chưa hoàn thành</option><option value="done">Đã hoàn thành</option></Select>
      <Select className="w-auto" aria-label="Loại mục" value={kinds} onChange={(e) => setKinds(e.target.value)}><option value="all">Việc + hạn luật định</option><option value="tasks">Chỉ công việc</option><option value="deadlines">Chỉ hạn luật định/tùy chỉnh</option></Select>
      <Select className="w-auto" aria-label="Trạng thái việc" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Mọi trạng thái việc</option>{TASK_STATUSES.map((s) => <option key={s} value={s}>{(TASK_STATUS_LABEL as any)[s]}</option>)}</Select>
      <div className="ml-auto flex rounded-md border text-xs">{([['month', 'Tháng'], ['list', 'Danh sách'], ['timeline', 'Timeline'], ['kanban', 'Kanban']] as const).map(([k, l]) => <button key={k} aria-pressed={view === k} onClick={() => setView(k)} className={cn('px-3 py-1.5', view === k && 'bg-muted font-medium')}>{l}</button>)}</div>
      {g.companyId && <span className="w-full text-xs text-muted-foreground">Đang lọc theo doanh nghiệp: {g.companyName}</span>}</Card>
    {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : <>
      {view === 'month' && <Card className="overflow-x-auto"><div className="grid min-w-[640px] grid-cols-7 border-b text-center text-xs font-medium text-muted-foreground">{DOW.map((d) => <div key={d} className="py-2">{d}</div>)}</div>
        <div className="grid min-w-[640px] grid-cols-7">{Array.from({ length: lead }, (_, i) => <div key={'e' + i} className="min-h-24 border-b border-r bg-muted/30" />)}{Array.from({ length: days }, (_, i) => { const d = iso(ym.y, ym.m, i + 1); const its = byDay[d] ?? []; return <div key={d} onClick={() => its.length && setDay(d)} className={cn('min-h-24 cursor-pointer border-b border-r p-1 hover:bg-muted/40', d === today && 'bg-primary/5')}><p className={cn('mb-0.5 text-xs', d === today ? 'font-bold text-primary' : 'text-muted-foreground')}>{i + 1}</p><div className="space-y-0.5">{its.slice(0, 3).map(chip)}{its.length > 3 && <p className="px-1 text-[11px] text-muted-foreground">+{its.length - 3} mục</p>}</div></div>; })}</div></Card>}
      {view === 'list' && <Card>{!items.length ? <Empty title="Không có mục nào trong tháng này" /> : <ul className="divide-y">{[...items].sort((a, b) => a.date.localeCompare(b.date)).map(row)}</ul>}</Card>}
      {view === 'timeline' && <Card className="p-4">{!items.length ? <Empty title="Không có mục nào trong tháng này" /> : <ol className="space-y-4 border-l pl-4">{Object.entries(byDay).sort(([a], [b]) => a.localeCompare(b)).map(([d, its]) => <li key={d} className="relative"><span className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full bg-primary" /><p className="text-sm font-semibold">{fmtDate(d)} <span className="font-normal text-muted-foreground">· {its.length} mục</span></p><ul className="mt-1 divide-y rounded-md border">{its.map(row)}</ul></li>)}</ol>}</Card>}
      {view === 'kanban' && <div className="flex gap-3 overflow-x-auto">{[['overdue', 'Quá hạn'], ['urgent', 'Gấp (≤3 ngày)'], ['soon', 'Sắp đến hạn'], ['normal', 'Bình thường'], ['done', 'Hoàn thành']].map(([k, l]) => { const col = items.filter((i) => i.level === k); return <div key={k} className="w-72 shrink-0 rounded-lg bg-muted/50 p-2"><p className="mb-2 flex justify-between px-1 text-xs font-semibold"><span>{l}</span><span className="text-muted-foreground">{col.length}</span></p><ul className="space-y-2">{col.map((i) => <li key={i.kind + i.id} className="rounded-md border bg-card p-2 text-sm shadow-sm">{i.kind === 'TASK' ? <Link href={`/tasks/${i.id}`} className="line-clamp-2 font-medium hover:underline">{i.title}</Link> : <p className="font-medium">{i.title}</p>}<p className="mt-1 text-xs text-muted-foreground">{i.company?.name ?? 'Tất cả DN'} · {fmtDate(i.date)}</p></li>)}</ul></div>; })}</div>}
    </>}
    <Modal open={!!day} onClose={() => setDay(null)} title={`Ngày ${fmtDate(day)}`} wide><ul className="divide-y rounded-md border">{(day ? byDay[day] ?? [] : []).map(row)}</ul></Modal>
    <DeadlineForm form={form} setForm={setForm} onDone={() => qc.invalidateQueries({ queryKey: ['calendar'] })} />
    <Confirm open={!!del} onClose={() => setDel(null)} danger title="Xóa hạn" message={`Xóa "${del?.title}"?`} loading={rm.isPending} onConfirm={() => rm.mutate(del.id)} />
  </div>;
}

function DeadlineForm({ form, setForm, onDone }: { form: any; setForm: (f: any) => void; onDone: () => void }) {
  const [err, setErr] = useState(''); const set = (k: string, v: any) => setForm({ ...form, [k]: v });
  const m = useMutation({ mutationFn: () => { const body = { title: form.title, dueDate: form.dueDate, kind: form.kind, companyId: form.companyId || null, description: form.description || undefined, legalBasis: form.legalBasis?.trim() || undefined, legalSourceUrl: form.legalSourceUrl?.trim() || undefined, verifySource: form.sourceVerified ? true : undefined }; return form.id ? api(`/deadlines/${form.id}`, { method: 'PUT', body }) : api('/deadlines', { body }); }, onSuccess: () => { toast.success('Đã lưu hạn.'); setForm(null); onDone(); }, onError: (e: any) => setErr(e.message) });
  return <Modal open={!!form} onClose={() => setForm(null)} title={form?.id ? 'Sửa hạn' : 'Thêm hạn'} footer={<><Button variant="secondary" onClick={() => setForm(null)}>Hủy</Button><Button loading={m.isPending} onClick={() => { setErr(''); m.mutate(); }}>Lưu</Button></>}>
    {form && <div className="space-y-3"><Field label="Tên hạn" required>{(i) => <Input id={i} value={form.title} onChange={(e) => set('title', e.target.value)} autoFocus />}</Field><Field label="Ngày đến hạn" required>{(i) => <Input id={i} type="date" value={form.dueDate} onChange={(e) => set('dueDate', e.target.value)} />}</Field>
      <Field label="Loại">{(i) => <Select id={i} value={form.kind} onChange={(e) => set('kind', e.target.value)}><option value="CUSTOM">Tùy chỉnh</option><option value="STATUTORY">Luật định</option></Select>}</Field>
      <Field label="Doanh nghiệp" hint="Để trống nếu áp dụng cho tất cả.">{() => <CompanyPicker value={form.companyId} label={form.companyName} onChange={(id, n) => setForm({ ...form, companyId: id, companyName: n })} placeholder="Tất cả doanh nghiệp" />}</Field>
      <Field label="Mô tả">{(i) => <Textarea id={i} rows={2} value={form.description ?? ''} onChange={(e) => set('description', e.target.value)} />}</Field>
      <Field label="Căn cứ pháp lý" required={form.kind === 'STATUTORY'} hint={form.kind === 'STATUTORY' ? 'Bắt buộc với hạn luật định: ghi số hiệu, điều khoản văn bản.' : 'Nên ghi nếu hạn xuất phát từ văn bản pháp luật.'}>{(i) => <Textarea id={i} rows={2} value={form.legalBasis ?? ''} onChange={(e) => set('legalBasis', e.target.value)} placeholder="VD: Luật Quản lý thuế 38/2019/QH14, Điều 44" />}</Field>
      <Field label="Liên kết nguồn văn bản" hint="Địa chỉ http/https của văn bản gốc (tùy chọn).">{(i) => <Input id={i} type="url" value={form.legalSourceUrl ?? ''} onChange={(e) => set('legalSourceUrl', e.target.value)} placeholder="https://" />}</Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!!form.sourceVerified} disabled={!form.legalBasis?.trim()} onChange={(e) => set('sourceVerified', e.target.checked)} />Tôi đã đối chiếu căn cứ này với văn bản gốc</label>{err && <p role="alert" className="text-sm text-danger">{err}</p>}</div>}</Modal>;
}

/** Tổng quan deadline: điểm nóng theo người / doanh nghiệp, mốc 30 ngày tới, quét & nhắc ngay. */
function Overview({ companyId, canScan }: { companyId?: string; canScan: boolean }) {
  const [open, setOpen] = useState(false); const [ask, setAsk] = useState(false);
  const q = useQuery({ queryKey: ['deadline-overview', companyId ?? ''], queryFn: () => api<any>(`/deadlines/overview${qs({ companyId })}`), enabled: open });
  const scan = useMutation({ mutationFn: () => api<any>('/deadlines/scan', { method: 'POST' }), onSuccess: (r) => { setAsk(false); toast.success(r.queued ? 'Đã đưa vào hàng đợi: hệ thống quét nền và gửi nhắc trong ít phút (mỗi tổ chức đặt tối đa 1 lần/10 phút).' : `Đã quét: ${r.alerts} nhắc sắp hạn, ${r.overdue} nhắc quá hạn, ${r.milestones} nhắc mốc (nhắc đã gửi trước đó không gửi lại).`); }, onError: (e: any) => toast.error(e.message) });
  const d = q.data;
  return <div className="mb-3">
    <div className="flex flex-wrap items-center gap-2"><Button variant="secondary" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Ẩn tổng quan' : 'Tổng quan & điểm nóng'}</Button>
      {canScan && <Button variant="secondary" size="sm" onClick={() => setAsk(true)}><BellRing className="h-3.5 w-3.5" />Quét & nhắc ngay</Button>}</div>
    {open && <Card className="mt-2 p-4">{q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : d && <div className="space-y-4">
      <div className="flex flex-wrap gap-2 text-sm"><span className="rounded-md border px-2 py-1">Chưa giao người làm, hạn ≤ 7 ngày: <b>{d.counts.unassignedUrgent}</b></span><span className="rounded-md border px-2 py-1">Chưa có người kiểm tra, hạn ≤ 7 ngày: <b>{d.counts.noReviewerSoon}</b></span><span className="rounded-md border px-2 py-1">Hạn trong 30 ngày: <b>{d.counts.within30}</b></span></div>
      <div className="grid gap-4 md:grid-cols-3">
        <section aria-label="Theo nhân viên"><h3 className="mb-1 text-sm font-semibold">Nhân viên nhiều việc gấp nhất</h3>{!d.byAssignee.length ? <p className="text-sm text-muted-foreground">Không có việc gấp.</p> : <ul className="divide-y text-sm">{d.byAssignee.map((x: any) => <li key={x.userId} className="flex justify-between gap-2 py-1"><span className="truncate">{x.name}</span><span className="shrink-0">{x.urgent} việc{x.overdue ? <b className="ml-1 text-danger">({x.overdue} quá hạn)</b> : null}</span></li>)}</ul>}</section>
        <section aria-label="Theo doanh nghiệp"><h3 className="mb-1 text-sm font-semibold">Doanh nghiệp nhiều việc gấp nhất</h3>{!d.byCompany.length ? <p className="text-sm text-muted-foreground">Không có việc gấp.</p> : <ul className="divide-y text-sm">{d.byCompany.map((x: any) => <li key={x.companyId} className="flex justify-between gap-2 py-1"><Link href={`/companies/${x.companyId}`} className="truncate hover:underline">{x.name}</Link><span className="shrink-0">{x.urgent} việc{x.overdue ? <b className="ml-1 text-danger">({x.overdue} quá hạn)</b> : null}</span></li>)}</ul>}</section>
        <section aria-label="Mốc 30 ngày tới"><h3 className="mb-1 text-sm font-semibold">Mốc hạn 30 ngày tới</h3>{!d.milestones.length ? <p className="text-sm text-muted-foreground">Chưa khai mốc nào.</p> : <ul className="divide-y text-sm">{d.milestones.map((x: any) => <li key={x.id} className="flex justify-between gap-2 py-1"><span className="truncate">{x.title}{x.company ? ` – ${x.company}` : ''}</span><span className="shrink-0">{fmtDate(x.date)} ({x.daysLeft === 0 ? 'hôm nay' : `${x.daysLeft} ngày`})</span></li>)}</ul>}</section>
      </div>
      <p className="text-xs text-muted-foreground">Tính theo phạm vi dữ liệu của bạn. "Việc gấp" = đã quá hạn hoặc đến hạn trong 7 ngày, chưa hoàn thành, doanh nghiệp còn hoạt động.</p></div>}</Card>}
    <Confirm open={ask} onClose={() => setAsk(false)} title="Quét deadline & gửi nhắc ngay" message="Hệ thống sẽ gửi thông báo (và email nếu đã bật) cho các việc/mốc đến mốc nhắc hôm nay. Nhắc đã gửi trong ngày sẽ không gửi lại." confirmLabel="Quét & gửi" loading={scan.isPending} onConfirm={() => scan.mutate()} />
  </div>;
}
