# TaxFlow V5 – Báo cáo Phase 3 (Lần 3): Chi nhánh, vai trò mẫu, bản sao hồ sơ trước khi xóa, căn cứ pháp lý của mốc hạn

Ngày: 2026-12-17 · Commit: xem `git log` (dòng "V5 Phase 3") · Phase trước: `TAXFLOW-V5-PHASE-1-2-BAO-CAO.md` (commit `76aac39`)

## Tóm tắt một dòng
Đã làm được: **quản lý chi nhánh/đơn vị phụ thuộc của từng doanh nghiệp, 4 vai trò mẫu mới, tải bản sao hồ sơ (ZIP có mã kiểm tra) trước khi xóa doanh nghiệp, và bắt buộc ghi căn cứ pháp lý cho hạn luật định** — có API, giao diện và kiểm thử. **Chưa làm:** phân quyền theo từng chi nhánh, vai trò "Khách hàng doanh nghiệp", thời hạn lưu giữ/tự xóa cấu hình được, Postgres RLS.

## Đã kiểm tra trước khi làm (yêu cầu 1–4 của bạn)
- Đọc lại báo cáo Phase 1–2 và các hạn chế đã ghi (RLS, TaxAI, chuyển tổ chức, giao diện quản trị nền tảng, quyền hỗ trợ) — **vẫn còn nguyên, không thuộc phạm vi Phase 3** (xem mục 11).
- Mốc so sánh trước khi làm: **293 đạt / 29 bỏ qua / 0 lỗi**.
- Sao lưu CSDL mẫu `pg_dump -Fc` trước khi đổi cấu trúc; migration **chỉ thêm** (bảng mới + 4 cột mới cho `deadlines`), không sửa/xóa dữ liệu; `prisma migrate diff` báo "No difference detected".
- Không xóa dữ liệu thật: xóa doanh nghiệp vẫn là xóa mềm (Thùng rác); hạn luật định cũ thiếu căn cứ **được gắn cờ, không bị xóa**; vai trò đang dùng không bị sửa.
- Chạy lại **toàn bộ** kiểm thử cũ sau khi sửa.

## 1. Những phần đã kiểm tra
Module doanh nghiệp (CRUD, liên hệ, gộp MST, khóa, thùng rác), phân quyền/vai trò hệ thống, module hạn (deadline, lịch), nhập Excel, sao lưu, quét tự động cách ly tổ chức (`tenant-sweep` nay quét 139 route × 31 ID = 4309 lượt gọi, tự bao phủ route mới).

## 2. Những phần đã sửa
| Vấn đề | Cách sửa |
|---|---|
| Hạn luật định có thể tạo mà không nói dựa trên điều luật nào | Bắt buộc `legalBasis` (400 nếu thiếu); dữ liệu cũ thiếu căn cứ được gắn cờ, không xóa |
| Xóa doanh nghiệp không cho xem hậu quả/không có bản lưu | Xem trước số lượng dữ liệu liên quan + ZIP bản sao hồ sơ; giao diện bắt tải (hoặc xác nhận không cần) |
| Mô tả vai trò "Quản lý" mơ hồ | Ghi rõ "Trưởng nhóm" (quyền không đổi) |
| 3 bộ test cũ (`deadlines`, `deadlines-dot10`, `imports`) tạo hạn luật định không căn cứ | Cập nhật theo quy tắc mới (thay đổi có chủ ý, ghi ở CHANGELOG) |
| Gộp doanh nghiệp trùng MST bỏ sót chi nhánh | Chi nhánh chuyển sang bản giữ lại, mã trùng được đánh lại (`CN001-2`) |
| Lỗi do chính tôi phát hiện khi chạy trình duyệt thật: nút "Đóng chi nhánh" gửi thiếu tên nên bị từ chối | Sửa giao diện gửi đủ trường |

