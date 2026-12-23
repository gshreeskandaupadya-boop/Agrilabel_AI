"""Native st.dialog modals matching reference screens 11, 12, 15, 15b, 18, 19 and helpers.

- Desktop (>700 px): centered modal dialog.
- Mobile (<=700 px): bottom sheet via CSS rules in styles.py.
- All OCR and user text is escaped via html.escape() and rendered with st.html().
- Uses st.html() with pre-escaped content only.
"""

from __future__ import annotations

from html import escape
from typing import Any, Dict, Optional

import streamlit as st

from agrilabel.database import delete_all_history, delete_scan
from agrilabel.explanations import get_phrase
from agrilabel.profiles import change_profile_pin, delete_profile, is_valid_pin
from agrilabel.schemas import ExtractedField, FieldStatus, LabelScanResult
from agrilabel.tts import (
    build_full_report_speech_text,
    build_safety_warnings_speech_text,
    get_tts_diagnostics,
    synthesize_speech_wav,
)
from agrilabel.ui.components import render_status_chip_html
from agrilabel.ui.session import (
    SCREEN_LOGIN,
    SCREEN_WELCOME,
    end_session,
    history_path,
    profiles_base_dir,
)


def _human_side(image_id: Optional[str], page: Optional[int], scan: Optional[LabelScanResult]) -> str:
    if not image_id:
        return "Label text"
    side_map = {img.image_id: img.side for img in scan.source_images} if scan else {}
    low = image_id.lower()
    if image_id in side_map:
        s = side_map[image_id]
        base = "Front of label" if s == "front" else "Back of label" if s == "back" else image_id
    elif "front" in low:
        base = "Front of label"
    elif "back" in low:
        base = "Back of label"
    elif "sample" in low or "demo" in low:
        base = "Pre-transcribed sample"
    else:
        base = image_id
    return f"{base}, page {page}" if page and page > 1 else base


def _rate_to_sapi_int(audio_rate: float) -> int:
    if audio_rate <= 0.9:
        return -2
    if audio_rate >= 1.1:
        return 2
    return 0


@st.dialog("Where this came from", width="large")
def show_evidence_dialog(
    field_label: str,
    field: ExtractedField,
    scan: LabelScanResult,
    clip_entry: Optional[Dict[str, object]],
    language_code: str,
    is_synthetic: bool = False,
) -> None:
    """Reference 11_evidence: annotated #16A34A box on photo or quote fallback."""
    side_txt = _human_side(field.source_image_id, field.source_page, scan)
    st.html(
        f'<div class="agri-row-head">'
        f'<span style="font-weight:800;font-size:17px">{escape(field_label)}</span>'
        f'{render_status_chip_html(field.status.value, language_code)}'
        f'</div>'
        f'<div class="agri-small">{escape(side_txt)}</div>'
    )

    preview = clip_entry.get("preview_png") if clip_entry else None
    if not is_synthetic and isinstance(preview, (bytes, bytearray)) and preview:
        st.image(bytes(preview), use_container_width=True)
        st.html(
            '<div class="agri-small">Green rectangle marks the scanned word boxes inside your in-memory photo. '
            'The photo is never saved to disk or history.</div>'
        )
    else:
        st.html(
            '<div class="agri-warn-strip">'
            '<div><strong>No photo box available.</strong> Showing the exact quoted text instead. '
            '(Synthetic demos, reports reopened from history, and fields without coordinates do not carry photo boxes.)</div>'
            '</div>'
        )

    if field.value:
        st.html(f'<div class="agri-label">Read value</div><div class="agri-row-value">{escape(field.value)}</div>')
    if field.source_quotation:
        st.html(
            f'<div class="agri-label">Exact printed quote</div>'
            f'<div class="agri-quote">&ldquo;{escape(field.source_quotation)}&rdquo;</div>'
        )
    elif field.status == FieldStatus.NOT_DETECTED:
        st.html(
            '<div class="agri-body">Not detected by scan. This does not mean the text is missing from the printed label.</div>'
        )
    if st.button("Close", key="dlg_evidence_close", use_container_width=True):
        st.rerun()


