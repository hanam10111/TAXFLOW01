# TaxFlow V4 – Báo cáo Đợt 7: Kỳ thuế & nghĩa vụ thuế

Ngày: 16/12/2026. Làm trên nền Đợt 6 (commit `84d1682`).

## 1. Audit trước khi sửa (phát hiện thật, kiểm chứng bằng test)
| # | Phát hiện | Mức |
|---|---|---|
| 1 | **Nghĩa vụ thuế chỉ để "xem": không nơi nào dùng chúng để tạo công việc.** Giao diện và tài liệu ghi "chỉ quy tắc đã xác nhận mới được dùng để tạo việc" nhưng chưa có chức năng đó; hạn công việc chỉ đến từ template. | Thiếu tính năng cốt lõi |
| 2 | Không có chỗ nào xem toàn tổ chức "nghĩa vụ nào đến hạn trong kỳ, đã có việc chưa". API `GET /obligations` có nhưng không có trang. | Thiếu |
| 3 | **Kỳ đã đóng vẫn sửa được việc**: chỉ chặn *tạo* việc mới; việc đã xong trong kỳ đóng vẫn đổi trạng thái / sửa được (khóa sổ không thật). | Lỗi |
| 4 | **Sửa / xóa mốc deadline của doanh nghiệp ngoài phạm vi dữ liệu**: người có `deadline:manage` nhưng phạm vi hẹp vẫn sửa, xóa được mốc của doanh nghiệp họ không được thấy. | Lỗi bảo mật (phạm vi dữ liệu) |
| 5 | Danh sách kỳ không có tiến độ; đóng kỳ chỉ báo "còn N việc" mà không chỉ ra việc nào. | Thiếu sót |
| 6 | (Phát sinh khi làm) thứ tự bảng sao lưu: nếu việc có liên kết nghĩa vụ thì khôi phục sẽ lỗi khóa ngoại — đã chặn trước bằng test. | Lỗi tiềm ẩn |

## 2. Đã làm
**Tạo việc từ nghĩa vụ đã xác nhận (nguyên tắc: không bao giờ tự bịa hạn luật):**
- `GET /obligations/coverage?periodId=…`: với một kỳ, liệt kê mọi nghĩa vụ có hiệu lực (tần suất khớp loại kỳ; ngày kết thúc kỳ nằm trong khoảng hiệu lực) với hạn tính từ **quy tắc người dùng nhập** + lịch nghỉ/lễ do tổ chức khai; trạng thái: *Chưa có việc / Đã có việc / Nháp (chưa xác nhận) / Thiếu loại việc / DN đang khóa / DN ngừng dịch vụ / Kỳ đã đóng*; tổng hợp: quá hạn chưa có việc, việc **lệch hạn** so với quy tắc.
- `POST /obligations/generate-tasks`: tạo việc cho nghĩa vụ **đã xác nhận** còn thiếu; có `dryRun`; người thực hiện = người phụ trách chính (rồi phụ) của doanh nghiệp; hạn = hạn theo quy tắc; **chống trùng bằng chỉ mục duy nhất (nghĩa vụ, kỳ)** — hai người bấm đồng thời chỉ tạo một việc; tối đa 500 việc/lần, báo số còn lại; ghi nhật ký; cần quyền `obligation:manage` + `task:create`.
- Việc có liên kết nghĩa vụ (`tasks.obligationId`), hiện trong chi tiết việc.

**Kỳ kê khai:**
- Danh sách kỳ kèm **tiến độ** (xong/tổng, quá hạn) theo phạm vi dữ liệu người xem; **xem trước khi đóng kỳ** (số việc còn mở toàn tổ chức, danh sách việc cản trở, số việc ngoài phạm vi của bạn).
- **Kỳ đóng = khóa sổ thật**: không sửa / mở lại việc trong kỳ (chỉ cho "Khóa" việc đã xong); mở lại kỳ thì làm được.

**Phạm vi dữ liệu:** sửa/xóa mốc deadline của doanh nghiệp ngoài phạm vi → 404.

**Giao diện:** trang mới **Nghĩa vụ theo kỳ** (menu "Nghĩa vụ theo kỳ"; chọn năm/kỳ, lọc loại/trạng thái/doanh nghiệp, 6 thẻ tổng hợp, bảng, hộp thoại *xem trước → tạo việc*); tab Cài đặt → Kỳ kê khai có cột tiến độ + hộp thoại đóng kỳ + liên kết sang nghĩa vụ của kỳ.

