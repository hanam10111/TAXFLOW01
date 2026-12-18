# TaxAI Enterprise V2.0 – Báo cáo Đợt 1b: Đối chiếu văn bản với nguồn chính thức

Quy ước: **PASS** = đã chạy thật và đạt; **BLOCKED** = không làm được vì thiếu điều kiện; **NOT TESTED** = chưa chạy.

## 1. Điều quan trọng nhất cần biết

**Chưa có văn bản nào được đối chiếu và xác minh với nguồn chính thức trong đợt này (0/97).** Lý do:

* Môi trường làm việc của tôi không tải tự động được toàn văn từ vbpl.vn (bị chặn 403). Thử mở thêm các cổng khác bị hệ thống phân quyền từ chối.
* Dù có tải được, **việc xác minh pháp lý phải do người có thẩm quyền xác nhận**. Tôi không tự bấm "đã xác minh" thay con người.

Vì vậy tôi làm **công cụ để người thẩm định đối chiếu nhanh và chính xác**: dán toàn văn bản chính thức (lấy từ nguồn chính thức, kèm đường dẫn) → hệ thống so sánh từng Điều với dữ liệu trong cơ sở dữ liệu và lưu biên bản. Công cụ chỉ so sánh, **không đổi trạng thái văn bản**.

## 2. Đã làm được

| Hạng mục | Mô tả |
|---|---|
| Đối chiếu nguyên văn từng Điều | Mỗi điều được xếp loại: **Giống hệt** / **Khác nhỏ** / **Khác** / **Thiếu trong CSDL** / **Không có trong bản chính thức**. Kết luận chung: Khớp hoàn toàn / Khớp gần đúng / Có khác biệt. |
| Quy tắc chặt | "Khác nhỏ" **chỉ** khi hai bản khác nhau ở dấu câu, viết hoa, khoảng trắng. Một con số (10% → 8%), chữ "không", dấu thanh… đều là **Khác**, dù độ giống 99,9%. (Trong lần chạy thử đầu, tôi phát hiện cách chấm theo độ giống phần trăm sẽ xếp lỗi 10%→8% vào "khớp gần đúng" – đã sửa trước khi giao.) |
| Biên bản lưu lại | Văn bản, nguồn (bắt buộc là nguồn chính thức), mã băm của bản dán vào, người so sánh, thời điểm, từng điều và đoạn khác biệt. |
| Không tự xác minh | Bước xác minh văn bản vẫn như Đợt 1. Khi bạn bấm xác minh, hệ thống nhắc nếu văn bản chưa có biên bản "khớp hoàn toàn". |
| Gợi ý ngày hiệu lực còn thiếu | Quét nguyên văn tìm câu "Luật/Nghị định/Thông tư… này có hiệu lực thi hành từ ngày …". Mọi gợi ý chờ duyệt; chấp nhận cần ghi chú; không ghi đè ngày đã có; không nhận ngày sớm hơn ngày ban hành; bỏ qua câu nói về văn bản khác và ngày không tồn tại (31/02). |
| Giao diện | Tab **"Đối chiếu bản chính thức"** và **"Ngày hiệu lực"** trong mục Pháp lý (chỉ thẩm định viên trở lên). |
| Migration 3 | 3 bảng mới (biên bản, chi tiết, gợi ý ngày); chạy qua cơ chế sao lưu kiểm chứng. |

## 3. Phát hiện trên dữ liệu thật

