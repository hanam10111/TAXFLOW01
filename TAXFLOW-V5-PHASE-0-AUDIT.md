# TaxFlow V5 – PHASE 0: Audit & đánh giá hiện trạng

Ngày lập: 2026-12-17 · Phạm vi: toàn bộ repository `taxflow` (API NestJS, Web Next.js, TaxAI/Tools Python, hạ tầng) đối chiếu với MASTER PROMPT V5.
Phương pháp: đọc mã nguồn, schema, migration, test, CI; chạy lại bộ test; **mọi nhãn DONE đều có test/chạy thật đi kèm** (xem cột "Bằng chứng"). Chỗ chưa kiểm chứng được ghi rõ "cần xác minh".

> **Kết luận ngắn:** TaxFlow hiện là một **hệ thống quản lý công việc kế toán – thuế cho MỘT công ty kế toán, có đa tổ chức ở tầng dữ liệu** (mọi bảng nghiệp vụ có `organizationId`, quét cách ly 3.999 lượt gọi đạt). Phần **lõi nghiệp vụ rất mạnh** (doanh nghiệp, công việc, workflow, kỳ thuế, deadline, tài liệu, báo cáo, automation). Nhưng **chưa phải sản phẩm SaaS thương mại**: chưa có tầng nền tảng (gói, thuê bao, thanh toán, hạn mức), chưa có đăng ký tổ chức tự phục vụ, chưa có cổng khách hàng, helpdesk, website bán hàng, và một người chưa thể thuộc nhiều tổ chức. **Mức sẵn sàng thương mại hiện tại: CHƯA SẴN SÀNG** (xem mục 6).

---

## 1. Bản đồ kiến trúc hiện tại (đã xác minh trong mã)

| Lớp | Hiện trạng |
|---|---|
| Monorepo | pnpm workspace: `apps/api`, `apps/web`, `apps/tools` (Python), `packages/shared` |
| API | NestJS 11, 26 module (`auth, organizations, users, roles, teams, departments, companies, tax-periods, obligations, tasks, workflows, templates, documents, deadlines, automation, notifications, dashboard, imports, backup, tags, tools, assistant, scheduler, platform, system-info`), guard toàn cục `AuthGuard` + `PermissionsGuard`, `ThrottlerGuard` (600 req/phút mặc định, login 10/phút), helmet + CSP, CORS theo `CORS_ORIGINS` |
| CSDL | PostgreSQL + Prisma 6.19: **52 model, 12 migration, ~91 index/unique**; FK kép `[organizationId, id]` để chặn tham chiếu chéo tổ chức; xóa mềm |
| Phân quyền | 69 khóa quyền; vai trò mặc định SUPER_ADMIN/ADMIN/CHIEF_ACCOUNTANT/MANAGER/REVIEWER/STAFF + **vai trò tùy chỉnh**; phạm vi dữ liệu ALL/TEAM/ASSIGNED…; ủy quyền duyệt; quyền kiểm ở API (không chỉ ẩn nút) |
| Phiên | JWT truy cập + refresh token băm trong DB, phát hiện reuse theo `familyId`, cookie `httpOnly; sameSite=strict`, khóa tài khoản sau 5 lần sai, 2FA TOTP + mã khôi phục |
| Hàng đợi | BullMQ + Redis (có chế độ chạy trực tiếp khi không có Redis) |
| Lưu file | `StorageService` hai driver: đĩa cục bộ hoặc S3 tương thích |
| Email | `EmailService` + bảng `EmailOutbox` (nodemailer/SMTP, có retry) |
| TaxAI / Tools | Flask + **SQLite** riêng (23 bảng: văn bản pháp lý, engine tính thuế có phiên bản, biểu mẫu, agent, academy), SSO bằng cookie ký HMAC từ API |
| Web | Next.js, ~25 màn trong `(app)`, design system, axe/layout script |
| CI/CD | GitHub Actions: tsc + jest + build (API, web), unittest Python, build 3 image Docker. **Chưa có** quét phụ thuộc, e2e/axe trong CI, staging/prod, rollback tự động |
| Test (chạy hôm nay) | API: **281 đạt / 29 bỏ qua (perf chạy riêng) / 0 thất bại**; Python: bộ unittest riêng; axe sáng+tối 0 lỗi; quét cách ly tenant 129 route × 31 ID |

