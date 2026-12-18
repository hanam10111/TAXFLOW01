# TaxFlow V4 – Báo cáo Đợt 8: Tài liệu (Documents)

Ngày: 16/12/2026. Làm trên nền commit `b7ad129` (Bù Đợt 4–7).

## 1. Kiểm tra (audit) đầu đợt – lỗi tìm thấy

Mỗi lỗi dưới đây được **viết test trước, chạy trên mã cũ và thấy test thất bại**, rồi mới sửa (với toàn bộ `apps/api/src` cũ, `documents-dot8.spec.ts` thất bại 10/12; sau khi sửa: 12/12 đạt).

| # | Lỗi (mã cũ) | Hậu quả | Đã sửa |
|---|---|---|---|
| 1 | Kỳ đã **đóng** vẫn cho tải lên / thêm phiên bản / sửa / xóa / chuyển tài liệu | Hồ sơ của kỳ đã khóa sổ vẫn bị thay đổi | Chặn bằng 409 (kể cả khi chuyển *sang* kỳ đóng); mở lại kỳ thì làm lại được |
| 2 | Doanh nghiệp bị **khóa** chỉ bị chặn ở tải lên; sửa/xóa/xác nhận vẫn chạy | Khóa DN không có tác dụng với tài liệu | API chặn 403 ở mọi thao tác ghi |
| 3 | `reject` (quyền `document:confirm`) xóa mềm được tài liệu **đã xác nhận** | Người chỉ có quyền xác nhận vượt qua quyền `document:delete` | `reject` chỉ cho tài liệu đang chờ xác nhận, còn lại 409 |
| 4 | Gợi ý phân loại lộ **tên/ID doanh nghiệp ngoài phạm vi** của nhân viên | Lộ dữ liệu giữa các nhóm | Lọc gợi ý theo phạm vi dữ liệu ở danh sách và chi tiết |
| 5 | Tổng dung lượng một lần tải lên không giới hạn (tới 300 file × 100 MB nằm trong RAM) | Có thể làm tràn bộ nhớ máy chủ | Giới hạn theo `Content-Length`: `MAX_UPLOAD_BATCH_MB` (mặc định 300 MB) → 413; giao diện tự chia lô ≤50 file / ≤250 MB |
| 6 | `periodId` gửi lên có thể khác kỳ của công việc đang gắn | Tài liệu nằm sai kỳ so với việc | 400 "Kỳ đã chọn không khớp…" |
| 7 | Khôi phục từ thùng rác một tài liệu đã bị từ chối để lại tài liệu "ma" không hiện ở đâu | Mất dấu tài liệu | Khôi phục về trạng thái *Cần xác nhận*; có kiểm tra phạm vi dữ liệu khi khôi phục |

**Hai điểm tôi nghi nhưng test cho thấy mã cũ đã đúng** (không tính là lỗi, vẫn giữ test): đổi sang loại bắt buộc kỳ mà thiếu kỳ → đã trả 400 nhờ ràng buộc CSDL; khôi phục thùng rác ngoài phạm vi → đã bị 403/404 (tôi chỉ bổ sung kiểm tra rõ ràng ở tầng ứng dụng).

## 2. Tính năng mới

**API** (`/documents/...`): `GET stats` (tổng, chờ xác nhận, phiên bản, dung lượng, tải 7 ngày, theo loại – theo phạm vi dữ liệu) · `POST bulk` (xóa / xác nhận / đổi loại-kỳ; theo danh sách ≤500 id hoặc "tất cả theo bộ lọc" ≤2.000; quyền kiểm tra **từng hành động**; trả danh sách dòng lỗi + lý do; ghi nhật ký) · `POST download-zip` (≤100 tài liệu, theo thư mục từng DN, tự đánh số tên trùng, chỉ file được phép xem, giới hạn `MAX_ZIP_MB` mặc định 200) · `POST :id/versions/:n/restore` (tạo phiên bản **mới** giống bản cũ, lịch sử cũ giữ nguyên) · `GET :id/activity`.

**Giao diện** (`/documents`): thẻ thống kê (bấm "Cần xác nhận" để lọc) · sắp xếp theo tên / DN / ngày · chọn nhiều dòng + thanh thao tác hàng loạt (Tải ZIP, Xác nhận, Đổi loại/kỳ, Xóa) có hộp thoại kết quả liệt kê dòng lỗi · hộp chi tiết 4 tab: **Thông tin** (sửa tên, mô tả, loại, kỳ) · **Phiên bản** (khôi phục) · **Xem trước** (PDF, ảnh) · **Lịch sử**. Trình tải lên tự chia lô.

