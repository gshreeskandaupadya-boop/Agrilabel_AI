# AgriLabel AI — OCR repair verification

## Root cause reproduced

A clear white-background demo label had mean luminance 243.97, previously classified as overexposed (threshold 225) despite sharp edges, strong contrast and successful OCR. The report pipeline returned HTTP 422, concealing valid OCR recognition. A second clear white label reproduced the same issue.

## Changes

- Brightness rejection now requires corroborating weak contrast or weak edges; a white background is not inherently overexposed. Genuine blur, blank input and unreliable recognition remain guarded.
- OCR language availability is based on local traineddata files rather than hardcoded flags. The included English model runs offline; no surprise language download. Missing language packs fail explicitly.
- OCR worker initialization has a timeout and error handler; actual recognition errors are returned to the scan UI.
- Corrected production catch-all route and cross-platform npm start command; optional .env is loaded; startup prints localhost.
- Improved scan preview errors, prevention of scanning failed previews, rotation validation, upload error handling and preservation of multi-page conflicts.
- Replaced obsolete Python/Streamlit setup instructions with the current React/Express instructions.

## Executed regression tests

Executed using a local test-only TypeScript loader because the supplied node_modules contained Windows-native esbuild, Rolldown and TypeScript packages. The OCR, image processing and report logic are the actual project source; the loader is not part of the deliverable.

✔ bundled language data is available (0.855526ms)
✔ OCR and report succeed on bundled clean fixture (546.589415ms)
✔ white-background label is not incorrectly rejected (507.54576ms)
✔ blurred and blank images do not generate safety reports (422.112088ms)
✔ invalid language is rejected without attempting a download (0.861134ms)
✔ front/back conflicting values remain flagged (710.806839ms)
✔ manual rotation changes image dimensions (386.585481ms)
✔ a third page cannot silently clear an existing conflict (995.4233ms)
ℹ tests 8
ℹ suites 0
ℹ pass 8
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 3827.750293

## Backend HTTP integration checks (all 11 passed)

Actual Express routes, with a test-only Vite adapter because the platform-specific frontend build tool could not execute here.

- Health: 200.
- Bundled white label: 200, OCR_COMPLETE.
- Bundled clean label: 200, OCR_COMPLETE.
- Additional generated white label: 200, OCR_COMPLETE.
- Blurred label: 422, REUPLOAD_REQUIRED.
- Missing Hindi model: 400.
- Invalid rotation: 400.
- Save report history: 200.
- Reopen report history: 200.
- Deterministic Q&A: 200.
- Delete report history: 200.

## Verify locally after npm ci

- npm run lint and npm run build (not possible here with the supplied Windows-native binaries).
- Open localhost:3000 and test upload, PDF and camera.
- Try real photographed agricultural labels and verify values against original printed text.
- Test optional Hindi traineddata and OpenAI if configured.

No production-readiness guarantee or claim of all possible defects being fixed.

## Second repair — actual YaraBela CAN-27 PDF

Reproduced the original issue: single-block OCR mixed text from the first-aid panel with unrelated packaging artwork. The PDF also contains text-layer instructions. Changed image OCR to automatic layout segmentation and preserved up to 3600 px. Added independent server-side embedded text extraction from the original PDF, provenance and evidence coordinates, full first-aid section extraction, unreadable-fragment rejection, stricter safety-field confidence checks, and a warning when fertilizer packaging is scanned as pesticide. Fertilizer reports now show first-aid and protective information.

Actual Yara PDF results: the first-aid section (727 characters, four contact/exposure headings) is extracted verbatim from the embedded text, without fabricating OCR confidence. Composition and toxicity warning are recovered. The false storage/dose results are no longer accepted. Not all product fields can be found by the deterministic extractor; the brand/model artwork and grade are not inferred.

✔ bundled language data is available (0.933447ms)
✔ OCR and report succeed on bundled clean fixture (613.824301ms)
✔ white-background label is not incorrectly rejected (598.984134ms)
✔ blurred and blank images do not generate safety reports (553.814453ms)
✔ invalid language is rejected without attempting a download (0.780898ms)
✔ front/back conflicting values remain flagged (819.77622ms)
✔ manual rotation changes image dimensions (411.738107ms)
✔ a third page cannot silently clear an existing conflict (1089.134914ms)
✔ garbled first-aid OCR is not accepted for either product category (1.660954ms)
Warning: Cannot load "@napi-rs/canvas" package: "TypeError: Cannot read properties of undefined (reading 'prototype')".
Warning: Cannot polyfill `DOMMatrix`, rendering may be broken.
Warning: Cannot polyfill `Path2D`, rendering may be broken.
✔ actual Yara PDF preserves the entire printed first-aid section (4822.357774ms)
ℹ tests 10
ℹ suites 0
ℹ pass 10
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 9202.443691

HTTP integration: uploaded the original PDF alongside its rasterized page to the real Express /api/scan endpoint with both Fertilizer and Pesticide categories. Both returned HTTP 200 and OCR_COMPLETE, with the complete PDF-native first-aid block. Use Fertilizer for this product.

The PDF.js Node rendering warnings during these tests are due to Windows-native canvas packages in the original installation; embedded text extraction worked. Browser/UI and npm build/typecheck remain unverified in this Linux test environment. No live external vision API was called. The original PDF and rasterized page are provided by the user and included for regression only.

## Third repair — readable results and low-confidence grade recovery

