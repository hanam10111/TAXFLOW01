'use client';
import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { Button, Field, Input, Modal, Select, Textarea } from '@/components/ui';
import { CompanyPicker } from '@/components/pickers';
import { useEmployees, usePeriods, useTaskTypes } from '@/lib/hooks';
import { useGlobalFilter } from '@/lib/filters';
import { todayIso } from '@/lib/utils';

export function TaskFormModal({ open, onClose, onCreated, company }: { open: boolean; onClose: () => void; onCreated?: (t: any) => void; company?: { id: string; name: string } }) {
  const g = useGlobalFilter(); const qc = useQueryClient();
  const [f, setF] = useState<any>({ companyId: g.companyId, companyName: g.companyName, periodId: g.periodId, taskTypeId: '', title: '', deadline: '', assigneeId: '', reviewerId: '', approverId: '', priority: 'NORMAL', description: '' });
  const [err, setErr] = useState('');
  useEffect(() => { if (open) { setErr(''); setF((x: any) => ({ ...x, companyId: company?.id ?? g.companyId, companyName: company?.name ?? g.companyName, periodId: g.periodId, title: '', description: '' })); } /* eslint-disable-next-line */ }, [open]);
  const periods = usePeriods(); const types = useTaskTypes(); const emps = useEmployees();
  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  const m = useMutation({
    mutationFn: () => api('/tasks', { body: { companyId: f.companyId, periodId: f.periodId, taskTypeId: f.taskTypeId, deadline: f.deadline, title: f.title || undefined, assigneeId: f.assigneeId || undefined, reviewerId: f.reviewerId || undefined, approverId: f.approverId || undefined, priority: f.priority, description: f.description || undefined } }),
    onSuccess: (t) => { toast.success('Đã tạo công việc.'); qc.invalidateQueries({ queryKey: ['tasks'] }); onCreated?.(t); onClose(); },
    onError: (e: any) => setErr(e.message),
  });
  const people = emps.data ?? [];
  const opts = (id: string) => <><option value="">— Chưa chọn —</option>{people.map((p) => <option key={p.id} value={p.id}>{p.fullName} ({p.role.name})</option>)}</>;
  return <Modal open={open} onClose={onClose} title="Tạo công việc" wide footer={<><Button variant="secondary" onClick={onClose}>Hủy</Button><Button loading={m.isPending} onClick={() => { setErr(''); m.mutate(); }}>Tạo công việc</Button></>}>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Field label="Doanh nghiệp" required>{() => <CompanyPicker value={f.companyId} label={f.companyName} onChange={(id, n) => setF((x: any) => ({ ...x, companyId: id, companyName: n }))} />}</Field>
      <Field label="Kỳ kê khai" required>{(id) => <Select id={id} value={f.periodId} onChange={(e) => set('periodId', e.target.value)}><option value="">— Chọn kỳ —</option>{periods.data?.filter((p) => !p.isClosed).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select>}</Field>
      <Field label="Loại công việc" required>{(id) => <Select id={id} value={f.taskTypeId} onChange={(e) => set('taskTypeId', e.target.value)}><option value="">— Chọn loại —</option>{types.data?.filter((t) => t.isActive).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</Select>}</Field>
      <Field label="Deadline" required>{(id) => <Input id={id} type="date" min={todayIso()} value={f.deadline} onChange={(e) => set('deadline', e.target.value)} />}</Field>
      <Field label="Tiêu đề" hint="Để trống để hệ thống tự đặt theo loại việc + kỳ + doanh nghiệp.">{(id) => <Input id={id} value={f.title} onChange={(e) => set('title', e.target.value)} maxLength={300} />}</Field>
      <Field label="Ưu tiên">{(id) => <Select id={id} value={f.priority} onChange={(e) => set('priority', e.target.value)}><option value="LOW">Thấp</option><option value="NORMAL">Bình thường</option><option value="HIGH">Cao</option><option value="URGENT">Khẩn cấp</option></Select>}</Field>
      {emps.data && <><Field label="Người thực hiện">{(id) => <Select id={id} value={f.assigneeId} onChange={(e) => set('assigneeId', e.target.value)}>{opts('a')}</Select>}</Field>
        <Field label="Người kiểm tra">{(id) => <Select id={id} value={f.reviewerId} onChange={(e) => set('reviewerId', e.target.value)}>{opts('r')}</Select>}</Field>
        <Field label="Người phê duyệt">{(id) => <Select id={id} value={f.approverId} onChange={(e) => set('approverId', e.target.value)}>{opts('p')}</Select>}</Field></>}
      <div className="sm:col-span-2"><Field label="Mô tả">{(id) => <Textarea id={id} rows={3} value={f.description} onChange={(e) => set('description', e.target.value)} />}</Field></div>
    </div>
    {err && <p role="alert" className="mt-3 rounded-md border border-danger/40 bg-danger/10 p-2 text-sm text-danger">{err}</p>}
  </Modal>;
}
