"""Native Streamlit presentation of OCR source results."""
from __future__ import annotations

import cv2
import streamlit as st
from agrilabel.image_processing import preprocess_for_ocr
from agrilabel.image_processing.loader import iter_input_bytes
from agrilabel.image_processing.orientation import expanded_rotation
from agrilabel.explanations import get_phrase
from agrilabel.ocr.scanner import OCRScanResult


def render_ocr_result(result: OCRScanResult, front: tuple[bytes, str], back: tuple[bytes, str] | None,
                      rotations: tuple[int, int], language: str = "en") -> None:
    st.subheader('OCR results')
    if result.status == 'REUPLOAD_REQUIRED':
        st.error('An image appears blank or unreadable. Please retake it; no safety report has been generated.')
    elif result.status == 'ERROR':
        st.error('OCR did not complete for every source. Check the errors below and retry.')
    else:
        st.info('OCR completed. Matches scanned text. Not independently verified.')
    if result.agricultural_indicator == 'uncertain':
        st.warning('Could not identify common agricultural label terms. Check that this is an agricultural product label; this heuristic is not a product classification.')
    st.caption(f'{result.scan_id} · {result.duration_seconds:.2f} s · {", ".join(result.selected_languages)} · {result.engine_version or "version unavailable"}')
    st.download_button('Download OCR JSON', result.model_dump_json(indent=2), file_name='agrilabel_ocr.json', mime='application/json', key='download_ocr')
    for source in result.sources:
        with st.expander(f'{source.side.title()} · page {source.page} · {len(source.words)} words', expanded=False):
            st.caption(f'{source.source_id} · {source.original_width} × {source.original_height} px · quality: {source.quality_status}')
            for attr, key in (("is_blurry", "quality_blur"), ("is_too_dark", "quality_dark"),
                              ("is_too_bright", "quality_bright"), ("is_low_contrast", "quality_contrast"),
                              ("possible_glare", "quality_glare"), ("possible_crop", "quality_crop"),
                              ("is_low_resolution", "quality_resolution")):
                if getattr(source.quality, attr):
                    st.warning(get_phrase(key, language))
            if source.skew_degrees or source.auto_rotation_degrees:
                st.info(get_phrase("quality_rotated", language))
            with st.expander("Measurements and diagnostics"):
                st.json(source.quality.model_dump())
                st.caption(f"OSD rotation: {source.auto_rotation_degrees}°; skew: {source.skew_degrees:.2f}°; OSD confidence: {source.orientation_confidence}")
            for warning in source.warnings:
                st.warning(warning)
            if source.error:
                st.error(source.error)
            if not source.raw_text:
                st.warning('No readable label text was detected.')
            st.text_area('Recognised text (untrusted)', source.raw_text, height=200, disabled=True, key=f'ocr_text_{source.source_id}')
            item = front if source.side == 'front' else back
            if item:
                try:
                    pages = iter_input_bytes(item[0], item[1], image_id_prefix=source.side, side=source.side,
                                             manual_rotation_deg=rotations[0 if source.side == 'front' else 1])
                    try:
                        page = next(p for p in pages if p.page == source.page)
                    finally:
                        pages.close()
                    image = page.image_bgr.copy()
                    h, w = image.shape[:2]
                    for word in source.words:
                        if word.width > 0 and word.height > 0 and 0 <= word.x < w and 0 <= word.y < h:
                            cv2.rectangle(image, (word.x, word.y), (min(w - 1, word.x + word.width), min(h - 1, word.y + word.height)), (30, 150, 30), 2)
                    st.image(cv2.cvtColor(image, cv2.COLOR_BGR2RGB), caption='OCR boxes on source (after orientation correction)', use_container_width=True)
                    if st.checkbox('Show processed image', key=f'processed_{source.source_id}'):
                        oriented = page.image_bgr
                        if source.auto_rotation_degrees:
                            oriented, _ = expanded_rotation(oriented, source.auto_rotation_degrees)
                        if source.skew_degrees:
                            oriented, _ = expanded_rotation(oriented, -source.skew_degrees)
                        st.image(preprocess_for_ocr(oriented).processed_image, caption='Processed for OCR', clamp=True, use_container_width=True)
                except Exception:
                    st.warning('Source preview could not be displayed.')
