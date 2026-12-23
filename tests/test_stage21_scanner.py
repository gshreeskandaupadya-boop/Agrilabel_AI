"""Stage 2.1 regression tests; synthetic images are not real-label validation."""
import io
from unittest.mock import patch
import cv2
import numpy as np
import pymupdf
import pytest
from PIL import Image
from agrilabel.image_processing.loader import iter_input_bytes, rotate_bgr_image
from agrilabel.image_processing.orientation import detect_orientation, detect_skew, expanded_rotation, map_box_to_source
from agrilabel.image_processing.quality import assess_image_quality
from agrilabel.explanations import get_phrase


def test_orientation_low_confidence_and_error_preserve_original():
    img = np.zeros((20, 30, 3), dtype=np.uint8)
    with patch('agrilabel.image_processing.orientation.pytesseract.image_to_osd', return_value={'rotate': 90, 'orientation_conf': 5}):
        assert detect_orientation(img) == (0, 5)
    with patch('agrilabel.image_processing.orientation.pytesseract.image_to_osd', return_value={'rotate': 90, 'orientation_conf': 20}):
        assert detect_orientation(img) == (90, 20)
    with patch('agrilabel.image_processing.orientation.pytesseract.image_to_osd', side_effect=RuntimeError('timeout')):
        assert detect_orientation(img) == (0, None)


def test_manual_quarter_rotations():
    img = np.arange(18, dtype=np.uint8).reshape(2, 3, 3)
    assert np.array_equal(rotate_bgr_image(img, 90), cv2.rotate(img, cv2.ROTATE_90_CLOCKWISE))
    assert np.array_equal(rotate_bgr_image(img, 180), cv2.rotate(img, cv2.ROTATE_180))
    assert np.array_equal(rotate_bgr_image(img, 270), cv2.rotate(img, cv2.ROTATE_90_COUNTERCLOCKWISE))


def test_deskew_and_affine_evidence_mapping():
    image = np.full((500, 900, 3), 255, np.uint8)
    for y in range(60, 450, 55):
        cv2.putText(image, 'SYNTHETIC LABEL EXAMPLE TEXT', (40, y), cv2.FONT_HERSHEY_SIMPLEX, 1, (0, 0, 0), 2)
    rotated, matrix = expanded_rotation(image, 7)
    angle = detect_skew(rotated)
    assert 5 < angle < 9
    corrected, _ = expanded_rotation(rotated, -angle)
    assert abs(detect_skew(corrected)) < 1.5
    corners = matrix @ np.array([[200, 300], [200, 250], [1, 1]])
    x0, y0 = np.floor(corners[:2].min(axis=1)).astype(int)
    x1, y1 = np.ceil(corners[:2].max(axis=1)).astype(int)
    bx = map_box_to_source((x0, y0, x1-x0, y1-y0), np.linalg.inv(matrix), 900, 500)
    assert bx[0] <= 200 <= bx[0] + bx[2] and bx[1] <= 200 <= bx[1] + bx[3]


def test_pdf_iterator_renders_on_demand():
    doc = pymupdf.open()
    for _ in range(3): doc.new_page(width=100, height=100)
    data = doc.tobytes(); doc.close()
    iterator = iter_input_bytes(data, 'synthetic.pdf', image_id_prefix='front')
    original = pymupdf.Page.get_pixmap
    with patch('agrilabel.image_processing.loader.pymupdf.Page.get_pixmap', autospec=True, side_effect=original) as method:
        assert method.call_count == 0
        first = next(iterator)
        assert first.image_id == 'front_p1' and method.call_count == 1
        del first
        second = next(iterator)
        assert second.image_id == 'front_p2' and method.call_count == 2
        del second
        assert next(iterator).image_id == 'front_p3'
        assert method.call_count == 3
    iterator.close()


def test_multilingual_quality_messages_and_low_contrast():
    report = assess_image_quality(np.full((500, 500, 3), 128, np.uint8))
    assert report.is_low_contrast and report.contrast_std == 0
    keys = ('quality_blur', 'quality_dark', 'quality_bright', 'quality_glare', 'quality_contrast', 'quality_crop', 'quality_resolution', 'quality_rotated')
    for key in keys:
        for lang in ('en', 'hi', 'kn'):
            assert get_phrase(key, lang) != key
    assert get_phrase('quality_blur', 'hi') != get_phrase('quality_blur', 'en')


def test_reset_and_removal_clear_ocr_state():
    from pathlib import Path
    from streamlit.testing.v1 import AppTest
    root = Path(__file__).resolve().parents[1]
    app = AppTest.from_file(str(root / 'app.py')).run(timeout=30)
    app.button(key='welcome_continue').click().run(timeout=30)
    app.button(key='login_guest_btn').click().run(timeout=30)
    fixture = (root / 'tests/fixtures/synthetic_clean.png').read_bytes()
    app.session_state['front_photo_bytes'] = fixture
    app.session_state['front_photo_name'] = 'synthetic_clean.png'
    app.button(key='rail_add_photos').click().run(timeout=30)
    app.button(key='drop_rm_front').click().run(timeout=30)
    assert app.session_state['front_photo_bytes'] is None
    assert app.session_state['front_quality'] is None
    app.session_state['front_photo_bytes'] = fixture
    app.session_state['front_photo_name'] = 'synthetic_clean.png'
    app.run(timeout=30)
    app.button(key='add_next_check').click().run(timeout=30)
    assert not app.exception
    assert app.session_state['screen'] == 'check_photos'
    app.button(key='check_reset').click().run(timeout=30)
    assert app.session_state['front_photo_bytes'] is None
    assert app.session_state['front_quality'] is None
    assert not app.exception


def test_partial_label_heuristic_and_configured_language_keys():
    from agrilabel.image_processing.quality import _check_edge_cropping_heuristic
    image = np.zeros((200, 200), dtype=np.uint8)
    for n in range(0, 200, 6):
        cv2.line(image, (n, 0), (n, 20), 255, 2)
        cv2.line(image, (0, n), (20, n), 255, 2)
    assert _check_edge_cropping_heuristic(image)
    assert not _check_edge_cropping_heuristic(np.zeros((200, 200), dtype=np.uint8))


def test_ocr_mean_confidence_unavailable_is_null():
    from agrilabel.ocr.engine import OCRPageResult
    assert OCRPageResult(image_id='front_p1', page=1, full_text='').mean_confidence is None
