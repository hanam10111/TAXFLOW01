# TAXAI ENTERPRISE V2.0 — Báo cáo Giai đoạn 1 (Audit) và Đợt 1 (Legal Data Core)

Ngày lập: 15/12/2026. Phạm vi: TaxAI nhúng trong TaxFlow (`apps/tools/vendor/taxai` + `apps/tools/tools_service`).
**Trạng thái tổng thể V2.0: CHƯA HOÀN THÀNH.** Mới xong Đợt 1; Đợt 2–5 chưa làm (xem mục 6). Không được gọi đây là "V2.0 hoàn chỉnh".

## 1. Bản đồ hệ thống hiện có (audit)

| Thành phần | Hiện trạng |
|---|---|
| Backend | Flask một tệp `app.py` (702 dòng), SQLite (≈100 MB), FTS5 + TF-IDF (không có embedding), AI qua Gemini (tuỳ chọn) |
| Dữ liệu pháp luật | 97 văn bản (21 Luật, 5 Nghị quyết, 37 Nghị định, 34 Thông tư), 2.757 điều, 9.830 khoản, 5.904 đoạn tìm kiếm |
| Công thức (`calc.py`) | GTGT khấu trừ, TNDN, tiền chậm nộp, khấu hao, dự phòng… Tự đối chiếu tham số với nguyên văn trong CSDL trước khi tính (điểm tốt, giữ lại) |
| Biểu mẫu | 8 file Excel mẫu; **không có** danh mục tờ khai (`forms_index.json` không tồn tại), không có Form Builder, không xuất PDF/XML |
| Học tập | Bảng có sẵn nhưng rỗng (0 khóa học, 0 bài, 0 câu hỏi trong CSDL; bộ câu hỏi nằm ở `questions.json`) |
| Tài khoản | Do TaxFlow quản lý (SSO); role `user` / `data_admin` |

### Phát hiện về dữ liệu (đo trên CSDL thật)
1. **Cả 97/97 văn bản đang "Chưa xác minh"**; `verified_at` rỗng ở mọi văn bản.
2. **Cả 97/97 văn bản lấy từ một trang tổng hợp thương mại (baocaotaichinh.vn)**, không phải cơ quan nhà nước; ghi chú nguồn nói rõ "chưa đối chiếu Công báo / CSDL quốc gia".
3. Không có quan hệ sửa đổi/thay thế nào (`document_relationships` = 0), không có lịch sử phiên bản (`document_versions` = 0).
4. 26/97 văn bản thiếu ngày hiệu lực, 1 thiếu ngày ban hành; 2 văn bản có ngày hiệu lực trước ngày ban hành (có thể hồi tố, cần đối chiếu).
5. Số trang: cả 97 văn bản đều `page_start = page_end = 1` ⇒ số trang trong trích dẫn **không đáng tin**.
6. 6 điều không có đoạn tìm kiếm (không tìm thấy/không trích dẫn được); 6 điều nội dung rất ngắn; 4 văn bản có tổng nội dung các điều lệch nhiều so với toàn văn.
7. Không phát hiện: trùng số hiệu, sai định dạng số hiệu, thiếu số điều trong dãy, ký tự lỗi, đoạn mồ côi, chỉ mục tìm kiếm lệch.
8. 8 văn bản được viện dẫn trong tiêu đề nhưng chưa có trong CSDL.

### Hạn chế kiến trúc (cho các đợt sau)
* `calc.py` dùng `float` thay vì `Decimal`; tham số (biểu thuế, mức giảm trừ…) viết cứng trong mã, không có phiên bản theo thời gian; chưa kiểm tra ngày hiệu lực theo kỳ tính thuế (chính mã đã ghi chú điều này).
* Chưa có Formula Registry / lịch sử công thức / người phê duyệt.
* Chưa có catalog tờ khai, phiên bản biểu mẫu, Form Builder, xuất PDF/XML.
* AI là truy xuất + giải thích bằng một LLM duy nhất; chưa có các Agent chuyên môn.

## 2. Đã làm trong Đợt 1

**Mã nguồn:** `apps/tools/tools_service/legal_core/` (migrations, effect, relations, quality, api, cli) + giao diện `vendor/taxai/static/legal-v2.js` (menu mới **Pháp lý**).

