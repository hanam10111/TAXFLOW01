'use client';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { capi } from '@/lib/portal-api';
import { Card, CardHeader, Empty, ErrorBox, PageHeader, Pagination, Spinner } from '@/components/ui';
import { PortalDocList, PortalUploader } from '@/components/portal/common';

export default function PortalDocumentsPage() {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['portal-documents', page], queryFn: () => capi<any>(`/portal/documents?page=${page}`), placeholderData: (p) => p });
  return <div className="space-y-4">
    <PageHeader title="Tài liệu" sub="Gửi chứng từ và nhận hồ sơ đơn vị kế toán gửi lại" />
    <Card className="p-4"><PortalUploader onDone={() => setPage(1)} /></Card>
    <Card><CardHeader title="Tài liệu của doanh nghiệp" />{q.isLoading ? <Spinner /> : q.error ? <ErrorBox error={q.error} retry={() => q.refetch()} /> : !q.data.items.length ? <Empty title="Chưa có tài liệu" hint="Các file bạn gửi và hồ sơ được chia sẻ sẽ hiện ở đây." /> : <><PortalDocList items={q.data.items} /><Pagination page={page} pageSize={25} total={q.data.total} onPage={setPage} /></>}</Card>
  </div>;
}
