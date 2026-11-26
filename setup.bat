@echo off
setlocal
cd /d "%~dp0"
set "PY=python"
where py >nul 2>&1 && set "PY=py -3"
%PY% -c "import sys; assert sys.version_info >= (3, 10)" >nul 2>&1
if errorlevel 1 (
  echo Install Python 3.10 or newer and enable the Windows launcher or add Python to PATH.
  exit /b 1
)
where g++ >nul 2>&1
if errorlevel 1 (
  echo Install MSYS2 UCRT64 GCC and put its bin directory on PATH. See README.md.
  exit /b 1
)
if not exist build mkdir build
%PY% -m venv .venv || exit /b 1
".venv\Scripts\python.exe" -m pip install -r requirements.txt || exit /b 1
g++ -std=c++17 -O2 -Wall -Wextra -static core\main.cpp -o build\hybridtier.exe || exit /b 1
g++ -std=c++17 -O2 -Wall -Wextra -static tests\bloom_test.cpp -o build\bloom_test.exe || exit /b 1
build\bloom_test.exe || exit /b 1
".venv\Scripts\python.exe" -m unittest discover -s tests -v || exit /b 1
echo Setup complete. Run run.bat and open http://127.0.0.1:5000

