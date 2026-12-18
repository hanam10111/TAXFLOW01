# TaxFlow - sao luu toan bo du lieu (co so du lieu + file tai lieu) ra thu muc "backups", giu 14 ngay.
# Continue: tránh Windows PowerShell 5.1 coi chữ ghi ra stderr của docker là lỗi; mã thoát được kiểm tra thủ công.
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Set-Location (Join-Path $PSScriptRoot '..')
function Fail($t) { Write-Host ""; Write-Host "✗ $t" -ForegroundColor Red; exit 1 }

# Thư mục lưu bản sao lưu: mặc định "backups"; đặt BACKUP_DIR=... trong .env để lưu thẳng vào thư mục Google Drive / OneDrive đã đồng bộ.
$dir = $env:BACKUP_DIR
if (-not $dir -and (Test-Path .env)) { $m = Select-String -Path .env -Pattern '^BACKUP_DIR=(.+)$' | Select-Object -First 1; if ($m) { $dir = $m.Matches[0].Groups[1].Value.Trim().Trim('"') } }
if (-not $dir) { $dir = 'backups' }

docker info *> $null
if ($LASTEXITCODE -ne 0) { Fail "Docker chưa chạy. Mở Docker Desktop rồi chạy lại." }
$ts = Get-Date -Format 'yyyyMMdd-HHmmss'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$dirFull = (Resolve-Path $dir).Path

docker compose exec -T postgres sh -c "pg_dump -U taxflow taxflow | gzip > /tmp/db.sql.gz"
if ($LASTEXITCODE -ne 0) { Fail "Không sao lưu được cơ sở dữ liệu (hệ thống có đang chạy không?)." }
docker compose cp postgres:/tmp/db.sql.gz (Join-Path $dirFull "db-$ts.sql.gz")
if ($LASTEXITCODE -ne 0) { Fail "Không lấy được file sao lưu ra khỏi Docker." }
docker run --rm -v taxflow_files:/data:ro -v "${dirFull}:/out" alpine tar czf "/out/files-$ts.tgz" -C /data .
if ($LASTEXITCODE -ne 0) { Fail "Không sao lưu được file tài liệu." }

Get-ChildItem $dirFull -File | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-14) } | Remove-Item -Force
docker volume inspect taxflow_toolsdata *> $null
if ($LASTEXITCODE -eq 0) {
  # CSDL TaxAI (SQLite) đang được dùng nên không chép thẳng tệp: xuất bản chụp nhất quán rồi nén.
  docker compose exec -T taxai python -m tools_service.platform_ops.cli export /data/tools/taxai/export.db *> $null
  if ($LASTEXITCODE -eq 0) {
    docker compose cp taxai:/data/tools/taxai/export.db (Join-Path $dirFull "taxai-$ts.db")
    docker compose exec -T taxai rm -f /data/tools/taxai/export.db
  } else { Write-Host "! Không xuất được CSDL TaxAI (dịch vụ taxai có đang chạy không?) - bỏ qua phần này." -ForegroundColor Yellow }
  docker run --rm -v taxflow_toolsdata:/data:ro -v "${dirFull}:/out" alpine tar czf "/out/files-congcu-$ts.tgz" --exclude=./jobs --exclude=./taxai/backups --exclude=./taxai/taxai.db --exclude=./taxai/taxai.db-wal --exclude=./taxai/taxai.db-shm --exclude=./taxai/export.db -C /data .
}
Write-Host ""; Write-Host "✓ Đã sao lưu vào thư mục $dirFull : db-$ts.sql.gz và files-$ts.tgz" -ForegroundColor Green
Write-Host "  Nếu thư mục này chưa nằm trong Google Drive/OneDrive, hãy chép nó sang ổ USB hoặc đám mây để an toàn nếu máy tính hỏng."
