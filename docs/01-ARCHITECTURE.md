# TaxFlow — Enterprise Accounting & Tax Work Management Platform

> Hệ thống: **Doanh nghiệp → Kỳ kê khai → Nhóm công việc → Đầu việc → Nhân viên → Deadline → Tài liệu → Kiểm tra → Phê duyệt → Hoàn thành**.
> Tài liệu này là đầu ra "Phase 1 – Architecture" (mục 1, 3, 9 trong yêu cầu §100).

## 1. System Architecture

```mermaid
flowchart LR
  subgraph Client
    WEB[Next.js 15 / React 19<br/>Tailwind · TanStack Query · Recharts · cmdk]
  end
  subgraph Edge
    NGINX[Reverse proxy / TLS]
  end
  subgraph App["NestJS API (stateless, scale-out)"]
    GUARDS[Auth guard → Tenant context → Permission guard → Data-scope]
    MODS[Domain modules<br/>companies · tasks · documents · ...]
    EVT[Domain events<br/>EventEmitter]
    AUD[Audit interceptor/service]
  end
  subgraph Workers["BullMQ workers (cùng image, WORKER_ONLY=1)"]
    J1[deadline-scan / overdue]
    J2[template-generation]
    J3[email-outbox]
    J4[daily-briefing]
    J5[automation-run]
    J6[scores-refresh / backup]
  end
  PG[(PostgreSQL 16<br/>pg_trgm · unaccent)]
  RD[(Redis<br/>BullMQ · cache · rate-limit)]
  S3[(S3-compatible / local disk<br/>Document Vault)]
  SMTP[[SMTP / Gmail]]

  WEB --> NGINX --> GUARDS --> MODS
  MODS --> PG
  MODS --> S3
  MODS --> EVT --> RD
  MODS --> AUD --> PG
  RD --> Workers --> PG
  J3 --> SMTP
```

### Nguyên tắc cốt lõi

| # | Nguyên tắc | Cách thực thi |
|---|-----------|---------------|
| 1 | **Multi-tenant tuyệt đối** | Mọi bảng nghiệp vụ có `organizationId`. `organizationId` luôn lấy từ `AuthUser` (JWT đã xác thực), **không bao giờ từ request body**; mọi service truyền `orgId` tường minh vào mỗi query. Id của thực thể tham chiếu (công ty, người dùng, kỳ…) được kiểm tra thuộc cùng tổ chức ở tầng service; truy cập chéo tổ chức trả **404** (không lộ sự tồn tại). Lưu ý: DB **chưa** có composite FK `(organizationId, id)` — cách ly dựa vào tầng ứng dụng và được bảo vệ bằng test cách ly (`apps/api/test`). |
| 2 | **Không giới hạn số doanh nghiệp** | Không có hằng số/giới hạn trong schema. Mọi list dùng keyset/offset pagination + index; dashboard dùng aggregate SQL, không load toàn bộ. |
| 3 | **Data scope (RBAC + phạm vi dữ liệu)** | Role → permission (`module:action`). Mỗi role có `dataScope`: `ALL` / `TEAM` / `ASSIGNED`. `AccessService.companyScope(user)` trả về điều kiện Prisma dùng chung cho company/task/document/report. |
| 4 | **Workflow là dữ liệu, không hard-code** | `workflows` + `workflow_steps` (transition graph, vai trò được phép, điều kiện). Task engine đọc DB. Chặn nhân viên tự `COMPLETED` khi workflow yêu cầu kiểm tra/duyệt hoặc thiếu hồ sơ bắt buộc. |
| 5 | **Toàn vẹn dữ liệu** | FK, unique, CHECK, transaction, soft delete (`deletedAt`), audit log bất biến (trigger DB chặn UPDATE/DELETE). |
| 6 | **AI không tự ghi dữ liệu độc lập** | Phân loại tài liệu trả `confidence`; dưới ngưỡng → `NEEDS_CONFIRMATION`, không gán company/kỳ. |
| 7 | **Production ≠ demo** | Bootstrap chỉ tạo cấu hình hệ thống (roles, permissions, workflow mặc định, danh mục tài liệu, loại việc) và tài khoản Super Admin do người cài đặt cung cấp. Dev seed tách file riêng, bị chặn khi `NODE_ENV=production`. |
| 8 | **Mở rộng** | API stateless; worker tách bằng `WORKER_ONLY=1` (API chạy với `DISABLE_WORKERS=1`); storage qua interface (`LocalDriver`/`S3Driver`); portal khách hàng: `users.userType=CLIENT` + `clientCompanyId` đã có trong schema, chưa mở UI. |

## 2. Technology

