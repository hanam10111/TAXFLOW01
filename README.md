# TaxFlow — Hệ thống quản lý công việc Kế toán – Thuế đa doanh nghiệp

Chuỗi nghiệp vụ: **Doanh nghiệp → Kỳ kê khai → Nhóm công việc → Đầu việc → Nhân viên → Deadline → Tài liệu → Kiểm tra → Phê duyệt → Hoàn thành**.
Monorepo pnpm: `apps/api` (NestJS + Prisma + PostgreSQL + Redis/BullMQ), `apps/web` (Next.js 15 / React 19 / Tailwind), `packages/shared` (enum, nhãn, quyền).

**Người không biết lập trình: đọc [`HUONG-DAN-CAI-DAT.md`](HUONG-DAN-CAI-DAT.md)** (cài bằng cách bấm đúp `cai-dat-windows.bat` / `cai-dat-mac.command`).

**Cho cả team dùng qua Internet (tên miền + HTTPS): đọc [`HUONG-DAN-DAT-LEN-MAY-CHU.md`](HUONG-DAN-DAT-LEN-MAY-CHU.md).**

**Người dùng cuối (văn phòng kế toán): đọc [`HUONG-DAN-SU-DUNG.md`](HUONG-DAN-SU-DUNG.md).** Bán dịch vụ cho nhiều văn phòng: đọc [`docs/09-LAUNCH.md`](docs/09-LAUNCH.md).

**Dùng tab "Công cụ" (tờ khai hải quan, hóa đơn nước ngoài, tỷ giá, bảng kê GTGT, TaxAI): đọc [`HUONG-DAN-CONG-CU.md`](HUONG-DAN-CONG-CU.md).**

**Không có máy chủ, muốn dùng máy tính cá nhân làm máy chủ: đọc [`HUONG-DAN-DUNG-MAY-TINH-CA-NHAN.md`](HUONG-DAN-DUNG-MAY-TINH-CA-NHAN.md).**

Tài liệu thiết kế: [`docs/01-ARCHITECTURE.md`](docs/01-ARCHITECTURE.md) · [`02-DATABASE.md`](docs/02-DATABASE.md) · [`03-API-AND-PERMISSIONS.md`](docs/03-API-AND-PERMISSIONS.md) · [`04-WORKFLOW-SITEMAP-ROADMAP.md`](docs/04-WORKFLOW-SITEMAP-ROADMAP.md)

## Chạy bằng Docker Compose (production)

> Cách nhanh: `bash scripts/chay.sh` (Mac/Linux) hoặc `cai-dat-windows.bat` (Windows) tự sinh `.env`, dựng hệ thống và tạo tài khoản quản trị.

```bash
cp .env.example .env          # điền POSTGRES_PASSWORD, JWT_SECRET (openssl rand -hex 32), APP_URL, ORG_NAME, ADMIN_EMAIL, ADMIN_PASSWORD
docker compose up -d --build  # postgres, redis, migrate, api, worker, web, tools, taxai
docker compose run --rm bootstrap   # tạo tổ chức + SUPER_ADMIN đầu tiên (KHÔNG có dữ liệu mẫu)
```

Web: `http://localhost:3000` · API: `http://localhost:4000/api` (Swagger `/api/docs` cần `SWAGGER=1` khi chạy bằng Docker).
Web proxy `/api/*` sang API cùng origin; địa chỉ API được đóng vào bản build qua build-arg `API_URL` (biến `WEB_API_URL` trong compose, mặc định `http://api:4000`). `APP_URL` phải đúng origin mà trình duyệt dùng (dùng cho kiểm tra Origin/CORS và link trong email).
File lưu ở volume `files`; dùng S3/MinIO: `STORAGE_DRIVER=s3` + `S3_*` (profile `minio`). Email: cấu hình `SMTP_*`, nếu không email được đánh dấu `SKIPPED` (không giả vờ đã gửi).

