# TaxFlow V4 – Báo cáo Đợt 4: Doanh nghiệp (workspace 12 tab, import/export Excel, thao tác hàng loạt)

Ngày: 15/12/2026. Trước Đợt 4 đã hoàn thành các mục còn thiếu của Đợt 1–3 (xem `TAXFLOW-V4-BAO-CAO-BO-SUNG-DOT-1-3.md`).

## 1. Audit module Doanh nghiệp trước khi sửa (phát hiện thật)
| # | Phát hiện | Mức |
|---|---|---|
| 1 | **Khóa doanh nghiệp chỉ ẩn nút trên giao diện.** Gọi thẳng API vẫn sửa/đổi nhân sự/đổi tag/xóa được doanh nghiệp đang khóa. | Lỗi |
| 2 | **Form "Sửa doanh nghiệp" làm mất ngày bắt đầu/kết thúc dịch vụ** (form không có ô này và API ghi `null` khi không gửi). | Lỗi mất dữ liệu |
| 3 | **Chuyển hàng loạt vào thùng rác nuốt lỗi:** doanh nghiệp còn việc mở bị bỏ qua nhưng thông báo vẫn "đã xử lý N". | Lỗi báo sai |
| 4 | MST có/không có dấu gạch (chi nhánh 13 số: `0312345678001` / `0312345678-001`) được coi là hai MST khác nhau (chỉ mục CSDL so sánh từng ký tự). | Thiếu sót |
| 5 | Workspace chỉ có 6 tab; không lưu người liên hệ; không có lịch sử theo doanh nghiệp, tab kỳ thuế, hạn nộp, yêu cầu khách hàng. | Thiếu |
| 6 | Hàng loạt chỉ áp dụng cho các dòng đã tick ở trang hiện tại; không xem trước; không báo doanh nghiệp bị bỏ qua. | Thiếu |
| 7 | Export không chọn cột, không xuất riêng các dòng đã chọn. Import chỉ tạo mới, không cập nhật, không có ngày dịch vụ/tag/người liên hệ, không tải được danh sách dòng lỗi. | Thiếu |

## 2. Đã làm

