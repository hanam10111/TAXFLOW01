# TaxAI Enterprise V2.0 – Báo cáo Đợt 3: Mẫu biểu (danh mục, Form Builder, tự điền, xuất Excel/PDF/XML)

Quy ước: **PASS** = đã chạy thật và đạt; **FAIL**; **BLOCKED** = không làm được vì thiếu điều kiện; **NOT TESTED** = chưa chạy.

## 1. Điều quan trọng nhất cần biết

**Tôi không tự đặt ra cấu trúc của bất kỳ mẫu tờ khai chính thức nào** (01/GTGT, 02/TNCN, 03/TNDN…) và **không tạo file XML/XSD theo chuẩn HTKK/eTax**. Lý do: không tải tự động được bản gốc từ nguồn chính thức (vbpl.vn bị chặn 403, các cổng khác bị từ chối), và theo quy tắc của dự án mọi chỉ tiêu/cấu trúc phải có căn cứ đã đối chiếu. Thay vào đó đợt này giao:

1. **3 "bảng tính nội bộ" đã kiểm thử** (không phải mẫu chính thức), mọi tệp xuất đều in dòng *"BẢNG TÍNH NỘI BỘ – KHÔNG PHẢI MẪU BIỂU CHÍNH THỨC"*.
2. **Danh mục mã mẫu** trích từ nguyên văn văn bản trong CSDL (chỉ là danh mục viện dẫn).
3. **Form Builder** để thẩm định viên dựng mẫu chính thức khi có bản gốc: mẫu loại "chính thức" **bắt buộc** có căn cứ pháp lý đã có trong CSDL + đường dẫn nguồn chính thức + ghi chú duyệt + tích xác nhận "đã đối chiếu từng chỉ tiêu với bản gốc".
4. **XML**: nếu mẫu chưa có XSD chính thức, XML mang thuộc tính `dinhDang="noi-bo-chua-kiem-tra-xsd"` – **không nộp lên hệ thống thuế**. Nếu thẩm định viên tải lên XSD chính thức, XML được kiểm tra theo XSD và **từ chối xuất nếu sai**.

## 2. Đã làm được

| Hạng mục | Mô tả |
|---|---|
| Migration 4 | 4 bảng mới (`form_catalog`, `form_templates`, `form_filings`, `form_exports`), chạy qua cơ chế sao lưu kiểm chứng của Đợt 1. |
| Danh mục mẫu | Quét "Mẫu số XX/…" trong nguyên văn điều khoản: **912 dòng, 374 mã** (kể cả vài mã có thể là nhiễu do ngữ cảnh – chỉ là gợi ý tra cứu, kèm đoạn bằng chứng). |
| Đặc tả mẫu + biểu thức an toàn | Kiểu trường: chữ, số nguyên, tiền, số thập phân, %, ngày, lựa chọn. Nguồn trường: nhập tay / lấy từ lượt tính (`calc`) / tự tính (`computed`). Biểu thức chạy bằng bộ phân tích riêng (Decimal; chỉ + − × ÷, so sánh, `sum/min/max/abs`), **không dùng eval**; phát hiện tham chiếu vòng, trường không tồn tại. |
| Tự điền từ bộ tính Đợt 2 | Giá trị lấy từ lượt tính đã lưu (`calc_runs`), **chính xác từng chữ số**; trường tự điền **không gõ đè được**; chỉ dùng lượt tính của chính mình (quản trị viên dùng được của người khác); hai lượt cùng công thức → báo lỗi, không đoán. Số liệu từ công thức chưa được duyệt/văn bản chưa xác minh được gắn "THAM KHẢO" lên cả màn hình lẫn tệp xuất. |
| Vòng đời mẫu | nháp → duyệt (cần ghi chú) → bất biến; sửa = tạo phiên bản mới; gỡ cần lý do. Mẫu có sẵn không sửa/gỡ được. |
| Hồ sơ lập biểu | Nháp → kiểm tra (bắt buộc, kiểu dữ liệu, quy tắc chéo) → **chốt** (lưu mã băm nội dung; sau chốt không sửa, chỉ tạo bản sao). Mỗi người chỉ thấy hồ sơ của mình. |
| Xuất tệp | **Excel** (ô kiểu số đúng định dạng; chuỗi bắt đầu bằng `= + - @` bị ép thành chữ để chặn chèn công thức; sheet "Căn cứ và ghi chú"); **PDF** (nhúng font DejaVu có bản quyền mở, đọc đúng tiếng Việt, tự xuống dòng/sang trang, ~90 KB nhờ chỉ nhúng ký tự dùng); **XML** (escape đúng). Mọi lần xuất ghi `form_exports` (mã băm, kích thước) + nhật ký. |
| Giao diện | Mục **"Lập biểu"** trên menu: Lập hồ sơ / Danh mục mẫu / Thiết kế & duyệt mẫu (chỉ thẩm định viên trở lên). Dùng được trên điện thoại. |
| Mẫu nội bộ có sẵn | `NB-TNCN-LUONG`, `NB-CHAM-NOP`, `NB-GTGT-KHAU-TRU` – có cột tự kiểm tra (vd. thu nhập − bảo hiểm − giảm trừ phải bằng thu nhập tính thuế) và quy tắc chéo. |

