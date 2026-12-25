import { jsPDF } from 'jspdf';
import {
  ExtractedField,
  FieldStatus,
  LabelScanResult,
  MANDATORY_SAFETY_BANNER,
  MIXING_DISCLAIMER,
  ProductCategory,
  VERBATIM_DOSE_WARNING,
  coreFieldsForCategory,
  defaultActionForStatus,
} from '../../shared/types';
import { EvidenceClipResult } from './evidenceClips';
import { fieldLocationText, friendlyStatus, isSyntheticScan, sourceSideLabel } from './resultPresentation';
import { renderLocalizedReportPdf } from './reportPdfCanvas';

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
    fields: ['dose_instruction', 'application_method', 'waiting_period'],
  },
  {
    title: 'Storage and disposal',
    fields: ['storage_instruction', 'disposal_instruction'],
  },
  {
    title: 'About the product',
    fields: ['active_ingredient', 'composition', 'concentration', 'npk_grade', 'product_identifier', 'manufacturer', 'guarantor', 'expiry_date', 'net_weight', 'pack_size'],
  },
];

function buildEnglishPdf(
  scan: LabelScanResult,
  // Kept for call-site compatibility; the PDF no longer embeds label image
  // crops. Locations are printed as text instead (see fieldLocationText).
  _clips: Record<string, EvidenceClipResult> = {},
  compact: boolean
): { blob: Blob; totalPages: number; lastUsed: number } {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageW = 595.28;
  const pageH = 841.89;
  const margin = 34;
  const contentW = pageW - margin * 2;
  const headerBandH = 44;
  const hazardH = 26;
  const footerTop = pageH - 42;
  const contentTop = headerBandH + hazardH + 16;

  // 3-column table widths for the printed report layout
  const colFieldW = 112;
  const colStatusW = 120;
  const colValueW = contentW - colFieldW - colStatusW;
  // Compact pass: slightly tighter line budgets (still above jsPDF's own
  // fontSize*1.15 line spacing) so a near-empty last page can pull back.
  const vLH = compact ? 9.9 : 10.5;
  const fLH = compact ? 9.9 : 10.5;
  const sLH = compact ? 8.8 : 9.5;
  const padV = compact ? 8 : 10;
  const padS = compact ? 9 : 12;
  const minRowH = compact ? 30 : 34;
  const groupGap = compact ? 8 : 12;
  const candStep = compact ? 44 : 46;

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

  // Missing items: one short list (dose and other rows still show their
  // own status below; this line only names what the scan did not find).
  const missingNames = PDF_GROUPS.flatMap((g) => g.fields).filter((fname) => {
    if (fertilizer && (fname === 'active_ingredient' || fname === 'waiting_period' || fname === 'do_not_mix')) return false;
    if (fname === 'npk_grade') return false;
    const st = scan.fields[fname]?.status;
    return !st || st === FieldStatus.NOT_DETECTED;
  });
  if (missingNames.length > 0) {
    const labels = missingNames.map((fname) =>
      pdfSafeText(fname.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase()))
    );
    const line = pdfSafeText(`Not found by scan: ${labels.join(', ')}. Check the bottle.`);
    const wrapped = doc.splitTextToSize(line, contentW - 20) as string[];
    const boxH = 14 + wrapped.length * 12;
    ensureSpace(boxH + 10);
    doc.setFillColor(255, 244, 214);
    doc.setDrawColor(212, 154, 0);
    doc.setLineWidth(1);
    doc.roundedRect(margin, y, contentW, boxH, 5, 5, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(138, 75, 0);
    doc.text(wrapped, margin + 10, y + 15);
    y += boxH + 12;
  }

  // Non-applicable filter helper
  const shouldIncludeField = (fname: string): boolean => {
    const f = scan.fields[fname];
    if (f?.status === FieldStatus.NOT_APPLICABLE) return false;
    if (fertilizer && (fname === 'active_ingredient' || fname === 'waiting_period' || fname === 'do_not_mix')) return false;
    if (fname === 'npk_grade') {
      // Shown only when a grade was actually printed and read; never calculated.
      return Boolean(f && (f.status === FieldStatus.READ_OK || f.status === FieldStatus.CONFLICT || (f.status === FieldStatus.AMBIGUOUS && f.candidate_values.length > 0)));
    }
    if (!f) {
      return (coreFieldsForCategory(scan.product_category) as readonly string[]).includes(fname);
    }
    return true;
  };

  const measureRow = (fname: string) => {
      const field = scan.fields[fname];
      const status = field?.status ?? FieldStatus.NOT_DETECTED;
      const isConflict = status === FieldStatus.CONFLICT;
      const isDose = fname === 'dose_instruction';
      const titleText = pdfSafeText(
        fname.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase())
      );

      // Build value text (no label image crops in the PDF).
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
        fname !== 'dose_instruction' && quoteStr && quoteStr !== `"${valueStr}"`
          ? (doc.splitTextToSize(quoteStr, colValueW - 14) as string[]).slice(0, 8)
          : [];
      const extraLines = extraRule
        ? (doc.splitTextToSize(pdfSafeText(extraRule), colValueW - 14) as string[])
        : [];

      const candidates = isConflict && field?.candidate_values?.length ? field.candidate_values.slice(0, 4) : [];
      const candRows = Math.ceil(candidates.length / 2);
      const candH = candRows > 0 ? candRows * candStep + 4 : 0;

      const statusText = pdfSafeText(friendlyStatus(status));
      const sourceText = pdfSafeText(fieldLocationText(scan, field ?? null, 'en'));
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      const statusLines = doc.splitTextToSize(statusText, colStatusW - 12) as string[];
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      const srcLines = doc.splitTextToSize(sourceText, colStatusW - 12) as string[];

      const valueColH =
        padV +
        safeValLines.length * vLH +
        (quoteLines.length ? quoteLines.length * sLH + 4 : 0) +
        (extraLines.length ? extraLines.length * sLH + 4 : 0) +
        candH;
      const statusColH = padS + statusLines.length * sLH + srcLines.length * sLH;
      const fieldColH = padS + fieldLines.length * fLH;
      const rowH = Math.max(minRowH, fieldColH, valueColH, statusColH);

    return { field, status, isConflict, isDose, fieldLines, safeValLines, quoteLines, extraLines, candidates, candRows, statusLines, srcLines, rowH };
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

    // Keep the group heading together with its first row.
    ensureSpace(36 + measureRow(fields[0]).rowH + 2);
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
      const { status, isConflict, isDose, fieldLines, safeValLines, quoteLines, extraLines, candidates, statusLines, srcLines, rowH } = measureRow(fname);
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
      vy += safeValLines.length * vLH;

      if (quoteLines.length) {
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(7.5);
        doc.setTextColor(77, 94, 85);
        doc.text(quoteLines, margin + colFieldW + 7, vy + 2);
        vy += quoteLines.length * sLH + 4;
      }

      if (candidates.length) {
        const halfW = (colValueW - 18) / 2;
        const baseCy = vy + 2;
        candidates.forEach((cand, idx) => {
          const colIdx = idx % 2;
          const rowIdx = Math.floor(idx / 2);
          const cx = margin + colFieldW + 7 + colIdx * (halfW + 4);
          const cy = baseCy + rowIdx * candStep;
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
        vy += Math.ceil(candidates.length / 2) * candStep + 4;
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
      doc.text(srcLines, margin + colFieldW + colValueW + 6, y + 15 + statusLines.length * sLH);

      y += rowH;
    }
    y += groupGap;
  }

  // Stamp header + hazard banner + footer on every page with accurate Page n of N
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    drawPageChrome(p, totalPages);
  }

  return { blob: doc.output('blob'), totalPages, lastUsed: y - contentTop };
}

/**
 * English PDF entry point. If the standard layout strands a near-empty
 * last page, rebuild once with tighter spacing and keep the rebuild
 * only when it uses fewer pages or fills the last page better.
 */
export function exportPdfBlob(
  scan: LabelScanResult,
  _clips: Record<string, EvidenceClipResult> = {}
): Blob {
  const first = buildEnglishPdf(scan, _clips, false);
  if (first.totalPages > 1 && first.lastUsed < 300) {
    const compact = buildEnglishPdf(scan, _clips, true);
    if (compact.totalPages < first.totalPages || compact.lastUsed >= first.lastUsed) {
      return compact.blob;
    }
  }
  return first.blob;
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
