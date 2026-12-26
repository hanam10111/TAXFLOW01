'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Mail, Pencil, Phone, Plus, Star, Trash2 } from 'lucide-react';
import { COMPANY_STATUS_LABEL, RISK_LABEL, TASK_STATUS_LABEL } from '@taxflow/shared';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Badge, Button, Card, CardHeader, Confirm, Empty, ErrorBox, Field, Input, Modal, Pagination, Progress, Spinner, TableWrap, Tag, Td, Textarea, Th } from './ui';
import { DeadlineText, StatusBadge, useTags } from '@/lib/hooks';
import { LEVEL_TONE, fmtDate, fmtDateTime } from '@/lib/utils';

const dash = (v: any) => (v === null || v === undefined || v === '' ? '—' : v);

/** Tab "Hồ sơ & dịch vụ": toàn bộ thông tin pháp lý/dịch vụ + tag (sửa ngay tại đây). */
export function CompanyProfile({ company: c, onChanged }: { company: any; onChanged: () => void }) {
  const { can } = useAuth(); const tags = useTags(); const canEdit = can('company:update') && !c.isLocked;
  const have = new Set<string>((c.tags ?? []).map((t: any) => t.id));
  const save = useMutation({ mutationFn: (tagIds: string[]) => api(`/companies/${c.id}/tags`, { method: 'PUT', body: { tagIds } }), onSuccess: () => { toast.success('Đã cập nhật tag.'); onChanged(); }, onError: (e: any) => toast.error(e.message) });
  const toggle = (id: string) => save.mutate(have.has(id) ? [...have].filter((x) => x !== id) : [...have, id]);
  const rows: [string, any][] = [['Mã nội bộ', c.code], ['Tên doanh nghiệp', c.name], ['Mã số thuế', c.taxCode], ['Loại hình', c.businessType], ['Ngành nghề', c.industry], ['Người đại diện pháp luật', c.legalRepresentative], ['Địa chỉ', c.address]];
  const svc: [string, any][] = [['Nhóm khách hàng', c.groupName], ['Gói dịch vụ', c.servicePackage], ['Bắt đầu dịch vụ', c.serviceStartDate && fmtDate(c.serviceStartDate)], ['Kết thúc dịch vụ', c.serviceEndDate && fmtDate(c.serviceEndDate)], ['Trạng thái', (COMPANY_STATUS_LABEL as any)[c.status]], ['Khóa dữ liệu', c.isLocked ? 'Đang khóa' : 'Không'], ['Ngày tạo hồ sơ', c.createdAt && fmtDateTime(c.createdAt)]];
  const dl = (list: [string, any][]) => <dl className="divide-y text-sm">{list.map(([k, v]) => <div key={k} className="flex justify-between gap-3 px-4 py-2"><dt className="text-muted-foreground">{k}</dt><dd className="text-right">{dash(v)}</dd></div>)}</dl>;
  return <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
    <Card><CardHeader title="Thông tin pháp lý" />{dl(rows)}</Card>
    <Card><CardHeader title="Dịch vụ & trạng thái" />{dl(svc)}</Card>
    <Card><CardHeader title="Chỉ số rủi ro" sub="Tính tự động từ việc quá hạn, thiếu hồ sơ, tải công việc…" /><dl className="divide-y text-sm"><div className="flex justify-between px-4 py-2"><dt className="text-muted-foreground">Mức rủi ro</dt><dd><Badge className={LEVEL_TONE[c.riskLevel]}>{(RISK_LABEL as any)[c.riskLevel]}</Badge> <span className="tabular-nums">({c.riskScore})</span></dd></div><div className="flex items-center justify-between gap-3 px-4 py-2"><dt className="text-muted-foreground">Sức khỏe hồ sơ</dt><dd className="flex w-40 items-center gap-2"><Progress value={c.healthScore} label="Sức khỏe hồ sơ" /><span className="tabular-nums">{c.healthScore}</span></dd></div><div className="flex justify-between px-4 py-2"><dt className="text-muted-foreground">Cập nhật điểm lần cuối</dt><dd>{dash(c.scoresUpdatedAt && fmtDateTime(c.scoresUpdatedAt))}</dd></div></dl></Card>
    <Card><CardHeader title="Tag" sub={canEdit ? 'Bấm để gắn / gỡ' : c.isLocked ? 'Doanh nghiệp đang khóa' : undefined} />
      <div className="flex flex-wrap gap-2 p-4">{!tags.data?.length ? <p className="text-sm text-muted-foreground">Chưa có tag nào. Tạo tag ở Cài đặt → Tag.</p> : tags.data.map((t: any) => canEdit
        ? <button key={t.id} type="button" aria-pressed={have.has(t.id)} disabled={save.isPending} onClick={() => toggle(t.id)} className={`rounded-full border px-3 py-1 text-xs ${have.has(t.id) ? 'border-primary bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted'}`}>{t.name}</button>
        : have.has(t.id) ? <Tag key={t.id} tone="info">{t.name}</Tag> : null)}{!canEdit && !have.size && <p className="text-sm text-muted-foreground">Chưa gắn tag.</p>}</div></Card>
    {c.notes && <Card className="lg:col-span-2"><CardHeader title="Ghi chú trong hồ sơ" /><p className="whitespace-pre-wrap p-4 text-sm">{c.notes}</p></Card>}
  </div>;
}

