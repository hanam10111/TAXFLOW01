# TaxFlow - cai dat / khoi dong tren Windows. Chay lai bao nhieu lan cung an toan.
# Continue: tránh Windows PowerShell 5.1 coi chữ ghi ra stderr của docker là lỗi; mã thoát được kiểm tra thủ công.
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Set-Location (Join-Path $PSScriptRoot '..')

function Say($t) { Write-Host ""; Write-Host $t -ForegroundColor Cyan }
function Fail($t) { Write-Host ""; Write-Host "✗ $t" -ForegroundColor Red; exit 1 }
function Rand($bytes) { $b = New-Object byte[] $bytes; [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | ForEach-Object { $_.ToString('x2') }) }

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { Fail "Chưa cài Docker. Hãy cài Docker Desktop (https://www.docker.com/products/docker-desktop/) rồi chạy lại. Xem HUONG-DAN-CAI-DAT.md." }
docker info *> $null
if ($LASTEXITCODE -ne 0) { Fail "Docker chưa chạy. Mở ứng dụng Docker Desktop, đợi cho đến khi nó báo 'Engine running', rồi chạy lại." }

$hasVol = (docker volume ls -q | Where-Object { $_ -eq 'taxflow_pgdata' })
if ((-not (Test-Path .env)) -and $hasVol) { Fail "Máy này ĐÃ có dữ liệu TaxFlow từ lần cài trước, nhưng thư mục này chưa có file .env cũ (chứa mật khẩu cơ sở dữ liệu). Hãy chép file .env từ thư mục TaxFlow cũ vào thư mục này rồi chạy lại. Xem mục 'Cài lại / cập nhật' trong HUONG-DAN-CAI-DAT.md." }
if (-not (Test-Path .env)) {
  Say "Tạo file cấu hình .env (mật khẩu hệ thống được sinh ngẫu nhiên, bạn không cần nhớ)…"
  $lines = @("POSTGRES_PASSWORD=$(Rand 16)", "JWT_SECRET=$(Rand 32)", "APP_URL=http://localhost:3000")
  [System.IO.File]::WriteAllLines((Join-Path (Get-Location) '.env'), $lines, (New-Object System.Text.UTF8Encoding($false)))
} else { Say "Đã có file .env - giữ nguyên." }

Say "Khởi động hệ thống (lần đầu mất khoảng 5–15 phút để tải và dựng, các lần sau chỉ vài giây)…"
docker compose up -d --build
if ($LASTEXITCODE -ne 0) {
  Write-Host ""; Write-Host "--- Nhật ký bước khởi tạo cơ sở dữ liệu (để tìm nguyên nhân) ---" -ForegroundColor Yellow
  $lg = (docker compose logs --no-color --tail 25 migrate 2>&1 | Out-String); Write-Host $lg
  if ($lg -match 'P1000|Authentication failed|password authentication failed') { Fail "Mật khẩu cơ sở dữ liệu trong file .env KHÔNG khớp với dữ liệu cũ trên máy. Hãy chép file .env từ thư mục TaxFlow cũ sang thư mục này rồi chạy lại (xem HUONG-DAN-CAI-DAT.md, mục 'Cài lại / cập nhật')." }
  Fail "Không khởi động được. Hãy chụp màn hình lỗi phía trên (cả phần nhật ký) để được hỗ trợ."
}

Say "Đang chờ hệ thống sẵn sàng…"
$ok = $false
for ($i = 0; $i -lt 90; $i++) {
  try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:4000/api/health' -TimeoutSec 3; if ($r.StatusCode -eq 200) { $ok = $true; break } } catch {}
  Start-Sleep -Seconds 2
}
if (-not $ok) { Fail "Hệ thống chưa sẵn sàng sau 3 phút. Chạy: docker compose logs api  để xem lý do." }

try { $st = Invoke-RestMethod -Uri 'http://localhost:4000/api/auth/setup/status' } catch { Fail "Không đọc được trạng thái hệ thống. Chạy: docker compose logs api" }
if ($st.needsSetup) {
  Say "Tạo tài khoản quản trị đầu tiên"
  $env:ORG_NAME = Read-Host "Tên công ty / văn phòng kế toán của bạn"
  $env:ADMIN_NAME = Read-Host "Họ và tên của bạn"
  $env:ADMIN_EMAIL = Read-Host "Email dùng để đăng nhập"
  while ($true) {
    $sec = Read-Host "Mật khẩu (ít nhất 12 ký tự, có cả chữ và số)" -AsSecureString
    $pw = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
    if ($pw.Length -ge 12 -and $pw -match '[A-Za-z]' -and $pw -match '[0-9]') { break }
    Write-Host "Mật khẩu chưa đủ mạnh, vui lòng nhập lại." -ForegroundColor Yellow
  }
  $env:ADMIN_PASSWORD = $pw
  docker compose run --rm bootstrap
  if ($LASTEXITCODE -ne 0) { Fail "Không tạo được tài khoản quản trị." }
  Remove-Item Env:ADMIN_PASSWORD
}

$site = 'http://localhost:3000'
$m = Select-String -Path .env -Pattern '^APP_URL=(.+)$' | Select-Object -First 1
if ($m) { $site = $m.Matches[0].Groups[1].Value.Trim() }
Say "✓ XONG! Mở trình duyệt (Chrome/Edge) và vào địa chỉ:  $site"
Start-Process $site
