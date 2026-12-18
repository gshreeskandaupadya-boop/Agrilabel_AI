"""Conservative orientation and deskew helpers with reversible geometry."""
from __future__ import annotations

import math
import cv2
import numpy as np
import pytesseract


def detect_orientation(image: np.ndarray) -> tuple[int, float | None]:
    """Use Tesseract OSD only at high confidence; otherwise preserve orientation."""
    try:
        info = pytesseract.image_to_osd(image, output_type=pytesseract.Output.DICT, timeout=15)
        angle = int(info.get('rotate', 0))
        confidence = float(info.get('orientation_conf', 0))
        if angle in (0, 90, 180, 270) and confidence >= 15:
            return angle, confidence
        return 0, confidence
    except (pytesseract.TesseractError, RuntimeError, ValueError, OSError):
        return 0, None


def detect_skew(image: np.ndarray) -> float:
    """Estimate small text-line tilt from several consistent near-horizontal lines."""
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY) if image.ndim == 3 else image
    edges = cv2.Canny(gray, 80, 180)
    lines = cv2.HoughLinesP(edges, 1, np.pi / 1800, threshold=60,
                            minLineLength=max(40, gray.shape[1] // 10), maxLineGap=15)
    if lines is None:
        return 0.0
    angles = []
    for x1, y1, x2, y2 in lines[:, 0]:
        angle = math.degrees(math.atan2(int(y2-y1), int(x2-x1)))
        angle = (angle + 90) % 180 - 90
        if abs(angle) <= 12:
            angles.append(angle)
    if len(angles) < 4:
        return 0.0
    median = float(np.median(angles))
    if abs(median) < 0.7 or float(np.median(np.abs(np.array(angles) - median))) > 2:
        return 0.0
    return median


def expanded_rotation(image: np.ndarray, clockwise_degrees: float) -> tuple[np.ndarray, np.ndarray]:
    """Rotate without cropping, returning source-to-output homogeneous affine matrix."""
    h, w = image.shape[:2]
    mat = cv2.getRotationMatrix2D((w / 2, h / 2), -clockwise_degrees, 1.0)
    c, s = abs(mat[0, 0]), abs(mat[0, 1])
    nw, nh = int(math.ceil(h*s + w*c)), int(math.ceil(h*c + w*s))
    mat[0, 2] += (nw - w) / 2
    mat[1, 2] += (nh - h) / 2
    out = cv2.warpAffine(image, mat, (nw, nh), flags=cv2.INTER_CUBIC,
                         borderMode=cv2.BORDER_CONSTANT, borderValue=(255, 255, 255))
    return out, np.vstack([mat, [0, 0, 1]])


def map_box_to_source(box: tuple[int, int, int, int], inverse: np.ndarray, width: int, height: int) -> tuple[int, int, int, int]:
    """Map actual OCR rectangle corners back; return a clipped enclosing rectangle."""
    x, y, w, h = box
    points = inverse @ np.array([[x, x+w, x, x+w], [y, y, y+h, y+h], [1, 1, 1, 1]], dtype=float)
    left = max(0, min(width, math.floor(points[0].min())))
    top = max(0, min(height, math.floor(points[1].min())))
    right = max(0, min(width, math.ceil(points[0].max())))
    bottom = max(0, min(height, math.ceil(points[1].max())))
    return left, top, max(0, right-left), max(0, bottom-top)
