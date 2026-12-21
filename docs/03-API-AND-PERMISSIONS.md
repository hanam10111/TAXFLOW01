# 03 — API Architecture & Permission Matrix

Swagger/OpenAPI: `GET /api/docs` (hiện bật ở mọi môi trường; khi triển khai công khai nên chặn đường dẫn này ở reverse proxy). Tiền tố mọi route: `/api`. Tất cả route (trừ `auth/login|refresh|setup`, `settings/public`, `health`) yêu cầu `Authorization: Bearer <access token>`.

## Lớp xử lý một request

`Auth guard (JWT) → Permission guard (module:action) → controller (ValidationPipe: whitelist + forbidNonWhitelisted) → service (orgId từ AuthUser, AccessService áp data-scope) → Prisma → AuditService (ghi nhật ký bất biến) → ExceptionFilter (lỗi thân thiện, không lộ 500 thô)`.

* **Cách ly tenant**: `organizationId` lấy từ token, không nhận từ client; thực thể ngoài tổ chức/ngoài phạm vi → **404**.
* **Data scope** (`AccessService`): `ALL` (toàn tổ chức) · `TEAM` (công ty của team mình quản lý/tham gia + được giao) · `ASSIGNED` (chỉ việc/công ty được giao hoặc mình là người kiểm tra/duyệt).
* **Phân trang** `page`/`pageSize` (+ sort); danh sách lớn dùng aggregate SQL và index (kiểm thử tải: 500 công ty / ~105k việc).
* **Xác thực**: access JWT 15 phút; refresh cookie `rt` (httpOnly, `Path=/api/auth`, SameSite=Strict) có rotation + phát hiện tái sử dụng; kiểm tra `Origin` với `CORS_ORIGINS`; khóa tạm thời khi sai mật khẩu nhiều lần; rate-limit.
* **Optimistic lock**: chi tiết việc trả `version`; cập nhật sai version → 409 với thông điệp tiếng Việt.

## Nhóm endpoint (93 route nghiệp vụ + health)

