'use client';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { TASK_STATUSES, TASK_STATUS_LABEL, addDays, diffDays } from '@taxflow/shared';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button, Empty, ErrorBox, Field, Input, Modal, Select, Spinner, Tag } from '@/components/ui';
import { DeadlineText } from '@/lib/hooks';
import { cn, fmtDate, qs } from '@/lib/utils';

const DONE = ['COMPLETED', 'LOCKED', 'CANCELLED'];
const CORE = ['NOT_STARTED', 'ASSIGNED', 'IN_PROGRESS', 'WAITING_REVIEW', 'COMPLETED'];
const label = (s: string) => (TASK_STATUS_LABEL as any)[s] ?? s;

/* ───────────────────────────── Kanban (kéo-thả) ───────────────────────────── */
export function BoardView({ params, onOpenTable }: { params: Record<string, any>; onOpenTable: (status: string) => void }) {
  const qc = useQueryClient(); const [per, setPer] = useState(30); const [over, setOver] = useState<string | null>(null); const [drag, setDrag] = useState<string | null>(null);
  // Giới hạn WIP (mềm) theo từng cột, lưu riêng cho mỗi trình duyệt/người dùng: vượt giới hạn thì cột cảnh báo, vẫn cho kéo thả.
  const [wip, setWip] = useState<Record<string, number>>({});
  useEffect(() => { try { setWip(JSON.parse(localStorage.getItem('taxflow.kanban.wip') ?? '{}')); } catch { /* bỏ qua dữ liệu hỏng */ } }, []);
  const setLimit = (st: string, v: string) => setWip((w) => { const n = { ...w }; const x = Math.floor(Number(v)); if (x > 0 && x <= 999) n[st] = x; else delete n[st]; try { localStorage.setItem('taxflow.kanban.wip', JSON.stringify(n)); } catch { /* đầy bộ nhớ */ } return n; });
  const q = { ...params, perColumn: per, page: undefined, pageSize: undefined, sort: undefined, order: undefined };
  const board = useQuery({ queryKey: ['tasks', 'board', q], queryFn: () => api<any>(`/tasks/board${qs(q)}`), placeholderData: (p) => p });
  const move = useMutation({
    mutationFn: (v: { id: string; to: string; version: number }) => api(`/tasks/${v.id}/status`, { body: { to: v.to, version: v.version } }),
    onSuccess: (_r, v) => { toast.success(`Đã chuyển sang “${label(v.to)}”.`); qc.invalidateQueries({ queryKey: ['tasks'] }); },
    onError: (e: any) => { toast.error(e.message); qc.invalidateQueries({ queryKey: ['tasks'] }); },
  });
  if (board.isLoading) return <Spinner />;
  if (board.error) return <ErrorBox error={board.error} retry={() => board.refetch()} />;
  const cols: any[] = (board.data?.columns ?? []).filter((c: any) => c.total > 0 || CORE.includes(c.status));
  if (!board.data?.total) return <Empty title="Không có công việc phù hợp" hint="Thử nới lỏng bộ lọc hoặc xóa bộ lọc toàn cục." />;
  const drop = (to: string, e: React.DragEvent) => {
    e.preventDefault(); setOver(null); setDrag(null);
    try { const d = JSON.parse(e.dataTransfer.getData('application/x-task')); if (d.status !== to) { const lim = wip[to]; const tot = cols.find((c) => c.status === to)?.total ?? 0; if (lim && tot >= lim) toast.warning(`Cột “${label(to)}” đang ở giới hạn WIP (${tot}/${lim}) — việc vẫn được chuyển nhưng cột sẽ vượt giới hạn.`); move.mutate({ id: d.id, to, version: d.version }); } } catch { /* thả thứ không phải thẻ việc */ }
  };
  return <div>
    <p className="px-3 pt-3 text-xs text-muted-foreground">Kéo thẻ sang cột khác hoặc dùng ô “Chuyển…” trên thẻ. Quy trình vẫn được kiểm soát: việc chưa đủ điều kiện sẽ bị từ chối kèm lý do. Số ở đầu cột là tổng thật theo bộ lọc.</p>
    <details className="px-3 pt-2 text-xs"><summary className="cursor-pointer text-primary">Giới hạn việc đang làm (WIP) theo cột</summary>
      <div className="mt-2 flex flex-wrap gap-3">{cols.map((c) => <label key={c.status} className="flex items-center gap-1.5">{label(c.status)}<input type="number" min={0} max={999} className="h-7 w-16 rounded border bg-background px-1.5" aria-label={`Giới hạn WIP cột ${label(c.status)}`} value={wip[c.status] ?? ''} placeholder="∞" onChange={(e) => setLimit(c.status, e.target.value)} /></label>)}</div>
      <p className="mt-1 text-muted-foreground">Để trống = không giới hạn. Giới hạn chỉ cảnh báo (không chặn) và lưu trên trình duyệt này.</p></details>
    <div className="flex gap-3 overflow-x-auto p-3" tabIndex={0} role="region" aria-label="Bảng Kanban công việc">
      {cols.map((c) => <section key={c.status} aria-label={`Cột ${label(c.status)}`} onDragOver={(e) => { e.preventDefault(); setOver(c.status); }} onDragLeave={() => setOver((o) => (o === c.status ? null : o))} onDrop={(e) => drop(c.status, e)}
        className={cn('w-72 shrink-0 rounded-lg bg-muted/50 p-2 transition-colors', over === c.status && drag && 'bg-primary/10 ring-2 ring-primary')}>
        <h3 className="mb-2 flex items-center justify-between px-1 text-xs font-semibold"><span>{label(c.status)}</span><span className={cn(wip[c.status] && c.total > wip[c.status] ? 'rounded bg-danger/15 px-1.5 py-0.5 text-danger' : 'text-muted-foreground')} title={wip[c.status] ? `Tổng ${c.total} việc, giới hạn ${wip[c.status]}${c.total > wip[c.status] ? ' — ĐÃ VƯỢT' : ''}` : `Tổng ${c.total} việc`}>{c.total}{wip[c.status] ? `/${wip[c.status]}` : ''}{wip[c.status] && c.total > wip[c.status] ? ' · vượt' : ''}</span></h3>
        <ul className="space-y-2">{c.items.map((t: any) => <li key={t.id} draggable onDragStart={(e) => { e.dataTransfer.setData('application/x-task', JSON.stringify({ id: t.id, status: t.status, version: t.version })); e.dataTransfer.effectAllowed = 'move'; setDrag(t.id); }} onDragEnd={() => { setDrag(null); setOver(null); }}
          className={cn('cursor-grab rounded-md border bg-card p-2.5 text-sm shadow-sm active:cursor-grabbing', drag === t.id && 'opacity-50')}>
          <Link href={`/tasks/${t.id}`} className="line-clamp-2 font-medium hover:text-primary hover:underline"><span className="mr-1 text-xs text-muted-foreground">{t.code}</span>{t.title}</Link>
          <p className="mt-1 truncate text-xs text-muted-foreground">{t.company.name}</p>
          <div className="mt-1.5 flex items-center justify-between text-xs"><DeadlineText deadline={t.deadline} daysLeft={t.daysLeft} overdue={t.overdue} done={DONE.includes(t.status)} /><span className="text-muted-foreground">{t.assignee?.fullName.split(' ').slice(-1)[0] ?? 'Chưa giao'}</span></div>
          <Select className="mt-2 h-7 py-0 text-xs" aria-label={`Chuyển trạng thái ${t.code}`} value="" disabled={move.isPending} onChange={(e) => e.target.value && move.mutate({ id: t.id, to: e.target.value, version: t.version })}><option value="">Chuyển…</option>{TASK_STATUSES.filter((s) => s !== t.status).map((s) => <option key={s} value={s}>{label(s)}</option>)}</Select>
        </li>)}</ul>
        {c.total > c.items.length && <div className="mt-2 px-1 text-xs"><p className="text-muted-foreground">Hiển thị {c.items.length}/{c.total}</p>{per < 100 ? <button className="mt-1 text-primary hover:underline" onClick={() => setPer((p) => Math.min(100, p + 30))}>Xem thêm</button> : <button className="mt-1 text-primary hover:underline" onClick={() => onOpenTable(c.status)}>Mở toàn bộ trong dạng bảng</button>}</div>}
      </section>)}
    </div>
  </div>;
}

