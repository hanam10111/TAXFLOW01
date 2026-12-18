'use client';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { api } from '@/lib/api';
import { Button, ErrorBox, Field, Input, PageHeader, Select, Spinner, Tabs } from '@/components/ui';
import { ToolDef, ToolRunner } from '@/components/tool-runner';

const PDF = ['.pdf', '.zip', '.rar', '.7z'];
const DEFS: Record<string, ToolDef> = {
  tokhai: { key: 'tokhai', mode: 'tokhai', title: 'Tờ khai hải quan → Excel theo dõi hồ sơ', accept: ['.xlsx', '.xlsm', '.zip', '.rar', '.7z'], acceptLabel: 'Excel (.xlsx) tờ khai HQ7X/HQ7N, hoặc file nén',
    intro: 'Đọc tờ khai xuất khẩu (HQ7X) và nhập khẩu (HQ7N), tự nhận diện loại, gom thành một bảng theo dõi.',
    steps: ['Chọn thư mục hoặc các file tờ khai Excel.', 'Bấm "Xử lý và tạo file Excel".', 'Tải file có 3 sheet: Theo dõi hồ sơ, Tổng hợp, Kiểm tra.'],
    note: 'Tờ khai trùng số được tự loại. Cột "Hóa đơn GTGT" và "Thanh toán" để trống cho bạn bổ sung. Xem sheet KIỂM TRA để biết file lỗi/thiếu dữ liệu.' },
  fct: { key: 'fct', mode: 'fct', title: 'Hóa đơn nhà cung cấp nước ngoài → bảng kê thuế nhà thầu', accept: PDF, acceptLabel: 'PDF hóa đơn (kể cả bản scan), hoặc file nén',
    intro: 'Đọc hóa đơn PDF của mọi nhà cung cấp nước ngoài (TikTok, Google, Agoda, Microsoft, Meta…), trích số hóa đơn, ngày, tiền tệ, giá trị và tính thuế nhà thầu tham khảo.',
    steps: ['Chọn các file PDF hóa đơn.', '(Tuỳ chọn) chọn bảng tỷ giá đã tạo ở tab Tỷ giá ngân hàng.', 'Bấm xử lý, tải Excel, rà soát sheet "Cần rà soát".'],
    note: 'GTGT/TNDN nhà thầu tính theo sheet "Tham số thuế" (mặc định 5%/5%) CHỈ ĐỂ THAM KHẢO — kế toán phải xác nhận theo quy định hiện hành. Bản scan cần OCR nên chậm hơn và có thể kém chính xác.' },
  tygia: { key: 'tygia', mode: 'tygia', title: 'Tỷ giá ngân hàng → bảng tổng hợp & tra cứu theo ngày', accept: ['.pdf', '.xlsx', '.xlsm', '.csv', '.txt', '.zip', '.rar', '.7z'], acceptLabel: 'PDF (chữ hoặc scan), Excel, CSV, TXT, file nén',
    intro: 'Đọc bảng tỷ giá của bất kỳ ngân hàng nào, mỗi ngân hàng một sheet, kèm sheet "Tra cứu tỷ giá" theo ngày.',
    steps: ['Đặt tên file có ngày và tên ngân hàng, ví dụ 2026-01-15_Vietcombank.pdf (hoặc đặt trong thư mục tên ngân hàng).', 'Chọn thư mục/các file rồi bấm xử lý.', 'Dòng có giá Bán < Mua được tô vàng — hãy đối chiếu file gốc.'] },
  vat: { key: 'vat', mode: 'vat', title: 'Hóa đơn GTGT trong nước → bảng kê mua vào / bán ra', accept: PDF, acceptLabel: 'PDF hóa đơn điện tử, hoặc file nén',
    intro: 'Đọc hóa đơn GTGT điện tử PDF, tách mua vào / bán ra theo MST của doanh nghiệp và lập bảng kê.',
    steps: ['Chọn các file PDF hóa đơn.', 'Nhập MST doanh nghiệp (để trống nếu muốn hệ thống tự nhận).', 'Tải bảng kê Excel và rà soát các dòng được đánh dấu.'] },
  meta: { key: 'meta', mode: 'basic', title: 'Hóa đơn quảng cáo Meta → Excel', accept: PDF, acceptLabel: 'PDF hóa đơn Meta, hoặc file nén',
    intro: 'Đọc hóa đơn/biên nhận quảng cáo Meta (Facebook), xuất bảng cơ bản hoặc bảng phục vụ khai thuế.',
    steps: ['Chọn các file PDF hóa đơn Meta.', 'Chọn mẫu bảng cần xuất.', 'Bấm xử lý và tải file Excel.'] },
};
const TABS = [['tokhai', 'Tờ khai hải quan'], ['fct', 'Hóa đơn nước ngoài'], ['tygia', 'Tỷ giá ngân hàng'], ['vat', 'Bảng kê GTGT'], ['meta', 'Hóa đơn Meta'], ['taxai', 'TaxAI']];

