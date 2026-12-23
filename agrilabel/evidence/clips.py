"""In-memory evidence photo clip cropping from real OCR bounding boxes.

Rules:
- Never writes cropped images or full label photos to disk or SQLite.
- Never fabricates boxes for synthetic demo scans or missing coordinates.
- Uses #16A34A exclusively for highlighting the matched region inside the
  evidence photo modal (status chips never use green).
"""

from __future__ import annotations

import io
from typing import Dict, List, Optional, Sequence, Tuple

import cv2
import numpy as np
from PIL import Image, ImageDraw

from agrilabel.schemas import BoundingBox, ExtractedField, LabelScanResult

EVIDENCE_HIGHLIGHT_RGB: Tuple[int, int, int] = (22, 163, 74)  # #16A34A
_MIN_CROP_UPSCALE_W = 420
_MAX_CROP_W = 1400
_MAX_PREVIEW_W = 1100


def _union_box(
    boxes: Sequence[BoundingBox],
    img_w: int,
    img_h: int,
    *,
    pad_ratio: float = 0.06,
    min_pad: int = 12,
) -> Optional[Tuple[int, int, int, int]]:
    valid = [b for b in boxes if b.width > 0 and b.height > 0]
    if not valid or img_w <= 0 or img_h <= 0:
        return None
    x0 = min(b.x for b in valid)
    y0 = min(b.y for b in valid)
    x1 = max(b.x + b.width for b in valid)
    y1 = max(b.y + b.height for b in valid)
    if x1 <= x0 or y1 <= y0:
        return None
    span_x = x1 - x0
    span_y = y1 - y0
    pad_x = max(min_pad, int(round(span_x * pad_ratio)))
    pad_y = max(min_pad, int(round(span_y * pad_ratio * 1.4)))
    return (
        max(0, x0 - pad_x),
        max(0, y0 - pad_y),
        min(img_w, x1 + pad_x),
        min(img_h, y1 + pad_y),
    )


def _bgr_to_rgb_pil(image_bgr: np.ndarray) -> Image.Image:
    if image_bgr.ndim == 2:
        rgb = cv2.cvtColor(image_bgr, cv2.COLOR_GRAY2RGB)
    elif image_bgr.shape[2] == 4:
        rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGRA2RGB)
    else:
        rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
    return Image.fromarray(rgb)


def _encode_png(pil_img: Image.Image) -> bytes:
    buf = io.BytesIO()
    pil_img.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def crop_boxes_to_png(
    image_bgr: np.ndarray,
    boxes: Sequence[BoundingBox],
    *,
    draw_outline: bool = False,
) -> Optional[bytes]:
    """Crop the union region around OCR bounding boxes into crisp in-memory PNG bytes."""
    if image_bgr is None or image_bgr.size == 0 or not boxes:
        return None
    img_h, img_w = image_bgr.shape[:2]
    rect = _union_box(boxes, img_w, img_h)
    if rect is None:
        return None
    x0, y0, x1, y1 = rect
    if x1 <= x0 or y1 <= y0:
        return None

    pil_full = _bgr_to_rgb_pil(image_bgr)
    if draw_outline:
        draw = ImageDraw.Draw(pil_full)
        stroke = max(3, min(8, int(round(max(img_w, img_h) / 350))))
        for b in boxes:
            if b.width > 0 and b.height > 0:
                draw.rectangle(
                    [b.x, b.y, b.x + b.width, b.y + b.height],
                    outline=EVIDENCE_HIGHLIGHT_RGB,
                    width=stroke,
                )

    crop = pil_full.crop((x0, y0, x1, y1))
    cw, ch = crop.size
    if cw < _MIN_CROP_UPSCALE_W and cw > 0:
        factor = min(2.0, _MIN_CROP_UPSCALE_W / float(cw))
        crop = crop.resize((int(round(cw * factor)), int(round(ch * factor))), Image.Resampling.BICUBIC)
    elif cw > _MAX_CROP_W:
        factor = _MAX_CROP_W / float(cw)
        crop = crop.resize((int(round(cw * factor)), int(round(ch * factor))), Image.Resampling.LANCZOS)
    return _encode_png(crop)


