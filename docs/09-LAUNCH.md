# 09 – Sẵn sàng bán thương mại (V5 Phase 12)

> Mục tiêu: đủ điều kiện **bán thử cho một số văn phòng kế toán** (soft launch). Tài liệu này nói thẳng cái gì đã có bằng chứng kiểm thử, cái gì là bản mẫu, cái gì **bắt buộc con người làm** trước khi nhận tiền của khách.

## 1. Trạng thái từng hạng mục

| Hạng mục | Trạng thái | Bằng chứng / ghi chú |
|---|---|---|
| Đăng ký tổ chức, xác thực email, dùng thử | **DONE** | `identity-v5`, `phase67-v5`, `launch-v5` (journey từ đăng ký đến hết hạn); mặc định TẮT, bật `SELF_REGISTRATION=1` |
| Đồng ý điều khoản khi đăng ký (ghi phiên bản + thời điểm + nhật ký) | **DONE** | `launch-v5`, e2e trình duyệt `v5-phase12.js` (17/17 sáng/tối/mobile) |
| Văn bản pháp lý công khai (/terms, /privacy, /sla) | **PARTIAL** | Có, hiển thị phiên bản và thông tin đơn vị từ cấu hình. **Là bản mẫu kỹ thuật, chưa được luật sư rà soát** – hiển thị cảnh báo cho đến khi đặt `LEGAL_REVIEWED=1` |
| Gói, hạn mức, chặn khi hết hạn nhưng vẫn xem/xuất dữ liệu | **DONE** | `phase67-v5`, `launch-v5` |
| Thu tiền bằng chuyển khoản (yêu cầu gói → hóa đơn → ghi nhận → kích hoạt) | **DONE** | Có số tài khoản hiển thị cho khách (`BILLING_BANK_*`); ghi nhận **thủ công** bởi quản trị nền tảng |
| Cổng thanh toán trực tuyến (VNPay/MoMo/Stripe) | **BLOCKED** | Cần hợp đồng merchant + khóa API. Hệ thống trả lỗi rõ `GATEWAY_NOT_INTEGRATED`, không giả lập thanh toán |
| Hóa đơn điện tử hợp lệ gửi khách | **NOT STARTED** | "Hóa đơn" trong hệ thống là phiếu thu nội bộ để theo dõi, **không phải** hóa đơn điện tử theo quy định thuế. Đơn vị vận hành phải xuất hóa đơn điện tử bằng phần mềm riêng |
| Phân quyền theo tài khoản, cách ly tổ chức | **DONE** | `user-permissions`, `tenant-sweep` (5.644 lượt gọi chéo tổ chức), `security-v5` |
| Hỗ trợ khách hàng (phiếu, kho hướng dẫn, nền tảng xem/trả lời) | **DONE** | Phase 7; quy trình vận hành ở mục 5 |
| Dữ liệu: xuất/sao lưu của khách, sao lưu máy chủ, diễn tập khôi phục | **DONE** (mức script) | `backup.spec`, `kiem-tra-khoi-phuc-db.sh` chạy thật ĐẠT; chưa thử trên máy chủ thật |
| Xóa vĩnh viễn toàn bộ dữ liệu một tổ chức theo yêu cầu | **DONE** | `/platform` → tổ chức → *Xóa vĩnh viễn* (phải tạm ngưng ≥7 ngày, gõ tên, nhập lại mật khẩu). Dữ liệu cá nhân trong TaxAI được worker xóa theo sau (cần dịch vụ `tools` đang chạy). Bản sao lưu máy chủ và TaxAI cũ còn chứa dữ liệu tới hết vòng lưu |
| Giao diện web cho quản trị nền tảng | **DONE** | `https://tên-miền/platform`: tổng quan, sẵn sàng bán, tổ chức, hóa đơn, gói, phiếu hỗ trợ, tác vụ, nhật ký, 2FA |
| Đồng ý lại điều khoản khi đổi phiên bản | **DONE** | Người quản lý gói thấy lời mời đồng ý (không chặn công việc); chỉ áp dụng tổ chức có thuê bao |
| Tài liệu người dùng | **DONE** | `HUONG-DAN-SU-DUNG.md`, `HUONG-DAN-CONG-CU.md`, `HUONG-DAN-DAT-LEN-MAY-CHU.md` |
| Quy trình sự cố | **DONE** (tài liệu) | `docs/07-INCIDENT-RESPONSE.md` – chưa từng diễn tập thật |
| Kiểm tra sẵn sàng ra mắt tự động | **DONE** | `GET /api/platform-admin/launch-readiness` (OK/WARN/FAIL/MANUAL) + `scripts/kiem-tra-truoc-khi-chay.sh` |
| Kiểm thử xâm nhập độc lập, SOC2/ISO | **NOT STARTED** | Chỉ có kiểm thử tự động nội bộ (docs/06-SECURITY.md) |
| Cổng khách hàng (doanh nghiệp tự đăng nhập) | **NOT STARTED** | Ngoài phạm vi V5 hiện tại |

