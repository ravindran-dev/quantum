@echo off
setlocal
echo ===================================================
echo   QuantumIDE In-Place Application Updater
echo ===================================================
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0update-installed.ps1"
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo Update encountered an issue. Press any key to exit.
    pause >nul
)
