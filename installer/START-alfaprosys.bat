@echo off
setlocal EnableExtensions EnableDelayedExpansion
chcp 65001 >nul
title alfaprosys POS Server

set "APP_DIR=%~dp0.."
for %%I in ("%APP_DIR%") do set "APP_DIR=%%~fI"
cd /d "%APP_DIR%"

set "NODE_ENV=production"
if not defined PORT set "PORT=3000"

REM Prioritize portable runtime\node.exe if available
set "NODE_EXE=node"
if exist "%APP_DIR%\runtime\node.exe" (
  set "NODE_EXE=%APP_DIR%\runtime\node.exe"
  set "PATH=%APP_DIR%\runtime;%PATH%"
)

REM Check if server is already listening on port 3000
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:%PORT%/api/auth/status' -TimeoutSec 2; exit 0 } catch { exit 1 }" >nul 2>&1
if %errorlevel%==0 goto :open_browser

echo Starting alfaprosys server on http://localhost:%PORT% ...
if exist "%APP_DIR%\dist-server\server.cjs" (
  start "alfaprosys-server" /min "%NODE_EXE%" --no-warnings "%APP_DIR%\dist-server\server.cjs"
) else if exist "%APP_DIR%\node_modules\tsx\dist\cli.mjs" (
  start "alfaprosys-server" /min "%NODE_EXE%" --no-warnings "%APP_DIR%\node_modules\tsx\dist\cli.mjs" server.ts
) else (
  start "alfaprosys-server" /min "%NODE_EXE%" --no-warnings server.ts
)

for /l %%i in (1,1,20) do (
  timeout /t 1 /nobreak >nul
  powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://localhost:%PORT%/' -TimeoutSec 2; exit 0 } catch { exit 1 }" >nul 2>&1
  if !errorlevel!==0 goto :open_browser
)

:open_browser
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" (
  start "" "%ProgramFiles%\Google\Chrome\Application\chrome.exe" --app=http://localhost:%PORT%
  exit /b 0
)
if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" (
  start "" "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" --app=http://localhost:%PORT%
  exit /b 0
)
if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" (
  start "" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" --app=http://localhost:%PORT%
  exit /b 0
)
if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" (
  start "" "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" --app=http://localhost:%PORT%
  exit /b 0
)
start "" "http://localhost:%PORT%"
exit /b 0