| Module | Route chính |
|---|---|
| auth | `GET auth/setup/status`, `POST auth/setup`, `login`, `refresh`, `logout`, `GET auth/me`, `PATCH auth/me/preferences`, `POST auth/change-password`, `GET/DELETE auth/sessions`, 2FA TOTP: `GET auth/2fa`, `POST auth/2fa/setup`, `POST auth/2fa/enable`, `POST auth/2fa/disable` (đăng nhập nhận thêm `otp` = mã 6 số hoặc mã khôi phục; mã sai tính vào khóa tạm). Tài khoản buộc đổi mật khẩu / buộc bật 2FA bị máy chủ chặn mọi API khác (403 `PASSWORD_CHANGE_REQUIRED` / `TWO_FACTOR_SETUP_REQUIRED`) |
| companies | `GET companies` (+ `lookup`, `facets`, `export`), `POST companies`, `POST companies/bulk`, `POST companies/bulk-assign`, `GET/PUT/DELETE companies/:id`, `:id/overview`, `PUT :id/members`, `PUT :id/tags`, `POST :id/lock|unlock|duplicate`, comments công ty · `POST companies/merge` (gộp MST trùng, có `dryRun`), `GET companies/contacts/export` |
| tax-periods | `GET/POST tax-periods`, `POST generate-year`, `POST :id/close|open`, `GET company/:companyId` · `POST tax-periods/close-year|open-year` (có `dryRun`), `GET obligations/matrix`, `POST obligations/sync-deadlines` |
| tasks | `GET tasks` (+ `summary`, `export`), `POST tasks`, `POST tasks/bulk`, `GET/PUT/DELETE tasks/:id`, `POST tasks/:id/status`, `GET :id/timeline`, `PUT :id/tags`, comments, checklists (+ from-template), checklist-items, checklist-templates · `POST tasks/bulk` (`background` + tối đa 10.000 việc), `GET tasks/bulk/jobs/:id`, `POST tasks/bulk/jobs/:id/cancel` |
| task-templates / task-types / document-categories | CRUD; `POST task-templates/:id/preview|generate`, `POST task-templates/run-due` |
| documents | `POST documents/upload` (multi-file), `GET documents` (+ `export`), `GET vault/:companyId`, `GET required/:taskId`, `GET/PUT/DELETE :id`, `POST :id/confirm|reject|versions`, `POST :id/versions/:n/restore` (phiên bản mới từ bản cũ), `GET :id/activity`, `GET :id/download`, `GET documents/stats`, `POST documents/bulk` (xóa/xác nhận/đổi loại-kỳ; quyền kiểm tra từng hành động), `POST documents/download-zip` (≤100 tài liệu). Kỳ đã đóng / DN bị khóa / việc đã khóa → chặn mọi thay đổi tài liệu; `reject` chỉ cho tài liệu đang chờ xác nhận |
| deadlines | `GET calendar`, `calendar/summary`, `GET/POST/PUT/DELETE deadlines` · `GET deadlines/overview` (điểm nóng theo người/DN, mốc 30 ngày; theo phạm vi dữ liệu; `deadline:view`) · `POST deadlines/scan` (quét & nhắc ngay, idempotent; `deadline:manage`) |
| notifications | `GET notifications`, `unread-count`, `POST read|read-all`, `PATCH :id/important`, `PUT preferences`, `GET/PUT notification-rules` |
| employees / roles / teams | CRUD, lock/unlock, reset-password, transfer; `GET permissions`; `PUT teams/:id/members|companies` · `POST employees/:id/reset-2fa` |
| workflows / approvals | `POST workflows/check` (kiểm tra cấu hình + số việc sẽ kẹt, không ghi); CRUD workflow (bước bắt buộc, không ngõ cụt, không làm kẹt việc đang chạy → 409; cờ `separateDuties` 4 mắt, `slaHours`); `GET approvals` (hộp thư `scope=mine|all`, `kind`), `POST approvals/bulk` (duyệt / trả lại), `GET approvals/delegates`, `GET/POST approvals/delegations`, `DELETE approvals/delegations/:id` (ủy quyền ≤90 ngày, không bắc cầu) |
| workflows / automation | CRUD + `POST workflows/:id/default`; `GET automation/meta|rules|runs` (runs lọc `ruleId`,`status`; kèm mã việc), `POST rules/:id/test` (body `{taskId}`; giải thích từng điều kiện, chạy được cả quy tắc đang tắt), `POST rules/:id/preview` (đếm việc đang mở khớp điều kiện), `PATCH rules/:id/toggle` (body `{isActive}`); tối đa 100 quy tắc/tổ chức |
| dashboard / reports | `dashboard/summary|smart-home|command-center|risk`, `reports/workload|employees|companies|management|periods|overdue` (đọc: `report:view`; **xuất file `?format=xlsx|csv` cần thêm `report:export` và được ghi nhật ký `report.export`**). Tham số sai định dạng (`companyId`, `minLevel`, `limit`, `from>to`) trả 400; việc đã hủy không tính vào "đang mở"/"hoàn thành". |
| imports | `GET imports/template/:entity`, `POST imports` (upload), `PUT :id/mapping`, `POST :id/validate`, `POST :id/confirm` · thực thể: companies, tasks, deadlines, obligations, employees (trả mật khẩu tạm một lần), contacts; `?createTags=true` |
| platform | `settings`, `views` (saved views), `search` (Ctrl+K), `audit-logs`, `trash` (+ restore / purge), `client-requests` |
| backups | `GET/POST backups`, `:id/preview|download|restore`, `DELETE :id` |
| assistant | `GET assistant/suggestions`, `POST assistant/ask` (rule-based, không dùng LLM) |

Quy ước kết quả: bulk task → `{ ok, failed:[{id, code, reason}] }`; bulk company → `{ affected }`; lỗi → `{ statusCode, code, message }` với `message` tiếng Việt.

## Permission Matrix

Quyền dạng `module:action` (định nghĩa ở `packages/shared/src/permissions.ts`, ~70 quyền, lưu DB; vai trò tuỳ chỉnh được tạo ở UI "Nhân viên & Team → Vai trò").

