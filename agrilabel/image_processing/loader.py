"""Image and PDF loading utilities with content validation, EXIF normalization, and safety caps."""

from __future__ import annotations

import io
from dataclasses import dataclass
from pathlib import Path
from typing import List, Iterator

import cv2
import numpy as np
import pymupdf
from PIL import Image, ImageOps, UnidentifiedImageError

from config.settings import MAX_IMAGE_PIXELS, MAX_PDF_PAGES, MAX_UPLOAD_BYTES

SUPPORTED_IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".bmp", ".tiff", ".tif", ".webp"}
SUPPORTED_PDF_EXTENSIONS = {".pdf"}

# Guard against image decompression bombs globally for Pillow opens
Image.MAX_IMAGE_PIXELS = MAX_IMAGE_PIXELS


_EXIF_ORIENTATION_TO_DEGREES = {
    1: 0,
    3: 180,
    6: 90,
    8: 270,
}

_IMAGE_MAGIC_PREFIXES = (
    b"\x89PNG\r\n\x1a\n",  # PNG
    b"\xff\xd8\xff",       # JPEG
    b"BM",                 # BMP
    b"II*\x00",            # TIFF LE
    b"MM\x00*",            # TIFF BE
    b"RIFF",               # WEBP (RIFF....WEBP)
)


class ImageLoadError(ValueError):
    """Raised when an uploaded image or PDF is empty, corrupt, oversized, or unsupported."""


@dataclass
class LoadedPageImage:
    """Normalized BGR image and source metadata for one image or PDF page."""

    image_id: str
    filename: str
    side: str
    page: int
    width: int
    height: int
    orientation_angle: int
    image_bgr: np.ndarray


def _pil_to_bgr(pil_image: Image.Image) -> np.ndarray:
    """Convert any PIL Image into an OpenCV 3-channel BGR numpy array."""
    rgb = pil_image.convert("RGB")
    arr = np.array(rgb)
    return cv2.cvtColor(arr, cv2.COLOR_RGB2BGR)


def rotate_bgr_image(image_bgr: np.ndarray, degrees: int) -> np.ndarray:
    """Rotate a BGR image clockwise by 0, 90, 180, or 270 degrees."""
    norm = degrees % 360
    if norm == 90:
        return cv2.rotate(image_bgr, cv2.ROTATE_90_CLOCKWISE)
    if norm == 180:
        return cv2.rotate(image_bgr, cv2.ROTATE_180)
    if norm == 270:
        return cv2.rotate(image_bgr, cv2.ROTATE_90_COUNTERCLOCKWISE)
    return image_bgr


def _validate_upload_size(data: bytes, filename: str) -> None:
    if not data:
        raise ImageLoadError(f"Uploaded file '{filename}' is empty.")
    if len(data) > MAX_UPLOAD_BYTES:
        mb = MAX_UPLOAD_BYTES / (1024 * 1024)
        raise ImageLoadError(
            f"Uploaded file '{filename}' exceeds the {mb:.0f} MB safety limit."
        )


def _has_pdf_signature(data: bytes) -> bool:
    return data.lstrip()[:5] == b"%PDF-"


def _has_image_signature(data: bytes) -> bool:
    if data.startswith(b"RIFF"):
        return len(data) >= 12 and data[8:12] == b"WEBP"
    return any(data.startswith(prefix) for prefix in _IMAGE_MAGIC_PREFIXES[:-1])


def load_image_bytes(
    data: bytes,
    filename: str,
    image_id_prefix: str = "img",
    side: str = "single",
    manual_rotation_deg: int = 0,
) -> List[LoadedPageImage]:
    """Load an image byte buffer, validate content, apply EXIF + manual rotation, and check dimensions."""
    _validate_upload_size(data, filename)
    if not _has_image_signature(data):
        raise ImageLoadError(
            f"File '{filename}' does not match a valid PNG, JPG, BMP, TIFF, or WEBP image signature."
        )

    try:
        with Image.open(io.BytesIO(data)) as raw_img:
            raw_img.verify()
        with Image.open(io.BytesIO(data)) as raw_img:
            w_raw, h_raw = raw_img.size
            if w_raw <= 0 or h_raw <= 0 or (w_raw * h_raw) > MAX_IMAGE_PIXELS:
                raise ImageLoadError(
                    f"Image '{filename}' dimensions ({w_raw}x{h_raw}) exceed safe processing limits."
                )
            exif = raw_img.getexif()
            orientation_tag = exif.get(274, 1) if exif else 1
            orientation_angle = _EXIF_ORIENTATION_TO_DEGREES.get(orientation_tag, 0)
            normalized = ImageOps.exif_transpose(raw_img)
            bgr = _pil_to_bgr(normalized)
    except ImageLoadError:
        raise
    except (Image.DecompressionBombError, UnidentifiedImageError, OSError, ValueError) as exc:
        raise ImageLoadError(
            f"Could not read image '{filename}'. Please upload a valid PNG, JPG, WEBP, BMP, TIFF, or PDF file."
        ) from exc

    if manual_rotation_deg % 360 != 0:
        bgr = rotate_bgr_image(bgr, manual_rotation_deg)

    height, width = bgr.shape[:2]
    if width == 0 or height == 0:
        raise ImageLoadError(f"Image '{filename}' has zero dimensions.")

    return [
        LoadedPageImage(
            image_id=f"{image_id_prefix}_p1",
            filename=filename,
            side=side,
            page=1,
            width=width,
            height=height,
            orientation_angle=(orientation_angle + manual_rotation_deg) % 360,
            image_bgr=bgr,
        )
    ]


