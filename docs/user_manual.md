# AgriLabel AI — User Manual

**Important:** *Follow the label and consult an agri officer.*

## 1. Selecting Language and Product Category

- **Display Language:** Choose **English**, **हिन्दी (Hindi)**, or **ಕನ್ನಡ (Kannada)** in the sidebar. Note that Hindi and Kannada templates show a banner indicating whether native-speaker review is still pending.
- **Product Category:** Select **Pesticide** (8 core fields) or **Fertilizer** (3 core fields).

## 2. Uploading a Label

- Upload a **Front Label** (`.png`, `.jpg`, `.jpeg`, `.bmp`, `.tiff`, `.webp`, or `.pdf`).
- Optionally upload a **Back Label** to detect front/back conflicts.
- You can also toggle **Use Stage 1 Mock JSON Demo** in the sidebar to inspect sample cards without running OCR.

## 3. Understanding Status Badges

| Status | Meaning | What You Should Do |
|---|---|---|
| `READ_OK` | Matches scanned text. Not independently verified. | Cross-check important numbers against the printed bottle/packet. |
| `UNREADABLE` | Scan confidence or image quality was too low. | Retake the photograph in bright, even light without blur. |
| `AMBIGUOUS` | Multiple interpretations or format mismatches detected. | Inspect the physical label carefully. |
| `NOT_DETECTED` | Not detected by scan. Check the printed label. | Do **not** assume the information is absent from the bottle; read the physical label. |
| `CONFLICT` | Front and back label images disagree. | Compare the physical packaging and consult an agricultural officer if unresolved. |
| `NOT_APPLICABLE` | Field does not apply to the chosen category. | No further action required. |

## 4. Asking Questions (Grounded Q&A)

- You can ask about printed fields such as active ingredient, waiting period, PPE, NPK grade, storage, or mixing warnings.
- **Mixing questions:** AgriLabel AI shows printed `Do-Not-Mix` text if found, never answers yes/no about compatibility, and always warns: *"Not being listed does not mean it is safe to mix."*
- **Refused questions:** Requests to calculate doses for an area, recommend sprays/products, or diagnose pests/diseases are always refused.

## 5. Local Scan History

- Clicking **Save Scan Summary to Local History** stores only text metadata (date, product name, category, summary) in a local SQLite database—never your photos.
- You can delete individual entries or clear all history at any time.
