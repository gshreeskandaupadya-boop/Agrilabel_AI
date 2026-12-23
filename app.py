"""AgriLabel AI — Offline Agricultural Label Safety Reader (Streamlit entry point).

Strict architectural boundaries:
- 100% offline: zero web fonts, zero CDNs, zero paid APIs, AI_PROVIDER="none".
- Photos and cropped evidence clips stay strictly in session memory only.
- Uses native Streamlit widgets and st.html() with html.escape() (no raw unescaped HTML injection).
- Renders the mandatory safety banner on every single screen.
"""

from __future__ import annotations

import streamlit as st

from agrilabel.ui.dialogs import dispatch_active_dialog
from agrilabel.ui.screens import (
    render_add_photos_screen,
    render_ask_screen,
    render_check_photos_screen,
    render_closed_screen,
    render_create_profile_screen,
    render_help_screen,
    render_history_screen,
    render_home_screen,
    render_login_screen,
    render_pdf_ready_screen,
    render_reading_screen,
    render_report_screen,
    render_retake_screen,
    render_safety_banner,
    render_settings_screen,
    render_shell_navigation,
    render_welcome_screen,
)
from agrilabel.ui.session import (
    BARE_SCREENS,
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
    init_session_defaults,
    is_authenticated,
)
from agrilabel.ui.styles import build_theme_css

st.set_page_config(
    page_title="AgriLabel AI",
    page_icon="🛡️",
    layout="wide",
    initial_sidebar_state="collapsed",
)


def main() -> None:
    init_session_defaults()
    screen = str(st.session_state.get("screen", SCREEN_WELCOME))

    # Guard signed-in screens when no session is active.
    if screen not in BARE_SCREENS and not is_authenticated():
        screen = SCREEN_LOGIN if screen != SCREEN_WELCOME else SCREEN_WELCOME
        st.session_state["screen"] = screen

    in_shell = screen not in BARE_SCREENS and is_authenticated()
    text_scale = float(st.session_state.get("text_scale", 1.0))
    has_mobile_dock = in_shell and screen == SCREEN_REPORT and st.session_state.get("active_scan") is not None

    # Inject bundled offline Noto fonts & responsive tokens.
    st.html(
        build_theme_css(
            in_shell=in_shell,
            text_scale=text_scale,
            has_mobile_dock=has_mobile_dock,
        )
    )

    if in_shell:
        render_shell_navigation(screen)

    render_safety_banner()

    routes = {
        SCREEN_WELCOME: render_welcome_screen,
        SCREEN_LOGIN: render_login_screen,
        SCREEN_CREATE_PROFILE: render_create_profile_screen,
        SCREEN_HOME: render_home_screen,
        SCREEN_ADD_PHOTOS: render_add_photos_screen,
        SCREEN_CHECK_PHOTOS: render_check_photos_screen,
        SCREEN_RETAKE: render_retake_screen,
        SCREEN_READING: render_reading_screen,
        SCREEN_REPORT: render_report_screen,
        SCREEN_ASK: render_ask_screen,
        SCREEN_HISTORY: render_history_screen,
        SCREEN_HELP: render_help_screen,
        SCREEN_SETTINGS: render_settings_screen,
        SCREEN_PDF_READY: render_pdf_ready_screen,
        SCREEN_CLOSED: render_closed_screen,
    }
    renderer = routes.get(screen, render_welcome_screen)
    renderer()
    dispatch_active_dialog()


if __name__ == "__main__":
    main()
