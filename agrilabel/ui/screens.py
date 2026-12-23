"""Native Streamlit screen renderers matching reference screens 01–20.

Strict boundaries:
- Uses st.html() with html.escape() on all untrusted OCR and user-supplied text.
- Zero hardcoded fictional product values; synthetic sample comes exclusively
  from agrilabel.presentation.SAMPLE_TEXT.
- OCR diagnostics live inside Settings > For developers (no JSON downloads).
- Single offline PyMuPDF A4 PDF report download everywhere.
"""

from __future__ import annotations

import io
from html import escape
from typing import Any, Dict, List, Optional, Tuple

import cv2
import numpy as np
import streamlit as st
from PIL import Image

from agrilabel.database import insert_scan_summary, load_scan_by_id, search_scan_history
from agrilabel.evidence.clips import build_evidence_clips
from agrilabel.explanations import get_phrase, get_review_status_note
from agrilabel.export import export_pdf_bytes_with_count, pdf_filename_for_scan
from agrilabel.image_processing import assess_image_quality, load_input_bytes
from agrilabel.ocr.engine import get_tesseract_diagnostics
from agrilabel.pipeline import run_label_scan
from agrilabel.presentation import SAMPLE_TEXT, TextPage, build_report
from agrilabel.profiles import (
    PIN_LOCKOUT_MAX_ATTEMPTS,
    authenticate_profile,
    create_profile,
    is_valid_pin,
    list_profiles,
    update_profile_prefs,
)
from agrilabel.qa import answer_label_question
from agrilabel.schemas import (
    ExtractedField,
    FieldStatus,
    LabelScanResult,
    ProductCategory,
    QualityReport,
    SourceImageInfo,
)
from agrilabel.tts import get_tts_diagnostics
from agrilabel.ui.components import render_status_chip_html
from agrilabel.ui.dialogs import (
    show_change_pin_dialog,
    show_clear_history_dialog,
    show_conflict_dialog,
    show_delete_profile_dialog,
    show_delete_scan_dialog,
    show_end_session_dialog,
    show_evidence_dialog,
    show_forgot_pin_dialog,
    show_listen_dialog,
)
from agrilabel.ui.session import (
    SCREEN_ADD_PHOTOS,
    SCREEN_ASK,
    SCREEN_CHECK_PHOTOS,
    SCREEN_CLOSED,
    SCREEN_CREATE_PROFILE,
    SCREEN_HELP,
    SCREEN_HISTORY,
    SCREEN_HOME,
    SCREEN_LOGIN,
    SCREEN_PDF_READY,
    SCREEN_READING,
    SCREEN_REPORT,
    SCREEN_RETAKE,
    SCREEN_SETTINGS,
    SCREEN_WELCOME,
    clear_scan_buffers,
    history_path,
    profiles_base_dir,
    start_guest_session,
    start_profile_session,
)
from agrilabel.ui.styles import (
    BRAND_SHIELD_LEAF_LARGE_SVG,
    BRAND_SHIELD_LEAF_SVG,
    ICON_DOC_SVG,
    ICON_LOCK_SVG,
    ICON_PERSON_SVG,
    WARN_TRIANGLE_SVG,
)
from config.settings import (
    MANDATORY_SAFETY_BANNER,
    MIXING_DISCLAIMER,
    READ_OK_DISCLAIMER,
    VERBATIM_DOSE_WARNING,
)

# Canonical report section order matching UIUX_SPEC section 6.
_REPORT_SECTIONS: Tuple[Tuple[str, str, Tuple[str, ...]], ...] = (
    (
        "safety",
        "report_sec_safety",
        ("protective_equipment", "toxicity_warning", "precautions", "first_aid", "do_not_mix"),
    ),
    (
        "crop",
        "report_sec_crop",
        ("dose_instruction", "crops_printed", "application_method", "waiting_period"),
    ),
    (
        "storage",
        "report_sec_storage",
        ("storage_instruction", "disposal_instruction"),
    ),
    (
        "about",
        "report_sec_about",
        (
            "active_ingredient",
            "npk_grade",
            "composition",
            "concentration",
            "product_type",
            "manufacturer",
            "expiry_date",
        ),
    ),
)

_FIELD_LABEL_FALLBACKS: Dict[str, str] = {
    "product_name": "Product name",
    "product_type": "Product type",
    "active_ingredient": "Active ingredient",
    "composition": "Composition",
    "concentration": "Concentration",
    "npk_grade": "NPK grade",
    "manufacturer": "Manufacturer",
    "expiry_date": "Expiry date",
    "crops_printed": "Crops printed",
    "dose_instruction": "Dose, exactly as printed",
    "application_method": "How to apply",
    "waiting_period": "Waiting period",
    "protective_equipment": "Protective equipment",
    "toxicity_warning": "Toxicity warning",
    "precautions": "Precautions",
    "first_aid": "First aid",
    "do_not_mix": "Do not mix with",
    "storage_instruction": "Storage",
    "disposal_instruction": "Disposal",
}


def _lang() -> str:
    return str(st.session_state.get("language", "en"))


def _t(key: str, fallback: Optional[str] = None) -> str:
    val = get_phrase(key, _lang())
    if val == key and fallback is not None:
        return fallback
    return val


def _field_label(fname: str) -> str:
    return _t(fname, _FIELD_LABEL_FALLBACKS.get(fname, fname.replace("_", " ").title()))


def _set_lang(lang: str) -> None:
    if lang not in ("en", "hi", "kn"):
        return
    st.session_state["language"] = lang
    pid = st.session_state.get("active_profile_id")
    if st.session_state.get("auth_mode") == "profile" and pid:
        update_profile_prefs(str(pid), language=lang, base_dir=profiles_base_dir())


def _go(screen: str) -> None:
    st.session_state["screen"] = screen
    st.rerun()


def _human_source(image_id: Optional[str], page: Optional[int], scan: Optional[LabelScanResult]) -> str:
    if not image_id:
        return ""
    side_map = {img.image_id: img.side for img in scan.source_images} if scan else {}
    low = image_id.lower()
    if image_id in side_map:
        side = side_map[image_id]
        base = "Front of label" if side == "front" else "Back of label" if side == "back" else image_id
    elif "front" in low:
        base = "Front of label"
    elif "back" in low:
        base = "Back of label"
    elif "sample" in low or "demo" in low:
        base = "Pre-transcribed sample"
    else:
        base = image_id
    return f"{base}, p. {page}" if page and page > 1 else base