const EMPTY_CONTACT = { fullName: '', position: '', email: '', phone: '', notes: '', isPrimary: false };
/** Tab "Liên hệ": người của khách hàng mà nhân viên cần liên lạc (kế toán, giám đốc…). */
export function CompanyContacts({ company }: { company: any }) {
  const { can } = useAuth(); const qc = useQueryClient(); const canEdit = can('company:update') && !company.isLocked;
  const [edit, setEdit] = useState<any | null>(null); const [del, setDel] = useState<any | null>(null); const [err, setErr] = useState('');
  const q = useQuery({ queryKey: ['company-contacts', company.id], queryFn: () => api<any[]>(`/companies/${company.id}/contacts`) });
  const done = () => { qc.invalidateQueries({ queryKey: ['company-contacts', company.id] }); qc.invalidateQueries({ queryKey: ['company-activity', company.id] }); };
  const save = useMutation({ mutationFn: () => { const body = Object.fromEntries(Object.entries(edit).filter(([k, v]) => k === 'isPrimary' || (typeof v === 'string' && v.trim() !== '')).filter(([k]) => ['fullName', 'position', 'email', 'phone', 'notes', 'isPrimary'].includes(k))); return edit.id ? api(`/companies/${company.id}/contacts/${edit.id}`, { method: 'PUT', body }) : api(`/companies/${company.id}/contacts`, { body }); }, onSuccess: () => { toast.success('Đã lưu người liên hệ.'); setEdit(null); done(); }, onError: (e: any) => setErr(e.message) });
  const remove = useMutation({ mutationFn: () => api(`/companies/${company.id}/contacts/${del.id}`, { method: 'DELETE' }), onSuccess: () => { toast.success('Đã xóa người liên hệ.'); setDel(null); done(); }, onError: (e: any) => toast.error(e.message) });
  const set = (k: string, v: any) => setEdit((x: any) => ({ ...x, [k]: v }));
  return <Card><CardHeader title="Người liên hệ" sub="Phía khách hàng" actions={canEdit ? <Button size="sm" onClick={() => { setErr(''); setEdit({ ...EMPTY_CONTACT }); }}><Plus className="h-4 w-4" />Thêm người liên hệ</Button> : undefined} />
    {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} /> : !q.data?.length ? <Empty title="Chưa có người liên hệ" hint="Lưu tên, chức vụ, email, số điện thoại của người đầu mối bên khách hàng." /> :
      <ul className="divide-y">{q.data.map((p) => <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm"><div className="min-w-0 flex-1"><p className="flex items-center gap-2 font-medium">{p.fullName}{p.isPrimary && <Tag tone="info"><Star className="mr-1 inline h-3 w-3" aria-hidden />Đầu mối chính</Tag>}</p><p className="text-xs text-muted-foreground">{dash(p.position)}</p>{p.notes && <p className="mt-1 text-xs">{p.notes}</p>}</div>
        <div className="flex flex-col gap-0.5 text-xs">{p.email && <a className="inline-flex items-center gap-1 text-primary hover:underline" href={`mailto:${p.email}`}><Mail className="h-3 w-3" aria-hidden />{p.email}</a>}{p.phone && <a className="inline-flex items-center gap-1 hover:underline" href={`tel:${p.phone.replace(/[^0-9+]/g, '')}`}><Phone className="h-3 w-3" aria-hidden />{p.phone}</a>}</div>
        {canEdit && <div className="flex gap-1"><Button size="icon" variant="ghost" aria-label={`Sửa ${p.fullName}`} onClick={() => { setErr(''); setEdit({ ...EMPTY_CONTACT, ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v ?? (k === 'isPrimary' ? false : '')])) }); }}><Pencil className="h-4 w-4" /></Button><Button size="icon" variant="ghost" aria-label={`Xóa ${p.fullName}`} onClick={() => setDel(p)}><Trash2 className="h-4 w-4" /></Button></div>}</li>)}</ul>}
    <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Sửa người liên hệ' : 'Thêm người liên hệ'} footer={<><Button variant="secondary" onClick={() => setEdit(null)}>Hủy</Button><Button loading={save.isPending} disabled={!edit?.fullName?.trim()} onClick={() => { setErr(''); save.mutate(); }}>Lưu</Button></>}>
      {edit && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><div className="sm:col-span-2"><Field label="Họ và tên" required>{(i) => <Input id={i} value={edit.fullName} onChange={(e) => set('fullName', e.target.value)} autoFocus />}</Field></div>
        <Field label="Chức vụ">{(i) => <Input id={i} value={edit.position} onChange={(e) => set('position', e.target.value)} placeholder="Kế toán trưởng…" />}</Field><Field label="Số điện thoại">{(i) => <Input id={i} inputMode="tel" value={edit.phone} onChange={(e) => set('phone', e.target.value)} />}</Field>
        <div className="sm:col-span-2"><Field label="Email">{(i) => <Input id={i} type="email" value={edit.email} onChange={(e) => set('email', e.target.value)} />}</Field></div>
        <div className="sm:col-span-2"><Field label="Ghi chú">{(i) => <Textarea id={i} rows={2} value={edit.notes} onChange={(e) => set('notes', e.target.value)} />}</Field></div>
        <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={!!edit.isPrimary} onChange={(e) => set('isPrimary', e.target.checked)} />Là đầu mối chính (mỗi doanh nghiệp một người)</label></div>}
      {err && <p role="alert" className="mt-3 rounded-md border border-danger/40 bg-danger/10 p-2 text-sm text-danger">{err}</p>}</Modal>
    <Confirm open={!!del} onClose={() => setDel(null)} danger title="Xóa người liên hệ" message={`Xóa "${del?.fullName}" khỏi danh sách liên hệ? (Lưu vết trong nhật ký.)`} confirmLabel="Xóa" loading={remove.isPending} onConfirm={() => remove.mutate()} /></Card>;
}

