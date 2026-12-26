'use client';
import Link from 'next/link';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, Download, Lock, Plus, Unlock } from 'lucide-react';
import { COMPANY_STATUS_LABEL, MEMBER_ROLE_LABEL, RISK_LABEL, TASK_STATUS_LABEL } from '@taxflow/shared';
import { api, download } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useGlobalFilter } from '@/lib/filters';
import { Breadcrumbs, Badge, Button, Card, CardHeader, Confirm, Empty, ErrorBox, Field, Modal, PageHeader, Select, Spinner, Stat, Tabs, TableWrap, Td, Textarea, Th, Tag } from '@/components/ui';
import { Uploader } from '@/components/uploader';
import { DeadlineText, StatusBadge, useEmployees } from '@/lib/hooks';
import { LEVEL_TONE, fmtBytes, fmtDate, fmtDateTime } from '@/lib/utils';
import { CompanyForm } from '@/components/company-form';
import { CompanyObligations } from '@/components/obligations';
import { CompanyActivity, CompanyContacts, CompanyDeadlines, CompanyPeriods, CompanyProfile, CompanyRequests } from '@/components/company-tabs';
import { CompanyBranches, DeleteCompanyDialog } from '@/components/company-branches';
import { TaskFormModal } from '../../tasks/task-form';
import { PortalAccounts } from '@/components/portal/accounts';

const TAB_KEYS = ['overview', 'profile', 'contacts', 'branches', 'members', 'obligations', 'periods', 'deadlines', 'tasks', 'docs', 'requests', 'portal', 'notes', 'activity'];
export default function CompanyWorkspacePage() { return <Suspense fallback={<Spinner />}><CompanyWorkspace /></Suspense>; }

