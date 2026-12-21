# 07 – Quy trình ứng phó sự cố (V5 Phase 9)

Dành cho người vận hành máy chủ TaxFlow. Mục tiêu: **phát hiện → khoanh vùng → khắc phục → khôi phục → rút kinh nghiệm**. Luôn ghi lại giờ và việc đã làm.

## 1. Mức độ
| Mức | Ví dụ | Thời gian phản ứng |
|---|---|---|
| P1 – Nghiêm trọng | Nghi lộ dữ liệu khách; ai đó vào được tài khoản quản trị; hệ thống sập | Ngay lập tức |
| P2 – Cao | Một tổ chức không đăng nhập được; email/sao lưu hỏng nhiều ngày | Trong ngày |
| P3 – Thường | Lỗi hiển thị, job nền lỗi lẻ | Trong tuần |

## 2. Nghi ngờ tài khoản bị chiếm / lộ mật khẩu (P1)
1. Quản trị tổ chức: **Nhân viên → khóa tài khoản** (thu hồi mọi phiên ngay) hoặc *Đăng xuất mọi thiết bị*.
2. Đặt lại mật khẩu: `quen-mat-khau-*.bat/.command` hoặc nút *Đặt lại mật khẩu*; yêu cầu bật 2FA.
3. Xem **Nhật ký hoạt động** (lọc theo người dùng, `auth.*`) để biết đã làm gì, từ IP nào, lúc nào.
4. Nếu nghi lộ **JWT_SECRET** hoặc máy chủ: đổi `JWT_SECRET` trong `.env` rồi `bash scripts/chay.sh` (mọi người phải đăng nhập lại), đổi mật khẩu CSDL, SMTP, S3.

## 3. Nghi lộ dữ liệu khách (P1)
1. Khoanh vùng: tổ chức nào, doanh nghiệp/tài liệu nào (nhật ký `document.download`, `*.export`).
2. Tạm dừng truy cập: khóa tài khoản liên quan; nếu cần, quản trị nền tảng tạm ngưng tổ chức (`platform-admin`).
3. Giữ nguyên bằng chứng: **không xóa nhật ký** (bảng nhật ký bất biến); chụp bản sao lưu hiện tại.
4. Thông báo: thông báo cho khách hàng bị ảnh hưởng và cơ quan có thẩm quyền **theo quy định pháp luật hiện hành** (xin ý kiến tư vấn pháp lý; luật bảo vệ dữ liệu cá nhân yêu cầu thông báo trong thời hạn ngắn).
5. Khắc phục nguyên nhân gốc (lỗ hổng, quyền quá rộng), cập nhật test để lỗi không lặp lại.

## 4. Hệ thống sập / dữ liệu hỏng (P1–P2)
1. `docker compose ps` và `docker compose logs --tail=200 api` xem dịch vụ nào lỗi; `GET /api/health` kiểm tra nhanh.
2. Lỗi sau khi cập nhật phiên bản → **hoàn tác**: `bash scripts/hoan-tac.sh` (xem `HUONG-DAN-DAT-LEN-MAY-CHU.md`).
3. Dữ liệu hỏng: khôi phục từ bản sao lưu gần nhất (xem `HUONG-DAN-SAO-LUU-KHOI-PHUC.md`). **Luôn diễn tập trên CSDL tạm trước** bằng `scripts/kiem-tra-khoi-phuc-db.sh`.
4. Sau khi khôi phục, báo cho người dùng khoảng thời gian có thể mất dữ liệu (từ lần sao lưu đến lúc sự cố).

## 5. Việc nền lỗi (P3)
Menu **Hệ thống → Tác vụ nền** (quản trị tổ chức) và API `GET /api/platform-admin/jobs` (quản trị nền tảng) cho biết job nào lỗi, lỗi gì; chạy lại bằng `POST /api/platform-admin/jobs/:name/run`.

## 6. Sau sự cố (trong 5 ngày làm việc)
Ghi: chuyện gì xảy ra, ảnh hưởng ai, phát hiện thế nào, đã xử lý thế nào, vì sao xảy ra, thay đổi gì để không lặp lại (test/cảnh báo/quy trình). Lưu ở nơi ngoài hệ thống (không để trong chính hệ thống bị sự cố).

## 7. Liên hệ
Điền khi triển khai thật: người phụ trách kỹ thuật, người phụ trách pháp lý/dữ liệu cá nhân, nhà cung cấp hạ tầng.
