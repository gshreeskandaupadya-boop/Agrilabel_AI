"""AgriLabel AI — offline agricultural label reading assistant.

Thin Streamlit entry point orchestrating navigation, session state, and
module delegation without embedding extraction, SQL, or safety logic.
"""

from __future__ import annotations

import hashlib
import logging
from typing import Any, Optional, Tuple

import streamlit as st

from agrilabel.database import insert_scan_summary
from agrilabel.explanations import get_phrase
from agrilabel.image_processing import ImageLoadError
from agrilabel.presentation import report_from_ocr, synthetic_demo
from agrilabel.ui.presentation import render_report, render_project_about
from agrilabel.ui.session import history_path
from agrilabel.image_processing.loader import iter_input_bytes
from agrilabel.ocr.scanner import scan_ocr, scan_key
from agrilabel.ui.ocr_workspace import render_ocr_result
from agrilabel.schemas import LabelScanResult, ProductCategory
from agrilabel.tts import get_tts_diagnostics
from agrilabel.ui.components import (
    _inject_theme,
    _render_diagnostics,
    get_language_review_notice,
    load_mock_scan,
    make_thumbnail,
    render_about_page,
    render_global_header,
    render_history_page,
    render_history_section,
    render_home_page,
    render_photography_guide,
    render_qa_section,
    render_safety_banner,
    render_scan_results,
    render_upload_preview,
)
from config.settings import DEFAULT_DB_PATH, MANDATORY_SAFETY_BANNER, MAX_UPLOAD_BYTES

logging.basicConfig(level=logging.INFO)
LOGGER = logging.getLogger("agrilabel")

DISPLAY_LANGUAGES = {
    "English": "en",
    "हिन्दी (Hindi)": "hi",
    "ಕನ್ನಡ (Kannada)": "kn",
}
ALLOWED_TYPES = ["png", "jpg", "jpeg", "bmp", "tif", "tiff", "webp", "pdf"]
NAV_PAGES = ("Home", "Scan Label", "Safety Report", "Ask AgriLabel", "Scan History", "Help & About")
NAV_PHRASE_KEYS = {
    "Home": "nav_home",
    "Scan Label": "nav_scan",
    "Safety Report": "nav_report",
    "Ask AgriLabel": "nav_qa",
    "Scan History": "nav_history",
    "Help & About": "nav_about",
}
NAV_ICONS = {
    "Home": "🏠",
    "Scan Label": "📷",
    "Safety Report": "🛡️",
    "Ask AgriLabel": "💬",
    "Scan History": "🕘",
    "Help & About": "ℹ️",
}
MAX_MB = MAX_UPLOAD_BYTES // (1024 * 1024)


def _init_state() -> None:
    defaults: dict[str, Any] = {
        "active_page": "Home",
        "scan_result": None,
        "ocr_result": None,
        "ocr_key": None,
        "scanner_input_key": None,
        "scan_images": {},
        "scan_supplementary": {},
        "scan_source": None,
        "scan_fingerprint": None,
        "qa_answer": None,
        "qa_history": [],
        "qa_question": "",
        "tts_result": None,
        "tts_last_label": None,
        "front_input_mode": "Upload file",
        "back_input_mode": "Upload file",
        "front_rot": 0,
        "back_rot": 0,
        "front_captured": None,
        "upload_generation": 0,
        "back_captured": None,
        "front_saved_upload": None,
        "back_saved_upload": None,
        "front_upload_generation": 0,
        "back_upload_generation": 0,
        "selected_crop_filter": "",
    }
    for key, value in defaults.items():
        if key not in st.session_state:
            st.session_state[key] = value


@st.cache_data(ttl=60, show_spinner=False)
def _cached_tts_diagnostics():
    return get_tts_diagnostics()