/* ───────────────────────────── Timeline (Gantt) ───────────────────────────── */
const BAR: Record<string, string> = {
  overdue: 'border-red-600 bg-red-500/20 text-red-900 dark:text-red-200', urgent: 'border-orange-600 bg-orange-500/20 text-orange-900 dark:text-orange-200',
  soon: 'border-amber-600 bg-amber-500/20 text-amber-900 dark:text-amber-200', normal: 'border-sky-600 bg-sky-500/20 text-sky-900 dark:text-sky-200', done: 'border-emerald-600 bg-emerald-500/20 text-emerald-900 dark:text-emerald-200',
};
const LEVEL_LABEL: Record<string, string> = { overdue: 'Quá hạn', urgent: 'Gấp (≤3 ngày)', soon: 'Sắp đến hạn (≤7 ngày)', normal: 'Bình thường', done: 'Đã xong' };

export function GanttView({ params, today }: { params: Record<string, any>; today: string }) {
  const [from, setFrom] = useState(() => addDays(today, -7)); const [span, setSpan] = useState(42); const [groupBy, setGroupBy] = useState<'assignee' | 'company'>('assignee');
  const to = addDays(from, span - 1);
  const q = { ...params, rangeFrom: from, rangeTo: to, page: undefined, pageSize: undefined, sort: undefined, order: undefined };
  const g = useQuery({ queryKey: ['tasks', 'gantt', q], queryFn: () => api<any>(`/tasks/gantt${qs(q)}`), placeholderData: (p) => p });
  const groups = useMemo(() => {
    const m = new Map<string, { key: string; name: string; items: any[] }>();
    for (const t of g.data?.items ?? []) { const k = groupBy === 'assignee' ? t.assignee?.id ?? '_' : t.company.id; const n = groupBy === 'assignee' ? t.assignee?.fullName ?? 'Chưa giao' : t.company.name; if (!m.has(k)) m.set(k, { key: k, name: n, items: [] }); m.get(k)!.items.push(t); }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }, [g.data, groupBy]);
  const { can } = useAuth(); const qc = useQueryClient();
  // Kéo mép phải của thanh (hoặc phím ←/→ khi đang chọn tay nắm) để đổi deadline; luôn có bước xác nhận + lý do, máy chủ vẫn kiểm tra quyền/kỳ đóng/khóa.
  const [dr, setDr] = useState<{ id: string; x0: number; w: number; d: number } | null>(null); const [pend, setPend] = useState<{ t: any; to: string } | null>(null); const [why, setWhy] = useState('');
  const canMove = can('task:assign') && can('task:update');
  const save = useMutation({ mutationFn: () => api(`/tasks/${pend!.t.id}`, { method: 'PUT', body: { deadline: pend!.to, reason: why.trim() || 'Đổi hạn trên timeline', version: pend!.t.version } }), onSuccess: () => { toast.success('Đã đổi deadline.'); setPend(null); setWhy(''); qc.invalidateQueries({ queryKey: ['tasks'] }); }, onError: (e: any) => { toast.error(e.message); setPend(null); qc.invalidateQueries({ queryKey: ['tasks'] }); } });
  const pct = (d: number) => `${(d / span) * 100}%`;
  const days = Array.from({ length: span }, (_, i) => addDays(from, i));
  const weekStarts = days.filter((d, i) => i === 0 || new Date(`${d}T00:00:00Z`).getUTCDay() === 1);
  const todayOff = diffDays(today, from);
  return <div className="p-3">
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <Button size="sm" variant="secondary" aria-label="Lùi 2 tuần" onClick={() => setFrom(addDays(from, -14))}><ChevronLeft className="h-4 w-4" /></Button>
      <Button size="sm" variant="secondary" onClick={() => setFrom(addDays(today, -7))}>Hôm nay</Button>
      <Button size="sm" variant="secondary" aria-label="Tiến 2 tuần" onClick={() => setFrom(addDays(from, 14))}><ChevronRight className="h-4 w-4" /></Button>
      <span className="text-sm font-medium">{fmtDate(from)} – {fmtDate(to)}</span>
      <Select className="w-auto" aria-label="Độ dài khoảng xem" value={span} onChange={(e) => setSpan(+e.target.value)}><option value={28}>4 tuần</option><option value={42}>6 tuần</option><option value={91}>13 tuần</option><option value={182}>26 tuần</option></Select>
      <Select className="w-auto" aria-label="Nhóm theo" value={groupBy} onChange={(e) => setGroupBy(e.target.value as any)}><option value="assignee">Nhóm theo người làm</option><option value="company">Nhóm theo doanh nghiệp</option></Select>
      <ul className="ml-auto flex flex-wrap gap-1.5 text-xs" aria-label="Chú giải màu">{Object.keys(BAR).map((k) => <li key={k}><span className={cn('inline-flex items-center rounded border-l-4 px-1.5 py-0.5', BAR[k])}>{LEVEL_LABEL[k]}</span></li>)}</ul>
    </div>
    {g.isLoading ? <Spinner /> : g.error ? <ErrorBox error={g.error} retry={() => g.refetch()} /> : !groups.length ? <Empty title="Không có việc trong khoảng này" hint="Đổi khoảng thời gian hoặc nới lỏng bộ lọc." /> : <>
      {g.data.truncated && <p role="status" className="mb-2 rounded border border-amber-500/40 bg-amber-500/10 p-2 text-xs">Chỉ hiển thị {g.data.items.length}/{g.data.total} việc đầu tiên (sắp theo deadline) — hãy thu hẹp bộ lọc hoặc khoảng xem.</p>}
      <div className="overflow-x-auto rounded-md border" tabIndex={0} role="region" aria-label="Biểu đồ timeline công việc">
        <div style={{ minWidth: Math.max(720, 200 + span * 22) }}>
          <div className="flex border-b bg-muted/50 text-xs font-medium"><div className="w-48 shrink-0 border-r p-2">{groupBy === 'assignee' ? 'Người làm' : 'Doanh nghiệp'}</div>
            <div className="relative h-8 flex-1">{weekStarts.map((d) => <span key={d} className="absolute top-2 whitespace-nowrap border-l pl-1 text-muted-foreground" style={{ left: pct(diffDays(d, from)) }}>{fmtDate(d).slice(0, 5)}</span>)}</div></div>
          {groups.map((grp) => <div key={grp.key} className="border-b last:border-0">
            <div className="flex bg-muted/20"><div className="w-48 shrink-0 truncate border-r p-2 text-xs font-semibold" title={grp.name}>{grp.name} <span className="font-normal text-muted-foreground">({grp.items.length})</span></div><div className="flex-1" /></div>
            {grp.items.map((t: any) => { const s = Math.max(0, diffDays(t.assignedDate, from)); const e = Math.min(span - 1, diffDays(t.deadline, from)); const clipL = diffDays(t.assignedDate, from) < 0; const clipR = diffDays(t.deadline, from) > span - 1; const mv = canMove && !clipR && !DONE.includes(t.status); const dd = dr && dr.id === t.id ? dr.d : 0; const e2 = Math.max(s, Math.min(span - 1, e + dd));
              return <div key={t.id} className="flex items-center border-t border-dashed"><div className="w-48 shrink-0 truncate border-r px-2 py-1 text-xs text-muted-foreground" title={groupBy === 'assignee' ? t.company.name : t.assignee?.fullName ?? 'Chưa giao'}>{groupBy === 'assignee' ? t.company.name : t.assignee?.fullName ?? 'Chưa giao'}</div>
                <div className="relative h-8 flex-1">
                  {weekStarts.map((d) => <span key={d} aria-hidden className="absolute inset-y-0 border-l border-border/60" style={{ left: pct(diffDays(d, from)) }} />)}
                  {todayOff >= 0 && todayOff < span && <span aria-hidden className="absolute inset-y-0 z-10 w-0.5 bg-primary" style={{ left: pct(todayOff + 0.5) }} />}
                  <Link href={`/tasks/${t.id}`} title={`${t.code} · ${t.title}\nGiao ${fmtDate(t.assignedDate)} → hạn ${fmtDate(t.deadline)}\n${label(t.status)} · ${LEVEL_LABEL[t.level]}`} aria-label={`${t.code} ${t.title}, giao ${fmtDate(t.assignedDate)}, hạn ${fmtDate(t.deadline)}, ${label(t.status)}, ${LEVEL_LABEL[t.level]}`}
                    className={cn('absolute top-1 flex h-6 items-center overflow-hidden whitespace-nowrap border-l-4 px-1.5 text-[11px] font-medium hover:brightness-95', BAR[t.level], clipL ? 'rounded-l-none' : 'rounded-l', clipR ? 'rounded-r-none' : 'rounded-r')}
                    style={{ left: pct(s), width: `max(${pct(e2 - s + 1)}, 22px)` }}>{clipL && '◂ '}{t.code} {t.title}{clipR && ' ▸'}</Link>
                  {mv && <span role="slider" tabIndex={0} aria-label={`Đổi deadline ${t.code}`} aria-valuetext={`Hạn ${fmtDate(t.deadline)}. Nhấn mũi tên trái hoặc phải để đổi 1 ngày`} aria-valuenow={diffDays(t.deadline, t.assignedDate)} aria-valuemin={0} aria-valuemax={3650} title="Kéo để đổi deadline" style={{ left: `calc(${pct(e2 + 1)} - 6px)`, touchAction: 'none' }}
                    className={cn('absolute top-1 z-20 h-6 w-2 cursor-ew-resize rounded bg-foreground/50 hover:bg-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary', dd !== 0 && 'bg-primary')}
                    onKeyDown={(ev) => { if (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft') { ev.preventDefault(); const to = addDays(t.deadline, ev.key === 'ArrowRight' ? 1 : -1); if (to >= t.assignedDate) setPend({ t, to }); } }}
                    onPointerDown={(ev) => { ev.preventDefault(); ev.currentTarget.setPointerCapture(ev.pointerId); setDr({ id: t.id, x0: ev.clientX, w: ev.currentTarget.parentElement!.getBoundingClientRect().width, d: 0 }); }}
                    onPointerMove={(ev) => { if (dr && dr.id === t.id) setDr({ ...dr, d: Math.round(((ev.clientX - dr.x0) / dr.w) * span) }); }}
                    onPointerUp={() => { if (dr && dr.id === t.id) { const to = addDays(t.deadline, dr.d); if (dr.d !== 0 && to >= t.assignedDate) setPend({ t, to }); setDr(null); } }} onPointerCancel={() => setDr(null)} />}</div></div>; })}
          </div>)}
        </div>
      </div>
      <p className="mt-2 text-xs text-muted-foreground">Mỗi thanh chạy từ ngày giao việc đến deadline; đường xanh đậm là hôm nay. {g.data.total} việc trong khoảng.{canMove && ' Kéo tay nắm ở mép phải thanh (hoặc chọn rồi nhấn ← →) để đổi deadline.'}</p></>}
    <Modal open={!!pend} onClose={() => { setPend(null); setWhy(''); }} title="Đổi deadline công việc" footer={<><Button variant="secondary" onClick={() => { setPend(null); setWhy(''); }}>Hủy</Button><Button loading={save.isPending} onClick={() => save.mutate()}>Đổi deadline</Button></>}>
      {pend && <div className="space-y-3 text-sm"><p><b>{pend.t.code}</b> {pend.t.title}<br />Hạn hiện tại <b>{fmtDate(pend.t.deadline)}</b> → hạn mới <b>{fmtDate(pend.to)}</b> ({diffDays(pend.to, pend.t.deadline) > 0 ? '+' : ''}{diffDays(pend.to, pend.t.deadline)} ngày).</p><Field label="Lý do (ghi vào lịch sử công việc)">{(id) => <Input id={id} value={why} onChange={(e) => setWhy(e.target.value)} maxLength={500} autoFocus />}</Field></div>}
    </Modal>
  </div>;
}

/* ───────────────────────────── Workload ───────────────────────────── */
const CELL: Record<string, string> = { none: 'text-muted-foreground', ok: 'bg-emerald-500/15 text-emerald-900 dark:text-emerald-200', high: 'bg-amber-500/25 text-amber-900 dark:text-amber-200', over: 'bg-red-500/25 font-semibold text-red-900 dark:text-red-200' };

export function WorkloadView({ params, onOpenAssignee }: { params: Record<string, any>; onOpenAssignee: (id: string) => void }) {
  const [weeks, setWeeks] = useState(6);
  const q = { ...params, weeks, page: undefined, pageSize: undefined, sort: undefined, order: undefined, status: undefined };
  const w = useQuery({ queryKey: ['tasks', 'workload', q], queryFn: () => api<any>(`/tasks/workload${qs(q)}`), placeholderData: (p) => p });
  if (w.isLoading) return <Spinner />;
  if (w.error) return <ErrorBox error={w.error} retry={() => w.refetch()} />;
  const d = w.data; const cap = d.capacity;
  const lvl = (n: number) => (n > cap.maxPerWeek ? 'over' : n > cap.maxPerWeek * 0.7 ? 'high' : n > 0 ? 'ok' : 'none');
  if (!d.rows.length && !d.unassigned) return <Empty title="Chưa có việc đang mở" hint="Không có công việc chưa hoàn thành trong phạm vi và bộ lọc hiện tại." />;
  return <div className="p-3">
    <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
      <Select className="w-auto" aria-label="Số tuần" value={weeks} onChange={(e) => setWeeks(+e.target.value)}><option value={4}>4 tuần tới</option><option value={6}>6 tuần tới</option><option value={8}>8 tuần tới</option><option value={12}>12 tuần tới</option></Select>
      <span className="text-muted-foreground">Năng lực cấu hình: tối đa {cap.maxOpen} việc đang mở/người, {cap.maxPerWeek} deadline/tuần, {cap.maxOverdue} việc quá hạn. Chỉ tính việc chưa hoàn thành mà bạn có quyền thấy.</span>
      <ul className="ml-auto flex gap-1.5" aria-label="Chú giải màu">{[['ok', 'Ổn'], ['high', 'Gần ngưỡng (>70%)'], ['over', 'Vượt ngưỡng']].map(([k, l]) => <li key={k}><span className={cn('rounded px-1.5 py-0.5', CELL[k])}>{l}</span></li>)}</ul>
    </div>
    <div className="overflow-x-auto rounded-md border" tabIndex={0} role="region" aria-label="Bảng khối lượng công việc theo người">
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-xs"><tr><th scope="col" className="p-2 text-left">Nhân viên</th><th scope="col" className="p-2 text-right">Đang mở</th><th scope="col" className="p-2 text-right">Quá hạn</th>{d.weeks.map((x: any) => <th key={x.start} scope="col" className="p-2 text-center font-medium" title={`${fmtDate(x.start)} – ${fmtDate(x.end)}`}>{fmtDate(x.start).slice(0, 5)}</th>)}<th scope="col" className="p-2 text-center">Sau đó</th></tr></thead>
        <tbody>
          {d.rows.map((r: any) => <tr key={r.userId} className="border-t">
            <th scope="row" className="p-2 text-left font-medium"><button className="hover:text-primary hover:underline" title="Xem danh sách việc của người này" onClick={() => onOpenAssignee(r.userId)}>{r.fullName}</button>{r.locked && <span className="ml-1 text-xs text-muted-foreground">(đã khóa)</span>}{r.overloaded && <span className="ml-2"><Tag tone="danger">Quá tải</Tag></span>}</th>
            <td className="p-2 text-right"><span className={cn('rounded px-1.5 py-0.5', r.open > cap.maxOpen ? CELL.over : r.open > cap.maxOpen * 0.7 ? CELL.high : r.open ? CELL.ok : CELL.none)}>{r.open}</span> <span className="text-xs text-muted-foreground">({r.loadPct}%)</span></td>
            <td className="p-2 text-right"><span className={cn('rounded px-1.5 py-0.5', r.overdue > cap.maxOverdue ? CELL.over : r.overdue ? CELL.high : CELL.none)}>{r.overdue}</span></td>
            {r.weeks.map((n: number, i: number) => <td key={i} className="p-1 text-center"><span className={cn('block rounded px-2 py-1', CELL[lvl(n)])}>{n || '·'}</span></td>)}
            <td className="p-1 text-center"><span className={cn('block rounded px-2 py-1', r.later ? CELL.ok : CELL.none)}>{r.later || '·'}</span></td></tr>)}
          {d.unassigned && <tr className="border-t bg-amber-500/5"><th scope="row" className="p-2 text-left font-medium">Chưa giao cho ai</th><td className="p-2 text-right">{d.unassigned.open}</td><td className="p-2 text-right">{d.unassigned.overdue}</td>{d.unassigned.weeks.map((n: number, i: number) => <td key={i} className="p-1 text-center"><span className="block px-2 py-1">{n || '·'}</span></td>)}<td className="p-1 text-center">{d.unassigned.later || '·'}</td></tr>}
        </tbody>
      </table>
    </div>
    <p className="mt-2 text-xs text-muted-foreground">Các cột tuần là số việc có deadline rơi vào tuần đó (từ thứ Hai). Việc quá hạn từ tuần trước chỉ nằm ở cột “Quá hạn”. Bấm tên để xem danh sách việc của người đó.</p>
  </div>;
}