## 2. Ma trận khoảng cách theo MASTER PROMPT V5

Nhãn: **DONE** (xong + có test) · **PARTIAL** · **MOCK** · **BLOCKED** (cần điều kiện bên ngoài) · **NOT STARTED**.

### 2.1 Tầng nền tảng SaaS (V5 §III.1, §XII, §XXIV)
| Hạng mục | Nhãn | Ghi chú / Bằng chứng |
|---|---|---|
| Platform Dashboard, quản lý tổ chức đăng ký, khách hàng SaaS | NOT STARTED | Không có bảng/module/quyền cấp nền tảng. `SUPER_ADMIN` hiện chỉ là vai trò **trong một tổ chức** |
| Gói (Plan), Thuê bao (Subscription), dùng thử, giới hạn, UsageRecord | NOT STARTED | `grep` schema/src không có subscription/plan/billing |
| Thanh toán, webhook, hóa đơn dịch vụ | NOT STARTED + BLOCKED | Cần nhà cung cấp thanh toán tại VN, khóa API, tư vấn pháp lý/thuế về hóa đơn dịch vụ |
| Truy cập hỗ trợ có lý do/thời hạn/audit | NOT STARTED | Chưa có nguyên tắc "platform admin không đọc dữ liệu khách mặc định" vì chưa có platform admin |
| Theo dõi sức khỏe hệ thống | PARTIAL | Có `health.controller` + màn Cài đặt → Hệ thống; chưa có monitoring/alert ngoài |

### 2.2 Tenant, định danh, phân quyền (V5 §III.2–3, §IV, §XIX.2)
| Hạng mục | Nhãn | Ghi chú / Bằng chứng |
|---|---|---|
| Cách ly dữ liệu giữa tổ chức (đọc/sửa/xóa/ID chéo) | DONE (tầng ứng dụng) | `tenant-sweep.spec.ts`: 3.999 lượt gọi, không 2xx/5xx; FK kép trong DB. **Chưa có Row-Level Security** trong Postgres (không có lớp phòng thủ thứ hai) |
| Đăng ký tổ chức tự phục vụ | NOT STARTED | `POST /auth/setup` chỉ chạy khi **chưa có tổ chức nào**; tạo thêm tổ chức chỉ qua service/test |
| Xác thực email, mời nhân viên bằng email, thu hồi lời mời | NOT STARTED | Quản trị viên tạo tài khoản + đặt mật khẩu thủ công |
| Quên / đặt lại mật khẩu | PARTIAL | Chỉ qua **lệnh trên máy chủ** (`cli/reset-password`); người dùng cuối không tự làm được |
| Đăng nhập, đăng xuất, đổi mật khẩu, khóa/mở khóa, MFA TOTP, danh sách & thu hồi phiên | DONE | Test auth/employees-dot5 (2FA, phiên, khóa tài khoản) |
| Đăng xuất **tất cả thiết bị** | PARTIAL | Có thu hồi từng phiên (`DELETE sessions/:id`); chưa có thao tác một chạm "tất cả" |
| Một người thuộc **nhiều tổ chức** | NOT STARTED | `User.email` **unique toàn cục** + `User.organizationId` đơn → không thể (V5 yêu cầu test này) |
| Hai tổ chức cùng MST / cùng tên doanh nghiệp | DONE (ràng buộc) | Unique index một phần `companies_org_taxcode_active_uq (organizationId, taxCode)` — hai tổ chức dùng cùng MST được; cần thêm test tình huống riêng ở Phase 2 |
| Vai trò mặc định V5 (Owner, Admin, KTT, Trưởng nhóm, KTV, Nhập liệu, Kiểm tra, KSNB, Khách DN, Chỉ xem BC) | PARTIAL | Có 6 vai trò + vai trò tùy chỉnh (tạo được các vai trò còn lại); chưa có "Tenant Owner" riêng, chưa có mẫu sẵn cho Nhập liệu/KSNB/Chỉ xem |
| Phân quyền theo chi nhánh | NOT STARTED | Không có thực thể `Branch` |
| Phân quyền theo phòng ban/nhóm/người phụ trách/doanh nghiệp/module/hành động | DONE | Đợt 3, 5, 9 (+ test) |
| Phân quyền theo kỳ kê khai / loại hồ sơ (ABAC) | PARTIAL | Có theo loại tài liệu cho tải xuống; chưa có chính sách ABAC tổng quát |
| Thu hồi quyền khi đang đăng nhập | cần xác minh | Guard nạp quyền theo user mỗi request (khả năng đã đúng); thêm test ở Phase 2 |

