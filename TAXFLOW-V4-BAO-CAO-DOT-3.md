# TaxFlow V4 – Đợt 3: Cơ sở dữ liệu – Phòng ban & Nghĩa vụ thuế

## 1. Đã làm

### A. Migration `20261215090000_departments_obligations` (CHỈ THÊM, không xóa/đổi dữ liệu cũ)
- Bảng mới **`departments`** (phòng ban có cấp cha–con, trưởng phòng, mã) và **`tax_obligations`** (nghĩa vụ thuế của TỪNG doanh nghiệp).
- Cột mới `users.departmentId`. Cột chuỗi cũ `users.department` **được giữ nguyên** và luôn đồng bộ theo tên phòng ban.
- Khóa ngoại ghép `(organizationId, id)` như toàn hệ thống → không thể gắn dữ liệu chéo tổ chức (có test ở mức CSDL).
- Ràng buộc CSDL (độc lập với API): tên/mã phòng ban duy nhất theo tổ chức (không phân biệt hoa/thường, bỏ qua dòng đã xóa); phòng ban không là cha của chính nó; nghĩa vụ: loại/tần suất/trạng thái hợp lệ, quy tắc hạn đúng hình (tháng 0–24, ngày 1–31), ngày hết hiệu lực ≥ ngày bắt đầu, **"đã xác nhận" bắt buộc có người xác nhận + thời điểm + căn cứ pháp lý**.
- **Chuyển dữ liệu:** chuỗi phòng ban cũ → bản ghi phòng ban; gộp biến thể hoa/thường & khoảng trắng; bỏ chuỗi rỗng; viết để chạy lại không nhân đôi.
- Quyền mới `department:view/manage`, `obligation:view/manage`: cấp cho các vai trò hệ thống của **mọi tổ chức đã có** (và tổ chức tạo sau). Xem: mọi vai trò; quản lý phòng ban: Super Admin/Admin; quản lý & xác nhận nghĩa vụ: Super Admin/Admin/Kế toán trưởng/Quản lý.

### B. Phòng ban
API `/departments` (xem, tạo, sửa, xóa mềm, chuyển nhân viên vào). Chặn trùng tên/mã, chặn vòng lặp cấp trên, không xóa khi còn nhân viên/phòng con. Form nhân viên chọn phòng ban (vẫn nhận chuỗi cũ từ import/API cũ và tự khớp tên nếu có). Giao diện: tab **Phòng ban** trong Nhân viên & Team.

### C. Nghĩa vụ thuế theo doanh nghiệp (đúng tinh thần V4: không bịa hạn luật)
- **Không có hạn mặc định theo luật.** Người dùng nhập tần suất + quy tắc hạn ("ngày D của tháng thứ N sau kỳ") + căn cứ pháp lý. Bản tạo ra luôn là **Nháp**.
- **Xác nhận** (cần quyền + căn cứ pháp lý không rỗng) mới là "Đã xác nhận" – chỉ loại này dùng để tạo việc ở Đợt 7.
- **Hiệu lực theo ngày + lịch sử:** quy tắc đã xác nhận không sửa tại chỗ; muốn đổi dùng "Sửa đổi có hiệu lực từ ngày X" → dòng cũ tự đóng ngày X−1 (giữ nguyên để tra cứu), dòng mới là Nháp, trỏ về dòng cũ. Khoảng hiệu lực không được chồng nhau (kể cả khi gửi đồng thời – dùng khóa theo chuỗi).
- **Không tự áp sang doanh nghiệp khác:** mỗi dòng thuộc đúng 1 doanh nghiệp; có test.
- Xem trước các kỳ & hạn theo quy tắc (cuối tháng, qua năm, ngày 31 → ngày cuối tháng); bản nháp được gắn nhãn "chưa xác nhận".
- Phạm vi dữ liệu: dùng đúng cơ chế hiện có (ngoài phạm vi → 404); doanh nghiệp bị khóa không sửa được; có nhật ký hoạt động cho mọi thao tác.
- **Sao lưu/khôi phục** đã bổ sung bảng nghĩa vụ (khôi phục đúng thứ tự khi có chuỗi sửa đổi).
- Giao diện: tab **Nghĩa vụ thuế** trong hồ sơ doanh nghiệp (thêm, sửa nháp, xác nhận, sửa đổi từ ngày, kết thúc, xóa, xem các kỳ, hiện lịch sử).

