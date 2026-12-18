# AgriLabel AI — Pesticide & Fertilizer Label Safety Guide

Offline-first prototype for locating printed agricultural label information. **Follow the label and consult an agri officer.** OCR and extracted values are not independently verified; this is not a safety certificate or agricultural advice.

## Presentation workflow

- Home → **Try Sample Demo** opens an educational, synthetic example. The text is pre-transcribed; **live OCR is bypassed** and no OCR boxes or confidence are fabricated. It uses the same deterministic extraction, validation, report and Q&A code as the OCR path. The illustration is not a real product and contains no chemical dose.
- For a real scan, install Tesseract separately, select a locally installed OCR language and upload front/back images or PDFs on **Scan Label**. The main scan button runs the OCR workspace then structured extraction; an advanced panel exposes source OCR and JSON. Blank, strongly blurred, very dark/bright, poor-confidence or apparently unrelated inputs are blocked from report creation where detected; these are imperfect heuristics, not guarantees.
- Report cards retain quotations and genuine source boxes where matching OCR words exist. Missing information is shown explicitly, conflicts are not resolved, and dose instructions are never calculated or scaled. Check the physical label.
- **Ask AgriLabel** is a limited deterministic router, not an LLM. It answers from extracted fields with quotations or refuses unsupported/unsafe requests. English narration is optional and depends on installed local voices. Interface phrases do not translate label text; Hindi/Kannada phrases await native-speaker review.
- Save, search, reopen and delete reports in a **private session-local temporary SQLite database**. This is not persistent across browser sessions; download a report to retain it. Photos are not stored in the database.

## Windows setup

From this folder in CMD:

```cmd
setup_windows.bat
run_app.bat
```

Manual commands after setup:

```cmd
.venv\Scripts\activate.bat
python scripts\ocr_diagnostics.py
python -m streamlit run app.py
python -m pytest -v -ra
```

Install free Tesseract and desired traineddata separately; `pytesseract` does not include the executable. English (`eng`) and Hindi (`hin`) can be selected if installed. Kannada (`kan`) is disabled pending evaluation on three real Kannada agricultural labels. Dependencies are pinned and were tested on Linux/Python 3.11.2; Windows execution, graphical browser and camera remain unverified. See [the complete localhost checklist](docs/LOCALHOST_FINAL_CHECKLIST.md).

## Academic and safety disclosure

The specification proposes OpenAI vision, text and speech APIs. **No OpenAI API is integrated at runtime.** The local Tesseract/rule-based replacement needs faculty approval for the OpenAI-tools assignment. An Arena coding agent assisted development; the team must accurately complete its own AI-use acknowledgement and understand the code. See [guideline compliance](docs/guideline_compliance.md) and [presentation materials](docs/presentation/ppt_content.md).

Real-label OCR/extraction accuracy, native-language review, Windows and camera checks remain pending. No paid service, GPU or cloud API is required in normal operation after installation. PyMuPDF uses AGPL/commercial licensing: check obligations before distribution. See [safety constraints](docs/safety_constraints.md), [actual test output](outputs/pytest_results.txt), [OCR diagnostics](outputs/ocr_diagnostics.json), and [future scope](docs/presentation/future_scope.md).
