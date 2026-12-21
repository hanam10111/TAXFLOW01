#!/usr/bin/env bash
# Sao lưu TOÀN BỘ dữ liệu TaxFlow (cơ sở dữ liệu + file tài liệu) ra thư mục ./backups, giữ 14 ngày.
# Chạy tay:  bash scripts/sao-luu-may-chu.sh      Tự động mỗi đêm: xem HUONG-DAN-DAT-LEN-MAY-CHU.md
set -eo pipefail
cd "$(dirname "$0")/.."
# Thư mục lưu bản sao lưu: mặc định ./backups; đặt BACKUP_DIR=... trong .env để lưu thẳng vào thư mục Google Drive / OneDrive đã đồng bộ.
if [ -z "$BACKUP_DIR" ] && [ -f .env ]; then BACKUP_DIR=$(grep -E '^BACKUP_DIR=' .env | cut -d= -f2- || true); fi
BACKUP_DIR=${BACKUP_DIR:-backups}
TS=$(date +%Y%m%d-%H%M%S)
mkdir -p "$BACKUP_DIR"
docker compose exec -T postgres pg_dump -U taxflow taxflow | gzip > "$BACKUP_DIR/db-$TS.sql.gz"
docker run --rm -v taxflow_files:/data:ro -v "$(cd "$BACKUP_DIR" && pwd):/out" alpine tar czf "/out/files-$TS.tgz" -C /data .
# Dữ liệu TaxAI (flashcard, lịch sử hỏi đáp...) — bỏ qua thư mục "jobs" vì kết quả công cụ chỉ là tạm thời.
# CSDL TaxAI (SQLite) đang được dùng nên KHÔNG chép thẳng tệp: xuất một bản chụp nhất quán rồi nén (khôi phục: xem HUONG-DAN-SAO-LUU-KHOI-PHUC.md).
if docker compose exec -T taxai python -m tools_service.platform_ops.cli export /data/tools/taxai/export.db >/dev/null 2>&1; then
  docker compose cp taxai:/data/tools/taxai/export.db "$BACKUP_DIR/taxai-$TS.db" && gzip -f "$BACKUP_DIR/taxai-$TS.db"
  docker compose exec -T taxai rm -f /data/tools/taxai/export.db
else
  echo "⚠ Không xuất được CSDL TaxAI (dịch vụ taxai có đang chạy không?) – bỏ qua phần này." >&2
fi
docker volume inspect taxflow_toolsdata >/dev/null 2>&1 && docker run --rm -v taxflow_toolsdata:/data:ro -v "$(cd "$BACKUP_DIR" && pwd):/out" alpine tar czf "/out/files-congcu-$TS.tgz" --exclude=./jobs --exclude=./taxai/backups --exclude=./taxai/taxai.db --exclude=./taxai/taxai.db-wal --exclude=./taxai/taxai.db-shm --exclude=./taxai/export.db -C /data . || true
find "$BACKUP_DIR" -type f \( -name 'db-*' -o -name 'files-*' -o -name 'taxai-*' \) -mtime +14 -delete
echo "✓ Đã sao lưu: $BACKUP_DIR/db-$TS.sql.gz và $BACKUP_DIR/files-$TS.tgz"
