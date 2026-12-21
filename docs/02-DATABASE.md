# 02 — ERD & Database Schema

Nguồn sự thật: `apps/api/prisma/schema.prisma` + `apps/api/prisma/migrations/` (2 migration: `init`, `integrity_and_search`). Tên cột dùng **camelCase** (mặc định Prisma) — khi viết SQL thô phải đặt trong dấu nháy kép (`"organizationId"`) và ép kiểu tham số (`$1::uuid`). Dùng `prisma migrate deploy` (không dùng `migrate dev`, vì migration chứa SQL thô: extension, trigger, index một phần).

## ERD (rút gọn)

```mermaid
erDiagram
  Organization ||--o{ User : has
  Organization ||--o{ Company : owns
  Organization ||--o{ Role : defines
  Role ||--o{ RolePermission : grants
  Permission ||--o{ RolePermission : in
  User ||--o{ Session : logs-in
  Team ||--o{ TeamMember : has
  Team ||--o{ TeamCompany : serves
  Company ||--o{ TeamCompany : in
  Company ||--o{ CompanyMember : staffed-by
  User ||--o{ CompanyMember : works-on
  Company ||--o{ Task : has
  TaxPeriod ||--o{ Task : scopes
  TaskType ||--o{ Task : types
  TaskType ||--o{ TaskTypeRequiredDoc : requires
  DocumentCategory ||--o{ TaskTypeRequiredDoc : of
  Workflow ||--o{ WorkflowStep : edges
  Workflow ||--o{ TaskType : governs
  TaskTemplate ||--o{ Task : generates
  Task ||--o{ TaskEvent : timeline
  Task ||--o{ TaskChecklist : has
  TaskChecklist ||--o{ ChecklistItem : items
  Task ||--o{ TaskRequiredDocument : needs
  Task ||--o{ Comment : discussed
  Comment ||--o{ CommentMention : mentions
  Company ||--o{ Document : vault
  Document ||--o{ DocumentVersion : versions
  DocumentCategory ||--o{ Document : classifies
  Company ||--o{ Deadline : calendar
  Company ||--o{ ClientRequest : requests
  User ||--o{ Notification : receives
  AutomationRule ||--o{ AutomationRun : runs
  Organization ||--o{ AuditLog : records
```

## Nhóm bảng

| Nhóm | Bảng |
|---|---|
| Tenant & truy cập | `Organization`, `User`, `Session`, `Role`, `Permission`, `RolePermission`, `UserPermissionOverride` (quyền riêng từng tài khoản: GRANT/DENY), `Team`, `TeamMember`, `TeamCompany` |
| Doanh nghiệp | `Company`, `CompanyBranch` (V5 Phase 3: chi nhánh/đơn vị phụ thuộc), `CompanyMember`, `Tag`, `CompanyTag`, `TaxPeriod`, `Deadline` |
| Công việc | `Workflow`, `WorkflowStep`, `TaskType`, `TaskTypeRequiredDoc`, `TaskTemplate`, `TaskTemplateCompany`, `Task`, `TaskRequiredDocument`, `TaskEvent`, `TaskTag`, `TaskChecklist`, `ChecklistItem`, `ChecklistTemplate(+Item)` |
| Tài liệu | `DocumentCategory`, `Document`, `DocumentVersion` |
| AI / OCR (V5 Phase 4–5) | `AiJob` (lượt chạy: loại, nhà cung cấp, trạng thái, mã băm đầu vào, số lần thử), `AiResult` (kết quả, độ tin cậy, trường cần kiểm tra, trạng thái xác nhận, dữ liệu cuối), `OcrResult` (văn bản, số trang, độ tin cậy, trang) – đều có `organizationId`, khóa ngoại ghép tới `Document` |
| Thuê bao SaaS (V5 Phase 6) | `Plan` (danh mục gói toàn nền tảng: giá, hạn mức JSON, ngày dùng thử), `Subscription` (tối đa 1/tổ chức: gói, trạng thái TRIALING/ACTIVE/PAST_DUE/CANCELLED/EXPIRED, chu kỳ, hạn dùng thử/kỳ, hủy cuối kỳ), `BillingInvoice` (số `HD-00001` theo tổ chức, kỳ, số tiền VND, OPEN/PAID/VOID, cách thanh toán). **Tổ chức không có dòng `subscriptions` = không giới hạn** (cài tự quản, dữ liệu cũ). |
| Hỗ trợ khách hàng (V5 Phase 7) | `SupportTicket` (mã `TK-00001`, loại, ưu tiên, trạng thái OPEN/PENDING/RESOLVED/CLOSED), `TicketComment` (có cờ ghi chú nội bộ; tác giả USER hoặc PLATFORM), `KbArticle` (kho hướng dẫn nội bộ, bản nháp/xuất bản, xóa mềm) |
| Báo cáo định kỳ & công việc nền (V5 Phase 8) | `ReportSchedule` (lịch gửi báo cáo của từng người: tần suất, thứ/ngày, giờ, trạng thái lần gần nhất, khóa chống gửi trùng), `JobRun` (nhật ký chạy job nền cấp nền tảng, giữ 30 ngày) |
| Giao tiếp | `Comment`, `CommentMention`, `Notification`, `NotificationRule`, `EmailOutbox`, `ClientRequest` |
| Hệ thống | `AutomationRule`, `AutomationRun`, `SavedView`, `Setting`, `Counter` (sinh mã `CT-000001`…), `AuditLog`, `Report`, `Backup`, `ImportJob` |

