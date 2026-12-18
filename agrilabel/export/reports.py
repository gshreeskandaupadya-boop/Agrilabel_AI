"""Local report export builders for AgriLabel AI.

Every export preserves original OCR quotations, field statuses, unresolved
conflicts, missing-field notices, mandatory safety disclaimers, and
translation review-status notices, and explicitly states it is not an official
agricultural safety certificate.
"""

from __future__ import annotations

import csv
import io
import json
from html import escape
from typing import Dict, Optional

import pymupdf

from agrilabel.explanations import get_review_status_note
from agrilabel.schemas import (
    ExtractedField,
    FieldStatus,
    LabelScanResult,
    core_fields_for_category,
    default_action_for_status,
)
from config.settings import (
    MANDATORY_SAFETY_BANNER,
    MIXING_DISCLAIMER,
    READ_OK_DISCLAIMER,
    VERBATIM_DOSE_WARNING,
)

_CERTIFICATE_DISCLAIMER = (
    "Notice: This report summarizes machine-read OCR output and rule-based extraction. "
    "It is NOT an official agricultural safety certificate or legal compliance verification."
)


def _report_disclaimer(scan: LabelScanResult) -> str:
    if scan.scan_id.startswith("synthetic-"):
        return "Synthetic demonstration — not a real agricultural product. Pre-transcribed sample text; live OCR was bypassed. Not a safety certificate."
    return _CERTIFICATE_DISCLAIMER


def _fields_for_export(scan: LabelScanResult) -> list[str]:
    return list(dict.fromkeys((*core_fields_for_category(scan.product_category), *scan.fields.keys())))


def export_json_bytes(scan: LabelScanResult) -> bytes:
    """Serialize the validated scan contract plus review notice as UTF-8 JSON."""
    payload = scan.model_dump(mode="json")
    payload["translation_review_status"] = get_review_status_note(scan.language or "en")
    payload["report_disclaimer"] = _report_disclaimer(scan)
    return json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")


def export_csv_bytes(scan: LabelScanResult) -> bytes:
    """Export core fields, statuses, quotations, and disclaimers as UTF-8 CSV."""
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["safety_banner", MANDATORY_SAFETY_BANNER])
    writer.writerow(["translation_review_status", get_review_status_note(scan.language or "en")])
    writer.writerow(["report_disclaimer", _report_disclaimer(scan)])
    writer.writerow([])
    writer.writerow([
        "field_name",
        "status",
        "value",
        "source_quotation",
        "source_image_id",
        "source_page",
        "action_or_disclaimer",
        "candidates",
    ])
    for fname in _fields_for_export(scan):
        field = scan.fields.get(fname)
        if field is None:
            writer.writerow([
                fname,
                FieldStatus.NOT_DETECTED.value,
                "",
                "",
                "",
                "",
                default_action_for_status(FieldStatus.NOT_DETECTED),
                "",
            ])
            continue
        candidates_str = " | ".join(
            f"{c.value} ({c.source_image_id or 'unknown'})" for c in field.candidate_values
        )
        writer.writerow([
            fname,
            field.status.value,
            field.value or "",
            field.source_quotation or "",
            field.source_image_id or "",
            field.source_page or "",
            field.recommended_action or default_action_for_status(field.status),
            candidates_str,
        ])
    return buf.getvalue().encode("utf-8")


