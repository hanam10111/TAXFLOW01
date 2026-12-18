# TaxFlow V4 – Báo cáo Đợt 11: Dashboard & Báo cáo

Phạm vi: màn Tổng quan (dashboard), trang Báo cáo, các số liệu "Ai đang quá tải / rủi ro doanh nghiệp", xuất Excel/CSV báo cáo. Không đổi cấu trúc CSDL.

## 1. Audit đầu đợt – 9 lỗi thật (6/7 bài test audit thất bại trên mã cũ; các lỗi còn lại thấy khi đọc mã / duyệt tay)
| # | Lỗi | Hậu quả |
|---|---|---|
| 1 | **Tải Excel/CSV báo cáo chỉ cần quyền *xem*** (`report:view`) và **không ghi nhật ký** | Người kiểm tra (có quyền xem, không có quyền xuất) vẫn tải được toàn bộ báo cáo; không biết ai đã tải gì |
| 2 | Tham số sai định dạng: `dashboard/summary?companyId=abc` → **lỗi 500**; `dashboard/risk?companyId|minLevel|limit` sai bị **bỏ qua im lặng**; khoảng ngày đảo ngược (từ > đến) không báo lỗi | Giao diện/tích hợp nhận kết quả sai mà không biết |
| 3 | "Hoàn thành tháng này" lấy đầu tháng theo **giờ UTC** | Lệch tối đa 7 giờ so với giờ Việt Nam: việc hoàn thành sáng ngày mùng 1 bị tính vào tháng trước |
| 4 | "Ai đang quá tải" (trang chủ thông minh) chỉ xét **5 nhân viên đầu** rồi mới lọc quá tải | Người quá tải thật nhưng không nằm trong 5 người đầu thì không bao giờ hiện |
| 5 | Báo cáo đếm việc **đã hủy** là "đang mở" (nhân viên, doanh nghiệp) và là "hoàn thành" (tổng quan quản lý) | Tỷ lệ hoàn thành và số việc đang mở sai |
| 6 | **% đúng hạn / TB ngày xử lý** là truy vấn riêng, bỏ qua bộ lọc kỳ, khoảng ngày và phạm vi dữ liệu; TB ngày chỉ tính việc đúng hạn | Chọn một kỳ nhưng % đúng hạn vẫn là của toàn bộ thời gian |
| 7 | Xếp hạng rủi ro doanh nghiệp tính cả doanh nghiệp **tạm ngưng / ngừng hoạt động** | Danh sách "rủi ro cao nhất" lẫn doanh nghiệp không còn làm việc |
| 8 | DTO có trường `teamId` nhưng bị bỏ qua hoàn toàn | Lọc theo nhóm không có tác dụng (đã bỏ trường này) |
| 9 | Giao diện: trang Báo cáo **không có bộ lọc kỳ / khoảng ngày** dù API hỗ trợ; Dashboard bỏ qua bộ lọc kỳ/doanh nghiệp chung ở thanh trên; 3 ô số (chờ duyệt, cần sửa, chưa giao) không bấm được | Phải tự xuất file rồi lọc tay |

## 2. Đã sửa / thêm
**Đúng số liệu**
- Việc đã hủy không còn tính vào "đang mở"/"hoàn thành" ở mọi báo cáo (tổng quan quản lý vẫn hiện riêng số đã hủy).
- % đúng hạn và TB ngày xử lý tính trong cùng bộ lọc (kỳ, khoảng ngày, phạm vi quyền) với phần còn lại; TB ngày tính trên **mọi** việc đã hoàn thành.
- "Hoàn thành tháng này" theo múi giờ của tổ chức.
- "Ai đang quá tải": tính tải cho mọi nhân viên, sắp theo mức sử dụng rồi mới lấy 5 người.
- Xếp hạng rủi ro chỉ gồm doanh nghiệp đang hoạt động (tra cứu từng doanh nghiệp cụ thể vẫn bình thường).
- Tham số sai → lỗi 400 rõ ràng (`companyId`, `minLevel`, `limit` 1–1000, từ > đến).

**Quyền & nhật ký**
- Xuất file (`?format=xlsx|csv`) của mọi báo cáo cần **thêm** quyền `report:export` (403 nếu thiếu) và được ghi nhật ký `report.export` kèm bộ lọc (kỳ, khoảng ngày).

**Báo cáo mới**
- `GET /reports/periods` – tiến độ theo kỳ: tổng việc, hoàn thành, đang mở, quá hạn, % hoàn thành, kỳ đã đóng; xuất file.
- `GET /reports/overdue` – chi tiết việc quá hạn (mã, công việc, doanh nghiệp, MST, kỳ, người làm, hạn, trễ bao nhiêu ngày), trễ lâu nhất lên đầu, phân trang; xuất tối đa 20.000 dòng; có lọc kỳ/khoảng ngày/doanh nghiệp; tôn trọng phạm vi dữ liệu của người xem.
- `reports/companies` thêm lọc theo `companyId`.