### Workspace 12 tab (`/companies/:id?tab=…`, tab nằm trên địa chỉ nên chia sẻ/tải lại vẫn đúng tab)
1. **Tổng quan** (giữ nguyên) · 2. **Hồ sơ & dịch vụ** (thông tin pháp lý, dịch vụ, chỉ số rủi ro, gắn/gỡ tag tại chỗ) · 3. **Liên hệ** (mới: thêm/sửa/xóa, một đầu mối chính, kiểm tra email/SĐT) · 4. **Nhân sự phụ trách** · 5. **Nghĩa vụ thuế** · 6. **Kỳ thuế** (mới: mỗi kỳ có việc, tiến độ, quá hạn, hạn gần nhất) · 7. **Hạn nộp** (mới: việc đang mở + mốc deadline gắn doanh nghiệp, theo ngày; *không tự sinh hạn pháp lý*) · 8. **Công việc** · 9. **Tài liệu** · 10. **Yêu cầu KH** (mới) · 11. **Ghi chú nội bộ** · 12. **Lịch sử** (mới: mọi thay đổi liên quan, phân trang).
- Người chỉ có quyền hạn chế sẽ thấy ít tab hơn (tab Nghĩa vụ thuế cần `obligation:view`, tab Yêu cầu KH cần `request:view`) → "12 tab" áp dụng cho vai trò đầy đủ quyền.
- Form sửa doanh nghiệp có thêm ô Bắt đầu/Kết thúc dịch vụ (sửa lỗi #2).

### Thao tác hàng loạt
- **Chọn tất cả kết quả của bộ lọc** (không chỉ trang hiện tại): máy chủ tự tính danh sách theo bộ lọc, luôn giao với quyền truy cập của người dùng; tối đa 20.000 (quá thì yêu cầu thu hẹp).
- **Xem trước tác động (dryRun)** → hiện "sẽ tác động N/M", danh sách bị bỏ qua và lý do → bấm "Áp dụng" mới ghi.
- Doanh nghiệp **đang khóa bị bỏ qua** (trừ thao tác Mở khóa) và được liệt kê; lỗi từng doanh nghiệp được báo lại (sửa lỗi #3).
- Thêm: gỡ người phụ trách, đổi gói dịch vụ, giao người với chế độ "thêm"/"thay thế cùng vai trò". Mỗi doanh nghiệp có dòng nhật ký riêng (≤200 dòng/lần) để hiện ở tab Lịch sử.

### Export
- Chọn cột; chọn phạm vi (đang lọc / chỉ dòng đã chọn); Excel hoặc CSV; thêm cột người liên hệ. Chỉ gồm doanh nghiệp trong quyền; ô bắt đầu bằng `= + - @` được thêm dấu nháy chống chèn công thức.

### Import
- Thêm cột: ngày bắt đầu/kết thúc dịch vụ, tag (phải tồn tại, không tự tạo), người liên hệ (tên, chức vụ, email, SĐT).
- **Chế độ khi MST đã có:** *Bỏ qua* (mặc định) hoặc *Cập nhật* — chỉ ghi đè ô có giá trị; **ô trống không xóa dữ liệu cũ**; tag chỉ thêm; không đổi MST/mã; doanh nghiệp khóa báo lỗi; có bước xem trước ("Sẽ cập nhật").
- **Tải danh sách dòng lỗi** (Excel) ở bước kiểm tra và ở kết quả.

### Dữ liệu & an toàn
- Bảng mới **`company_contacts`** (xóa mềm, khóa ngoại kép theo tổ chức, có trong sao lưu/khôi phục). Migration `20261215160000_company_contacts` **chỉ thêm bảng**, không đụng dữ liệu cũ. Đã kiểm tra `prisma migrate diff`: schema và CSDL khớp, không lệch.
- MST: chặn trùng cả biến thể có/không gạch ở tạo mới/đổi MST/nhân bản (409, nêu tên doanh nghiệp đang dùng); báo cáo `GET /companies/duplicates` để tìm dữ liệu cũ đã trùng.

## 3. Kiểm thử đã chạy thật
- **Jest API:** 19 bộ qua, 1 bộ bỏ qua (hiệu năng, chạy riêng); **162 test qua, 22 bỏ qua, 0 lỗi** (trước Đợt 4: 147). Bộ mới `companies-dot4.spec.ts`: **15 test** (MST, khóa, người liên hệ, phân quyền chéo tổ chức/chéo phạm vi, kỳ thuế/hạn nộp, hàng loạt dryRun/allMatching/khóa/lỗi từng dòng/tag/gói, export chọn dòng+cột+chống công thức, import tạo mới & cập nhật & dòng lỗi, sao lưu có liên hệ). Quét tenant tự động (`tenant-sweep`) vẫn qua với các route `:id` mới.
- **Kiểm tra đột biến:** gỡ chặn khóa ở `update` và bỏ qua-khóa ở hàng loạt → 3 test hỏng đúng chỗ (test thật sự bắt lỗi).
- **Hiệu năng (`PERF=1`, 1.000 doanh nghiệp / 36.000 việc):** 4 tab workspace mới 4–9 ms; hàng loạt xem trước toàn bộ 1.000 DN: 9 ms; xuất Excel 1.000 DN: 253 ms (72 KB). Mọi dòng dưới ngưỡng 3 s. *Chưa đo ở quy mô triệu bản ghi.*
- **Trình duyệt thật (Chromium, `$S/ui2/d4.js`):** chọn tất cả → xem trước → áp dụng; xuất Excel chọn cột (file đúng cột); duyệt đủ 12 tab, không lỗi hiển thị; mở thẳng `?tab=contacts` đúng tab; thêm/sửa/xóa liên hệ; báo lỗi email sai; gắn/gỡ tag; nhật ký có dòng liên hệ; sửa ngày dịch vụ giữ đúng; import ở chế độ cập nhật + tải file lỗi (dòng lỗi "Mã số thuế phải gồm 10 hoặc 13 chữ số") + xác nhận ("cập nhật 1, lỗi 1"). Không có lỗi JS; lỗi HTTP duy nhất là 400 cố ý (email sai).
- **Trợ năng (axe-core WCAG 2.1 A/AA):** 0 vi phạm trên toàn bộ 41 màn hình/trạng thái, gồm 11 tab workspace, hộp thoại liên hệ / hàng loạt / xuất, trang import (sáng). Kết quả chế độ tối và giao diện máy tính + điện thoại: xem mục 5.
- `tsc` API và Web sạch; `next build` Web thành công.

## 4. Giới hạn còn lại (nói thẳng)
- Tab bar 12 tab cuộn ngang trên màn hình < ~1500 px (vẫn dùng được, tab cuối nằm ngoài khung nhìn đến khi cuộn).
- "Kỳ thuế" và "Hạn nộp" **chỉ tổng hợp từ công việc và mốc đã có**; tự tạo việc từ nghĩa vụ thuế + lịch kỳ nằm ở Đợt 7 (chưa làm).
- Người liên hệ: một doanh nghiệp không giới hạn số người; chưa có gửi email trực tiếp từ hồ sơ; chưa import/export riêng danh sách liên hệ (import chỉ nhận 1 người liên hệ/dòng).
- Import tag không tự tạo tag mới (báo lỗi để tránh sinh tag sai chính tả). Import tối đa 5.000 dòng/lần (giới hạn cũ).
- Hàng loạt: chọn theo bộ lọc tối đa 20.000 doanh nghiệp; thao tác "thùng rác" xử lý từng doanh nghiệp tuần tự (chậm hơn các thao tác khác khi số lượng lớn).
- MST đã trùng sẵn trong dữ liệu cũ **không bị tự gộp** (cố ý, tránh mất dữ liệu): chỉ báo cáo ở `/companies/duplicates`, chưa có màn hình gộp trên giao diện.
- Firefox/Safari vẫn **chưa kiểm tra** (môi trường chỉ có Chromium). Chưa thử bằng bàn phím/trình đọc màn hình thật.
- Chưa có kiểm thử xuyên trình duyệt tự động cho luồng import ở điện thoại (chỉ kiểm tra tràn ngang/nhãn nút).

## 5. Kết quả bổ sung ở chế độ tối / điện thoại
- **Chế độ tối:** axe-core 0 vi phạm trên cùng 41 màn hình/trạng thái.
- **Duyệt giao diện bằng Chromium (`e2e/giao-dien.js`):** máy tính 1366 px và điện thoại 390 px đều **SẠCH** (0 lỗi JS/HTTP, 0 tràn ngang, 0 nút thiếu nhãn) sau khi thêm Đợt 4.
- `next build` (Web) thành công.
