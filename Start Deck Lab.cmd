@echo off
rem Starts the local AI (Ollama) if needed, then the Deck Lab server, then opens the app.
title Harmony Deck Lab
cd /d "%~dp0"

set "PY=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
if not exist "%PY%" set "PY=python"

tasklist /FI "IMAGENAME eq ollama.exe" | find /I "ollama.exe" >nul
if errorlevel 1 (
  if exist "%LOCALAPPDATA%\Programs\Ollama\ollama.exe" (
    start "" /B "%LOCALAPPDATA%\Programs\Ollama\ollama.exe" serve >nul 2>&1
  )
)

start "" /B cmd /c "timeout /t 3 >nul & start http://localhost:8765"
"%PY%" server\app.py
pause
