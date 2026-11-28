# Offline per-user installation. No downloads, npm, elevation or Podman changes.
[CmdletBinding()]
param(
    [string]$TargetPath,
    [switch]$NoShortcuts
)
$ErrorActionPreference = 'Stop'
try {
    $node = Join-Path $PSScriptRoot 'runtime\node.exe'
    $installer = Join-Path $PSScriptRoot 'scripts\install-managed.mjs'
    if (-not (Test-Path -LiteralPath $node -PathType Leaf)) {
        throw 'Runtime Node absent. Extraire le payload Windows officiel complet, pas le checkout Git.'
    }
    if (-not (Test-Path -LiteralPath $installer -PathType Leaf)) {
        throw 'Payload incomplet : scripts\install-managed.mjs absent.'
    }
    if (-not $TargetPath) {
        if (-not $env:LOCALAPPDATA) { throw 'LOCALAPPDATA absent.' }
        $TargetPath = Join-Path $env:LOCALAPPDATA 'NextFriends'
    }
    $arguments = @($installer, '--source', $PSScriptRoot, '--target', $TargetPath)
    if ($NoShortcuts) { $arguments += '--no-shortcuts' }
    & $node @arguments
    exit $LASTEXITCODE
} catch {
    [Console]::Error.WriteLine(('Installation Ft_Next refusee/echouee : ' + $_.Exception.Message))
    exit 1
}