## 3. Những phần đã thêm
- **Chi nhánh** (`company_branches`): mã tự sinh `CN001…`; loại (chi nhánh, VPĐD, địa điểm kinh doanh, kho, nhà máy, khác); MST đơn vị phụ thuộc 13 số (10 số đầu = MST doanh nghiệp; không trùng trong tổ chức); đóng/mở lại (tự ghi ngày đóng); xóa mềm; nhật ký; có trong sao lưu; gộp DN chuyển chi nhánh.
- **Vai trò mẫu V5:** `ACCOUNTANT`, `DATA_ENTRY`, `INTERNAL_AUDITOR`, `REPORT_VIEWER`; tổ chức mới có sẵn, tổ chức cũ bấm nút **Cài vai trò mẫu còn thiếu**.
- **Bản sao hồ sơ trước khi xóa:** `delete-preview` + `archive` (ZIP gồm `ho-so.json`, `cong-viec.xlsx`, `tai-lieu.xlsx`, file tài liệu gốc nếu ≤ `MAX_ARCHIVE_MB`, `README.txt`, `SHA256SUMS.txt`); ghi nhật ký.
- **Căn cứ pháp lý của mốc hạn:** `legalBasis`, `legalSourceUrl` (http/https), dấu "đã đối chiếu nguồn" (mất dấu khi sửa căn cứ/liên kết); hiện ở lịch, hồ sơ doanh nghiệp; nhập Excel có thêm 2 cột.
- Giao diện: tab **Chi nhánh**; hộp thoại xóa doanh nghiệp mới; ô căn cứ/nguồn/đối chiếu ở form hạn; nhãn "Chưa ghi căn cứ pháp lý"; nút cài vai trò mẫu.

## 4. Chức năng đang chạy thật (có bằng chứng kiểm thử)
Tất cả mục 3 ở API và giao diện (xem mục 9–10). Bản ZIP được tạo và kiểm tra thật (mã băm khớp từng file).

## 5. Chức năng còn dữ liệu mẫu / mô phỏng
Không có chức năng mô phỏng mới. Dữ liệu demo `taxflow_ui` chỉ chứa dữ liệu thử do kịch bản trình duyệt tạo và **đã dọn lại** (chi nhánh/hạn thử bị xóa mềm).

## 6. API đã kết nối
`GET/POST companies/:id/branches`, `PUT/DELETE companies/:id/branches/:branchId`, `GET companies/:id/delete-preview`, `GET companies/:id/archive`, `POST roles/install-templates`, `POST/PUT deadlines` (thêm `legalBasis`, `legalSourceUrl`, `verifySource`); cột mới trong nhập Excel mốc hạn. Tất cả đều được giao diện gọi.

## 7. API chưa kết nối
Không có API mới nào chưa được giao diện dùng, trừ tùy chọn `archive?files=false` (chỉ hồ sơ, không kèm file gốc) — giao diện hiện luôn tải bản đầy đủ (nếu ≤ giới hạn).

## 8. Bảng dữ liệu
Mới: `company_branches`. Đổi: `deadlines` (+`legalBasis`, `legalSourceUrl`, `sourceVerifiedAt`, `sourceVerifiedById`). Migration `20261221090000_v5_phase3_branches_legal_source` (chỉ thêm). Hoàn tác: khôi phục từ sao lưu (không có migration "down").

## 9–10. Kiểm thử đã chạy và kết quả (số liệu thật từ lần chạy cuối)
| Kiểm thử | Kết quả |
|---|---|
| Toàn bộ Jest (API, 30 bộ: 29 chạy + 1 bỏ qua) | **300 đạt / 29 bỏ qua / 0 lỗi** (trước đó 293; +7 test mới) |
| `phase3-v5.spec.ts` (7 ca): chi nhánh CRUD/MST/đóng-mở/nhật ký; phân quyền, cách ly tổ chức, DN bị khóa, gộp DN; cài vai trò mẫu (không trùng, không đè vai trò sẵn có); quyền thực tế của 4 vai trò; xem trước + ZIP + mã băm + nhật ký + phân quyền + cách ly; luật định bắt buộc căn cứ; dữ liệu cũ gắn cờ + nhập Excel | 7/7 đạt |
| `tenant-sweep` (4309 lượt gọi chéo tổ chức, tự phủ route mới) | Đạt |
| Trình duyệt thật `e2e/v5-phase3.js` (18 bước: thêm chi nhánh + MST sai bị từ chối, đóng, hộp thoại xóa + tải ZIP, hạn luật định thiếu căn cứ bị từ chối rồi lưu được, cài vai trò mẫu; axe + cuộn ngang) | **18/18 ở sáng, tối và mobile** |
| `e2e/truy-cap.js` (axe toàn bộ màn hình, sáng) | Sạch |
| `tsc --noEmit` API và web; `next build` | Sạch / thành công |
| Quét bí mật trên `apps/api/test`, `apps/web/e2e` | SẠCH (chỉ các mục "bỏ qua có lý do" đã có từ trước) |

