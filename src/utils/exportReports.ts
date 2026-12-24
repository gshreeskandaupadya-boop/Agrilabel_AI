import { jsPDF } from 'jspdf';
import {
  ExtractedField,
  FieldStatus,
  LabelScanResult,
  MANDATORY_SAFETY_BANNER,
  MIXING_DISCLAIMER,
  ProductCategory,
  READ_OK_DISCLAIMER,
  VERBATIM_DOSE_WARNING,
  coreFieldsForCategory,
  defaultActionForStatus,
} from '../../shared/types';
import { getPhrase, getReviewStatusNote } from '../../shared/phrases';
import { EvidenceClipResult } from './evidenceClips';
import { friendlyStatus, isSyntheticScan, sourceSideLabel } from './resultPresentation';
import { renderLocalizedReportPdf } from './reportPdfCanvas';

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

/**
 * Keeps Latin text selectable in jsPDF while sanitizing control chars.
 * Non-ASCII scripts fall back cleanly without crashing jsPDF Helvetica.
 */
function pdfSafeText(input: string): string {
  return String(input ?? '')
    .replace(/\r/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\u2014|\u2013/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u00B7/g, '|')
    .replace(/\u2026/g, '...');
}

const PDF_GROUPS: Array<{ title: string; fields: string[] }> = [
  {
    title: 'Safety first',
    fields: ['protective_equipment', 'toxicity_warning', 'precautions', 'first_aid', 'do_not_mix', 'tank_mixing'],
  },
  {
    title: 'Use on the crop',
    fields: ['dose_instruction', 'crops_printed', 'application_method', 'waiting_period'],
  },
  {
    title: 'Storage and disposal',
    fields: ['storage_instruction', 'disposal_instruction'],
  },
  {
    title: 'About the product',
    fields: ['active_ingredient', 'composition', 'concentration', 'npk_grade', 'product_identifier', 'manufacturer', 'guarantor', 'expiry_date'],
  },
];

