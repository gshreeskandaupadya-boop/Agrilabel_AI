"""Evidence quotation-to-OCR-word bounding box mapping (Members 2, 3, 4)."""

from agrilabel.evidence.clips import (
    EVIDENCE_HIGHLIGHT_RGB,
    build_evidence_clips,
    crop_boxes_to_png,
    render_annotated_page_png,
)
from agrilabel.evidence.mapper import (
    EvidenceMatch,
    associate_evidence_for_fields,
    associate_quotation_to_boxes,
    draw_evidence_overlays,
)

__all__ = [
    "EVIDENCE_HIGHLIGHT_RGB",
    "EvidenceMatch",
    "associate_evidence_for_fields",
    "associate_quotation_to_boxes",
    "build_evidence_clips",
    "crop_boxes_to_png",
    "draw_evidence_overlays",
    "render_annotated_page_png",
]
