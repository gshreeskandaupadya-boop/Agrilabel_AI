"""Offline design system matching the AgriLabel AI UI/UX specification.

- Uses strictly bundled local Noto Sans / Devanagari / Kannada .woff2 font files
  embedded as base64 data URIs (zero web requests, zero CDNs).
- Contains zero untrusted OCR or user-supplied data.
- Status colors follow the safety rule: NO green status chips.
"""

from __future__ import annotations

import base64
from functools import lru_cache
from pathlib import Path

FONTS_DIR = Path(__file__).resolve().parents[2] / "assets" / "fonts"

# Compact shield-and-leaf logo matching reference screens 01, 02, 05, 20.
BRAND_SHIELD_LEAF_SVG = """
<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 40 40" aria-hidden="true" focusable="false">
  <path d="M20 2 L35 7.8 V19.6 C35 28.8 28.5 35.6 20 38.4 C11.5 35.6 5 28.8 5 19.6 V7.8 Z"
        fill="#14532D"/>
  <path d="M24.8 12.2 C19.2 12.6 14.5 16.5 14.3 22.8 C19.8 23.1 24.7 19.3 24.8 12.2 Z"
        fill="none" stroke="#FFFFFF" stroke-width="2.4" stroke-linejoin="round"/>
  <path d="M13.2 26.8 C15.2 22.2 18.8 18.8 23.2 15.2"
        fill="none" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round"/>
</svg>
""".strip()

BRAND_SHIELD_LEAF_LARGE_SVG = BRAND_SHIELD_LEAF_SVG.replace('width="32" height="32"', 'width="56" height="56"')

WARN_TRIANGLE_SVG = (
    '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" '
    'fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" '
    'stroke-linejoin="round" aria-hidden="true" style="flex:0 0 auto">'
    '<path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>'
    '<line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>'
)

ICON_READ_SVG = (
    '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" '
    'fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" aria-hidden="true">'
    '<line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="14" y2="17"/></svg>'
)

ICON_AMBIG_SVG = (
    '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" '
    'fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    '<path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>'
)

ICON_MINUS_SVG = (
    '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" '
    'fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" aria-hidden="true">'
    '<line x1="5" y1="12" x2="19" y2="12"/></svg>'
)

ICON_WARN_SM_SVG = WARN_TRIANGLE_SVG.replace('width="18" height="18"', 'width="14" height="14"')

ICON_PERSON_SVG = (
    '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" '
    'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    '<circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7"/></svg>'
)

ICON_DOC_SVG = (
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" '
    'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>'
    '<polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="14" y2="17"/></svg>'
)

ICON_LOCK_SVG = (
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" '
    'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>'
)


@lru_cache(maxsize=1)
def _font_face_css() -> str:
    """Embed bundled offline Noto .woff2 fonts as base64 data URIs (zero network)."""
    specs = (
        ("AgriNoto", 400, "noto-sans-latin-400-normal.woff2"),
        ("AgriNoto", 600, "noto-sans-latin-600-normal.woff2"),
        ("AgriNoto", 700, "noto-sans-latin-700-normal.woff2"),
        ("AgriNoto", 800, "noto-sans-latin-800-normal.woff2"),
        ("AgriNotoHi", 600, "noto-sans-devanagari-devanagari-600-normal.woff2"),
        ("AgriNotoKn", 600, "noto-sans-kannada-kannada-600-normal.woff2"),
    )
    rules: list[str] = []
    for family, weight, filename in specs:
        fpath = FONTS_DIR / filename
        if not fpath.is_file():
            continue
        b64 = base64.b64encode(fpath.read_bytes()).decode("ascii")
        rules.append(
            f"@font-face{{font-family:'{family}';font-weight:{weight};"
            f"font-style:normal;font-display:swap;"
            f"src:url('data:font/woff2;base64,{b64}') format('woff2');}}"
        )
    return "\n".join(rules)


