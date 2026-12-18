"""Frozen Pydantic schema and integration contract for AgriLabel AI.

Owned by Member 4. All extraction, validation, evidence, and UI modules
exchange data strictly through these models.
"""

from __future__ import annotations

from datetime import datetime, timezone
from enum import Enum
from typing import Dict, List, Optional

from pydantic import BaseModel, Field, field_validator, model_validator

from config.settings import (
    MANDATORY_SAFETY_BANNER,
    NOT_DETECTED_WORDING,
    READ_OK_DISCLAIMER,
    SCHEMA_VERSION,
)


class FieldStatus(str, Enum):
    """Allowed field reliability statuses. VERIFIED is intentionally omitted."""

    READ_OK = "READ_OK"
    UNREADABLE = "UNREADABLE"
    AMBIGUOUS = "AMBIGUOUS"
    NOT_DETECTED = "NOT_DETECTED"
    CONFLICT = "CONFLICT"
    NOT_APPLICABLE = "NOT_APPLICABLE"


class ProductCategory(str, Enum):
    """Supported agricultural product categories."""

    PESTICIDE = "pesticide"
    FERTILIZER = "fertilizer"


PESTICIDE_CORE_FIELDS: tuple[str, ...] = (
    "product_name",
    "active_ingredient",
    "dose_instruction",
    "waiting_period",
    "protective_equipment",
    "first_aid",
    "do_not_mix",
    "expiry_date",
)

FERTILIZER_CORE_FIELDS: tuple[str, ...] = (
    "product_name",
    "npk_grade",
    "storage_instruction",
)

ALL_CORE_FIELDS: tuple[str, ...] = (
    "product_name",
    "active_ingredient",
    "dose_instruction",
    "waiting_period",
    "protective_equipment",
    "first_aid",
    "do_not_mix",
    "expiry_date",
    "npk_grade",
    "storage_instruction",
)

STATUS_ACTIONS: Dict[FieldStatus, str] = {
    FieldStatus.READ_OK: READ_OK_DISCLAIMER,
    FieldStatus.UNREADABLE: "Retake the photograph in clear, even light.",
    FieldStatus.AMBIGUOUS: "Check the physical label carefully.",
    FieldStatus.NOT_DETECTED: NOT_DETECTED_WORDING,
    FieldStatus.CONFLICT: (
        "Compare the physical packaging and consult an agricultural officer if unresolved."
    ),
    FieldStatus.NOT_APPLICABLE: "No further action required for this product category.",
}


def core_fields_for_category(category: ProductCategory) -> tuple[str, ...]:
    """Return the exact restricted core field tuple for the given category."""
    if category == ProductCategory.PESTICIDE:
        return PESTICIDE_CORE_FIELDS
    return FERTILIZER_CORE_FIELDS


def default_action_for_status(status: FieldStatus) -> str:
    """Return the required user-facing guidance for a status."""
    return STATUS_ACTIONS[status]


class BoundingBox(BaseModel):
    """Pixel bounding box mapped to original source image coordinates."""

    x: int = Field(ge=0)
    y: int = Field(ge=0)
    width: int = Field(ge=0)
    height: int = Field(ge=0)
    image_id: str = Field(min_length=1)
    page: int = Field(default=1, ge=1)
    word_ids: List[str] = Field(default_factory=list)


class OCRWordEvidence(BaseModel):
    """Optional future interchange record; no coordinates or confidence are inferred."""

    word_id: str = Field(min_length=1)
    text: str
    source_image_id: str = Field(min_length=1)
    bounding_box: Optional[BoundingBox] = None
    confidence: Optional[float] = Field(default=None, ge=0, le=100)


class QualityReport(BaseModel):
    """Preliminary image quality assessment report."""

    width: int = Field(ge=0)
    height: int = Field(ge=0)
    blur_score: float = Field(ge=0.0)
    mean_brightness: float = Field(ge=0.0, le=255.0)
    is_blurry: bool = False
    is_too_dark: bool = False
    is_too_bright: bool = False
    is_low_resolution: bool = False
    is_low_contrast: bool = False
    possible_glare: bool = False
    possible_crop: bool = False
    contrast_std: Optional[float] = None
    glare_ratio: Optional[float] = None
    orientation_angle: int = 0
    warnings: List[str] = Field(default_factory=list)
    preliminary_note: str = (
        "Quality thresholds are preliminary and may not catch glossy, curved, "
        "or partially occluded labels."
    )


