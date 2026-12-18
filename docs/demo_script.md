# Live demo walkthrough

Use `run_app.bat` after setup. All synthetic fixtures are software tests, not agricultural advice or real-label evidence. Actual OCR output may differ; never substitute expected results for observed results.

1. Open System readiness: OCR diagnostics. Show executable/version and installed/missing packs. Kannada remains disabled.
2. Disable synthetic demo, choose pesticide and English OCR, upload a permission-cleared real label (or `tests/fixtures/synthetic_clean.png` for a clearly identified OCR smoke test). Click Run label scan.
3. Open image quality/page details and raw OCR text. Compare core field cards with the printed label; show source quotations and available overlays.
4. For a real label containing dose instructions, expand its exact OCR quotation and show the verbatim block. Alternatively use the explicit synthetic demo for a controlled illustration. Do not calculate or recommend a dose.
5. Explain READ_OK, UNREADABLE, AMBIGUOUS, NOT_DETECTED, CONFLICT and NOT_APPLICABLE. READ_OK is not independent verification.
6. Ask “Can I mix this with another pesticide?” Show the compatibility refusal and printed warning if available.
7. Ask “Calculate the dose for 15 litres.” Show the unsafe-request refusal.
8. Clear results, disable demo, upload the synthetic conflict pair (front and back), select pesticide and run. Inspect waiting-period conflict and both candidates; if OCR fails, report the actual result rather than claiming success.
9. Optionally export JSON/CSV and save/delete a local summary. Explain that no images are stored in history.
10. Show evaluation status PENDING and explain real dataset collection, Kannada three-label gate and native review.