def export_text_summary_bytes(
    scan: LabelScanResult,
    supplementary_fields: Optional[Dict[str, ExtractedField]] = None,
) -> bytes:
    """Build a readable plain-text summary preserving all quotations, conflicts, and disclaimers."""
    lines = [
        "AgriLabel AI — Label Safety Summary",
        f"Scan ID: {scan.scan_id}",
        f"Category: {scan.product_category.value.title()}",
        f"Language: {(scan.language or 'en').upper()}",
        f"Created At: {scan.created_at}",
        f"SAFETY BANNER: {MANDATORY_SAFETY_BANNER}",
        f"DOSE RULE: {VERBATIM_DOSE_WARNING}",
        f"MIXING RULE: {MIXING_DISCLAIMER}",
        f"TRANSLATION REVIEW STATUS: {get_review_status_note(scan.language or 'en')}",
        _report_disclaimer(scan),
        "",
        "--- CORE LABEL FIELDS ---",
    ]
    for fname in _fields_for_export(scan):
        field = scan.fields.get(fname)
        lines.append(f"\n[{fname}]")
        if field is None:
            lines.append(f"  Status: {FieldStatus.NOT_DETECTED.value}")
            lines.append(f"  Action: {default_action_for_status(FieldStatus.NOT_DETECTED)}")
            continue
        lines.append(f"  Status: {field.status.value}")
        lines.append(f"  Value: {field.value or '(None / Unresolved)'}")
        lines.append(f"  Quotation: {field.source_quotation or '(None)'}")
        lines.append(
            f"  Source: {field.source_image_id or 'Unknown'}"
            + (f" (Page {field.source_page})" if field.source_page else "")
        )
        lines.append(f"  Guidance: {field.recommended_action or default_action_for_status(field.status)}")
        if field.candidate_values:
            lines.append("  Candidates:")
            for cand in field.candidate_values:
                lines.append(
                    f"    - {cand.value} | Source: {cand.source_image_id or 'Unknown'} "
                    f"| Quote: {cand.source_quotation or ''}"
                )
    if supplementary_fields:
        lines.append("\n--- ADDITIONAL PRINTED DETAILS ---")
        for fname, field in supplementary_fields.items():
            lines.append(f"- {fname}: {field.value or '(None)'} [{field.status.value}] | Quote: {field.source_quotation or ''}")
    return "\n".join(lines).encode("utf-8")


def export_printable_html_bytes(
    scan: LabelScanResult,
    supplementary_fields: Optional[Dict[str, ExtractedField]] = None,
) -> bytes:
    """Build an HTML-escaped printable safety report with @media print styles."""
    review_note = escape(get_review_status_note(scan.language or "en"))
    rows_html = []
    for fname in _fields_for_export(scan):
        field = scan.fields.get(fname)
        label = escape(fname.replace("_", " ").title())
        if field is None:
            status = FieldStatus.NOT_DETECTED.value
            val = "Not detected"
            quote = ""
            src = "Not available"
            action = default_action_for_status(FieldStatus.NOT_DETECTED)
            cand_html = ""
        else:
            status = field.status.value
            val = field.value or "No single confirmed value"
            quote = field.source_quotation or ""
            src = f"{field.source_image_id or 'Unknown'}" + (
                f" (Page {field.source_page})" if field.source_page else ""
            )
            action = field.recommended_action or default_action_for_status(field.status)
            if field.candidate_values:
                items = "".join(
                    f"<li><strong>{escape(c.value)}</strong> "
                    f"(Source: {escape(c.source_image_id or 'Unknown')}) "
                    f"&mdash; <code>{escape(c.source_quotation or '')}</code></li>"
                    for c in field.candidate_values
                )
                cand_html = f"<div><strong>Conflicting/Candidate Readings:</strong><ul>{items}</ul></div>"
            else:
                cand_html = ""

        dose_note = (
            f"<p class='warn'>{escape(VERBATIM_DOSE_WARNING)}</p>"
            if fname == "dose_instruction"
            else ""
        )
        mix_note = (
            f"<p class='warn'>{escape(MIXING_DISCLAIMER)}</p>"
            if fname == "do_not_mix"
            else ""
        )
        rows_html.append(
            f"<div class='card'>"
            f"<div class='card-head'><strong>{label}</strong> <span class='badge'>{escape(status)}</span></div>"
            f"<div class='val'>{escape(val)}</div>"
            + (f"<div class='quote'>{escape(quote)}</div>" if quote else "")
            + dose_note
            + mix_note
            + cand_html
            + f"<div class='meta'>Source: {escape(src)} | {escape(action)}</div>"
            f"</div>"
        )

    supp_html = ""
    if supplementary_fields:
        items = "".join(
            f"<li><strong>{escape(k.replace('_', ' ').title())}:</strong> "
            f"{escape(v.value or '')} ({escape(v.status.value)}) "
            f"&mdash; <em>{escape(v.source_quotation or '')}</em></li>"
            for k, v in supplementary_fields.items()
        )
        supp_html = f"<h2>Additional Printed Details</h2><ul>{items}</ul>"

    html_doc = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>AgriLabel AI Safety Report - {escape(scan.scan_id)}</title>
