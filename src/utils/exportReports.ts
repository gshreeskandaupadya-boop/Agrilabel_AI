import { jsPDF } from 'jspdf';
import {
  ExtractedField,
  FieldStatus,
  LabelScanResult,
  MANDATORY_SAFETY_BANNER,
  MIXING_DISCLAIMER,
  READ_OK_DISCLAIMER,
  VERBATIM_DOSE_WARNING,
  coreFieldsForCategory,
  defaultActionForStatus,
} from '../../shared/types';
import { getPhrase, getReviewStatusNote } from '../../shared/phrases';

export const FIELD_DISPLAY_NAMES: Record<string, string> = {
  product_name: 'Product Name',
  tank_mixing: 'Tank mixing / co-application',
  application_method: 'Directions for use',
  composition: 'Guaranteed composition',
  product_identifier: 'Printed product code',
  guarantor: 'Label guarantor',
  active_ingredient: 'Active Ingredient',
  dose_instruction: 'Dose Instruction (Verbatim)',
  waiting_period: 'Waiting Period (PHI)',
  protective_equipment: 'Protective Equipment (PPE)',
  first_aid: 'First-Aid Information',
  do_not_mix: 'Do-Not-Mix Information',
  expiry_date: 'Expiry Date',
  npk_grade: 'NPK Grade',
  storage_instruction: 'Storage Instruction',
};

export const FIELD_ICONS: Record<string, string> = {
  product_name: '🏷️',
  active_ingredient: '🧪',
  dose_instruction: '💧',
  waiting_period: '⏳',
  protective_equipment: '🧤',
  first_aid: '🩺',
  do_not_mix: '⛔',
  expiry_date: '📅',
  npk_grade: '🌱',
  storage_instruction: '📦',
  product_type: '🔖',
  manufacturer: '🏭',
  crops_printed: '🌾',
  application_method: '🚿',
  toxicity_warning: '☠️',
  precautions: '🛡️',
  disposal_instruction: '♻️',
  composition: '🧬',
  concentration: '⚗️',
};

export const STATUS_LABELS: Record<FieldStatus, string> = {
  [FieldStatus.READ_OK]: 'READ_OK — Matches scanned text (not verified)',
  [FieldStatus.UNREADABLE]: 'UNREADABLE — Retake photo',
  [FieldStatus.AMBIGUOUS]: 'AMBIGUOUS — Check physical label',
  [FieldStatus.NOT_DETECTED]: 'NOT_DETECTED — Check printed label',
  [FieldStatus.CONFLICT]: 'CONFLICT — Front/back mismatch',
  [FieldStatus.NOT_APPLICABLE]: 'NOT_APPLICABLE',
};

export const STATUS_BADGE_COLORS: Record<string, string> = {
  READ_OK: '#475569',
  CONFLICT: '#B91C1C',
  UNREADABLE: '#B91C1C',
  AMBIGUOUS: '#B45309',
  NOT_DETECTED: '#475569',
  NOT_APPLICABLE: '#475569',
};

export interface FieldCardData {
  field_name: string;
  icon: string;
  title: string;
  status: FieldStatus;
  status_label: string;
  value: string | null;
  source_quotation: string | null;
  source_ref: string;
  bounding_boxes: ExtractedField['bounding_boxes'];
  ocr_confidence: number | null;
  action: string;
  disclaimer: string | null;
  validation_notes: string[];
  candidate_values: ExtractedField['candidate_values'];
}

