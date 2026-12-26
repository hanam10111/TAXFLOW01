# 06 – Bảo mật, riêng tư & tuân thủ (V5 Phase 9)

Tài liệu này ghi **đúng những gì hệ thống đang làm** và **bằng chứng kiểm thử** cho từng điểm. Chỗ nào chưa làm được ghi rõ ở mục "Chưa làm / rủi ro còn lại". Đây là bản tự đánh giá đối chiếu OWASP ASVS (không phải chứng nhận độc lập).

## 1. Đối chiếu OWASP ASVS (tự đánh giá)

Bằng chứng = test tự động trong `apps/api/test/security-v5.spec.ts` (ký hiệu `SEC:`) và các test sẵn có.

| ASVS | Yêu cầu | Hiện trạng | Bằng chứng |
|---|---|---|---|
| V1/V4.1 | Mọi route yêu cầu đăng nhập, trừ danh sách công khai tường minh | Đạt. `AuthGuard` toàn cục; danh sách route công khai (đăng nhập, đăng ký, quên mật khẩu, trạng thái…) nằm cố định trong test — thêm route công khai mới mà không sửa test sẽ làm test **thất bại** | SEC V4.1 (quét toàn bộ route, mọi phương thức, không token) |
| V4.1/V4.2 | Cách ly dữ liệu giữa các tổ chức (tenant) | Đạt ở tầng ứng dụng (khóa ngoại ghép `[organizationId,id]` + lọc theo tổ chức). **Chưa có Postgres RLS** (xem mục 6) | `tenant-sweep.spec.ts`: ~5600 lượt gọi chéo tổ chức, 0 rò rỉ |
| V4.2 | Chống CSRF với endpoint dùng cookie | Đạt: refresh token chỉ ở cookie `HttpOnly; SameSite=Strict; Path=/api/auth`, đăng nhập/làm mới/đăng xuất kiểm tra `Origin` | SEC V4.2 |
| V4.3 | Không leo thang đặc quyền | Đạt: quyền theo vai trò + quyền riêng từng tài khoản; nhân viên thường bị 403 ở nhật ký/sao lưu/thuê bao/vai trò và không tự đổi vai trò | SEC V4.3, `user-permissions.spec.ts` |
| V2.1 | Chính sách mật khẩu | ≥10 ký tự, có chữ và số, **chặn mật khẩu phổ biến** (password1234, qwerty…, mới ở Phase 9). Băm Argon2 | SEC V2.1 |
| V2.2 | Chống dò mật khẩu | Khóa tài khoản sau 5 lần sai (HTTP 423), giới hạn tốc độ 10 lần/phút/IP ở đăng nhập, thông báo lỗi giống nhau cho "sai email" và "sai mật khẩu" | SEC V2.2 |
| V2.8 | 2FA | TOTP tùy chọn cho từng tài khoản | `core.spec.ts`, `employees-dot5.spec.ts` |
| V3.3/V3.5 | Phiên & token | Access token ngắn hạn gắn với phiên (`sid`); đăng xuất tất cả / đổi mật khẩu / khóa tài khoản làm vô hiệu token cũ; JWT giả (sai chữ ký, `alg=none`, hết hạn, sai khóa, phiên không tồn tại) bị 401 | SEC V3.5, V3.3 |
| V3.7 | Quay vòng refresh token | Dùng lại token đã quay vòng → thu hồi cả họ phiên | SEC V3.7 |
| V5.1/V5.3 | Kiểm tra đầu vào, chống chèn mã | `ValidationPipe` whitelist + `forbidNonWhitelisted` (chặn gán trường lạ); truy vấn qua Prisma tham số hóa. Quét **14.329 tổ hợp** (89 route GET × 23 tham số × 7 payload độc hại): **0 lỗi 5xx** | SEC V5.1, V5.3 |
| V5.2 | XSS | API chỉ trả JSON; React thoát ký tự; tên tệp được chuẩn hóa; CSP chặt trên API | SEC V5.2 |
| V7.4 | Xử lý lỗi không lộ thông tin | Bộ lọc lỗi toàn cục trả thông điệp chung + `requestId`; không có stack/SQL/đường dẫn | SEC V5.4, V7.4 |
| V8.1/V8.3 | Không lộ/không ghi dữ liệu nhạy cảm | Băm mật khẩu, bí mật 2FA, token không bao giờ nằm trong phản hồi hoặc nhật ký kiểm toán | SEC V8.1, V8.3 |
| V8.2/V12 | Tệp tải lên/tải xuống | Kiểm tra loại thật của tệp (không tin đuôi), chống zip bomb, tải về luôn `attachment` + `nosniff` | `file-sniff.spec.ts`, SEC V8.2 |
| V14.4/V14.5 | Tiêu đề bảo mật, CORS | helmet (CSP, nosniff, CORP, HSTS), `X-Frame-Options: DENY` ở web, CORS chỉ cho origin khai báo | SEC V14.4, V14.5 |
| V7.1 | Nhật ký kiểm toán | Mọi thao tác quan trọng ghi `audit_logs` (bảng chặn sửa/xóa bằng trigger), có người làm/IP/trước-sau | `core.spec.ts` |
| V14.2 | Thành phần phụ thuộc | `pnpm audit --prod`: xem mục 4 | CI/`pnpm audit` |

