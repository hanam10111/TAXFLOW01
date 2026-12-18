# TaxFlow V4 – Báo cáo bổ sung: hoàn thiện các phần còn thiếu của Đợt 1–3

Ngày: 15/12/2026. Mục tiêu: xử lý hết các mục "chưa làm / còn giới hạn" ghi trong báo cáo Đợt 1, 2, 3 trước khi sang Đợt 4.

## 1. Đã bổ sung (so với báo cáo cũ)

### Từ Đợt 1 (Audit & hiệu năng)
| Giới hạn cũ | Đã làm |
|---|---|
| Báo cáo "Theo doanh nghiệp" trả toàn bộ danh sách (233 KB / 1000 DN) | API nhận `page/pageSize` (≤200); trang báo cáo có phân trang. Mỗi trang ≈12 KB. Xuất Excel/CSV vẫn đủ toàn bộ. Không truyền tham số thì trả như cũ (không phá tương thích). |
| Lịch thuế nặng (2,9 MB) | `/calendar?detail=lite` (mặc định) chỉ trả trường cần để vẽ lịch: ≈1,4 MB không nén. Cờ `truncated` nay đúng. |
| Chưa nén dữ liệu API | Bật gzip (`compression`) ở API. |
| Thiếu màn hình theo dõi vận hành | Cài đặt có thêm 3 tab: **Email** (trạng thái SMTP không lộ mật khẩu, hàng đợi, email lỗi, nút gửi thử), **Lưu trữ** (loại kho, số tài liệu, dung lượng, theo tháng), **Nhật ký** (tổng, 24h/7 ngày, hành động/người nhiều nhất, đăng nhập sai). |

### Từ Đợt 2 (UI/UX)
- **Biểu đồ dùng chung** (`components/charts.tsx`): cột ngang/dọc, donut, xu hướng; mỗi biểu đồ có bảng số liệu ẩn cho trình đọc màn hình. Tổng quan + Báo cáo dùng chung.
- **Xu hướng 12 tuần** (việc giao mới / hoàn thành) trên Tổng quan, API `GET /dashboard/trend`.
- **Kiểm tra trợ năng tự động (axe-core, WCAG 2.1 A/AA)**: lần đầu phát hiện 45 lỗi (chủ yếu tương phản màu, 1 hình thiếu mô tả, 1 nhãn không khớp). Đã sửa; **kết quả cuối: 0 lỗi trên 27 màn hình, cả sáng và tối.** Công cụ để lại ở `apps/web/e2e/truy-cap.js`.
- **Quét nút "chết"** (`apps/web/e2e/nut-chet.js`): bấm 136 nút, 28 nút bị cờ "không phản hồi" – đã xem từng nút, đều là trường hợp đúng (tab đang chọn sẵn, hộp thoại In/PDF, nút chọn tệp, nút minh hoạ trong trang Design System). Không có nút hỏng.

### Từ Đợt 1/2 (Công việc)
- **Bộ lọc nâng cao AND/OR lồng nhau** (tối đa 3 cấp, 25 điều kiện): trường cho phép được liệt kê cứng, kiểm tra ở cả giao diện lẫn máy chủ, `@me` = người đang đăng nhập. Bộ lọc chỉ *thu hẹp* thêm trên phạm vi quyền của người dùng – không thể mở rộng.
- **Bộ lọc đã lưu**: ghim, đặt mặc định, **chia sẻ cho cả tổ chức** (người khác chỉ xem/dùng, chỉ chủ sở hữu sửa/xoá).
- Thanh thao tác hàng loạt (`BulkBar`) đã nối vào danh sách Công việc và Doanh nghiệp.

