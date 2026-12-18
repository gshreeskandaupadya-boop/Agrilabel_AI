"""Reusable view helpers for the Streamlit interface.

Strict architectural boundary:
- Contains UI rendering and presentation helpers ONLY.
- Never performs extraction regexes, SQL queries, or safety rule decisions.
- All OCR and extracted values are treated as untrusted plain text and escaped via html.escape().
- The codebase uses only st.html() with pre-escaped content; no dynamic HTML generation occurs.
"""

from __future__ import annotations

import json
from html import escape
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from agrilabel.database import (
    delete_all_history,
    delete_scan,
    load_scan_by_id,
    search_scan_history,
)
from agrilabel.explanations import get_phrase, get_review_status_note, load_phrase_bank
from agrilabel.export import (
    export_csv_bytes,
    export_json_bytes,
    export_pdf_bytes,
    export_printable_html_bytes,
    export_text_summary_bytes,
)
from agrilabel.extraction import filter_dose_rows_by_crop
from agrilabel.ocr.engine import get_tesseract_diagnostics
from agrilabel.qa import answer_label_question
from agrilabel.schemas import (
    ExtractedField,
    FieldStatus,
    LabelScanResult,
    ProductCategory,
    core_fields_for_category,
    default_action_for_status,
)
from agrilabel.tts import (
    build_full_report_speech_text,
    build_safety_warnings_speech_text,
    build_section_speech_text,
    get_tts_diagnostics,
    synthesize_speech_wav,
)
from agrilabel.ui.styles import BRAND_SHIELD_LEAF_SVG, THEME_CSS
from agrilabel.ui.session import history_path
from config.settings import (
    DEFAULT_DB_PATH,
    EVIDENCE_UNAVAILABLE_MESSAGE,
    MANDATORY_SAFETY_BANNER,
    MIXING_DISCLAIMER,
    READ_OK_DISCLAIMER,
    VERBATIM_DOSE_WARNING,
)

FIELD_DISPLAY_NAMES: Dict[str, str] = {
    "product_name": "Product Name",
    "active_ingredient": "Active Ingredient",
    "dose_instruction": "Dose Instruction (Verbatim)",
    "waiting_period": "Waiting Period (PHI)",
    "protective_equipment": "Protective Equipment (PPE)",
    "first_aid": "First-Aid Information",
    "do_not_mix": "Do-Not-Mix Information",
    "expiry_date": "Expiry Date",
    "npk_grade": "NPK Grade",
    "storage_instruction": "Storage Instruction",
}

FIELD_ICONS: Dict[str, str] = {
    "product_name": "🏷️",
    "active_ingredient": "🧪",
    "dose_instruction": "💧",
    "waiting_period": "⏳",
    "protective_equipment": "🧤",
    "first_aid": "🩺",
    "do_not_mix": "⛔",
    "expiry_date": "📅",
    "npk_grade": "🌱",
    "storage_instruction": "📦",
    "product_type": "🔖",
    "manufacturer": "🏭",
    "crops_printed": "🌾",
    "application_method": "🚿",
    "toxicity_warning": "☠️",
    "precautions": "🛡️",
    "disposal_instruction": "♻️",
}

STATUS_LABELS: Dict[FieldStatus, str] = {
    FieldStatus.READ_OK: "READ_OK — Matches scanned text (not verified)",
    FieldStatus.UNREADABLE: "UNREADABLE — Retake photo",
    FieldStatus.AMBIGUOUS: "AMBIGUOUS — Check physical label",
    FieldStatus.NOT_DETECTED: "NOT_DETECTED — Check printed label",
    FieldStatus.CONFLICT: "CONFLICT — Front/back mismatch",
    FieldStatus.NOT_APPLICABLE: "NOT_APPLICABLE",
}

STATUS_BADGE_COLORS: Dict[str, str] = {
    "READ_OK": "#475569",
    "CONFLICT": "#B91C1C",
    "UNREADABLE": "#B91C1C",
    "AMBIGUOUS": "#B45309",
    "NOT_DETECTED": "#475569",
    "NOT_APPLICABLE": "#475569",
}


def load_mock_scan(category: ProductCategory) -> LabelScanResult:
    """Load the synthetic mock JSON fixture for demo and Stage 1 tests."""
    fixtures_dir = Path(__file__).resolve().parents[2] / "tests" / "fixtures"
    filename = (
        "mock_pesticide_scan.json"
        if category == ProductCategory.PESTICIDE
        else "mock_fertilizer_scan.json"
    )
    data = json.loads((fixtures_dir / filename).read_text(encoding="utf-8"))
    return LabelScanResult.model_validate(data)


