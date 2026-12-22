# 08 – Triển khai production, giám sát, cập nhật & dung lượng

> Phạm vi: V5 Phase 10–11. Mọi thứ dưới đây đã kiểm thử trong môi trường không có Docker thật (script thử bằng lệnh `docker`/`curl` giả). **Chưa có lần chạy nào trên máy chủ thật** – xem mục "Giới hạn".

## 1. Môi trường

| Môi trường | Cách chạy | Ghi chú |
|---|---|---|
| Dev | `pnpm dev` (API 4000, web 3000) hoặc `bash scripts/chay.sh` | Dữ liệu thử |
| Staging | Máy chủ/thư mục riêng, `COMPOSE_PROJECT_NAME=taxflow-staging`, `API_PORT`, `WEB_PORT` khác, tên miền phụ (vd. `thu.congty.vn`) | Dùng bản sao dữ liệu đã ẩn danh, **không** dùng dữ liệu thật |
| Production | `sudo bash scripts/may-chu.sh` (Caddy + HTTPS tự động) | `.env` quyền 600 |

## 2. Trước khi chạy: kiểm tra cấu hình

```bash
bash scripts/kiem-tra-truoc-khi-chay.sh        # đọc .env; thoát mã 1 nếu có LỖI
```
Kiểm tra: quyền file `.env`, mật khẩu CSDL & `JWT_SECRET` mạnh, tắt `SELF_REGISTRATION` nếu không muốn đăng ký mở, `METRICS_TOKEN` ≥16 ký tự, `APP_URL` dùng https và khớp `DOMAIN`, cổng web, `TRUST_PROXY`, SMTP, S3, lịch sao lưu (cron), `BACKUP_DIR`, dung lượng đĩa, `ERROR_WEBHOOK_URL`. Chỉ là công cụ cảnh báo, không thay cho việc tự rà soát.

Kiểm tra sau khi chạy (cần đăng nhập quản trị nền tảng): `GET /api/platform-admin/launch-readiness` – xem `docs/09-LAUNCH.md`.

