'use client';
import { useState } from 'react';
import { toast } from 'sonner';
import { Trash2, Pencil, Copy } from 'lucide-react';
import { Avatar, Badge, BulkBar, Breadcrumbs, Button, Card, CardHeader, Confirm, Drawer, Empty, ErrorBox, Field, Input, Kbd, Menu, Modal, PageHeader, Progress, Segmented, Select, Skeleton, Stat, Tabs, TableWrap, Tag, Td, Textarea, Th } from '@/components/ui';

const TOKENS: [string, string][] = [['background', 'Nền trang'], ['card', 'Nền thẻ/bảng'], ['foreground', 'Chữ chính'], ['muted', 'Nền phụ'], ['muted-foreground', 'Chữ phụ'], ['border', 'Viền'], ['primary', 'Màu chính'], ['danger', 'Lỗi / nguy hiểm'], ['warn', 'Cảnh báo'], ['success', 'Thành công']];

const Section = ({ id, title, children }: { id: string; title: string; children: React.ReactNode }) => <section id={id} aria-labelledby={`${id}-h`} className="space-y-3"><h2 id={`${id}-h`} className="text-base font-semibold">{title}</h2>{children}</section>;

export default function DesignSystemPage() {
  const [modal, setModal] = useState(false); const [drawer, setDrawer] = useState(false); const [confirm, setConfirm] = useState(false);
  const [tab, setTab] = useState('a'); const [seg, setSeg] = useState<'list' | 'board'>('list'); const [sel, setSel] = useState(2);
  return <div className="space-y-8">
    <PageHeader title="Design System" sub="Bộ thành phần dùng chung của TaxFlow – mọi màn hình dùng các khối này để giao diện nhất quán, hỗ trợ sáng/tối, bàn phím và trình đọc màn hình." />

    <Section id="tokens" title="Màu & token (đổi ở app/globals.css, tự áp dụng cả chế độ tối)">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">{TOKENS.map(([k, d]) => <div key={k} className="overflow-hidden rounded-lg border"><div className="h-12 border-b" style={{ background: `hsl(var(--${k}))` }} /><div className="p-2"><p className="font-mono text-xs">--{k}</p><p className="text-xs text-muted-foreground">{d}</p></div></div>)}</div>
      <p className="text-sm text-muted-foreground">Cỡ chữ: tiêu đề trang <span className="font-semibold text-foreground">text-xl</span> · nội dung <span className="text-foreground">text-sm</span> · chú thích <span className="text-xs">text-xs</span>. Bo góc: <code>rounded-md</code> (ô nhập, nút), <code>rounded-lg</code> (thẻ). Khoảng cách theo bội số 4px.</p>
    </Section>

    <Section id="buttons" title="Nút">
      <div className="flex flex-wrap items-center gap-2"><Button>Chính</Button><Button variant="secondary">Phụ</Button><Button variant="ghost">Nhẹ</Button><Button variant="danger">Nguy hiểm</Button><Button loading>Đang lưu</Button><Button disabled>Vô hiệu</Button><Button size="sm">Nhỏ</Button><Button size="icon" variant="secondary" aria-label="Sao chép"><Copy className="h-4 w-4" /></Button></div>
      <p className="text-xs text-muted-foreground">Quy tắc: mỗi màn hình chỉ 1 nút “Chính”; hành động xóa/không hoàn tác dùng “Nguy hiểm” và luôn hỏi xác nhận.</p>
    </Section>

    <Section id="badges" title="Huy hiệu / trạng thái">
      <div className="flex flex-wrap gap-2"><Tag tone="neutral">Chưa bắt đầu</Tag><Tag tone="info">Đang làm</Tag><Tag tone="success">Hoàn thành</Tag><Tag tone="warn">Chờ hồ sơ</Tag><Tag tone="danger">Quá hạn</Tag><Badge className="bg-primary/10 text-primary">Tùy chỉnh</Badge></div>
      <p className="text-xs text-muted-foreground">Không chỉ dùng màu để truyền đạt ý nghĩa: luôn kèm chữ.</p>
    </Section>

    <Section id="forms" title="Biểu mẫu">
      <Card className="grid gap-3 p-4 sm:grid-cols-3">
        <Field label="Tên doanh nghiệp" required hint="Theo giấy đăng ký kinh doanh">{(id) => <Input id={id} placeholder="Công ty TNHH…" />}</Field>
        <Field label="Trạng thái">{(id) => <Select id={id}><option>Đang hoạt động</option><option>Tạm ngừng</option></Select>}</Field>
        <Field label="Mã số thuế" error="MST phải gồm 10 hoặc 13 chữ số">{(id) => <Input id={id} defaultValue="123" aria-invalid />}</Field>
        <div className="sm:col-span-3"><Field label="Ghi chú">{(id) => <Textarea id={id} />}</Field></div>
      </Card>
    </Section>

    <Section id="feedback" title="Phản hồi & lớp phủ">
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={() => toast.success('Đã lưu thay đổi')}>Toast thành công</Button>
        <Button variant="secondary" onClick={() => toast.error('Không lưu được: mất kết nối')}>Toast lỗi</Button>
        <Button variant="secondary" onClick={() => setModal(true)}>Hộp thoại</Button>
        <Button variant="secondary" onClick={() => setDrawer(true)}>Ngăn kéo</Button>
        <Button variant="danger" onClick={() => setConfirm(true)}>Xác nhận xóa</Button>
      </div>
      <Modal open={modal} onClose={() => setModal(false)} title="Ví dụ hộp thoại" footer={<><Button variant="secondary" onClick={() => setModal(false)}>Hủy</Button><Button onClick={() => setModal(false)}>Lưu</Button></>}><Field label="Tên">{(id) => <Input id={id} />}</Field></Modal>
      <Drawer open={drawer} onClose={() => setDrawer(false)} title="Xem nhanh doanh nghiệp"><p className="text-sm text-muted-foreground">Ngăn kéo cho xem nhanh chi tiết mà không rời danh sách. Esc hoặc nhấp nền để đóng.</p></Drawer>
      <Confirm open={confirm} danger title="Xóa doanh nghiệp?" message="Doanh nghiệp sẽ được chuyển vào thùng rác và có thể khôi phục." confirmLabel="Chuyển vào thùng rác" onConfirm={() => { setConfirm(false); toast.success('Đã chuyển vào thùng rác (ví dụ)'); }} onClose={() => setConfirm(false)} />
      <ErrorBox error={new Error('Ví dụ thông báo lỗi có thể thử lại')} retry={() => toast('Thử lại')} />
    </Section>

    <Section id="nav" title="Điều hướng & chọn lựa">
      <Breadcrumbs items={[{ label: 'Doanh nghiệp', href: '/companies' }, { label: 'Công ty TNHH Alpha' }]} />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'a', label: 'Tổng quan' }, { key: 'b', label: 'Công việc', count: 12 }, { key: 'c', label: 'Tài liệu' }]} />
      <div className="flex flex-wrap items-center gap-3"><Segmented label="Chế độ xem" value={seg} onChange={setSeg} options={[{ key: 'list', label: 'Danh sách' }, { key: 'board', label: 'Bảng Kanban' }]} /><Menu items={[{ label: 'Sửa', icon: <Pencil className="h-4 w-4" />, onClick: () => toast('Sửa') }, { label: 'Xóa', icon: <Trash2 className="h-4 w-4" />, danger: true, onClick: () => toast('Xóa') }]} /><span className="text-xs text-muted-foreground">Mở bảng lệnh nhanh: <Kbd>Ctrl</Kbd> + <Kbd>K</Kbd></span></div>
    </Section>

    <Section id="data" title="Dữ liệu">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4"><Stat label="Việc đang mở" value={15} /><Stat label="Quá hạn" value={3} tone="danger" /><Stat label="Chờ duyệt" value={4} tone="warn" /><Stat label="Hoàn thành" value={42} tone="success" /></div>
      <Card><TableWrap><thead><tr><Th>Doanh nghiệp</Th><Th>Phụ trách</Th><Th>Tiến độ</Th><Th>Rủi ro</Th></tr></thead><tbody>{[['Công ty Alpha', 'Nguyễn Văn An', 80, 'success', 'Thấp'], ['Công ty Bình Minh', 'Phạm Thị Bình', 45, 'warn', 'Trung bình'], ['Công ty Cát Tiên', 'Hoàng Minh Châu', 15, 'danger', 'Cao']].map(([n, o, p, t, l]) => <tr key={n as string}><Td className="font-medium">{n}</Td><Td><span className="flex items-center gap-2"><Avatar name={o as string} size="sm" />{o}</span></Td><Td className="w-40"><Progress value={p as number} tone={t as any} label={`Tiến độ ${n}`} /></Td><Td><Tag tone={t as any}>{l}</Tag></Td></tr>)}</tbody></TableWrap></Card>
      <Card><CardHeader title="Trạng thái rỗng / đang tải" /><div className="grid gap-4 p-4 sm:grid-cols-2"><Empty title="Chưa có dữ liệu" hint="Nêu rõ bước tiếp theo cho người dùng." /><div className="space-y-2"><Skeleton className="h-9" /><Skeleton className="h-9 w-4/5" /><Skeleton className="h-9 w-3/5" /></div></div></Card>
      <div><Button variant="secondary" size="sm" onClick={() => setSel(sel ? 0 : 2)}>Bật/tắt thanh thao tác hàng loạt</Button><BulkBar count={sel} onClear={() => setSel(0)}><Button size="sm" variant="secondary">Giao người</Button><Button size="sm" variant="danger">Xóa</Button></BulkBar></div>
    </Section>

    <Section id="a11y" title="Quy tắc trải nghiệm & truy cập">
      <ul className="list-inside list-disc space-y-1 text-sm text-muted-foreground"><li>Mọi nút chỉ có biểu tượng phải có <code>aria-label</code>; thanh điều hướng có “Bỏ qua tới nội dung”.</li><li>Hộp thoại/ngăn kéo: Esc để đóng, trả tiêu điểm về nút đã mở.</li><li>Danh sách dài: phân trang phía máy chủ, không tải toàn bộ dữ liệu về trình duyệt.</li><li>Tôn trọng “giảm chuyển động” của hệ điều hành; hỗ trợ in/PDF bằng bảng màu sáng.</li><li>Mật độ bảng gọn/thoải mái và thu gọn thanh bên lưu theo từng trình duyệt.</li></ul>
    </Section>
  </div>;
}
