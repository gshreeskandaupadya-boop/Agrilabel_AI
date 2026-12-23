"""Simulated degradation generator (Member 2).

Generates clearly labeled synthetic blur, darkness, and rotation variants
for offline robustness checks. Never represent simulated outputs as real-world
camera test results.
"""

from __future__ import annotations

from pathlib import Path
from typing import Dict

import cv2
import numpy as np


def simulate_blur(image_bgr: np.ndarray, kernel_size: int = 11) -> np.ndarray:
    """Apply Gaussian blur to simulate motion/focus blur."""
    k = kernel_size if kernel_size % 2 == 1 else kernel_size + 1
    return cv2.GaussianBlur(image_bgr, (k, k), 0)


def simulate_darkness(image_bgr: np.ndarray, scale: float = 0.25) -> np.ndarray:
    """Scale pixel brightness down to simulate low-light photography."""
    clamped = max(0.05, min(1.0, scale))
    return np.clip(image_bgr.astype(np.float32) * clamped, 0, 255).astype(np.uint8)


def simulate_rotation(image_bgr: np.ndarray, angle_deg: int = 90) -> np.ndarray:
    """Rotate image by 90, 180, or 270 degrees."""
    mapping = {
        90: cv2.ROTATE_90_CLOCKWISE,
        180: cv2.ROTATE_180,
        270: cv2.ROTATE_90_COUNTERCLOCKWISE,
    }
    if angle_deg in mapping:
        return cv2.rotate(image_bgr, mapping[angle_deg])
    h, w = image_bgr.shape[:2]
    center = (w / 2.0, h / 2.0)
    mat = cv2.getRotationMatrix2D(center, angle_deg, 1.0)
    return cv2.warpAffine(image_bgr, mat, (w, h), borderValue=(255, 255, 255))


def generate_degraded_variants(
    input_path: Path,
    output_dir: Path,
) -> Dict[str, Path]:
    """Generate simulated blur, dark, and rotated PNGs into a separate directory."""
    image_bgr = cv2.imread(str(input_path))
    if image_bgr is None:
        raise ValueError(f"Could not read image at {input_path}")

    output_dir.mkdir(parents=True, exist_ok=True)
    stem = input_path.stem

    variants = {
        "simulated_blur": simulate_blur(image_bgr, kernel_size=11),
        "simulated_dark": simulate_darkness(image_bgr, scale=0.25),
        "simulated_rot90": simulate_rotation(image_bgr, angle_deg=90),
    }

    written: Dict[str, Path] = {}
    for suffix, variant in variants.items():
        dest = output_dir / f"{stem}__{suffix}.png"
        cv2.imwrite(str(dest), variant)
        written[suffix] = dest
    return written
