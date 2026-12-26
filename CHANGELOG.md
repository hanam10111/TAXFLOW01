# CHANGELOG – TaxFlow & TaxAI V2

> Các báo cáo từng đợt (`*-BAO-CAO-*.md`, `TAXFLOW-V5-PHASE-0-AUDIT.md`) đã được gỡ khỏi cây thư mục cho gọn; xem lại trong lịch sử git (commit `b6d14cd`). Báo cáo nêu ở các mục dưới đây nằm trong commit đó.

## Đợt 11 – Cổng khách hàng

Doanh nghiệp được phục vụ có trang riêng `/portal` thay cho việc gửi chứng từ qua Zalo/email.

- **Khách:** kích hoạt bằng liên kết mời, đăng nhập, quên/đổi mật khẩu; tổng quan (việc đang chờ, hạn 30 ngày); gửi yêu cầu và trao đổi; gửi chứng từ (kéo thả, tối đa 20 file mỗi lượt); tải hồ sơ được chia sẻ; xem tiến độ. Dùng được trên điện thoại.
- **Nhân viên:** tab *Cổng khách hàng* trong hồ sơ doanh nghiệp (mời, gửi lại, khóa, gỡ); ngăn chi tiết yêu cầu có trao đổi và tài liệu kèm; nút *Chia sẻ cho khách hàng* trên tài liệu đã xác nhận; nhãn *Khách gửi* / *Đã chia sẻ*; thông báo khi khách gửi mới.
- **Cách ly:** phiên khách tách hẳn phiên nhân viên (khóa ký, cookie riêng); tài khoản khách không đăng nhập được trang nhân viên và không xuất hiện trong danh sách nhân viên, vai trò, phân công. Có test cách ly giữa hai doanh nghiệp.
- **Sửa lỗi cũ:** tên file tiếng Việt khi tải lên (tài liệu, import) bị lưu sai chữ (“Ghi chÃº…”). Sửa cho file tải từ nay; **tên đã lưu sai trước đó không tự sửa** (đổi tên trong chi tiết tài liệu).
- Sửa độ tương phản nhãn *CẦN XÁC NHẬN* ở hồ sơ doanh nghiệp và chi tiết công việc.
- **CSDL:** migration `20261229090000_v7_customer_portal`, chỉ thêm cột/bảng, không sửa dữ liệu cũ. Sao lưu trước khi cập nhật máy chủ.
- **Cần lưu ý:** gửi email mời/đặt lại mật khẩu cần cấu hình SMTP (chưa có thì chép liên kết mời; khách quên mật khẩu thì gỡ tài khoản rồi mời lại). Khách đọc được tên công việc của doanh nghiệp mình. Một email gắn một doanh nghiệp khách trong một đơn vị. Chưa có ứng dụng riêng, chưa thử trên máy chủ thật.

## Tối ưu (đợt 10) – thao tác hàng loạt, tải trang, thư viện

Đo trong môi trường thử với dữ liệu mô phỏng 1.000 doanh nghiệp (`apps/api/test/perf.spec.ts`); máy chủ thật có thể nhanh/chậm khác.

| Việc | Trước | Sau |
|---|---|---|
| Thao tác hàng loạt ~1.400 công việc | 24,6 giây | 3,9 giây |
| Tạo 500 việc từ nghĩa vụ thuế | 9,3 giây | 4,0 giây |
| Xóa hàng loạt ~1.000 tài liệu | 5,4 giây | 1,9 giây |
| Duyệt hàng loạt 100 việc | 2,7 giây | 0,55 giây |
| Mã tải lần đầu trang Tổng quan / Báo cáo | 258 / 271 kB | 143 / 156 kB |

- Hàng loạt (công việc, phê duyệt, tài liệu, tạo việc): chạy song song giữa **các doanh nghiệp khác nhau** (tối đa 4, luôn chừa kết nối CSDL; cùng một doanh nghiệp vẫn tuần tự), bỏ bước đọc lại chi tiết không ai dùng. `BULK_CONCURRENCY=1` để chạy tuần tự như cũ. Chọn việc của một doanh nghiệp duy nhất thì lợi ít hơn bảng trên.
- Biểu đồ chỉ tải khi cần vẽ.
- `pnpm audit --prod`: từ 4 lỗ hổng (2 cao, 2 vừa) còn 0. Gỡ 7 gói không dùng; ghim `effect`, `deepmerge-ts` bản đã vá.
- **Đổi hành vi:** tài liệu API `/api/docs` mặc định tắt ở bản chạy thật (đặt `SWAGGER=1` để bật).
- Nhật ký Docker của mỗi dịch vụ giới hạn 3 × 10 MB để không đầy ổ đĩa.
- Chưa tăng tốc: quét deadline thủ công cỡ lớn (~20 giây, đã chạy nền khi có Redis). Chưa thử trên Docker/máy chủ thật (CI chỉ dựng image).

## Nâng cấp sau V5 – Quản trị trên web, xóa tổ chức, đồng ý điều khoản

**Mới (có test):**
- **Trang quản trị nền tảng `/platform`** (trước đây chỉ có API): đăng nhập + xác thực 2 bước, tổng quan và *Sẵn sàng bán*, tổ chức (tạo, tạm ngưng, gán gói, lập hóa đơn, ghi nhận đã thu, hủy), gói dịch vụ, phiếu hỗ trợ, tác vụ tự động, nhật ký quản trị.
- **Xóa vĩnh viễn tổ chức**: chỉ khi đã tạm ngưng ≥ `PURGE_MIN_SUSPENDED_DAYS` (7) ngày, không còn hóa đơn chờ, gõ đúng tên, ghi lý do, nhập lại mật khẩu (và mã 2 bước). Xóa trong một giao dịch, rồi xóa tệp; hóa đơn được chép vào nhật ký quản trị. Dữ liệu cá nhân trong TaxAI (hội thoại, tính thử, hồ sơ mẫu biểu, học tập) do worker của dịch vụ Công cụ xóa sau đó ít phút. Migration `20261228090000_v6_org_purge`: nhật ký vẫn chỉ-ghi-thêm, ngoại lệ duy nhất là việc xóa này.
- **Đồng ý lại điều khoản**: tổ chức có thuê bao mà chưa đồng ý phiên bản hiện hành thấy lời mời (người quản lý gói). `LEGAL_VERSION` đổi thành `2026-12-26` vì chính sách bảo mật được sửa câu về nhật ký.
- Lệnh tạo quản trị nhận `PLATFORM_ADMIN_RESET_2FA=1` (mất điện thoại xác thực).
- Sửa độ tương phản chữ của thông báo nổi (trợ năng).
- Kiểm thử: `platform-v6.spec.ts`, `apps/tools/tests/test_purge_org.py`, `apps/web/e2e/v6-platform.js`.

**Lưu ý:** dữ liệu đã xóa vĩnh viễn còn trong bản sao lưu máy chủ cũ cho tới hết vòng lưu; chưa thử trên Docker/máy chủ thật.

## V5 – Phase 12 (Sẵn sàng bán thương mại)

