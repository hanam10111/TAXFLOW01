'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { DonutChart, HBarChart, TrendChart } from '@/components/charts-lazy';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Button, Card, CardHeader, Empty, ErrorBox, PageHeader, Spinner, Stat, Badge } from '@/components/ui';
import { useGlobalFilter } from '@/lib/filters';
import { DeadlineText, StatusBadge } from '@/lib/hooks';
import { LEVEL_TONE, fmtDate, qs } from '@/lib/utils';
import { RISK_LABEL } from '@taxflow/shared';


function TaskList({ items, extra }: { items: any[]; extra?: (t: any) => React.ReactNode }) {
  if (!items.length) return <Empty title="Không có mục nào" />;
  return <ul className="divide-y">{items.slice(0, 8).map((t) => <li key={t.id}><Link href={`/tasks/${t.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 hover:bg-muted/60"><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{t.title}</p><p className="truncate text-xs text-muted-foreground">{t.company?.name} · {t.assignee?.fullName ?? 'Chưa giao'}{extra?.(t)}</p></div><DeadlineText deadline={t.deadline} daysLeft={t.daysLeft} overdue={t.daysLeft < 0} /></Link></li>)}</ul>;
}


/** Hướng dẫn thiết lập cho hệ thống mới: tự ẩn khi các bước đã xong. */
function GettingStarted({ companies }: { companies: number }) {
  const periods = useQuery({ queryKey: ['gs-periods'], queryFn: () => api<any[]>('/tax-periods') });
  const emps = useQuery({ queryKey: ['gs-emps'], queryFn: () => api<any>('/employees?pageSize=1') });
  const tasks = useQuery({ queryKey: ['gs-tasks'], queryFn: () => api<any>('/tasks?pageSize=1') });
  if (periods.isLoading || emps.isLoading || tasks.isLoading) return null;
  const steps = [
    { done: (periods.data?.length ?? 0) > 0, title: 'Tạo các kỳ kê khai', hint: 'Bấm nút bên phải → "Tạo kỳ cho cả năm". Mọi công việc đều gắn với một kỳ.', href: '/settings?tab=periods', cta: 'Mở Kỳ kê khai' },
    { done: (emps.data?.total ?? 0) > 1, title: 'Thêm nhân viên', hint: 'Tạo tài khoản cho kế toán viên, người kiểm tra… (mỗi người một vai trò).', href: '/employees', cta: 'Thêm nhân viên' },
    { done: companies > 0, title: 'Thêm doanh nghiệp', hint: 'Thêm từng doanh nghiệp, hoặc nhập hàng loạt từ file Excel.', href: '/companies', cta: 'Thêm doanh nghiệp' },
    { done: (tasks.data?.total ?? 0) > 0, title: 'Tạo công việc', hint: 'Tạo thủ công, hoặc dùng Template để tự sinh việc cho mọi doanh nghiệp mỗi kỳ.', href: '/templates', cta: 'Mở Template' },
  ];
  if (steps.every((x) => x.done)) return null;
  return <Card><CardHeader title="Bắt đầu nhanh" sub="Làm lần lượt 4 bước để hệ thống sẵn sàng. Khung này tự biến mất khi xong." />
    <ol className="divide-y">{steps.map((x, i) => <li key={i} className="flex flex-wrap items-center gap-3 px-4 py-3"><span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${x.done ? 'bg-success/15 text-success' : 'bg-muted text-muted-foreground'}`}>{x.done ? '✓' : i + 1}</span>
      <div className="min-w-0 flex-1"><p className={`text-sm font-medium ${x.done ? 'text-muted-foreground line-through' : ''}`}>{x.title}</p>{!x.done && <p className="text-xs text-muted-foreground">{x.hint}</p>}</div>
      {!x.done && <Link href={x.href} className="rounded-md border px-3 py-1.5 text-sm font-medium hover:bg-muted">{x.cta}</Link>}</li>)}</ol></Card>;
}

