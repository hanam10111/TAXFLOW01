'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Plus } from 'lucide-react';
import { OBLIGATION_FREQUENCIES, OBLIGATION_FREQUENCY_LABEL, OBLIGATION_KINDS } from '@taxflow/shared';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Badge, Button, Card, CardHeader, Confirm, Empty, ErrorBox, Field, Input, Menu, Modal, Select, Spinner, TableWrap, Tag, Td, Textarea, Th } from './ui';
import { fmtDate, todayIso } from '@/lib/utils';

const ruleText = (r: { monthsAfterPeriodEnd: number; day: number }) => `Ngày ${r.day} của ${r.monthsAfterPeriodEnd === 0 ? 'tháng kết thúc kỳ' : `tháng thứ ${r.monthsAfterPeriodEnd} sau kỳ`}`;
type Mode = { type: 'create' } | { type: 'edit' | 'revise'; row: any };

/** Tab "Nghĩa vụ thuế" trong hồ sơ doanh nghiệp. Hệ thống KHÔNG có hạn mặc định theo luật: người dùng nhập quy tắc + căn cứ, người có quyền xác nhận. */
export function CompanyObligations({ company }: { company: any }) {
  const { can } = useAuth(); const qc = useQueryClient();
  const manage = can('obligation:manage') && !company.isLocked;
  const [history, setHistory] = useState(false); const [mode, setMode] = useState<Mode | null>(null);
  const [preview, setPreview] = useState<any>(null); const [confirm, setConfirm] = useState<any>(null); const [end, setEnd] = useState<any>(null); const [del, setDel] = useState<any>(null);
  const q = useQuery({ queryKey: ['obligations', company.id, history], queryFn: () => api<any[]>(`/companies/${company.id}/obligations${history ? '?history=true' : ''}`) });
  const refresh = () => qc.invalidateQueries({ queryKey: ['obligations'] });
  const run = useMutation({
    mutationFn: ({ path, method, body }: { path: string; method?: string; body?: any }) => api(path, { method: method ?? 'POST', body: body ?? (method === 'DELETE' ? undefined : {}) }),
    onSuccess: () => { toast.success('Đã cập nhật.'); setConfirm(null); setEnd(null); setDel(null); refresh(); }, onError: (e: any) => toast.error(e.message),
  });
  const showDue = async (row: any) => { try { setPreview({ row, ...(await api(`/obligations/${row.id}/due-dates`)) }); } catch (e: any) { toast.error(e.message); } };
  return <div className="space-y-3">
    <div role="note" className="rounded-md border border-warn/40 bg-warn/10 p-3 text-sm">Hệ thống <b>không tự có hạn nộp theo luật</b>. Quy tắc hạn do bạn nhập kèm căn cứ pháp lý; chỉ quy tắc <b>đã xác nhận</b> mới được dùng để tạo việc. Nghĩa vụ chỉ áp dụng cho doanh nghiệp này, không tự áp sang doanh nghiệp khác.</div>
    <Card>
      <CardHeader title="Nghĩa vụ thuế & báo cáo" actions={<div className="flex items-center gap-3"><label className="flex items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" checked={history} onChange={(e) => setHistory(e.target.checked)} />Hiện cả đã hết hiệu lực</label>{manage && <Button size="sm" onClick={() => setMode({ type: 'create' })}><Plus className="h-4 w-4" />Thêm nghĩa vụ</Button>}</div>} />
      {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : !q.data?.length ? <Empty title="Chưa khai báo nghĩa vụ nào" hint={manage ? 'Thêm từng nghĩa vụ của doanh nghiệp này, nêu rõ quy tắc hạn và căn cứ.' : undefined} /> :
        <TableWrap><thead><tr><Th>Nghĩa vụ</Th><Th>Tần suất & hạn</Th><Th>Hiệu lực</Th><Th>Quy tắc</Th><Th>Căn cứ pháp lý</Th><Th className="w-10"><span className="sr-only">Thao tác</span></Th></tr></thead>
          <tbody>{q.data.map((r) => <tr key={r.id} className={r.inEffect || r.effectiveFrom > todayIso() ? '' : 'opacity-60'}>
            <Td><p className="font-medium">{r.name}</p><p className="text-xs text-muted-foreground">{r.kindLabel}</p></Td>
            <Td><p>{r.frequencyLabel}</p><p className="text-xs text-muted-foreground">{ruleText(r.dueRule)}</p></Td>
            <Td className="whitespace-nowrap">{fmtDate(r.effectiveFrom)} → {r.effectiveTo ? fmtDate(r.effectiveTo) : 'không giới hạn'}{!r.inEffect && <p className="text-xs text-muted-foreground">{r.effectiveFrom > todayIso() ? 'Chưa đến ngày hiệu lực' : 'Đã hết hiệu lực'}</p>}</Td>
            <Td>{r.ruleStatus === 'CONFIRMED' ? <Tag tone="success">Đã xác nhận</Tag> : <Tag tone="warn">Nháp</Tag>}</Td>
            <Td className="max-w-xs"><span className="line-clamp-2 text-xs text-muted-foreground" title={r.legalBasis ?? ''}>{r.legalBasis || '—'}</span></Td>
            <Td><Menu label={`Thao tác cho ${r.name}`} items={[
              { label: 'Xem các kỳ & hạn', onClick: () => showDue(r) },
              ...(manage && r.ruleStatus === 'DRAFT' ? [{ label: 'Sửa bản nháp', onClick: () => setMode({ type: 'edit', row: r }) }, { label: 'Xác nhận quy tắc…', onClick: () => setConfirm({ row: r, basis: r.legalBasis ?? '' }) }] : []),
              ...(manage ? [{ label: 'Sửa đổi có hiệu lực từ ngày…', onClick: () => setMode({ type: 'revise', row: r }) }, { label: 'Kết thúc hiệu lực…', onClick: () => setEnd({ row: r, date: '' }) }, { label: 'Xóa', danger: true, onClick: () => setDel(r) }] : []),
            ]} /></Td>
          </tr>)}</tbody></TableWrap>}
    </Card>
    {mode && <ObligationForm companyId={company.id} mode={mode} onClose={() => setMode(null)} onDone={() => { setMode(null); refresh(); }} />}
    <Modal open={!!preview} onClose={() => setPreview(null)} title={`Các kỳ & hạn – ${preview?.row?.name ?? ''}`} wide>
      {preview && <div className="space-y-3">{!preview.confirmed && <p className="rounded-md border border-warn/40 bg-warn/10 p-2 text-sm">{preview.note}</p>}
        <p className="text-xs text-muted-foreground">Kỳ thuộc nghĩa vụ này khi <b>ngày kết thúc kỳ</b> nằm trong khoảng hiệu lực. Ngày hạn tính theo đúng quy tắc đã nhập, <b>chưa điều chỉnh ngày nghỉ/lễ</b>.</p>
        <TableWrap><thead><tr><Th>Kỳ</Th><Th>Từ – đến</Th><Th>Hạn</Th></tr></thead><tbody>{preview.periods.map((p: any) => <tr key={p.label}><Td>{p.label}</Td><Td>{fmtDate(p.periodStart)} – {fmtDate(p.periodEnd)}</Td><Td className="font-medium">{fmtDate(p.dueDate)}{p.rawDueDate && <span className="ml-2 text-xs font-normal text-muted-foreground">(dời từ {fmtDate(p.rawDueDate)} do rơi vào ngày nghỉ)</span>}</Td></tr>)}</tbody></TableWrap></div>}
    </Modal>
    <Modal open={!!confirm} onClose={() => setConfirm(null)} title="Xác nhận quy tắc hạn" footer={<><Button variant="secondary" onClick={() => setConfirm(null)}>Hủy</Button><Button loading={run.isPending} disabled={!confirm?.basis?.trim()} onClick={() => run.mutate({ path: `/obligations/${confirm.row.id}/confirm`, body: { legalBasis: confirm.basis } })}>Xác nhận</Button></>}>
      {confirm && <div className="space-y-3"><p className="text-sm">{confirm.row.name}: <b>{confirm.row.frequencyLabel}</b>, {ruleText(confirm.row.dueRule)}, hiệu lực từ {fmtDate(confirm.row.effectiveFrom)}.</p>
        <Field label="Căn cứ pháp lý (văn bản, điều, khoản)" required hint="Sau khi xác nhận, quy tắc không sửa tại chỗ được; muốn đổi phải tạo bản sửa đổi có hiệu lực từ ngày mới.">{(id) => <Textarea id={id} value={confirm.basis} onChange={(e) => setConfirm({ ...confirm, basis: e.target.value })} maxLength={2000} />}</Field></div>}
    </Modal>
    <Modal open={!!end} onClose={() => setEnd(null)} title="Kết thúc hiệu lực" footer={<><Button variant="secondary" onClick={() => setEnd(null)}>Hủy</Button><Button loading={run.isPending} disabled={!end?.date} onClick={() => run.mutate({ path: `/obligations/${end.row.id}/end`, body: { effectiveTo: end.date } })}>Kết thúc</Button></>}>
      {end && <Field label="Hiệu lực đến hết ngày" required>{(id) => <Input id={id} type="date" value={end.date} onChange={(e) => setEnd({ ...end, date: e.target.value })} />}</Field>}
    </Modal>
    <Confirm open={!!del} danger title="Xóa nghĩa vụ" message={`Xóa “${del?.name ?? ''}”? Việc đã tạo trước đó không bị ảnh hưởng. Dòng có bản sửa đổi kế tiếp không xóa được.`} confirmLabel="Xóa" loading={run.isPending} onConfirm={() => run.mutate({ path: `/obligations/${del.id}`, method: 'DELETE' })} onClose={() => setDel(null)} />
  </div>;
}