**Mới (DONE, có test):**
- **Điều khoản công khai** `/terms`, `/privacy`, `/sla` (API `GET /api/legal[/:key]` không cần đăng nhập). Thông tin đơn vị lấy từ `.env` (`LEGAL_*`, `SUPPORT_*`, `SLA_UPTIME_TARGET`); chỗ chưa khai báo hiện rõ "[CHƯA KHAI BÁO …]" chứ không bịa; trang có cảnh báo **"bản mẫu chưa được luật sư rà soát"** cho đến khi đặt `LEGAL_REVIEWED=1`.
- **Đăng ký bắt buộc đồng ý điều khoản** (`acceptTerms`, ô tick ở trang đăng ký, nút khóa tới khi tick); lưu `termsVersion` + `termsAcceptedAt` (migration `20261227090000_v5_phase12_terms`, chỉ thêm cột) và ghi nhật ký. *API đăng ký cũ không gửi `acceptTerms` sẽ bị từ chối 400.*
- **Thông tin chuyển khoản** hiển thị ở *Gói dịch vụ → Cách thanh toán* (`BILLING_BANK_*`); không khai báo thì hướng dẫn liên hệ hỗ trợ. Cổng thanh toán vẫn **BLOCKED** (trả `GATEWAY_NOT_INTEGRATED`).
- **Kiểm tra sẵn sàng ra mắt**: `GET /api/platform-admin/launch-readiness` (chỉ quản trị nền tảng) – ~25 mục OK/WARN/FAIL tự kiểm tra (cấu hình, SMTP, pháp lý, gói giá, tài khoản chuyển khoản, 2FA quản trị, tài khoản demo, email/tác vụ lỗi…) + 6 mục MANUAL cần người xác nhận; `scripts/kiem-tra-truoc-khi-chay.sh` thêm mục "Bán dịch vụ".
- Tài liệu: `HUONG-DAN-SU-DUNG.md` (cho văn phòng kế toán), `docs/09-LAUNCH.md` (trạng thái từng hạng mục, danh sách go-live, quy trình thương mại/hỗ trợ, rủi ro R1–R10).
- Kiểm thử: `launch-v5.spec.ts` (6 test: văn bản pháp lý, hành trình khách hàng đăng ký → xác thực → dùng thử → yêu cầu gói → hóa đơn → chuyển khoản → ACTIVE → hết hạn (vẫn xem/xuất) → tạm ngừng, kiểm tra sẵn sàng đúng/sai); trình duyệt thật `e2e/v5-phase12.js` 17/17 sáng/tối/mobile, axe sạch.

**Chưa làm / rủi ro (ghi rõ):** văn bản pháp lý chỉ là **bản mẫu**, cần luật sư; **không có hóa đơn điện tử hợp lệ** (phiếu thu nội bộ ≠ hóa đơn thuế); cổng thanh toán BLOCKED (thu thủ công); **chưa có xóa vĩnh viễn tổ chức theo yêu cầu**; chưa bắt khách cũ đồng ý lại khi điều khoản đổi; tổ chức do quản trị nền tảng tạo không có ghi nhận đồng ý; chưa thử trên máy chủ/Docker thật; chưa pentest độc lập; cổng khách hàng NOT STARTED.

## V5 – Phase 10–11 (Hiệu năng & quy mô; Triển khai production)

**Hiệu năng (DONE, có đo):**
- Quét hạn `/deadlines/scan` ở quy mô 2.000 DN/72.000 việc: **275 s → ~55 s** (chạy song song có giới hạn `SCAN_CONCURRENCY`, dùng sẵn dữ liệu việc thay vì tải lại, đệm 15 s danh sách quản lý/trưởng phòng). Lần quét thứ 2 cùng ngày ~1 s (không gửi trùng).
- **12 khoá ngoại thiếu chỉ mục** được thêm (migration `20261226090000_v5_phase10_fk_indexes`, chỉ `CREATE INDEX IF NOT EXISTS`, không đụng dữ liệu).
- Kiểm thử mới (chỉ chạy với `PERF=1`): gọi **79 route GET** với dữ liệu lớn → mỗi route <3 s, <3 MB, không 5xx; `pageSize=100000` bị từ chối (400) hoặc cắt về ≤500 dòng.

**Triển khai production (DONE ở mức mã nguồn/kiểm thử; chưa thử trên máy chủ thật):**
- `GET /api/health`, `/api/health/ready` (CSDL + Redis, 503 khi hỏng), `GET /api/metrics` (Prometheus, cần `METRICS_TOKEN`), webhook báo lỗi 5xx tuỳ chọn (`ERROR_WEBHOOK_URL`, không gửi query/body). 5 test mới `deploy-v5.spec.ts`.
- **Lỗi cấu hình thật đã sửa:** nhiều biến môi trường được tài liệu hoá (`BILLING_GRACE_DAYS`, `JOB_RUN_KEEP_DAYS`, `JWT_ACCESS_TTL`, `REFRESH_TTL_DAYS`, `SMTP_SECURE`…) **không bao giờ tới container** trong `docker-compose.yml`; nay đã truyền vào. Cổng API chỉ mở `127.0.0.1`; Caddy chặn `/api/metrics`.
- `scripts/kiem-tra-truoc-khi-chay.sh` (rà cấu hình trước khi chạy), `scripts/chay.sh`/`cap-nhat.sh`/`hoan-tac.sh` đọc `API_PORT` từ `.env`.
- Workflow: `ci.yml` thêm job `security`; mới `release.yml` (tag → test, ảnh ghcr.io, zip + sha256, Release) và `deploy.yml` (chạy tay qua SSH → `cap-nhat.sh`).
- Tài liệu `docs/08-DEPLOYMENT.md` (môi trường, SSL, giám sát, sao lưu, cập nhật/hoàn tác, CI/CD, dung lượng); hướng dẫn máy chủ cập nhật dùng `cap-nhat.sh`.

**Chưa làm / rủi ro (ghi rõ):** chưa chạy thật trên Docker/máy chủ (script, compose, workflow release/deploy); Postgres RLS; metrics theo từng tiến trình; không Sentry/APM; thao tác hàng loạt hàng nghìn bản ghi vẫn vài giây; 5 cảnh báo `pnpm audit` còn lại chỉ ở công cụ xây dựng.

## V5 – Phase 9 (Bảo mật & tuân thủ)

**Tìm bằng kiểm thử tấn công thật, rồi sửa (DONE, có test):**
- 229 trường hợp **lỗi 500** khi tham số truy vấn sai định dạng (UUID/ngày/trạng thái không hợp lệ, ký tự NUL) ở việc, tài liệu, doanh nghiệp, nhân viên, hỗ trợ, AI… → nay trả **400** gọn gàng; body quá lớn trả **413** thay vì 500.
- Mật khẩu phổ biến (`password1234`, `qwerty…`) bị từ chối.
- **Lỗi nghiêm trọng của script sao lưu đêm** `sao-luu-may-chu.sh`: khi `.env` không có `BACKUP_DIR` (mặc định!) script **thoát im lặng, không tạo bản sao lưu nào** (do `set -e` + `grep` không khớp). Đã sửa và thử lại.
- Nâng cấp phụ thuộc có lỗ hổng bằng `pnpm.overrides` (postcss, uuid 11.x, unzipper): `pnpm audit --prod` từ 11 xuống 5 cảnh báo, còn lại chỉ là công cụ dòng lệnh/xây dựng (xem `docs/06-SECURITY.md`).

**Kiểm thử bảo mật mới `security-v5.spec.ts` (18 test, đối chiếu OWASP ASVS):** không route nào mở công khai ngoài danh sách; tiêu đề bảo mật/CORS/CSRF/cookie; JWT giả (sai chữ ký, `alg=none`, hết hạn, phiên lạ); vô hiệu token khi đăng xuất/đổi mật khẩu/khóa; khóa tài khoản & thông báo không lộ tài khoản có tồn tại; quay vòng refresh token; chống leo thang đặc quyền; mass assignment; **14.329 tổ hợp chèn SQL/ký tự đặc biệt vào mọi route GET (0 lỗi 5xx)**; XSS lưu trữ; không lộ stack/băm/token; tệp tải về `attachment`+`nosniff`.

**Mới:** `scripts/kiem-tra-khoi-phuc-db.sh` – diễn tập khôi phục CSDL vào DB tạm và so số dòng từng bảng (đã chạy thật: ĐẠT, 69 bảng/9.108 dòng); `docs/06-SECURITY.md` (ASVS, riêng tư, sao lưu, rủi ro còn lại), `docs/07-INCIDENT-RESPONSE.md` (ứng phó sự cố).

