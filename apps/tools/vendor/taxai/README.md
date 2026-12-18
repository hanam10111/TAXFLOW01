# Trợ lý Thuế & Kế toán Việt Nam – Tax & Accounting AI

Ứng dụng web tra cứu văn bản thuế – kế toán, hỏi đáp AI có trích dẫn, công cụ tính, mẫu biểu, bảng tính Excel, trắc nghiệm và quản trị. Chạy trên máy của bạn (Python + SQLite), không cần cài cơ sở dữ liệu riêng.

## 1. Cài đặt và chạy (Windows, macOS, Linux)

1. Cài Python 3.10 trở lên (python.org). Trên Windows nhớ tick "Add Python to PATH".
2. Mở Terminal / Command Prompt trong thư mục `taxai`, chạy:

       pip install -r requirements.txt

3. Đặt tài khoản quản trị (lần chạy đầu tiên) và khóa AI, rồi chạy.

   **Windows (cmd):**

       set ADMIN_EMAIL=email-cua-ban@gmail.com
       set ADMIN_PASSWORD=mat-khau-cua-ban
       set GEMINI_API_KEY=khoa-gemini-cua-ban
       set GEMINI_MODEL=gemini-3.5-flash-lite
       python app.py

   **Windows (PowerShell):** dùng `$env:ADMIN_EMAIL="..."` thay cho `set ADMIN_EMAIL=...`.

   **macOS / Linux:**

       export ADMIN_EMAIL=email-cua-ban@gmail.com ADMIN_PASSWORD=mat-khau-cua-ban GEMINI_API_KEY=... GEMINI_MODEL=gemini-3.5-flash-lite
       python app.py

4. Mở http://127.0.0.1:8000

Ghi chú:
- Không đặt `ADMIN_PASSWORD` thì hệ thống tạo mật khẩu ngẫu nhiên và in ra một lần trong cửa sổ lệnh ở lần chạy đầu tiên.
- Quên mật khẩu: tắt máy chủ rồi chạy `python reset_admin.py email mat-khau-moi`.
- Không đặt khóa AI: trợ lý chỉ liệt kê các điều khoản liên quan (kèm nguồn), không có phần giải thích. Các công cụ tính, mẫu biểu, trắc nghiệm vẫn dùng bình thường.
- Gemini quá tải (HTTP 503): ứng dụng tự thử lại 4 lần; có thể đặt thêm `GEMINI_FALLBACK=ten-model-du-phong`.
- Biến tùy chọn khác: `PORT`, `HOST` (đặt `0.0.0.0` để người khác trong mạng nội bộ truy cập), `AI_TOP_K`, `AI_MAX_TOKENS`, `SECRET_KEY`. Dùng Anthropic thay Gemini: đặt `ANTHROPIC_API_KEY`.
- Khóa API chỉ đặt ở máy chủ. Không chụp màn hình hay gửi khóa cho người khác.

## 2. Có gì trong phần mềm

