'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { capi } from '@/lib/portal-api';
import { Card, Empty, ErrorBox, PageHeader, Pagination, Segmented, Spinner, TableWrap, Tag, Td, Th } from '@/components/ui';
import { TASK_STATE } from '@/components/portal/common';
import { fmtDate } from '@/lib/utils';

export default function PortalProgressPage() {
  const [view, setView] = useState<'open' | 'done'>('open'); const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['portal-progress', view, page], queryFn: () => capi<any>(`/portal/progress?view=${view}&page=${page}`), placeholderData: (p) => p });
  return <div>
    <PageHeader title="Tiến độ hồ sơ" sub="Công việc kế toán – thuế đang làm cho doanh nghiệp của bạn" />
    <div className="mb-3"><Segmented label="Lọc công việc" value={view} onChange={(v) => { setView(v); setPage(1); }} options={[{ key: 'open', label: 'Đang thực hiện' }, { key: 'done', label: 'Đã hoàn thành' }]} /></div>
    <Card>{q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : !q.data.items.length ? <Empty title="Chưa có công việc" /> : <>
      <TableWrap label="Bảng tiến độ"><thead><tr><Th>Công việc</Th><Th>Kỳ</Th><Th>Hạn</Th><Th>Trạng thái</Th></tr></thead><tbody>{q.data.items.map((t: any) => <tr key={t.id}><Td>{t.title}</Td><Td className="whitespace-nowrap">{t.period ?? '—'}</Td><Td className="whitespace-nowrap">{fmtDate(t.deadline)}</Td><Td><Tag tone={TASK_STATE[t.status].tone}>{TASK_STATE[t.status].label}</Tag></Td></tr>)}</tbody></TableWrap>
      <Pagination page={page} pageSize={25} total={q.data.total} onPage={setPage} /></>}</Card>
  </div>;
}
