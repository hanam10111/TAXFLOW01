# TaxAI Enterprise V2.0 – Báo cáo Đợt 2: Tax Calculation Engine

Quy ước trạng thái: **PASS** = đã chạy thật và đạt; **FAIL** = đã chạy, không đạt; **BLOCKED** = không làm được vì thiếu điều kiện; **NOT TESTED** = chưa chạy.

## 1. Đã làm được

| Hạng mục | Mô tả |
|---|---|
| Số tiền bằng `Decimal` | Không còn số thực (float) trong 7 công thức đã chuyển. Đầu vào từ trình duyệt được loại nhiễu nhị phân (0,1 triệu × 1.000.000 = 100.000, không phải 100.000,00000000001). Từ chối: chữ, NaN, vô cực, số âm, số vượt 10^15, kiểu logic. |
| Làm tròn | Làm tròn đến 1 đồng (ROUND_HALF_UP) ở kết quả cuối. Đây là **quy ước của phần mềm, không phải quy định pháp luật**; được ghi vào phần "Giả định" của từng kết quả. |
| Công thức có phiên bản | Mỗi công thức có nhiều phiên bản, mỗi phiên bản có: thời gian áp dụng, điều kiện, đầu vào, tham số, căn cứ (kèm đoạn nguyên văn), giả định, ngoại lệ. Các phiên bản của cùng công thức **không được chồng thời gian** (kiểm tra khi nạp). |
| Bất biến | Nội dung mỗi phiên bản được băm (SHA-256) và lưu vào CSDL. Nếu mã bị sửa mà không tăng số phiên bản → đánh dấu `drift`, **công thức từ chối tính (409)** và không cho phê duyệt. |
| Chọn phiên bản theo kỳ | TNCN lương: theo **kỳ tính thuế** (2020–2025 → phiên bản 1; từ 2026 → phiên bản 2). Các công thức khác: theo ngày. Ngoài phạm vi → **422**, nêu rõ các phiên bản hiện có, không đoán. |
| Kỳ/ngày mặc định | Nếu người dùng không nhập kỳ/ngày, hệ thống dùng hôm nay **và ghi rõ** trong giả định; kết quả đó luôn chỉ là "tham khảo". |
| Đối chiếu căn cứ trước khi tính | Mỗi lần tính: kiểm tra văn bản căn cứ có trong CSDL và đoạn nguyên văn còn khớp. Thiếu văn bản hoặc không khớp → từ chối (409), không trả số. |
| Nhãn kết quả | "KẾT QUẢ ĐÃ ĐỐI CHIẾU" chỉ khi cùng lúc: công thức đã được phê duyệt + mọi văn bản căn cứ đã xác minh nguồn chính thức + kỳ/ngày do người dùng nhập. Còn lại là "KẾT QUẢ THAM KHẢO" kèm lý do. |
| Phê duyệt | `/api/admin/calc/approve|revoke` (vai trò từ "thẩm định pháp lý" trở lên): bắt buộc ghi chú và xác nhận đã đối chiếu với phép tính độc lập; có lịch sử sự kiện và nhật ký hệ thống. |
| Lưu lượt tính | Bảng `calc_runs`: người tính, công thức + phiên bản, kỳ, đầu vào (nguyên trạng), băm đầu vào, kết quả (số lưu dạng chuỗi chính xác), cờ. Lượt bị từ chối không được lưu. Người thường chỉ xem lượt của mình. |
| Tương thích giao diện cũ | `POST /api/calc/<tên>` và `GET /api/calc/tncn` giữ nguyên hình dạng trả về; thêm phiên bản, nhãn, cờ. Giao diện Tiện ích có thêm ô "Kỳ tính thuế" cho TNCN và huy hiệu phiên bản/nhãn. |
| Migration | Migration 2 (`calc_engine`) chạy qua cơ chế sao lưu kiểm chứng của Đợt 1. |

### 7 công thức đã chuyển sang bộ mới

| Công thức | Phiên bản | Áp dụng | Căn cứ chính (đối chiếu nguyên văn trong CSDL) |
|---|---|---|---|
| `tncn_luong` (tháng/năm) | v1 | kỳ 2020–2025 | Luật 04/2007/QH12 Đ22; NQ 954/2020/UBTVQH14 Đ1, Đ2 |
| `tncn_luong` | v2 | từ kỳ 2026 | Luật 109/2025/QH15 Đ9, Đ10, Đ29; NQ 110/2025/UBTVQH15 Đ1 |
| `gtgt_khau_tru` | v1 | từ 01/07/2025 | Luật 48/2024/QH15 Đ9, Đ11, Đ14, Đ18 |
| `gtgt_truc_tiep` (doanh thu / vàng bạc) | v1 | từ 01/07/2025 | Luật 48/2024/QH15 Đ12 |
| `tien_cham_nop` | v1 | từ 01/07/2026 | Luật 108/2025/QH15 Đ16, Đ52; NĐ 252/2026 Đ26 |
| `tncn_khong_cu_tru` | v1 | từ 01/07/2026 | Luật 109/2025/QH15 Đ21, Đ29 |
| `tncn_bds` | v1 | từ 01/07/2026 | NĐ 253/2026 Đ57, Đ69 |
| `tncn_khau_tru_10` | v1 | từ 01/07/2026 | NĐ 253/2026 Đ50, Đ69 |

