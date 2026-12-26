# Đưa TaxFlow lên máy chủ thật để cả team cùng dùng

Bản cài trên máy cá nhân (`localhost`) chỉ mình bạn vào được. Để cả team mở bằng trình duyệt ở bất cứ đâu, hệ thống cần chạy trên **một máy chủ bật 24/7**, có **tên miền** và **HTTPS** (khóa xanh). Bản này đã chuẩn bị sẵn phần đó: bạn chỉ cần thuê máy chủ, trỏ tên miền, rồi chạy **một lệnh**.

> ⚠️ **Mình (Claude) chưa chạy thử được quy trình này trên một máy chủ thật** — môi trường làm việc của mình không thuê được máy chủ. Phần cấu hình đã được kiểm tra cú pháp, nhưng lần đầu bạn chạy có thể gặp trục trặc. Nếu có, hãy chụp màn hình gửi mình; mục "Gặp lỗi" ở cuối có sẵn vài cách xử lý.

---

## Bạn cần chuẩn bị 2 thứ (mua một lần, trả phí theo tháng/năm)

| Thứ cần có | Gợi ý |
|---|---|
| **Máy chủ ảo (VPS)** chạy **Ubuntu 22.04 hoặc 24.04** | Cấu hình tối thiểu: **2 CPU, 4 GB RAM, 40 GB ổ cứng**. Nhà cung cấp nào cũng được (trong nước hoặc nước ngoài). Dữ liệu thuế/kế toán là dữ liệu nhạy cảm, hãy chọn nhà cung cấp uy tín. |
| **Tên miền** | Ví dụ `taxflow.congty.vn`. Mua ở bất kỳ nhà đăng ký tên miền nào. |

Sau khi mua VPS, nhà cung cấp sẽ cho bạn: **địa chỉ IP** (dạng `203.0.113.10`) và **mật khẩu (hoặc khóa) của tài khoản `root`**.

---

## Bước 1 – Trỏ tên miền về máy chủ

Vào trang quản lý tên miền → mục **DNS / Quản lý bản ghi** → thêm **1 bản ghi**:

| Loại | Tên (Host) | Giá trị |
|---|---|---|
| **A** | `taxflow` (hoặc `@` nếu dùng thẳng tên miền chính) | IP của máy chủ |

Đợi 5–30 phút để có hiệu lực. **Phải xong bước này trước khi chạy bước 3**, nếu không hệ thống không xin được chứng chỉ HTTPS.

## Bước 2 – Đưa bản cài lên máy chủ

**Trên Windows**, mở **PowerShell** (bấm Start, gõ `PowerShell`), đi tới thư mục chứa file `TaxFlow-cai-dat.zip` rồi chạy (thay `IP` bằng IP máy chủ):

```bash
scp TaxFlow-cai-dat.zip root@IP:/root/
ssh root@IP
```

(Hỏi `yes/no` thì gõ `yes`; sau đó nhập mật khẩu root. Khi đã vào được, dòng lệnh sẽ có chữ `root@...`.)

Trên máy chủ, chạy lần lượt:

```bash
apt-get update && apt-get install -y unzip
unzip TaxFlow-cai-dat.zip -d /opt
cd /opt/TaxFlow
```

## Bước 3 – Chạy lệnh cài đặt (một lệnh)

```bash
bash scripts/may-chu.sh
```

Script sẽ tự:
1. Cài Docker nếu chưa có (và tạo thêm bộ nhớ ảo 2 GB nếu máy ít RAM).
2. Hỏi **tên miền** của bạn, kiểm tra DNS đã trỏ đúng chưa.
3. Sinh mật khẩu hệ thống ngẫu nhiên, dựng và khởi động toàn bộ (lần đầu **10–25 phút**).
4. Hỏi **tên công ty, họ tên, email, mật khẩu** để tạo tài khoản quản trị đầu tiên (mật khẩu ≥ 12 ký tự, có cả chữ và số).
5. Tự bật HTTPS cho tên miền.

Xong, mở trình duyệt vào **`https://tên-miền-của-bạn`** và đăng nhập. Lần đầu có thể mất ~1 phút để chứng chỉ HTTPS được cấp.