### 2.3 Doanh nghiệp, công việc, workflow, deadline (V5 §V–VII)
| Hạng mục | Nhãn | Bằng chứng |
|---|---|---|
| Doanh nghiệp: CRUD, import/export Excel, gộp MST trùng, lưu trữ, thùng rác, phụ trách/kiểm tra, tag, lịch sử | DONE | Đợt 4 + bù (companies-dot4) |
| Xóa DN an toàn: kiểm việc mở, **bản sao lưu tải được**, khôi phục | PARTIAL | Có thùng rác/khôi phục + kiểm việc mở; chưa có "xuất bản sao hồ sơ DN trước khi xóa" |
| Công việc: chi tiết đầy đủ, checklist, bình luận, lịch sử, Kanban/Timeline/Workload/Calendar, bộ lọc AND/OR lưu & chia sẻ | DONE | Đợt 6 (tasks-dot6) |
| Workflow tùy chỉnh + duyệt nhiều bước + ủy quyền + hộp thư phê duyệt + chốt chặn "không tự hoàn thành" | DONE | Đợt 9 (workflows-dot9), docs/04 |
| Công việc định kỳ tự sinh, không trùng khi chạy lại | DONE | Template + scheduler; test periods/templates |
| Kỳ thuế, nghĩa vụ theo DN, hạn quản lý theo quy tắc/ngày nghỉ, lịch thuế, nhắc mốc | DONE | Đợt 3, 7, 10 |
| Hạn "có nguồn pháp lý, ngày hiệu lực, phạm vi" | PARTIAL | Mốc có loại STATUTORY và quy tắc ngày nghỉ; **chưa gắn trường nguồn pháp lý/hiệu lực vào từng quy tắc hạn** |
| Dashboard cá nhân / tổ chức, bấm xem chi tiết, số liệu thật | DONE | Đợt 11 |
| Báo cáo: tổng quan, tiến độ, quá hạn, năng suất, tải, theo kỳ; Excel/CSV có kiểm quyền + audit | DONE | Đợt 11 (reports-dot11). **Xuất PDF báo cáo, lập lịch báo cáo, lưu mẫu báo cáo: NOT STARTED** (chỉ có In/PDF của trình duyệt) |
| Báo cáo AI / sử dụng gói / thanh toán / doanh thu SaaS | NOT STARTED | Phụ thuộc Phase 6 |

### 2.4 Tuân thủ thuế & Rules Engine (V5 §VIII, §XI)
| Hạng mục | Nhãn | Ghi chú |
|---|---|---|
| Lõi dữ liệu pháp lý có phiên bản hiệu lực, chất lượng dữ liệu, đối chiếu nguồn | DONE (trong TaxAI) | TaxAI Đợt 1/1b, test Python |
| Calculation Engine: Decimal, công thức có phiên bản, căn cứ, lưu lượt tính, test độc lập, duyệt 2 người | DONE (trong TaxAI) | TaxAI Đợt 2/5b |
| Biểu mẫu: danh mục, Form Builder, tự điền, xuất Excel/PDF/XML | DONE (trong TaxAI) | TaxAI Đợt 3 |
| Nối engine tính thuế/biểu mẫu với **công việc & kỳ của TaxFlow** (một luồng xuyên suốt) | PARTIAL | Hiện là hai hệ con nối bằng SSO, **chưa liên kết dữ liệu** (tờ khai ↔ công việc ↔ kỳ ↔ DN) |
| Nội dung quy tắc/biểu mẫu pháp lý "đã xác minh theo văn bản hiện hành" | BLOCKED | Cần chuyên gia thuế/pháp lý xác nhận; hệ thống **không tự tạo căn cứ** |
| Theo dõi trạng thái nộp, chứng từ nộp, biên nhận, bổ sung/điều chỉnh theo từng nghĩa vụ | PARTIAL | Có trạng thái công việc + tài liệu loại TAX_PAYMENT; chưa có mô hình "hồ sơ khai/nộp" riêng |

