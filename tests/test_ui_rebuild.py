"""Tests for the AgriLabel AI UI rebuild, local profiles, clips, and offline A4 PDF."""

from __future__ import annotations

import json
import re
from pathlib import Path

import numpy as np
import pymupdf
import pytest
from PIL import Image, ImageDraw
from streamlit.testing.v1 import AppTest

from agrilabel.database import insert_scan_summary, list_scan_history
from agrilabel.evidence.clips import build_evidence_clips
from agrilabel.export import (
    export_pdf_bytes_with_count,
    pdf_filename_for_scan,
)
from agrilabel.presentation import SAMPLE_TEXT, TextPage, build_report
from agrilabel.profiles import (
    PIN_LOCKOUT_MAX_ATTEMPTS,
    authenticate_profile,
    change_profile_pin,
    create_profile,
    delete_profile,
    hash_pin,
    is_valid_pin,
    list_profiles,
    profile_db_path,
    verify_pin_hash,
)
from agrilabel.schemas import (
    BoundingBox,
    CandidateValue,
    ExtractedField,
    FieldStatus,
    LabelScanResult,
    ProductCategory,
    SourceImageInfo,
)
from agrilabel.ui.components import STATUS_BADGE_COLORS, render_status_chip_html
from agrilabel.ui.session import (
    end_session,
    history_path,
    init_session_defaults,
    start_guest_session,
)
from agrilabel.ui.styles import build_theme_css
from config.settings import MANDATORY_SAFETY_BANNER, MIXING_DISCLAIMER, VERBATIM_DOSE_WARNING

ROOT = Path(__file__).resolve().parents[1]


def test_pin_hashing_salted_pbkdf2_and_validation() -> None:
    assert is_valid_pin("0482")
    assert not is_valid_pin("123")
    assert not is_valid_pin("12345")
    assert not is_valid_pin("12ab")

    salt1, hash1 = hash_pin("4829")
    salt2, hash2 = hash_pin("4829")
    assert salt1 != salt2
    assert hash1 != hash2
    assert "4829" not in hash1 and "4829" not in salt1
    assert verify_pin_hash("4829", salt1, hash1)
    assert not verify_pin_hash("4828", salt1, hash1)


def test_profile_lockout_persists_across_reads_and_recovers(tmp_path: Path) -> None:
    pdir = tmp_path / "profiles"
    prof = create_profile("Ramesh", "2468", base_dir=pdir)

    raw_index = json.loads((pdir / "profiles.json").read_text(encoding="utf-8"))
    assert "2468" not in json.dumps(raw_index)

    t0 = 10_000.0
    for idx in range(PIN_LOCKOUT_MAX_ATTEMPTS - 1):
        res = authenticate_profile(prof.profile_id, "0000", base_dir=pdir, now=t0 + idx)
        assert not res.ok and res.status == "wrong_pin"
        assert res.attempts_left == PIN_LOCKOUT_MAX_ATTEMPTS - (idx + 1)

    locked = authenticate_profile(prof.profile_id, "0000", base_dir=pdir, now=t0 + 4)
    assert not locked.ok and locked.status == "locked"
    assert locked.remaining_seconds == 60

    # Even the correct PIN must fail while locked out (persisted on disk).
    still_locked = authenticate_profile(prof.profile_id, "2468", base_dir=pdir, now=t0 + 30)
    assert not still_locked.ok and still_locked.status == "locked"
    assert still_locked.remaining_seconds == 34

    # After 60 seconds, authentication succeeds and resets failure counter.
    ok = authenticate_profile(prof.profile_id, "2468", base_dir=pdir, now=t0 + 65)
    assert ok.ok and ok.status == "ok" and ok.attempts_left == PIN_LOCKOUT_MAX_ATTEMPTS


def test_profile_separation_pin_change_delete_and_path_traversal(tmp_path: Path) -> None:
    pdir = tmp_path / "profiles"
    a = create_profile("Profile A", "1111", language="en", base_dir=pdir)
    b = create_profile("Profile B", "2222", language="hi", base_dir=pdir)
    demo = build_report([TextPage("demo", 1, SAMPLE_TEXT, ())], ProductCategory.PESTICIDE, synthetic=True)

    insert_scan_summary(demo, db_path=profile_db_path(a.profile_id, pdir))
    assert len(list_scan_history(db_path=profile_db_path(a.profile_id, pdir))) == 1
    assert len(list_scan_history(db_path=profile_db_path(b.profile_id, pdir))) == 0

    assert change_profile_pin(b.profile_id, "2222", "9090", base_dir=pdir, now=500.0).ok
    assert not authenticate_profile(b.profile_id, "2222", base_dir=pdir, now=500.0).ok
    assert authenticate_profile(b.profile_id, "9090", base_dir=pdir, now=500.0).ok

    assert delete_profile(a.profile_id, base_dir=pdir)
    assert not profile_db_path(a.profile_id, pdir).exists()
    assert len(list_profiles(pdir)) == 1

    with pytest.raises(ValueError):
        profile_db_path("../escape", pdir)