def build_field_card_data(
    scan: LabelScanResult, field_name: str
) -> Dict[str, Any]:
    """Build a safe display dictionary for a core field, tolerating missing fields."""
    field: ExtractedField | None = scan.fields.get(field_name)
    lang = scan.language or "en"
    bank = load_phrase_bank()
    localized_title = get_phrase(field_name, language=lang, phrase_bank=bank)
    if localized_title == field_name:
        localized_title = field_name.replace("_", " ").title()
    display_title = (
        localized_title
        if lang == "en"
        else f"{localized_title} ({FIELD_DISPLAY_NAMES.get(field_name, field_name)})"
    )

    if field is None:
        status = FieldStatus.NOT_DETECTED
        action = (
            default_action_for_status(status)
            if lang == "en"
            else f"{get_phrase('status_NOT_DETECTED', lang, bank)} ({default_action_for_status(status)})"
        )
        return {
            "field_name": field_name,
            "icon": FIELD_ICONS.get(field_name, "📄"),
            "title": display_title,
            "status": status.value,
            "status_label": STATUS_LABELS[status],
            "value": None,
            "source_quotation": None,
            "source_ref": "Not available",
            "bounding_boxes": [],
            "ocr_confidence": None,
            "action": action,
            "disclaimer": None,
            "validation_notes": ["Field missing from scan output; treated as NOT_DETECTED."],
            "candidate_values": [],
        }

    source_parts: List[str] = []
    if field.source_image_id:
        source_parts.append(f"Image: {field.source_image_id}")
    if field.source_page is not None:
        source_parts.append(f"Page: {field.source_page}")
    source_ref = " | ".join(source_parts) if source_parts else "Not available"

    base_action = field.recommended_action or default_action_for_status(field.status)
    localized_status_msg = get_phrase(f"status_{field.status.value}", lang, bank)
    action = (
        base_action
        if lang == "en"
        else f"{localized_status_msg} ({base_action})"
    )
    disclaimer = (scan.read_ok_disclaimer if field.status == FieldStatus.READ_OK else None)
    display_status = ("READ_OK — pre-transcribed sample" if scan.scan_id.startswith("synthetic-") and field.status == FieldStatus.READ_OK else STATUS_LABELS.get(field.status, field.status.value))

    return {
        "field_name": field_name,
        "icon": FIELD_ICONS.get(field_name, "📄"),
        "title": display_title,
        "status": field.status.value,
        "status_label": display_status,
        "value": field.value,
        "source_quotation": field.source_quotation,
        "source_ref": source_ref,
        "bounding_boxes": [box.model_dump() for box in field.bounding_boxes],
        "ocr_confidence": field.ocr_confidence,
        "action": action,
        "disclaimer": disclaimer,
        "validation_notes": list(field.validation_notes),
        "candidate_values": [c.model_dump() for c in field.candidate_values],
    }


def build_scan_cards(scan: LabelScanResult) -> List[Dict[str, Any]]:
    """Build ordered card payloads strictly for the selected category's core fields."""
    return [
        build_field_card_data(scan, field_name)
        for field_name in core_fields_for_category(scan.product_category)
    ]


def get_mandatory_banner(scan: LabelScanResult | None = None) -> str:
    """Return the mandatory safety banner string."""
    if scan and MANDATORY_SAFETY_BANNER in scan.safety_banner:
        if scan.language in ("hi", "kn"):
            localized = get_phrase("mandatory_safety_warning", language=scan.language)
            return f"{MANDATORY_SAFETY_BANNER} | {localized}"
        return scan.safety_banner
    return MANDATORY_SAFETY_BANNER


def get_language_review_notice(language: str) -> str:
    """Expose phrase-bank review status so unreviewed templates are never misrepresented."""
    return get_review_status_note(language=language)


def make_thumbnail(image):
    import cv2

    h, w = image.shape[:2]
    scale = min(1.0, 900.0 / max(h, w))
    small = cv2.resize(
        image,
        (max(1, int(w * scale)), max(1, int(h * scale))),
        interpolation=cv2.INTER_AREA,
    )
    return (small, w, h)


def _inject_theme() -> None:
    import streamlit as st

    st.html(THEME_CSS)


def render_safety_banner(text: str = MANDATORY_SAFETY_BANNER) -> None:
    import streamlit as st

    st.warning(f"⚠️ SAFETY FIRST — {text}")


def render_global_header(
    language_code: str,
    diagnostic: Any,
    tts_diag: Any,
) -> None:
    import streamlit as st

    lang_labels = {"en": "English", "hi": "हिन्दी (Hindi)", "kn": "ಕನ್ನಡ (Kannada)"}
    tagline = get_phrase("tagline", language_code)
    ocr_badge = (
        f"OCR Ready ({len(diagnostic.installed_languages)} packs)"
        if diagnostic.executable_found and any(lang in diagnostic.installed_languages for lang in ("eng", "hin"))
        else "OCR unavailable: install an enabled language pack"
    )
    ocr_class = "agri-pill" if diagnostic.executable_found and any(lang in diagnostic.installed_languages for lang in ("eng", "hin")) else "agri-pill agri-pill-warn"
    tts_badge = (
        f"Offline Audio ({'/'.join(l.upper() for l in tts_diag.available_languages)})"
        if tts_diag.engine_available
        else "Offline Audio Unavailable"
    )
    tts_class = "agri-pill" if tts_diag.engine_available else "agri-pill agri-pill-warn"

    st.html(
        f"""
        <header class="agri-topbar" role="banner">
          <div class="agri-brand">
            {BRAND_SHIELD_LEAF_SVG}
            <div>
              <div class="agri-brand-name">AgriLabel AI</div>
              <div class="agri-brand-tag">{escape(tagline)}</div>
            </div>
          </div>
          <div class="agri-status-pills">
            <span class="agri-pill">🌐 {escape(lang_labels.get(language_code, 'English'))}</span>
            <span class="{ocr_class}">📷 {escape(ocr_badge)}</span>
            <span class="{tts_class}">🔊 {escape(tts_badge)}</span>
            <span class="agri-pill">₹0 Local Offline</span>
          </div>
        </header>
        """
    )