### 2.5 Tài liệu & OCR & AI (V5 §IX–X)
| Hạng mục | Nhãn | Ghi chú |
|---|---|---|
| Upload nhiều file, kéo thả, preview, tải, phiên bản, loại/tag, gắn DN/kỳ/việc, tìm kiếm, tải ZIP, tài liệu thiếu theo loại việc | DONE | Đợt 8 (documents) |
| Lưu file theo tổ chức, S3-compatible, tải qua API có xác thực | DONE | Nếu cần URL ký có thời hạn cho CDN: NOT STARTED |
| Mã độc / mã hóa lưu trữ / sao lưu file có kiểm khôi phục | PARTIAL | Kiểm định dạng + giới hạn có; quét mã độc & mã hóa at-rest phụ thuộc hạ tầng (cần xác minh phạm vi ở Phase 9) |
| Nhật ký truy cập/tải tài liệu | cần xác minh | Có audit chung; chưa kiểm "lịch sử truy cập từng tài liệu" |
| OCR trong luồng Tài liệu | NOT STARTED | OCR/trích xuất nằm trong công cụ Python độc lập (hóa đơn, tờ khai, sao kê); **chưa nối vào module Tài liệu** (không có tham chiếu OCR trong `apps/api/src`) |
| 25 AI Agent + Supervisor | PARTIAL | TaxAI có Master + Legal/Calc/Form agent có kiểm soát số liệu & trích dẫn (4/25). Trợ lý trong TaxFlow (`/assistant`) là **trợ lý theo quy tắc trên dữ liệu thật, không gọi mô hình ngôn ngữ** |
| Bảng AIJob/AIResult/OCRResult (đầu vào, đầu ra, confidence, chạy lại, duyệt người) theo tổ chức | NOT STARTED | `ToolJob` là hàng đợi công cụ, chưa phải mô hình kết quả có xác minh |
| Nhà cung cấp AI/OCR bên ngoài | BLOCKED | Cần khóa API + cơ sở xử lý dữ liệu cá nhân + cấu hình theo tổ chức |

### 2.6 Cổng khách hàng, hỗ trợ, thông báo, automation (V5 §XIII, §XIV, §XVI)
| Hạng mục | Nhãn | Ghi chú |
|---|---|---|
| Customer Portal | NOT STARTED | Schema đã chừa `User.userType` + `clientCompanyId`; **đăng nhập chặn mọi tài khoản không phải STAFF** → chưa có cổng, chưa có luồng gửi chứng từ/bình luận công khai |
| "Yêu cầu khách hàng" nội bộ | DONE (mức nội bộ) | `ClientRequest` + màn Yêu cầu |
| Helpdesk (ticket, SLA, đánh giá) & Knowledge Base | NOT STARTED | |
| Thông báo trong hệ thống + email (outbox, retry) | DONE | Đợt 10; SMS/Google Workspace: BLOCKED (cần tích hợp chính thức) |
| Automation: trigger/điều kiện/hành động, bật tắt, lịch sử, retry, chống chạy lặp | DONE | Đợt 10 (deadlines-dot10, automation) |