def test_guest_session_wipe_removes_temp_db_and_memory_buffers() -> None:
    ss: dict = {}
    init_session_defaults(ss)
    start_guest_session(ss)
    db_file = Path(history_path(ss))
    demo = build_report([TextPage("demo", 1, SAMPLE_TEXT, ())], ProductCategory.PESTICIDE, synthetic=True)
    insert_scan_summary(demo, db_path=db_file)
    assert db_file.is_file()

    ss["front_photo_bytes"] = b"in-memory-photo-bytes"
    ss["evidence_clips"] = {"ppe": {"clip_png": b"png"}}
    ss["pdf_bytes"] = b"%PDF-mock"
    summary = end_session(ss)

    assert summary["was_guest"] is True
    assert summary["guest_wiped"] is True
    assert not db_file.exists()
    assert not db_file.parent.exists()
    assert ss["front_photo_bytes"] is None
    assert ss["evidence_clips"] == {}
    assert ss["pdf_bytes"] is None
    assert ss["screen"] == "closed"


def test_evidence_clips_real_box_vs_synthetic_demo() -> None:
    pil = Image.new("RGB", (600, 260), (244, 244, 240))
    draw = ImageDraw.Draw(pil)
    draw.text((30, 50), "Wear gloves and mask", fill=(16, 34, 26))
    bgr = np.array(pil)[:, :, ::-1].copy()

    real_scan = LabelScanResult(
        scan_id="scan-clip01",
        product_category=ProductCategory.PESTICIDE,
        fields={
            "protective_equipment": ExtractedField(
                field_name="protective_equipment",
                value="Wear gloves and mask",
                status=FieldStatus.READ_OK,
                source_quotation="Wear gloves and mask",
                source_image_id="front-1",
                source_page=1,
                bounding_boxes=[BoundingBox(x=25, y=45, width=220, height=30, image_id="front-1", page=1)],
            )
        },
    )
    clips = build_evidence_clips(real_scan, {"front-1": bgr}, is_synthetic=False)
    assert "protective_equipment" in clips
    assert bytes(clips["protective_equipment"]["clip_png"]).startswith(b"\x89PNG")
    assert bytes(clips["protective_equipment"]["preview_png"]).startswith(b"\x89PNG")

    synth_scan = real_scan.model_copy(update={"scan_id": "synthetic-clip01"})
    assert build_evidence_clips(synth_scan, {"front-1": bgr}, is_synthetic=True) == {}


def test_pdf_content_notices_conflicts_hindi_and_html_escaping() -> None:
    scan = LabelScanResult(
        scan_id="scan-pdfcheck",
        product_category=ProductCategory.PESTICIDE,
        language="hi",
        source_images=[
            SourceImageInfo(image_id="front-1", filename="f.png", side="front", page=1, width=800, height=400),
            SourceImageInfo(image_id="back-1", filename="b.png", side="back", page=1, width=800, height=400),
        ],
        fields={
            "product_name": ExtractedField(
                field_name="product_name",
                value="Test Guard <script>alert(1)</script>",
                status=FieldStatus.READ_OK,
                source_quotation="Test Guard <script>alert(1)</script>",
                source_image_id="front-1",
                source_page=1,
            ),
            "dose_instruction": ExtractedField(
                field_name="dose_instruction",
                value="2 ml per litre (verbatim) - परीक्षण खुराक",
                status=FieldStatus.READ_OK,
                source_quotation="2 ml per litre (verbatim) - परीक्षण खुराक",
                source_image_id="front-1",
                source_page=1,
            ),
            "waiting_period": ExtractedField(
                field_name="waiting_period",
                status=FieldStatus.CONFLICT,
                candidate_values=[
                    CandidateValue(value="14 days", source_quotation="PHI: 14 days", source_image_id="front-1", source_page=1),
                    CandidateValue(value="21 days", source_quotation="PHI: 21 days", source_image_id="back-1", source_page=1),
                ],
            ),
            "do_not_mix": ExtractedField(
                field_name="do_not_mix",
                value="Do not mix with alkaline solutions.",
                status=FieldStatus.READ_OK,
                source_quotation="Do not mix with alkaline solutions.",
                source_image_id="back-1",
                source_page=1,
            ),
            "precautions": ExtractedField(
                field_name="precautions",
                value="<img src=x onerror=alert(2)> " + "Keep away from children and food. " * 70,
                status=FieldStatus.AMBIGUOUS,
                source_quotation="Keep away from children and food.",
                source_image_id="back-1",
                source_page=1,
            ),
        },
    )

    fname = pdf_filename_for_scan(scan)
    assert fname.startswith("AgriLabel_Test_Guard_") and fname.endswith(".pdf")

    pdf_bytes, pages = export_pdf_bytes_with_count(scan, is_synthetic=False)
    assert pdf_bytes.startswith(b"%PDF-") and pages >= 2

    doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    full_text = re.sub(r"\s+", " ", "\n".join(p.get_text() for p in doc))
    for page in doc:
        p_txt = re.sub(r"\s+", " ", page.get_text())
        assert MANDATORY_SAFETY_BANNER in p_txt
        assert "Not an official agricultural safety certificate" in p_txt
    doc.close()

    assert VERBATIM_DOSE_WARNING in full_text
    assert MIXING_DISCLAIMER in full_text
    assert "14 days" in full_text and "21 days" in full_text
    assert "does not choose" in full_text.lower()
    assert "PENDING_NATIVE_REVIEW" in full_text
    assert "<script>alert(1)</script>" in full_text
    assert "<img src=x onerror=alert(2)>" in full_text

    # Synthetic demo notice check
    demo = build_report([TextPage("demo", 1, SAMPLE_TEXT, ())], ProductCategory.PESTICIDE, synthetic=True)
    demo_pdf, _ = export_pdf_bytes_with_count(demo, is_synthetic=True)
    d2 = pymupdf.open(stream=demo_pdf, filetype="pdf")
    d2_txt = re.sub(r"\s+", " ", "\n".join(p.get_text() for p in d2))
    d2.close()
    assert "Synthetic demonstration" in d2_txt
    assert "live OCR was bypassed" in d2_txt


