# AgriLabel AI — AI & Automation Use Acknowledgement

**Status:** `PENDING STUDENT REVIEW & SIGN-OFF`

## 1. Runtime Application AI / ML Components

- **Generative AI API in Application:** **None** (`AI_PROVIDER=none` in `config/settings.py`). No OpenAI, Gemini, or paid cloud API is used in the application.
- **OCR Engine:** Tesseract OCR (open-source LSTM-based optical character recognition engine, executed locally).
- **Image Processing:** OpenCV and Pillow (deterministic grayscale, bilateral filtering, Laplacian blur variance, luminance checks, EXIF transpose).
- **Extraction & Q&A:** Strictly deterministic keyword dictionaries, regular expressions, verbatim dose block grouping, and rule-based refusal/routing logic.

## 2. Development Coding Assistant Disclosure

- **Prior project record (unverified by this session):** Google Antigravity CLI. The team must confirm or correct this historical claim.
- **This work:** An Arena.ai coding agent assisted with code, tests and documentation. This is development assistance, not OpenAI runtime API integration.
- **Tasks Assisted:** Project structure scaffolding, schema/module implementation, unit test creation, evaluation harness, and documentation drafts.

## 3. Student Review, Testing & Understanding Log (PENDING)

Each team member must complete and replace `PENDING` below only after personally reading, running, and verifying their owned files:

| Member | Owned Modules | Files Personally Reviewed | Tests Personally Run | Ready for Viva |
|---|---|---|---|---|
| Member 1 | `app.py`, `agrilabel/ui/`, `agrilabel/database/`, `assets/phrase_bank/` | `PENDING` | `PENDING` | `PENDING` |
| Member 2 | `agrilabel/image_processing/`, `agrilabel/ocr/`, `agrilabel/evidence/`, `scripts/` | `PENDING` | `PENDING` | `PENDING` |
| Member 3 | `agrilabel/extraction/`, `agrilabel/qa/`, `agrilabel/explanations/` | `PENDING` | `PENDING` | `PENDING` |
| Member 4 | `agrilabel/schemas/`, `agrilabel/validation/`, `agrilabel/evaluation/`, `docs/metrics.md` | `PENDING` | `PENDING` | `PENDING` |