@st.dialog("Front and back differ", width="large")
def show_conflict_dialog(
    field_label: str,
    field: ExtractedField,
    scan: LabelScanResult,
    language_code: str,
) -> None:
    """Reference 12_conflict: all candidates side-by-side, never picking one."""
    st.html(
        f'<div class="agri-row-head">'
        f'<span style="font-weight:800;font-size:17px">{escape(field_label)}</span>'
        f'{render_status_chip_html(FieldStatus.CONFLICT.value, language_code)}'
        f'</div>'
        '<div class="agri-warn-strip">'
        '<div><strong>The app does not choose between conflicting values.</strong> '
        'Check the physical bottle and ask an agricultural officer before spraying.</div>'
        '</div>'
    )

    candidates = field.candidate_values
    if candidates:
        with st.container(key="conflict_pair"):
            cols = st.columns(min(2, len(candidates)))
            for idx, cand in enumerate(candidates):
                with cols[idx % len(cols)]:
                    src = _human_side(cand.source_image_id, cand.source_page, scan)
                    q_html = (
                        f'<div class="agri-quote">&ldquo;{escape(cand.source_quotation)}&rdquo;</div>'
                        if cand.source_quotation
                        else '<div class="agri-small">No quotation captured.</div>'
                    )
                    st.html(
                        f'<div class="agri-ab-card">'
                        f'<div class="agri-small"><strong>{escape(src)}</strong></div>'
                        f'<div class="agri-ab-val">{escape(cand.value)}</div>'
                        f'{q_html}'
                        f'</div>'
                    )
    else:
        st.html('<div class="agri-body">Conflicting readings were flagged without separate candidate records. Check the printed bottle directly.</div>')

    st.html(
        '<div class="agri-small" style="margin-top:8px">'
        'No crop thumbnail is shown for conflicting values. Read both sides of the physical label directly.'
        '</div>'
    )
    if st.button("Close", key="dlg_conflict_close", use_container_width=True):
        st.rerun()


@st.dialog("Delete this saved scan?")
def show_delete_scan_dialog(scan_id: str, product_name: str, db_path: str) -> None:
    """Reference 15_delete_scan confirmation."""
    st.html(
        f'<div class="agri-body">This will permanently remove <strong>{escape(product_name or scan_id)}</strong> '
        f'(Scan ID <code>{escape(scan_id)}</code>) from this profile\'s saved history.</div>'
        '<div class="agri-small">This cannot be undone.</div>'
    )

    def _confirm_delete() -> None:
        delete_scan(scan_id, db_path=db_path)
        active = st.session_state.get("active_scan")
        if active is not None and active.scan_id == scan_id:
            st.session_state["active_scan"] = None
            st.session_state["evidence_clips"] = {}

    c1, c2 = st.columns(2)
    with c1:
        st.button("Cancel", key="dlg_del_scan_cancel", use_container_width=True)
    with c2:
        with st.container(key="danger_clear_btn"):
            st.button(
                "Delete scan",
                key="dlg_del_scan_confirm",
                on_click=_confirm_delete,
                use_container_width=True,
            )


@st.dialog("Clear all saved history?")
def show_clear_history_dialog(db_path: str, is_guest: bool) -> None:
    """Reference 15b_clear_history confirmation."""
    scope = "this guest session" if is_guest else "this local profile"
    st.html(
        f'<div class="agri-body">Delete <strong>every saved scan</strong> in {escape(scope)}?</div>'
        '<div class="agri-warn-strip">'
        '<div>This removes all saved report text from local history immediately. It cannot be undone.</div>'
        '</div>'
    )

    def _confirm_clear() -> None:
        delete_all_history(db_path=db_path)
        st.session_state["active_scan"] = None
        st.session_state["evidence_clips"] = {}

    c1, c2 = st.columns(2)
    with c1:
        st.button("Cancel", key="dlg_clear_all_cancel", use_container_width=True)
    with c2:
        with st.container(key="danger_clear_btn"):
            st.button(
                "Clear all",
                key="dlg_clear_all_confirm",
                on_click=_confirm_clear,
                use_container_width=True,
            )