| Nhóm quyền | SUPER_ADMIN | ADMIN | KẾ TOÁN TRƯỞNG | QUẢN LÝ | KIỂM TRA | NHÂN VIÊN |
|---|:-:|:-:|:-:|:-:|:-:|:-:|
| Data scope | ALL | ALL | ALL | TEAM | ASSIGNED | ASSIGNED |
| dashboard:view | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| company: view | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| company: create / delete / lock / import | ✔ | ✔ | ✔ | – | – | – |
| company: update / assign / export | ✔ | ✔ | ✔ | ✔ | – | – |
| employee / team / role quản trị | ✔ | ✔ | xem + team | xem | – | – |
| period:manage · template:manage · tag:manage | ✔ | ✔ | ✔ | – | – | – |
| task: view / update | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| task: create / assign / bulk / override_status | ✔ | ✔ | ✔ | ✔ | – | – |
| task: review | ✔ | ✔ | ✔ | ✔ | ✔ | – |
| task: approve | ✔ | ✔ | ✔ | – | ✔ | – |
| task: delete / import | ✔ | ✔ | ✔ | – | – | – |
| document: view / upload / download | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ |
| document: confirm | ✔ | ✔ | ✔ | ✔ | ✔ | – |
| document: delete / category_manage | ✔ | ✔ | ✔ | – | – | – |
| deadline:manage | ✔ | ✔ | ✔ | – | – | – |
| workflow / automation: manage | ✔ | ✔ | xem | – | – | – |
| report:view | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ (phạm vi của mình) |
| report:view_all · audit:view | ✔ | ✔ | ✔ | – | – | – |
| settings:manage · notification:manage | ✔ | ✔ | – | – | – | – |
| backup:manage · trash:purge | ✔ | – | – | – | – | – |
| trash: view / restore | ✔ | ✔ | ✔ | xem | – | – |
| request: view / manage | ✔ | ✔ | ✔ | ✔ | xem | ✔ |

> Bảng trên là tóm tắt; **nguồn đúng duy nhất** là `SYSTEM_ROLES` trong `packages/shared/src/permissions.ts` (vai trò hệ thống có thể chỉnh quyền qua UI). Giao diện ẩn mục menu/nút theo quyền, nhưng **kiểm tra thật ở API** — ẩn nút không phải cơ chế bảo mật.

## V5 – Phase 2: API danh tính & vòng đời tài khoản

Chi tiết thiết kế và hợp đồng API: [`05-V5-IDENTITY.md`](05-V5-IDENTITY.md). Tóm tắt endpoint mới (đều có giới hạn tần suất riêng):

| Endpoint | Ai gọi | Ghi chú |
|---|---|---|
| `POST /auth/login` `{email,password,otp?,organizationId?}` | công khai | email thuộc nhiều tổ chức → `{needsOrganization:true,organizations:[{id,name}]}` (chưa cấp token) |
| `POST /auth/forgot-password` · `POST /auth/reset-password` | công khai | phản hồi không lộ email có tồn tại; token một lần 60 phút |
| `POST /auth/register` · `/auth/verify-email` · `/auth/resend-verification` | công khai | chỉ khi `SELF_REGISTRATION=1`, nếu không `403` |
| `POST /auth/accept-invite` | công khai | token INVITE 7 ngày, một lần |
| `POST /auth/logout-all` | đã đăng nhập | thu hồi mọi phiên của chính mình |
| `GET/POST /invitations` · `POST /invitations/:id/resend` · `DELETE /invitations/:id` | quyền `employee:create` | vai trò Super Admin chỉ Super Admin được mời |
| `/platform-admin/*` | quản trị nền tảng (JWT riêng) | `auth/login`, `auth/2fa/*`, `auth/logout-all`, `me`, `organizations` (GET/POST), `organizations/:id/suspend|activate`, `audit-logs`. Không có endpoint dữ liệu nghiệp vụ. |

## V5 – Phase 3: chi nhánh, vai trò mẫu, bản sao hồ sơ, căn cứ pháp lý

| Endpoint | Quyền | Ghi chú |
|---|---|---|
| `GET companies/:id/branches` | `company:view` | trong phạm vi dữ liệu; ngoài tổ chức/ngoài phạm vi → 404 |
| `POST companies/:id/branches` · `PUT/DELETE companies/:id/branches/:branchId` | `company:update` | doanh nghiệp bị khóa → 403; MST 13 số, 10 số đầu = MST doanh nghiệp; trùng MST → 409; xóa mềm |
| `GET companies/:id/delete-preview` | `company:view` | số lượng dữ liệu liên quan, `blockers` (còn việc dở dang, bị khóa), `canDelete` |
| `GET companies/:id/archive?files=false` | `company:export` | ZIP bản sao hồ sơ; header `X-Archive-Files: included|metadata-only`; ghi nhật ký `company.archive_export` |
| `POST roles/install-templates` | `role:manage` | thêm vai trò mẫu còn thiếu (theo `key`), trả `{created, skipped, alreadyHad}`; không sửa vai trò có sẵn |
| `POST/PUT deadlines` (+ `legalBasis`, `legalSourceUrl`, `verifySource`) | `deadline:manage` | `STATUTORY` bắt buộc `legalBasis`; danh sách trả `legalBasisMissing`, `sourceVerified` |