## 2. Danh sách go-live (làm theo thứ tự)

**A. Hạ tầng** (xem `docs/08-DEPLOYMENT.md`)
1. Máy chủ + tên miền + HTTPS: `sudo bash scripts/may-chu.sh`.
2. `bash scripts/kiem-tra-truoc-khi-chay.sh` → 0 LỖI.
3. Cron sao lưu đêm hoạt động (kiểm tra có file mới hôm sau); chép bản sao ra ngoài máy chủ; chạy `bash scripts/kiem-tra-khoi-phuc-db.sh` ĐẠT.
4. Thử **một lần** `scripts/cap-nhat.sh` và `scripts/hoan-tac.sh` trên máy chủ staging.
5. Uptime monitor ngoài trỏ `/api/health/ready`; `ERROR_WEBHOOK_URL`; `METRICS_TOKEN`.

**B. Pháp lý** (không thay thế luật sư)
1. Điền `LEGAL_COMPANY_NAME`, `LEGAL_ADDRESS`, `SUPPORT_EMAIL`, `SUPPORT_HOURS`, `SLA_UPTIME_TARGET` (**chỉ ghi con số bạn thật sự làm được**), `LEGAL_SUBPROCESSORS`, `LEGAL_RETENTION_DAYS` trong `.env`.
2. Nhờ luật sư rà soát ba văn bản (xem `apps/api/src/modules/legal/legal.content.ts`) – các điểm cần hỏi: giới hạn trách nhiệm; điều khoản về kết quả AI/tính thuế; vai trò bên kiểm soát/bên xử lý theo Nghị định 13/2023/NĐ-CP; hồ sơ đánh giá tác động xử lý dữ liệu cá nhân; chuyển dữ liệu ra nước ngoài (nếu dùng AI/OCR/S3 ngoài VN); thời hạn lưu hóa đơn/chứng từ; hợp đồng mẫu với khách trả phí.
3. Sau khi sửa, **đổi `LEGAL_VERSION`** (hằng số trong `legal.content.ts`, định dạng ngày) và đặt `LEGAL_REVIEWED=1`. Tổ chức đăng ký sau đó ghi nhận phiên bản mới; tổ chức cũ có thuê bao sẽ thấy lời mời đồng ý lại (người quản lý gói).

**C. Thương mại**
1. Đặt giá các gói (`/platform` → *Gói dịch vụ*), kiểm tra `trial` ngắn hạn.
2. Khai báo `BILLING_BANK_NAME/ACCOUNT/HOLDER`.
3. Thử trọn vòng **với một tổ chức thử và khoản tiền nhỏ**: đăng ký → yêu cầu gói → lập hóa đơn → chuyển khoản → ghi nhận → xác nhận email/thuê bao ACTIVE → để hết hạn → kiểm tra bị chặn thêm mới nhưng vẫn xuất được dữ liệu.
4. Chuẩn bị quy trình xuất hóa đơn điện tử hợp lệ cho khách (ngoài hệ thống).

**D. Trước khi mở cửa**
1. Xóa/khóa mọi tài khoản demo (`@demo.local`, `@test.local`).
2. Bật 2FA cho mọi quản trị nền tảng.
3. `/platform` → *Tổng quan* → *Sẵn sàng bán*: không còn mục "Chặn ra mắt", và người phụ trách xác nhận các mục còn lại.
4. **Soft launch:** mời 3–5 văn phòng quen, theo dõi 2–4 tuần (mục 6) rồi mới mở tự đăng ký (`SELF_REGISTRATION=1`).

## 3. Quy trình thương mại thủ công (hiện tại)
| Sự kiện | Ai làm | Cách làm |
|---|---|---|
| Khách đăng ký / hoặc bạn tạo hộ | Khách / quản trị nền tảng | Tự đăng ký (dùng thử) hoặc `POST /platform-admin/organizations` |
| Khách muốn mua | Khách | *Gói dịch vụ → Chọn gói* → sinh phiếu hỗ trợ loại BILLING |
| Lập hóa đơn | Quản trị nền tảng | `POST /platform-admin/organizations/:id/invoices` |
| Nhận tiền | Quản trị nền tảng | Đối chiếu sao kê theo **số hóa đơn trong nội dung CK** → `POST …/invoices/:invoiceId/pay` → thuê bao ACTIVE (nên báo lại khách qua phiếu hỗ trợ/email) |
| Quá hạn thanh toán | Hệ thống + quản trị | Hệ thống nhắc, ân hạn `BILLING_GRACE_DAYS`, sau đó chặn thêm mới (vẫn xem/xuất). Nhắc khách qua phiếu/email |
| Khách ngừng dùng | Khách / quản trị | *Không gia hạn* hoặc phiếu hỗ trợ; nhắc khách tải bản sao lưu; tạm ngừng tổ chức khi hết hạn lưu |
| Vi phạm điều khoản | Quản trị nền tảng | `POST …/organizations/:id/suspend` kèm lý do (lưu trong hệ thống; người dùng của tổ chức không đăng nhập được; dữ liệu giữ nguyên) |

