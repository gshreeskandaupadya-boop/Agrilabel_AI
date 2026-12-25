# Slide content — AgriLabel AI (10 slides)

## 1. Title
AgriLabel AI: Pesticide & Fertilizer Label Safety Guide. Team names and course: add your own details. **Follow the label and consult an agri officer.**

## 2. Introduction to the application
Agriculture and accessibility prototype; intended for farmers, workers, retailers and students. Separates extraction, validation and explanation; exposes source text rather than recommending treatment.

## 3. Problem Description
Printed labels are dense, technical and sometimes difficult to read. A misread safety instruction can be harmful. The tool helps users locate printed information but is not an authority on safe chemical use.

## 4. Objectives, users, inputs and outputs
Input: front/back photos or PDF and label OCR languages. Output: structured fields, quotation, status and optional word-level evidence. Constraints: local CPU, ₹0 paid services, missing/uncertain fields explicit, never calculate doses.

## 5. Cloud AI tools, models, or APIs used in the application
Original specification proposes cloud vision, text and TTS APIs. **None are integrated at runtime.** The current substitute is local Tesseract OCR plus Python rules; faculty approval for this substitution is pending. Arena coding agent assisted development; team should accurately disclose all tools they personally used. See feature_comparison.csv.

## 6. Proposed system architecture and workflow
Insert `architecture.svg` for the **actual** local workflow. If discussing the initial proposal, use `proposed_openai_architecture.svg` with its NOT IMPLEMENTED label.

## 7. Workflow and techniques
Upload → quality heuristics → orientation/preprocessing → Tesseract word OCR → deterministic extraction → validation and source evidence → report and grounded Q&A. OCR confidence is not safety certification. Unsupported and unsafe questions are refused.

## 8. Sample inputs and outputs
Use the actual labeled **synthetic educational sample** in the app. This demo uses pre-transcribed text and bypasses OCR; no OCR boxes or confidence are manufactured. Ask for the active ingredient and show its fictional source quote. [Insert genuine local screenshots after checklist.]

## 9. Results — relevant tables, screenshots, sample inputs and outputs
Use the current summary in `results_summary.md` and actual `outputs/pytest_results.txt`. Passing unit tests are not accuracy measurements. Real-label evaluation, live OCR in this environment, browser and camera testing remain pending. [Insert genuine screenshots.]

## 10. Limitations, future scope and conclusion
Native-speaker review, real-label testing, complex/curved labels, dynamic translation and regional voice remain future work. Confirm the cloud-API substitution with faculty. This is a prototype, not an agricultural safety certificate.
