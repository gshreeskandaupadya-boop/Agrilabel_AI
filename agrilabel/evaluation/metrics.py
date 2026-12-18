"""Evaluation metrics and OCR/rule-based extraction comparison (Member 4).

Metrics follow docs/metrics.md strictly. Pre-registered IoU threshold = 0.50.
Never fabricates evaluation counts when real annotated labels are absent.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from enum import Enum
from pathlib import Path
from typing import Dict, List, Optional, Sequence

from agrilabel.extraction import extract_baseline_regex, extract_fields_pipeline_b
from agrilabel.schemas import BoundingBox, ExtractedField, FieldStatus, ProductCategory
from agrilabel.validation import validate_and_assign_statuses

BBOX_IOU_THRESHOLD = 0.50


class AnnotationStatus(str, Enum):
    """Ground-truth visibility/certainty statuses for dataset annotations."""

    PRESENT = "PRESENT"
    NOT_VISIBLE = "NOT_VISIBLE"
    NOT_APPLICABLE = "NOT_APPLICABLE"
    UNCERTAIN = "UNCERTAIN"


@dataclass
class AnnotatedFieldTruth:
    """Manual ground-truth entry for a single field on an annotated label."""

    field_name: str
    status: AnnotationStatus
    expected_value: Optional[str] = None
    source_quotation: Optional[str] = None
    expected_bbox: Optional[Dict[str, int]] = None  # {x, y, width, height}
    reviewed_by: Optional[str] = None


@dataclass
class AnnotatedLabelExample:
    """Single real-label ground-truth record."""

    dataset_id: str
    product_category: ProductCategory
    split: str  # e.g., "held_out" or "dev"
    ocr_text: str
    fields: Dict[str, AnnotatedFieldTruth]
    is_real_label: bool = True


@dataclass
class EvaluationMetrics:
    """Exact counts and denominators for an evaluation run."""

    approach_name: str
    examples_evaluated: int
    gt_present_count: int
    correct_extraction_count: int
    false_read_ok_count: int
    false_not_detected_count: int
    evidence_match_count: int
    bbox_eligible_count: int
    bbox_match_count: int
    not_visible_skipped: int = 0
    notes: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, object]:
        return {
            "approach_name": self.approach_name,
            "examples_evaluated": self.examples_evaluated,
            "gt_present_count": self.gt_present_count,
            "correct_extraction": (
                f"{self.correct_extraction_count}/{self.gt_present_count}"
            ),
            "false_READ_OK": (
                f"{self.false_read_ok_count}/{self.gt_present_count}"
            ),
            "false_NOT_DETECTED": (
                f"{self.false_not_detected_count}/{self.gt_present_count}"
            ),
            "evidence_match": (
                f"{self.evidence_match_count}/{self.gt_present_count}"
            ),
            "bounding_box_match_iou_0_50": (
                f"{self.bbox_match_count}/{self.bbox_eligible_count}"
            ),
            "not_visible_or_uncertain_excluded": self.not_visible_skipped,
            "notes": self.notes,
        }


def normalize_for_eval(value: Optional[str]) -> str:
    """Remove harmless whitespace/casing differences while preserving all numbers/units/dates."""
    if not value:
        return ""
    # Collapse whitespace and lowercase only; preserve digits, '.', '%', '/', '-', units
    return " ".join(value.strip().lower().split())


def bbox_iou(box_a: Dict[str, int], box_b: BoundingBox) -> float:
    """Compute Intersection over Union between ground-truth dict and predicted BoundingBox."""
    ax1, ay1 = int(box_a["x"]), int(box_a["y"])
    ax2, ay2 = ax1 + max(0, int(box_a["width"])), ay1 + max(0, int(box_a["height"]))

    bx1, by1 = box_b.x, box_b.y
    bx2, by2 = bx1 + box_b.width, by1 + box_b.height

    ix1, iy1 = max(ax1, bx1), max(ay1, by1)
    ix2, iy2 = min(ax2, bx2), min(ay2, by2)
    inter = max(0, ix2 - ix1) * max(0, iy2 - iy1)
    if inter == 0:
        return 0.0
    area_a = max(0, ax2 - ax1) * max(0, ay2 - ay1)
    area_b = max(0, bx2 - bx1) * max(0, by2 - by1)
    union = area_a + area_b - inter
    return inter / union if union > 0 else 0.0


def evaluate_predictions(
    examples: Sequence[AnnotatedLabelExample],
    predictions_by_id: Dict[str, Dict[str, ExtractedField]],
    approach_name: str,
) -> EvaluationMetrics:
    """Compute exact evaluation counts over annotated examples."""
    gt_present = 0
    correct = 0
    false_read_ok = 0
    false_not_detected = 0
    evidence_matches = 0
    bbox_eligible = 0
    bbox_matched = 0
    skipped = 0

    for ex in examples:
        preds = predictions_by_id.get(ex.dataset_id, {})
        for fname, truth in ex.fields.items():
            if truth.status != AnnotationStatus.PRESENT:
                skipped += 1
                continue

            gt_present += 1
            pred = preds.get(fname)
            if pred is None or pred.status == FieldStatus.NOT_DETECTED:
                false_not_detected += 1
                continue

            norm_gt = normalize_for_eval(truth.expected_value)
            norm_pred = normalize_for_eval(pred.value)
            is_match = bool(norm_gt) and norm_gt == norm_pred

            if is_match:
                correct += 1
            elif pred.status == FieldStatus.READ_OK:
                false_read_ok += 1

            # Evidence match: source quotation exists and contains predicted value
            norm_quote = normalize_for_eval(pred.source_quotation)
            if norm_pred and norm_quote and (norm_pred in norm_quote or norm_quote in norm_pred):
                evidence_matches += 1

            # Bounding-box match using pre-registered IoU >= 0.50
            if truth.expected_bbox is not None:
                bbox_eligible += 1
                if any(
                    bbox_iou(truth.expected_bbox, b) >= BBOX_IOU_THRESHOLD
                    for b in pred.bounding_boxes
                ):
                    bbox_matched += 1

    return EvaluationMetrics(
        approach_name=approach_name,
        examples_evaluated=len(examples),
        gt_present_count=gt_present,
        correct_extraction_count=correct,
        false_read_ok_count=false_read_ok,
        false_not_detected_count=false_not_detected,
        evidence_match_count=evidence_matches,
        bbox_eligible_count=bbox_eligible,
        bbox_match_count=bbox_matched,
        not_visible_skipped=skipped,
    )


def compare_baseline_and_pipeline(
    examples: Sequence[AnnotatedLabelExample],
) -> Dict[str, object]:
    """Run Baseline A and Pipeline B on the exact same OCR text and ground truth."""
    if not examples:
        return {
            "comparison_name": "OCR/rule-based extraction comparison",
            "status": "PENDING",
            "reason": (
                "No annotated real-label examples found in dataset/annotations/. "
                "Collect and annotate labels before reporting evaluation metrics."
            ),
            "baseline_a": None,
            "pipeline_b": None,
        }

    baseline_preds: Dict[str, Dict[str, ExtractedField]] = {}
    pipeline_preds: Dict[str, Dict[str, ExtractedField]] = {}

    for ex in examples:
        base_raw = extract_baseline_regex(
            ex.ocr_text, category=ex.product_category, image_id=ex.dataset_id, page=1
        )
        pipe_raw = extract_fields_pipeline_b(
            ex.ocr_text, category=ex.product_category, image_id=ex.dataset_id, page=1
        )
        baseline_preds[ex.dataset_id] = validate_and_assign_statuses(base_raw)
        pipeline_preds[ex.dataset_id] = validate_and_assign_statuses(pipe_raw)

    base_metrics = evaluate_predictions(examples, baseline_preds, "Baseline A (Simple Regex)")
    pipe_metrics = evaluate_predictions(
        examples, pipeline_preds, "Pipeline B (Dictionary + Regex + Validation)"
    )

    return {
        "comparison_name": "OCR/rule-based extraction comparison",
        "status": "COMPLETED",
        "baseline_a": base_metrics.to_dict(),
        "pipeline_b": pipe_metrics.to_dict(),
    }


def load_real_annotations(annotations_dir: Path) -> List[AnnotatedLabelExample]:
    """Load real-label annotation JSON files (ignoring templates and non-real samples)."""
    if not annotations_dir.exists():
        return []
    examples: List[AnnotatedLabelExample] = []
    for json_path in sorted(annotations_dir.glob("*.json")):
        if "template" in json_path.name.lower():
            continue
        raw = json.loads(json_path.read_text(encoding="utf-8"))
        if not raw.get("is_real_label", False):
            continue
        fields: Dict[str, AnnotatedFieldTruth] = {}
        for fname, fdata in raw.get("fields", {}).items():
            fields[fname] = AnnotatedFieldTruth(
                field_name=fname,
                status=AnnotationStatus(fdata["status"]),
                expected_value=fdata.get("expected_value"),
                source_quotation=fdata.get("source_quotation"),
                expected_bbox=fdata.get("expected_bbox"),
                reviewed_by=fdata.get("reviewed_by"),
            )
        examples.append(
            AnnotatedLabelExample(
                dataset_id=raw["dataset_id"],
                product_category=ProductCategory(raw["product_category"]),
                split=raw.get("split", "held_out"),
                ocr_text=raw.get("ocr_text", ""),
                fields=fields,
                is_real_label=True,
            )
        )
    return examples
