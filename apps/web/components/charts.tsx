'use client';
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { cn } from '@/lib/utils';

/** Bảng màu phân biệt được với người mù màu (xanh dương, cam, xanh ngọc, tím, vàng đậm, đỏ gạch, xám). Màu KHÔNG là cách duy nhất truyền thông tin: luôn kèm nhãn/giá trị. */
export const CHART_COLORS = ['#2563eb', '#ea580c', '#0d9488', '#7c3aed', '#ca8a04', '#be123c', '#64748b'];

type Row = Record<string, any>;
const nf = new Intl.NumberFormat('vi-VN');

/** Khung chung: có mô tả cho trình đọc màn hình + bảng dữ liệu ẩn + trạng thái rỗng. */
function Frame({ label, rows, cols, height, children }: { label: string; rows: Row[]; cols: { key: string; title: string }[]; height: number; children: React.ReactNode }) {
  if (!rows.length) return <p className="flex items-center justify-center text-sm text-muted-foreground" style={{ height }}>Chưa có dữ liệu để vẽ biểu đồ.</p>;
  return <figure className="m-0 p-2" style={{ height }}>
    <div role="img" aria-label={`${label}. ${rows.slice(0, 12).map((r) => cols.map((c) => `${c.title} ${r[c.key]}`).join(', ')).join('; ')}`} className="h-full w-full"><div aria-hidden="true" className="h-full w-full">{children}</div></div>
    <table className="sr-only"><caption>{label}</caption><thead><tr>{cols.map((c) => <th key={c.key}>{c.title}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{cols.map((c) => <td key={c.key}>{String(r[c.key])}</td>)}</tr>)}</tbody></table>
  </figure>;
}

/** Cột ngang: xếp hạng / phân bố theo nhóm. */
export function HBarChart({ data, nameKey = 'label', valueKey = 'count', valueLabel = 'Số việc', label, height = 256, color = CHART_COLORS[0] }: { data: Row[]; nameKey?: string; valueKey?: string; valueLabel?: string; label: string; height?: number; color?: string }) {
  return <Frame label={label} rows={data} cols={[{ key: nameKey, title: 'Nhóm' }, { key: valueKey, title: valueLabel }]} height={height}>
    <ResponsiveContainer><BarChart accessibilityLayer={false} data={data} layout="vertical" margin={{ left: 16, right: 24 }}><CartesianGrid strokeDasharray="3 3" horizontal={false} /><XAxis type="number" allowDecimals={false} /><YAxis type="category" dataKey={nameKey} width={120} tick={{ fontSize: 12 }} /><Tooltip formatter={(v: any) => nf.format(v)} /><Bar dataKey={valueKey} name={valueLabel} fill={color} radius={[0, 4, 4, 0]} label={{ position: 'right', fontSize: 11 }} /></BarChart></ResponsiveContainer>
  </Frame>;
}

/** Cột đứng: so sánh theo nhóm ngắn (cột dọc). */
export function VBarChart({ data, nameKey = 'label', valueKey = 'count', valueLabel = 'Số việc', label, height = 256, color = CHART_COLORS[0] }: { data: Row[]; nameKey?: string; valueKey?: string; valueLabel?: string; label: string; height?: number; color?: string }) {
  return <Frame label={label} rows={data} cols={[{ key: nameKey, title: 'Nhóm' }, { key: valueKey, title: valueLabel }]} height={height}>
    <ResponsiveContainer><BarChart accessibilityLayer={false} data={data}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey={nameKey} tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} /><Tooltip formatter={(v: any) => nf.format(v)} /><Bar dataKey={valueKey} name={valueLabel} fill={color} radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer>
  </Frame>;
}

/** Vành khuyên + chú giải bằng chữ có số liệu (không dựa vào màu). */
export function DonutChart({ data, nameKey = 'label', valueKey = 'count', label, height = 256 }: { data: Row[]; nameKey?: string; valueKey?: string; label: string; height?: number }) {
  const total = data.reduce((s, r) => s + (Number(r[valueKey]) || 0), 0);
  return <Frame label={label} rows={data} cols={[{ key: nameKey, title: 'Nhóm' }, { key: valueKey, title: 'Số lượng' }]} height={height}>
    <div className="flex h-full items-center gap-3">
      <div className="relative h-full min-w-0 flex-1"><ResponsiveContainer><PieChart accessibilityLayer={false}><Pie rootTabIndex={-1} data={data} dataKey={valueKey} nameKey={nameKey} innerRadius="55%" outerRadius="85%" paddingAngle={data.length > 1 ? 2 : 0} stroke="none">{data.map((_, i) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}</Pie><Tooltip formatter={(v: any) => nf.format(v)} /></PieChart></ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center"><span className="text-xl font-semibold">{nf.format(total)}</span><span className="text-[11px] text-muted-foreground">tổng</span></div></div>
      <ul className="max-h-full w-44 shrink-0 space-y-1 overflow-y-auto text-xs">{data.map((r, i) => <li key={i} className="flex items-center gap-1.5"><span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: CHART_COLORS[i % CHART_COLORS.length] }} /><span className="min-w-0 flex-1 truncate" title={r[nameKey]}>{r[nameKey]}</span><span className="tabular-nums text-muted-foreground">{nf.format(r[valueKey])} · {total ? Math.round((r[valueKey] / total) * 100) : 0}%</span></li>)}</ul>
    </div>
  </Frame>;
}

/** Đường xu hướng theo thời gian, nhiều chuỗi (có chú giải). */
export function TrendChart({ data, xKey = 'label', series, label, height = 256 }: { data: Row[]; xKey?: string; series: { key: string; name: string; color?: string }[]; label: string; height?: number }) {
  return <Frame label={label} rows={data} cols={[{ key: xKey, title: 'Tuần' }, ...series.map((s) => ({ key: s.key, title: s.name }))]} height={height}>
    <ResponsiveContainer><LineChart accessibilityLayer={false} data={data} margin={{ left: 0, right: 12, top: 8 }}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey={xKey} tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} /><Tooltip formatter={(v: any) => nf.format(v)} /><Legend />
      {series.map((s, i) => <Line key={s.key} type="monotone" dataKey={s.key} name={s.name} stroke={s.color ?? CHART_COLORS[i % CHART_COLORS.length]} strokeWidth={2} dot={{ r: 3 }} strokeDasharray={i ? '5 3' : undefined} />)}</LineChart></ResponsiveContainer>
  </Frame>;
}

export const ChartLegendNote = ({ className }: { className?: string }) => <p className={cn('px-4 pb-3 text-[11px] text-muted-foreground', className)}>Số liệu theo phạm vi dữ liệu của bạn.</p>;
