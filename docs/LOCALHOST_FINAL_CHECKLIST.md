# Windows localhost final checklist — all items PENDING

Use a locally installed free Python 3.11 and Tesseract. Internet is needed to install dependencies, not for normal operation. The commands below are for CMD; in PowerShell use `.\.venv\Scripts\Activate.ps1` after `cd` and adjust activation policy as needed.

1. [ ] Open `5th_sem_AI_project\AgriLabel_AI` in VS Code and open its terminal in that folder.
2. [ ] Run `setup_windows.bat` (creates `.venv`, installs requirements and runs tests). Expect a completion message; inspect errors if it fails.
3. [ ] Activate with `.venv\Scripts\activate.bat` or use the interpreter directly in the following commands.
4. [ ] Install free Tesseract separately (e.g. UB-Mannheim Windows build), add it to PATH, and run `tesseract --version`. A version should appear; `pytesseract` alone does not install the executable.
5. [ ] Run `tesseract --list-langs` and `python scripts\ocr_diagnostics.py`. Check `eng`, `hin`, `kan` separately. Kannada remains disabled until three real Kannada labels are reviewed; installing it is not verification.
6. [ ] Run `python -m streamlit run app.py`, then open `http://localhost:8501`. Expect the persistent safety banner.
7. [ ] Inspect top-bar and sidebar open/close positioning; all controls should be visible and usable, including rerun/menu. Check buttons, icons, hover, keyboard focus and disabled state.
8. [ ] Resize browser to approximately 1440, 768 and 390 pixels. Check no clipped headings, overlapping controls or horizontal overflow, including Hindi and Kannada.
9. [ ] Try Sample Demo. Verify its synthetic, pre-transcribed and OCR-bypassed notices. Check a source quote; confirm no OCR boxes or confidence are shown for it.
10. [ ] With permission, upload a clear genuine agricultural label. Select the installed printed-language OCR pack and run Scan & Analyse. Verify real OCR, product category and quality feedback. Check every field and exact quotation against the physical label; inspect word boxes and their alignment where available. Never treat the report as independently verified.
11. [ ] Ask a supported question, an unsupported question, a dose calculation and a mixing question. Confirm the quotation or refusal, and the mixing disclaimer. Switch interface languages; original label text must remain unchanged.
12. [ ] Test English report audio only if an installed voice is detected. No regional voice claim without a genuine test.
13. [ ] Upload a blurred/dark image, confirm warnings and re-upload protection; test a PDF within five total pages, and camera capture if hardware/browser permissions permit.
14. [ ] Save a report, search it, reopen it, confirm delete and clear-history controls, and download JSON/CSV/summary. History is private to the current session and is removed after session cleanup; download to retain it.
15. [ ] Run `python -m pytest -v -ra` and record exact passed, failed and skipped counts; inspect `outputs\pytest_results.txt` for the sandbox run, which is not a substitute for your own.
16. [ ] Capture actual screenshots listed in `docs\presentation\screenshot_checklist.md`; save them under `docs\presentation\screenshots\`. Never use mockups as application screenshots.
17. [ ] Ask faculty to approve or reject the substitution of local OCR and deterministic rules for the original cloud-AI runtime requirement, and document the actual decision.

## Troubleshooting
- `py -3.11` not found: install Python 3.11 and enable the Python launcher, then rerun setup.
- `tesseract` not found: install the executable separately, restart the terminal and add its directory to PATH, or set `TESSERACT_CMD` to the executable path.
- Missing language pack: install its traineddata using the Tesseract distribution, rerun diagnostics and refresh availability in the sidebar.
- OCR result poor or non-agricultural warning: retake the whole label in even light and compare with the physical label. Heuristics are not guarantees.
- Camera unavailable: permit browser camera access or use image upload. Localhost and browser policy/hardware determine camera availability.
- Audio unavailable: install an appropriate offline English voice; do not substitute English for another language silently.
- Port busy: stop the other server or run `python -m streamlit run app.py --server.port 8502` and open the displayed address.
