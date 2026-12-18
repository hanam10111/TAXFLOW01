# TaxFlow V5 – Báo cáo Phase 1–2 (Lần 2): Danh tính, tổ chức và vòng đời tài khoản

Ngày: 2026-12-17 · Commit: xem `git log` (dòng "V5 Phase 1–2") · Thiết kế chi tiết: `docs/05-V5-IDENTITY.md`

## Tóm tắt một dòng
Đã làm được: **một email dùng ở nhiều tổ chức, quên/đặt lại mật khẩu qua email, đăng ký tổ chức + xác thực email, mời nhân viên qua email, đăng xuất mọi thiết bị, tạm ngưng tổ chức, tài khoản quản trị nền tảng tách biệt hoàn toàn khỏi tổ chức**. Chưa làm (nêu rõ ở mục 11–12): **Postgres RLS**, cách ly tổ chức trong TaxAI, giao diện quản trị nền tảng, chuyển tổ chức không đăng nhập lại.

## Đã kiểm tra trước khi làm (yêu cầu 1–4 của bạn)
- Đọc lại trạng thái Phase 0 (commit `d69005d`) và toàn bộ kết quả kiểm thử trước đó: **281 đạt / 29 bỏ qua / 0 lỗi** làm mốc so sánh.
- Sao lưu CSDL mẫu bằng `pg_dump -Fc` **trước** khi đổi cấu trúc; áp dụng migration lên một **bản sao khôi phục** trước, rồi mới áp dụng thật; `prisma migrate diff` báo schema và DB khớp. Không xóa hay ghi đè dữ liệu thật; migration chỉ thêm/nới lỏng.
- Sau khi sửa, chạy lại **toàn bộ** kiểm thử cũ (không chỉ kiểm thử mới) để bảo đảm không hỏng chức năng đang chạy.

## 1. Những phần đã kiểm tra
Luồng đăng nhập/phiên/khóa tài khoản/2FA hiện có; ràng buộc email duy nhất; ngữ cảnh người dùng (cache 10 giây); scheduler; CLI đặt lại mật khẩu; Guard JWT; toàn bộ route có `:id` (quét tự động cách ly tổ chức).

## 2. Những phần đã sửa
| Vấn đề | Cách sửa |
|---|---|
| Email là duy nhất toàn hệ thống → một người ở 2 văn phòng không dùng được | Duy nhất theo `[tổ chức, email]`; đăng nhập có bước chọn tổ chức |
| JWT thiếu `sub`/`sid` vẫn lọt qua Guard | AuthGuard từ chối (401) |
| Scheduler vẫn chạy nhắc việc cho tổ chức bị ngưng | 3 truy vấn chỉ lấy tổ chức `ACTIVE` |
| CLI đặt lại mật khẩu nhầm khi email trùng nhiều tổ chức | Bắt buộc `ORG_SLUG` khi trùng (thoát mã 4) |
| Gửi dồn nhiều yêu cầu quên mật khẩu có thể vượt hạn mức 3 email/giờ (phát hiện bằng test: nhận 4) | Xếp hàng theo tài khoản (`serial`) rồi mới kiểm tra hạn mức |
| Test cũ `core.spec.ts` khẳng định "email trùng giữa các tổ chức bị từ chối" | Đổi theo quy tắc mới (trùng giữa tổ chức hợp lệ, trong cùng tổ chức vẫn 409) – đây là thay đổi hành vi **có chủ đích** |
| Bảng "Phiên đăng nhập" trên điện thoại không cuộn được bằng bàn phím khi không có nút bên trong (axe) | `TableWrap` có thuộc tính `label` làm vùng cuộn focus được |

## 3. Những phần đã thêm
Xác thực & vòng đời: `forgot-password`, `reset-password`, `register`, `verify-email`, `resend-verification`, `accept-invite`, `logout-all`, mời nhân viên (`/invitations`), tạm ngưng/kích hoạt tổ chức, quản trị nền tảng (đăng nhập riêng, khóa 5 lần sai, 2FA TOTP chống phát lại, nhật ký riêng, tạo tổ chức bằng lời mời cho chủ), CLI `create-platform-admin`, dịch vụ compose `create-platform-admin`. Giao diện: ô chọn tổ chức khi đăng nhập, thông báo `EMAIL_NOT_VERIFIED`/`ORG_SUSPENDED`/`INVITE_PENDING`, 5 trang công khai (`/forgot-password`, `/reset-password`, `/verify-email`, `/accept-invite`, `/register`), "Mời qua email" + danh sách lời mời (gửi lại/thu hồi) + nhãn "Đang mời", nút "Đăng xuất tất cả thiết bị".

