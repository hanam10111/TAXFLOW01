#!/usr/bin/env bash
# TaxFlow – cài đặt / khởi động trên Mac hoặc Linux. Chạy lại bao nhiêu lần cũng an toàn.
set -e
cd "$(dirname "$0")/.."
API_PORT=$( (grep -E '^API_PORT=' .env 2>/dev/null || true) | cut -d= -f2- ); API_PORT=${API_PORT:-4000}

say() { printf '\n\033[1m%s\033[0m\n' "$1"; }
fail() { printf '\n\033[31m✗ %s\033[0m\n' "$1"; exit 1; }

command -v docker >/dev/null 2>&1 || fail "Chưa cài Docker. Hãy cài Docker Desktop (https://www.docker.com/products/docker-desktop/) rồi chạy lại. Xem HUONG-DAN-CAI-DAT.md."
docker info >/dev/null 2>&1 || fail "Docker chưa chạy. Mở ứng dụng Docker Desktop, đợi vài chục giây cho đến khi nó báo 'running', rồi chạy lại."

rand() { openssl rand -hex "$1" 2>/dev/null || head -c "$1" /dev/urandom | od -An -tx1 | tr -d ' \n'; }

if [ ! -f .env ] && docker volume ls -q | grep -qx "taxflow_pgdata"; then
  fail "Máy này ĐÃ có dữ liệu TaxFlow từ lần cài trước, nhưng thư mục này chưa có file .env cũ (chứa mật khẩu cơ sở dữ liệu). Hãy chép file .env từ thư mục TaxFlow cũ vào thư mục này rồi chạy lại. Xem mục 'Cài lại / cập nhật' trong HUONG-DAN-CAI-DAT.md."
fi
if [ ! -f .env ]; then
  say "Tạo file cấu hình .env (mật khẩu hệ thống được sinh ngẫu nhiên, bạn không cần nhớ)…"
  {
    echo "POSTGRES_PASSWORD=$(rand 16)"
    echo "JWT_SECRET=$(rand 32)"
    if [ -n "$TAXFLOW_DOMAIN" ]; then
      # Chạy trên máy chủ thật (scripts/may-chu.sh): HTTPS qua Caddy, chỉ Caddy được mở ra Internet.
      echo "DOMAIN=$TAXFLOW_DOMAIN"
      echo "APP_URL=https://$TAXFLOW_DOMAIN"
      echo "COMPOSE_PROFILES=server"
      echo "WEB_BIND=127.0.0.1"
      echo "TRUST_PROXY=2"
    else
      echo "APP_URL=http://localhost:3000"
    fi
  } > .env
  chmod 600 .env
else
  say "Đã có file .env – giữ nguyên."
fi

say "Khởi động hệ thống (lần đầu mất khoảng 5–15 phút để tải và dựng, các lần sau chỉ vài giây)…"
if ! docker compose up -d --build; then
  printf '\n\033[33m--- Nhật ký bước khởi tạo cơ sở dữ liệu (để tìm nguyên nhân) ---\033[0m\n'
  docker compose logs --no-color --tail 25 migrate 2>&1 || true
  if docker compose logs --no-color migrate 2>&1 | grep -qE "P1000|Authentication failed|password authentication failed"; then
    fail "Mật khẩu cơ sở dữ liệu trong file .env KHÔNG khớp với dữ liệu cũ trên máy. Hãy chép file .env từ thư mục TaxFlow cũ sang thư mục này rồi chạy lại (xem HUONG-DAN-CAI-DAT.md, mục 'Cài lại / cập nhật')."
  fi
  fail "Không khởi động được. Hãy chụp màn hình lỗi phía trên (cả phần nhật ký) để được hỗ trợ."
fi

say "Đang chờ hệ thống sẵn sàng…"
ok=0
for i in $(seq 1 90); do
  if curl -fs http://localhost:${API_PORT}/api/health >/dev/null 2>&1; then ok=1; break; fi
  sleep 2
done
[ "$ok" = 1 ] || fail "Hệ thống chưa sẵn sàng sau 3 phút. Chạy: docker compose logs api  để xem lý do."

NEEDS=$(curl -fs http://localhost:${API_PORT}/api/auth/setup/status | grep -o '"needsSetup":[a-z]*' | cut -d: -f2)
if [ "$NEEDS" = "true" ]; then
  say "Tạo tài khoản quản trị đầu tiên"
  read -r -p "Tên công ty / văn phòng kế toán của bạn: " ORG_NAME
  read -r -p "Họ và tên của bạn: " ADMIN_NAME
  read -r -p "Email dùng để đăng nhập: " ADMIN_EMAIL
  while true; do
    read -r -s -p "Mật khẩu (ít nhất 12 ký tự, có cả chữ và số): " ADMIN_PASSWORD; echo
    if [ "${#ADMIN_PASSWORD}" -ge 12 ] && echo "$ADMIN_PASSWORD" | grep -q '[A-Za-z]' && echo "$ADMIN_PASSWORD" | grep -q '[0-9]'; then break; fi
    echo "Mật khẩu chưa đủ mạnh, vui lòng nhập lại."
  done
  export ORG_NAME ADMIN_NAME ADMIN_EMAIL ADMIN_PASSWORD
  docker compose run --rm bootstrap || fail "Không tạo được tài khoản quản trị."
  unset ADMIN_PASSWORD
fi

SITE=$(grep -E '^APP_URL=' .env | cut -d= -f2-)
SITE=${SITE:-http://localhost:3000}
case "$SITE" in
  https://*) say "✓ XONG! Hệ thống chạy tại:  $SITE   (nếu chưa vào được, đợi khoảng 1 phút rồi tải lại)" ;;
  *) say "✓ XONG! Mở trình duyệt (Chrome/Edge/Safari) và vào địa chỉ:  $SITE"
     command -v open >/dev/null 2>&1 && open "$SITE" || command -v xdg-open >/dev/null 2>&1 && xdg-open "$SITE" || true ;;
esac