def build_theme_css(
    *,
    in_shell: bool = False,
    text_scale: float = 1.0,
    has_mobile_dock: bool = False,
) -> str:
    """Generate the full offline stylesheet matching UIUX_SPEC.md sections 3, 4 and 8."""
    scale = max(1.0, min(1.30, float(text_scale)))
    font_faces = _font_face_css()

    desktop_shell_css = ""
    mobile_padding_bottom = "100px"
    if in_shell:
        desktop_shell_css = """
        @media (min-width: 701px) {
          .block-container {
            margin-left: 244px !important;
            max-width: min(1180px, calc(100vw - 244px)) !important;
            width: calc(100vw - 244px) !important;
            padding: 64px 40px 60px !important;
          }
          .st-key-safety_banner_bar {
            position: fixed;
            top: 0;
            left: 244px;
            right: 0;
            z-index: 30;
            margin: 0 !important;
          }
        }
        """
        if has_mobile_dock:
            mobile_padding_bottom = "168px"
    else:
        desktop_shell_css = """
        @media (min-width: 701px) {
          .block-container {
            margin-left: auto !important;
            margin-right: auto !important;
            max-width: 520px !important;
            padding: 76px 16px 40px !important;
          }
          .st-key-safety_banner_bar {
            position: fixed;
            top: 0;
            left: 0;
            right: 0;
            z-index: 30;
            margin: 0 !important;
          }
        }
        """

    mobile_banner_top = "52px" if in_shell else "0px"
    mobile_content_top = "108px" if in_shell else "58px"

    return f"""
<style>
{font_faces}

:root {{
  --ink: #10221A;
  --leaf: #14532D;
  --mint: #E4F0E7;
  --paper: #FFFFFF;
  --field: #F1F3F0;
  --line: #D3DBD5;
  --muted: #4D5E55;
  --hazard: #F2C200;
  --danger: #B3261E;
  --dangerbg: #FCEDEC;
  --amber: #8A4B00;
  --amberbg: #FFF4D6;
  --amberborder: #D49A00;
  --slate: #44546A;
  --scale: {scale:.2f};
}}

html, body, .stApp {{
  background-color: var(--field) !important;
  color: var(--ink) !important;
  font-family: 'AgriNoto', 'AgriNotoHi', 'AgriNotoKn', system-ui, sans-serif !important;
  font-size: calc(16px * var(--scale)) !important;
  line-height: 1.5;
  overflow-x: hidden !important;
}}

/* Keep Streamlit's own chrome completely out of the way */
[data-testid="stSidebar"], [data-testid="collapsedControl"],
[data-testid="stHeader"] {{
  display: none !important;
}}
#MainMenu, footer, [data-testid="stToolbar"] {{
  visibility: hidden !important;
  height: 0 !important;
}}

/* Global box hygiene */
*, *::before, *::after {{
  box-sizing: border-box;
}}
.main .block-container, [data-testid="stAppViewContainer"] {{
  overflow-x: hidden !important;
}}

h1, h2, h3, h4 {{
  color: var(--ink) !important;
  font-family: 'AgriNoto', 'AgriNotoHi', 'AgriNotoKn', system-ui, sans-serif !important;
  letter-spacing: -0.015em;
}}
.agri-h1 {{
  font-size: calc(30px * var(--scale));
  line-height: 1.2;
  font-weight: 800;
  color: var(--ink);
  margin: 0 0 6px 0;
}}
.agri-h2 {{
  font-size: calc(21px * var(--scale));
  line-height: 1.3;
  font-weight: 700;
  color: var(--leaf);
  margin: 0 0 8px 0;
}}
.agri-lead {{
  font-size: calc(18px * var(--scale));
  color: var(--muted);
  margin: 0 0 14px 0;
  line-height: 1.45;
}}
.agri-body {{
  font-size: calc(16px * var(--scale));
  color: var(--ink);
  margin: 4px 0 8px 0;
}}
.agri-small {{
  font-size: calc(13px * var(--scale));
  color: var(--muted);
  line-height: 1.4;
  margin: 4px 0;
}}
.agri-label {{
  font-size: calc(15px * var(--scale));
  font-weight: 700;
  color: var(--ink);
  margin: 12px 0 4px 0;
}}

/* Accessibility: 3px visible focus ring & 44/48px targets */
button:focus-visible, input:focus-visible, select:focus-visible,
textarea:focus-visible, [tabindex]:focus-visible {{
  outline: 3px solid var(--leaf) !important;
  outline-offset: 2px !important;
}}

.stButton > button, .stDownloadButton > button,
[data-testid="stFormSubmitButton"] > button {{
  min-height: 48px !important;
  border-radius: 10px !important;
  font-weight: 700 !important;
  font-size: calc(15.5px * var(--scale)) !important;
  font-family: 'AgriNoto', 'AgriNotoHi', 'AgriNotoKn', system-ui, sans-serif !important;
  padding: 0 18px !important;
  border: 2px solid var(--leaf) !important;
  background: var(--paper) !important;
  color: var(--leaf) !important;
  box-shadow: none !important;
  line-height: 1.25 !important;
}}
.stButton > button:hover, .stDownloadButton > button:hover,
[data-testid="stFormSubmitButton"] > button:hover {{
  background: var(--mint) !important;
  border-color: var(--leaf) !important;
  color: var(--leaf) !important;
}}
.stButton > button[kind="primary"],
.stDownloadButton > button[kind="primary"],
[data-testid="stFormSubmitButton"] > button[kind="primary"] {{
  background: var(--leaf) !important;
  border-color: var(--leaf) !important;
  color: #FFFFFF !important;
}}
.stButton > button[kind="primary"] p,
.stDownloadButton > button[kind="primary"] p,
[data-testid="stFormSubmitButton"] > button[kind="primary"] p,
.stButton > button[kind="primary"] span {{
  color: #FFFFFF !important;
}}
.stButton > button[kind="primary"]:hover,
.stDownloadButton > button[kind="primary"]:hover {{
  background: #0F4223 !important;
  border-color: #0F4223 !important;
}}
.stButton > button:disabled,
.stDownloadButton > button:disabled {{
  background: #E5E8E5 !important;
  border-color: #E5E8E5 !important;
  color: #6B756F !important;
  opacity: 1 !important;
}}
.stButton > button:disabled p {{
  color: #6B756F !important;
}}

/* Inputs */
.stTextInput input, .stDateInput input, .stSelectbox [data-baseweb="select"] > div {{
  min-height: 48px !important;
  border-radius: 10px !important;
  border: 1px solid #8B9990 !important;
  background: #FFFFFF !important;
  color: var(--ink) !important;
  font-size: calc(16px * var(--scale)) !important;
}}

/* Segmented control / Radio styled as clean pill switch */
.stSegmentedControl button, .stRadio [role="radiogroup"] label {{
  min-height: 44px;
}}

/* Hazard safety banner — ONLY place hazard yellow is used */
.agri-banner {{
  display: flex;
  gap: 10px;
  align-items: center;
  background: var(--hazard);
  color: #111111;
  font-weight: 700;
  font-size: calc(14.5px * var(--scale));
  padding: 10px 24px;
  border-bottom: 5px solid #111111;
  border-image: repeating-linear-gradient(135deg, #111111 0 10px, #F2C200 10px 20px) 5;
  width: 100%;
}}
.agri-banner-text {{
  line-height: 1.3;
}}

/* Desktop Left Rail (244 px fixed) */
.st-key-desktop_rail {{
  position: fixed !important;
  top: 0 !important;
  left: 0 !important;
  bottom: 0 !important;
  width: 244px !important;
  background: var(--paper) !important;
  border-right: 1px solid var(--line) !important;
  padding: 20px 12px 16px !important;
  z-index: 40 !important;
  display: flex !important;
  flex-direction: column !important;
  gap: 4px !important;
  overflow-y: auto !important;
}}
.agri-brand {{
  display: flex;
  gap: 10px;
  align-items: center;
  font-size: 18px;
  font-weight: 800;
  color: var(--ink);
  padding: 2px 6px 14px;
}}
.st-key-desktop_rail .stButton > button {{
  min-height: 44px !important;
  border: none !important;
  border-radius: 8px !important;
  justify-content: flex-start !important;
  text-align: left !important;
  padding: 0 12px !important;
  background: transparent !important;
  color: var(--ink) !important;
  font-weight: 600 !important;
  font-size: 15px !important;
}}
.st-key-desktop_rail .stButton > button p {{
  text-align: left !important;
  width: 100% !important;
}}
.st-key-desktop_rail .stButton > button:hover {{
  background: var(--field) !important;
  color: var(--ink) !important;
}}
.st-key-desktop_rail .stButton > button[kind="primary"] {{
  background: var(--leaf) !important;
  color: #FFFFFF !important;
}}
.st-key-desktop_rail .stButton > button[kind="primary"] p {{
  color: #FFFFFF !important;
}}
.st-key-desktop_rail_footer {{
  margin-top: auto !important;
  padding-top: 12px !important;
  border-top: 1px solid var(--line) !important;
}}
.agri-profile-chip {{
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
  color: var(--ink);
  padding: 6px 10px;
  overflow-wrap: anywhere;
}}

/* Mobile top bar & bottom tabs — hidden on desktop */
.st-key-mobile_topbar, .st-key-mobile_bottom_tabs, .st-key-mobile_report_dock {{
  display: none !important;
}}

/* Bare-screen centered panel (Welcome, Login, Create Profile, Closed) */
.st-key-bare_card {{
  background: var(--paper) !important;
  border: 1px solid var(--line) !important;
  border-radius: 16px !important;
  padding: 28px !important;
  width: 100% !important;
  max-width: 460px !important;
  margin: 18px auto !important;
}}

/* Generic white cards & containers */
[data-testid="stVerticalBlockBorderWrapper"] {{
  background: var(--paper) !important;
  border: 1px solid var(--line) !important;
  border-radius: 14px !important;
}}

/* Segmented language/category switches inside keyed containers */
.st-key-lang_switch [data-testid="stHorizontalBlock"],
.st-key-cat_switch [data-testid="stHorizontalBlock"],
.st-key-size_switch [data-testid="stHorizontalBlock"],
.st-key-hist_cat_switch [data-testid="stHorizontalBlock"],
.st-key-photo_actions_front [data-testid="stHorizontalBlock"],
.st-key-photo_actions_back [data-testid="stHorizontalBlock"],
.st-key-check_main_actions [data-testid="stHorizontalBlock"] {{
  display: flex !important;
  flex-direction: row !important;
  flex-wrap: nowrap !important;
  gap: 6px !important;
}}
.st-key-lang_switch [data-testid="stColumn"],
.st-key-cat_switch [data-testid="stColumn"],
.st-key-size_switch [data-testid="stColumn"],
.st-key-hist_cat_switch [data-testid="stColumn"] {{
  flex: 1 1 0 !important;
  min-width: 0 !important;
  width: auto !important;
}}
.st-key-lang_switch, .st-key-cat_switch, .st-key-size_switch, .st-key-hist_cat_switch {{
  border: 2px solid var(--leaf) !important;
  border-radius: 10px !important;
  padding: 2px !important;
  background: var(--paper) !important;
}}
.st-key-lang_switch .stButton > button,
.st-key-cat_switch .stButton > button,
.st-key-size_switch .stButton > button,
.st-key-hist_cat_switch .stButton > button {{
  min-height: 44px !important;
  border: none !important;
  border-radius: 7px !important;
  padding: 0 8px !important;
  font-size: calc(14px * var(--scale)) !important;
}}

/* Profile picker cards */
.st-key-profile_list .stButton > button {{
  justify-content: flex-start !important;
  text-align: left !important;
  border: 1px solid var(--line) !important;
  background: var(--paper) !important;
  color: var(--ink) !important;
  min-height: 62px !important;
  padding: 8px 14px !important;
  white-space: pre-line !important;
}}
.st-key-profile_list .stButton > button p {{
  text-align: left !important;
  width: 100% !important;
}}
.st-key-profile_list .stButton > button[kind="primary"] {{
  border: 2px solid var(--leaf) !important;
  background: var(--mint) !important;
  color: var(--ink) !important;
}}
.st-key-profile_list .stButton > button[kind="primary"] p {{
  color: var(--ink) !important;
}}

/* 4-box PIN dot visual indicator */
.agri-pin-boxes {{
  display: flex;
  gap: 10px;
  margin: 6px 0 8px;
}}
.agri-pin-box {{
  flex: 1;
  height: 52px;
  border: 2px solid var(--line);
  border-radius: 10px;
  background: var(--paper);
  display: flex;
  align-items: center;
  justify-content: center;
}}
.agri-pin-box.filled::after {{
  content: "";
  width: 13px;
  height: 13px;
  border-radius: 50%;
  background: var(--ink);
}}
.agri-pin-boxes.bad .agri-pin-box {{
  border-color: var(--danger);
}}
.agri-err-text {{
  color: var(--danger);
  font-weight: 700;
  font-size: calc(14.5px * var(--scale));
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 6px 0;
}}

/* Home Scan Hero block */
.st-key-home_scan_hero {{
  background: var(--leaf) !important;
  border-radius: 16px !important;
  padding: 26px 28px !important;
  margin: 12px 0 22px !important;
  color: #FFFFFF !important;
}}
.st-key-home_scan_hero .agri-hero-title {{
  font-size: calc(22px * var(--scale));
  font-weight: 800;
  color: #FFFFFF;
  margin: 0 0 6px 0;
}}
.st-key-home_scan_hero .agri-hero-body {{
  font-size: calc(15.5px * var(--scale));
  color: #E4F0E7;
  margin: 0 0 14px 0;
}}
.st-key-home_scan_hero .stButton > button {{
  background: #FFFFFF !important;
  border-color: #FFFFFF !important;
  color: var(--leaf) !important;
}}
.st-key-home_scan_hero .stButton > button p {{
  color: var(--leaf) !important;
}}
.st-key-home_scan_hero .stButton > button:hover {{
  background: var(--mint) !important;
}}
.agri-tilt-img {{
  width: 170px;
  border-radius: 6px;
  transform: rotate(5deg);
  margin-left: auto;
  border: 1px solid rgba(255,255,255,0.4);
}}

/* Left-accent note box (What this app will not do, photo tips) */
.agri-note-bar {{
  border-left: 5px solid var(--leaf);
  padding: 4px 16px;
  margin: 18px 0 8px;
}}
.agri-note-bar strong {{
  display: block;
  font-size: calc(15.5px * var(--scale));
  color: var(--ink);
  margin-bottom: 4px;
}}
.agri-note-bar ul {{
  margin: 4px 0 0;
  padding-left: 20px;
}}

/* Status chips — ALWAYS icon + text, NEVER green */
.agri-chip {{
  display: inline-flex;
  gap: 5px;
  align-items: center;
  font-size: calc(12.5px * var(--scale));
  font-weight: 700;
  border: 1.5px solid;
  border-radius: 6px;
  padding: 2px 8px;
  white-space: nowrap;
  line-height: 1.3;
}}
.agri-chip-ok, .agri-chip-nd {{
  color: var(--slate);
  border-color: var(--slate);
  background: #FFFFFF;
}}
.agri-chip-un {{
  color: var(--amber);
  border-color: var(--amberborder);
  background: var(--amberbg);
}}
.agri-chip-conf, .agri-chip-bad {{
  color: var(--danger);
  border-color: var(--danger);
  background: var(--dangerbg);
}}

/* 4-step progress bar on Scan / Check / Reading */
.agri-steps {{
  display: flex;
  list-style: none;
  padding: 0;
  gap: 8px;
  margin: 0 0 18px 0;
}}
.agri-steps li {{
  flex: 1;
  border-top: 6px solid var(--line);
  padding-top: 6px;
  font-size: calc(13px * var(--scale));
  color: var(--muted);
}}
.agri-steps li.done {{
  border-color: var(--leaf);
}}
.agri-steps li.on {{
  border-color: var(--leaf);
  color: var(--ink);
  font-weight: 700;
}}

/* Upload dashed card */
.st-key-drop_front, .st-key-drop_back {{
  background: var(--paper) !important;
  border: 2px dashed #7E9486 !important;
  border-radius: 14px !important;
  padding: 20px !important;
}}
.st-key-shot_front_bad, .st-key-shot_back_bad {{
  border: 3px solid var(--danger) !important;
  background: var(--paper) !important;
  border-radius: 14px !important;
  padding: 14px !important;
}}
.st-key-shot_front_ok, .st-key-shot_back_ok {{
  border: 1px solid var(--line) !important;
  background: var(--paper) !important;
  border-radius: 14px !important;
  padding: 14px !important;
}}

/* Red retake alert box */
.agri-retake-alert {{
  display: flex;
  gap: 14px;
  align-items: flex-start;
  background: var(--dangerbg);
  border: 2px solid var(--danger);
  border-radius: 14px;
  padding: 18px 20px;
  margin-bottom: 16px;
  color: var(--danger);
}}
.agri-retake-alert strong {{
  display: block;
  font-size: calc(19px * var(--scale));
  color: var(--danger);
  margin-bottom: 4px;
}}
.agri-retake-alert p {{
  margin: 0;
  color: var(--ink);
  font-size: calc(15px * var(--scale));
}}

/* Reading progress list */
.agri-prog {{
  list-style: none;
  padding: 0;
  margin: 14px auto;
  max-width: 440px;
  text-align: left;
}}
.agri-prog li {{
  padding: 11px 0 11px 36px;
  border-bottom: 1px solid var(--line);
  position: relative;
  color: var(--muted);
  font-size: calc(15.5px * var(--scale));
}}
.agri-prog li::before {{
  content: "";
  position: absolute;
  left: 6px;
  top: 15px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  border: 2px solid #8B9990;
  background: #FFFFFF;
}}
.agri-prog li.done {{
  color: var(--ink);
}}
.agri-prog li.done::before {{
  background: var(--leaf);
  border-color: var(--leaf);
}}
.agri-prog li.now {{
  color: var(--ink);
  font-weight: 700;
}}
.agri-prog li.now::before {{
  border: 4px solid var(--hazard);
}}

/* Report page: Check-on-bottle amber box, section cards, dose box, conflict cards */
.agri-check-box {{
  background: var(--amberbg);
  border: 2px solid var(--amberborder);
  border-radius: 12px;
  padding: 14px 18px;
  margin: 12px 0 18px;
}}
.agri-check-title {{
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--amber);
  font-weight: 800;
  font-size: calc(16px * var(--scale));
  margin: 0 0 6px 0;
}}
.agri-check-item {{
  border-top: 1px solid #EBD38E;
  padding: 7px 0;
  font-size: calc(14.5px * var(--scale));
  color: var(--ink);
}}
.agri-row-head {{
  display: flex;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  align-items: center;
  margin-bottom: 4px;
}}
.agri-row-label {{
  font-size: calc(13.5px * var(--scale));
  font-weight: 700;
  color: var(--muted);
}}
.agri-row-value {{
  font-size: calc(18px * var(--scale));
  font-weight: 700;
  color: var(--ink);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  margin: 4px 0;
  line-height: 1.35;
}}
.agri-quote {{
  display: inline-block;
  background: #F4F5F0;
  border: 1px solid var(--line);
  border-radius: 4px;
  padding: 3px 8px;
  font-size: calc(13.5px * var(--scale));
  color: var(--ink);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  margin: 4px 0;
}}
.agri-must {{
  color: var(--amber);
  font-weight: 700;
  font-size: calc(13.5px * var(--scale));
  margin: 6px 0 0;
}}
.agri-dose-box {{
  background: var(--amberbg);
  border: 3px solid var(--amberborder);
  border-radius: 12px;
  padding: 14px 16px;
  margin: 6px 0 8px;
}}
.agri-dose-val {{
  font-size: calc(20px * var(--scale));
  font-weight: 800;
  color: var(--ink);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  margin: 6px 0;
}}
.agri-ab-card {{
  border: 2px solid var(--danger);
  border-radius: 10px;
  padding: 10px 12px;
  background: #FFFFFF;
  min-width: 0;
}}
.agri-ab-val {{
  font-size: calc(21px * var(--scale));
  font-weight: 800;
  color: var(--ink);
  overflow-wrap: anywhere;
  margin: 2px 0 4px;
}}
.agri-clip-img img {{
  border: 1px solid var(--line);
  border-radius: 4px;
  max-height: 44px;
  object-fit: contain;
  object-position: left;
  width: auto !important;
  max-width: 100%;
}}
.agri-link-btn .stButton > button {{
  min-height: 36px !important;
  border: none !important;
  background: transparent !important;
  color: var(--muted) !important;
  font-weight: 600 !important;
  font-size: calc(13px * var(--scale)) !important;
  padding: 0 2px !important;
  justify-content: flex-start !important;
  text-decoration: underline !important;
}}
.agri-link-btn .stButton > button:hover {{
  background: transparent !important;
  color: var(--leaf) !important;
}}
.st-key-report_actions {{
  position: sticky !important;
  top: 72px !important;
}}
.st-key-report_section_jumps a {{
  display: block;
  padding: 7px 0;
  border-bottom: 1px solid var(--line);
  color: var(--leaf);
  font-weight: 600;
  text-decoration: none;
  font-size: calc(14.5px * var(--scale));
}}
.st-key-report_section_jumps a:hover {{
  text-decoration: underline;
}}

/* Ask screen chat bubbles */
.st-key-ask_chips .stButton > button {{
  min-height: 44px !important;
  border-radius: 999px !important;
  border: 1.5px solid var(--leaf) !important;
  background: var(--paper) !important;
  color: var(--leaf) !important;
  font-size: calc(14px * var(--scale)) !important;
  padding: 0 14px !important;
}}
.agri-chat-me {{
  margin: 10px 0 6px auto;
  max-width: 82%;
  width: fit-content;
  background: var(--leaf);
  color: #FFFFFF;
  padding: 10px 16px;
  border-radius: 14px 14px 2px 14px;
  font-size: calc(15.5px * var(--scale));
  overflow-wrap: anywhere;
}}
.agri-chat-bot {{
  margin: 4px 0 12px 0;
  max-width: 92%;
  background: var(--paper);
  border: 1px solid var(--line);
  padding: 14px 16px;
  border-radius: 14px 14px 14px 2px;
  font-size: calc(15.5px * var(--scale));
  overflow-wrap: anywhere;
}}
.agri-chat-bot.refuse {{
  border: 2px solid var(--danger);
}}
.agri-chat-refuse-head {{
  display: flex;
  gap: 8px;
  align-items: center;
  color: var(--danger);
  font-weight: 800;
  margin-bottom: 6px;
}}

/* PDF file card & Closed screen bullets */
.agri-file-card {{
  display: flex;
  gap: 14px;
  align-items: center;
  background: var(--field);
  border-radius: 10px;
  padding: 14px;
  margin: 10px 0 14px;
  overflow-wrap: anywhere;
}}
.agri-warn-strip {{
  display: flex;
  gap: 10px;
  align-items: flex-start;
  background: var(--amberbg);
  color: var(--ink);
  border-radius: 8px;
  padding: 12px;
  margin: 8px 0 12px;
  font-size: calc(14.5px * var(--scale));
}}
.agri-before-spray {{
  background: var(--amberbg);
  border: 2px solid var(--amberborder);
  border-radius: 12px;
  padding: 14px 16px;
  margin: 14px 0;
}}
.agri-closed-item {{
  display: flex;
  gap: 10px;
  align-items: center;
  padding: 10px 0;
  border-bottom: 1px solid var(--line);
  font-size: calc(15px * var(--scale));
}}
.agri-dot {{
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--leaf);
  flex: 0 0 auto;
}}

/* Danger text button (Clear all history, Delete profile) */
.st-key-danger_clear_btn .stButton > button,
.st-key-clear_history_btn .stButton > button,
.st-key-delete_profile_btn .stButton > button {{
  border-color: var(--danger) !important;
  color: var(--danger) !important;
  background: #FFFFFF !important;
}}
.st-key-danger_clear_btn .stButton > button p,
.st-key-clear_history_btn .stButton > button p,
.st-key-delete_profile_btn .stButton > button p {{
  color: var(--danger) !important;
}}

/* Compact table rows for Help / Settings */
.agri-kv-row {{
  display: flex;
  justify-content: space-between;
  gap: 12px;
  align-items: center;
  padding: 12px 0;
  border-bottom: 1px solid var(--line);
  font-size: calc(15px * var(--scale));
}}
.agri-kv-row:last-child {{
  border-bottom: none;
}}
.agri-kv-val {{
  color: var(--muted);
  font-size: calc(14px * var(--scale));
  text-align: right;
}}

{desktop_shell_css}

/* ==================== MOBILE (700 px and below) ==================== */
@media (max-width: 700px) {{
  .st-key-desktop_rail {{
    display: none !important;
  }}
  .st-key-report_actions {{
    display: none !important;
  }}
  .agri-tilt-img {{
    display: none !important;
  }}
  .agri-h1 {{
    font-size: calc(25px * var(--scale)) !important;
  }}
  .block-container {{
    padding: {mobile_content_top} 14px {mobile_padding_bottom} !important;
    max-width: 100vw !important;
    width: 100% !important;
    margin-left: 0 !important;
  }}

  /* Fixed Mobile Top Bar */
  .st-key-mobile_topbar {{
    display: block !important;
    position: fixed !important;
    top: 0 !important;
    left: 0 !important;
    right: 0 !important;
    height: 52px !important;
    background: var(--paper) !important;
    border-bottom: 1px solid var(--line) !important;
    padding: 4px 12px !important;
    z-index: 45 !important;
  }}
  .st-key-mobile_topbar [data-testid="stHorizontalBlock"] {{
    display: flex !important;
    flex-direction: row !important;
    flex-wrap: nowrap !important;
    align-items: center !important;
    gap: 6px !important;
  }}
  .st-key-mobile_topbar [data-testid="stColumn"] {{
    width: auto !important;
    min-width: 0 !important;
  }}
  .st-key-mobile_topbar [data-testid="stColumn"]:nth-child(1) {{
    flex: 1 1 auto !important;
  }}
  .st-key-mobile_topbar [data-testid="stColumn"]:nth-child(2) {{
    flex: 0 0 auto !important;
  }}
  .st-key-mobile_topbar [data-testid="stColumn"]:nth-child(3) {{
    flex: 0 0 46px !important;
  }}
  .st-key-mobile_topbar .stButton > button {{
    min-height: 40px !important;
    padding: 0 10px !important;
    font-size: 13px !important;
    border-width: 1px !important;
    border-color: var(--line) !important;
    color: var(--ink) !important;
  }}
  .st-key-mobile_topbar .agri-brand {{
    padding: 0 !important;
    font-size: 16px !important;
  }}

  /* Fixed Safety Banner directly under mobile top bar (or top of bare screens) */
  .st-key-safety_banner_bar {{
    position: fixed !important;
    top: {mobile_banner_top} !important;
    left: 0 !important;
    right: 0 !important;
    z-index: 40 !important;
    margin: 0 !important;
  }}
  .agri-banner {{
    padding: 8px 14px !important;
    font-size: calc(13.5px * var(--scale)) !important;
  }}

  /* Fixed Mobile Bottom 5-Tab Bar — NEVER stacks */
  .st-key-mobile_bottom_tabs {{
    display: block !important;
    position: fixed !important;
    bottom: 0 !important;
    left: 0 !important;
    right: 0 !important;
    height: 62px !important;
    background: var(--paper) !important;
    border-top: 1px solid var(--line) !important;
    padding: 0 2px !important;
    z-index: 50 !important;
  }}
  .st-key-mobile_bottom_tabs [data-testid="stHorizontalBlock"] {{
    display: flex !important;
    flex-direction: row !important;
    flex-wrap: nowrap !important;
    gap: 0 !important;
    height: 62px !important;
  }}
  .st-key-mobile_bottom_tabs [data-testid="stColumn"] {{
    flex: 1 1 0 !important;
    min-width: 0 !important;
    width: 20% !important;
  }}
  .st-key-mobile_bottom_tabs .stButton > button {{
    min-height: 60px !important;
    border: none !important;
    border-radius: 0 !important;
    background: transparent !important;
    color: var(--muted) !important;
    font-size: 11.5px !important;
    font-weight: 600 !important;
    padding: 4px 2px !important;
    white-space: pre-line !important;
    line-height: 1.2 !important;
    width: 100% !important;
  }}
  .st-key-mobile_bottom_tabs .stButton > button[kind="primary"] {{
    color: var(--leaf) !important;
    background: transparent !important;
    box-shadow: inset 0 3px 0 var(--leaf) !important;
    font-weight: 800 !important;
  }}
  .st-key-mobile_bottom_tabs .stButton > button[kind="primary"] p {{
    color: var(--leaf) !important;
  }}

  /* Sticky Report Dock above mobile tabs — NEVER stacks */
  .st-key-mobile_report_dock {{
    display: block !important;
    position: fixed !important;
    bottom: 62px !important;
    left: 0 !important;
    right: 0 !important;
    background: var(--paper) !important;
    border-top: 1px solid var(--line) !important;
    padding: 8px 12px !important;
    z-index: 48 !important;
  }}
  .st-key-mobile_report_dock [data-testid="stHorizontalBlock"] {{
    display: flex !important;
    flex-direction: row !important;
    flex-wrap: nowrap !important;
    gap: 8px !important;
  }}
  .st-key-mobile_report_dock [data-testid="stColumn"]:nth-child(1) {{
    flex: 1 1 0 !important;
    min-width: 0 !important;
  }}
  .st-key-mobile_report_dock [data-testid="stColumn"]:nth-child(2) {{
    flex: 2 1 0 !important;
    min-width: 0 !important;
  }}
  .st-key-mobile_report_dock .stButton > button {{
    min-height: 44px !important;
    padding: 0 10px !important;
    font-size: 14px !important;
  }}

  /* Keep photo action row horizontal on mobile too */
  .st-key-photo_actions_front [data-testid="stColumn"],
  .st-key-photo_actions_back [data-testid="stColumn"],
  .st-key-check_main_actions [data-testid="stColumn"] {{
    flex: 1 1 0 !important;
    min-width: 0 !important;
    width: auto !important;
  }}
  .st-key-photo_actions_front .stButton > button,
  .st-key-photo_actions_back .stButton > button {{
    min-height: 44px !important;
    padding: 0 6px !important;
    font-size: 13px !important;
    border-width: 1px !important;
  }}

  /* Keep Front/Back conflict comparison boxes side-by-side on mobile too */
  .st-key-conflict_pair [data-testid="stHorizontalBlock"] {{
    display: flex !important;
    flex-direction: row !important;
    flex-wrap: nowrap !important;
    gap: 8px !important;
  }}
  .st-key-conflict_pair [data-testid="stColumn"] {{
    flex: 1 1 0 !important;
    min-width: 0 !important;
  }}

  /* Dialogs become bottom sheets on mobile */
  [data-testid="stDialog"] {{
    align-items: flex-end !important;
    padding: 0 !important;
  }}
  [data-testid="stDialog"] [role="dialog"] {{
    width: 100vw !important;
    max-width: 100vw !important;
    margin: 0 !important;
    border-radius: 18px 18px 0 0 !important;
    max-height: 88vh !important;
  }}

  .st-key-bare_card {{
    padding: 20px !important;
    margin: 8px auto !important;
  }}
  .agri-steps li {{
    font-size: calc(11.5px * var(--scale)) !important;
  }}
}}
</style>
""".strip()


# Backwards-compatible default constant for legacy imports.
THEME_CSS = build_theme_css(in_shell=True, text_scale=1.0)
