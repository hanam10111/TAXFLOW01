# TaxAI V2 – Báo cáo Phần VI: TAXAI ACADEMY

Quy ước: **PASS** = đã chạy thật và đạt · **FAIL** = chạy và không đạt · **BLOCKED** = không làm được vì thiếu điều kiện bên ngoài · **NOT TESTED** = chưa chạy.

## 1. Đã làm

| Yêu cầu của prompt | Cách làm | Kết quả |
|---|---|---|
| Giáo trình, bài học theo chủ đề, dẫn chiếu văn bản | Giáo trình dựng từ 10 khóa có sẵn → văn bản → điều khoản; trang bài học hiển thị **nguyên văn** điều khoản, hiệu lực tại hôm nay, trạng thái xác minh | PASS (giao diện thật). **Không có bài giảng tự viết**: hệ thống không tự bịa nội dung giảng giải; chuyên viên bổ sung sau |
| Trắc nghiệm, nhiều đáp án | Người soạn + người thứ hai duyệt; chấm phía máy chủ; nhiều đáp án có trừ điểm câu sai | PASS |
| Tự luận | Bài mẫu + tiêu chí; **người học tự chấm** (0 / 0,5 / 1), thống kê tách riêng | PASS. **Chưa có AI chấm tự luận** (không có khóa AI để kiểm chứng; chấm sai còn tệ hơn không chấm) |
| Bài tập tính thuế | Tự sinh vô hạn; **đáp án do Calculation Engine tính**, lời giải từng bước, căn cứ từ chính công thức; 3 công thức hỗ trợ (TNCN lương, tiền chậm nộp, GTGT khấu trừ) | PASS – đã đối chiếu với phép tính độc lập viết riêng trong test |
| Bài tập định khoản | Người soạn; bắt buộc cân Nợ = Có; chấm từng dòng, chấp nhận thứ tự khác và cách gõ số khác nhau | PASS. **Không tự sinh** (chưa có hệ thống tài khoản đã xác minh để máy dựa vào) |
| Điền khuyết tự sinh | Chỉ từ văn bản `VERIFIED`; lấy nguyên văn một câu, bỏ đúng một con số/thời hạn | PASS về cơ chế (test dùng văn bản được đánh dấu xác minh trong CSDL thử). **Thực tế hôm nay sinh được 0 câu** vì 0/97 văn bản đã xác minh – hệ thống nói rõ điều đó |
| Đáp án giải thích + dẫn chiếu | Mỗi câu có giải thích bắt buộc và mục «Căn cứ» mở ra nguyên văn điều khoản | PASS |
| Theo dõi tiến độ, chấm điểm, thống kê kiến thức yếu | Trang Tiến độ: theo chủ đề/dạng bài, chủ đề yếu (≥ 3 lượt và < 60%), chuỗi ngày học, bài kiểm tra | PASS |
| «Không tạo câu hỏi có đáp án sai hoặc không có căn cứ» | Không có căn cứ ⇒ không lưu được; trích dẫn không có nguyên văn ⇒ bị từ chối; điều khoản đổi sau khi duyệt ⇒ câu tự **tạm ngừng**; văn bản hết hiệu lực / công thức bị sửa ⇒ tạm ngừng | PASS (đã thử phá từng điểm – mục 3) |

### Độ tin cậy (nhãn trên mỗi câu)
- **Đã xác minh**: mọi văn bản căn cứ đã được người có thẩm quyền xác minh với nguồn chính thức, còn hiệu lực, công thức (nếu có) đã duyệt.
- **Tham khảo**: thiếu một trong các điều kiện trên. Người học phải bỏ tích «Chỉ nội dung đã xác minh» mới thấy.
- **Tạm ngừng**: không bao giờ được phục vụ.

## 2. Tình trạng dữ liệu thật hôm nay (không tô vẽ)

- **0 câu hỏi ở mức «Đã xác minh»**: 0/97 văn bản đã được xác minh, 8 phiên bản công thức chưa được duyệt. Việc này do con người (quản trị pháp lý) làm ở tab Pháp lý và Công thức; khi họ xác minh, câu hỏi liên quan tự lên mức «Đã xác minh» mà không cần sửa gì.
- **154 câu trắc nghiệm cũ** được nhập ở trạng thái **Nháp** (người học không thấy). Máy kiểm tra: căn cứ có thật, trích dẫn có nguyên văn – kết quả 154/154 không phát hiện lỗi cấu trúc. **Máy không kiểm tra được đáp án đúng hay sai về nội dung**; cần chuyên viên đọc và duyệt (tab «Ngân hàng câu hỏi», duyệt hàng loạt tối đa 50 câu, phải ghi chú và xác nhận đã đọc).
- Bài tính thuế sinh ra hiện ở mức *Tham khảo* (văn bản chưa xác minh, công thức chưa duyệt), đáp án vẫn do Calculation Engine tính.

