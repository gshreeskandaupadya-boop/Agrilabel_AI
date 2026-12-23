"""End-to-end local scanning pipeline for AgriLabel AI.

Image/PDF -> preprocessing -> quality checks -> Tesseract OCR
-> core field extraction -> evidence box mapping -> status validation.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional, Sequence, Tuple

import numpy as np

from agrilabel.evidence.mapper import associate_evidence_for_fields
from agrilabel.extraction import (
    extract_fields_pipeline_b,
    extract_supplementary_details,
    is_likely_non_agricultural_text,
)
from agrilabel.image_processing import (
    LoadedPageImage,
    assess_image_quality,
    load_input_bytes,
    preprocess_for_ocr,
)
from agrilabel.ocr.engine import OCRPageResult, OCRWord, run_ocr_on_image
from agrilabel.schemas import (
    CandidateValue,
    ExtractedField,
    FieldStatus,
    LabelScanResult,
    ProductCategory,
    QualityReport,
    SourceImageInfo,
)
from agrilabel.validation import (
    detect_front_back_conflicts,
    validate_and_assign_statuses,
)
from config.settings import AppSettings


@dataclass
class PipelineOutput:
    """Container holding the validated scan schema, supplementary details, and BGR images."""

    scan_result: LabelScanResult
    images_by_id: Dict[str, np.ndarray] = field(default_factory=dict)
    supplementary_fields: Dict[str, ExtractedField] = field(default_factory=dict)
    is_non_agricultural_warning: bool = False


def _notify(
    callback: Optional[Callable[[int, int, str], None]],
    step: int,
    total: int,
    message: str,
) -> None:
    if callback is not None:
        callback(step, total, message)


def _merge_side_pages(
    pages: List[LoadedPageImage],
    category: ProductCategory,
    requested_langs: Sequence[str],
    settings: AppSettings,
    progress_callback: Optional[Callable[[int, int, str], None]] = None,
) -> Tuple[
    List[SourceImageInfo],
    Dict[str, np.ndarray],
    Dict[str, QualityReport],
    Dict[str, float],
    List[OCRWord],
    List[str],
    List[str],
    Dict[str, ExtractedField],
    Dict[str, ExtractedField],
]:
    """Run quality check, OCR, extraction, and evidence mapping for all pages of one upload."""
    source_infos: List[SourceImageInfo] = []
    images_by_id: Dict[str, np.ndarray] = {}
    quality_map: Dict[str, QualityReport] = {}
    conf_map: Dict[str, float] = {}
    all_words: List[OCRWord] = []
    text_blocks: List[str] = []
    warnings: List[str] = []
    merged_fields: Dict[str, ExtractedField] = {}
    merged_extras: Dict[str, ExtractedField] = {}

    for page_obj in pages:
        _notify(progress_callback, 1, 5, "Checking image quality")
        q_report = assess_image_quality(
            page_obj.image_bgr, orientation_angle=page_obj.orientation_angle
        )
        warnings.extend(q_report.warnings)
        quality_map[page_obj.image_id] = q_report
        images_by_id[page_obj.image_id] = page_obj.image_bgr

        source_infos.append(
            SourceImageInfo(
                image_id=page_obj.image_id,
                filename=page_obj.filename,
                side=page_obj.side,
                page=page_obj.page,
                width=page_obj.width,
                height=page_obj.height,
                quality_report=q_report,
            )
        )

        _notify(progress_callback, 2, 5, "Reading label text")
        prep = preprocess_for_ocr(page_obj.image_bgr)
        ocr_res: OCRPageResult = run_ocr_on_image(
            processed_image=prep.processed_image,
            image_id=page_obj.image_id,
            page=page_obj.page,
            requested_langs=requested_langs,
            scale_x=prep.scale_x,
            scale_y=prep.scale_y,
            orig_width=prep.original_width,
            orig_height=prep.original_height,
            settings=settings,
        )
        warnings.extend(ocr_res.warnings)
        if ocr_res.error:
            warnings.append(ocr_res.error)
        if ocr_res.mean_confidence is not None:
            conf_map[page_obj.image_id] = ocr_res.mean_confidence
        all_words.extend(ocr_res.words)
        if ocr_res.full_text:
            text_blocks.append(f"[{page_obj.image_id}]\n{ocr_res.full_text}")

        _notify(progress_callback, 3, 5, "Extracting information")
        page_fields = extract_fields_pipeline_b(
            ocr_res.full_text,
            category=category,
            image_id=page_obj.image_id,
            page=page_obj.page,
        )
        page_extras = extract_supplementary_details(
            ocr_res.full_text,
            category=category,
            image_id=page_obj.image_id,
            page=page_obj.page,
        )

        _notify(progress_callback, 4, 5, "Validating source evidence")
        page_fields = associate_evidence_for_fields(page_fields, ocr_res.words)
        page_extras = associate_evidence_for_fields(page_extras, ocr_res.words)

        for ename, eobj in page_extras.items():
            if ename not in merged_extras:
                merged_extras[ename] = eobj

        for fname, fobj in page_fields.items():
            existing = merged_fields.get(fname)
            if existing is None or (
                existing.status == FieldStatus.NOT_DETECTED
                and fobj.status != FieldStatus.NOT_DETECTED
            ):
                merged_fields[fname] = fobj
                continue

            if existing.value and fobj.value:
                norm_existing = " ".join(existing.value.strip().lower().split())
                norm_new = " ".join(fobj.value.strip().lower().split())
                if norm_existing != norm_new:
                    candidates = list(existing.candidate_values)
                    for candidate_field in (existing, fobj):
                        candidate = CandidateValue(
                            value=candidate_field.value or "",
                            source_quotation=candidate_field.source_quotation,
                            source_image_id=candidate_field.source_image_id,
                            source_page=candidate_field.source_page,
                            bounding_boxes=list(candidate_field.bounding_boxes),
                            ocr_confidence=candidate_field.ocr_confidence,
                        )
                        signature = (
                            candidate.value,
                            candidate.source_image_id,
                            candidate.source_page,
                        )
                        if candidate.value and not any(
                            (c.value, c.source_image_id, c.source_page) == signature
                            for c in candidates
                        ):
                            candidates.append(candidate)
                    merged_fields[fname] = ExtractedField(
                        field_name=fname,
                        value=None,
                        status=FieldStatus.AMBIGUOUS,
                        source_quotation=" | ".join(
                            part for part in (
                                existing.source_quotation,
                                fobj.source_quotation,
                            ) if part
                        ) or None,
                        source_image_id=", ".join(
                            dict.fromkeys(
                                x for x in (
                                    existing.source_image_id,
                                    fobj.source_image_id,
                                ) if x
                            )
                        ) or None,
                        source_page=None,
                        bounding_boxes=list(existing.bounding_boxes) + list(fobj.bounding_boxes),
                        ocr_word_ids=list(dict.fromkeys(
                            existing.ocr_word_ids + fobj.ocr_word_ids
                        )),
                        candidate_values=candidates,
                        validation_notes=list(dict.fromkeys(
                            existing.validation_notes + fobj.validation_notes + [
                                "Different values were extracted from multiple pages of this upload; no value was selected."
                            ]
                        )),
                        recommended_action="Check the physical label carefully; multiple pages produced different values.",
                    )

    return (
        source_infos,
        images_by_id,
        quality_map,
        conf_map,
        all_words,
        text_blocks,
        warnings,
        merged_fields,
        merged_extras,
    )


def run_label_scan(
    front_bytes: bytes,
    front_filename: str,
    category: ProductCategory,
    language: str = "en",
    ocr_langs: Sequence[str] = ("eng",),
    back_bytes: Optional[bytes] = None,
    back_filename: Optional[str] = None,
    settings: Optional[AppSettings] = None,
    front_rotation_deg: int = 0,
    back_rotation_deg: int = 0,
    progress_callback: Optional[Callable[[int, int, str], None]] = None,
) -> PipelineOutput:
    """Execute the full local scan pipeline for front (and optional back) label uploads."""
    app_settings = settings or AppSettings()
    front_pages = load_input_bytes(
        front_bytes,
        front_filename,
        image_id_prefix="front",
        side="front",
        manual_rotation_deg=front_rotation_deg,
    )
    (
        src_infos,
        images_by_id,
        q_map,
        conf_map,
        _words,
        text_blocks,
        warnings,
        front_fields,
        supp_fields,
    ) = _merge_side_pages(
        front_pages,
        category,
        ocr_langs,
        app_settings,
        progress_callback=progress_callback,
    )

    final_fields = validate_and_assign_statuses(
        front_fields, quality_reports_by_image=q_map, mean_conf_by_image=conf_map
    )

    if back_bytes is not None and back_filename:
        back_pages = load_input_bytes(
            back_bytes,
            back_filename,
            image_id_prefix="back",
            side="back",
            manual_rotation_deg=back_rotation_deg,
        )
        (
            back_infos,
            back_imgs,
            back_q,
            back_conf,
            _bwords,
            back_texts,
            back_warnings,
            back_fields,
            back_supp,
        ) = _merge_side_pages(
            back_pages,
            category,
            ocr_langs,
            app_settings,
            progress_callback=progress_callback,
        )
        src_infos.extend(back_infos)
        images_by_id.update(back_imgs)
        q_map.update(back_q)
        conf_map.update(back_conf)
        text_blocks.extend(back_texts)
        warnings.extend(back_warnings)
        for ename, eobj in back_supp.items():
            if ename not in supp_fields:
                supp_fields[ename] = eobj

        validated_back = validate_and_assign_statuses(
            back_fields, quality_reports_by_image=q_map, mean_conf_by_image=conf_map
        )
        final_fields = detect_front_back_conflicts(final_fields, validated_back)
        if any(f.status == FieldStatus.CONFLICT for f in final_fields.values()):
            warnings.append(
                "Front and back label images contain conflicting values. "
                "Compare the physical packaging and consult an agricultural officer."
            )

    _notify(progress_callback, 5, 5, "Preparing safety report")
    raw_ocr_text = "\n\n".join(text_blocks)
    non_ag = is_likely_non_agricultural_text(raw_ocr_text, final_fields)
    if non_ag:
        warnings.append(
            "Heuristic warning: The scanned text did not match common agricultural label terms "
            "or core fields. Confirm that the image shows a pesticide or fertilizer label."
        )

    supp_fields = validate_and_assign_statuses(
        supp_fields, quality_reports_by_image=q_map, mean_conf_by_image=conf_map
    )

    unique_warnings = list(dict.fromkeys(warnings))

    scan_result = LabelScanResult(
        scan_id=f"scan-{uuid.uuid4().hex[:10]}",
        product_category=category,
        language=language,
        source_images=src_infos,
        fields=final_fields,
        raw_ocr_text=raw_ocr_text,
        warnings=unique_warnings,
    )
    return PipelineOutput(
        scan_result=scan_result,
        images_by_id=images_by_id,
        supplementary_fields=supp_fields,
        is_non_agricultural_warning=non_ag,
    )
