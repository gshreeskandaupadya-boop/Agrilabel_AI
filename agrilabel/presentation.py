"""Bridge real OCR pages and the existing deterministic extraction pipeline."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Sequence
from uuid import uuid4

from agrilabel.evidence import associate_evidence_for_fields
from agrilabel.extraction import extract_fields_pipeline_b, extract_supplementary_details
from agrilabel.ocr.engine import OCRWord
from agrilabel.ocr.scanner import OCRScanResult
from agrilabel.schemas import ExtractedField, FieldStatus, LabelScanResult, ProductCategory, SourceImageInfo
from agrilabel.validation import detect_front_back_conflicts, validate_and_assign_statuses

# This sample is educational only. It deliberately contains no chemical dose or advice.
SAMPLE_TEXT = """SYNTHETIC DEMONSTRATION - NOT A REAL AGRICULTURAL PRODUCT
Product Name: Educational Sample
Active Ingredient: Fictional Placeholder
Manufacturer: Example Classroom
Storage: See original printed label.
"""

@dataclass
class TextPage:
    source_id: str
    page: int
    text: str
    words: Sequence[OCRWord]


def build_report(pages: Sequence[TextPage], category: ProductCategory, language: str = 'en', *, synthetic: bool = False, source_images: list[SourceImageInfo] | None = None) -> LabelScanResult:
    """Extract and compare each page separately. No confidence/boxes for transcription."""
    merged: dict[str, ExtractedField] = {}
    for page in pages:
        current = extract_fields_pipeline_b(page.text, category, page.source_id, page.page)
        current.update(extract_supplementary_details(page.text, category, page.source_id, page.page))
        # No quotation/value may be promoted unless it actually occurs in this page's text.
        for name, field in list(current.items()):
            if field.value and (not field.source_quotation or field.source_quotation not in page.text or field.value not in field.source_quotation):
                current[name] = field.model_copy(update={'value': None, 'source_quotation': None, 'status': FieldStatus.AMBIGUOUS, 'recommended_action': 'Check the physical label carefully.', 'validation_notes': field.validation_notes + ['Quotation/value could not be verified against this source.']})
        if page.words:
            current = associate_evidence_for_fields(current, page.words)
        current = validate_and_assign_statuses(current)
        merged = detect_front_back_conflicts(merged, current)
    required = ('product_name', 'product_type', 'active_ingredient', 'composition', 'concentration', 'manufacturer',
                'crops_printed', 'dose_instruction', 'application_method', 'waiting_period', 'protective_equipment',
                'precautions', 'first_aid', 'do_not_mix', 'toxicity_warning', 'storage_instruction', 'disposal_instruction')
    for field_name in required:
        if field_name not in merged:
            merged[field_name] = ExtractedField(field_name=field_name, status=FieldStatus.NOT_DETECTED)
    if synthetic:
        for field_name, field in list(merged.items()):
            if field.status == FieldStatus.READ_OK:
                merged[field_name] = field.model_copy(update={'recommended_action': 'Matches pre-transcribed sample text; live OCR was bypassed.'})
    return LabelScanResult(read_ok_disclaimer=('Matches pre-transcribed sample text; live OCR was bypassed.' if synthetic else 'Matches scanned text. Not independently verified.'), scan_id=('synthetic-' if synthetic else 'scan-') + uuid4().hex[:12],
        product_category=category, language=language, fields=merged,
        source_images=source_images or [], raw_ocr_text='\n\n'.join(f'[{p.source_id}]\n{p.text}' for p in pages),
        warnings=['Synthetic demonstration — not a real agricultural product. Pre-transcribed sample text; live OCR was bypassed.'] if synthetic else [])


def report_from_ocr(ocr: OCRScanResult, language: str = 'en') -> LabelScanResult:
    if not ocr.sources or any(not source.raw_text.strip() for source in ocr.sources):
        raise ValueError('No complete OCR text is available. Please retake or replace the image.')
    if ocr.status != 'OCR_COMPLETE':
        raise ValueError('OCR is incomplete. Retake or replace the affected image before generating a report.')
    if ocr.agricultural_indicator != 'possible':
        raise ValueError('Could not identify agricultural label indicators. Check the source and rescan; no report generated.')
    for source in ocr.sources:
        if source.quality.is_blurry or source.quality.is_too_dark or source.quality.is_too_bright:
            raise ValueError('Image quality may prevent reliable reading. Retake a clear, evenly lit image before generating a report.')
        scores = [w.confidence for w in source.words if w.confidence is not None]
        if scores and sum(scores) / len(scores) < 45:
            raise ValueError('OCR recognition was poor. Retake a clearer image before generating a report.')
    pages = [TextPage(s.source_id, s.page, s.raw_text, [OCRWord(**w.model_dump()) for w in s.words]) for s in ocr.sources]
    images = [SourceImageInfo(image_id=s.source_id, filename=s.filename, side=s.side, page=s.page,
                              width=s.original_width, height=s.original_height, quality_report=s.quality) for s in ocr.sources]
    return build_report(pages, ocr.product_category, language, source_images=images)


def synthetic_demo(category: ProductCategory, language: str = 'en') -> LabelScanResult:
    return build_report([TextPage('synthetic_text', 1, SAMPLE_TEXT, [])], category, language, synthetic=True)
