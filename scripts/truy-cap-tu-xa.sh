#!/usr/bin/env bash
# TaxFlow - bật/tắt truy cập từ xa (dùng máy tính cá nhân làm máy chủ qua Cloudflare Tunnel).
set -e
cd "$(dirname "$0")/.."
fail() { printf '\n\033[31m✗ %s\033[0m\n' "$1"; exit 1; }
say() { printf '\n\033[1m%s\033[0m\n' "$1"; }
setkey() { # setkey KEY VALUE  (VALUE rỗng = xoá dòng)
  grep -v "^$1=" .env > .env.tmp || true
  [ -n "$2" ] && echo "$1=$2" >> .env.tmp
  mv .env.tmp .env; chmod 600 .env
}
[ -f .env ] || fail "Chưa cài TaxFlow trên máy này. Hãy chạy cai-dat-mac.command trước, đăng nhập được ở http://localhost:3000 rồi quay lại."
docker info >/dev/null 2>&1 || fail "Docker chưa chạy. Mở Docker Desktop, đợi nó báo 'running', rồi chạy lại."

echo; echo "  1 = BẬT truy cập từ xa (cả team vào bằng tên miền)"; echo "  2 = TẮT (quay về chỉ dùng trên máy này, http://localhost:3000)"
read -r -p "Chọn 1 hoặc 2: " C
if [ "$C" = "1" ]; then
  while true; do
    read -r -p "Tên miền con đã tạo ở Cloudflare (ví dụ taxflow.tencongty.com): " D
    D=$(echo "$D" | tr 'A-Z' 'a-z' | sed -E 's#^https?://##; s#/.*$##; s/[[:space:]]//g')
    echo "$D" | grep -Eq '^([a-z0-9-]+\.)+[a-z]{2,}$' && break
    echo "Tên miền chưa đúng dạng, vui lòng nhập lại."
  done
  read -r -p "Dán token của tunnel (chuỗi dài bắt đầu bằng eyJ...): " T
  T2=$(echo "$T" | grep -oE 'eyJ[A-Za-z0-9_=.-]+' | head -1); [ -n "$T2" ] && T="$T2"
  [ "${#T}" -ge 40 ] || fail "Token quá ngắn, có vẻ chưa dán đúng. Xem HUONG-DAN-DUNG-MAY-TINH-CA-NHAN.md, bước 3."
  setkey APP_URL "https://$D"; setkey COMPOSE_PROFILES tunnel; setkey TRUST_PROXY 2; setkey TUNNEL_TOKEN "$T"
  say "Áp dụng cấu hình…"
  docker compose up -d || fail "Không áp dụng được cấu hình. Chụp màn hình lỗi để được hỗ trợ."
  sleep 12
  say "Trạng thái kết nối tới Cloudflare (tìm dòng 'Registered tunnel connection'):"
  docker compose logs --no-color --tail 12 cloudflared || true
  say "✓ Đã bật. Mở https://$D bằng điện thoại (tắt Wi-Fi, dùng 4G) để thử. Từ giờ KHÔNG đăng nhập bằng localhost nữa."
elif [ "$C" = "2" ]; then
  docker compose --profile tunnel rm -sf cloudflared >/dev/null 2>&1 || true
  setkey APP_URL http://localhost:3000; setkey COMPOSE_PROFILES ""; setkey TRUST_PROXY ""; setkey TUNNEL_TOKEN ""
  docker compose up -d
  say "✓ Đã tắt truy cập từ xa. Dùng lại địa chỉ http://localhost:3000"
else fail "Bạn chưa chọn 1 hoặc 2."; fi