## 3. Kiểm thử

| Kiểm tra | Kết quả |
|---|---|
| `test_forms.py` (24 ca): đặc tả sai (20 dạng), biểu thức độc hại (`__import__`, thuộc tính, `**`, `lambda`…) bị từ chối, số học Decimal, đọc từng kiểu giá trị, làm tròn; vòng đời mẫu; mẫu chính thức thiếu căn cứ/nguồn giả `vbpl.vn.evil.com`; tự điền đúng 315.000 đ / 6.300.000 đ…; không đè trường tự điền; lượt tính người khác bị từ chối; chốt/bất biến/bản sao; riêng tư giữa người dùng; quy tắc bắt được số bị sửa sau lưng; Excel/PDF/XML đọc lại được; XSD đúng/sai; quét danh mục trên dữ liệu thật | **PASS 24/24** |
| `test_forms_api.py` (7 ca) qua SSO thật: bắt buộc đăng nhập, người dùng thường không tạo/duyệt mẫu, không thấy mẫu nháp, luồng thiết kế→duyệt→lập, riêng tư, xuất 3 định dạng, nhật ký, hồ sơ còn lỗi bị đánh dấu trong tệp và không chốt được | **PASS 7/7** |
| Toàn bộ bộ test Python | **PASS 167/167** |
| Kiểm chứng bằng lỗi cố ý (4 lỗi cài vào mã: bỏ chặn chèn công thức Excel, bỏ kiểm tra lượt tính của người khác, bỏ khóa hồ sơ đã chốt, cho gõ đè trường tự điền) | **Cả 4 đều bị test phát hiện** |
| Playwright trên máy chủ thật: tính TNCN → tạo hồ sơ → chọn lượt tính → trường tự điền khóa, 315.000 đ → lưu/kiểm tra → tải Excel/PDF/XML (đều có dữ liệu) → chốt → khóa → tạo bản sao; danh mục; thiết kế & duyệt mẫu; người dùng thường không thấy tab thiết kế | **PASS** (một lỗi HTTP 400 là phản hồi từ chối có chủ đích khi tạo mẫu thiếu thông tin) |
| PDF xem ảnh thật | Tiếng Việt hiển thị đúng, bảng và nhãn nội bộ rõ ràng |

## 4. Hạn chế / chưa làm

* **BLOCKED**: nạp cấu trúc mẫu chính thức, XSD của cơ quan thuế – cần người có thẩm quyền lấy từ nguồn chính thức rồi nhập qua Form Builder. Tôi không đoán chỉ tiêu.
* **NOT TESTED**: mở tệp Excel bằng Microsoft Excel/LibreOffice thật (chỉ đọc lại bằng thư viện), in PDF ra giấy, tải/thời gian chịu tải, tự điền từ 10 công thức cũ (vẫn dùng số thực, chưa chuyển Decimal), tự điền từ chứng từ/sổ kế toán (thuộc Đợt 5).
* Danh mục 374 mã chưa lọc nhiễu: một số mã có thể là cụm số/chữ ngẫu nhiên trong văn bản; cần thẩm định viên rà.
* Form Builder dùng khung JSON (chưa kéo-thả).
* Chưa có PDF/Excel "đúng khuôn mẫu in" của cơ quan thuế.
* Cài đặt máy chủ cần `lxml` (đã thêm vào `requirements.txt`; Docker image **NOT TESTED** build lại trong môi trường này).
