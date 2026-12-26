'use client';
import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Download, Upload } from 'lucide-react';
import { capi, portalDownload } from '@/lib/portal-api';
import { Badge, Button, Tag } from '@/components/ui';
import { cn, fmtBytes, fmtDateTime } from '@/lib/utils';

export const REQUEST_STATUS: Record<string, { label: string; tone: 'neutral' | 'info' | 'success' | 'warn' | 'danger' }> = {
  OPEN: { label: 'Đã gửi', tone: 'info' }, IN_PROGRESS: { label: 'Đang xử lý', tone: 'info' }, WAITING_CLIENT: { label: 'Chờ bạn bổ sung', tone: 'warn' }, DONE: { label: 'Đã xong', tone: 'success' }, CANCELLED: { label: 'Đã hủy', tone: 'neutral' },
};
export const RequestBadge = ({ status }: { status: string }) => <Tag tone={REQUEST_STATUS[status]?.tone ?? 'neutral'}>{REQUEST_STATUS[status]?.label ?? status}</Tag>;
export const TASK_STATE: Record<string, { label: string; tone: 'neutral' | 'info' | 'success' | 'warn' }> = {
  PENDING: { label: 'Chưa làm', tone: 'neutral' }, WORKING: { label: 'Đang làm', tone: 'info' }, WAITING_DOCS: { label: 'Đang chờ chứng từ', tone: 'warn' }, DONE: { label: 'Hoàn thành', tone: 'success' },
};
const DOC_STATE: Record<string, { label: string; tone: 'neutral' | 'info' | 'success' | 'danger' }> = {
  RECEIVED: { label: 'Đã gửi, chờ kiểm tra', tone: 'info' }, ACCEPTED: { label: 'Đã tiếp nhận', tone: 'success' }, REJECTED: { label: 'Chưa hợp lệ – vui lòng gửi lại', tone: 'danger' }, SHARED: { label: 'Đơn vị kế toán gửi', tone: 'neutral' },
};

export function PortalDocList({ items }: { items: any[] }) {
  return <ul className="divide-y">{items.map((d) => <li key={d.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm">
    <div className="min-w-0 flex-1"><p className="break-all font-medium">{d.name}</p><p className="text-xs text-muted-foreground">{fmtBytes(d.size)} · {fmtDateTime(d.at)}{d.uploadedBy ? ` · ${d.uploadedBy}` : ''}</p></div>
    <Tag tone={DOC_STATE[d.state]?.tone ?? 'neutral'}>{DOC_STATE[d.state]?.label ?? d.state}</Tag>
    {d.state !== 'REJECTED' && <Button size="sm" variant="ghost" aria-label={`Tải ${d.name}`} onClick={() => portalDownload(d.id, d.name).catch((e) => toast.error(e.message))}><Download className="h-4 w-4" /></Button>}
  </li>)}</ul>;
}

/** Vùng kéo-thả chứng từ; mỗi lượt tối đa 20 file (chia lượt tự động). */
export function PortalUploader({ requestId, onDone }: { requestId?: string; onDone?: () => void }) {
  const qc = useQueryClient(); const input = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false); const [busy, setBusy] = useState(false); const [errors, setErrors] = useState<{ fileName: string; error: string }[]>([]);
  const upload = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true); setErrors([]);
    let added = 0; const bad: { fileName: string; error: string }[] = [];
    const groups: File[][] = []; let cur: File[] = []; let size = 0;
    for (const f of files) { if (cur.length && (cur.length >= 20 || size + f.size > 250 * 1024 * 1024)) { groups.push(cur); cur = []; size = 0; } cur.push(f); size += f.size; }
    if (cur.length) groups.push(cur);
    for (const g of groups) {
      try {
        const fd = new FormData(); if (requestId) fd.append('requestId', requestId); g.forEach((f) => fd.append('files', f));
        const r = await capi<any>('/portal/documents', { form: fd });
        added += r.added; r.results.filter((x: any) => x.error).forEach((x: any) => bad.push({ fileName: x.fileName, error: x.error }));
      } catch (e: any) { g.forEach((f) => bad.push({ fileName: f.name, error: e.message })); }
    }
    setBusy(false); setErrors(bad);
    if (added) toast.success(`Đã gửi ${added} tài liệu.`);
    ['portal-documents', 'portal-request', 'portal-overview'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    onDone?.();
  };
  return <div>
    <div className={cn('rounded-lg border-2 border-dashed p-5 text-center text-sm', drag && 'border-primary bg-primary/5')}
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); if (!busy) upload([...e.dataTransfer.files]); }}>
      <p className="mb-2 text-muted-foreground">Kéo thả hóa đơn, sao kê, bảng lương… vào đây (PDF, ảnh, Excel, XML, ZIP)</p>
      <Button type="button" loading={busy} onClick={() => input.current?.click()}><Upload className="h-4 w-4" />Chọn file để gửi</Button>
      <input ref={input} type="file" multiple hidden aria-label="Chọn file để gửi" onChange={(e) => { upload([...(e.target.files ?? [])]); e.target.value = ''; }} />
    </div>
    {errors.length > 0 && <ul role="alert" className="mt-2 space-y-1 rounded-md border border-warn/40 bg-warn/10 p-2 text-sm">{errors.map((x, i) => <li key={i} className="break-all"><Badge className="mr-1 bg-warn/20">Chú ý</Badge>{x.fileName}: {x.error}</li>)}</ul>}
  </div>;
}