**Chưa làm (ghi rõ):** Postgres RLS; kiểm thử xâm nhập độc lập/DAST; CAPTCHA; quét mã độc ClamAV; cảnh báo đăng nhập bất thường; thời hạn lưu trữ tự động; TaxAI đa tổ chức.

## V5 – Phase 8 (Báo cáo định kỳ, nhật ký công việc nền, phân tích nền tảng)

**Đã có sẵn từ V4 (không đổi):** Dashboard, Báo cáo (6 tab, xuất Excel/CSV), Automation, Scheduler (quét hạn, nhắc việc, sinh việc từ mẫu, bản tin hằng ngày).

**Mới (DONE, có kiểm thử):**
- **Báo cáo gửi định kỳ**: mỗi người có quyền `report:view_all` tạo tối đa 5 lịch (hằng tuần/hằng tháng ngày 1–28, chọn giờ theo múi giờ của tổ chức). Nội dung = tổng quan quản lý toàn tổ chức (việc mở, quá hạn, đến hạn 7 ngày, hoàn thành 7 ngày, top 5 doanh nghiệp/nhân viên quá hạn), gửi thành **thông báo trong ứng dụng + email** (qua hộp thư đi, theo cấu hình email của tổ chức và tùy chọn từng người). Mỗi lịch tối đa 1 lần/ngày, chạy song song vẫn chỉ gửi một lần; người nhận mất quyền thì lịch được ghi "Bỏ qua" kèm lý do. Nút **Gửi thử ngay** (không tính vào lịch). Giao diện: **Báo cáo → tab "Gửi định kỳ"**.
- **Tác vụ nền của tổ chức** (`GET /api/system/background-jobs`, quyền `settings:manage`): đếm 7 ngày gần nhất và lỗi mới nhất của AI/OCR, nhập Excel, sao lưu, công cụ nghiệp vụ, quy tắc tự động, báo cáo định kỳ. Giao diện: menu **Hệ thống → Tác vụ nền**.
- **Nhật ký công việc nền (cấp nền tảng)**: bảng `job_runs` ghi mỗi lần chạy của các job định kỳ (thành công/lỗi, thời lượng, lỗi); riêng `email-flush` chỉ ghi khi lỗi; tự dọn sau `JOB_RUN_KEEP_DAYS` (mặc định 30 ngày). API quản trị nền tảng: `GET platform-admin/jobs`, `POST platform-admin/jobs/:name/run` (chỉ các job trong danh sách cho phép, có ghi nhật ký).
- **Phân tích nền tảng** `GET platform-admin/analytics`: số tổ chức, thuê bao theo trạng thái/gói, MRR ước tính, thử nghiệm sắp hết, hóa đơn mở/quá hạn, doanh thu theo tháng, phiếu hỗ trợ, mức sử dụng, job lỗi 24h (chỉ số tổng hợp, không lộ nội dung khách).
- Migration `20261225090000_v5_phase8_reporting_jobs` (bảng `report_schedules`, `job_runs`, ràng buộc CHECK).

**Kiểm thử:** `phase8-v5.spec.ts` 7/7; `tenant-sweep` có thêm lịch báo cáo; e2e trình duyệt thật `v5-phase8.js` 16/16 ở giao diện sáng/tối/di động (axe sạch); `truy-cap.js` sạch sáng+tối.

**Giới hạn đã biết:** chỉ một loại báo cáo định kỳ (tổng quan quản lý, không đính kèm Excel); email cần SMTP, chưa có thì chỉ có thông báo trong ứng dụng; `job_runs` không có trạng thái "đang chạy"; MRR là số ước tính; phân tích nền tảng chỉ có API (chưa có giao diện quản trị nền tảng); chưa có cảnh báo tự động khi job lỗi.

## V5 – Phase 6–7 (Thuê bao SaaS & hỗ trợ khách hàng)
- **CSDL (migration `20261224090000_v5_phase67_billing_support`, chỉ thêm bảng/dòng):** `plans` (4 gói mẫu: dùng thử, khởi đầu, chuyên nghiệp, doanh nghiệp – giá là số minh họa), `subscriptions`, `billing_invoices`, `support_tickets`, `ticket_comments`, `kb_articles`; quyền mới `billing:view|manage`, `support:manage`, `kb:manage` (cấp cho Super Admin/Admin của tổ chức hiện có).
- **Thuê bao:** trạng thái dùng thử / hoạt động / quá hạn (ân hạn 7 ngày) / hủy / hết hạn; **tổ chức không có thuê bao = không giới hạn** nên cài đặt hiện có và dữ liệu cũ không đổi hành vi. Tổ chức tự đăng ký bắt đầu bằng gói dùng thử 14 ngày.
- **Hạn mức & đo mức sử dụng (số liệu đếm trực tiếp):** người dùng, doanh nghiệp, dung lượng tài liệu, lượt AI/OCR trong tháng. Vượt hạn mức hoặc hết hạn → **402** khi thêm nhân viên/mời, thêm/nhân bản doanh nghiệp, tải tài liệu, tạo lượt AI/OCR; vẫn xem và xuất dữ liệu được.
- **Thanh toán:** quản trị nền tảng lập hóa đơn (`HD-00001`) và **ghi nhận thủ công** chuyển khoản/tiền mặt → thuê bao kích hoạt/gia hạn đúng kỳ; ghi nhận đồng thời chỉ một yêu cầu thành công; có nhật ký nền tảng. **Cổng thanh toán trực tuyến (VNPay/MoMo/Stripe): BLOCKED** – chưa kết nối, `billing/checkout` trả 409, không giả lập.
- **Quản trị tổ chức:** trang **Gói dịch vụ** (gói, mức sử dụng có thanh tiến độ, các gói, hóa đơn, gửi yêu cầu đổi gói → tạo phiếu, không gia hạn/tiếp tục) và **biểu ngữ** nhắc dùng thử/hết hạn trên mọi trang; công việc nền `billing-sweep` (06:15 hằng ngày) cập nhật trạng thái + thông báo còn 7/3/1 ngày.
- **Hỗ trợ:** trang **Hỗ trợ** – phiếu hỗ trợ (mã `TK-00001`, loại, ưu tiên, trạng thái, giao người xử lý, trao đổi, ghi chú nội bộ ẩn với người gửi, người gửi tự đóng/mở lại), **kho hướng dẫn** của tổ chức (bản nháp/xuất bản, tìm kiếm), **danh sách bắt đầu sử dụng** tính từ dữ liệu thật. Quản trị nền tảng xem/trả lời phiếu do người dùng gửi (vẫn **không** đọc dữ liệu nghiệp vụ).
- **Chưa làm (ghi rõ):** **Cổng khách hàng cho người dùng loại CLIENT (đăng nhập riêng, xem tiến độ, tải chứng từ lên) – NOT STARTED** (hệ thống hiện chỉ cho nhân viên đăng nhập; mở bề mặt xác thực mới cần thiết kế riêng); giao diện web cho quản trị nền tảng (hiện chỉ có API); cổng thanh toán trực tuyến; hóa đơn PDF/VAT cho tiền thuê bao; tự động gia hạn; kho kiến thức dùng chung toàn nền tảng; SLA/hẹn giờ phiếu.
- Test: `phase67-v5.spec.ts` (16: hàm thuần, hạn mức, hết hạn, upload, hóa đơn & thanh toán đồng thời, phân quyền, quét định kỳ, phiếu, nền tảng trả lời, kho hướng dẫn, cách ly tổ chức) + `tenant-sweep.spec.ts` nạp thêm phiếu/bài viết; `e2e/v5-phase67.js` (19 bước trình duyệt thật + axe, sáng/tối/mobile); `truy-cap.js` thêm 3 màn.

