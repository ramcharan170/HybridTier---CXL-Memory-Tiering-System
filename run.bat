@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Run setup.bat first.
  exit /b 1
)
if not exist "build\hybridtier.exe" (
  echo Run setup.bat to build the simulator.
  exit /b 1
)
".venv\Scripts\python.exe" backend\app.py