### 2.7 Giao diện, vận hành, an toàn (V5 §XVII–XXIII)
| Hạng mục | Nhãn | Ghi chú |
|---|---|---|
| Design system, responsive, axe 0 lỗi sáng/tối, Empty/Loading/Error, Command menu, bộ lọc toàn cục | DONE | Đợt 2 + các đợt sau |
| Sidebar theo V5 (Gói dịch vụ, Khách hàng, Hỗ trợ, AI Agents…) | PARTIAL | Menu hiện ẩn/hiện theo quyền; các mục thương mại chưa có |
| Backup/restore có xác minh (API + TaxAI), hướng dẫn phục hồi | PARTIAL | Có module sao lưu + test + hướng dẫn; **mã hóa backup, lưu bản sao tách biệt, lịch tự động, RPO/RTO theo gói: chưa xác lập** |
| CI/CD, staging/prod, error tracking, monitoring, uptime/alert | PARTIAL / NOT STARTED | CI cơ bản có; còn lại chưa |
| Hiệu năng | PARTIAL | 36.000 việc / 1.000 DN đạt mọi điểm đo (≤ vài trăm ms, xuất 20.000 dòng ~1 s). **Chưa đo ở 100+ tổ chức, nhiều người dùng đồng thời, hay hàng triệu bản ghi → không được tuyên bố** |
| Bảo mật ứng dụng: argon2, rate limit, khóa tài khoản, helmet/CSP, CORS, validate đầu vào, quét bí mật, SQL qua Prisma | DONE (phần lớn) | Chưa có: quét phụ thuộc tự động, CSRF token (đang dựa `sameSite=strict`), kiểm thử xâm nhập độc lập, ánh xạ OWASP ASVS |
| Ma trận tuân thủ pháp lý VN (Luật BVDLCN, NĐ hướng dẫn, lưu trữ chứng từ kế toán…) | NOT STARTED | **BLOCKED bởi chuyên gia pháp lý**; các số hiệu văn bản trong prompt V5 cần được xác minh độc lập trước khi đưa vào ma trận |
| Website giới thiệu, bảng giá, ToS, chính sách bảo mật, đăng ký dùng thử/tư vấn | NOT STARTED | `/` hiện chuyển thẳng vào `/dashboard`. Nội dung ToS/Privacy cần luật sư |

## 3. Phân loại theo V5 §XXVI

- **A – Làm trọn trong repo hiện tại (không cần bên ngoài):** tầng nền tảng (platform admin, Plan, Subscription, UsageRecord, hạn mức, dùng thử), đăng ký tổ chức, xác thực email, mời nhân viên, quên mật khẩu qua email, đăng xuất tất cả, mô hình thành viên nhiều tổ chức, Branch, RLS Postgres, Customer Portal, Helpdesk + KB, bảng AIJob/AIResult, nối TaxAI với công việc/kỳ, PDF/lịch báo cáo, backup mã hóa, website giới thiệu (khung), ánh xạ ASVS, kiểm thử tenant mở rộng.
- **B – Cần backend/hạ tầng production (có thiết kế, triển khai khi có môi trường):** monitoring/error tracking, staging/prod, object storage + CDN, Redis/Postgres quản lý, đo tải nhiều tổ chức.
- **C – Cần tài khoản/khóa/nhà cung cấp ngoài:** thanh toán VN (adapter làm được, kết nối thật thì BLOCKED), SMTP/Google Workspace, SMS, OCR/AI provider, ký số, tích hợp cơ quan thuế/hóa đơn điện tử.
- **D – Cần chuyên gia pháp lý/nghiệp vụ duyệt:** quy tắc thuế & biểu mẫu "đúng luật hiện hành", ToS/Privacy, ma trận tuân thủ, chính sách lưu trữ chứng từ, hóa đơn dịch vụ.

## 4. Risk Register

