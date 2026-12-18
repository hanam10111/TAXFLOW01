# TaxFlow V5 – Báo cáo Phase 4–5 (Lần 4): AI/OCR có kiểm soát – lượt chạy, kết quả, văn bản trích xuất, người xác nhận

Ngày: 2026-12-18 · Phase trước: `TAXFLOW-V5-PHASE-3-BAO-CAO.md` (commit `7f295be`)

## Tóm tắt một dòng
Đã làm được: **bảng `ai_jobs` / `ai_results` / `ocr_results`, API chạy–xem–chạy lại–dừng–duyệt, đọc hóa đơn XML (TT78), lấy chữ từ PDF/ảnh qua dịch vụ Python thật (RapidOCR), trang "Trích xuất AI/OCR" và tab AI/OCR trong tài liệu**. Chưa làm: nối TaxAI với công việc/kỳ/doanh nghiệp và chuyển dữ liệu khách của TaxAI sang có `organization_id`; dịch vụ AI/OCR bên ngoài (BLOCKED).

## Đã kiểm tra trước khi làm (yêu cầu 1–4 của bạn)
- Đọc lại báo cáo Phase 3 và các hạn chế đã ghi (RLS chưa làm, TaxAI cách ly tổ chức, phân quyền theo chi nhánh, vai trò khách hàng, hẹn giờ lưu giữ) – **vẫn còn nguyên**.
- Mốc so sánh: **300 đạt / 29 bỏ qua / 0 lỗi**.
- Sao lưu CSDL mẫu `pg_dump -Fc` trước khi đổi cấu trúc (đã kiểm tra số dòng users/companies/tasks/documents/orgs khớp bản trước). Migration **chỉ thêm** 3 bảng, `prisma migrate diff` báo "No difference detected".
- Không xóa/ghi đè dữ liệu thật. Dữ liệu thử do kịch bản trình duyệt tạo đã được đưa vào thùng rác (xóa mềm) và cấu hình AI của tổ chức mẫu trả về mặc định (tắt).
- Chạy lại toàn bộ kiểm thử cũ sau khi sửa.

## 1. Những phần đã kiểm tra
Module tài liệu (tải lên, phiên bản, phạm vi dữ liệu, mã băm), module công cụ Python (giao thức `jobs/<id>/request.json` – `status.json`), cài đặt theo tổ chức, sao lưu/khôi phục, bộ quét cách ly tổ chức tự động (`tenant-sweep`), giao diện tài liệu và thanh menu.

## 2. Những phần đã sửa
| Vấn đề | Cách sửa |
|---|---|
| Huy hiệu số thông báo ở chế độ tối có độ tương phản 3,18:1 (dưới 4,5:1), lộ ra khi có thông báo chưa đọc | Chữ tối trên nền đỏ nhạt ở chế độ tối (`components/shell.tsx`) |
| Kịch bản trình duyệt thử không dọn được dữ liệu (phiên đăng nhập cũ bị thu hồi khi trình duyệt đăng nhập lại) | Đăng nhập lại trước khi dọn và kiểm tra kết quả dọn |

