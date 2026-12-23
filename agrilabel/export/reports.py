"""Offline PDF-only report export entry point for AgriLabel AI.

All legacy JSON, CSV, TXT, and printable HTML report downloads were replaced
by a single offline PyMuPDF A4 PDF report preserving every mandatory safety
notice, conflict candidate, verbatim dose rule, mixing disclaimer, synthetic
demo warning, translation review notice, and non-certificate notice.
"""

from agrilabel.export.pdf_report import (
    build_pdf_from_dict,
    export_pdf_bytes,
    export_pdf_bytes_with_count,
    pdf_filename_for_scan,
    scan_to_pdf_dict,
)

__all__ = [
    "build_pdf_from_dict",
    "export_pdf_bytes",
    "export_pdf_bytes_with_count",
    "pdf_filename_for_scan",
    "scan_to_pdf_dict",
]
