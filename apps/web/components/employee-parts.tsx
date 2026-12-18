'use client';
import { Fragment, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import { api } from '@/lib/api';
import { Button, Field, Input, Modal, Select, Th } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { qs } from '@/lib/utils';

export const SCOPE_LABEL: Record<string, string> = { ALL: 'Toàn công ty', TEAM: 'Theo team', DEPARTMENT: 'Theo phòng ban', ASSIGNED: 'Chỉ việc được giao' };

/** Tiêu đề cột bấm để sắp xếp; trạng thái sắp xếp đọc được bằng trình đọc màn hình (aria-sort). */
export function SortTh({ k, sort, order, onSort, children }: { k: string; sort: string; order: 'asc' | 'desc'; onSort: (k: string) => void; children: React.ReactNode }) {
  const on = sort === k;
  return <th scope="col" aria-sort={on ? (order === 'asc' ? 'ascending' : 'descending') : 'none'} className="whitespace-nowrap border-b bg-muted/40 px-3 py-2 text-left text-xs font-medium text-muted-foreground">
    <button type="button" onClick={() => onSort(k)} className="inline-flex items-center gap-1 hover:text-foreground">{children}{on ? (order === 'asc' ? <ArrowUp className="h-3 w-3" aria-hidden="true" /> : <ArrowDown className="h-3 w-3" aria-hidden="true" />) : <ChevronsUpDown className="h-3 w-3 opacity-40" aria-hidden="true" />}</button></th>;
}

const ACTIONS: [string, string][] = [['lock', 'Khóa tài khoản'], ['unlock', 'Mở khóa tài khoản'], ['logoutAll', 'Buộc đăng xuất'], ['setRole', 'Đổi vai trò'], ['setDepartment', 'Đổi phòng ban'], ['addToTeam', 'Thêm vào team'], ['removeFromTeam', 'Gỡ khỏi team']];

/** Thao tác hàng loạt trên nhân viên: chọn thao tác → XEM TRƯỚC (không ghi gì) → áp dụng. */
export function BulkEmployees({ open, onClose, ids, allMatch, filter, total, roles, teams, departments, can, onDone }: {
  open: boolean; onClose: () => void; ids: string[]; allMatch: boolean; filter: Record<string, string>; total: number; roles: any[]; teams: any[]; departments: any[]; can: (p: string) => boolean; onDone: () => void;
}) {
  const [action, setAction] = useState(''); const [roleId, setRoleId] = useState(''); const [teamId, setTeamId] = useState(''); const [departmentId, setDepartmentId] = useState('__none');
  const [preview, setPreview] = useState<any>(null); const [done, setDone] = useState<any>(null);
  const allowed = ACTIONS.filter(([k]) => (['lock', 'unlock', 'logoutAll'].includes(k) ? can('employee:lock') : ['setRole', 'setDepartment'].includes(k) ? can('employee:update') : can('team:manage')));
  const body = (dryRun: boolean) => ({ action, dryRun, ...(allMatch ? { allMatching: true, filter } : { ids }), ...(action === 'setRole' ? { roleId } : {}), ...(action === 'addToTeam' || action === 'removeFromTeam' ? { teamId } : {}), ...(action === 'setDepartment' ? { departmentId: departmentId === '__none' ? null : departmentId } : {}) });
  const ready = !!action && (action !== 'setRole' || roleId) && (!['addToTeam', 'removeFromTeam'].includes(action) || teamId) && (action !== 'setDepartment' || departmentId !== '');
  const run = useMutation({ mutationFn: (dry: boolean) => api<any>('/employees/bulk', { body: body(dry) }), onSuccess: (r, dry) => { if (dry) setPreview(r); else { setDone(r); onDone(); toast.success(`Đã áp dụng cho ${r.affected} nhân viên.`); } }, onError: (e: any) => toast.error(e.message) });
  const reset = () => { setPreview(null); setDone(null); };
  const close = () => { reset(); setAction(''); onClose(); };
  const n = allMatch ? total : ids.length;
  return <Modal open={open} onClose={close} wide title={`Thao tác hàng loạt (${n} nhân viên)`} footer={<>
    <Button variant="secondary" onClick={close}>{done ? 'Đóng' : 'Hủy'}</Button>
    {!done && !preview && <Button disabled={!ready} loading={run.isPending} onClick={() => run.mutate(true)}>Xem trước</Button>}
    {!done && preview && <Button disabled={!preview.matched} loading={run.isPending} onClick={() => run.mutate(false)}>Áp dụng cho {preview.matched} nhân viên</Button>}</>}>
    <div className="space-y-3 text-sm">
      <Field label="Thao tác">{(i) => <Select id={i} value={action} disabled={!!done} onChange={(e) => { setAction(e.target.value); reset(); }}><option value="">— Chọn —</option>{allowed.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>}</Field>
      {action === 'setRole' && <Field label="Vai trò mới">{(i) => <Select id={i} value={roleId} disabled={!!done} onChange={(e) => { setRoleId(e.target.value); reset(); }}><option value="">— Chọn —</option>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>}</Field>}
      {action === 'setDepartment' && <Field label="Phòng ban mới">{(i) => <Select id={i} value={departmentId} disabled={!!done} onChange={(e) => { setDepartmentId(e.target.value); reset(); }}><option value="__none">— Bỏ phòng ban —</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>}</Field>}
      {(action === 'addToTeam' || action === 'removeFromTeam') && <Field label="Team">{(i) => <Select id={i} value={teamId} disabled={!!done} onChange={(e) => { setTeamId(e.target.value); reset(); }}><option value="">— Chọn —</option>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>}</Field>}
      {(preview || done) && (() => { const r = done ?? preview; return <div role="status" className="space-y-2 rounded-md border bg-muted/40 p-3">
        <p>{done ? <>Đã áp dụng cho <b>{r.affected}</b> nhân viên.</> : <>Sẽ áp dụng cho <b>{r.matched}</b> / {r.requested} nhân viên.</>}{r.sample?.length > 0 && <span className="text-muted-foreground"> Ví dụ: {r.sample.slice(0, 5).join(', ')}{r.matched > 5 ? '…' : ''}</span>}</p>
        {r.skippedCount > 0 && <details open={r.skippedCount <= 5}><summary className="cursor-pointer text-warn">{r.skippedCount} nhân viên bị bỏ qua</summary><ul className="mt-1 max-h-40 list-disc space-y-0.5 overflow-y-auto pl-5 text-xs">{r.skipped.map((s: any) => <li key={s.id}><b>{s.name}</b>: {s.reason}</li>)}</ul></details>}
        {!done && !r.matched && <p className="text-danger">Không có ai phù hợp để áp dụng.</p>}</div>; })()}
    </div></Modal>;
}

/** Xóa (nghỉ việc) nhân viên, có thể bàn giao việc + doanh nghiệp cho người khác trong cùng thao tác. */
export function DeleteEmployee({ user, onClose, onDone }: { user: any; onClose: () => void; onDone: () => void }) {
  const [to, setTo] = useState('');
  const emps = useQuery({ queryKey: ['employees-options'], queryFn: async () => (await api<any>('/employees?pageSize=500&status=ACTIVE')).items, enabled: !!user });
  const m = useMutation({ mutationFn: () => api(`/employees/${user.id}${qs({ transferTo: to })}`, { method: 'DELETE' }), onSuccess: () => { toast.success('Đã xóa nhân viên.'); onDone(); onClose(); setTo(''); }, onError: (e: any) => toast.error(e.message) });
  return <Modal open={!!user} onClose={() => { onClose(); setTo(''); }} title="Xóa nhân viên" footer={<><Button variant="secondary" onClick={() => { onClose(); setTo(''); }}>Hủy</Button><Button variant="danger" loading={m.isPending} onClick={() => m.mutate()}>Xóa</Button></>}>
    <div className="space-y-3 text-sm"><p>Xóa <b>{user?.fullName}</b>? Tài khoản bị thu hồi mọi phiên đăng nhập; dữ liệu lịch sử vẫn được giữ. {user?.openTasks > 0 && <span className="text-warn">Nhân viên còn {user.openTasks} việc đang mở — chọn người nhận bàn giao bên dưới, nếu không hệ thống sẽ từ chối.</span>}</p>
      <Field label="Bàn giao việc & doanh nghiệp cho" hint="Tùy chọn. Việc đang mở và doanh nghiệp phụ trách được chuyển cho người này.">{(i) => <Select id={i} value={to} onChange={(e) => setTo(e.target.value)}><option value="">— Không bàn giao —</option>{emps.data?.filter((x: any) => x.id !== user?.id).map((x: any) => <option key={x.id} value={x.id}>{x.fullName}</option>)}</Select>}</Field></div></Modal>;
}

/** Ma trận quyền: hàng = quyền, cột = vai trò; lọc theo từ khóa hoặc chỉ hiện quyền khác nhau giữa các vai trò. */
export function RoleMatrix({ roles, perms }: { roles: any[]; perms: any[] }) {
  const [q, setQ] = useState(''); const [diff, setDiff] = useState(false);
  const sets = roles.map((r) => new Set<string>(r.permissionKeys));
  const rows = perms.filter((p) => { const t = q.trim().toLowerCase(); if (t && !`${p.key} ${p.description}`.toLowerCase().includes(t)) return false; if (diff) { const n = sets.filter((s) => s.has(p.key)).length; if (n === 0 || n === roles.length) return false; } return true; });
  const modules = [...new Set(rows.map((p) => p.module))];
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-3"><input aria-label="Lọc quyền" placeholder="Lọc quyền (tên hoặc mã)…" value={q} onChange={(e) => setQ(e.target.value)} className="h-9 w-full rounded-md border bg-card px-3 text-sm sm:w-64" />
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={diff} onChange={(e) => setDiff(e.target.checked)} />Chỉ quyền khác nhau giữa các vai trò</label><span className="text-xs text-muted-foreground">{rows.length} / {perms.length} quyền</span></div>
    <div tabIndex={0} role="region" aria-label="Ma trận quyền theo vai trò" className="max-h-[70vh] overflow-auto rounded-md border"><table className="w-full min-w-max text-sm"><caption className="sr-only">Ma trận quyền theo vai trò</caption>
      <thead className="sticky top-0 z-10 bg-muted"><tr><th scope="col" className="sticky left-0 bg-muted px-3 py-2 text-left text-xs font-medium text-muted-foreground">Quyền</th>{roles.map((r) => <th key={r.id} scope="col" className="px-3 py-2 text-center text-xs font-medium text-muted-foreground"><span className="block">{r.name}</span><span className="block font-normal">{SCOPE_LABEL[r.dataScope]} · {r.userCount} người</span></th>)}<th scope="col" className="px-3 py-2 text-center text-xs font-medium text-muted-foreground">Số vai trò</th></tr></thead>
      <tbody>{modules.map((m) => <Fragment key={m}>
        <tr><th colSpan={roles.length + 2} scope="colgroup" className="bg-muted/50 px-3 py-1 text-left text-[11px] font-semibold uppercase text-muted-foreground">{m}</th></tr>
        {rows.filter((p) => p.module === m).map((p) => <tr key={p.key} className="border-t hover:bg-muted/30"><th scope="row" className="sticky left-0 bg-card px-3 py-1.5 text-left font-normal">{p.description}<span className="block text-[11px] text-muted-foreground">{p.key}</span></th>{roles.map((r, i) => <td key={r.id} className="px-3 py-1.5 text-center">{sets[i].has(p.key) ? <span aria-label="Có quyền" className="text-success">✓</span> : <span aria-label="Không có quyền" className="text-muted-foreground/40">–</span>}</td>)}<td className="px-3 py-1.5 text-center tabular-nums">{sets.filter((s) => s.has(p.key)).length}</td></tr>)}</Fragment>)}
        {!rows.length && <tr><td colSpan={roles.length + 2} className="px-3 py-6 text-center text-muted-foreground">Không có quyền nào khớp.</td></tr>}</tbody></table></div></div>;
}

/** Form thêm/sửa nhân viên (dùng ở danh sách và hồ sơ nhân viên). */
export function EmployeeForm({ form, setForm, roles, onDone }: { form: any; setForm: (f: any) => void; roles: any[]; onDone: (r: any) => void }) {
  const [err, setErr] = useState(''); const set = (k: string, v: string) => setForm({ ...form, [k]: v }); const { can } = useAuth();
  const deps = useQuery({ queryKey: ['departments'], queryFn: () => api<any[]>('/departments'), enabled: can('department:view'), staleTime: 30_000 });
  const hasDeps = !!deps.data?.length;
  const m = useMutation({ mutationFn: () => { const b: any = { fullName: form.fullName, roleId: form.roleId, phone: form.phone || undefined, position: form.position || undefined, ...(hasDeps ? (form.id ? { departmentId: form.departmentId || null } : form.departmentId ? { departmentId: form.departmentId } : {}) : { department: form.department || undefined }) }; return form.id ? api<any>(`/employees/${form.id}`, { method: 'PUT', body: b }) : api<any>('/employees', { body: { ...b, email: form.email, password: form.password || undefined } }); }, onSuccess: (r) => { toast.success('Đã lưu nhân viên.'); setForm(null); onDone(r); }, onError: (e: any) => setErr(e.message) });
  return <Modal open={!!form} onClose={() => setForm(null)} wide title={form?.id ? 'Sửa nhân viên' : 'Thêm nhân viên'} footer={<><Button variant="secondary" onClick={() => setForm(null)}>Hủy</Button><Button loading={m.isPending} onClick={() => { setErr(''); m.mutate(); }}>Lưu</Button></>}>{form && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
    <Field label="Họ tên" required>{(i) => <Input id={i} value={form.fullName} onChange={(e) => set('fullName', e.target.value)} autoFocus />}</Field>
    <Field label="Email đăng nhập" required>{(i) => <Input id={i} type="email" value={form.email} disabled={!!form.id} onChange={(e) => set('email', e.target.value)} />}</Field>
    <Field label="Vai trò" required>{(i) => <Select id={i} value={form.roleId} onChange={(e) => set('roleId', e.target.value)}><option value="">— Chọn —</option>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select>}</Field>
    <Field label="Chức vụ">{(i) => <Input id={i} value={form.position ?? ''} onChange={(e) => set('position', e.target.value)} />}</Field><Field label="Phòng ban">{(i) => hasDeps ? <Select id={i} value={form.departmentId ?? ''} onChange={(e) => set('departmentId', e.target.value)}><option value="">— Chưa thuộc phòng ban —</option>{deps.data!.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select> : <Input id={i} value={form.department ?? ''} onChange={(e) => set('department', e.target.value)} />}</Field><Field label="Điện thoại">{(i) => <Input id={i} value={form.phone ?? ''} onChange={(e) => set('phone', e.target.value)} />}</Field>
    {!form.id && <div className="sm:col-span-2"><Field label="Mật khẩu ban đầu" hint="Để trống để hệ thống tạo mật khẩu tạm; nhân viên phải đổi ở lần đăng nhập đầu.">{(i) => <Input id={i} type="password" autoComplete="new-password" value={form.password ?? ''} onChange={(e) => set('password', e.target.value)} />}</Field></div>}
    {err && <p role="alert" className="text-sm text-danger sm:col-span-2">{err}</p>}</div>}</Modal>;
}