def _upload_fingerprint(
    front_data: Optional[Tuple[bytes, str]],
    back_data: Optional[Tuple[bytes, str]],
    category: ProductCategory,
    ocr_langs: tuple[str, ...],
    front_rot: int,
    back_rot: int,
) -> str:
    digest = hashlib.sha256()
    for item, rot in ((front_data, front_rot), (back_data, back_rot)):
        digest.update(b"1" if item is not None else b"0")
        if item is not None:
            raw_bytes, name = item
            digest.update(len(raw_bytes).to_bytes(8, "big"))
            digest.update(name.encode("utf-8"))
            digest.update(raw_bytes)
            digest.update(str(rot % 360).encode("utf-8"))
    digest.update(category.value.encode("utf-8"))
    digest.update("|".join(ocr_langs).encode("utf-8"))
    return digest.hexdigest()


def _resolve_side_input(
    side: str,
    language_code: str,
) -> Optional[Tuple[bytes, str]]:
    """Render file upload OR camera capture + rotation/remove controls for front or back label."""
    title_key = "front_label_title" if side == "front" else "back_label_title"
    st.markdown(f"**{get_phrase(title_key, language_code)}**")

    mode = st.radio(
        f"{side.title()} input method",
        ["Upload file", "Use camera"],
        horizontal=True,
        key=f"{side}_input_mode",
        label_visibility="collapsed",
    )

    data_pair: Optional[Tuple[bytes, str]] = None
    if mode == "Upload file":
        uploaded = st.file_uploader(
            get_phrase(title_key, language_code),
            type=ALLOWED_TYPES,
            key=f"{side}_upload_{st.session_state[f'{side}_upload_generation']}",
            help=f"Maximum {MAX_MB} MB per file (PNG, JPG, WebP, BMP, TIFF, PDF).",
            label_visibility="collapsed",
        )
        if uploaded is not None:
            st.session_state[f"{side}_saved_upload"] = (uploaded.getvalue(), uploaded.name)
        data_pair = st.session_state.get(f"{side}_saved_upload")
    else:
        cam = st.camera_input(
            f"Capture {side} label",
            key=f"{side}_camera_{st.session_state.upload_generation}",
        )
        if cam is not None:
            st.session_state[f"{side}_captured"] = (cam.getvalue(), f"{side}_camera.jpg")
        data_pair = st.session_state.get(f"{side}_captured")

    if data_pair is not None:
        raw_bytes, filename = data_pair
        if len(raw_bytes) > MAX_MB * 1024 * 1024:
            st.error(f"'{filename}' exceeds the {MAX_MB} MB limit.")
            return None

        rot_key = f"{side}_rot"
        c_rot, c_rem = st.columns(2)
        if c_rot.button("↻ Rotate 90°", key=f"{side}_rotate_btn", use_container_width=True):
            st.session_state[rot_key] = (st.session_state[rot_key] + 90) % 360
            st.rerun()
        if mode == "Use camera" and c_rem.button("✕ Clear photo", key=f"{side}_clear_cam", use_container_width=True):
            st.session_state[f"{side}_captured"] = None
            st.session_state.upload_generation += 1
            st.session_state[rot_key] = 0
            st.rerun()
        elif mode == "Upload file" and c_rem.button("✕ Remove", key=f"{side}_remove_upload", use_container_width=True):
            st.session_state[f"{side}_saved_upload"] = None
            st.session_state[f"{side}_upload_generation"] += 1
            st.session_state[rot_key] = 0
            st.rerun()

        render_upload_preview(raw_bytes, filename, rotation_deg=st.session_state[rot_key], language_code=language_code)
    return data_pair


def _activate_demo(category: ProductCategory, language_code: str) -> None:
    result = synthetic_demo(category, language_code)
    result.language = language_code
    st.session_state.scan_result = result
    st.session_state.scan_images = {}
    st.session_state.scan_supplementary = {}
    st.session_state.ocr_result = None
    st.session_state.ocr_key = None
    st.session_state.scan_source = "Synthetic demo — pre-transcribed text; live OCR bypassed"
    st.session_state.scan_fingerprint = f"demo:{category.value}"
    st.session_state.qa_answer = None
    st.session_state.qa_history = []
    st.session_state.tts_result = None
    st.session_state.active_page = "Safety Report"


