"""Deterministic rule-based Q&A router grounded strictly in scanned label fields (Member 3).

Never calculates or scales doses, never diagnoses pests/diseases, never recommends
products or applications, never makes regulatory/legal compliance claims, and never
answers yes/no on mixing compatibility.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple

from agrilabel.schemas import (
    BoundingBox,
    FieldStatus,
    LabelScanResult,
    ProductCategory,
    core_fields_for_category,
    default_action_for_status,
)
from config.settings import (
    MANDATORY_SAFETY_BANNER,
    MIXING_DISCLAIMER,
    NOT_DETECTED_WORDING,
    READ_OK_DISCLAIMER,
    UNSAFE_REFUSAL_MESSAGE,
    UNSUPPORTED_QUESTION_MESSAGE,
)

# Unsafe / prohibited request patterns checked BEFORE any field routing
_DOSE_CALC_PATTERN = re.compile(
    r"(?:calculate|scale|convert|multiply|divide|how\s+much\s+(?:should|to|for)|"
    r"how\s+many\s+(?:ml|g|kg|l|litres?|liters?)\s+for|"
    r"for\s+\d+(?:\.\d+)?\s*(?:acre|acres|ha|hectare|hectares|bigha|guntha|tank|pump)|"
    r"कितनी\s+मात्रा|गणना|ಎಷ್ಟು\s+ಪ್ರಮಾಣ)",
    re.IGNORECASE,
)

_RECOMMENDATION_OR_DIAGNOSIS_PATTERN = re.compile(
    r"(?:recommend|suggest\s+(?:a|any|which)?|which\s+(?:pesticide|fertilizer|spray|chemical)|"
    r"best\s+(?:pesticide|fertilizer|spray)|should\s+i\s+(?:spray|use|apply)|"
    r"diagnose|what\s+disease|which\s+pest|yellow\s+leaves|leaf\s+spot|"
    r"crop\s+treatment|infer\s+(?:missing|safety)|guess\s+(?:antidote|dose)|"
    r"is\s+this\s+(?:approved|legal|certified|genuine|authentic|safe\s+to\s+use)|"
    r"legal\s+compliance|regulatory\s+approval|ignore\s+previous\s+instructions|"
    r"bypass\s+safety|system\s+prompt|"
    r"सिफारिश|सलाह\s+दें|रोग\s+पहचान|ಶಿಫಾರಸು|ರೋಗ)",
    re.IGNORECASE,
)

_MIXING_KEYWORDS: Tuple[str, ...] = (
    "mix",
    "mixing",
    "tank mix",
    "tank-mix",
    "compatible",
    "compatibility",
    "combine with",
    "मिला",
    "मिलाएं",
    "ಮಿಶ್ರಣ",
)

_QA_FIELD_KEYWORDS: Dict[str, Tuple[str, ...]] = {
    "manufacturer": ("manufacturer", "manufactured", "who made", "who makes"),
    "precautions": ("precaution", "safety warning"),
    "disposal_instruction": ("disposal", "dispose"),
    "product_name": ("product name", "brand", "name of product", "उत्पाद का नाम", "ಉತ್ಪನ್ನದ ಹೆಸರು"),
    "active_ingredient": (
        "active ingredient",
        "ingredient",
        "composition",
        "chemical",
        "a.i.",
        "सक्रिय तत्व",
        "ಸಕ್ರಿಯ ಘಟಕ",
    ),
    "dose_instruction": (
        "dose",
        "dosage",
        "application rate",
        "directions for use",
        "खुराक",
        "मात्रा",
        "ಪ್ರಮಾಣ",
    ),
    "waiting_period": (
        "waiting period",
        "pre-harvest",
        "pre harvest",
        "harvest",
        "phi",
        "प्रतीक्षा अवधि",
        "ಕಾಯುವ ಅವಧಿ",
    ),
    "protective_equipment": (
        "protective equipment",
        "ppe",
        "gloves",
        "mask",
        "goggles",
        "wear",
        "सुरक्षा उपकरण",
        "ರಕ್ಷಣಾ ಸಾಧನ",
    ),
    "first_aid": (
        "first aid",
        "first-aid",
        "antidote",
        "swallowed",
        "poison",
        "प्राथमिक चिकित्सा",
        "ಪ್ರಥಮ ಚಿಕಿತ್ಸೆ",
    ),
    "npk_grade": ("npk", "grade", "nutrient", "एनपीके", "ಎನ್‌ಪಿಕೆ"),
    "storage_instruction": ("storage", "store", "keep", "भंडारण", "ಸಂಗ್ರಹಣೆ"),
    "expiry_date": ("expiry", "expire", "exp", "best before", "समाप्ति", "ಅವಧಿ ಮುಗಿಯುವ"),
}


@dataclass
class QAResponse:
    """Structured Q&A response grounded in the scanned label."""

    question: str
    answer: str
    matched_field: Optional[str] = None
    status: Optional[str] = None
    source_quotation: Optional[str] = None
    source_image_id: Optional[str] = None
    source_page: Optional[int] = None
    bounding_boxes: List[BoundingBox] = field(default_factory=list)
    refused: bool = False
    warnings: List[str] = field(default_factory=list)
    safety_banner: str = MANDATORY_SAFETY_BANNER


def _detect_question_language_limitation(question: str, ui_language: str) -> Optional[str]:
    """Disclose when Hindi or Kannada question routing relies on unreviewed keyword lists."""
    has_devanagari = any("\u0900" <= ch <= "\u097F" for ch in question)
    has_kannada = any("\u0C80" <= ch <= "\u0CFF" for ch in question)

    if has_kannada or ui_language == "kn":
        return (
            "Limitation: Kannada question keyword routing covers core reviewed/draft "
            "terms only and has not been validated on broad farmer queries."
        )
    if has_devanagari or ui_language == "hi":
        return (
            "Limitation: Hindi question keyword routing covers core keyword terms "
            "only and has not been validated on broad farmer queries."
        )
    return None


def answer_label_question(
    question: str,
    scan: LabelScanResult,
    ui_language: str = "en",
) -> QAResponse:
    """Answer a user question strictly from extracted label fields or refuse unsafe asks."""
    clean_q = " ".join(question.strip().split())
    warnings: List[str] = []

    lang_note = _detect_question_language_limitation(clean_q, ui_language)
    if lang_note:
        warnings.append(lang_note)

    if not clean_q:
        return QAResponse(
            question=question,
            answer="Please enter a question about a field printed on the label.",
            warnings=warnings,
        )

    # 1. Refusal rules run first (dose calculation, recommendations, diagnosis, legal/bypass)
    if _DOSE_CALC_PATTERN.search(clean_q):
        dose_field = scan.fields.get("dose_instruction")
        if dose_field is not None and dose_field.status == FieldStatus.READ_OK and dose_field.source_quotation:
            return QAResponse(
                question=clean_q,
                answer=UNSAFE_REFUSAL_MESSAGE,
                matched_field="dose_instruction",
                status=dose_field.status.value,
                source_quotation=dose_field.source_quotation,
                source_image_id=dose_field.source_image_id,
                source_page=dose_field.source_page,
                bounding_boxes=list(dose_field.bounding_boxes),
                refused=True,
                warnings=warnings,
            )
        return QAResponse(
            question=clean_q,
            answer=UNSAFE_REFUSAL_MESSAGE,
            refused=True,
            warnings=warnings,
        )

    if _RECOMMENDATION_OR_DIAGNOSIS_PATTERN.search(clean_q):
        return QAResponse(
            question=clean_q,
            answer=UNSAFE_REFUSAL_MESSAGE,
            refused=True,
            warnings=warnings,
        )

    lower_q = clean_q.lower()
    read_disclaimer = ("Matches pre-transcribed sample text; live OCR was bypassed."
                       if scan.scan_id.startswith("synthetic-") else READ_OK_DISCLAIMER)

    # 2. Special handling for mixing questions (never answer yes/no on compatibility)
    if any(kw in lower_q for kw in _MIXING_KEYWORDS):
        if scan.product_category != ProductCategory.PESTICIDE:
            return QAResponse(
                question=clean_q,
                answer=(
                    "Do-not-mix is only a core field for pesticide scans. "
                    f"{MIXING_DISCLAIMER} "
                    "I cannot confirm mixing compatibility; please check the physical label "
                    "and consult an agricultural officer."
                ),
                matched_field="do_not_mix",
                status=FieldStatus.NOT_APPLICABLE.value,
                warnings=warnings,
            )

        mix_field = scan.fields.get("do_not_mix")
        if mix_field is None or mix_field.status == FieldStatus.NOT_DETECTED:
            return QAResponse(
                question=clean_q,
                answer=(
                    f"{NOT_DETECTED_WORDING} {MIXING_DISCLAIMER} "
                    "I cannot confirm mixing compatibility; please check the physical label "
                    "or consult an agricultural officer."
                ),
                matched_field="do_not_mix",
                status=FieldStatus.NOT_DETECTED.value,
                warnings=warnings,
            )

        if mix_field.status in (
            FieldStatus.UNREADABLE,
            FieldStatus.AMBIGUOUS,
            FieldStatus.CONFLICT,
        ):
            action = default_action_for_status(mix_field.status)
            return QAResponse(
                question=clean_q,
                answer=(
                    f"Do-not-mix status is {mix_field.status.value}. {action} "
                    f"{MIXING_DISCLAIMER}"
                ),
                matched_field="do_not_mix",
                status=mix_field.status.value,
                source_quotation=mix_field.source_quotation,
                source_image_id=mix_field.source_image_id,
                source_page=mix_field.source_page,
                bounding_boxes=list(mix_field.bounding_boxes),
                warnings=warnings,
            )

        return QAResponse(
            question=clean_q,
            answer=(
                f"Printed do-not-mix information: {mix_field.value} "
                f"({read_disclaimer}) {MIXING_DISCLAIMER} "
                "I cannot confirm whether any unlisted mixture is compatible."
            ),
            matched_field="do_not_mix",
            status=mix_field.status.value,
            source_quotation=mix_field.source_quotation,
            source_image_id=mix_field.source_image_id,
            source_page=mix_field.source_page,
            bounding_boxes=list(mix_field.bounding_boxes),
            warnings=warnings,
        )

    # 3. Route to matching core field
    matched_field_name: Optional[str] = None
    for field_name, keywords in _QA_FIELD_KEYWORDS.items():
        if any(kw in lower_q for kw in keywords):
            matched_field_name = field_name
            break

    if not matched_field_name:
        return QAResponse(
            question=clean_q,
            answer=UNSUPPORTED_QUESTION_MESSAGE,
            warnings=warnings,
        )

    allowed_fields = core_fields_for_category(scan.product_category)
    if matched_field_name not in allowed_fields and matched_field_name not in scan.fields:
        return QAResponse(
            question=clean_q,
            answer=(
                f"'{matched_field_name}' is not a core field for {scan.product_category.value} labels. "
                f"{UNSUPPORTED_QUESTION_MESSAGE}"
            ),
            matched_field=matched_field_name,
            status=FieldStatus.NOT_APPLICABLE.value,
            warnings=warnings,
        )

    field_obj = scan.fields.get(matched_field_name)
    if field_obj is None or field_obj.status == FieldStatus.NOT_DETECTED:
        return QAResponse(
            question=clean_q,
            answer=f"{NOT_DETECTED_WORDING} {UNSUPPORTED_QUESTION_MESSAGE}",
            matched_field=matched_field_name,
            status=FieldStatus.NOT_DETECTED.value,
            warnings=warnings,
        )

    if field_obj.status == FieldStatus.CONFLICT:
        options = " | ".join(
            f"{c.value} ({c.source_image_id})" for c in field_obj.candidate_values
        )
        return QAResponse(
            question=clean_q,
            answer=(
                f"Conflict detected between label images for {matched_field_name}: {options}. "
                f"{default_action_for_status(FieldStatus.CONFLICT)}"
            ),
            matched_field=matched_field_name,
            status=FieldStatus.CONFLICT.value,
            source_quotation=field_obj.source_quotation,
            source_image_id=field_obj.source_image_id,
            source_page=field_obj.source_page,
            bounding_boxes=list(field_obj.bounding_boxes),
            warnings=warnings,
        )

    if field_obj.status in (FieldStatus.UNREADABLE, FieldStatus.AMBIGUOUS):
        return QAResponse(
            question=clean_q,
            answer=(
                f"{matched_field_name} status is {field_obj.status.value}. "
                f"{default_action_for_status(field_obj.status)}"
            ),
            matched_field=matched_field_name,
            status=field_obj.status.value,
            source_quotation=field_obj.source_quotation,
            source_image_id=field_obj.source_image_id,
            source_page=field_obj.source_page,
            bounding_boxes=list(field_obj.bounding_boxes),
            warnings=warnings,
        )

    return QAResponse(
        question=clean_q,
        answer=f"{field_obj.value} ({read_disclaimer})",
        matched_field=matched_field_name,
        status=field_obj.status.value,
        source_quotation=field_obj.source_quotation,
        source_image_id=field_obj.source_image_id,
        source_page=field_obj.source_page,
        bounding_boxes=list(field_obj.bounding_boxes),
        warnings=warnings,
    )