function CompanyWorkspace() {
  const { id } = useParams<{ id: string }>(); const router = useRouter(); const pathname = usePathname(); const sp = useSearchParams(); const qc = useQueryClient(); const { can } = useAuth(); const g = useGlobalFilter();
  const tab = TAB_KEYS.includes(sp.get('tab') ?? '') ? sp.get('tab')! : 'overview'; // tab nằm trên địa chỉ → chia sẻ/tải lại vẫn đúng tab
  const setTab = (k: string) => router.replace(k === 'overview' ? pathname : `${pathname}?tab=${k}`, { scroll: false });
  const [edit, setEdit] = useState(false); const [del, setDel] = useState(false); const [newTask, setNewTask] = useState(false); const [members, setMembers] = useState(false);
  const ov = useQuery({ queryKey: ['company-overview', id], queryFn: () => api<any>(`/companies/${id}/overview`) });
  const refresh = () => ['company-overview', 'companies', 'company-tasks', 'vault', 'company-contacts', 'company-activity', 'company-periods', 'company-deadlines'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const lock = useMutation({ mutationFn: (on: boolean) => api(`/companies/${id}/${on ? 'lock' : 'unlock'}`, { method: 'POST' }), onSuccess: (_, on) => { toast.success(on ? 'Đã khóa doanh nghiệp.' : 'Đã mở khóa.'); refresh(); }, onError: (e: any) => toast.error(e.message) });
  const remove = useMutation({ mutationFn: () => api(`/companies/${id}`, { method: 'DELETE' }), onSuccess: () => { toast.success('Đã chuyển vào thùng rác.'); qc.invalidateQueries({ queryKey: ['companies'] }); router.replace('/companies'); }, onError: (e: any) => toast.error(e.message) });
  if (ov.isLoading) return <Spinner />;
  if (ov.error) return <ErrorBox error={ov.error} retry={() => ov.refetch()} />;
  const { company: c, tasks, upcoming, missingDocs, pendingConfirm, recentActivity } = ov.data;
  return <div>
    <Breadcrumbs items={[{ label: 'Doanh nghiệp', href: '/companies' }, { label: c.name }]} />
    <PageHeader title={c.name} sub={<span className="flex flex-wrap items-center gap-x-3 gap-y-1"><span>{c.code}</span><span>MST {c.taxCode}</span><Badge className={LEVEL_TONE[c.riskLevel]}>Rủi ro {(RISK_LABEL as any)[c.riskLevel]}</Badge><span>Sức khỏe {c.healthScore}/100</span>{c.isLocked && <span className="inline-flex items-center gap-1"><Lock className="h-3 w-3" />Đã khóa</span>}{c.status !== 'ACTIVE' && <Badge className="bg-muted">{(COMPANY_STATUS_LABEL as any)[c.status]}</Badge>}</span>} actions={<>
      <Button variant="secondary" onClick={() => g.setCompany(c.id, c.name)} disabled={g.companyId === c.id}>{g.companyId === c.id ? 'Đang làm việc với DN này' : 'Chọn làm DN đang làm việc'}</Button>
      {can('task:create') && !c.isLocked && <Button variant="secondary" onClick={() => setNewTask(true)}><Plus className="h-4 w-4" />Tạo việc</Button>}
      {can('company:update') && !c.isLocked && <Button variant="secondary" onClick={() => setEdit(true)}>Sửa</Button>}
      {can('company:lock') && <Button variant="ghost" onClick={() => lock.mutate(!c.isLocked)} aria-label={c.isLocked ? 'Mở khóa' : 'Khóa'}>{c.isLocked ? <Unlock className="h-4 w-4" /> : <Lock className="h-4 w-4" />}</Button>}
      {can('company:delete') && <Button variant="ghost" onClick={() => setDel(true)}>Xóa</Button>}</>} />
    <Tabs value={tab} onChange={setTab} tabs={[
      { key: 'overview', label: 'Tổng quan' }, { key: 'profile', label: 'Hồ sơ & dịch vụ' }, { key: 'contacts', label: 'Liên hệ' }, { key: 'branches', label: 'Chi nhánh' }, { key: 'members', label: 'Nhân sự phụ trách' },
      ...(can('obligation:view') ? [{ key: 'obligations', label: 'Nghĩa vụ thuế' }] : []), { key: 'periods', label: 'Kỳ thuế' }, { key: 'deadlines', label: 'Hạn nộp' },
      { key: 'tasks', label: 'Công việc', count: tasks.total }, { key: 'docs', label: 'Tài liệu', count: pendingConfirm || undefined },
      ...(can('request:view') ? [{ key: 'requests', label: 'Yêu cầu KH' }] : []), ...(can('company:update') ? [{ key: 'portal', label: 'Cổng khách hàng' }] : []), { key: 'notes', label: 'Ghi chú nội bộ' }, { key: 'activity', label: 'Lịch sử' }]} />
    <div className="mt-4">
      {tab === 'overview' && <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Stat label="Tổng số việc" value={tasks.total} /><Stat label="Quá hạn" value={tasks.overdue} tone={tasks.overdue ? 'danger' : undefined} /><Stat label="Việc thiếu hồ sơ" value={missingDocs.length} tone={missingDocs.length ? 'warn' : undefined} /><Stat label="Tài liệu cần xác nhận" value={pendingConfirm} tone={pendingConfirm ? 'warn' : undefined} onClick={() => setTab('docs')} /></div>
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card><CardHeader title="Thông tin" /><dl className="divide-y text-sm">{([['Loại hình', c.businessType], ['Ngành nghề', c.industry], ['Nhóm', c.groupName], ['Gói dịch vụ', c.servicePackage], ['Người đại diện', c.legalRepresentative], ['Địa chỉ', c.address], ['Bắt đầu dịch vụ', c.serviceStartDate && fmtDate(c.serviceStartDate)], ['Trạng thái', (COMPANY_STATUS_LABEL as any)[c.status]]] as [string, string][]).map(([k, v]) => <div key={k} className="flex justify-between gap-3 px-4 py-2"><dt className="text-muted-foreground">{k}</dt><dd className="text-right">{v || '—'}</dd></div>)}</dl></Card>
          <Card><CardHeader title="Việc sắp đến hạn" />{!upcoming.length ? <Empty title="Không có việc sắp tới" /> : <ul className="divide-y">{upcoming.map((t: any) => <li key={t.id}><Link href={`/tasks/${t.id}`} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm hover:bg-muted/60"><span className="min-w-0 flex-1 truncate">{t.title}</span><StatusBadge status={t.status} /><DeadlineText deadline={t.deadline} /></Link></li>)}</ul>}</Card>
          <Card><CardHeader title="Hồ sơ còn thiếu" />{!missingDocs.length ? <Empty title="Không thiếu hồ sơ" /> : <ul className="divide-y">{missingDocs.map((m: any) => <li key={m.taskId} className="px-4 py-2.5 text-sm"><Link href={`/tasks/${m.taskId}`} className="font-medium hover:underline">{m.code}</Link> <span className="text-muted-foreground">hạn {fmtDate(m.deadline)}</span><p className="flex items-start gap-1 text-xs text-warn"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{m.missing.map((x: any) => x.label).join(', ')}</p></li>)}</ul>}</Card>
          <Card><CardHeader title="Hoạt động gần đây" />{!recentActivity.length ? <Empty title="Chưa có hoạt động" /> : <ul className="divide-y">{recentActivity.map((a: any) => <li key={a.id} className="px-4 py-2 text-sm"><p>{a.summary}</p><p className="text-xs text-muted-foreground">{a.actorName} · {fmtDateTime(a.createdAt)}</p></li>)}</ul>}</Card>
        </div></div>}
      {tab === 'profile' && <CompanyProfile company={c} onChanged={refresh} />}
      {tab === 'contacts' && <CompanyContacts company={c} />}
      {tab === 'branches' && <CompanyBranches company={c} />}
      {tab === 'periods' && <CompanyPeriods company={c} />}
      {tab === 'deadlines' && <CompanyDeadlines company={c} />}
      {tab === 'requests' && can('request:view') && <CompanyRequests company={c} />}
      {tab === 'activity' && <CompanyActivity company={c} />}
      {tab === 'portal' && can('company:update') && <PortalAccounts company={c} />}
      {tab === 'tasks' && <CompanyTasks id={id} />}
      {tab === 'docs' && <CompanyDocs company={c} locked={c.isLocked} />}
      {tab === 'members' && <Card><CardHeader title="Nhân sự phụ trách" actions={can('company:assign') && !c.isLocked ? <Button size="sm" variant="secondary" onClick={() => setMembers(true)}>Thay đổi</Button> : undefined} />{!c.members.length ? <Empty title="Chưa giao ai phụ trách" /> : <ul className="divide-y">{c.members.map((m: any) => <li key={m.userId + m.memberRole} className="flex justify-between px-4 py-2.5 text-sm"><span>{m.fullName}</span><Badge className="bg-muted">{(MEMBER_ROLE_LABEL as any)[m.memberRole]}</Badge></li>)}</ul>}</Card>}
      {tab === 'obligations' && can('obligation:view') && <CompanyObligations company={c} />}
      {tab === 'notes' && <Notes companyId={id} />}
    </div>
    <CompanyForm open={edit} onClose={() => setEdit(false)} company={c} onSaved={refresh} />
    <TaskFormModal open={newTask} onClose={() => setNewTask(false)} company={{ id: c.id, name: c.name }} onCreated={refresh} />
    <MembersModal open={members} onClose={() => setMembers(false)} company={c} onDone={refresh} />
    <DeleteCompanyDialog open={del} onClose={() => setDel(false)} companyId={id} loading={remove.isPending} onConfirm={() => remove.mutate()} />
  </div>;
}

function CompanyTasks({ id }: { id: string }) {
  const q = useQuery({ queryKey: ['company-tasks', id], queryFn: () => api<any>(`/tasks?companyId=${id}&pageSize=100&sort=deadline&order=asc`) });
  if (q.isLoading) return <Spinner />; if (q.error) return <ErrorBox error={q.error} />;
  if (!q.data.items.length) return <Card><Empty title="Chưa có công việc" /></Card>;
  return <Card><TableWrap><thead><tr><Th>Công việc</Th><Th>Kỳ</Th><Th>Deadline</Th><Th>Trạng thái</Th><Th>Người làm</Th></tr></thead><tbody>{q.data.items.map((t: any) => <tr key={t.id} className="border-t hover:bg-muted/40"><Td><Link href={`/tasks/${t.id}`} className="font-medium hover:underline">{t.code} · {t.taskType.name}</Link></Td><Td>{t.period.label}</Td><Td><DeadlineText deadline={t.deadline} daysLeft={t.daysLeft} overdue={t.overdue} done={['COMPLETED', 'LOCKED', 'CANCELLED'].includes(t.status)} /></Td><Td><StatusBadge status={t.status} /></Td><Td>{t.assignee?.fullName ?? '—'}</Td></tr>)}</tbody></TableWrap></Card>;
}

function CompanyDocs({ company, locked }: { company: any; locked: boolean }) {
  const { can } = useAuth(); const [cat, setCat] = useState<string>(''); const [periodId, setPeriodId] = useState('');
  const vault = useQuery({ queryKey: ['vault', company.id], queryFn: () => api<any[]>(`/documents/vault/${company.id}`) });
  const periods = useQuery({ queryKey: ['periods'], queryFn: () => api<any[]>('/tax-periods') });
  const docs = useQuery({ queryKey: ['documents', 'company', company.id, cat, periodId], queryFn: () => api<any>(`/documents?companyId=${company.id}&pageSize=100${cat ? `&categoryId=${cat}` : ''}${periodId ? `&periodIds=${periodId}` : ''}`) });
  return <div className="grid grid-cols-1 gap-4 lg:grid-cols-4">
    <Card className="h-fit"><CardHeader title="Thư mục" /><ul className="p-1 text-sm"><li><button onClick={() => setCat('')} className={`flex w-full justify-between rounded px-3 py-1.5 hover:bg-muted ${!cat ? 'bg-primary/10 font-medium text-primary' : ''}`}>Tất cả</button></li>{vault.data?.map((v) => <li key={v.id}><button onClick={() => setCat(v.id)} className={`flex w-full justify-between rounded px-3 py-1.5 text-left hover:bg-muted ${cat === v.id ? 'bg-primary/10 font-medium text-primary' : ''}`}><span className="truncate">{v.name}</span><span className="text-muted-foreground">{v.count}</span></button></li>)}</ul></Card>
    <div className="space-y-3 lg:col-span-3">
      {can('document:upload') && !locked && <Card className="p-3"><div className="mb-2 max-w-xs"><Field label="Kỳ áp dụng cho file tải lên" hint="Để trống: hệ thống đoán kỳ từ tên file.">{(i) => <Select id={i} value={periodId} onChange={(e) => setPeriodId(e.target.value)}><option value="">— Tự nhận diện —</option>{periods.data?.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select>}</Field></div><Uploader ctx={{ companyId: company.id, periodId: periodId || undefined, categoryId: cat || undefined }} /></Card>}
      <Card>{docs.isLoading ? <Spinner /> : !docs.data?.items.length ? <Empty title="Chưa có tài liệu" /> : <ul className="divide-y">{docs.data.items.map((d: any) => <li key={d.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm"><div className="min-w-0 flex-1"><p className="truncate font-medium">{d.name}</p><p className="text-xs text-muted-foreground">{d.category?.name ?? 'Chưa phân loại'} · {d.period?.label ?? 'Không theo kỳ'} · v{d.currentVersion} · {d.size ? fmtBytes(d.size) : ''}</p></div>{d.fromClient && <Tag tone="info">Khách gửi</Tag>}{d.sharedWithClient && <Tag tone="success">Đã chia sẻ</Tag>}{d.status === 'NEEDS_CONFIRMATION' && <Tag tone="warn">CẦN XÁC NHẬN</Tag>}{can('document:download') && <Button size="sm" variant="ghost" aria-label={`Tải ${d.name}`} onClick={() => download(`/documents/${d.id}/download`, d.name).catch((e) => toast.error(e.message))}><Download className="h-4 w-4" /></Button>}</li>)}</ul>}</Card></div></div>;
}

function Notes({ companyId }: { companyId: string }) {
  const { can, me } = useAuth(); const qc = useQueryClient(); const [body, setBody] = useState('');
  const q = useQuery({ queryKey: ['company-notes', companyId], queryFn: () => api<any[]>(`/companies/${companyId}/comments`) });
  const done = () => qc.invalidateQueries({ queryKey: ['company-notes', companyId] });
  const add = useMutation({ mutationFn: () => api(`/companies/${companyId}/comments`, { body: { body } }), onSuccess: () => { setBody(''); done(); }, onError: (e: any) => toast.error(e.message) });
  const del = useMutation({ mutationFn: (id: string) => api(`/comments/${id}`, { method: 'DELETE' }), onSuccess: done, onError: (e: any) => toast.error(e.message) });
  return <Card className="space-y-3 p-4">{q.isLoading ? <Spinner /> : !q.data?.length ? <Empty title="Chưa có ghi chú" hint="Ghi chú nội bộ về khách hàng, lưu ý khi làm hồ sơ…" /> : q.data.map((c) => <div key={c.id} className="rounded-md border p-3 text-sm"><div className="flex gap-2 text-xs text-muted-foreground"><b className="text-foreground">{c.author.fullName}</b>{fmtDateTime(c.createdAt)}{!c.deleted && (c.author.id === me?.id || can('comment:moderate')) && <button className="ml-auto hover:text-danger" onClick={() => del.mutate(c.id)}>Xóa</button>}</div><p className="mt-1 whitespace-pre-wrap">{c.body}</p></div>)}
    {can('comment:create') && <form onSubmit={(e) => { e.preventDefault(); if (body.trim()) add.mutate(); }} className="space-y-2"><Textarea rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Thêm ghi chú…" aria-label="Ghi chú mới" /><Button type="submit" loading={add.isPending} disabled={!body.trim()}>Thêm ghi chú</Button></form>}</Card>;
}

function MembersModal({ open, onClose, company, onDone }: { open: boolean; onClose: () => void; company: any; onDone: () => void }) {
  const emps = useEmployees(); const [rows, setRows] = useState<{ userId: string; memberRole: string }[] | null>(null);
  const cur = rows ?? company.members.map((m: any) => ({ userId: m.userId, memberRole: m.memberRole }));
  const m = useMutation({ mutationFn: () => api(`/companies/${company.id}/members`, { method: 'PUT', body: { members: cur.filter((r: any) => r.userId) } }), onSuccess: () => { toast.success('Đã cập nhật nhân sự phụ trách.'); setRows(null); onDone(); onClose(); }, onError: (e: any) => toast.error(e.message) });
  const upd = (i: number, k: string, v: string) => setRows(cur.map((r: any, j: number) => (j === i ? { ...r, [k]: v } : r)));
  return <Modal open={open} onClose={() => { setRows(null); onClose(); }} title="Nhân sự phụ trách" wide footer={<><Button variant="secondary" onClick={() => { setRows(null); onClose(); }}>Hủy</Button><Button loading={m.isPending} onClick={() => m.mutate()}>Lưu</Button></>}>
    <div className="space-y-2">{cur.map((r: any, i: number) => <div key={i} className="flex gap-2"><Select aria-label="Nhân viên" value={r.userId} onChange={(e) => upd(i, 'userId', e.target.value)}><option value="">— Chọn nhân viên —</option>{emps.data?.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</Select><Select aria-label="Vai trò" className="w-44" value={r.memberRole} onChange={(e) => upd(i, 'memberRole', e.target.value)}>{Object.entries(MEMBER_ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select><Button variant="ghost" aria-label="Gỡ" onClick={() => setRows(cur.filter((_: any, j: number) => j !== i))}>✕</Button></div>)}
      <Button variant="secondary" size="sm" onClick={() => setRows([...cur, { userId: '', memberRole: 'ASSISTANT' }])}><Plus className="h-3.5 w-3.5" />Thêm người</Button></div></Modal>;
}