@st.dialog("End session now?")
def show_end_session_dialog() -> None:
    """Reference 18_end_session_warn confirmation."""
    is_guest = st.session_state.get("auth_mode") == "guest"
    msg = (
        "You are using Guest mode. Ending this session permanently wipes all temporary scans, "
        "photos, cropped clips, and PDFs from memory and deletes the temporary database."
        if is_guest
        else "Ending this session signs out your profile and clears all in-memory photos, "
        "cropped clips, PDFs, and Q&A history. Your saved profile history stays protected by your PIN."
    )
    st.html(f'<div class="agri-body">{escape(msg)}</div>')

    def _confirm_end() -> None:
        end_session()

    c1, c2 = st.columns(2)
    with c1:
        st.button("Stay signed in", key="dlg_end_cancel", use_container_width=True)
    with c2:
        st.button(
            "End session",
            key="dlg_end_confirm",
            type="primary",
            on_click=_confirm_end,
            use_container_width=True,
        )


@st.dialog("Delete this profile?")
def show_delete_profile_dialog(profile_id: str, profile_name: str) -> None:
    """Reference 19_delete_profile confirmation."""
    st.html(
        f'<div class="agri-body">Permanently delete profile <strong>{escape(profile_name)}</strong> '
        'and all of its saved scan history from this device?</div>'
        '<div class="agri-warn-strip"><div>This cannot be undone.</div></div>'
    )

    def _confirm_del_profile() -> None:
        delete_profile(profile_id, base_dir=profiles_base_dir())
        end_session()
        st.session_state["screen"] = SCREEN_WELCOME

    c1, c2 = st.columns(2)
    with c1:
        st.button("Cancel", key="dlg_del_prof_cancel", use_container_width=True)
    with c2:
        with st.container(key="danger_clear_btn"):
            st.button(
                "Delete profile",
                key="dlg_del_prof_confirm",
                on_click=_confirm_del_profile,
                use_container_width=True,
            )


@st.dialog("Forgot your PIN?")
def show_forgot_pin_dialog() -> None:
    """Explain offline PIN security honestly — no backdoor reset."""
    st.html(
        '<div class="agri-body">'
        'PINs are stored only as salted PBKDF2-HMAC-SHA256 hashes on this device. '
        'AgriLabel AI has no server, email recovery, or master password.'
        '</div>'
        '<div class="agri-body">'
        'You can continue as a <strong>Guest</strong> for a private one-time scan, or '
        'create a new local profile with a different PIN. After 5 wrong tries, a profile '
        'automatically locks for 60 seconds.'
        '</div>'
    )
    if st.button("Back to sign in", key="dlg_forgot_close", use_container_width=True):
        st.rerun()


@st.dialog("Change profile PIN")
def show_change_pin_dialog(profile_id: str) -> None:
    """Let signed-in profile holders rotate their 4-digit PIN safely."""
    cur_pin = st.text_input("Current 4-digit PIN", type="password", max_chars=4, key="dlg_cpin_cur")
    new_pin = st.text_input("New 4-digit PIN", type="password", max_chars=4, key="dlg_cpin_new")
    conf_pin = st.text_input("Confirm new 4-digit PIN", type="password", max_chars=4, key="dlg_cpin_conf")
    msg_err = str(st.session_state.get("cpin_error", ""))
    if msg_err:
        st.error(msg_err)

    def _close_cpin() -> None:
        st.session_state["active_dialog"] = None
        st.session_state["cpin_error"] = ""

    def _save_cpin() -> None:
        c = str(st.session_state.get("dlg_cpin_cur", ""))
        n1 = str(st.session_state.get("dlg_cpin_new", ""))
        n2 = str(st.session_state.get("dlg_cpin_conf", ""))
        if n1 != n2:
            st.session_state["cpin_error"] = "New PIN entries do not match."
            return
        if not is_valid_pin(n1):
            st.session_state["cpin_error"] = "New PIN must be exactly 4 digits (0–9)."
            return
        res = change_profile_pin(profile_id, c, n1, base_dir=profiles_base_dir())
        if res.ok:
            st.session_state["cpin_error"] = ""
            st.session_state["active_dialog"] = None
            st.session_state["settings_notice"] = "PIN updated."
        elif res.status == "locked":
            st.session_state["cpin_error"] = (
                f"Locked for {res.remaining_seconds} seconds after too many wrong tries."
            )
        else:
            st.session_state["cpin_error"] = (
                f"Current PIN is incorrect. Attempts left: {res.attempts_left}."
            )

    c1, c2 = st.columns(2)
    with c1:
        st.button("Cancel", key="dlg_cpin_cancel", on_click=_close_cpin, use_container_width=True)
    with c2:
        st.button(
            "Update PIN",
            key="dlg_cpin_save",
            type="primary",
            on_click=_save_cpin,
            use_container_width=True,
        )