def _preview_data(data: bytes, filename: str, rotation_deg: int = 0):
    from agrilabel.image_processing import assess_image_quality
    from agrilabel.image_processing.loader import iter_input_bytes

    pages = iter_input_bytes(data, filename, manual_rotation_deg=rotation_deg)
    try:
        page = next(pages)
    finally:
        pages.close()
    report = assess_image_quality(page.image_bgr, orientation_angle=page.orientation_angle)
    return (
        make_thumbnail(page.image_bgr)[0],
        f"{page.width} × {page.height} px · first page",
        report,
    )


def render_upload_preview(data: bytes, filename: str, rotation_deg: int = 0, language_code: str = "en") -> None:
    import streamlit as st

    try:
        image, dimensions, report = _preview_data(data, filename, rotation_deg)
        st.image(image, channels="BGR", width=260)
        st.caption(f"{escape(filename)} · {len(data) / 1024:.1f} KB · {dimensions}")
        for attr, key in (("is_blurry", "quality_blur"), ("is_too_dark", "quality_dark"),
                          ("is_too_bright", "quality_bright"), ("is_low_contrast", "quality_contrast"),
                          ("possible_glare", "quality_glare"), ("possible_crop", "quality_crop"),
                          ("is_low_resolution", "quality_resolution")):
            if getattr(report, attr):
                st.warning(get_phrase(key, language_code))
    except Exception as exc:
        st.error(f"Cannot preview '{filename}': {exc}")


def render_photography_guide(language_code: str) -> None:
    import streamlit as st

    with st.container(border=True):
        st.markdown(f"**📸 {get_phrase('photo_guide_title', language_code)}**")
        st.markdown(
            "\n".join(
                f"- {get_phrase(f'photo_guide_{i}', language_code)}"
                for i in range(1, 6)
            )
        )


def render_evidence(
    image_id: Optional[str],
    boxes: List[Dict[str, Any]],
    images: Dict[str, Any],
    large_view: bool = False,
) -> None:
    import cv2
    import streamlit as st

    if not image_id or image_id not in images:
        st.caption("Source image preview unavailable (synthetic demo or reopened summary).")
        return

    matched = [b for b in boxes if b.get("image_id") == image_id and b.get("width", 0) > 0]
    if not matched:
        st.info(EVIDENCE_UNAVAILABLE_MESSAGE)
        return

    thumb, w, h = images[image_id]
    view = thumb.copy()
    sy, sx = view.shape[0] / max(1, h), view.shape[1] / max(1, w)
    for box in matched:
        x, y, bw, bh = (box[k] for k in ("x", "y", "width", "height"))
        cv2.rectangle(
            view,
            (int(x * sx), int(y * sy)),
            (int((x + bw) * sx), int((y + bh) * sy)),
            (20, 120, 45),
            3,
        )
    if large_view:
        st.image(view, channels="BGR", use_container_width=True)
    else:
        st.image(view, channels="BGR", width=340)


def render_conflict_comparison_card(
    card: Dict[str, Any],
    images: Dict[str, Any],
    language_code: str,
) -> None:
    """Dedicated side-by-side (desktop) / stacked (mobile) front/back conflict viewer."""
    import streamlit as st

    st.html(
        f"""
        <div class="conflict-card-box">
          <div class="field-title">
            <span>⚠️ {escape(card['icon'])} {escape(card['title'])}</span>
            <span class="status-pill" style="background:{STATUS_BADGE_COLORS['CONFLICT']}">{escape(card['status_label'])}</span>
          </div>
          <p style="margin:8px 0 0;font-weight:700;color:#991B1B;">
            Unresolved conflict detected. AgriLabel AI never picks a winner automatically.
          </p>
        </div>
        """
    )
    candidates = card.get("candidate_values") or []
    if candidates:
        cols = st.columns(2)
        for idx, cand in enumerate(candidates):
            with cols[idx % 2]:
                with st.container(border=True):
                    st.markdown(f"**Candidate {chr(65 + idx)}**")
                    st.html(f'<div class="field-value">{escape(str(cand.get("value") or ""))}</div>')
                    if cand.get("source_quotation"):
                        st.html(f'<div class="ocr-quote">{escape(cand["source_quotation"])}</div>')
                    src_id = cand.get("source_image_id") or "Unknown source"
                    src_page = cand.get("source_page")
                    st.caption(f"Source: {src_id}" + (f" · Page {src_page}" if src_page else ""))
                    render_evidence(src_id, cand.get("bounding_boxes", []), images)
    st.error(card["action"])


