"""Core pesticide and fertilizer field extraction (Member 3)."""

from agrilabel.extraction.dictionaries import FIELD_KEYWORDS, FIELD_REGEX_PATTERNS
from agrilabel.extraction.extractor import (
    extract_baseline_regex,
    extract_fields_pipeline_b,
    extract_supplementary_details,
    filter_dose_rows_by_crop,
    is_likely_non_agricultural_text,
)

__all__ = [
    "FIELD_KEYWORDS",
    "FIELD_REGEX_PATTERNS",
    "extract_baseline_regex",
    "extract_fields_pipeline_b",
    "extract_supplementary_details",
    "filter_dose_rows_by_crop",
    "is_likely_non_agricultural_text",
]
