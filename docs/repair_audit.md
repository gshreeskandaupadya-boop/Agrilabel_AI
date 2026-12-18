# AgriLabel AI — Repair and UI/UX Audit

## Changes made in this repair pass

### User interface and workflow
- Replaced the initial UI skeleton with a guided scan / history / about layout.
- Made real-label scanning the default; synthetic data now requires an explicit demo toggle and scan action.
- Separated display language from OCR language selection.
- Added a clear scan button so OCR is not automatically repeated on every Streamlit rerun.
- Retained results in session state and invalidate old results when the uploaded files, category, or OCR-language selection changes.
- Added file-size checks, image preview, scan metrics, quality details, JSON/CSV export, and more visible warning/source sections.
- Added a local Tesseract readiness panel with a short cache to avoid repeatedly probing the executable.
- Added a confirmation step before clearing local history.
- Kept the mandatory safety notice and non-verification disclaimer.

### Correctness and reliability fixes
- Ambiguous fields with no single value were previously at risk of being downgraded to `NOT_DETECTED` because the status engine checked for a missing value before checking `AMBIGUOUS`. The order is corrected.
- Different values extracted from different pages of the same upload are now retained as candidates and marked `AMBIGUOUS` instead of silently keeping the first page's value.
- Front/back merging now preserves an existing ambiguous result instead of replacing it with a value from the other side.
- Front/back conflict comparison now includes all supported core fields, including PPE, first aid, do-not-mix, and fertilizer storage information.
- Corrected the setup experience for Windows CMD and added `setup_windows.bat` and `run_app.bat`.
- Replaced suspiciously rigid package pins with bounded, Python 3.11-compatible dependency ranges.

## Validation performed in this repair environment
- All Python source files compiled successfully.
- 37 automated tests passed.
- The Streamlit AppTest was not executed in this repair environment because Streamlit was not installed and network package installation was unavailable. The AppTest was updated to reflect the new explicit demo workflow.
- Live Tesseract OCR was not executed because the Tesseract executable and traineddata files were not available here.
- No real-label accuracy claim is made. Real agricultural labels still need to be collected, annotated, and evaluated.

## Remaining work that cannot responsibly be marked complete
1. Install Tesseract locally and verify English OCR on real label images/PDFs.
2. Collect and annotate the agreed real-label dataset; keep a held-out evaluation set.
3. Complete the three-image Kannada OCR gate before enabling Kannada OCR.
4. Obtain native-speaker review for Hindi and Kannada phrases and Q&A terms.
5. Review the AI-use acknowledgement and evaluate actual extraction errors.
6. Calibrate image-quality thresholds using real photos, glare, curved containers, and occlusion.

## Safety boundary
AgriLabel AI is a label-reading aid, not a pesticide/fertilizer recommendation engine. It must not calculate or scale doses, infer missing safety information, diagnose crop disease, or claim that a product/use is safe. `READ_OK` means the software matched printed OCR text; it does not mean the physical label or product has been independently verified.


## UI/OCR enhancement pass

- Replaced the plain page heading with a branded hero and applied an accessible forest / sage / cream theme, refined tabs, cards, metrics, upload zones and responsive spacing.
- Added CLAHE local contrast enhancement, bilateral denoising and mild sharpening to the OCR preprocessing path.
- Added a conditional Tesseract sparse-text PSM 11 retry when PSM 6 returns weak text; retry selection is confidence/word-count heuristic and must be validated on the team's real-label dataset.
- Expanded extraction keyword variants for common non-standard headings while preserving the frozen schema and verbatim-dose safety rule.
- No paid service or cloud API added.
- Real-world accuracy remains unverified until the dataset is collected and evaluation is run.
