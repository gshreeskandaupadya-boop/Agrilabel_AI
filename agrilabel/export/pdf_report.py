"""Offline single A4 PDF safety report builder for AgriLabel AI (PyMuPDF).

Features:
- Strictly offline using local uncompressed Noto TTF fonts in assets/fonts/pdf/
  so English, Hindi (Devanagari), and Kannada render cleanly with zero network.
- All OCR and user-derived text is HTML-escaped via html.escape().
- Carries every mandatory notice: safety banner on every page, verbatim dose
  warning, mixing disclaimer, READ_OK / synthetic demo disclaimer, translation
  review status, all conflict candidates (never choosing one), and explicit
  non-certificate notice.
- Evidence crops are optional in-memory PNG bytes; omitted for synthetic demos
  and conflict rows, falling back to exact printed quotations.
- Handles arbitrarily long text safely across page breaks without raising or
  clipping.
"""

from __future__ import annotations

import re
from datetime import datetime, timezone
from html import escape
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

import pymupdf

from agrilabel.explanations import get_phrase, get_review_status_note
from agrilabel.schemas import (
    ExtractedField,
    FieldStatus,
    LabelScanResult,
    ProductCategory,
    default_action_for_status,
)
from config.settings import (
    MANDATORY_SAFETY_BANNER,
    MIXING_DISCLAIMER,
    READ_OK_DISCLAIMER,
    VERBATIM_DOSE_WARNING,
)

PDF_FONTS_DIR = Path(__file__).resolve().parents[2] / "assets" / "fonts" / "pdf"

W, H, M = 595.0, 842.0, 40.0
INK, LEAF, HAZ, RED, AMBER, SLATE = (
    "#10221A",
    "#14532D",
    "#F2C200",
    "#B3261E",
    "#8A4B00",
    "#44546A",
)
LINE_HEX = "#D3DBD5"
AMBER_BG = "#FFF4D6"
AMBER_BORDER = "#D49A00"

STATUS_META: Dict[str, Tuple[str, str]] = {
    "READ_OK": ("Read from label", SLATE),
    "CONFLICT": ("Front and back differ", RED),
    "AMBIGUOUS": ("Unclear, check bottle", AMBER),
    "UNREADABLE": ("Could not read", RED),
    "NOT_DETECTED": ("Not detected by scan", SLATE),
    "NOT_APPLICABLE": ("Does not apply", SLATE),
}

_FONT_CSS = """
@font-face { font-family: 'AgriNoto'; font-weight: 400; src: url('noto-sans-latin-400-normal.ttf'); }
@font-face { font-family: 'AgriNoto'; font-weight: 700; src: url('noto-sans-latin-700-normal.ttf'); }
@font-face { font-family: 'AgriNotoHi'; font-weight: 400; src: url('noto-sans-devanagari-devanagari-600-normal.ttf'); }
@font-face { font-family: 'AgriNotoHi'; font-weight: 700; src: url('noto-sans-devanagari-devanagari-600-normal.ttf'); }
@font-face { font-family: 'AgriNotoKn'; font-weight: 400; src: url('noto-sans-kannada-kannada-600-normal.ttf'); }
@font-face { font-family: 'AgriNotoKn'; font-weight: 700; src: url('noto-sans-kannada-kannada-600-normal.ttf'); }
"""

CSS = f"""
{_FONT_CSS}
* {{ font-family: 'AgriNoto', 'AgriNotoHi', 'AgriNotoKn', sans-serif; margin: 0; padding: 0; font-variant-ligatures: none; font-feature-settings: "liga" 0, "clig" 0, "dlig" 0; }}
p, h1, h2 {{ margin: 0; padding: 0; }}
body {{ color: {INK}; font-size: 9.8px; line-height: 1.38; }}
h1 {{ font-size: 20px; line-height: 1.22; font-weight: 700; color: {INK}; }}
h2 {{ font-size: 12px; line-height: 1.3; font-weight: 700; color: {LEAF}; }}
.s {{ font-size: 8.2px; color: {SLATE}; line-height: 1.32; }}
b, strong {{ font-weight: 700; }}
"""

_CERTIFICATE_DISCLAIMER = (
    "Not an official agricultural safety certificate or legal compliance verification."
)
_SYNTHETIC_NOTICE = (
    "Synthetic demonstration — not a real agricultural product. "
    "Pre-transcribed sample text; live OCR was bypassed. "
    "Do not use for any real spraying."
)