## 4. Chức năng đang chạy thật (có bằng chứng kiểm thử)
Toàn bộ mục 3 ở phía API và giao diện. Email **chỉ gửi thật khi cấu hình SMTP**; khi chưa có, thư được ghi nhận `SKIPPED` (hệ thống không giả vờ đã gửi) — xem mục 13.

## 5. Chức năng còn dữ liệu mẫu / mô phỏng
Không có chức năng mô phỏng mới. Dữ liệu demo `taxflow_ui` có thêm tài khoản/tổ chức thử do kịch bản trình duyệt tạo (chỉ trên CSDL thử nghiệm của sandbox).

## 6. API đã kết nối
`POST /auth/login` (mở rộng), `/auth/forgot-password`, `/auth/reset-password`, `/auth/register`, `/auth/verify-email`, `/auth/resend-verification`, `/auth/accept-invite`, `/auth/logout-all`; `GET/POST /invitations`, `POST /invitations/:id/resend`, `DELETE /invitations/:id`; `/platform-admin/auth/{login,logout-all,2fa/setup,2fa/enable}`, `/platform-admin/{me,organizations,organizations/:id/suspend,organizations/:id/activate,audit-logs}`.

## 7. API chưa kết nối
Giao diện web **chưa gọi** các API `/platform-admin/*` (chỉ dùng qua API/CLI). Chưa có API "cấp quyền hỗ trợ có thời hạn", chuyển tổ chức, gộp danh tính, SSO.

## 8. Bảng dữ liệu
Mới: `auth_tokens`, `platform_admins`, `platform_audit_logs`. Đổi: `users` (+`emailVerifiedAt`, +trạng thái `INVITED`, duy nhất `[organizationId,email]`, index `email`), `organizations` (+`status`, `suspendedAt`, `suspendedReason`). Migration: `20261220090000_v5_identity_platform`.

## 9–10. Kiểm thử đã chạy và kết quả (số liệu thật từ lần chạy cuối)
| Kiểm thử | Kết quả |
|---|---|
| Toàn bộ Jest (API, 28 bộ chạy + 1 bỏ qua) | **293 đạt / 29 bỏ qua / 0 lỗi** (trước đó 281; +12 test mới) |
| `identity-v5.spec.ts` (12 ca) + `tenant-sweep.spec.ts` chạy lại sau khi sửa | 15/15 đạt |
| Trình duyệt thật `e2e/v5-tai-khoan.js` (quên mật khẩu→đặt lại→đăng nhập; đăng ký→chưa xác thực bị chặn→xác thực→vào; mời→kích hoạt→vào; 2 tổ chức→chọn tổ chức; đăng xuất tất cả; axe + cuộn ngang) | **16/16 đạt** ở giao diện sáng, tối và mobile 390 px (xem lưu ý dưới) |
| `tsc --noEmit` API và web; `next build` | Sạch / thành công (có thêm 5 trang công khai) |
| Quét bí mật `kiem-tra-bi-mat.py` trên test và e2e | SẠCH (sửa mật khẩu gán cứng trong test sang dẫn xuất từ `PASSWORD`) |
| CLI `create-platform-admin` (chạy tay) | Tạo mới đạt; chạy lại = đặt lại mật khẩu + tăng `tokenVersion`; mật khẩu yếu bị từ chối |
| Migration trên bản sao dữ liệu (24 tài khoản) | Đạt; schema khớp DB |

Các ca test mới bao gồm: cùng email 2 tổ chức; MST/tên trùng giữa tổ chức; quên mật khẩu không lộ email; token băm/một lần/hết hạn/sai mục đích/bị thay thế; đặt lại thu hồi phiên và mở khóa; hạn mức 3 email/giờ; đăng ký tắt/bật + chưa xác thực; mời/thu hồi/gửi lại/phân quyền/khác tổ chức; đăng xuất tất cả; mất quyền/khóa có hiệu lực ngay; tạm ngưng tổ chức; token nền tảng và token tổ chức không dùng chéo; API nền tảng chỉ trả siêu dữ liệu; 2FA + chống phát lại; khóa sau 5 lần sai.

**Lưu ý trung thực về lần chạy trình duyệt:** lần đầu có 1 ca FAIL do bộ chọn của chính kịch bản (bắt nhầm vùng thông báo của Next.js) và ở mobile axe báo 2 mục: (a) bảng phiên không cuộn được bằng bàn phím → **đã sửa thật** (mục 2); (b) độ tương phản của thông báo toast đang chạy hiệu ứng → không phải lỗi của trang; kịch bản nay chờ toast tắt trước khi quét. Sau sửa, cả ba chế độ đạt 16/16.

