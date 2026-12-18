'use client';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Send } from 'lucide-react';
import { api } from '@/lib/api';
import { Badge, Button, Card, CardHeader, ErrorBox, Spinner, Stat, TableWrap, Td, Th } from '@/components/ui';
import { fmtDateTime } from '@/lib/utils';

export const fmtBytes = (n: number) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`;
const Row = ({ k, v }: { k: string; v: React.ReactNode }) => <div className="flex justify-between gap-4 border-b py-2 text-sm last:border-0"><span className="text-muted-foreground">{k}</span><span className="text-right font-medium">{v}</span></div>;

export function EmailSettings() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['system-email'], queryFn: () => api<any>('/system/email') });
  const test = useMutation({
    mutationFn: () => api<any>('/system/email/test', { method: 'POST' }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ['system-email'] }); r.status === 'SENT' ? toast.success(`Đã gửi email thử tới ${r.to}. Hãy kiểm tra hộp thư.`) : r.status === 'SKIPPED' ? toast.warning('Chưa gửi được: máy chủ chưa cấu hình SMTP.') : toast.error(`Gửi thử chưa thành công (${r.status}): ${r.error ?? 'không rõ lý do'}`); },
    onError: (e: any) => toast.error(e.message),
  });
  if (q.isLoading) return <Spinner />; if (q.error) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const d = q.data;
  return <div className="space-y-4">
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Stat label="Đã gửi" value={d.counts.SENT} tone="success" /><Stat label="Đang chờ" value={d.counts.PENDING} /><Stat label="Lỗi" value={d.counts.FAILED} tone={d.counts.FAILED ? 'danger' : undefined} /><Stat label="Bỏ qua (chưa có SMTP)" value={d.counts.SKIPPED} tone={d.counts.SKIPPED ? 'warn' : undefined} /></div>
    <Card><CardHeader title="Máy chủ gửi thư (SMTP)" actions={<Button variant="secondary" size="sm" loading={test.isPending} onClick={() => test.mutate()}><Send className="h-4 w-4" />Gửi email thử cho tôi</Button>} />
      <div className="px-4 py-2">
        <Row k="Trạng thái" v={d.configured ? <Badge className="bg-success/15 text-success">Đã cấu hình</Badge> : <Badge className="bg-warning/15 text-warning">Chưa cấu hình</Badge>} />
        <Row k="Máy chủ" v={d.host ?? '—'} /><Row k="Cổng" v={d.port ?? '—'} /><Row k="Kết nối an toàn (SSL/TLS)" v={d.secure ? 'Có' : 'Không'} /><Row k="Đăng nhập SMTP" v={d.authConfigured ? 'Có tài khoản' : 'Không'} /><Row k="Người gửi" v={d.from} />
      </div>
      <p className="border-t px-4 py-3 text-xs text-muted-foreground">Thông tin SMTP được đặt trên máy chủ (biến SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM trong tệp cấu hình) để mật khẩu không bao giờ nằm trong cơ sở dữ liệu hay hiện trên màn hình. Bật/tắt gửi email theo từng loại ở tab "Hệ thống".</p></Card>
    <Card><CardHeader title="Email lỗi / bị bỏ qua gần đây" />
      {d.recent.length === 0 ? <p className="p-4 text-sm text-muted-foreground">Không có email lỗi.</p> : <TableWrap><thead><tr><Th>Thời điểm</Th><Th>Người nhận</Th><Th>Tiêu đề</Th><Th>Trạng thái</Th><Th>Lý do</Th></tr></thead><tbody>{d.recent.map((r: any) => <tr key={r.id} className="border-t"><Td>{fmtDateTime(r.createdAt)}</Td><Td>{r.toEmail}</Td><Td>{r.subject}</Td><Td><Badge>{r.status === 'FAILED' ? 'Lỗi' : 'Bỏ qua'}</Badge></Td><Td className="text-xs text-muted-foreground">{r.lastError ?? '—'}</Td></tr>)}</tbody></TableWrap>}</Card>
  </div>;
}

export function StorageSettings() {
  const q = useQuery({ queryKey: ['system-storage'], queryFn: () => api<any>('/system/storage') });
  if (q.isLoading) return <Spinner />; if (q.error) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const d = q.data;
  return <div className="space-y-4">
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Stat label="Tài liệu" value={d.documents} /><Stat label="Phiên bản tệp" value={d.versions} /><Stat label="Tổng dung lượng" value={fmtBytes(d.totalBytes)} /><Stat label="Tệp lớn nhất" value={fmtBytes(d.largestBytes)} /></div>
    <Card><CardHeader title="Nơi lưu trữ tệp" />
      <div className="px-4 py-2"><Row k="Kiểu lưu trữ" v={d.driver === 's3' ? 'Dịch vụ S3 / tương thích S3' : 'Ổ đĩa của máy chủ'} />
        {d.driver === 's3' && <><Row k="Bucket" v={d.bucket ?? '—'} /><Row k="Địa chỉ dịch vụ" v={d.endpointHost ?? 'AWS mặc định'} /><Row k="Vùng" v={d.region} /><Row k="Mã hóa phía máy chủ" v={d.encryption ? 'Bật' : 'Không đặt'} /></>}</div>
      <p className="border-t px-4 py-3 text-xs text-muted-foreground">{d.note} Đổi nơi lưu trữ (biến STORAGE_DRIVER, S3_*) thực hiện trên máy chủ; xem hướng dẫn sao lưu trước khi đổi.</p></Card>
    <Card><CardHeader title="Dung lượng tải lên theo tháng (12 tháng gần nhất)" />
      {d.byMonth.length === 0 ? <p className="p-4 text-sm text-muted-foreground">Chưa có tệp nào.</p> : <TableWrap><thead><tr><Th>Tháng</Th><Th>Số tệp</Th><Th>Dung lượng</Th></tr></thead><tbody>{d.byMonth.map((m: any) => <tr key={m.month} className="border-t"><Td>{m.month}</Td><Td>{m.files}</Td><Td>{fmtBytes(m.bytes)}</Td></tr>)}</tbody></TableWrap>}</Card>
  </div>;
}

export function AuditSettings() {
  const q = useQuery({ queryKey: ['system-audit'], queryFn: () => api<any>('/system/audit') });
  if (q.isLoading) return <Spinner />; if (q.error) return <ErrorBox error={q.error} retry={() => q.refetch()} />;
  const d = q.data;
  return <div className="space-y-4">
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Stat label="Tổng số bản ghi" value={d.total} /><Stat label="24 giờ qua" value={d.last24h} /><Stat label="7 ngày qua" value={d.last7d} /><Stat label="Đăng nhập sai (7 ngày)" value={d.failedLogins7d} tone={d.failedLogins7d > 10 ? 'warn' : undefined} /></div>
    <Card><CardHeader title="Nhật ký hoạt động" actions={<Link href="/audit" className="text-sm font-medium text-primary hover:underline">Mở nhật ký chi tiết →</Link>} />
      <div className="px-4 py-2"><Row k="Bản ghi cũ nhất" v={d.oldest ? fmtDateTime(d.oldest) : '—'} /><Row k="Chính sách lưu giữ" v={d.retention} /></div></Card>
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card><CardHeader title="Hành động nhiều nhất (30 ngày)" /><TableWrap><thead><tr><Th>Hành động</Th><Th>Số lần</Th></tr></thead><tbody>{d.topActions.map((a: any) => <tr key={a.action} className="border-t"><Td className="font-mono text-xs">{a.action}</Td><Td>{a.count}</Td></tr>)}</tbody></TableWrap></Card>
      <Card><CardHeader title="Người thao tác nhiều nhất (30 ngày)" /><TableWrap><thead><tr><Th>Người dùng</Th><Th>Số thao tác</Th></tr></thead><tbody>{d.topActors.map((a: any) => <tr key={a.name} className="border-t"><Td>{a.name}</Td><Td>{a.count}</Td></tr>)}</tbody></TableWrap></Card>
    </div>
  </div>;
}