### Từ Đợt 3 (CSDL)
- **Lịch làm việc cho hạn nộp**: cài đặt "dời hạn sang ngày làm việc kế tiếp" (mặc định TẮT), danh sách ngày nghỉ do người dùng nhập (**không điền sẵn ngày lễ nào**, vì không tự bịa căn cứ pháp lý), ngày nghỉ cuối tuần cấu hình được. Nếu hạn bị dời, giao diện ghi "(dời từ …)".
- **Phạm vi dữ liệu "Theo phòng ban"** cho vai trò (xem doanh nghiệp của đồng nghiệp cùng phòng và phòng con).
- **Xác nhận hai người** cho quy tắc nghĩa vụ thuế (cài đặt, mặc định TẮT): người tạo không được tự xác nhận.
- Sao lưu có thêm bảng phòng ban.

## 2. Thay đổi cơ sở dữ liệu (đều chỉ-thêm, an toàn)
- `20261215140000_data_scope_department`: thêm giá trị `DEPARTMENT` cho enum `DataScope`.
- `20261215150000_saved_view_shared`: thêm cột `isShared` + chỉ mục cho bộ lọc đã lưu.
- Thử trên dữ liệu lớn: DB tạm ở trạng thái trước Đợt 3 có 6.000 nhân viên/50 tổ chức với tên phòng ban "bẩn": chạy 2 migration mất 1,13 s; checksum bảng users không đổi; 130 phòng ban đúng bằng số tên chuẩn hoá khác nhau; 5.200 người được gán, 0 bản ghi bị sót. DB tạm đã xoá.

## 3. Kiểm thử đã chạy thật (15/12/2026)
- Jest API (chạy tuần tự, DB test riêng): **18 bộ qua, 1 bộ bỏ qua (đo hiệu năng, chạy riêng bằng `PERF=1`); 147 test qua, 21 bỏ qua, 0 lỗi.** Test mới: `system-info` (kèm xu hướng), `bu-dot3` (16), `task-filter` (27). Kiểm tra đột biến: đổi OR→AND làm 4 test hỏng; bỏ `@me` làm 1 test hỏng → test thật sự bắt được lỗi.
- `tsc` API và Web: sạch. `next build` (web): thành công.
- Duyệt giao diện bằng Chromium thật (`e2e/giao-dien.js`): máy tính 1366 px và điện thoại 390 px đều **SẠCH** (0 lỗi JS/HTTP, 0 tràn ngang, 0 nút thiếu nhãn).
- Luồng thật trên trình duyệt: dựng bộ lọc lồng nhau → áp dụng → lưu & chia sẻ → có chip bộ lọc; thử email báo trung thực "máy chủ chưa cấu hình SMTP"; không có lỗi JS/HTTP.

## 4. Giới hạn còn lại (nói thẳng)
- **Firefox và Safari (WebKit) CHƯA kiểm tra**: môi trường chỉ có Chromium, không tải được trình duyệt khác. Cần thử tay.
- **Trợ năng**: axe chỉ phát hiện khoảng một phần lỗi. Chưa thử bằng bàn phím/trình đọc màn hình thật.
- Lịch thuế vẫn tối đa 5.000 việc/lần tải (≈1,4 MB chưa nén; gzip giảm nhiều).
- Trình quét nút "chết" có thể lệch chỉ số nên có kết quả dương/âm giả; đã kiểm tay từng cờ.
- Ô nhập ngày nghỉ là danh sách ngăn cách bằng dấu phẩy (chưa có lịch chọn).
- "Tự tạo việc từ nghĩa vụ thuế" cố ý để sang Đợt 7 (Kỳ thuế & nghĩa vụ).
- `users.departmentId` không nằm trong sao lưu (vì bảng người dùng không sao lưu).
- Xác nhận hai người dựa vào *người tạo*, chưa theo dõi *người sửa cuối*.
- Phạm vi "Theo phòng ban" dùng cache quyền 5 giây: đổi phòng ban có hiệu lực sau tối đa 5 giây.
- Cần cấu hình để chạy thật: SMTP (`SMTP_HOST/PORT/USER/PASS/FROM`) để gửi email; khai báo ngày nghỉ riêng của tổ chức.
- Quy mô triệu bản ghi: **chưa đo**; số đo hiện có là 1.000 DN / 36.000 việc.