**Lưu ý trung thực về lần chạy:** lần đầu có 2 ca test API FAIL do lỗi của chính bài test (tạo DN trùng MST đúng định dạng nên vướng ràng buộc duy nhất; gọi nhầm đường dẫn báo cáo; kỳ vọng sai việc kế toán viên tự giao việc) — đã sửa bài test, không sửa hành vi. Ở trình duyệt thật, vài lần FAIL do bộ chọn của kịch bản và 1 lỗi thật của giao diện (nút "Đóng chi nhánh" thiếu tên, đã sửa); 1 ca axe `color-contrast` ở hộp thoại xóa do thông báo toast còn hiện lúc quét (kịch bản đã chờ toast tắt; quét riêng hộp thoại không thấy lỗi).

## 11. Lỗi / hạn chế còn tồn tại
1. **Phân quyền theo từng chi nhánh: chưa làm** — chi nhánh hiện là thông tin của doanh nghiệp; chưa có phạm vi dữ liệu theo chi nhánh và chưa gắn công việc/tài liệu vào chi nhánh (`Task.branchId`). **NOT STARTED.**
2. **Vai trò "Khách hàng doanh nghiệp"** chưa tạo — cần cổng khách hàng (Phase 7).
3. **Thời hạn lưu giữ/tự xóa vĩnh viễn cấu hình được: chưa có.** Hiện xóa doanh nghiệp = Thùng rác, giữ vô thời hạn, không tự xóa. Bản sao ZIP không được lưu trên máy chủ (chỉ tải về máy người dùng).
4. Bản sao hồ sơ: khi tổng file > `MAX_ARCHIVE_MB` chỉ có hồ sơ + Excel (README ghi rõ); ZIP dựng trong bộ nhớ nên doanh nghiệp rất lớn cần tăng RAM hoặc dùng `files=false`.
5. Căn cứ pháp lý là **văn bản người dùng nhập**; hệ thống chỉ kiểm tra có/không và liên kết hợp lệ, **không tự kiểm chứng nội dung điều luật** (dấu "đã đối chiếu" là xác nhận của người dùng).
6. Mốc luật định cũ không căn cứ vẫn tồn tại (có gắn cờ) cho tới khi người dùng bổ sung; chưa có màn hình liệt kê riêng để xử lý hàng loạt.
7. Vẫn còn từ Phase 1–2: **Postgres RLS (NOT STARTED)**, **cách ly tổ chức trong TaxAI/SQLite (NOT STARTED)**, chuyển tổ chức không cần đăng nhập lại, giao diện quản trị nền tảng, quyền hỗ trợ có thời hạn.

## 12. Rủi ro
- Tải bản sao chứa dữ liệu khách hàng ra máy cá nhân: quyền `company:export` kiểm soát và có nhật ký, nhưng sau khi tải thì ngoài tầm kiểm soát của hệ thống.
- Bắt buộc căn cứ pháp lý khiến thao tác nhập hạn luật định cũ/nhập Excel cũ **bị từ chối** nếu thiếu cột mới (có thông báo rõ); tích hợp bên ngoài đang gọi `POST /deadlines` loại STATUTORY cần bổ sung `legalBasis`.
- Vai trò mẫu cài ở tổ chức cũ có thể trùng ý nghĩa với vai trò tự tạo (khác `key`); không tự gộp.

## 13. Việc cần môi trường bên ngoài
Không có yêu cầu mới. Tùy chọn: đặt `MAX_ARCHIVE_MB` theo dung lượng máy chủ.

## 14. Trạng thái nghiệm thu (theo nhãn V5)
| Hạng mục | Nhãn | Bằng chứng |
|---|---|---|
| Chi nhánh/đơn vị phụ thuộc theo doanh nghiệp | **DONE** | `phase3-v5.spec.ts`, e2e 18/18 |
| Vai trò mẫu Kế toán viên / Nhập liệu / Kiểm soát nội bộ / Chỉ xem báo cáo | **DONE** | test quyền thực tế + cài đặt idempotent |
| Vai trò mẫu "Khách hàng doanh nghiệp" | **NOT STARTED** (Phase 7) | — |
| Xuất bản sao hồ sơ trước khi xóa | **DONE** | ZIP + mã băm + nhật ký + e2e |
| Thời hạn lưu giữ / tự xóa cấu hình được | **NOT STARTED** | xóa mềm giữ vô thời hạn |
| Ghi nguồn pháp lý vào quy tắc hạn (mốc hạn) | **DONE** | test + e2e |
| Ghi nguồn pháp lý vào quy tắc **nghĩa vụ thuế** (`TaxObligation`) | **PARTIAL** | cột `legalBasis` đã có từ V4; chưa bắt buộc/chưa có dấu đối chiếu |
| Phân quyền & gắn việc theo chi nhánh | **NOT STARTED** | — |
| Postgres RLS · cách ly TaxAI | **NOT STARTED** | từ Phase 1–2 |
