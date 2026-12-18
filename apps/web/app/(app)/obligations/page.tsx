'use client';
import Link from 'next/link';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { OBLIGATION_KINDS } from '@taxflow/shared';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useGlobalFilter } from '@/lib/filters';
import { Button, Card, Empty, ErrorBox, Input, Modal, PageHeader, Pagination, Progress, Select, Spinner, Stat, TableWrap, Tag, Td, Th } from '@/components/ui';
import { StatusBadge } from '@/lib/hooks';
import { fmtDate, qs, todayIso } from '@/lib/utils';

const STATE: Record<string, { label: string; tone: 'neutral' | 'info' | 'success' | 'warn' | 'danger'; hint: string }> = {
  MISSING: { label: 'Chưa có việc', tone: 'warn', hint: 'Đủ điều kiện để tạo việc.' },
  HAS_TASK: { label: 'Đã có việc', tone: 'success', hint: '' },
  DRAFT: { label: 'Nháp – chưa xác nhận', tone: 'neutral', hint: 'Cần người có quyền xác nhận quy tắc hạn trước khi tạo việc.' },
  NO_TASK_TYPE: { label: 'Thiếu loại việc', tone: 'danger', hint: 'Chọn loại công việc cho nghĩa vụ này trong hồ sơ doanh nghiệp.' },
  COMPANY_LOCKED: { label: 'DN đang khóa', tone: 'neutral', hint: 'Mở khóa doanh nghiệp để tạo việc.' },
  COMPANY_INACTIVE: { label: 'DN ngừng dịch vụ', tone: 'neutral', hint: 'Doanh nghiệp không ở trạng thái đang phục vụ.' },
  PERIOD_CLOSED: { label: 'Kỳ đã đóng', tone: 'neutral', hint: 'Mở lại kỳ trong Cài đặt → Kỳ kê khai.' },
};
const TYPE_LABEL: Record<string, string> = { MONTH: 'Tháng', QUARTER: 'Quý', HALF_YEAR: '6 tháng', YEAR: 'Năm' };
const ruleText = (r: { monthsAfterPeriodEnd: number; day: number }) => `Ngày ${r.day} ${r.monthsAfterPeriodEnd === 0 ? 'của tháng kết thúc kỳ' : `của tháng thứ ${r.monthsAfterPeriodEnd} sau kỳ`}`;

type Loop = { done: number; total: number; running: boolean; last?: any; errors: any[] };
/** Gọi liên tục một API "tối đa 500 / lần" cho tới khi hết việc (hoặc không còn tiến triển) – người dùng thấy tiến độ và có thể dừng. */
function useLoop(path: string, key: string, onDone: () => void) {
  const [st, setSt] = useState<Loop | null>(null); const stop = useRef(false);
  const start = async (body: any, first: any) => {
    stop.current = false; let done = 0; const total = first?.candidates ?? 0; const errors: any[] = []; let last: any = null;
    setSt({ done, total, running: true, errors });
    for (let i = 0; i < 60 && !stop.current; i++) {
      try { last = await api<any>(path, { body }); } catch (e: any) { toast.error(e.message); break; }
      const n = last[key] ?? 0; done += n; errors.push(...(last.errors ?? []));
      setSt({ done, total, running: true, last, errors: [...errors] });
      if (!last.remaining || !n) break;
    }
    setSt({ done, total, running: false, last, errors }); onDone();
  };
  return { st, start, stop: () => { stop.current = true; }, reset: () => setSt(null) };
}

