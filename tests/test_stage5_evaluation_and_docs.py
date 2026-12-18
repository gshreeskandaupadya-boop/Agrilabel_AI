"""Stage 5 acceptance tests: evaluation harness, metric rules, and documentation integrity."""

from __future__ import annotations

from pathlib import Path

from agrilabel.evaluation import (
    AnnotatedFieldTruth,
    AnnotatedLabelExample,
    AnnotationStatus,
    bbox_iou,
    compare_baseline_and_pipeline,
    evaluate_predictions,
)
from agrilabel.evaluation.metrics import load_real_annotations
from agrilabel.schemas import BoundingBox, ExtractedField, FieldStatus, ProductCategory


def test_evaluation_metrics_exact_counts_and_not_visible_exclusion() -> None:
    examples = [
        AnnotatedLabelExample(
            dataset_id="syn_eval_01",
            product_category=ProductCategory.PESTICIDE,
            split="synthetic_unit",
            ocr_text="",
            is_real_label=False,
            fields={
                "active_ingredient": AnnotatedFieldTruth(
                    field_name="active_ingredient",
                    status=AnnotationStatus.PRESENT,
                    expected_value="Chlorpyrifos 20% EC",
                    expected_bbox={"x": 10, "y": 20, "width": 100, "height": 30},
                ),
                "waiting_period": AnnotatedFieldTruth(
                    field_name="waiting_period",
                    status=AnnotationStatus.PRESENT,
                    expected_value="14 days",
                ),
                "expiry_date": AnnotatedFieldTruth(
                    field_name="expiry_date",
                    status=AnnotationStatus.PRESENT,
                    expected_value="12/2027",
                ),
                "do_not_mix": AnnotatedFieldTruth(
                    field_name="do_not_mix",
                    status=AnnotationStatus.NOT_VISIBLE,
                ),
            },
        )
    ]

    preds = {
        "syn_eval_01": {
            "active_ingredient": ExtractedField(
                field_name="active_ingredient",
                value="chlorpyrifos 20% ec",
                status=FieldStatus.READ_OK,
                source_quotation="Active Ingredient: Chlorpyrifos 20% EC",
                bounding_boxes=[
                    BoundingBox(x=10, y=20, width=95, height=30, image_id="syn_eval_01", page=1)
                ],
            ),
            # Incorrect READ_OK -> false_READ_OK (14 days vs 21 days must NOT match!)
            "waiting_period": ExtractedField(
                field_name="waiting_period",
                value="21 days",
                status=FieldStatus.READ_OK,
                source_quotation="Waiting period: 21 days",
            ),
            # Missed PRESENT -> false_NOT_DETECTED
            "expiry_date": ExtractedField(
                field_name="expiry_date",
                value=None,
                status=FieldStatus.NOT_DETECTED,
            ),
            # NOT_VISIBLE must never penalize extraction
            "do_not_mix": ExtractedField(
                field_name="do_not_mix",
                value=None,
                status=FieldStatus.NOT_DETECTED,
            ),
        }
    }

    metrics = evaluate_predictions(examples, preds, approach_name="UnitTest")
    assert metrics.gt_present_count == 3
    assert metrics.correct_extraction_count == 1
    assert metrics.false_read_ok_count == 1
    assert metrics.false_not_detected_count == 1
    assert metrics.evidence_match_count == 2
    assert metrics.bbox_eligible_count == 1
    assert metrics.bbox_match_count == 1
    assert metrics.not_visible_skipped == 1


def test_bbox_iou_threshold_behavior() -> None:
    gt = {"x": 0, "y": 0, "width": 100, "height": 100}
    pred_good = BoundingBox(x=10, y=0, width=90, height=100, image_id="i", page=1)
    pred_bad = BoundingBox(x=80, y=80, width=100, height=100, image_id="i", page=1)
    assert bbox_iou(gt, pred_good) >= 0.50
    assert bbox_iou(gt, pred_bad) < 0.50


def test_pending_evaluation_when_no_real_annotations_exist() -> None:
    repo_root = Path(__file__).resolve().parents[1]
    real_examples = load_real_annotations(repo_root / "dataset" / "annotations")
    assert real_examples == []
    report = compare_baseline_and_pipeline(real_examples)
    assert report["status"] == "PENDING"
    assert report["comparison_name"] == "OCR/rule-based extraction comparison"


def test_required_documentation_and_templates_exist() -> None:
    repo_root = Path(__file__).resolve().parents[1]
    expected_files = [
        "README.md",
        "requirements.txt",
        ".gitignore",
        "dataset/README.md",
        "dataset/metadata/dataset_register.csv",
        "dataset/annotations/annotation_template.json",
        "docs/architecture.md",
        "docs/user_manual.md",
        "docs/developer_manual.md",
        "docs/metrics.md",
        "docs/evaluation_report.md",
        "docs/limitations.md",
        "docs/ai_use_acknowledgement.md",
        "docs/viva_questions.md",
    ]
    for rel in expected_files:
        assert (repo_root / rel).is_file(), f"Missing required file: {rel}"

    ack = (repo_root / "docs" / "ai_use_acknowledgement.md").read_text(encoding="utf-8")
    assert "PENDING" in ack
    assert "AI_PROVIDER=none" in ack