## V5 – Đăng nhập & phân quyền theo từng tài khoản (quyền riêng)
- **Mới:** ngoài vai trò, mỗi tài khoản có thể được **cấp thêm** hoặc **chặn** từng quyền (chặn luôn thắng). Quyền hiệu lực = quyền vai trò + cấp thêm − chặn; có hiệu lực trong vài giây, cho cả API lẫn giao diện (`/auth/me` trả quyền hiệu lực).
- **API:** `GET employees/:id/permissions` (cần `employee:view` + `role:manage`), `PUT employees/:id/permissions` (cần `employee:update` + `role:manage`; body `{grant[], deny[], note?}`, thay toàn bộ). Ghi nhật ký `user.permissions_set` (trước/sau).
- **Chống leo thang:** không tự sửa quyền riêng của mình; chỉ cấp thêm quyền mà chính mình đang có; phải "cao hơn" vai trò của tài khoản đích (cùng quy tắc quản lý nhân viên); Super Admin không đặt quyền riêng (luôn đủ quyền); quyền không tồn tại → 400; vừa cấp vừa chặn → 400; tổ chức khác → 404.
- **CSDL (migration `20261223090000_v5_user_permission_overrides`, chỉ thêm bảng):** `user_permission_overrides` (xóa theo tài khoản).
- **Giao diện:** tab **Quyền riêng** trong hồ sơ nhân viên (mỗi quyền chọn: theo vai trò / cấp thêm / chặn, có ghi chú, hiển thị "Có quyền / Không có" tức thì); chỉ hiện với người có `role:manage`.
- Test: `user-permissions.spec.ts` (6) + `e2e/v5-quyen-rieng.js` (13 bước trình duyệt thật + axe).
- **Chưa làm (ghi rõ):** quyền riêng chưa tính vào việc đánh giá "ai cao hơn ai" khi quản lý tài khoản đích (chỉ xét vai trò; vì mọi quyền cấp thêm đều nằm trong quyền của người cấp nên không tạo đường leo thang); chưa có thời hạn hết hiệu lực cho quyền riêng.

## V5 – Phase 4–5 (AI/OCR: lượt chạy có kiểm soát, đọc hóa đơn XML, lấy chữ từ PDF/ảnh, người xác nhận kết quả)
- **CSDL (migration `20261222090000_v5_phase45_ai_ocr`, chỉ thêm bảng, không đụng dữ liệu cũ):** `ai_jobs` (lượt chạy), `ai_results` (kết quả có cấu trúc + trạng thái xác nhận), `ocr_results` (văn bản trích xuất, độ tin cậy từng trang). Có khóa ngoại ghép theo tổ chức; có trong sao lưu/khôi phục.
- **API (`/api/ai/*`, `documents/:id/ai-jobs`, `documents/:id/ocr-text`):** mặc định **TẮT** cho mỗi tổ chức; admin bật tại trang AI/OCR. Có hạn mức lượt/tháng, giới hạn dung lượng tệp, giới hạn số tác vụ OCR chạy đồng thời, kiểm tra mã băm tệp trong kho trước khi xử lý, dùng lại kết quả của đúng tệp đó (trừ khi chạy lại có chủ ý), chạy lại / dừng / quá hạn chờ tự báo lỗi.
- **Nhà cung cấp nội bộ (đang chạy thật):** đọc hóa đơn điện tử XML theo cấu trúc TT78 (kiểm tra số học, MST, ngày, tổng); đọc TXT/CSV/Excel; lấy chữ từ PDF/ảnh qua dịch vụ công cụ Python (PDF có lớp chữ lấy thẳng; bản quét/ảnh dùng RapidOCR, không bịa chữ khi không đọc được). PDF/ảnh → trích trường hóa đơn bằng quy tắc: **chỉ là gợi ý (≤ 60%)**, mọi trường đánh dấu "cần đối chiếu".
- **Nhà cung cấp bên ngoài (OCR đám mây, mô hình ngôn ngữ):** **BLOCKED** – chỉ có chỗ cắm, trả 409, không giả lập kết nối.
- **Người xác nhận kết quả:** duyệt nguyên trạng / sửa rồi duyệt / từ chối (bắt buộc ghi lý do), cần quyền `ai:use` + `document:confirm`; chỉ xử lý một lần; dữ liệu máy đọc được luôn được giữ nguyên bên cạnh bản đã sửa; ghi nhật ký kiểm toán. Hệ thống **không tự ghi sổ** từ kết quả AI.
- **Giao diện:** trang **Trích xuất AI/OCR** (hạn mức, cấu hình, nhà cung cấp, danh sách lượt chạy có lọc, chi tiết, xem văn bản, duyệt/sửa/từ chối) và tab **AI/OCR** trong chi tiết tài liệu. Sửa tương phản huy hiệu thông báo ở chế độ tối (phát hiện khi kiểm tra).
- **Python:** chế độ `ocr` mới trong `tools_service` (ocr.py, jobs.py, run_job.py).
- **Chưa làm (ghi rõ):** nối TaxAI với công việc/kỳ/doanh nghiệp; chuyển dữ liệu khách của TaxAI (SQLite) sang có `organization_id`; kiểm tra chữ ký số XML và đối chiếu cơ quan thuế; kết nối dịch vụ AI/OCR bên ngoài; Postgres RLS; tính phí theo lượt.
- Test: `ai-v5.spec.ts` (8, gồm một ca chạy dịch vụ Python thật), `tests/test_ocr.py` (4, gồm nhận dạng ảnh thật), `e2e/v5-phase45.js` (14 bước trình duyệt thật + axe, sáng/tối/mobile). Báo cáo: `TAXFLOW-V5-PHASE-4-5-BAO-CAO.md`.

## V5 – Phase 3 (Chi nhánh, vai trò mẫu, bản sao hồ sơ trước khi xóa, căn cứ pháp lý của mốc hạn)
- **CSDL (migration `20261221090000_v5_phase3_branches_legal_source`, chỉ thêm cột/bảng, không đụng dữ liệu cũ):** bảng `company_branches`; `deadlines` thêm `legalBasis`, `legalSourceUrl`, `sourceVerifiedAt`, `sourceVerifiedById`.
- **Chi nhánh / đơn vị phụ thuộc** theo từng doanh nghiệp: mã tự sinh `CN001…`, loại (chi nhánh, VPĐD, địa điểm kinh doanh, kho, nhà máy…), MST đơn vị phụ thuộc 13 số (10 số đầu phải trùng MST doanh nghiệp, không trùng trong tổ chức), đóng/mở lại, xóa mềm, nhật ký; gộp doanh nghiệp trùng MST chuyển cả chi nhánh; có trong sao lưu. Route `GET/POST companies/:id/branches`, `PUT/DELETE companies/:id/branches/:branchId`. Giao diện: tab **Chi nhánh** ở hồ sơ doanh nghiệp.
- **Vai trò mẫu V5:** Kế toán viên, Nhân viên nhập liệu, Kiểm soát nội bộ, Người chỉ xem báo cáo (+ mô tả lại "Quản lý" = trưởng nhóm). Tổ chức mới có sẵn; tổ chức cũ bấm **Cài vai trò mẫu còn thiếu** (`POST roles/install-templates`) — chỉ thêm vai trò còn thiếu, không sửa vai trò đang dùng, không vượt quyền của người bấm.
- **Bản sao hồ sơ trước khi xóa doanh nghiệp:** `GET companies/:id/delete-preview` (số lượng dữ liệu liên quan, lý do chưa xóa được) và `GET companies/:id/archive` (ZIP: `ho-so.json`, `cong-viec.xlsx`, `tai-lieu.xlsx`, file tài liệu gốc nếu tổng ≤ `MAX_ARCHIVE_MB` (mặc định 200), `README.txt`, `SHA256SUMS.txt`; ghi nhật ký). Hộp thoại xóa trên giao diện bắt tải bản sao (hoặc xác nhận không cần) rồi mới cho chuyển vào Thùng rác. Việc xóa vẫn là **xóa mềm** (khôi phục được), không tự xóa vĩnh viễn.
- **Căn cứ pháp lý của mốc hạn:** mốc luật định (`STATUTORY`) bắt buộc có căn cứ (400 nếu thiếu), có thể kèm liên kết nguồn http/https và dấu "đã đối chiếu nguồn" (đổi căn cứ/liên kết thì dấu bị xóa). Mốc luật định cũ chưa có căn cứ **không bị xóa**: được gắn cờ `legalBasisMissing` và hiện nhãn "Chưa ghi căn cứ pháp lý"; phải bổ sung khi sửa. Nhập Excel mốc hạn thêm cột `Căn cứ pháp lý`, `Liên kết nguồn`. Giao diện: lịch + hồ sơ doanh nghiệp.
- **Sửa test cũ** cho quy tắc mới: `deadlines.spec.ts`, `deadlines-dot10.spec.ts`, `imports.spec.ts` (mốc luật định nay phải kèm căn cứ).
- **Chưa làm (ghi rõ):** phân quyền theo từng chi nhánh và gắn việc vào chi nhánh (`Task.branchId`); vai trò "Khách hàng doanh nghiệp" (chờ cổng khách hàng, Phase 7); thời hạn lưu giữ/tự xóa vĩnh viễn cấu hình được; Postgres RLS; cách ly TaxAI (SQLite).
- Test: `phase3-v5.spec.ts` (7) + `e2e/v5-phase3.js` (18 bước trình duyệt thật + axe, sáng/tối/mobile). Báo cáo: `TAXFLOW-V5-PHASE-3-BAO-CAO.md`.

