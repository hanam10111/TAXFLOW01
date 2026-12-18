'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { fmtDateTime } from '@/lib/utils';
import { Button, ErrorBox, Field, Select, Spinner, Tag } from '@/components/ui';

const ST: Record<string, [string, 'neutral' | 'info' | 'success' | 'warn' | 'danger']> = { QUEUED: ['Chờ xử lý', 'neutral'], RUNNING: ['Đang chạy', 'info'], DONE: ['Hoàn tất', 'success'], FAILED: ['Lỗi', 'danger'], CANCELLED: ['Đã dừng', 'warn'] };

/** Tab "AI/OCR" trong chi tiết tài liệu: chọn loại tác vụ, tạo lượt chạy và xem các lượt gần đây của tài liệu. */
export function DocAiTab({ doc }: { doc: any }) {
  const qc = useQueryClient(); const [kind, setKind] = useState('INVOICE_EXTRACT');
  const usage = useQuery({ queryKey: ['ai-usage'], queryFn: () => api('/ai/usage') });
  const jobs = useQuery({ queryKey: ['ai-jobs', 'doc', doc.id], queryFn: () => api(`/ai/jobs?documentId=${doc.id}&pageSize=5`), refetchInterval: (q) => ((q.state.data as any)?.items ?? []).some((j: any) => ['QUEUED', 'RUNNING'].includes(j.status)) ? 4000 : false });
  const run = useMutation({
    mutationFn: () => api<any>(`/documents/${doc.id}/ai-jobs`, { method: 'POST', body: { kind } }),
    onSuccess: (r) => { toast.success(r.reused ? 'Tài liệu này đã có kết quả giống hệt, dùng lại lượt cũ.' : 'Đã tạo lượt chạy.'); qc.invalidateQueries({ queryKey: ['ai-jobs'] }); qc.invalidateQueries({ queryKey: ['ai-usage'] }); },
    onError: (e: any) => toast.error(e.message),
  });
  const u = usage.data;
  return <div className="space-y-3">
    {usage.isLoading ? <Spinner rows={1} /> : usage.error ? <ErrorBox error={usage.error} /> : !u.enabled ? <p className="rounded-md border border-warn/40 bg-warn/10 p-3">Tính năng AI/OCR đang tắt cho tổ chức này. Quản trị viên bật tại <Link href="/ai" className="underline">Trích xuất AI/OCR</Link>.</p> : <>
      <p className="text-muted-foreground">Còn {u.remaining}/{u.monthlyJobLimit} lượt trong tháng. Kết quả chỉ là gợi ý và phải được người có quyền xác nhận tại <Link href="/ai" className="underline">Trích xuất AI/OCR</Link>.</p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-48"><Field label="Tác vụ">{(i) => <Select id={i} value={kind} onChange={(e) => setKind(e.target.value)}><option value="INVOICE_EXTRACT">Trích xuất hóa đơn (XML/PDF/ảnh)</option><option value="OCR">Chỉ lấy chữ (OCR)</option></Select>}</Field></div>
        <Button loading={run.isPending} onClick={() => run.mutate()}>Chạy trên phiên bản hiện tại</Button>
      </div></>}
    <p className="font-semibold">Lượt chạy gần đây</p>
    {jobs.isLoading ? <Spinner rows={2} /> : jobs.error ? <ErrorBox error={jobs.error} /> : !jobs.data.items.length ? <p className="text-muted-foreground">Chưa có lượt chạy nào cho tài liệu này.</p> : <ul className="divide-y rounded-md border">{jobs.data.items.map((j: any) => <li key={j.id} className="flex flex-wrap items-center gap-2 px-3 py-2"><Tag tone={ST[j.status]?.[1] ?? 'neutral'}>{ST[j.status]?.[0] ?? j.status}</Tag><span className="flex-1">{j.kind === 'OCR' ? 'Lấy chữ' : 'Trích xuất hóa đơn'}{j.error ? <span className="text-xs text-danger"> · {j.error}</span> : null}</span><span className="text-xs text-muted-foreground">{fmtDateTime(j.createdAt)}</span></li>)}</ul>}
  </div>;
}
