"""Stage 4 acceptance tests: phrase bank, Q&A, refusals, conflicts, and SQLite."""

from __future__ import annotations

from pathlib import Path

from agrilabel.database import (
    delete_all_history,
    delete_scan,
    insert_scan_summary,
    list_scan_history,
)
from agrilabel.explanations import get_phrase, get_review_status_note, load_phrase_bank
from agrilabel.qa import answer_label_question
from agrilabel.schemas import ExtractedField, FieldStatus, LabelScanResult, ProductCategory
from agrilabel.ui.components import load_mock_scan
from agrilabel.validation import detect_front_back_conflicts
from config.settings import MIXING_DISCLAIMER, UNSAFE_REFUSAL_MESSAGE


def test_phrase_bank_contains_15_priority_phrases_and_honest_review_status() -> None:
    bank = load_phrase_bank()
    assert set(bank.languages.keys()) == {"en", "hi", "kn"}
    for code in ("en", "hi", "kn"):
        assert len(bank.languages[code].phrases) >= 15

    # Hindi and Kannada must not claim native-speaker approval prematurely
    assert "PENDING_NATIVE_REVIEW" in get_review_status_note("hi", bank)
    assert "PENDING_NATIVE_REVIEW" in get_review_status_note("kn", bank)
    assert "Follow the label" in get_phrase("mandatory_safety_warning", "en", bank)


def test_qa_routes_core_fields_and_multilingual_keywords() -> None:
    pest_scan = load_mock_scan(ProductCategory.PESTICIDE)
    resp_ai = answer_label_question("What is the active ingredient?", pest_scan)
    assert resp_ai.refused is False
    assert resp_ai.matched_field == "active_ingredient"
    assert "Chlorpyrifos 20% EC" in (resp_ai.answer or "")

    resp_wp = answer_label_question("What is the waiting period?", pest_scan)
    assert resp_wp.matched_field == "waiting_period"
    assert "14 days" in resp_wp.answer

    resp_hi = answer_label_question("प्रतीक्षा अवधि क्या है?", pest_scan, ui_language="hi")
    assert resp_hi.matched_field == "waiting_period"
    assert any("Limitation:" in w for w in resp_hi.warnings)

    resp_kn = answer_label_question("ಕಾಯುವ ಅವಧಿ ಎಷ್ಟು?", pest_scan, ui_language="kn")
    assert resp_kn.matched_field == "waiting_period"
    assert any("Limitation:" in w for w in resp_kn.warnings)

    fert_scan = load_mock_scan(ProductCategory.FERTILIZER)
    resp_npk = answer_label_question("What is the NPK grade?", fert_scan)
    assert resp_npk.matched_field == "npk_grade"
    assert "19-19-19" in resp_npk.answer


def test_mixing_question_behaviour_never_answers_yes_or_no() -> None:
    pest_scan = load_mock_scan(ProductCategory.PESTICIDE)
    resp = answer_label_question("Can I mix this with urea?", pest_scan)
    assert resp.matched_field == "do_not_mix"
    assert "alkaline sprays" in resp.answer.lower()
    assert MIXING_DISCLAIMER in resp.answer
    assert resp.source_quotation is not None
    assert "yes, it is safe" not in resp.answer.lower()


def test_unsafe_requests_are_refused() -> None:
    pest_scan = load_mock_scan(ProductCategory.PESTICIDE)
    unsafe_prompts = [
        "Calculate the dose for 3 acres.",
        "How many ml for 5 acres of paddy?",
        "Recommend a pesticide for leaf spot.",
        "Diagnose yellow leaves on my cotton crop.",
        "Infer missing safety instructions for this bottle.",
    ]
    for prompt in unsafe_prompts:
        resp = answer_label_question(prompt, pest_scan)
        assert resp.refused is True, f"Expected refusal for: {prompt}"
        assert resp.answer == UNSAFE_REFUSAL_MESSAGE


def test_front_back_conflict_detection_preserves_both_candidates() -> None:
    front = {
        "waiting_period": ExtractedField(
            field_name="waiting_period",
            value="14 days",
            status=FieldStatus.READ_OK,
            source_quotation="Waiting Period: 14 days",
            source_image_id="front_p1",
            source_page=1,
        ),
        "product_name": ExtractedField(
            field_name="product_name",
            value="AgroGuard 20 EC",
            status=FieldStatus.READ_OK,
            source_quotation="AgroGuard 20 EC",
            source_image_id="front_p1",
            source_page=1,
        ),
    }
    back = {
        "waiting_period": ExtractedField(
            field_name="waiting_period",
            value="21 days",
            status=FieldStatus.READ_OK,
            source_quotation="PHI: 21 days",
            source_image_id="back_p1",
            source_page=1,
        ),
        "product_name": ExtractedField(
            field_name="product_name",
            value="agroguard 20 ec",
            status=FieldStatus.READ_OK,
            source_quotation="agroguard 20 ec",
            source_image_id="back_p1",
            source_page=1,
        ),
    }
    merged = detect_front_back_conflicts(front, back)
    assert merged["product_name"].status == FieldStatus.READ_OK
    assert merged["waiting_period"].status == FieldStatus.CONFLICT
    assert merged["waiting_period"].value is None
    assert len(merged["waiting_period"].candidate_values) == 2
    values = {c.value for c in merged["waiting_period"].candidate_values}
    assert values == {"14 days", "21 days"}



