"""Regression checks for the Stage 1 foundation and safety contract."""
from pathlib import Path
import pytest
from pydantic import ValidationError
from streamlit.testing.v1 import AppTest
from agrilabel.explanations.phrase_bank import load_phrase_bank
from agrilabel.schemas.label_schema import ExtractedField, FieldStatus, OCRWordEvidence
from agrilabel.validation.status_engine import validate_field_status
from config.settings import MANDATORY_SAFETY_BANNER

ROOT = Path(__file__).resolve().parents[1]

def test_phrase_keys_and_review_status():
    bank = load_phrase_bank()
    assert set(bank.languages['en'].phrases) == set(bank.languages['hi'].phrases) == set(bank.languages['kn'].phrases)
    assert bank.languages['en'].phrases['never_scale'] == 'Never calculate or scale a dose.'
    assert bank.languages['hi'].review_status != 'REVIEWED_APPROVED'
    assert bank.languages['kn'].review_status != 'REVIEWED_APPROVED'

def test_confirmed_values_require_evidence():
    with pytest.raises(ValidationError):
        ExtractedField(field_name='product_name', value='Example', status=FieldStatus.READ_OK, source_quotation='  ')
    candidate = ExtractedField(field_name='product_name', value='Example', status=FieldStatus.UNREADABLE)
    assert validate_field_status(candidate).status == FieldStatus.AMBIGUOUS
    word = OCRWordEvidence(word_id='w1', text='Example', source_image_id='front')
    assert word.bounding_box is None and word.confidence is None

def test_banner_and_navigation_every_page():
    app = AppTest.from_file(str(ROOT / 'app.py')).run(timeout=30)
    for page in ('Home', 'Scan Label', 'Safety Report', 'Ask AgriLabel', 'Scan History', 'Help & About'):
        app.button(key=f'nav_{page}').click().run(timeout=30)
        assert not app.exception, page
        assert any(MANDATORY_SAFETY_BANNER in w.value for w in app.warning), page
    app.selectbox[0].set_value('ಕನ್ನಡ (Kannada)').run(timeout=30)
    assert not app.exception
    assert any(MANDATORY_SAFETY_BANNER in w.value for w in app.warning)

def test_session_upload_retained_on_navigation():
    app = AppTest.from_file(str(ROOT / 'app.py')).run(timeout=30)
    app.session_state['front_saved_upload'] = ((ROOT / 'tests/fixtures/synthetic_clean.png').read_bytes(), 'synthetic_clean.png')
    app.button(key='nav_Scan Label').click().run(timeout=30)
    assert not app.exception
    app.button(key='nav_Home').click().run(timeout=30)
    app.button(key='nav_Scan Label').click().run(timeout=30)
    assert app.session_state['front_saved_upload'][1] == 'synthetic_clean.png'
    app.button(key='front_remove_upload').click().run(timeout=30)
    assert app.session_state['front_saved_upload'] is None
