"""Evidence quotation-to-OCR-word bounding box mapping (Members 2, 3, 4)."""

from agrilabel.evidence.mapper import (
    EvidenceMatch,
    associate_evidence_for_fields,
    associate_quotation_to_boxes,
    draw_evidence_overlays,
)

__all__ = [
    "EvidenceMatch",
    "associate_evidence_for_fields",
    "associate_quotation_to_boxes",
    "draw_evidence_overlays",
]