Actual original Yara PDF: the full-page OCR output contained the correct horizontal grade token `27-0-0` with a 0% token confidence and a misread rotated `0-0-42` elsewhere. This was not an API outage. The dense artwork, text orientation and small printed figures made OCR unreliable; the earlier extractor required a clean standalone grade line and therefore correctly left the grade unresolved. A targeted original-resolution numeric-region retry returned the printed `27-0-0` at 89% confidence in the final application test. Evidence alignment now uses the strongest matching reading. Competing grades remain ambiguous, not guessed.

Actual HTTP integration: HTTP 200, OCR_COMPLETE; detected product code CAN-27 (not falsely promoted to the full brand name), NPK 27-0-0, first aid, toxicity warning, label guarantor Yara North America, Inc., and partial printed composition. The full name and missing safety fields are not invented.

Report layout rebuilt: product overview, readable first-aid exposure groups, concise composition list, plain-language statuses, compact missing-field list, expandable evidence, optional audio and export, clearer scan category chooser and optional test samples. Choosing an actual upload exits demo mode so the synthetic sample cannot silently replace the real scan. Original safety quotations and unresolved fields remain available. Fertilizer audio now includes first aid and safety warnings.

The 12 regression tests below include the real-label OCR and presentation helper tests. The HTTP API was also re-tested with the actual original PDF and rendered page. TypeScript build/typecheck and live browser rendering could not be completed here because the old Windows-only node_modules could not execute in Linux. Install fresh dependencies using npm ci and run the browser locally. No live external vision API was added or tested.

✔ bundled language data is available (0.819225ms)
✔ OCR and report succeed on bundled clean fixture (592.909186ms)
✔ white-background label is not incorrectly rejected (773.961516ms)
✔ blurred and blank images do not generate safety reports (438.901426ms)
✔ invalid language is rejected without attempting a download (0.917691ms)
✔ front/back conflicting values remain flagged (844.057654ms)
✔ manual rotation changes image dimensions (372.846673ms)
✔ a third page cannot silently clear an existing conflict (1223.88659ms)
✔ garbled first-aid OCR is not accepted for either product category (1.80648ms)
Warning: Cannot load "@napi-rs/canvas" package: "TypeError: Cannot read properties of undefined (reading 'prototype')".
Warning: Cannot polyfill `DOMMatrix`, rendering may be broken.
Warning: Cannot polyfill `Path2D`, rendering may be broken.
✔ actual Yara PDF preserves the entire printed first-aid section (5146.122043ms)
✔ report presentation groups first-aid text without changing the printed wording (2.238216ms)
✔ different standalone fertilizer grades remain ambiguous instead of picking one (0.328661ms)
ℹ tests 12
ℹ suites 0
ℹ pass 12
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 9710.851459

## Safe K and integrated history repair

- 13/13 backend regression tests passed with Node 24's TypeScript loader (the supplied two-page Safe K PDF plus earlier image/PDF fixtures).
- Safe K was deliberately submitted as pesticide; explicit embedded PDF wording corrected category to fertilizer. Product identity, composition, dose (eight crop rows), directions, precautions, PPE, tank mixing, storage and disposal were extracted independently. No NPK triple or first-aid section was invented.
- Real HTTP multipart scan with original PDF and both page images: success. Verified automatic history insertion, reopening with both thumbnails, question by saved scan ID, correct directions response for "how to use this", persisted question, server restart, restored question and thumbnails, clearing Q&A, and deleting report.
- Full frontend browser, TypeScript check, and Vite build were NOT verified in this environment: the existing dependency directory contains Windows native binaries. Run npm ci, npm run lint, npm run build, npm test and npm run dev in a fresh extraction on Windows.
- OpenAI was disabled throughout the tests. Optional classification is unchanged. OCR and normal label Q&A do not require an API key.

## Hybrid version
- Prior 13 OCR tests passed, including original Safe K and earlier real PDF.
- Hybrid integration test passed with actual OpenAI SDK sending HTTP requests to a local mock Responses endpoint; asserted image payload, strict schema, key header (dummy test key), no store, source-aligned field recovery, unverified candidate handling, semantic multi-field Q&A, refusal before cloud submission, offline opt-out, explicit quota fallback and connection test.
- No real API credentials or billed call used. Real model output quality/permissions and Windows native build/browser are not verified here. In the extracted folder run npm ci, npm run lint, npm run build, npm test, npm run dev, then use Test OpenAI connection and scan a real label.
- Separate HTTP route trial passed: /api/health did not expose the dummy key; /api/ai/test, multipart Safe K scan, /api/qa by saved scan ID, /api/history/:scanId persisted hybrid metadata and answer. All OpenAI requests were handled by a local mock API, not the real provider.

## Gemini multi-provider version
- 13 existing OCR/PDF regression tests passed.
- Gemini mock HTTP GenerateContent integration passed: header key, correct model path, JSON schema, two inline JPEG label images, exact-source field recovery, unverified candidate exclusion, multi-field Q&A, no request for unsafe questions or offline opt-out, fallback on 429, zero-quota diagnostic, explicit provider separation. The existing OpenAI mock regression passed after its test assertion was adjusted to the new precise insufficient-credit diagnostic (15 tests passed across runs).
- Separate running Express HTTP trial passed using mock Gemini endpoint: health, connection test, original Safe K PDF multipart with rendered pages, Gemini mode metadata, saved scan ID Q&A, and persistent history.
- No live Gemini/OpenAI account was used. Real free-tier availability, model accuracy and the user's Windows frontend build/browser remain unverified. Original Linux host dependency directory contains Windows native build dependencies; the source package excludes node_modules.