## 3. Tên miền & SSL
Trỏ bản ghi A về IP máy chủ, đặt `DOMAIN` trong `.env`, chạy `scripts/may-chu.sh` (profile Caddy tự xin chứng chỉ Let's Encrypt). Cổng API chỉ mở `127.0.0.1`; web mở theo `WEB_BIND` (đặt `127.0.0.1` khi đã có Caddy/nginx phía trước). Caddy chặn `/api/metrics` từ Internet (trả 404).

## 4. Giám sát
- `GET /api/health` – còn sống + CSDL (dùng cho Docker/uptime).
- `GET /api/health/ready` – CSDL + Redis; **503** nếu một trong hai hỏng.
- `GET /api/metrics` – định dạng Prometheus; yêu cầu `Authorization: Bearer <METRICS_TOKEN>`; không có token/ngắn hơn 16 ký tự → 404. Chỉ gọi từ mạng nội bộ.
  ```yaml
  scrape_configs:
    - job_name: taxflow
      metrics_path: /api/metrics
      authorization: { credentials: "<METRICS_TOKEN>" }
      static_configs: [{ targets: ["127.0.0.1:4000"] }]
  ```
  Chỉ số: `taxflow_db_up`, `redis_up`, lỗi job 24h, email chờ/lỗi, số tổ chức đang hoạt động, bộ nhớ/uptime, số request & lỗi 5xx theo **mẫu route** (không có tham số/ID). Bộ đếm nằm trong bộ nhớ từng tiến trình (mất khi khởi động lại).
- Theo dõi bên ngoài: đặt UptimeRobot/Better Stack… vào `/api/health/ready` (báo email/Zalo khi lỗi).
- Cảnh báo lỗi: đặt `ERROR_WEBHOOK_URL` (Slack/Teams/Discord…) → mỗi lỗi 5xx gửi tối đa 1 lần/phút cho cùng một lỗi; **không** gửi query string/body, stack cắt 6 dòng. Mặc định tắt. Đây không phải Sentry.

## 5. Sao lưu & khôi phục
- Đêm: `scripts/sao-luu-may-chu.sh` (cron do `may-chu.sh` đặt; đã sửa lỗi thoát im lặng ở Phase 9).
- Diễn tập: `bash scripts/kiem-tra-khoi-phuc-db.sh` (khôi phục vào DB tạm, so số dòng, xoá DB tạm) – nên chạy hàng tháng.
- Sao lưu cùng máy chủ chưa đủ: bật snapshot của nhà cung cấp VPS hoặc `S3_*` / tải thư mục `backups` về máy khác.

## 6. Cập nhật & hoàn tác
```bash
bash scripts/cap-nhat.sh ~/TaxFlow-moi.zip     # sao lưu CSDL + mã nguồn → giải nén đè (giữ .env) → chạy lại → kiểm tra sức khoẻ → tự hoàn tác nếu lỗi
bash scripts/hoan-tac.sh                       # liệt kê các bản trước
bash scripts/hoan-tac.sh <mốc-thời-gian>       # khôi phục mã nguồn
bash scripts/hoan-tac.sh <mốc-thời-gian> --db  # cả CSDL (gõ "DONG Y"; lưu thêm bản trước khi hoàn tác)
```
Migration CSDL chỉ **thêm** (không xoá dữ liệu); hoàn tác mã nguồn không tự lùi migration → nếu cần lùi hẳn, dùng `--db`.

## 7. CI/CD (GitHub Actions)
- `ci.yml`: build + test + job `security` (quét bí mật, `pnpm audit --prod --audit-level=critical`).
- `release.yml`: đẩy tag `vX.Y.Z` → chạy test, dựng & đẩy ảnh Docker lên ghcr.io, tạo zip + sha256, tạo GitHub Release.
- `deploy.yml`: chạy tay (`workflow_dispatch`) → SSH vào máy chủ chạy `scripts/cap-nhat.sh`. Cần secret: `DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`, `DEPLOY_DIR`.

## 8. Biến môi trường vận hành (đã được truyền vào container)
`SMTP_SECURE`, `BILLING_GRACE_DAYS` (7), `JOB_RUN_KEEP_DAYS` (30), `SCAN_CONCURRENCY` (6), `JWT_ACCESS_TTL` (900 s), `REFRESH_TTL_DAYS` (14), `METRICS_TOKEN`, `ERROR_WEBHOOK_URL`, `API_PORT`, `WEB_PORT`, `WEB_BIND`. *(Trước Phase 11 các biến này có trong tài liệu nhưng không tới được container – đã sửa.)*

## 9. Dung lượng (đo trên máy thử, không phải máy chủ thật)
Với 1.000–2.000 doanh nghiệp, ~72.000 công việc: hầu hết endpoint 15–900 ms; quét hạn (`/deadlines/scan`) lần đầu trong ngày với ~36.000 nhắc/quá hạn: **275 s → ~55 s** sau tối ưu (lần quét thứ 2 cùng ngày ~1 s); thao tác hàng loạt ~3.000 việc: ~5,6 s; xuất CSV việc quá hạn ~1,7 s. 79 route GET danh sách/tổng quan đều <3 s, <3 MB, không 5xx. Gợi ý: 2 vCPU/4 GB RAM cho vài nghìn doanh nghiệp; quét hạn chạy ngoài giờ.

## 10. Giới hạn (nói thẳng)
- Chưa thử trên Docker/máy chủ thật: `cap-nhat.sh`, `hoan-tac.sh`, compose, workflow release/deploy (chỉ thử bằng lệnh giả/đọc cú pháp).
- Chưa có RLS ở Postgres (cách ly dữ liệu dựa vào tầng ứng dụng, đã có test chéo tổ chức).
- Bộ đếm metrics theo từng tiến trình; chạy nhiều bản API cần Prometheus cộng gộp.
- Không có Sentry/APM; chỉ webhook lỗi tuỳ chọn.
- Thao tác hàng loạt rất lớn (hàng nghìn bản ghi) vẫn mất vài giây.