export function buildFieldCardData(
  scan: LabelScanResult,
  fieldName: string,
  languageOverride?: string
): FieldCardData {
  const field = scan.fields[fieldName];
  const lang = languageOverride || scan.language || 'en';
  const localizedTitle = getPhrase(fieldName, lang);
  const formattedFallback = fieldName
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (m) => m.toUpperCase());
  const titleBase = localizedTitle === fieldName ? FIELD_DISPLAY_NAMES[fieldName] ?? formattedFallback : localizedTitle;
  const displayTitle =
    lang === 'en'
      ? titleBase
      : `${titleBase} (${FIELD_DISPLAY_NAMES[fieldName] ?? formattedFallback})`;

  const isSynthetic = scan.scan_id.startsWith('synthetic-');

  if (!field) {
    const status = FieldStatus.NOT_DETECTED;
    const action =
      lang === 'en'
        ? defaultActionForStatus(status)
        : `${getPhrase('status_NOT_DETECTED', lang)} (${defaultActionForStatus(status)})`;
    return {
      field_name: fieldName,
      icon: FIELD_ICONS[fieldName] ?? '📄',
      title: displayTitle,
      status,
      status_label: STATUS_LABELS[status],
      value: null,
      source_quotation: null,
      source_ref: 'Not available',
      bounding_boxes: [],
      ocr_confidence: null,
      action,
      disclaimer: null,
      validation_notes: ['Field missing from scan output; treated as NOT_DETECTED.'],
      candidate_values: [],
    };
  }

  const sourceParts: string[] = [];
  if (field.source_image_id) sourceParts.push(`Image: ${field.source_image_id}`);
  if (field.source_page !== null && field.source_page !== undefined) {
    sourceParts.push(`Page: ${field.source_page}`);
  }
  const sourceRef = sourceParts.length ? sourceParts.join(' | ') : 'Not available';

  const baseAction =
    isSynthetic && field.status === FieldStatus.READ_OK
      ? 'Matches pre-transcribed sample text; live OCR was bypassed.'
      : field.recommended_action || defaultActionForStatus(field.status);
  const localizedStatusMsg = getPhrase(`status_${field.status}`, lang);
  const action =
    lang === 'en' ? baseAction : `${localizedStatusMsg} (${baseAction})`;

  const disclaimer =
    field.status === FieldStatus.READ_OK
      ? isSynthetic
        ? 'Matches pre-transcribed sample text; live OCR was bypassed.'
        : scan.read_ok_disclaimer
      : null;

  const displayStatus =
    isSynthetic && field.status === FieldStatus.READ_OK
      ? 'READ_OK — pre-transcribed sample'
      : STATUS_LABELS[field.status] ?? field.status;

  return {
    field_name: fieldName,
    icon: FIELD_ICONS[fieldName] ?? '📄',
    title: displayTitle,
    status: field.status,
    status_label: displayStatus,
    value: field.value,
    source_quotation: field.source_quotation,
    source_ref: sourceRef,
    bounding_boxes: field.bounding_boxes ?? [],
    ocr_confidence: field.ocr_confidence ?? null,
    action,
    disclaimer,
    validation_notes: [...(field.validation_notes ?? [])],
    candidate_values: [...(field.candidate_values ?? [])],
  };
}

export function buildScanCards(scan: LabelScanResult, languageOverride?: string): FieldCardData[] {
  return coreFieldsForCategory(scan.product_category).map((fname) =>
    buildFieldCardData(scan, fname, languageOverride)
  );
}

export function filterDoseRowsByCrop(
  doseText: string | null | undefined,
  cropName: string | null | undefined
): string[] {
  if (!doseText || !cropName || !cropName.trim()) return [];
  const escaped = cropName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`\\b${escaped}\\b`, 'i');
  return doseText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && pattern.test(line));
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function reportDisclaimer(scan: LabelScanResult): string {
  if (scan.scan_id.startsWith('synthetic-')) {
    return 'Synthetic demonstration — not a real agricultural product. Pre-transcribed sample text; live OCR was bypassed. Not a safety certificate.';
  }
  return 'Notice: This report summarizes machine-read OCR output and rule-based extraction. It is NOT an official agricultural safety certificate or legal compliance verification.';
}

function fieldsForExport(scan: LabelScanResult): string[] {
  return Array.from(
    new Set([...coreFieldsForCategory(scan.product_category), ...Object.keys(scan.fields)])
  );
}