| Mục | Nội dung |
|---|---|
| Trang chủ, Tra cứu văn bản | 97 văn bản, 2.644 điều, phụ lục; nguyên văn từ tệp PDF/Word chính thức; tìm theo số hiệu ("Điều 14 Luật Thuế GTGT"), từ khóa |
| Hỏi đáp AI | Truy xuất điều khoản + Gemini; mọi ý gắn nhãn [S#]; từ chối khi không có căn cứ; nhớ ngữ cảnh hội thoại; phần tính toán do công thức xác định, không do AI tự tính |
| Tiện ích | 17 công cụ tính: thuế TNCN (lương, không cư trú, chuyển nhượng bất động sản, khấu trừ 10%), GTGT (khấu trừ, trực tiếp, hoàn thuế xuất khẩu, xác định phương pháp), TNDN, tiền chậm nộp, hạn nộp hồ sơ khai thuế, hạn lập hóa đơn điện tử, khung phạt, khấu hao, dự phòng; mỗi kết quả có công thức, từng bước, căn cứ, giả định và nút in. Mỗi công cụ tự đối chiếu tham số với nguyên văn trong cơ sở dữ liệu trước khi tính |
| Mẫu biểu | 8 bảng tính Excel có công thức (thuế TNCN nhiều nhân viên, bảng kê hóa đơn và tổng hợp GTGT, khấu hao, tiền chậm nộp, dự phòng nợ phải thu, dự phòng hàng tồn kho, thuế TNDN, lịch hạn nộp hồ sơ) và 46 mẫu biểu chính thức có thể điền trực tiếp và in |
| Học tập | Thẻ ghi nhớ; trắc nghiệm ba mức độ Dễ, Trung bình, Khó: 183 câu lý thuyết do người soạn viết (mỗi câu có giải thích và căn cứ) và câu tính toán tự sinh không giới hạn; theo dõi tiến độ khi đăng nhập |
| Quản trị | Xác minh hiệu lực từng văn bản (lưu lịch sử), khai báo quan hệ văn bản, nhật ký thao tác, phân quyền 4 vai trò, danh sách nguồn chính thức, báo cáo nhập liệu |

## 3. Các tập lệnh

| Lệnh | Việc làm |
|---|---|
| `python set_status.py "Còn hiệu lực" "Tên của bạn"` | Đặt hiệu lực hàng loạt theo xác nhận của bạn (ghi vào nhật ký). Phần mềm giao với trạng thái "Chưa xác minh" cho mọi văn bản |
| `python reset_admin.py email mat-khau` | Đặt lại hoặc tạo tài khoản quản trị |
| `python verify_questions.py` | Kiểm tra mọi câu hỏi lý thuyết: điều dẫn tới có thật, đoạn trích nằm nguyên văn trong điều gốc |
| `python verify_qgen.py 5000` | Kiểm tra chéo câu tính toán tự sinh với các hàm tính trong `calc.py` |
| `python gen_questions.py --doc 109/2025/QH15 --target 30` | Sinh thêm câu hỏi lý thuyết bằng Gemini, có kiểm tra tự động (cần `GEMINI_API_KEY`). `--all` cho mọi văn bản, `--report` để thống kê |
| `python trich_chu.py <thư mục tệp gốc> <thư mục txt>` rồi `python ingest_vanban.py <thư mục txt> <danh mục.xlsx> data/taxai.db` | Nạp lại dữ liệu từ văn bản gốc (cần soffice, pdftotext; tesseract cho PDF scan) |
| `python index_forms.py` rồi `python extract_forms.py` | Lập lại danh mục và nội dung mẫu biểu |
| `python make_templates.py` | Tạo lại 8 bảng tính Excel (cần `pip install openpyxl`) |

## 4. Triển khai cho nhiều người dùng
Chạy sau `gunicorn` và HTTPS (nginx hoặc Caddy), đặt `SECRET_KEY` cố định, đổi mật khẩu quản trị, sao lưu `data/taxai.db` hằng ngày. SQLite phù hợp quy mô nhỏ; lược đồ trong `schema.sql` có thể chuyển sang PostgreSQL.

## 5. Giới hạn hiện tại (đọc trước khi dùng cho công việc thật)
1. **Hiệu lực văn bản:** phần mềm giao với trạng thái "Chưa xác minh". Hãy đối chiếu nguồn chính thức rồi cập nhật trong Quản trị (hoặc dùng `set_status.py` nếu bạn chịu trách nhiệm xác nhận). Nhiều văn bản áp dụng theo kỳ (ví dụ Nghị định 253/2026 từ kỳ tính thuế 2026); công cụ tính chưa tự kiểm tra kỳ áp dụng.
2. **Phạm vi đã đọc kỹ và có câu hỏi:** Luật GTGT, TNDN, TNCN, Quản lý thuế; Thông tư 99/2025, 133/2016, 58/2026; Nghị định 252/2026, 125/2020, 253/2026, 320/2025, 181/2025, 254/2026 (các điều trọng yếu, chưa phải từng điều). **Chưa đọc kỹ:** Nghị định 255/2026, 68/2026, các thông tư hướng dẫn thuế và hóa đơn, 26 chuẩn mực kế toán (VAS), các điều rất dài về ưu đãi và miễn thuế.
3. **Câu hỏi lý thuyết** mới có 183 câu, chưa phải 1.000 câu mỗi luật. Câu tính toán không giới hạn. Câu do `gen_questions.py` sinh là "AI soạn, chưa duyệt": máy chỉ kiểm tra đoạn trích nguyên văn, không kiểm tra được đáp án. Công cụ này chưa được chạy thử với Gemini thật.
4. **Tìm kiếm** là từ khóa (FTS5) + TF-IDF, chưa có tìm kiếm ngữ nghĩa bằng embedding. Câu hỏi diễn đạt khác từ ngữ trong luật cho kết quả kém hơn.
5. **Phần AI sinh câu trả lời (Gemini)** chưa được kiểm thử trong môi trường dựng; phần truy xuất điều khoản đã kiểm thử.
6. **Mẫu biểu:** có mẫu hóa đơn, chứng từ điện tử (Thông tư 91/2026) và mẫu hộ kinh doanh (Thông tư 18/2026). Tờ khai GTGT, TNDN, mẫu báo cáo tài chính của Thông tư 99 chưa có. Bố cục bảng nhiều cột hiển thị dạng chữ giữ cột.
7. **Chưa có:** tự động phát hiện và nạp văn bản mới (chỉ có danh sách nguồn và nút kiểm tra kết nối), tải văn bản mới từ giao diện, so sánh tự động điểm thay đổi giữa hai văn bản, tra cứu theo mốc thời gian trong quá khứ, bài học soạn sẵn và lộ trình học.
8. **Công cụ tính** chỉ tra khung hoặc tính theo công thức; các mức phạt, tình tiết tăng nặng giảm nhẹ, ưu đãi thuế, thuế suất đặc biệt cần người có chuyên môn xác định.
9. Phần mềm hỗ trợ tra cứu, học tập và tham khảo; không thay thế tư vấn pháp lý, thuế chính thức. Luôn đối chiếu điều khoản gốc.


## Nguồn dữ liệu (v1.4.0)
- 97 văn bản nguyên văn từ tệp PDF/Word tải theo danh mục nguồn; không dùng bản tóm tắt hay bình luận.
- Trạng thái hiệu lực để "Chưa xác minh" (chưa đối chiếu Công báo); 26 văn bản chưa có ngày hiệu lực vì không xác định được từ văn bản.
- Chưa có: Luật 33/2026/QH16 (tải lỗi), văn bản hợp nhất 114/113 VBHN, thông tư khấu hao TSCĐ và dự phòng hàng tồn kho.
- Công cụ tính khấu hao và dự phòng tạm dừng (trả 409, nêu rõ thiếu văn bản) cho tới khi bổ sung văn bản căn cứ; công cụ GTGT/TNDN đối chiếu Luật 48/2024/QH15, Luật 67/2025/QH15, NĐ 320/2025/NĐ-CP.
- Mẫu biểu cũ đã gỡ; cần tạo lại từ phụ lục văn bản mới.