## 3. Những phần đã thêm
- **CSDL:** `ai_jobs`, `ai_results`, `ocr_results` (khóa ngoại ghép theo tổ chức, có trong sao lưu).
- **API:** `GET ai/settings|usage|providers|jobs|jobs/:id`, `POST documents/:id/ai-jobs`, `POST ai/jobs/:id/retry|cancel`, `POST ai/results/:id/review`, `GET documents/:id/ocr-text`; cấu hình `PUT settings/ai`.
- **Kiểm soát:** mặc định TẮT; hạn mức lượt/tháng; giới hạn dung lượng; giới hạn tác vụ OCR đồng thời; kiểm tra mã băm tệp trong kho; dùng lại kết quả của cùng một tệp; hết hạn chờ → báo lỗi; ghi nhật ký kiểm toán.
- **Đọc hóa đơn XML (TT78):** trích số/ký hiệu/ngày/người bán–mua/MST/dòng hàng/tổng; kiểm tra số học và MST; từ chối XML có `DOCTYPE/ENTITY`, quá 5 MB.
- **Lấy chữ PDF/ảnh:** PDF có lớp chữ lấy thẳng (độ tin cậy 100%); bản quét/ảnh dùng RapidOCR; không có công cụ hoặc không đọc được thì **báo trống và cảnh báo, không bịa chữ**.
- **Trích trường hóa đơn từ văn bản PDF/ảnh:** bằng quy tắc, **độ tin cậy ≤ 60%**, mọi trường đánh dấu "cần đối chiếu", không trích dòng hàng.
- **Người xác nhận:** duyệt nguyên trạng / sửa rồi duyệt / từ chối (có lý do); chỉ một lần; giữ cả dữ liệu máy đọc và bản đã sửa.
- **Giao diện:** trang `/ai` (hạn mức, cấu hình, nhà cung cấp, danh sách có lọc và tự cập nhật, chi tiết, xem văn bản, duyệt/sửa/từ chối) và tab "AI/OCR" trong chi tiết tài liệu; menu "Trích xuất AI/OCR".
- **Python:** chế độ `ocr` mới (`tools_service/ocr.py`).

## 4. Chức năng đang chạy thật (có bằng chứng kiểm thử)
Toàn bộ mục 3. Đã chạy thật: đọc XML, dịch vụ Python (ca kiểm thử API gọi `run_job` thật), nhận dạng chữ trong ảnh bằng RapidOCR thật, thao tác trên trình duyệt thật.

## 5. Chức năng còn dữ liệu mẫu / mô phỏng
Không có chức năng giả lập. Dịch vụ AI/OCR bên ngoài chỉ là **chỗ cắm bị khóa** (trả 409), không có kết nối giả. Trong kiểm thử API, trạng thái "đang chạy/hoàn tất" của tác vụ OCR được dựng bằng cách ghi tệp trạng thái vào thư mục tác vụ để thử vòng đời; riêng một ca chạy dịch vụ Python thật.

## 6. API đã kết nối
Các endpoint ở mục 3; giao diện dùng đủ: usage, settings, providers, jobs (list/get/retry/cancel), review, ocr-text, tạo lượt chạy.

## 7. API chưa kết nối
OCR đám mây, mô hình ngôn ngữ bên ngoài (BLOCKED – cần khóa API, hợp đồng xử lý dữ liệu, cấu hình theo tổ chức). Kiểm tra chữ ký số XML và đối chiếu hóa đơn với cơ quan thuế: chưa làm.

## 8. Bảng dữ liệu
Mới: `ai_jobs`, `ai_results`, `ocr_results`. Quan hệ ngược thêm vào `Organization`, `Document`. Bổ sung 3 bảng vào sao lưu/khôi phục.

## 9. Kiểm thử đã chạy
| Bộ | Kết quả |
|---|---|
| Jest toàn bộ API (`--runInBand`) | **308 đạt / 29 bỏ qua / 0 lỗi** (mốc trước 300 + 8 ca mới) |
| `ai-v5.spec.ts` | 8/8: mặc định tắt và cấu hình; XML hợp lệ, dùng lại/chạy lại, văn bản; XML sai tổng/MST; DOCTYPE/quá dung lượng; duyệt/sửa/từ chối, 403/400/409, nhật ký; quyền, phạm vi dữ liệu, tổ chức khác 404, nhà cung cấp ngoài 409, hạn mức; vòng đời OCR (chờ→chạy→xong, lỗi, chạy lại, dừng, hết hạn) và một ca Python thật |
| Python `tests.test_ocr` + `tests.test_service` | 10/10 OK (gồm nhận dạng ảnh thật) |
| Trình duyệt thật `e2e/v5-phase45.js` | **16/16** sáng; 14/14 tối và 14/14 mobile (trước khi thêm 2 bước dọn dữ liệu); axe sạch |
| `e2e/truy-cap.js` (axe mọi trang) | sạch ở chế độ sáng và tối |
| `tsc --noEmit` API + web, `next build` | thành công (có trang `/ai`) |
| Quét bí mật (`apps/api/test`, `apps/web/e2e`, mã nguồn) | SẠCH |

