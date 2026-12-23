"""Session state and history-path isolation for profiles and guest mode.

Guarantees:
- Logged-in local profiles persist history ONLY to outputs/profiles/<uuid>.sqlite3.
- Guest mode uses a private temporary directory removed when the session ends.
- Photos, cropped evidence PNG clips, and PDF bytes stay in session memory ONLY
  and are cleared completely on End session.
"""

from __future__ import annotations

import tempfile
from pathlib import Path
from typing import Any, MutableMapping, Optional

import streamlit as st

from agrilabel.profiles import DEFAULT_PROFILES_DIR, profile_db_path

# Screen route names corresponding to reference screens 01–20.
SCREEN_WELCOME = "welcome"
SCREEN_LOGIN = "login"
SCREEN_CREATE_PROFILE = "create_profile"
SCREEN_HOME = "home"
SCREEN_ADD_PHOTOS = "add_photos"
SCREEN_CHECK_PHOTOS = "check_photos"
SCREEN_RETAKE = "retake"
SCREEN_READING = "reading"
SCREEN_REPORT = "report"
SCREEN_ASK = "ask"
SCREEN_HISTORY = "history"
SCREEN_HELP = "help"
SCREEN_SETTINGS = "settings"
SCREEN_PDF_READY = "pdf_ready"
SCREEN_CLOSED = "closed"

BARE_SCREENS = frozenset({SCREEN_WELCOME, SCREEN_LOGIN, SCREEN_CREATE_PROFILE, SCREEN_CLOSED})

_PRESERVED_ON_NAV = frozenset(
    {
        "auth_mode",
        "active_profile_id",
        "active_profile_name",
        "language",
        "text_scale",
        "audio_rate",
        "history_tmpdir",
        "profiles_base_dir",
        "selected_profile_id",
    }
)


def init_session_defaults(state: Optional[MutableMapping[str, Any]] = None) -> None:
    """Populate default keys on first load."""
    ss = state if state is not None else st.session_state
    defaults: dict[str, Any] = {
        "screen": SCREEN_WELCOME,
        "auth_mode": None,  # None | "profile" | "guest"
        "active_profile_id": None,
        "active_profile_name": None,
        "selected_profile_id": None,
        "language": "en",
        "text_scale": 1.0,
        "audio_rate": 1.0,
        "product_category": "pesticide",
        "front_photo_bytes": None,
        "front_photo_name": "",
        "front_photo_source": None,
        "back_photo_bytes": None,
        "back_photo_name": "",
        "back_photo_source": None,
        "front_quality": None,
        "back_quality": None,
        "front_quality_error": None,
        "back_quality_error": None,
        "retake_side": None,
        "reading_stage": 0,
        "reading_cancel_requested": False,
        "reading_error": None,
        "active_scan": None,
        "evidence_clips": {},
        "page_image_shapes": {},
        "is_synthetic_demo": False,
        "qa_history": [],
        "qa_pending_question": "",
        "pdf_bytes": None,
        "pdf_filename": "",
        "pdf_page_count": 0,
        "pdf_scan_id": None,
        "pdf_return_screen": SCREEN_REPORT,
        "history_query": "",
        "history_category": "all",
        "history_date": "",
        "history_search_version": 0,
        "active_dialog": None,
        "dialog_payload": None,
        "login_error": "",
        "login_locked_until": 0.0,
        "login_attempts_left": 5,
        "closed_summary": None,
        "tts_audio_bytes": None,
        "tts_audio_text": "",
        "tts_error": "",
        "profiles_base_dir": str(DEFAULT_PROFILES_DIR),
    }
    for key, val in defaults.items():
        if key not in ss:
            ss[key] = val


def profiles_base_dir(state: Optional[MutableMapping[str, Any]] = None) -> Path:
    """Return active profiles directory (overridable in tests)."""
    ss = state if state is not None else st.session_state
    return Path(ss.get("profiles_base_dir", str(DEFAULT_PROFILES_DIR)))


def history_path(state: Optional[MutableMapping[str, Any]] = None) -> str:
    """Return isolated SQLite path: profile DB if signed in, else ephemeral guest temp DB."""
    ss = state if state is not None else st.session_state
    if ss.get("auth_mode") == "profile" and ss.get("active_profile_id"):
        return str(profile_db_path(str(ss["active_profile_id"]), profiles_base_dir(ss)))

    if "history_tmpdir" not in ss or ss["history_tmpdir"] is None:
        ss["history_tmpdir"] = tempfile.TemporaryDirectory(prefix="agrilabel-guest-")
    return str(Path(ss["history_tmpdir"].name) / "history.sqlite3")