/** Tab "Kỳ thuế": mỗi kỳ có việc của doanh nghiệp này → tiến độ & hạn gần nhất. */
export function CompanyPeriods({ company }: { company: any }) {
  const q = useQuery({ queryKey: ['company-periods', company.id], queryFn: () => api<any[]>(`/companies/${company.id}/periods`) });
  if (q.isLoading) return <Spinner />; if (q.error) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  if (!q.data?.length) return <Card><Empty title="Chưa có kỳ nào" hint="Kỳ xuất hiện khi doanh nghiệp có công việc theo kỳ tính thuế." /></Card>;
  return <div className="space-y-3">{q.data.map((p) => <Card key={p.periodId}><CardHeader title={p.label} sub={`${p.done}/${p.total} việc hoàn thành${p.overdue ? ` · ${p.overdue} quá hạn` : ''}${p.nextDeadline ? ` · hạn gần nhất ${fmtDate(p.nextDeadline)}` : ''}`} actions={<div className="w-32"><Progress value={p.total ? Math.round((p.done / p.total) * 100) : 0} label={`Tiến độ ${p.label}`} /></div>} />
    <ul className="divide-y">{p.tasks.map((t: any) => <li key={t.id}><Link href={`/tasks/${t.id}`} className="flex flex-wrap items-center gap-2 px-4 py-2 text-sm hover:bg-muted/60"><span className="min-w-0 flex-1 truncate">{t.code} · {t.type}</span><StatusBadge status={t.status} /><DeadlineText deadline={t.deadline} overdue={t.overdue} done={t.finished} /></Link></li>)}{p.total > p.tasks.length && <li className="px-4 py-2 text-xs text-muted-foreground">… và {p.total - p.tasks.length} việc nữa (xem ở tab Công việc)</li>}</ul></Card>)}</div>;
}