def render_verbatim_dose_card(
    card: Dict[str, Any],
    images: Dict[str, Any],
    language_code: str,
    selected_crop: str = "",
) -> None:
    """Full-width highlighted verbatim dose card with non-scaling warning and optional crop filter."""
    import streamlit as st

    if card["status"] == FieldStatus.CONFLICT.value:
        render_conflict_comparison_card(card, images, language_code)
        return

    status = card["status"]
    badge_color = STATUS_BADGE_COLORS.get(status, "#475569")
    dose_warning = get_phrase("dose_warning", language_code)

    with st.container(border=True):
        st.html(
            f"""
            <div class="dose-highlight-box">
              <div class="field-title">
                <span>{escape(card['icon'])} {escape(card['title'])}</span>
                <span class="status-pill" style="background:{badge_color}">{escape(card['status_label'])}</span>
              </div>
              <div style="margin-top:8px;font-weight:800;color:#92400E;">
                ⚠️ {escape(VERBATIM_DOSE_WARNING)} {escape(dose_warning) if language_code != 'en' else ''}
              </div>
            </div>
            """
        )

        if selected_crop.strip() and card.get("value"):
            matched_rows = filter_dose_rows_by_crop(card["value"], selected_crop)
            if matched_rows:
                st.success(
                    f"Rows explicitly mentioning '{selected_crop.strip()}' on the printed label:"
                )
                for row in matched_rows:
                    st.html(f'<div class="ocr-quote">{escape(row)}</div>')
            else:
                st.info(
                    f"No dose line explicitly mentioning '{selected_crop.strip()}' was matched. "
                    "Read the complete printed dose below."
                )

        st.html(
            f'<div class="field-value">{escape(str(card.get("value") or "No dose text detected"))}</div>'
        )
        if card.get("source_quotation"):
            st.html(f'<div class="ocr-quote">{escape(card["source_quotation"])}</div>')
        if card.get("disclaimer"):
            st.caption(card["disclaimer"])
        st.markdown(f"**Guidance:** {card['action']}")
        st.caption(f"Source: {card['source_ref']}")

        with st.expander("Inspect source evidence"):
            large = st.checkbox("Larger view", key=f"large_dose_{card['field_name']}")
            if not card["bounding_boxes"] and card.get("source_quotation"):
                st.info(EVIDENCE_UNAVAILABLE_MESSAGE)
            for image_id in dict.fromkeys(b["image_id"] for b in card["bounding_boxes"]):
                render_evidence(image_id, card["bounding_boxes"], images, large_view=large)
            for note in card.get("validation_notes", []):
                st.caption(note)


def render_field_card(card: Dict[str, Any], images: Optional[Dict[str, Any]] = None) -> None:
    import streamlit as st

    images = images or {}
    status = card["status"]
    if status == FieldStatus.CONFLICT.value:
        render_conflict_comparison_card(card, images, "en")
        return

    badge_color = STATUS_BADGE_COLORS.get(status, "#475569")
    with st.container(border=True):
        st.html(
            f'<div class="field-title">'
            f'<span>{escape(card.get("icon", "📄"))} {escape(card["title"])}</span>'
            f'<span class="status-pill" style="background:{badge_color}">{escape(card["status_label"])}</span>'
            f'</div>'
        )
        st.html(f'<div class="field-value">{escape(str(card.get("value") or "No text detected"))}</div>')
        if card.get("source_quotation"):
            st.html(f'<div class="ocr-quote">{escape(card["source_quotation"])}</div>')
        if card["field_name"] == "dose_instruction":
            st.warning(VERBATIM_DOSE_WARNING)
        if card["field_name"] == "do_not_mix":
            st.warning(MIXING_DISCLAIMER)
        if card.get("disclaimer"):
            st.caption(card["disclaimer"])
        st.markdown(f"**Status note:** {card['action']}")
        st.caption(f"Source: {card['source_ref']}")

        candidates = card.get("candidate_values") or []
        if candidates:
            st.warning("Multiple candidate readings found — no automatic winner chosen.")
            for start in range(0, len(candidates), 2):
                for col, candidate in zip(st.columns(2), candidates[start : start + 2]):
                    with col:
                        st.text(str(candidate.get("value", "")))
                        st.code(candidate.get("source_quotation") or "No quotation", language=None)
                        st.caption(str(candidate.get("source_image_id") or "Unknown source"))
                        render_evidence(
                            candidate.get("source_image_id"),
                            candidate.get("bounding_boxes", []),
                            images,
                        )

        with st.expander("Evidence details"):
            st.caption(f"Reference: {card['source_ref']}")
            if card.get("ocr_confidence") is not None:
                st.caption(
                    f"Token OCR confidence: {card['ocr_confidence']:.1f}% "
                    "(OCR confidence is not extraction accuracy or safety verification)"
                )
            large = st.checkbox("Larger view", key=f"large_ev_{card['field_name']}")
            if card["bounding_boxes"]:
                for image_id in dict.fromkeys(b["image_id"] for b in card["bounding_boxes"]):
                    render_evidence(image_id, card["bounding_boxes"], images, large_view=large)
            elif card.get("source_quotation"):
                st.info(EVIDENCE_UNAVAILABLE_MESSAGE)
            else:
                st.caption(EVIDENCE_UNAVAILABLE_MESSAGE)
            for note in card.get("validation_notes", []):
                st.caption(note)