### Lỗi thật đã tìm và sửa trong Phase 9
1. **229 trường hợp lỗi 500** khi tham số truy vấn sai định dạng (UUID không hợp lệ, ngày sai, trạng thái lạ, ký tự NUL) ở `tasks`, `documents`, `companies`, `employees`, `support`, `ai/jobs`… → nay trả **400** gọn gàng (bộ lọc lỗi toàn cục xử lý lỗi xác thực của Prisma/Postgres).
2. Gửi JSON/body quá lớn trả **500** → nay **413/400**.
3. Chấp nhận mật khẩu phổ biến (`password1234`) → nay bị từ chối.
4. Hai thư viện phụ thuộc có lỗ hổng đã biết được nâng cấp bằng `pnpm.overrides` (`postcss`, `uuid`, `unzipper`).

## 2. Riêng tư dữ liệu (rà soát)

**Dữ liệu cá nhân hệ thống giữ:** tài khoản nhân viên (email, họ tên, điện thoại, chức vụ, phòng ban, IP/trình duyệt của phiên), tài khoản Cổng khách hàng (email, họ tên, IP/trình duyệt của phiên) và nội dung trao đổi, đầu mối liên hệ của doanh nghiệp khách hàng (họ tên, email, điện thoại, ghi chú), tài liệu khách hàng tải lên (có thể chứa dữ liệu cá nhân/tài chính), nhật ký hoạt động.

| Vấn đề | Hiện trạng |
|---|---|
| Phân tách theo tổ chức | Mỗi tổ chức chỉ thấy dữ liệu của mình (xem V4 ở trên) |
| Truy cập tối thiểu | Quyền theo vai trò + phạm vi (tất cả / được giao / phòng ban); quyền riêng từng tài khoản |
| Xóa dữ liệu | Xóa mềm → **Thùng rác** → xóa vĩnh viễn (quyền `trash:purge`, có nhật ký). Xóa nhân viên ẩn danh hóa email (`deleted+<id>@deleted.invalid`). Trước khi xóa doanh nghiệp có thể xuất bản sao |
| Xuất dữ liệu | Xuất bản sao doanh nghiệp (zip) và xuất Excel danh mục; sao lưu toàn hệ thống |
| Lưu giữ | Nhật ký hoạt động giữ vô thời hạn (bất biến, phục vụ kiểm toán); kết quả công cụ tự xóa sau `TOOLS_RETENTION_DAYS` (14); nhật ký job nền 30 ngày |
| Bí mật | Mật khẩu băm Argon2; bí mật 2FA, token chỉ lưu dạng băm hoặc không bao giờ trả ra ngoài |
| Chia sẻ với bên thứ ba | Không gửi dữ liệu khách ra dịch vụ bên ngoài. AI/OCR bên ngoài **chưa bật** (BLOCKED); email chỉ đi qua SMTP do bạn cấu hình |

