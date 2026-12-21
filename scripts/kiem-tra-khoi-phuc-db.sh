#!/usr/bin/env bash
# Diễn tập KHÔI PHỤC cơ sở dữ liệu: sao lưu (pg_dump) → khôi phục vào một CSDL tạm → so số dòng từng bảng → xóa CSDL tạm.
# KHÔNG đụng vào dữ liệu đang dùng (CSDL nguồn chỉ được đọc). Kết quả: ĐẠT (mọi bảng khớp) hoặc KHÔNG ĐẠT (liệt kê bảng lệch), mã thoát 0/1.
#
# Trên máy chủ chạy Docker:   bash scripts/kiem-tra-khoi-phuc-db.sh --docker
# Trên máy có sẵn Postgres:   PGHOST=localhost PGUSER=taxflow PGPASSWORD=... bash scripts/kiem-tra-khoi-phuc-db.sh [tên_csdl_nguồn]
set -eo pipefail
cd "$(dirname "$0")/.."
MODE=local; if [ "$1" = "--docker" ]; then MODE=docker; shift; fi
SRC=${1:-taxflow}; TMPDB="taxflow_restore_check_$(date +%s)"
if [ "$MODE" = docker ]; then
  run() { docker compose exec -T postgres "$@"; }
  USERARG=(-U taxflow)
else
  run() { "$@"; }
  USERARG=()
fi
psqlq() { run psql "${USERARG[@]}" -d "$1" -At -v ON_ERROR_STOP=1 -c "$2"; }
cleanup() { run psql "${USERARG[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$TMPDB\"" >/dev/null 2>&1 || true; rm -f "${DUMP:-}" 2>/dev/null || true; }
trap cleanup EXIT
DUMP=$(mktemp)
echo "1/4 Sao lưu CSDL '$SRC' (chỉ đọc)…"
run pg_dump "${USERARG[@]}" -d "$SRC" --no-owner --no-privileges > "$DUMP"
echo "    kích thước bản sao lưu: $(du -h "$DUMP" | cut -f1)"
echo "2/4 Khôi phục vào CSDL tạm '$TMPDB'…"
psqlq postgres "CREATE DATABASE \"$TMPDB\"" >/dev/null
run psql "${USERARG[@]}" -d "$TMPDB" -q -v ON_ERROR_STOP=1 < "$DUMP" >/dev/null
echo "3/4 So số dòng từng bảng…"
TABLES=$(psqlq "$SRC" "SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY 1")
BAD=0; N=0; TOTAL=0
while read -r t; do
  [ -z "$t" ] && continue
  a=$(psqlq "$SRC" "SELECT count(*) FROM \"$t\""); b=$(psqlq "$TMPDB" "SELECT count(*) FROM \"$t\"" 2>/dev/null || echo "THIẾU")
  N=$((N+1)); TOTAL=$((TOTAL+a))
  if [ "$a" != "$b" ]; then echo "    ✗ $t: nguồn=$a, bản khôi phục=$b"; BAD=$((BAD+1)); fi
done <<< "$TABLES"
echo "4/4 Dọn CSDL tạm…"
if [ "$BAD" -eq 0 ]; then echo "KẾT QUẢ: ĐẠT – $N bảng, $TOTAL dòng, mọi bảng khớp sau khi khôi phục."; else echo "KẾT QUẢ: KHÔNG ĐẠT – $BAD/$N bảng lệch."; exit 1; fi
