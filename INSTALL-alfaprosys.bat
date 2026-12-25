@echo off
setlocal EnableExtensions EnableDelayedExpansion
chcp 65001 >nul
title alfaprosys POS - Standalone Portable Setup

echo ================================================================
echo         alfaprosys - Restaurant POS Portable Installer
echo         ZERO npm / ZERO node_modules / ZERO internet needed!
echo ================================================================
echo.

set "SRC_DIR=%~dp0"
if "%SRC_DIR:~-1%"=="\" set "SRC_DIR=%SRC_DIR:~0,-1%"

if not exist "%SRC_DIR%\dist-server\server.cjs" (
  if not exist "%SRC_DIR%\server.ts" goto :missing_files
)

echo [1/6] Checking Administrator permissions...
set "IS_ADMIN=0"
net session >nul 2>&1
if %errorlevel%==0 set "IS_ADMIN=1"
if "%IS_ADMIN%"=="1" (
  echo       OK: Running as Administrator.
) else (
  echo       NOTE: Not running as Administrator.
  echo       Firewall and file-lock steps need Run as Administrator later.
)
echo.

echo [2/6] Choose installation folder
echo       Current folder: %SRC_DIR%
echo.
echo   [1] Install / Run directly in current folder - ANY drive works
echo   [2] Copy and install to C:\alfaprosys - recommended for USB
echo   [3] Choose another drive or folder - e.g. D:\alfaprosys
echo.
set "INSTALL_CHOICE=1"
set /p "INSTALL_CHOICE=Enter choice [1, 2, or 3 - default=1]: "

if "%INSTALL_CHOICE%"=="2" (
  set "TARGET_DIR=C:\alfaprosys"
) else if "%INSTALL_CHOICE%"=="3" (
  set "CUSTOM_DIR="
  set /p "CUSTOM_DIR=Type full folder path e.g. D:\alfaprosys : "
  if "!CUSTOM_DIR!"=="" (
    set "TARGET_DIR=%SRC_DIR%"
  ) else (
    set "TARGET_DIR=!CUSTOM_DIR!"
  )
) else (
  set "TARGET_DIR=%SRC_DIR%"
)

if "%TARGET_DIR:~-1%"=="\" set "TARGET_DIR=%TARGET_DIR:~0,-1%"
echo       Target folder: %TARGET_DIR%
echo.

if /I "%SRC_DIR%"=="%TARGET_DIR%" goto :skip_copy

echo [3/6] Copying application files to %TARGET_DIR% ...
if not exist "%TARGET_DIR%" mkdir "%TARGET_DIR%"
robocopy "%SRC_DIR%" "%TARGET_DIR%" /E /XD node_modules .git .aistudio dev-dist data /XF .env >nul
if errorlevel 8 goto :copy_failed

if exist "%TARGET_DIR%\data\alfaprosys.db" goto :preserve_db
if exist "%SRC_DIR%\data\alfaprosys.db" (
  echo       Copying initial database snapshot...
  if not exist "%TARGET_DIR%\data" mkdir "%TARGET_DIR%\data"
  copy /Y "%SRC_DIR%\data\alfaprosys.db" "%TARGET_DIR%\data\alfaprosys.db" >nul
)
goto :after_copy

:preserve_db
echo       Existing database preserved at %TARGET_DIR%\data\alfaprosys.db
goto :after_copy

:skip_copy
echo [3/6] Direct install selected - using current folder.

:after_copy
echo.
cd /d "%TARGET_DIR%"
if errorlevel 1 goto :cd_failed

echo [4/6] Checking Node.js runtime...
set "NODE_EXE="

if exist "%TARGET_DIR%\runtime\node.exe" (
  set "NODE_EXE=%TARGET_DIR%\runtime\node.exe"
  set "PATH=%TARGET_DIR%\runtime;%PATH%"
  echo       OK: Using portable runtime\node.exe - ZERO installation needed!
  goto :node_ready
)

where node >nul 2>&1
if %errorlevel%==0 (
  set "NODE_EXE=node"
  echo       OK: Using system-installed Node.js.
  goto :node_ready
)

echo       [ERROR] Neither runtime\node.exe nor system Node.js was found!
echo       Put your saved "runtime" folder containing node.exe into:
echo         %TARGET_DIR%\runtime\
echo       Then run INSTALL-alfaprosys.bat again.
pause
exit /b 1

:node_ready
for /f "tokens=*" %%v in ('"%NODE_EXE%" -v') do set "NODE_VER=%%v"
echo       Node version: %NODE_VER%
echo.

echo [5/6] Verifying standalone server bundle and .env ...
if exist "%TARGET_DIR%\dist-server\server.cjs" (
  if exist "%TARGET_DIR%\dist\index.html" (
    echo       OK: Standalone server and UI are READY - no npm or node_modules needed!
    goto :check_env
  )
)

