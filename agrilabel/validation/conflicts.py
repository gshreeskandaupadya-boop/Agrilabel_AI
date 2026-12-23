"""Front/back label conflict detection (Member 4).

Compares matching core fields across front and back uploads. Never picks a winner
automatically when values disagree.
"""

from __future__ import annotations

from typing import Dict

from agrilabel.schemas import (
    CandidateValue,
    ExtractedField,
    FieldStatus,
    default_action_for_status,
)

CONFLICT_COMPARISON_FIELDS: tuple[str, ...] = (
    "product_name",
    "active_ingredient",
    "dose_instruction",
    "waiting_period",
    "expiry_date",
    "npk_grade",
    "protective_equipment",
    "first_aid",
    "do_not_mix",
    "storage_instruction", "product_type", "manufacturer", "composition", "concentration",
    "crops_printed", "application_method", "toxicity_warning", "precautions", "disposal_instruction",
)


def _normalize_for_comparison(value: str) -> str:
    """Normalize only harmless whitespace and casing, preserving all numbers/units/dates."""
    return " ".join(value.strip().lower().split())


def detect_front_back_conflicts(
    front_fields: Dict[str, ExtractedField],
    back_fields: Dict[str, ExtractedField],
) -> Dict[str, ExtractedField]:
    """Merge front and back extracted fields, flagging any disagreement as CONFLICT."""
    merged: Dict[str, ExtractedField] = {}
    all_keys = list(dict.fromkeys(list(front_fields.keys()) + list(back_fields.keys())))

    for field_name in all_keys:
        front = front_fields.get(field_name)
        back = back_fields.get(field_name)

        if front is None and back is not None:
            merged[field_name] = back
            continue
        if back is None and front is not None:
            merged[field_name] = front
            continue
        assert front is not None and back is not None

        if front.status == FieldStatus.AMBIGUOUS or back.status == FieldStatus.AMBIGUOUS:
            candidates = list(front.candidate_values) + list(back.candidate_values)
            for candidate_field in (front, back):
                if candidate_field.value:
                    candidates.append(CandidateValue(
                        value=candidate_field.value,
                        source_quotation=candidate_field.source_quotation,
                        source_image_id=candidate_field.source_image_id,
                        source_page=candidate_field.source_page,
                        bounding_boxes=list(candidate_field.bounding_boxes),
                        ocr_confidence=candidate_field.ocr_confidence,
                    ))
            deduped = []
            seen = set()
            for candidate in candidates:
                signature = (candidate.value, candidate.source_image_id, candidate.source_page)
                if candidate.value and signature not in seen:
                    seen.add(signature)
                    deduped.append(candidate)
            merged[field_name] = ExtractedField(
                field_name=field_name,
                value=None,
                status=FieldStatus.AMBIGUOUS,
                source_quotation=" | ".join(
                    x for x in (front.source_quotation, back.source_quotation) if x
                ) or None,
                source_image_id=", ".join(
                    dict.fromkeys(x for x in (front.source_image_id, back.source_image_id) if x)
                ) or None,
                source_page=None,
                bounding_boxes=list(front.bounding_boxes) + list(back.bounding_boxes),
                ocr_word_ids=list(dict.fromkeys(front.ocr_word_ids + back.ocr_word_ids)),
                candidate_values=deduped,
                validation_notes=list(dict.fromkeys(
                    front.validation_notes + back.validation_notes + [
                        "At least one side contains an ambiguous extraction; no value was selected."
                    ]
                )),
                recommended_action=default_action_for_status(FieldStatus.AMBIGUOUS),
            )
            continue

        front_has_val = bool(front.value) and front.status != FieldStatus.NOT_DETECTED
        back_has_val = bool(back.value) and back.status != FieldStatus.NOT_DETECTED

        if not front_has_val and not back_has_val:
            merged[field_name] = front
            continue
        if front_has_val and not back_has_val:
            merged[field_name] = front
            continue
        if back_has_val and not front_has_val:
            merged[field_name] = back
            continue

        assert front.value is not None and back.value is not None
        if (
            field_name in CONFLICT_COMPARISON_FIELDS
            and _normalize_for_comparison(front.value)
            != _normalize_for_comparison(back.value)
        ):
            candidates = [
                CandidateValue(
                    value=front.value,
                    source_quotation=front.source_quotation,
                    source_image_id=front.source_image_id,
                    source_page=front.source_page,
                    bounding_boxes=list(front.bounding_boxes),
                    ocr_confidence=front.ocr_confidence,
                ),
                CandidateValue(
                    value=back.value,
                    source_quotation=back.source_quotation,
                    source_image_id=back.source_image_id,
                    source_page=back.source_page,
                    bounding_boxes=list(back.bounding_boxes),
                    ocr_confidence=back.ocr_confidence,
                ),
            ]
            merged[field_name] = ExtractedField(
                field_name=field_name,
                value=None,
                status=FieldStatus.CONFLICT,
                source_quotation=(
                    f"Front: {front.source_quotation or front.value} | "
                    f"Back: {back.source_quotation or back.value}"
                ),
                source_image_id=f"{front.source_image_id}, {back.source_image_id}",
                source_page=front.source_page,
                bounding_boxes=list(front.bounding_boxes) + list(back.bounding_boxes),
                ocr_word_ids=list(front.ocr_word_ids) + list(back.ocr_word_ids),
                candidate_values=candidates,
                validation_notes=[
                    "Front and back label images produced conflicting values; no winner selected automatically."
                ],
                recommended_action=default_action_for_status(FieldStatus.CONFLICT),
            )
        else:
            merged[field_name] = front

    return merged