## 10. Kết quả
Đạt các mục tiêu đã nêu ở mục 3. Không có bài kiểm thử cũ nào hỏng.

## 11. Lỗi còn tồn tại
- Trích trường hóa đơn từ PDF/ảnh chỉ là gợi ý bằng quy tắc, **không đọc dòng hàng**; chất lượng phụ thuộc chất lượng bản quét.
- Chữ ký số của hóa đơn XML và việc hóa đơn có tồn tại ở cơ quan thuế **chưa được kiểm tra** (luôn hiện cảnh báo).
- Quyền `ai:use` dùng chung cho trợ lý theo quy tắc và trích xuất AI/OCR; nhãn quyền vẫn là "Dùng trợ lý AI".
- Hạn mức chỉ đếm lượt theo tháng, **chưa tính phí** (Phase 6–7).
- Tìm kiếm tài liệu theo tên tệp có dấu gạch ngang trong ô tìm kiếm thông minh không khớp ở môi trường thử (phát hiện khi viết kiểm thử; chưa điều tra, không thuộc Phase này).
- Tồn đọng từ trước: Postgres RLS chưa làm; phân quyền theo chi nhánh; vai trò "Khách hàng doanh nghiệp"; hẹn giờ lưu giữ.

## 12. Rủi ro
- **R4 (vẫn mở):** TaxAI dùng SQLite, chưa có `organization_id`; chỉ nên triển khai cho **một** tổ chức.
- OCR là công việc nặng CPU: cần dịch vụ công cụ chạy riêng và đủ tài nguyên (đã có giới hạn đồng thời và thời gian chờ).
- Người dùng có thể duyệt nhầm kết quả sai: hệ thống buộc đối chiếu/ghi chú với kết quả suy đoán nhưng không thay được người kiểm tra.
- Tệp tải lên là dữ liệu không tin cậy: XML bị chặn `DOCTYPE/ENTITY`, giới hạn dung lượng, PDF/ảnh xử lý trong tiến trình Python tách riêng.

## 13. Việc cần môi trường ngoài
Khóa API và hợp đồng xử lý dữ liệu cá nhân nếu muốn dùng OCR/LLM đám mây; máy chủ đủ CPU cho OCR; dịch vụ công cụ chạy kèm.

## 14. Trạng thái nghiệm thu
| Hạng mục | Nhãn |
|---|---|
| AiJob / AiResult / OcrResult + API + nhật ký + sao lưu | **DONE** (có kiểm thử) |
| OCR vào luồng Tài liệu (adapter nội bộ) + giao diện | **DONE** |
| Đọc hóa đơn XML TT78 | **DONE** (không kiểm chữ ký số) |
| Trích trường hóa đơn từ PDF/ảnh | **PARTIAL** (gợi ý ≤ 60%, không có dòng hàng) |
| Người xác nhận kết quả | **DONE** |
| Nhà cung cấp AI/OCR bên ngoài | **BLOCKED** |
| Nối TaxAI với công việc/kỳ/doanh nghiệp | **NOT STARTED** |
| Chuyển dữ liệu khách của TaxAI sang có `organization_id` | **NOT STARTED** |
| Postgres RLS | **NOT STARTED** |

Đề xuất tiếp theo: Lần 5 (Phase 6–7: gói dịch vụ, thanh toán, cổng khách hàng, helpdesk), hoặc làm trước cách ly TaxAI/RLS nếu cần triển khai nhiều tổ chức.
