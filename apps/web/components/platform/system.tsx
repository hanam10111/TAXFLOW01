'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { papi } from '@/lib/platform-api';
import { fmtDateTime } from '@/lib/utils';
import { Button, Card, CardHeader, ErrorBox, Spinner, TableWrap, Tag, Td, Th } from '@/components/ui';

const JOB: Record<string, string> = { 'billing-sweep': 'Cập nhật thuê bao hết hạn', 'deadline-scan': 'Quét hạn công việc', 'template-generate': 'Tạo việc định kỳ', 'daily-briefing': 'Bản tin hằng ngày', 'report-schedules': 'Gửi báo cáo định kỳ', 'job-runs-cleanup': 'Dọn nhật ký tác vụ', 'email-flush': 'Gửi email đang chờ' };

export function System() {
  const qc = useQueryClient();
  const jobs = useQuery({ queryKey: ['platform', 'jobs'], queryFn: () => papi('/jobs') });
  const logs = useQuery({ queryKey: ['platform', 'audit'], queryFn: () => papi<any[]>('/audit-logs') });
  const run = useMutation({ mutationFn: (name: string) => papi(`/jobs/${name}/run`, { method: 'POST' }), onSuccess: () => { toast.success('Đã yêu cầu chạy.'); setTimeout(() => qc.invalidateQueries({ queryKey: ['platform'] }), 1500); }, onError: (e: any) => toast.error(e.message) });
  const d = jobs.data as any;
  return <div className="space-y-4">
    <Card><CardHeader title="Tác vụ tự động" sub={d ? `${d.runs24h} lượt chạy, ${d.failed24h} lỗi trong 24 giờ` : undefined} />
      {jobs.isError ? <ErrorBox error={jobs.error} retry={() => jobs.refetch()} /> : !d ? <Spinner /> : <TableWrap label="Tác vụ tự động"><thead><tr><Th>Tác vụ</Th><Th>Lần chạy gần nhất</Th><Th>Kết quả</Th><Th><span className="sr-only">Thao tác</span></Th></tr></thead>
        <tbody>{d.schedules.map((s: any) => <tr key={s.name}><Td>{JOB[s.name] ?? s.name}<p className="text-xs text-muted-foreground">{s.name}</p></Td><Td>{fmtDateTime(s.last?.startedAt)}</Td>
          <Td>{s.last ? <Tag tone={s.last.status === 'FAILED' ? 'danger' : 'success'}>{s.last.status === 'FAILED' ? 'Lỗi' : 'Thành công'}</Tag> : '—'}{s.last?.error && <p className="max-w-xs break-words text-xs text-danger">{s.last.error}</p>}</Td>
          <Td>{s.runnable && <Button size="sm" variant="secondary" loading={run.isPending && run.variables === s.name} onClick={() => run.mutate(s.name)} aria-label={`Chạy ngay ${JOB[s.name] ?? s.name}`}>Chạy ngay</Button>}</Td></tr>)}</tbody></TableWrap>}
    </Card>
    <Card><CardHeader title="Nhật ký quản trị" sub="100 thao tác gần nhất" />
      {logs.isError ? <ErrorBox error={logs.error} retry={() => logs.refetch()} /> : !logs.data ? <Spinner /> : <ul className="divide-y text-sm">{logs.data.map((l) => <li key={l.id} className="flex flex-wrap gap-x-3 px-4 py-2"><span className="text-xs tabular-nums text-muted-foreground">{fmtDateTime(l.createdAt)}</span><span className="min-w-0 flex-1 break-words">{l.summary}</span><span className="text-xs text-muted-foreground">{l.adminEmail}</span></li>)}</ul>}
    </Card>
  </div>;
}