## 3. Thay đổi hành vi (cần biết)
- Kỳ đã đóng / DN bị khóa / việc đã khóa → **không** thay đổi được tài liệu thuộc về chúng (trước đây được).
- "Từ chối" chỉ dùng cho tài liệu đang chờ xác nhận; muốn bỏ tài liệu đã xác nhận phải dùng "Xóa" (quyền `document:delete`).
- Biến môi trường mới (tùy chọn): `MAX_UPLOAD_BATCH_MB`, `MAX_ZIP_MB`.

## 4. CSDL
**Không đổi** (không migration mới).

## 5. Đã kiểm thử thật
| Hạng mục | Kết quả |
|---|---|
| `tsc` API và web | sạch |
| Jest toàn bộ | **238 đạt, 0 lỗi**, 26 bỏ qua (bài đo hiệu năng chạy theo yêu cầu) |
| `documents-dot8.spec.ts` (mới) | 12/12 – kỳ đóng, DN khóa, từ chối, rò gợi ý, lệch kỳ-việc, khôi phục phiên bản, hàng loạt (quyền, lỗi từng dòng, theo bộ lọc), ZIP, thống kê, 413, thùng rác |
| Trình duyệt thật (Playwright, Chromium) | thống kê, chọn nhiều + ZIP tải về, 3 hộp thoại hàng loạt, sửa mô tả, khôi phục phiên bản, xem trước ảnh, lịch sử, **tải lên 2 file qua giao diện** – không lỗi console/mạng |
| Trợ năng axe-core | **0 vi phạm sáng và tối** trên 10 màn tài liệu mới. Lần quét đầu bắt được 2 lỗi thật (nhãn "CẦN XÁC NHẬN" thiếu tương phản 4,3:1; danh sách lịch sử sai cấu trúc) – đã sửa |
| Bố cục `giao-dien.js` desktop + mobile | sạch |
| `next build` | thành công |
| Quét bí mật thư mục test | sạch |

**Một lỗi test có sẵn từ trước, được sửa ở đợt này:** `documents.spec.ts` thỉnh thoảng thất bại (phát hiện trùng) vì thư viện zip ghi giờ hiện tại vào file thử; hai lần dựng cách nhau qua mốc 2 giây cho nội dung khác nhau. Đã dựng một lần và dùng lại. Đây là lỗi của bài test, không phải của hệ thống.

### Hiệu năng đo thật (Postgres cục bộ, 20.000 tài liệu + 1.000 DN + 36.000 việc; lần gọi thứ hai)
| Thao tác | ms |
|---|---|
| Danh sách trang 1 / trang 700 / lọc chờ xác nhận / tìm tên | 11 / 21 / 8 / 12 |
| Sắp theo tên | 24 |
| Danh sách nhân viên (bị giới hạn phạm vi) | 24 |
| Thống kê (admin / nhân viên) | 17 / 34 |
| Hàng loạt THẬT: xóa mềm ~1.000 tài liệu theo bộ lọc | 4.108 |
| ZIP 60 tệp thật (~1,2 MB) | 56 |

Đây là số đo trên máy thử, một người dùng, không phải thử tải đồng thời; không dùng để cam kết quy mô triệu bản ghi.

## 6. Giới hạn còn lại (nói thẳng)
- Chưa có tìm kiếm **trong nội dung file**; chỉ tìm theo tên/mô tả/loại.
- File `.xls` cũ (OLE) không dò được macro; `.xlsx/.docx` thì có.
- Hàng loạt tài liệu **không có "xem trước tác động"** (khác công việc/DN); bù lại là xóa mềm, khôi phục được từ thùng rác.
- ZIP dựng trong bộ nhớ (≤200 MB, ≤100 tài liệu mỗi lần); tải lên gộp tối đa 300 MB/lần gửi.
- Xuất danh sách tài liệu vẫn cắt ở 50.000 dòng.
- Xem trước PDF dùng trình xem PDF của trình duyệt (trong khung iframe đọc blob; nội dung đã kiểm tra bằng chữ ký file). **Chưa kiểm chứng PDF bằng trình duyệt tự động** (Chromium không đầu không dựng PDF); ảnh thì đã kiểm.
- Chỉ kiểm thử trên Chromium; Firefox/WebKit chưa thử được trong môi trường này.
- Đợt 8 chưa làm: quy trình duyệt tài liệu nhiều bước (thuộc Đợt 9 – Workflow & phê duyệt), OCR/trích xuất nội dung mới.
