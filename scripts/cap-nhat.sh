#!/usr/bin/env bash
# Cập nhật TaxFlow lên bản mới AN TOÀN: sao lưu dữ liệu + chụp mã nguồn hiện tại → giải nén bản mới → khởi động lại → kiểm tra sức khỏe.
# Nếu bản mới không khởi động được, TỰ ĐỘNG quay lại bản cũ (mã nguồn). Dữ liệu cũ vẫn có sẵn bản sao lưu để khôi phục tay (scripts/hoan-tac.sh).
# Dùng:  bash scripts/cap-nhat.sh /đường/dẫn/TaxFlow-ban-moi.zip
set -eo pipefail
cd "$(dirname "$0")/.."
API_PORT=$( (grep -E '^API_PORT=' .env 2>/dev/null || true) | cut -d= -f2- ); API_PORT=${API_PORT:-4000}
say() { printf '\n\033[1m%s\033[0m\n' "$1"; }
fail() { printf '\n\033[31m✗ %s\033[0m\n' "$1"; exit 1; }
ZIP="$1"
[ -n "$ZIP" ] && [ -f "$ZIP" ] || fail "Cách dùng:  bash scripts/cap-nhat.sh /đường/dẫn/TaxFlow-ban-moi.zip"
[ -f .env ] || fail "Không thấy file .env trong thư mục này – hãy chạy script từ thư mục cài đặt TaxFlow đang chạy."
command -v unzip >/dev/null 2>&1 || fail "Thiếu lệnh unzip (cài: apt-get install -y unzip)."
if [ -z "$BACKUP_DIR" ]; then BACKUP_DIR=$(grep -E '^BACKUP_DIR=' .env | cut -d= -f2- || true); fi
BACKUP_DIR=${BACKUP_DIR:-backups}
TS=$(date +%Y%m%d-%H%M%S); SNAP="backups/phien-ban/$TS"
mkdir -p "$SNAP"; chmod 700 backups/phien-ban "$SNAP"

say "1/5 Sao lưu dữ liệu hiện tại (cơ sở dữ liệu + tệp)…"
bash scripts/sao-luu-may-chu.sh || fail "Sao lưu không thành công – DỪNG, chưa thay đổi gì."
LAST_DB=$(ls -t "$BACKUP_DIR"/db-*.sql.gz 2>/dev/null | head -1)
[ -n "$LAST_DB" ] || fail "Không tìm thấy bản sao lưu cơ sở dữ liệu vừa tạo – DỪNG."
cp "$LAST_DB" "$SNAP/db.sql.gz"

say "2/5 Chụp mã nguồn phiên bản đang chạy (để quay lại khi cần)…"
cp .env "$SNAP/env"; chmod 600 "$SNAP/env"
tar czf "$SNAP/ma-nguon.tgz" --exclude=./backups --exclude=./node_modules --exclude=./.git --exclude='./apps/*/node_modules' --exclude='./apps/*/.next' --exclude='./apps/*/dist' --exclude=./.env .
echo "    đã lưu tại $SNAP"

say "3/5 Giải nén bản mới (giữ nguyên .env và dữ liệu)…"
TMP=$(mktemp -d)
unzip -q -o "$ZIP" -d "$TMP" || { rm -rf "$TMP"; fail "Không giải nén được tệp zip."; }
TOP="$TMP"; [ "$(ls -A "$TMP" | wc -l)" = 1 ] && [ -d "$TMP/$(ls -A "$TMP")" ] && TOP="$TMP/$(ls -A "$TMP")"
[ -f "$TOP/docker-compose.yml" ] || { rm -rf "$TMP"; fail "Tệp zip không phải bản cài đặt TaxFlow (thiếu docker-compose.yml) – DỪNG, chưa thay đổi gì."; }
cp -a "$TOP"/. .
cp "$SNAP/env" .env   # bảo đảm .env cũ không bị ghi đè
rm -rf "$TMP"

say "4/5 Khởi động bản mới…"
bash scripts/chay.sh </dev/null || BAD=1

say "5/5 Kiểm tra sức khỏe…"
OK=0
if [ -z "$BAD" ]; then for i in $(seq 1 60); do if curl -fs http://localhost:${API_PORT}/api/health >/dev/null 2>&1; then OK=1; break; fi; sleep 2; done; fi
if [ "$OK" = 1 ]; then
  say "✓ Cập nhật XONG. Bản cũ được giữ ở $SNAP (xóa thư mục này khi đã yên tâm)."
  exit 0
fi
printf '\n\033[33m⚠ Bản mới không khởi động được – đang quay lại bản cũ…\033[0m\n'
bash scripts/hoan-tac.sh "$TS" || fail "Quay lại bản cũ cũng không thành công. Xem docker compose logs api và HUONG-DAN-DAT-LEN-MAY-CHU.md."
fail "Đã quay lại bản cũ. Bản mới chưa dùng được – gửi nhật ký: docker compose logs --tail=100 api migrate"
