@echo off
rem Checks for an update, starts the MLPTCG server, then opens the app.
title MLPTCG
cd /d "%~dp0"

set "PY=%~dp0runtime\python.exe"
if not exist "%PY%" set "PY=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
if not exist "%PY%" set "PY=python"

rem Check for a newer version and install it before starting (see server\updater.py; at most ~30 s offline).
"%PY%" server\updater.py --launch

start "" /B cmd /c "timeout /t 3 >nul & start http://localhost:8765"
"%PY%" server\app.py
pause
