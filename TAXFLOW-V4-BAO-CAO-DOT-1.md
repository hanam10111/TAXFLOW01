# TaxFlow V4 – Đợt 1: Audit toàn hệ thống & chuẩn hóa kiến trúc

> Phạm vi: toàn bộ TaxFlow (API NestJS/Prisma/Postgres, Web Next.js, công cụ Python/TaxAI). Không xóa, không đổi cấu trúc dữ liệu hiện có. **Không có migration DB nào trong Đợt 1.**

## 1. Kết luận ngắn

Hệ thống **đã khá đầy đủ** (22 module API, ~215 route, 63 bảng, 3 migration, ràng buộc khóa ngoại ghép theo tổ chức, CHECK, xóa mềm, phân quyền theo phạm vi ALL/TEAM/ASSIGNED, audit log). Đợt 1 không viết lại; thay vào đó **dựng lưới kiểm thử tự động** để các đợt sau (2–14) sửa mạnh mà không làm vỡ dữ liệu/phân quyền, và vá những gì audit tìm ra.

## 2. Phân loại hiện trạng (A tốt · B có lỗi · C thiếu · D trùng lặp · E kiến trúc yếu)

| Hạng mục | Loại | Ghi chú |
|---|---|---|
| Cách ly dữ liệu giữa các tổ chức (tenant) | **A** | Nay có bài quét tự động toàn bộ route (xem §4) |
| Phạm vi dữ liệu nhân viên (ASSIGNED/TEAM) | **A** | Có bài quét riêng |
| Công việc, Kanban, Lịch/Timeline, Workload | A | Bộ lọc là tham số phẳng, chưa có nhóm AND/OR (xem C) |
| Tài liệu (phiên bản, không ghi đè, kiểm tra loại file) | A | |
| Workflow duyệt, Automation, Template, Import/Export, Sao lưu | A | |
| Tìm kiếm toàn cục Ctrl+K, Thông báo, Audit log, Thùng rác | A | |
| `DELETE /task-types/:id` trả 200 với id không tồn tại/của tổ chức khác | **B → đã sửa** | Nay trả 404 |
| `/dashboard/risk` trả 298 KB (toàn bộ doanh nghiệp kể cả rủi ro thấp) | **B → đã sửa** | Thêm `minLevel`, `limit`; trang chủ chỉ tải 16 KB |
| `/reports/companies` 233 KB, không phân trang | B (chưa sửa) | Dự kiến Đợt 11 |
| `/calendar` 30 ngày ≈ 3 MB, 330–700 ms (giới hạn 5000 việc) | B (chưa sửa) | Dự kiến Đợt 10/13 |
| Thực thể **Nghĩa vụ thuế** riêng cho từng doanh nghiệp (hiệu lực theo ngày) | **C** | Hiện chỉ có Deadline (STATUTORY/CUSTOM) + template → Đợt 7 |
| Thực thể **Phòng ban** (hiện `User.department` là chuỗi) | **C** | Đợt 5 |
| Bộ lọc nâng cao nhóm AND/OR, lọc chia sẻ/ghim đầy đủ | **C** | SavedView có, nhưng chưa nhóm điều kiện → Đợt 6 |
| Cài đặt: thiếu tab Email / Lưu trữ / Nhật ký | C | Đợt 13 |
| Design System (`components/ui.tsx` chỉ 67 dòng) | **E** | Đợt 2 |
| Nén phản hồi chỉ dựa Caddy (`encode zstd gzip`) | E (cần xác minh) | Đợt 13 |
| Trùng lặp chức năng | D | Chưa phát hiện trùng lặp đáng kể ở tầng API; tầng web chưa rà hết từng nút (NOT TESTED) |

## 3. Đã thay đổi trong Đợt 1