1. **364/2.757 điều (13%) bị dính tiêu đề "Chương…/Mục…" của phần kế tiếp ở cuối nội dung** (lỗi trích xuất PDF). Công cụ đối chiếu tự bỏ phần này khi so sánh; dữ liệu gốc **chưa sửa** (cần quyết định riêng vì ảnh hưởng nội dung điều và chỉ mục tìm kiếm).
2. Cơ sở dữ liệu có mục giả `art_no='PL'` (phần sau chữ ký/phụ lục) – không phải Điều, bị loại khỏi so sánh.
3. **Ngày hiệu lực còn thiếu: 26 văn bản.** Tìm được gợi ý cho **11**: 109/2025/QH15 (01/07/2026), 954/2020/UBTVQH14 (01/07/2020), 174/2025/NĐ-CP, 90/2025/QH15 (01/07/2025), 359/2025/NĐ-CP, 99/2025/TT-BTC (01/01/2026), 373/2025/NĐ-CP (14/02/2026), 144/2026/NĐ-CP (20/06/2026), 110/2026/TT-BTC (12/09/2026), 15/2026/QH16 (01/03/2027), 78/2014/TT-BTC (02/08/2014). **15 văn bản không có gợi ý** vì nguyên văn dùng cách diễn đạt khác ("kể từ ngày ký", "sau … ngày"…): 130/2016/TT-BTC, 198/2025/QH15, 320/2025/NĐ-CP, 49/2025/NĐ-CP, 91/2022/NĐ-CP, 18/2026/TT-BTC, 50/2026/TT-BTC, 68/2026/NĐ-CP, 133/2016/TT-BTC, 43/2026/TT-BTC, 200/2014/TT-BTC, 202/2014/TT-BTC, 53/2016/TT-BTC, 291/2026/NĐ-CP, 245/2026/NĐ-CP. Tôi **không đoán**: các ngày này cần người nhập sau khi đọc văn bản.
4. 8 văn bản được viện dẫn trong tiêu đề nhưng chưa có trong cơ sở dữ liệu (danh sách ở báo cáo chất lượng dữ liệu, mục LD-REF-MISSING). **Chưa nạp được** vì không tải được từ nguồn chính thức.

## 4. Kiểm thử

| Kiểm tra | Kết quả |
|---|---|
| `test_reconcile.py` (17 ca): tách điều bỏ tiêu đề chương; khớp bất chấp xuống dòng/khoảng trắng; dấu câu = khác nhỏ; **mọi thay đổi 1 chữ/số trong điều dài đều là Khác**; thiếu điều hai chiều; từ chối nguồn không chính thức (kể cả tên miền giả `vbpl.vn.evil.com`), văn bản quá ngắn, trùng "Điều N"; không đổi trạng thái văn bản; luồng gợi ý ngày; không ghi đè | **PASS** |
| Trên dữ liệu thật: tự dựng "bản chính thức" từ chính nguyên văn của 25 văn bản rồi đối chiếu → phải khớp hoàn toàn | **PASS** (phát hiện và xử lý 2 lỗi dữ liệu nêu ở mục 3) |
| `test_reconcile_api.py` (4 ca) qua SSO thật: phân quyền, luồng đối chiếu, cảnh báo khi xác minh, gợi ý ngày | **PASS** |
| Toàn bộ bộ test Python | **PASS 136/136** |
| Playwright trên máy chủ thật (thẩm định viên): bản đúng → "Khớp hoàn toàn 71 giống"; đổi 10%→8% → "Có khác biệt", dòng điều 50; nguồn baocaotaichinh.vn bị từ chối; chấp nhận 1 gợi ý ngày: 11 → 10 | **PASS** |

## 5. Chưa làm / hạn chế

* **BLOCKED**: tự tải toàn văn từ nguồn chính thức; nạp 8 văn bản còn thiếu; đối chiếu hàng loạt 97 văn bản. Cần người có quyền truy cập nguồn chính thức dán văn bản vào, hoặc môi trường cho phép truy cập (vbpl.vn hiện chặn truy cập tự động).
* Bản chính thức của luật **sửa đổi, bổ sung** thường có điều trích dẫn lặp số "Điều N" – công cụ từ chối và báo lỗi thay vì đoán; cần dán phần nội dung chính hoặc tách từng phần.
* Chưa so sánh phụ lục, biểu mẫu, bảng số liệu trong hình ảnh; **chưa sửa lỗi dính tiêu đề Chương/Mục** trong dữ liệu gốc.
* Chưa có màn hình xác minh hàng loạt; chưa có cảnh báo tự động trong báo cáo chất lượng cho văn bản "đã xác minh" nhưng thiếu biên bản đối chiếu.
