# AgriLabel AI — Pesticide & Fertilizer Label Safety Guide

React / TypeScript frontend with an Express backend, local Tesseract.js 7 OCR, evidence-based field extraction, safety reports, optional Gemini or OpenAI Vision and semantic evidence Q&A and persistent local scan history.

## Windows: run the project

1. Extract this ZIP and open the **agrilabel_ai** folder in VS Code.
2. Install Node.js 22.12+ (Node 24 LTS recommended).
3. In the VS Code terminal:

```powershell
npm ci
npm run dev
```

Open **http://localhost:3000/** in your browser. Do not open 0.0.0.0. Node dependencies are intentionally excluded from the ZIP so npm installs binaries for your operating system.

## Test OCR immediately

1. Go to Scan Label, select English OCR, and choose pesticide or fertilizer.
2. Upload `public/assets/demo/synthetic_label.png` (a synthetic, white-background label). Do not choose text-only Demo Mode if testing live OCR.
3. Click Scan & Analyse Label. The OCR should recognize the printed text and generate the report.
4. Try a clear real label and compare every extracted field against the original.
5. A genuinely blank or blurred image may still be rejected intentionally.

English traineddata is bundled in `.tessdata-cache/eng.traineddata`. OCR does not need internet access or an API key after dependencies are installed. Hindi is selectable only if a valid, uncompressed `hin.traineddata` file is placed in the same folder; refresh OCR availability. Kannada OCR remains disabled pending verification. PDFs are rendered to images in the browser.

## Activate Gemini hybrid AI (Windows)

1. Create an API key at https://aistudio.google.com/apikey in a free-tier eligible project. Free quotas are limited and can change; inspect https://aistudio.google.com/rate-limit. Do not enable paid billing if you want free-only use.
2. Extract into a fresh non-OneDrive folder (for example C:\Projects\agrilabel_ai), then stop the old server with Ctrl+C.
3. In PowerShell in the new folder run Copy-Item .env.example .env. Open .env in VS Code.
4. Set AI_PROVIDER=gemini, GEMINI_API_KEY=your_actual_key, GEMINI_MODEL=gemini-3.1-flash-lite, PORT=3000. Leave OPENAI_API_KEY empty. Never put your key in chat, VITE_ browser variables, or Git.
5. Run npm ci; only if successful run npm run dev. Open http://127.0.0.1:3000.
6. Scan Label -> Test Gemini connection. This is a small real text request. A successful text test confirms access, not image accuracy. Upload the Safe K PDF or label image with Use Gemini Vision for this scan checked.
7. Check the report processing mode. Ask about the scanned label in Ask AgriLabel.

To use optional OpenAI, set AI_PROVIDER=openai and OPENAI_API_KEY to your OpenAI key; OPENAI_MODEL defaults to gpt-6.1-terra. Restart after changes. Explicit provider selection never silently switches to another paid provider. For fully offline operation set AI_PROVIDER=none or uncheck cloud AI for each action.

Gemini uses the documented GenerateContent API with image inline data and structured JSON schema. Vision sends resized page images plus local text; Q&A sends the question plus readable label facts. Gemini free-tier inputs may be used to improve Google products; do not upload confidential material. Free-tier account/project limits still apply. Paid projects can incur charges. The app makes no automatic quota purchases or cross-provider failover. Quota errors, invalid keys, timeouts and blocked responses yield explicit offline fallback.

Vision proposes printed passages. Only exact local evidence with sufficiently confident word alignment is promoted to readable fields; unmatched AI suggestions remain ambiguous and are excluded from Q&A. Existing readable values and conflicts are preserved. Quotes are not independent safety or agricultural recommendations. Blank or unreadable images may still be rejected by the quality gate. Tests use mock HTTP providers, not live account credentials.

## Commands

- `npm run dev`: Start the local app.
- `npm run lint`: TypeScript check.
- `npm test`: Run OCR regression tests (synthetic and real PDF fixtures).
- `npm run build`: Build the production UI.
- `npm start`: Serve the built UI (run build first).

## Safety and verification

Matches scanned text, not independently verified. Follow the original label and consult an agricultural officer. Missing information is shown explicitly, conflicts are preserved, and dosage is never calculated or scaled. The report is not a safety certificate. UI language changes do not translate label text. Successful scans are automatically saved locally in data/history.json, including extracted text, reduced previews and per-scan Q&A. Original uploaded files are not saved. Delete individual scans or clear history to remove the persisted records. Do not expose the local app publicly.

See TEST_RESULTS.md for executed tests and remaining local checks. Real agricultural label accuracy, browser UI, camera hardware, Hindi recognition and cloud provider account access still need verification on your computer.

## Real-world label repair (YaraBela CAN-27)

For a native PDF, upload the **original PDF**, not a screenshot. The browser renders page images for evidence; the server independently extracts the PDF's actual selectable text. For a PDF with outlined text or scanned pages, image OCR is still used. Select **Fertilizer** for fertilizer packaging. The UI distinguishes embedded PDF text from OCR.

First-aid sections are extracted as full printed blocks, and garbled fragments are marked UNREADABLE. For complex packaging, automatic layout segmentation and a higher image resolution preserve detail. Missing product identity, grade, or other fields are not guessed. Current image-only OCR remains imperfect and the optional Vision integration supplements local extraction without treating unverified model output as fact.

Run `npm test` to repeat regressions including the user-supplied Yara PDF. Its original PDF and rasterized test page are included under `tests/fixtures/` for local verification.

## Simplified report and fine-print grade recovery

Run the updated project and select the product category directly on the scan screen. Upload a real label (the app exits demo mode automatically). The report now shows the detected product code, NPK grade, guarantor and readable safety information first. Open original evidence to see the exact quotations and image position; use the missing-field list to identify what needs a close-up or rescan. The report never treats a missing safety instruction as proof of safety.

The real Yara label's correct numeric grade was re-read using a focused original-resolution OCR crop. This helps with small horizontal numeric triples but does not guarantee every real-world photo can be accurately recognized. The full brand name was not reliably recognized and is not guessed. Use the original PDF for best text-layer extraction. Optional cloud AI integration also processes label images and selects exact evidence for questions.

The initial local verification commands after extraction are npm ci, npm run lint, npm run build, npm run dev, and npm test. See TEST_RESULTS.md for what was actually tested here.

## Safe K regression
Upload `tests/fixtures/yaravita-safe-k.pdf` using Scan Label (not Demo). Select Fertilizer; the report can also correct a mistaken Pesticide selection when explicit fertilizer wording is detected in selectable PDF text. Expect the named product, guaranteed composition, eight crop groups, separate usage, mixing, PPE, precautions, storage and disposal cards. A first-aid section and numeric NPK triple were not found in this PDF. Ask “how to use this”; the answer is the printed Directions for Use, not generated advice. Open Scan History, reopen that report, and try asking a question again after restarting the server.
