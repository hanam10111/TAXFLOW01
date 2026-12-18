'use client';
import Link from 'next/link';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Bookmark, CalendarDays, Download, Filter, GanttChart, KanbanSquare, List, Pin, Plus, Save, Trash2, Users, Gauge } from 'lucide-react';
import { FilterGroup, TASK_GROUP_LABEL, TASK_STATUSES, TASK_STATUS_LABEL, countConditions } from '@taxflow/shared';
import { api, download } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useGlobalFilter } from '@/lib/filters';
import { Badge, BulkBar, Button, Card, Confirm, Empty, ErrorBox, Input, Modal, PageHeader, PrintButton, Pagination, Progress, Select, Spinner, TableWrap, Td, Th, Field } from '@/components/ui';
import { DeadlineText, StatusBadge, priorityLabel, useDebounced, useEmployees, useTags } from '@/lib/hooks';
import { PRIORITY_TONE, cn, qs, todayIso } from '@/lib/utils';
import { BoardView, GanttView, WorkloadView } from './views';
import { TaskFormModal } from './task-form';
import { FilterBuilder, describeFilter } from '@/components/filter-builder';

const EMPTY = { q: '', status: '', priority: '', deadline: '', assigneeId: '', taskGroup: '', mine: '', unassigned: '', missingDocs: '', noReviewer: '', filter: '' };
type F = typeof EMPTY;
const COLS: [string, string][] = [['company', 'Doanh nghiệp'], ['period', 'Kỳ'], ['deadline', 'Deadline'], ['status', 'Trạng thái'], ['assignee', 'Người làm'], ['docs', 'Hồ sơ'], ['checklist', 'Checklist']];
const COL_KEY = 'taxflow.tasks.columns';
const DEADLINES = [['today', 'Hôm nay'], ['tomorrow', 'Ngày mai'], ['3d', '3 ngày tới'], ['7d', '7 ngày tới'], ['30d', '30 ngày tới'], ['overdue', 'Quá hạn']];

