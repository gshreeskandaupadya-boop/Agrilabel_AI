@echo off
setlocal
cd /d "%~dp0"

echo ==========================================
echo AgriLabel AI - Windows setup (Python 3.11)
echo ==========================================

py -3.11 --version
if errorlevel 1 (
  echo ERROR: Python 3.11 was not found. Install Python 3.11 and try again.
  pause
  exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
  echo Creating virtual environment...
  py -3.11 -m venv .venv
  if errorlevel 1 goto :error
)

echo Upgrading pip...
".venv\Scripts\python.exe" -m pip install --upgrade pip
if errorlevel 1 goto :error

echo Installing project dependencies...
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto :error

".venv\Scripts\python.exe" -c "from agrilabel.ocr.engine import find_tesseract_executable; import sys; sys.exit(0 if find_tesseract_executable() else 1)"
if errorlevel 1 (
  echo WARNING: Tesseract is not installed. Install the free UB-Mannheim Windows Tesseract build, include language packs, and add it to PATH.
  echo See https://github.com/UB-Mannheim/tesseract/wiki for installation guidance.
)
echo Running automated tests...
".venv\Scripts\python.exe" -m pytest -v
if errorlevel 1 goto :error

echo Running OCR diagnostics...
".venv\Scripts\python.exe" scripts\ocr_diagnostics.py

echo.
echo Setup completed. To launch the app, run:
echo   run_app.bat
pause
exit /b 0

:error
echo.
echo SETUP FAILED. Copy the complete error output before asking for help.
pause
exit /b 1