function ObligationForm({ companyId, mode, onClose, onDone }: { companyId: string; mode: Mode; onClose: () => void; onDone: () => void }) {
  const row = mode.type === 'create' ? null : mode.row;
  const [f, setF] = useState({
    kind: row?.kind ?? 'VAT', name: row?.name ?? '', frequency: row?.frequency ?? 'MONTHLY', monthsAfterPeriodEnd: String(row?.dueRule.monthsAfterPeriodEnd ?? 1), day: String(row?.dueRule.day ?? 20),
    legalBasis: row?.legalBasis ?? '', effectiveFrom: mode.type === 'revise' ? '' : (row?.effectiveFrom ?? ''), effectiveTo: mode.type === 'revise' ? '' : (row?.effectiveTo ?? ''), notes: row?.notes ?? '',
  });
  const set = (k: string, v: string) => setF((p) => ({ ...p, [k]: v }));
  const dueRule = { monthsAfterPeriodEnd: Number(f.monthsAfterPeriodEnd), day: Number(f.day) };
  const save = useMutation({
    mutationFn: () => {
      const common = { frequency: f.frequency, dueRule, legalBasis: f.legalBasis.trim() || null, notes: f.notes.trim() || null };
      if (mode.type === 'create') return api(`/companies/${companyId}/obligations`, { body: { kind: f.kind, name: f.name.trim(), ...common, effectiveFrom: f.effectiveFrom, effectiveTo: f.effectiveTo || null } });
      if (mode.type === 'edit') return api(`/obligations/${row.id}`, { method: 'PATCH', body: { name: f.name.trim(), ...common } });
      return api(`/obligations/${row.id}/revise`, { body: { name: f.name.trim(), ...common, effectiveFrom: f.effectiveFrom, ...(f.effectiveTo ? { effectiveTo: f.effectiveTo } : {}) } });
    },
    onSuccess: () => { toast.success(mode.type === 'revise' ? 'Đã tạo bản sửa đổi (nháp, cần xác nhận lại).' : 'Đã lưu (nháp, chưa xác nhận).'); onDone(); }, onError: (e: any) => toast.error(e.message),
  });
  const bad = f.name.trim().length < 2 || !f.effectiveFrom && mode.type !== 'edit' || !(Number(f.day) >= 1 && Number(f.day) <= 31) || !(Number(f.monthsAfterPeriodEnd) >= 0 && Number(f.monthsAfterPeriodEnd) <= 24);
  const title = mode.type === 'create' ? 'Thêm nghĩa vụ thuế' : mode.type === 'edit' ? 'Sửa bản nháp' : 'Sửa đổi có hiệu lực từ ngày';
  return <Modal open onClose={onClose} wide title={title} footer={<><Button variant="secondary" onClick={onClose}>Hủy</Button><Button loading={save.isPending} disabled={bad} onClick={() => save.mutate()}>Lưu nháp</Button></>}>
    <div className="grid gap-3 sm:grid-cols-2">
      {mode.type === 'revise' && <p className="rounded-md border bg-muted/50 p-2 text-sm sm:col-span-2">Bản hiện tại (hiệu lực từ {fmtDate(row.effectiveFrom)}) sẽ tự đóng vào ngày trước ngày hiệu lực mới và được giữ nguyên để tra cứu. Bản mới là <b>nháp</b>, cần xác nhận lại.</p>}
      <Field label="Loại nghĩa vụ" required>{(id) => <Select id={id} value={f.kind} disabled={mode.type !== 'create'} onChange={(e) => set('kind', e.target.value)}>{OBLIGATION_KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}</Select>}</Field>
      <Field label="Tên hiển thị" required hint="Ví dụ: Kê khai GTGT hằng tháng">{(id) => <Input id={id} value={f.name} onChange={(e) => set('name', e.target.value)} maxLength={200} />}</Field>
      <Field label="Tần suất" required>{(id) => <Select id={id} value={f.frequency} onChange={(e) => set('frequency', e.target.value)}>{OBLIGATION_FREQUENCIES.map((k) => <option key={k} value={k}>{OBLIGATION_FREQUENCY_LABEL[k]}</option>)}</Select>}</Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Hạn: số tháng sau kỳ" required hint="0 = trong tháng kết thúc kỳ">{(id) => <Input id={id} type="number" min={0} max={24} value={f.monthsAfterPeriodEnd} onChange={(e) => set('monthsAfterPeriodEnd', e.target.value)} />}</Field>
        <Field label="Ngày trong tháng" required hint="Quá số ngày của tháng → ngày cuối tháng">{(id) => <Input id={id} type="number" min={1} max={31} value={f.day} onChange={(e) => set('day', e.target.value)} />}</Field>
      </div>
      {mode.type !== 'edit' && <Field label={mode.type === 'revise' ? 'Hiệu lực từ ngày' : 'Hiệu lực từ'} required>{(id) => <Input id={id} type="date" value={f.effectiveFrom} onChange={(e) => set('effectiveFrom', e.target.value)} />}</Field>}
      {mode.type !== 'edit' && <Field label="Hiệu lực đến (để trống = không giới hạn)">{(id) => <Input id={id} type="date" value={f.effectiveTo} onChange={(e) => set('effectiveTo', e.target.value)} />}</Field>}
      <div className="sm:col-span-2"><Field label="Căn cứ pháp lý (văn bản, điều, khoản)" hint="Bắt buộc khi xác nhận quy tắc.">{(id) => <Textarea id={id} value={f.legalBasis} onChange={(e) => set('legalBasis', e.target.value)} maxLength={2000} />}</Field></div>
      <div className="sm:col-span-2"><Field label="Ghi chú nội bộ">{(id) => <Textarea id={id} value={f.notes} onChange={(e) => set('notes', e.target.value)} maxLength={2000} />}</Field></div>
    </div>
  </Modal>;
}
