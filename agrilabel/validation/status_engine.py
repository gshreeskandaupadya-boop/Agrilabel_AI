"""Status engine and numeric/unit consistency validation (Member 4)."""

from __future__ import annotations

import re
from typing import Dict, Optional

from agrilabel.schemas import (
    ExtractedField,
    FieldStatus,
    QualityReport,
    default_action_for_status,
)
from config.settings import NOT_DETECTED_WORDING, READ_OK_DISCLAIMER

LOW_OCR_CONFIDENCE_THRESHOLD = 45.0
BLUR_CONFIDENCE_THRESHOLD = 60.0

_NPK_FORMAT_RE = re.compile(r"\b\d{1,2}(?:\.\d+)?\s*[\-:]\s*\d{1,2}(?:\.\d+)?\s*[\-:]\s*\d{1,2}(?:\.\d+)?\b")
_HAS_DIGIT_RE = re.compile(r"\d")


def _normalize_whitespace(text: str) -> str:
    return " ".join(text.split())


def validate_field_status(
    field_obj: ExtractedField,
    quality_report: Optional[QualityReport] = None,
    page_mean_confidence: Optional[float] = None,
) -> ExtractedField:
    """Validate an extracted field and assign its reliability status and user action."""
    notes = list(field_obj.validation_notes)

    if field_obj.status == FieldStatus.NOT_APPLICABLE:
        return field_obj.model_copy(
            update={
                "recommended_action": default_action_for_status(FieldStatus.NOT_APPLICABLE),
            }
        )

    if field_obj.status == FieldStatus.CONFLICT:
        return field_obj.model_copy(
            update={
                "recommended_action": default_action_for_status(FieldStatus.CONFLICT),
            }
        )

    if field_obj.status == FieldStatus.AMBIGUOUS or len(field_obj.candidate_values) > 1:
        return field_obj.model_copy(
            update={
                "status": FieldStatus.AMBIGUOUS,
                "validation_notes": notes,
                "recommended_action": default_action_for_status(FieldStatus.AMBIGUOUS),
            }
        )

    if field_obj.status == FieldStatus.NOT_DETECTED or not field_obj.value:
        return field_obj.model_copy(
            update={
                "value": None,
                "status": FieldStatus.NOT_DETECTED,
                "recommended_action": NOT_DETECTED_WORDING,
            }
        )

    if not (field_obj.source_quotation and field_obj.source_quotation.strip()):
        notes.append("No source quotation; the value cannot be confirmed.")
        return field_obj.model_copy(update={
            "status": FieldStatus.AMBIGUOUS,
            "validation_notes": notes,
            "recommended_action": default_action_for_status(FieldStatus.AMBIGUOUS),
        })

    effective_conf = (
        field_obj.ocr_confidence
        if field_obj.ocr_confidence is not None
        else page_mean_confidence
    )

    if effective_conf is not None and effective_conf < LOW_OCR_CONFIDENCE_THRESHOLD:
        notes.append(
            f"OCR confidence ({effective_conf:.1f}%) is below {LOW_OCR_CONFIDENCE_THRESHOLD}%."
        )
        return field_obj.model_copy(
            update={
                "status": FieldStatus.UNREADABLE,
                "validation_notes": notes,
                "recommended_action": default_action_for_status(FieldStatus.UNREADABLE),
            }
        )

    if (
        quality_report is not None
        and (quality_report.is_blurry or quality_report.is_too_dark)
        and effective_conf is not None
        and effective_conf < BLUR_CONFIDENCE_THRESHOLD
    ):
        notes.append(
            "Image quality warning combined with moderate OCR confidence; mark UNREADABLE."
        )
        return field_obj.model_copy(
            update={
                "status": FieldStatus.UNREADABLE,
                "validation_notes": notes,
                "recommended_action": default_action_for_status(FieldStatus.UNREADABLE),
            }
        )

    # Consistency checks for specific structured fields
    if field_obj.field_name == "dose_instruction" and field_obj.source_quotation:
        if _normalize_whitespace(field_obj.value) not in _normalize_whitespace(
            field_obj.source_quotation
        ):
            notes.append(
                "Dose value diverged from verbatim source quotation; check physical label."
            )
            return field_obj.model_copy(
                update={
                    "status": FieldStatus.AMBIGUOUS,
                    "validation_notes": notes,
                    "recommended_action": default_action_for_status(FieldStatus.AMBIGUOUS),
                }
            )

    if field_obj.field_name == "npk_grade" and not _NPK_FORMAT_RE.search(field_obj.value):
        notes.append("NPK grade does not match standard N-P-K numeric triple.")
        return field_obj.model_copy(
            update={
                "status": FieldStatus.AMBIGUOUS,
                "validation_notes": notes,
                "recommended_action": default_action_for_status(FieldStatus.AMBIGUOUS),
            }
        )

    if field_obj.field_name in ("waiting_period", "expiry_date") and not _HAS_DIGIT_RE.search(
        field_obj.value
    ):
        notes.append(
            f"{field_obj.field_name} has no printed digit; verify on physical label."
        )
        return field_obj.model_copy(
            update={
                "status": FieldStatus.AMBIGUOUS,
                "validation_notes": notes,
                "recommended_action": default_action_for_status(FieldStatus.AMBIGUOUS),
            }
        )

    return field_obj.model_copy(
        update={
            "status": FieldStatus.READ_OK,
            "validation_notes": notes,
            "recommended_action": READ_OK_DISCLAIMER,
        }
    )


def validate_and_assign_statuses(
    fields: Dict[str, ExtractedField],
    quality_reports_by_image: Optional[Dict[str, QualityReport]] = None,
    mean_conf_by_image: Optional[Dict[str, float]] = None,
) -> Dict[str, ExtractedField]:
    """Validate all extracted fields in a scan against quality and consistency rules."""
    q_map = quality_reports_by_image or {}
    c_map = mean_conf_by_image or {}

    validated: Dict[str, ExtractedField] = {}
    for name, field_obj in fields.items():
        img_id = field_obj.source_image_id or ""
        validated[name] = validate_field_status(
            field_obj,
            quality_report=q_map.get(img_id),
            page_mean_confidence=c_map.get(img_id),
        )
    return validated
