#!/usr/bin/env bash
# Quay lại phiên bản TaxFlow trước khi cập nhật (do scripts/cap-nhat.sh chụp sẵn).
#   bash scripts/hoan-tac.sh                 liệt kê các điểm quay lại
#   bash scripts/hoan-tac.sh 20261221-093000      quay lại MÃ NGUỒN (dữ liệu giữ nguyên)
#   bash scripts/hoan-tac.sh 20261221-093000 --db  quay lại cả CƠ SỞ DỮ LIỆU (MẤT dữ liệu nhập sau thời điểm đó – có hỏi xác nhận)
set -eo pipefail
cd "$(dirname "$0")/.."
API_PORT=$( (grep -E '^API_PORT=' .env 2>/dev/null || true) | cut -d= -f2- ); API_PORT=${API_PORT:-4000}
say() { printf '\n\033[1m%s\033[0m\n' "$1"; }
fail() { printf '\n\033[31m✗ %s\033[0m\n' "$1"; exit 1; }
TS="$1"; WITHDB=0; [ "$2" = "--db" ] && WITHDB=1
if [ -z "$TS" ]; then
  echo "Các điểm quay lại hiện có:"; ls -1 backups/phien-ban 2>/dev/null | sort -r | head -20 || true
  echo; echo "Dùng:  bash scripts/hoan-tac.sh <mã_thời_điểm> [--db]"; exit 0
fi
SNAP="backups/phien-ban/$TS"
[ -f "$SNAP/ma-nguon.tgz" ] || fail "Không có điểm quay lại '$TS' (chạy không tham số để xem danh sách)."

if [ "$WITHDB" = 1 ]; then
  [ -f "$SNAP/db.sql.gz" ] || fail "Điểm quay lại này không có bản sao lưu cơ sở dữ liệu."
  echo "CẢNH BÁO: sẽ XÓA cơ sở dữ liệu hiện tại và thay bằng bản sao lưu lúc $TS."
  echo "Mọi dữ liệu nhập SAU thời điểm đó sẽ MẤT (bản hiện tại được giữ lại ở backups/truoc-hoan-tac-*.sql.gz)."
  if [ "$HOANTAC_YES" != "1" ]; then read -r -p "Gõ  DONG Y  để tiếp tục: " A; [ "$A" = "DONG Y" ] || fail "Đã hủy, chưa thay đổi gì."; fi
  mkdir -p backups
  say "Lưu bản cơ sở dữ liệu hiện tại trước khi thay…"
  docker compose exec -T postgres pg_dump -U taxflow taxflow | gzip > "backups/truoc-hoan-tac-$(date +%Y%m%d-%H%M%S).sql.gz"
fi

say "Khôi phục mã nguồn từ $SNAP…"
TMP=$(mktemp -d); tar xzf "$SNAP/ma-nguon.tgz" -C "$TMP"
for d in apps packages docs deploy; do [ -d "$TMP/$d" ] && { rm -rf "./$d"; cp -a "$TMP/$d" "./$d"; }; done
cp -a "$TMP"/. . 2>/dev/null || true
rm -rf "$TMP"

if [ "$WITHDB" = 1 ]; then
  say "Khôi phục cơ sở dữ liệu…"
  docker compose stop api web >/dev/null 2>&1 || true
  docker compose exec -T postgres psql -U taxflow -d postgres -qc "DROP DATABASE IF EXISTS taxflow WITH (FORCE)" -c "CREATE DATABASE taxflow"
  gunzip -c "$SNAP/db.sql.gz" | docker compose exec -T postgres psql -U taxflow -d taxflow -q -v ON_ERROR_STOP=1 >/dev/null
fi

say "Dựng và khởi động lại phiên bản cũ…"
docker compose up -d --build
for i in $(seq 1 60); do curl -fs http://localhost:${API_PORT}/api/health >/dev/null 2>&1 && { say "✓ Đã quay lại phiên bản $TS và hệ thống đang chạy."; exit 0; }; sleep 2; done
fail "Đã khôi phục mã nguồn nhưng hệ thống chưa lên. Nếu lỗi liên quan cơ sở dữ liệu, chạy lại với --db. Xem: docker compose logs --tail=100 api"
