@echo off
setlocal EnableExtensions
chcp 65001 >nul
set "APP_DIR=%~dp0.."
for %%I in ("%APP_DIR%") do set "APP_DIR=%%~fI"
cd /d "%APP_DIR%"

echo =========================================================
echo   alfaprosys - Lock Core System Files - data stays open
echo   RUN AS ADMINISTRATOR!
echo =========================================================

net session >nul 2>&1
if not %errorlevel%==0 goto :not_admin

for %%F in (server.ts package.json vite.config.ts tsconfig.json index.html INSTALL-alfaprosys.bat) do call :lock_file "%%F"
for %%D in (src server public dist dist-server installer) do call :lock_dir "%%D"

if exist "data" (
  attrib -R "data\*.*" /S /D >nul 2>&1
  icacls "data" /remove:d Users >nul 2>&1
)

echo DONE: Core files locked against edit/delete. Folder data\ stays writable.
if /I not "%~1"=="--nopause" pause
exit /b 0

:lock_file
if not exist "%~1" exit /b 0
attrib +R "%~1"
icacls "%~1" /deny Users:(W,D,WD,AD) >nul 2>&1
exit /b 0

:lock_dir
if not exist "%~1" exit /b 0
attrib +R "%~1\*.*" /S /D
icacls "%~1" /deny Users:(OI)(CI)(W,D,DC,WD,AD) >nul 2>&1
exit /b 0

:not_admin
echo [ERROR] Please right-click and choose "Run as administrator".
if /I not "%~1"=="--nopause" pause
exit /b 1
