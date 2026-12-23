"""MVP regression tests: synthetic only unless explicitly marked otherwise."""
import json
import pytest
from pathlib import Path
from streamlit.testing.v1 import AppTest
from agrilabel.presentation import TextPage, build_report, synthetic_demo, report_from_ocr
from agrilabel.ocr.scanner import OCRScanResult, OCRSourceResult, OCRWordResult
from agrilabel.schemas import ProductCategory, FieldStatus, QualityReport
from agrilabel.qa import answer_label_question
from agrilabel.export import export_pdf_bytes
import pymupdf


def test_demo_runs_extraction_without_fabricated_ocr():
    report = synthetic_demo(ProductCategory.PESTICIDE)
    assert report.fields['product_name'].value == 'Educational Sample'
    assert report.fields['product_name'].source_quotation == 'Product Name: Educational Sample'
    assert not report.fields['product_name'].bounding_boxes
    assert report.fields['product_name'].ocr_confidence is None
    assert report.fields['dose_instruction'].status == FieldStatus.NOT_DETECTED
    assert 'bypassed' in report.read_ok_disclaimer
    answer = answer_label_question('What is the active ingredient?', report)
    assert answer.source_quotation == 'Active Ingredient: Fictional Placeholder'
    assert 'pre-transcribed' in answer.answer
    assert answer_label_question('Calculate the dose for 2 acres', report).refused
    assert 'does not mention' in answer_label_question('What is the weather?', report).answer
    assert 'Not being listed does not mean it is safe to mix.' in answer_label_question('Can I mix this?', report).answer


def test_report_preserves_conflict_and_verbatim_dose():
    pages = [TextPage('front_p1', 1, 'Product Name: Alpha\nDosage: example instructions\nWaiting Period: 14 days', []),
             TextPage('back_p1', 1, 'Product Name: Beta', [])]
    result = build_report(pages, ProductCategory.PESTICIDE)
    assert result.fields['product_name'].status == FieldStatus.CONFLICT
    assert {x.value for x in result.fields['product_name'].candidate_values} == {'Alpha', 'Beta'}
    dose = result.fields['dose_instruction']
    assert dose.value == dose.source_quotation and 'Dosage: example instructions' in dose.value
    assert result.fields['manufacturer'].status == FieldStatus.NOT_DETECTED


def test_same_page_supplementary_conflict_is_not_silently_chosen():
    result = build_report([TextPage('front_p1', 1, 'Manufacturer: Alpha\nManufacturer: Beta', [])], ProductCategory.PESTICIDE)
    field = result.fields['manufacturer']
    assert field.status == FieldStatus.AMBIGUOUS and field.value is None
    assert {c.value for c in field.candidate_values} == {'Alpha', 'Beta'}


def make_ocr(quality):
    words = [OCRWordResult(word_id=f'w{i}', text=word, confidence=90, x=i*15, y=10, width=14, height=12,
             block_num=1, par_num=1, line_num=1, image_id='front_p1', page=1)
             for i, word in enumerate('Product Name: Fertilizer'.split())]
    source = OCRSourceResult(source_id='front_p1', side='front', filename='x.png', content_sha256='hash', page=1,
        original_width=500, original_height=500, processed_width=500, processed_height=500, rotation_degrees=0,
        scale_x=1, scale_y=1, quality=quality, quality_status='ACCEPTABLE', raw_text='Product Name: Fertilizer', words=words)
    return OCRScanResult(scan_id='ocr', product_category=ProductCategory.PESTICIDE, selected_languages=['eng'],
        engine_version='mock', sources=[source], duration_seconds=0.1, status='OCR_COMPLETE', agricultural_indicator='possible')


def test_actual_ocr_adapter_keeps_real_provided_word_coordinates():
    ocr = make_ocr(QualityReport(width=500, height=500, blur_score=120, mean_brightness=128))
    report = report_from_ocr(ocr)
    field = report.fields['product_name']
    assert field.value == 'Fertilizer' and field.source_image_id == 'front_p1'
    assert field.bounding_boxes and field.ocr_confidence == 90
    assert field.source_quotation == 'Product Name: Fertilizer'


