# TaxFlow - bat/tat truy cap tu xa (dung may tinh ca nhan lam may chu qua Cloudflare Tunnel).
# Continue: tránh Windows PowerShell 5.1 coi chữ ghi ra stderr của docker là lỗi; mã thoát được kiểm tra thủ công.
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Set-Location (Join-Path $PSScriptRoot '..')

function Say($t) { Write-Host ""; Write-Host $t -ForegroundColor Cyan }
function Fail($t) { Write-Host ""; Write-Host "✗ $t" -ForegroundColor Red; exit 1 }
function SetEnvKey($key, $val) {
  $lines = @(); if (Test-Path .env) { $lines = @(Get-Content .env -Encoding UTF8 | Where-Object { $_ -notmatch "^$key=" }) }
  if ($null -ne $val) { $lines += "$key=$val" }
  [System.IO.File]::WriteAllLines((Join-Path (Get-Location) '.env'), $lines, (New-Object System.Text.UTF8Encoding($false)))
}

if (-not (Test-Path .env)) { Fail "Chưa cài TaxFlow trên máy này. Hãy chạy cai-dat-windows.bat trước, đăng nhập được ở http://localhost:3000 rồi quay lại." }
docker info *> $null
if ($LASTEXITCODE -ne 0) { Fail "Docker chưa chạy. Mở Docker Desktop, đợi nó báo 'Engine running', rồi chạy lại." }

Write-Host ""
Write-Host "  1 = BẬT truy cập từ xa (cả team vào bằng tên miền)"
Write-Host "  2 = TẮT (quay về chỉ dùng trên máy này, http://localhost:3000)"
$c = Read-Host "Chọn 1 hoặc 2"

if ($c -eq '1') {
  Say "Nhập tên miền con đã tạo ở Cloudflare (ví dụ: taxflow.tencongty.com)"
  while ($true) {
    $d = (Read-Host "Tên miền").Trim().ToLower() -replace '^https?://', '' -replace '/.*$', ''
    if ($d -match '^([a-z0-9-]+\.)+[a-z]{2,}$') { break }
    Write-Host "Tên miền chưa đúng dạng, vui lòng nhập lại." -ForegroundColor Yellow
  }
  Say "Dán 'token' của tunnel (chuỗi rất dài bắt đầu bằng eyJ... lấy ở Cloudflare). Dán xong nhấn Enter."
  $t = (Read-Host "Token").Trim()
  $mt = [regex]::Match($t, 'eyJ[A-Za-z0-9_=.\-]+')
  if ($mt.Success) { $t = $mt.Value }
  if ($t.Length -lt 40) { Fail "Token quá ngắn, có vẻ chưa dán đúng. Xem HUONG-DAN-DUNG-MAY-TINH-CA-NHAN.md, bước 3." }
  SetEnvKey 'APP_URL' "https://$d"
  SetEnvKey 'COMPOSE_PROFILES' 'tunnel'
  SetEnvKey 'TRUST_PROXY' '2'
  SetEnvKey 'TUNNEL_TOKEN' $t
  Say "Áp dụng cấu hình…"
  docker compose up -d
  if ($LASTEXITCODE -ne 0) { Fail "Không áp dụng được cấu hình. Chụp màn hình lỗi để được hỗ trợ." }
  Start-Sleep -Seconds 12
  Say "Trạng thái kết nối tới Cloudflare (tìm dòng 'Registered tunnel connection'):"
  docker compose logs --no-color --tail 12 cloudflared
  Say "✓ Đã bật. Hãy mở  https://$d  bằng điện thoại (tắt Wi-Fi, dùng 4G) để thử. Từ giờ KHÔNG đăng nhập bằng localhost nữa."
}
elseif ($c -eq '2') {
  docker compose --profile tunnel rm -sf cloudflared 2>&1 | Out-Null
  SetEnvKey 'APP_URL' 'http://localhost:3000'
  SetEnvKey 'COMPOSE_PROFILES' $null
  SetEnvKey 'TRUST_PROXY' $null
  SetEnvKey 'TUNNEL_TOKEN' $null
  docker compose up -d
  Say "✓ Đã tắt truy cập từ xa. Dùng lại địa chỉ  http://localhost:3000"
}
else { Fail "Bạn chưa chọn 1 hoặc 2." }
