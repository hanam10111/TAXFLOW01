# TaxFlow V4 – Đợt 2: UI/UX & Design System

## 1. Kết luận audit giao diện (trình duyệt thật)
Duyệt **20 màn hình** (tổng quan, doanh nghiệp, công việc, lịch, tài liệu, yêu cầu, nhân viên, template, workflow, automation, báo cáo, import, trợ lý AI, thông báo, nhật ký, sao lưu, thùng rác, cài đặt, công cụ + chi tiết doanh nghiệp / công việc) ở **máy tính 1366px và điện thoại 390px**, đăng nhập bằng dữ liệu mẫu:

| Kiểm tra | Kết quả trước khi sửa |
|---|---|
| Lỗi JS / lỗi HTTP khi duyệt | Không có |
| Tràn ngang (cuộn ngang cả trang) | Không có (cả máy tính và điện thoại) |
| Mỗi trang đúng 1 tiêu đề `h1` | Đạt |
| Nút/liên kết không có chữ & không nhãn | 1 (nút “+” thêm mục checklist ở chi tiết công việc) → **đã sửa** |
| Đích chạm nhỏ (< 28px) | Chủ yếu ô tick trong bảng → **đã tăng cỡ trên màn hình cảm ứng** |

Kết luận trung thực: nền giao diện **đã tốt** (token màu sáng/tối, Modal/Confirm/Tabs/Table/Pagination, toast, Ctrl+K, in/PDF, `prefers-reduced-motion`). Đợt này **bổ sung những gì còn thiếu so với V4**, không dựng lại.

## 2. Đã làm
**Thành phần mới trong `components/ui.tsx`:** `Skeleton`, `Avatar`, `Progress`, `Breadcrumbs`, `Segmented` (chọn chế độ xem), `Drawer` (ngăn kéo xem nhanh), `Menu` (⋯ thao tác, điều khiển bằng bàn phím ↑↓/Esc), `BulkBar` (thanh thao tác hàng loạt), `Kbd`, `Tag` (huy hiệu chuẩn hóa 5 sắc thái).

**Áp dụng ngay trên toàn hệ thống**
- Mọi màn hình đang tải nay hiện **khung xương** thay vì vòng quay (sửa 1 chỗ `Spinner`, ~45 vị trí; vẫn có nhãn cho trình đọc màn hình).
- **Thu gọn thanh điều hướng** (nút trên thanh đầu trang, nhớ theo trình duyệt).
- **Mật độ bảng gọn / thoải mái** (nút trên thanh đầu trang, nhớ theo trình duyệt).
- **“Bỏ qua điều hướng, tới nội dung”** cho người dùng bàn phím.
- **Đường dẫn phân cấp** ở chi tiết doanh nghiệp và chi tiết công việc.
- Ô tick lớn hơn trên cảm ứng; màu ô tick theo màu chính.
- Sửa lỗi nhỏ: ô “Chọn tất cả” hiện đã-tick khi danh sách rỗng (doanh nghiệp, công việc).
- Sửa nhãn nút “+” thêm mục checklist.
- **Trang `Design System`** (menu Hệ thống, quyền xem nhật ký): token màu, nút, huy hiệu, biểu mẫu, toast/hộp thoại/ngăn kéo/xác nhận, điều hướng, bảng, trạng thái rỗng/đang tải, quy tắc truy cập – là tài liệu sống để các đợt sau dùng đúng khối.
- Công cụ kiểm tra lặp lại được: `apps/web/e2e/giao-dien.js` (duyệt mọi màn, lỗi JS/HTTP, tràn ngang, nút thiếu nhãn; thoát mã 1 nếu lỗi).

## 3. Kiểm thử đã chạy
| Kiểm tra | Kết quả |
|---|---|
| `tsc --noEmit` web | PASS |
| `next build` (bản production) | PASS |
| `e2e/giao-dien.js` máy tính + điện thoại, 21 màn | **PASS** – không lỗi JS/HTTP, không tràn ngang, không nút thiếu nhãn |
| Thao tác thật trên trình duyệt: Esc đóng ngăn kéo, ↑/Esc trong menu, chọn Segmented, thu gọn thanh bên + mật độ giữ sau khi tải lại, skip-link nhận tiêu điểm, đường dẫn hiển thị | PASS |
| Chế độ tối trang Design System (chụp màn hình, kiểm bằng mắt) | Đạt |
| Test API | Không đổi mã API trong Đợt này (75/75 ở Đợt 1) – không chạy lại |
| Trình đọc màn hình thật, Safari/Firefox/thiết bị thật | **NOT TESTED** (chỉ Chromium) |

## 4. Chưa làm / giới hạn
- Thành phần mới (`Drawer`, `Menu`, `BulkBar`, `Segmented`, `Tag`) đã sẵn dùng nhưng **chưa thay thế** các bản tự viết trong từng trang (thanh chọn hàng loạt ở doanh nghiệp/công việc vẫn như cũ) – sẽ chuyển dần khi đụng tới từng module (Đợt 4, 6…).
- Dashboard chưa có biểu đồ/Command Center đầy đủ (Đợt 11); Design System chưa có thư viện biểu đồ chuẩn.
- Lọc nâng cao AND/OR, Kanban/Timeline mở rộng: Đợt 6.
- Ngoại lệ: chấm “N” góc dưới trái ảnh chụp là biểu tượng của máy chủ phát triển Next.js, không có trong bản chạy thật.

## 5. Đợt tiếp theo
Đợt 3 – Cơ sở dữ liệu: thêm thực thể Phòng ban và Nghĩa vụ thuế (migration thêm bảng, không đổi/xóa dữ liệu cũ, sao lưu trước, có test).