def iter_pdf_bytes(
    data: bytes,
    filename: str,
    image_id_prefix: str = "pdf",
    side: str = "pdf",
    dpi: int = 200,
    max_pages: int = MAX_PDF_PAGES,
    manual_rotation_deg: int = 0,
) -> Iterator[LoadedPageImage]:
    """Render each page of a PDF buffer into an OpenCV BGR image using PyMuPDF."""
    _validate_upload_size(data, filename)
    if not _has_pdf_signature(data):
        raise ImageLoadError(
            f"File '{filename}' does not appear to be a valid PDF document."
        )

    try:
        doc = pymupdf.open(stream=data, filetype="pdf")
    except Exception as exc:
        raise ImageLoadError(
            f"Could not open PDF '{filename}'. The file may be corrupted or not a valid PDF."
        ) from exc

    if doc.needs_pass or doc.is_encrypted:
        doc.close()
        raise ImageLoadError(
            f"PDF '{filename}' is password-protected or encrypted. Please upload an unlocked PDF or image."
        )

    if doc.page_count == 0:
        doc.close()
        raise ImageLoadError(f"PDF '{filename}' contains 0 pages.")

    zoom = dpi / 72.0
    matrix = pymupdf.Matrix(zoom, zoom)

    try:
        if doc.page_count > max_pages:
            raise ImageLoadError(f"PDF exceeds the {max_pages}-page limit. Split it before scanning.")
        limit = doc.page_count
        for idx in range(limit):
            page = doc.load_page(idx)
            if (page.rect.width * zoom + 1) * (page.rect.height * zoom + 1) > MAX_IMAGE_PIXELS:
                raise ImageLoadError("PDF page exceeds the safe image size limit.")
            pix = page.get_pixmap(matrix=matrix, alpha=False)
            pil_img = Image.frombytes("RGB", [pix.width, pix.height], pix.samples)
            bgr = _pil_to_bgr(pil_img)
            if manual_rotation_deg % 360 != 0:
                bgr = rotate_bgr_image(bgr, manual_rotation_deg)
            h, w = bgr.shape[:2]
            del pil_img, pix
            yield LoadedPageImage(
                    image_id=f"{image_id_prefix}_p{idx + 1}",
                    filename=filename,
                    side=side,
                    page=idx + 1,
                    width=w,
                    height=h,
                    orientation_angle=manual_rotation_deg % 360,
                    image_bgr=bgr,
                )
            del bgr
    finally:
        doc.close()




def load_pdf_bytes(data: bytes, filename: str, image_id_prefix: str = "pdf", side: str = "pdf", dpi: int = 200, max_pages: int = MAX_PDF_PAGES, manual_rotation_deg: int = 0) -> List[LoadedPageImage]:
    """Compatibility wrapper for legacy callers; new OCR code uses the iterator."""
    return list(iter_pdf_bytes(data, filename, image_id_prefix, side, dpi, max_pages, manual_rotation_deg))


def iter_input_bytes(data: bytes, filename: str, image_id_prefix: str = "doc", side: str = "single", manual_rotation_deg: int = 0) -> Iterator[LoadedPageImage]:
    """Yield one page at a time. Close the iterator if stopping early."""
    _validate_upload_size(data, filename)
    ext = Path(filename).suffix.lower()
    if ext in SUPPORTED_PDF_EXTENSIONS:
        yield from iter_pdf_bytes(data, filename, image_id_prefix, side, manual_rotation_deg=manual_rotation_deg)
    elif ext in SUPPORTED_IMAGE_EXTENSIONS:
        yield from load_image_bytes(data, filename, image_id_prefix, side, manual_rotation_deg)
    else:
        raise ImageLoadError(f"Unsupported file format '{ext or 'unknown'}' for '{filename}'.")

def load_input_bytes(
    data: bytes,
    filename: str,
    image_id_prefix: str = "doc",
    side: str = "single",
    manual_rotation_deg: int = 0,
) -> List[LoadedPageImage]:
    """Dispatch uploaded bytes to image or PDF loader using extension and content signature checks."""
    _validate_upload_size(data, filename)
    ext = Path(filename).suffix.lower()
    if ext in SUPPORTED_PDF_EXTENSIONS:
        return load_pdf_bytes(
            data,
            filename,
            image_id_prefix=image_id_prefix,
            side=side,
            manual_rotation_deg=manual_rotation_deg,
        )
    if ext in SUPPORTED_IMAGE_EXTENSIONS:
        return load_image_bytes(
            data,
            filename,
            image_id_prefix=image_id_prefix,
            side=side,
            manual_rotation_deg=manual_rotation_deg,
        )
    raise ImageLoadError(
        f"Unsupported file format '{ext or 'unknown'}' for '{filename}'. "
        "Supported formats: PNG, JPG, JPEG, BMP, TIFF, WEBP, PDF."
    )
