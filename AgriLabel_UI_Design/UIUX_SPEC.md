# AgriLabel AI: UI/UX specification

Images in `desktop/` and `mobile/` share file names with the headings below.

## 1. Design idea
The user is often outdoors, on a phone, holding the bottle. So: safety before detail, plain words, large targets, and **proof next to every value** (a clip of the printed line).

## 2. Rules that must not change
- "Follow the label and consult an agri officer." on every screen and in the PDF.
- Never calculate, scale or recommend a dose. Show it verbatim.
- Never pick a winner between front and back. Never call anything "verified" or "safe". No green status.
- "Not detected by scan" never means "not on the label".
- Offline, no paid service, photos never saved.

## 3. Visual system
| Token | Value | Use |
|---|---|---|
| ink | #10221A | text |
| leaf | #14532D | primary buttons, active navigation, headings |
| mint | #E4F0E7 | selected profile |
| paper / field | #FFFFFF / #F1F3F0 | surfaces / page |
| line | #D3DBD5 | dividers |
| muted | #4D5E55 | helper text |
| hazard | #F2C200 | safety banner with black diagonal edge (only here) |
| danger | #B3261E | conflict, retake, refusal |
| amber | #8A4B00 on #FFF4D6 | "check this" and dose box |
| slate | #44546A | read / not detected status |

- Type: Noto Sans, Noto Sans Devanagari, Noto Sans Kannada (bundle the font files; no web requests). Page title 30 px desktop, 25 px mobile; section 21; value 18; body 16; helper 13.
- Buttons: 48 px high, 10 px radius. One filled primary button per view. Small buttons 44 px.
- Status chips always have icon + words, never colour alone.

| Stored status | Shown as |
|---|---|
| READ_OK | Read from label |
| AMBIGUOUS | Unclear, check bottle |
| UNREADABLE | Could not read (red) |
| CONFLICT | Front and back differ |
| NOT_DETECTED | Not detected by scan |
| NOT_APPLICABLE | hidden on screen |

## 4. Layout
**Desktop (above 700 px):** 244 px left rail (Home, Scan, Report, Ask, History, Help and about, Settings; bottom: profile, End session). Banner across the content column. Content max 1180 px. Report adds a 280 px sticky action column.

**Mobile (700 px and below):** top bar (logo, language, settings), banner, one column, bottom tabs (Home, Scan, Report, Ask, History). Report has a sticky Listen + Download PDF bar above the tabs. Dialogs become bottom sheets. Help is reached from Settings; End session is at the bottom of Settings.

## 5. Flow
Welcome → Login (profile + PIN, or guest) → Home → Add photos → Check photos → Reading → Report → (Evidence, Conflict, Ask, PDF) → History → End session → Closed.
Blurred or dark photo: Check photos → Retake. No report is produced.

## 6. Screens

### 01_welcome
Logo, one-sentence purpose, three-way language switch, review-status note, Continue. Shown on first launch and after clearing data.

### 02_login
List of local profiles with last scan date, 4-digit PIN boxes, Sign in, Continue as guest, Create a new profile. No email, phone or internet.
- Desktop: centred 460 px card. Mobile: full width card.

### 03_create_profile
Name, PIN, PIN again, language. States plainly that the PIN separates reports and does not encrypt them. Button stays disabled until the PINs match.

### 04_login_error
Red PIN boxes, "Wrong PIN. 4 tries left." After 5 wrong tries, wait 60 seconds. Guest is always available.

### 05_home
Greeting, one large Scan block (Scan a label, Try a sample), up to 5 recent reports with their most important status, and what the app will not do.
- Empty state: replace recent reports with "No saved reports yet. Scan your first label."
- Sample: show "Synthetic demonstration, not a real product" and no photo clips or boxes, because OCR is bypassed.

### 06_scan_start
Four-step bar, Pesticide/Fertilizer switch, optional crop name, Front (needed) and Back (optional) slots with Take photo and Choose file, three photo tips. Desktop: two slots side by side. Mobile: stacked. "Read" is not offered until a front photo exists.

