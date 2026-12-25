@echo off
setlocal EnableExtensions
chcp 65001 >nul
set "APP_DIR=%~dp0.."
for %%I in ("%APP_DIR%") do set "APP_DIR=%%~fI"
cd /d "%APP_DIR%"

echo =========================================================
echo   alfaprosys - Unlock Core System Files for Updates
echo   RUN AS ADMINISTRATOR!
echo =========================================================

net session >nul 2>&1
if not %errorlevel%==0 goto :not_admin

for %%F in (server.ts package.json vite.config.ts tsconfig.json index.html INSTALL-alfaprosys.bat) do call :unlock_file "%%F"
for %%D in (src server public dist dist-server installer) do call :unlock_dir "%%D"

echo DONE: Core system files unlocked for updates.
if /I not "%~1"=="--nopause" pause
exit /b 0

:unlock_file
if not exist "%~1" exit /b 0
icacls "%~1" /remove:d Users >nul 2>&1
attrib -R "%~1"
exit /b 0

:unlock_dir
if not exist "%~1" exit /b 0
icacls "%~1" /remove:d Users >nul 2>&1
attrib -R "%~1\*.*" /S /D
exit /b 0

:not_admin
echo [ERROR] Please right-click and choose "Run as administrator".
if /I not "%~1"=="--nopause" pause
exit /b 1