def render_tts_controls(
    scan: LabelScanResult,
    language_code: str,
    cards: List[Dict[str, Any]],
) -> None:
    import streamlit as st

    tts_diag = get_tts_diagnostics()
    with st.container(border=True):
        st.markdown(f"### 🔊 {get_phrase('tts_heading', language_code)}")
        lang_voices = tts_diag.voices_by_language.get(language_code, [])
        if language_code != "en":
            st.info("Report narration is currently English-only. Localized interface phrases are not a translation of scanned label text.")
            lang_voices = []
        if lang_voices:
            st.caption(
                f"Offline audio ready for {language_code.upper()}: {', '.join(lang_voices)} "
                f"({tts_diag.engine_name})."
            )
        elif language_code == "en":
            st.warning(
                f"No offline '{language_code.upper()}' voice installed on this device. "
                "AgriLabel AI never substitutes English audio when Hindi or Kannada is requested. "
                f"{tts_diag.setup_guidance}"
            )

        speed = st.select_slider(
            "Playback speed",
            options=[-2, -1, 0, 1, 2],
            value=0,
            format_func=lambda x: {-2: "0.75x", -1: "0.9x", 0: "1.0x", 1: "1.2x", 2: "1.4x"}[x],
            key="tts_speed_rate",
        )

        b1, b2, b3, b4 = st.columns(4)
        section_choice = b3.selectbox(
            "Section",
            ["Safety Warnings", "Verbatim Dose", "Product Info"],
            label_visibility="collapsed",
            key="tts_section_select",
        )

        def _trigger_tts(text_to_speak: str, label: str) -> None:
            res = synthesize_speech_wav(
                text_to_speak,
                language=language_code,
                rate=speed,
                diagnostic=tts_diag,
            )
            st.session_state.tts_last_label = label
            st.session_state.tts_result = res

        if b1.button(f"▶ {get_phrase('tts_read_full', language_code)}", use_container_width=True, disabled=not lang_voices):
            _trigger_tts(build_full_report_speech_text(scan, language_code), "Full Report")
        if b2.button(f"⚠️ {get_phrase('tts_read_warnings', language_code)}", use_container_width=True, disabled=not lang_voices):
            _trigger_tts(build_safety_warnings_speech_text(scan, language_code), "Safety Warnings")
        if b3.button("▶ Read Section", use_container_width=True, disabled=not lang_voices, key="tts_read_section_btn"):
            section_map = {
                "Safety Warnings": [c for c in cards if c["field_name"] in ("protective_equipment", "first_aid", "do_not_mix", "storage_instruction")],
                "Verbatim Dose": [c for c in cards if c["field_name"] == "dose_instruction"],
                "Product Info": [c for c in cards if c["field_name"] in ("product_name", "active_ingredient", "npk_grade", "expiry_date")],
            }
            _trigger_tts(
                build_section_speech_text(section_choice, section_map.get(section_choice, []), language_code),
                section_choice,
            )
        if b4.button(f"⏹ {get_phrase('tts_stop', language_code)}", use_container_width=True, key="tts_stop_btn"):
            st.session_state.tts_result = None
            st.session_state.tts_last_label = None

        tts_res = st.session_state.get("tts_result")
        if tts_res is not None:
            if tts_res.available and tts_res.audio_bytes:
                st.caption(f"Audio ready: {st.session_state.get('tts_last_label', 'Audio')} · {tts_res.message}")
                st.audio(tts_res.audio_bytes, format="audio/wav")
            elif tts_res.message:
                st.warning(tts_res.message)


def render_export_controls(
    scan: LabelScanResult,
    language_code: str,
    supplementary_fields: Optional[Dict[str, ExtractedField]] = None,
) -> None:
    import streamlit as st

    with st.container(border=True):
        st.markdown(f"### 📄 {get_phrase('export_heading', language_code)}")
        st.caption(
            "Exports preserve all original quotations, field statuses, unresolved conflicts, "
            "and mandatory disclaimers. Exported files are NOT official agricultural safety certificates."
        )
        c1, c2, c3, c4, c5 = st.columns(5)
        with c1:
            st.download_button(
                "JSON",
                data=export_json_bytes(scan),
                file_name=f"{scan.scan_id}.json",
                mime="application/json",
                use_container_width=True,
            )
        with c2:
            st.download_button(
                "CSV",
                data=export_csv_bytes(scan),
                file_name=f"{scan.scan_id}_fields.csv",
                mime="text/csv",
                use_container_width=True,
            )
        with c3:
            st.download_button(
                "Summary (.txt)",
                data=export_text_summary_bytes(scan, supplementary_fields),
                file_name=f"{scan.scan_id}_summary.txt",
                mime="text/plain",
                use_container_width=True,
            )
        with c4:
            st.download_button(
                "Printable HTML",
                data=export_printable_html_bytes(scan, supplementary_fields),
                file_name=f"{scan.scan_id}_printable.html",
                mime="text/html",
                use_container_width=True,
            )
        with c5:
            try:
                pdf_data = export_pdf_bytes(scan, supplementary_fields)
                st.download_button(
                    "PDF Report",
                    data=pdf_data,
                    file_name=f"{scan.scan_id}_report.pdf",
                    mime="application/pdf",
                    use_container_width=True,
                )
            except Exception:
                st.button("PDF Unavailable", disabled=True, use_container_width=True)


