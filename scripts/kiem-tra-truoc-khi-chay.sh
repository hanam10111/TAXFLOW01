#!/usr/bin/env bash
# Kiểm tra cấu hình TRƯỚC KHI đưa TaxFlow vào dùng thật: đọc file .env và báo ĐẠT / CẢNH BÁO / LỖI cho từng mục.
# Không gửi gì ra ngoài, không đổi gì. Mã thoát 1 nếu có LỖI.   Chạy:  bash scripts/kiem-tra-truoc-khi-chay.sh
cd "$(dirname "$0")/.."
ENVF=${TAXFLOW_ENV_FILE:-.env}
FAIL=0; WARN=0
ok()   { printf '  \033[32m✓ ĐẠT\033[0m      %s\n' "$1"; }
warn() { printf '  \033[33m⚠ CẢNH BÁO\033[0m %s\n' "$1"; WARN=$((WARN+1)); }
bad()  { printf '  \033[31m✗ LỖI\033[0m      %s\n' "$1"; FAIL=$((FAIL+1)); }
val()  { (grep -E "^$1=" "$ENVF" 2>/dev/null || true) | tail -1 | cut -d= -f2- | sed -E 's/^"(.*)"$/\1/; s/[[:space:]]+#.*$//'; }
[ -f "$ENVF" ] || { bad "Không thấy file $ENVF (chạy scripts/chay.sh hoặc scripts/may-chu.sh trước)."; exit 1; }
echo "Kiểm tra cấu hình ($ENVF)…"

echo "Bảo mật cơ bản"
perm=$(stat -c %a "$ENVF" 2>/dev/null || stat -f %Lp "$ENVF" 2>/dev/null)
case "$perm" in 600|400) ok "File .env chỉ chủ sở hữu đọc được ($perm).";; *) warn "File .env có quyền $perm – nên chạy: chmod 600 $ENVF";; esac
pw=$(val POSTGRES_PASSWORD); [ "${#pw}" -ge 16 ] && [ "$pw" != "taxflow" ] && ok "POSTGRES_PASSWORD đủ dài." || bad "POSTGRES_PASSWORD thiếu hoặc quá yếu (cần ≥16 ký tự, không dùng 'taxflow')."
jw=$(val JWT_SECRET); if [ "${#jw}" -ge 32 ] && ! echo "$jw" | grep -qiE 'change|example|secret|xxxx|test'; then ok "JWT_SECRET đủ dài và có vẻ ngẫu nhiên."; else bad "JWT_SECRET thiếu/quá ngắn/giống mẫu (cần ≥32 ký tự ngẫu nhiên: openssl rand -hex 32)."; fi
sr=$(val SELF_REGISTRATION); [ "$sr" = "1" ] && warn "SELF_REGISTRATION=1: người lạ tự đăng ký được tổ chức mới. Chỉ bật khi bán dịch vụ cho nhiều văn phòng và đã có SMTP." || ok "Tự đăng ký tổ chức đang TẮT (mặc định an toàn)."
mt=$(val METRICS_TOKEN); [ -z "$mt" ] && ok "Endpoint /api/metrics đang tắt." || { [ "${#mt}" -ge 16 ] && ok "METRICS_TOKEN đã đặt (≥16 ký tự)." || bad "METRICS_TOKEN quá ngắn (<16): endpoint sẽ tự tắt."; }

echo "Tên miền & HTTPS"
app=$(val APP_URL); dom=$(val DOMAIN)
case "$app" in https://*) ok "APP_URL dùng HTTPS ($app).";; http://localhost*|"") warn "APP_URL là địa chỉ nội bộ ($app) – dùng thật cần tên miền + HTTPS (scripts/may-chu.sh).";; *) bad "APP_URL ($app) không dùng HTTPS: cookie đăng nhập và mật khẩu đi qua mạng không mã hóa.";; esac
if [ -n "$dom" ]; then
  [ "$app" = "https://$dom" ] && ok "APP_URL khớp DOMAIN." || bad "APP_URL ($app) không khớp DOMAIN ($dom)."
  case "$(val COMPOSE_PROFILES)" in *server*) ok "Caddy (HTTPS tự động) được bật.";; *) warn "DOMAIN đặt nhưng COMPOSE_PROFILES chưa có 'server' → Caddy không chạy.";; esac
  [ "$(val WEB_BIND)" = "127.0.0.1" ] && ok "Cổng web chỉ mở nội bộ (chỉ Caddy ra Internet)." || warn "WEB_BIND chưa là 127.0.0.1: cổng 3000 có thể truy cập thẳng, không qua HTTPS."
  [ "$(val TRUST_PROXY)" = "2" ] && ok "TRUST_PROXY=2 (Caddy → web → api)." || warn "TRUST_PROXY nên là 2 khi đứng sau Caddy (nếu không, IP người dùng/giới hạn tốc độ sai)."