### D. Sửa lỗi phát hiện trong quá trình làm
- Bảng có phần tử ẩn (`sr-only`) ở cột cuối làm **trang bị tràn ngang trên điện thoại**; sửa gốc ở `TableWrap` (áp cho mọi bảng).

## 2. Kiểm thử (đã chạy thật)
| Kiểm tra | Kết quả |
|---|---|
| API jest toàn bộ | **PASS 92/92** (Đợt 1: 75; thêm 7 test phòng ban, 10 test nghĩa vụ) |
| Migration trên bản sao dữ liệu thật của môi trường thử: sao lưu `pg_dump` trước → số dòng users/companies/tasks không đổi; role_permissions +18 (đúng 4 quyền × vai trò); chuỗi cũ "Kế toán", " kế toán ", "Thuế", "   " → 2 phòng ban, 3 người được gắn, chuỗi rỗng bỏ qua | **PASS** |
| Chạy lại đoạn chuyển dữ liệu lần 2 không nhân đôi (cả trên bản sao và bằng test tự động) | PASS |
| Schema Prisma ↔ CSDL sau migration (`migrate diff`) | Không lệch |
| Quét cách ly tenant tự động (nay quét thêm 108 route, 3348 lượt, có dữ liệu phòng ban/nghĩa vụ của tổ chức A) | PASS |
| Kiểm tra đột biến 6 trường hợp trên module nghĩa vụ (bỏ chặn sửa quy tắc đã xác nhận / bỏ kiểm tra phạm vi / bỏ kiểm tra chồng hiệu lực / bỏ khóa đồng thời / bỏ chặn khi doanh nghiệp khóa / bỏ yêu cầu căn cứ) | 4 bị bắt ngay; "khóa đồng thời" bị bắt trong 2/3 lần chạy (lỗi đua nên không ổn định); "yêu cầu căn cứ" không bị test bắt vì ràng buộc CSDL chặn thay (lớp bảo vệ dư) |
| `tsc` API & web, `next build` | PASS |
| Trình duyệt thật (Playwright): tạo/trùng tên phòng ban, gán nhân viên, tạo nghĩa vụ, xem các kỳ, nút Xác nhận khóa khi chưa có căn cứ, xác nhận, sửa đổi từ ngày, hiện lịch sử; duyệt 21 màn desktop + điện thoại | PASS, không lỗi JS; (lỗi 409 trong log là phép thử trùng tên có chủ đích) |

## 3. Giới hạn / chưa làm
- Hệ thống **chưa** tự tạo công việc từ nghĩa vụ (Đợt 7) và **chưa** điều chỉnh hạn theo ngày nghỉ/lễ — xem trước ghi rõ điều này.
- Nghĩa vụ chưa có "xác nhận 2 người"; người có quyền `obligation:manage` có thể tự xác nhận bản của mình (đã ghi nhật ký). Có thể siết ở Đợt 5/9 nếu cần.
- Danh mục loại nghĩa vụ (GTGT, TNDN, TNCN, nhà thầu, môn bài, BCTC, hóa đơn, BHXH, khác) chỉ là nhãn, **không chứa hạn hay quy định pháp luật**.
- Phòng ban chưa nằm trong sao lưu theo doanh nghiệp (gắn với nhân viên, vốn không thuộc phạm vi sao lưu hiện tại).
- Chưa dùng phòng ban để giới hạn phạm vi dữ liệu (Đợt 5).
- Thử migration trên dữ liệu mẫu nhỏ (7 nhân viên, 15 doanh nghiệp), chưa thử trên dữ liệu thật quy mô lớn.

## 4. Việc bạn cần làm khi cập nhật bản đã chạy
Chạy lại như thường lệ (`chay`/cài đặt): hệ thống tự áp migration khi khởi động. Nên sao lưu CSDL trước (đã có `sao-luu-*`), như mọi lần nâng cấp.

## 5. Đợt tiếp theo
Đợt 4 – Doanh nghiệp: hồ sơ 12 tab, import/export Excel nâng cao, thao tác hàng loạt.