| ID | Rủi ro | Mức | Hậu quả | Hướng xử lý (Phase) |
|---|---|---|---|---|
| R1 | Không có tầng nền tảng SaaS (gói, thuê bao, hạn mức, thanh toán) | **Critical** (cho thương mại) | Không thể bán, không giới hạn, không thu tiền | P6 (thiết kế ở P1) |
| R2 | Email unique toàn cục + 1 user = 1 tổ chức | **High** | Nhân viên/kiểm soát làm cho nhiều công ty kế toán không được hỗ trợ; đổi sang mô hình `Membership` là thay đổi lõi, càng muộn càng đắt | **P1–P2, làm sớm** |
| R3 | Không có đăng ký tổ chức, xác thực email, mời nhân viên, quên mật khẩu qua email | **High** | Mọi khách hàng mới phải do người vận hành tạo tay; người dùng quên mật khẩu phải nhờ người có quyền máy chủ | P2 |
| R4 | TaxAI dùng **SQLite một file, không thấy khái niệm tổ chức** (không có `org_id`/`tenant` trong 23 bảng; kết quả tính, hồ sơ khai, agent, academy gắn `user_id` riêng của TaxAI) | **High** | Dữ liệu người dùng của nhiều tổ chức có thể nằm chung một kho; lộ chéo nếu xử lý sai; không mở rộng ngang. Dữ liệu **pháp lý** dùng chung thì chấp nhận được | P1 thiết kế, P2/P5 chuyển sang PostgreSQL theo tổ chức hoặc gắn `tenant_id` bắt buộc |
| R5 | Không có Postgres RLS | Medium | Một truy vấn viết sót `organizationId` sẽ lộ dữ liệu (hiện được chặn bằng test quét, không bằng DB) | P2/P9 |
| R6 | Chưa chứng minh quy mô nhiều tổ chức / nhiều người đồng thời | Medium | Không được tuyên bố 1.000 tổ chức | P10 |
| R7 | OCR/AI chưa nối vào Tài liệu, chưa có mô hình kết quả có xác minh | Medium | Chưa đạt luồng V5 "OCR → trích xuất → người xác nhận → dữ liệu có cấu trúc" | P5 |
| R8 | Backup chưa mã hóa/tách biệt/tự động theo lịch, chưa có RPO/RTO | Medium | Rủi ro mất dữ liệu khi sự cố hạ tầng | P9/P11 |
| R9 | CI thiếu quét phụ thuộc, e2e/axe, staging, rollback | Medium | Lỗi lọt vào production | P11 |
| R10 | Không có Platform Admin tách biệt | High (khi bán) | Nếu dùng SUPER_ADMIN của một tổ chức làm quản trị nền tảng sẽ vi phạm nguyên tắc V5 | P2/P6 |
| R11 | Cổng khách hàng chưa có; login chặn userType≠STAFF | Medium | Không có kênh nhận chứng từ trực tiếp từ doanh nghiệp | P7 |
| R12 | Nội dung pháp lý/tuân thủ chưa được chuyên gia duyệt | **High** (pháp lý) | Rủi ro pháp lý nếu công bố "tuân thủ" | D – ngoài hệ thống |
| R13 | Phụ thuộc kết nối thanh toán/AI/OCR/SMS thật | — | BLOCKED đến khi có tài khoản | C |

## 5. Đề xuất kiến trúc (Phase 1 sẽ chi tiết hóa + schema + API contract)

1. **Giữ modular monolith NestJS + PostgreSQL + Prisma** (không tách microservice). Thêm 3 miền mới, mỗi miền là module có ranh giới rõ:
   - `platform` (cấp nền tảng): `PlatformAdmin` (principal **riêng**, không có quyền đọc dữ liệu nghiệp vụ), `Plan`, `PlanLimit`, `Subscription`, `UsageRecord`, `PaymentEvent` (idempotency key + chữ ký webhook), `SupportAccessGrant` (lý do, thời hạn, audit).
   - `identity`: tách `User` (danh tính, email duy nhất) khỏi `Membership(userId, organizationId, roleId, status)`; phiên mang `organizationId` đang chọn; lời mời (`Invitation`), token đặt lại mật khẩu/xác thực email (băm, hạn ngắn, dùng một lần). **Migration an toàn:** tạo `Membership` từ `User.organizationId` hiện có, giữ cột cũ đến khi mọi truy vấn chuyển xong, backup trước, chạy thử trên bản sao.
   - `portal` + `helpdesk`: `User.userType=CLIENT` + `clientCompanyId` (đã có trong schema) → guard riêng, chỉ thấy nội dung đánh dấu công khai.
2. **Tenant isolation hai lớp:** giữ kiểm quyền ở service + thêm **RLS Postgres** (`SET LOCAL app.org_id` theo request, chính sách trên mọi bảng có `organization_id`), test quét hiện có chạy lại như bài hồi quy.
3. **Entitlement thay vì hardcode:** một `EntitlementService.check(org, 'companies.max' | 'ai.runs' | …)` đọc từ gói; mọi nơi cần giới hạn gọi service này (chặn có thông báo rõ, không chặn âm thầm).
4. **Payment Provider Adapter** (interface + bản ghi webhook có idempotency); chỉ có adapter "thủ công/chuyển khoản đối soát" chạy thật; adapter cổng thanh toán thật = BLOCKED đến khi có tài khoản.
5. **TaxAI:** thiết kế lộ trình chuyển dữ liệu **thuộc khách hàng** (calc_runs, form_filings, agent_tasks, academy) sang PostgreSQL có `organization_id`, giữ kho **pháp lý dùng chung** ở SQLite/Postgres chỉ đọc; trong lúc chưa chuyển, ghi rõ giới hạn "chỉ nên triển khai một tổ chức cho TaxAI" (xem R4).
6. **AI/OCR:** bảng `AiJob`/`AiResult` (tổ chức, nguồn, đầu vào băm, phiên bản mô hình/quy tắc, confidence, trường cần kiểm tra, trạng thái duyệt) + adapter nhà cung cấp, mặc định **tắt** cho đến khi tổ chức bật và cấu hình.

