@echo off
setlocal DisableDelayedExpansion
cd /d "%~dp0"
if errorlevel 1 exit /b 1
rem Stable desktop entry point (shortcut, minimized console). Never replaced by updates.
if not exist ".local\logs" mkdir ".local\logs"
set "FT_NEXT_NOTIFY=0"
call "%~dp0launch.cmd" >> ".local\logs\launcher.log" 2>&1
if not errorlevel 1 exit /b 0
rem A pending update can make the bootstrap refuse to start while an instance is already running.
if exist "%~dp0runtime\node.exe" if exist "%~dp0scripts\supervisor.mjs" (
  "%~dp0runtime\node.exe" "%~dp0scripts\supervisor.mjs" --open >> ".local\logs\launcher.log" 2>&1
  if not errorlevel 1 exit /b 0
)
set "FT_NEXT_TITLE=Ft_Next n'a pas pu demarrer"
set "FT_NEXT_MSG=Ft_Next n'a pas pu demarrer. Journal : %~dp0.local\logs\launcher.log"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "Add-Type -AssemblyName System.Windows.Forms; [void][System.Windows.Forms.MessageBox]::Show($env:FT_NEXT_MSG, $env:FT_NEXT_TITLE, 'OK', 'Error')" >nul 2>&1
exit /b 1