echo       NOTE: Standalone bundle missing - trying npm install and build...
where npm >nul 2>&1
if not %errorlevel%==0 goto :bundle_missing
call npm install
if errorlevel 1 goto :bundle_missing
call npm run build
if errorlevel 1 goto :bundle_missing

:check_env
if exist "%TARGET_DIR%\.env" goto :env_exists
if exist "%TARGET_DIR%\.env.example" (
  copy /Y "%TARGET_DIR%\.env.example" "%TARGET_DIR%\.env" >nul
  echo NODE_ENV=production>>"%TARGET_DIR%\.env"
  echo PORT=3000>>"%TARGET_DIR%\.env"
  echo       Created .env from .env.example with NODE_ENV=production and PORT=3000.
) else (
  echo NODE_ENV=production>"%TARGET_DIR%\.env"
  echo PORT=3000>>"%TARGET_DIR%\.env"
  echo       Created default .env file.
)
goto :after_env

:env_exists
echo       Existing .env preserved.

:after_env
echo.

echo [6/6] Configuring Windows Firewall and Desktop shortcut...
if "%IS_ADMIN%"=="1" (
  netsh advfirewall firewall delete rule name="alfaprosys POS Port 3000" >nul 2>&1
  netsh advfirewall firewall add rule name="alfaprosys POS Port 3000" dir=in action=allow protocol=TCP localport=3000 >nul 2>&1
  echo       OK: Firewall port 3000 allowed for local network.
) else (
  echo       SKIPPED: Firewall rule. Run installer\allow-lan-port-3000.bat as Admin later.
)

set "ALFA_TARGET=%TARGET_DIR%"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$t = $env:ALFA_TARGET; $ws = New-Object -ComObject WScript.Shell; $desk = [Environment]::GetFolderPath('Desktop'); $s = $ws.CreateShortcut([IO.Path]::Combine($desk, 'alfaprosys POS.lnk')); $s.TargetPath = [IO.Path]::Combine($t, 'installer', 'START-alfaprosys.bat'); $s.WorkingDirectory = $t; $s.Description = 'alfaprosys Restaurant POS'; $s.Save()"
echo       OK: Desktop shortcut created - alfaprosys POS.

set "AUTO_START=Y"
set /p "AUTO_START=Auto-start alfaprosys when Windows boots? [Y/N - default=Y]: "
if /I not "%AUTO_START%"=="Y" goto :skip_autostart
powershell -NoProfile -ExecutionPolicy Bypass -Command "$t = $env:ALFA_TARGET; $ws = New-Object -ComObject WScript.Shell; $st = [Environment]::GetFolderPath('Startup'); $s = $ws.CreateShortcut([IO.Path]::Combine($st, 'alfaprosys POS.lnk')); $s.TargetPath = [IO.Path]::Combine($t, 'installer', 'START-alfaprosys.bat'); $s.WorkingDirectory = $t; $s.Description = 'alfaprosys Auto-Start'; $s.Save()"
echo       OK: Added to Windows Startup.

:skip_autostart
echo.
if "%IS_ADMIN%"=="1" (
  set "DO_LOCK=N"
  set /p "DO_LOCK=Lock core code files against edit/delete now? data stays writable [Y/N - default=N]: "
  if /I "!DO_LOCK!"=="Y" call "%TARGET_DIR%\installer\lock-alfaprosys-files.bat" --nopause
)

echo.
echo ================================================================
echo                  INSTALLATION COMPLETE!
echo ================================================================
echo   Installed Folder : %TARGET_DIR%
echo   Node Runtime     : %NODE_EXE%
echo   Local URL        : http://localhost:3000
echo   LAN URLs for other devices on same Wi-Fi or network:
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -ne '127.0.0.1' -and $_.PrefixOrigin -ne 'WellKnown' } | ForEach-Object { Write-Host ('     http://' + $_.IPAddress + ':3000') }"
echo ================================================================
echo.

set "LAUNCH_NOW=Y"
set /p "LAUNCH_NOW=Launch alfaprosys now? [Y/N - default=Y]: "
if /I "%LAUNCH_NOW%"=="Y" start "" "%TARGET_DIR%\installer\START-alfaprosys.bat"
pause
exit /b 0

:missing_files
echo.
echo [ERROR] Installer files were NOT found in:
echo         %SRC_DIR%
echo Extract the FULL ZIP package first, then run INSTALL-alfaprosys.bat.
pause
exit /b 1

:bundle_missing
echo.
echo [ERROR] Standalone bundle dist-server\server.cjs was not found.
echo Please download the latest FULL ZIP package from Settings.
pause
exit /b 1

:copy_failed
echo.
echo [ERROR] Failed to copy files to %TARGET_DIR%.
pause
exit /b 1

:cd_failed
echo.
echo [ERROR] Could not open target folder: %TARGET_DIR%
pause
exit /b 1
