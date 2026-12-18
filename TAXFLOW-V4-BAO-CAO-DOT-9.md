# TaxFlow V4 – Báo cáo Đợt 9: Quy trình (Workflow) & Phê duyệt

Ngày: 17/12/2026. Làm trên nền commit `7f26414` (Đợt 8).

## 1. Audit đầu đợt – 5 lỗi thật (đều có test thất bại trên mã cũ)

| # | Lỗi (mã cũ) | Hậu quả | Đã sửa |
|---|---|---|---|
| 1 | Sửa workflow với danh sách bước rỗng (`steps: []`) được chấp nhận và **xóa sạch mọi bước** | Mọi việc dùng workflow đó không chuyển trạng thái được nữa | 400: workflow phải có ít nhất một bước |
| 2 | Tạo workflow không có bước nào được chấp nhận | Gắn vào loại việc là việc đứng im | 400; nút "Thêm workflow" trên giao diện nay sao chép bước từ bản mặc định |
| 3 | Chỉ kiểm tra "có đường tới Hoàn thành"; bước dẫn tới trạng thái **ngõ cụt** (không còn đường ra Hoàn thành/Hủy) vẫn lưu được | Việc rơi vào trạng thái đó kẹt vĩnh viễn | Phân tích đồ thị (đã áp điều kiện kiểm tra/duyệt): từ chối và nêu tên trạng thái ngõ cụt |
| 4 | Sửa workflow đang có việc chạy dở có thể làm việc **đang ở "Chờ kiểm tra" mất mọi đường đi tiếp** | Việc kẹt giữa chừng | 409, nêu "N việc đang ở '…' sẽ bị kẹt"; không ghi gì |
| 5 | Giao người kiểm tra / phê duyệt **không có quyền tương ứng** (hoặc đã bị khóa) được chấp nhận | Việc kẹt ở "Chờ kiểm tra" vì người đó không bấm được | 400 khi giao; nộp kiểm tra cũng bị chặn nếu người nhận đã bị khóa / mất quyền, kèm lý do rõ |

## 2. Tính năng mới

- **Hộp thư Phê duyệt** (`/approvals`, mục menu mới): tab *Chờ tôi xử lý* (kể cả việc được ủy quyền) · *Tất cả đang chờ* (chỉ quản lý) · *Ủy quyền*. Mỗi dòng cho biết đang chờ ai, **đã chờ bao lâu**, quá hạn xử lý (SLA) chưa, thiếu hồ sơ gì, người xử lý đã bị khóa chưa.
- **Duyệt / trả lại hàng loạt** (≤200 việc): "Duyệt" đi bước kế tiếp hợp lệ (chờ phê duyệt hoặc hoàn thành); "Trả lại để sửa" bắt buộc có lý do. Mỗi việc vẫn qua đúng engine workflow, khóa sổ kỳ, khóa doanh nghiệp, hồ sơ bắt buộc — việc không đạt được liệt kê kèm lý do, không có đường tắt.
- **Ủy quyền kiểm tra / phê duyệt** (≤90 ngày, tối đa 5 ủy quyền còn hiệu lực/người, không bắc cầu): người được ủy quyền phải đủ quyền tương ứng; được thấy và xử lý các việc đang giao cho người ủy quyền, nhận thông báo "chờ xử lý"; thu hồi bất cứ lúc nào; mọi thao tác ghi nhật ký. Phạm vi *chỉ kiểm tra* không duyệt thay ở bước phê duyệt (có test).
- **Nguyên tắc 4 mắt** (tùy chọn theo workflow, mặc định TẮT để không đổi hành vi cũ): người thực hiện không được là người kiểm tra/phê duyệt, và **kể cả người có quyền quản lý cũng không tự duyệt việc của chính mình**.
- **Hạn xử lý (SLA) theo workflow** (giờ, tùy chọn): trang Phê duyệt đánh dấu việc chờ quá hạn.
- **Kiểm tra trước khi lưu workflow** (`POST workflows/check` + nút trên giao diện): báo lỗi cấu hình và số việc đang chạy sẽ bị kẹt mà không ghi gì. Nhật ký workflow nay ghi số bước thêm/bớt.