## 2. Kết quả kiểm thử

| Kiểm tra | Kết quả |
|---|---|
| `test_calc_engine.py` (38 ca): tiền/làm tròn, đầu vào sai, từng công thức với **kết quả tính tay độc lập** (ghi phép tính ngay trong test), ranh giới bậc thuế, năm nhuận, chọn phiên bản theo kỳ, từ chối khi sửa nguyên văn / thiếu văn bản, drift, chồng thời gian, nhãn kết quả, lưu lượt tính | **PASS** 38/38 |
| `test_calc_api.py` (11 ca) trên ứng dụng TaxAI thật qua SSO: hình dạng cũ của `GET /api/calc/tncn`, bí danh `cham_nop`, 422/400/409, phân quyền phê duyệt, nhật ký, lượt tính theo người dùng, công thức cũ không bị ảnh hưởng | **PASS** 11/11 |
| Toàn bộ bộ test Python | **PASS** 115/115 |
| Đối chiếu độc lập: bảng thuế suất trong tham số = bảng đọc ra từ nguyên văn Luật 04/2007 Đ22 và Luật 109/2025 Đ9 | **PASS** |
| Kiểm thử đột biến (cố ý gây 9 lỗi: làm tròn xuống, làm tròn HALF_EVEN, ngày chậm nộp lệch 1, chọn phiên bản sai biên, giảm trừ 15 thay 15,5, bỏ kiểm tra căn cứ, ngưỡng 5 triệu, cho thu nhập tính thuế âm, đổi biên bậc thuế): test **bắt được 8/9**; 1 ca (đổi `<=` thành `<` ở biên bậc thuế) là đột biến tương đương, không đổi kết quả | **PASS** |
| Playwright trên máy chủ TaxAI thật (người dùng thường): TNCN kỳ 2026 → 315.000 đ; kỳ 2025 → giảm trừ 11 triệu, thuế 1.140.000 đ; kỳ 2015 → thông báo từ chối rõ ràng; tiền chậm nộp 900.000 đ; công thức cũ hiện nhãn "CÔNG THỨC CŨ" | **PASS** |

## 3. Chưa làm / hạn chế (nói thẳng)

1. **Chưa công thức nào được "phê duyệt" và chưa văn bản nào được xác minh nguồn chính thức** (97/97 văn bản vẫn "Chưa xác minh"; vbpl.vn chặn truy cập tự động). Vì vậy **mọi kết quả hiện tại đều mang nhãn "KẾT QUẢ THAM KHẢO"** — đúng theo nguyên tắc của bạn. Cần người có chuyên môn: (a) đối chiếu từng văn bản với nguồn chính thức rồi bấm xác minh ở tab Pháp lý; (b) phê duyệt từng công thức ở `/api/admin/calc/approve`. **Chưa có màn hình để phê duyệt công thức** (hiện chỉ gọi API) — để Đợt 5.
2. **10 công thức cũ vẫn dùng số thực, chưa có phiên bản**: `tndn, gtgt_hoan_xk, han_khai, phat_cham_ho_so, phat_khai_sai, gtgt_phuong_phap, han_lap_hoa_don` (và giao diện hiển thị "CÔNG THỨC CŨ – chỉ tham khảo"); `khau_hao, du_phong_no, du_phong_htk` **bị chặn (BLOCKED)** vì CSDL không có VBHN 12/VBHN-BTC và 16/VBHN-BTC; hệ thống không tự bịa.
3. **Luật 149/2025/QH15 và Luật 09/2026/QH16 chưa được mô hình hóa** trong công thức GTGT (ngưỡng doanh thu không chịu thuế 500 triệu, bãi bỏ Điều 12 khoản 3…). Điều này được ghi trong "Giả định" của mỗi kết quả GTGT.
4. **Chưa mô hình hóa**: khấu trừ TNCN tạm tính từng tháng trước 01/07/2026; quy định chuyển tiếp của tiền chậm nộp cho khoản nợ phát sinh trước 01/07/2026; miễn thuế BĐS; tách giá nhà–đất (Điều 57 khoản 3); bản cam kết (Điều 50 khoản 2). Công cụ từ chối tính TNCN khấu trừ 10% cho ngày chi trả trước 01/07/2026 vì NĐ 253 Điều 69 khoản 1a cho thấy quy định về tiền lương, tiền công áp dụng từ kỳ 2026 và tôi **chưa xác minh** được phạm vi cho trường hợp này.
5. Ngày áp dụng trong phiên bản đã được đối chiếu với nguyên văn trong CSDL (tự động), nhưng **không đối chiếu với nguồn chính thức** (xem mục 1).
6. **NOT TESTED**: tải (nhiều người cùng tính), Docker image build, chạy trên Windows/Mac thật, kiểm thử bảo mật sâu.

## 4. Còn lại theo lộ trình

Đợt 1b (đối chiếu văn bản với nguồn chính thức, bổ sung 26 ngày hiệu lực còn thiếu, nạp 8 văn bản bị viện dẫn nhưng chưa có) · Đợt 3 (mẫu biểu, Form Builder, Excel/PDF/XML) · Đợt 4 (AI agent) · Đợt 5 (giao diện doanh nghiệp, RBAC chi tiết, màn hình phê duyệt, triển khai).
