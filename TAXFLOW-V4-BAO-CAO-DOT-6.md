# TaxFlow V4 – Báo cáo Đợt 6: Công việc (Bảng / Kanban / Timeline / Tải việc / Hàng loạt)

Ngày: 16/12/2026. Làm trên nền Đợt 5 (commit `50b82cc`).

## 1. Audit trước khi sửa (phát hiện thật, đã kiểm chứng bằng test)
| # | Phát hiện | Mức |
|---|---|---|
| 1 | **Gắn tag hàng loạt không kiểm tra tag thuộc tổ chức nào** → có thể tạo liên kết tag của tổ chức khác vào việc của mình (và đọc được tên tag đó qua danh sách việc). | Nghiêm trọng (cô lập dữ liệu) |
| 2 | Thao tác hàng loạt thiếu tham số (ví dụ "giao việc" không chọn người, "đổi ưu tiên" không chọn mức) vẫn trả "thành công" giả. Ngày `2026-02-30` cũng lọt qua. | Lỗi |
| 3 | **Xóa việc và gắn tag** của doanh nghiệp đang KHÓA vẫn làm được qua API (khóa chỉ là chặn ở giao diện) — cùng loại lỗi đã sửa ở Đợt 4. | Lỗi bảo mật nghiệp vụ |
| 4 | Hàng loạt tag/gỡ tag không kiểm tra quyền `task:update`. | Lỗi |
| 5 | Hàng loạt chỉ chọn theo ô tích của MỘT trang; không có "tất cả việc khớp bộ lọc" và không xem trước như Doanh nghiệp/Nhân viên. | Thiếu sót |
| 6 | Kanban cũ: không kéo-thả, chỉ lấy 200 việc đầu rồi chia cột nên **số đầu cột sai** khi nhiều việc; chế độ xem không nằm trên địa chỉ trang. | Lỗi / thiếu sót |
| 7 | Không có Timeline (thanh từ ngày giao đến deadline) và không có Tải việc theo người × tuần trong module Công việc. | Thiếu tính năng |

## 2. Đã làm
**API (`tasks`):**
- `GET /tasks/board`: tổng THẬT mỗi cột (đếm bằng `groupBy`, không phụ thuộc số thẻ hiển thị) + tối đa 100 thẻ/cột; tôn trọng phạm vi dữ liệu.
- `GET /tasks/gantt`: các việc có khoảng [ngày giao, deadline] giao với khoảng xem (tối đa 400 ngày; tối đa 600 thanh, có cờ `truncated` + tổng thật), kèm mức hạn (`overdue/urgent/soon/normal/done`).
- `GET /tasks/workload`: mỗi người đang mở bao nhiêu việc, quá hạn, deadline rơi vào từng tuần (từ thứ Hai, theo múi giờ tổ chức), sau đó; dòng "Chưa giao"; so với **năng lực đã cấu hình** (`capacity`), không tự đặt ngưỡng. Chỉ tính việc người xem được thấy; người chưa có việc chỉ hiện khi người xem có phạm vi ALL + quyền xem nhân viên.
- `POST /tasks/bulk` viết lại: chọn theo `ids` **hoặc** `allMatching + filter` (tối đa 2.000, luôn trong phạm vi dữ liệu); `dryRun` chạy đúng các kiểm tra của thao tác thật (quy trình trạng thái, khóa doanh nghiệp, deadline ≥ ngày giao) rồi dừng, không ghi gì; kiểm tra tham số trước khi chạm dữ liệu; tag phải thuộc tổ chức; quyền theo từng thao tác; ghi nhật ký `task.bulk_*`. Kết quả giữ nguyên `ok/failed`, thêm `failedCount/matched/dryRun`.
- Xóa việc và `PUT /tasks/:id/tags` chặn khi doanh nghiệp đang khóa.

