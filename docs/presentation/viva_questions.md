# Likely viva questions

1. **What is the objective?** Help users locate and understand printed label information with source quotations, without giving agricultural advice.
2. **Is a cloud AI API integrated?** No. The original design proposes it; this version uses local OCR and rules. Faculty approval of the substitution remains pending.
3. **Is the coding agent an application runtime model?** No. Development assistance is distinct from runtime API integration.
4. **How does OCR work?** Tesseract returns words, coordinates and engine confidence; the application associates matched source text with available word evidence.
5. **Does OCR confidence certify safety?** No. It is an uncalibrated recognition score, not product safety or extraction accuracy.
6. **What if two sources differ?** The application retains conflict candidates and does not choose a winner automatically; always check the physical label.
7. **How is Q&A grounded?** A deterministic intent router returns supported fields with their quotation, or a missing/unsupported response; it is not an LLM.
8. **Will it calculate doses or advise on mixtures?** No. It refuses calculations and does not confirm compatibility. Printed instructions must be checked on the label.
9. **What does the demo prove?** It exercises extraction, validation, report and Q&A on pre-transcribed synthetic text. It does not prove live OCR or real-label accuracy.
10. **What are the limitations?** Tesseract installation, camera, Windows, browser and real-label evaluation remain pending; translations need native review; complex layouts may fail.
11. **Why no cloud services?** The project targets ₹0 local operation; this is a design choice, not proof of compliance with the cloud-AI requirement.
12. **What is stored?** Optional scan summaries and extracted text are stored in a temporary session-local SQLite database; images are not stored there. Download reports to retain them.