| Thay đổi | File |
|---|---|
| Sửa lỗi `DELETE task-types/:id` → 404 khi không thuộc tổ chức/không tồn tại | `apps/api/src/modules/templates/templates.controller.ts` |
| `GET /dashboard/risk?minLevel=&limit=` (mặc định vẫn trả đủ → tương thích cũ; tham số sai bị bỏ qua; trần 1000) | `apps/api/src/modules/dashboard/dashboard.module.ts` |
| Trang chủ gọi `?minLevel=MEDIUM&limit=50` | `apps/web/app/(app)/dashboard/page.tsx` |
| Test quét cách ly tenant toàn hệ thống (mới) | `apps/api/test/tenant-sweep.spec.ts` |
| Test nền hiệu năng 1000 DN/36.000 việc (mới, chạy khi `PERF=1`) | `apps/api/test/perf.spec.ts` |
| Test cho tham số mới của `/dashboard/risk` | `apps/api/test/dashboard.spec.ts` |

## 4. Kết quả kiểm thử (đã chạy thật)

| Kiểm tra | Kết quả |
|---|---|
| API jest toàn bộ (`--runInBand`) | **PASS** – 13 suite, 75 test (trước Đợt 1: 72) |
| `tsc --noEmit` API và Web | **PASS** |
| Quét tenant: 95 route có `:id` × 29 ID thật của Org A (20+ bảng), gọi bằng Super Admin của Org B (2755 lượt) | **PASS** – không có phản hồi 2xx/5xx |
| Quét phạm vi: nhân viên ASSIGNED chưa được gán gì gọi route doanh nghiệp/việc/tài liệu | **PASS** |
| Kiểm tra đột biến: bỏ điều kiện phạm vi trong `AccessService.requireTask` | Bài quét **ĐỎ** (2/3 test) → quét thật sự bắt được lỗi; đã khôi phục file và so sánh giống hệt |
| Hiệu năng (PERF=1) | 19/19 PASS, ngân sách 3 s/endpoint |
| Giao diện (Playwright), responsive từng màn | **NOT TESTED** trong Đợt 1 (sẽ làm ở Đợt 2) |

### Số đo hiệu năng (1000 doanh nghiệp · 12 kỳ · 36.000 việc · 25 nhân viên, Postgres cục bộ trong sandbox, lần gọi thứ 2)

| Endpoint | ms | KB |
|---|---|---|
| dashboard/summary · smart-home · command-center | 38 · 39 · 47 | – · – · 37 |
| dashboard/risk (cũ) | 37 | 298 |
| dashboard/risk?minLevel=MEDIUM&limit=50 (mới) | 31 | **16** |
| tasks (1 trang) / tasks có lọc | 17 / 11 | – |
| companies (1 trang) / tìm theo MST | 15 / 9 | – |
| global search | 7 | – |
| workload · báo cáo nhân viên | 21 · 40 | – |
| reports/companies | 54 | 233 |
| calendar 30 ngày | 330–700 | ≈3000 |

**Giới hạn trung thực:** chỉ đo tới 1000 doanh nghiệp/36.000 việc trên máy thử, **không** khẳng định chạy tốt ở quy mô triệu bản ghi.

## 5. Còn tồn / cần cấu hình
- Các mục B chưa sửa và C ở bảng §2 (xếp vào đợt tương ứng).
- Chưa rà từng nút/form giao diện bằng trình duyệt (Đợt 2).
- Bài hiệu năng/quét tenant cần Postgres + Redis (CI đã có).

## 6. Thứ tự đề xuất tiếp
Đợt 2 Design System & UI → 3 DB/dữ liệu (Phòng ban, Nghĩa vụ thuế – migration có sao lưu) → 4 Doanh nghiệp → 5 Nhân sự & phân quyền → 6 Công việc & bộ lọc AND/OR → 7 Kỳ thuế & nghĩa vụ → 8 Tài liệu → 9 Workflow → 10 Hạn & Automation → 11 Báo cáo → 12 AI → 13 Bảo mật & hiệu năng → 14 QA.
