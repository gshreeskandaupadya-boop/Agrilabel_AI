"""Tesseract OCR engine, diagnostics, and coordinate scaling (Member 2)."""

from __future__ import annotations

import os
import shutil
from dataclasses import dataclass, field
from pathlib import Path
from typing import Dict, List, Optional, Sequence

import numpy as np
import pytesseract

from config.settings import AppSettings

DEFAULT_TESSERACT_CANDIDATES = (
    r"C:\Program Files\Tesseract-OCR\tesseract.exe",
    r"C:\Program Files (x86)\Tesseract-OCR\tesseract.exe",
)


@dataclass
class OCRWord:
    """Single OCR token with original-image pixel coordinates."""

    word_id: str
    text: str
    confidence: Optional[float]
    x: int
    y: int
    width: int
    height: int
    block_num: int
    par_num: int
    line_num: int
    image_id: str
    page: int


@dataclass
class OCRPageResult:
    """OCR result for a single image or PDF page."""

    image_id: str
    page: int
    full_text: str
    words: List[OCRWord] = field(default_factory=list)
    mean_confidence: Optional[float] = None
    languages_used: List[str] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)
    error: Optional[str] = None


@dataclass
class TesseractDiagnostic:
    """Structured report on local Tesseract availability and language packs."""

    executable_found: bool
    executable_path: Optional[str]
    version: Optional[str]
    installed_languages: List[str]
    requested_languages: List[str]
    missing_languages: List[str]
    kannada_ocr_enabled: bool
    ocr_test_passed: bool
    ocr_test_detail: str


def find_tesseract_executable(custom_path: Optional[str] = None) -> Optional[str]:
    """Locate the Tesseract executable on PATH or standard Windows install paths."""
    if custom_path and Path(custom_path).is_file():
        return custom_path

    env_cmd = os.environ.get("TESSERACT_CMD")
    if env_cmd and Path(env_cmd).is_file():
        return env_cmd

    on_path = shutil.which("tesseract")
    if on_path:
        return on_path

    local_appdata = os.environ.get("LOCALAPPDATA")
    candidates = list(DEFAULT_TESSERACT_CANDIDATES)
    if local_appdata:
        candidates.append(
            str(Path(local_appdata) / "Programs" / "Tesseract-OCR" / "tesseract.exe")
        )

    for candidate in candidates:
        if Path(candidate).is_file():
            return candidate
    return None


def _configure_tesseract(custom_path: Optional[str] = None) -> Optional[str]:
    """Point pytesseract to the resolved Tesseract binary if found."""
    exe = find_tesseract_executable(custom_path=custom_path)
    if exe:
        pytesseract.pytesseract.tesseract_cmd = exe
    return exe


def get_tesseract_diagnostics(
    requested_languages: Sequence[str] = ("eng", "hin", "kan"),
    settings: Optional[AppSettings] = None,
    custom_path: Optional[str] = None,
) -> TesseractDiagnostic:
    """Inspect Tesseract installation, version, and traineddata packs."""
    app_settings = settings or AppSettings()
    requested = list(requested_languages)
    exe = _configure_tesseract(custom_path=custom_path)

    if not exe:
        return TesseractDiagnostic(
            executable_found=False,
            executable_path=None,
            version=None,
            installed_languages=[],
            requested_languages=requested,
            missing_languages=requested,
            kannada_ocr_enabled=False,
            ocr_test_passed=False,
            ocr_test_detail=(
                "Tesseract executable not found. Install Tesseract OCR on Windows "
                "(e.g. UB-Mannheim build) and ensure tesseract.exe is on PATH."
            ),
        )

    try:
        version_str = str(pytesseract.get_tesseract_version())
    except Exception as exc:
        version_str = f"Unknown ({exc})"

    try:
        installed = sorted(pytesseract.get_languages(config=""))
    except Exception:
        installed = []

    missing = [lang for lang in requested if lang not in installed]
    kannada_enabled = ("kan" in installed) and app_settings.enable_kannada_ocr

    return TesseractDiagnostic(
        executable_found=True,
        executable_path=exe,
        version=version_str,
        installed_languages=installed,
        requested_languages=requested,
        missing_languages=missing,
        kannada_ocr_enabled=kannada_enabled,
        ocr_test_passed=False,
        ocr_test_detail="Diagnostic check completed; run smoke OCR test to verify text output.",
    )


def _scale_box_to_original(
    left: int,
    top: int,
    width: int,
    height: int,
    scale_x: float,
    scale_y: float,
    orig_width: Optional[int] = None,
    orig_height: Optional[int] = None,
) -> tuple[int, int, int, int]:
    """Map preprocessed OCR box coordinates back into original image pixel space."""
    sx = scale_x if scale_x > 0 else 1.0
    sy = scale_y if scale_y > 0 else 1.0

    ox = max(0, int(round(left / sx)))
    oy = max(0, int(round(top / sy)))
    ow = max(0, int(round(width / sx)))
    oh = max(0, int(round(height / sy)))

    if orig_width is not None:
        ox = min(ox, orig_width)
        ow = min(ow, max(0, orig_width - ox))
    if orig_height is not None:
        oy = min(oy, orig_height)
        oh = min(oh, max(0, orig_height - oy))

    return ox, oy, ow, oh


def _rebuild_lines_from_words(words: List[OCRWord]) -> str:
    """Reconstruct readable line-by-line text from ordered OCR words."""
    lines: Dict[tuple[int, int, int], List[str]] = {}
    for word in words:
        key = (word.block_num, word.par_num, word.line_num)
        lines.setdefault(key, []).append(word.text)
    return "\n".join(" ".join(tokens) for tokens in lines.values() if tokens)