def _reopen_history_scan(loaded: LabelScanResult) -> None:
    st.session_state.scan_result = loaded
    st.session_state.scan_images = {}
    st.session_state.scan_supplementary = {}
    st.session_state.scan_source = "Reopened from history"
    st.session_state.scan_fingerprint = f"history:{loaded.scan_id}"
    st.session_state.qa_answer = None
    st.session_state.qa_history = []
    st.session_state.tts_result = None
    st.session_state.active_page = "Safety Report"
    st.rerun()


def main() -> None:
    st.set_page_config(
        page_title="AgriLabel AI | Label Reading Assistant",
        page_icon="🌱",
        layout="wide",
        initial_sidebar_state="expanded",
    )
    _init_state()
    _inject_theme()

    with st.sidebar:
        st.markdown("### AgriLabel AI")
        st.caption("Label intelligence for agriculture")
        # Native controls preserve active navigation and remain keyboard accessible.
        display_label = st.selectbox("Display language", list(DISPLAY_LANGUAGES))
        language_code = DISPLAY_LANGUAGES[display_label]
        st.caption(get_language_review_notice(language_code))
        for page_name in NAV_PAGES:
            if st.button(
                get_phrase(NAV_PHRASE_KEYS[page_name], language_code),
                key=f"nav_{page_name}",
                type="primary" if st.session_state.active_page == page_name else "secondary",
                use_container_width=True,
            ):
                st.session_state.active_page = page_name
                st.rerun()
        st.divider()
        category_label = st.radio(
            "Product category",
            ["Pesticide", "Fertilizer"],
            horizontal=True,
        )
        category = (
            ProductCategory.PESTICIDE
            if category_label == "Pesticide"
            else ProductCategory.FERTILIZER
        )

        diagnostic = _render_diagnostics()
        available = [lang for lang in ("eng", "hin") if lang in diagnostic.installed_languages]
        ocr_langs = tuple(st.multiselect(
            "Label OCR languages", options=available,
            default=["eng"] if "eng" in available else [], key="ocr_languages",
            help="Select languages printed on the label; this is separate from interface language.",
        ))
        st.caption("Kannada OCR: installed but disabled pending real-label review." if "kan" in diagnostic.installed_languages else "Kannada OCR: not installed and disabled pending real-label review.")
        if st.button("Refresh OCR availability", key="refresh_ocr"):
            from agrilabel.ui.components import _cached_tesseract_diagnostics
            st.cache_data.clear()
            st.rerun()

        selection = (category.value, ocr_langs)
        if st.session_state.get("last_ocr_selection") not in (None, selection):
            st.session_state.ocr_result = None
            st.session_state.ocr_key = None
            if st.session_state.scan_source and st.session_state.scan_source != "Reopened from history":
                st.session_state.scan_result = None
                st.session_state.scan_images = {}
                st.session_state.scan_source = None
                st.session_state.scan_fingerprint = None
        st.session_state.last_ocr_selection = selection

        with st.expander("Recent scan history", expanded=False):
            render_history_section()

    tts_diag = _cached_tts_diagnostics()
    render_global_header(language_code, diagnostic, tts_diag)

    if st.session_state.get("last_display_language") != language_code:
        st.session_state.tts_result = None
        st.session_state.qa_history = []
        st.session_state.qa_answer = None
        st.session_state.last_display_language = language_code

    banner_suffix = (
        " | " + get_phrase("mandatory_safety_warning", language_code)
        if language_code != "en"
        else ""
    )
    render_safety_banner(MANDATORY_SAFETY_BANNER + banner_suffix)

    active_page = st.session_state.active_page

    if active_page == "Home":
        render_home_page(
            language_code=language_code,
            diagnostic=diagnostic,
            tts_diag=tts_diag,
            on_go_scan=lambda: (
                st.session_state.update({"active_page": "Scan Label"}),
                st.rerun(),
            ),
            on_run_demo=lambda: (_activate_demo(category, language_code), st.rerun()),
        )
        return

    if active_page == "Scan Label":
        st.html('<div class="agri-section-kicker">01 / SCAN LABEL</div>')
        st.subheader(get_phrase("scan_heading", language_code))
        st.caption("1 Upload  →  2 Quality check  →  3 OCR  →  4 Review")
        st.caption("Text recognition runs locally. OCR confidence is not a safety rating.")
        st.write(get_phrase("scan_instructions", language_code))
        render_photography_guide(language_code)

        demo_mode = st.toggle(
            "Load synthetic demo (no real OCR)",
            value=False,
            key="demo_mode",
        )
        if demo_mode:
            st.info("Demo mode loads synthetic sample fixtures. It does not process uploaded files.")

        c1, c2 = st.columns(2)
        with c1:
            with st.container(border=True):
                front_data = _resolve_side_input("front", language_code)
        with c2:
            with st.container(border=True):
                back_data = _resolve_side_input("back", language_code)

        # Results are session-local and invalidated by content, settings or rotation.
        current_key = scan_key(front_data, back_data, category, ocr_langs,
                               (st.session_state.front_rot, st.session_state.back_rot), diagnostic.version) if front_data else None
        if st.session_state.scanner_input_key != current_key:
            if st.session_state.scan_source == "Uploaded label":
                st.session_state.scan_result = None
                st.session_state.scan_images = {}
                st.session_state.scan_source = None
                st.session_state.qa_history = []
                st.session_state.qa_answer = None
            st.session_state.scanner_input_key = current_key
        if st.session_state.ocr_key and current_key != st.session_state.ocr_key:
            st.session_state.ocr_result = None
            st.session_state.ocr_key = None
        run_col, reset_col = st.columns([2, 1])
        with run_col:
            run_clicked = st.button('Try synthetic demo' if demo_mode else 'Scan & Analyse Label',
                key='run_scan_button', type='primary', use_container_width=True,
                disabled=not demo_mode and (front_data is None or not ocr_langs or not diagnostic.executable_found))
        with reset_col:
            if st.button('Reset scan', key='clear_scan_btn', use_container_width=True):
                for key, value in {'scan_result': None, 'ocr_result': None, 'ocr_key': None,
                    'scanner_input_key': None, 'scan_images': {}, 'scan_supplementary': {},
                    'scan_source': None, 'scan_fingerprint': None, 'qa_answer': None, 'qa_history': [],
                    'tts_result': None, 'front_rot': 0, 'back_rot': 0, 'front_captured': None,
                    'back_captured': None, 'selected_crop_filter': ''}.items():
                    st.session_state[key] = value
                st.session_state.upload_generation += 1
                for side in ('front', 'back'):
                    st.session_state[f'{side}_saved_upload'] = None
                    st.session_state[f'{side}_upload_generation'] += 1
                st.rerun()
        if run_clicked:
            if demo_mode:
                _activate_demo(category, language_code)
                st.rerun()
            else:
                # Clear the old report before work starts, including on failures.
                st.session_state.scan_result = None
                st.session_state.scan_images = {}
                st.session_state.qa_answer = None
                st.session_state.qa_history = []
                st.session_state.tts_result = None
                try:
                    with st.spinner('Checking image quality and reading text locally…'):
                        if st.session_state.ocr_key != current_key or st.session_state.ocr_result is None or st.session_state.ocr_result.status != 'OCR_COMPLETE':
                            st.session_state.ocr_result = scan_ocr(front_data, back_data, category, ocr_langs,
                                (st.session_state.front_rot, st.session_state.back_rot))
                            st.session_state.ocr_key = current_key
                        report = report_from_ocr(st.session_state.ocr_result, language_code)
                        thumbs = {}
                        for side, item, rotation in (('front', front_data, st.session_state.front_rot), ('back', back_data, st.session_state.back_rot)):
                            if item:
                                for page in iter_input_bytes(item[0], item[1], image_id_prefix=side, side=side, manual_rotation_deg=rotation):
                                    thumbs[page.image_id] = make_thumbnail(page.image_bgr)
                        st.session_state.scan_result = report
                        st.session_state.scan_images = thumbs
                        st.session_state.scan_source = 'Uploaded label'
                        st.session_state.scan_fingerprint = current_key
                        st.session_state.active_page = 'Safety Report'
                    st.rerun()
                except (ValueError, RuntimeError, ImageLoadError) as exc:
                    st.error(str(exc))
                except Exception:
                    LOGGER.exception('Scan failed')
                    st.error('The scan failed. Check the file and local OCR installation; no previous report is shown.')
        if st.session_state.ocr_result is not None:
            with st.expander('Advanced OCR diagnostics and JSON'):
                render_ocr_result(st.session_state.ocr_result, front_data, back_data,
                                  (st.session_state.front_rot, st.session_state.back_rot), language_code)
        return

    if active_page == "Safety Report":
        st.warning("Prototype report: information is not independently verified. Follow the printed label and consult an agri officer.")
        scan = st.session_state.scan_result
        if scan is None:
            st.info(get_phrase("error_no_scan", language_code))
            c1, c2 = st.columns(2)
            if c1.button(f"📷 {get_phrase('cta_scan_label', language_code)}", type="primary", use_container_width=True):
                st.session_state.active_page = "Scan Label"
                st.rerun()
            if c2.button(f"🧪 {get_phrase('cta_try_demo', language_code)}", use_container_width=True):
                _activate_demo(category, language_code)
                st.rerun()
            return

        # Keep display language synchronized without re-running OCR
        scan.language = language_code
        title_col, save_col, qa_col = st.columns([3.2, 1.4, 1.4], vertical_alignment="center")
        with title_col:
            st.caption(
                f"Source: {st.session_state.scan_source or 'Active scan'} · "
                f"ID: {scan.scan_id} · Category: {scan.product_category.value.title()}"
            )
        with save_col:
            if st.button(f"💾 {get_phrase('cta_save_history', language_code)}", type="secondary", use_container_width=True):
                insert_scan_summary(scan, history_path())
                st.success("Saved to this session only (no photos stored).")
        with qa_col:
            if st.button(f"💬 {get_phrase('nav_qa', language_code)}", type="primary", use_container_width=True):
                st.session_state.active_page = "Ask AgriLabel"
                st.rerun()

        if st.button('Scan another label', key='report_scan_another'):
            st.session_state.active_page = 'Scan Label'
            st.rerun()
        render_report(scan, st.session_state.scan_images)
        return

    if active_page == "Ask AgriLabel":
        scan = st.session_state.scan_result
        if scan is None:
            st.info(get_phrase("error_no_scan", language_code))
            if st.button(f"🧪 {get_phrase('cta_try_demo', language_code)}", type="primary"):
                _activate_demo(category, language_code)
                st.session_state.active_page = "Ask AgriLabel"
                st.rerun()
            return
        scan.language = language_code
        render_qa_section(scan, language_code, images=st.session_state.scan_images)
        return

    if active_page == "Scan History":
        render_history_page(language_code, on_reopen_scan=_reopen_history_scan)
        return

    if active_page == "Help & About":
        render_project_about(diagnostic, tts_diag)
        if st.button("Try Sample Demo", key="about_demo"):
            _activate_demo(category, language_code)
            st.rerun()
        return


if __name__ == "__main__":
    main()