**Giao diện**
- Trang Báo cáo: 6 tab (thêm **Theo kỳ**, **Việc quá hạn**); bộ lọc kỳ + doanh nghiệp chung của thanh trên và **khoảng ngày hạn** áp dụng cho mọi tab và cho file xuất; báo lỗi khi từ > đến (nút xuất tắt); dòng phụ ghi rõ "đang lọc theo…" kèm nút bỏ lọc.
- Dashboard: số liệu theo kỳ/doanh nghiệp đang chọn (có dải thông báo và nút "Bỏ lọc"); ô "Chờ kiểm tra / duyệt" → `/approvals`, "Cần sửa lại" → công việc cần sửa, "Chưa giao người" → công việc chưa giao.

## 3. Thay đổi hành vi cần biết
- Ai trước đây tải báo cáo chỉ nhờ quyền xem (ví dụ Người kiểm tra) nay sẽ nhận 403 – nếu cần, cấp thêm quyền `report:export` cho vai trò đó.
- Số "đang mở"/"hoàn thành" trong báo cáo có thể thấp hơn trước vì không còn đếm việc đã hủy.
- Nhân viên (STAFF) vẫn có quyền xem báo cáo nhưng chỉ thấy số liệu trong phạm vi doanh nghiệp được giao.

## 4. CSDL
Không đổi (không có migration).

## 5. Kiểm thử (kết quả thật)
- `reports-dot11.spec.ts`: **11 bài đạt** (audit 7 nhóm + tính năng mới: theo kỳ, quá hạn, phân trang, lọc, CSV, cách ly tổ chức, phạm vi nhân viên, nhật ký xuất).
- Hiệu năng (`PERF=1 … -t "Đợt 11"`, 36.000 việc / 1.000 doanh nghiệp), lần gọi thứ 2:

| Điểm gọi | ms |
|---|---|
| dashboard/summary (quản trị / nhân viên) | 73 / 73 |
| dashboard/smart-home (tính tải mọi nhân viên) | 116 |
| dashboard/risk | 77 |
| reports/management | 24 |
| reports/periods | 20 |
| reports/employees (kèm % đúng hạn) | 63 |
| reports/workload | 24 |
| reports/overdue trang 1 / trang 20 (nhân viên) | 18 / 12 |
| xuất CSV việc quá hạn (tối đa 20.000 dòng) | 1.000 |

- Trình duyệt thật (Playwright): ô bấm được chuyển đúng trang; Dashboard hiện dải lọc theo kỳ; 6 tab Báo cáo; khoảng ngày sai bị chặn; tải CSV; bảng quá hạn hiện đúng 3 việc thử (đã dọn dữ liệu thử sau đó).
- Toàn bộ test API: **281 đạt, 29 bỏ qua (bài hiệu năng chạy riêng khi bật `PERF=1`), 0 thất bại**. Lần chạy đầu có 1 bài cũ (`dashboard.spec.ts`) thất bại vì nó khẳng định hành vi cũ "tham số `minLevel=XYZ` bị bỏ qua"; đã sửa bài đó thành mong đợi lỗi 400 (đúng hành vi mới) và chạy lại file đó: 4/4 đạt.
- Trợ năng (axe-core) sáng + tối: **0 lỗi** (thêm 8 điểm quét mới: 6 tab Báo cáo, khoảng ngày sai, Dashboard có lọc). Kiểm tra giao diện máy tính + điện thoại: sạch, không tràn ngang. `tsc` API + web sạch, `next build` thành công, quét bí mật trong test: sạch.

## 6. Giới hạn trung thực
- Báo cáo nhân viên tính % đúng hạn bằng cách đọc tối đa 200.000 việc đã hoàn thành trong bộ lọc; vượt mức đó số liệu bị cắt (chưa đo trên hàng triệu bản ghi, không khẳng định quy mô đó).
- Xuất file giới hạn 20.000 dòng cho báo cáo việc quá hạn; nhiều hơn thì cần lọc theo kỳ/khoảng ngày rồi xuất nhiều lần.
- Danh sách "hôm nay / sắp tới / rủi ro" trên Dashboard luôn là toàn bộ phạm vi của bạn, chưa lọc theo kỳ (đã ghi rõ trên giao diện).
- Biểu đồ xu hướng 12 tuần chưa lọc theo kỳ.
- Chưa có báo cáo tự động gửi email theo lịch và chưa có báo cáo tuỳ biến do người dùng tự dựng (để Đợt sau nếu cần).
