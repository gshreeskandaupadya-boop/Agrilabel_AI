# AgriLabel AI — Developer Manual

## 1. Environment Setup (Windows 10/11, Python 3.11)

1. Install Python 3.11 and Tesseract OCR (UB-Mannheim Windows installer).
2. Create a virtual environment and install pinned dependencies:
   ```powershell
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   ```
3. Run diagnostics to verify Tesseract executable and language packs:
   ```powershell
   python scripts\ocr_diagnostics.py
   ```

## 2. Schema Ownership & Contract

`agrilabel/schemas/label_schema.py` is owned by Member 4 and exported to `config/frozen_schema_contract.json`. Any field changes must preserve:
- Restricted core field lists (`PESTICIDE_CORE_FIELDS`, `FERTILIZER_CORE_FIELDS`).
- Allowed `FieldStatus` enum values (`VERIFIED` must never be added).
- `MANDATORY_SAFETY_BANNER` presence validation.

## 3. Running Tests & Evaluation

```powershell
# Run full automated test suite
python -m pytest -v

# Run evaluation harness on dataset/annotations/
python scripts\run_evaluation.py

# Generate simulated blur/dark/rotated variants (stored separately from real data)
python -c "from pathlib import Path; from scripts.degradation_generator import generate_degraded_variants; print(generate_degraded_variants(Path('sample.png'), Path('outputs/simulated_degradation')))"
```

## 4. Kannada OCR Go/No-Go Gate

`AppSettings.enable_kannada_ocr` defaults to `False`. Only enable it after installing `kan.traineddata` and verifying acceptable extraction across at least three real Kannada agricultural label images.

## 5. Cut Gates

If team schedule tightens, disable optional modules in strict order:
1. SQLite history UI controls
2. Front/back conflict detection
3. Non-priority phrase-bank entries beyond 10 core phrases per language
4. Optional matplotlib evaluation charts
5. Optional TF-IDF + Logistic Regression line classifier (not implemented in base build)