export function exportPdfBlob(
  scan: LabelScanResult,
  clips: Record<string, EvidenceClipResult> = {}
): Blob {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageW = 595.28;
  const pageH = 841.89;
  const margin = 34;
  const contentW = pageW - margin * 2;
  const headerBandH = 44;
  const hazardH = 26;
  const footerTop = pageH - 42;
  const contentTop = headerBandH + hazardH + 16;

  // 3-column table widths matching sample_report.pdf
  const colFieldW = 112;
  const colStatusW = 120;
  const colValueW = contentW - colFieldW - colStatusW;

  const synthetic = isSyntheticScan(scan);
  const fertilizer = scan.product_category === ProductCategory.FERTILIZER;
  const productTitle = pdfSafeText(
    scan.fields.product_name?.value ||
      scan.fields.product_identifier?.value ||
      (fertilizer ? 'Fertilizer label' : 'Pesticide label')
  );
  const scanDate = pdfSafeText((scan.created_at || new Date().toISOString()).slice(0, 10));
  const pagesLabel = scan.source_images.length
    ? `${scan.source_images.length} ${scan.source_images.length === 1 ? 'page' : 'pages'}`
    : 'No photo saved';

  const drawPageChrome = (pageNum: number, totalPages: number) => {
    // Leaf green title band
    doc.setFillColor(20, 83, 45);
    doc.rect(0, 0, pageW, headerBandH, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.setTextColor(255, 255, 255);
    doc.text('AgriLabel AI  |  Label Safety Report', margin, 27);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(pdfSafeText(`${fertilizer ? 'Fertilizer' : 'Pesticide'}  |  ${scanDate}`), pageW - margin, 27, { align: 'right' });

    // Hazard yellow banner (#F2C200) with dark diagonal edge stripe (banner ONLY)
    doc.setFillColor(242, 194, 0);
    doc.rect(0, headerBandH, pageW, hazardH, 'F');
    doc.setFillColor(16, 34, 26);
    for (let sx = -10; sx < pageW + 10; sx += 16) {
      doc.triangle(sx, headerBandH, sx + 8, headerBandH, sx + 3, headerBandH + 4, 'F');
      doc.triangle(sx + 8, headerBandH, sx + 3, headerBandH + 4, sx - 5, headerBandH + 4, 'F');
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(16, 34, 26);
    doc.text(`!  ${pdfSafeText(MANDATORY_SAFETY_BANNER)}`, pageW / 2, headerBandH + 17.5, { align: 'center' });

    // Non-certificate footer every page
    doc.setDrawColor(211, 219, 213);
    doc.setLineWidth(0.75);
    doc.line(margin, footerTop, pageW - margin, footerTop);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(77, 94, 85);
    doc.text(
      'Not an official agricultural safety certificate. Follow the printed label and consult an agri officer.',
      margin,
      footerTop + 13
    );
    doc.text(pdfSafeText(`Scan ID: ${scan.scan_id}`), margin, footerTop + 25);
    doc.text(`Page ${pageNum} of ${totalPages}`, pageW - margin, footerTop + 25, { align: 'right' });
  };

  let y = contentTop;
  const ensureSpace = (needed: number) => {
    if (y + needed > footerTop - 10) {
      doc.addPage();
      y = contentTop;
    }
  };

  // Demo warning banner (if synthetic/mock)
  if (synthetic) {
    const demoText = 'Sample data: Synthetic demonstration only, not a real agricultural product. Live OCR was bypassed.';
    const demoLines = doc.splitTextToSize(demoText, contentW - 20) as string[];
    const h = demoLines.length * 12 + 14;
    doc.setFillColor(255, 244, 214);
    doc.setDrawColor(212, 154, 0);
    doc.roundedRect(margin, y, contentW, h, 4, 4, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(138, 75, 0);
    doc.text(demoLines, margin + 10, y + 14);
    y += h + 10;
  }

  // Product heading block
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.setTextColor(16, 34, 26);
  const titleLines = doc.splitTextToSize(productTitle, contentW) as string[];
  doc.text(titleLines, margin, y + 14);
  y += titleLines.length * 20 + 2;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(77, 94, 85);
  doc.text(pdfSafeText(`${fertilizer ? 'Fertilizer' : 'Pesticide'}  |  Scanned ${scanDate}  |  ${pagesLabel}`), margin, y + 6);
  y += 16;

  // "Check these on the bottle" amber summary box
  const checkItems = Object.values(scan.fields).filter((f) =>
    [FieldStatus.CONFLICT, FieldStatus.UNREADABLE, FieldStatus.AMBIGUOUS, FieldStatus.NOT_DETECTED].includes(f.status)
  );
  if (checkItems.length > 0) {
    const lines: string[] = [];
    for (const item of checkItems) {
      const label = pdfSafeText(item.field_name.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()));
      lines.push(`- ${label}: ${pdfSafeText(friendlyStatus(item.status))}`);
    }
    const maxCheckLines = lines.slice(0, 10);
    if (lines.length > 10) maxCheckLines.push(`...and ${lines.length - 10} more items.`);
    const boxH = 26 + maxCheckLines.length * 12;
    ensureSpace(boxH + 10);
    doc.setFillColor(255, 244, 214);
    doc.setDrawColor(212, 154, 0);
    doc.setLineWidth(1);
    doc.roundedRect(margin, y, contentW, boxH, 5, 5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(138, 75, 0);
    doc.text(`Check ${checkItems.length} ${checkItems.length === 1 ? 'item' : 'items'} on the bottle`, margin + 10, y + 15);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(16, 34, 26);
    doc.text(maxCheckLines, margin + 10, y + 29);
    y += boxH + 12;
  }

  // Non-applicable filter helper
  const shouldIncludeField = (fname: string): boolean => {
    const f = scan.fields[fname];
    if (f?.status === FieldStatus.NOT_APPLICABLE) return false;
    if (fertilizer && (fname === 'active_ingredient' || fname === 'waiting_period' || fname === 'do_not_mix')) return false;
    if (!fertilizer && fname === 'npk_grade') return false;
    if (!f) {
      return (coreFieldsForCategory(scan.product_category) as readonly string[]).includes(fname);
    }
    return true;
  };

  // Draw grouped 3-column tables (no row splits across pages!)
  const drawn = new Set<string>();
  const allGroups = [...PDF_GROUPS];
  const extraConflicts = Object.keys(scan.fields).filter(
    (k) => !PDF_GROUPS.some((g) => g.fields.includes(k)) && scan.fields[k].status === FieldStatus.CONFLICT
  );
  if (extraConflicts.length) {
    allGroups.push({ title: 'Additional flagged items', fields: extraConflicts });
  }

  for (const group of allGroups) {
    const fields = group.fields.filter((f) => !drawn.has(f) && shouldIncludeField(f));
    if (!fields.length) continue;

    // Ensure group heading stays with at least the column header
    ensureSpace(58);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(20, 83, 45);
    doc.text(group.title, margin, y + 12);
    y += 18;

    // Column header bar
    doc.setFillColor(241, 243, 240);
    doc.setDrawColor(211, 219, 213);
    doc.rect(margin, y, contentW, 18, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(77, 94, 85);
    doc.text('FIELD', margin + 6, y + 11.5);
    doc.text('VALUE & PRINTED LINE', margin + colFieldW + 6, y + 11.5);
    doc.text('STATUS & SOURCE', margin + colFieldW + colValueW + 6, y + 11.5);
    y += 18;

    for (const fname of fields) {
      drawn.add(fname);
      const field = scan.fields[fname];
      const status = field?.status ?? FieldStatus.NOT_DETECTED;
      const isConflict = status === FieldStatus.CONFLICT;
      const isDose = fname === 'dose_instruction';
      const titleText = pdfSafeText(
        fname.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase())
      );

      // Build value text & optional clip
      const clip = !synthetic && !isConflict ? clips[fname] : undefined;
      const hasClip = Boolean(clip && clip.dataUrl.startsWith('data:image/'));
      const clipTargetW = colValueW - 14;
      const clipTargetH = hasClip
        ? Math.min(54, Math.max(20, Math.round((clip!.height / Math.max(1, clip!.width)) * clipTargetW)))
        : 0;

      const valueStr = field?.value
        ? pdfSafeText(field.value)
        : status === FieldStatus.CONFLICT
        ? 'Different readings found. Compare both below.'
        : 'Not detected by scan. Check the printed label.';
      const quoteStr = field?.source_quotation ? pdfSafeText(`"${field.source_quotation}"`) : '';
      const extraRule =
        fname === 'dose_instruction'
          ? VERBATIM_DOSE_WARNING
          : fname === 'do_not_mix' || fname === 'tank_mixing'
          ? MIXING_DISCLAIMER
          : '';

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      const fieldLines = doc.splitTextToSize(titleText, colFieldW - 12) as string[];

      doc.setFont('helvetica', isDose ? 'normal' : 'bold');
      doc.setFontSize(8.5);
      const valLines = doc.splitTextToSize(valueStr, colValueW - 14) as string[];
      // Guard against single row taller than one page
      const safeValLines = valLines.slice(0, 38);

      const quoteLines =
        !hasClip && quoteStr && quoteStr !== `"${valueStr}"`
          ? (doc.splitTextToSize(quoteStr, colValueW - 14) as string[]).slice(0, 8)
          : [];
      const extraLines = extraRule
        ? (doc.splitTextToSize(pdfSafeText(extraRule), colValueW - 14) as string[])
        : [];

      const candidates = isConflict && field?.candidate_values?.length ? field.candidate_values.slice(0, 4) : [];
      const candRows = Math.ceil(candidates.length / 2);
      const candH = candRows > 0 ? candRows * 46 + 4 : 0;

      const statusText = pdfSafeText(friendlyStatus(status));
      const sourceText = pdfSafeText(sourceSideLabel(scan, field?.source_image_id, field?.source_page));
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      const statusLines = doc.splitTextToSize(statusText, colStatusW - 12) as string[];
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      const srcLines = doc.splitTextToSize(sourceText, colStatusW - 12) as string[];

      const valueColH =
        10 +
        safeValLines.length * 10.5 +
        (hasClip ? clipTargetH + 6 : 0) +
        (quoteLines.length ? quoteLines.length * 9.5 + 4 : 0) +
        (extraLines.length ? extraLines.length * 9.5 + 4 : 0) +
        candH;
      const statusColH = 12 + statusLines.length * 9.5 + srcLines.length * 9.5;
      const fieldColH = 12 + fieldLines.length * 10.5;
      const rowH = Math.max(34, fieldColH, valueColH, statusColH);

      ensureSpace(rowH + 2);

      // Row background
      if (isDose && status === FieldStatus.READ_OK) {
        doc.setFillColor(255, 244, 214);
        doc.setDrawColor(212, 154, 0);
      } else if (isConflict || status === FieldStatus.UNREADABLE) {
        doc.setFillColor(252, 237, 236);
        doc.setDrawColor(179, 38, 30);
      } else {
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(211, 219, 213);
      }
      doc.setLineWidth(0.6);
      doc.rect(margin, y, contentW, rowH, 'FD');

      // Vertical separators
      doc.setDrawColor(211, 219, 213);
      doc.line(margin + colFieldW, y, margin + colFieldW, y + rowH);
      doc.line(margin + colFieldW + colValueW, y, margin + colFieldW + colValueW, y + rowH);

      // Col 1: Field name
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(16, 34, 26);
      doc.text(fieldLines, margin + 6, y + 14);

      // Col 2: Value + clip or quote + conflict candidates
      let vy = y + 14;
      doc.setFont('helvetica', isDose ? 'normal' : 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(16, 34, 26);
      doc.text(safeValLines, margin + colFieldW + 7, vy);
      vy += safeValLines.length * 10.5;

      if (hasClip && clip) {
        try {
          doc.addImage(clip.dataUrl, 'PNG', margin + colFieldW + 7, vy, clipTargetW, clipTargetH);
          vy += clipTargetH + 5;
        } catch {
          // Skip invalid clip safely
        }
      } else if (quoteLines.length) {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(7.5);
        doc.setTextColor(77, 94, 85);
        doc.text(quoteLines, margin + colFieldW + 7, vy + 2);
        vy += quoteLines.length * 9.5 + 4;
      }

      if (candidates.length) {
        const halfW = (colValueW - 18) / 2;
        const baseCy = vy + 2;
        candidates.forEach((cand, idx) => {
          const colIdx = idx % 2;
          const rowIdx = Math.floor(idx / 2);
          const cx = margin + colFieldW + 7 + colIdx * (halfW + 4);
          const cy = baseCy + rowIdx * 46;
          doc.setFillColor(255, 255, 255);
          doc.setDrawColor(179, 38, 30);
          doc.roundedRect(cx, cy, halfW, 40, 2, 2, 'FD');
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(7);
          doc.setTextColor(179, 38, 30);
          doc.text(pdfSafeText(sourceSideLabel(scan, cand.source_image_id, null)), cx + 4, cy + 10);
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7.5);
          doc.setTextColor(16, 34, 26);
          const cLines = (doc.splitTextToSize(pdfSafeText(cand.value), halfW - 8) as string[]).slice(0, 2);
          doc.text(cLines, cx + 4, cy + 21);
        });
        vy += Math.ceil(candidates.length / 2) * 46 + 4;
      }

      if (extraLines.length) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.5);
        doc.setTextColor(138, 75, 0);
        doc.text(extraLines, margin + colFieldW + 7, vy + 2);
      }

      // Col 3: Status chip text (NO green!) + source
      let statusRgb: [number, number, number] = [68, 84, 106]; // slate
      if (isConflict || status === FieldStatus.UNREADABLE) statusRgb = [179, 38, 30]; // danger
      else if (status === FieldStatus.AMBIGUOUS) statusRgb = [138, 75, 0]; // amber

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(...statusRgb);
      doc.text(statusLines, margin + colFieldW + colValueW + 6, y + 14);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(77, 94, 85);
      doc.text(srcLines, margin + colFieldW + colValueW + 6, y + 15 + statusLines.length * 9.5);

      y += rowH;
    }
    y += 12;
  }

  // Disclaimer note at end
  ensureSpace(34);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(77, 94, 85);
  const tailNote = doc.splitTextToSize(
    pdfSafeText(
      `Read-from-label meaning: ${READ_OK_DISCLAIMER} ${getReviewStatusNote(scan.language || 'en')}`
    ),
    contentW
  ) as string[];
  doc.text(tailNote, margin, y + 10);

  // Stamp header + hazard banner + footer on every page with accurate Page n of N
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    drawPageChrome(p, totalPages);
  }

  return doc.output('blob');
}

/**
 * Language-aware PDF entry point. English keeps the selectable-text jsPDF
 * path above; Hindi/Kannada are rendered with browser canvas (Indic
 * shaping) because Helvetica has no Devanagari/Kannada glyphs.
 */
export async function exportReportPdfBlob(
  scan: LabelScanResult,
  clips: Record<string, EvidenceClipResult> = {}
): Promise<Blob> {
  const lang = scan.language || 'en';
  if (lang === 'hi' || lang === 'kn') {
    return renderLocalizedReportPdf(scan, clips, lang);
  }
  return exportPdfBlob(scan, clips);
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