## 6. Đánh giá mức sẵn sàng thương mại (hôm nay)

| Tiêu chí | Kết quả |
|---|---|
| Tính đúng của nghiệp vụ hiện có | Tốt (281 test đạt, 0 thất bại) |
| An toàn dữ liệu / cách ly tenant ở tầng ứng dụng | Tốt; chưa có lớp DB (RLS) |
| Khả năng bán cho nhiều công ty kế toán | **Không** (R1, R2, R3, R10) |
| Cổng khách hàng, helpdesk, website, onboarding | **Không** |
| Thanh toán, hạn mức, đo mức dùng | **Không** (R1; thanh toán thật còn BLOCKED) |
| Vận hành (monitoring, staging, DR có RPO/RTO) | Một phần |
| Pháp lý/tuân thủ | Chưa bắt đầu; cần chuyên gia |
| **Kết luận** | **Chưa sẵn sàng thương mại.** Có thể dùng nội bộ / triển khai riêng cho một công ty kế toán |

## 7. Kế hoạch tiếp theo (đối chiếu bảng 8 lần thực hiện)

| Lần | Phase | Việc chính (đã điều chỉnh theo audit) |
|---|---|---|
| 2 | P1–P2 | Thiết kế domain/ERD/API contract; **mô hình Membership + Platform Admin tách biệt + RLS**; đăng ký tổ chức, xác thực email, mời nhân viên, quên mật khẩu qua email, đăng xuất tất cả; test hai tổ chức/một người nhiều tổ chức/thu hồi quyền khi đang đăng nhập |
| 3 | P3 | Branch, vai trò mẫu V5, xuất bản sao DN trước khi xóa, ghi nguồn pháp lý vào quy tắc hạn |
| 4 | P4–P5 | Nối TaxAI với công việc/kỳ/DN; chuyển dữ liệu khách của TaxAI sang có `organization_id`; `AiJob/AiResult/OcrResult`; OCR vào Tài liệu (adapter) |
| 5 | P6–P7 | Plan/Subscription/Entitlement/Usage/dùng thử; Payment adapter + webhook idempotent; Customer Portal; Helpdesk + KB |
| 6 | P8 | Báo cáo PDF, lập lịch, lưu mẫu; báo cáo SaaS; automation mở rộng |
| 7 | P9–P11 | ASVS, quét phụ thuộc, backup mã hóa + restore test, đo tải nhiều tổ chức, CI/CD staging/prod, monitoring |
| 8 | P12 | Go-Live checklist, đánh giá lại; những gì còn BLOCKED được liệt kê nguyên trạng |

## 8. Nhãn trạng thái Phase 0

| Đầu ra Phase 0 | Trạng thái |
|---|---|
| Audit Report | **DONE** (tài liệu này) |
| Risk Register | **DONE** (mục 4) |
| Architecture Proposal | **DONE** ở mức đề xuất (mục 5); chi tiết schema/API ở Phase 1 |
| Feature Gap Matrix | **DONE** (mục 2) |
| Thay đổi mã nguồn trong Phase 0 | Không (đúng phạm vi audit; không đụng dữ liệu) |

### Giới hạn của chính bản audit
- Không đọc từng dòng của toàn bộ mã; dựa vào cấu trúc, schema, test, grep có mục tiêu và các đợt kiểm tra trước. Các điểm ghi "cần xác minh" sẽ được kiểm ở Phase tương ứng.
- Các số hiệu văn bản pháp luật/tiêu chuẩn nêu trong prompt V5 **chưa được tôi xác minh độc lập**; sẽ đưa vào ma trận tuân thủ dưới dạng "cần chuyên gia xác nhận".
