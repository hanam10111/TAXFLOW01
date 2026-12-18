Set-Location (Join-Path $PSScriptRoot '..')
docker compose stop
Write-Host "Đã dừng. Dữ liệu vẫn được giữ."
