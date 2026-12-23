"""Stage 2 acceptance tests: image loading, PDF conversion, quality checks, and OCR."""

from __future__ import annotations

import io
from unittest.mock import patch

import cv2
import numpy as np
import pymupdf
import pytest
from PIL import Image

from agrilabel.image_processing import (
    ImageLoadError,
    assess_image_quality,
    load_input_bytes,
    preprocess_for_ocr,
)
from agrilabel.ocr import (
    get_tesseract_diagnostics,
    run_ocr_on_image,
)
from config.settings import AppSettings
from scripts.degradation_generator import simulate_blur, simulate_darkness


def _encode_png(image_bgr: np.ndarray) -> bytes:
    ok, buf = cv2.imencode(".png", image_bgr)
    assert ok
    return buf.tobytes()


def _make_sharp_image(width: int = 800, height: int = 600) -> np.ndarray:
    img = np.full((height, width, 3), 240, dtype=np.uint8)
    cv2.putText(
        img,
        "Chlorpyrifos 20% EC Dose 2 ml/L",
        (40, 120),
        cv2.FONT_HERSHEY_SIMPLEX,
        1.0,
        (10, 10, 10),
        2,
    )
    return img


def _make_two_page_pdf() -> bytes:
    doc = pymupdf.open()
    for page_num in (1, 2):
        page = doc.new_page(width=400, height=300)
        page.insert_text((40, 80), f"Sample Label Page {page_num}")
    pdf_bytes = doc.tobytes()
    doc.close()
    return pdf_bytes


def test_valid_image_and_exif_rotation() -> None:
    pil_img = Image.new("RGB", (600, 500), color=(230, 230, 230))
    exif = pil_img.getexif()
    exif[274] = 6  # Rotate 90 CW -> swapped dimensions (500, 600)
    buf = io.BytesIO()
    pil_img.save(buf, format="PNG", exif=exif.tobytes())

    pages = load_input_bytes(buf.getvalue(), "label.png", image_id_prefix="front", side="front")
    assert len(pages) == 1
    assert pages[0].width == 500
    assert pages[0].height == 600
    assert pages[0].orientation_angle == 90
    assert pages[0].image_id == "front_p1"


def test_pdf_upload_renders_all_pages() -> None:
    pdf_bytes = _make_two_page_pdf()
    pages = load_input_bytes(pdf_bytes, "leaflet.pdf", image_id_prefix="leaflet", side="pdf")
    assert len(pages) == 2
    assert pages[0].page == 1
    assert pages[1].page == 2
    assert pages[0].width > 0 and pages[0].height > 0


@pytest.mark.parametrize(
    "bad_bytes,filename",
    [
        (b"", "empty.png"),
        (b"not-an-image", "corrupt.jpg"),
        (b"not-a-pdf", "corrupt.pdf"),
        (b"1234", "unknown.xyz"),
    ],
)
def test_invalid_or_corrupt_uploads_raise_clear_error(bad_bytes: bytes, filename: str) -> None:
    with pytest.raises(ImageLoadError):
        load_input_bytes(bad_bytes, filename)


def test_quality_gate_flags_blur_darkness_brightness_and_low_res() -> None:
    sharp = _make_sharp_image(800, 600)
    blurry = simulate_blur(sharp, kernel_size=21)
    blur_report = assess_image_quality(blurry)
    assert blur_report.is_blurry is True
    assert any("blurry" in w.lower() for w in blur_report.warnings)

    dark = simulate_darkness(sharp, scale=0.1)
    dark_report = assess_image_quality(dark)
    assert dark_report.is_too_dark is True

    bright = np.full((500, 500, 3), 250, dtype=np.uint8)
    bright_report = assess_image_quality(bright)
    assert bright_report.is_too_bright is True

    tiny = np.full((200, 250, 3), 150, dtype=np.uint8)
    tiny_report = assess_image_quality(tiny)
    assert tiny_report.is_low_resolution is True


def test_missing_tesseract_is_reported_cleanly() -> None:
    with patch("agrilabel.ocr.engine.find_tesseract_executable", return_value=None):
        diag = get_tesseract_diagnostics(("eng", "hin", "kan"))
        assert diag.executable_found is False
        assert diag.missing_languages == ["eng", "hin", "kan"]
        assert diag.kannada_ocr_enabled is False

        img = _make_sharp_image(600, 400)
        prep = preprocess_for_ocr(img)
        res = run_ocr_on_image(prep.processed_image, image_id="img1", page=1)
        assert res.error is not None
        assert "not installed" in res.error.lower() or "not found" in res.error.lower()


