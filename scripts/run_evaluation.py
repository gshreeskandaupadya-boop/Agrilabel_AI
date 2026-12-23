"""Evaluation runner script (Member 4).

Reads real annotated label files from dataset/annotations/ (excluding templates)
and runs the OCR/rule-based extraction comparison (Baseline A vs Pipeline B).
If no real annotations are present, outputs a PENDING report without fabricating results.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from agrilabel.evaluation.metrics import (
    compare_baseline_and_pipeline,
    load_real_annotations,
)


def main() -> None:
    annotations_dir = PROJECT_ROOT / "dataset" / "annotations"
    output_path = PROJECT_ROOT / "outputs" / "evaluation_summary.json"
    output_path.parent.mkdir(parents=True, exist_ok=True)

    examples = load_real_annotations(annotations_dir)
    report = compare_baseline_and_pipeline(examples)
    output_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
