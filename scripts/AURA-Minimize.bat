@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0aura-minimize.ps1"
if errorlevel 1 (
  echo AURA minimize could not find an active desktop window.
  pause
)
