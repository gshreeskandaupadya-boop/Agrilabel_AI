"""Accessible, responsive theme styles and original inline SVG icon for AgriLabel AI.

Uses strictly offline local/system font stacks and high-contrast colors.
Contains zero untrusted OCR or user-supplied data.
"""

from __future__ import annotations

BRAND_SHIELD_LEAF_SVG = """
<svg xmlns="http://www.w3.org/2000/svg" width="38" height="38" viewBox="0 0 40 40" aria-hidden="true" focusable="false">
  <path d="M20 3 L34 8.5 V19.5 C34 28.2 27.9 34.8 20 37.5 C12.1 34.8 6 28.2 6 19.5 V8.5 Z"
        fill="#14532D" stroke="#DCFCE7" stroke-width="2"/>
  <path d="M20 11 C25.5 11.5 28.5 15.8 28 21.5 C23 22 18.8 19.2 18 14.5 C15.2 17 14 21 15 26 C12.2 22.5 12 17 15.5 13 C16.9 11.5 18.4 11 20 11 Z"
        fill="#DCFCE7"/>
  <path d="M19.5 16.5 V28.5" stroke="#16A34A" stroke-width="2" stroke-linecap="round"/>
</svg>
""".strip()

THEME_CSS = """
<style>
:root {
  --agri-forest: #14532D;
  --agri-green: #16A34A;
  --agri-soft: #DCFCE7;
  --agri-cream: #F6F8F4;
  --agri-card: #FFFFFF;
  --agri-ink: #172B20;
  --agri-muted: #52635A;
  --agri-border: #E2E8E0;
  --agri-amber: #B45309;
  --agri-red: #B91C1C;
  --agri-slate: #475569;
}

html, body, .stApp {
  background-color: var(--agri-cream) !important;
  color: var(--agri-ink) !important;
  font-family: 'Noto Sans', 'Noto Sans Devanagari', 'Noto Sans Kannada', 'Nirmala UI', 'Mangal', 'Tunga', system-ui, -apple-system, sans-serif !important;
  font-size: 16px;
  line-height: 1.55;
  overflow-x: hidden;
}

[data-testid="stHeader"] {
  background: rgba(248, 250, 245, 0.94);
  border-bottom: 1px solid var(--agri-border);
}

[data-testid="stSidebar"] {
  background: #EDF5EE;
  border-right: 1px solid #D2E5D6;
}
[data-testid="stSidebar"] h1, [data-testid="stSidebar"] h2,
[data-testid="stSidebar"] h3, [data-testid="stSidebar"] label,
[data-testid="stSidebar"] p {
  color: #172B20;
}
[data-testid="stSidebar"] [data-baseweb="select"] > div {
  background: #FFFFFF;
  color: #172B20;
  border-color: #9ABBA3;
}
[data-testid="stSidebar"] [data-testid="stCaptionContainer"] {
  color: #405849 !important;
}
[data-testid="stSidebar"] button[kind="primary"],
[data-testid="stSidebar"] button[kind="primary"] p,
[data-testid="stSidebar"] button[kind="primary"] span {
  background: #14532D !important;
  color: #FFFFFF !important;
}
[data-testid="stSidebar"] button[kind="secondary"],
[data-testid="stSidebar"] button[kind="secondary"] p {
  color: #14532D !important;
  background: #FFFFFF !important;
}

.block-container {
  max-width: 1320px;
  padding: 3.5rem 1.5rem 3rem;
}

h1, h2, h3, h4 {
  color: var(--agri-forest) !important;
  letter-spacing: -0.015em;
}

p, li, label, .stMarkdown {
  font-size: 1rem;
  line-height: 1.55;
}

.stCaption, [data-testid="stCaptionContainer"] {
  font-size: 0.92rem !important;
  color: var(--agri-muted) !important;
}

/* Focus visibility & touch targets >= 44px */
button, a, input, select, textarea, [tabindex]:focus-visible {
  outline-offset: 2px;
}
button:focus-visible, input:focus-visible, select:focus-visible, textarea:focus-visible {
  outline: 3px solid var(--agri-green) !important;
}

.stButton > button, .stDownloadButton > button, [data-testid="stFormSubmitButton"] > button {
  min-height: 2.85rem;
  border-radius: 12px;
  font-weight: 700;
  font-size: 0.98rem;
  border: 1px solid var(--agri-border);
  padding: 0.5rem 1rem;
}
.stButton > button[kind="primary"], [data-testid="stFormSubmitButton"] > button[kind="primary"] {
  background: var(--agri-forest) !important;
  border-color: var(--agri-forest) !important;
  color: #FFFFFF !important;
}
.stButton > button[kind="primary"]:hover, [data-testid="stFormSubmitButton"] > button[kind="primary"]:hover {
  background: #166534 !important;
  border-color: #166534 !important;
}

[data-testid="stBaseButton-primary"] p { color: #FFFFFF !important; }
button:disabled { opacity: 0.72; }
.stButton > button[kind="secondary"], .stDownloadButton > button {
  background: #FFFFFF; color: #14532D; border-color: #91AC98;
}
.stButton > button[kind="secondary"]:hover, .stDownloadButton > button:hover {
  border-color: #166534; color: #166534; background: #F3FAF4;
}

/* Cards, Metrics, Uploaders, Expanders */
[data-testid="stVerticalBlockBorderWrapper"] {
  background: var(--agri-card) !important;
  border: 1px solid var(--agri-border) !important;
  border-radius: 14px !important;
  box-shadow: 0 2px 10px rgba(20, 83, 45, 0.04);
}
[data-testid="stMetric"] {
  background: var(--agri-card);
  border: 1px solid var(--agri-border);
  padding: 14px 16px;
  border-radius: 14px;
}
[data-testid="stMetricLabel"] {
  color: var(--agri-muted) !important;
  font-weight: 600;
  font-size: 0.92rem !important;
}
[data-testid="stMetricValue"] {
  color: var(--agri-forest) !important;
  font-weight: 800;
}
[data-testid="stFileUploader"] {
  background: var(--agri-card);
  border: 2px dashed #8BB79B;
  border-radius: 14px;
  padding: 8px;
}
[data-testid="stFileUploader"]:hover {
  border-color: var(--agri-green);
  background: #F4FBF6;
}
[data-testid="stExpander"] {
  background: var(--agri-card);
  border: 1px solid var(--agri-border);
  border-radius: 12px;
}

/* Global Header */
.agri-topbar {
  background: var(--agri-card);
  border: 1px solid var(--agri-border);
  border-radius: 16px;
  padding: 14px 18px;
  margin-bottom: 12px;
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  box-shadow: 0 2px 10px rgba(20, 83, 45, 0.05);
}
.agri-brand {
  display: flex;
  align-items: center;
  gap: 12px;
}
.agri-brand-name {
  font-size: 1.35rem;
  font-weight: 800;
  color: var(--agri-forest);
  line-height: 1.2;
}
.agri-brand-tag {
  font-size: 0.92rem;
  color: var(--agri-muted);
}
.agri-status-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.agri-pill {
  display: inline-block;
  padding: 4px 11px;
  border-radius: 999px;
  font-size: 0.85rem;
  font-weight: 700;
  background: var(--agri-soft);
  color: var(--agri-forest);
  border: 1px solid #B7E4C7;
}
.agri-pill-warn {
  background: #FEF3C7;
  color: #92400E;
  border-color: #FCD34D;
}

/* Hero & Section Blocks */
.agri-hero {
  background: #14532D;
  color: #FFFFFF;
  border-radius: 16px;
  padding: 24px 28px;
  margin-bottom: 16px;
}
.agri-hero-title {
  font-size: 1.95rem;
  font-weight: 800;
  color: #FFFFFF;
  margin: 0 0 8px 0;
  line-height: 1.2;
}
.agri-hero-sub {
  font-size: 1.08rem;
  color: #DCFCE7;
  margin: 0 0 10px 0;
}
.agri-hero-body {
  font-size: 1rem;
  color: #F0FDF4;
  margin: 0;
  max-width: 780px;
}

.agri-section-header {
  font-size: 1.18rem;
  font-weight: 800;
  color: var(--agri-forest);
  border-bottom: 2px solid var(--agri-soft);
  padding-bottom: 6px;
  margin: 18px 0 12px 0;
}

/* Field Cards */
.field-title {
  font-weight: 700;
  font-size: 1.05rem;
  color: var(--agri-forest);
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  justify-content: space-between;
}
.status-pill {
  color: #FFFFFF;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 0.8rem;
  font-weight: 700;
  letter-spacing: 0.02em;
}
.field-value {
  font-size: 1.38rem;
  font-weight: 800;
  color: var(--agri-ink);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  margin: 10px 0;
  line-height: 1.38;
}
.ocr-quote {
  background: #F1F5F0;
  border-left: 4px solid var(--agri-green);
  padding: 10px 12px;
  border-radius: 6px;
  color: var(--agri-ink);
  font-size: 0.96rem;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  margin: 8px 0;
}
.dose-highlight-box {
  background: #FFFBEB;
  border: 2px solid var(--agri-amber);
  border-radius: 14px;
  padding: 14px 16px;
  margin-bottom: 12px;
}
.conflict-card-box {
  background: #FEF2F2;
  border: 2px solid var(--agri-red);
  border-radius: 14px;
  padding: 14px 16px;
  margin-bottom: 12px;
}
.step-card {
  background: var(--agri-card);
  border: 1px solid var(--agri-border);
  border-radius: 14px;
  padding: 16px;
  height: 100%;
}
.step-title {
  font-weight: 800;
  font-size: 1.08rem;
  color: var(--agri-forest);
  margin-bottom: 6px;
}

/* Safety Warning Alert */
.stAlert:has([data-testid="stAlertContentWarning"]) {
  background: #FEF3C7;
  border-color: var(--agri-amber);
  color: #78350F;
}

/* Responsive stacking for tablet and mobile (768px, 390px, 360px) */
@media (max-width: 600px) {
  .block-container {
    padding: 3.5rem 0.75rem 2.25rem;
  }
  [data-testid="stHorizontalBlock"] {
    flex-wrap: wrap !important;
    gap: 0.6rem !important;
  }
  [data-testid="stColumn"] {
    min-width: 100% !important;
    flex: 1 1 100% !important;
  }
  .agri-hero {
    padding: 18px 16px;
  }
  .agri-hero-title {
    font-size: 1.55rem;
  }
  .field-value {
    font-size: 1.25rem;
  }
}
</style>
""".strip()