def render_annotated_page_png(
    image_bgr: np.ndarray,
    boxes: Sequence[BoundingBox],
) -> Optional[bytes]:
    """Render the full source page with a #16A34A highlight around matched OCR boxes."""
    if image_bgr is None or image_bgr.size == 0 or not boxes:
        return None
    img_h, img_w = image_bgr.shape[:2]
    valid = [b for b in boxes if b.width > 0 and b.height > 0]
    if not valid:
        return None

    pil_full = _bgr_to_rgb_pil(image_bgr)
    draw = ImageDraw.Draw(pil_full)
    stroke = max(4, min(10, int(round(max(img_w, img_h) / 260))))
    for b in valid:
        draw.rectangle(
            [
                max(0, b.x),
                max(0, b.y),
                min(img_w - 1, b.x + b.width),
                min(img_h - 1, b.y + b.height),
            ],
            outline=EVIDENCE_HIGHLIGHT_RGB,
            width=stroke,
        )

    union = _union_box(valid, img_w, img_h, pad_ratio=0.04, min_pad=6)
    if union is not None:
        ux0, uy0, ux1, uy1 = union
        draw.rectangle([ux0, uy0, ux1, uy1], outline=EVIDENCE_HIGHLIGHT_RGB, width=max(3, stroke - 1))

    if img_w > _MAX_PREVIEW_W:
        factor = _MAX_PREVIEW_W / float(img_w)
        pil_full = pil_full.resize(
            (int(round(img_w * factor)), int(round(img_h * factor))),
            Image.Resampling.LANCZOS,
        )
    return _encode_png(pil_full)


def _group_boxes_by_image(boxes: Sequence[BoundingBox]) -> Dict[str, List[BoundingBox]]:
    grouped: Dict[str, List[BoundingBox]] = {}
    for box in boxes:
        if box.width > 0 and box.height > 0 and box.image_id:
            grouped.setdefault(box.image_id, []).append(box)
    return grouped


def build_evidence_clips(
    scan: LabelScanResult,
    images_by_id: Dict[str, np.ndarray],
    *,
    is_synthetic: bool = False,
) -> Dict[str, Dict[str, object]]:
    """Build session-memory-only evidence clips and annotated previews for every field.

    Returns a mapping keyed by field_name (and candidate keys like ``field::cand::0``):
        {
            "clip_png": bytes,           # tight high-res clip for Report row & PDF
            "preview_png": bytes,        # full-page #16A34A highlighted image for modal
            "image_id": str,
            "page": int,
        }
    """
    if is_synthetic or scan.scan_id.startswith("synthetic-") or not images_by_id:
        return {}

    clips: Dict[str, Dict[str, object]] = {}

    def _capture(entry_key: str, boxes: Sequence[BoundingBox], preferred_img: Optional[str]) -> None:
        if not boxes:
            return
        grouped = _group_boxes_by_image(boxes)
        if not grouped:
            return
        img_id = preferred_img if preferred_img in grouped and preferred_img in images_by_id else None
        if img_id is None:
            for candidate_id in grouped:
                if candidate_id in images_by_id:
                    img_id = candidate_id
                    break
        if img_id is None:
            return
        img_boxes = grouped[img_id]
        clip_png = crop_boxes_to_png(images_by_id[img_id], img_boxes, draw_outline=False)
        preview_png = render_annotated_page_png(images_by_id[img_id], img_boxes)
        if clip_png is None:
            return
        clips[entry_key] = {
            "clip_png": clip_png,
            "preview_png": preview_png or clip_png,
            "image_id": img_id,
            "page": img_boxes[0].page,
        }

    for fname, field in scan.fields.items():
        if isinstance(field, ExtractedField):
            _capture(fname, field.bounding_boxes, field.source_image_id)
            for idx, cand in enumerate(field.candidate_values):
                _capture(f"{fname}::cand::{idx}", cand.bounding_boxes, cand.source_image_id)

    return clips
