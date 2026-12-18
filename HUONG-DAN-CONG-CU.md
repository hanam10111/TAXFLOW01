# Tab "Công cụ" – hướng dẫn dùng (dành cho người không biết lập trình)

Menu bên trái có mục **Công cụ**. Đây là bộ công cụ DOUBLE N TOOL v1.4.0 (bản máy tính bàn bạn gửi) được đưa lên web để cả team dùng chung, không cần cài phần mềm riêng trên từng máy.

Cách dùng chung cho mọi công cụ: **chọn tab → kéo thả file (hoặc bấm "Chọn file" / "Chọn thư mục") → bấm "Xử lý" → chờ thanh tiến trình → bấm "Tải file Excel"**. Có thể chọn cả thư mục (kể cả thư mục con) và file nén lồng nhau.

## 6 tab

| Tab | Bạn đưa vào | Bạn nhận lại |
|---|---|---|
| **Tờ khai hải quan** | File Excel tờ khai HQ7X (xuất) / HQ7N (nhập) hoặc file nén | Excel 3 sheet: *Theo dõi hồ sơ*, *Tổng hợp*, *Kiểm tra*. Tờ khai trùng số bị loại, có ghi ở sheet KIỂM TRA |
| **Hóa đơn nước ngoài** | Hóa đơn PDF của nhà cung cấp nước ngoài (kể cả PDF scan) | Bảng tính thuế nhà thầu. Có thể chọn kết quả của tab *Tỷ giá* + ngân hàng để quy đổi ngoại tệ |
| **Tỷ giá ngân hàng** | Bảng tỷ giá PDF/Excel/CSV/TXT của ngân hàng | Bảng tỷ giá theo ngày (dùng lại ở tab Hóa đơn nước ngoài) |
| **Bảng kê GTGT** | Hóa đơn GTGT trong nước (PDF) | Bảng kê mua vào / bán ra. Nhập **MST công ty bạn** (10 hoặc 13 số) và chọn *Tự nhận / Mua vào / Bán ra* |
| **Hóa đơn Meta** | Hóa đơn quảng cáo Meta | Bảng kê (chọn kiểu *basic* hoặc *tax*) |
| **TaxAI** | (không cần file) | Tra cứu văn bản pháp luật thuế – kế toán, công cụ tính, mẫu biểu, hỏi đáp AI |

## Những điều cần biết (quan trọng)

1. **Kết quả chỉ để tham khảo – phải rà soát trước khi dùng cho tờ khai/sổ sách.** Công cụ đọc PDF tự động nên có thể sai ở file scan mờ, mẫu lạ. Cột "độ tin cậy" và sheet KIỂM TRA cho biết chỗ nghi ngờ.
2. **File gốc bạn tải lên bị xóa khỏi máy chủ ngay sau khi xử lý xong.** Chỉ file kết quả được giữ **14 ngày** (đổi bằng `TOOLS_RETENTION_DAYS` trong `.env`) rồi tự xóa. Hãy tải về và lưu vào hồ sơ. Bạn cũng có thể xóa sớm bằng biểu tượng thùng rác trong "Lịch sử gần đây".
3. **Ai thấy gì:** nhân viên chỉ thấy lịch sử của chính mình; Quản trị viên thấy của cả tổ chức. Doanh nghiệp này không thấy dữ liệu doanh nghiệp khác. Mọi lần chạy/tải/xóa đều ghi vào *Nhật ký hoạt động*.
4. **Quyền:** quyền mới `tool:use` ("Dùng công cụ nghiệp vụ"). Có sẵn cho Quản trị, Kế toán trưởng, Quản lý, Người duyệt, Nhân viên. Vai trò tự tạo trước đây không tự có quyền này – vào *Nhân viên & Team → vai trò* để bật nếu cần.
5. **Giới hạn:** tối đa 500 MB / lần, 3000 file / lần, tối đa 3 việc chạy cùng lúc trong một tổ chức (có thể chỉnh trong `.env`: `TOOLS_MAX_UPLOAD_MB`, `TOOLS_MAX_FILES`). Việc quá 60 phút bị dừng.
6. **PDF scan (OCR):** bản Windows gốc dùng OCR của Windows. Trên máy chủ dùng **RapidOCR** (Linux) nên chất lượng có thể khác. Hãy thử vài hóa đơn thật của bạn trước khi tin dùng.
7. **TaxAI:**
   * Đăng nhập tự động theo tài khoản TaxFlow, không cần tài khoản riêng. Quản trị viên TaxFlow có quyền quản trị TaxAI.
   * **Kho văn bản pháp luật (97 văn bản) dùng chung cho mọi doanh nghiệp** trên hệ thống này – tình trạng hiệu lực/duyệt văn bản mới do quản trị viên đặt sẽ hiện cho tất cả. Cuộc hội thoại và học tập của mỗi người là riêng.
   * Phần **"Hỏi đáp AI" mặc định tắt**. Bật bằng cách điền `GEMINI_API_KEY` trong `.env` rồi `docker compose up -d`. **Khi bật, câu hỏi và các điều khoản liên quan được gửi tới Google.** Đừng đưa thông tin khách hàng/bí mật vào câu hỏi.
   * Nội dung pháp luật chỉ để tra cứu; hãy đối chiếu văn bản gốc, đây không phải tư vấn pháp lý.

## Cập nhật lên bản có tab Công cụ

Giải nén bản mới **đè lên cùng thư mục TaxFlow cũ** (để giữ file `.env` và dữ liệu), rồi chạy lại file cài đặt như lần đầu (`cai-dat-windows.bat` / `cai-dat-mac.command` / `bash scripts/chay.sh`). Hệ thống tự cập nhật cơ sở dữ liệu. **Lần dựng đầu mất thêm khoảng 5–10 phút** vì có thêm 2 dịch vụ (`tools`, `taxai`) và thư viện đọc PDF/OCR (image thêm ~1,5–2 GB).

Máy chủ nên có RAM từ 4 GB (khuyến nghị 8 GB nếu xử lý nhiều PDF scan).

## Gặp sự cố

| Triệu chứng | Cách xử lý |
|---|---|
| Việc cứ "Đang chờ" mãi | Dịch vụ `tools` chưa chạy: `docker compose ps`, rồi `docker compose logs tools` |
| TaxAI hiện trang trắng/lỗi | `docker compose logs taxai`; lần đầu khởi động cần ~30 giây để giải nén dữ liệu |
| Báo "kết quả đã hết hạn" | Quá 14 ngày, hãy chạy lại |
| Không thấy mục Công cụ | Tài khoản chưa có quyền `tool:use` |