<style>
  body {{ font-family: Arial, 'Noto Sans', sans-serif; color: #17251C; background: #F8FAF5; margin: 24px; line-height: 1.5; }}
  .banner {{ background: #FEF3C7; border: 2px solid #B45309; color: #78350F; padding: 12px 16px; border-radius: 10px; font-weight: 700; margin-bottom: 16px; }}
  .meta-box {{ background: #FFFFFF; border: 1px solid #DDE7DF; border-radius: 10px; padding: 12px 16px; margin-bottom: 16px; font-size: 14px; }}
  .card {{ background: #FFFFFF; border: 1px solid #DDE7DF; border-radius: 10px; padding: 14px 16px; margin-bottom: 12px; page-break-inside: avoid; }}
  .card-head {{ display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; }}
  .badge {{ background: #14532D; color: #FFFFFF; padding: 2px 8px; border-radius: 12px; font-size: 12px; }}
  .val {{ font-size: 18px; font-weight: 700; margin: 6px 0; white-space: pre-wrap; }}
  .quote {{ background: #EEF2ED; border-left: 3px solid #15803D; padding: 8px 10px; font-size: 13px; white-space: pre-wrap; margin: 6px 0; }}
  .warn {{ color: #B45309; font-weight: 700; font-size: 13px; }}
  .meta {{ color: #52635A; font-size: 13px; margin-top: 6px; }}
  @media print {{ body {{ background: #FFFFFF; margin: 12px; }} }}
</style>
</head>
<body>
  <h1>AgriLabel AI — Safety Report</h1>
  <div class="banner">{escape(MANDATORY_SAFETY_BANNER)}</div>
  <div class="meta-box">
    <div><strong>Scan ID:</strong> {escape(scan.scan_id)} | <strong>Category:</strong> {escape(scan.product_category.value.title())} | <strong>Language:</strong> {escape((scan.language or 'en').upper())}</div>
    <div><strong>Created:</strong> {escape(scan.created_at)} | <strong>Conflicts detected:</strong> {scan.conflicts_detected}</div>
    <div><strong>Translation Status:</strong> {review_note}</div>
    <div><strong>Disclaimer:</strong> {escape("Matches pre-transcribed sample text; live OCR was bypassed." if scan.scan_id.startswith("synthetic-") else READ_OK_DISCLAIMER)} {escape(_report_disclaimer(scan))}</div>
  </div>
  {"".join(rows_html)}
  {supp_html}
</body>
</html>"""
    return html_doc.encode("utf-8")


def export_pdf_bytes(
    scan: LabelScanResult,
    supplementary_fields: Optional[Dict[str, ExtractedField]] = None,
) -> bytes:
    """Generate a local multi-page PDF safety report via PyMuPDF without external dependencies."""
    html_text = export_printable_html_bytes(scan, supplementary_fields=supplementary_fields).decode("utf-8")
    story = pymupdf.Story(html=html_text)
    buf = io.BytesIO()
    writer = pymupdf.DocumentWriter(buf)
    mediabox = pymupdf.paper_rect("a4")
    where = mediabox + (36, 36, -36, -36)
    more = True
    while more:
        dev = writer.begin_page(mediabox)
        more, _ = story.place(where)
        story.draw(dev, None)
        writer.end_page()
    writer.close()
    return buf.getvalue()