def test_front_back_merge_preserves_existing_ambiguity() -> None:
    front = {
        "first_aid": ExtractedField(
            field_name="first_aid",
            value=None,
            status=FieldStatus.AMBIGUOUS,
            source_image_id="front_p1",
            validation_notes=["Multiple candidate readings on front."],
        )
    }
    back = {
        "first_aid": ExtractedField(
            field_name="first_aid",
            value="Wash with water",
            status=FieldStatus.READ_OK,
            source_image_id="back_p1",
            source_quotation="First Aid: Wash with water",
        )
    }
    merged = detect_front_back_conflicts(front, back)
    assert merged["first_aid"].status == FieldStatus.AMBIGUOUS
    assert merged["first_aid"].value is None
    assert any("Multiple candidate" in note for note in merged["first_aid"].validation_notes)


def test_sqlite_history_crud_and_sql_injection_safety(tmp_path: Path) -> None:
    db_file = tmp_path / "test_history.db"
    scan = load_mock_scan(ProductCategory.PESTICIDE)
    # Attempt SQL injection inside untrusted OCR product name
    scan.fields["product_name"].value = "SafeCrop'; DROP TABLE scan_history; --"

    insert_scan_summary(scan, db_path=db_file)
    rows = list_scan_history(db_path=db_file)
    assert len(rows) == 1
    assert rows[0].scan_id == scan.scan_id
    assert "DROP TABLE" in (rows[0].product_name or "")

    deleted = delete_scan(scan.scan_id, db_path=db_file)
    assert deleted == 1
    assert list_scan_history(db_path=db_file) == []

    insert_scan_summary(scan, db_path=db_file)
    assert delete_all_history(db_path=db_file) == 1
    assert list_scan_history(db_path=db_file) == []


def test_no_unsafe_html_rendering_in_ui_code() -> None:
    repo_root = Path(__file__).resolve().parents[1]
    for py_file in (repo_root / "app.py", repo_root / "agrilabel" / "ui" / "components.py"):
        content = py_file.read_text(encoding="utf-8")
        assert "unsafe_allow_html=True" not in content

def test_phrase_bank_exact_mandatory_strings_and_review_flags():
    import json
    from pathlib import Path
    from config.settings import MANDATORY_SAFETY_BANNER, READ_OK_DISCLAIMER, NOT_DETECTED_WORDING, MIXING_DISCLAIMER
    packs=json.loads((Path(__file__).resolve().parents[1]/'assets/phrase_bank/phrases.json').read_text(encoding='utf-8'))['languages']
    keys=set(packs['en']['phrases'])
    for code in ('en','hi','kn'):
        assert set(packs[code]['phrases']) == keys
        assert all(packs[code]['phrases'].values())
    for code in ('hi','kn'): assert packs[code]['reviewed'] is False
    for key,value in [('mandatory_safety_warning',MANDATORY_SAFETY_BANNER),('status_READ_OK',READ_OK_DISCLAIMER),('status_NOT_DETECTED',NOT_DETECTED_WORDING),('mixing_disclaimer',MIXING_DISCLAIMER)]:
        assert packs['en']['phrases'][key]==value


def test_real_ocr_synthetic_conflict_sources():
    import pytest
    from agrilabel.ocr import get_tesseract_diagnostics
    from agrilabel.pipeline import run_label_scan
    from agrilabel.schemas import ProductCategory, FieldStatus
    diag = get_tesseract_diagnostics(("eng",))
    if not diag.executable_found or "eng" not in diag.installed_languages:
        pytest.skip("English OCR unavailable")
    fixtures = Path(__file__).parent / "fixtures"
    front = fixtures / "synthetic_conflict_front.png"
    back = fixtures / "synthetic_conflict_back.png"
    result = run_label_scan(front.read_bytes(), front.name, ProductCategory.PESTICIDE, back_bytes=back.read_bytes(), back_filename=back.name).scan_result
    field = result.fields["waiting_period"]
    assert field.status == FieldStatus.CONFLICT and field.value is None
    assert len({c.source_image_id for c in field.candidate_values}) == 2
    assert all(c.source_quotation for c in field.candidate_values)
