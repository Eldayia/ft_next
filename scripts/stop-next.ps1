$Root = Split-Path -Parent $PSScriptRoot
$PidFile = Join-Path $Root '.local\next.pid'

if (Test-Path $PidFile) {
  $id = (Get-Content $PidFile -Raw).Trim()
  if ($id -and (Get-Process -Id $id -ErrorAction SilentlyContinue)) {
    & taskkill.exe /PID $id /T /F 2>&1 | Out-Null
  }
  Remove-Item -Force $PidFile
}

& podman container exists next-friends-db 2>$null
if ($LASTEXITCODE -eq 0) { & podman stop next-friends-db | Out-Null }

Write-Host 'Ft_Next arrêté.'