## V5 – Phase 1–2 (Danh tính & vòng đời tài khoản: một email nhiều tổ chức, quên mật khẩu qua email, đăng ký tổ chức, mời nhân viên, quản trị nền tảng tách biệt)
- **CSDL (migration `20261220090000_v5_identity_platform`, chỉ thêm, không xóa dữ liệu):** email nhân viên không còn duy nhất toàn hệ thống mà duy nhất **trong từng tổ chức**; `users.emailVerifiedAt` (mọi tài khoản cũ được coi là đã xác thực); trạng thái `INVITED`; tổ chức có `status` ACTIVE/SUSPENDED; bảng mới `auth_tokens` (chỉ lưu băm SHA-256), `platform_admins`, `platform_audit_logs`.
- **Đăng nhập:** cùng email ở nhiều tổ chức → màn hình chọn tổ chức; tổ chức bị tạm ngưng → 403 `ORG_SUSPENDED` và phiên cũ bị chặn ngay; chưa xác thực email → `EMAIL_NOT_VERIFIED`; chưa nhận lời mời → `INVITE_PENDING`; sai mật khẩu tính cho mọi tài khoản trùng email.
- **Mới (API + giao diện):** `/forgot-password`, `/reset-password` (liên kết một lần, 60 phút, tối đa 3 email/giờ/tài khoản, phản hồi không lộ email có tồn tại, đặt lại xong thu hồi mọi phiên và mở khóa), `/register` + `/verify-email` (mặc định **tắt**, bật bằng `SELF_REGISTRATION=1`), mời nhân viên qua email (`/invitations`, nút "Mời qua email", gửi lại/thu hồi), `/accept-invite`, "Đăng xuất tất cả thiết bị".
- **Quản trị nền tảng (`/api/platform-admin/*`):** danh tính, JWT và khóa ký **tách riêng** với người dùng tổ chức; khóa sau 5 lần sai; 2FA TOTP (bắt buộc ở production); tạo/tạm ngưng/kích hoạt tổ chức; nhật ký riêng. **Không có API nào đọc dữ liệu nghiệp vụ của tổ chức.** Tạo tài khoản đầu: `docker compose --profile tools run --rm create-platform-admin` (đặt `PLATFORM_ADMIN_EMAIL/PASSWORD`).
- **Sửa:** `scheduler` bỏ qua tổ chức bị tạm ngưng; AuthGuard từ chối JWT thiếu `sub/sid`; CLI đặt lại mật khẩu xử lý email thuộc nhiều tổ chức (`ORG_SLUG`).
- **Chưa làm (ghi rõ):** Postgres RLS; cách ly tổ chức trong TaxAI (SQLite); chuyển tổ chức không cần đăng nhập lại; giao diện quản trị nền tảng; cơ chế "cấp quyền hỗ trợ có thời hạn".
- Test: `identity-v5.spec.ts` (12) + sửa `core.spec.ts` (email trùng giữa tổ chức nay hợp lệ); `e2e/v5-tai-khoan.js` (16 bước trình duyệt thật + axe). Báo cáo: `TAXFLOW-V5-PHASE-1-2-BAO-CAO.md`; thiết kế: `docs/05-V5-IDENTITY.md`.

## V4 – Đợt 11 (Dashboard & Báo cáo: số liệu đúng phạm vi, xuất file có kiểm soát quyền, báo cáo theo kỳ & việc quá hạn)
- **Sửa lỗi:** tham số sai định dạng làm 500 hoặc bị bỏ qua (`dashboard/summary?companyId=`, `dashboard/risk?companyId|minLevel|limit`); "hoàn thành tháng này" tính theo giờ UTC (lệch tới 7 giờ); "Ai đang quá tải" chỉ xét 5 nhân viên đầu; báo cáo đếm việc đã hủy là "đang mở"/"hoàn thành"; % đúng hạn và TB ngày xử lý bỏ qua bộ lọc kỳ/ngày/phạm vi; **tải Excel/CSV báo cáo chỉ cần quyền xem (REVIEWER tải được) và không có nhật ký**; xếp hạng rủi ro tính cả DN đã tạm ngưng/ngừng.
- **Mới:** báo cáo `reports/periods` (tiến độ theo kỳ) và `reports/overdue` (chi tiết việc quá hạn, phân trang, xuất ≤ 20.000 dòng); trang Báo cáo có lọc kỳ/doanh nghiệp (bộ lọc chung) + khoảng ngày hạn cho mọi tab và cho cả file xuất; Dashboard theo kỳ/DN đang chọn, thêm ô bấm được (chờ duyệt, cần sửa, chưa giao).
- **CSDL:** không đổi.
- Test: `reports-dot11.spec.ts` (11); perf 36.000 việc. Báo cáo: `TAXFLOW-V4-BAO-CAO-DOT-11.md`.

