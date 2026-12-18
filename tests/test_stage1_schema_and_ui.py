"""Stage 1 acceptance tests: schema contract, mock JSON, and UI skeleton."""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from agrilabel.schemas import (
    FERTILIZER_CORE_FIELDS,
    PESTICIDE_CORE_FIELDS,
    ExtractedField,
    FieldStatus,
    LabelScanResult,
    ProductCategory,
)
from agrilabel.ui.components import (
    build_scan_cards,
    get_mandatory_banner,
    load_mock_scan,
)
from config.settings import MANDATORY_SAFETY_BANNER, READ_OK_DISCLAIMER


def test_allowed_statuses_exclude_verified() -> None:
    statuses = {s.value for s in FieldStatus}
    assert statuses == {
        "READ_OK",
        "UNREADABLE",
        "AMBIGUOUS",
        "NOT_DETECTED",
        "CONFLICT",
        "NOT_APPLICABLE",
    }
    assert "VERIFIED" not in statuses


def test_core_field_counts_match_restricted_scope() -> None:
    assert len(PESTICIDE_CORE_FIELDS) == 8
    assert len(FERTILIZER_CORE_FIELDS) == 3


def test_mock_pesticide_json_validates_and_renders() -> None:
    scan = load_mock_scan(ProductCategory.PESTICIDE)
    assert scan.product_category == ProductCategory.PESTICIDE
    assert MANDATORY_SAFETY_BANNER in get_mandatory_banner(scan)

    cards = build_scan_cards(scan)
    assert len(cards) == 8
    statuses = {c["field_name"]: c["status"] for c in cards}
    assert statuses["product_name"] == "READ_OK"
    assert statuses["expiry_date"] == "NOT_DETECTED"

    # READ_OK must always include non-verification disclaimer
    read_ok_card = next(c for c in cards if c["field_name"] == "product_name")
    assert read_ok_card["disclaimer"] == READ_OK_DISCLAIMER

    # NOT_DETECTED must use exact wording
    not_det_card = next(c for c in cards if c["field_name"] == "expiry_date")
    assert not_det_card["action"] == "Not detected by scan. Check the printed label."


def test_mock_fertilizer_json_validates_and_renders() -> None:
    scan = load_mock_scan(ProductCategory.FERTILIZER)
    assert scan.product_category == ProductCategory.FERTILIZER
    cards = build_scan_cards(scan)
    assert len(cards) == 3
    assert [c["field_name"] for c in cards] == [
        "product_name",
        "npk_grade",
        "storage_instruction",
    ]


def test_missing_fields_do_not_crash_ui_cards() -> None:
    minimal = LabelScanResult(
        scan_id="empty-scan",
        product_category=ProductCategory.PESTICIDE,
        fields={},
    )
    cards = build_scan_cards(minimal)
    assert len(cards) == 8
    assert all(c["status"] == "NOT_DETECTED" for c in cards)
    assert all(
        c["action"] == "Not detected by scan. Check the printed label."
        for c in cards
    )


def test_safety_banner_cannot_be_removed() -> None:
    with pytest.raises(ValidationError):
        LabelScanResult(
            scan_id="bad-banner",
            product_category=ProductCategory.PESTICIDE,
            safety_banner="No warning",
        )


def test_not_detected_action_forbids_absent_claims() -> None:
    with pytest.raises(ValidationError):
        ExtractedField(
            field_name="expiry_date",
            status=FieldStatus.NOT_DETECTED,
            recommended_action="Not on label.",
        )


def test_frozen_schema_contract_exists() -> None:
    contract_path = (
        Path(__file__).resolve().parents[1]
        / "config"
        / "frozen_schema_contract.json"
    )
    assert contract_path.exists()
    schema_json = json.loads(contract_path.read_text(encoding="utf-8"))
    assert "properties" in schema_json
    assert "fields" in schema_json["properties"]


def test_streamlit_app_launches_and_loads_demo_on_explicit_request() -> None:
    import pytest
    pytest.importorskip("streamlit", reason="Streamlit unavailable; UI verification pending")
    from streamlit.testing.v1 import AppTest

    at = AppTest.from_file(
        str(Path(__file__).resolve().parents[1] / "app.py")
    ).run(timeout=20)
    assert not at.exception
    assert any(MANDATORY_SAFETY_BANNER in w.value for w in at.warning)

    # Real scanning is the default; synthetic data must be explicitly requested.
    at.button(key="nav_Scan Label").click().run(timeout=30)
    at.toggle(key="demo_mode").set_value(True)
    at.run(timeout=20)
    at.button(key="run_scan_button").click()
    at.run(timeout=20)
    assert not at.exception
    assert any("Extracted label information" in item.value for item in at.subheader)



def test_ui_language_category_and_missing_fields():
    import pytest
    pytest.importorskip("streamlit", reason="Streamlit unavailable; UI verification pending")
    from streamlit.testing.v1 import AppTest
    at = AppTest.from_file(str(Path(__file__).resolve().parents[1] / "app.py")).run(timeout=30)
    for lang in ("हिन्दी (Hindi)", "ಕನ್ನಡ (Kannada)", "English"):
        at.selectbox[0].set_value(lang).run(timeout=30)
        assert not at.exception
        assert any(MANDATORY_SAFETY_BANNER in w.value for w in at.warning)
    at.radio[0].set_value("Fertilizer").run(timeout=30)
    at.button(key="nav_Scan Label").click().run(timeout=30)
    at.toggle(key="demo_mode").set_value(True).run(timeout=30)
    at.button(key="run_scan_button").click().run(timeout=30)
    assert not at.exception
    at.session_state["scan_result"].fields.clear()
    at.run(timeout=30)
    assert not at.exception