Frontend: Next.js 15 (App Router, `output: standalone`) · React 19 · TypeScript · Tailwind 3 (CSS variables, dark mode) · TanStack Query · Recharts · cmdk (Ctrl+K) · sonner · next-themes · lucide-react. Access token giữ trong bộ nhớ; refresh qua cookie httpOnly; `/api/*` được rewrite cùng origin sang API.
Backend: NestJS · TypeScript · Prisma 6 · PostgreSQL 16 (pg_trgm, unaccent) · Redis + BullMQ · JWT (access 15') + refresh-token rotation (cookie httpOnly, hash lưu DB, thu hồi theo session) · argon2id · Swagger/OpenAPI.
Hạ tầng: Docker Compose (api, worker, web, migrate, bootstrap, postgres, redis, minio tùy chọn) · GitHub Actions CI.

## 3. Folder Structure

```
taxflow/
├─ apps/
│  ├─ api/                         # NestJS
│  │  ├─ prisma/{schema.prisma, migrations/, dev-seed.ts (CHỈ DEV)}
│  │  ├─ src/
│  │  │  ├─ main.ts · app.module.ts · core.module.ts · health.controller.ts
│  │  │  ├─ common/                # guards, decorators, access (data scope), audit, settings, email, notifications, required-docs, excel, exception filter...
│  │  │  ├─ prisma/ · queue/ · storage/ (local/S3 + kiểm tra file) · cli/ (bootstrap)
│  │  │  └─ modules/
│  │  │     auth · users(employees) · roles · teams · organizations(bootstrap-data) · companies · tax-periods
│  │  │     tasks(+checklists, comments, workflow-engine) · templates(task/checklist/task-type/doc-category)
│  │  │     documents · deadlines(calendar) · notifications · workflows · automation · dashboard(+reports)
│  │  │     tags · imports · backup · assistant · scheduler · platform(settings, views, search, audit-logs, trash, client-requests)
│  │  └─ test/                     # jest + supertest (DB thật): isolation, permission, workflow, documents, imports, ...
│  └─ web/                         # Next.js
│     ├─ app/login · app/(app)/{dashboard,companies,tasks,calendar,documents,notifications,employees,templates,workflow,automation,imports,reports,requests,assistant,audit,trash,backups,settings}
│     ├─ components/               # shell, ui, pickers, uploader, company-form, change-password
│     └─ lib/                      # api client, auth, global filter context, hooks, utils
├─ packages/shared/                # enum, nhãn tiếng Việt, permission keys + system roles, period helpers
├─ docs/ · docker-compose.yml · apps/*/Dockerfile · .github/workflows/ci.yml
```

## 4. Component Architecture (Frontend)

```
Providers (QueryClient · ThemeProvider · Auth · GlobalFilter · Toaster)
AppShell (components/shell.tsx)
 ├─ Sidebar: mục điều hướng lọc theo quyền (permission) · menu mobile dạng drawer
 ├─ Topbar: CompanySwitcher · PeriodSwitcher (Global Filter) · Ctrl+K Palette (/search) · Notification bell · Theme · UserMenu
 └─ Modal đổi mật khẩu bắt buộc (mustChangePassword)
Khối dùng chung
 ├─ ui.tsx: Button, Card, Modal, Badge, Spinner, EmptyState, TableWrap, Th/Td, Field…
 ├─ pickers.tsx (CompanyPicker) · uploader.tsx (kéo thả nhiều file, chụp lại công ty/kỳ lúc upload)
 ├─ lib/hooks.tsx: StatusBadge, DeadlineText, useEmployees/usePeriods/useTaskTypes/useTags
 └─ Kanban / lịch tháng / timeline / list được dựng trực tiếp trong trang (không dùng thư viện drag&drop)
```

## 5. Bảo mật (tóm tắt – chi tiết triển khai ở Phase 19)

Argon2id; JWT ngắn hạn + refresh rotation + phát hiện reuse; khóa tài khoản tạm thời sau nhiều lần sai; rate limit (global + login); `helmet`; CORS allowlist; validation `class-validator` (whitelist, forbidNonWhitelisted); Prisma parameterized (không string-concat SQL; raw query chỉ dùng tagged template); XSS: React escape + CSP, comment lưu text thuần; CSRF: refresh cookie `SameSite=Strict` + access token qua header (không dùng cookie cho API); upload: allowlist extension + magic-bytes + kích thước + quét ZIP; file tải về qua endpoint có kiểm quyền (không public URL); audit log bất biến.

## 6. Hiệu năng

* Index composite theo truy vấn thật: `(org, status, deadline)`, `(org, company, period, status)`, `(org, assignee, status)`, trigram cho tìm kiếm.
* Dashboard = các câu `GROUP BY` có index, cache Redis 30–60s theo `(org, user, scope-hash)`.
* Tạo task hàng loạt qua `createMany` theo lô; job template chạy nền.
* `scores-refresh` job tính Risk/Health theo lô và ghi vào `companies.risk_*`/`health_score` (list không tính lại realtime).