@st.dialog("Listen offline")
def show_listen_dialog(scan: LabelScanResult, language_code: str, audio_rate: float) -> None:
    """Offline read-aloud dialog using system SAPI/eSpeak; honest when voice unavailable."""
    diag = get_tts_diagnostics()
    st.html(
        f'<div class="agri-small">Engine: <strong>{escape(diag.engine_name)}</strong>. '
        'Only installed offline voices are used. Conflicts are never read as confirmed facts.</div>'
    )
    if language_code != "en" and not diag.voices_by_language.get(language_code):
        st.html(
            f'<div class="agri-warn-strip"><div>No offline <strong>{escape(language_code.upper())}</strong> voice is installed on this computer. '
            'AgriLabel AI will not silently substitute English audio. You can still read the full report text on screen.</div></div>'
        )
    elif not diag.engine_available:
        st.html(
            '<div class="agri-warn-strip"><div>No offline speech engine (Windows Speech or eSpeak NG) was found on this host. '
            'On Windows 10/11, the built-in English voice works offline automatically.</div></div>'
        )

    sapi_rate = _rate_to_sapi_int(audio_rate)

    def _speak_warnings() -> None:
        txt = build_safety_warnings_speech_text(scan, language="en")
        res = synthesize_speech_wav(txt, language=language_code, rate=sapi_rate, diagnostic=diag)
        st.session_state["tts_audio_bytes"] = res.audio_bytes
        st.session_state["tts_error"] = "" if res.available else res.message

    def _speak_full() -> None:
        txt = build_full_report_speech_text(scan, language="en")
        res = synthesize_speech_wav(txt, language=language_code, rate=sapi_rate, diagnostic=diag)
        st.session_state["tts_audio_bytes"] = res.audio_bytes
        st.session_state["tts_error"] = "" if res.available else res.message

    def _close_tts() -> None:
        st.session_state["active_dialog"] = None

    c1, c2 = st.columns(2)
    with c1:
        st.button(
            get_phrase("tts_read_warnings", language_code),
            key="dlg_tts_warn",
            on_click=_speak_warnings,
            use_container_width=True,
        )
    with c2:
        st.button(
            get_phrase("tts_read_full", language_code),
            key="dlg_tts_full",
            on_click=_speak_full,
            use_container_width=True,
        )

    if st.session_state.get("tts_error"):
        st.html(f'<div class="agri-small" style="color:#B3261E">{escape(str(st.session_state["tts_error"]))}</div>')
    if st.session_state.get("tts_audio_bytes"):
        st.audio(st.session_state["tts_audio_bytes"], format="audio/wav")

    st.button("Close", key="dlg_tts_close", on_click=_close_tts, use_container_width=True)


def dispatch_active_dialog() -> None:
    """Re-render persistent multi-step dialogs (Change PIN / Listen) across Streamlit reruns."""
    active = st.session_state.get("active_dialog")
    if active == "change_pin":
        pid = st.session_state.get("active_profile_id")
        if pid:
            show_change_pin_dialog(str(pid))
    elif active == "listen":
        scan = st.session_state.get("active_scan")
        if scan is not None:
            show_listen_dialog(
                scan,
                str(st.session_state.get("language", "en")),
                float(st.session_state.get("audio_rate", 1.0)),
            )