## 11. Lỗi / hạn chế còn tồn tại
1. **Postgres RLS chưa làm** – cách ly tổ chức dựa vào ràng buộc ứng dụng (lọc `organizationId` ở mọi truy vấn + khóa ngoại kép + quét tự động). Đã đủ cho hiện tại nhưng chưa có lớp phòng thủ thứ hai ở tầng CSDL.
2. **TaxAI (SQLite) không có khái niệm tổ chức** – chỉ nên bật cho **một** tổ chức tới khi chuyển CSDL.
3. Mô hình "một dòng User = một tài khoản trong một tổ chức": mật khẩu/2FA **riêng từng tổ chức**, chưa có chuyển tổ chức không đăng nhập lại (**PARTIAL**).
4. Quản trị nền tảng **chưa có giao diện web**; chưa có cơ chế "cấp quyền hỗ trợ có thời hạn" (hiện hoàn toàn không có đường truy cập dữ liệu khách – an toàn nhưng hạn chế hỗ trợ).
5. Hàng đợi xếp hạn mức email (`serial`) chạy trong **một tiến trình**; nếu sau này chạy nhiều bản API song song cần đổi sang khóa ở Redis/DB.
6. Tổ chức đăng ký tự phục vụ mà không bao giờ xác thực email sẽ tồn tại ở trạng thái "chưa xác thực" – chưa có job dọn dẹp tự động.
7. Không có migration "down" tự động (mục 3 của `docs/05-V5-IDENTITY.md`: hoàn tác bằng khôi phục sao lưu).

## 12. Rủi ro
- Đăng ký tự phục vụ (`SELF_REGISTRATION=1`) mở cửa cho người lạ tạo tổ chức: chỉ bật khi đã có SMTP, tên miền chính thức và theo dõi lạm dụng (đã có giới hạn tần suất 3 lần/phút/IP).
- Khi không có SMTP: lời mời/quên mật khẩu/xác thực **không tới được** người nhận → người dùng bị kẹt (hướng dẫn có phương án dự phòng: tạo mật khẩu tạm, đặt lại bởi quản trị viên).
- Email trùng giữa tổ chức làm đăng nhập có thêm một bước chọn; người dùng cần hiểu mỗi tổ chức là một mật khẩu riêng.
- Các hạng mục pháp lý/thương mại (điều khoản, chính sách dữ liệu cá nhân, hợp đồng xử lý dữ liệu) chưa thuộc phạm vi đợt này.

## 13. Việc cần môi trường bên ngoài
SMTP thật (`SMTP_HOST/PORT/USER/PASS/FROM`) để email tới người nhận · `APP_URL` đúng tên miền công khai (liên kết trong email) · `SELF_REGISTRATION=1` nếu muốn mở đăng ký · tài khoản quản trị nền tảng đầu tiên tạo bằng CLI · CSDL production cần sao lưu trước khi nâng cấp (xem `HUONG-DAN-SAO-LUU-KHOI-PHUC.md`).

## 14. Trạng thái nghiệm thu (theo nhãn V5)
| Hạng mục | Nhãn | Bằng chứng |
|---|---|---|
| Quên/đặt lại mật khẩu qua email | **DONE** (gửi thật cần SMTP – BLOCKED ở phần giao thư) | jest + trình duyệt |
| Đăng ký tổ chức + xác thực email | **DONE** (mặc định tắt) | jest + trình duyệt |
| Mời nhân viên qua email (gửi lại/thu hồi) | **DONE** | jest + trình duyệt |
| Đăng xuất mọi thiết bị; thu hồi quyền/khóa tức thời | **DONE** | jest + trình duyệt |
| Tạm ngưng/kích hoạt tổ chức | **DONE** (API) | jest |
| Một email – nhiều tổ chức (chọn tổ chức khi đăng nhập) | **PARTIAL** (chưa chuyển tổ chức không đăng nhập lại, chưa SSO) | jest + trình duyệt |
| Quản trị nền tảng tách biệt (API + CLI + 2FA + nhật ký) | **PARTIAL** (chưa giao diện, chưa cấp quyền hỗ trợ) | jest + CLI |
| Postgres RLS | **NOT STARTED** | — |
| Cách ly tổ chức trong TaxAI | **NOT STARTED** | — |
| Gửi email thật tới người nhận | **BLOCKED** (cần SMTP) | outbox ghi nhận `SKIPPED` trung thực |

**Điều kiện chuyển sang Phase tiếp theo:** các lỗi/rủi ro còn tồn tại đã ghi ở mục 11–12; không có lỗi chặn nào mở. Lần 3 (Phase 3: doanh nghiệp khách hàng, nhân sự, công việc theo V5) có thể bắt đầu; RLS nên được xếp lịch trước khi bán cho nhiều khách.