> Lưu ý: cả hai Dockerfile đã được build thử từ bản xuất sạch của git (biến thể bỏ `apt` vì môi trường thử chặn kho Debian) và image web đã chạy thử; chưa chạy trọn bộ `docker compose up` thật. Quy trình khởi tạo (migrate → bootstrap → đăng nhập → tải lại trang ở chế độ production qua http) đã được kiểm thử bằng tiến trình thường. Script cài đặt Windows (`.ps1`/`.bat`) chưa chạy thử trên Windows thật.

## Chạy phát triển

```bash
pnpm install
cp apps/api/.env.example apps/api/.env       # DATABASE_URL, REDIS_URL, JWT_SECRET...
pnpm build:shared
pnpm --filter @taxflow/api prisma:deploy     # dùng migrate deploy, KHÔNG dùng migrate dev
pnpm --filter @taxflow/api seed:dev          # dữ liệu mẫu CHỈ cho dev (bị chặn khi NODE_ENV=production)
pnpm dev:api    # :4000
pnpm dev:web    # :3000 (API_URL mặc định http://localhost:4000)
```

Tài khoản dev-seed: `admin@demo.local` / `Demo@12345678`; `user1..user6@demo.local` (phải đổi mật khẩu lần đầu).

## Kiểm thử

```bash
pnpm test                                    # jest + supertest trên PostgreSQL thật (taxflow_test), gồm test cách ly tenant, phân quyền, workflow, tài liệu, import, backup...
pnpm --filter @taxflow/web exec tsc --noEmit
pnpm --filter @taxflow/web build
```

## Giới hạn đã biết (trung thực)

* **Tab Công cụ** (`apps/tools`, bản chuyển từ DOUBLE N TOOL v1.4.0): service Python (worker hàng đợi theo thư mục chung + TaxAI Flask nhúng tại `/taxai`). Đã kiểm thử bằng tiến trình thường trên Linux với dữ liệu mẫu tự sinh (tờ khai, tỷ giá, hóa đơn nước ngoài, TaxAI); **chưa** kiểm thử chế độ `vat`/`basic`/`tax` và OCR PDF scan với hóa đơn thật, chưa gọi Gemini thật, image Docker `tools` chưa được build ở môi trường phát triển (CI có bước build). OCR trên máy chủ là RapidOCR, không phải OCR Windows như bản gốc. Kết quả chỉ để tham khảo. Kho văn bản TaxAI dùng chung mọi tổ chức.

* **Cổng khách hàng** (`/portal`): đã có. Chưa có: ứng dụng di động riêng, thanh toán trực tuyến, ký số, một email dùng cho nhiều doanh nghiệp khách trong cùng đơn vị.
* **Trợ lý AI** và **phân loại tài liệu** là luật/từ khóa + điểm tin cậy; **không** gọi LLM. Độ tin cậy thấp → `CẦN XÁC NHẬN`.
* **Import Excel**: công ty, công việc, deadline (upload → map cột → kiểm tra → xem trước → xác nhận). Chưa import nhân viên/checklist; trùng MST bị bỏ qua (không có chế độ cập nhật).
* **Export**: Excel/CSV từ server; PDF qua nút "In / PDF" (stylesheet in của trình duyệt → "Lưu dưới dạng PDF") ở Báo cáo, Công việc, chi tiết công việc. Chưa có PDF sinh phía server.
* **Quét virus** (ClamAV) chưa tích hợp; hiện kiểm tra loại/đuôi/kích thước file.
* **Cách ly tenant** ở tầng ứng dụng + test; DB chưa có composite FK `(organizationId, id)`. Audit log bất biến bằng trigger DB; nên thêm `REVOKE UPDATE, DELETE` cho role ứng dụng khi triển khai thật.
* Swagger (`/api/docs`) mặc định **tắt** ở bản chạy thật (`NODE_ENV=production`); đặt `SWAGGER=1` trong `.env` nếu cần.
* Các test giao diện (Playwright) đã chạy thủ công (đăng nhập, luồng nhân viên → kiểm tra → hoàn thành, upload, import, backup, template, automation, lịch, 390px/dark mode); chưa nằm trong repo/CI.