export function exportJsonString(scan: LabelScanResult): string {
  const payload = {
    ...scan,
    translation_review_status: getReviewStatusNote(scan.language || 'en'),
    report_disclaimer: reportDisclaimer(scan),
  };
  return JSON.stringify(payload, null, 2);
}

function csvCell(val: string | number | null | undefined): string {
  const str = String(val ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportCsvString(scan: LabelScanResult): string {
  const rows: string[][] = [
    ['safety_banner', MANDATORY_SAFETY_BANNER],
    ['translation_review_status', getReviewStatusNote(scan.language || 'en')],
    ['report_disclaimer', reportDisclaimer(scan)],
    [],
    [
      'field_name',
      'status',
      'value',
      'source_quotation',
      'source_image_id',
      'source_page',
      'action_or_disclaimer',
      'candidates',
    ],
  ];

  for (const fname of fieldsForExport(scan)) {
    const f = scan.fields[fname];
    if (!f) {
      rows.push([
        fname,
        FieldStatus.NOT_DETECTED,
        '',
        '',
        '',
        '',
        defaultActionForStatus(FieldStatus.NOT_DETECTED),
        '',
      ]);
      continue;
    }
    const candidatesStr = (f.candidate_values ?? [])
      .map((c) => `${c.value} (${c.source_image_id || 'unknown'})`)
      .join(' | ');
    rows.push([
      fname,
      f.status,
      f.value || '',
      f.source_quotation || '',
      f.source_image_id || '',
      f.source_page ? String(f.source_page) : '',
      f.recommended_action || defaultActionForStatus(f.status),
      candidatesStr,
    ]);
  }

  return rows.map((r) => r.map(csvCell).join(',')).join('\n');
}

export function exportTextSummaryString(scan: LabelScanResult): string {
  const lines = [
    'AgriLabel AI — Label Safety Summary',
    `Scan ID: ${scan.scan_id}`,
    `Category: ${scan.product_category.toUpperCase()}`,
    `Language: ${(scan.language || 'en').toUpperCase()}`,
    `Created At: ${scan.created_at}`,
    `SAFETY BANNER: ${MANDATORY_SAFETY_BANNER}`,
    `DOSE RULE: ${VERBATIM_DOSE_WARNING}`,
    `MIXING RULE: ${MIXING_DISCLAIMER}`,
    `TRANSLATION REVIEW STATUS: ${getReviewStatusNote(scan.language || 'en')}`,
    reportDisclaimer(scan),
    '',
    '--- LABEL FIELDS ---',
  ];

  for (const fname of fieldsForExport(scan)) {
    const f = scan.fields[fname];
    lines.push(`\n[${fname}]`);
    if (!f) {
      lines.push(`  Status: ${FieldStatus.NOT_DETECTED}`);
      lines.push(`  Action: ${defaultActionForStatus(FieldStatus.NOT_DETECTED)}`);
      continue;
    }
    lines.push(`  Status: ${f.status}`);
    lines.push(`  Value: ${f.value || '(None / Unresolved)'}`);
    lines.push(`  Quotation: ${f.source_quotation || '(None)'}`);
    lines.push(
      `  Source: ${f.source_image_id || 'Unknown'}${f.source_page ? ` (Page ${f.source_page})` : ''}`
    );
    lines.push(
      `  Guidance: ${f.recommended_action || defaultActionForStatus(f.status)}`
    );
    if (f.candidate_values?.length) {
      lines.push('  Candidates:');
      for (const c of f.candidate_values) {
        lines.push(
          `    - ${c.value} | Source: ${c.source_image_id || 'Unknown'} | Quote: ${c.source_quotation || ''}`
        );
      }
    }
  }

  return lines.join('\n');
}

export function exportPrintableHtmlString(scan: LabelScanResult): string {
  const reviewNote = escapeHtml(getReviewStatusNote(scan.language || 'en'));
  const cardsHtml = fieldsForExport(scan)
    .map((fname) => {
      const f = scan.fields[fname];
      const label = escapeHtml(fname.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()));
      if (!f) {
        return `<div class="card"><div class="card-head"><strong>${label}</strong> <span class="badge">${FieldStatus.NOT_DETECTED}</span></div><div class="val">Not detected</div><div class="meta">Source: Not available | ${escapeHtml(defaultActionForStatus(FieldStatus.NOT_DETECTED))}</div></div>`;
      }
      const val = f.value || 'No single confirmed value';
      const quote = f.source_quotation || '';
      const src = `${f.source_image_id || 'Unknown'}${f.source_page ? ` (Page ${f.source_page})` : ''}`;
      const action = f.recommended_action || defaultActionForStatus(f.status);
      const candHtml = f.candidate_values?.length
        ? `<div><strong>Conflicting/Candidate Readings:</strong><ul>${f.candidate_values
            .map(
              (c) =>
                `<li><strong>${escapeHtml(c.value)}</strong> (Source: ${escapeHtml(c.source_image_id || 'Unknown')}) &mdash; <code>${escapeHtml(c.source_quotation || '')}</code></li>`
            )
            .join('')}</ul></div>`
        : '';

      const doseNote =
        fname === 'dose_instruction'
          ? `<p class="warn">${escapeHtml(VERBATIM_DOSE_WARNING)}</p>`
          : '';
      const mixNote =
        fname === 'do_not_mix'
          ? `<p class="warn">${escapeHtml(MIXING_DISCLAIMER)}</p>`
          : '';

      return `<div class="card"><div class="card-head"><strong>${label}</strong> <span class="badge">${escapeHtml(f.status)}</span></div><div class="val">${escapeHtml(val)}</div>${quote ? `<div class="quote">${escapeHtml(quote)}</div>` : ''}${doseNote}${mixNote}${candHtml}<div class="meta">Source: ${escapeHtml(src)} | ${escapeHtml(action)}</div></div>`;
    })
    .join('\n');

  const disclaimerPrefix = scan.scan_id.startsWith('synthetic-')
    ? 'Matches pre-transcribed sample text; live OCR was bypassed.'
    : READ_OK_DISCLAIMER;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>AgriLabel AI Safety Report - ${escapeHtml(scan.scan_id)}</title>
<style>
  body { font-family: Arial, 'Noto Sans', sans-serif; color: #17251C; background: #F8FAF5; margin: 24px; line-height: 1.5; }
  .banner { background: #FEF3C7; border: 2px solid #B45309; color: #78350F; padding: 12px 16px; border-radius: 10px; font-weight: 700; margin-bottom: 16px; }
  .meta-box { background: #FFFFFF; border: 1px solid #DDE7DF; border-radius: 10px; padding: 12px 16px; margin-bottom: 16px; font-size: 14px; }
  .card { background: #FFFFFF; border: 1px solid #DDE7DF; border-radius: 10px; padding: 14px 16px; margin-bottom: 12px; page-break-inside: avoid; }
  .card-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; }
  .badge { background: #14532D; color: #FFFFFF; padding: 2px 8px; border-radius: 12px; font-size: 12px; }
  .val { font-size: 18px; font-weight: 700; margin: 6px 0; white-space: pre-wrap; }
  .quote { background: #EEF2ED; border-left: 3px solid #15803D; padding: 8px 10px; font-size: 13px; white-space: pre-wrap; margin: 6px 0; }
  .warn { color: #B45309; font-weight: 700; font-size: 13px; }
  .meta { color: #52635A; font-size: 13px; margin-top: 6px; }
  @media print { body { background: #FFFFFF; margin: 12px; } }
</style>
</head>
<body>
  <h1>AgriLabel AI — Safety Report</h1>
  <div class="banner">${escapeHtml(MANDATORY_SAFETY_BANNER)}</div>
  <div class="meta-box">
    <div><strong>Scan ID:</strong> ${escapeHtml(scan.scan_id)} | <strong>Category:</strong> ${escapeHtml(scan.product_category)} | <strong>Language:</strong> ${escapeHtml((scan.language || 'en').toUpperCase())}</div>
    <div><strong>Created:</strong> ${escapeHtml(scan.created_at)} | <strong>Conflicts detected:</strong> ${scan.conflicts_detected}</div>
    <div><strong>Translation Status:</strong> ${reviewNote}</div>
    <div><strong>Disclaimer:</strong> ${escapeHtml(disclaimerPrefix)} ${escapeHtml(reportDisclaimer(scan))}</div>
  </div>
  ${cardsHtml}
</body>
</html>`;
}

export function exportPdfBlob(scan: LabelScanResult): Blob {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const margin = 40;
  const maxWidth = 515;
  let y = 48;

  const addWrapped = (text: string, fontSize = 10, bold = false, color: [number, number, number] = [23, 43, 32]) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.setFontSize(fontSize);
    doc.setTextColor(...color);
    const lines = doc.splitTextToSize(text, maxWidth) as string[];
    for (const line of lines) {
      if (y > 785) {
        doc.addPage();
        y = 48;
      }
      doc.text(line, margin, y);
      y += fontSize * 1.38;
    }
  };

  addWrapped('AgriLabel AI — Safety Report', 16, true, [20, 83, 45]);
  y += 4;
  addWrapped(`SAFETY BANNER: ${MANDATORY_SAFETY_BANNER}`, 10, true, [180, 83, 9]);
  addWrapped(`DOSE RULE: ${VERBATIM_DOSE_WARNING}`, 9, true, [180, 83, 9]);
  addWrapped(`MIXING RULE: ${MIXING_DISCLAIMER}`, 9, false, [82, 99, 90]);
  addWrapped(reportDisclaimer(scan), 9, false, [82, 99, 90]);
  y += 4;
  addWrapped(
    `Scan ID: ${scan.scan_id} | Category: ${scan.product_category} | Language: ${(scan.language || 'en').toUpperCase()} | Conflicts: ${scan.conflicts_detected}`,
    9,
    false,
    [71, 85, 105]
  );
  addWrapped(`Translation Review: ${getReviewStatusNote(scan.language || 'en')}`, 9, false, [71, 85, 105]);
  y += 10;

  for (const fname of fieldsForExport(scan)) {
    const f = scan.fields[fname];
    const title = fname.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
    if (!f) {
      addWrapped(`${title} [${FieldStatus.NOT_DETECTED}]`, 11, true, [20, 83, 45]);
      addWrapped(`Guidance: ${defaultActionForStatus(FieldStatus.NOT_DETECTED)}`, 9, false, [82, 99, 90]);
      y += 6;
      continue;
    }
    addWrapped(`${title} [${f.status}]`, 11, true, f.status === FieldStatus.CONFLICT ? [185, 28, 28] : [20, 83, 45]);
    addWrapped(`Value: ${f.value || '(None / Unresolved)'}`, 10, false);
    if (f.source_quotation) {
      addWrapped(`Quote: "${f.source_quotation}"`, 9, false, [71, 85, 105]);
    }
    if (f.candidate_values?.length) {
      for (const c of f.candidate_values) {
        addWrapped(
          `  Candidate (${c.source_image_id || 'unknown'}): ${c.value}`,
          9,
          false,
          [185, 28, 28]
        );
      }
    }
    addWrapped(
      `Guidance: ${f.recommended_action || defaultActionForStatus(f.status)}`,
      9,
      false,
      [82, 99, 90]
    );
    y += 6;
  }

  return doc.output('blob');
}

export function triggerDownload(filename: string, content: string | Blob, mimeType: string) {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