## Bước 4 – Mời team vào dùng

Đăng nhập → menu **Nhân viên → Thêm nhân viên** → chọn vai trò. Hệ thống tạo **mật khẩu tạm**, hiện **một lần** trên màn hình — bạn gửi cho nhân viên (qua Zalo/chat riêng), họ sẽ bị buộc đổi mật khẩu ở lần đăng nhập đầu. Hệ thống **chưa gửi email mời** vì chưa cấu hình SMTP (xem "Giới hạn" bên dưới).

**Cách 2 – Mời qua email (từ V5):** menu **Nhân viên → Mời qua email** → nhập email, họ tên, vai trò. Người được mời nhận email có liên kết dùng một lần (hiệu lực 7 ngày) để tự đặt mật khẩu; bạn không phải biết hay gửi mật khẩu. Có thể **gửi lại** hoặc **thu hồi** lời mời. **Cách này chỉ hoạt động khi đã cấu hình SMTP** – nếu chưa, hệ thống không gửi được email (ghi nhận "bỏ qua") nên hãy dùng Cách 1.

**Quên mật khẩu (từ V5):** ở trang đăng nhập bấm **Quên mật khẩu?** → nhập email → nhận liên kết đặt lại (60 phút, một lần). Cũng cần SMTP; chưa có SMTP thì nhờ quản trị viên dùng nút **Đặt lại mật khẩu** ở danh sách nhân viên, hoặc chạy `quen-mat-khau-*`. Một email có thể thuộc nhiều tổ chức: khi đăng nhập sẽ có ô **Chọn tổ chức**.

**Biến cấu hình mới (file `.env`):**
- `SELF_REGISTRATION=1` – cho phép người lạ tự đăng ký tổ chức mới (mặc định **tắt**; chỉ bật khi bạn bán dịch vụ cho nhiều văn phòng, và đã có SMTP để xác thực email).
- `APP_URL` – địa chỉ công khai, dùng để tạo liên kết trong email (đã có từ trước, bắt buộc đúng).
- `PLATFORM_TOKEN_TTL` – thời hạn phiên quản trị nền tảng (giây, mặc định 14400 = 4 giờ).
- `MAX_ARCHIVE_MB` – (V5 Phase 3) dung lượng tối đa của file tài liệu được đóng kèm trong *bản sao hồ sơ doanh nghiệp* (ZIP tải trước khi xóa); mặc định 200. Vượt mức này, ZIP chỉ gồm hồ sơ + bảng Excel (không kèm file gốc) và có ghi chú trong `README.txt`.

**Vai trò mẫu, chi nhánh, căn cứ pháp lý (V5 Phase 3):** Nhân viên & Team → *Vai trò & phân quyền* → **Cài vai trò mẫu còn thiếu** để thêm 4 vai trò mẫu cho tổ chức cũ (không đổi vai trò đang dùng). Hạn **luật định** từ nay bắt buộc ghi *Căn cứ pháp lý*; hạn cũ chưa có căn cứ vẫn giữ nguyên, chỉ bị gắn nhãn cảnh báo cho đến khi bổ sung. Trước khi xóa doanh nghiệp, hệ thống đề nghị tải bản sao hồ sơ (ZIP); xóa vẫn chỉ đưa vào Thùng rác, quản trị viên khôi phục được.

**Quản trị nền tảng (chủ sản phẩm, không phải kế toán của từng văn phòng):** tạo tài khoản đầu bằng
`PLATFORM_ADMIN_EMAIL=... PLATFORM_ADMIN_PASSWORD=... docker compose --profile tools run --rm create-platform-admin`
rồi mở **`https://tên-miền-của-bạn/platform`** và đăng nhập (trang này không có đường dẫn từ màn hình thường). Ở đó bạn tạo/tạm ngưng tổ chức, lập hóa đơn và bấm **Đã nhận tiền**, sửa giá gói, trả lời phiếu hỗ trợ, xem mục **Sẵn sàng bán**. Tài khoản này **không đọc được dữ liệu nghiệp vụ** của các tổ chức. Ở môi trường thật bắt buộc bật xác thực 2 bước ngay lần đầu (tab *Bảo mật*). Mất điện thoại xác thực: chạy lại lệnh trên kèm `PLATFORM_ADMIN_RESET_2FA=1`.

