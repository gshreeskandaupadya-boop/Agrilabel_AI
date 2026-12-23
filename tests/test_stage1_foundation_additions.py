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

def _has_banner(app: AppTest) -> bool:
    return any(MANDATORY_SAFETY_BANNER in getattr(h, 'body', '') for h in app.get('html'))


def test_banner_and_navigation_every_page():
    app = AppTest.from_file(str(ROOT / 'app.py')).run(timeout=30)
    assert not app.exception and _has_banner(app), 'welcome'
    app.button(key='welcome_continue').click().run(timeout=30)
    assert not app.exception and _has_banner(app), 'login'
    app.button(key='login_guest_btn').click().run(timeout=30)
    assert not app.exception and _has_banner(app), 'home'
    for key in ('rail_home', 'rail_add_photos', 'rail_report', 'rail_ask', 'rail_history', 'rail_settings', 'rail_help'):
        app.button(key=key).click().run(timeout=30)
        assert not app.exception, key
        assert _has_banner(app), key
    app.button(key='rail_settings').click().run(timeout=30)
    app.button(key='settings_lang_kn').click().run(timeout=30)
    assert not app.exception
    assert _has_banner(app)


def test_session_upload_retained_on_navigation():
    app = AppTest.from_file(str(ROOT / 'app.py')).run(timeout=30)
    app.button(key='welcome_continue').click().run(timeout=30)
    app.button(key='login_guest_btn').click().run(timeout=30)
    app.session_state['front_photo_bytes'] = (ROOT / 'tests/fixtures/synthetic_clean.png').read_bytes()
    app.session_state['front_photo_name'] = 'synthetic_clean.png'
    app.button(key='rail_add_photos').click().run(timeout=30)
    assert not app.exception
    app.button(key='rail_home').click().run(timeout=30)
    app.button(key='rail_add_photos').click().run(timeout=30)
    assert app.session_state['front_photo_name'] == 'synthetic_clean.png'
    app.button(key='drop_rm_front').click().run(timeout=30)
    assert app.session_state['front_photo_bytes'] is None
