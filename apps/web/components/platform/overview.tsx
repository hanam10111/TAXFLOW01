'use client';
import { useQuery } from '@tanstack/react-query';
import { papi, vnd } from '@/lib/platform-api';
import { fmtBytes } from '@/lib/utils';
import { Card, CardHeader, ErrorBox, Spinner, Stat, Tag } from '@/components/ui';

const TONE = { OK: 'success', WARN: 'warn', FAIL: 'danger', MANUAL: 'info' } as const;
const LABEL = { OK: 'Đạt', WARN: 'Nên xử lý', FAIL: 'Chặn ra mắt', MANUAL: 'Cần người xác nhận' } as const;

export function Overview({ go }: { go: (tab: string) => void }) {
  const a = useQuery({ queryKey: ['platform', 'analytics'], queryFn: () => papi('/analytics') });
  const l = useQuery({ queryKey: ['platform', 'launch'], queryFn: () => papi('/launch-readiness') });
  const d = a.data as any; const r = l.data as any;
  const groups: string[] = r ? [...new Set<string>(r.checks.map((c: any) => c.group))] : [];
  return <div className="space-y-4">
    {a.isError ? <ErrorBox error={a.error} retry={() => a.refetch()} /> : !d ? <Spinner /> : <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Tổ chức" value={d.organizations.total} sub={`${d.organizations.newLast30d} mới trong 30 ngày · ${d.organizations.suspended} tạm ngưng`} onClick={() => go('orgs')} />
        <Stat label="Đang trả tiền" value={d.subscriptions.paying} sub={`${d.subscriptions.trialing} dùng thử · ${d.subscriptions.trialsEndingIn7d} sắp hết thử`} onClick={() => go('orgs')} />
        <Stat label="Doanh thu định kỳ/tháng" value={vnd(d.subscriptions.mrrVnd)} sub="Ước tính theo giá gói" />
        <Stat label="Hóa đơn chờ thu" value={vnd(d.billing.openAmountVnd)} sub={`${d.billing.openInvoices} hóa đơn · ${d.billing.overdueInvoices} quá hạn`} tone={d.billing.overdueInvoices ? 'warn' : undefined} />
        <Stat label="Phiếu hỗ trợ đang mở" value={(d.support.byStatus.OPEN ?? 0) + (d.support.byStatus.PENDING ?? 0)} sub={`${d.support.staleOver3d} phiếu quá 3 ngày chưa cập nhật`} tone={d.support.staleOver3d ? 'warn' : undefined} onClick={() => go('tickets')} />
        <Stat label="Người dùng · Doanh nghiệp" value={`${d.usage.users} · ${d.usage.companies}`} />
        <Stat label="Dung lượng tài liệu" value={fmtBytes(d.usage.storageBytes)} sub={`${d.usage.aiJobsThisMonth} lượt AI/OCR tháng này`} />
        <Stat label="Tác vụ nền lỗi (24 giờ)" value={d.jobs.failedLast24h} tone={d.jobs.failedLast24h ? 'danger' : 'success'} onClick={() => go('system')} />
      </div>
      {d.billing.revenueByMonth.length > 0 && <Card><CardHeader title="Đã thu theo tháng" /><ul className="divide-y text-sm">{d.billing.revenueByMonth.map((m: any) => <li key={m.month} className="flex justify-between gap-2 px-4 py-2"><span>{m.month.split('-').reverse().join('/')} · {m.invoices} hóa đơn</span><span className="tabular-nums">{vnd(m.amountVnd)}</span></li>)}</ul></Card>}
    </>}
    <Card><CardHeader title="Sẵn sàng bán" sub={r ? `${r.summary.ok} đạt · ${r.summary.warn} nên xử lý · ${r.summary.fail} chặn ra mắt · ${r.summary.manual} cần người xác nhận` : 'Tự kiểm tra cấu hình máy chủ'} actions={r && <Tag tone={r.canLaunch ? 'success' : 'danger'}>{r.canLaunch ? 'Không còn mục chặn tự động' : 'Chưa nên mở bán'}</Tag>} />
      {l.isError ? <ErrorBox error={l.error} retry={() => l.refetch()} /> : !r ? <Spinner /> : <div className="divide-y text-sm">{groups.map((g) => <details key={g} open={r.checks.some((c: any) => c.group === g && c.status === 'FAIL')}>
        <summary className="cursor-pointer px-4 py-2 font-medium">{g} <span className="font-normal text-muted-foreground">({r.checks.filter((c: any) => c.group === g && c.status !== 'OK').length} mục cần xem)</span></summary>
        <ul>{r.checks.filter((c: any) => c.group === g).map((c: any) => <li key={c.key} className="flex flex-wrap items-start gap-2 px-4 py-2">
          <Tag tone={TONE[c.status as keyof typeof TONE]}>{LABEL[c.status as keyof typeof LABEL]}</Tag>
          <div className="min-w-0 flex-1"><p>{c.label}</p><p className="break-words text-xs text-muted-foreground">{c.detail}{c.fix ? ` → ${c.fix}` : ''}</p></div>
        </li>)}</ul>
      </details>)}</div>}
    </Card>
  </div>;
}
