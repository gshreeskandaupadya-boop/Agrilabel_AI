"""Tesseract OCR wrapper, diagnostics, and word-box extraction (Member 2)."""

from agrilabel.ocr.engine import (
    OCRPageResult,
    OCRWord,
    TesseractDiagnostic,
    find_tesseract_executable,
    get_tesseract_diagnostics,
    run_ocr_on_image,
)

__all__ = [
    "OCRPageResult",
    "OCRWord",
    "TesseractDiagnostic",
    "find_tesseract_executable",
    "get_tesseract_diagnostics",
    "run_ocr_on_image",
]
