$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $PSScriptRoot
$Url = 'http://127.0.0.1:4318'
$Local = Join-Path $Root '.local'
New-Item -ItemType Directory -Force -Path $Local | Out-Null
$PidFile = Join-Path $Local 'next.pid'

Add-Type -AssemblyName System.Windows.Forms

function Show-Error([string]$Message) {
  [System.Windows.Forms.MessageBox]::Show(
    "$Message`n`nConsulte .local\next-*.log dans $Root.",
    "Ft_Next n'a pas pu démarrer.", 'OK', 'Error') | Out-Null
}

function Show-Browser-Fallback {
  [System.Windows.Forms.MessageBox]::Show(
    "Edge/Chrome est introuvable. Ft_Next va s'ouvrir dans le navigateur par défaut, avec son profil habituel (pas le profil dédié .local\browser-profile).`n`nPour un profil applicatif persistant et isolé, installe Edge ou Chrome puis relance Ft_Next. Sinon, rouvre toujours le même navigateur avec le même profil.",
    'Profil navigateur non dédié', 'OK', 'Warning') | Out-Null
}

function Test-Healthy {
  try { (Invoke-WebRequest "$Url/api/health" -UseBasicParsing -TimeoutSec 1).StatusCode -eq 200 }
  catch { $false }
}

function Stop-Tree([int]$Id) {
  Start-Process taskkill.exe -ArgumentList "/PID $Id /T /F" -WindowStyle Hidden -Wait
}

function Find-Browser {
  $candidates = @(
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
  )
  $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
}

$server = $null
try {
  $node = (Get-Command node.exe -ErrorAction Stop).Source
  $tsx = Join-Path $Root 'node_modules\tsx\dist\cli.mjs'

  $services = Start-Process -FilePath $node -ArgumentList @("`"$tsx`"", '"scripts\services.ts"') `
    -WorkingDirectory $Root -WindowStyle Hidden -Wait -PassThru `
    -RedirectStandardOutput (Join-Path $Local 'next-services.log') `
    -RedirectStandardError (Join-Path $Local 'next-services-error.log')
  if ($services.ExitCode -ne 0) {
    $detail = Get-Content (Join-Path $Local 'next-services-error.log') -Tail 12 -ErrorAction SilentlyContinue |
      Where-Object { $_ -notmatch '^\s+at ' } | Out-String
    throw ("Les services Next (Podman / PostgreSQL) n'ont pas pu démarrer.`n`n" + $detail.Trim())
  }

  if (-not (Test-Healthy)) {
    $server = Start-Process -FilePath $node -ArgumentList @("`"$tsx`"", '"src\server\index.ts"') `
      -WorkingDirectory $Root -WindowStyle Hidden -PassThru `
      -RedirectStandardOutput (Join-Path $Local 'next-server.log') `
      -RedirectStandardError (Join-Path $Local 'next-server-error.log')
    Set-Content -Path $PidFile -Value $server.Id
    $ready = $false
    for ($i = 0; $i -lt 80; $i++) {
      if (Test-Healthy) { $ready = $true; break }
      if ($server.HasExited) { throw "Le service Next s'est arrêté au démarrage." }
      Start-Sleep -Milliseconds 200
    }
    if (-not $ready) { throw 'Next ne répond pas après son démarrage.' }
  }
} catch {
  if ($server -and -not $server.HasExited) { Stop-Tree $server.Id }
  Remove-Item -Force -ErrorAction SilentlyContinue $PidFile
  Show-Error $_.Exception.Message
  exit 1
}

$browser = Find-Browser
if (-not $browser) {
  # Aucun navigateur Chromium : la persistance dépend du profil système utilisé.
  Show-Browser-Fallback
  Start-Process $Url
  exit 0
}

# Un profil dédié garantit un processus navigateur distinct, qu'on peut attendre
# pour arrêter le serveur à la fermeture de la fenêtre.
$browserProfile = Join-Path $Local 'browser-profile'
$window = Start-Process -FilePath $browser -PassThru -ArgumentList @(
  "--app=$Url", "`"--user-data-dir=$browserProfile`"", '--window-size=1440,900',
  '--no-first-run', '--no-default-browser-check'
)
$window.WaitForExit()

if ($server -and -not $server.HasExited) { Stop-Tree $server.Id }
Remove-Item -Force -ErrorAction SilentlyContinue $PidFile