| Hạng mục | Nội dung |
|---|---|
| Migration an toàn | Tự chạy khi khởi động. Trước khi sửa: sao lưu nóng bằng SQLite backup + kiểm tra toàn vẹn + so số bản ghi; áp dụng trong một giao dịch; sau đó đối chiếu lại số bản ghi, lệch thì **hoàn tác toàn bộ**. Có lệnh khôi phục (`cli restore`). Dữ liệu cũ không bị sửa (đã kiểm: băm SHA-256 toàn bộ nguyên văn các điều trước/sau giống hệt) |
| Cột/bảng mới | `verification_state`, `official_source_url/name`, `verified_by` trên văn bản; `basis/evidence/article_ref/verified_by` trên quan hệ; `legal_effect_periods` (giai đoạn hiệu lực, chỉ thêm — không sửa đè), `legal_article_baseline` (mốc chốt nguyên văn), `legal_relationship_rejections`, `legal_dq_runs/issues` |
| Hiệu lực theo thời điểm | Tra cứu một văn bản hoặc cả danh mục tại **ngày bất kỳ**. Thiếu dữ liệu ⇒ "Không xác định được" (không đoán). Chỉ quan hệ **đã xác nhận** mới đổi kết quả; thay thế một phần (phụ lục/điều) không làm văn bản mất hiệu lực toàn bộ; khoảng trống giữa các giai đoạn không tự lấp. Dòng thời gian và so sánh hai điều theo từ |
| Quan hệ văn bản | Gợi ý **chỉ từ số hiệu viết rõ trong tiêu đề** (Sửa đổi / Thay thế (kể cả phụ lục) / Hướng dẫn thi hành / Viện dẫn), kèm trích đoạn tiêu đề làm bằng chứng, luôn `CHƯA XÁC MINH`. Sinh ra 32 gợi ý; 8 số hiệu viện dẫn chưa có trong CSDL được báo thiếu, **không bịa**. Người có thẩm quyền xác nhận/từ chối (từ chối được ghi nhớ) |
| Xác minh văn bản | Chỉ gán trạng thái hiệu lực khi có nguồn chính thức (vbpl.vn, *.gov.vn, chinhphu.vn, quochoi.vn; so khớp tên miền chặt, chống giả mạo `evilvbpl.vn`…). Hệ thống **không tự đối chiếu được** với nguồn: người dùng phải tích cam kết "đã đối chiếu", việc này vào nhật ký. Đường tắt của giao diện cũ cũng bị chặn (HTTP 409) |
| Data Quality Engine | 36 loại kiểm tra (trùng/định dạng số hiệu, ngày, thứ tự ngày, thiếu hiệu lực, nguồn không chính thức, trạng thái mâu thuẫn, sắp hết hiệu lực, thiếu/trùng điều, độ phủ nội dung, phụ lục, ký tự lỗi, số trang, chỉ mục, đoạn trích có đúng nguyên văn không, nguyên văn bị đổi so với mốc chốt, quan hệ treo/vòng lặp, văn bản viện dẫn còn thiếu). Lỗi lưu bền vững; tự "resolved" khi hết; "chấp nhận" bắt buộc có lý do, **lỗi critical không được bỏ qua**. Báo cáo `.md` tải được |

Kết quả quét CSDL thật: critical 0, error 6, warning 234, info 57; 0/97 văn bản đã xác minh nguồn chính thức.

## 3. Báo cáo kiểm thử (chỉ ghi PASS khi đã chạy)