class SourceImageInfo(BaseModel):
    """Metadata for each uploaded image or rendered PDF page."""

    image_id: str = Field(min_length=1)
    filename: str = Field(min_length=1)
    side: str = Field(default="single")
    page: int = Field(default=1, ge=1)
    width: int = Field(ge=0)
    height: int = Field(ge=0)
    quality_report: Optional[QualityReport] = None


class CandidateValue(BaseModel):
    """Candidate value preserved when front/back images conflict or are ambiguous."""

    value: str
    source_quotation: Optional[str] = None
    source_image_id: Optional[str] = None
    source_page: Optional[int] = Field(default=None, ge=1)
    bounding_boxes: List[BoundingBox] = Field(default_factory=list)
    ocr_confidence: Optional[float] = Field(default=None, ge=0.0, le=100.0)


class ExtractedField(BaseModel):
    """Structured output for a single core agricultural label field."""

    field_name: str = Field(min_length=1)
    value: Optional[str] = None
    status: FieldStatus
    source_quotation: Optional[str] = None
    source_image_id: Optional[str] = None
    source_page: Optional[int] = Field(default=None, ge=1)
    bounding_boxes: List[BoundingBox] = Field(default_factory=list)
    ocr_word_ids: List[str] = Field(default_factory=list)
    ocr_confidence: Optional[float] = Field(default=None, ge=0.0, le=100.0)
    validation_notes: List[str] = Field(default_factory=list)
    candidate_values: List[CandidateValue] = Field(default_factory=list)
    recommended_action: str = ""

    @model_validator(mode="after")
    def populate_recommended_action(self) -> "ExtractedField":
        """Ensure every field has an explicit status-aligned user action."""
        if self.status == FieldStatus.READ_OK and self.value and self.value.strip() and not (self.source_quotation and self.source_quotation.strip()):
            raise ValueError("A confirmed value requires a source quotation.")
        if not self.recommended_action:
            self.recommended_action = default_action_for_status(self.status)
        if self.status == FieldStatus.NOT_DETECTED and (
            "not on label" in self.recommended_action.lower()
            or "not present on label" in self.recommended_action.lower()
        ):
            raise ValueError(
                "NOT_DETECTED action must never claim the information is absent from the label."
            )
        return self


class LabelScanResult(BaseModel):
    """Top-level frozen JSON contract produced by the pipeline and consumed by UI."""

    schema_version: str = SCHEMA_VERSION
    scan_id: str = Field(min_length=1)
    product_category: ProductCategory
    language: str = "en"
    safety_banner: str = MANDATORY_SAFETY_BANNER
    read_ok_disclaimer: str = READ_OK_DISCLAIMER
    source_images: List[SourceImageInfo] = Field(default_factory=list)
    fields: Dict[str, ExtractedField] = Field(default_factory=dict)
    raw_ocr_text: str = ""
    warnings: List[str] = Field(default_factory=list)
    conflicts_detected: int = Field(default=0, ge=0)
    created_at: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )

    @field_validator("safety_banner")
    @classmethod
    def check_safety_banner(cls, value: str) -> str:
        """Ensure the mandatory safety banner is never empty or removed."""
        if MANDATORY_SAFETY_BANNER not in value:
            raise ValueError(
                f"safety_banner must contain '{MANDATORY_SAFETY_BANNER}'."
            )
        return value

    @model_validator(mode="after")
    def sync_conflict_count(self) -> "LabelScanResult":
        """Keep conflicts_detected aligned with fields marked CONFLICT."""
        conflict_count = sum(
            1 for field in self.fields.values() if field.status == FieldStatus.CONFLICT
        )
        self.conflicts_detected = conflict_count
        return self