def is_authenticated(state: Optional[MutableMapping[str, Any]] = None) -> bool:
    """Return True when inside a signed-in profile or guest session."""
    ss = state if state is not None else st.session_state
    return ss.get("auth_mode") in ("profile", "guest")


def clear_scan_buffers(state: Optional[MutableMapping[str, Any]] = None) -> None:
    """Remove in-memory photos, quality checks, and temporary clips before a fresh scan."""
    ss = state if state is not None else st.session_state
    ss["front_photo_bytes"] = None
    ss["front_photo_name"] = ""
    ss["front_photo_source"] = None
    ss["back_photo_bytes"] = None
    ss["back_photo_name"] = ""
    ss["back_photo_source"] = None
    ss["front_quality"] = None
    ss["back_quality"] = None
    ss["front_quality_error"] = None
    ss["back_quality_error"] = None
    ss["retake_side"] = None
    ss["reading_stage"] = 0
    ss["reading_cancel_requested"] = False
    ss["reading_error"] = None
    ss["evidence_clips"] = {}
    ss["page_image_shapes"] = {}
    ss["pdf_bytes"] = None
    ss["pdf_filename"] = ""
    ss["pdf_page_count"] = 0
    ss["pdf_scan_id"] = None
    ss["tts_audio_bytes"] = None
    ss["tts_audio_text"] = ""
    ss["tts_error"] = ""


def _cleanup_guest_tmpdir(ss: MutableMapping[str, Any]) -> bool:
    tmpdir = ss.get("history_tmpdir")
    if tmpdir is not None:
        try:
            tmpdir.cleanup()
        except OSError:
            pass
        ss["history_tmpdir"] = None
        return True
    return False


def end_session(state: Optional[MutableMapping[str, Any]] = None) -> dict[str, Any]:
    """Wipe every session secret, photo, clip, PDF, and guest temp DB; jump to Closed screen."""
    ss = state if state is not None else st.session_state
    was_guest = ss.get("auth_mode") == "guest"
    was_profile = ss.get("auth_mode") == "profile"
    lang = str(ss.get("language", "en"))
    scale = float(ss.get("text_scale", 1.0))
    had_photos = bool(ss.get("front_photo_bytes") or ss.get("back_photo_bytes"))
    had_scan = ss.get("active_scan") is not None
    profile_name = ss.get("active_profile_name")
    base_dir = ss.get("profiles_base_dir", str(DEFAULT_PROFILES_DIR))

    guest_wiped = _cleanup_guest_tmpdir(ss)

    for key in list(ss.keys()):
        del ss[key]

    init_session_defaults(ss)
    ss["language"] = lang
    ss["text_scale"] = scale
    ss["profiles_base_dir"] = base_dir
    ss["screen"] = SCREEN_CLOSED
    ss["closed_summary"] = {
        "was_guest": was_guest,
        "was_profile": was_profile,
        "profile_name": profile_name,
        "guest_wiped": guest_wiped,
        "had_photos": had_photos,
        "had_scan": had_scan,
    }
    return ss["closed_summary"]


def start_guest_session(state: Optional[MutableMapping[str, Any]] = None) -> None:
    """Begin an isolated guest session backed by a fresh temp directory."""
    ss = state if state is not None else st.session_state
    _cleanup_guest_tmpdir(ss)
    clear_scan_buffers(ss)
    ss["auth_mode"] = "guest"
    ss["active_profile_id"] = None
    ss["active_profile_name"] = None
    ss["active_scan"] = None
    ss["qa_history"] = []
    ss["is_synthetic_demo"] = False
    ss["closed_summary"] = None
    ss["history_tmpdir"] = tempfile.TemporaryDirectory(prefix="agrilabel-guest-")
    ss["screen"] = SCREEN_HOME


def start_profile_session(
    profile_id: str,
    profile_name: str,
    *,
    language: str = "en",
    text_scale: float = 1.0,
    audio_rate: float = 1.0,
    state: Optional[MutableMapping[str, Any]] = None,
) -> None:
    """Begin an authenticated local profile session."""
    ss = state if state is not None else st.session_state
    _cleanup_guest_tmpdir(ss)
    clear_scan_buffers(ss)
    ss["auth_mode"] = "profile"
    ss["active_profile_id"] = profile_id
    ss["active_profile_name"] = profile_name
    ss["language"] = language
    ss["text_scale"] = text_scale
    ss["audio_rate"] = audio_rate
    ss["active_scan"] = None
    ss["qa_history"] = []
    ss["is_synthetic_demo"] = False
    ss["login_error"] = ""
    ss["login_locked_until"] = 0.0
    ss["closed_summary"] = None
    ss["screen"] = SCREEN_HOME
