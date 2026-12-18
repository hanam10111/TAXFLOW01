# Hướng dẫn sao lưu & khôi phục TaxFlow / TaxAI

Dành cho người không rành kỹ thuật. Có **2 lớp** sao lưu, bạn nên dùng cả hai.

## Lớp 1 – TaxAI tự sao lưu cơ sở dữ liệu của chính nó (tự động)

- Cứ **24 giờ**, TaxAI tự tạo một bản sao lưu (chạy ngầm, người dùng không bị ảnh hưởng). Giữ **7 bản** mới nhất.
- Mỗi lần **nâng cấp cấu trúc dữ liệu**, hệ thống tự sao lưu trước. Bản này và các bản bạn tạo tay **không bao giờ bị xóa tự động**.
- Mỗi bản được kiểm tra ngay khi tạo (toàn vẹn + đủ số bản ghi) và ghi lại mã sha256 để sau này biết có bị sửa/hỏng không.
- Đổi chu kỳ/số bản trong file `.env`: `TAXAI_BACKUP_HOURS`, `TAXAI_BACKUP_KEEP` (đặt `TAXAI_BACKUP_HOURS=0` để tắt).
- Mỗi bản nặng cỡ **100 MB**. Máy yếu về ổ đĩa: giảm `TAXAI_BACKUP_KEEP`.

**Xem / tạo / kiểm tra trên giao diện** (chỉ tài khoản **super_admin**): TaxAI → **Tổng quan → Sao lưu**.
- *Tạo bản sao lưu ngay*
- *Kiểm tra*: xem file còn nguyên không (sha256), cơ sở dữ liệu có toàn vẹn không
- *Khôi phục thử*: khôi phục bản đó ra thư mục tạm và so số liệu với hiện tại → **ĐẠT / KHÔNG ĐẠT**. Không đụng vào dữ liệu đang dùng.
- *Tải về*: lưu bản sao lưu ra ngoài máy (nên làm định kỳ).

> Ai là super_admin? Nếu chưa có ai, **quản trị viên TaxFlow đầu tiên mở TaxAI** sẽ tự thành super_admin. Muốn đổi, vào TaxAI → Quản trị → Người dùng.
> Người bị TaxFlow thu quyền quản trị sẽ tự mất luôn quyền super_admin.

## Lớp 2 – Sao lưu cả hệ thống ra ngoài máy (script)

- **Windows**: bấm đúp `sao-luu-windows.bat`.
- **Mac**: chạy `bash scripts/sao-luu-may-chu.sh` (hoặc theo hướng dẫn đặt lên máy chủ).
- Kết quả nằm trong thư mục `backups` (hoặc thư mục bạn đặt `BACKUP_DIR` – nên đặt vào thư mục Google Drive/OneDrive đã đồng bộ):
  - `db-….sql.gz` – dữ liệu TaxFlow (khách hàng, hồ sơ, công việc…)
  - `files-….tgz` – file tài liệu
  - `taxai-….db.gz` – cơ sở dữ liệu TaxAI (bản chụp nhất quán)
  - `files-congcu-….tgz` – phần còn lại của công cụ
- Giữ 14 ngày.

## Khôi phục thật (khi máy hỏng / dữ liệu bị xóa nhầm)

### A. Chỉ TaxAI bị hỏng hoặc mất dữ liệu

1. Dừng TaxAI: `docker compose stop taxai`
2. **Khôi phục từ bản do TaxAI tự tạo** (nằm trong volume):
   - Xem danh sách: `docker compose run --rm taxai python -m tools_service.platform_ops.cli list`
   - Khôi phục thử (an toàn, không đụng dữ liệu): `docker compose run --rm taxai python -m tools_service.platform_ops.cli restore-test TÊN_BẢN`
   - Khôi phục thật: `docker compose run --rm taxai python -m tools_service.platform_ops.cli restore TÊN_BẢN --yes`
3. **Khôi phục từ bản đã sao lưu ra ngoài máy** (`taxai-….db.gz` trong thư mục `backups`): giải nén thành `taxai-….db` (Windows: 7-Zip; Mac/Linux: `gunzip`), rồi:
   `docker compose run --rm -v "$PWD/backups:/in" taxai python -m tools_service.platform_ops.cli restore /in/taxai-….db --yes`
4. Về cách hoạt động của lệnh `restore`:
   - Dữ liệu hiện tại **không bị mất**: được giữ lại cạnh đó với đuôi `.before-restore`.
   - Lệnh **từ chối** nếu bản sao lưu hỏng hoặc thiếu dữ liệu pháp luật; không có `--yes` thì chỉ giải thích, không làm gì.
5. Bật lại: `docker compose start taxai`. Nếu bản sao lưu cũ, cấu trúc tự được nâng cấp (và tự sao lưu trước).

> Các lệnh `docker compose …` ở trên chưa được thử trên máy có Docker thật (môi trường phát triển không có Docker); phần lõi (`cli backup/verify/restore-test/restore/export`) đã được kiểm thử tự động trên cơ sở dữ liệu thật. Lần đầu bạn nên thử mục "Khôi phục thử" trước.

### B. Mất cả hệ thống TaxFlow

Làm theo `HUONG-DAN-DAT-LEN-MAY-CHU.md` để cài lại, rồi nạp `db-….sql.gz` và `files-….tgz` (xem phần "Khôi phục" trong hướng dẫn đó), sau đó làm mục A cho TaxAI.

## Kiểm tra định kỳ (khuyến nghị mỗi tháng)

Một bản sao lưu chưa từng thử khôi phục thì chưa chắc dùng được. Vào **Tổng quan → Sao lưu → Khôi phục thử** với bản mới nhất, thấy **ĐẠT** là yên tâm.

## Cảnh báo bảo mật

Bản sao lưu chứa **tài khoản, lịch sử hỏi đáp và dữ liệu khách hàng**. Chỉ lưu ở nơi chỉ bạn truy cập được, đừng gửi qua chat/email công khai.