## 3. Thay đổi hành vi (cần biết)
- Giao người kiểm tra/phê duyệt thiếu quyền → bị từ chối (trước đây được, rồi việc kẹt).
- Workflow phải có bước; sửa làm kẹt việc đang chạy → 409.
- Người được ủy quyền thấy các việc của người ủy quyền **trong thời gian ủy quyền** (kể cả khi việc đã sang bước khác), hết hạn/thu hồi thì mất quyền xem.

## 4. CSDL
Migration `20261219090000_workflow_approvals` (**chỉ thêm**): 2 cột trên `workflows` (`separateDuties` mặc định false, `slaHours` null) + bảng `approval_delegations` (ràng buộc CHECK: phạm vi hợp lệ, ngày kết thúc ≥ bắt đầu, không tự ủy quyền). Đã áp dụng thành công lên cả CSDL thử nghiệm và CSDL giao diện có dữ liệu sẵn; không đổi dữ liệu cũ.

## 5. Đã kiểm thử thật
| Hạng mục | Kết quả |
|---|---|
| `tsc` API và web | sạch |
| Jest toàn bộ | **254 đạt, 0 lỗi**, 27 bỏ qua (bài đo hiệu năng chạy theo yêu cầu); gồm quét cách ly tổ chức toàn route |
| `workflows-dot9.spec.ts` (mới, 16 test) | 5 test lỗi audit **thất bại trên mã cũ**, đạt sau sửa; 4 mắt (kể cả người có quyền quản lý), người kiểm tra bị khóa, ủy quyền (kiểm tra đầu vào, hiệu lực/thu hồi/hết hạn, phạm vi), hộp thư + SLA, duyệt hàng loạt (quyền, lỗi từng việc, hồ sơ thiếu), `/workflows/check` |
| Trình duyệt thật (Chromium) | hộp thư, trả lại (nút khóa khi chưa có lý do), duyệt hàng loạt, tạo/thu hồi ủy quyền, kiểm tra workflow trước khi lưu — không lỗi console/mạng |
| Trợ năng axe-core | **0 vi phạm sáng và tối** trên 9 màn mới (hộp thư, thanh hàng loạt, hộp duyệt/trả lại, tab tất cả, ủy quyền + form, workflow + hộp kiểm tra) |
| Bố cục `giao-dien.js` desktop + mobile | sạch |
| `next build` | thành công |
| Quét bí mật thư mục test | sạch |

### Hiệu năng đo thật (Postgres cục bộ, 36.000 việc, 1.000 DN; lần gọi thứ hai)
| Thao tác | ms |
|---|---|
| Hộp thư toàn bộ (quản lý) trang 1 / lọc chờ phê duyệt trang 10 | 22 / 21 |
| Hộp thư của admin / của nhân viên | 10 / 6 |
| Danh sách workflow kèm số việc đang chạy | 19 |
| Kiểm tra workflow (đếm việc đang chạy) | 38 |
| Duyệt hàng loạt THẬT 100 việc | 1.973 |

Số đo máy thử, một người dùng; không phải thử tải đồng thời.

## 6. Giới hạn còn lại (nói thẳng)
- Chuỗi duyệt vẫn là **hai cấp cố định** (kiểm tra → phê duyệt); chưa có nhiều cấp duyệt tùy ý hay duyệt song song theo ngưỡng giá trị.
- SLA chỉ **đánh dấu quá hạn**; chưa tự nhắc lại, leo thang lên cấp trên hoặc gửi email nhắc.
- Ủy quyền theo **ngày** (múi giờ mặc định của hệ thống), không theo giờ; không bắc cầu; chưa tự gợi ý người thay thế.
- Người được ủy quyền thấy toàn bộ việc của người ủy quyền (không lọc theo doanh nghiệp).
- Ủy quyền và cấu hình workflow **chưa nằm trong gói sao lưu/khôi phục** (workflow trước đây cũng chưa có trong sao lưu).
- Duyệt hàng loạt tự chọn bước tiến kế tiếp (không cho chọn nhánh khác); muốn nhánh khác dùng màn chi tiết việc.
- Nguyên tắc 4 mắt mặc định tắt: tổ chức nhỏ chỉ có một người làm cả hai vai sẽ không dùng được khi bật.
- Chưa tích hợp chữ ký số / dấu thời gian pháp lý cho bước phê duyệt.
- Chỉ kiểm thử trên Chromium; Firefox/WebKit chưa thử được trong môi trường này.
