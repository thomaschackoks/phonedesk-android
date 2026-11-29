@echo off
title PhoneDesk diagnostics
setlocal enabledelayedexpansion
set "LOG=%USERPROFILE%\Desktop\phonedesk-log.txt"

rem Find the adb that PhoneDesk downloaded
set "ADB="
for /r "%APPDATA%\PhoneDesk\tools" %%f in (adb.exe) do if exist "%%f" set "ADB=%%f"
if not defined ADB for /r "%APPDATA%\phonedesk\tools" %%f in (adb.exe) do if exist "%%f" set "ADB=%%f"
if not defined ADB (
  echo Couldn't find adb.exe. Open PhoneDesk once and finish the setup, then run this again.
  pause
  exit /b
)

echo.
echo  On the phone, open Wireless debugging and look at "IP address & Port".
set /p ADDR=  Type it here exactly (for example 192.168.0.105:43817) and press Enter:

echo Working... this takes about 20 seconds.
(
  echo ==== PhoneDesk diagnostics  %DATE% %TIME%
  echo adb: !ADB!
  echo address typed: !ADDR!
  echo.
  echo ==== adb version
  "!ADB!" version
  echo.
  echo ==== other adb programs running
  tasklist /fi "imagename eq adb.exe"
  echo.
  echo ==== devices before
  "!ADB!" devices -l
  echo.
  echo ==== network discovery
  "!ADB!" mdns check
  "!ADB!" mdns services
  echo.
  echo ==== connect
  "!ADB!" connect !ADDR!
  echo.
  echo ==== devices after
  "!ADB!" devices -l
  echo.
  echo ==== ping phone
  for /f "tokens=1 delims=:" %%i in ("!ADDR!") do ping -n 2 %%i
  echo.
  echo ==== PC network
  ipconfig | findstr /i "adapter IPv4 Gateway"
) > "%LOG%" 2>&1

echo.
echo  Saved to your Desktop: phonedesk-log.txt
start "" notepad "%LOG%"
pause
