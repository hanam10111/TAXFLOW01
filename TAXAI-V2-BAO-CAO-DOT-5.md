# TaxAI V2 – Báo cáo Đợt 5 (Nền tảng doanh nghiệp) và tổng kết nghiệm thu

Quy ước: **PASS** = đã chạy thật và đạt · **FAIL** = chạy và không đạt · **BLOCKED** = không làm được vì thiếu điều kiện bên ngoài · **NOT TESTED** = chưa chạy.

## 1. Đã làm trong Đợt 5

| Hạng mục | Nội dung | Kết quả |
|---|---|---|
| Dashboard | Trang **Tổng quan**: văn bản (đã/chưa xác minh, thiếu ngày hiệu lực, mới 30 ngày), biểu mẫu, công thức (đang áp dụng/đã duyệt), thống kê hỏi đáp AI, cảnh báo pháp lý/công thức/hệ thống, hoạt động gần đây. Số liệu tính từ CSDL, test đối chiếu từng con số với SQL. | PASS |
| Duyệt công thức | Giao diện duyệt / thu hồi / xem lịch sử. Duyệt bắt buộc ghi chú + xác nhận đã có phép tính độc lập; thu hồi bắt buộc lý do. Đã bấm thật trên trình duyệt (duyệt → thu hồi). | PASS |
| Phân quyền (RBAC) | Bảng quyền đọc từ route đang chạy. Test tự động: mọi API `/api/admin/*` có kiểm tra quyền; với **mọi** route có yêu cầu vai trò, người chưa đăng nhập nhận 401 và mọi vai trò thấp hơn nhận 403 (hơn 30 tổ hợp). | PASS |
| **Lỗi phân quyền được phát hiện & sửa** | Vai trò `legal_reviewer`/`super_admin` bị đặt lại về mặc định sau tối đa 5 phút → không ai dùng được chức năng sao lưu. Nay giữ nguyên; thu quyền ở TaxFlow thì mất quyền cao; chưa có super_admin thì quản trị TaxFlow đầu tiên thành super_admin. | PASS (6 test) |
| Sao lưu / khôi phục | Tự động mỗi 24 giờ + trước mỗi lần nâng cấp; kiểm tra sha256 + toàn vẹn; **khôi phục thử** không đụng dữ liệu thật; tải về; khôi phục thật bằng dòng lệnh. Vòng kiểm chứng đầy đủ: sao lưu → xóa dữ liệu → khôi phục → số liệu trở lại, bản cũ vẫn được giữ; bản hỏng bị từ chối. | PASS |
| Lỗi tìm ra khi thử trên giao diện thật | Khôi phục thử báo KHÔNG ĐẠT oan với bản sao lưu trước lần nâng cấp đầu tiên (chưa có bảng phiên bản). Đã sửa + 2 test. | PASS |
| Giám sát | Trang **Hệ thống**: toàn vẹn CSDL, phiên bản cấu trúc, ổ đĩa, tuổi bản sao lưu, công thức bị sửa lặng lẽ, lỗi 24 giờ. Lỗi ngoại lệ ghi vào `system_events`; người dùng thấy thông báo thân thiện, không lộ chi tiết kỹ thuật. | PASS |
| Bảo vệ API | Giới hạn tần suất theo người dùng (429 + số giây chờ; người khác không bị ảnh hưởng), tiêu đề bảo mật. | PASS |
| Bảo mật tải file (TaxFlow API) | Kiểm tra nội dung khớp đuôi, chặn exe/ELF/script/HTML đổi tên, file rỗng. Đã chạy **bộ test API thật với PostgreSQL + Redis** (72/72) sau khi sửa các bài test cũ dùng dữ liệu giả cho .pdf. | PASS |
| Chống bom nén | Giới hạn tổng dung lượng giải nén (4 GB), số file (50.000), 4 tầng lồng; đường dẫn lén ra ngoài vẫn bị chặn. | PASS (6 test) |
| Quét bí mật | `scripts/kiem-tra-bi-mat.py`: khóa API/khóa riêng/mật khẩu gán cứng/`.env`/CSDL đóng kèm có tài khoản. Quét toàn bộ mã nguồn **và** gói zip: không có bí mật thật; 8 chuỗi là mật khẩu CSDL thử nghiệm/dữ liệu mẫu phát triển, đã ghi rõ lý do trong danh sách cho phép. CSDL TaxAI đóng kèm **không** chứa tài khoản người dùng. | PASS |
| Lỗ hổng cấu hình đã sửa | MinIO (tùy chọn) có mật khẩu mặc định `minio-secret-change` và mở cổng ra mọi địa chỉ → nay không còn mật khẩu mặc định, chỉ mở cổng trên chính máy chủ. | Đã sửa; `docker compose config` hợp lệ |
| Script sao lưu ngoài máy | Trước đây chép thẳng tệp SQLite đang dùng (có thể hỏng bản sao) → nay xuất bản chụp nhất quán. | Sửa xong; **NOT TESTED** (không có Docker) |
| Tài liệu | `HUONG-DAN-SAO-LUU-KHOI-PHUC.md`, `CHANGELOG.md`, báo cáo từng đợt. | Xong |

## 2. Kết quả kiểm thử tổng

