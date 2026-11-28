$ErrorActionPreference = 'Continue'

$Root = $PSScriptRoot
$Target = Join-Path $env:LOCALAPPDATA 'NextFriends'
# Preserve the established install location as a data-compatibility path.
$StartMenu = Join-Path ([Environment]::GetFolderPath('Programs')) 'Ft_Next.lnk'
$Desktop = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Ft_Next.lnk'

function Fail([string]$Message) {
  Write-Host ''
  Write-Host $Message -ForegroundColor Red
  exit 1
}

function Refresh-Path {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' +
              [Environment]::GetEnvironmentVariable('Path', 'User')
}

function Invoke-Checked([string]$What, [scriptblock]$Command) {
  & $Command
  if ($LASTEXITCODE -ne 0) { Fail "Échec : $What" }
}

if (-not (Get-Command winget.exe -ErrorAction SilentlyContinue)) {
  Fail "winget est introuvable. Installe « App Installer » depuis le Microsoft Store puis relance l'installation."
}

Write-Host 'Vérification de WSL2…'
& wsl.exe --status *> $null
if ($LASTEXITCODE -ne 0) {
  Fail @'
WSL2 n'est pas installé. Il est nécessaire à Podman.
Ouvre PowerShell en administrateur, exécute :
  wsl --install --no-distribution
Redémarre l'ordinateur puis relance INSTALL_WINDOWS.bat.
'@
}

Write-Host 'Installation des dépendances…'
if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) {
  Invoke-Checked 'installation de Node.js' {
    winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
  }
}
if (-not (Get-Command podman.exe -ErrorAction SilentlyContinue)) {
  Invoke-Checked 'installation de Podman' {
    winget install --id RedHat.Podman -e --accept-source-agreements --accept-package-agreements
  }
}
Refresh-Path
if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) { Fail 'Node.js est installé mais introuvable : ferme ce terminal et relance INSTALL_WINDOWS.bat.' }
if (-not (Get-Command podman.exe -ErrorAction SilentlyContinue)) { Fail 'Podman est installé mais introuvable : ferme ce terminal et relance INSTALL_WINDOWS.bat.' }

Write-Host 'Préparation de la machine Podman (le premier téléchargement peut être long)…'
& podman info *> $null
if ($LASTEXITCODE -ne 0) {
  $machines = & podman machine list --format '{{.Name}}'
  if (-not $machines) { Invoke-Checked 'podman machine init' { podman machine init } }
  & podman machine start
  & podman info *> $null
  if ($LASTEXITCODE -ne 0) { Fail 'La machine Podman ne démarre pas. Essaie « podman machine start » dans un terminal pour voir le détail.' }
}

Write-Host "Installation de Ft_Next dans $Target…"
New-Item -ItemType Directory -Force -Path $Target, (Join-Path $Target '.local') | Out-Null
Get-ChildItem -Force $Target | Where-Object { $_.Name -ne '.local' } | Remove-Item -Recurse -Force -ErrorAction Stop

& robocopy.exe $Root $Target /E /XD (Join-Path $Root 'node_modules') (Join-Path $Root 'dist') (Join-Path $Root '.local') /XF Next_Ami.zip /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { Fail 'La copie des fichiers a échoué.' }

Set-Location $Target
Invoke-Checked 'npm ci' { npm ci }
Invoke-Checked 'npm run build' { npm run build }

Write-Host 'Préparation de PostgreSQL et du runner C…'
if (-not (Test-Path (Join-Path $Target '.local\db.json')) -and
    (Test-Path (Join-Path $Root '.local\db.json'))) {
  Copy-Item (Join-Path $Root '.local\db.json') (Join-Path $Target '.local\db.json')
}
$serviceOwner = (& podman inspect --format '{{index .Config.Labels "app.next.friends"}}' next-friends-db 2>$null)
if ($LASTEXITCODE -eq 0 -and $serviceOwner.Trim() -eq $Root -and $Root -ne $Target) {
  $env:FT_NEXT_MIGRATE_OWNER_FROM = $Root
}
try {
  Invoke-Checked 'préparation des services' { npx tsx scripts/services.ts }
} finally {
  Remove-Item Env:FT_NEXT_MIGRATE_OWNER_FROM -ErrorAction SilentlyContinue
}
& podman stop next-friends-db *> $null

$shell = New-Object -ComObject WScript.Shell
foreach ($link in @($StartMenu, $Desktop)) {
  $shortcut = $shell.CreateShortcut($link)
  $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
  $shortcut.Arguments = "`"$Target\scripts\launch-next.vbs`""
  $shortcut.WorkingDirectory = $Target
  $shortcut.IconLocation = "$Target\public\ft_next.ico"
  $shortcut.Description = 'Entraînement C adaptatif local'
  $shortcut.Save()
}

Write-Host ''
Write-Host 'Installation terminée.' -ForegroundColor Green
Write-Host 'Lance Ft_Next depuis le menu Démarrer ou le raccourci du Bureau.'
Write-Host 'Au premier lancement, entre simplement ton blaze.'
