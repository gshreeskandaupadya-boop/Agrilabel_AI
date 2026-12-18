"""OCR-only scan contract and orchestration; no field extraction or advice."""
from __future__ import annotations

import hashlib
import time
import uuid
from dataclasses import asdict
from typing import Literal

import cv2
import numpy as np
from pydantic import BaseModel, Field

from agrilabel.image_processing import assess_image_quality, preprocess_for_ocr
from agrilabel.image_processing.loader import iter_input_bytes
from agrilabel.image_processing.orientation import detect_orientation, detect_skew, expanded_rotation, map_box_to_source
from agrilabel.ocr.engine import get_tesseract_diagnostics, run_ocr_on_image
from agrilabel.schemas import ProductCategory, QualityReport
from config.settings import MAX_PDF_PAGES


class OCRWordResult(BaseModel):
    word_id: str
    text: str
    confidence: float | None
    x: int
    y: int
    width: int
    height: int
    block_num: int
    par_num: int
    line_num: int
    image_id: str
    page: int


class OCRSourceResult(BaseModel):
    source_id: str
    side: Literal['front', 'back']
    filename: str
    content_sha256: str
    page: int
    original_width: int
    original_height: int
    processed_width: int
    processed_height: int
    rotation_degrees: int
    scale_x: float
    scale_y: float
    auto_rotation_degrees: int = 0
    orientation_confidence: float | None = None
    skew_degrees: float = 0.0
    source_to_processed: list[list[float]] = Field(default_factory=list)
    quality: QualityReport
    quality_status: Literal['ACCEPTABLE', 'WARNING', 'REUPLOAD_REQUIRED']
    raw_text: str = ''
    words: list[OCRWordResult] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    error: str | None = None


class OCRScanResult(BaseModel):
    scan_id: str
    product_category: ProductCategory
    selected_languages: list[str]
    engine_version: str | None
    sources: list[OCRSourceResult]
    duration_seconds: float
    status: Literal['OCR_COMPLETE', 'REUPLOAD_REQUIRED', 'ERROR']
    agricultural_indicator: Literal['possible', 'uncertain']


def scan_key(front: tuple[bytes, str], back: tuple[bytes, str] | None,
             category: ProductCategory, languages: tuple[str, ...], rotations: tuple[int, int],
             engine_version: str | None) -> str:
    """Stable session cache key, includes bytes, filenames, options and engine version."""
    h = hashlib.sha256()
    for item in (front, back):
        for value in ((item[0], item[1].encode()) if item else (b'', b'')):
            h.update(len(value).to_bytes(8, 'big')); h.update(value)
    h.update(repr((category.value, languages, rotations, engine_version, 'preprocess-v2')).encode())
    return h.hexdigest()


def scan_ocr(front: tuple[bytes, str], back: tuple[bytes, str] | None,
             category: ProductCategory, languages: tuple[str, ...],
             rotations: tuple[int, int] = (0, 0)) -> OCRScanResult:
    """Run local OCR on each source; reject unavailable language packs rather than fallback."""
    start = time.monotonic()
    diag = get_tesseract_diagnostics(languages)
    if not diag.executable_found:
        raise RuntimeError('Tesseract executable not found. Install it separately and add it to PATH.')
    if not languages or any(lang not in diag.installed_languages for lang in languages):
        raise ValueError('Choose installed OCR language packs before scanning.')
    if 'kan' in languages and not diag.kannada_ocr_enabled:
        raise ValueError('Kannada OCR is disabled pending real-label review.')
    sources = []
    for i, item in enumerate((front, back)):
        if item is None:
            continue
        data, filename = item
        side = ('front', 'back')[i]
        pages = iter_input_bytes(data, filename, image_id_prefix=side, side=side, manual_rotation_deg=rotations[i])
        for page in pages:
            if len(sources) >= MAX_PDF_PAGES:
                pages.close()
                raise ValueError(f'The scan exceeds the {MAX_PDF_PAGES}-page total limit. Split the files.')
            quality = assess_image_quality(page.image_bgr, page.orientation_angle)
            gray = cv2.cvtColor(page.image_bgr, cv2.COLOR_BGR2GRAY)
            blank = float(np.std(gray)) < 4.0
            block = blank or (quality.is_blurry and (quality.is_too_dark or quality.is_too_bright))
            status = 'REUPLOAD_REQUIRED' if block else ('WARNING' if quality.warnings else 'ACCEPTABLE')
            auto, osd_confidence = detect_orientation(page.image_bgr) if not block else (0, None)
            oriented, m1 = expanded_rotation(page.image_bgr, auto) if auto else (page.image_bgr, np.eye(3))
            skew = detect_skew(oriented) if not block else 0.0
            corrected, m2 = expanded_rotation(oriented, -skew) if skew else (oriented, np.eye(3))
            prep = preprocess_for_ocr(corrected)
            scale = np.diag([prep.scale_x, prep.scale_y, 1.0])
            matrix = scale @ m2 @ m1
            result = None if block else run_ocr_on_image(
                prep.processed_image, page.image_id, page=page.page, requested_langs=languages,
                orig_width=prep.processed_image.shape[1], orig_height=prep.processed_image.shape[0])
            if result:
                inverse = np.linalg.inv(matrix)
                for word in result.words:
                    word.x, word.y, word.width, word.height = map_box_to_source(
                        (word.x, word.y, word.width, word.height), inverse, page.width, page.height)
            warnings = list(result.warnings) if result else ['Image appears blank or unreadable. Retake the photo.']
            sources.append(OCRSourceResult(
                source_id=page.image_id, side=side, filename=filename,
                content_sha256=hashlib.sha256(data).hexdigest(), page=page.page,
                original_width=page.width, original_height=page.height,
                processed_width=prep.processed_image.shape[1], processed_height=prep.processed_image.shape[0],
                rotation_degrees=page.orientation_angle, scale_x=prep.scale_x, scale_y=prep.scale_y,
                auto_rotation_degrees=auto, orientation_confidence=osd_confidence, skew_degrees=skew, source_to_processed=matrix.tolist(),
                quality=quality, quality_status=status, raw_text=result.full_text if result else '',
                words=[OCRWordResult(**asdict(word)) for word in result.words] if result else [],
                warnings=warnings, error=result.error if result else None))
            del prep, corrected, oriented, page, gray
    combined = ' '.join(source.raw_text for source in sources).casefold()
    indicators = ('fertilizer', 'fertiliser', 'pesticide', 'ingredient', 'composition', 'agriculture', 'कीटनाशक', 'उर्वरक', 'ಗೊಬ್ಬರ', 'ಕೀಟನಾಶಕ')
    return OCRScanResult(scan_id='ocr-' + uuid.uuid4().hex, product_category=category,
        selected_languages=list(languages), engine_version=diag.version, sources=sources,
        duration_seconds=round(time.monotonic() - start, 3),
        status=('ERROR' if any(s.error for s in sources) else 'REUPLOAD_REQUIRED' if any(s.quality_status == 'REUPLOAD_REQUIRED' or not s.raw_text.strip() for s in sources) else 'OCR_COMPLETE'),
        agricultural_indicator='possible' if any(k in combined for k in indicators) else 'uncertain')