## V4 – Đợt 10 (Deadline & Automation: nhắc đúng người đúng việc, mốc luật định có nhắc, bản tin theo giờ cài đặt, xem trước automation)
- **Sửa lỗi:** quét deadline vẫn nhắc việc của DN tạm ngưng/ngừng/đã xóa và kỳ đã đóng; việc chưa giao hoặc người làm đã bị khóa không ai được nhắc (nay chuyển cho kế toán trưởng/quản lý); quy tắc automation "quá hạn" không chạy khi thông báo quá hạn bị tắt; quy tắc thiếu `tagId`/`userId`, so sánh sai kiểu (`in` với chuỗi, `≤` với chữ…) được lưu rồi không bao giờ khớp, và tag/người dùng sai định dạng gây lỗi 500; automation sửa cả việc đã hoàn thành/hủy, kỳ đã đóng, DN ngưng hoạt động; chạy thử không bắt buộc `taskId` (lấy bừa 1 việc); `runs?ruleId=` / `calendar/summary?companyId=` / `deadlines?year=` sai định dạng gây 500; sửa mốc deadline làm mất doanh nghiệp/kỳ/loại việc; cài đặt `alerts.days` và `briefing.hour/minute` không kiểm tra giá trị, và giờ bản tin trong Cài đặt **không có tác dụng** (cron cố định 08:15); nút bật/tắt quy tắc trên giao diện chỉ tắt được, không bật lại được; quy tắc thông báo nhận sự kiện không tồn tại.
- **Mới:** mốc luật định/tùy chỉnh (bảng `deadlines`) nay gửi nhắc (`deadline.milestone`); bản tin đầu ngày gửi theo giờ & ngày làm việc của từng tổ chức (kiểm tra mỗi 10 phút, tối đa 1 lần/ngày); `GET deadlines/overview` + khung "Tổng quan & điểm nóng" trên trang Lịch; `POST deadlines/scan` + nút "Quét & nhắc ngay"; automation: chạy thử giải thích từng điều kiện, **xem trước** (đếm việc khớp), nhật ký có mã việc + lọc kết quả, giới hạn 100 quy tắc.
- **CSDL:** không đổi.
- Test: `deadlines-dot10.spec.ts` (16); axe sáng + tối; perf 36.000 việc. Báo cáo: `TAXFLOW-V4-BAO-CAO-DOT-10.md`.

## V4 – Đợt 9 (Quy trình & phê duyệt: hộp thư phê duyệt, ủy quyền, 4 mắt, kiểm tra workflow trước khi lưu)
- **Sửa lỗi:** sửa workflow với `steps: []` xóa sạch bước; tạo workflow không bước; bước dẫn tới trạng thái ngõ cụt; sửa workflow làm việc đang chạy bị kẹt; giao người kiểm tra/phê duyệt không có quyền hoặc đã bị khóa. Mỗi lỗi có test thất bại trên mã cũ.
- **Mới:** trang `/approvals` (chờ tôi / tất cả / ủy quyền), duyệt & trả lại hàng loạt (≤200, vẫn qua engine workflow), ủy quyền kiểm tra/phê duyệt (≤90 ngày, không bắc cầu, có thông báo + nhật ký), nguyên tắc 4 mắt và hạn xử lý (SLA) theo workflow (tùy chọn), `POST workflows/check`.
- **CSDL:** migration `20261219090000_workflow_approvals` (chỉ thêm: 2 cột `workflows`, bảng `approval_delegations`).
- Test: `workflows-dot9.spec.ts` (16); toàn bộ 254 passed, 0 failed; axe 0 vi phạm (sáng + tối). Báo cáo: `TAXFLOW-V4-BAO-CAO-DOT-9.md`.

## V4 – Đợt 8 (Tài liệu: khóa sổ kỳ/DN, hàng loạt, ZIP, khôi phục phiên bản, xem trước, thống kê)
- **Sửa lỗi:** tài liệu vẫn thay đổi được khi kỳ đã đóng hoặc DN bị khóa; "Từ chối" xóa được tài liệu đã xác nhận (vượt quyền `document:delete`); gợi ý phân loại lộ tên/ID DN ngoài phạm vi; tải lên không giới hạn tổng dung lượng; kỳ gửi lên lệch kỳ của việc; khôi phục tài liệu bị từ chối từ thùng rác không hiện đâu cả. Mỗi lỗi có test thất bại trên mã cũ.
- **API mới:** `documents/stats`, `documents/bulk` (xóa/xác nhận/đổi loại-kỳ, theo id hoặc theo bộ lọc, quyền từng hành động), `documents/download-zip`, `documents/:id/versions/:n/restore`, `documents/:id/activity`. Biến môi trường tùy chọn `MAX_UPLOAD_BATCH_MB` (300), `MAX_ZIP_MB` (200).
- **Giao diện:** thẻ thống kê, sắp xếp, chọn nhiều + thao tác hàng loạt, chi tiết 4 tab (thông tin sửa được / phiên bản / xem trước / lịch sử), tải lên tự chia lô.
- Không đổi CSDL. Test: `documents-dot8.spec.ts` (12); toàn bộ 238 passed, 0 failed; axe 0 vi phạm (sáng + tối). Sửa test chập chờn `documents.spec.ts`. Báo cáo: `TAXFLOW-V4-BAO-CAO-DOT-8.md`.

## V4 – Bù Đợt 4–7 (đóng các giới hạn: 2FA, hết hạn mật khẩu, nhập nhân viên/nghĩa vụ/liên hệ, gộp MST trùng, đồng bộ hạn, ma trận, hàng loạt chạy nền)
- **Mới (bảo mật):** 2FA TOTP (QR, mã khôi phục, chống dùng lại, gỡ bởi quản trị, tùy chọn bắt buộc toàn tổ chức); hết hạn mật khẩu theo cài đặt; giờ bắt đầu / hoạt động gần nhất của phiên.
- **Mới (dữ liệu):** import nghĩa vụ thuế, nhân viên (mật khẩu tạm trả một lần), người liên hệ; xuất liên hệ; gộp doanh nghiệp trùng MST (xem trước, một giao dịch, bản trùng vào thùng rác); tùy chọn tự tạo tag khi import.
- **Mới (kỳ & việc):** đồng bộ hạn việc theo quy tắc đã xác nhận; ma trận DN × kỳ; đóng/mở cả năm; tạo việc nhiều lượt có tiến độ; hàng loạt chạy nền tới 10.000 việc (tiến độ, dừng); ẩn/hiện cột bảng việc; bộ lọc đã lưu nhớ chế độ xem; giới hạn WIP Kanban; kéo mép thanh Timeline để đổi deadline.
- **Sửa lỗi:** import CSV làm mất số 0 đầu của MST; việc ép đổi mật khẩu chỉ kiểm tra ở giao diện (nay máy chủ chặn); danh sách MST trùng chuẩn hóa khác bước gộp.
- **CSDL:** migration `20261218090000_user_security` (chỉ thêm 5 cột vào `users`).
- Test: `backfill-dot4-7.spec.ts` (17); toàn bộ 226 passed, 0 failed; axe sáng 0 vi phạm. Báo cáo: `TAXFLOW-V4-BAO-CAO-BU-DOT-4-7.md`.

## V4 – Đợt 7 (Kỳ thuế & nghĩa vụ: tạo việc từ nghĩa vụ đã xác nhận, phủ nghĩa vụ theo kỳ, khóa sổ kỳ)
- **Mới:** `GET /obligations/coverage` + `POST /obligations/generate-tasks` (xem trước, chống trùng bằng chỉ mục duy nhất nghĩa vụ + kỳ, ≤500 việc/lần, chỉ quy tắc đã xác nhận); trang "Nghĩa vụ theo kỳ"; tiến độ + xem trước khi đóng kỳ (`GET /tax-periods?stats=true`, `/tax-periods/:id/close-preview`); chi tiết việc hiện nghĩa vụ nguồn.
- **Sửa lỗi:** kỳ đã đóng vẫn sửa/mở lại được việc (nay khóa sổ thật); sửa/xóa mốc deadline của doanh nghiệp ngoài phạm vi dữ liệu; thứ tự bảng sao lưu (nghĩa vụ trước việc).
- **CSDL:** migration `20261217090000_task_obligation_link` (thêm `tasks.obligationId`, chỉ thêm).
- Test: `periods-dot7.spec.ts` (13) + sao lưu + hiệu năng Đợt 7; toàn bộ 209 passed; axe 0 vi phạm. Báo cáo: `TAXFLOW-V4-BAO-CAO-DOT-7.md`.