fi

echo "Email & lưu trữ"
[ -n "$(val SMTP_HOST)" ] && [ -n "$(val SMTP_FROM)" ] && ok "SMTP đã cấu hình ($(val SMTP_HOST))." || warn "Chưa cấu hình SMTP: email mời nhân viên, quên mật khẩu, báo cáo định kỳ KHÔNG gửi được (chỉ có thông báo trong ứng dụng)."
if [ "$(val STORAGE_DRIVER)" = "s3" ]; then
  [ -n "$(val S3_BUCKET)" ] && [ -n "$(val S3_ACCESS_KEY_ID)" ] && [ -n "$(val S3_SECRET_ACCESS_KEY)" ] && ok "Lưu trữ S3 đủ thông tin." || bad "STORAGE_DRIVER=s3 nhưng thiếu S3_BUCKET / S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY."
else warn "Tệp khách hàng lưu trên ổ đĩa máy chủ (volume Docker) – phải có sao lưu ra ngoài máy (xem mục sao lưu bên dưới)."; fi

echo "Sao lưu & vận hành"
if command -v crontab >/dev/null 2>&1 && crontab -l 2>/dev/null | grep -q "sao-luu-may-chu"; then ok "Đã có lịch sao lưu tự động (cron)."; else warn "Chưa thấy lịch sao lưu tự động (cron). Xem HUONG-DAN-DAT-LEN-MAY-CHU.md mục sao lưu."; fi
bd=$(val BACKUP_DIR); [ -z "$bd" ] && warn "BACKUP_DIR chưa đặt: bản sao lưu nằm cùng máy chủ (./backups). Hãy đặt BACKUP_DIR vào thư mục đồng bộ ra ngoài hoặc tải về định kỳ." || ok "BACKUP_DIR đã đặt ($bd)."
free_gb=$(df -Pk . 2>/dev/null | awk 'NR==2 {printf "%d", $4/1048576}'); [ -n "$free_gb" ] && { [ "$free_gb" -ge 10 ] && ok "Ổ đĩa còn ${free_gb} GB trống." || warn "Ổ đĩa chỉ còn ${free_gb} GB trống (nên ≥10 GB)."; }
[ -n "$(val ERROR_WEBHOOK_URL)" ] && ok "Cảnh báo lỗi 5xx qua webhook đã bật." || warn "Chưa đặt ERROR_WEBHOOK_URL: lỗi máy chủ chỉ có trong nhật ký, không ai được báo (khuyến nghị đặt, và thêm giám sát uptime ngoài như UptimeRobot trỏ tới /api/health/ready)."

echo "Bán dịch vụ (chỉ quan trọng khi SELF_REGISTRATION=1 hoặc bạn thu tiền khách)"
if [ "$(val SELF_REGISTRATION)" = "1" ]; then
  miss=""; for k in LEGAL_COMPANY_NAME LEGAL_ADDRESS SUPPORT_EMAIL SUPPORT_HOURS SLA_UPTIME_TARGET LEGAL_SUBPROCESSORS; do [ -n "$(val $k)" ] || miss="$miss $k"; done
  [ -z "$miss" ] && ok "Đã khai báo thông tin đơn vị cho điều khoản/chính sách." || bad "Mở tự đăng ký nhưng thiếu thông tin pháp lý:$miss (điều khoản hiển thị cho khách sẽ có chỗ trống)."
  [ "$(val LEGAL_REVIEWED)" = "1" ] && ok "LEGAL_REVIEWED=1 (đã có luật sư rà soát)." || bad "Văn bản pháp lý mới là BẢN MẪU chưa rà soát (LEGAL_REVIEWED≠1). Nhờ luật sư rà soát rồi đặt LEGAL_REVIEWED=1."
  { [ -n "$(val BILLING_BANK_NAME)" ] && [ -n "$(val BILLING_BANK_ACCOUNT)" ] && [ -n "$(val BILLING_BANK_HOLDER)" ]; } && ok "Đã khai báo tài khoản nhận chuyển khoản." || warn "Chưa khai báo BILLING_BANK_NAME/ACCOUNT/HOLDER: khách không biết chuyển tiền vào đâu."
else ok "Không mở tự đăng ký – bỏ qua kiểm tra pháp lý/thu tiền."; fi

echo
if [ "$FAIL" -gt 0 ]; then printf '\033[31mKẾT QUẢ: KHÔNG ĐẠT – %s lỗi, %s cảnh báo. Sửa lỗi trước khi dùng thật.\033[0m\n' "$FAIL" "$WARN"; exit 1; fi
printf '\033[32mKẾT QUẢ: ĐẠT\033[0m – 0 lỗi, %s cảnh báo (cảnh báo là khuyến nghị, tự cân nhắc).\n' "$WARN"