# Spec section 6 canonical section ordering.
SECTION_ORDER: Tuple[Tuple[str, str, Tuple[str, ...]], ...] = (
    (
        "safety",
        "Safety first",
        ("protective_equipment", "toxicity_warning", "precautions", "first_aid", "do_not_mix"),
    ),
    (
        "use",
        "Use on the crop",
        ("dose_instruction", "crops_printed", "application_method", "waiting_period"),
    ),
    (
        "storage",
        "Storage and disposal",
        ("storage_instruction", "disposal_instruction"),
    ),
    (
        "about",
        "About the product",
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

FIELD_LABELS: Dict[str, str] = {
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


def _rgb(hex_color: str) -> Tuple[float, float, float]:
    return tuple(int(hex_color[i : i + 2], 16) / 255.0 for i in (1, 3, 5))  # type: ignore[return-value]


def _archive() -> Optional[pymupdf.Archive]:
    if PDF_FONTS_DIR.is_dir():
        return pymupdf.Archive(str(PDF_FONTS_DIR))
    return None


def _measure_height(html: str, width: float, arch: Optional[pymupdf.Archive]) -> float:
    """Measure rendered height of an HTML snippet; returns a huge fallback if taller than 1800pt."""
    doc = pymupdf.open()
    try:
        page = doc.new_page(width=W, height=2200)
        spare, _ = page.insert_htmlbox(
            pymupdf.Rect(0, 0, max(20.0, width), 2150),
            html,
            css=CSS,
            archive=arch,
            scale_low=1,
        )
        if spare < 0:
            return 2200.0
        return max(10.0, 2150.0 - float(spare) + 3.0)
    finally:
        doc.close()


def _split_long_text(text: str, max_chars: int = 1200) -> List[str]:
    """Split oversized values on line/word boundaries so blocks never overflow one PDF page."""
    if len(text) <= max_chars:
        return [text]
    chunks: List[str] = []
    cur: List[str] = []
    cur_len = 0
    for para in text.splitlines() or [text]:
        if len(para) > max_chars:
            # Flush pending lines then slice hard on spaces.
            if cur:
                chunks.append("\n".join(cur))
                cur = []
                cur_len = 0
            start = 0
            while start < len(para):
                end = min(len(para), start + max_chars)
                if end < len(para):
                    sp = para.rfind(" ", start, end)
                    if sp > start + max_chars // 2:
                        end = sp
                chunks.append(para[start:end].strip())
                start = end
        else:
            if cur_len + len(para) + 1 > max_chars and cur:
                chunks.append("\n".join(cur))
                cur = [para]
                cur_len = len(para)
            else:
                cur.append(para)
                cur_len += len(para) + 1
    if cur:
        chunks.append("\n".join(cur))
    return [c for c in chunks if c]


def _human_source(image_id: Optional[str], page: Optional[int], side_map: Dict[str, str]) -> str:
    if not image_id:
        return ""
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
    return f"{base} (p. {page})" if page and page > 1 else base


def pdf_filename_for_scan(scan: LabelScanResult) -> str:
    """Return AgriLabel_<Product>_<YYYY-MM-DD>.pdf with safe filename characters."""
    prod_field = scan.fields.get("product_name")
    raw_name = prod_field.value if prod_field and prod_field.value else "Label_Report"
    safe = re.sub(r"[^A-Za-z0-9]+", "_", raw_name).strip("_")[:48] or "Label_Report"
    date_str = ""
    if scan.created_at:
        m = re.match(r"^(\d{4}-\d{2}-\d{2})", scan.created_at)
        if m:
            date_str = m.group(1)
    if not date_str:
        date_str = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    return f"AgriLabel_{safe}_{date_str}.pdf"


class _PdfDoc:
    def __init__(self, report: Dict[str, Any]) -> None:
        self.r = report
        self.doc = pymupdf.open()
        self.arch = _archive()
        self.y = 68.0
        self.page: pymupdf.Page
        self.new_page()

    def new_page(self) -> None:
        self.page = self.doc.new_page(width=W, height=H)
        # Top leaf header bar
        self.page.draw_rect(pymupdf.Rect(0, 0, W, 34), color=None, fill=_rgb(LEAF))
        self.draw_text(
            M,
            9,
            W - 2 * M,
            '<b style="color:#ffffff;font-size:11.5px">AgriLabel AI: label safety report</b>',
        )
        # Mandatory hazard banner on EVERY page (with subtle dark bottom edge)
        self.page.draw_rect(pymupdf.Rect(0, 34, W, 55), color=None, fill=_rgb(HAZ))
        self.page.draw_line((0, 55), (W, 55), color=(0.07, 0.07, 0.07), width=2.2)
        self.draw_text(
            M,
            38,
            W - 2 * M,
            f'<b style="font-size:10.5px;color:#111111">{escape(MANDATORY_SAFETY_BANNER)}</b>',
        )
        self.y = 68.0

    def draw_text(self, x: float, y: float, width: float, html: str, max_h: float = 2000.0) -> float:
        h = min(max_h, _measure_height(html, width, self.arch))
        self.page.insert_htmlbox(
            pymupdf.Rect(x, y, x + width, min(H - 52.0, y + h + 2.0)),
            html,
            css=CSS,
            archive=self.arch,
            scale_low=0.85,
        )
        return h

    def ensure_room(self, needed: float) -> bool:
        if self.y + needed > H - 60.0 and self.y > 72.0:
            self.new_page()
            return True
        return False

    def block(
        self,
        html: str,
        *,
        fill: Optional[str] = None,
        border: Optional[str] = None,
        border_w: float = 1.5,
        pad: float = 8.0,
        gap: float = 8.0,
    ) -> None:
        inner_w = W - 2 * M - 2 * pad
        body_h = _measure_height(html, inner_w, self.arch)
        total_h = body_h + 2 * pad
        if total_h > H - 140.0:
            # Split oversized block safely: draw at top of fresh page inside available frame
            self.ensure_room(H)
            available = H - 62.0 - self.y - 2 * pad
            if fill or border:
                self.page.draw_rect(
                    pymupdf.Rect(M, self.y, W - M, H - 60.0),
                    width=border_w,
                    color=_rgb(border) if border else None,
                    fill=_rgb(fill) if fill else None,
                )
            self.page.insert_htmlbox(
                pymupdf.Rect(M + pad, self.y + pad, M + pad + inner_w, H - 62.0 - pad),
                html,
                css=CSS,
                archive=self.arch,
                scale_low=0.72,
            )
            self.y = H - 58.0
            return

        self.ensure_room(total_h)
        if fill or border:
            self.page.draw_rect(
                pymupdf.Rect(M, self.y, W - M, self.y + total_h),
                width=border_w,
                color=_rgb(border) if border else None,
                fill=_rgb(fill) if fill else None,
            )
        self.page.insert_htmlbox(
            pymupdf.Rect(M + pad, self.y + pad, M + pad + inner_w, self.y + pad + body_h + 2.0),
            html,
            css=CSS,
            archive=self.arch,
            scale_low=1,
        )
        self.y += total_h + gap

    @staticmethod
    def _crop_size(png: bytes, max_w: float, max_h: float = 34.0) -> Tuple[float, float]:
        pm = pymupdf.Pixmap(png)
        if pm.width <= 0 or pm.height <= 0:
            return 0.0, 0.0
        k = min(max_w / float(pm.width), max_h / float(pm.height), 1.0)
        return float(pm.width) * k, float(pm.height) * k

    def section_heading(self, title: str) -> None:
        h2h = _measure_height(f"<h2>{escape(title)}</h2>", W - 2 * M, self.arch)
        self.ensure_room(h2h + 44.0)
        self.page.insert_htmlbox(
            pymupdf.Rect(M, self.y, W - M, self.y + h2h + 2.0),
            f"<h2>{escape(title)}</h2>",
            css=CSS,
            archive=self.arch,
            scale_low=1,
        )
        self.page.draw_line(
            (M, self.y + h2h + 2.0),
            (W - M, self.y + h2h + 2.0),
            color=_rgb(LEAF),
            width=1.5,
        )
        self.y += h2h + 6.0

    def dose_row(self, f: Dict[str, Any], *, first_in_section: bool, section_title: str) -> None:
        if first_in_section:
            self.ensure_room(130.0)
            self.section_heading(section_title)
        status_key = f["status"]
        status_lbl, colour = STATUS_META.get(status_key, STATUS_META["NOT_DETECTED"])
        raw_val = f.get("value") or ""
        chunks = _split_long_text(raw_val, max_chars=900) if raw_val else [""]
        for idx, chunk in enumerate(chunks):
            val_html = (
                escape(chunk).replace("\n", "<br>")
                if chunk
                else "No value shown. Check the printed label."
            )
            head = (
                f'<p class="s"><b>Dose, exactly as printed</b> &nbsp; '
                f'<span style="color:{colour}"><b>{escape(status_lbl)}</b></span></p>'
                if idx == 0
                else f'<p class="s"><b>Dose, continued ({idx + 1}/{len(chunks)})</b></p>'
            )
            quote_html = ""
            if idx == len(chunks) - 1 and f.get("quote"):
                q_short = f["quote"] if len(f["quote"]) <= 500 else f["quote"][:500] + "..."
                quote_html = (
                    f'<p class="s" style="margin-top:3px">&ldquo;{escape(q_short)}&rdquo; '
                    f'{escape(f.get("source", ""))}</p>'
                )
            tail = (
                f'<p style="color:{RED};font-size:9px;margin-top:4px"><b>{escape(VERBATIM_DOSE_WARNING)}</b></p>'
                if idx == len(chunks) - 1
                else ""
            )
            html = f'{head}<p style="font-size:12px;margin-top:3px"><b>{val_html}</b></p>{quote_html}{tail}'
            self.block(html, fill=AMBER_BG, border=AMBER_BORDER, border_w=1.8, pad=9.0, gap=8.0)

    def row(self, f: Dict[str, Any], section: Optional[str] = None) -> None:
        """3-column row: label | value+proof/candidates | status. Splits safely only if >1 page."""
        status_key = f["status"]
        status_lbl, colour = STATUS_META.get(status_key, STATUS_META["NOT_DETECTED"])
        x2 = M + 108.0
        x3 = W - M - 102.0
        vw = x3 - x2 - 10.0

        crop: Optional[bytes] = None
        if status_key == "CONFLICT" or f.get("candidates"):
            parts = []
            for c in f.get("candidates", []):
                c_val = escape(c.get("value", ""))
                c_src = escape(c.get("source", "Label"))
                c_quote = escape((c.get("quote") or "")[:400])
                parts.append(
                    f'<p style="margin-bottom:2px"><b>{c_src}: {c_val}</b></p>'
                    + (f'<p class="s" style="margin-bottom:4px">&ldquo;{c_quote}&rdquo;</p>' if c_quote else "")
                )
            parts.append(
                f'<p style="color:{AMBER};font-size:9px"><b>The app does not choose between conflicting values. Check the bottle.</b></p>'
            )
            html = "".join(parts)
            row_chunks = [html]
        elif f.get("value"):
            crop = f.get("crop")
            val_chunks = _split_long_text(str(f["value"]), max_chars=900)
            row_chunks = []
            for idx, v_chunk in enumerate(val_chunks):
                seg = f'<p style="font-size:10.5px"><b>{escape(v_chunk).replace(chr(10), "<br>")}</b></p>'
                if idx == len(val_chunks) - 1 and not crop and f.get("quote"):
                    q_txt = str(f["quote"])
                    if len(q_txt) > 500:
                        q_txt = q_txt[:500] + "..."
                    seg += (
                        f'<p class="s" style="margin-top:2px">&ldquo;{escape(q_txt)}&rdquo; '
                        f'{escape(f.get("source", ""))}</p>'
                    )
                row_chunks.append(seg)
        else:
            msg = (
                "Not detected by scan. Check the printed label."
                if status_key == "NOT_DETECTED"
                else "No value shown. Check the printed label."
            )
            row_chunks = [f'<p style="color:{SLATE}">{escape(msg)}</p>']

        if f.get("note"):
            row_chunks[-1] += (
                f'<p style="color:{AMBER};font-size:8.6px;margin-top:3px"><b>{escape(f["note"])}</b></p>'
            )

        for ci, html in enumerate(row_chunks):
            use_crop = crop if ci == len(row_chunks) - 1 else None
            th = _measure_height(html, vw, self.arch)
            cw, ch = self._crop_size(use_crop, vw) if use_crop else (0.0, 0.0)
            block_h = max(th + (ch + 4.0 if use_crop else 0.0), 22.0) + 10.0

            sec_for_this = section if ci == 0 else None
            needed = block_h + (24.0 if sec_for_this else 0.0)
            if self.ensure_room(needed):
                sec_for_this = sec_for_this or f.get("_section")
            if sec_for_this:
                self.section_heading(sec_for_this)

            # Safety clamp if a single chunk is still somehow taller than one page
            max_usable = max(60.0, H - 64.0 - self.y - 10.0)
            draw_h = min(block_h, max_usable + 10.0)
            top = self.y + 5.0
            lbl_text = f["label"] if ci == 0 else f'{f["label"]} (cont.)'
            self.page.insert_htmlbox(
                pymupdf.Rect(M, top, M + 100.0, top + draw_h),
                f'<b style="color:{SLATE};font-size:9px">{escape(lbl_text)}</b>',
                css=CSS,
                archive=self.arch,
                scale_low=0.9,
            )
            self.page.insert_htmlbox(
                pymupdf.Rect(x2, top, x2 + vw, top + max(18.0, th + 2.0)),
                html,
                css=CSS,
                archive=self.arch,
                scale_low=0.82,
            )
            if use_crop and cw > 0 and ch > 0:
                img_top = min(H - 68.0 - ch, top + th + 3.0)
                if img_top > top + 8.0:
                    self.page.insert_image(
                        pymupdf.Rect(x2, img_top, x2 + cw, img_top + ch),
                        stream=use_crop,
                    )
            status_html = (
                f'<p style="color:{colour};font-size:8.2px;text-align:right"><b>{escape(status_lbl)}</b></p>'
                + (
                    f'<p class="s" style="text-align:right">{escape(f.get("source", ""))}</p>'
                    if use_crop and f.get("source")
                    else ""
                )
            )
            self.page.insert_htmlbox(
                pymupdf.Rect(x3, top, W - M, top + draw_h),
                status_html,
                css=CSS,
                archive=self.arch,
                scale_low=0.9,
            )
            self.y += draw_h
            self.page.draw_line((M, self.y), (W - M, self.y), color=_rgb(LINE_HEX), width=0.6)

    def footer(self) -> None:
        total = self.doc.page_count
        scan_id = str(self.r.get("scan_id", ""))
        for idx, page in enumerate(self.doc, 1):
            page.draw_line((M, H - 48.0), (W - M, H - 48.0), color=_rgb(LINE_HEX), width=0.6)
            footer_html = (
                f'<p class="s">{escape(_CERTIFICATE_DISCLAIMER)} {escape(MANDATORY_SAFETY_BANNER)}</p>'
                f'<p class="s">Scan ID {escape(scan_id)} &bull; Page {idx} of {total}</p>'
            )
            page.insert_htmlbox(
                pymupdf.Rect(M, H - 43.0, W - M, H - 10.0),
                footer_html,
                css=CSS,
                archive=self.arch,
                scale_low=0.9,
            )


def build_pdf_from_dict(report: Dict[str, Any]) -> Tuple[bytes, int]:
    """Render a normalized report dict to A4 PDF bytes and page count."""
    d = _PdfDoc(report)
    if report.get("demo"):
        d.block(
            f'<p style="color:{RED};font-size:9.5px"><b>{escape(report["demo"])}</b></p>',
            fill="#FCEDEC",
            border=RED,
            pad=7.0,
            gap=9.0,
        )

    d.block(
        f'<h1>{escape(report.get("product_name") or "Product name not detected")}</h1>'
        f'<p class="s" style="margin-top:3px;font-size:9.5px">{escape(report.get("subtitle", ""))}</p>',
        pad=0.0,
        gap=8.0,
    )

    if report.get("warnings"):
        w_html = "".join(f'<p style="margin-top:2px">&bull; {escape(w)}</p>' for w in report["warnings"][:6])
        d.block(
            f'<p style="color:{AMBER};font-size:9.5px"><b>Scan notes</b></p>{w_html}',
            fill=AMBER_BG,
            border=AMBER_BORDER,
            pad=7.0,
            gap=8.0,
        )

    all_fields = [f for s in report.get("sections", []) for f in s.get("fields", [])]
    to_check = [f for f in all_fields if f.get("status") not in ("READ_OK", "NOT_APPLICABLE")]
    if to_check:
        items = "".join(
            f'<p style="margin-top:2px">&bull; <b>{escape(f["label"])}:</b> '
            f'{escape(STATUS_META.get(f["status"], ("Check bottle", SLATE))[0].lower())}</p>'
            for f in to_check
        )
        d.block(
            f'<p style="color:{AMBER};font-size:10.5px"><b>Check these on the bottle ({len(to_check)})</b></p>{items}',
            fill=AMBER_BG,
            border=AMBER_BORDER,
            pad=8.0,
            gap=10.0,
        )

    for section in report.get("sections", []):
        fields = section.get("fields", [])
        if not fields:
            continue
        first = True
        for field in fields:
            entry = dict(field, _section=section["title"])
            if entry.get("dose"):
                d.dose_row(entry, first_in_section=first, section_title=section["title"])
            else:
                d.row(entry, section["title"] if first else None)
            first = False
        d.y += 10.0

    # Mandatory report disclaimer & translation review block
    read_ok_note = (
        "Matches pre-transcribed sample text; live OCR was bypassed."
        if report.get("demo")
        else READ_OK_DISCLAIMER
    )
    d.block(
        f'<p class="s"><b>About this report.</b> '
        f'{escape(read_ok_note)} '
        f'"Not detected by scan" does not mean the information is missing from the label. '
        f'{escape(MIXING_DISCLAIMER)} '
        f'{escape(report.get("translation_notice", ""))}</p>',
        pad=0.0,
        gap=4.0,
    )

    d.footer()
    d.doc.set_metadata(
        {
            "title": f'AgriLabel report: {report.get("product_name") or report.get("scan_id", "")}',
            "producer": "AgriLabel AI (Offline)",
        }
    )
    # Note: Do not subset Indic fonts if it breaks shaping/glyph extraction in some readers;
    # the 4 bundled TTFs total only ~350KB uncompressed (~180KB deflated inside PDF).
    page_count = d.doc.page_count
    pdf_bytes = d.doc.tobytes(garbage=4, deflate=True)
    d.doc.close()
    return pdf_bytes, page_count


def _entry_from_field(
    fname: str,
    field: Optional[ExtractedField],
    side_map: Dict[str, str],
    clips: Dict[str, Dict[str, object]],
    *,
    is_synthetic: bool,
    language_code: str,
) -> Dict[str, Any]:
    label_key = f"field_{fname}"
    label_localized = get_phrase(label_key, language_code)
    label = FIELD_LABELS.get(fname, fname.replace("_", " ").title())
    if label_localized != label_key and language_code == "en":
        label = label_localized
    elif label_localized != label_key:
        # Keep English label with localized fallback? PDF shows crisp native script too!
        label = label_localized

    if field is None:
        return {
            "label": label,
            "status": FieldStatus.NOT_DETECTED.value,
            "value": None,
            "quote": None,
            "source": "",
            "crop": None,
            "dose": fname == "dose_instruction",
            "note": MIXING_DISCLAIMER if fname == "do_not_mix" else None,
        }

    crop_bytes: Optional[bytes] = None
    if not is_synthetic and field.status != FieldStatus.CONFLICT and not field.candidate_values:
        clip_entry = clips.get(fname)
        if clip_entry and isinstance(clip_entry.get("clip_png"), (bytes, bytearray)):
            crop_bytes = bytes(clip_entry["clip_png"])

    candidates: List[Dict[str, str]] = []
    for cand in field.candidate_values:
        candidates.append(
            {
                "source": _human_source(cand.source_image_id, cand.source_page, side_map) or "Label",
                "value": cand.value,
                "quote": cand.source_quotation or "",
            }
        )

    note: Optional[str] = None
    if fname == "do_not_mix":
        note = MIXING_DISCLAIMER
    elif field.status == FieldStatus.READ_OK and field.recommended_action and is_synthetic:
        note = field.recommended_action

    return {
        "label": label,
        "status": field.status.value,
        "value": field.value,
        "quote": field.source_quotation,
        "source": _human_source(field.source_image_id, field.source_page, side_map),
        "crop": crop_bytes,
        "candidates": candidates,
        "dose": fname == "dose_instruction",
        "note": note,
    }


def scan_to_pdf_dict(
    scan: LabelScanResult,
    *,
    clips: Optional[Dict[str, Dict[str, object]]] = None,
    supplementary_fields: Optional[Dict[str, ExtractedField]] = None,
    is_synthetic: bool = False,
) -> Dict[str, Any]:
    """Map a LabelScanResult into the normalized report dictionary consumed by build_pdf_from_dict()."""
    synthetic = is_synthetic or scan.scan_id.startswith("synthetic-")
    clip_map = {} if synthetic else (clips or {})
    side_map = {img.image_id: img.side for img in scan.source_images}
    lang = scan.language or "en"

    all_fields: Dict[str, ExtractedField] = dict(scan.fields)
    if supplementary_fields:
        for k, v in supplementary_fields.items():
            if k not in all_fields:
                all_fields[k] = v

    sections_out: List[Dict[str, Any]] = []
    placed: set[str] = {"product_name"}

    for sec_id, sec_title, keys in SECTION_ORDER:
        sec_fields: List[Dict[str, Any]] = []
        for fname in keys:
            placed.add(fname)
            fobj = all_fields.get(fname)
            # Category applicability matching spec section 6
            if fobj is None:
                if fname == "npk_grade" and scan.product_category != ProductCategory.FERTILIZER:
                    continue
                if fname in ("composition", "concentration", "product_type"):
                    continue
                if fname == "expiry_date" and scan.product_category != ProductCategory.PESTICIDE:
                    continue
            if fobj is not None and fobj.status == FieldStatus.NOT_APPLICABLE:
                continue
            sec_fields.append(
                _entry_from_field(
                    fname,
                    fobj,
                    side_map,
                    clip_map,
                    is_synthetic=synthetic,
                    language_code=lang,
                )
            )
        if sec_fields:
            sections_out.append({"id": sec_id, "title": sec_title, "fields": sec_fields})

    # Include any extra fields present on the scan so nothing is ever lost.
    extras: List[Dict[str, Any]] = []
    for fname, fobj in all_fields.items():
        if fname in placed or fobj.status == FieldStatus.NOT_APPLICABLE:
            continue
        extras.append(
            _entry_from_field(
                fname,
                fobj,
                side_map,
                clip_map,
                is_synthetic=synthetic,
                language_code=lang,
            )
        )
    if extras:
        sections_out.append({"id": "extra", "title": "Other printed details", "fields": extras})

    prod_field = all_fields.get("product_name")
    product_name = prod_field.value if prod_field and prod_field.value else "Product name not detected"

    sides = []
    if any(s.side == "front" for s in scan.source_images):
        sides.append("front")
    if any(s.side == "back" for s in scan.source_images):
        sides.append("back")
    sides_str = " and ".join(sides) if sides else ("sample text" if synthetic else "label image")
    date_part = scan.created_at[:10] if scan.created_at else datetime.now(timezone.utc).strftime("%Y-%m-%d")
    subtitle = (
        f"{scan.product_category.value.title()} category. "
        f"Date: {date_part}. Source: {sides_str}. "
        f"Conflicts detected: {scan.conflicts_detected}."
    )

    warnings = [w for w in scan.warnings if not (synthetic and "synthetic" in w.lower())]

    return {
        "scan_id": scan.scan_id,
        "product_name": product_name,
        "subtitle": subtitle,
        "demo": _SYNTHETIC_NOTICE if synthetic else None,
        "warnings": warnings,
        "translation_notice": get_review_status_note(lang),
        "sections": sections_out,
        "default_not_detected": default_action_for_status(FieldStatus.NOT_DETECTED),
    }


def export_pdf_bytes_with_count(
    scan: LabelScanResult,
    *,
    clips: Optional[Dict[str, Dict[str, object]]] = None,
    supplementary_fields: Optional[Dict[str, ExtractedField]] = None,
    is_synthetic: bool = False,
) -> Tuple[bytes, int]:
    """Generate the single offline A4 PDF report and return (pdf_bytes, page_count)."""
    report = scan_to_pdf_dict(
        scan,
        clips=clips,
        supplementary_fields=supplementary_fields,
        is_synthetic=is_synthetic,
    )
    return build_pdf_from_dict(report)


def export_pdf_bytes(
    scan: LabelScanResult,
    supplementary_fields: Optional[Dict[str, ExtractedField]] = None,
    *,
    clips: Optional[Dict[str, Dict[str, object]]] = None,
    is_synthetic: bool = False,
) -> bytes:
    """Generate the single offline A4 PDF report bytes for download."""
    data, _ = export_pdf_bytes_with_count(
        scan,
        clips=clips,
        supplementary_fields=supplementary_fields,
        is_synthetic=is_synthetic,
    )
    return data