function TasksInner() {
  const sp = useSearchParams(); const { can } = useAuth(); const g = useGlobalFilter(); const qc = useQueryClient(); const emps = useEmployees();
  const [f, setF] = useState<F>(() => ({ ...EMPTY, ...Object.fromEntries(Object.keys(EMPTY).map((k) => [k, sp.get(k) ?? '']).filter(([, v]) => v)) }));
  const [page, setPage] = useState(1); const [sort, setSort] = useState('deadline'); const [order, setOrder] = useState<'asc' | 'desc'>('asc');
  type Mode = 'table' | 'kanban' | 'timeline' | 'workload';
  const [mode, setModeRaw] = useState<Mode>(() => (['table', 'kanban', 'timeline', 'workload'].includes(sp.get('view') ?? '') ? (sp.get('view') as Mode) : 'table')); const [sel, setSel] = useState<Set<string>>(new Set());
  const [allMatching, setAllMatching] = useState(false);
  const setMode = (m: Mode) => { setModeRaw(m); const u = new URL(window.location.href); if (m === 'table') u.searchParams.delete('view'); else u.searchParams.set('view', m); window.history.replaceState(null, '', u); };
  const [create, setCreate] = useState(!!sp.get('new')); const [bulk, setBulk] = useState<string | null>(null); const [saveOpen, setSaveOpen] = useState(false); const [fbOpen, setFbOpen] = useState(false);
  const dq = useDebounced(f.q);
  const [hidden, setHidden] = useState<string[]>([]); // cột ẩn của bảng – nhớ theo trình duyệt
  useEffect(() => { try { const v = JSON.parse(localStorage.getItem(COL_KEY) ?? '[]'); if (Array.isArray(v)) setHidden(v.filter((x) => COLS.some(([k]) => k === x))); } catch { /* bỏ qua */ } }, []);
  const toggleCol = (k: string) => setHidden((h) => { const n = h.includes(k) ? h.filter((x) => x !== k) : [...h, k]; try { localStorage.setItem(COL_KEY, JSON.stringify(n)); } catch { /* đầy bộ nhớ */ } return n; });
  const show = (k: string) => !hidden.includes(k);
  const base = { ...f, q: dq, companyId: g.companyId, periodIds: g.periodId };
  const params = { ...base, page, pageSize: 25, sort, order };
  /** Bộ lọc gửi cho thao tác hàng loạt "tất cả việc khớp": bỏ giá trị rỗng, máy chủ tự áp phạm vi dữ liệu. */
  const matchFilter = Object.fromEntries(Object.entries(base).filter(([, v]) => v !== '' && v != null));
  useEffect(() => setPage(1), [f, g.companyId, g.periodId]);
  useEffect(() => { setSel(new Set()); setAllMatching(false); }, [f, page, g.companyId, g.periodId, mode]);
  const list = useQuery({ queryKey: ['tasks', params], queryFn: () => api<any>(`/tasks${qs(params)}`), placeholderData: (p) => p, enabled: mode === 'table' });
  const views = useQuery({ queryKey: ['views', 'tasks'], queryFn: () => api<any[]>('/views?module=tasks') });
  const set = (k: keyof F, v: string) => setF((x) => ({ ...x, [k]: v }));
  const adv = useMemo<FilterGroup | null>(() => { try { return f.filter ? (JSON.parse(f.filter) as FilterGroup) : null; } catch { return null; } }, [f.filter]);
  const active = Object.values(f).filter(Boolean).length;
  const items: any[] = list.data?.items ?? [];
  const toggleAll = () => { setAllMatching(false); setSel(sel.size === items.length ? new Set() : new Set(items.map((t) => t.id))); };
  const total: number = list.data?.total ?? 0; const selCount = allMatching ? Math.min(total, 10000) : sel.size;
  const sortBy = (k: string) => { if (sort === k) setOrder(order === 'asc' ? 'desc' : 'asc'); else { setSort(k); setOrder('asc'); } };
  const pinView = useMutation({ mutationFn: (v: any) => api(`/views/${v.id}`, { method: 'PUT', body: { module: 'tasks', name: v.name, filters: v.filters, isPinned: !v.isPinned, isShared: v.isShared, isDefault: v.isDefault } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['views', 'tasks'] }), onError: (e: any) => toast.error(e.message) });
  const delView = useMutation({ mutationFn: (id: string) => api(`/views/${id}`, { method: 'DELETE' }), onSuccess: () => { toast.success('Đã xóa bộ lọc đã lưu.'); qc.invalidateQueries({ queryKey: ['views', 'tasks'] }); } });

  return <div>
    <PageHeader title="Công việc" sub={g.companyId || g.periodId ? `Đang lọc theo: ${[g.companyName, g.periodLabel].filter(Boolean).join(' · ')}` : 'Tất cả công việc trong phạm vi của bạn'} actions={<><PrintButton />
      {can('task:export') && <Button variant="secondary" onClick={() => download(`/tasks/export${qs({ ...params, format: 'xlsx', page: undefined, pageSize: undefined })}`, 'cong-viec.xlsx').catch((e) => toast.error(e.message))}><Download className="h-4 w-4" />Xuất Excel</Button>}
      {can('task:create') && <Button onClick={() => setCreate(true)}><Plus className="h-4 w-4" />Tạo công việc</Button>}</>} />
    <Card className="mb-3 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Input className="w-full sm:w-64" placeholder="Tìm mã, tiêu đề, doanh nghiệp…" value={f.q} onChange={(e) => set('q', e.target.value)} aria-label="Tìm kiếm công việc" />
        <Select className="w-auto" aria-label="Trạng thái" value={f.status} onChange={(e) => set('status', e.target.value)}><option value="">Mọi trạng thái</option><option value="OPEN">Chưa hoàn thành</option><option value="OVERDUE">Quá hạn</option><option value="AT_RISK">Có nguy cơ trễ</option>{TASK_STATUSES.map((s) => <option key={s} value={s}>{(TASK_STATUS_LABEL as any)[s]}</option>)}</Select>
        <Select className="w-auto" aria-label="Nhóm thuế" value={f.taskGroup} onChange={(e) => set('taskGroup', e.target.value)}><option value="">Mọi nhóm</option>{Object.entries(TASK_GROUP_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <Select className="w-auto" aria-label="Deadline" value={f.deadline} onChange={(e) => set('deadline', e.target.value)}><option value="">Mọi deadline</option>{DEADLINES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <Select className="w-auto" aria-label="Ưu tiên" value={f.priority} onChange={(e) => set('priority', e.target.value)}><option value="">Mọi ưu tiên</option><option value="URGENT">Khẩn cấp</option><option value="HIGH">Cao</option><option value="NORMAL">Bình thường</option><option value="LOW">Thấp</option></Select>
        {emps.data && <Select className="w-auto" aria-label="Người thực hiện" value={f.assigneeId} onChange={(e) => set('assigneeId', e.target.value)}><option value="">Mọi nhân viên</option>{emps.data.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</Select>}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {([['mine', 'Của tôi'], ['unassigned', 'Chưa giao'], ['missingDocs', 'Thiếu hồ sơ'], ['noReviewer', 'Chưa có người kiểm tra']] as [keyof F, string][]).map(([k, l]) => <button key={k} onClick={() => set(k, f[k] ? '' : 'true')} aria-pressed={!!f[k]} className={cn('rounded-full border px-3 py-1 text-xs', f[k] ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted')}>{l}</button>)}
        <button onClick={() => setFbOpen(true)} aria-pressed={!!adv} title={adv ? describeFilter(adv) : 'Kết hợp nhiều điều kiện bằng VÀ / HOẶC'} className={cn('inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs', adv ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted')}><Filter className="h-3 w-3" />Bộ lọc nâng cao{adv ? ` (${countConditions(adv)})` : ''}</button>
        {active > 0 && <button className="px-2 text-xs text-primary" onClick={() => setF(EMPTY)}>Xóa lọc ({active})</button>}
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {views.data?.map((v) => <span key={v.id} className={cn('inline-flex items-center rounded-full border text-xs', v.isPinned && 'border-primary/50')}><button className="inline-flex items-center gap-1 px-2.5 py-1 hover:text-primary" title={v.mine ? undefined : `Chia sẻ bởi ${v.ownerName}`} onClick={() => { const { view: vm, ...rest } = v.filters ?? {}; setF({ ...EMPTY, ...rest }); if (['table', 'kanban', 'timeline', 'workload'].includes(vm)) setMode(vm); }}>{v.mine ? <Bookmark className="h-3 w-3" /> : <Users className="h-3 w-3" />}{v.name}{!v.mine && <span className="text-muted-foreground">· {v.ownerName}</span>}{v.mine && v.isShared && <Users className="h-3 w-3 text-muted-foreground" aria-label="Đang chia sẻ" />}</button>{v.mine && <><button className={cn('px-1', v.isPinned ? 'text-primary' : 'text-muted-foreground hover:text-primary')} aria-pressed={v.isPinned} aria-label={`${v.isPinned ? 'Bỏ ghim' : 'Ghim'} bộ lọc ${v.name}`} onClick={() => pinView.mutate(v)}><Pin className="h-3 w-3" /></button><button className="px-1.5 text-muted-foreground hover:text-danger" aria-label={`Xóa bộ lọc ${v.name}`} onClick={() => delView.mutate(v.id)}><Trash2 className="h-3 w-3" /></button></>}</span>)}
          {mode === 'table' && <details className="relative"><summary className="inline-flex h-8 cursor-pointer list-none items-center rounded-md border px-2.5 text-xs hover:bg-muted" aria-label="Chọn cột hiển thị">Cột{hidden.length ? ` (−${hidden.length})` : ''}</summary>
            <div className="absolute right-0 z-30 mt-1 w-44 rounded-md border bg-card p-2 text-xs shadow-lg" role="group" aria-label="Cột hiển thị của bảng">{COLS.map(([k, l]) => <label key={k} className="flex items-center gap-2 py-0.5"><input type="checkbox" checked={show(k)} onChange={() => toggleCol(k)} />{l}</label>)}<button className="mt-1 text-primary hover:underline" onClick={() => { setHidden([]); try { localStorage.removeItem(COL_KEY); } catch { /* bỏ qua */ } }}>Hiện tất cả</button></div></details>}
          <Button size="sm" variant="secondary" disabled={!active && mode === 'table'} onClick={() => setSaveOpen(true)}><Save className="h-3.5 w-3.5" />Lưu bộ lọc</Button>
          <div className="flex rounded-md border" role="group" aria-label="Chế độ xem công việc">{([['table', 'Bảng', List], ['kanban', 'Kanban', KanbanSquare], ['timeline', 'Timeline', GanttChart], ['workload', 'Tải việc', Gauge]] as [Mode, string, any][]).map(([k, l, Ic]) => <button key={k} aria-pressed={mode === k} aria-label={l} title={l} onClick={() => setMode(k)} className={cn('inline-flex items-center gap-1 px-2.5 py-1.5 text-xs', mode === k && 'bg-muted font-semibold')}><Ic className="h-4 w-4" /><span className="hidden sm:inline">{l}</span></button>)}<Link href="/calendar" aria-label="Lịch" title="Lịch" className="inline-flex items-center gap-1 border-l px-2.5 py-1.5 text-xs hover:bg-muted"><CalendarDays className="h-4 w-4" /><span className="hidden sm:inline">Lịch</span></Link></div>
        </div>
      </div>
    </Card>

    {can('task:bulk') && mode === 'table' && <>
      {sel.size > 0 && sel.size === items.length && total > items.length && <p className="mb-2 text-center text-sm" role="status">{allMatching ? <>Đã chọn <b>{selCount}</b> việc khớp bộ lọc{total > 10000 && ' (tối đa 10.000 mỗi lần, chạy nền)'}. <button className="text-primary hover:underline" onClick={() => setAllMatching(false)}>Chỉ chọn trang này</button></> : <>Đã chọn {sel.size} việc của trang này. <button className="text-primary hover:underline" onClick={() => setAllMatching(true)}>Chọn tất cả {total} việc khớp bộ lọc</button></>}</p>}
      <BulkBar count={selCount} onClear={() => { setSel(new Set()); setAllMatching(false); }}><Button size="sm" variant="secondary" onClick={() => setBulk('assign')}>Giao việc</Button><Button size="sm" variant="secondary" onClick={() => setBulk('status')}>Đổi trạng thái</Button><Button size="sm" variant="secondary" onClick={() => setBulk('deadline')}>Đổi deadline</Button><Button size="sm" variant="secondary" onClick={() => setBulk('priority')}>Đổi ưu tiên</Button><Button size="sm" variant="secondary" onClick={() => setBulk('tag')}>Gắn tag</Button><Button size="sm" variant="secondary" onClick={() => setBulk('untag')}>Gỡ tag</Button>{can('task:delete') && <Button size="sm" variant="danger" onClick={() => setBulk('archive')}>Chuyển vào thùng rác</Button>}</BulkBar></>}

    <Card>
      {mode === 'kanban' ? <BoardView params={base} onOpenTable={(st) => { set('status', st); setMode('table'); }} /> : mode === 'timeline' ? <GanttView params={base} today={todayIso()} /> : mode === 'workload' ? <WorkloadView params={base} onOpenAssignee={(id) => { set('assigneeId', id); set('status', 'OPEN'); setMode('table'); }} /> :
      list.isLoading ? <Spinner /> : list.error ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : !items.length ? <Empty title="Không có công việc phù hợp" hint={active || g.companyId || g.periodId ? 'Thử nới lỏng bộ lọc hoặc xóa bộ lọc toàn cục.' : 'Tạo công việc mới hoặc tạo tự động từ template.'} action={can('task:create') ? <Button onClick={() => setCreate(true)}><Plus className="h-4 w-4" />Tạo công việc</Button> : undefined} /> :
        <>
          <TableWrap><thead><tr><Th className="w-8"><input type="checkbox" aria-label="Chọn tất cả" checked={items.length > 0 && sel.size === items.length} onChange={toggleAll} /></Th><Th>Công việc</Th>{show('company') && <Th>Doanh nghiệp</Th>}{show('period') && <Th>Kỳ</Th>}{show('deadline') && <Th onClick={() => sortBy('deadline')} sort={sort === 'deadline' ? order : null}>Deadline</Th>}{show('status') && <Th>Trạng thái</Th>}{show('assignee') && <Th>Người làm</Th>}{show('docs') && <Th>Hồ sơ</Th>}{show('checklist') && <Th>Checklist</Th>}</tr></thead>
            <tbody>{items.map((t) => <tr key={t.id} className="border-t hover:bg-muted/40"><Td><input type="checkbox" aria-label={`Chọn ${t.code}`} checked={sel.has(t.id)} onChange={() => { const n = new Set(sel); n.has(t.id) ? n.delete(t.id) : n.add(t.id); setSel(n); }} /></Td>
              <Td className="max-w-xs"><Link href={`/tasks/${t.id}`} className="font-medium hover:text-primary hover:underline"><span className="mr-1.5 text-xs text-muted-foreground">{t.code}</span><span className={PRIORITY_TONE[t.priority]}>{t.title}</span></Link><div className="mt-0.5 flex gap-1">{t.taskType && <Badge className="bg-muted text-muted-foreground">{t.taskType.name}</Badge>}{t.priority !== 'NORMAL' && <span className={cn('text-xs', PRIORITY_TONE[t.priority])}>{priorityLabel(t.priority)}</span>}{t.tags?.map((x: any) => <Badge key={x.id} className="bg-primary/10 text-primary">{x.name}</Badge>)}</div></Td>
              {show('company') && <Td><Link href={`/companies/${t.company.id}`} className="hover:underline">{t.company.name}</Link></Td>}{show('period') && <Td>{t.period?.label}</Td>}
              {show('deadline') && <Td><DeadlineText deadline={t.deadline} daysLeft={t.daysLeft} overdue={t.overdue} done={['COMPLETED', 'LOCKED', 'CANCELLED'].includes(t.status)} /></Td>}{show('status') && <Td><StatusBadge status={t.status} /></Td>}
              {show('assignee') && <Td>{t.assignee?.fullName ?? <span className="text-warn">Chưa giao</span>}</Td>}
              {show('docs') && <Td title={t.docs?.missing?.map((m: any) => m.label).join(', ')}>{t.docs?.required ? <span className={t.docs.missing.length ? 'text-warn' : 'text-success'}>{t.docs.present}/{t.docs.required}</span> : '—'}</Td>}
              {show('checklist') && <Td>{t.checklist?.total ? `${t.checklist.done}/${t.checklist.total}` : '—'}</Td>}</tr>)}</tbody></TableWrap>
          <Pagination page={page} pageSize={25} total={list.data.total} onPage={setPage} /></>}
    </Card>

    <TaskFormModal open={create} onClose={() => setCreate(false)} />
    <FilterBuilder open={fbOpen} onClose={() => setFbOpen(false)} value={adv} onApply={(v) => set('filter', v ? JSON.stringify(v) : '')} />
    <SaveView open={saveOpen} onClose={() => setSaveOpen(false)} filters={f} mode={mode} />
    <BulkModal action={bulk} onClose={() => setBulk(null)} target={allMatching ? { allMatching: true, filter: matchFilter } : { ids: [...sel] }} count={selCount} emps={emps.data ?? []} onDone={() => { setSel(new Set()); qc.invalidateQueries({ queryKey: ['tasks'] }); }} />
  </div>;
}

function SaveView({ open, onClose, filters, mode }: { open: boolean; onClose: () => void; filters: F; mode: string }) {
  const [name, setName] = useState(''); const [shared, setShared] = useState(false); const qc = useQueryClient();
  const m = useMutation({ mutationFn: () => api('/views', { body: { module: 'tasks', name, isShared: shared, filters: { ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)), ...(mode !== 'table' ? { view: mode } : {}) } } }), onSuccess: () => { toast.success('Đã lưu bộ lọc.'); qc.invalidateQueries({ queryKey: ['views', 'tasks'] }); setName(''); onClose(); }, onError: (e: any) => toast.error(e.message) });
  return <Modal open={open} onClose={onClose} title="Lưu bộ lọc" footer={<><Button variant="secondary" onClick={onClose}>Hủy</Button><Button loading={m.isPending} disabled={!name.trim()} onClick={() => m.mutate()}>Lưu</Button></>}><Field label="Tên bộ lọc" required>{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoFocus />}</Field><label className="mt-3 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={shared} onChange={(e) => setShared(e.target.checked)} /><span>Chia sẻ cho cả tổ chức<span className="block text-xs text-muted-foreground">Mọi người dùng được bộ lọc này, nhưng chỉ thấy dữ liệu trong phạm vi quyền của chính họ. Chỉ bạn sửa/xóa được.</span></span></label></Modal>;
}

function BulkModal({ action, onClose, target, count, emps, onDone }: { action: string | null; onClose: () => void; target: Record<string, any>; count: number; emps: any[]; onDone: () => void }) {
  const [v, setV] = useState(''); const [note, setNote] = useState(''); const [res, setRes] = useState<any>(null); const tags = useTags(); const [bg, setBg] = useState(false); const [jobId, setJobId] = useState<string | null>(null);
  useEffect(() => { setV(''); setNote(''); setRes(null); setBg(count > 2000); setJobId(null); }, [action]); // eslint-disable-line react-hooks/exhaustive-deps
  const job = useQuery({ queryKey: ['bulk-job', jobId], queryFn: () => api<any>(`/tasks/bulk/jobs/${jobId}`), enabled: !!jobId, refetchInterval: (q) => (q.state.data?.status === 'RUNNING' || !q.state.data ? 1500 : false) });
  const cancel = useMutation({ mutationFn: () => api(`/tasks/bulk/jobs/${jobId}/cancel`, { method: 'POST' }), onError: (e: any) => toast.error(e.message) });
  const jobDone = job.data && job.data.status !== 'RUNNING';
  useEffect(() => { if (jobDone) onDone(); }, [jobDone]); // eslint-disable-line react-hooks/exhaustive-deps
  const params = () => (action === 'assign' ? { assigneeId: v } : action === 'status' ? { to: v, note: note || undefined } : action === 'deadline' ? { deadline: v, reason: note || undefined } : action === 'priority' ? { priority: v } : action === 'tag' || action === 'untag' ? { tagIds: [v] } : {});
  const run = useMutation({
    mutationFn: (dryRun: boolean) => api<any>('/tasks/bulk', { body: { ...target, action, params: params(), dryRun, background: bg && !dryRun ? true : undefined } }),
    onSuccess: (r) => { if (r.jobId) { setJobId(r.jobId); return; } setRes(r); if (!r.dryRun) { onDone(); if (!r.failedCount) { toast.success(`Đã xử lý ${r.ok} công việc.`); onClose(); } } }, onError: (e: any) => toast.error(e.message),
  });
  const title = { assign: 'Giao việc hàng loạt', status: 'Đổi trạng thái hàng loạt', deadline: 'Đổi deadline hàng loạt', priority: 'Đổi ưu tiên hàng loạt', tag: 'Gắn tag hàng loạt', untag: 'Gỡ tag hàng loạt', archive: 'Chuyển vào thùng rác' }[action ?? 'assign'];
  const needValue = action !== 'archive'; const done = res && !res.dryRun;
  return <Modal open={!!action} onClose={onClose} title={title!} footer={<><Button variant="secondary" onClick={onClose}>{jobId && !jobDone ? 'Ẩn (vẫn chạy nền)' : 'Đóng'}</Button>{jobId && !jobDone && <Button variant="danger" loading={cancel.isPending} onClick={() => cancel.mutate()}>Dừng</Button>}{!done && !jobId && <><Button variant="secondary" loading={run.isPending && run.variables === true} disabled={(needValue && !v) || run.isPending} onClick={() => run.mutate(true)}>Kiểm tra trước</Button><Button variant={action === 'archive' ? 'danger' : 'primary'} loading={run.isPending && run.variables === false} disabled={(needValue && !v) || run.isPending || (count > 2000 && !bg)} onClick={() => run.mutate(false)}>Áp dụng cho {count} việc</Button></>}</>}>
    {action === 'assign' && <Field label="Người thực hiện" required>{(id) => <Select id={id} value={v} onChange={(e) => { setV(e.target.value); setRes(null); }}><option value="">— Chọn —</option>{emps.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</Select>}</Field>}
    {action === 'status' && <><Field label="Trạng thái mới" required>{(id) => <Select id={id} value={v} onChange={(e) => { setV(e.target.value); setRes(null); }}><option value="">— Chọn —</option>{TASK_STATUSES.map((s) => <option key={s} value={s}>{(TASK_STATUS_LABEL as any)[s]}</option>)}</Select>}</Field><p className="mt-2 text-xs text-muted-foreground">Hệ thống vẫn áp dụng đúng quy trình: việc không thỏa điều kiện (thiếu hồ sơ, cần kiểm tra/duyệt…) sẽ bị từ chối và liệt kê bên dưới. Bấm “Kiểm tra trước” để xem trước mà không thay đổi gì.</p></>}
    {action === 'deadline' && <Field label="Deadline mới" required>{(id) => <Input id={id} type="date" value={v} onChange={(e) => { setV(e.target.value); setRes(null); }} />}</Field>}
    {action === 'priority' && <Field label="Ưu tiên" required>{(id) => <Select id={id} value={v} onChange={(e) => { setV(e.target.value); setRes(null); }}><option value="">— Chọn —</option><option value="LOW">Thấp</option><option value="NORMAL">Bình thường</option><option value="HIGH">Cao</option><option value="URGENT">Khẩn cấp</option></Select>}</Field>}
    {(action === 'tag' || action === 'untag') && <Field label="Tag" required>{(id) => <Select id={id} value={v} onChange={(e) => { setV(e.target.value); setRes(null); }}><option value="">— Chọn —</option>{tags.data?.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>}</Field>}
    {action === 'archive' && <p className="text-sm">Chuyển {count} công việc vào thùng rác? Có thể khôi phục từ mục Thùng rác. Việc đã hoàn thành/khóa hoặc thuộc doanh nghiệp đang khóa sẽ bị từ chối.</p>}
    {(action === 'status' || action === 'deadline') && <div className="mt-3"><Field label="Ghi chú / lý do">{(id) => <Input id={id} value={note} onChange={(e) => setNote(e.target.value)} />}</Field></div>}
    {count > 200 && !jobId && !res?.ok && action && <label className="mt-3 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={bg} disabled={count > 2000} onChange={(e) => setBg(e.target.checked)} /><span>Chạy nền {count > 2000 ? <b>(bắt buộc khi trên 2.000 việc, tối đa 10.000)</b> : '(khuyên dùng khi nhiều việc)'}<span className="block text-xs text-muted-foreground">Xử lý lần lượt từng việc có thanh tiến độ; bạn có thể dừng giữa chừng. Việc đã xử lý trước khi dừng vẫn giữ kết quả. Mỗi người chỉ chạy một thao tác nền cùng lúc; nếu máy chủ khởi động lại, tiến độ không còn theo dõi được.</span></span></label>}
    {jobId && <div className="mt-3 rounded-md border p-3 text-sm" role="status" aria-live="polite">
      {!job.data ? <Spinner /> : <><Progress value={job.data.percent} label="Tiến độ thao tác hàng loạt" tone={jobDone && job.data.failedCount ? 'warn' : jobDone ? 'success' : undefined} className="mb-2" />
        <p>{job.data.status === 'RUNNING' ? 'Đang xử lý' : job.data.status === 'CANCELLED' ? 'Đã dừng' : 'Hoàn tất'}: {job.data.processed}/{job.data.total} · thành công <b>{job.data.ok}</b> · lỗi <b className={job.data.failedCount ? 'text-danger' : ''}>{job.data.failedCount}</b></p>
        {job.data.failed.length > 0 && <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-xs" tabIndex={0} aria-label="Danh sách việc bị từ chối">{job.data.failed.slice(0, 50).map((x: any) => <li key={x.id}><b>{x.code}</b>: {x.reason}</li>)}</ul>}</>}</div>}
    {res && <div className="mt-3 rounded-md border p-3 text-sm" role="status"><p className="font-medium">{res.dryRun ? 'Kết quả kiểm tra trước (chưa thay đổi gì)' : 'Kết quả'}</p><p>{res.dryRun ? 'Sẽ thành công' : 'Thành công'}: <b>{res.ok}</b> · {res.dryRun ? 'Sẽ bị từ chối' : 'Lỗi'}: <b className={res.failedCount ? 'text-danger' : ''}>{res.failedCount}</b> · Khớp: {res.matched}</p>{res.failed.length > 0 && <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto text-xs" tabIndex={0} aria-label="Danh sách việc bị từ chối">{res.failed.map((x: any) => <li key={x.id}><b>{x.code}</b>: {x.reason}</li>)}</ul>}{res.failedCount > res.failed.length && <p className="mt-1 text-xs text-muted-foreground">… và {res.failedCount - res.failed.length} việc khác.</p>}</div>}
  </Modal>;
}

export default function TasksPage() { return <Suspense fallback={<Spinner />}><TasksInner /></Suspense>; }