def test_missing_language_pack_and_kannada_gate_reported() -> None:
    with (
        patch("agrilabel.ocr.engine.find_tesseract_executable", return_value="tesseract"),
        patch("agrilabel.ocr.engine.pytesseract.get_languages", return_value=["eng", "kan"]),
        patch(
            "agrilabel.ocr.engine.pytesseract.image_to_data",
            return_value={
                "text": ["", "Chlorpyrifos", "20%", "EC"],
                "conf": ["-1", "91", "88", "90"],
                "left": [0, 100, 260, 340],
                "top": [0, 80, 80, 80],
                "width": [0, 120, 60, 50],
                "height": [0, 30, 30, 30],
                "block_num": [0, 1, 1, 1],
                "par_num": [0, 1, 1, 1],
                "line_num": [0, 1, 1, 1],
            },
        ),
    ):
        img = _make_sharp_image(600, 400)
        prep = preprocess_for_ocr(img)
        assert prep.scale_x == 2.0

        res = run_ocr_on_image(
            prep.processed_image,
            image_id="img1",
            page=1,
            requested_langs=("eng", "hin", "kan"),
            scale_x=prep.scale_x,
            scale_y=prep.scale_y,
            orig_width=prep.original_width,
            orig_height=prep.original_height,
            settings=AppSettings(enable_kannada_ocr=False),
        )
        assert res.error is not None
        assert not res.words
        assert any("hin" in w for w in res.warnings)
        assert any("kannada ocr extraction is disabled" in w.lower() for w in res.warnings)

from pathlib import Path
FIXTURES = Path(__file__).parent / 'fixtures'

@pytest.mark.parametrize('name,flag', [('blurred','is_blurry'),('dark','is_too_dark'),('empty','is_too_bright')])
def test_disk_quality_fixtures(name,flag):
    img = cv2.imread(str(FIXTURES / f'synthetic_{name}.png'))
    assert img is not None
    assert getattr(assess_image_quality(img),flag)

@pytest.mark.parametrize('name',['corrupt','zero_bytes'])
def test_disk_invalid_fixtures(name):
    p = FIXTURES / f'synthetic_{name}.png'
    with pytest.raises(ImageLoadError):
        load_input_bytes(p.read_bytes(),p.name)

def test_disk_rotated_fixture():
    p = FIXTURES / 'synthetic_rotated.png'
    page = load_input_bytes(p.read_bytes(),p.name)[0]
    assert (page.width,page.height,page.orientation_angle)==(600,1000,90)

@pytest.mark.parametrize('lang',['eng','hin','kan'])
def test_live_language_pack_availability(lang):
    diag = get_tesseract_diagnostics((lang,))
    if not diag.executable_found: pytest.skip('Tesseract missing')
    if lang not in diag.installed_languages: pytest.skip(f'{lang} language pack missing')
    assert lang in diag.installed_languages
    assert not diag.kannada_ocr_enabled

@pytest.mark.parametrize('name,expected',[('clean','SYNTHETIC'),('non_agricultural','LIBRARY')])
def test_live_english_fixture(name,expected):
    diag=get_tesseract_diagnostics(('eng',))
    if not diag.executable_found or 'eng' not in diag.installed_languages: pytest.skip('English Tesseract unavailable')
    img=cv2.imread(str(FIXTURES/f'synthetic_{name}.png'))
    result=run_ocr_on_image(img,image_id=name,page=1,requested_langs=('eng',))
    assert result.error is None
    assert expected in result.full_text.upper()
    if name=='non_agricultural':
        from agrilabel.extraction.extractor import extract_fields_pipeline_b
        from agrilabel.schemas import ProductCategory, FieldStatus
        # The unrelated card must not yield a dose or active ingredient.
        fields = extract_fields_pipeline_b(result.full_text, ProductCategory.PESTICIDE)
        assert fields['dose_instruction'].status == FieldStatus.NOT_DETECTED
        assert fields['active_ingredient'].status == FieldStatus.NOT_DETECTED

def test_live_conflict_pair():
    from agrilabel.pipeline import run_label_scan
    from agrilabel.schemas import ProductCategory, FieldStatus
    diag=get_tesseract_diagnostics(('eng',))
    if not diag.executable_found or 'eng' not in diag.installed_languages: pytest.skip('English Tesseract unavailable')
    front=FIXTURES/'synthetic_conflict_front.png'; back=FIXTURES/'synthetic_conflict_back.png'
    result=run_label_scan(front.read_bytes(),front.name,ProductCategory.PESTICIDE,back_bytes=back.read_bytes(),back_filename=back.name).scan_result
    assert result.fields['waiting_period'].status == FieldStatus.CONFLICT