export default function Dashboard() {
  const { me, can } = useAuth(); const router = useRouter(); const g = useGlobalFilter();
  const sum = useQuery({ queryKey: ['dash-summary', g.periodId, g.companyId], queryFn: () => api<any>(`/dashboard/summary${qs({ periodId: g.periodId, companyId: g.companyId })}`), placeholderData: (p) => p });
  const trend = useQuery({ queryKey: ['dash-trend'], queryFn: () => api<any>('/dashboard/trend?weeks=12') });
  const home = useQuery({ queryKey: ['dash-home'], queryFn: () => api<any>('/dashboard/smart-home') });
  const risk = useQuery({ queryKey: ['dash-risk'], queryFn: () => api<any>('/dashboard/risk?minLevel=MEDIUM&limit=50'), enabled: can('dashboard:view') });
  if (sum.isLoading || home.isLoading) return <Spinner />;
  if (sum.error) return <ErrorBox error={sum.error} retry={() => sum.refetch()} />;
  const s = sum.data; const h = home.data;
  const items = ((risk.data ?? []) as any[]).filter((r) => r.level !== 'LOW');
  return <div className="space-y-5">
    <PageHeader title={`Xin chào, ${me?.fullName ?? ''}`} sub={`Hôm nay ${fmtDate(s.today)} · ${s.companies} doanh nghiệp trong phạm vi của bạn`} />
    {(g.periodId || g.companyId) && <div role="status" className="flex flex-wrap items-center gap-3 rounded-md border bg-muted/50 px-4 py-2 text-sm"><span>Các số liệu bên dưới đang lọc theo: <b>{[g.companyName, g.periodLabel].filter(Boolean).join(' · ') || 'bộ lọc đã chọn'}</b>. Các danh sách "hôm nay / sắp tới / rủi ro" luôn hiển thị toàn bộ phạm vi của bạn.</span><Button variant="ghost" onClick={() => g.clear()}>Bỏ lọc</Button></div>}
    {can('company:create') && <GettingStarted companies={s.companies} />}
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
      <Stat label="Việc đang mở" value={s.open} onClick={() => router.push('/tasks?status=OPEN')} />
      <Stat label="Quá hạn" value={s.overdue} tone={s.overdue ? 'danger' : undefined} onClick={() => router.push('/tasks?deadline=overdue')} />
      <Stat label="Đến hạn hôm nay" value={s.dueToday} tone={s.dueToday ? 'warn' : undefined} onClick={() => router.push('/tasks?deadline=today')} />
      <Stat label="Hạn trong 7 ngày" value={s.due7} onClick={() => router.push('/tasks?deadline=7d')} />
      <Stat label="Chờ kiểm tra / duyệt" value={s.waitingReview + s.waitingApproval} onClick={() => router.push('/approvals')} />
      <Stat label="Thiếu hồ sơ" value={s.missingDocs} tone={s.missingDocs ? 'warn' : undefined} onClick={() => router.push('/tasks?missingDocs=true')} />
      <Stat label="Hoàn thành tháng này" value={s.completedThisMonth} tone="success" />
      <Stat label="Cần sửa lại" value={s.needsRevision} onClick={() => router.push('/tasks?status=NEEDS_REVISION')} />
      <Stat label="Chưa giao người" value={s.unassigned} tone={s.unassigned ? 'warn' : undefined} onClick={() => router.push('/tasks?unassigned=true')} />
      <Stat label="Tài liệu cần xác nhận" value={s.documentsNeedConfirmation} onClick={() => router.push('/documents?status=NEEDS_CONFIRMATION')} />
    </div>
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card><CardHeader title={h.q1_today.question} /><TaskList items={h.q1_today.items} /></Card>
      <Card><CardHeader title={h.q2_soon.question} /><TaskList items={h.q2_soon.items} /></Card>
      <Card><CardHeader title={h.q3_risk.question} />{!h.q3_risk.items.length ? <Empty title="Chưa có doanh nghiệp rủi ro" /> : <ul className="divide-y">{h.q3_risk.items.slice(0, 8).map((c: any) => <li key={c.companyId}><Link href={`/companies/${c.companyId}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-muted/60"><div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{c.name}</p><p className="truncate text-xs text-muted-foreground">{(c.reasons ?? []).join(' · ')}</p></div><Badge className={LEVEL_TONE[c.level]}>{(RISK_LABEL as any)[c.level]}</Badge></Link></li>)}</ul>}</Card>
      <Card><CardHeader title={h.q4_missing.question} /><TaskList items={h.q4_missing.items} extra={(t) => ` · Thiếu: ${t.missing?.join(', ')}`} /></Card>
      {h.q5_load && h.q5_load.items.length > 0 && <Card className="lg:col-span-2"><CardHeader title={h.q5_load.question} /><ul className="divide-y">{h.q5_load.items.slice(0, 8).map((w: any) => <li key={w.userId ?? w.id} className="flex items-center gap-3 px-4 py-2.5 text-sm"><span className="flex-1 truncate">{w.fullName}</span><span className="text-muted-foreground">{w.open ?? w.openTasks} việc đang mở</span></li>)}</ul></Card>}
    </div>
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Card><CardHeader title="Việc theo trạng thái" /><HBarChart data={s.byStatus} label="Việc theo trạng thái" /></Card>
      <Card><CardHeader title="Việc đang mở theo nhóm thuế" /><DonutChart data={s.byGroup} label="Việc đang mở theo nhóm thuế" /></Card>
      <Card className="lg:col-span-2"><CardHeader title="Xu hướng 12 tuần: giao mới và hoàn thành" />{trend.isLoading ? <Spinner /> : trend.error ? <ErrorBox error={trend.error} retry={() => trend.refetch()} /> : <TrendChart data={trend.data?.weeks ?? []} label="Việc tạo mới và hoàn thành theo tuần" series={[{ key: 'created', name: 'Tạo mới' }, { key: 'completed', name: 'Hoàn thành' }]} />}</Card>
    </div>
    {items.length > 0 && <Card><CardHeader title="Sức khỏe khách hàng (rủi ro cao nhất)" actions={<Link href="/companies" className="text-xs text-primary">Xem tất cả</Link>} /><ul className="divide-y">{items.slice(0, 8).map((c: any) => <li key={c.companyId}><Link href={`/companies/${c.companyId}`} className="flex items-center gap-3 px-4 py-2.5 text-sm hover:bg-muted/60"><span className="flex-1 truncate">{c.name}</span><span className="text-xs text-muted-foreground">Điểm sức khỏe {c.health}</span><Badge className={LEVEL_TONE[c.level]}>{(RISK_LABEL as any)[c.level]}</Badge></Link></li>)}</ul></Card>}
  </div>;
}
