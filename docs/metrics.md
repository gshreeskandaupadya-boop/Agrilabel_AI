# AgriLabel AI — Evaluation Metrics Definitions

Owned by Member 4. All metrics are implemented in `agrilabel/evaluation/metrics.py`.

## 1. Ground-Truth Annotation Statuses

Every annotated field in `dataset/annotations/*.json` uses one of four ground-truth statuses:
- `PRESENT`: Field text is visibly printed and readable on the label.
- `NOT_VISIBLE`: Field is cropped, obscured, or absent from the photographed side.
- `NOT_APPLICABLE`: Field does not apply to the product category.
- `UNCERTAIN`: Human annotator could not read the text reliably.

Only `PRESENT` fields enter the extraction denominator (`ground-truth PRESENT fields`). `NOT_VISIBLE`, `NOT_APPLICABLE`, and `UNCERTAIN` fields are never counted as extraction failures.

## 2. Extraction & Safety Metrics

### Correct Extraction
A field counts as correct when `normalize_for_eval(predicted_value) == normalize_for_eval(ground_truth_value)`.
- **Normalization rule:** Collapses extra whitespace and converts letters to lowercase only. It **never** removes or alters digits, decimals, percentages, units, or dates.
- **Formula:** `correct_extraction_count / ground_truth_present_count`

### False-READ_OK (Safety-Critical Overconfidence)
A field counts as `false_READ_OK` when:
1. Ground truth status is `PRESENT`, **and**
2. System returns `READ_OK`, **and**
3. Normalized predicted value does not match normalized ground-truth value.
- **Reported as:** exact `count / ground_truth_present_count`

### False-NOT_DETECTED (Missed Field)
A field counts as `false_NOT_DETECTED` when:
1. Ground truth status is `PRESENT`, **and**
2. System returns `NOT_DETECTED`.
- **Reported as:** exact `count / ground_truth_present_count`

### Evidence Match
A field counts as an evidence match when its `source_quotation` is non-empty and supports the extracted value (`normalize_for_eval(value)` matches or appears inside `normalize_for_eval(source_quotation)`). Reported separately from field accuracy.

### Bounding-Box Match
For examples with annotated `expected_bbox` regions, a prediction matches when at least one predicted `BoundingBox` achieves:
$$\text{IoU} = \frac{\text{Area}(B_{\text{pred}} \cap B_{\text{gt}})}{\text{Area}(B_{\text{pred}} \cup B_{\text{gt}})} \ge 0.50$$
The threshold `0.50` (`BBOX_IOU_THRESHOLD = 0.50`) is pre-registered before evaluation and must not be changed after observing results. Reported as exact `matched / eligible` counts.

## 3. Small-Dataset Limitations

- Do not claim statistical significance from a small (15–20 label) academic dataset.
- Always display exact numerator and denominator (`count / total`), not percentages alone.
- Do not report metrics for fields that were not manually annotated.
- Never mix simulated degradation images (`scripts/degradation_generator.py`) into real-label accuracy metrics.
