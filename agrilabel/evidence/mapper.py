"""Map extracted quotations strictly to observed OCR word boxes (Members 2 & 3)."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence, Tuple

import cv2
import numpy as np

from agrilabel.ocr.engine import OCRWord
from agrilabel.schemas import BoundingBox, ExtractedField

_NORMALIZE_RE = re.compile(r"[^\w%./\-]+", re.UNICODE)


@dataclass
class EvidenceMatch:
    """Result of associating a quotation with OCR word boxes."""

    bounding_boxes: List[BoundingBox] = field(default_factory=list)
    word_ids: List[str] = field(default_factory=list)
    mean_confidence: Optional[float] = None
    confident: bool = False
    note: Optional[str] = None


def _tokenize_for_alignment(text: str) -> List[str]:
    """Normalize punctuation for token alignment without altering stored quotations."""
    cleaned = _NORMALIZE_RE.sub(" ", text.lower())
    return [tok for tok in cleaned.split() if tok]


def _words_to_line_boxes(
    matched_words: Sequence[OCRWord],
    image_id: str,
    page: int,
) -> List[BoundingBox]:
    """Group matched OCR words by line and compute tight bounding boxes."""
    grouped: Dict[Tuple[int, int, int], List[OCRWord]] = {}
    for w in matched_words:
        key = (w.block_num, w.par_num, w.line_num)
        grouped.setdefault(key, []).append(w)

    boxes: List[BoundingBox] = []
    for words_in_line in grouped.values():
        x_min = min(w.x for w in words_in_line)
        y_min = min(w.y for w in words_in_line)
        x_max = max(w.x + w.width for w in words_in_line)
        y_max = max(w.y + w.height for w in words_in_line)
        boxes.append(
            BoundingBox(
                x=max(0, x_min),
                y=max(0, y_min),
                width=max(0, x_max - x_min),
                height=max(0, y_max - y_min),
                image_id=image_id,
                page=page,
                word_ids=[w.word_id for w in words_in_line],
            )
        )
    return boxes


def associate_quotation_to_boxes(
    quotation: Optional[str],
    ocr_words: Sequence[OCRWord],
    image_id: Optional[str],
    page: Optional[int],
    min_match_ratio: float = 1.0,
) -> EvidenceMatch:
    """Align a field quotation to contiguous OCR words from the same image/page.

    Never invents arbitrary coordinates: if alignment confidence is below
    min_match_ratio, returns empty bounding boxes and an explanatory note.
    """
    if not quotation or not ocr_words or not image_id:
        return EvidenceMatch(
            confident=False,
            note="No OCR word coordinates available to highlight this quotation.",
        )

    page_num = page or 1
    scoped_words = [
        w for w in ocr_words if w.image_id == image_id and w.page == page_num
    ]
    if not scoped_words:
        return EvidenceMatch(
            confident=False,
            note="No OCR words recorded for this source image/page.",
        )

    quote_tokens = _tokenize_for_alignment(quotation)
    if not quote_tokens:
        return EvidenceMatch(
            confident=False,
            note="Quotation contained no matchable tokens for box alignment.",
        )

    # Flatten OCR words to alignment tokens, preserving parent OCRWord index
    word_token_pairs: List[Tuple[str, int]] = []
    for idx, word in enumerate(scoped_words):
        subtokens = _tokenize_for_alignment(word.text)
        for st in subtokens:
            word_token_pairs.append((st, idx))

    if not word_token_pairs:
        return EvidenceMatch(
            confident=False,
            note="OCR tokens could not be aligned to quotation.",
        )

    # Require an exact contiguous normalized token match; partial matches cannot highlight.
    best_matched_indices = []
    best_score = 0.0
    stream_tokens = [pair[0] for pair in word_token_pairs]
    q_len = len(quote_tokens)
    for start in range(len(stream_tokens) - q_len + 1):
        if stream_tokens[start:start + q_len] == quote_tokens:
            best_matched_indices = list(dict.fromkeys(i for _, i in word_token_pairs[start:start + q_len]))
            best_score = 1.0
            break

    if best_score < min_match_ratio or not best_matched_indices:
        return EvidenceMatch(
            confident=False,
            note=(
                "Quotation could not be aligned confidently to OCR word boxes; "
                "showing quotation without image highlight."
            ),
        )

    matched_words = [scoped_words[i] for i in best_matched_indices]
    boxes = _words_to_line_boxes(matched_words, image_id=image_id, page=page_num)
    confs = [w.confidence for w in matched_words if w.confidence is not None and w.confidence >= 0]
    mean_conf = round(sum(confs) / len(confs), 2) if confs else None

    return EvidenceMatch(
        bounding_boxes=boxes,
        word_ids=[w.word_id for w in matched_words],
        mean_confidence=mean_conf,
        confident=True,
        note=None,
    )


def associate_evidence_for_fields(
    fields: Dict[str, ExtractedField],
    ocr_words: Sequence[OCRWord],
) -> Dict[str, ExtractedField]:
    """Attach OCR word IDs, bounding boxes, and word confidence to extracted fields."""
    updated: Dict[str, ExtractedField] = {}
    for name, field_obj in fields.items():
        if not field_obj.source_quotation or not field_obj.source_image_id:
            updated[name] = field_obj
            continue

        match = associate_quotation_to_boxes(
            quotation=field_obj.source_quotation,
            ocr_words=ocr_words,
            image_id=field_obj.source_image_id,
            page=field_obj.source_page,
        )
        notes = list(field_obj.validation_notes)
        if match.note and match.note not in notes:
            notes.append(match.note)

        updated[name] = field_obj.model_copy(
            update={
                "bounding_boxes": match.bounding_boxes,
                "ocr_word_ids": match.word_ids,
                "ocr_confidence": (
                    match.mean_confidence
                    if match.mean_confidence is not None
                    else field_obj.ocr_confidence
                ),
                "validation_notes": notes,
            }
        )
    return updated


def draw_evidence_overlays(
    image_bgr: np.ndarray,
    fields: Dict[str, ExtractedField],
    image_id: str,
    page: int = 1,
) -> np.ndarray:
    """Draw labeled bounding-box overlays onto a copy of an image for UI inspection."""
    annotated = image_bgr.copy()
    palette = [
        (0, 140, 0),
        (180, 90, 0),
        (0, 90, 200),
        (140, 0, 140),
        (0, 130, 130),
    ]

    color_idx = 0
    for field_name, field_obj in fields.items():
        boxes = [
            b
            for b in field_obj.bounding_boxes
            if b.image_id == image_id and b.page == page and b.width > 0 and b.height > 0
        ]
        if not boxes:
            continue
        color = palette[color_idx % len(palette)]
        color_idx += 1
        for box_i, box in enumerate(boxes):
            cv2.rectangle(
                annotated,
                (box.x, box.y),
                (box.x + box.width, box.y + box.height),
                color,
                2,
            )
            if box_i == 0:
                cv2.putText(
                    annotated,
                    field_name,
                    (box.x, max(16, box.y - 6)),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.5,
                    color,
                    2,
                    cv2.LINE_AA,
                )
    return annotated