Vai trò mẫu mới (nguồn đúng: `SYSTEM_ROLES`): **ACCOUNTANT** (phạm vi ASSIGNED; tạo/sửa việc được giao, tải & xác nhận tài liệu, xử lý yêu cầu khách hàng; không giao việc cho người khác), **DATA_ENTRY** (ASSIGNED; chỉ cập nhật việc/checklist được giao và tải lên; không tải xuống, không dùng công cụ/AI), **INTERNAL_AUDITOR** (ALL; chỉ xem + nhật ký + báo cáo, không sửa dữ liệu nghiệp vụ), **REPORT_VIEWER** (ALL; chỉ dashboard, doanh nghiệp, kỳ, hạn, báo cáo; không thấy công việc/nhật ký).

## V5 – Phase 4–5: AI / OCR

Mặc định tắt cho từng tổ chức (`PUT settings/ai`, quyền `settings:manage`: `enabled`, `monthlyJobLimit` 0–100000, `maxFileMb` 1–100). Chỉ nhà cung cấp nội bộ chạy; `external-ocr` và `external-llm` trả 409 (BLOCKED).

| Endpoint | Quyền | Ghi chú |
|---|---|---|
| `GET ai/settings` · `GET ai/usage` · `GET ai/providers` | `ai:use` | cấu hình, hạn mức tháng này, danh sách nhà cung cấp (nội bộ / BLOCKED) |
| `POST documents/:id/ai-jobs` | `ai:use` + `document:view` | body `{kind: OCR\|INVOICE_EXTRACT, provider?, version?, force?}`; thứ tự kiểm tra: tài liệu thuộc phạm vi → tính năng bật (403) → loại tệp (400) → dung lượng (400) → hạn mức (403) → số tác vụ OCR đang chạy (400) → mã băm tệp (409); trả `reused:true` nếu dùng lại kết quả |
| `GET ai/jobs` · `GET ai/jobs/:id` | `ai:use` | trong phạm vi tài liệu của người dùng; lọc `status`, `kind`, `documentId`, `reviewStatus`; tự đồng bộ trạng thái từ dịch vụ công cụ |
| `POST ai/jobs/:id/retry` · `POST ai/jobs/:id/cancel` | `ai:use` | chạy lại tạo lượt mới (`retryOfId`); dừng lượt đang chờ/chạy; lượt đang chạy mà chạy lại → 409 |
| `POST ai/results/:id/review` | `ai:use` + `document:confirm` | `{action: approve\|edit\|reject, data?, note?}`; chỉ khi `PENDING` (lần hai → 409); từ chối cần lý do; duyệt kết quả suy đoán từ văn bản cần ghi chú đối chiếu; sửa được kiểm tra định dạng |
| `GET documents/:id/ocr-text` | `ai:use` + `document:view` | văn bản trích xuất mới nhất, từng trang, độ tin cậy, mã băm văn bản |

Ghi nhật ký kiểm toán: `ai.job_create`, `ai.job_cancel`, `ai.review_approve|edit|reject`. Quyền `ai:use` có nhãn cũ "Dùng trợ lý AI" và dùng chung cho trợ lý theo quy tắc và trích xuất AI/OCR.

## V5 – Quyền riêng từng tài khoản

Quyền hiệu lực của tài khoản = quyền của vai trò + quyền được cấp thêm − quyền bị chặn (chặn thắng). Tính tại `UserContextService` (cache ngắn 10 giây, có xóa cache khi sửa).

| Endpoint | Quyền | Ghi chú |
|---|---|---|
| `GET employees/:id/permissions` | `employee:view` + `role:manage` | quyền của vai trò, cấp thêm, chặn, hiệu lực, ghi chú |
| `PUT employees/:id/permissions` | `employee:update` + `role:manage` | `{grant[], deny[], note?}` thay toàn bộ; cấp thêm chỉ trong tập quyền của chính người cấp; không tự sửa mình; không đặt cho Super Admin; ghi nhật ký `user.permissions_set` |


## V5 – Thuê bao SaaS (Phase 6) và hỗ trợ khách hàng (Phase 7)

Quyền mới: `billing:view`, `billing:manage`, `support:manage`, `kb:manage` (cấp sẵn cho Super Admin/Admin; tổ chức cũ được bổ sung bởi migration). Phiếu hỗ trợ và đọc hướng dẫn **không cần quyền riêng**: mọi người dùng đã đăng nhập tạo/xem phiếu của chính mình.