## V4 – Đợt 6 (Công việc: Kanban kéo-thả, Timeline, Tải việc, hàng loạt có xem trước)
- **Sửa lỗi:** gắn tag hàng loạt không kiểm tra tag thuộc tổ chức (liên kết chéo tổ chức); hàng loạt thiếu tham số vẫn báo thành công, ngày `2026-02-30` lọt qua; xóa việc / gắn tag trong doanh nghiệp đang khóa vẫn làm được qua API; tag hàng loạt thiếu kiểm tra quyền.
- **API mới:** `GET /tasks/board` (tổng cột thật), `GET /tasks/gantt` (khoảng giao, ≤400 ngày, ≤600 thanh), `GET /tasks/workload` (người × tuần so với năng lực cấu hình); `POST /tasks/bulk` hỗ trợ `allMatching + filter + dryRun`, kiểm tra tham số, tối đa 2.000.
- **Giao diện:** bộ chuyển chế độ Bảng/Kanban/Timeline/Tải việc/Lịch (`?view=`), Kanban kéo-thả + ô "Chuyển…" cho bàn phím, Timeline dạng Gantt, bảng Tải việc, hàng loạt có "Kiểm tra trước" và thêm Gắn/Gỡ tag.
- Test: `tasks-dot6.spec.ts` (16) + hiệu năng Đợt 6; toàn bộ 195 passed; axe 0 vi phạm / 56 màn. Không đổi CSDL. Báo cáo: `TAXFLOW-V4-BAO-CAO-DOT-6.md`.

## V4 – Đợt 5 (Nhân viên & phân quyền: chống leo thang đặc quyền, hồ sơ nhân viên, hàng loạt, ma trận quyền)
- **Bảo mật:** quy tắc "không vượt cấp" cho mọi thao tác trên tài khoản/vai trò (trước đây vai trò có `employee:update` đặt lại được mật khẩu Admin); bảo vệ Super Admin cuối cùng; mật khẩu ban đầu theo chính sách; nhật ký `security.permission_denied`.
- **Nhân viên:** hồ sơ `/employees/[id]` 5 tab, buộc đăng xuất từng phiên/mọi phiên, thao tác hàng loạt có xem trước, xuất Excel/CSV (quyền mới `employee:export`), lọc/sắp xếp mở rộng, xóa kèm bàn giao (gỡ trưởng phòng).
- **Vai trò & team:** nhân bản vai trò, ma trận quyền, chặn team trùng tên.
- **Trợ năng:** chỉnh token `--danger` đạt tương phản ≥4,5:1; vùng cuộn có bàn phím. axe 0 vi phạm / 52 màn.
- Test: `employees-dot5.spec.ts` (17); toàn bộ 179 passed. Báo cáo: `TAXFLOW-V4-BAO-CAO-DOT-5.md`.

## V4 – Đợt 4 (Doanh nghiệp: workspace 12 tab, import/export Excel, thao tác hàng loạt)
- **Workspace doanh nghiệp 12 tab** (địa chỉ có `?tab=` để chia sẻ/tải lại): Tổng quan · Hồ sơ & dịch vụ · Liên hệ · Nhân sự phụ trách · Nghĩa vụ thuế · Kỳ thuế · Hạn nộp · Công việc · Tài liệu · Yêu cầu KH · Ghi chú nội bộ · Lịch sử.
- **Người liên hệ** (bảng mới `company_contacts`, xóa mềm, có trong sao lưu); API `contacts`, `activity`, `periods`, `deadlines`, báo cáo `duplicates`.
- **Sửa lỗi:** (1) khóa doanh nghiệp trước đây chỉ ẩn nút trên giao diện — nay API chặn sửa/đổi nhân sự/tag/xóa/liên hệ; (2) form sửa doanh nghiệp xóa mất ngày bắt đầu/kết thúc dịch vụ (không gửi lên) — nay có ô nhập; (3) thao tác hàng loạt "chuyển vào thùng rác" nuốt lỗi và báo đã xử lý đủ — nay báo từng doanh nghiệp không làm được; (4) MST biến thể có/không có dấu gạch (chi nhánh 13 số) bị coi là khác nhau.
- **Thao tác hàng loạt:** chọn tất cả kết quả của bộ lọc (không chỉ trang hiện tại), xem trước tác động (không ghi), bỏ qua doanh nghiệp khóa và báo lý do, thêm "gỡ người phụ trách", "đổi gói dịch vụ", nhật ký từng doanh nghiệp.
- **Export:** xuất đúng dòng đã chọn, chọn cột, CSV/Excel, thêm cột người liên hệ.
- **Import:** thêm cột ngày dịch vụ, tag, người liên hệ; chế độ "cập nhật theo MST" (ô trống không xóa dữ liệu cũ) có xem trước; tải file dòng lỗi.
- Migration `20261215160000_company_contacts` (chỉ thêm bảng). Báo cáo: `TAXFLOW-V4-BAO-CAO-DOT-4.md`.

## V4 – Bổ sung Đợt 1–3 (hoàn thiện phần còn thiếu)
- Bộ lọc nâng cao AND/OR lồng nhau cho Công việc; bộ lọc đã lưu có ghim/chia sẻ.
- Báo cáo theo doanh nghiệp phân trang; lịch thuế rút gọn; nén gzip API; biểu đồ dùng chung có bảng số liệu cho trình đọc màn hình; xu hướng 12 tuần.
- Cài đặt: tab Email / Lưu trữ / Nhật ký; lịch làm việc & ngày nghỉ cho hạn nộp; xác nhận hai người; phạm vi dữ liệu "Theo phòng ban".
- Trợ năng: sửa độ tương phản (axe-core 0 lỗi, sáng/tối); công cụ `e2e/truy-cap.js`, `e2e/nut-chet.js`.
- Báo cáo: `TAXFLOW-V4-BAO-CAO-BO-SUNG-DOT-1-3.md`.

## V4 – Đợt 3 (Cơ sở dữ liệu: Phòng ban & Nghĩa vụ thuế)
- Migration thêm bảng `departments`, `tax_obligations`, cột `users.departmentId` (chỉ thêm; giữ cột chuỗi cũ; chuyển dữ liệu phòng ban cũ tự động, chạy lại an toàn).
- Quyền mới `department:*`, `obligation:*` (cấp cho vai trò hệ thống của mọi tổ chức).
- **Nghĩa vụ thuế theo từng doanh nghiệp:** không hạn mặc định; quy tắc + căn cứ do người dùng nhập, phải xác nhận; sửa đổi có hiệu lực từ ngày (giữ lịch sử); không chồng hiệu lực; xem trước các kỳ & hạn; có trong sao lưu/khôi phục.
- Giao diện: tab Phòng ban (Nhân viên & Team), tab Nghĩa vụ thuế (hồ sơ doanh nghiệp), chọn phòng ban khi sửa nhân viên.
- Sửa: bảng làm trang tràn ngang trên điện thoại do phần tử ẩn ở cột cuối.
- Báo cáo: `TAXFLOW-V4-BAO-CAO-DOT-3.md`.

## V4 – Đợt 2 (UI/UX & Design System)
- Thành phần dùng chung mới: Skeleton, Avatar, Progress, Breadcrumbs, Segmented, Drawer, Menu, BulkBar, Kbd, Tag; trang **Design System** trong menu Hệ thống.
- Khung xương khi tải (thay vòng quay) trên toàn hệ thống; thu gọn thanh điều hướng; mật độ bảng gọn/thoải mái; “bỏ qua tới nội dung”; đường dẫn phân cấp; ô tick lớn hơn trên cảm ứng.
- Sửa: ô “Chọn tất cả” tick sai khi danh sách rỗng; nút thêm checklist thiếu nhãn.
- Công cụ kiểm tra giao diện `apps/web/e2e/giao-dien.js`. Báo cáo: `TAXFLOW-V4-BAO-CAO-DOT-2.md`.