def _image_bytes_to_thumb_png(raw: bytes, filename: str, rotation_deg: int = 0, max_w: int = 640) -> Optional[bytes]:
    try:
        pages = load_input_bytes(raw, filename, image_id_prefix="thumb", side="front", manual_rotation_deg=rotation_deg)
        if not pages:
            return None
        bgr = pages[0].image_bgr
        rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
        pil = Image.fromarray(rgb)
        if pil.width > max_w:
            ratio = max_w / float(pil.width)
            pil = pil.resize((max_w, int(round(pil.height * ratio))), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        pil.save(buf, format="PNG")
        return buf.getvalue()
    except Exception:
        return None


def _run_quality_for_side(side: str) -> None:
    raw = st.session_state.get(f"{side}_photo_bytes")
    fname = st.session_state.get(f"{side}_photo_name") or f"{side}.jpg"
    rot = int(st.session_state.get(f"{side}_rotation", 0))
    if not raw:
        st.session_state[f"{side}_quality"] = None
        st.session_state[f"{side}_quality_error"] = None
        return
    try:
        pages = load_input_bytes(raw, fname, image_id_prefix=side, side=side, manual_rotation_deg=rot)
        if not pages:
            st.session_state[f"{side}_quality"] = None
            st.session_state[f"{side}_quality_error"] = _t("error_file_invalid", "Could not open this image.")
            return
        q = assess_image_quality(pages[0].image_bgr, orientation_angle=rot)
        st.session_state[f"{side}_quality"] = q
        st.session_state[f"{side}_quality_error"] = None
    except Exception as exc:
        st.session_state[f"{side}_quality"] = None
        st.session_state[f"{side}_quality_error"] = str(exc)


def _quality_issues(q: Optional[QualityReport]) -> List[str]:
    if q is None:
        return []
    pairs = (
        ("is_blurry", "quality_blur", "Blurry — hold steady and retake."),
        ("is_too_dark", "quality_dark", "Too dark — move into brighter light."),
        ("is_too_bright", "quality_bright", "Too bright — reduce glare."),
        ("is_low_contrast", "quality_contrast", "Low contrast between text and background."),
        ("possible_glare", "quality_glare", "Glare detected — tilt the bottle slightly."),
        ("possible_crop", "quality_crop", "Edges look cut off — step back slightly."),
        ("is_low_resolution", "quality_resolution", "Low resolution — move closer to the label."),
    )
    return [_t(key, fb) for attr, key, fb in pairs if getattr(q, attr, False)]


def _render_steps(active_idx: int) -> None:
    labels = [
        _t("step_add_photos", "1 Add photos"),
        _t("step_check_photos", "2 Check photos"),
        _t("step_read_label", "3 Read label"),
        _t("step_report", "4 Report"),
    ]
    items = []
    for i, lbl in enumerate(labels):
        cls = "done" if i < active_idx else "on" if i == active_idx else ""
        items.append(f'<li class="{cls}">{escape(lbl)}</li>')
    st.html(f'<ol class="agri-steps">{"".join(items)}</ol>')


def _render_lang_selector(key_prefix: str) -> None:
    lang = _lang()
    with st.container(key="lang_switch"):
        c1, c2, c3 = st.columns(3)
        for col, code, label in ((c1, "en", "English"), (c2, "hi", "हिन्दी"), (c3, "kn", "ಕನ್ನಡ")):
            with col:
                if st.button(
                    label,
                    key=f"{key_prefix}_lang_{code}",
                    type="primary" if lang == code else "secondary",
                    use_container_width=True,
                ):
                    _set_lang(code)
                    st.rerun()


def _open_sample_demo() -> None:
    cat_str = str(st.session_state.get("product_category", "pesticide"))
    cat = ProductCategory.FERTILIZER if cat_str == "fertilizer" else ProductCategory.PESTICIDE
    demo = build_report(
        [TextPage("sample_text", 1, SAMPLE_TEXT, ())],
        cat,
        language=_lang(),
        synthetic=True,
        source_images=[SourceImageInfo(image_id="sample_text", filename="synthetic_sample.txt", side="front", page=1, width=0, height=0)],
    )
    clear_scan_buffers()
    st.session_state["active_scan"] = demo
    st.session_state["evidence_clips"] = {}
    st.session_state["is_synthetic_demo"] = True
    st.session_state["qa_history"] = []
    insert_scan_summary(demo, db_path=history_path())
    _go(SCREEN_REPORT)


def _prepare_pdf_screen(scan: LabelScanResult, return_screen: str) -> None:
    is_synth = bool(st.session_state.get("is_synthetic_demo") or scan.scan_id.startswith("synthetic-"))
    clips = {} if is_synth else st.session_state.get("evidence_clips", {})
    if st.session_state.get("active_scan") is not scan:
        clips = {}
    pdf_bytes, pages = export_pdf_bytes_with_count(scan, clips=clips, is_synthetic=is_synth)
    st.session_state["pdf_bytes"] = pdf_bytes
    st.session_state["pdf_filename"] = pdf_filename_for_scan(scan)
    st.session_state["pdf_page_count"] = pages
    st.session_state["pdf_scan_id"] = scan.scan_id
    st.session_state["pdf_return_screen"] = return_screen
    _go(SCREEN_PDF_READY)


# ==================== SHARED CHROME ====================

def render_safety_banner() -> None:
    """Mandatory hazard banner rendered on EVERY screen."""
    with st.container(key="safety_banner_bar"):
        st.html(
            f'<div class="agri-banner" role="alert">'
            f'{WARN_TRIANGLE_SVG}'
            f'<span class="agri-banner-text">{escape(MANDATORY_SAFETY_BANNER)}</span>'
            f'</div>'
        )


def render_shell_navigation(active_screen: str) -> None:
    """Render Desktop fixed left rail (>700px) + Mobile top bar & 5-tab bar (<=700px)."""
    is_guest = st.session_state.get("auth_mode") == "guest"
    profile_name = "Guest" if is_guest else str(st.session_state.get("active_profile_name") or "Profile")
    scan_active = active_screen in (SCREEN_ADD_PHOTOS, SCREEN_CHECK_PHOTOS, SCREEN_RETAKE, SCREEN_READING)

    nav_items = [
        (SCREEN_HOME, _t("nav_home_short", "Home"), active_screen == SCREEN_HOME),
        (SCREEN_ADD_PHOTOS, "Scan a label", scan_active),
        (SCREEN_REPORT, _t("nav_report_short", "Safety report"), active_screen in (SCREEN_REPORT, SCREEN_PDF_READY)),
        (SCREEN_ASK, _t("nav_ask_short", "Ask"), active_screen == SCREEN_ASK),
        (SCREEN_HISTORY, _t("nav_history_short", "History"), active_screen == SCREEN_HISTORY),
        (SCREEN_SETTINGS, _t("nav_settings_short", "Settings"), active_screen == SCREEN_SETTINGS),
        (SCREEN_HELP, _t("nav_help_short", "Help"), active_screen == SCREEN_HELP),
    ]

    with st.container(key="desktop_rail"):
        st.html(f'<div class="agri-brand">{BRAND_SHIELD_LEAF_SVG}<span>AgriLabel AI</span></div>')
        for target, label, is_on in nav_items:
            st.button(
                label,
                key=f"rail_{target}",
                type="primary" if is_on else "secondary",
                on_click=lambda t=target: st.session_state.__setitem__("screen", t),
                use_container_width=True,
            )

        with st.container(key="desktop_rail_footer"):
            st.html(f'<div class="agri-profile-chip">{ICON_PERSON_SVG}<span>{escape(profile_name)}</span></div>')
            if st.button(_t("end_session", "End session"), key="rail_end_session", use_container_width=True):
                show_end_session_dialog()

    # Mobile top bar (shown <= 700 px via CSS)
    with st.container(key="mobile_topbar"):
        t1, t2, t3 = st.columns([5, 2, 1.4])
        with t1:
            st.html(f'<div class="agri-brand">{BRAND_SHIELD_LEAF_SVG}<span>AgriLabel AI</span></div>')
        with t2:
            st.button(
                _t("nav_help_short", "Help"),
                key="m_top_help",
                on_click=lambda: st.session_state.__setitem__("screen", SCREEN_HELP),
                use_container_width=True,
            )
        with t3:
            st.button(
                "⚙",
                key="m_top_settings",
                on_click=lambda: st.session_state.__setitem__("screen", SCREEN_SETTINGS),
                use_container_width=True,
                help="Settings",
            )

    # Mobile fixed 5-tab bar (shown <= 700 px via CSS)
    mobile_tabs = [
        (SCREEN_HOME, "⌂\n" + _t("nav_home_short", "Home"), active_screen == SCREEN_HOME),
        (SCREEN_ADD_PHOTOS, "▣\n" + _t("nav_scan_short", "Scan"), scan_active),
        (SCREEN_REPORT, "▤\n" + _t("nav_report_short", "Report"), active_screen in (SCREEN_REPORT, SCREEN_PDF_READY)),
        (SCREEN_ASK, "?\n" + _t("nav_ask_short", "Ask"), active_screen == SCREEN_ASK),
        (SCREEN_HISTORY, "↺\n" + _t("nav_history_short", "History"), active_screen == SCREEN_HISTORY),
    ]
    with st.container(key="mobile_bottom_tabs"):
        cols = st.columns(5)
        for col, (target, lbl, is_on) in zip(cols, mobile_tabs):
            with col:
                st.button(
                    lbl,
                    key=f"mtab_{target}",
                    type="primary" if is_on else "secondary",
                    on_click=lambda t=target: st.session_state.__setitem__("screen", t),
                    use_container_width=True,
                )


# ==================== BARE SCREENS (01–04, 20) ====================

def render_welcome_screen() -> None:
    """01_welcome: Brand, purpose, offline language switch, Continue."""
    with st.container(key="bare_card"):
        st.html(
            f'<div style="text-align:center;margin-bottom:10px">{BRAND_SHIELD_LEAF_LARGE_SVG}</div>'
            f'<h1 class="agri-h1" style="text-align:center">AgriLabel AI</h1>'
            f'<p class="agri-lead" style="text-align:center">{escape(_t("tagline", "Read pesticide and fertilizer labels offline."))}</p>'
            f'<p class="agri-body" style="text-align:center;margin-bottom:16px">'
            f'{escape(_t("welcome_purpose", "Take photos of the front and back of a bottle or bag. See key safety details clearly in one report."))}</p>'
            f'<div class="agri-label">{escape(_t("welcome_choose_lang", "Choose your language"))}</div>'
        )
        _render_lang_selector("welcome")
        st.html(f'<p class="agri-small" style="margin:10px 0 16px">{escape(get_review_status_note(_lang()))}</p>')
        if st.button(_t("welcome_continue", "Continue"), key="welcome_continue", type="primary", use_container_width=True):
            _go(SCREEN_LOGIN)
        st.html(
            f'<p class="agri-small" style="text-align:center;margin-top:16px">'
            f'{escape(_t("welcome_footer", "Free · Works offline · Photos stay on this device"))}</p>'
        )


def render_login_screen() -> None:
    """02_login / 03_login_error: Local profile picker, PBKDF2 PIN, 5-try/60s lockout, Guest."""
    profiles = list_profiles(base_dir=profiles_base_dir())
    selected_id = st.session_state.get("selected_profile_id")
    if profiles and not any(p.profile_id == selected_id for p in profiles):
        selected_id = profiles[0].profile_id
        st.session_state["selected_profile_id"] = selected_id

    with st.container(key="bare_card"):
        st.html(
            f'<div style="display:flex;align-items:center;gap:10px;margin-bottom:6px">'
            f'{BRAND_SHIELD_LEAF_SVG}<span style="font-weight:800;font-size:18px">AgriLabel AI</span></div>'
            f'<h1 class="agri-h1">{escape(_t("login_heading", "Who is using AgriLabel?"))}</h1>'
        )

        if profiles:
            with st.container(key="profile_list"):
                for prof in profiles:
                    scan_lbl = "1 saved scan" if prof.scan_count == 1 else f"{prof.scan_count} saved scans"
                    is_sel = prof.profile_id == selected_id
                    if st.button(
                        f"{prof.name}\n{scan_lbl}",
                        key=f"pick_prof_{prof.profile_id}",
                        type="primary" if is_sel else "secondary",
                        use_container_width=True,
                    ):
                        st.session_state["selected_profile_id"] = prof.profile_id
                        st.session_state["login_error"] = ""
                        st.rerun()

            login_err = str(st.session_state.get("login_error", ""))
            pin_val = st.text_input(
                _t("login_pin_label", "4-digit PIN"),
                type="password",
                max_chars=4,
                placeholder="••••",
                key="login_pin_input",
            )
            bad_cls = " bad" if login_err else ""
            dots = "".join(
                f'<div class="agri-pin-box{" filled" if i < len(pin_val) else ""}"></div>'
                for i in range(4)
            )
            st.html(f'<div class="agri-pin-boxes{bad_cls}" aria-hidden="true">{dots}</div>')
            if login_err:
                st.html(f'<div class="agri-err-text">{WARN_TRIANGLE_SVG}<span>{escape(login_err)}</span></div>')

            if st.button(_t("login_sign_in", "Sign in"), key="login_submit", type="primary", use_container_width=True):
                res = authenticate_profile(str(selected_id), pin_val, base_dir=profiles_base_dir())
                if res.ok and res.profile is not None:
                    start_profile_session(
                        res.profile.profile_id,
                        res.profile.name,
                        language=res.profile.language,
                        text_scale=res.profile.text_scale,
                        audio_rate=res.profile.audio_rate,
                    )
                    st.rerun()
                elif res.status == "locked":
                    st.session_state["login_error"] = (
                        f"Too many wrong PINs. Locked for {res.remaining_seconds} seconds."
                    )
                    st.rerun()
                elif res.status == "invalid_pin":
                    st.session_state["login_error"] = "Enter exactly 4 digits (0–9)."
                    st.rerun()
                else:
                    st.session_state["login_error"] = (
                        f"Wrong PIN. {res.attempts_left} of {PIN_LOCKOUT_MAX_ATTEMPTS} tries left before 60-second lock."
                    )
                    st.rerun()

            c_left, c_right = st.columns(2)
            with c_left:
                if st.button(_t("login_forgot_pin", "Forgot PIN?"), key="login_forgot", use_container_width=True):
                    show_forgot_pin_dialog()
            with c_right:
                if st.button(_t("login_create_profile", "Create profile"), key="login_create", use_container_width=True):
                    st.session_state["login_error"] = ""
                    _go(SCREEN_CREATE_PROFILE)
        else:
            st.html(
                '<p class="agri-body">No local profiles exist on this device yet. '
                'Create one to keep PIN-protected scan history, or continue as a guest.</p>'
            )
            if st.button(_t("login_create_profile", "Create a profile"), key="login_create_empty", type="primary", use_container_width=True):
                _go(SCREEN_CREATE_PROFILE)

        st.divider()
        if st.button(_t("login_guest", "Continue as guest"), key="login_guest_btn", use_container_width=True):
            start_guest_session()
            st.rerun()
        st.html(
            f'<p class="agri-small" style="text-align:center">{escape(_t("login_guest_note", "Guest scans are wiped when you close or end the session."))}</p>'
        )


def render_create_profile_screen() -> None:
    """04_create_profile: Create local profile with salted PBKDF2 PIN hash."""
    with st.container(key="bare_card"):
        st.html(
            f'<h1 class="agri-h1">{escape(_t("create_profile_heading", "Create a local profile"))}</h1>'
            f'<p class="agri-small">{escape(_t("create_profile_note", "Profiles stay strictly on this device. No cloud account or email is used."))}</p>'
        )
        name = st.text_input(_t("create_profile_name", "Display name"), max_chars=48, key="cp_name")
        pin1 = st.text_input(_t("create_profile_pin", "Choose a 4-digit PIN"), type="password", max_chars=4, key="cp_pin1")
        pin2 = st.text_input(_t("create_profile_pin_confirm", "Confirm 4-digit PIN"), type="password", max_chars=4, key="cp_pin2")
        st.html(f'<div class="agri-label">{escape(_t("create_profile_lang", "Default language"))}</div>')
        _render_lang_selector("cp")
        st.html(
            f'<div class="agri-small" style="display:flex;gap:6px;align-items:center;margin:10px 0">'
            f'{ICON_LOCK_SVG}<span>{escape(_t("create_profile_encrypt_note", "Your PIN is hashed with salted PBKDF2-HMAC-SHA256 before saving."))}</span></div>'
        )
        cp_err = str(st.session_state.get("cp_error", ""))
        if cp_err:
            st.error(cp_err)

        def _submit_profile() -> None:
            nm = str(st.session_state.get("cp_name", ""))
            p1 = str(st.session_state.get("cp_pin1", ""))
            p2 = str(st.session_state.get("cp_pin2", ""))
            if not nm.strip():
                st.session_state["cp_error"] = "Please enter a display name."
                return
            if not is_valid_pin(p1):
                st.session_state["cp_error"] = "PIN must be exactly 4 digits (0–9)."
                return
            if p1 != p2:
                st.session_state["cp_error"] = "PIN entries do not match."
                return
            st.session_state["cp_error"] = ""
            prof = create_profile(
                nm,
                p1,
                language=_lang(),
                text_scale=float(st.session_state.get("text_scale", 1.0)),
                audio_rate=float(st.session_state.get("audio_rate", 1.0)),
                base_dir=profiles_base_dir(),
            )
            start_profile_session(
                prof.profile_id,
                prof.name,
                language=prof.language,
                text_scale=prof.text_scale,
                audio_rate=prof.audio_rate,
            )

        st.button(
            _t("create_profile_submit", "Create profile"),
            key="cp_submit",
            type="primary",
            on_click=_submit_profile,
            use_container_width=True,
        )
        if st.button("Back to sign in", key="cp_back", use_container_width=True):
            _go(SCREEN_LOGIN)


def render_closed_screen() -> None:
    """20_closed: Confirmation after End session wiping session state & guest temp DB."""
    summary = st.session_state.get("closed_summary") or {}
    was_guest = bool(summary.get("was_guest"))
    with st.container(key="bare_card"):
        st.html(
            f'<div style="text-align:center;margin-bottom:8px">{BRAND_SHIELD_LEAF_LARGE_SVG}</div>'
            f'<h1 class="agri-h1" style="text-align:center">{escape(_t("closed_heading", "Session closed"))}</h1>'
            f'<div style="margin:12px 0">'
            f'<div class="agri-closed-item"><span class="agri-dot"></span><span>In-memory photos and cropped evidence clips were cleared.</span></div>'
            f'<div class="agri-closed-item"><span class="agri-dot"></span><span>Generated PDF download buffers were cleared from memory.</span></div>'
            + (
                '<div class="agri-closed-item"><span class="agri-dot"></span><span>Guest temporary scan history database was permanently deleted.</span></div>'
                if was_guest
                else '<div class="agri-closed-item"><span class="agri-dot"></span><span>Saved profile history remains locked behind your 4-digit PIN.</span></div>'
            )
            + '</div>'
            '<div class="agri-before-spray">'
            '<strong style="color:#8A4B00;display:block;margin-bottom:4px">Before you spray</strong>'
            f'<div class="agri-small" style="color:#10221A">{escape(_t("closed_advice", "Check the printed label on the bottle and consult an agricultural officer if anything is unclear or conflicting."))}</div>'
            '</div>'
        )
        if st.button(_t("closed_sign_in_again", "Sign in again"), key="closed_signin", type="primary", use_container_width=True):
            _go(SCREEN_LOGIN)
        st.html(
            f'<p class="agri-small" style="text-align:center;margin-top:10px">'
            f'{escape(_t("closed_tab_note", "You can safely close this browser tab."))}</p>'
        )


# ==================== SIGNED-IN SCREENS (05–19) ====================

def render_home_screen() -> None:
    """05_home: Hero scan card, try synthetic sample, recent history, limits."""
    is_guest = st.session_state.get("auth_mode") == "guest"
    name = str(st.session_state.get("active_profile_name") or "")
    heading = _t("home_greeting_guest", "Guest session") if is_guest else f"Good to see you, {name}"

    st.html(
        f'<h1 class="agri-h1">{escape(heading)}</h1>'
        f'<p class="agri-lead">{escape(_t("home_sub", "Check a pesticide or fertilizer label safely, completely offline."))}</p>'
    )

    with st.container(key="home_scan_hero"):
        c_txt, c_icon = st.columns([3.5, 1])
        with c_txt:
            st.html(
                f'<div class="agri-hero-title">{escape(_t("home_scan_title", "Scan a label"))}</div>'
                f'<div class="agri-hero-body">{escape(_t("home_scan_body", "Take or upload front and back photos. Photos are never saved to history."))}</div>'
            )
            if st.button(_t("home_scan_btn", "Start a scan"), key="home_start_scan", use_container_width=False):
                clear_scan_buffers()
                _go(SCREEN_ADD_PHOTOS)
        with c_icon:
            st.html(f'<div style="text-align:right;color:#FFFFFF;opacity:0.9;padding-top:10px">{ICON_DOC_SVG}</div>')

    if st.button(_t("home_sample_btn", "Try the sample report (synthetic demo)"), key="home_try_sample", use_container_width=False):
        _open_sample_demo()

    st.html(f'<h2 class="agri-h2" style="margin-top:26px">{escape(_t("home_recent", "Recent scans"))}</h2>')
    entries = search_scan_history(db_path=history_path(), limit=3)
    if not entries:
        with st.container(border=True):
            st.html(f'<div class="agri-body">{escape(_t("home_empty", "No scans saved yet. Start a scan or open the sample report above."))}</div>')
    else:
        for entry in entries:
            with st.container(border=True):
                c1, c2 = st.columns([4, 1.4])
                with c1:
                    prod = entry.product_name or "Product name not detected"
                    badge_html = (
                        f' {render_status_chip_html("CONFLICT", _lang())}'
                        if entry.conflicts_detected > 0
                        else ""
                    )
                    st.html(
                        f'<div style="font-weight:800;font-size:17px">{escape(prod)}{badge_html}</div>'
                        f'<div class="agri-small">{escape(entry.product_category.title())} · {escape(entry.scan_date[:10])} · {escape(entry.scan_summary)}</div>'
                    )
                with c2:
                    if st.button("Open", key=f"home_open_{entry.scan_id}", use_container_width=True):
                        loaded = load_scan_by_id(entry.scan_id, db_path=history_path())
                        if loaded:
                            clear_scan_buffers()
                            st.session_state["active_scan"] = loaded
                            st.session_state["is_synthetic_demo"] = loaded.scan_id.startswith("synthetic-")
                            st.session_state["qa_history"] = []
                            _go(SCREEN_REPORT)

    st.html(
        f'<div class="agri-note-bar">'
        f'<strong>{escape(_t("home_wont_do_title", "What this app will not do"))}</strong>'
        '<ul>'
        '<li>Will not calculate, scale, or recommend a spray dose.</li>'
        '<li>Will not pick between conflicting front and back label readings.</li>'
        '<li>Will not replace the printed label or an agricultural officer.</li>'
        '</ul></div>'
    )


def _render_photo_slot(side: str, title: str, subtitle: str) -> None:
    """Upload or optional live camera capture slot for Front or Back photo."""
    has_bytes = bool(st.session_state.get(f"{side}_photo_bytes"))
    cam_key = f"show_cam_{side}"
    with st.container(key=f"drop_{side}"):
        st.html(
            f'<div style="font-weight:800;font-size:17px">{escape(title)}</div>'
            f'<div class="agri-small" style="margin-bottom:8px">{escape(subtitle)}</div>'
        )
        uploaded = st.file_uploader(
            _t("scan_choose_file", "Choose photo or PDF"),
            type=["png", "jpg", "jpeg", "webp", "pdf"],
            key=f"uploader_{side}",
            label_visibility="collapsed",
        )
        if uploaded is not None:
            raw = uploaded.getvalue()
            if raw != st.session_state.get(f"{side}_photo_bytes") or uploaded.name != st.session_state.get(f"{side}_photo_name"):
                st.session_state[f"{side}_photo_bytes"] = raw
                st.session_state[f"{side}_photo_name"] = uploaded.name
                st.session_state[f"{side}_photo_source"] = "upload"
                st.session_state[f"{side}_rotation"] = 0
                _run_quality_for_side(side)
                has_bytes = True

        use_cam = st.checkbox(_t("scan_take_photo", "Use camera instead"), key=cam_key)
        if use_cam:
            cam_pic = st.camera_input("Camera", key=f"cam_{side}", label_visibility="collapsed")
            if cam_pic is not None:
                raw = cam_pic.getvalue()
                if raw != st.session_state.get(f"{side}_photo_bytes"):
                    st.session_state[f"{side}_photo_bytes"] = raw
                    st.session_state[f"{side}_photo_name"] = f"{side}_camera.jpg"
                    st.session_state[f"{side}_photo_source"] = "camera"
                    st.session_state[f"{side}_rotation"] = 0
                    _run_quality_for_side(side)
                    has_bytes = True

        if has_bytes:
            fname = str(st.session_state.get(f"{side}_photo_name", ""))
            st.html(f'<div class="agri-small"><strong>Loaded:</strong> {escape(fname)}</div>')
            thumb = _image_bytes_to_thumb_png(
                st.session_state[f"{side}_photo_bytes"],
                fname,
                int(st.session_state.get(f"{side}_rotation", 0)),
                max_w=360,
            )
            if thumb:
                st.image(thumb, use_container_width=True)
            if st.button("Remove photo", key=f"drop_rm_{side}", use_container_width=True):
                st.session_state[f"{side}_photo_bytes"] = None
                st.session_state[f"{side}_photo_name"] = ""
                st.session_state[f"{side}_quality"] = None
                st.session_state[f"{side}_quality_error"] = None
                st.rerun()


def render_add_photos_screen() -> None:
    """06_add_photos: Step 1 of 4 — choose category, add front (+ optional back)."""
    _render_steps(0)
    st.html(
        f'<h1 class="agri-h1">{escape(_t("scan_add_heading", "Add label photos"))}</h1>'
        f'<p class="agri-lead">{escape(_t("scan_formats_note", "JPG, PNG, WEBP, or PDF up to 15 MB. Kept in memory only."))}</p>'
    )

    st.html(f'<div class="agri-label">{escape(_t("scan_product_type", "Product type"))}</div>')
    cat = str(st.session_state.get("product_category", "pesticide"))
    with st.container(key="cat_switch"):
        c1, c2 = st.columns(2)
        with c1:
            if st.button("Pesticide", key="cat_pest", type="primary" if cat == "pesticide" else "secondary", use_container_width=True):
                st.session_state["product_category"] = "pesticide"
                st.rerun()
        with c2:
            if st.button("Fertilizer", key="cat_fert", type="primary" if cat == "fertilizer" else "secondary", use_container_width=True):
                st.session_state["product_category"] = "fertilizer"
                st.rerun()

    st.write("")
    c_front, c_back = st.columns(2)
    with c_front:
        _render_photo_slot("front", _t("scan_front_title", "Front of label"), _t("scan_front_sub", "Required — product name and active ingredient"))
    with c_back:
        _render_photo_slot("back", _t("scan_back_title", "Back of label (optional)"), _t("scan_back_sub", "Helps catch conflicts with the front"))

    st.html(
        f'<div class="agri-note-bar"><strong>{escape(_t("scan_tips_title", "Quick photo tips"))}</strong>'
        '<ul>'
        f'<li>{escape(_t("scan_tip_1", "Stand in shade or even daylight so glossy plastic does not glare."))}</li>'
        f'<li>{escape(_t("scan_tip_2", "Hold flat and keep all four label edges inside the frame."))}</li>'
        f'<li>{escape(_t("scan_tip_3", "Add the back panel whenever possible to flag front/back conflicts."))}</li>'
        '</ul></div>'
    )

    def _go_check_photos() -> None:
        _run_quality_for_side("front")
        if st.session_state.get("back_photo_bytes"):
            _run_quality_for_side("back")
        st.session_state["screen"] = SCREEN_CHECK_PHOTOS

    has_front = bool(st.session_state.get("front_photo_bytes"))
    st.button(
        "Next: Check photos",
        key="add_next_check",
        type="primary",
        disabled=not has_front,
        on_click=_go_check_photos,
        use_container_width=True,
    )


def _render_check_card(side: str, title: str) -> bool:
    raw = st.session_state.get(f"{side}_photo_bytes")
    if not raw:
        return True
    fname = str(st.session_state.get(f"{side}_photo_name", f"{side}.jpg"))
    rot = int(st.session_state.get(f"{side}_rotation", 0))
    if st.session_state.get(f"{side}_quality") is None and not st.session_state.get(f"{side}_quality_error"):
        _run_quality_for_side(side)
    q = st.session_state.get(f"{side}_quality")
    q_err = st.session_state.get(f"{side}_quality_error")
    issues = _quality_issues(q)
    if q_err:
        issues.append(str(q_err))
    is_bad = bool(issues)

    with st.container(key=f"shot_{side}_{'bad' if is_bad else 'ok'}"):
        st.html(
            f'<div class="agri-row-head">'
            f'<span style="font-weight:800;font-size:17px">{escape(title)}</span>'
            + (
                render_status_chip_html("UNREADABLE", _lang())
                if is_bad
                else render_status_chip_html("READ_OK", _lang())
            )
            + '</div>'
        )
        thumb = _image_bytes_to_thumb_png(raw, fname, rot, max_w=540)
        if thumb:
            st.image(thumb, use_container_width=True)
        else:
            st.html(f'<div class="agri-small">{escape(fname)}</div>')

        if is_bad:
            li = "".join(f"<li>{escape(msg)}</li>" for msg in issues)
            st.html(f'<div class="agri-warn-strip" style="margin:6px 0"><ul>{li}</ul></div>')
        else:
            st.html('<div class="agri-small">Preliminary check found no major blur, glare, or darkness warnings.</div>')

        with st.container(key=f"photo_actions_{side}"):
            b1, b2, b3 = st.columns(3)
            with b1:
                if st.button(_t("check_rotate", "Rotate 90°"), key=f"rot_{side}", use_container_width=True):
                    st.session_state[f"{side}_rotation"] = (rot + 90) % 360
                    _run_quality_for_side(side)
                    st.rerun()
            with b2:
                if st.button(_t("check_retake", "Retake"), key=f"retake_{side}", use_container_width=True):
                    st.session_state["retake_side"] = side
                    _go(SCREEN_RETAKE)
            with b3:
                if st.button(_t("check_remove", "Remove"), key=f"rm_{side}", use_container_width=True):
                    st.session_state[f"{side}_photo_bytes"] = None
                    st.session_state[f"{side}_photo_name"] = ""
                    st.session_state[f"{side}_quality"] = None
                    st.session_state[f"{side}_quality_error"] = None
                    st.rerun()
    return not is_bad


def render_check_photos_screen() -> None:
    """07_check_photos: Step 2 of 4 — inspect preliminary photo quality before OCR."""
    if not st.session_state.get("front_photo_bytes"):
        _go(SCREEN_ADD_PHOTOS)
        return
    _render_steps(1)
    st.html(f'<h1 class="agri-h1">{escape(_t("check_heading", "Check your photos"))}</h1>')

    has_back = bool(st.session_state.get("back_photo_bytes"))
    if has_back:
        c1, c2 = st.columns(2)
        with c1:
            front_ok = _render_check_card("front", _t("scan_front_title", "Front of label"))
        with c2:
            back_ok = _render_check_card("back", "Back of label")
    else:
        front_ok = _render_check_card("front", _t("scan_front_title", "Front of label"))
        back_ok = True

    if not front_ok or not back_ok:
        st.html(
            '<div class="agri-small" style="margin:8px 0">'
            'One or more photos triggered a preliminary quality warning. You may retake it for clearer reading, '
            'or proceed anyway and double-check the printed bottle.</div>'
        )

    st.write("")
    with st.container(key="check_main_actions"):
        def _start_reading() -> None:
            st.session_state["reading_stage"] = 0
            st.session_state["reading_error"] = None
            st.session_state["reading_cancel_requested"] = False
            st.session_state["screen"] = SCREEN_READING

        def _reset_photos() -> None:
            clear_scan_buffers()
            st.session_state["screen"] = SCREEN_ADD_PHOTOS

        a1, a2 = st.columns([2, 1])
        with a1:
            st.button(
                _t("check_read_btn", "Read the label"),
                key="check_run_ocr",
                type="primary",
                on_click=_start_reading,
                use_container_width=True,
            )
        with a2:
            st.button(
                _t("check_start_again", "Start again"),
                key="check_reset",
                on_click=_reset_photos,
                use_container_width=True,
            )


def render_retake_screen() -> None:
    """08_retake: Focused retake guide for one flagged label photo."""
    side = str(st.session_state.get("retake_side") or "front")
    q = st.session_state.get(f"{side}_quality")
    issues = _quality_issues(q)
    err = st.session_state.get(f"{side}_quality_error")
    if err:
        issues.append(str(err))

    reason = " ".join(issues) if issues else "This photo may be hard to read clearly."
    st.html(
        f'<div class="agri-retake-alert" role="alert">'
        f'{WARN_TRIANGLE_SVG}'
        f'<div><strong>Please retake the {escape(side)} photo</strong><p>{escape(reason)}</p></div>'
        f'</div>'
        f'<div class="agri-note-bar"><strong>{escape(_t("photo_guide_title", "How to take a clear photo"))}</strong>'
        '<ul>'
        f'<li>{escape(_t("photo_guide_1", "Move into bright, indirect daylight without shadows."))}</li>'
        f'<li>{escape(_t("photo_guide_2", "Wipe condensation or dust off the bottle and camera lens."))}</li>'
        f'<li>{escape(_t("photo_guide_3", "Tilt slightly if glossy foil reflects glare."))}</li>'
        f'<li>{escape(_t("photo_guide_4", "Fill the frame with the label text so letters stay sharp."))}</li>'
        f'<li>{escape(_t("photo_guide_5", "Rest elbows on a table to avoid camera shake."))}</li>'
        '</ul></div>'
    )

    new_up = st.file_uploader(
        f"Upload a clearer {side} photo",
        type=["png", "jpg", "jpeg", "webp", "pdf"],
        key=f"retake_up_{side}",
    )
    if new_up is not None:
        st.session_state[f"{side}_photo_bytes"] = new_up.getvalue()
        st.session_state[f"{side}_photo_name"] = new_up.name
        st.session_state[f"{side}_rotation"] = 0
        _run_quality_for_side(side)
        _go(SCREEN_CHECK_PHOTOS)

    if st.checkbox("Use camera to retake", key=f"retake_cam_toggle_{side}"):
        cam = st.camera_input("Retake camera", key=f"retake_cam_{side}", label_visibility="collapsed")
        if cam is not None:
            st.session_state[f"{side}_photo_bytes"] = cam.getvalue()
            st.session_state[f"{side}_photo_name"] = f"{side}_retake.jpg"
            st.session_state[f"{side}_rotation"] = 0
            _run_quality_for_side(side)
            _go(SCREEN_CHECK_PHOTOS)

    c1, c2 = st.columns(2)
    with c1:
        if st.button("Back to check photos", key="retake_back", use_container_width=True):
            _go(SCREEN_CHECK_PHOTOS)
    with c2:
        if st.button("Keep current photo anyway", key="retake_keep", use_container_width=True):
            _go(SCREEN_CHECK_PHOTOS)


def render_reading_screen() -> None:
    """09_reading: Step 3 of 4 — offline Tesseract OCR + evidence clipping."""
    _render_steps(2)
    front_bytes = st.session_state.get("front_photo_bytes")
    if not front_bytes:
        _go(SCREEN_ADD_PHOTOS)
        return

    st.html(
        f'<div style="text-align:center">'
        f'<h1 class="agri-h1">{escape(_t("reading_heading", "Reading your label offline"))}</h1>'
        f'<p class="agri-lead">{escape(_t("reading_sub", "Tesseract runs locally on this device. No image leaves your computer."))}</p>'
        f'</div>'
    )

    diag = get_tesseract_diagnostics()
    if not diag.executable_found:
        st.html(
            '<div class="agri-retake-alert">'
            f'{WARN_TRIANGLE_SVG}'
            '<div><strong>Tesseract OCR is not installed on this device</strong>'
            '<p>Real photo OCR requires local Tesseract. Check <strong>Settings &gt; For developers</strong> '
            'for setup details, or open the synthetic sample report to explore the interface.</p></div>'
            '</div>'
        )
        c1, c2, c3 = st.columns(3)
        with c1:
            if st.button("Open sample report", key="read_demo_fallback", type="primary", use_container_width=True):
                _open_sample_demo()
        with c2:
            if st.button("Open Settings", key="read_settings_fallback", use_container_width=True):
                _go(SCREEN_SETTINGS)
        with c3:
            if st.button("Back to photos", key="read_back_fallback", use_container_width=True):
                _go(SCREEN_CHECK_PHOTOS)
        return

    steps_placeholder = st.empty()

    def _draw_progress(active_step: int, status_msg: str) -> None:
        names = [
            "Checking image quality",
            "Reading text from front label",
            "Reading back label & aligning pages",
            "Extracting core safety fields",
            "Mapping evidence boxes & saving report",
        ]
        items = []
        for idx, name in enumerate(names):
            cls = "done" if idx < active_step else "now" if idx == active_step else ""
            items.append(f'<li class="{cls}">{escape(name)}</li>')
        steps_placeholder.html(
            f'<ul class="agri-prog">{"".join(items)}</ul>'
            f'<p class="agri-small" style="text-align:center">{escape(status_msg)}</p>'
        )

    if st.button(_t("reading_cancel", "Cancel scan"), key="reading_cancel_btn", use_container_width=False):
        st.session_state["reading_cancel_requested"] = True
        _go(SCREEN_CHECK_PHOTOS)
        return

    _draw_progress(0, "Starting offline scan...")
    cat_str = str(st.session_state.get("product_category", "pesticide"))
    cat = ProductCategory.FERTILIZER if cat_str == "fertilizer" else ProductCategory.PESTICIDE

    def _cb(step: int, total: int, message: str) -> None:
        mapped = min(4, max(0, int(round((step / max(1, total)) * 4))))
        _draw_progress(mapped, message)

    try:
        out = run_label_scan(
            front_bytes=front_bytes,
            front_filename=str(st.session_state.get("front_photo_name", "front.jpg")),
            category=cat,
            language=_lang(),
            ocr_langs=("eng",),
            back_bytes=st.session_state.get("back_photo_bytes"),
            back_filename=st.session_state.get("back_photo_name") or None,
            front_rotation_deg=int(st.session_state.get("front_rotation", 0)),
            back_rotation_deg=int(st.session_state.get("back_rotation", 0)),
            progress_callback=_cb,
        )
        clips = build_evidence_clips(out.scan_result, out.images_by_id, is_synthetic=False)
        st.session_state["active_scan"] = out.scan_result
        st.session_state["evidence_clips"] = clips
        st.session_state["is_synthetic_demo"] = False
        st.session_state["qa_history"] = []
        insert_scan_summary(out.scan_result, db_path=history_path())
        # Drop raw uploaded bytes once evidence clips are captured in memory? Keep clips only.
        _go(SCREEN_REPORT)
    except Exception as exc:
        st.html(
            f'<div class="agri-retake-alert">{WARN_TRIANGLE_SVG}'
            f'<div><strong>Could not complete scan</strong><p>{escape(str(exc))}</p></div></div>'
        )
        if st.button("Back to check photos", key="read_err_back", use_container_width=True):
            _go(SCREEN_CHECK_PHOTOS)


def _render_report_field_row(
    fname: str,
    field: Optional[ExtractedField],
    scan: LabelScanResult,
    clips: Dict[str, Dict[str, object]],
    *,
    is_synthetic: bool,
) -> None:
    label = _field_label(fname)
    status_val = field.status.value if field else FieldStatus.NOT_DETECTED.value
    clip_entry = None if is_synthetic else clips.get(fname)

    # Special amber verbatim Dose box
    if fname == "dose_instruction":
        val_txt = field.value if field and field.value else "No value shown. Check the printed label."
        quote_html = (
            f'<div class="agri-quote">&ldquo;{escape(field.source_quotation)}&rdquo;</div>'
            if field and field.source_quotation
            else ""
        )
        st.html(
            f'<div class="agri-dose-box">'
            f'<div class="agri-row-head">'
            f'<span class="agri-row-label">{escape(_t("report_dose_title", "Dose, exactly as printed"))}</span>'
            f'{render_status_chip_html(status_val, _lang())}'
            f'</div>'
            f'<div class="agri-dose-val">{escape(val_txt)}</div>'
            f'{quote_html}'
            f'<div class="agri-must" style="color:#B3261E">{escape(VERBATIM_DOSE_WARNING)}</div>'
            f'</div>'
        )
        if field is not None:
            with st.container(key=f"ev_link_wrap_{fname}"):
                if field.status == FieldStatus.CONFLICT or field.candidate_values:
                    if st.button("Compare front and back", key=f"ev_btn_{fname}"):
                        show_conflict_dialog(label, field, scan, _lang())
                else:
                    if st.button(_t("report_tap_evidence", "Where did this come from?"), key=f"ev_btn_{fname}"):
                        show_evidence_dialog(label, field, scan, clip_entry, _lang(), is_synthetic=is_synthetic)
        return

    with st.container(border=True):
        st.html(
            f'<div class="agri-row-head">'
            f'<span class="agri-row-label">{escape(label)}</span>'
            f'{render_status_chip_html(status_val, _lang())}'
            f'</div>'
        )

        # Conflict row — ALWAYS show all candidates side-by-side, NO crop, never pick one!
        if field is not None and (field.status == FieldStatus.CONFLICT or field.candidate_values):
            with st.container(key="conflict_pair"):
                cands = field.candidate_values
                if cands:
                    cols = st.columns(min(2, len(cands)))
                    for idx, cand in enumerate(cands):
                        with cols[idx % len(cols)]:
                            src = _human_source(cand.source_image_id, cand.source_page, scan) or "Label"
                            q_html = (
                                f'<div class="agri-quote">&ldquo;{escape(cand.source_quotation)}&rdquo;</div>'
                                if cand.source_quotation
                                else ""
                            )
                            st.html(
                                f'<div class="agri-ab-card">'
                                f'<div class="agri-small"><strong>{escape(src)}</strong></div>'
                                f'<div class="agri-ab-val">{escape(cand.value)}</div>'
                                f'{q_html}'
                                f'</div>'
                            )
            st.html(f'<div class="agri-must">{escape(_t("report_conflict_note", "The app does not choose between conflicting values. Check the physical bottle."))}</div>')
            if st.button("Compare front and back", key=f"ev_btn_{fname}"):
                show_conflict_dialog(label, field, scan, _lang())
            return

        # Normal value / not detected row
        if field is not None and field.value:
            st.html(f'<div class="agri-row-value">{escape(field.value)}</div>')
            clip_png = clip_entry.get("clip_png") if clip_entry else None
            if not is_synthetic and isinstance(clip_png, (bytes, bytearray)) and clip_png:
                st.image(bytes(clip_png), width=360)
                src_txt = _human_source(field.source_image_id, field.source_page, scan)
                if src_txt:
                    st.html(f'<div class="agri-small">{escape(src_txt)}</div>')
            elif field.source_quotation:
                src_txt = _human_source(field.source_image_id, field.source_page, scan)
                st.html(
                    f'<div class="agri-quote">&ldquo;{escape(field.source_quotation)}&rdquo;</div>'
                    + (f'<div class="agri-small">{escape(src_txt)}</div>' if src_txt else "")
                )
        else:
            msg = (
                "Not detected by scan. Check the printed label."
                if status_val == FieldStatus.NOT_DETECTED.value
                else "No value shown. Check the printed label."
            )
            st.html(f'<div class="agri-body" style="color:#44546A">{escape(msg)}</div>')

        if fname == "do_not_mix":
            st.html(f'<div class="agri-must">{escape(MIXING_DISCLAIMER)}</div>')
        elif is_synthetic and field is not None and field.status == FieldStatus.READ_OK:
            st.html('<div class="agri-small">Matches pre-transcribed sample text; live OCR was bypassed.</div>')

        if field is not None:
            if st.button(_t("report_tap_evidence", "Where did this come from?"), key=f"ev_btn_{fname}"):
                show_evidence_dialog(label, field, scan, clip_entry, _lang(), is_synthetic=is_synthetic)


def render_report_screen() -> None:
    """10_report: Spec section 6 ordered report + sticky desktop rail + mobile dock."""
    scan: Optional[LabelScanResult] = st.session_state.get("active_scan")
    if scan is None:
        st.html(
            f'<h1 class="agri-h1">{escape(_t("report_heading", "Safety report"))}</h1>'
            '<p class="agri-lead">No active report is open right now.</p>'
        )
        c1, c2 = st.columns(2)
        with c1:
            if st.button("Start a scan", key="norep_scan", type="primary", use_container_width=True):
                clear_scan_buffers()
                _go(SCREEN_ADD_PHOTOS)
        with c2:
            if st.button("Try sample report", key="norep_demo", use_container_width=True):
                _open_sample_demo()
        return

    is_synthetic = bool(st.session_state.get("is_synthetic_demo") or scan.scan_id.startswith("synthetic-"))
    clips: Dict[str, Dict[str, object]] = {} if is_synthetic else st.session_state.get("evidence_clips", {})

    # Collect fields to check on bottle (every displayed non-READ_OK / non-NOT_APPLICABLE field)
    ordered_sections: List[Tuple[str, str, List[str]]] = []
    seen_fields: set[str] = {"product_name"}
    for sec_id, title_key, keys in _REPORT_SECTIONS:
        sec_keys: List[str] = []
        for fname in keys:
            seen_fields.add(fname)
            fobj = scan.fields.get(fname)
            if fobj is None:
                if fname == "npk_grade" and scan.product_category != ProductCategory.FERTILIZER:
                    continue
                if fname in ("composition", "concentration", "product_type"):
                    continue
                if fname == "expiry_date" and scan.product_category != ProductCategory.PESTICIDE:
                    continue
            if fobj is not None and fobj.status == FieldStatus.NOT_APPLICABLE:
                continue
            sec_keys.append(fname)
        if sec_keys:
            ordered_sections.append((sec_id, _t(title_key, sec_id.title()), sec_keys))

    extras = [
        fn
        for fn, fobj in scan.fields.items()
        if fn not in seen_fields and fobj.status != FieldStatus.NOT_APPLICABLE
    ]
    if extras:
        ordered_sections.append(("extra", "Other printed details", extras))

    check_list: List[Tuple[str, str]] = []
    for _sid, _stitle, keys in ordered_sections:
        for fname in keys:
            fobj = scan.fields.get(fname)
            st_val = fobj.status.value if fobj else FieldStatus.NOT_DETECTED.value
            if st_val not in (FieldStatus.READ_OK.value, FieldStatus.NOT_APPLICABLE.value):
                check_list.append((_field_label(fname), _t(f"status_chip_{st_val}", st_val)))

    col_main, col_rail = st.columns([2.6, 1])

    with col_main:
        if is_synthetic:
            st.html(
                '<div class="agri-retake-alert">'
                f'{WARN_TRIANGLE_SVG}'
                '<div><strong>Synthetic demonstration — not a real product</strong>'
                '<p>Pre-transcribed sample text; live OCR was bypassed. No bounding boxes, clips, or confidence scores are shown.</p></div>'
                '</div>'
            )

        prod_field = scan.fields.get("product_name")
        prod_title = prod_field.value if prod_field and prod_field.value else "Product name not detected"
        sides = []
        if any(s.side == "front" for s in scan.source_images):
            sides.append("front")
        if any(s.side == "back" for s in scan.source_images):
            sides.append("back")
        subtitle = (
            f"{scan.product_category.value.title()} category · "
            f"{scan.created_at[:10]} · "
            f"Source: {' and '.join(sides) if sides else 'label text'} · "
            f"Conflicts: {scan.conflicts_detected}"
        )
        st.html(
            f'<h1 class="agri-h1">{escape(prod_title)}</h1>'
            f'<p class="agri-small" style="margin-bottom:8px">{escape(subtitle)}</p>'
        )

        if scan.warnings:
            for warn in scan.warnings:
                if is_synthetic and "synthetic" in warn.lower():
                    continue
                st.html(f'<div class="agri-warn-strip">{WARN_TRIANGLE_SVG}<div>{escape(warn)}</div></div>')

        if check_list:
            items_html = "".join(
                f'<div class="agri-check-item"><strong>{escape(lbl)}:</strong> {escape(stxt.lower())}</div>'
                for lbl, stxt in check_list
            )
            st.html(
                f'<div class="agri-check-box">'
                f'<div class="agri-check-title">{WARN_TRIANGLE_SVG} Check these on the bottle ({len(check_list)})</div>'
                f'{items_html}'
                f'</div>'
            )

        for sec_id, sec_title, keys in ordered_sections:
            st.html(f'<div id="sec-{escape(sec_id)}"></div><h2 class="agri-h2" style="margin-top:20px">{escape(sec_title)}</h2>')
            for fname in keys:
                _render_report_field_row(fname, scan.fields.get(fname), scan, clips, is_synthetic=is_synthetic)

        with st.expander(_t("report_raw_text", "Show raw text read from photo"), expanded=False):
            st.text_area(
                "Raw OCR text (untrusted, read-only)",
                value=scan.raw_ocr_text or "(No raw OCR text captured.)",
                height=200,
                disabled=True,
                key="report_raw_ocr_box",
            )

        read_note = (
            "Matches pre-transcribed sample text; live OCR was bypassed."
            if is_synthetic
            else READ_OK_DISCLAIMER
        )
        st.html(
            f'<div class="agri-small" style="margin-top:16px">'
            f'<strong>About this report.</strong> {escape(read_note)} '
            '"Not detected by scan" does not mean the text is missing from the printed label. '
            f'{escape(get_review_status_note(_lang()))} '
            'Not an official agricultural safety certificate.'
            f'</div>'
        )

    with col_rail:
        with st.container(key="report_actions"):
            with st.container(border=True):
                if st.button(_t("report_download_pdf", "Download PDF report"), key="rail_pdf_btn", type="primary", use_container_width=True):
                    _prepare_pdf_screen(scan, SCREEN_REPORT)
                if st.button(_t("report_listen_btn", "Listen offline"), key="rail_listen_btn", use_container_width=True):
                    st.session_state["active_dialog"] = "listen"
                    st.rerun()
                if st.button(_t("report_ask_btn", "Ask a question"), key="rail_ask_btn", use_container_width=True):
                    _go(SCREEN_ASK)
                if st.button(_t("report_scan_another", "Scan another label"), key="rail_scan_new", use_container_width=True):
                    clear_scan_buffers()
                    _go(SCREEN_ADD_PHOTOS)

                jumps = "".join(
                    f'<a href="#sec-{escape(sid)}">{escape(stitle)}</a>'
                    for sid, stitle, _k in ordered_sections
                )
                st.html(f'<div class="st-key-report_section_jumps" style="margin-top:10px">{jumps}</div>')

    # Mobile sticky Report action dock above bottom 5-tab bar (<= 700 px via CSS)
    with st.container(key="mobile_report_dock"):
        d1, d2 = st.columns([1, 2])
        with d1:
            if st.button(_t("report_listen_short", "Listen"), key="mdock_listen", use_container_width=True):
                st.session_state["active_dialog"] = "listen"
                st.rerun()
        with d2:
            if st.button(_t("report_download_pdf_short", "Download PDF"), key="mdock_pdf", type="primary", use_container_width=True):
                _prepare_pdf_screen(scan, SCREEN_REPORT)


def render_ask_screen() -> None:
    """13_ask: Offline rule-based Q&A with 6 quick chips and red refusal cards."""
    scan: Optional[LabelScanResult] = st.session_state.get("active_scan")
    st.html(
        f'<h1 class="agri-h1">{escape(_t("ask_heading", "Ask about this label"))}</h1>'
        f'<p class="agri-lead">{escape(_t("ask_sub", "Answers come strictly from the scanned text using offline rules. No dose calculations."))}</p>'
    )
    if scan is None:
        with st.container(border=True):
            st.html(f'<div class="agri-body">{escape(_t("ask_empty", "Open a scan report first so questions can reference its text."))}</div>')
            c1, c2 = st.columns(2)
            with c1:
                if st.button("Open sample report", key="ask_open_demo", type="primary", use_container_width=True):
                    _open_sample_demo()
            with c2:
                if st.button("Go to History", key="ask_go_hist", use_container_width=True):
                    _go(SCREEN_HISTORY)
        return

    chips = [
        ("active", _t("qa_chip_active", "Active ingredient"), "What is the active ingredient?"),
        ("wait", _t("qa_chip_waiting", "Waiting period"), "What is the waiting period?"),
        ("ppe", _t("qa_chip_ppe", "Protective gear"), "What protective equipment is listed?"),
        ("aid", _t("qa_chip_first_aid", "First aid"), "What are the first aid instructions?"),
        ("mix", _t("qa_chip_mixing", "Mixing"), "Can I mix this with other products?"),
        ("store", _t("qa_chip_storage", "Storage"), "How should this be stored?"),
    ]
    queued_q: Optional[str] = None
    with st.container(key="ask_chips"):
        c1, c2, c3 = st.columns(3)
        for idx, (cid, lbl, qtxt) in enumerate(chips):
            with (c1, c2, c3)[idx % 3]:
                if st.button(lbl, key=f"ask_chip_{cid}", use_container_width=True):
                    queued_q = qtxt

    with st.form("ask_form", clear_on_submit=True):
        typed = st.text_input(
            _t("qa_input_label", "Your question"),
            placeholder=_t("ask_input_placeholder", "Ask about waiting period, safety gear, mixing, or storage..."),
            label_visibility="collapsed",
        )
        fc1, fc2 = st.columns([3, 1])
        with fc1:
            submitted = st.form_submit_button(_t("ask_send", "Ask"), type="primary", use_container_width=True)
        with fc2:
            cleared = st.form_submit_button(_t("ask_clear", "Clear chat"), use_container_width=True)

    if cleared:
        st.session_state["qa_history"] = []
        st.rerun()

    question = queued_q or (typed.strip() if submitted and typed.strip() else None)
    if question:
        resp = answer_label_question(question, scan, ui_language=_lang())
        hist = list(st.session_state.get("qa_history", []))
        hist.append({"q": question, "r": resp})
        st.session_state["qa_history"] = hist

    history = list(st.session_state.get("qa_history", []))
    dose_field = scan.fields.get("dose_instruction")
    for item in history:
        q_txt = str(item["q"])
        resp = item["r"]
        st.html(f'<div class="agri-chat-me">{escape(q_txt)}</div>')
        is_refusal = bool(getattr(resp, "refused", False))
        ans_txt = str(getattr(resp, "answer", ""))
        quote = getattr(resp, "source_quotation", None)
        status = getattr(resp, "status", None)
        status_str = status.value if hasattr(status, "value") else str(status or "")
        cls = "agri-chat-bot refuse" if is_refusal else "agri-chat-bot"
        head = (
            f'<div class="agri-chat-refuse-head">{WARN_TRIANGLE_SVG}<span>Refused for safety</span></div>'
            if is_refusal
            else (
                f'<div style="margin-bottom:6px">{render_status_chip_html(status_str, _lang())}</div>'
                if status_str in ("READ_OK", "CONFLICT", "AMBIGUOUS", "UNREADABLE", "NOT_DETECTED")
                else ""
            )
        )
        q_html = f'<div class="agri-quote">&ldquo;{escape(str(quote))}&rdquo;</div>' if quote else ""
        if is_refusal and not quote and dose_field and dose_field.value and dose_field.source_quotation:
            if any(w in q_txt.lower() for w in ("dose", "dosage", "much", "spray", "mix", "litre", "liter", "acre", "ml")):
                q_html = (
                    f'<div class="agri-small" style="margin-top:6px"><strong>Dose printed on label (verbatim):</strong></div>'
                    f'<div class="agri-quote">&ldquo;{escape(dose_field.source_quotation)}&rdquo;</div>'
                )
        warn_html = ""
        for w in getattr(resp, "warnings", []) or []:
            warn_html += f'<div class="agri-small" style="color:#8A4B00;margin-top:4px">{escape(str(w))}</div>'
        st.html(f'<div class="{cls}">{head}<div>{escape(ans_txt)}</div>{q_html}{warn_html}</div>')


def render_history_screen() -> None:
    """14_history: Search, category/date filter, Open/PDF/Delete, privacy notice."""
    is_guest = st.session_state.get("auth_mode") == "guest"
    st.html(
        f'<h1 class="agri-h1">{escape(_t("history_heading_new", "Saved scan history"))}</h1>'
        f'<p class="agri-small">{escape(_t("history_privacy_note", "Photos are never stored in history. Only extracted report text is saved."))}'
        + (" (Temporary guest storage — wiped when session ends.)" if is_guest else "")
        + '</p>'
    )

    st.session_state.setdefault("history_query", "")
    st.session_state.setdefault("history_date", "")
    c_q, c_d = st.columns([2.2, 1])
    with c_q:
        q = st.text_input(
            "Search product name",
            placeholder=_t("history_search_placeholder", "Search by product name..."),
            label_visibility="collapsed",
            key="history_query",
        )
    with c_d:
        date_filter = st.text_input(
            "Date (YYYY-MM-DD)",
            placeholder="YYYY-MM-DD",
            label_visibility="collapsed",
            key="history_date",
        )

    cat = str(st.session_state.get("history_category", "all"))
    with st.container(key="hist_cat_switch"):
        b1, b2, b3 = st.columns(3)
        for col, code, lbl in ((b1, "all", "All"), (b2, "pesticide", "Pesticide"), (b3, "fertilizer", "Fertilizer")):
            with col:
                if st.button(lbl, key=f"hcat_{code}", type="primary" if cat == code else "secondary", use_container_width=True):
                    st.session_state["history_category"] = code
                    st.rerun()

    entries = search_scan_history(
        query=q,
        category=cat,
        date_prefix=date_filter,
        db_path=history_path(),
        limit=50,
    )

    if q or date_filter or cat != "all":
        def _clear_hist() -> None:
            st.session_state["history_query"] = ""
            st.session_state["history_category"] = "all"
            st.session_state["history_date"] = ""

        st.button(_t("history_clear_filters", "Clear filters"), key="hist_clear_filters", on_click=_clear_hist)

    st.write("")
    if not entries:
        with st.container(border=True):
            msg = (
                _t("history_no_match", "No saved scans match those filters.")
                if (q or date_filter or cat != "all")
                else _t("history_empty", "No scans saved yet.")
            )
            st.html(f'<div class="agri-body">{escape(msg)}</div>')
    else:
        for entry in entries:
            with st.container(border=True):
                c_info, c_open, c_pdf, c_del = st.columns([3.5, 1, 1, 0.7])
                with c_info:
                    prod = entry.product_name or "Product name not detected"
                    badge = (
                        f' {render_status_chip_html("CONFLICT", _lang())}'
                        if entry.conflicts_detected > 0
                        else ""
                    )
                    st.html(
                        f'<div style="font-weight:800;font-size:16.5px">{escape(prod)}{badge}</div>'
                        f'<div class="agri-small">{escape(entry.product_category.title())} · {escape(entry.scan_date[:10])} · {escape(entry.scan_summary)}</div>'
                    )
                with c_open:
                    if st.button("Open", key=f"h_open_{entry.scan_id}", use_container_width=True):
                        loaded = load_scan_by_id(entry.scan_id, db_path=history_path())
                        if loaded:
                            clear_scan_buffers()
                            st.session_state["active_scan"] = loaded
                            st.session_state["is_synthetic_demo"] = loaded.scan_id.startswith("synthetic-")
                            st.session_state["qa_history"] = []
                            _go(SCREEN_REPORT)
                with c_pdf:
                    if st.button("PDF", key=f"h_pdf_{entry.scan_id}", use_container_width=True):
                        loaded = load_scan_by_id(entry.scan_id, db_path=history_path())
                        if loaded:
                            _prepare_pdf_screen(loaded, SCREEN_HISTORY)
                with c_del:
                    if st.button("🗑", key=f"h_del_{entry.scan_id}", use_container_width=True, help="Delete scan"):
                        show_delete_scan_dialog(entry.scan_id, entry.product_name or entry.scan_id, history_path())

        with st.container(key="clear_history_btn"):
            if st.button(_t("history_clear_all", "Clear all history"), key="hist_clear_all_btn", use_container_width=False):
                show_clear_history_dialog(history_path(), is_guest)


def render_help_screen() -> None:
    """16_help: Practical guide, status chip legend, and collapsed About project."""
    st.html(f'<h1 class="agri-h1">{escape(_t("help_heading_new", "Help & safety guide"))}</h1>')

    with st.container(border=True):
        st.html(
            '<h2 class="agri-h2">How to use AgriLabel AI</h2>'
            '<ol style="padding-left:20px;line-height:1.65">'
            '<li>Add a clear photo of the <strong>front</strong> label (and <strong>back</strong> if available).</li>'
            '<li>Review the preliminary photo quality check; retake blurry or glared photos.</li>'
            '<li>Inspect the Safety Report — check every item marked unclear, unreadable, conflict, or not detected directly on the bottle.</li>'
            '<li>Download the offline A4 PDF report to share or print for an agricultural officer.</li>'
            '</ol>'
        )

    with st.container(border=True):
        st.html('<h2 class="agri-h2">What the status labels mean</h2>')
        for code, desc in (
            ("READ_OK", "Matches scanned text from your photo. Still verify on the printed label."),
            ("AMBIGUOUS", "Unclear or multiple possible readings. Check the physical bottle carefully."),
            ("UNREADABLE", "Could not be read clearly. Retake the photo in brighter, even light."),
            ("CONFLICT", "Front and back photos gave different readings. The app never picks one."),
            ("NOT_DETECTED", "Not detected by this scan. This does NOT mean it is absent from the label."),
        ):
            st.html(
                f'<div class="agri-kv-row">'
                f'<span>{render_status_chip_html(code, _lang())}</span>'
                f'<span class="agri-kv-val" style="max-width:65%">{escape(desc)}</span>'
                f'</div>'
            )

    with st.container(border=True):
        st.html(
            '<h2 class="agri-h2">Safety boundaries</h2>'
            '<ul style="padding-left:20px;line-height:1.6">'
            '<li>Never calculates, scales, or recommends spray dosages. Dose is shown verbatim as printed.</li>'
            '<li>Never chooses between conflicting readings.</li>'
            '<li>Never uploads photos to any server or paid API.</li>'
            '<li>Reports are <strong>not</strong> official agricultural safety certificates.</li>'
            '</ul>'
        )

    with st.expander("About this project", expanded=False):
        st.html(
            '<div class="agri-body"><strong>AgriLabel AI</strong> — Offline Agricultural Label Safety Reader (Python + Streamlit + Tesseract + PyMuPDF).</div>'
            '<div class="agri-small">AI provider: none (100% deterministic rule-based extraction and Q&amp;A). '
            'Bundled Noto Sans / Devanagari / Kannada fonts load offline with zero web requests. '
            'Local profile PINs are hashed with salted PBKDF2-HMAC-SHA256.</div>'
            f'<div class="agri-small">{escape(get_review_status_note(_lang()))}</div>'
        )


def render_pdf_ready_screen() -> None:
    """17_pdf_ready: Single offline PyMuPDF A4 PDF download screen."""
    pdf_bytes = st.session_state.get("pdf_bytes")
    pdf_name = str(st.session_state.get("pdf_filename") or "AgriLabel_Report.pdf")
    page_count = int(st.session_state.get("pdf_page_count") or 1)
    ret = str(st.session_state.get("pdf_return_screen") or SCREEN_REPORT)

    if not pdf_bytes:
        _go(ret)
        return

    size_kb = max(1, int(round(len(pdf_bytes) / 1024.0)))
    is_synth = bool(st.session_state.get("is_synthetic_demo") or str(st.session_state.get("pdf_scan_id", "")).startswith("synthetic-"))

    with st.container(key="bare_card"):
        st.html(
            f'<h1 class="agri-h1">{escape(_t("pdf_ready_heading", "Your PDF report is ready"))}</h1>'
            f'<div class="agri-file-card">'
            f'<div style="color:#14532D">{ICON_DOC_SVG}</div>'
            f'<div><div style="font-weight:800;font-size:15px">{escape(pdf_name)}</div>'
            f'<div class="agri-small">A4 PDF · {page_count} page{"s" if page_count != 1 else ""} · {size_kb} KB · Built offline</div></div>'
            f'</div>'
            '<div class="agri-warn-strip">'
            f'{WARN_TRIANGLE_SVG}'
            '<div>Not an official agricultural safety certificate. Follow the label and consult an agri officer.'
            + (" <strong>Synthetic demonstration report.</strong>" if is_synth else "")
            + '</div></div>'
        )
        st.download_button(
            _t("report_download_pdf", "Download PDF report"),
            data=pdf_bytes,
            file_name=pdf_name,
            mime="application/pdf",
            type="primary",
            use_container_width=True,
            key="pdf_ready_download_btn",
        )
        st.html(f'<p class="agri-small" style="margin:8px 0">{escape(_t("pdf_ready_note", "This PDF preserves verbatim doses, conflicts, disclaimers, and translation status."))}</p>')
        c1, c2 = st.columns(2)
        with c1:
            if st.button("Back to report", key="pdf_ready_back", use_container_width=True):
                _go(ret)
        with c2:
            if st.button("Home", key="pdf_ready_home", use_container_width=True):
                _go(SCREEN_HOME)


def render_settings_screen() -> None:
    """19_settings: Language, text size, audio, profile/PIN, For developers OCR diagnostics, End session."""
    is_guest = st.session_state.get("auth_mode") == "guest"
    pid = st.session_state.get("active_profile_id")
    pname = "Guest" if is_guest else str(st.session_state.get("active_profile_name") or "Profile")

    st.html(f'<h1 class="agri-h1">{escape(_t("settings_heading", "Settings"))}</h1>')

    with st.container(border=True):
        st.html(f'<h2 class="agri-h2">{escape(_t("settings_screen_lang", "Screen language"))}</h2>')
        _render_lang_selector("settings")
        st.html(f'<p class="agri-small" style="margin-top:8px">{escape(get_review_status_note(_lang()))}</p>')

    with st.container(border=True):
        st.html(f'<h2 class="agri-h2">{escape(_t("settings_text_size", "Text size"))}</h2>')
        cur_scale = float(st.session_state.get("text_scale", 1.0))
        with st.container(key="size_switch"):
            c1, c2, c3 = st.columns(3)
            for col, sc, lbl in ((c1, 1.0, "100%"), (c2, 1.15, "115%"), (c3, 1.30, "130%")):
                with col:
                    if st.button(lbl, key=f"scale_{int(sc*100)}", type="primary" if abs(cur_scale - sc) < 0.01 else "secondary", use_container_width=True):
                        st.session_state["text_scale"] = sc
                        if not is_guest and pid:
                            update_profile_prefs(str(pid), text_scale=sc, base_dir=profiles_base_dir())
                        st.rerun()

    with st.container(border=True):
        st.html(f'<h2 class="agri-h2">{escape(_t("settings_reading_audio", "Reading audio"))}</h2>')
        cur_rate = float(st.session_state.get("audio_rate", 1.0))
        r1, r2, r3 = st.columns(3)
        for col, rate, lbl in ((r1, 0.85, "Slower (0.85×)"), (r2, 1.0, "Normal (1.0×)"), (r3, 1.15, "Faster (1.15×)")):
            with col:
                if st.button(lbl, key=f"rate_{int(rate*100)}", type="primary" if abs(cur_rate - rate) < 0.01 else "secondary", use_container_width=True):
                    st.session_state["audio_rate"] = rate
                    if not is_guest and pid:
                        update_profile_prefs(str(pid), audio_rate=rate, base_dir=profiles_base_dir())
                    st.rerun()
        tdiag = get_tts_diagnostics()
        st.html(
            f'<div class="agri-small" style="margin-top:8px">'
            f'Offline engine: <strong>{escape(tdiag.engine_name)}</strong> · '
            f'Available languages: {escape(", ".join(tdiag.available_languages) or "none detected")}.</div>'
        )

    with st.container(border=True):
        st.html(
            f'<h2 class="agri-h2">{escape(_t("settings_profile", "Profile & session"))}</h2>'
            f'<div class="agri-kv-row"><span>Signed in as</span><span class="agri-kv-val"><strong>{escape(pname)}</strong></span></div>'
        )
        if st.session_state.get("settings_notice"):
            st.success(str(st.session_state.pop("settings_notice")))
        if not is_guest and pid:
            pc1, pc2 = st.columns(2)
            with pc1:
                if st.button("Change 4-digit PIN", key="set_change_pin", use_container_width=True):
                    st.session_state["active_dialog"] = "change_pin"
                    st.rerun()
            with pc2:
                with st.container(key="delete_profile_btn"):
                    if st.button("Delete profile", key="set_delete_prof", use_container_width=True):
                        show_delete_profile_dialog(str(pid), pname)
        else:
            st.html('<div class="agri-small" style="margin-bottom:8px">Guest mode stores temporary history in an ephemeral folder deleted when the session ends.</div>')

        if st.button(_t("end_session", "End session"), key="set_end_session", type="primary", use_container_width=True):
            show_end_session_dialog()

    # Moved OCR diagnostics into Settings > For developers (no JSON download button!).
    with st.expander(_t("settings_developers", "For developers"), expanded=False):
        odiag = get_tesseract_diagnostics()
        st.html(
            '<div class="agri-label">Offline Tesseract OCR Diagnostics</div>'
            f'<div class="agri-kv-row"><span>Executable found</span><span class="agri-kv-val">{escape(str(odiag.executable_found))}</span></div>'
            f'<div class="agri-kv-row"><span>Path</span><span class="agri-kv-val">{escape(odiag.executable_path or "Not found")}</span></div>'
            f'<div class="agri-kv-row"><span>Version</span><span class="agri-kv-val">{escape(odiag.version or "Unavailable")}</span></div>'
            f'<div class="agri-kv-row"><span>Installed languages</span><span class="agri-kv-val">{escape(", ".join(odiag.installed_languages) or "None")}</span></div>'
            f'<div class="agri-kv-row"><span>Missing languages</span><span class="agri-kv-val">{escape(", ".join(odiag.missing_languages) or "None")}</span></div>'
            f'<div class="agri-small" style="margin-top:8px">{escape(odiag.ocr_test_detail)}</div>'
        )
