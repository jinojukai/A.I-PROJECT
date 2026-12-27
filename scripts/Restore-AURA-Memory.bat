@echo off
setlocal
if "%~2"=="" (
  echo Usage: Restore-AURA-Memory.bat ^<memory-id^> ^<revision-number^>
  pause
  exit /b 2
)
cd /d "%~dp0.."
node scripts/restore-memory.js "%~1" "%~2"
if errorlevel 1 pause