| Hạng mục | Kết quả |
|---|---|
| Unit: migration, sao lưu/khôi phục, hoàn tác khi lỗi, idempotent | PASS (test_legal_core) |
| Unit: phân tích tiêu đề → quan hệ (6 mẫu tiêu đề thật) | PASS |
| Unit: hiệu lực theo ngày, khoảng trống, quan hệ chưa xác nhận không tác động, thay thế một phần | PASS |
| Unit: URL nguồn chính thức, chống giả mạo tên miền | PASS |
| Unit: Data Quality (14 loại lỗi gieo sẵn, trôi băm, waive/reopen, critical không waive) | PASS |
| Trên CSDL thật: bảo toàn dữ liệu (đếm + băm), toàn vẹn SQLite, 0 xác minh giả | PASS |
| API qua cổng SSO (quyền, xác minh, chặn đường tắt, quan hệ, quality, giai đoạn) | PASS (test_legal_api, 7 test) |
| Giao diện (Playwright, vai admin/user, 3 tab, xác minh bị từ chối đúng, từ chối quan hệ) | PASS (kiểm thủ công bằng script; chưa nằm trong CI) |
| Kiểm tra "đột biến" (cố ý phá 4 chỗ → test phải FAIL) | PASS (4/4 bị bắt) |
| Toàn bộ test Python của dự án | 66/66 PASS |
| Đối chiếu nội dung từng văn bản với nguồn chính thức | **BLOCKED / NOT TESTED** — xem mục 5 |
| Kiểm thử tải (performance), kiểm thử bảo mật chuyên sâu | NOT TESTED |
| Khôi phục từ bản sao lưu trên Docker/server thật; build image Docker | NOT TESTED |
| Toàn bộ test API Node (68) | Chạy ở lượt trước (PASS); không bị ảnh hưởng bởi thay đổi này |

## 4. Cách dùng
* Menu **Pháp lý** trong TaxAI (Công cụ → TaxAI): mọi người dùng tra cứu hiệu lực theo ngày; vai quản trị còn có **Chất lượng dữ liệu**, **Quan hệ chờ xác nhận**, form **Xác minh văn bản**.
* Dòng lệnh: `python -m tools_service.legal_core.cli {migrate|derive|quality|report|restore} --db taxai.db`.
* Bản sao lưu trước migration nằm ở `…/taxai/backups/` trong volume `toolsdata` (không đưa vào bản sao lưu hằng đêm để khỏi phình dung lượng; giữ riêng nếu cần).

## 5. Việc chưa làm được và lý do (trung thực)
1. **Xác minh 97 văn bản với nguồn chính thức: chưa làm.** Môi trường phát triển ban đầu chặn các trang nhà nước. Sau khi bạn cho phép, `vanban.chinhphu.vn` truy cập được (HTTP 200), `www.gdt.gov.vn` chuyển hướng (302), `vbpl.vn` trả 403 với truy cập tự động. Chưa viết bộ đối chiếu tự động; cũng không nên tự động đánh dấu "đã xác minh". Đề xuất: Đợt 1b — công cụ đối chiếu nguyên văn với bản chính thức tải từ nguồn nhà nước, xuất báo cáo khác biệt để người có thẩm quyền duyệt.
2. **Điền ngày hiệu lực còn thiếu (26 văn bản), nạp 8 văn bản bị viện dẫn còn thiếu, sửa 6 điều thiếu đoạn tìm kiếm và 4 văn bản lệch độ phủ**: cần bản gốc/nguồn chính thức; chưa có.
3. **Lịch sử sửa đổi ở mức điều/khoản và "so sánh nội dung trước/sau sửa đổi"**: mới có so sánh hai điều do người dùng chọn; chưa tự động ghép điều sửa đổi ↔ điều bị sửa (cần phân tích văn bản sửa đổi, sẽ làm cùng Đợt 1b).
4. Số trang trong trích dẫn vẫn không đáng tin (dữ liệu nguồn không có); hệ thống chỉ cảnh báo.
5. Loại văn bản "công văn hướng dẫn", "văn bản hợp nhất", "chuẩn mực kế toán" không có trong 97 văn bản hiện tại.

## 6. Còn lại của V2.0 (chưa bắt đầu)
* **Đợt 2 – Tax Calculation Engine:** Decimal, Formula Registry có phiên bản + ngày áp dụng + căn cứ + người phê duyệt, bộ test đối chiếu độc lập, tham số thuế theo thời gian.
* **Đợt 3 – Biểu mẫu:** catalog tờ khai/biểu mẫu có phiên bản, Form Builder, xuất Excel/PDF/XML (XML cần đặc tả kỹ thuật chính thức).
* **Đợt 4 – AI Agents:** Master Agent + Agent chuyên môn gọi Legal Core và Calculation Engine.
* **Đợt 5 – Nền tảng doanh nghiệp:** giao diện dashboard, phân quyền chi tiết, bảo mật, backup/restore, hướng dẫn.
* Chuyển SQLite → PostgreSQL: **chưa cần** (một tiến trình, ≈100 MB); chỉ làm khi có nhu cầu đa tiến trình/đa máy.