function MatrixView({ year, setYear }: { year: number; setYear: (n: number) => void }) {
  const [type, setType] = useState('MONTH'); const [kind, setKind] = useState(''); const [q, setQ] = useState(''); const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [type, kind, q, year]);
  const params = { year, type, kind, q: q.trim() || undefined, page, pageSize: 25 };
  const m = useQuery({ queryKey: ['obligations-matrix', params], queryFn: () => api<any>(`/obligations/matrix${qs(params)}`), placeholderData: (p) => p });
  const cell = (c: any) => {
    if (!c) return <span className="text-muted-foreground" aria-label="Không có nghĩa vụ">·</span>;
    const parts = [`${c.done}/${c.total} xong`]; if (c.overdue) parts.push(`${c.overdue} quá hạn`); if (c.missingOverdue) parts.push(`${c.missingOverdue} thiếu việc đã quá hạn`); else if (c.missing) parts.push(`${c.missing} chưa có việc`); if (c.blocked) parts.push(`${c.blocked} chưa tạo được`);
    const tone = c.overdue || c.missingOverdue ? 'danger' : c.missing || c.blocked ? 'warn' : c.done === c.total ? 'success' : 'info';
    return <Tag tone={tone as any}><span title={parts.join(' · ')} aria-label={parts.join(', ')}>{c.done}/{c.total}{c.overdue || c.missingOverdue ? ' !' : c.missing ? ' ?' : ''}</span></Tag>;
  };
  return <div>
    <Card className="mb-3 p-3"><div className="flex flex-wrap items-center gap-2">
      <Input className="w-24" type="number" aria-label="Năm của ma trận" value={year} onChange={(e) => setYear(Number(e.target.value) || year)} />
      <Select className="w-auto" aria-label="Loại kỳ của ma trận" value={type} onChange={(e) => setType(e.target.value)}><option value="MONTH">Theo tháng</option><option value="QUARTER">Theo quý</option><option value="HALF_YEAR">Theo 6 tháng</option><option value="YEAR">Theo năm</option></Select>
      <Select className="w-auto" aria-label="Loại nghĩa vụ của ma trận" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Mọi loại nghĩa vụ</option>{OBLIGATION_KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</Select>
      <Input className="w-56" aria-label="Tìm doanh nghiệp trong ma trận" placeholder="Tìm tên / MST / mã DN" value={q} onChange={(e) => setQ(e.target.value)} />
    </div>
    <p className="mt-2 text-xs text-muted-foreground">Mỗi ô: <b>số nghĩa vụ đã xong / tổng</b>. “!” = có việc quá hạn hoặc nghĩa vụ đã quá hạn mà chưa có việc; “?” = còn nghĩa vụ chưa có việc; “·” = không có nghĩa vụ trong kỳ.</p></Card>
    <Card>
      {m.isLoading ? <Spinner /> : m.error ? <ErrorBox error={m.error} retry={() => m.refetch()} /> : m.data?.note ? <Empty title="Chưa có kỳ" hint={m.data.note} /> : !m.data?.items.length ? <Empty title="Không có doanh nghiệp phù hợp" hint="Chưa có nghĩa vụ nào cho loại kỳ này, hoặc bạn không được xem doanh nghiệp nào." /> : <>
        <TableWrap><thead><tr><Th>Doanh nghiệp</Th>{m.data.periods.map((p: any) => <Th key={p.id} className="text-center"><span className="whitespace-nowrap">{p.label}</span>{p.isClosed ? ' (đóng)' : ''}</Th>)}</tr></thead>
          <tbody>{m.data.items.map((r: any) => <tr key={r.company.id} className="border-t">
            <Td><Link href={`/companies/${r.company.id}?tab=obligations`} className="font-medium hover:underline">{r.company.name}</Link><p className="text-xs text-muted-foreground">{r.company.taxCode}{r.company.isLocked ? ' · đang khóa' : ''}</p></Td>
            {m.data.periods.map((p: any) => <Td key={p.id} className="text-center">{cell(r.cells[p.id])}</Td>)}</tr>)}</tbody></TableWrap>
        <Pagination page={page} pageSize={25} total={m.data.total} onPage={setPage} /></>}
    </Card>
  </div>;
}