**Xóa vĩnh viễn một tổ chức** (khi khách yêu cầu): `/platform` → *Tổ chức* → *Quản lý* → tạm ngưng → chờ 7 ngày (đổi bằng `PURGE_MIN_SUSPENDED_DAYS`) → *Kiểm tra điều kiện xóa*. Không khôi phục được; bản sao lưu máy chủ cũ còn giữ dữ liệu cho tới hết vòng lưu.

---

## Việc cần làm định kỳ

### Sao lưu dữ liệu (rất nên làm ngay)
Chạy tay một lần để thử:

```bash
cd /opt/TaxFlow && bash scripts/sao-luu-may-chu.sh
```

File sao lưu nằm trong `/opt/TaxFlow/backups` (giữ 14 ngày). Để **tự sao lưu mỗi đêm 2 giờ sáng**:

```bash
(crontab -l 2>/dev/null; echo "0 2 * * * cd /opt/TaxFlow && bash scripts/sao-luu-may-chu.sh >> backups/backup.log 2>&1") | crontab -
```

> Sao lưu nằm **cùng máy chủ** nên chưa an toàn nếu máy chủ hỏng. Hãy bật thêm tính năng **snapshot/sao lưu của nhà cung cấp VPS**, hoặc định kỳ tải thư mục `backups` về máy của bạn.

### Cập nhật phiên bản mới
Khi mình gửi bản zip mới: tải lên máy chủ (vd. `~/TaxFlow-moi.zip`), rồi chạy **một lệnh** – script tự sao lưu CSDL + mã nguồn, giải nén đè (giữ `.env`), chạy lại, kiểm tra sức khoẻ, và **tự hoàn tác nếu lỗi**:

```bash
cd /opt/TaxFlow && bash scripts/cap-nhat.sh ~/TaxFlow-moi.zip
```

Muốn quay lại bản cũ: `bash scripts/hoan-tac.sh` (xem danh sách), `bash scripts/hoan-tac.sh <mốc>` (mã nguồn), thêm `--db` để lùi cả dữ liệu. Trước khi chạy lần đầu nên kiểm tra cấu hình: `bash scripts/kiem-tra-truoc-khi-chay.sh`. Giám sát, cảnh báo lỗi, CI/CD: xem `docs/08-DEPLOYMENT.md`.

### Bán dịch vụ cho nhiều văn phòng (tuỳ chọn)
Mặc định chỉ bạn tạo tổ chức. Muốn người khác **tự đăng ký** và trả phí, đọc `docs/09-LAUNCH.md` và làm đủ danh sách go-live: điền thông tin đơn vị/hỗ trợ/tài khoản nhận tiền trong `.env` (mẫu ở `.env.example`), nhờ **luật sư rà soát điều khoản**, rồi mới đặt `SELF_REGISTRATION=1`. Kiểm tra bằng `bash scripts/kiem-tra-truoc-khi-chay.sh`.

### Quên mật khẩu quản trị

```bash
cd /opt/TaxFlow && bash scripts/quen-mat-khau.sh
```

### Dừng / xem trạng thái

```bash
cd /opt/TaxFlow
docker compose ps          # xem các phần có đang chạy không
docker compose logs --tail 50 api      # xem nhật ký (thay api bằng web, caddy, worker…)
docker compose down        # dừng (dữ liệu vẫn giữ). KHÔNG thêm -v, vì -v sẽ xóa sạch dữ liệu
```

---

## Gặp lỗi?

