# 04 — Workflow, UI Sitemap, Roadmap

## Workflow trạng thái công việc

Workflow là **dữ liệu** (`Workflow` + `WorkflowStep`), chỉnh được ở trang *Workflow*. Mặc định (`DEFAULT_STEPS` trong `apps/api/src/modules/organizations/bootstrap-data.ts`):

```mermaid
stateDiagram-v2
  [*] --> NOT_STARTED
  NOT_STARTED --> ASSIGNED: người giao / quản lý
  NOT_STARTED --> IN_PROGRESS
  ASSIGNED --> IN_PROGRESS: nhân viên
  IN_PROGRESS --> WAITING_DOCS
  WAITING_DOCS --> IN_PROGRESS
  IN_PROGRESS --> WAITING_REVIEW: cần kiểm tra
  IN_PROGRESS --> WAITING_APPROVAL: không cần kiểm tra, cần duyệt
  IN_PROGRESS --> COMPLETED: chỉ khi KHÔNG cần kiểm tra & duyệt
  WAITING_REVIEW --> WAITING_APPROVAL: người kiểm tra
  WAITING_REVIEW --> COMPLETED: không cần duyệt
  WAITING_REVIEW --> NEEDS_REVISION: bắt buộc ghi chú
  WAITING_APPROVAL --> COMPLETED: người duyệt
  WAITING_APPROVAL --> NEEDS_REVISION: bắt buộc ghi chú
  NEEDS_REVISION --> IN_PROGRESS
  COMPLETED --> LOCKED: người duyệt / quản lý
  COMPLETED --> IN_PROGRESS: quản lý, bắt buộc ghi chú
  LOCKED --> COMPLETED: admin, bắt buộc ghi chú
  NOT_STARTED --> CANCELLED: quản lý, bắt buộc ghi chú
  CANCELLED --> NOT_STARTED
```

(Cạnh `→ CANCELLED` áp dụng cho mọi trạng thái đang mở trừ COMPLETED/LOCKED.)

Các chốt chặn do **API** thực thi (`workflow-engine.service.ts`), UI chỉ hiển thị `transitions[]` mà server trả về:

1. Nhân viên không có cạnh nào tới `COMPLETED` khi workflow yêu cầu kiểm tra/duyệt.
2. Chuyển sang `IN_PROGRESS…COMPLETED` cần có người thực hiện; sang `WAITING_APPROVAL` cần người phê duyệt.
3. Thiếu tài liệu bắt buộc → chặn chuyển sang kiểm tra/duyệt/hoàn thành (`docs.missing[]`).
4. Trạng thái yêu cầu ghi chú (`requireNote`) bị từ chối nếu thiếu ghi chú.
5. Mỗi chuyển trạng thái ghi `TaskEvent` + audit log; xung đột đồng thời → lỗi version.

## UI Sitemap

```
/login                      đăng nhập + thiết lập lần đầu (khi chưa có tổ chức)
/dashboard                  Command Center · Smart Home (5 câu hỏi) · Workload · Risk/Health
/companies                  danh sách + bộ lọc kết hợp + saved view + bulk + import/export
/companies/:id              Workspace: Tổng quan · Công việc · Tài liệu (Vault + upload) · Thành viên · Ghi chú/Bình luận
/tasks                      bảng / kanban · lọc · saved view · bulk · export
/tasks/:id                  chuyển trạng thái · checklist · tài liệu bắt buộc · bình luận · timeline
/calendar                   tháng · timeline · danh sách · kanban · CRUD deadline
/documents                  tìm kiếm toàn cục · upload nhiều file · xác nhận phân loại · phiên bản
/notifications · /requests · /reports · /assistant
Quản lý:  /employees (nhân viên · team · vai trò & quyền) · /templates · /workflow · /automation · /imports
Hệ thống: /audit · /trash · /backups · /settings (tài khoản, hệ thống, thông báo, kỳ kê khai, tag, danh mục tài liệu)
Toàn cục: Global Filter (doanh nghiệp + kỳ) · Ctrl+K · chuyển nhanh · dark mode · responsive 1920→390px
```

## Roadmap & trạng thái

| Giai đoạn | Nội dung | Trạng thái |
|---|---|---|
| 1–3 | Kiến trúc, schema, auth/RBAC, tenant, audit | Hoàn thành |
| 4–8 | Doanh nghiệp, kỳ, task + workflow, checklist, template, deadline/lịch | Hoàn thành |
| 9–12 | Document Vault, phân loại (rule-based + độ tin cậy), thông báo/email outbox, bình luận | Hoàn thành |
| 13–16 | Dashboard/Smart Home/Risk, báo cáo, automation, import/export, trash, backup | Hoàn thành |
| 17–20 | Web UI đầy đủ, test, Docker/CI, tài liệu | Hoàn thành (xem giới hạn trong README) |
| Tiếp theo | Customer Portal UI, import nhân viên/checklist, LLM cho trợ lý & phân loại, quét virus (ClamAV), PDF sinh phía server, composite FK ở DB, e2e Playwright trong CI | Chưa làm |