## Ràng buộc toàn vẹn thực sự có trong DB (migration `integrity_and_search`)

* `companies`: unique `(organizationId, taxCode)` **chỉ với bản ghi chưa xóa** (partial unique index).
* `tasks`: unique `(organizationId, templateId, companyId, periodId)` khi có template → sinh việc từ template **idempotent**.
* CHECK: `deadline >= assignedDate`; `progress 0..100`; `tax_periods.endDate >= startDate`; ngày dịch vụ công ty hợp lệ; `document_versions.version >= 1`; `workflow_steps.from <> to`; `users` loại CLIENT bắt buộc có `clientCompanyId`.
* `documents`: CHECK tài liệu `CONFIRMED` phải có công ty + loại; trigger bắt buộc có kỳ nếu loại tài liệu `requiresPeriod`.
* `audit_logs`: trigger `BEFORE UPDATE OR DELETE` → exception (**bất biến ở mức DB**).
* Index: trigram + `unaccent` cho tìm kiếm tên/mã/MST (công ty, việc, nhân viên…), index một phần cho việc còn mở theo deadline, index thùng rác.
* Soft delete: `deletedAt` trên các thực thể chính; thùng rác khôi phục/xóa vĩnh viễn theo quyền.
* **Không có** composite FK `(organizationId, id)`; cách ly tenant do tầng service bảo đảm + test (xem 01-ARCHITECTURE §1).

## Enum chính

`TaskStatus`: NOT_STARTED · ASSIGNED · IN_PROGRESS · WAITING_DOCS · WAITING_REVIEW · WAITING_APPROVAL · NEEDS_REVISION · COMPLETED · LOCKED · CANCELLED
`TaskGroup`: GTGT · TNCN · TNDN · HDDT · BCTC · QUYET_TOAN · LAO_DONG · BHXH · KE_TOAN · NGAN_HANG · CONG_NO · KHAC
`DocStatus` (CONFIRMED / NEEDS_CONFIRMATION / …), `DataScope` (ALL/TEAM/ASSIGNED), `RiskLevel`, `Priority`, `Recurrence`, `PeriodType`, `DeadlineKind`… (xem `schema.prisma`).

## Dữ liệu khởi tạo

* **Production**: `docker compose run --rm bootstrap` (`apps/api/src/cli/bootstrap.ts`) chỉ tạo tổ chức, vai trò/quyền hệ thống, workflow mặc định, danh mục tài liệu (13 thư mục), loại việc, quy tắc thông báo mặc định và tài khoản SUPER_ADMIN do người cài cung cấp. **Không có dữ liệu mẫu.**
* **Dev**: `apps/api/prisma/dev-seed.ts` (file riêng, từ chối chạy khi `NODE_ENV=production`).
