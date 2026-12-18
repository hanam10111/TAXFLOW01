'use client';
import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, FileUp, Lock, Plus } from 'lucide-react';
import { COMPANY_STATUS_LABEL, RISK_LABEL } from '@taxflow/shared';
import { api, download } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Badge, BulkBar, Button, Card, Empty, ErrorBox, Field, Input, Modal, PageHeader, Pagination, Select, Spinner, TableWrap, Td, Textarea, Th } from '@/components/ui';
import { CompanyForm } from '@/components/company-form';
import { useDebounced, useEmployees, useTags } from '@/lib/hooks';
import { LEVEL_TONE, cn, fmtDate, qs } from '@/lib/utils';

const EMPTY = { q: '', status: '', groupName: '', riskLevel: '', assigneeId: '', hasOverdue: '', unassigned: '' };

function Inner() {
  const sp = useSearchParams(); const { can } = useAuth(); const qc = useQueryClient(); const emps = useEmployees();
  const [f, setF] = useState<typeof EMPTY>(() => ({ ...EMPTY, ...Object.fromEntries(Object.keys(EMPTY).map((k) => [k, sp.get(k) ?? '']).filter(([, v]) => v)) }));
  const [page, setPage] = useState(1); const [create, setCreate] = useState(!!sp.get('new')); const [sel, setSel] = useState<Set<string>>(new Set()); const [bulk, setBulk] = useState(false); const [exp, setExp] = useState(false); const [dup, setDup] = useState(false); const [allMatch, setAllMatch] = useState(false);
  const dq = useDebounced(f.q); const params = { ...f, q: dq, page, pageSize: 25 };
  useEffect(() => { setPage(1); setSel(new Set()); setAllMatch(false); }, [f]);
  useEffect(() => { setAllMatch(false); }, [page]);
  const list = useQuery({ queryKey: ['companies', params], queryFn: () => api<any>(`/companies${qs(params)}`), placeholderData: (p) => p });
  const facets = useQuery({ queryKey: ['company-facets'], queryFn: () => api<any>('/companies/facets') });
  const set = (k: keyof typeof EMPTY, v: string) => setF((x) => ({ ...x, [k]: v }));
  const items: any[] = list.data?.items ?? []; const active = Object.values(f).filter(Boolean).length;
  return <div>
    <PageHeader title="Doanh nghiệp" sub={list.data ? `${list.data.total} doanh nghiệp` : undefined} actions={<>
      {can('company:export') && <Button variant="secondary" onClick={() => setExp(true)}><Download className="h-4 w-4" />Xuất Excel</Button>}
      {can('company:export') && <Button variant="secondary" onClick={() => download('/companies/contacts/export', 'lien-he-doanh-nghiep.xlsx').then(() => toast.success('Đã tải danh sách liên hệ.')).catch((e: any) => toast.error(e.message))}><Download className="h-4 w-4" />Xuất liên hệ</Button>}
      {can('company:update') && <Link href="/imports?entity=contacts"><Button variant="secondary"><FileUp className="h-4 w-4" />Nhập liên hệ</Button></Link>}
      {can('company:update') && can('company:delete') && <Button variant="secondary" onClick={() => setDup(true)}>MST trùng</Button>}
      {can('company:import') && <Link href="/imports?entity=companies"><Button variant="secondary"><FileUp className="h-4 w-4" />Import Excel</Button></Link>}
      {can('company:create') && <Button onClick={() => setCreate(true)}><Plus className="h-4 w-4" />Thêm doanh nghiệp</Button>}</>} />
    <DuplicatesModal open={dup} onClose={() => setDup(false)} />
    <Card className="mb-3 p-3"><div className="flex flex-wrap items-center gap-2">
      <Input className="w-full sm:w-72" placeholder="Tìm tên, MST, mã, người phụ trách…" value={f.q} onChange={(e) => set('q', e.target.value)} aria-label="Tìm doanh nghiệp" />
      <Select className="w-auto" aria-label="Trạng thái" value={f.status} onChange={(e) => set('status', e.target.value)}><option value="">Mọi trạng thái</option>{Object.entries(COMPANY_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      <Select className="w-auto" aria-label="Nhóm" value={f.groupName} onChange={(e) => set('groupName', e.target.value)}><option value="">Mọi nhóm</option>{facets.data?.groups.map((g: string) => <option key={g}>{g}</option>)}</Select>
      <Select className="w-auto" aria-label="Rủi ro" value={f.riskLevel} onChange={(e) => set('riskLevel', e.target.value)}><option value="">Mọi mức rủi ro</option>{Object.entries(RISK_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      {emps.data && <Select className="w-auto" aria-label="Phụ trách" value={f.assigneeId} onChange={(e) => set('assigneeId', e.target.value)}><option value="">Mọi người phụ trách</option>{emps.data.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</Select>}
      {([['hasOverdue', 'Có việc quá hạn'], ['unassigned', 'Chưa giao người']] as const).map(([k, l]) => <button key={k} aria-pressed={!!f[k]} onClick={() => set(k, f[k] ? '' : 'true')} className={cn('rounded-full border px-3 py-1 text-xs', f[k] ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted')}>{l}</button>)}
      {active > 0 && <button className="text-xs text-primary" onClick={() => setF(EMPTY)}>Xóa lọc</button>}</div></Card>
    {sel.size > 0 && !allMatch && list.data && sel.size === items.length && list.data.total > items.length && <div role="status" className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-sm">Đã chọn {sel.size} doanh nghiệp trên trang này.<Button size="sm" variant="secondary" onClick={() => setAllMatch(true)}>Chọn tất cả {list.data.total} doanh nghiệp khớp bộ lọc</Button></div>}
    {allMatch && <div role="status" className="mb-3 rounded-md border border-primary/30 bg-primary/5 px-3 py-2 text-sm">Đã chọn <b>tất cả {list.data?.total} doanh nghiệp</b> khớp bộ lọc hiện tại (kể cả các trang khác). Doanh nghiệp bạn không có quyền sẽ tự bị loại.</div>}
    {(can('company:update') || can('company:export')) && <BulkBar count={allMatch ? list.data?.total ?? sel.size : sel.size} onClear={() => { setSel(new Set()); setAllMatch(false); }}>{can('company:update') && <Button size="sm" variant="secondary" onClick={() => setBulk(true)}>Thao tác hàng loạt</Button>}{can('company:export') && <Button size="sm" variant="secondary" onClick={() => setExp(true)}>Xuất đã chọn</Button>}</BulkBar>}
    <Card>{list.isLoading ? <Spinner /> : list.error ? <ErrorBox error={list.error} retry={() => list.refetch()} /> : !items.length ? <Empty title="Không có doanh nghiệp" hint={active ? 'Thử xóa bớt bộ lọc.' : 'Thêm doanh nghiệp đầu tiên hoặc import từ Excel.'} action={can('company:create') ? <Button onClick={() => setCreate(true)}><Plus className="h-4 w-4" />Thêm doanh nghiệp</Button> : undefined} /> : <>
      <TableWrap><thead><tr><Th className="w-8"><input type="checkbox" aria-label="Chọn tất cả" checked={items.length > 0 && sel.size === items.length} onChange={() => setSel(sel.size === items.length ? new Set() : new Set(items.map((c) => c.id)))} /></Th><Th>Doanh nghiệp</Th><Th>MST</Th><Th>Phụ trách</Th><Th>Việc mở</Th><Th>Quá hạn</Th><Th>Hạn gần nhất</Th><Th>Rủi ro</Th><Th>Sức khỏe</Th></tr></thead>
        <tbody>{items.map((c) => <tr key={c.id} className="border-t hover:bg-muted/40"><Td><input type="checkbox" aria-label={`Chọn ${c.name}`} checked={sel.has(c.id)} onChange={() => { const n = new Set(sel); n.has(c.id) ? n.delete(c.id) : n.add(c.id); setSel(n); }} /></Td>
          <Td><Link href={`/companies/${c.id}`} className="font-medium hover:text-primary hover:underline">{c.name}</Link><div className="flex items-center gap-1 text-xs text-muted-foreground">{c.code}{c.groupName && <> · {c.groupName}</>}{c.isLocked && <Lock className="h-3 w-3" />}{c.status !== 'ACTIVE' && <Badge className="bg-muted">{(COMPANY_STATUS_LABEL as any)[c.status]}</Badge>}</div></Td>
          <Td className="tabular-nums">{c.taxCode}</Td><Td>{c.primary?.fullName ?? <span className="text-warn">Chưa giao</span>}</Td><Td>{c.openTasks}</Td><Td className={c.overdueTasks ? 'font-semibold text-danger' : ''}>{c.overdueTasks}</Td><Td>{fmtDate(c.nextDeadline)}</Td>
          <Td><Badge className={LEVEL_TONE[c.riskLevel]}>{(RISK_LABEL as any)[c.riskLevel]}</Badge></Td><Td><span title="100 = tốt nhất" className="tabular-nums">{c.healthScore}</span></Td></tr>)}</tbody></TableWrap>
      <Pagination page={page} pageSize={25} total={list.data.total} onPage={setPage} /></>}</Card>
    <CompanyForm open={create} onClose={() => setCreate(false)} />
    <BulkCompany open={bulk} onClose={() => setBulk(false)} ids={[...sel]} allMatching={allMatch} filter={{ ...Object.fromEntries(Object.entries({ ...f, q: dq }).filter(([, v]) => v)) }} total={list.data?.total ?? 0} emps={emps.data ?? []} onDone={() => { setSel(new Set()); setAllMatch(false); qc.invalidateQueries({ queryKey: ['companies'] }); }} />
    <ExportCompanies open={exp} onClose={() => setExp(false)} filter={{ ...f, q: dq }} selected={[...sel]} allMatch={allMatch} total={list.data?.total ?? 0} />
  </div>;
}

const EXPORT_COLS: [string, string][] = [['code', 'Mã DN'], ['name', 'Tên doanh nghiệp'], ['taxCode', 'Mã số thuế'], ['businessType', 'Loại hình'], ['industry', 'Ngành nghề'], ['address', 'Địa chỉ'], ['legalRepresentative', 'Người đại diện'], ['primary', 'Người phụ trách'], ['groupName', 'Nhóm'], ['status', 'Trạng thái'], ['servicePackage', 'Gói dịch vụ'], ['start', 'Bắt đầu DV'], ['end', 'Kết thúc DV'], ['riskLevel', 'Mức rủi ro'], ['healthScore', 'Điểm sức khỏe'], ['tags', 'Tags'], ['notes', 'Ghi chú'], ['contactName', 'Người liên hệ'], ['contactEmail', 'Email liên hệ'], ['contactPhone', 'SĐT liên hệ']];
function ExportCompanies({ open, onClose, filter, selected, allMatch, total }: { open: boolean; onClose: () => void; filter: Record<string, string>; selected: string[]; allMatch: boolean; total: number }) {
  const [cols, setCols] = useState<Set<string>>(new Set(EXPORT_COLS.map(([k]) => k))); const [fmt, setFmt] = useState<'xlsx' | 'csv'>('xlsx'); const [scope, setScope] = useState<'filter' | 'selected'>('filter'); const [busy, setBusy] = useState(false);
  const useSel = scope === 'selected' && selected.length > 0 && !allMatch;
  const go = async () => { setBusy(true); try { const q = qs({ ...filter, format: fmt, ...(cols.size < EXPORT_COLS.length ? { columns: [...cols].join(',') } : {}), ...(useSel ? { ids: selected.join(',') } : {}) }); await download(`/companies/export${q}`, `doanh-nghiep.${fmt}`); toast.success('Đã tải file.'); onClose(); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); } };
  return <Modal open={open} onClose={onClose} title="Xuất danh sách doanh nghiệp" footer={<><Button variant="secondary" onClick={onClose}>Hủy</Button><Button loading={busy} disabled={!cols.size} onClick={go}><Download className="h-4 w-4" />Tải file</Button></>}>
    <div className="space-y-3 text-sm">
      <fieldset className="space-y-1"><legend className="mb-1 text-xs font-semibold text-muted-foreground">Phạm vi</legend>
        <label className="flex items-center gap-2"><input type="radio" name="scope" checked={!useSel} onChange={() => setScope('filter')} />Tất cả doanh nghiệp đang lọc ({total})</label>
        <label className={cn('flex items-center gap-2', (!selected.length || allMatch) && 'opacity-50')}><input type="radio" name="scope" disabled={!selected.length || allMatch} checked={useSel} onChange={() => setScope('selected')} />Chỉ các dòng đã chọn ({selected.length})</label></fieldset>
      <fieldset><legend className="mb-1 flex w-full items-center justify-between text-xs font-semibold text-muted-foreground"><span>Cột cần xuất</span><span><button type="button" className="text-primary" onClick={() => setCols(new Set(EXPORT_COLS.map(([k]) => k)))}>Tất cả</button> · <button type="button" className="text-primary" onClick={() => setCols(new Set(['code', 'name', 'taxCode']))}>Tối thiểu</button></span></legend>
        <div className="grid grid-cols-2 gap-x-3 gap-y-1">{EXPORT_COLS.map(([k, l]) => <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={cols.has(k)} onChange={() => { const n = new Set(cols); n.has(k) ? n.delete(k) : n.add(k); setCols(n); }} />{l}</label>)}</div></fieldset>
      <Field label="Định dạng">{(i) => <Select id={i} value={fmt} onChange={(e) => setFmt(e.target.value as any)}><option value="xlsx">Excel (.xlsx)</option><option value="csv">CSV (.csv, UTF-8)</option></Select>}</Field>
      <p className="text-xs text-muted-foreground">Chỉ gồm doanh nghiệp trong phạm vi quyền của bạn. Ô bắt đầu bằng = + - @ được tự thêm dấu nháy để chống chèn công thức.</p></div></Modal>;
}

const ACTIONS: [string, string][] = [['assign', 'Giao người phụ trách'], ['unassign', 'Gỡ người phụ trách'], ['status', 'Đổi trạng thái'], ['group', 'Đổi nhóm'], ['package', 'Đổi gói dịch vụ'], ['tag', 'Gắn tag'], ['untag', 'Gỡ tag'], ['lock', 'Khóa'], ['unlock', 'Mở khóa'], ['archive', 'Chuyển vào thùng rác']];
function BulkCompany({ open, onClose, ids, allMatching, filter, total, emps, onDone }: { open: boolean; onClose: () => void; ids: string[]; allMatching: boolean; filter: Record<string, string>; total: number; emps: any[]; onDone: () => void }) {
  const tags = useTags(); const [action, setAction] = useState('assign'); const [v, setV] = useState(''); const [role, setRole] = useState('PRIMARY'); const [mode, setMode] = useState('add');
  const [preview, setPreview] = useState<any>(null); const [result, setResult] = useState<any>(null);
  const count = allMatching ? total : ids.length;
  const reset = () => { setPreview(null); setResult(null); };
  const close = () => { reset(); setV(''); onClose(); };
  const run = useMutation({
    mutationFn: (dryRun: boolean) => { const params: any = action === 'assign' ? { userId: v, memberRole: role, mode } : action === 'unassign' ? { userId: v || undefined } : action === 'status' ? { status: v } : action === 'group' ? { groupName: v } : action === 'package' ? { servicePackage: v } : action === 'tag' || action === 'untag' ? { tagIds: [v] } : {}; return api<any>('/companies/bulk', { body: { ...(allMatching ? { allMatching: true, filter } : { ids }), action, params, dryRun } }); },
    onSuccess: (r, dryRun) => { if (dryRun) setPreview(r); else { setResult(r); onDone(); } }, onError: (e: any) => toast.error(e.message),
  });
  const need = ['assign', 'status', 'tag', 'untag'].includes(action);
  const list = (title: string, rows: any[], more: number, tone: string) => rows.length > 0 && <div><p className={cn('text-xs font-semibold', tone)}>{title}</p><ul className="max-h-28 overflow-y-auto text-xs">{rows.map((x) => <li key={x.id}>{x.name}: {x.reason}</li>)}{more > rows.length && <li>… và {more - rows.length} doanh nghiệp khác</li>}</ul></div>;
  const summary = (r: any) => <div className="space-y-2 text-sm"><p>{r.dryRun ? 'Sẽ tác động' : 'Đã xử lý'} <b>{r.affected}</b> / {r.matched} doanh nghiệp.</p>{list('Bị bỏ qua', r.skipped, r.skippedCount, 'text-warn')}{list('Không làm được', r.failed, r.failedCount, 'text-danger')}</div>;
  return <Modal open={open} onClose={close} title={`Thao tác hàng loạt (${count})`} footer={result ? <Button onClick={close}>Đóng</Button> : preview ? <><Button variant="secondary" onClick={reset}>Quay lại</Button><Button variant={action === 'archive' ? 'danger' : 'primary'} loading={run.isPending} disabled={!preview.affected} onClick={() => run.mutate(false)}>Áp dụng cho {preview.affected} doanh nghiệp</Button></> : <><Button variant="secondary" onClick={close}>Hủy</Button><Button loading={run.isPending} disabled={need && !v} onClick={() => run.mutate(true)}>Xem trước tác động</Button></>}>
    {result ? <div className="space-y-2"><p className="text-sm font-medium text-success">Hoàn tất.</p>{summary(result)}</div> : preview ? <div className="space-y-2"><p className="text-xs text-muted-foreground">Đây mới là bản xem trước — chưa có gì được ghi.</p>{summary(preview)}</div> :
    <div className="space-y-3"><Field label="Thao tác">{(i) => <Select id={i} value={action} onChange={(e) => { setAction(e.target.value); setV(''); }}>{ACTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>}</Field>
      {(action === 'assign' || action === 'unassign') && <Field label="Nhân viên" hint={action === 'unassign' ? 'Để trống để gỡ toàn bộ người phụ trách.' : undefined}>{(i) => <Select id={i} value={v} onChange={(e) => setV(e.target.value)}><option value="">{action === 'unassign' ? '— Tất cả —' : '— Chọn —'}</option>{emps.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</Select>}</Field>}
      {action === 'assign' && <><Field label="Vai trò">{(i) => <Select id={i} value={role} onChange={(e) => setRole(e.target.value)}><option value="PRIMARY">Phụ trách chính</option><option value="ASSISTANT">Hỗ trợ</option><option value="REVIEWER">Kiểm tra</option><option value="APPROVER">Phê duyệt</option></Select>}</Field><Field label="Cách giao">{(i) => <Select id={i} value={mode} onChange={(e) => setMode(e.target.value)}><option value="add">Thêm (giữ người đang phụ trách)</option><option value="replace">Thay thế người cùng vai trò</option></Select>}</Field></>}
      {action === 'status' && <Field label="Trạng thái">{(i) => <Select id={i} value={v} onChange={(e) => setV(e.target.value)}><option value="">— Chọn —</option>{Object.entries(COMPANY_STATUS_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>}</Field>}
      {action === 'group' && <Field label="Tên nhóm" hint="Để trống để bỏ nhóm.">{(i) => <Input id={i} value={v} onChange={(e) => setV(e.target.value)} />}</Field>}
      {action === 'package' && <Field label="Gói dịch vụ" hint="Để trống để bỏ gói.">{(i) => <Input id={i} value={v} onChange={(e) => setV(e.target.value)} />}</Field>}
      {(action === 'tag' || action === 'untag') && <Field label="Tag">{(i) => <Select id={i} value={v} onChange={(e) => setV(e.target.value)}><option value="">— Chọn —</option>{tags.data?.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>}</Field>}
      {action === 'archive' && <p className="text-sm text-muted-foreground">Doanh nghiệp (cùng công việc, tài liệu liên quan) được chuyển vào thùng rác và có thể khôi phục. Doanh nghiệp còn việc chưa hoàn thành sẽ không bị chuyển.</p>}
      <p className="text-xs text-muted-foreground">Doanh nghiệp đang <b>khóa</b> bị bỏ qua (trừ thao tác Mở khóa). Bạn sẽ xem trước kết quả trước khi áp dụng.</p></div>}</Modal>;
}
/** Doanh nghiệp trùng MST: chọn bản giữ lại → xem trước số bản ghi sẽ chuyển và các điều kiện chặn → gộp (bản trùng vào thùng rác, không xóa vĩnh viễn). */
function DuplicatesModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient(); const [keep, setKeep] = useState<Record<string, string>>({}); const [pick, setPick] = useState<any>(null); const [prev, setPrev] = useState<any>(null);
  const q = useQuery({ queryKey: ['company-duplicates'], queryFn: () => api<any>('/companies/duplicates'), enabled: open, staleTime: 0 });
  const body = (dryRun: boolean) => ({ keepId: pick.keepId, mergeIds: pick.mergeIds, dryRun });
  const preview = useMutation({ mutationFn: () => api<any>('/companies/merge', { body: body(true) }), onSuccess: setPrev, onError: (e: any) => toast.error(e.message) });
  const run = useMutation({ mutationFn: () => api<any>('/companies/merge', { body: body(false) }), onSuccess: () => { toast.success('Đã gộp doanh nghiệp trùng.'); setPick(null); setPrev(null); ['company-duplicates', 'companies', 'company-facets'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); }, onError: (e: any) => toast.error(e.message) });
  const close = () => { setPick(null); setPrev(null); onClose(); };
  const start = (g: any) => { const keepId = keep[g.taxCode] ?? g.companies[0].id; setPick({ keepId, mergeIds: g.companies.filter((c: any) => c.id !== keepId).map((c: any) => c.id), taxCode: g.taxCode }); setPrev(null); preview.reset(); preview.mutate(undefined, { onSettled: () => undefined }); };
  const C = prev?.counts;
  return <Modal open={open} onClose={close} title="Doanh nghiệp trùng mã số thuế" footer={pick ? <><Button variant="secondary" onClick={() => { setPick(null); setPrev(null); }}>Quay lại</Button><Button loading={run.isPending} disabled={!prev || prev.blockers.length > 0} onClick={() => run.mutate()}>Gộp {pick.mergeIds.length} bản trùng</Button></> : <Button variant="secondary" onClick={close}>Đóng</Button>}>
    {!pick ? (q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} /> : !q.data?.groups.length ? <Empty title="Không có doanh nghiệp trùng MST" hint="Mọi doanh nghiệp trong phạm vi của bạn có MST khác nhau." /> : <div className="space-y-3 text-sm">
      <p className="text-muted-foreground">Chọn bản <b>giữ lại</b> trong mỗi nhóm; các bản còn lại sẽ được gộp vào (việc, tài liệu, nghĩa vụ, liên hệ… được chuyển sang, bản trùng vào thùng rác). Bạn xem trước trước khi gộp.</p>
      {q.data.groups.map((g: any) => <fieldset key={g.taxCode} className="rounded border p-2"><legend className="px-1 text-xs font-medium">MST {g.taxCode}</legend>
        {g.companies.map((c: any) => <label key={c.id} className="flex items-center gap-2 py-0.5"><input type="radio" name={`keep-${g.taxCode}`} checked={(keep[g.taxCode] ?? g.companies[0].id) === c.id} onChange={() => setKeep((k) => ({ ...k, [g.taxCode]: c.id }))} /><span>{c.name}</span><span className="text-xs text-muted-foreground">{c.code} · {c.taxCode}</span></label>)}
        <div className="mt-1 text-right"><Button size="sm" variant="secondary" onClick={() => start(g)}>Xem trước & gộp</Button></div></fieldset>)}
    </div>) : <div className="space-y-2 text-sm" role="status">
      {preview.isPending || !prev ? <Spinner /> : <>
        <p>Giữ lại <b>{prev.keep.name}</b>; gộp vào: {prev.merge.map((m: any) => m.name).join(', ')}.</p>
        <p>Sẽ chuyển: <b>{C.tasks}</b> việc · <b>{C.documents}</b> tài liệu · <b>{C.comments}</b> bình luận · <b>{C.deadlines}</b> mốc hạn · <b>{C.obligations}</b> nghĩa vụ · <b>{C.contacts}</b> liên hệ · <b>{C.requests}</b> yêu cầu khách · <b>{C.members}</b> người phụ trách · <b>{C.tags}</b> tag.</p>
        {prev.blockers.length > 0 ? <div className="text-danger"><p>Chưa thể gộp:</p><ul className="list-disc pl-5 text-xs">{prev.blockers.map((b: string, i: number) => <li key={i}>{b}</li>)}</ul></div> : <p className="text-muted-foreground">Nhật ký cũ giữ nguyên ở bản trùng. Thao tác được ghi vào nhật ký hoạt động.</p>}</>}
    </div>}
  </Modal>;
}

export default function CompaniesPage() { return <Suspense fallback={<Spinner />}><Inner /></Suspense>; }
