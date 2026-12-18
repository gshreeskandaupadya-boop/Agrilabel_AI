"""Preliminary image quality assessment and OCR preprocessing (Member 2)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import List

import cv2
import numpy as np

from agrilabel.schemas import QualityReport
from config.settings import QUALITY_THRESHOLDS


@dataclass
class PreprocessResult:
    """Preprocessed image prepared for Tesseract OCR along with coordinate scales."""

    processed_image: np.ndarray
    scale_x: float
    scale_y: float
    original_width: int
    original_height: int


def _check_glare_heuristic(gray: np.ndarray) -> float:
    """Return fraction of pixels near peak saturation (heuristic indicator for possible glare)."""
    luma_min = QUALITY_THRESHOLDS.get("glare_pixel_luma_min", 245)
    # Only flag localized glare when the image also has dark/midtone printed regions
    if float(np.std(gray)) < 12.0:
        return 0.0
    saturated = np.sum(gray >= luma_min)
    return float(saturated) / float(gray.size)


def _check_edge_cropping_heuristic(gray: np.ndarray) -> bool:
    """Heuristic check for high-contrast printed strokes touching multiple image borders."""
    h, w = gray.shape
    if h < 40 or w < 40:
        return False
    edges = cv2.Canny(gray, 80, 180)
    border = 4
    top_hits = int(np.sum(edges[:border, :] > 0))
    bottom_hits = int(np.sum(edges[-border:, :] > 0))
    left_hits = int(np.sum(edges[:, :border] > 0))
    right_hits = int(np.sum(edges[:, -border:] > 0))
    sides_touching = sum(
        1
        for hits, length in (
            (top_hits, w),
            (bottom_hits, w),
            (left_hits, h),
            (right_hits, h),
        )
        if hits > max(8, int(length * 0.08))
    )
    return sides_touching >= 2


def assess_image_quality(
    image_bgr: np.ndarray,
    orientation_angle: int = 0,
) -> QualityReport:
    """Run preliminary blur, darkness, brightness, dimension, glare, and cropping heuristics.

    These thresholds are preliminary heuristics and are not claimed to reliably
    detect every glossy, curved, cropped, or partially occluded agricultural label.
    """
    if image_bgr is None or image_bgr.size == 0:
        raise ValueError("Cannot assess quality of an empty image.")

    height, width = image_bgr.shape[:2]
    gray = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY)

    blur_score = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    mean_brightness = float(np.mean(gray))
    glare_ratio = _check_glare_heuristic(gray)
    possible_crop = _check_edge_cropping_heuristic(gray)
    contrast_std = float(np.std(gray))
    is_low_contrast = contrast_std < QUALITY_THRESHOLDS.get("low_contrast_std_max", 18.0)
    possible_glare = not (mean_brightness > QUALITY_THRESHOLDS["brightness_mean_luma_max"]) and glare_ratio > QUALITY_THRESHOLDS.get("glare_area_ratio_max", 0.12)

    is_low_res = (
        width < QUALITY_THRESHOLDS["min_width_px"]
        or height < QUALITY_THRESHOLDS["min_height_px"]
    )
    is_blurry = blur_score < QUALITY_THRESHOLDS["blur_laplacian_var_min"]
    is_too_dark = mean_brightness < QUALITY_THRESHOLDS["darkness_mean_luma_min"]
    is_too_bright = mean_brightness > QUALITY_THRESHOLDS["brightness_mean_luma_max"]

    warnings: List[str] = []
    if is_low_res:
        warnings.append(
            f"Confirmed size check: Low image resolution ({width}x{height}px; "
            f"recommended >= {QUALITY_THRESHOLDS['min_width_px']}x{QUALITY_THRESHOLDS['min_height_px']}px). "
            "Small text may be unreadable."
        )
    if is_blurry:
        warnings.append(
            f"Heuristic check: Image appears blurry (Laplacian variance={blur_score:.1f} "
            f"< {QUALITY_THRESHOLDS['blur_laplacian_var_min']}). Retake a steady, focused photo."
        )
    if is_too_dark:
        warnings.append(
            f"Heuristic check: Image appears too dark (mean brightness={mean_brightness:.1f} "
            f"< {QUALITY_THRESHOLDS['darkness_mean_luma_min']}). Move to brighter, even lighting."
        )
    if is_too_bright:
        warnings.append(
            f"Heuristic check: Image appears overexposed/blank (mean brightness={mean_brightness:.1f} "
            f"> {QUALITY_THRESHOLDS['brightness_mean_luma_max']}). Reduce direct light or retake."
        )
    if is_low_contrast:
        warnings.append("Heuristic warning: low contrast may make text difficult to read. Retake in even light.")
    if possible_glare:
        warnings.append(
            f"Heuristic warning: Possible glare or bright reflection detected ({glare_ratio * 100:.0f}% bright area). "
            "Tilt the bottle slightly to remove reflections if text looks washed out."
        )
    if possible_crop:
        warnings.append(
            "Heuristic warning: Label edges may be cropped (text/lines touch multiple image borders). "
            "Step back slightly so the entire label fits inside the frame."
        )
    if orientation_angle != 0:
        warnings.append(
            f"Image was rotated by {orientation_angle} degrees before analysis."
        )

    return QualityReport(
        width=width,
        height=height,
        blur_score=round(blur_score, 2),
        mean_brightness=round(mean_brightness, 2),
        is_blurry=is_blurry,
        is_too_dark=is_too_dark,
        is_too_bright=is_too_bright,
        is_low_resolution=is_low_res,
        is_low_contrast=is_low_contrast, possible_glare=possible_glare, possible_crop=possible_crop,
        contrast_std=round(contrast_std, 2), glare_ratio=round(glare_ratio, 4),
        orientation_angle=orientation_angle,
        warnings=warnings,
    )


def preprocess_for_ocr(image_bgr: np.ndarray) -> PreprocessResult:
    """Convert to denoised grayscale and normalize scale cleanly for 8 GB RAM CPU Tesseract OCR."""
    if image_bgr is None or image_bgr.size == 0:
        raise ValueError("Cannot preprocess an empty image.")

    orig_h, orig_w = image_bgr.shape[:2]
    gray = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY)

    # Upscale small images for legibility; gently cap huge phone camera photos to save RAM/CPU.
    scale = 1.0
    max_dim = max(orig_w, orig_h)
    if max_dim < 1000:
        scale = 2.0
        gray = cv2.resize(
            gray,
            (int(orig_w * scale), int(orig_h * scale)),
            interpolation=cv2.INTER_CUBIC,
        )
    elif max_dim > 2600:
        scale = 2600.0 / float(max_dim)
        gray = cv2.resize(
            gray,
            (max(1, int(round(orig_w * scale))), max(1, int(round(orig_h * scale)))),
            interpolation=cv2.INTER_AREA,
        )

    clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
    contrast = clahe.apply(gray)
    denoised = cv2.bilateralFilter(contrast, d=5, sigmaColor=45, sigmaSpace=45)
    blurred = cv2.GaussianBlur(denoised, (0, 0), sigmaX=1.0)
    enhanced = cv2.addWeighted(denoised, 1.35, blurred, -0.35, 0)
    return PreprocessResult(
        processed_image=enhanced,
        scale_x=enhanced.shape[1] / orig_w,
        scale_y=enhanced.shape[0] / orig_h,
        original_width=orig_w,
        original_height=orig_h,
    )