**Chưa làm:** thời hạn lưu trữ tự động theo từng loại dữ liệu (retention timer), quy trình "quyền được xóa" tự phục vụ cho người dùng cuối, mã hóa tệp ở mức ứng dụng (hiện dựa vào mã hóa ổ đĩa/S3 của nơi lưu), TaxAI (SQLite) chưa có `organization_id`.

## 3. Sao lưu & khôi phục

- Sao lưu: `scripts/sao-luu-may-chu.sh` (CSDL + tệp + TaxAI, giữ 14 ngày), có thể đặt `BACKUP_DIR` vào thư mục đồng bộ Drive/OneDrive; trong ứng dụng có mục **Sao lưu** (bản sao theo tổ chức, có kiểm chứng).
- **Diễn tập khôi phục** (mới): `bash scripts/kiem-tra-khoi-phuc-db.sh [--docker] [tên_csdl]` — sao lưu → khôi phục vào CSDL tạm → so số dòng **từng bảng** → xóa CSDL tạm; ĐẠT/KHÔNG ĐẠT. Đã chạy thật trên CSDL mẫu: **ĐẠT – 69 bảng, 9.108 dòng khớp**. Nên chạy hằng tháng.
- Chưa có: sao lưu liên tục (PITR/WAL). Với dữ liệu kế toán quan trọng, mục tiêu hợp lý là sao lưu mỗi đêm + diễn tập hằng tháng (RPO ≤ 24 giờ).

## 4. Phụ thuộc có lỗ hổng đã biết (`pnpm audit --prod`)

Sau Phase 9 còn **5 cảnh báo (3 vừa, 2 cao), tất cả là phụ thuộc gián tiếp của công cụ dòng lệnh/xây dựng, không nằm trên đường xử lý yêu cầu của người dùng**:
- `effect`, `deepmerge-ts` (qua `prisma>@prisma/config`): chỉ chạy khi chạy lệnh `prisma migrate/generate`, không có trong máy chủ API đang phục vụ.
- `minimatch`, `glob` (qua `archiver`/`exceljs`): mẫu glob do mã nguồn cố định, không do người dùng nhập.
Theo dõi bản vá của upstream; chạy lại `pnpm audit --prod` mỗi lần phát hành.

## 5. Quy trình ứng phó sự cố

Xem `docs/07-INCIDENT-RESPONSE.md`.

## 6. Chưa làm / rủi ro còn lại (ghi rõ để không hiểu nhầm)

| Mã | Hạng mục | Trạng thái |
|---|---|---|
| R1 | **Postgres Row-Level Security** làm lớp bảo vệ thứ hai ở CSDL | NOT STARTED — cần đặt biến phiên theo từng yêu cầu trong mọi truy vấn Prisma; thay đổi lớn, nên làm riêng và thử kỹ. Hiện chỉ có cách ly ở tầng ứng dụng (đã quét tự động) |
| R2 | TaxAI (SQLite) không có `organization_id` | Chỉ dùng an toàn cho **một tổ chức** trên một máy chủ |
| R3 | Kiểm thử xâm nhập độc lập, SAST/DAST chuyên dụng | NOT DONE — mới có test tự viết trong dự án |
| R4 | Nhật ký không có cảnh báo tự động khi phát hiện đăng nhập bất thường | NOT STARTED |
| R5 | CAPTCHA ở đăng ký/đăng nhập | NOT STARTED (đang dùng giới hạn tốc độ + khóa tài khoản) |
| R6 | Quét mã độc tệp tải lên bằng ClamAV | NOT STARTED (hiện kiểm tra loại tệp, kích thước, zip bomb) |
| R7 | Quản lý khóa: `JWT_SECRET` đặt qua `.env`, chưa có xoay khóa tự động | Xoay thủ công: đổi `JWT_SECRET` → mọi người phải đăng nhập lại |