def test_bad_quality_refuses_report():
    ocr = make_ocr(QualityReport(width=500, height=500, blur_score=1, mean_brightness=128, is_blurry=True))
    with pytest.raises(ValueError, match='Retake'):
        report_from_ocr(ocr)


def test_exports_mark_synthetic_and_include_supplementary_fields():
    report = synthetic_demo(ProductCategory.PESTICIDE)
    pdf_data = export_pdf_bytes(report, is_synthetic=True)
    assert pdf_data.startswith(b'%PDF-')
    doc = pymupdf.open(stream=pdf_data, filetype='pdf')
    text = '\n'.join(page.get_text() for page in doc)
    doc.close()
    assert 'live OCR was bypassed' in text
    assert 'Manufacturer' in text
    assert 'Follow the label and consult an agri officer.' in text
    assert 'Not an official agricultural safety certificate' in text


def test_sample_demo_app_navigation_and_language():
    root = Path(__file__).resolve().parents[1]
    app = AppTest.from_file(str(root / 'app.py')).run(timeout=30)
    assert not app.exception
    # Welcome -> Login -> Guest -> Home
    app.button(key='welcome_continue').click().run(timeout=30)
    app.button(key='login_guest_btn').click().run(timeout=30)
    assert not app.exception
    assert app.session_state['screen'] == 'home'
    # Try synthetic sample report
    app.button(key='home_try_sample').click().run(timeout=30)
    assert not app.exception
    assert app.session_state['screen'] == 'report'
    assert app.session_state['active_scan'].scan_id.startswith('synthetic-')
    assert app.session_state['is_synthetic_demo'] is True
    # Ask screen + active ingredient chip
    app.button(key='rail_ask').click().run(timeout=30)
    assert not app.exception
    app.button(key='ask_chip_active').click().run(timeout=30)
    assert not app.exception
    assert app.session_state['qa_history'][-1]['r'].source_quotation == 'Active Ingredient: Fictional Placeholder'
    # Settings -> Kannada
    app.button(key='rail_settings').click().run(timeout=30)
    assert not app.exception
    app.button(key='settings_lang_kn').click().run(timeout=30)
    assert not app.exception
    assert app.session_state['language'] == 'kn'


def test_session_history_save_search_open_and_confirm_delete():
    root = Path(__file__).resolve().parents[1]
    app = AppTest.from_file(str(root / 'app.py')).run(timeout=30)
    app.button(key='welcome_continue').click().run(timeout=30)
    app.button(key='login_guest_btn').click().run(timeout=30)
    app.button(key='home_try_sample').click().run(timeout=30)
    scan_id = app.session_state['active_scan'].scan_id
    # Completed scan is auto-saved into guest temporary SQLite DB.
    app.button(key='rail_history').click().run(timeout=30)
    app.text_input(key='history_query').set_value('Educational Sample').run(timeout=30)
    assert app.button(key=f'h_open_{scan_id}')
    app.button(key=f'h_open_{scan_id}').click().run(timeout=30)
    assert app.session_state['active_scan'].scan_id == scan_id
    app.button(key='rail_history').click().run(timeout=30)
    app.button(key=f'h_del_{scan_id}').click().run(timeout=30)
    assert not app.exception
    app.button(key='dlg_del_scan_confirm').click().run(timeout=30)
    assert not app.exception
    from agrilabel.database import search_scan_history
    db_path = Path(app.session_state['history_tmpdir'].name) / 'history.sqlite3'
    assert not search_scan_history(query='Educational Sample', db_path=db_path)


def test_empty_ocr_and_demo_audio_disclose_bypass():
    from agrilabel.tts.speech import build_full_report_speech_text
    ocr = OCRScanResult(scan_id='empty', product_category=ProductCategory.PESTICIDE, selected_languages=['eng'],
        engine_version=None, sources=[], duration_seconds=0, status='OCR_COMPLETE', agricultural_indicator='possible')
    with pytest.raises(ValueError, match='No complete OCR'):
        report_from_ocr(ocr)
    speech = build_full_report_speech_text(synthetic_demo(ProductCategory.PESTICIDE))
    assert 'Synthetic demonstration' in speech and 'Live OCR was bypassed' in speech
    assert 'Fictional Placeholder. Matches scanned text' not in speech
