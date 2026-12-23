"""Presentation views composed from existing native, source-aware components."""
from __future__ import annotations

from pathlib import Path
import re
import streamlit as st
from agrilabel.schemas import LabelScanResult
from agrilabel.ui.components import build_field_card_data, build_scan_cards, render_field_card, render_verbatim_dose_card, render_tts_controls, render_export_controls

SECTIONS = {
    'Product Information': ('product_name', 'product_type', 'active_ingredient', 'composition', 'concentration', 'manufacturer'),
    'Usage Instructions': ('crops_printed', 'dose_instruction', 'application_method', 'waiting_period'),
    'Safety & Precautions': ('protective_equipment', 'precautions', 'first_aid', 'do_not_mix', 'toxicity_warning'),
    'Storage & Disposal': ('storage_instruction', 'disposal_instruction'),
}

def render_report(scan: LabelScanResult, images: dict) -> None:
    st.subheader('Extracted label information')
    st.caption('Check all information against the original label. Nothing shown is independently verified.')
    if scan.scan_id.startswith('synthetic-'):
        st.warning('Synthetic demonstration — not a real agricultural product. Pre-transcribed text; live OCR was bypassed. No OCR boxes or confidence were generated.')
        image_path = Path(__file__).resolve().parents[2] / 'assets/demo/synthetic_label.png'
        if image_path.exists():
            with st.expander('View synthetic sample illustration'):
                st.image(str(image_path), caption='Synthetic educational illustration; not scanned by OCR', use_container_width=True)
    if scan.language != 'en':
        st.info('Interface phrases are localized; printed label text is not automatically translated. Regional phrases await native review.')
    def card_for(field: str) -> dict:
        card = build_field_card_data(scan, field)
        if scan.scan_id.startswith('synthetic-') and card['status'] == 'READ_OK':
            card['disclaimer'] = 'Matches pre-transcribed sample text; live OCR was bypassed.'
            card['action'] = card['disclaimer']
        return card
    for name, fields in SECTIONS.items():
        st.markdown(f'### {name}')
        i = 0
        while i < len(fields):
            field = fields[i]
            if field == 'dose_instruction':
                render_verbatim_dose_card(card_for(field), images, scan.language)
                i += 1
                continue
            group = []
            while i < len(fields) and fields[i] != 'dose_instruction' and len(group) < 2:
                group.append(fields[i]); i += 1
            for col, field in zip(st.columns(2), group):
                with col:
                    render_field_card(card_for(field), images)
    with st.expander('What do these terms mean?'):
        st.write('A waiting period is a time interval printed on a label. The app does not calculate an interval.')
        st.write('Protective equipment means protective items named by the label. Read the original instructions.')
    with st.expander('Listen to report (when an English voice is installed)'):
        render_tts_controls(scan, scan.language, build_scan_cards(scan))
    render_export_controls(scan, scan.language)
    with st.expander('Original OCR or sample text'):
        st.text(scan.raw_ocr_text)


def render_project_about(diagnostic, tts_diag) -> None:
    st.subheader('About AgriLabel AI')
    st.markdown('### 1 · Introduction')
    st.write('An offline-first agricultural label reading prototype for farmers, workers, retailers and students. Its workflow separates extraction, validation and explanation, with evidence rather than agricultural recommendations.')
    st.markdown('### 2 · Problem and scope')
    st.write('Dense labels, small print and language barriers make safety information hard to find. Inputs are front/back label images or PDFs; outputs are extracted text, status, source evidence and rule-based answers. The application does not certify products or provide treatment advice.')
    st.markdown('### 3 · Tools and actual integration')
    st.table([
        {'Technology': 'OpenAI vision/text/TTS APIs', 'Status': 'Proposed in specification; NOT integrated. Faculty approval of local substitution is needed.'},
        {'Technology': 'Development assistance', 'Status': 'Arena coding agent used for implementation and documentation; team must complete its own acknowledgement.'},
        {'Technology': 'Tesseract + OpenCV + Pillow', 'Status': 'Local OCR and image processing; Tesseract must be installed separately.'},
        {'Technology': 'Python, Streamlit, Pydantic, SQLite', 'Status': 'UI, contracts and optional local history.'},
        {'Technology': 'Offline TTS', 'Status': 'Optional; depends on a compatible installed voice.'},
    ])
    st.markdown('### 4 · Actual workflow')
    diagram = Path(__file__).resolve().parents[2] / 'docs/presentation/architecture.svg'
    if diagram.exists(): st.image(str(diagram), caption='Local prototype architecture (not a screenshot)', use_container_width=True)
    st.markdown('### 5 · Results and limitations')
    output = Path(__file__).resolve().parents[2] / 'outputs/pytest_results.txt'
    text = output.read_text(encoding='utf-8') if output.exists() else ''
    lines = [line for line in text.splitlines() if re.search(r'\d+ passed|\d+ failed|\d+ skipped', line)]
    st.caption('Last saved test run (not an OCR accuracy measurement):')
    st.code(lines[-1].strip('= ') if lines else 'No saved pytest summary available.')
    st.write(f'Tesseract executable: {"detected" if diagnostic.executable_found else "not detected"}; installed packs: {", ".join(diagnostic.installed_languages) or "none detected"}.')
    st.write('Real-label accuracy evaluation and native-speaker review are pending. OCR errors, image quality and rule-based extraction can miss or misread information.')
