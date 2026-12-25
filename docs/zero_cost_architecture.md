# Zero-Cost Architecture Documentation

## Project Budget: ₹0 (Zero Indian Rupees)

This project operates with a strictly zero-cost budget. No paid APIs, cloud services, or commercial AI models are used at any point.

## AI Provider Substitution

| Original Specification | Zero-Cost Alternative | Status |
|------------------------|----------------------|--------|
| Cloud vision API (original specification) | Tesseract OCR + deterministic regex/rule-based extraction | ✅ Implemented |
| Cloud speech-to-text API (original specification) | eSpeak NG + Windows System.Speech SAPI (offline TTS) | ✅ Implemented |
| Cloud embeddings API (original specification) | Keyword matching + field detection logic | ✅ Implemented |
| Cloud translation API (original specification) | Static phrase bank with en/hi/kn templates (reviewed: false until native review) | ✅ Implemented |
| Cloud text completion API (original specification) | Finite-state intent detection in QA router | ✅ Implemented |

## Vision API Replacement

- **Original**: cloud vision model for label understanding
- **Alternative**: Tesseract OCR (open-source, locally executable) with `pytesseract` wrapper
- **Capabilities**: Text extraction from label photographs, PDFs, rotated/captured images
- **Limitations**: No semantic understanding beyond OCR text; extraction relies on keyword dictionaries and regex patterns
- **Resource usage**: CPU-only, ~200-500ms per image on 8GB RAM laptop

## Translation API Replacement

- **Original**: cloud model or similar for multilingual translation
- **Alternative**: Static phrase bank loaded from `assets/phrase_bank/phrases.json`
- **Languages**: English, Hindi (`hin`), Kannada (`kan`)
- **Review status**: `reviewed: false` for Hindi and Kannada until native speaker approval
- **Mechanism**: Fixed key-to-phrase mapping; no dynamic translation of arbitrary text
- **Limitation**: Can only translate pre-approved user interface phrases; agricultural label text remains in original English

## Text-to-Speech API Replacement

- **Original**: cloud or commercial TTS API
- **Alternative**: 
  - Windows `System.Speech.Synthesis.SpeechSynthesizer` (offline, system-installed English voice)
  - `eSpeak NG` open-source TTS engine (if installed)
- **Language support**: English (always available), Hindi and Kannada (dependent on installed voice fonts)
- **Never substitutes**: Hindi/Kannada requests read as English - explicit limitation displayed to user
- **Audio generation**: On-demand WAV file creation; no cached or pre-generated audio

## Q&A and NLP Replacement

- **Original**: cloud model for conversational Q&A
- **Alternative**: Deterministic rule-based QA router with:
  - Pattern matching for unsafe requests (dose calculation, recommendations, diagnosis)
  - Multilingual keyword lists for core field routing
  - Conflict detection and status-aware responses
  - Mandatory refusal for unsupported questions

## Database and Storage

- **Original**: Cloud database (PostgreSQL, Firestore, etc.)
- **Alternative**: Local SQLite database (`outputs/agrilabel_history.db`)
- **Data stored**: Scan metadata summaries only; full-resolution images never stored
- **Parameterized SQL**: All queries use `?` placeholders to prevent SQL injection
- **No external transmission**: Uploaded images stay on local device

## Performance Targets (8 GB RAM, CPU Only)

| Metric | Target |
|--------|--------|
| OCR latency per image | < 500 ms |
| Memory usage | < 400 MB sustained |
| Scan pipeline (end-to-end) | < 3 seconds |
| Cache size (phrase bank) | < 5 MB |
| SQLite query latency | < 50 ms |

## Dependency Policy

- All Python packages pinned to tested compatible versions in `requirements.txt`
- No optional dependencies that require paid accounts
- All binaries (Tesseract, eSpeak NG) installed separately per free installation guidance
- Zero cloud or API key requirements for normal operation

## Academic Honesty

- Deviation from original cloud API architecture is explicitly documented
- No claim of cloud API integration in the Python application
- `AI_PROVIDER=none` environment variable setting confirms zero-cost architecture
- AI tools used during development (code generation, testing) are distinct from models integrated into the running application
