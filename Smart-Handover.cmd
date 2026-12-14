@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-smart-handover.ps1"
set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" (
  echo.
  echo [FAILED] Smart Handover stopped because of an error (exit code %EXIT_CODE%^).
  pause
)
exit /b %EXIT_CODE%