| Bộ kiểm thử | Kết quả |
|---|---|
| Python (TaxAI + công cụ), 245 test | **PASS** 245/245 |
| API NestJS (PostgreSQL + Redis thật), 72 test | **PASS** 72/72 (+ biên dịch TypeScript không lỗi) |
| Kiểm tra "đột biến" (cố ý phá điểm kiểm soát xem test có bắt không) – Đợt 5 | 6/6 điểm phân quyền/sao lưu/giới hạn bị bắt; 2/2 điểm chống bom nén; 1 điểm kiểm tra nội dung file bị bắt |
| Giao diện thật (Playwright, server thật): Tổng quan, Công thức, Hệ thống, Sao lưu, Phân quyền, người dùng thường, điện thoại; Hỏi đáp AI; Lập biểu | **PASS**, không lỗi JS (chỉ có HTTP 400 *có chủ ý*: hệ thống từ chối mẫu "chính thức" thiếu căn cứ) |
| Cài đặt bằng Docker thật, dựng lại image, Windows/Mac installer | **NOT TESTED** (môi trường thử không có Docker/Windows/Mac) |
| Gọi AI thật (Gemini/Anthropic) | **NOT TESTED** (không có khóa/mạng) |
| Tải lớn / nhiều người dùng đồng thời | **NOT TESTED** |
| Quét virus nội dung file | **KHÔNG LÀM** (chỉ kiểm tra loại file/kích thước/bom nén) |

## 3. Đối chiếu tiêu chuẩn nghiệm thu (Phần XIII của prompt)

| Hạng mục | Đánh giá trung thực |
|---|---|
| Dữ liệu – có kiểm tra toàn vẹn | **Đạt**: kiểm tra chất lượng dữ liệu, kiểm tra toàn vẹn khi sao lưu/khôi phục |
| Văn bản pháp luật – có nguồn & trạng thái hiệu lực | **Đạt một phần**: có cơ chế; nhưng **0/97 văn bản được người xác minh**, **26 văn bản thiếu ngày hiệu lực** (11 gợi ý đang chờ duyệt). Hệ thống nói rõ "chưa xác minh/không xác định được" thay vì khẳng định |
| Biểu mẫu – đối chiếu đúng phiên bản | **Đạt một phần**: 3 bảng tính nội bộ có cấu trúc; mẫu chính thức của cơ quan thuế **chưa có cấu trúc chỉ tiêu** (cần nhập từ nguồn chính thức) |
| Công thức – có căn cứ & kiểm thử | **Đạt về cơ chế**: 8 phiên bản đều có căn cứ và test, nhưng **0/8 đã được người duyệt** → mọi kết quả đang mang nhãn THAM KHẢO. 10 công thức cũ còn dùng số thực |
| AI – có trích dẫn nguồn | **Đạt** (kèm bộ chặn); đường AI thật chưa thử |
| Database – migration không mất dữ liệu | **Đạt**: 6 migration, mỗi lần có sao lưu kiểm chứng + so số bản ghi |
| API – chức năng thực sự hoạt động | **Đạt** theo các bộ test trên |
| Giao diện – không có nút giả | **Đạt** theo kiểm tra trình duyệt cho các trang đã làm; chưa duyệt từng nút của toàn bộ ứng dụng gốc |
| Bảo mật | **Đạt một phần**: RBAC, giới hạn tần suất, kiểm tra file, bom nén, quét bí mật; còn thiếu quét virus, quản lý/thu hồi từng phiên đăng nhập trong TaxAI (phiên do TaxFlow quản lý), giới hạn tần suất chỉ nằm trong bộ nhớ của tiến trình (mất khi khởi động lại) |
| Backup – khôi phục được | **Đạt** (kiểm chứng bằng test + khôi phục thử); script ngoài máy và lệnh `docker compose` **chưa thử trên Docker thật** |
| Kiểm thử – có báo cáo | **Đạt** (các báo cáo Đợt 1–5) |

**Kết luận: KHÔNG tuyên bố TAXAI V2.0 "hoàn thành" theo Phần XIII.** Phần mềm chạy được và các cơ chế an toàn đã có, nhưng hai điều kiện nghiệm thu về *nội dung pháp lý* (văn bản được xác minh, công thức được duyệt) cần **con người có thẩm quyền** làm, hệ thống không tự làm được.

## 4. Danh sách chưa hoàn thành / bị chặn (Phần XII mục 20)

**Cần người có chuyên môn làm (không phải lỗi phần mềm):**
1. Xác minh 97 văn bản (hiện 0) và duyệt 11 gợi ý ngày hiệu lực; bổ sung ngày hiệu lực cho 26 văn bản còn thiếu.
2. Duyệt 8 phiên bản công thức (Tổng quan → Công thức) sau khi tự đối chiếu bằng phép tính độc lập.
3. Cung cấp cấu trúc chỉ tiêu của biểu mẫu chính thức (hệ thống không tự bịa).
4. 8 văn bản còn thiếu trong dữ liệu (Đợt 1b) cần nguồn.

**Bị chặn do môi trường:**
5. Tự động đối chiếu với nguồn chính thức: trang vbpl.vn chặn truy cập tự động (403).
6. Thử AI thật, Docker thật, bộ cài Windows/Mac, tải lớn: môi trường thử không có.

**Chưa làm (ngoài phạm vi các đợt đã thống nhất):**
7. **TaxAI Academy (Phần VI)**: hiện chỉ có thẻ ghi nhớ/câu hỏi điền khuyết sinh trực tiếp từ nguyên văn (bản cũ). Chưa có bài tập định khoản, tự luận, chấm điểm, thống kê điểm yếu. Quy tắc "không tạo câu hỏi không có căn cứ" nghĩa là chỉ nên sinh bài từ văn bản **đã xác minh** – hiện chưa có văn bản nào.
8. Agent Kế toán (định khoản) và Hóa đơn/Chứng từ ngay trong TaxAI: cần hệ thống tài khoản đã xác minh; hiện chỉ hướng dẫn sang tab Công cụ.
9. 10 công thức cũ (dự phòng, khấu hao, hoàn GTGT, TNDN…) chưa chuyển sang Decimal có phiên bản.
10. Quét virus cho file tải lên; thu hồi từng phiên đăng nhập; giới hạn tần suất dùng chung nhiều tiến trình (Redis).
