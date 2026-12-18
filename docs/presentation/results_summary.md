# Actual results and verification summary

- Last complete sandbox test run: **74 passed, 0 failed, 7 skipped** on Linux/Python 3.11.2; see `../../outputs/pytest_results.txt` for the complete actual output.
- Skip reasons: three Tesseract/language-pack tests because the executable is missing, three English OCR fixture tests because English Tesseract is unavailable, and one English OCR conflict test for the same reason.
- Tests cover synthetic/mocked extraction, source association, dose preservation, conflicts, refusals, quality checks, demo navigation, session history and export. A passing test suite is **not** an OCR accuracy measurement.
- Tesseract executable and all requested language packs were absent in this environment; the genuine diagnostic is `../../outputs/ocr_diagnostics.json`. Actual OCR and word-location behavior were not independently verified here.
- Streamlit launched and AppTest exercised the synthetic demo and navigation. Browser visuals, real upload/camera interactions and Windows scripts were not verified.
- The sample uses pre-transcribed synthetic text. It is **not** a real agricultural product and did not undergo live OCR; no OCR confidence or word boxes are invented.
- Real-label accuracy evaluation and native-speaker review are pending. Do not fabricate screenshots or graphs.