def test_scanner_contract_and_session_cache_key():
    from agrilabel.ocr.scanner import scan_key, OCRScanResult, OCRSourceResult
    from agrilabel.schemas import ProductCategory, QualityReport
    front = (b'front', 'front.png')
    key = scan_key(front, None, ProductCategory.PESTICIDE, ('eng',), (0, 0), '5')
    assert key == scan_key(front, None, ProductCategory.PESTICIDE, ('eng',), (0, 0), '5')
    assert key != scan_key(front, None, ProductCategory.PESTICIDE, ('hin',), (0, 0), '5')
    assert key != scan_key(front, (b'back', 'back.png'), ProductCategory.PESTICIDE, ('eng',), (0, 0), '5')
    quality = QualityReport(width=4, height=5, blur_score=1, mean_brightness=128)
    source = OCRSourceResult(source_id='front_p1', side='front', filename='front.png',
        content_sha256='a', page=1, original_width=4, original_height=5,
        processed_width=8, processed_height=10, rotation_degrees=0, scale_x=2, scale_y=2,
        quality=quality, quality_status='WARNING')
    scan = OCRScanResult(scan_id='a', product_category=ProductCategory.PESTICIDE,
        selected_languages=['eng'], engine_version=None, sources=[source], duration_seconds=0.1,
        status='OCR_COMPLETE', agricultural_indicator='uncertain')
    assert OCRScanResult.model_validate_json(scan.model_dump_json()).sources[0].source_id == 'front_p1'


def test_scanner_rejects_missing_language_and_tesseract():
    from unittest.mock import patch
    from agrilabel.ocr.scanner import scan_ocr
    from agrilabel.schemas import ProductCategory
    with patch('agrilabel.ocr.scanner.get_tesseract_diagnostics') as diagnostic:
        diagnostic.return_value.executable_found = False
        with pytest.raises(RuntimeError, match='Tesseract'):
            scan_ocr((b'x', 'front.png'), None, ProductCategory.PESTICIDE, ('eng',))
        diagnostic.return_value.executable_found = True
        diagnostic.return_value.installed_languages = ['eng']
        with pytest.raises(ValueError, match='installed'):
            scan_ocr((b'x', 'front.png'), None, ProductCategory.PESTICIDE, ('hin',))


def test_ocr_missing_confidence_not_fabricated():
    from unittest.mock import patch
    from agrilabel.ocr.engine import run_ocr_on_image
    data = {'text':['one', 'two', 'three'], 'conf':['-1', '80', '90'],
            'left':[1,2,3], 'top':[1,2,3], 'width':[1,1,1], 'height':[1,1,1],
            'block_num':[1,1,1], 'par_num':[1,1,1], 'line_num':[1,1,1]}
    with patch('agrilabel.ocr.engine.find_tesseract_executable', return_value='tesseract'), \
         patch('agrilabel.ocr.engine.pytesseract.get_languages', return_value=['eng']), \
         patch('agrilabel.ocr.engine.pytesseract.image_to_data', return_value=data):
        result = run_ocr_on_image(np.zeros((20,20), dtype=np.uint8), 'front')
    assert result.words[0].confidence is None
    assert result.words[1].confidence == 80


def test_ocr_timeout_is_reported():
    from unittest.mock import patch
    from agrilabel.ocr.engine import run_ocr_on_image
    with patch('agrilabel.ocr.engine.find_tesseract_executable', return_value='tesseract'), \
         patch('agrilabel.ocr.engine.pytesseract.get_languages', return_value=['eng']), \
         patch('agrilabel.ocr.engine.pytesseract.image_to_data', side_effect=RuntimeError('timeout')) as mocked:
        result = run_ocr_on_image(np.zeros((20,20), dtype=np.uint8), 'front')
    assert 'timeout' in result.error
    assert mocked.call_args.kwargs['timeout'] == 45


def test_pdf_page_limit():
    import pymupdf
    from agrilabel.image_processing.loader import load_input_bytes, ImageLoadError
    doc = pymupdf.open()
    for _ in range(6):
        doc.new_page(width=100, height=100)
    data = doc.tobytes()
    doc.close()
    with pytest.raises(ImageLoadError, match='5-page'):
        load_input_bytes(data, 'many.pdf')


def test_scanner_with_mocked_word_evidence():
    from unittest.mock import patch
    from agrilabel.ocr.scanner import scan_ocr
    from agrilabel.ocr.engine import OCRPageResult, OCRWord
    from agrilabel.schemas import ProductCategory
    fixture = (Path(__file__).parent / 'fixtures' / 'synthetic_clean.png').read_bytes()
    word = OCRWord('w1', 'SYNTHETIC', 90, 2, 3, 12, 8, 1, 1, 1, 'front_p1', 1)
    with patch('agrilabel.ocr.scanner.get_tesseract_diagnostics') as diag, \
         patch('agrilabel.ocr.scanner.run_ocr_on_image', return_value=OCRPageResult(image_id='front_p1', page=1, full_text='SYNTHETIC', words=[word])):
        diag.return_value.executable_found = True
        diag.return_value.installed_languages = ['eng']
        diag.return_value.version = 'mock'
        result = scan_ocr((fixture, 'synthetic_clean.png'), None, ProductCategory.PESTICIDE, ('eng',))
    assert result.status == 'OCR_COMPLETE'
    assert result.sources[0].words[0].text == 'SYNTHETIC'
    assert result.sources[0].words[0].x == 2
    assert result.agricultural_indicator == 'uncertain'
