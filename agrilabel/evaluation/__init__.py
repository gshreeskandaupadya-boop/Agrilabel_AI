"""Ground-truth evaluation harness and Baseline A vs Pipeline B comparison (Member 4)."""

from agrilabel.evaluation.metrics import (
    BBOX_IOU_THRESHOLD,
    AnnotationStatus,
    AnnotatedFieldTruth,
    AnnotatedLabelExample,
    EvaluationMetrics,
    bbox_iou,
    compare_baseline_and_pipeline,
    evaluate_predictions,
)

__all__ = [
    "AnnotatedFieldTruth",
    "AnnotatedLabelExample",
    "AnnotationStatus",
    "BBOX_IOU_THRESHOLD",
    "EvaluationMetrics",
    "bbox_iou",
    "compare_baseline_and_pipeline",
    "evaluate_predictions",
]
