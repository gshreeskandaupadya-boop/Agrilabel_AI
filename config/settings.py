"""Application configuration for AgriLabel AI.

All inference and extraction run strictly offline and locally without paid APIs.
"""

from __future__ import annotations

import os
from dataclasses import dataclass

AI_PROVIDER: str = os.environ.get("AI_PROVIDER", "none")

# Mandatory safety strings required across the UI and API outputs.
MANDATORY_SAFETY_BANNER = "Follow the label and consult an agri officer."
READ_OK_DISCLAIMER = "Matches scanned text. Not independently verified."
NOT_DETECTED_WORDING = "Not detected by scan. Check the printed label."
MIXING_DISCLAIMER = "Not being listed does not mean it is safe to mix."
UNSAFE_REFUSAL_MESSAGE = (
    "I can only explain information printed on this label. "
    "I cannot calculate a dose or recommend an application. "
    "Please follow the label and consult an agricultural officer."
)
UNSUPPORTED_QUESTION_MESSAGE = (
    "The label does not mention this. Please ask an agri officer."
)
VERBATIM_DOSE_WARNING = "Never calculate or scale a dose."
EVIDENCE_UNAVAILABLE_MESSAGE = "Evidence location unavailable."

# Upload and decompression-bomb safety limits
MAX_UPLOAD_BYTES = 15 * 1024 * 1024  # 15 MB
MAX_IMAGE_PIXELS = 25_000_000  # ~25 MP cap against decompression bombs
MAX_PDF_PAGES = 5

# Preliminary image quality thresholds (not calibrated on large real datasets).
QUALITY_THRESHOLDS = {
    "low_contrast_std_max": 18.0,
    "min_width_px": 400,
    "min_height_px": 400,
    "blur_laplacian_var_min": 80.0,
    "darkness_mean_luma_min": 45.0,
    "brightness_mean_luma_max": 225.0,
    "glare_pixel_luma_min": 245,
    "glare_area_ratio_max": 0.12,
}

# Supported languages and extraction metadata.
SUPPORTED_UI_LANGUAGES = ("en", "hi", "kn")
DICTIONARY_VERSION = "1.0.0"
SCHEMA_VERSION = "1.0.0"
DEFAULT_DB_PATH = os.path.join("outputs", "agrilabel_history.db")


@dataclass(frozen=True)
class AppSettings:
    """Immutable runtime settings container."""

    ai_provider: str = AI_PROVIDER
    schema_version: str = SCHEMA_VERSION
    dictionary_version: str = DICTIONARY_VERSION
    db_path: str = DEFAULT_DB_PATH
    enable_kannada_ocr: bool = False  # Gated by 3-image Kannada OCR check
