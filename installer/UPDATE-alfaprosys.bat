@echo off
setlocal EnableExtensions
chcp 65001 >nul
title alfaprosys POS - Safe Update

set "APP_DIR=%~dp0.."
for %%I in ("%APP_DIR%") do set "APP_DIR=%%~fI"
cd /d "%APP_DIR%"

echo =========================================================
echo   alfaprosys - Safe Upgrade - Preserves data and .env
echo =========================================================
echo.

call "%~dp0STOP-alfaprosys.bat" --nopause

if not exist "%APP_DIR%\data\alfaprosys.db" goto :after_backup
if not exist "%APP_DIR%\data\backups" mkdir "%APP_DIR%\data\backups"
for /f %%t in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmmss"') do set "STAMP=%%t"
copy /Y "%APP_DIR%\data\alfaprosys.db" "%APP_DIR%\data\backups\pre-update-%STAMP%.db" >nul
echo Backup saved: data\backups\pre-update-%STAMP%.db

:after_backup
if exist "%~dp0unlock-alfaprosys-files.bat" call "%~dp0unlock-alfaprosys-files.bat" --nopause

echo Running npm install and npm run build...
call npm install
if errorlevel 1 goto :failed
call npm run build
if errorlevel 1 goto :failed

echo.
echo Update complete! Run installer\START-alfaprosys.bat to launch.
echo To re-lock code files run installer\lock-alfaprosys-files.bat as Administrator.
pause
exit /b 0

:failed
echo.
echo [ERROR] Update failed. Check the messages above.
pause
exit /b 1
