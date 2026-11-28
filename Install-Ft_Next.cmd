@echo off
setlocal DisableDelayedExpansion
rem Explicit user launch only. Respect the user's PowerShell execution policy.
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -File "%~dp0Install-Ft_Next.ps1"
set "FT_NEXT_INSTALL_EXIT=%errorlevel%"
if not "%FT_NEXT_INSTALL_EXIT%"=="0" (
  echo Installation refusee. Si PowerShell bloque ce fichier, demander une autorisation a votre administrateur. 1>&2
)
echo.
pause
exit /b %FT_NEXT_INSTALL_EXIT%
