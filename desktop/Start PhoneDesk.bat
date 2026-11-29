@echo off
title PhoneDesk
cd /d "%~dp0"
set "ELECTRON_EXE=node_modules\electron\dist\electron.exe"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  PhoneDesk needs Node.js. Opening the download page...
  echo  Install the LTS version, then double-click this file again.
  start https://nodejs.org/en/download
  pause
  exit /b
)

if exist "%ELECTRON_EXE%" goto run

if not exist node_modules\electron\install.js (
  echo  First run: installing PhoneDesk. This takes a minute...
  call npm install --no-audit --no-fund
  if errorlevel 1 ( echo. & echo  Install failed. & pause & exit /b )
)

rem npm sometimes skips Electron's own download step. Run it directly.
if not exist "%ELECTRON_EXE%" (
  echo.
  echo  Downloading the app window ^(Electron, about 110 MB^)...
  node node_modules\electron\install.js
)

rem Second try through a mirror, in case GitHub downloads are blocked.
if not exist "%ELECTRON_EXE%" (
  echo  Trying a download mirror...
  set "ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/"
  node node_modules\electron\install.js
)

if not exist "%ELECTRON_EXE%" (
  echo.
  echo  Couldn't download Electron. Check your internet connection, or
  echo  whether antivirus or a firewall is blocking it, then run this again.
  pause
  exit /b
)

:run
start "" "%ELECTRON_EXE%" .
exit /b
