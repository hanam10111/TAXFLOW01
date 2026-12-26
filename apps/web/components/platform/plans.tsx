'use client';
import { FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { papi, vnd } from '@/lib/platform-api';
import { Button, Card, CardHeader, ErrorBox, Field, Input, Modal, Spinner, TableWrap, Tag, Td, Textarea, Th } from '@/components/ui';

const LIMITS = [['maxUsers', 'Số người dùng'], ['maxCompanies', 'Số doanh nghiệp'], ['maxStorageMb', 'Dung lượng (MB)'], ['monthlyAiJobs', 'Lượt AI/OCR mỗi tháng']] as const;

export function Plans() {
  const q = useQuery({ queryKey: ['platform', 'plans'], queryFn: () => papi<any[]>('/plans') });
  const [edit, setEdit] = useState<any | null>(null);
  return <Card><CardHeader title="Gói dịch vụ" sub="Giá tính bằng đồng. Sửa giá chỉ áp dụng cho hóa đơn lập sau đó." actions={<Button size="sm" onClick={() => setEdit({ isNew: true, limits: {}, features: [], isActive: true, isPublic: true, trialDays: 0, priceMonthly: 0, priceYearly: 0, sortOrder: 10 })}>Thêm gói</Button>} />
    {q.isError ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : !q.data ? <Spinner /> : <TableWrap label="Danh sách gói"><thead><tr><Th>Gói</Th><Th>Giá tháng</Th><Th>Giá năm</Th><Th>Hạn mức</Th><Th>Trạng thái</Th><Th><span className="sr-only">Thao tác</span></Th></tr></thead>
      <tbody>{q.data.map((p) => <tr key={p.key}><Td><p className="font-medium">{p.name}</p><p className="text-xs text-muted-foreground">{p.key}</p></Td><Td>{vnd(p.priceMonthly)}</Td><Td>{vnd(p.priceYearly)}</Td>
        <Td className="text-xs text-muted-foreground">{LIMITS.map(([k, l]) => `${l}: ${p.limits?.[k] ?? '∞'}`).join(' · ')}</Td>
        <Td><Tag tone={p.isActive ? 'success' : 'neutral'}>{p.isActive ? (p.isPublic ? 'Đang bán' : 'Bán riêng') : 'Ngừng bán'}</Tag></Td>
        <Td><Button size="sm" variant="secondary" onClick={() => setEdit(p)} aria-label={`Sửa gói ${p.name}`}>Sửa</Button></Td></tr>)}</tbody></TableWrap>}
    {edit && <PlanForm plan={edit} onClose={() => setEdit(null)} />}
  </Card>;
}

function PlanForm({ plan, onClose }: { plan: any; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState<any>({ key: plan.key ?? '', name: plan.name ?? '', description: plan.description ?? '', priceMonthly: plan.priceMonthly, priceYearly: plan.priceYearly, trialDays: plan.trialDays, sortOrder: plan.sortOrder, isActive: plan.isActive, isPublic: plan.isPublic, features: (plan.features ?? []).join('\n'), limits: Object.fromEntries(LIMITS.map(([k]) => [k, plan.limits?.[k] ?? ''])) });
  const set = (k: string, v: unknown) => setF((x: any) => ({ ...x, [k]: v }));
  const save = useMutation({
    mutationFn: () => papi(`/plans/${encodeURIComponent(f.key)}`, { method: 'PUT', body: { name: f.name, description: f.description, priceMonthly: Number(f.priceMonthly), priceYearly: Number(f.priceYearly), trialDays: Number(f.trialDays), sortOrder: Number(f.sortOrder), isActive: f.isActive, isPublic: f.isPublic, features: f.features.split('\n').map((s: string) => s.trim()).filter(Boolean), limits: Object.fromEntries(LIMITS.map(([k]) => [k, f.limits[k] === '' ? null : Number(f.limits[k])])) } }),
    onSuccess: () => { toast.success('Đã lưu gói.'); qc.invalidateQueries({ queryKey: ['platform'] }); onClose(); }, onError: (e: any) => toast.error(e.message),
  });
  const num = (label: string, k: string) => <Field label={label}>{(id) => <Input id={id} type="number" min={0} value={f[k]} onChange={(e) => set(k, e.target.value)} />}</Field>;
  return <Modal open wide onClose={onClose} title={plan.isNew ? 'Thêm gói' : `Sửa gói ${plan.name}`}>
    <form className="space-y-3" onSubmit={(e: FormEvent) => { e.preventDefault(); save.mutate(); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Mã gói" required hint="Chữ thường, số, gạch. Không đổi được sau khi tạo.">{(id) => <Input id={id} value={f.key} disabled={!plan.isNew} required pattern="[a-z][a-z0-9_\-]{1,31}" onChange={(e) => set('key', e.target.value)} />}</Field>
        <Field label="Tên hiển thị" required>{(id) => <Input id={id} value={f.name} required minLength={2} onChange={(e) => set('name', e.target.value)} />}</Field>
        {num('Giá tháng (đ)', 'priceMonthly')}{num('Giá năm (đ)', 'priceYearly')}{num('Số ngày dùng thử', 'trialDays')}{num('Thứ tự hiển thị', 'sortOrder')}
        {LIMITS.map(([k, l]) => <Field key={k} label={l} hint="Để trống = không giới hạn">{(id) => <Input id={id} type="number" min={0} value={f.limits[k]} onChange={(e) => set('limits', { ...f.limits, [k]: e.target.value })} />}</Field>)}
      </div>
      <Field label="Mô tả">{(id) => <Input id={id} value={f.description} maxLength={500} onChange={(e) => set('description', e.target.value)} />}</Field>
      <Field label="Tính năng nổi bật" hint="Mỗi dòng một ý.">{(id) => <Textarea id={id} value={f.features} onChange={(e) => set('features', e.target.value)} />}</Field>
      <div className="flex flex-wrap gap-4 text-sm"><label className="flex items-center gap-2"><input type="checkbox" checked={f.isActive} onChange={(e) => set('isActive', e.target.checked)} />Đang bán</label><label className="flex items-center gap-2"><input type="checkbox" checked={f.isPublic} onChange={(e) => set('isPublic', e.target.checked)} />Hiện cho khách xem</label></div>
      <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Hủy</Button><Button type="submit" loading={save.isPending}>Lưu gói</Button></div>
    </form>
  </Modal>;
}