| Hiện tượng | Cách xử lý |
|---|---|
| Vào `https://...` báo lỗi chứng chỉ / không kết nối được | 1) DNS chưa trỏ đúng IP (kiểm tra bước 1). 2) **Tường lửa của nhà cung cấp VPS** (thường ở trang quản lý VPS, mục *Firewall / Security group*) chưa mở cổng **80 và 443**. 3) Xem lý do: `docker compose logs --tail 50 caddy`. |
| Dựng bị treo / báo hết bộ nhớ | VPS quá nhỏ (dưới 4 GB RAM). Nâng cấu hình hoặc chạy lại `bash scripts/chay.sh`. |
| Báo lỗi ở bước "migrate" | Chạy `docker compose logs migrate` và gửi mình. Nếu có chữ `Authentication failed` thì file `.env` không khớp dữ liệu cũ (xem mục "Cài lại" trong `HUONG-DAN-CAI-DAT.md`). |
| Đăng nhập xong bị văng ra | Địa chỉ trên thanh trình duyệt phải **đúng bằng** tên miền bạn đã nhập (có `https://`). Không dùng thẳng địa chỉ IP. |

---

## Giới hạn cần biết (nói thẳng)

- **Một máy chủ duy nhất**: nếu máy hỏng hoặc đang bảo trì thì cả team không vào được. Vì vậy **sao lưu** ở trên là bắt buộc.
- **Email chưa hoạt động** cho tới khi bạn điền thông tin SMTP (`SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`) vào file `/opt/TaxFlow/.env` rồi chạy `bash scripts/chay.sh`. Khi chưa cấu hình, các thông báo email được ghi nhận là "bỏ qua", không giả vờ đã gửi.
- **AI/OCR** mặc định tắt; admin bật tại menu **Trích xuất AI/OCR**. Đọc hóa đơn XML chạy ngay; lấy chữ từ PDF/ảnh cần dịch vụ công cụ (tools worker) chạy kèm và đã cài RapidOCR (có trong `apps/tools/requirements.txt`). Biến tùy chọn: `AI_QUEUE_TIMEOUT_MIN` (mặc định 10, chờ quá lâu thì báo lỗi), `AI_MAX_ACTIVE_PER_ORG` (mặc định 3 tác vụ OCR chạy cùng lúc), `OCR_MAX_PAGES` (mặc định 100 trang). Kết quả chỉ là gợi ý và luôn do người xác nhận; dịch vụ AI/OCR bên ngoài **chưa kết nối**. TaxAI vẫn chưa cách ly dữ liệu theo tổ chức: chỉ nên triển khai cho **một** tổ chức.
- **Thuê bao / gói dịch vụ** chỉ áp dụng cho tổ chức có dòng thuê bao (tổ chức tự đăng ký được gán gói dùng thử 14 ngày; tổ chức tạo bằng cách khác **không giới hạn**). Cài một máy chủ cho một đơn vị dùng nội bộ thì không cần làm gì. Biến tùy chọn: `BILLING_GRACE_DAYS` (mặc định 7 ngày ân hạn sau khi quá kỳ). Giá/hạn mức các gói mẫu là số minh họa – chỉnh bằng API quản trị nền tảng (`PUT platform-admin/plans/:key`). Thanh toán trực tuyến (VNPay/MoMo/Stripe) **chưa kết nối**; hóa đơn lập và ghi nhận thủ công.
- **Báo cáo gửi định kỳ & nhật ký công việc nền:** người dùng tự đặt lịch ở **Báo cáo → Gửi định kỳ**; email chỉ đi được khi đã cấu hình SMTP (chưa có thì chỉ có thông báo trong ứng dụng). Nhật ký chạy job (`job_runs`) giữ 30 ngày, đổi bằng biến tùy chọn `JOB_RUN_KEEP_DAYS`. Xem lỗi tác vụ nền: menu **Hệ thống → Tác vụ nền**.
- Cổng khách hàng (Customer Portal) chưa được xây dựng; trợ lý AI là trợ lý theo quy tắc.
- Mình chưa đánh giá bảo mật độc lập (pentest). Với dữ liệu thật của khách hàng, nên nhờ chuyên gia kiểm tra trước khi mở rộng.
- Toàn bộ dữ liệu nằm trên máy chủ bạn thuê: bạn chịu trách nhiệm bảo vệ mật khẩu `root`, giữ máy chủ được cập nhật (`apt-get update && apt-get upgrade`) và quản lý ai có quyền vào.
