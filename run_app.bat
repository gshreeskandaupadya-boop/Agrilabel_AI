@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Virtual environment not found. Run setup_windows.bat first.
  pause
  exit /b 1
)
".venv\Scripts\python.exe" -c "from agrilabel.ocr.engine import find_tesseract_executable; import sys; sys.exit(0 if find_tesseract_executable() else 1)"
if errorlevel 1 (
  echo WARNING: Tesseract not found. Install the free UB-Mannheim Tesseract build and add it to PATH.
  echo See https://github.com/UB-Mannheim/tesseract/wiki and install the needed language packs.
)
".venv\Scripts\python.exe" -c "import streamlit, cv2, PIL, pymupdf, pytesseract, pydantic" 2>nul
if errorlevel 1 (
  echo Required Python dependencies are missing. Run setup_windows.bat first.
  pause
  exit /b 1
)
echo Checking OCR language packs...
".venv\Scripts\python.exe" scripts\ocr_diagnostics.py
".venv\Scripts\python.exe" -m streamlit run app.py
if errorlevel 1 (
  echo Unable to start AgriLabel AI. Check the error above.
  pause
  exit /b 1
)
