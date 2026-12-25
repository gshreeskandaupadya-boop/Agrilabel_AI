# BIT project guideline compliance

The supplied `../OpenAI_projectGuidelines.pdf` lists seven requirements and allocates 5 marks each to design/implementation, report and presentation. Status is not a faculty decision.

| Requirement | Evidence | Status | Verification / limitation |
|---|---|---|---|
| 1. Real-world domain | README; ppt_content slide 2 | COMPLETE | Agriculture/accessibility documented. |
| 2. Problem, objectives, users, inputs, outputs, constraints | Original specification; slides 3–4 | COMPLETE | Needs team review and report submission. |
| 3. Identify cloud AI tools and technologies used | presentation/feature_comparison.csv | BLOCKED | No cloud runtime API in the Python app; faculty approval for local substitution pending. Development-assistance acknowledgement must be completed by team. |
| 4. Architecture, workflow, AI integration | presentation/architecture.svg; architecture.md | PARTIAL | Local OCR and deterministic rules described; original cloud-AI architecture not integrated in the Python app. |
| 5. Techniques and actual results | presentation/results_summary.md; outputs/pytest_results.txt | PARTIAL | Unit/mocked tests only; no measured real-label OCR or safety accuracy. |
| 6. Functional prototype and demonstration | app.py; presentation/demo_script.md | PARTIAL | Synthetic pre-transcribed demonstration tested with AppTest; real OCR and browser workflow unverified in this environment. |
| 7. Report, source, details, test results, run instructions, AI acknowledgement | README, docs, source and outputs | PARTIAL | Team must prepare/submit report and truthful acknowledgement; local verification pending. |
