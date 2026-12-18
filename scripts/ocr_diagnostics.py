"""Tesseract OCR diagnostic script (Member 2).

Reports whether Tesseract is installed, its version, installed language packs,
missing requested packs, Kannada OCR gate status, and a synthetic OCR smoke test.
"""

from __future__ import annotations

import json
import platform
import importlib.metadata
import sys
from pathlib import Path

import cv2
import numpy as np

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from agrilabel.ocr.engine import get_tesseract_diagnostics, run_ocr_on_image


def build_smoke_test_image() -> np.ndarray:
    """Create a clean synthetic grayscale image with printed label text for OCR smoke testing."""
    canvas = np.full((220, 760), 255, dtype=np.uint8)
    cv2.putText(
        canvas,
        "SYNTHETIC LABEL TEXT",
        (20, 85),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.9,
        (0,),
        2,
        cv2.LINE_AA,
    )
    cv2.putText(
        canvas,
        "SAMPLE LINE TWO",
        (20, 150),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.9,
        (0,),
        2,
        cv2.LINE_AA,
    )
    return canvas


def run_diagnostic() -> dict:
    """Execute full Tesseract diagnostics and return a serializable dict."""
    diag = get_tesseract_diagnostics(requested_languages=("eng", "hin", "kan"))

    if diag.executable_found:
        smoke_img = build_smoke_test_image()
        ocr_res = run_ocr_on_image(
            smoke_img,
            image_id="diag_smoke",
            page=1,
            requested_langs=("eng",),
        )
        if ocr_res.error:
            diag.ocr_test_passed = False
            diag.ocr_test_detail = ocr_res.error
        else:
            diag.ocr_test_passed = bool(ocr_res.full_text.strip())
            diag.ocr_test_detail = (
                f"Smoke OCR extracted {len(ocr_res.words)} words "
                f"(mean confidence: {ocr_res.mean_confidence}%)."
            )

    packages = {}
    for name in ("streamlit", "pytesseract", "opencv-python-headless", "Pillow", "PyMuPDF", "numpy", "pydantic"):
        try:
            packages[name] = importlib.metadata.version(name)
        except importlib.metadata.PackageNotFoundError:
            packages[name] = None
    return {
        "python": platform.python_version(),
        "operating_system": platform.platform(),
        "packages": packages,
        "enabled_languages": [lang for lang in ("eng", "hin") if lang in diag.installed_languages],
        "real_label_verification": "NOT PERFORMED",
        "limitations": "Synthetic smoke test only; Kannada disabled pending real-label review.",
        "executable_found": diag.executable_found,
        "executable_path": diag.executable_path,
        "version": diag.version,
        "installed_languages": diag.installed_languages,
        "requested_languages": diag.requested_languages,
        "missing_languages": diag.missing_languages,
        "kannada_ocr_enabled": diag.kannada_ocr_enabled,
        "ocr_test_passed": diag.ocr_test_passed,
        "ocr_test_detail": diag.ocr_test_detail,
    }


if __name__ == "__main__":
    import argparse
    from config.settings import AppSettings
    from agrilabel.image_processing import load_input_bytes, preprocess_for_ocr
    parser = argparse.ArgumentParser(description="OCR diagnostics; Kannada gate requires human review.")
    parser.add_argument("--kannada-labels", nargs=3, type=Path, metavar="IMAGE")
    args = parser.parse_args()
    report = run_diagnostic()
    if args.kannada_labels:
        import hashlib
        hashes = [hashlib.sha256(p.read_bytes()).hexdigest() for p in args.kannada_labels]
        if len(set(hashes)) != 3:
            parser.error("Supply three distinct real label images.")
        report["kannada_review_status"] = "PENDING_HUMAN_VERIFICATION"
        report["kannada_trials"] = []
        for path in args.kannada_labels:
            pages = load_input_bytes(path.read_bytes(), path.name)
            if len(pages) != 1:
                parser.error("Supply single-page images.")
            prep = preprocess_for_ocr(pages[0].image_bgr)
            result = run_ocr_on_image(prep.processed_image, path.name, requested_langs=("kan",), settings=AppSettings(enable_kannada_ocr=True))
            report["kannada_trials"].append({"file":path.name,"text":result.full_text,"error":result.error,"languages_used":result.languages_used})
    output = json.dumps(report, indent=2, ensure_ascii=True)
    (PROJECT_ROOT / "outputs").mkdir(exist_ok=True)
    (PROJECT_ROOT / "outputs" / "ocr_diagnostics.json").write_text(output + "\n", encoding="utf-8")
    print(output)
