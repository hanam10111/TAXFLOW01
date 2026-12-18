'use client';
import { useEffect, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { FILTER_CMP_LABEL, FILTER_ME, FILTER_FIELD_BY_KEY, FilterCmp, FilterCond, FilterFieldDef, FilterGroup, FILTER_LIMITS, TASK_FILTER_FIELDS, countConditions, emptyFilter, isFilterGroup, validateFilter } from '@taxflow/shared';
import { Button, Drawer, Input, Select } from '@/components/ui';
import { CompanyPicker } from '@/components/pickers';
import { useEmployees, usePeriods, useTags, useTaskTypes } from '@/lib/hooks';
import { cn } from '@/lib/utils';

type Opt = { value: string; label: string };
const newCond = (): FilterCond => ({ field: 'status', cmp: 'in', value: [] });

/** Tóm tắt một cây lọc thành câu tiếng Việt ngắn (hiển thị trên thanh công cụ / tooltip). */
export function describeFilter(n: FilterGroup | FilterCond | null | undefined, depth = 0): string {
  if (!n) return '';
  if (isFilterGroup(n)) { const parts = n.children.map((c) => describeFilter(c, depth + 1)).filter(Boolean); if (!parts.length) return ''; const s = parts.join(n.op === 'AND' ? ' VÀ ' : ' HOẶC '); return depth > 0 && parts.length > 1 ? `(${s})` : s; }
  const d = FILTER_FIELD_BY_KEY[n.field]; if (!d) return '';
  const v = Array.isArray(n.value) ? (n.labels?.length ? n.labels : (n.value as any[]).map((x) => d.options?.find((o) => o.value === x)?.label ?? (x === FILTER_ME ? 'Tôi' : String(x).slice(0, 8)))).join(', ') : n.value != null ? String(n.value) : '';
  return `${d.label} ${FILTER_CMP_LABEL[n.cmp]}${v ? ` ${v}` : ''}`;
}

function useIdOptions(): Record<string, Opt[] | undefined> {
  const emps = useEmployees(); const types = useTaskTypes(); const periods = usePeriods(); const tags = useTags();
  const me: Opt = { value: FILTER_ME, label: 'Tôi (người đang đăng nhập)' };
  const people = [me, ...(emps.data ?? []).map((p: any) => ({ value: p.id, label: p.fullName }))];
  return {
    assigneeId: people, reviewerId: people, approverId: people,
    taskTypeId: (types.data ?? []).map((t: any) => ({ value: t.id, label: t.name })), periodId: (periods.data ?? []).map((p: any) => ({ value: p.id, label: p.label })),
    tagId: (tags.data ?? []).map((t: any) => ({ value: t.id, label: t.name })),
  };
}

function Checks({ options, value, onChange, label }: { options: Opt[]; value: string[]; onChange: (v: string[], labels: string[]) => void; label: string }) {
  const toggle = (o: Opt) => { const on = value.includes(o.value); const v = on ? value.filter((x) => x !== o.value) : [...value, o.value]; onChange(v, v.map((x) => options.find((y) => y.value === x)?.label ?? x)); };
  return <div role="group" aria-label={label} className="flex max-h-32 flex-wrap gap-1 overflow-y-auto rounded-md border p-1.5">
    {options.length === 0 && <span className="px-1 text-xs text-muted-foreground">Chưa có dữ liệu để chọn.</span>}
    {options.map((o) => <button key={o.value} type="button" aria-pressed={value.includes(o.value)} onClick={() => toggle(o)} className={cn('rounded-full border px-2.5 py-0.5 text-xs', value.includes(o.value) ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-muted')}>{o.label}</button>)}
  </div>;
}

function ValueEditor({ def, c, set, ids }: { def: FilterFieldDef; c: FilterCond; set: (p: Partial<FilterCond>) => void; ids: Record<string, Opt[] | undefined> }) {
  if (['isNull', 'notNull', 'isTrue', 'isFalse'].includes(c.cmp)) return null;
  const arr = (Array.isArray(c.value) ? c.value : []) as string[];
  if (c.cmp === 'in' || c.cmp === 'notIn') {
    if (def.key === 'companyId') return <div className="flex flex-wrap items-center gap-1">
      {arr.map((id, i) => <span key={id} className="inline-flex items-center gap-1 rounded-full border bg-muted px-2 py-0.5 text-xs">{c.labels?.[i] ?? id.slice(0, 8)}<button type="button" aria-label="Bỏ doanh nghiệp" onClick={() => set({ value: arr.filter((x) => x !== id), labels: (c.labels ?? []).filter((_, j) => j !== i) })}><X className="h-3 w-3" /></button></span>)}
      <CompanyPicker value="" label="" placeholder="+ Thêm doanh nghiệp" className="w-48" onChange={(id, name) => { if (id && !arr.includes(id)) set({ value: [...arr, id], labels: [...(c.labels ?? arr.map((x) => x.slice(0, 8))), name] }); }} /></div>;
    const options = def.options ?? ids[def.key] ?? [];
    return <Checks label={def.label} options={options} value={arr} onChange={(v, labels) => set({ value: v, labels })} />;
  }
  if (c.cmp === 'between') { const [a, b] = (Array.isArray(c.value) ? c.value : ['', '']) as any[]; const t = def.kind === 'date' ? 'date' : 'number';
    return <div className="flex items-center gap-2"><Input type={t} aria-label={`${def.label} từ`} value={a ?? ''} onChange={(e) => set({ value: [t === 'number' ? Number(e.target.value) : e.target.value, b ?? (t === 'number' ? 0 : '')] })} /><span className="text-xs text-muted-foreground">đến</span><Input type={t} aria-label={`${def.label} đến`} value={b ?? ''} onChange={(e) => set({ value: [a ?? (t === 'number' ? 0 : ''), t === 'number' ? Number(e.target.value) : e.target.value] })} /></div>; }
  if (def.kind === 'date') return <Input type="date" aria-label={def.label} value={(c.value as string) ?? ''} onChange={(e) => set({ value: e.target.value })} />;
  if (def.kind === 'number') return <Input type="number" min={0} max={100} aria-label={def.label} value={(c.value as number) ?? ''} onChange={(e) => set({ value: e.target.value === '' ? undefined : Number(e.target.value) })} />;
  return <Input aria-label={def.label} maxLength={100} placeholder="Nhập nội dung cần tìm" value={(c.value as string) ?? ''} onChange={(e) => set({ value: e.target.value })} />;
}

function CondRow({ c, onChange, onRemove, ids }: { c: FilterCond; onChange: (c: FilterCond) => void; onRemove: () => void; ids: Record<string, Opt[] | undefined> }) {
  const def = FILTER_FIELD_BY_KEY[c.field];
  const setField = (field: string) => { const d = FILTER_FIELD_BY_KEY[field]; const cmp = d.cmps[0]; onChange({ field, cmp, value: cmp === 'in' || cmp === 'notIn' ? [] : undefined }); };
  const setCmp = (cmp: FilterCmp) => onChange({ ...c, cmp, labels: undefined, value: cmp === 'in' || cmp === 'notIn' ? [] : cmp === 'between' ? (def.kind === 'date' ? ['', ''] : [0, 100]) : ['isNull', 'notNull', 'isTrue', 'isFalse'].includes(cmp) ? undefined : '' });
  return <div className="space-y-1.5 rounded-md border bg-card p-2">
    <div className="flex flex-wrap items-center gap-1.5">
      <Select className="w-auto" aria-label="Trường lọc" value={c.field} onChange={(e) => setField(e.target.value)}>{TASK_FILTER_FIELDS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</Select>
      <Select className="w-auto" aria-label="Phép so sánh" value={c.cmp} onChange={(e) => setCmp(e.target.value as FilterCmp)}>{def.cmps.map((m) => <option key={m} value={m}>{FILTER_CMP_LABEL[m]}</option>)}</Select>
      <Button size="icon" variant="ghost" className="ml-auto h-8 w-8" aria-label="Xóa điều kiện" onClick={onRemove}><Trash2 className="h-4 w-4" /></Button>
    </div>
    <ValueEditor def={def} c={c} ids={ids} set={(p) => onChange({ ...c, ...p })} />
  </div>;
}

function GroupEditor({ g, onChange, onRemove, depth, ids }: { g: FilterGroup; onChange: (g: FilterGroup) => void; onRemove?: () => void; depth: number; ids: Record<string, Opt[] | undefined> }) {
  const upd = (i: number, n: any) => onChange({ ...g, children: g.children.map((c, j) => (j === i ? n : c)) });
  const del = (i: number) => onChange({ ...g, children: g.children.filter((_, j) => j !== i) });
  return <div className={cn('space-y-2 rounded-lg border p-2', depth > 1 && 'bg-muted/40')}>
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="text-muted-foreground">Thỏa mãn</span>
      <div role="radiogroup" aria-label="Kiểu kết hợp" className="inline-flex rounded-md border">{(['AND', 'OR'] as const).map((op) => <button key={op} type="button" role="radio" aria-checked={g.op === op} onClick={() => onChange({ ...g, op })} className={cn('px-2.5 py-1 text-xs font-medium', g.op === op ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}>{op === 'AND' ? 'TẤT CẢ (VÀ)' : 'MỘT TRONG (HOẶC)'}</button>)}</div>
      <span className="text-muted-foreground">các điều kiện sau</span>
      {onRemove && <Button size="icon" variant="ghost" className="ml-auto h-8 w-8" aria-label="Xóa nhóm" onClick={onRemove}><Trash2 className="h-4 w-4" /></Button>}
    </div>
    {g.children.length === 0 && <p className="px-1 text-xs text-muted-foreground">Chưa có điều kiện — nhóm trống không lọc gì.</p>}
    {g.children.map((c, i) => isFilterGroup(c) ? <GroupEditor key={i} g={c} depth={depth + 1} ids={ids} onChange={(n) => upd(i, n)} onRemove={() => del(i)} /> : <CondRow key={i} c={c as FilterCond} ids={ids} onChange={(n) => upd(i, n)} onRemove={() => del(i)} />)}
    <div className="flex gap-2"><Button size="sm" variant="secondary" onClick={() => onChange({ ...g, children: [...g.children, newCond()] })}><Plus className="h-3.5 w-3.5" />Thêm điều kiện</Button>
      {depth < FILTER_LIMITS.maxDepth && <Button size="sm" variant="ghost" onClick={() => onChange({ ...g, children: [...g.children, { op: g.op === 'AND' ? 'OR' : 'AND', children: [newCond()] }] })}><Plus className="h-3.5 w-3.5" />Thêm nhóm {g.op === 'AND' ? 'HOẶC' : 'VÀ'}</Button>}</div>
  </div>;
}

/** Bộ dựng bộ lọc nâng cao AND/OR (ngăn kéo). Chỉ áp dụng khi bấm "Áp dụng"; máy chủ kiểm tra lại toàn bộ. */
export function FilterBuilder({ open, onClose, value, onApply }: { open: boolean; onClose: () => void; value: FilterGroup | null; onApply: (v: FilterGroup | null) => void }) {
  const [draft, setDraft] = useState<FilterGroup>(value ?? emptyFilter()); const ids = useIdOptions();
  useEffect(() => { if (open) setDraft(value ?? emptyFilter()); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const err = countConditions(draft) ? validateFilter(draft) : null; const n = countConditions(draft);
  return <Drawer open={open} onClose={onClose} title="Bộ lọc nâng cao" width="sm:max-w-2xl" footer={<>
    <Button variant="ghost" onClick={() => setDraft(emptyFilter())}>Xóa hết</Button><Button variant="secondary" onClick={onClose}>Hủy</Button>
    <Button disabled={!!err} onClick={() => { onApply(n ? draft : null); onClose(); }}>Áp dụng{n ? ` (${n})` : ''}</Button></>}>
    <p className="mb-3 text-xs text-muted-foreground">Kết hợp nhiều điều kiện bằng VÀ / HOẶC, có thể lồng nhóm. Kết quả luôn nằm trong phạm vi dữ liệu bạn được xem.</p>
    <GroupEditor g={draft} onChange={setDraft} depth={1} ids={ids} />
    {err && <p role="alert" className="mt-3 text-sm text-danger">{err}</p>}
    {n > 0 && !err && <p className="mt-3 rounded-md bg-muted p-2 text-xs"><b>Tóm tắt:</b> {describeFilter(draft)}</p>}
  </Drawer>;
}