function Inner() {
  const sp = useSearchParams(); const { can } = useAuth(); const g = useGlobalFilter(); const qc = useQueryClient();
  const [year, setYear] = useState(Number(sp.get('year')) || new Date().getFullYear()); const [periodId, setPeriodId] = useState(sp.get('periodId') ?? '');
  const [state, setState] = useState(sp.get('state') ?? ''); const [kind, setKind] = useState(''); const [page, setPage] = useState(1); const [gen, setGen] = useState(false); const [sync, setSync] = useState(false); const [view, setView] = useState<'list' | 'matrix'>(sp.get('view') === 'matrix' ? 'matrix' : 'list');
  const periods = useQuery({ queryKey: ['periods-year', year, 'cover'], queryFn: () => api<any[]>(`/tax-periods?year=${year}`) });
  const list = useMemo(() => (periods.data ?? []).filter((p) => p.type !== 'CUSTOM').sort((a, b) => (a.startDate < b.startDate ? 1 : -1)), [periods.data]);
  useEffect(() => { // mặc định: kỳ THÁNG gần nhất đã kết thúc (nơi thường có việc cần theo dõi); nếu chưa có thì kỳ đầu danh sách
    if (!list.length || list.some((p) => p.id === periodId)) return;
    setPeriodId((list.find((p) => p.type === 'MONTH' && p.endDate <= todayIso()) ?? list[0]).id);
  }, [list, periodId]);
  useEffect(() => setPage(1), [periodId, state, kind, g.companyId]);
  const params = { periodId, state, kind, companyId: g.companyId, page, pageSize: 25 };
  const cov = useQuery({ queryKey: ['obligations-coverage', params], queryFn: () => api<any>(`/obligations/coverage${qs(params)}`), enabled: !!periodId, placeholderData: (p) => p });
  const s = cov.data?.summary; const canGen = can('obligation:manage') && can('task:create') && !cov.data?.period?.isClosed;
  const body = { periodId, kind: kind || undefined, companyId: g.companyId || undefined };
  const preview = useMutation({ mutationFn: () => api<any>('/obligations/generate-tasks', { body: { ...body, dryRun: true } }), onError: (e: any) => toast.error(e.message) });
  const refresh = () => { qc.invalidateQueries({ queryKey: ['obligations-coverage'] }); qc.invalidateQueries({ queryKey: ['obligations-matrix'] }); qc.invalidateQueries({ queryKey: ['tasks'] }); };
  const genLoop = useLoop('/obligations/generate-tasks', 'created', refresh);
  const openGen = () => { genLoop.reset(); preview.reset(); setGen(true); preview.mutate(); };
  // đồng bộ hạn việc theo quy tắc
  const canSync = can('obligation:manage') && can('task:assign');
  const syncBody = { periodId: periodId || undefined, kind: kind || undefined, companyId: g.companyId || undefined };
  const syncPrev = useMutation({ mutationFn: () => api<any>('/obligations/sync-deadlines', { body: { ...syncBody, dryRun: true } }), onError: (e: any) => toast.error(e.message) });
  const syncLoop = useLoop('/obligations/sync-deadlines', 'updated', refresh);
  const openSync = () => { syncLoop.reset(); syncPrev.reset(); setSync(true); syncPrev.mutate(); };
  const done = genLoop.st;

  return <div>
    <PageHeader title="Nghĩa vụ thuế theo kỳ" sub="Nghĩa vụ nào của doanh nghiệp đến hạn trong kỳ, đã có công việc chưa — và tạo việc từ quy tắc hạn đã xác nhận" actions={<div className="flex flex-wrap gap-2">{can('obligation:manage') && <Link href="/imports?entity=obligations" className="inline-flex h-9 items-center rounded-md border px-3 text-sm hover:bg-muted">Nhập từ Excel</Link>}{view === 'list' && canSync && !!s?.deadlineMismatch && <Button variant="secondary" onClick={openSync}>Đồng bộ hạn ({s.deadlineMismatch})</Button>}{view === 'list' && canGen && !!s?.MISSING && <Button onClick={openGen}>Tạo việc cho {s.MISSING} nghĩa vụ còn thiếu</Button>}</div>} />
    <div role="tablist" aria-label="Cách xem" className="mb-3 flex gap-1">{([['list', 'Theo kỳ'], ['matrix', 'Ma trận cả năm']] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={view === k} onClick={() => setView(k)} className={`rounded-md px-3 py-1.5 text-sm ${view === k ? 'bg-primary text-primary-foreground' : 'border hover:bg-muted'}`}>{l}</button>)}</div>
    {view === 'matrix' ? <MatrixView year={year} setYear={setYear} /> : <>
    <div role="note" className="mb-3 rounded-md border border-warn/40 bg-warn/10 p-3 text-sm">Hệ thống <b>không có hạn nộp mặc định theo luật</b>. Hạn ở đây được tính từ quy tắc do bạn nhập trong hồ sơ doanh nghiệp (kèm căn cứ pháp lý) và <b>chỉ quy tắc đã được xác nhận</b> mới được dùng để tạo việc. Ngày nghỉ/lễ lấy theo Cài đặt của tổ chức.</div>
    <Card className="mb-3 p-3"><div className="flex flex-wrap items-center gap-2">
      <Input className="w-24" type="number" aria-label="Năm" value={year} onChange={(e) => setYear(Number(e.target.value) || year)} />
      <Select className="w-auto min-w-44" aria-label="Kỳ cần xem nghĩa vụ" value={periodId} onChange={(e) => setPeriodId(e.target.value)}>{periods.isLoading ? <option>Đang tải…</option> : !list.length ? <option value="">Chưa có kỳ nào</option> : null}{list.map((p) => <option key={p.id} value={p.id}>{p.label} ({TYPE_LABEL[p.type]}){p.isClosed ? ' – đã đóng' : ''}</option>)}</Select>
      <Select className="w-auto" aria-label="Loại nghĩa vụ" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Mọi loại nghĩa vụ</option>{OBLIGATION_KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</Select>
      <Select className="w-auto" aria-label="Trạng thái" value={state} onChange={(e) => setState(e.target.value)}><option value="">Mọi trạng thái</option><option value="MISSING">Chưa có việc</option><option value="HAS_TASK">Đã có việc</option><option value="BLOCKED">Chưa tạo được (nháp, thiếu loại việc, khóa…)</option></Select>
      {g.companyId && <span className="text-xs text-muted-foreground">Đang lọc theo doanh nghiệp: {g.companyName}</span>}
      {!list.length && !periods.isLoading && <Link href="/settings" className="text-sm text-primary hover:underline">Tạo kỳ trong Cài đặt</Link>}
    </div></Card>
    {s && <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      <Stat label="Nghĩa vụ trong kỳ" value={s.total} /><Stat label="Đã có việc" value={s.HAS_TASK} tone="success" onClick={() => setState('HAS_TASK')} /><Stat label="Chưa có việc" value={s.MISSING} tone={s.MISSING ? 'warn' : undefined} onClick={() => setState('MISSING')} />
      <Stat label="Chưa tạo được" value={s.DRAFT + s.NO_TASK_TYPE + s.COMPANY_LOCKED + s.COMPANY_INACTIVE + s.PERIOD_CLOSED} onClick={() => setState('BLOCKED')} sub="nháp, thiếu loại việc, khóa…" /><Stat label="Quá hạn, chưa có việc" value={s.overdueWithoutTask} tone={s.overdueWithoutTask ? 'danger' : undefined} /><Stat label="Việc lệch hạn quy tắc" value={s.deadlineMismatch} tone={s.deadlineMismatch ? 'warn' : undefined} sub="hạn việc ≠ hạn theo quy tắc" /></div>}
    <Card>
      {!periodId ? <Empty title="Chọn một kỳ kê khai" hint="Kỳ được tạo trong Cài đặt → Kỳ kê khai." /> : cov.isLoading ? <Spinner /> : cov.error ? <ErrorBox error={cov.error} retry={() => cov.refetch()} /> : cov.data?.note ? <Empty title="Kỳ này không có nghĩa vụ" hint={cov.data.note} /> : !cov.data?.items.length ? <Empty title="Không có nghĩa vụ phù hợp" hint="Khai báo nghĩa vụ trong hồ sơ doanh nghiệp → tab Nghĩa vụ thuế, hoặc đổi bộ lọc." /> : <>
        <TableWrap><thead><tr><Th>Doanh nghiệp</Th><Th>Nghĩa vụ</Th><Th>Hạn theo quy tắc</Th><Th>Trạng thái</Th><Th>Công việc</Th></tr></thead>
          <tbody>{cov.data.items.map((r: any) => { const st = STATE[r.state]; return <tr key={r.obligationId} className="border-t">
            <Td><Link href={`/companies/${r.company.id}?tab=obligations`} className="font-medium hover:underline">{r.company.name}</Link><p className="text-xs text-muted-foreground">{r.company.taxCode}</p></Td>
            <Td><p>{r.name}</p><p className="text-xs text-muted-foreground">{OBLIGATION_KINDS.find((k) => k.key === r.kind)?.label ?? r.kind} · {ruleText(r.dueRule)}</p></Td>
            <Td className="whitespace-nowrap">{fmtDate(r.dueDate)}{r.rawOverdue && <p className="text-xs text-danger">Đã quá hạn, chưa có việc</p>}</Td>
            <Td><Tag tone={st.tone}>{st.label}</Tag>{st.hint && <p className="mt-0.5 max-w-52 text-xs text-muted-foreground">{st.hint}</p>}</Td>
            <Td>{r.task ? <><Link href={`/tasks/${r.task.id}`} className="font-medium hover:underline">{r.task.code}</Link> <StatusBadge status={r.task.status} /><p className="text-xs text-muted-foreground">{r.task.assignee?.fullName ?? 'Chưa giao'} · hạn {fmtDate(r.task.deadline)}</p>{r.task.deadlineMismatch && <p className="text-xs text-warn">Hạn việc khác hạn theo quy tắc ({fmtDate(r.dueDate)})</p>}</> : '—'}</Td></tr>; })}</tbody></TableWrap>
        <Pagination page={page} pageSize={25} total={cov.data.total} onPage={setPage} /></>}
    </Card>

    </>}

    <Modal open={gen} onClose={() => setGen(false)} title="Tạo việc từ nghĩa vụ đã xác nhận" footer={<><Button variant="secondary" onClick={() => { genLoop.stop(); setGen(false); }}>{done?.running ? 'Dừng' : 'Đóng'}</Button>{!done && <Button disabled={!preview.data?.candidates || preview.isPending} onClick={() => genLoop.start(body, preview.data)}>Tạo {preview.data?.candidates ?? 0} công việc{(preview.data?.candidates ?? 0) > 500 ? ' (nhiều lượt)' : ''}</Button>}</>}>
      {preview.isPending ? <Spinner /> : preview.data && <div className="space-y-3 text-sm" role="status">
        <p>Kỳ <b>{preview.data.period}</b>: <b>{preview.data.candidates}</b> nghĩa vụ đã xác nhận còn thiếu việc{preview.data.remaining > 0 && <> — hệ thống tạo tuần tự từng lượt 500 việc cho tới khi xong</>}.</p>
        {preview.data.withoutAssignee > 0 && <p className="text-warn">{preview.data.withoutAssignee} việc sẽ chưa có người thực hiện (doanh nghiệp chưa có người phụ trách chính/phụ).</p>}
        {Object.keys(preview.data.blocked).length > 0 && <p className="text-muted-foreground">Không tạo được: {Object.entries(preview.data.blocked).map(([k, n]) => `${STATE[k]?.label ?? k} ${n}`).join(' · ')}.</p>}
        {preview.data.sample.length > 0 && <div><p className="mb-1 font-medium">Ví dụ:</p><ul className="space-y-1 text-xs">{preview.data.sample.map((x: any, i: number) => <li key={i} className="rounded border p-2">{x.title}<br /><span className="text-muted-foreground">Hạn {fmtDate(x.deadline)}</span></li>)}</ul></div>}
        {done && <div className="rounded border border-success/40 bg-success/10 p-2" role="status" aria-live="polite">
          {done.running && <Progress value={done.total ? Math.min(100, Math.round((done.done / done.total) * 100)) : 0} label="Tiến độ tạo việc" />}
          <p>{done.running ? 'Đang tạo… ' : ''}Đã tạo <b>{done.done}</b> công việc{done.last?.skippedExisting ? `, bỏ qua ${done.last.skippedExisting} (đã có)` : ''}{done.errors.length ? `, lỗi ${done.errors.length}` : ''}.{!done.running && done.last?.remaining > 0 && <> Còn {done.last.remaining} nghĩa vụ chưa tạo (lỗi hoặc đã dừng) — mở lại hộp thoại để tạo tiếp.</>}</p>
          {done.errors.length > 0 && <ul className="mt-1 text-xs">{done.errors.slice(0, 5).map((e: any, i: number) => <li key={i}>{e.company} – {e.obligation}: {e.error}</li>)}</ul>}</div>}
      </div>}
    </Modal>

    <Modal open={sync} onClose={() => { syncLoop.stop(); setSync(false); }} title="Đồng bộ hạn công việc theo quy tắc" footer={<><Button variant="secondary" onClick={() => { syncLoop.stop(); setSync(false); }}>{syncLoop.st?.running ? 'Dừng' : 'Đóng'}</Button>{!syncLoop.st && <Button disabled={!syncPrev.data?.candidates || syncPrev.isPending} onClick={() => syncLoop.start(syncBody, syncPrev.data)}>Cập nhật hạn của {syncPrev.data?.candidates ?? 0} việc</Button>}</>}>
      {syncPrev.isPending ? <Spinner /> : syncPrev.data && <div className="space-y-3 text-sm" role="status">
        <p>Có <b>{syncPrev.data.candidates}</b> việc đang mở có hạn khác hạn theo quy tắc đã xác nhận{periodId ? ' (trong kỳ đang chọn)' : ''}. Mỗi việc đổi hạn được ghi lại lý do “đồng bộ theo quy tắc” trong lịch sử.</p>
        {Object.values(syncPrev.data.skipped ?? {}).some((n: any) => n > 0) && <p className="text-muted-foreground">Không đổi được: {[['done', 'đã hoàn thành'], ['periodClosed', 'kỳ đã đóng'], ['companyLocked', 'DN đang khóa'], ['draftRule', 'quy tắc chưa xác nhận']].filter(([k]) => syncPrev.data.skipped[k] > 0).map(([k, l]) => `${l} ${syncPrev.data.skipped[k]}`).join(' · ')}.</p>}
        {syncPrev.data.sample?.length > 0 && <ul className="space-y-1 text-xs">{syncPrev.data.sample.map((x: any, i: number) => <li key={i} className="rounded border p-2">{x.task} · {x.company}<br /><span className="text-muted-foreground">Hạn hiện tại {fmtDate(x.from)} → theo quy tắc {fmtDate(x.to)}</span></li>)}</ul>}
        {syncLoop.st && <div className="rounded border border-success/40 bg-success/10 p-2" role="status" aria-live="polite">{syncLoop.st.running && <Progress value={syncLoop.st.total ? Math.min(100, Math.round((syncLoop.st.done / syncLoop.st.total) * 100)) : 0} label="Tiến độ đồng bộ" />}<p>{syncLoop.st.running ? 'Đang cập nhật… ' : ''}Đã cập nhật hạn <b>{syncLoop.st.done}</b> việc{syncLoop.st.errors.length ? `, lỗi ${syncLoop.st.errors.length}` : ''}.</p>{syncLoop.st.errors.slice(0, 5).map((e: any, i: number) => <p key={i} className="text-xs">{e.task}: {e.error}</p>)}</div>}
      </div>}
    </Modal>
  </div>;
}
export default function ObligationsPage() { return <Suspense fallback={<Spinner />}><Inner /></Suspense>; }
