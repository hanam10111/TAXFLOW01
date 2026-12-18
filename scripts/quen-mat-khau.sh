#!/usr/bin/env bash
# Đặt lại mật khẩu khi quên. Dữ liệu không bị ảnh hưởng.
set -e
cd "$(dirname "$0")/.."
fail() { printf '\n\033[31m✗ %s\033[0m\n' "$1"; exit 1; }
command -v docker >/dev/null 2>&1 || fail "Chưa cài Docker."
docker info >/dev/null 2>&1 || fail "Docker chưa chạy. Mở Docker Desktop, đợi 'running', rồi chạy lại."
[ -f .env ] || fail "Không thấy file .env – bạn đang đứng trong đúng thư mục TaxFlow chưa?"
read -r -p "Email của tài khoản cần đặt lại mật khẩu: " ADMIN_EMAIL
while true; do
  read -r -s -p "Mật khẩu MỚI (ít nhất 10 ký tự, có cả chữ và số): " NEW_PASSWORD; echo
  read -r -s -p "Nhập lại mật khẩu mới: " AGAIN; echo
  [ "$NEW_PASSWORD" = "$AGAIN" ] || { echo "Hai lần nhập không giống nhau."; continue; }
  if [ "${#NEW_PASSWORD}" -ge 10 ] && echo "$NEW_PASSWORD" | grep -q '[A-Za-z]' && echo "$NEW_PASSWORD" | grep -q '[0-9]'; then break; fi
  echo "Mật khẩu chưa đủ mạnh, vui lòng nhập lại."
done
export ADMIN_EMAIL NEW_PASSWORD
docker compose run --rm reset-password || fail "Không đặt lại được (xem thông báo phía trên)."
printf '\n\033[1m✓ Xong. Mở http://localhost:3000 và đăng nhập bằng mật khẩu mới.\033[0m\n'
