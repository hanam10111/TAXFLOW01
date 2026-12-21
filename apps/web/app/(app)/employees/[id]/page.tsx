'use client';
import Link from 'next/link';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Copy, KeyRound, Lock, LogOut, Pencil, ShieldOff, Unlock } from 'lucide-react';
import { MEMBER_ROLE_LABEL, TASK_STATUS_LABEL } from '@taxflow/shared';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Badge, Tag, Breadcrumbs, Button, Card, CardHeader, Confirm, Empty, ErrorBox, Modal, PageHeader, Spinner, Stat, Tabs, TableWrap, Td, Th } from '@/components/ui';
import { DeadlineText, StatusBadge } from '@/lib/hooks';
import { fmtDate, fmtDateTime } from '@/lib/utils';
import { EmployeeForm, SCOPE_LABEL } from '@/components/employee-parts';
import { UserPermissionsTab } from '@/components/user-permissions';

const TAB_KEYS = ['overview', 'companies', 'tasks', 'security', 'activity', 'permissions'];
export default function EmployeeWorkspacePage() { return <Suspense fallback={<Spinner />}><EmployeeWorkspace /></Suspense>; }

function EmployeeWorkspace() {
  const { id } = useParams<{ id: string }>(); const router = useRouter(); const pathname = usePathname(); const sp = useSearchParams(); const qc = useQueryClient(); const { can, me } = useAuth();
  const tab = TAB_KEYS.includes(sp.get('tab') ?? '') ? sp.get('tab')! : 'overview';
  const setTab = (k: string) => router.replace(k === 'overview' ? pathname : `${pathname}?tab=${k}`, { scroll: false });
  const [form, setForm] = useState<any>(null); const roles = useQuery({ queryKey: ['roles'], queryFn: () => api<any[]>('/roles'), enabled: can('employee:update') }); const [off2fa, setOff2fa] = useState(false);
  const [temp, setTemp] = useState<string | null>(null); const [out, setOut] = useState<null | { sid?: string }>(null);
  const q = useQuery({ queryKey: ['employee-ws', id], queryFn: () => api<any>(`/employees/${id}/workspace`) });
  const refresh = () => ['employee-ws', 'employees'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const lock = useMutation({ mutationFn: (on: boolean) => api(`/employees/${id}/${on ? 'lock' : 'unlock'}`, { method: 'POST' }), onSuccess: () => { toast.success('Đã cập nhật trạng thái tài khoản.'); refresh(); }, onError: (e: any) => toast.error(e.message) });
  const reset = useMutation({ mutationFn: () => api<any>(`/employees/${id}/reset-password`, { method: 'POST' }), onSuccess: (r) => { setTemp(r.temporaryPassword); refresh(); }, onError: (e: any) => toast.error(e.message) });
  const reset2fa = useMutation({ mutationFn: () => api(`/employees/${id}/reset-2fa`, { method: 'POST' }), onSuccess: () => { toast.success('Đã gỡ xác thực 2 bước của nhân viên.'); setOff2fa(false); refresh(); }, onError: (e: any) => { toast.error(e.message); setOff2fa(false); } });
  const logout = useMutation({ mutationFn: (sid?: string) => (sid ? api<any>(`/employees/${id}/sessions/${sid}`, { method: 'DELETE' }) : api<any>(`/employees/${id}/logout-all`, { method: 'POST' })), onSuccess: (r) => { toast.success(`Đã thu hồi ${r.revoked} phiên đăng nhập.`); setOut(null); refresh(); }, onError: (e: any) => { toast.error(e.message); setOut(null); } });
  if (q.isLoading) return <Spinner />;
  if (q.error) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const w = q.data; const self = w.id === me?.id;
  const tabs = [{ key: 'overview', label: 'Tổng quan' }, { key: 'companies', label: 'Doanh nghiệp', count: w.companies.length }, { key: 'tasks', label: 'Công việc', count: w.tasks.open }, ...(w.security ? [{ key: 'security', label: 'Bảo mật & phiên', count: w.security.activeSessions }] : []), ...(w.activity ? [{ key: 'activity', label: 'Hoạt động' }] : []), ...(can('role:manage') ? [{ key: 'permissions', label: 'Quyền riêng' }] : [])];
  return <div>
    <Breadcrumbs items={[{ label: 'Nhân viên & Team', href: '/employees' }, { label: w.fullName }]} />
    <PageHeader title={w.fullName} sub={<span className="flex flex-wrap items-center gap-x-3 gap-y-1"><span>{w.email}</span><Badge className="bg-primary/10 text-primary">{w.role.name}</Badge>{w.status === 'LOCKED' ? <Tag tone="danger">Đã khóa</Tag> : <Tag tone="success">Hoạt động</Tag>}{w.mustChangePassword && <Tag tone="warn">Chưa đổi mật khẩu tạm</Tag>}</span>}
      actions={<>{can('employee:update') && <Button variant="secondary" onClick={() => setForm({ id: w.id, fullName: w.fullName, email: w.email, roleId: w.role.id, position: w.position ?? '', phone: w.phone ?? '', departmentId: w.department?.id ?? '', department: w.department?.name ?? '' })}><Pencil className="h-4 w-4" />Sửa hồ sơ</Button>}{!self && <>{can('employee:update') && <Button variant="secondary" onClick={() => reset.mutate()} loading={reset.isPending}><KeyRound className="h-4 w-4" />Đặt lại mật khẩu</Button>}{can('employee:lock') && <Button variant="secondary" onClick={() => setOut({})}><LogOut className="h-4 w-4" />Buộc đăng xuất</Button>}{can('employee:lock') && <Button variant={w.status === 'LOCKED' ? 'primary' : 'secondary'} loading={lock.isPending} onClick={() => lock.mutate(w.status !== 'LOCKED')}>{w.status === 'LOCKED' ? <><Unlock className="h-4 w-4" />Mở khóa</> : <><Lock className="h-4 w-4" />Khóa tài khoản</>}</Button>}</>}</>} />
    <Tabs value={tab} onChange={setTab} tabs={tabs} />
    <div className="mt-4">
      {tab === 'overview' && <Overview w={w} />}
      {tab === 'companies' && <Card><CardHeader title="Doanh nghiệp đang phụ trách" sub="Chỉ hiển thị các doanh nghiệp bạn có quyền xem." />{!w.companies.length ? <Empty title="Chưa phụ trách doanh nghiệp nào" /> : <TableWrap><thead><tr><Th>Doanh nghiệp</Th><Th>MST</Th><Th>Vai trò phụ trách</Th></tr></thead><tbody>{w.companies.map((c: any) => <tr key={`${c.id}${c.memberRole}`} className="border-t"><Td><Link href={`/companies/${c.id}`} className="font-medium hover:text-primary hover:underline">{c.name}</Link><p className="text-xs text-muted-foreground">{c.code}</p></Td><Td className="tabular-nums">{c.taxCode}</Td><Td>{(MEMBER_ROLE_LABEL as any)[c.memberRole] ?? c.memberRole}</Td></tr>)}</tbody></TableWrap>}</Card>}
      {tab === 'tasks' && <Tasks w={w} />}
      {tab === 'permissions' && can('role:manage') && <UserPermissionsTab userId={w.id} canEdit={can('employee:update')} self={self} />}
      {tab === 'security' && w.security && <Card><CardHeader title="Phiên đăng nhập đang hoạt động" sub={`Xác thực 2 bước: ${w.security.totpEnabled ? 'đang bật' : 'chưa bật'} · Đăng nhập sai liên tiếp: ${w.security.failedLogins}${w.security.lockedUntil ? ` · tạm khóa đến ${fmtDateTime(w.security.lockedUntil)}` : ''}`} actions={<>{!self && w.security.totpEnabled && can('employee:update') && <Button size="sm" variant="secondary" onClick={() => setOff2fa(true)}><ShieldOff className="h-4 w-4" />Gỡ 2FA</Button>}{!self && w.security.sessions.length > 0 && <Button size="sm" variant="secondary" onClick={() => setOut({})}>Đăng xuất tất cả</Button>}</>} />
        {!w.security.sessions.length ? <Empty title="Không có phiên nào đang hoạt động" /> : <TableWrap><thead><tr><Th>Bắt đầu</Th><Th>Hoạt động gần nhất</Th><Th>Địa chỉ IP</Th><Th>Thiết bị / trình duyệt</Th><Th>Hết hạn</Th><Th><span className="sr-only">Thao tác</span></Th></tr></thead><tbody>{w.security.sessions.map((s: any) => <tr key={s.id} className="border-t"><Td>{fmtDateTime(s.startedAt ?? s.createdAt)}</Td><Td>{fmtDateTime(s.lastActiveAt ?? s.createdAt)}</Td><Td className="tabular-nums">{s.ip ?? '—'}</Td><Td className="max-w-xs truncate text-xs" title={s.userAgent}>{s.userAgent ?? '—'}</Td><Td className="text-xs">{fmtDateTime(s.expiresAt)}</Td><Td className="text-right">{!self && <Button size="sm" variant="ghost" onClick={() => setOut({ sid: s.id })}>Thu hồi</Button>}</Td></tr>)}</tbody></TableWrap>}</Card>}
      {tab === 'activity' && w.activity && <Card><CardHeader title="Hoạt động gần đây" sub="Thao tác của nhân viên này và các thay đổi trên tài khoản (40 mục gần nhất)." />{!w.activity.length ? <Empty title="Chưa có hoạt động" /> : <ul className="divide-y">{w.activity.map((a: any) => <li key={a.id} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2 text-sm"><span>{a.summary}<span className="ml-2 text-xs text-muted-foreground">{a.action}</span></span><span className="text-xs text-muted-foreground">{fmtDateTime(a.createdAt)}{a.ip ? ` · ${a.ip}` : ''}</span></li>)}</ul>}</Card>}
    </div>
    <EmployeeForm form={form} setForm={setForm} roles={roles.data ?? []} onDone={() => refresh()} />
    <Confirm open={off2fa} onClose={() => setOff2fa(false)} danger title="Gỡ xác thực 2 bước" confirmLabel="Gỡ" loading={reset2fa.isPending} message={`Gỡ xác thực 2 bước của ${w.fullName}? Họ sẽ bị đăng xuất khỏi mọi thiết bị và có thể bật lại sau khi đăng nhập.`} onConfirm={() => reset2fa.mutate()} />
    <Confirm open={!!out} onClose={() => setOut(null)} danger title="Buộc đăng xuất" confirmLabel="Đăng xuất" loading={logout.isPending} message={out?.sid ? 'Thu hồi phiên đăng nhập này? Thiết bị đó sẽ phải đăng nhập lại.' : `Đăng xuất ${w.fullName} khỏi mọi thiết bị? Họ phải đăng nhập lại.`} onConfirm={() => logout.mutate(out?.sid)} />
    <Modal open={!!temp} onClose={() => setTemp(null)} title="Mật khẩu tạm thời" footer={<Button onClick={() => setTemp(null)}>Đã lưu lại</Button>}>{temp && <div className="space-y-2 text-sm"><p>Mật khẩu tạm của <b>{w.fullName}</b> (chỉ hiển thị một lần; người dùng phải đổi khi đăng nhập lại; mọi phiên cũ đã bị thu hồi):</p><div className="flex items-center gap-2 rounded-md border bg-muted p-2 font-mono"><span className="flex-1 break-all">{temp}</span><Button size="sm" variant="secondary" aria-label="Sao chép" onClick={() => navigator.clipboard.writeText(temp).then(() => toast.success('Đã sao chép.'))}><Copy className="h-4 w-4" /></Button></div></div>}</Modal>
  </div>;
}

function Overview({ w }: { w: any }) {
  const rows: [string, React.ReactNode][] = [['Email đăng nhập', w.email], ['Điện thoại', w.phone ?? '—'], ['Chức vụ', w.position ?? '—'], ['Phòng ban', w.department?.name ?? '—'], ['Ngày vào làm', fmtDate(w.startDate)], ['Đăng nhập gần nhất', fmtDateTime(w.lastLoginAt)], ['Tạo lúc', fmtDateTime(w.createdAt)]];
  const modules: Record<string, string[]> = {}; (w.permissionKeys ?? []).forEach((k: string) => { (modules[k.split(':')[0]] ??= []).push(k.split(':')[1]); });
  return <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
    <div className="space-y-4 lg:col-span-2">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4"><Stat label="Việc đang mở" value={w.tasks.open} /><Stat label="Quá hạn" value={w.tasks.overdue} tone={w.tasks.overdue ? 'danger' : undefined} /><Stat label="Hoàn thành 30 ngày" value={w.tasks.completedLast30Days} tone="success" /><Stat label="Doanh nghiệp" value={w.companies.length} /></div>
      <Card><CardHeader title="Hồ sơ" /><dl className="grid grid-cols-1 gap-x-6 gap-y-2 p-4 text-sm sm:grid-cols-2">{rows.map(([k, v]) => <div key={k}><dt className="text-xs text-muted-foreground">{k}</dt><dd>{v}</dd></div>)}</dl></Card>
      <Card><CardHeader title="Team" />{!w.teams.length ? <Empty title="Chưa thuộc team nào" /> : <ul className="divide-y">{w.teams.map((t: any) => <li key={t.id} className="flex justify-between px-4 py-2 text-sm"><span>{t.name}</span><Badge>{t.role === 'LEAD' ? 'Trưởng nhóm' : 'Thành viên'}</Badge></li>)}</ul>}</Card>
    </div>
    <Card className="h-fit"><CardHeader title="Vai trò & phạm vi dữ liệu" /><div className="space-y-2 p-4 text-sm"><p><b>{w.role.name}</b></p>{w.role.description && <p className="text-muted-foreground">{w.role.description}</p>}<p>Phạm vi dữ liệu: <b>{SCOPE_LABEL[w.role.dataScope] ?? w.role.dataScope}</b></p><p>Số quyền: <b>{w.role.permissionCount}</b></p>
      {w.permissionKeys && <details className="pt-1"><summary className="cursor-pointer text-primary">Xem chi tiết quyền</summary><dl className="mt-2 space-y-1 text-xs">{Object.entries(modules).map(([m, a]) => <div key={m}><dt className="inline font-semibold">{m}: </dt><dd className="inline text-muted-foreground">{a.join(', ')}</dd></div>)}</dl></details>}</div></Card>
  </div>;
}

function Tasks({ w }: { w: any }) {
  const by = w.tasks.byStatus as Record<string, number>;
  return <div className="space-y-4">
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4"><Stat label="Đang phụ trách" value={w.tasks.open} /><Stat label="Quá hạn" value={w.tasks.overdue} tone={w.tasks.overdue ? 'danger' : undefined} /><Stat label="Đang kiểm tra" value={w.tasks.asReviewer} /><Stat label="Đang phê duyệt" value={w.tasks.asApprover} /></div>
    <Card><CardHeader title="Việc sắp đến hạn" sub="15 việc đang mở gần hạn nhất mà nhân viên là người thực hiện." />{!w.tasks.upcoming.length ? <Empty title="Không có việc đang mở" /> : <TableWrap><thead><tr><Th>Công việc</Th><Th>Doanh nghiệp</Th><Th>Trạng thái</Th><Th>Hạn</Th></tr></thead><tbody>{w.tasks.upcoming.map((t: any) => <tr key={t.id} className="border-t"><Td><Link href={`/tasks/${t.id}`} className="font-medium hover:text-primary hover:underline">{t.title}</Link><p className="text-xs text-muted-foreground">{t.code}</p></Td><Td>{t.company.name}</Td><Td><StatusBadge status={t.status} /></Td><Td><DeadlineText deadline={t.deadline} done={['COMPLETED', 'LOCKED', 'CANCELLED'].includes(t.status)} /></Td></tr>)}</tbody></TableWrap>}</Card>
    <Card><CardHeader title="Phân bố theo trạng thái" /><div className="flex flex-wrap gap-2 p-4 text-sm">{Object.keys(by).length === 0 ? <span className="text-muted-foreground">Chưa có việc nào.</span> : Object.entries(by).map(([k, n]) => <span key={k} className="rounded-full border px-3 py-1">{(TASK_STATUS_LABEL as any)[k] ?? k}: <b>{n}</b></span>)}</div></Card>
  </div>;
}