## 4. Dữ liệu & quyền riêng tư – điều hệ thống làm và chưa làm
- Làm: cách ly dữ liệu giữa tổ chức; mật khẩu băm Argon2; nhật ký append-only; quản trị nền tảng **không** đọc dữ liệu nghiệp vụ của tổ chức (chỉ gói/hóa đơn/số lượng/phiếu hỗ trợ khách gửi); khách tự xuất dữ liệu bất kỳ lúc nào, kể cả khi hết hạn.
- Chưa làm: tự động hết hạn lưu giữ (xóa vĩnh viễn là thao tác tay ở `/platform`); đồng ý điều khoản không bắt buộc (không chặn). Nhật ký hoạt động của một tổ chức chỉ bị xóa khi xóa vĩnh viễn cả tổ chức đó; nhật ký quản trị nền tảng giữ lại việc xóa cùng danh sách hóa đơn.

## 5. Vận hành hỗ trợ
1. **Tiếp nhận:** `GET /platform-admin/tickets` (lọc theo trạng thái/ưu tiên); phản hồi lần đầu theo mục tiêu trong *Cam kết dịch vụ*.
2. **Phân loại:** Khẩn cấp (không dùng được/nghi lộ dữ liệu) → chuyển ngay quy trình `docs/07-INCIDENT-RESPONSE.md`; Cao (mất chức năng chính); Bình thường; Thấp.
3. **Thu thập:** mã yêu cầu (`requestId`) có trong thông báo lỗi → tra log; không xin mật khẩu của khách; không đọc dữ liệu khách nếu chưa được khách đồng ý bằng văn bản.
4. **Đóng phiếu:** ghi nguyên nhân + cách xử lý; câu hỏi lặp lại ≥3 lần → thêm vào tab *Hướng dẫn*.
5. **Hằng tuần:** xem `GET /platform-admin/analytics` và `jobs`, phiếu quá hạn phản hồi, email lỗi.

## 6. Chỉ số theo dõi khi soft launch
Đăng ký → xác thực email; tỉ lệ tổ chức tạo ≥1 doanh nghiệp và ≥1 công việc trong 7 ngày; dùng thử → trả phí; phiếu hỗ trợ/tổ chức; lỗi 5xx (`/api/metrics`); email lỗi; thời gian phản hồi hỗ trợ; dung lượng/đĩa.

## 7. Rủi ro còn lại khi bán
| # | Rủi ro | Mức | Giảm thiểu hiện có / cần làm |
|---|---|---|---|
| R1 | Văn bản pháp lý chưa được luật sư rà soát | **Cao** | Cờ `LEGAL_REVIEWED`, kiểm tra sẵn sàng báo FAIL; **bắt buộc xử lý trước khi nhận tiền** |
| R2 | Thu tiền thủ công, đối soát sai/chậm | TB | Số hóa đơn trong nội dung CK; nhật ký; sau này kết nối cổng thanh toán |
| R3 | Chưa có hóa đơn điện tử hợp lệ trong hệ thống | **Cao (pháp lý thuế)** | Xuất ngoài hệ thống; cần kế toán của đơn vị vận hành |
| R4 | Chưa kiểm thử trên máy chủ/Docker thật | TB | Chạy staging trước (mục 2A) |
| R5 | Không có Postgres RLS (cách ly dựa tầng ứng dụng) | TB | Test chéo tổ chức rộng; làm RLS ở bản sau |
| R6 | Chưa pentest độc lập | TB | Thuê pentest trước khi bán số lượng lớn |
| R7 | Sao lưu cùng máy chủ | **Cao nếu bỏ qua** | Chép ra ngoài; snapshot VPS |
| R8 | Dữ liệu đã xóa vĩnh viễn vẫn còn trong bản sao lưu máy chủ cũ | Thấp–TB | Ghi rõ vòng lưu (mặc định 14 ngày) cho khách; không khôi phục bản sao lưu cũ mà không xóa lại tổ chức đã yêu cầu |
| R9 | Lời mời đồng ý điều khoản mới không chặn sử dụng | Thấp | Theo dõi ở `/platform` (mỗi tổ chức ghi rõ phiên bản đã đồng ý); nhắc khách chưa đồng ý. Hỏi luật sư có cần chặn không |
| R11 | Trang `/platform` mở ra Internet | TB | Bắt buộc 2FA (production đã ép), mật khẩu dài riêng; nếu được, giới hạn IP cho `/platform` và `/api/platform-admin` ở Caddy |
| R10 | Một nhà vận hành, không có trực 24/7 | TB | Nói rõ giờ hỗ trợ trong SLA; uptime monitor + webhook |