def render_scan_results(
    scan: LabelScanResult,
    images: Optional[Dict[str, Any]] = None,
    supplementary_fields: Optional[Dict[str, ExtractedField]] = None,
    selected_crop: str = "",
) -> None:
    import streamlit as st

    lang = scan.language or "en"
    images = images or {}
    cards = build_scan_cards(scan)
    counts = {status.value: 0 for status in FieldStatus}
    for card in cards:
        counts[card["status"]] = counts.get(card["status"], 0) + 1

    metric_cols = st.columns(4)
    metric_cols[0].metric("Core fields", len(cards))
    metric_cols[1].metric("Readable text", counts[FieldStatus.READ_OK.value])
    metric_cols[2].metric(
        "Needs checking",
        counts[FieldStatus.UNREADABLE.value]
        + counts[FieldStatus.AMBIGUOUS.value]
        + counts[FieldStatus.CONFLICT.value],
    )
    metric_cols[3].metric("Not detected", counts[FieldStatus.NOT_DETECTED.value])

    if scan.warnings:
        with st.expander(f"Scan warnings ({len(scan.warnings)})", expanded=True):
            for warning in scan.warnings:
                st.warning(warning)

    st.html('<div class="agri-section-kicker">02 / REVIEW</div>')
    st.subheader(get_phrase("report_heading", lang))

    if lang != "en":
        st.info("Original scanned text is preserved. Interface phrases are localized; arbitrary label text is not automatically translated.")
    with st.expander("Listen to report", expanded=False):
        render_tts_controls(scan, lang, cards)

    # 1. Priority Alerts & Unresolved Conflicts (always prioritized at the top!)
    priority_cards = [
        c
        for c in cards
        if c["status"]
        in (
            FieldStatus.CONFLICT.value,
            FieldStatus.UNREADABLE.value,
            FieldStatus.AMBIGUOUS.value,
        )
    ]
    if priority_cards:
        st.html(f'<div class="agri-section-header">🚨 {escape(get_phrase("section_priority_alerts", lang))}</div>')
        for pcard in priority_cards:
            if pcard["status"] == FieldStatus.CONFLICT.value:
                render_conflict_comparison_card(pcard, images, lang)
            else:
                st.caption(f"{pcard['field_name'].replace('_', ' ').title()}: {pcard['status']} — check the printed label.")

    # 2. Safety & Protective Information
    safety_names = ("protective_equipment", "first_aid", "do_not_mix", "storage_instruction")
    safety_cards = [
        c
        for c in cards
        if c["field_name"] in safety_names and c["status"] != FieldStatus.CONFLICT.value
    ]
    if safety_cards:
        st.html(f'<div class="agri-section-header">🛡️ {escape(get_phrase("section_safety_info", lang))}</div>')
        for start in range(0, len(safety_cards), 2):
            cols = st.columns(2)
            for col, card in zip(cols, safety_cards[start : start + 2]):
                with col:
                    render_field_card(card, images)

    # 3. Special Verbatim Dose Card (full-width)
    dose_card = next((c for c in cards if c["field_name"] == "dose_instruction"), None)
    if dose_card is not None:
        st.html(f'<div class="agri-section-header">💧 {escape(get_phrase("section_dose_info", lang))}</div>')
        render_verbatim_dose_card(dose_card, images, lang, selected_crop=selected_crop)

    # 4. Usage Information
    usage_cards = [
        c
        for c in cards
        if c["field_name"] in ("waiting_period",) and c["status"] != FieldStatus.CONFLICT.value
    ]
    if usage_cards:
        st.html(f'<div class="agri-section-header">🌾 {escape(get_phrase("section_usage_info", lang))}</div>')
        for card in usage_cards:
            render_field_card(card, images)

    # 5. Product Information
    product_cards = [
        c
        for c in cards
        if c["field_name"] in ("product_name", "active_ingredient", "npk_grade", "expiry_date")
        and c["status"] != FieldStatus.CONFLICT.value
    ]
    if product_cards:
        st.html(f'<div class="agri-section-header">🏷️ {escape(get_phrase("section_product_info", lang))}</div>')
        for start in range(0, len(product_cards), 2):
            cols = st.columns(2)
            for col, card in zip(cols, product_cards[start : start + 2]):
                with col:
                    render_field_card(card, images)

    # 6. Additional Printed Details (only genuinely detected supplementary fields)
    if supplementary_fields:
        with st.expander(f"{get_phrase('section_additional_info', lang)} ({len(supplementary_fields)})"):
            for fname, fobj in supplementary_fields.items():
                st.markdown(
                    f"**{FIELD_ICONS.get(fname, '📄')} {fname.replace('_', ' ').title()}:** "
                    f"{escape(str(fobj.value or 'Not detected'))}"
                )
                if fobj.source_quotation:
                    st.caption(f"Quote: {fobj.source_quotation}")

    render_export_controls(scan, lang, supplementary_fields=supplementary_fields)

    with st.expander("Raw OCR text — untrusted source text"):
        st.caption("This is machine-read text, not verified label content.")
        st.text(scan.raw_ocr_text or "No OCR text was returned.")

    if scan.source_images:
        with st.expander("Image quality and page details"):
            for source in scan.source_images:
                st.text(f"{source.filename} · {source.side.title()} · Page {source.page}")
                st.caption(f"{source.width} × {source.height} px · Image ID: {source.image_id}")
                quality = source.quality_report
                if quality is not None:
                    q1, q2, q3 = st.columns(3)
                    q1.metric("Blur score", f"{quality.blur_score:.1f}")
                    q2.metric("Brightness", f"{quality.mean_brightness:.1f}/255")
                    q3.metric(
                        "Quality flags",
                        sum((
                            quality.is_blurry,
                            quality.is_too_dark,
                            quality.is_too_bright,
                            quality.is_low_resolution,
                        )),
                    )
                    for warning in quality.warnings:
                        st.caption(warning)


