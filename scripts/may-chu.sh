#!/usr/bin/env bash
# TaxFlow – cài đặt trên MÁY CHỦ THẬT (Ubuntu/Debian) để cả team truy cập qua tên miền + HTTPS.
# Chạy:  sudo bash scripts/may-chu.sh
set -e
cd "$(dirname "$0")/.."

say() { printf '\n\033[1m%s\033[0m\n' "$1"; }
fail() { printf '\n\033[31m✗ %s\033[0m\n' "$1"; exit 1; }

[ "$(id -u)" = 0 ] || fail "Hãy chạy bằng quyền quản trị:  sudo bash scripts/may-chu.sh"

if ! command -v docker >/dev/null 2>&1; then
  say "Chưa có Docker – đang cài (khoảng 1–2 phút)…"
  curl -fsSL https://get.docker.com | sh || fail "Cài Docker không thành công. Xem HUONG-DAN-DAT-LEN-MAY-CHU.md."
fi
docker compose version >/dev/null 2>&1 || fail "Docker đã cài nhưng thiếu 'docker compose'. Cài gói docker-compose-plugin rồi chạy lại."

# Máy chủ nhỏ (< 3,5 GB RAM) dễ hết bộ nhớ khi dựng web lần đầu → thêm 2 GB bộ nhớ ảo nếu chưa có.
MEM_KB=$(awk '/MemTotal/ {print $2}' /proc/meminfo)
if [ "$MEM_KB" -lt 3500000 ] && [ "$(awk '/SwapTotal/ {print $2}' /proc/meminfo)" = "0" ] && [ ! -f /swapfile ]; then
  say "RAM ít (< 3,5 GB) → tạo 2 GB bộ nhớ ảo để việc dựng không bị treo…"
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile \
    && (grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab) || echo "(Không tạo được bộ nhớ ảo, bỏ qua.)"
fi

if [ -f .env ] && grep -q '^DOMAIN=' .env; then
  say "Đã có cấu hình máy chủ trong .env (tên miền: $(grep '^DOMAIN=' .env | cut -d= -f2-)) – giữ nguyên."
else
  [ -f .env ] && fail "Đã có file .env của bản cài trên máy cá nhân. Xoá nó (nếu chưa có dữ liệu quan trọng) rồi chạy lại."
  say "Nhập tên miền sẽ dùng cho hệ thống (ví dụ: taxflow.congty.vn)."
  echo "Trước đó bạn phải trỏ tên miền này về địa chỉ IP của máy chủ (bản ghi A) – xem HUONG-DAN-DAT-LEN-MAY-CHU.md."
  while true; do
    read -r -p "Tên miền: " TAXFLOW_DOMAIN
    TAXFLOW_DOMAIN=$(echo "$TAXFLOW_DOMAIN" | tr 'A-Z' 'a-z' | sed -E 's#^https?://##; s#/.*$##; s/[[:space:]]//g')
    echo "$TAXFLOW_DOMAIN" | grep -Eq '^([a-z0-9-]+\.)+[a-z]{2,}$' && break
    echo "Tên miền chưa đúng dạng (ví dụ: taxflow.congty.vn), vui lòng nhập lại."
  done
  DNS_IP=$(getent hosts "$TAXFLOW_DOMAIN" | awk '{print $1; exit}')
  MY_IP=$(curl -fs --max-time 6 https://api.ipify.org 2>/dev/null || true)
  if [ -z "$DNS_IP" ]; then
    printf '\033[33m⚠ Tên miền %s chưa trỏ về đâu cả (DNS chưa cập nhật). Không có DNS thì không xin được HTTPS.\033[0m\n' "$TAXFLOW_DOMAIN"
  elif [ -n "$MY_IP" ] && [ "$DNS_IP" != "$MY_IP" ]; then
    printf '\033[33m⚠ Tên miền đang trỏ tới %s nhưng máy chủ này có IP %s. Kiểm tra lại bản ghi A.\033[0m\n' "$DNS_IP" "$MY_IP"
  else
    echo "✓ Tên miền đã trỏ đúng về máy chủ ($DNS_IP)."
  fi
  read -r -p "Vẫn tiếp tục? (gõ y rồi Enter để tiếp tục, phím khác để dừng): " GO
  [ "$GO" = "y" ] || [ "$GO" = "Y" ] || fail "Đã dừng. Chỉnh DNS xong chạy lại lệnh này."
  export TAXFLOW_DOMAIN
fi

command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active" && { ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw allow 443/udp >/dev/null; echo "(Đã mở cổng 80/443 trên tường lửa ufw.)"; }

exec bash scripts/chay.sh