## 3. Kiểm thử

| Bộ kiểm thử | Kết quả |
|---|---|
| Python toàn bộ: **304 test** (245 cũ + **59 test Academy**) | **PASS** 304/304 |
| Test Academy gồm | kiểm tra cấu trúc 6 dạng; căn cứ/nguyên văn; độ tin cậy (đã xác minh / tham khảo / tạm ngừng do hết hiệu lực, đổi điều khoản, mất điều, công thức drift); hai người; nhập 154 câu cũ idempotent và ẩn; sinh điền khuyết (từ chối khi chưa có văn bản xác minh; khớp nguyên văn; chỉ từ văn bản đã xác minh); đáp án tính thuế = phép tính độc lập; chấm điểm các dạng và cách gõ tiền; bài kiểm tra (không lộ đáp án, không sửa lại, cách ly người dùng, nộp 2 lần); chủ đề yếu; HTTP: đăng nhập, phân quyền, luồng soạn–duyệt, tính thuế end-to-end |
| Kiểm tra «đột biến» (cố ý phá điểm kiểm soát) | 15 điểm thử: **14 bị test bắt**; 1 không bị bắt vì là lớp bảo vệ thừa (văn bản chưa xác minh đã bị chặn bởi nhánh «hiệu lực chưa xác minh» ngay trước đó) nên giữ nguyên. 1 điểm lọt ở lần đầu (sinh điền khuyết không lọc `VERIFIED`) → đã bổ sung test và bắt được |
| Giao diện thật (Playwright, máy chủ gunicorn thật, 3 vai trò) | **PASS**: soạn câu → gửi duyệt → tác giả tự duyệt bị từ chối → người thứ hai duyệt; học viên làm đủ 6 dạng (trắc nghiệm, nhiều đáp án, điền khuyết, định khoản, tự luận 2 bước, tính thuế gõ `3.110.000`); bài kiểm tra; tiến độ; người học không vào được tab quản trị; **không có lỗi JS / HTTP bất thường**; điện thoại 390 px không tràn ngang (Tổng quan, Bài học, Luyện tập, Kiểm tra, Tiến độ, Ngân hàng, Chi tiết, Soạn câu) |
| Gọi AI thật / tải lớn / Docker | **NOT TESTED** (không có điều kiện trong môi trường thử) |

## 4. Lỗi tìm thấy khi làm và đã sửa

- Tên hàm API trùng hàm có sẵn của TaxAI (`stats`) làm máy chủ không khởi động → đặt tiền tố `ac_`.
- Công thức chưa được nạp nên sinh bài tính thuế ra rỗng → nạp công thức đúng cách.
- Chấm định khoản coi `1000000` khác `1000000.00` và không hiểu `1.000.000` → chuẩn hóa số tiền kiểu Việt Nam.
- Nút Duyệt / Từ chối / Gỡ trên giao diện gửi sai đường dẫn (phát hiện bằng chạy thật trên trình duyệt) → đã sửa.
- Test Academy từng tạo người dùng trùng email với test cũ làm 1 test cũ hỏng → đổi email, 304/304 đạt.

## 5. Chưa làm / hạn chế

1. Bài giảng giảng giải do chuyên viên soạn (hiện giáo trình = nguyên văn điều khoản).
2. AI chấm tự luận; AI soạn câu hỏi lý thuyết tự động (cố ý không làm: không có cách máy bảo đảm phương án nhiễu là sai).
3. Tự sinh bài định khoản (cần hệ thống tài khoản đã xác minh).
4. Tính thuế tự sinh chỉ có 3 công thức; thuế TNDN, thuế nhà thầu… chưa có.
5. Thẻ ghi nhớ cũ vẫn lấy nguyên văn điều khoản, chưa qua kiểm duyệt (đã ghi rõ trên trang).
6. Duyệt câu hỏi là việc của con người; hệ thống chưa tự có câu «Đã xác minh» nào cho đến khi văn bản được xác minh.

## 6. Cấu hình

- `ACADEMY_ALLOW_SELF_APPROVE=1` cho phép người soạn tự duyệt (chỉ dùng khi nhóm có đúng một chuyên viên). Mặc định tắt (cần người thứ hai).