def test_offline_styles_no_green_status_and_no_unsafe_html_flag() -> None:
    css = build_theme_css(in_shell=True, text_scale=1.15, has_mobile_dock=True)
    assert "data:font/woff2;base64," in css
    assert "http://" not in css and "https://" not in css
    for status_key, color in STATUS_BADGE_COLORS.items():
        assert color.lower() not in ("#14532d", "#16a34a", "#166534", "#15803d", "green"), status_key
    chip = render_status_chip_html("READ_OK", "en")
    assert "Read from label" in chip
    assert "#14532D" not in chip and "#16A34A" not in chip

    ui_files = [ROOT / "app.py", *(ROOT / "agrilabel" / "ui").glob("*.py")]
    for path in ui_files:
        text = path.read_text(encoding="utf-8")
        assert "unsafe_allow_html" not in text, f"Found unsafe_allow_html in {path}"
        assert "Download OCR JSON" not in text, f"Found OCR JSON download in {path}"

    # Verify non-PDF report exporters were removed from agrilabel.export
    import agrilabel.export as exp
    for removed in ("export_json_bytes", "export_csv_bytes", "export_text_summary_bytes", "export_printable_html_bytes"):
        assert not hasattr(exp, removed), f"{removed} should be removed"


def test_apptest_profile_flow_diagnostics_and_end_session(tmp_path: Path) -> None:
    pdir = tmp_path / "profiles"
    app = AppTest.from_file(str(ROOT / "app.py")).run(timeout=30)
    app.session_state["profiles_base_dir"] = str(pdir)
    app.run(timeout=20)
    assert not app.exception

    # Welcome -> Login -> Create profile
    app.button(key="welcome_continue").click().run(timeout=20)
    app.button(key="login_create_empty").click().run(timeout=20)
    app.text_input(key="cp_name").set_value("Kisan <script>").run(timeout=20)
    app.text_input(key="cp_pin1").set_value("4321").run(timeout=20)
    app.text_input(key="cp_pin2").set_value("4321").run(timeout=20)
    app.button(key="cp_submit").click().run(timeout=20)
    assert not app.exception
    assert app.session_state["screen"] == "home"
    # Verify XSS name is HTML-escaped in rendered st.html blocks
    html_joined = "\n".join(getattr(h, "body", "") for h in app.get("html"))
    assert "Kisan &lt;script&gt;" in html_joined
    assert "Kisan <script>" not in html_joined

    # Settings > For developers contains OCR diagnostics
    app.button(key="rail_settings").click().run(timeout=20)
    assert not app.exception
    html_set = "\n".join(getattr(h, "body", "") for h in app.get("html"))
    assert "Offline Tesseract OCR Diagnostics" in html_set

    # End session confirmation -> Closed screen
    app.button(key="rail_end_session").click().run(timeout=20)
    app.button(key="dlg_end_confirm").click().run(timeout=20)
    assert not app.exception
    assert app.session_state["screen"] == "closed"
    assert app.session_state["auth_mode"] is None
