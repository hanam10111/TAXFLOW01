#!/usr/bin/env bash
# Tạm dừng TaxFlow (dữ liệu được giữ nguyên). Chạy scripts/chay.sh để bật lại.
cd "$(dirname "$0")/.." && docker compose stop && echo "Đã dừng. Dữ liệu vẫn được giữ."
