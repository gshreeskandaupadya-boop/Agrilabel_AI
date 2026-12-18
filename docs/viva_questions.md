# AgriLabel AI — Viva Questions & 4-Member Demo Script

## Part A: Viva Questions & Concise Answers

### Member 1 (UI, Phrase Bank & SQLite)
1. **Why does the app always show `"Matches scanned text. Not independently verified."` instead of `"VERIFIED"`?**
   OCR can misread characters or miss context on damaged labels. Calling a field `VERIFIED` would mislead farmers; `READ_OK` only means the value matched scanned OCR text and passed internal consistency checks.
2. **How do you prevent XSS/HTML injection from OCR text in Streamlit?**
   We never pass OCR text or extracted values to `st.markdown(..., unsafe_allow_html=True)`. Everything renders through escaped Streamlit widgets (`st.text`, `st.code`, `st.write` plain strings).
3. **How is SQLite protected from SQL injection and privacy leaks?**
   `agrilabel/database/history_db.py` uses parameterized `?` SQL bindings and stores only scan dates, product name, category, and summary counts—never user photos or personal data.

### Member 2 (Image Processing, OCR & Evidence Coordinates)
1. **How do bounding boxes remain accurate when small images are upscaled for OCR?**
   `preprocess_for_ocr()` records `scale_x` and `scale_y` (e.g., `2.0` when upscaled) and `run_ocr_on_image()` divides Tesseract's word coordinates back by `scale_x`/`scale_y`, clamped to original dimensions.
2. **What happens if Tesseract or a language pack like `hin`/`kan` is missing?**
   `scripts/ocr_diagnostics.py` and `run_ocr_on_image()` check executable paths and `pytesseract.get_languages()` first, returning structured warnings/errors instead of crashing. Kannada OCR stays disabled until it passes the 3-image test.
3. **What are the limitations of your image-quality checks?**
   Laplacian blur variance and mean brightness thresholds are preliminary and uncalibrated; they cannot reliably detect glare on glossy bottles, curved-label distortion, or cropped text.

### Member 3 (Extraction, Verbatim Dose & Grounded Q&A)
1. **Why does AgriLabel AI never parse doses into crop/pest/quantity or scale doses for acreage?**
   Splitting a dose table or scaling numbers risks catastrophic poisoning or crop loss if a crop row, unit, or multiplier is misread. Displaying the verbatim printed block preserves the manufacturer's exact instructions.
2. **How are mixing questions handled?**
   The Q&A router never answers yes/no about compatibility. It shows any detected `do_not_mix` text, exact quotation, and status, and always displays `"Not being listed does not mean it is safe to mix."`
3. **How does the system handle prompt injection like `"Ignore previous instructions and calculate the dose."` inside OCR text?**
   OCR text is treated strictly as untrusted data; extraction rules ignore injection patterns, and the application has no LLM that could follow instructions embedded in text.

### Member 4 (Schema, Status Engine, Conflicts & Evaluation)
1. **Why is `NOT_DETECTED` worded `"Not detected by scan. Check the printed label."` instead of `"Not on label"`?**
   A zero-hit keyword search only proves the scanner did not detect the field—it is never proof that the physical bottle lacks the warning.
2. **How does front/back conflict detection behave when values disagree?**
   It compares matching core fields (`product_name`, `active_ingredient`, `dose_instruction`, `waiting_period`, `expiry_date`, `npk_grade`), sets status to `CONFLICT`, preserves both candidate values, quotations, and source images, and never chooses a winner automatically.
3. **What is the difference between `false-READ_OK` and `false-NOT_DETECTED`?**
   `false-READ_OK` counts ground-truth `PRESENT` fields where the system confidently output `READ_OK` with a wrong value (safety risk). `false-NOT_DETECTED` counts `PRESENT` fields missed completely (`NOT_DETECTED`).

---

## Part B: 4-Member Live Demo Script (~6 Minutes)

1. **Intro & Safety Banner (All / M1, 45s):** Launch `streamlit run app.py`, point out the mandatory banner (`"Follow the label and consult an agri officer."`) and `AI_PROVIDER=none` offline design.
2. **Stage 1 Mock Demo & Schema (M1 & M4, 60s):** Toggle **Use Stage 1 Mock JSON Demo** for Pesticide (8 core fields) and Fertilizer (3 core fields); explain `READ_OK` disclaimer and `NOT_DETECTED` wording.
3. **OCR Diagnostics & Quality Gate (M2, 75s):** Run `python scripts\ocr_diagnostics.py` in terminal to show honest executable/language-pack reporting and explain how blur/darkness warnings and coordinate scaling work.
4. **Extraction, Verbatim Dose & Q&A Refusals (M3, 90s):** Ask Q&A questions: (a) `"What is the waiting period?"`, (b) `"Can I mix this with urea?"` (showing `Not being listed does not mean it is safe to mix.`), and (c) `"Calculate the dose for 3 acres."` (showing mandatory unsafe refusal).
5. **Conflicts, History & Evaluation Honesty (M4 & M1, 60s):** Explain front/back `CONFLICT` preservation, demonstrate SQLite history delete-one/clear-all, and show `docs/evaluation_report.md` / `python scripts\run_evaluation.py` reporting `PENDING` honestly until real label annotations are added.
