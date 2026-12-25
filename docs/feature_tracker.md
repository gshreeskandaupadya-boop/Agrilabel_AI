# Feature tracker

Statuses: NOT_STARTED, IN_PROGRESS, IMPLEMENTED, VERIFIED, BLOCKED. VERIFIED means the stated automated check ran, not real-world validation. Stage 1 work preserves existing later-stage code without certifying it.

| Feature | Stage | Status | Source | Test coverage / verification | Limitations |
|---|---:|---|---|---|---|
| Configuration, local execution | 1 | VERIFIED | app.py, config/settings.py | AppTest launch, pytest | Windows not checked |
| Design system, branding and responsive shell | 1 | IMPLEMENTED | agrilabel/ui/styles.py, components.py | AppTest only | Browser, responsive width and contrast inspection not performed; no new scanner SVG |
| Navigation and session retention | 1 | VERIFIED | app.py | AppTest six pages, retained synthetic upload | Real browser upload interaction not tested |
| Image upload and preview, category | 1 | IMPLEMENTED | app.py, image_processing/loader.py | image validation and AppTest category/session checks | Browser upload and visual preview not verified |
| Interface phrases and language selection | 1 | IN_PROGRESS | assets/phrase_bank/phrases.json | key consistency, AppTest language switch | Older screens not fully localized; Hindi/Kannada unreviewed |
| Persistent safety warning | 1 | VERIFIED | app.py, ui/components.py | AppTest all six pages | Browser visual inspection pending |
| Source-aware data contracts | 1 | IMPLEMENTED | agrilabel/schemas/label_schema.py | schema and missing fields tests | Existing restricted core plus supplementary fields; no full new schema integration |
| Dataset and synthetic fixtures | 1 | IMPLEMENTED | dataset/, tests/fixtures/ | existing tests | No real annotated labels |
| Windows scripts | 1 | IMPLEMENTED | setup_windows.bat, run_app.bat | static inspection | Not tested on Windows |
| OCR, PDF, camera and quality | 2 | IN_PROGRESS | agrilabel/ocr/, image_processing/ | existing mocked/synthetic tests | Pre-existing; Tesseract absent, no browser/camera test |
| Extraction, validation, conflict and evidence | 3 | IN_PROGRESS | agrilabel/extraction/, validation/, evidence/ | existing synthetic tests | Not evaluated on real labels |
| Full safety report and crop filtering | 4 | IN_PROGRESS | agrilabel/ui/components.py | existing tests | Pre-existing; not validated on real labels |
| Dynamic translation and voice | 5 | IN_PROGRESS | agrilabel/tts/, explanations/ | phrase tests | No dynamic translation; voice availability varies |
| Grounded assistant | 6 | IN_PROGRESS | agrilabel/qa/ | existing deterministic routing tests | Pre-existing, not generative or independently safety validated |
| History, export, security and performance | 7 | IN_PROGRESS | agrilabel/database/, export/ | database tests | Full integration/security/performance not evaluated |
| Real-label evaluation and packaging | 8 | NOT_STARTED | agrilabel/evaluation/, dataset/ | synthetic tests only | No real evaluation; no packaging requested |

## Stage 2 update

| Feature | Stage | Status | Source | Test coverage / verification | Limitations |
|---|---:|---|---|---|---|
| OCR-only scan JSON and source boxes | 2 | IN_PROGRESS | agrilabel/ocr/scanner.py, engine.py, ui/ocr_workspace.py | serialization, mocked word boxes, timeout | Live Tesseract absent; browser/real-label verification pending |
| Scanner contrast and navigation | 2 | IN_PROGRESS | agrilabel/ui/styles.py, app.py | AppTest launch/navigation | No browser or width inspection; actual visual contrast unverified |
| Language selection | 2 | IMPLEMENTED | app.py, ocr/engine.py | unavailable-pack rejection tests | Kannada gated; refresh clears Streamlit data cache |
| PDF and quality gates | 2 | IN_PROGRESS | image_processing/, ocr/scanner.py | PDF render/limit, quality synthetic tests | PDF pages loaded together; thresholds preliminary; multilingual quality feedback incomplete |
| Session reuse and invalidation | 2 | IN_PROGRESS | app.py, ocr/scanner.py | cache-key test, AppTest reset/retention | Full browser upload and setting-change flows unverified |
| Orientation, skew, camera | 2 | IN_PROGRESS | image_processing/loader.py, app.py | EXIF/manual rotation tests | No automatic orientation/deskew; camera unverified |

## Stage 2.1 update

| Feature | Stage | Status | Source | Verification | Limitations |
|---|---:|---|---|---|---|
| Orientation and deskew | 2 | IN_PROGRESS | image_processing/orientation.py, ocr/scanner.py | Synthetic deskew, mocked OSD and affine tests | Live OSD, real labels and accuracy unverified; OSD uncertain results are ignored |
| Sequential PDF OCR | 2 | IMPLEMENTED | image_processing/loader.py, ocr/scanner.py | Iterator laziness and multi-page synthetic tests | Legacy report still batch-loads; browser interaction unverified |
| Multilingual quality feedback | 2 | IMPLEMENTED | quality.py, ui/ocr_workspace.py, assets/phrase_bank/phrases.json | Phrase consistency and low-contrast synthetic tests | Native-speaker review pending; heuristic thresholds not calibrated |
| Scan privacy and retry | 2 | IN_PROGRESS | app.py, ui/components.py | AppTest reset/removal, cache-key tests | Full browser workflow not tested |
| Live OCR integration | 2 | BLOCKED | ocr/engine.py, scripts/ocr_diagnostics.py | Diagnostics and tests executed | Tesseract missing; apt repository unavailable in this sandbox |

## Presentation MVP update

| Feature | Stage | Status | Source | Verification | Limitations |
|---|---:|---|---|---|---|
| Unified OCR → report workflow | MVP | IN_PROGRESS | app.py, agrilabel/presentation.py | synthetic/mocked adapter tests | Tesseract absent; real OCR and browser flow unverified |
| Synthetic pre-transcribed demo | MVP | VERIFIED | agrilabel/presentation.py, assets/demo/ | AppTest and extraction/Q&A tests | Not real OCR, not a real product or evaluation |
| Grouped report, exports, grounded Q&A | MVP | IN_PROGRESS | ui/presentation.py, qa/router.py, export/reports.py | synthetic and regression tests | Limited rule coverage, no real-label accuracy claims |
| UI contrast and toolbar fixes | MVP | IN_PROGRESS | ui/styles.py, .streamlit/config.toml | AppTest launch/navigation | No visual browser verification |
| Private session history | MVP | VERIFIED | ui/session.py, database/ | AppTest and SQLite tests | Temporary session only; no cross-session history |
| Academic/presentation materials | MVP | IMPLEMENTED | docs/presentation/, guideline_compliance.md | manual source review | Faculty approval pending; screenshots and real testing pending |
| Cloud AI runtime integration | MVP | NOT_STARTED | none | code inspection | Not integrated in the Python app; substitution requires faculty approval |
