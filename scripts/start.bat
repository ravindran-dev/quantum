@echo off
title QuantumIDE Full-Stack
cd /d "%~dp0"
node quantum-launch.js
if %errorlevel% neq 0 (
  echo Launcher stopped with error code %errorlevel%.
  pause
)
