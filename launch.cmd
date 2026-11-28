@echo off
setlocal DisableDelayedExpansion
cd /d "%~dp0"
if errorlevel 1 (
  echo Impossible d'ouvrir le dossier Ft_Next. 1>&2
  exit /b 1
)
set "FT_NEXT_BOOTSTRAP_NODE=%~dp0runtime\node.exe"
rem updatePaths()/prepareUpdateHandoff() own this marker and private runtime.
if exist "%~dp0.local\updates\recovery.json" set "FT_NEXT_BOOTSTRAP_NODE=%~dp0.local\updater-runtime\node.exe"
if not exist "%FT_NEXT_BOOTSTRAP_NODE%" (
  echo Runtime Node embarque et runtime de recuperation absents. 1>&2
  exit /b 1
)
if not exist "%~dp0bootstrap.mjs" (
  echo Bootstrap Ft_Next absent. Extraire toute l'archive avant de lancer Ft_Next. 1>&2
  exit /b 1
)
"%FT_NEXT_BOOTSTRAP_NODE%" "%~dp0bootstrap.mjs"
exit /b %errorlevel%