| Endpoint | Quyền | Ghi chú |
|---|---|---|
| `GET billing/status` | đăng nhập | gọn: `managed`, `state`, `blocked`, `daysLeft` (cho biểu ngữ nhắc) |
| `GET billing/overview` · `GET billing/plans` · `GET billing/invoices` | `billing:view` | gói, mức sử dụng (người dùng, doanh nghiệp, dung lượng, lượt AI/tháng) so với hạn mức; gói đang bán; hóa đơn |
| `POST billing/change-request` | `billing:manage` | tạo phiếu hỗ trợ loại `BILLING` để quản trị nền tảng lập hóa đơn |
| `POST billing/cancel` · `POST billing/resume` | `billing:manage` | không gia hạn khi hết kỳ / hoàn tác |
| `POST billing/checkout` | `billing:manage` | luôn **409 `GATEWAY_NOT_INTEGRATED`** – chưa kết nối cổng thanh toán, không giả lập |
| `GET/POST support/tickets` · `GET support/tickets/:id` · `POST support/tickets/:id/comments` · `POST support/tickets/:id/close` | đăng nhập | người dùng thường chỉ thấy phiếu của mình (phiếu người khác → 404); ghi chú nội bộ chỉ người có `support:manage` |
| `PUT support/tickets/:id` | `support:manage` | trạng thái, ưu tiên, loại, người xử lý |
| `GET support/onboarding` | đăng nhập | các bước bắt đầu, tính từ dữ liệu thật |
| `GET/POST report-schedules` · `PUT/DELETE report-schedules/:id` · `POST report-schedules/:id/send-now` | `report:view_all` | mỗi người chỉ quản lý lịch của mình (người khác/tổ chức khác → 404); tối đa 5 lịch; gửi thử giới hạn 5 lần/phút |
| `GET system/background-jobs` | `settings:manage` | tổng quan tác vụ nền của tổ chức (7 ngày) |
| `GET platform-admin/analytics` · `GET platform-admin/jobs` · `POST platform-admin/jobs/:name/run` | quản trị nền tảng | token tổ chức → 401; chỉ chạy tay các job trong danh sách cho phép |
| `GET kb/articles` · `GET kb/articles/:id` | đăng nhập | chỉ bài đã xuất bản (người có `kb:manage` xem thêm bản nháp với `all=1`) |
| `POST/PUT/DELETE kb/articles[/:id]` | `kb:manage` | xóa mềm, ghi nhật ký |

**Hạn mức & hết hạn** (`BillingService.assertCanAdd`): thêm nhân viên (trực tiếp hoặc mời), thêm/nhân bản doanh nghiệp, tải tài liệu, tạo lượt AI/OCR bị chặn bằng **HTTP 402** với `code` = `PLAN_LIMIT_REACHED` hoặc `SUBSCRIPTION_INACTIVE`. Thuê bao hết hạn/hủy vẫn **xem và xuất** dữ liệu được. Quá kỳ: `PAST_DUE` còn ân hạn `BILLING_GRACE_DAYS` ngày (mặc định 7) rồi `EXPIRED`. Tổ chức tự đăng ký (`auth/register`) bắt đầu bằng gói `trial` 14 ngày; tổ chức khác không bị gán thuê bao. Công việc nền `billing-sweep` (06:15 hằng ngày) cập nhật trạng thái và nhắc quản trị viên khi còn 7/3/1 ngày hoặc đã quá hạn.

API quản trị nền tảng (token riêng, **không** đọc dữ liệu nghiệp vụ; chỉ thấy gói/hóa đơn, số lượng sử dụng và phiếu hỗ trợ do người dùng gửi):

| Endpoint | Ghi chú |
|---|---|
| `GET platform-admin/plans` · `PUT platform-admin/plans/:key` | tạo/sửa gói (giá, hạn mức; `null` = không giới hạn) |
| `GET/PUT platform-admin/organizations/:id/subscription` | xem tổng quan; gán gói/trạng thái thủ công |
| `POST platform-admin/organizations/:id/invoices` · `…/invoices/:invoiceId/pay` · `…/void` | lập hóa đơn; ghi nhận đã nhận tiền (`BANK_TRANSFER`/`CASH`/`OTHER`) → kích hoạt/gia hạn đúng kỳ trên hóa đơn; hủy |
| `POST platform-admin/billing/sweep` | chạy quét thủ công |
| `GET platform-admin/tickets` · `GET …/organizations/:id/tickets/:ticketId` · `POST …/reply` | xem và trả lời phiếu (có ghi chú nội bộ nền tảng) |
