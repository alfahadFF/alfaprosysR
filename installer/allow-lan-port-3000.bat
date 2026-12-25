@echo off
chcp 65001 >nul
title alfaprosys - Allow LAN Port 3000

net session >nul 2>&1
if not %errorlevel%==0 (
  echo [ERROR] Please right-click and choose "Run as administrator".
  pause
  exit /b 1
)

netsh advfirewall firewall delete rule name="alfaprosys POS Port 3000" >nul 2>&1
netsh advfirewall firewall add rule name="alfaprosys POS Port 3000" dir=in action=allow protocol=TCP localport=3000
echo.
echo DONE: Port 3000 is now allowed for LAN devices.
echo Connect other devices using:
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -ne '127.0.0.1' -and $_.PrefixOrigin -ne 'WellKnown' } | ForEach-Object { Write-Host ('  http://' + $_.IPAddress + ':3000') }"
pause