function VatOptions(o: Record<string, string>, set: (k: string, v: string) => void) {
  return <>
    <Field label="MST doanh nghiệp (tuỳ chọn)" hint="10 hoặc 13 chữ số. Dùng để xác định hóa đơn nào là mua vào, bán ra.">{(i) => <Input id={i} inputMode="numeric" value={o.mst ?? ''} onChange={(e) => set('mst', e.target.value)} placeholder="0312345678" />}</Field>
    <Field label="Loại bảng kê">{(i) => <Select id={i} value={o.kind ?? 'auto'} onChange={(e) => set('kind', e.target.value)}><option value="auto">Tự nhận biết mua vào / bán ra</option><option value="mua">Chỉ mua vào</option><option value="ban">Chỉ bán ra</option></Select>}</Field>
  </>;
}
function MetaOptions(o: Record<string, string>, set: (k: string, v: string) => void) {
  return <Field label="Mẫu bảng xuất">{(i) => <Select id={i} value={o.mode ?? 'basic'} onChange={(e) => set('mode', e.target.value)}><option value="basic">Cơ bản (6 cột)</option><option value="tax">Khai thuế (24 cột)</option></Select>}</Field>;
}

function TaxAI() {
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading'); const [err, setErr] = useState<unknown>(null);
  useEffect(() => { api('/tools/taxai/open', { method: 'POST' }).then(() => setState('ready')).catch((e) => { setErr(e); setState('error'); }); }, []);
  if (state === 'loading') return <Spinner label="Đang mở TaxAI…" />;
  if (state === 'error') return <ErrorBox error={err} />;
  return <div>
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
      <span>Tra cứu văn bản pháp luật thuế – kế toán, công cụ tính, mẫu biểu. Phần "Hỏi đáp AI" chỉ giải thích khi quản trị viên đã cấu hình khóa Gemini; khi dùng, câu hỏi và các điều khoản liên quan được gửi tới Google.</span>
      <a href="/taxai" target="_blank" rel="noreferrer"><Button size="sm" variant="secondary"><ExternalLink className="h-4 w-4" />Mở toàn màn hình</Button></a>
    </div>
    <iframe title="TaxAI" src="/taxai" className="h-[calc(100vh-15rem)] min-h-[480px] w-full rounded-lg border bg-white" />
  </div>;
}

function ToolsInner() {
  const sp = useSearchParams(); const [tab, setTab] = useState(sp.get('tab') ?? 'tokhai');
  const cfg = useQuery({ queryKey: ['tools-config'], queryFn: () => api<any>('/tools/config') });
  if (cfg.isLoading) return <Spinner />;
  if (cfg.error) return <ErrorBox error={cfg.error} retry={() => cfg.refetch()} />;
  const tabs = TABS.filter(([k]) => k !== 'taxai' || cfg.data?.taxai).map(([key, label]) => ({ key, label }));
  const t = tabs.some((x) => x.key === tab) ? tab : 'tokhai';
  return <div>
    <PageHeader title="Công cụ" sub={`Tải hồ sơ lên, hệ thống xử lý và trả file Excel. Tối đa ${cfg.data.maxUploadMb} MB mỗi file, ${cfg.data.maxFiles} file mỗi lần. File nguồn bị xóa ngay sau khi xử lý; kết quả giữ ${cfg.data.retentionDays} ngày.`} />
    <Tabs value={t} onChange={setTab} tabs={tabs} />
    <div className="mt-4">
      {t === 'taxai' ? <TaxAI /> : <ToolRunner key={t} def={DEFS[t]} optionsUi={t === 'vat' ? VatOptions : t === 'meta' ? MetaOptions : undefined} />}
    </div>
  </div>;
}
export default function ToolsPage() { return <Suspense fallback={<Spinner />}><ToolsInner /></Suspense>; }