def render_qa_section(
    scan: LabelScanResult,
    language_code: str,
    images: Optional[Dict[str, Any]] = None,
) -> None:
    import streamlit as st

    images = images or {}
    st.subheader(get_phrase("qa_heading", language_code))
    st.caption(get_phrase("qa_subtitle", language_code))

    chips = [
        get_phrase("qa_chip_active", language_code),
        get_phrase("qa_chip_waiting", language_code),
        get_phrase("qa_chip_ppe", language_code),
        get_phrase("qa_chip_mixing", language_code),
        get_phrase("qa_chip_storage", language_code),
        get_phrase("qa_chip_first_aid", language_code),
    ]

    if "qa_history" not in st.session_state:
        st.session_state.qa_history = []

    def _ask_and_append(q_text: str) -> None:
        resp = answer_label_question(q_text, scan=scan, ui_language=language_code)
        st.session_state.qa_answer = resp
        if q_text.strip():
            st.session_state.qa_history.append(resp)

    chip_cols_top = st.columns(3)
    for col, chip in zip(chip_cols_top, chips[:3]):
        if col.button(chip, key=f"chip_{chip}", use_container_width=True):
            _ask_and_append(chip)
    chip_cols_bot = st.columns(3)
    for col, chip in zip(chip_cols_bot, chips[3:]):
        if col.button(chip, key=f"chip_{chip}", use_container_width=True):
            _ask_and_append(chip)

    with st.form("label_qa_form", clear_on_submit=True):
        question = st.text_input(
            get_phrase("qa_input_label", language_code),
            placeholder="Example: What is the waiting period?",
            key="qa_question",
        )
        ask = st.form_submit_button(get_phrase("qa_send_btn", language_code), type="primary")
    if ask:
        _ask_and_append(question)

    history = st.session_state.get("qa_history") or []
    if not history and st.session_state.get("qa_answer"):
        history = [st.session_state.qa_answer]

    if history:
        if st.button("Clear Q&A conversation", key="clear_qa_history_btn"):
            st.session_state.qa_history = []
            st.session_state.qa_answer = None
            st.rerun()

        for idx, response in enumerate(reversed(history)):
            with st.chat_message("user"):
                st.text(response.question)
            with st.chat_message("assistant"):
                if response.refused:
                    st.caption("Request refused")
                st.text(response.answer)
                if response.source_quotation:
                    st.html(f'<div class="ocr-quote">{escape(response.source_quotation)}</div>')
                if response.bounding_boxes or response.source_image_id:
                    with st.expander("View answer evidence", expanded=False):
                        if response.source_image_id:
                            st.caption(f"Source: {response.source_image_id}" +
                                       (f" · Page {response.source_page}" if response.source_page else ""))
                        box_dicts = [b.model_dump() for b in response.bounding_boxes]
                        if box_dicts:
                            render_evidence(response.source_image_id, box_dicts, images)
                        else:
                            st.caption(EVIDENCE_UNAVAILABLE_MESSAGE)
                for warning in response.warnings:
                    st.caption(warning)


def render_history_section() -> None:
    """Compact sidebar history quick-view."""
    import streamlit as st

    st.caption("Text summaries only. Photos are never stored.")
    entries = search_scan_history(db_path=history_path(), limit=10)
    if not entries:
        st.info("No saved scans yet.")
        return

    confirm = st.checkbox("Confirm clear all", key="sidebar_confirm_clear")
    if st.button("Clear all history", disabled=not confirm, type="secondary", key="sidebar_clear_hist"):
        delete_all_history(history_path())
        st.success("History cleared.")
        st.rerun()

    for entry in entries[:5]:
        with st.container(border=True):
            st.text(entry.product_name or "Unnamed product")
            st.caption(f"{entry.product_category.title()} · {entry.scan_date[:10]}")
            confirmed = st.checkbox("Confirm delete", key=f"sidebar_confirm_{entry.scan_id}")
            if st.button("Delete", key=f"sidebar_del_{entry.scan_id}", disabled=not confirmed):
                delete_scan(entry.scan_id, history_path())
                st.rerun()


def render_history_page(
    language_code: str,
    on_reopen_scan: Callable[[LabelScanResult], None],
) -> None:
    import streamlit as st

    st.subheader(get_phrase("history_heading", language_code))
    st.info("Reports are kept in a private temporary database for this browser session only. Download reports to retain them. Photos are not saved.")

    f1, f2, f3 = st.columns([2, 1, 1])
    search_q = f1.text_input("Search by product name", key="hist_search_q")
    cat_filter = f2.selectbox("Category", ["all", "pesticide", "fertilizer"], key="hist_cat_filter")
    date_filter = f3.text_input("Date prefix (YYYY-MM-DD)", key="hist_date_filter")

    entries = search_scan_history(
        query=search_q,
        category=cat_filter,
        date_prefix=date_filter,
        db_path=history_path(),
        limit=50,
    )

    if not entries:
        st.info("No matching scan history entries found.")
        return

    confirm_all = st.checkbox(
        "I understand that clearing history permanently deletes all saved reports.",
        key="page_confirm_clear_all",
    )
    if st.button("Clear All Scan History", disabled=not confirm_all, type="secondary", key="page_clear_all_btn"):
        delete_all_history(history_path())
        st.success("Local scan history cleared.")
        st.rerun()

    for entry in entries:
        with st.container(border=True):
            info, act1, act2 = st.columns([4, 1.3, 1], vertical_alignment="center")
            with info:
                st.text(entry.product_name or "Unnamed product")
                st.caption(
                    f"{entry.product_category.title()} · {entry.scan_date[:19]} · "
                    f"{entry.scan_summary} · {entry.language.upper()}"
                )
            with act1:
                if entry.has_full_report:
                    if st.button("Open Report", key=f"open_{entry.scan_id}", type="primary", use_container_width=True):
                        loaded = load_scan_by_id(entry.scan_id, history_path())
                        if loaded is None:
                            st.error("Saved report data could not be loaded (missing or corrupted).")
                        else:
                            on_reopen_scan(loaded)
                else:
                    st.caption("Summary only")
            with act2:
                confirmed = st.checkbox("Confirm delete", key=f"confirm_delete_{entry.scan_id}")
                if st.button("Delete", key=f"delete_{entry.scan_id}", disabled=not confirmed, use_container_width=True):
                    delete_scan(entry.scan_id, history_path())
                    st.rerun()