**Giao diện (`/tasks`):**
- Bộ chuyển chế độ **Bảng | Kanban | Timeline | Tải việc | Lịch**, lưu trên địa chỉ (`?view=`), tải lại vẫn giữ.
- **Kanban kéo-thả thật** (gọi `POST /tasks/:id/status` có `version`: quy trình vẫn kiểm soát, lỗi hiện đúng lý do, xung đột phiên bản bị từ chối); đường thay thế cho bàn phím: ô "Chuyển…" trên thẻ; tổng đầu cột là tổng thật, "Xem thêm", cuối cùng "Mở toàn bộ trong dạng bảng".
- **Timeline** dạng Gantt: nhóm theo người làm / doanh nghiệp, lùi/tiến 2 tuần, 4–26 tuần, đường "hôm nay", màu theo mức hạn **kèm chữ chú giải** (không chỉ dựa màu), thông báo khi bị cắt bớt.
- **Tải việc**: bảng người × tuần có màu theo ngưỡng cấu hình + số liệu bằng chữ; bấm tên → danh sách việc của người đó.
- Hàng loạt: "Chọn tất cả N việc khớp bộ lọc", **Kiểm tra trước** (thấy việc nào sẽ bị từ chối và vì sao), thêm Gắn tag / Gỡ tag.
- Mobile: bộ chuyển chế độ rút gọn còn biểu tượng (đã sửa lỗi tràn ngang 396>390 phát hiện bằng giao-dien m).

## 3. Thay đổi hành vi cần biết
- Hàng loạt giờ **từ chối (400)** khi thiếu/sai tham số thay vì báo thành công; vượt 2.000 việc phải thu hẹp bộ lọc.
- Xóa việc / gắn tag trong doanh nghiệp đang khóa trả 403 (trước đây được phép qua API).

## 4. Thay đổi CSDL
Không. `prisma migrate diff` = không lệch; không có migration mới; không xóa dữ liệu.

## 5. Kiểm thử đã chạy thật
- `test/tasks-dot6.spec.ts`: **16 test** (tag chéo tổ chức, tham số hàng loạt, khóa doanh nghiệp, quyền, allMatching + dryRun không ghi, phạm vi dữ liệu, tổng cột Kanban, kéo-thả = đổi trạng thái có version + 409, Gantt giao khoảng/cắt/phạm vi/overdue, Workload xếp tuần/quá hạn/chưa giao/phạm vi). Bài test đầu tiên bắt được lỗi ngày `2026-02-30` lọt qua → đã sửa.
- Toàn bộ jest: **21 suite passed / 1 skipped; 195 passed / 24 skipped** (opt-in perf bị bỏ qua khi không đặt `PERF=1`).
- Hiệu năng (PERF=1, 1.000 doanh nghiệp / 36.000 việc, đo lần 2 sau khi làm nóng): Kanban toàn bộ 33 ms; Kanban nhân viên 28 ms; Timeline 39 ms; Tải việc 16 ms; hàng loạt xem trước ~1.440 việc **1,3 giây**; hàng loạt THẬT ~1.440 việc **17,9 giây**. Tổng Tải việc khớp số việc đang mở trong CSDL.
- Trình duyệt thật (Chromium, Playwright): kéo-thả thẻ sang cột khác → `POST /status` 201 và báo thành công; chuyển Timeline/Tải việc, lùi/tiến, đổi nhóm/khoảng, bấm tên chuyển sang bảng đã lọc, tải lại giữ chế độ, chọn tất cả + kiểm tra trước + áp dụng; không lỗi console/mạng.
- axe-core: **0 vi phạm** sáng + tối, 56 màn (thêm 3 chế độ xem + hộp thoại hàng loạt có xem trước). `giao-dien.js d` và `m`: SẠCH (sau khi sửa lỗi tràn mobile). `tsc` api + web sạch; `next build` OK.

## 6. Còn tồn tại / giới hạn (nói thẳng)
- Hàng loạt THẬT chạy tuần tự trong một yêu cầu: ~18 giây cho ~1.400 việc (≈25 giây ở mức trần 2.000). Chưa có chạy nền có thanh tiến độ.
- Timeline **chỉ xem** (chưa kéo mép thanh để đổi ngày, chưa có đường phụ thuộc giữa các việc). Kanban chưa có giới hạn WIP, chưa tùy biến cột.
- Chế độ "Bảng" chưa cho ẩn/hiện/sắp xếp lại cột và chưa nhớ chế độ xem trong bộ lọc đã lưu.
- Trang Lịch (`/calendar`) giữ nguyên, chỉ thêm liên kết từ bộ chuyển chế độ.
- Kéo-thả chỉ kiểm thử bằng chuột trong Chromium; Firefox/WebKit và cảm ứng (điện thoại) chưa kiểm; trên điện thoại dùng ô "Chuyển…".
- Quy mô đã đo: 36.000 việc; **không** tuyên bố triệu bản ghi.

## 7. Kết nối cần cấu hình
Không có. Ngưỡng Tải việc lấy từ Cài đặt → Năng lực (`capacity`) của tổ chức.
