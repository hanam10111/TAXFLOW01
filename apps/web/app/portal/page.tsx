'use client';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { capi } from '@/lib/portal-api';
import { Card, CardHeader, Empty, ErrorBox, PageHeader, Spinner, Stat, Tag } from '@/components/ui';
import { TASK_STATE } from '@/components/portal/common';
import { fmtDate } from '@/lib/utils';
import { useRouter } from 'next/navigation';
import { usePortal } from '@/components/portal/context';

export default function PortalHome() {
  const { me } = usePortal(); const router = useRouter();
  const q = useQuery({ queryKey: ['portal-overview'], queryFn: () => capi<any>('/portal/overview') });
  if (q.isLoading) return <Spinner />; if (q.error) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const d = q.data;
  return <div className="space-y-4">
    <PageHeader title={`Xin chào ${me?.fullName}`} sub={`MST ${me?.company.taxCode}${d.contacts.length ? ` · Phụ trách hồ sơ: ${d.contacts.join(', ')}` : ''}`} />
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <Stat label="Đang chờ bạn bổ sung" value={d.waitingRequests} tone={d.waitingRequests ? 'warn' : undefined} onClick={() => router.push('/portal/requests')} />
      <Stat label="Yêu cầu đang mở" value={d.openRequests} onClick={() => router.push('/portal/requests')} />
      <Stat label="Tài liệu cần gửi lại" value={d.rejectedDocuments} tone={d.rejectedDocuments ? 'danger' : undefined} onClick={() => router.push('/portal/documents')} />
      <Stat label="Tài liệu mới nhận (30 ngày)" value={d.newSharedDocuments} onClick={() => router.push('/portal/documents')} />
    </div>
    <Card><CardHeader title="Hạn trong 30 ngày tới" actions={<Link href="/portal/progress" className="text-xs text-primary hover:underline">Xem toàn bộ tiến độ</Link>} />
      {d.overdueTasks > 0 && <p className="border-b bg-warn/10 px-4 py-2 text-sm">Có {d.overdueTasks} việc đã quá hạn đang được xử lý.</p>}
      {!d.upcoming.length ? <Empty title="Không có hạn nào sắp tới" /> : <ul className="divide-y">{d.upcoming.map((t: any) => <li key={t.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm"><span className="min-w-0 flex-1">{t.title}{t.period && <span className="ml-1 text-xs text-muted-foreground">({t.period})</span>}</span><Tag tone={TASK_STATE[t.status].tone}>{TASK_STATE[t.status].label}</Tag><span className="whitespace-nowrap text-xs">Hạn {fmtDate(t.deadline)}</span></li>)}</ul>}
    </Card>
  </div>;
}