### 07_scan_ready
Both previews with a plain quality sentence, Rotate, Retake, Remove. Primary: Read this label. Soft warnings (glare, possible crop) show under the photo and still allow reading.

### 08_scan_retake
Red message saying what is wrong and what to do; the bad photo is outlined. Only action: retake. Variants: too dark, too bright, not an agricultural label, too few words read. If the text reader is not installed, the same block says so and links to Settings.

### 09_reading
Thumbnail and four real progress steps. Cancel returns to 07. Old results are cleared before this starts.

### 10_report
Order, top to bottom:
1. Product name, type, date, pages. "Sample data" or demo warning when relevant.
2. **Check these on the bottle**: every conflict, unclear, unreadable and not-detected item.
3. **Safety first**: protective equipment, toxicity, precautions, first aid, do not mix (with "Not being listed does not mean it is safe to mix.").
4. **Use on the crop**: dose box, crops, method, waiting period.
5. **Storage and disposal.**
6. **About the product**: active ingredient, composition, concentration, manufacturer, expiry date, NPK grade (fertilizer). Show only fields that apply.
7. Collapsed "Show all scanned text" (untrusted raw text) and the meaning of "Read from label".

Each row: field name, status chip, value, photo clip, "Front of label. Tap to see on photo". No clip available: show the quoted words instead.
- Desktop action column: Download PDF report (primary), Read safety warnings aloud, Ask about this label, section links, photo thumbnails, Scan another label. Save is automatic for profiles; guests keep it until the session ends.
- Mobile: single column, sticky Listen + Download PDF.
- Read aloud is English only and needs a local voice; otherwise disable it and say why.

### 11_evidence
Source photo with a box around the exact words, value, page. Dialog on desktop, bottom sheet on mobile.

### 12_conflict
Both values side by side with their clips. No default, no "use this one".

### 13_ask
Six quick questions, chat, text box, Clear conversation. Every answer quotes the label. Dose-math, advice and jailbreak requests show a red refusal; dose refusal still shows the printed dose if it was read. With no report: "Scan a label first" and a Scan button.

### 14_history
Search, category, date. Rows with status, Open, PDF, delete. Reopened reports have no photo clips. Empty: "No saved reports" + Scan a label. No match: "No report matches" + Clear filters.

### 15_delete
Names the report, checkbox must be ticked before Delete is enabled. Same pattern for Clear all history and Delete profile.

### 16_help
Three steps, status meanings, glossary, limits. Put the project details (tools, architecture, results, AI-use acknowledgement) in a collapsed "About this project" block below.

### 17_settings
Screen language, text size, reading language, voice and speed, profile actions, and a collapsed "For developers" block holding the OCR diagnostics that used to clutter the scan page.

### 18_pdf_ready
File name `AgriLabel_<Product>_<YYYY-MM-DD>.pdf`, one Download PDF button. PDF is the only format.

### 19_end_session
Warns if the current report was not downloaded. Download PDF first, End session, Stay here.

### 20_closed
Confirms what was cleared and what stays, repeats safe-use advice, Sign in again.

## 7. PDF report
A4, offline, usually 2 pages. See `pdf_report/sample_report.pdf`.
- Every page: green title band, yellow banner, footer with "Not an official agricultural safety certificate", scan ID, page n of N.
- Page 1 starts with demo warning (if any), product, "Check these on the bottle", then Safety first.
- Three columns: field, value + printed clip, status and source.
- Dose in an amber box with "Never calculate or scale a dose."
- Conflicts list both values and both quotes.
- A row never splits across pages. All label text is HTML-escaped.
- Limit: a single row taller than one page is not supported; shorten by showing the value once if it ever happens.

## 8. Accessibility
Contrast AA or better, visible 3 px focus outline, full keyboard use, labels on icon buttons, 44 px targets, no information by colour alone, text-size setting up to 130%.

## 9. What is new compared with the current app
Login and profiles, per-profile saved history (today it is temporary), End session and closed screens, bottom tabs, photo clips in the report and PDF, expiry date and NPK grade shown in the report, one download format.
