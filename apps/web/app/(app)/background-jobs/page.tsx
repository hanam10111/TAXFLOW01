'use client';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { Card, CardHeader, Empty, ErrorBox, PageHeader, Spinner, Stat, Tag } from '@/components/ui';
import { fmtDateTime } from '@/lib/utils';

const LABEL: Record<string, string> = { DONE: 'Hoàn tất', COMPLETED: 'Hoàn tất', SUCCESS: 'Hoàn tất', OK: 'Hoàn tất', FAILED: 'Lỗi', ERROR: 'Lỗi', PENDING: 'Đang chờ', QUEUED: 'Đang chờ', RUNNING: 'Đang chạy', PROCESSING: 'Đang chạy', SENT: 'Đã gửi', SKIPPED: 'Bỏ qua', 'CHƯA GỬI': 'Chưa gửi' };
const tone = (s: string) => (['FAILED', 'ERROR'].includes(s) ? 'danger' : ['SKIPPED', 'PENDING', 'QUEUED', 'RUNNING', 'PROCESSING', 'CHƯA GỬI'].includes(s) ? 'warn' : 'success') as 'danger' | 'warn' | 'success';

/** Tổng quan tác vụ chạy nền của tổ chức (7 ngày gần đây): AI/OCR, nhập Excel, sao lưu, công cụ, quy tắc tự động, báo cáo định kỳ. */
export default function BackgroundJobsPage() {
  const q = useQuery({ queryKey: ['background-jobs'], queryFn: () => api<any>('/system/background-jobs'), refetchInterval: 30_000 });
  return <div className="space-y-4"><PageHeader title="Tác vụ nền" sub="Các việc hệ thống chạy ngầm trong 7 ngày gần đây và lỗi mới nhất để bạn kịp xử lý." />
    {q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : <>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">{q.data.kinds.map((k: any) => { const fail = k.failures.length; return <Stat key={k.key} label={k.label} value={Object.values<number>(k.counts).reduce((a, b) => a + b, 0)} tone={fail ? 'danger' : undefined} sub={fail ? `${fail} lỗi gần đây` : 'Không có lỗi'} />; })}</div>
      {q.data.kinds.map((k: any) => <Card key={k.key}><CardHeader title={k.label} sub={`7 ngày gần đây`} />
        <div className="space-y-3 p-4 text-sm">{Object.keys(k.counts).length ? <div className="flex flex-wrap gap-2">{Object.entries<number>(k.counts).map(([s, n]) => <Tag key={s} tone={tone(s)}>{LABEL[s] ?? s}: {n}</Tag>)}</div> : <p className="text-muted-foreground">Chưa có hoạt động.</p>}
          {k.failures.length > 0 && <ul className="divide-y rounded-md border" aria-label={`Lỗi gần đây: ${k.label}`}>{k.failures.map((f: any) => <li key={f.id} className="flex flex-wrap justify-between gap-2 px-3 py-2"><span className="text-danger">{f.text}</span><span className="text-xs text-muted-foreground">{fmtDateTime(f.at)}</span></li>)}</ul>}</div></Card>)}
      {!q.data.kinds.length && <Empty title="Chưa có dữ liệu" />}</>}</div>;
}