## 3. Thay đổi hành vi cần biết
- Trong kỳ đã đóng, việc không còn sửa/đổi trạng thái được (trừ khóa). Muốn sửa phải mở lại kỳ.
- Tạo việc từ nghĩa vụ là thao tác **thủ công** (có xem trước); **không có chạy tự động theo lịch** để tránh tạo hàng loạt từ quy tắc mà chưa ai xem.

## 4. Thay đổi CSDL
Migration `20261217090000_task_obligation_link`: thêm cột `tasks.obligationId` (NULL được), khóa ngoại tới `tax_obligations`, chỉ mục duy nhất từng phần `(organizationId, obligationId, periodId)` còn hiệu lực và một chỉ mục tra cứu. **Chỉ thêm, không sửa/xóa dữ liệu hiện có.** `prisma migrate diff` = không lệch. Sao lưu/khôi phục đã chỉnh thứ tự bảng (nghĩa vụ trước việc).

## 5. Kiểm thử đã chạy thật
- `test/periods-dot7.spec.ts`: **13 test** (phủ nghĩa vụ theo tần suất/hiệu lực/kỳ tùy chọn; nháp/thiếu loại việc/DN khóa/kỳ đóng; xem trước không ghi gì, tạo việc đúng hạn/người/liên kết, chạy lại không trùng; 3 yêu cầu đồng thời → 1 việc; sửa đổi quy tắc; quyền + phạm vi dữ liệu + cô lập tổ chức; lô 500; close-preview + tiến độ; khóa sổ kỳ đóng; mốc deadline ngoài phạm vi). Thêm 1 test sao lưu/khôi phục việc có liên kết nghĩa vụ (đã xác nhận **thất bại với thứ tự bảng cũ**, đạt sau khi sửa).
- Toàn bộ jest: **22 suite passed / 1 skipped; 209 passed / 25 skipped** (opt-in perf bị bỏ qua khi không đặt `PERF=1`).
- Hiệu năng (PERF=1, 1.000 doanh nghiệp, 3.000 nghĩa vụ, 36.000 việc; đo lần 2): phủ nghĩa vụ 229–235 ms; danh sách kỳ kèm tiến độ 19 ms; xem trước đóng kỳ 23 ms; tạo việc xem trước (3.000 ứng viên) 231 ms; **tạo THẬT 500 việc 8,3 giây**; chạy lại không tạo trùng.
- Trình duyệt thật (Chromium): trang nghĩa vụ chọn kỳ, hộp thoại xem trước, tạo 3 việc, lọc "chưa tạo được", mở chi tiết việc thấy nhãn nghĩa vụ; tab kỳ có tiến độ, hộp thoại đóng kỳ; không lỗi console/mạng.
- axe-core: **0 vi phạm** sáng + tối (thêm màn Nghĩa vụ theo kỳ, hộp thoại tạo việc, kỳ kê khai, hộp thoại đóng kỳ). `giao-dien.js d` và `m`: SẠCH. `tsc` api + web sạch; `next build` OK.

## 6. Còn tồn tại / giới hạn (nói thẳng)
- Tạo việc từ nghĩa vụ **không tự chạy theo lịch** (chủ ý); mỗi lần tối đa 500 việc (~8 giây), nhiều hơn phải bấm lại.
- Việc đã tạo **không tự đổi hạn** khi quy tắc đổi; hệ thống chỉ **cảnh báo "lệch hạn"** — người dùng tự quyết sửa.
- Chưa có tạo kỳ/nghĩa vụ hàng loạt từ Excel; chưa có bảng ma trận doanh nghiệp × kỳ.
- Đóng kỳ vẫn một-kỳ-một-lần (chưa đóng cả năm một lượt).
- Hạn nộp phụ thuộc hoàn toàn vào quy tắc + lịch nghỉ/lễ do tổ chức nhập; hệ thống **không** đối chiếu với văn bản pháp luật.
- Quy mô đã đo: 36.000 việc / 3.000 nghĩa vụ; không tuyên bố triệu bản ghi. Firefox/WebKit chưa kiểm.

## 7. Kết nối cần cấu hình
Không có. Ngày nghỉ/lễ: Cài đặt → Hệ thống (nếu muốn hạn dời sang ngày làm việc kế tiếp).
