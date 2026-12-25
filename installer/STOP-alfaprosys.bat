@echo off
chcp 65001 >nul
title alfaprosys POS - Stop Server

echo Stopping alfaprosys server on port 3000...
powershell -NoProfile -Command "$conns = Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue; if ($conns) { $pids = $conns | Select-Object -ExpandProperty OwningProcess -Unique; foreach ($p in $pids) { Stop-Process -Id $p -Force -ErrorAction SilentlyContinue; Write-Host ('Stopped PID ' + $p) } } else { Write-Host 'No running server found on port 3000.' }"
echo Done.
if /I not "%~1"=="--nopause" pause