def render_home_page(
    language_code: str,
    diagnostic: Any,
    tts_diag: Any,
    on_go_scan: Callable[[], None],
    on_run_demo: Callable[[], None],
) -> None:
    import streamlit as st

    st.html(
        f"""
        <section class="agri-hero">
          <div class="agri-hero-title">{escape(get_phrase('hero_title', language_code))}</div>
          <p class="agri-hero-sub">{escape(get_phrase('tagline', language_code))}</p>
          <p class="agri-hero-body">{escape(get_phrase('hero_description', language_code))}</p>
        </section>
        """
    )

    cta1, cta2 = st.columns(2)
    with cta1:
        if st.button(
            f"📷 {get_phrase('cta_scan_label', language_code)}",
            type="primary",
            use_container_width=True,
            key="home_cta_scan",
        ):
            on_go_scan()
    with cta2:
        if st.button(
            f"🧪 {get_phrase('cta_try_demo', language_code)}",
            type="secondary",
            use_container_width=True,
            key="home_cta_demo",
        ):
            on_run_demo()

    st.html(f'<div class="agri-section-header">{escape(get_phrase("how_it_works", language_code))}</div>')
    s1, s2, s3 = st.columns(3)
    for col, step_key in zip((s1, s2, s3), (1, 2, 3)):
        with col:
            st.html(
                f"""
                <div class="step-card">
                  <div class="step-title">{escape(get_phrase(f'step_{step_key}_title', language_code))}</div>
                  <div>{escape(get_phrase(f'step_{step_key}_desc', language_code))}</div>
                </div>
                """
            )

    st.html(f'<div class="agri-section-header">{escape(get_phrase("features_heading", language_code))}</div>')
    features = ("scanner", "report", "language", "voice", "evidence", "qa")
    for offset in (0, 3):
        for col, feature in zip(st.columns(3), features[offset:offset + 3]):
            with col:
                with st.container(border=True):
                    st.markdown(f"**{get_phrase('feature_' + feature, language_code)}**")
                    st.caption(get_phrase('feature_' + feature + '_desc', language_code))

    c_left, c_right = st.columns(2)
    with c_left:
        with st.container(border=True):
            st.markdown(f"**⛔ {get_phrase('cannot_do_title', language_code)}**")
            st.write(get_phrase("cannot_do_body", language_code))
    with c_right:
        with st.container(border=True):
            st.markdown("**💻 Offline & OCR Readiness**")
            st.write(
                f"Tesseract OCR: {'Ready (' + str(diagnostic.version) + ')' if diagnostic.executable_found else 'Not installed'} | "
                f"Offline Audio: {tts_diag.detail or tts_diag.engine_name}"
            )
            st.caption("Zero paid APIs. Runs locally on Windows 10/11 (8 GB RAM, CPU-only).")


def render_about_page(
    language_code: str,
    diagnostic: Any,
    tts_diag: Any,
) -> None:
    import streamlit as st

    st.subheader(get_phrase("about_heading", language_code))
    st.write(
        "AgriLabel AI is a strictly ₹0, offline-first agricultural label reading assistant. "
        "It uses local Tesseract OCR, deterministic regex/keyword extraction, and rule-based "
        "validation. It does not call OpenAI or any paid cloud API (`AI_PROVIDER=none`)."
    )
    st.info(
        "READ_OK means text matched scanned OCR text — it does NOT mean the physical label, "
        "dose, or product has been independently verified or certified safe."
    )

    with st.container(border=True):
        st.markdown("**Status Badge Guide**")
        for status, desc in STATUS_LABELS.items():
            st.markdown(f"- **`{status.value}`**: {desc}")

    with st.expander("Technical System Diagnostics & Limitations", expanded=False):
        st.json({
            "tesseract_found": diagnostic.executable_found,
            "tesseract_path": diagnostic.executable_path,
            "tesseract_version": diagnostic.version,
            "installed_ocr_languages": diagnostic.installed_languages,
            "kannada_ocr_enabled": diagnostic.kannada_ocr_enabled,
            "tts_engine": tts_diag.engine_name,
            "tts_voices": tts_diag.voices_by_language,
            "evaluation_status": "PENDING (awaiting 20-30 real annotated labels)",
        })
        st.caption(get_language_review_notice(language_code))


def _cached_tesseract_diagnostics():
    import streamlit as st

    return st.cache_data(ttl=60, show_spinner=False)(get_tesseract_diagnostics)(
        ("eng", "hin", "kan")
    )


def _render_diagnostics():
    import streamlit as st

    with st.container():
        diagnostic = _cached_tesseract_diagnostics()
        if diagnostic.executable_found:
            st.success(f"Tesseract detected: {diagnostic.version}")
        else:
            st.error("Tesseract OCR not found. Real scanning unavailable.")
        st.caption(
            "English: "
            + ("installed" if "eng" in diagnostic.installed_languages else "missing")
            + " · Hindi: "
            + ("installed" if "hin" in diagnostic.installed_languages else "missing")
            + " · Kannada: "
            + ("installed, gated" if "kan" in diagnostic.installed_languages else "missing, gated")
        )
        with st.expander("OCR & Voice Paths", expanded=False):
            st.caption(f"Executable: {diagnostic.executable_path or 'Not found'}")
            st.caption(
                "Kannada OCR remains disabled by default until verified on 3 real Kannada labels."
            )
    return diagnostic