const KIND_LABEL: Record<string, string> = { TASK: 'Việc', STATUTORY: 'Hạn luật định', CUSTOM: 'Mốc riêng' };
/** Tab "Hạn nộp": việc đang mở + mốc deadline gắn doanh nghiệp, theo ngày. Không tự sinh hạn pháp lý. */
export function CompanyDeadlines({ company }: { company: any }) {
  const q = useQuery({ queryKey: ['company-deadlines', company.id], queryFn: () => api<any>(`/companies/${company.id}/deadlines`) });
  if (q.isLoading) return <Spinner />; if (q.error) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const items: any[] = q.data.items;
  return <Card><CardHeader title="Hạn sắp tới & mốc đã khai" sub={`Hôm nay ${fmtDate(q.data.today)} · việc đang mở và mốc deadline gắn riêng doanh nghiệp này`} />
    {!items.length ? <Empty title="Chưa có hạn nào" hint="Khai quy tắc ở tab Nghĩa vụ thuế hoặc tạo công việc để có hạn." /> : <TableWrap><thead><tr><Th>Ngày</Th><Th>Nội dung</Th><Th>Loại</Th><Th>Trạng thái</Th><Th>Người làm</Th></tr></thead><tbody>{items.map((d) => <tr key={d.kind + d.id} className="border-t"><Td><DeadlineText deadline={d.date} overdue={d.overdue} /></Td><Td>{d.kind === 'TASK' ? <Link href={`/tasks/${d.id}`} className="font-medium hover:underline">{d.title}</Link> : d.title}{d.description && <p className="text-xs text-muted-foreground">{d.description}</p>}{d.kind === 'STATUTORY' && (d.legalBasis ? <p className="text-xs text-muted-foreground">Căn cứ: {d.legalBasis}{d.sourceVerifiedAt && ' · đã đối chiếu nguồn'}</p> : <p className="mt-0.5"><Tag tone="warn">Chưa ghi căn cứ pháp lý</Tag></p>)}</Td><Td><Tag tone={d.kind === 'STATUTORY' ? 'warn' : 'neutral'}>{KIND_LABEL[d.kind]}</Tag></Td><Td>{d.status ? (TASK_STATUS_LABEL as any)[d.status] ?? d.status : '—'}</Td><Td>{dash(d.assignee)}</Td></tr>)}</tbody></TableWrap>}</Card>;
}

const REQ_STATUS: Record<string, string> = { OPEN: 'Mới', IN_PROGRESS: 'Đang xử lý', WAITING_CLIENT: 'Chờ khách hàng', DONE: 'Hoàn thành', CANCELLED: 'Đã hủy' };
/** Tab "Yêu cầu khách hàng": các yêu cầu của riêng doanh nghiệp (xử lý ở trang Yêu cầu khách hàng). */
export function CompanyRequests({ company }: { company: any }) {
  const q = useQuery({ queryKey: ['company-requests', company.id], queryFn: () => api<any>(`/client-requests?companyId=${company.id}&pageSize=50`) });
  if (q.isLoading) return <Spinner />; if (q.error) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  return <Card><CardHeader title="Yêu cầu của khách hàng" actions={<Link href="/requests" className="text-xs text-primary hover:underline">Mở trang Yêu cầu khách hàng</Link>} />
    {!q.data.items.length ? <Empty title="Chưa có yêu cầu" /> : <TableWrap><thead><tr><Th>Mã</Th><Th>Nội dung</Th><Th>Người yêu cầu</Th><Th>Hạn</Th><Th>Trạng thái</Th></tr></thead><tbody>{q.data.items.map((r: any) => <tr key={r.id} className="border-t"><Td>{r.code}</Td><Td><Link href={`/requests?open=${r.id}`} className="hover:underline">{r.title}</Link></Td><Td>{r.requesterName}</Td><Td>{r.deadline ? fmtDate(r.deadline) : '—'}</Td><Td><Badge className="bg-muted">{REQ_STATUS[r.status] ?? r.status}</Badge></Td></tr>)}</tbody></TableWrap>}</Card>;
}

/** Tab "Lịch sử": mọi thay đổi liên quan đến doanh nghiệp (ai, làm gì, khi nào). */
export function CompanyActivity({ company }: { company: any }) {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['company-activity', company.id, page], queryFn: () => api<any>(`/companies/${company.id}/activity?page=${page}&pageSize=20`), placeholderData: (p) => p });
  if (q.isLoading) return <Spinner />; if (q.error) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  return <Card><CardHeader title="Lịch sử thay đổi" />{!q.data.items.length ? <Empty title="Chưa có hoạt động" /> : <><ul className="divide-y">{q.data.items.map((a: any) => <li key={a.id} className="px-4 py-2 text-sm"><p>{a.summary}</p><p className="text-xs text-muted-foreground">{a.actorName ?? 'Hệ thống'} · {fmtDateTime(a.createdAt)}</p></li>)}</ul><Pagination page={page} pageSize={20} total={q.data.total} onPage={setPage} /></>}</Card>;
}