def run_ocr_on_image(
    processed_image: np.ndarray,
    image_id: str,
    page: int = 1,
    requested_langs: Sequence[str] = ("eng",),
    scale_x: float = 1.0,
    scale_y: float = 1.0,
    orig_width: Optional[int] = None,
    orig_height: Optional[int] = None,
    settings: Optional[AppSettings] = None,
    custom_tesseract_path: Optional[str] = None,
) -> OCRPageResult:
    """Run Tesseract OCR on a preprocessed image and return text + word boxes."""
    if processed_image is None or processed_image.size == 0:
        return OCRPageResult(
            image_id=image_id,
            page=page,
            full_text="",
            error="Cannot run OCR on an empty image.",
        )

    app_settings = settings or AppSettings()
    warnings: List[str] = []

    exe = _configure_tesseract(custom_path=custom_tesseract_path)
    if not exe:
        return OCRPageResult(
            image_id=image_id,
            page=page,
            full_text="",
            warnings=warnings,
            error=(
                "Tesseract OCR executable is not installed or not found on PATH. "
                "Install Tesseract OCR to scan images."
            ),
        )

    try:
        installed_langs = set(pytesseract.get_languages(config=""))
    except Exception:
        installed_langs = set()

    usable_langs: List[str] = []
    for lang in requested_langs:
        if lang == "kan" and not app_settings.enable_kannada_ocr:
            warnings.append(
                "Kannada OCR extraction is disabled until verified on three real "
                "Kannada agricultural labels. Kannada UI templates remain available."
            )
            continue
        if lang not in installed_langs:
            warnings.append(
                f"Requested Tesseract language pack '{lang}' is not installed."
            )
            continue
        usable_langs.append(lang)

    if len(usable_langs) != len(requested_langs) or not usable_langs:
        return OCRPageResult(
            image_id=image_id, page=page, full_text="", warnings=warnings,
            error="One or more requested OCR languages are unavailable or disabled.",
        )

    lang_arg = "+".join(usable_langs)
    try:
        data = pytesseract.image_to_data(
            processed_image,
            lang=lang_arg,
            config="--oem 3 --psm 6",
            output_type=pytesseract.Output.DICT,
            timeout=45,
        )
        # Agricultural labels often mix paragraphs, side panels and sparse
        # table-like blocks. Retry with sparse-text segmentation only when
        # the standard block mode returns very little/low-confidence text.
        raw_conf = []
        for item in data.get("conf", []):
            try:
                value = float(item)
                if value >= 0:
                    raw_conf.append(value)
            except (TypeError, ValueError):
                continue
        raw_words = [str(x).strip() for x in data.get("text", []) if str(x).strip()]
        if len(raw_words) < 3 or (raw_conf and sum(raw_conf) / len(raw_conf) < 48):
            try:
                sparse_data = pytesseract.image_to_data(
                    processed_image, lang=lang_arg, config="--oem 3 --psm 11",
                    output_type=pytesseract.Output.DICT, timeout=45,
                )
                sparse_conf = []
                for item in sparse_data.get("conf", []):
                    try:
                        value = float(item)
                        if value >= 0:
                            sparse_conf.append(value)
                    except (TypeError, ValueError):
                        continue
                sparse_words = [str(x).strip() for x in sparse_data.get("text", []) if str(x).strip()]
                default_score = (sum(raw_conf) / len(raw_conf) if raw_conf else 0) + min(len(raw_words), 20)
                sparse_score = (sum(sparse_conf) / len(sparse_conf) if sparse_conf else 0) + min(len(sparse_words), 20)
                if sparse_score > default_score:
                    data = sparse_data
                    warnings.append("Sparse-layout OCR retry (PSM 11) selected; verify every extracted field against the label.")
            except Exception as retry_exc:
                warnings.append(f"Sparse-layout OCR retry was unavailable: {retry_exc}")
    except Exception as exc:
        return OCRPageResult(
            image_id=image_id,
            page=page,
            full_text="",
            languages_used=usable_langs,
            warnings=warnings,
            error=f"Tesseract OCR failed: {exc}",
        )

    words: List[OCRWord] = []
    confidences: List[float] = []
    n_items = len(data.get("text", []))

    for idx in range(n_items):
        raw_text = str(data["text"][idx]).strip()
        if not raw_text:
            continue

        try:
            conf = float(data["conf"][idx])
        except (TypeError, ValueError):
            conf = -1.0
        clamped_conf = max(0.0, min(100.0, conf)) if conf >= 0 else None
        if conf >= 0:
            confidences.append(clamped_conf)

        ox, oy, ow, oh = _scale_box_to_original(
            left=int(data["left"][idx]),
            top=int(data["top"][idx]),
            width=int(data["width"][idx]),
            height=int(data["height"][idx]),
            scale_x=scale_x,
            scale_y=scale_y,
            orig_width=orig_width,
            orig_height=orig_height,
        )

        words.append(
            OCRWord(
                word_id=f"{image_id}_p{page}_w{len(words) + 1}",
                text=raw_text,
                confidence=round(clamped_conf, 2) if clamped_conf is not None else None,
                x=ox,
                y=oy,
                width=ow,
                height=oh,
                block_num=int(data["block_num"][idx]),
                par_num=int(data["par_num"][idx]),
                line_num=int(data["line_num"][idx]),
                image_id=image_id,
                page=page,
            )
        )

    full_text = _rebuild_lines_from_words(words)
    mean_conf = round(sum(confidences) / len(confidences), 2) if confidences else None

    return OCRPageResult(
        image_id=image_id,
        page=page,
        full_text=full_text,
        words=words,
        mean_confidence=mean_conf,
        languages_used=usable_langs,
        warnings=warnings,
        error=None,
    )
