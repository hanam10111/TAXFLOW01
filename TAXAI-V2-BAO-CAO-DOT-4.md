# TaxAI V2 – Báo cáo Đợt 4: Hệ thống AI Agent

Nguyên tắc: **không bịa dữ liệu pháp luật, không để AI tự tính nhẩm, không ghi PASS nếu chưa chạy thật.**

## 1. Đã làm gì

Khi hỏi ở trang TaxAI, câu hỏi đi qua **Master Agent**, tự chọn agent phù hợp rồi tổng hợp câu trả lời kèm căn cứ.

| Agent | Tình trạng | Làm được gì |
|---|---|---|
| Master | Hoàn chỉnh | Nhận câu hỏi → nhận diện lĩnh vực → gọi agent → kiểm tra căn cứ → trả lời. Ghi lại từng bước ("Cách hệ thống trả lời"). |
| Legal Research | Hoàn chỉnh | Tra kho văn bản (Đợt 1), gắn trạng thái hiệu lực **tại ngày hỏi**, cảnh báo văn bản chưa rõ hiệu lực/chưa xác minh. |
| Tax Calculation | Một phần | Tự đọc số liệu từ câu hỏi và gọi **Calculation Engine** (Đợt 2) cho: TNCN lương/tiền công, tiền chậm nộp, GTGT khấu trừ (một dòng bán ra). Thiếu số liệu → **hỏi lại**, không đoán (ví dụ không tự giả định thuế suất). Các công thức còn lại → hướng dẫn sang mục Tiện ích. |
| Tax Form | Giới hạn | Trả lời từ danh mục biểu mẫu (Đợt 3). Nếu chưa có cấu trúc chỉ tiêu chính thức thì nói rõ "CHƯA có", không liệt kê chỉ tiêu. |
| Accounting | Giới hạn | Chưa có hệ thống tài khoản đã xác minh → không tự đưa bút toán. |
| Invoice / Document | Chỉ hướng dẫn | Cần tải file → chuyển sang tab Công cụ. |

Lớp kiểm soát:
- AI ngôn ngữ (LLM) là **tùy chọn** (cần khóa API). Với câu tính toán, AI chỉ được diễn giải; nếu xuất hiện con số lạ không có trong kết quả của Engine thì **bỏ phần diễn giải**.
- Với câu hỏi pháp luật: cảnh báo nếu trích dẫn nguyên văn không có trong nguồn, nhãn sai, hoặc số liệu lạ.
- Mọi lượt được ghi vào `ai_messages`, `ai_citations`, `agent_tasks` (migration 005). Xem: `GET /taxai/api/agents/tasks`, `GET /taxai/api/agents/registry`.
- Kết quả tính vẫn gắn nhãn **"KẾT QUẢ THAM KHẢO"** cho tới khi công thức được duyệt và văn bản căn cứ được xác minh.

## 2. Kết quả kiểm thử

| Hạng mục | Kết quả |
|---|---|
| Bộ test tự động Python toàn dự án (196 test, gồm 22 test agent mới) | **PASS** (đã chạy) |
| Kiểm tra "đột biến" 6 điểm kiểm soát (tắt number-guard, rò lịch sử hội thoại, giả định thuế suất, tắt kiểm tra trích dẫn, tắt chuyển hướng "manual") | **Cả 5 lỗi cố ý đều bị test bắt** (lỗi "manual" ban đầu lọt → đã thêm test, giờ bị bắt) |
| Giao diện thật (Playwright, trình duyệt thật + server thật): hỏi thiếu số liệu, hỏi tiếp, xem bước xử lý, hỏi biểu mẫu, hỏi hóa đơn, hỏi pháp luật, huy hiệu nguồn | **PASS**, không lỗi JS |
| Gọi AI thật (Gemini/Anthropic) | **NOT TESTED** – sandbox không có khóa/mạng; chỉ test bằng AI giả lập |
| Dựng lại Docker image | **NOT TESTED** |
| Dữ liệu thật của bạn / tải lớn / hiệu năng nhiều người | **NOT TESTED** |

## 3. Hạn chế cần biết

1. Trạng thái hiệu lực nhiều văn bản đang "Không xác định được" (thiếu ngày hiệu lực trong dữ liệu; chờ quản trị viên pháp lý duyệt gợi ý ở Đợt 1b). Hệ thống nói rõ điều này thay vì khẳng định.
2. 0/97 văn bản đã được người xác minh → câu trả lời pháp luật luôn kèm cảnh báo "chưa xác minh".
3. Bộ trích số liệu chỉ phủ 3 công thức; câu hỏi diễn đạt lạ có thể bị hỏi lại.
4. Không tự tra cứu nguồn chính thức trên mạng (vbpl.vn chặn truy cập tự động).

## 4. Chưa làm
Đợt 5 – Enterprise Platform (giao diện duyệt công thức, phân quyền chi tiết, bảo mật, sao lưu nâng cao).