## V4 – Đợt 1 (Audit & chuẩn hóa)
- **Sửa lỗi:** `DELETE /api/task-types/:id` trả 404 khi loại công việc không tồn tại / thuộc tổ chức khác (trước đây trả 200).
- **Hiệu năng:** `/api/dashboard/risk` nhận `minLevel`, `limit`; trang chủ giảm tải từ 298 KB còn 16 KB (1000 doanh nghiệp).
- **Kiểm thử mới:** quét cách ly tenant/phạm vi trên mọi route có `:id`; bài đo hiệu năng 1000 DN/36.000 việc (`PERF=1`).
- Báo cáo: `TAXFLOW-V4-BAO-CAO-DOT-1.md`.

## 2.0.0 (Đợt 1 → Đợt 5)

### Đợt 1 – Legal Data Core
- Cơ sở dữ liệu văn bản pháp luật có phiên bản hiệu lực, quan hệ văn bản (sửa đổi/thay thế/hướng dẫn), kiểm tra chất lượng dữ liệu, trạng thái hiệu lực tại một ngày bất kỳ. Migration có sao lưu kiểm chứng trước khi chạy.
### Đợt 1b – Đối chiếu nguồn chính thức
- Đối chiếu nguyên văn với nguồn chính thức, gợi ý ngày hiệu lực từ nguyên văn (chờ người duyệt).
### Đợt 2 – Tax Calculation Engine
- Tính bằng số thập phân (Decimal), công thức có phiên bản + căn cứ pháp lý, chặn công thức bị sửa lặng lẽ, lưu lượt tính. Nhãn "KẾT QUẢ ĐÃ ĐỐI CHIẾU" / "THAM KHẢO".
### Đợt 3 – Biểu mẫu
- Danh mục 912 lượt nhắc / 374 mã biểu mẫu quét từ văn bản; 3 bảng tính nội bộ tự điền từ kết quả tính; xuất Excel/PDF/XML; thiết kế mẫu có duyệt. Không tự bịa cấu trúc mẫu chính thức.
### Đợt 4 – AI Agent
- Master Agent điều phối Legal / Calc / Form agent; AI chỉ diễn giải, số liệu do Calculation Engine; bộ chặn số lạ/trích dẫn sai; nhật ký từng bước (`agent_tasks`).
### Đợt 5 – Nền tảng doanh nghiệp
- **Tổng quan (dashboard)** số liệu thật + cảnh báo pháp lý/công thức/hệ thống, hoạt động gần đây, thống kê hỏi đáp AI (`#/platform`).
- **Duyệt công thức** trên giao diện: bắt buộc ghi chú đối chiếu + xác nhận đã có phép tính độc lập; thu hồi bắt buộc nêu lý do; lịch sử đầy đủ.
- **Phân quyền (RBAC)**: bảng quyền đọc trực tiếp từ các route đang chạy; test tự động đảm bảo mọi API `/api/admin/*` đều có kiểm tra quyền và vai trò thấp hơn bị từ chối.
- **Sửa lỗi phân quyền**: vai trò `legal_reviewer`/`super_admin` do TaxAI cấp trước đây bị đặt lại sau tối đa 5 phút → nay được giữ; người bị TaxFlow thu quyền quản trị mất luôn quyền cao; chưa có super_admin thì quản trị TaxFlow đầu tiên thành super_admin.
- **Sao lưu/khôi phục**: tự động mỗi 24 giờ, kiểm tra sha256 + toàn vẹn, khôi phục thử không đụng dữ liệu thật, tải về, khôi phục thật bằng dòng lệnh có kiểm tra và giữ bản cũ; script sao lưu ngoài máy nay xuất bản chụp SQLite nhất quán (trước đây chép thẳng tệp đang dùng).
- **Giám sát**: sức khỏe hệ thống (`Hệ thống`), ghi nhận lỗi ngoại lệ vào `system_events` (người dùng chỉ thấy thông báo thân thiện, chi tiết chỉ super_admin).
- **Bảo mật API**: giới hạn tần suất theo người dùng (hỏi AI 30/phút, ghi 120/phút, đọc 600/phút; trả 429 kèm số giây chờ), tiêu đề bảo mật (nosniff, X-Frame-Options, no-store).
- **Bảo mật tải file**: kiểm tra *nội dung* khớp đuôi (chặn .exe/script/HTML đổi tên), chặn "bom nén" (tổng dung lượng, số file, 4 tầng lồng nhau; đường dẫn lén ra ngoài đã bị chặn từ trước).
- **Quét bí mật** `scripts/kiem-tra-bi-mat.py` (khóa API, khóa riêng, mật khẩu gán cứng, `.env`, CSDL đóng kèm có tài khoản) + test chạy trên toàn bộ mã nguồn.
- **Sửa**: MinIO (tùy chọn) không còn mật khẩu mặc định và chỉ mở cổng trên chính máy chủ.
- Sửa lỗi OCR tỷ giá trên một số phiên bản RapidOCR (`InferenceSession`), bỏ 2 dòng "Nguồn chính thức"/"Phiên bản dữ liệu" khỏi trang chi tiết văn bản.
### Phần VI – TaxAI Academy (`#/academy`, nay là mục «Học tập»)
- **Ngân hàng câu hỏi có nguồn gốc** (migration 7, bảng `ac_*`): 6 dạng (trắc nghiệm, nhiều đáp án, điền khuyết, tính thuế, định khoản, tự luận). Mọi câu bắt buộc có căn cứ có thật trong CSDL, trích dẫn phải có NGUYÊN VĂN trong điều khoản, có lời giải thích; định khoản phải cân Nợ = Có.
- **Nhãn tin cậy tính lại mỗi lần phục vụ**: *Đã xác minh* (văn bản căn cứ đã xác minh + còn hiệu lực + công thức đã duyệt) / *Tham khảo* / *Tạm ngừng* (điều khoản đã đổi sau khi duyệt, văn bản hết hiệu lực, công thức bị sửa…). Mặc định người học chỉ thấy câu «Đã xác minh».
- **Hai người**: người soạn không được tự duyệt (có thể nới bằng `ACADEMY_ALLOW_SELF_APPROVE=1`); từ chối/gỡ bắt buộc nêu lý do; câu đã duyệt không sửa được (gỡ rồi tạo mới để giữ lịch sử); duyệt hàng loạt ≤ 50 câu và phải xác nhận đã đọc.
- **Sinh bài tự động chỉ từ nguồn máy kiểm chứng được**: điền khuyết = nguyên văn một câu của văn bản ĐÃ XÁC MINH (hiện chưa có văn bản nào xác minh nên không sinh); bài tính thuế = đầu vào ngẫu nhiên, đáp án do Calculation Engine tính kèm lời giải từng bước. Không sinh trắc nghiệm lý thuyết tự động.
- **Chấm điểm phía máy chủ** (không lộ đáp án trong đề): nhiều đáp án có trừ điểm đáp án sai; điền khuyết chuẩn hóa; tiền hiểu cả `1.234.567`, `1,234,567`, `1.234.567 đồng` (sai số 1 đồng); định khoản chấm từng dòng; tự luận do người học tự chấm (thống kê tách riêng).
- **Bài kiểm tra**: đáp án chỉ hiện sau khi nộp, mỗi câu trả lời một lần, người khác không dùng được bài của bạn; **Tiến độ**: tỷ lệ đúng theo chủ đề/dạng, chủ đề yếu (≥ 3 lượt, < 60%), chuỗi ngày học.
- **Nhập 154 câu trắc nghiệm cũ** làm NHÁP (chưa ai duyệt nên người học không thấy); chuyên viên duyệt trong tab «Ngân hàng câu hỏi».
- Trang Học tập cũ: tab Trắc nghiệm (câu chưa kiểm duyệt) được thay bằng liên kết sang Academy; thẻ ghi nhớ giữ nguyên.
