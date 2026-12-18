# Continue: tránh Windows PowerShell 5.1 coi chữ ghi ra stderr của docker là lỗi; mã thoát được kiểm tra thủ công.
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Set-Location (Join-Path $PSScriptRoot '..')
function Fail($t) { Write-Host ""; Write-Host "✗ $t" -ForegroundColor Red; exit 1 }
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { Fail "Chưa cài Docker." }
docker info *> $null
if ($LASTEXITCODE -ne 0) { Fail "Docker chưa chạy. Mở Docker Desktop, đợi 'Engine running', rồi chạy lại." }
if (-not (Test-Path .env)) { Fail "Không thấy file .env - bạn đang chạy đúng trong thư mục TaxFlow chưa?" }
function Plain($s) { [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)) }
$env:ADMIN_EMAIL = Read-Host "Email của tài khoản cần đặt lại mật khẩu"
while ($true) {
  $a = Plain (Read-Host "Mật khẩu MỚI (ít nhất 10 ký tự, có cả chữ và số)" -AsSecureString)
  $b = Plain (Read-Host "Nhập lại mật khẩu mới" -AsSecureString)
  if ($a -ne $b) { Write-Host "Hai lần nhập không giống nhau." -ForegroundColor Yellow; continue }
  if ($a.Length -ge 10 -and $a -match '[A-Za-z]' -and $a -match '[0-9]') { break }
  Write-Host "Mật khẩu chưa đủ mạnh, vui lòng nhập lại." -ForegroundColor Yellow
}
$env:NEW_PASSWORD = $a
docker compose run --rm reset-password
if ($LASTEXITCODE -ne 0) { Fail "Không đặt lại được (xem thông báo phía trên)." }
Write-Host ""; Write-Host "✓ Xong. Mở http://localhost:3000 và đăng nhập bằng mật khẩu mới." -ForegroundColor Green
