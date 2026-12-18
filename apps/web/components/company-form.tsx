'use client';
import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { COMPANY_STATUS_LABEL } from '@taxflow/shared';
import { api } from '@/lib/api';
import { Button, Field, Input, Modal, Select, Textarea } from './ui';
import { useEmployees } from '@/lib/hooks';

export function CompanyForm({ open, onClose, company, onSaved }: { open: boolean; onClose: () => void; company?: any; onSaved?: (c: any) => void }) {
  const qc = useQueryClient(); const emps = useEmployees();
  const init = () => ({ code: company?.code ?? '', name: company?.name ?? '', taxCode: company?.taxCode ?? '', businessType: company?.businessType ?? '', industry: company?.industry ?? '', address: company?.address ?? '', legalRepresentative: company?.legalRepresentative ?? '', groupName: company?.groupName ?? '', servicePackage: company?.servicePackage ?? '', status: company?.status ?? 'ACTIVE', serviceStartDate: company?.serviceStartDate ?? '', serviceEndDate: company?.serviceEndDate ?? '', notes: company?.notes ?? '', primaryId: company?.primary?.id ?? '', reviewerId: company?.members?.find((m: any) => m.memberRole === 'REVIEWER')?.userId ?? '' });
  const [f, setF] = useState<any>(init); const [err, setErr] = useState('');
  useEffect(() => { if (open) { setF(init()); setErr(''); } /* eslint-disable-next-line */ }, [open, company?.id]);
  const set = (k: string, v: string) => setF((x: any) => ({ ...x, [k]: v }));
  const m = useMutation({
    mutationFn: () => {
      const body: any = { name: f.name, taxCode: f.taxCode, businessType: f.businessType || undefined, industry: f.industry || undefined, address: f.address || undefined, legalRepresentative: f.legalRepresentative || undefined, groupName: f.groupName || undefined, servicePackage: f.servicePackage || undefined, status: f.status, serviceStartDate: f.serviceStartDate || undefined, serviceEndDate: f.serviceEndDate || undefined, notes: f.notes || undefined };
      if (f.code) body.code = f.code;
      if (!company) { const members = [f.primaryId && { userId: f.primaryId, memberRole: 'PRIMARY' }, f.reviewerId && { userId: f.reviewerId, memberRole: 'REVIEWER' }].filter(Boolean); if (members.length) body.members = members; }
      return company ? api(`/companies/${company.id}`, { method: 'PUT', body }) : api('/companies', { body });
    },
    onSuccess: (c) => { toast.success(company ? 'Đã lưu thông tin doanh nghiệp.' : 'Đã thêm doanh nghiệp.'); ['companies', 'company', 'lookup'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); onSaved?.(c); onClose(); },
    onError: (e: any) => setErr(e.message),
  });
  return <Modal open={open} onClose={onClose} wide title={company ? 'Sửa doanh nghiệp' : 'Thêm doanh nghiệp'} footer={<><Button variant="secondary" onClick={onClose}>Hủy</Button><Button loading={m.isPending} onClick={() => { setErr(''); m.mutate(); }}>Lưu</Button></>}>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div className="sm:col-span-2"><Field label="Tên doanh nghiệp" required>{(i) => <Input id={i} value={f.name} onChange={(e) => set('name', e.target.value)} autoFocus />}</Field></div>
      <Field label="Mã số thuế" required hint="10 hoặc 13 chữ số.">{(i) => <Input id={i} value={f.taxCode} inputMode="numeric" onChange={(e) => set('taxCode', e.target.value)} />}</Field>
      <Field label="Mã nội bộ" hint="Để trống để tự sinh (DN-00001…).">{(i) => <Input id={i} value={f.code} onChange={(e) => set('code', e.target.value)} />}</Field>
      <Field label="Loại hình">{(i) => <Input id={i} value={f.businessType} onChange={(e) => set('businessType', e.target.value)} placeholder="TNHH, CP, HKD…" />}</Field>
      <Field label="Ngành nghề">{(i) => <Input id={i} value={f.industry} onChange={(e) => set('industry', e.target.value)} />}</Field>
      <Field label="Nhóm khách hàng">{(i) => <Input id={i} value={f.groupName} onChange={(e) => set('groupName', e.target.value)} />}</Field>
      <Field label="Gói dịch vụ">{(i) => <Input id={i} value={f.servicePackage} onChange={(e) => set('servicePackage', e.target.value)} />}</Field>
      <Field label="Người đại diện">{(i) => <Input id={i} value={f.legalRepresentative} onChange={(e) => set('legalRepresentative', e.target.value)} />}</Field>
      <Field label="Trạng thái">{(i) => <Select id={i} value={f.status} onChange={(e) => set('status', e.target.value)}>{Object.entries(COMPANY_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}</Field>
      <Field label="Bắt đầu dịch vụ">{(i) => <Input id={i} type="date" value={f.serviceStartDate} onChange={(e) => set('serviceStartDate', e.target.value)} />}</Field>
      <Field label="Kết thúc dịch vụ" hint="Để trống nếu chưa kết thúc.">{(i) => <Input id={i} type="date" value={f.serviceEndDate} onChange={(e) => set('serviceEndDate', e.target.value)} />}</Field>
      <div className="sm:col-span-2"><Field label="Địa chỉ">{(i) => <Input id={i} value={f.address} onChange={(e) => set('address', e.target.value)} />}</Field></div>
      {!company && emps.data && <><Field label="Kế toán phụ trách chính">{(i) => <Select id={i} value={f.primaryId} onChange={(e) => set('primaryId', e.target.value)}><option value="">— Chưa giao —</option>{emps.data!.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</Select>}</Field><Field label="Người kiểm tra">{(i) => <Select id={i} value={f.reviewerId} onChange={(e) => set('reviewerId', e.target.value)}><option value="">— Chưa giao —</option>{emps.data!.map((p) => <option key={p.id} value={p.id}>{p.fullName}</option>)}</Select>}</Field></>}
      <div className="sm:col-span-2"><Field label="Ghi chú">{(i) => <Textarea id={i} rows={2} value={f.notes} onChange={(e) => set('notes', e.target.value)} />}</Field></div>
    </div>
    {err && <p role="alert" className="mt-3 rounded-md border border-danger/40 bg-danger/10 p-2 text-sm text-danger">{err}</p>}
  </Modal>;
}

