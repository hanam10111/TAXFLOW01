'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Plus, Send, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { Button, Card, CardHeader, Confirm, Empty, ErrorBox, Field, Input, Modal, Select, Spinner, TableWrap, Tag, Td, Th } from '@/components/ui';
import { fmtDateTime } from '@/lib/utils';

const DOW = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
const ST: Record<string, { label: string; tone: 'success' | 'warn' | 'danger' | 'neutral' }> = { SENT: { label: 'Đã gửi', tone: 'success' }, SKIPPED: { label: 'Bỏ qua', tone: 'warn' }, FAILED: { label: 'Lỗi', tone: 'danger' } };
const when = (s: any) => `${s.frequency === 'WEEKLY' ? `Hằng tuần · ${DOW[s.dayOfWeek]}` : `Hằng tháng · ngày ${s.dayOfMonth}`} · ${String(s.hour).padStart(2, '0')}:00`;

/** Lịch gửi báo cáo tổng quan quản lý qua email + thông báo trong ứng dụng. Mỗi người quản lý lịch của chính mình (tối đa 5). */
export function ReportSchedules() {
  const qc = useQueryClient(); const q = useQuery({ queryKey: ['report-schedules'], queryFn: () => api<any[]>('/report-schedules') });
  const [form, setForm] = useState<any>(null); const [del, setDel] = useState<any>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ['report-schedules'] });
  const save = useMutation({ mutationFn: (f: any) => api('/report-schedules', { method: 'POST', body: { name: f.name, frequency: f.frequency, hour: Number(f.hour), ...(f.frequency === 'WEEKLY' ? { dayOfWeek: Number(f.dayOfWeek) } : { dayOfMonth: Number(f.dayOfMonth) }) } }), onSuccess: () => { toast.success('Đã tạo lịch gửi báo cáo'); setForm(null); refresh(); }, onError: (e: any) => toast.error(e.message) });
  const toggle = useMutation({ mutationFn: (s: any) => api(`/report-schedules/${s.id}`, { method: 'PUT', body: { active: !s.active } }), onSuccess: refresh, onError: (e: any) => toast.error(e.message) });
  const remove = useMutation({ mutationFn: (id: string) => api(`/report-schedules/${id}`, { method: 'DELETE' }), onSuccess: () => { toast.success('Đã xóa lịch'); setDel(null); refresh(); }, onError: (e: any) => toast.error(e.message) });
  const send = useMutation({ mutationFn: (id: string) => api<any>(`/report-schedules/${id}/send-now`, { method: 'POST' }), onSuccess: (r) => { toast.success(r.emailQueued ? 'Đã gửi thử: thông báo trong ứng dụng và email đã được xếp hàng' : 'Đã gửi thử thông báo trong ứng dụng (email không bật hoặc bạn đã tắt nhận email)'); refresh(); }, onError: (e: any) => toast.error(e.message) });
  const bad = form && !form.name.trim();
  return <Card><CardHeader title="Báo cáo gửi định kỳ" sub="Tổng quan quản lý (việc mở, quá hạn, sắp đến hạn, hoàn thành 7 ngày, top doanh nghiệp / nhân viên quá hạn) gửi tự động theo giờ của tổ chức." actions={<Button onClick={() => setForm({ name: 'Báo cáo tuần', frequency: 'WEEKLY', dayOfWeek: 1, dayOfMonth: 1, hour: 8 })}><Plus className="h-4 w-4" />Thêm lịch</Button>} />
    {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : !q.data!.length ? <Empty title="Chưa có lịch gửi báo cáo" hint="Tạo lịch để nhận báo cáo tổng quan mỗi tuần hoặc mỗi tháng. Email chỉ gửi được khi quản trị đã cấu hình SMTP; thông báo trong ứng dụng luôn có." />
      : <TableWrap label="Danh sách lịch gửi báo cáo"><thead><tr><Th>Tên</Th><Th>Thời điểm</Th><Th>Bật</Th><Th>Lần gần nhất</Th><Th><span className="sr-only">Thao tác</span></Th></tr></thead><tbody>{q.data!.map((s) => <tr key={s.id} className="border-t"><Td><b>{s.name}</b></Td><Td>{when(s)}</Td>
        <Td><input type="checkbox" className="h-4 w-4" checked={s.active} onChange={() => toggle.mutate(s)} aria-label={`Bật lịch ${s.name}`} /></Td>
        <Td>{s.lastStatus ? <><Tag tone={ST[s.lastStatus]?.tone ?? 'neutral'}>{ST[s.lastStatus]?.label ?? s.lastStatus}</Tag><p className="mt-0.5 text-xs text-muted-foreground">{s.lastRunAt ? fmtDateTime(s.lastRunAt) : ''}{s.lastNote ? ` · ${s.lastNote}` : ''}</p></> : <span className="text-xs text-muted-foreground">Chưa gửi lần nào</span>}</Td>
        <Td><div className="flex justify-end gap-1"><Button variant="secondary" size="sm" loading={send.isPending && send.variables === s.id} onClick={() => send.mutate(s.id)}><Send className="h-4 w-4" />Gửi thử ngay</Button><Button variant="ghost" size="icon" onClick={() => setDel(s)} aria-label={`Xóa lịch ${s.name}`}><Trash2 className="h-4 w-4" /></Button></div></Td></tr>)}</tbody></TableWrap>}
    <Modal open={!!form} onClose={() => setForm(null)} title="Thêm lịch gửi báo cáo" footer={<><Button variant="secondary" onClick={() => setForm(null)}>Hủy</Button><Button loading={save.isPending} disabled={bad} onClick={() => save.mutate(form)}>Lưu lịch</Button></>}>
      {form && <div className="space-y-3"><Field label="Tên lịch" required>{(id) => <Input id={id} value={form.name} maxLength={100} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
        <Field label="Tần suất">{(id) => <Select id={id} value={form.frequency} onChange={(e) => setForm({ ...form, frequency: e.target.value })}><option value="WEEKLY">Hằng tuần</option><option value="MONTHLY">Hằng tháng</option></Select>}</Field>
        {form.frequency === 'WEEKLY' ? <Field label="Thứ trong tuần">{(id) => <Select id={id} value={form.dayOfWeek} onChange={(e) => setForm({ ...form, dayOfWeek: e.target.value })}>{[1, 2, 3, 4, 5, 6, 0].map((d) => <option key={d} value={d}>{DOW[d]}</option>)}</Select>}</Field>
          : <Field label="Ngày trong tháng" hint="Chọn từ 1 đến 28 để tháng nào cũng có ngày này.">{(id) => <Select id={id} value={form.dayOfMonth} onChange={(e) => setForm({ ...form, dayOfMonth: e.target.value })}>{Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>Ngày {d}</option>)}</Select>}</Field>}
        <Field label="Giờ gửi (theo múi giờ của tổ chức)">{(id) => <Select id={id} value={form.hour} onChange={(e) => setForm({ ...form, hour: e.target.value })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}</Select>}</Field>
        <p className="text-xs text-muted-foreground">Báo cáo chỉ gửi cho chính bạn và mỗi lịch gửi tối đa 1 lần mỗi ngày.</p></div>}
    </Modal>
    <Confirm open={!!del} title="Xóa lịch gửi báo cáo?" message={del ? `Lịch “${del.name}” sẽ không gửi báo cáo nữa.` : ''} confirmLabel="Xóa" danger loading={remove.isPending} onConfirm={() => remove.mutate(del.id)} onClose={() => setDel(null)} />
  </Card>;
}
