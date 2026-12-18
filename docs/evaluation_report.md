# AgriLabel AI — Evaluation Report

**Evaluation Status:** `PENDING`

## 1. Real-Label Evaluation Summary

- **Dataset collected & annotated:** `0` real labels annotated in `dataset/annotations/` at build time (`annotation_template.json` only).
- **OCR/rule-based extraction comparison (Baseline A vs Pipeline B):** `PENDING` — run `python scripts\run_evaluation.py` once real labels are collected, split (aiming for ~8 held-out labels frozen before tuning), and annotated.
- **Kannada OCR 3-image go/no-go gate:** `PENDING / DISABLED` (`enable_kannada_ocr=False` in `config/settings.py`).

## 2. Diagnostics

See `outputs/ocr_diagnostics.json` for the current host observation. Windows verification remains pending.

## 3. Automated Unit & Integration Test Status

Automated unit/integration tests verify the schema, image/PDF loaders, quality checks, mocked Tesseract OCR word-box scaling, extraction, verbatim dose preservation, evidence mapping, status engine, Q&A refusals, front/back conflicts, SQLite CRUD, and evaluation metric formulas using synthetic fixtures and mocked OCR outputs.

> Note: Synthetic fixture tests verify software logic only and **must not** be reported as real-world label OCR accuracy.
