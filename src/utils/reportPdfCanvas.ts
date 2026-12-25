import { jsPDF } from 'jspdf';
import { getPhrase } from '../../shared/phrases';
import {
  DisplayLanguage,
  FieldStatus,
  LabelScanResult,
  ProductCategory,
} from '../../shared/types';
import { EvidenceClipResult } from './evidenceClips';
import { fieldLocationText, isSyntheticScan, sourceSideLabel } from './resultPresentation';

/**
 * Hindi/Kannada PDF rendering.
 *
 * jsPDF's built-in Helvetica cannot draw Devanagari or Kannada (no glyphs,
 * no shaping), so for those languages each A4 page is drawn with the
 * browser canvas (bundled Noto fonts via the AgriDeva/AgriKannada faces),
 * which shapes Indic text correctly, and the page image is embedded in
 * the PDF. English reports keep the native selectable-text jsPDF path in
 * exportReports.ts. Label values and quotes are always drawn verbatim.
 */

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 34;
const CONTENT_W = PAGE_W - MARGIN * 2;
const HEADER_H = 44;
const HAZARD_H = 32;
const FOOTER_TOP = PAGE_H - 42;
const CONTENT_TOP = HEADER_H + HAZARD_H + 14;
const SCALE = 2;

const FONT_STACK = `AgriSans, AgriDeva, AgriKannada, sans-serif`;
const COL_FIELD_W = 112;
const COL_STATUS_W = 120;
const COL_VALUE_W = CONTENT_W - COL_FIELD_W - COL_STATUS_W;

const PDF_GROUPS: Array<{ titleKey: string; fields: string[] }> = [
  {
    titleKey: 'report_sec_safety',
    fields: ['protective_equipment', 'toxicity_warning', 'precautions', 'first_aid', 'do_not_mix', 'tank_mixing'],
  },
  {
    titleKey: 'report_sec_crop',
    fields: ['dose_instruction', 'application_method', 'waiting_period'],
  },
  {
    titleKey: 'report_sec_storage',
    fields: ['storage_instruction', 'disposal_instruction'],
  },
  {
    titleKey: 'report_sec_about',
    fields: ['active_ingredient', 'composition', 'concentration', 'npk_grade', 'product_identifier', 'manufacturer', 'guarantor', 'expiry_date', 'net_weight', 'pack_size'],
  },
];

type CanvasLike = {
  width: number;
  height: number;
  getContext: (kind: '2d') => any;
  toDataURL: (type?: string, quality?: number) => string;
};

export interface CanvasRenderOptions {
  createCanvas?: (width: number, height: number) => CanvasLike;
  loadImage?: (src: string) => Promise<any>;
  ensureFonts?: () => Promise<void>;
}

function defaultCreateCanvas(width: number, height: number): CanvasLike {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  return c;
}

function defaultLoadImage(src: string): Promise<any> {
  return new Promise((resolve, reject) => {
    if (typeof Image === 'undefined') {
      reject(new Error('Image unavailable'));
      return;
    }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image load failed'));
    img.src = src;
  });
}

async function defaultEnsureFonts(): Promise<void> {
  try {
    if (typeof document !== 'undefined' && document.fonts) {
      await Promise.all([
        document.fonts.load('600 20px AgriDeva'),
        document.fonts.load('600 20px AgriKannada'),
        document.fonts.load('700 20px AgriSans'),
        document.fonts.load('400 20px AgriSans'),
      ]);
      await document.fonts.ready;
    }
  } catch {
    // Font loading is best-effort; fallback fonts still render the text.
  }
}

function graphemeClusters(word: string): string[] {
  const Seg = (Intl as any).Segmenter;
  if (typeof Seg === 'function') {
    try {
      return Array.from(new Seg(undefined, { granularity: 'grapheme' }).segment(word), (part: any) => part.segment);
    } catch {
      // fall through to code-point split
    }
  }
  return Array.from(word);
}

function wrapText(ctx: any, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  // Each printed line (e.g. one crop's dose row) is wrapped on its own so
  // line breaks from the label are preserved instead of reflowing.
  for (const paragraph of String(text ?? '').split('\n')) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    let line = '';
    const flush = () => {
      if (line) lines.push(line);
      line = '';
    };
    for (const word of words) {
      const trial = line ? `${line} ${word}` : word;
      if (ctx.measureText(trial).width <= maxWidth || !line) {
        if (ctx.measureText(trial).width <= maxWidth) {
          line = trial;
          continue;
        }
        // Single word wider than the column: break on grapheme boundaries.
        let chunk = '';
        for (const cluster of graphemeClusters(word)) {
          const t = chunk + cluster;
          if (ctx.measureText(t).width > maxWidth && chunk) {
            lines.push(chunk);
            chunk = cluster;
          } else {
            chunk = t;
          }
        }
        line = chunk;
      } else {
        flush();
        line = word;
      }
    }
    flush();
  }
  return lines.length ? lines : [''];
}

export async function renderLocalizedReportPdf(
  scan: LabelScanResult,
  clips: Record<string, EvidenceClipResult>,
  languageCode: DisplayLanguage,
  opts: CanvasRenderOptions = {}
): Promise<Blob> {
  const createCanvas = opts.createCanvas ?? defaultCreateCanvas;
  const loadImage = opts.loadImage ?? defaultLoadImage;
  await (opts.ensureFonts ?? defaultEnsureFonts)();

  const p = (k: string) => getPhrase(k, languageCode);
  const fill = (k: string, vars: Record<string, string>) => {
    let out = p(k);
    for (const [kk, vv] of Object.entries(vars)) out = out.replace(`{${kk}}`, vv);
    return out;
  };

  const indic = languageCode !== 'en';
  const baseValueLH = indic ? 13 : 10.5;
  const baseFieldLH = indic ? 12 : 10.5;
  const baseSmallLH = indic ? 11.5 : 9.5;

  const synthetic = isSyntheticScan(scan);
  const fertilizer = scan.product_category === ProductCategory.FERTILIZER;
  const categoryWord = fertilizer ? p('common_fertilizer') : p('common_pesticide');
  const scanDate = (scan.created_at || new Date().toISOString()).slice(0, 10);
  const pagesText = scan.source_images.length
    ? Array.from(new Set(scan.source_images.map((s) => s.side)))
        .map((s) => (s === 'front' ? p('scan_front_side') : p('scan_back_side')))
        .join(` ${p('report_between')} `)
    : p('report_no_photo_saved');
  const productTitle =
    scan.fields.product_name?.value ||
    scan.fields.product_identifier?.value ||
    `${categoryWord} ${p('common_label')}`;

const renderPass = (compact: boolean) => {
    const gap = (n: number) => Math.round(n * (compact ? 0.85 : 1));
    const valueLH = compact ? baseValueLH * 0.94 : baseValueLH;
    const fieldLH = compact ? baseFieldLH * 0.94 : baseFieldLH;
    const smallLH = compact ? baseSmallLH * 0.94 : baseSmallLH;
    const pages: Array<{ canvas: CanvasLike; ctx: any }> = [];
    let canvas: CanvasLike;
    let ctx: any;
    let y = 0;

    const drawChrome = () => {
      ctx.fillStyle = '#14532d';
      ctx.fillRect(0, 0, PAGE_W, HEADER_H);
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 14px ${FONT_STACK}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(p('pdf_title_band'), MARGIN, 27);
      ctx.font = `400 9px ${FONT_STACK}`;
      ctx.textAlign = 'right';
      ctx.fillText(`${categoryWord} | ${scanDate}`, PAGE_W - MARGIN, 27);
      ctx.textAlign = 'left';

      // Hazard band: English safety line always, translated line with it.
      ctx.fillStyle = '#f2c200';
      ctx.fillRect(0, HEADER_H, PAGE_W, HAZARD_H);
      ctx.fillStyle = '#10221a';
      ctx.font = `700 9.5px ${FONT_STACK}`;
      ctx.textAlign = 'center';
      ctx.fillText(`! ${getPhrase('mandatory_safety_warning', 'en')}`, PAGE_W / 2, HEADER_H + 13);
      ctx.fillText(p('mandatory_safety_warning'), PAGE_W / 2, HEADER_H + 25);
      ctx.textAlign = 'left';
    };

    const newPage = () => {
      canvas = createCanvas(Math.round(PAGE_W * SCALE), Math.round(PAGE_H * SCALE));
      ctx = canvas.getContext('2d');
      ctx.scale(SCALE, SCALE);
      // Fill white first: canvas starts transparent, which embeds as black.
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, PAGE_W, PAGE_H);
      pages.push({ canvas, ctx });
      drawChrome();
      y = CONTENT_TOP;
    };

    const ensureSpace = (needed: number) => {
      if (y + needed > FOOTER_TOP - 10) newPage();
    };

    const drawLines = (lines: string[], x: number, startY: number, lineHeight: number) => {
      lines.forEach((ln, i) => ctx.fillText(ln, x, startY + i * lineHeight));
    };

    const roundedBox = (x: number, yy: number, w: number, h: number, fill: string, stroke: string) => {
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') ctx.roundRect(x, yy, w, h, 5);
      else ctx.rect(x, yy, w, h);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 1;
      ctx.stroke();
    };

    newPage();

    // Synthetic-sample notice (localized)
    if (synthetic) {
      const text = `${p('report_synthetic_title')} ${p('report_synthetic_body')}`;
      ctx.font = `600 9px ${FONT_STACK}`;
      const lines = wrapText(ctx, text, CONTENT_W - 20);
      const h = lines.length * 12 + 14;
      ensureSpace(h + 10);
      roundedBox(MARGIN, y, CONTENT_W, h, '#fff4d6', '#d49a00');
      ctx.fillStyle = '#8a4b00';
      drawLines(lines, MARGIN + 10, y + 14, 12);
      y += h + gap(10);
    }

    // Product heading (printed name verbatim) + meta line
    ctx.fillStyle = '#10221a';
    ctx.font = `700 17px ${FONT_STACK}`;
    const titleLines = wrapText(ctx, productTitle, CONTENT_W).slice(0, 3);
    ensureSpace(titleLines.length * 20 + 18);
    drawLines(titleLines, MARGIN, y + 14, 20);
    y += titleLines.length * 20 + 2;

    ctx.font = `400 9.5px ${FONT_STACK}`;
    ctx.fillStyle = '#4d5e55';
    ctx.fillText(
      `${categoryWord} | ${fill('report_scanned_template', { date: scanDate })} | ${pagesText}`,
      MARGIN,
      y + 6
    );
    y += 16;

    // Missing items: one short localized line naming what the scan did not find.
    const missingNames = PDF_GROUPS.flatMap((g) => g.fields).filter((fname) => {
      if (fertilizer && (fname === 'active_ingredient' || fname === 'waiting_period' || fname === 'do_not_mix')) return false;
      if (fname === 'npk_grade') return false;
      const st = scan.fields[fname]?.status;
      return !st || st === FieldStatus.NOT_DETECTED;
    });
    if (missingNames.length > 0) {
      const labels = missingNames.map((fname) => {
        const label = getPhrase(fname, languageCode);
        return label === fname ? fname.replace(/_/g, ' ') : label;
      });
      const line = fill('pdf_not_found_line_template', { items: labels.join(', ') });
      ctx.font = `400 9px ${FONT_STACK}`;
      const wrapped = wrapText(ctx, line, CONTENT_W - 20);
      const boxH = 14 + wrapped.length * (indic ? 14 : 12);
      ensureSpace(boxH + 10);
      roundedBox(MARGIN, y, CONTENT_W, boxH, '#fff4d6', '#d49a00');
      ctx.fillStyle = '#8a4b00';
      drawLines(wrapped, MARGIN + 10, y + 15, indic ? 14 : 12);
      y += boxH + gap(12);
    }

    const shouldIncludeField = (fname: string): boolean => {
      const f = scan.fields[fname];
      if (f?.status === FieldStatus.NOT_APPLICABLE) return false;
      if (fertilizer && (fname === 'active_ingredient' || fname === 'waiting_period' || fname === 'do_not_mix')) return false;
      if (fname === 'npk_grade') {
        // Shown only when a grade was actually printed and read; never calculated.
        const nf = scan.fields[fname];
        return Boolean(nf && (nf.status === FieldStatus.READ_OK || nf.status === FieldStatus.CONFLICT || (nf.status === FieldStatus.AMBIGUOUS && nf.candidate_values.length > 0)));
      }
      return true;
    };

    const drawn = new Set<string>();
    const groups = [...PDF_GROUPS];
    const extraConflicts = Object.keys(scan.fields).filter(
      (k) => !PDF_GROUPS.some((g) => g.fields.includes(k)) && scan.fields[k].status === FieldStatus.CONFLICT
    );
    if (extraConflicts.length) groups.push({ titleKey: 'pdf_extra_conflicts', fields: extraConflicts });

    const measureRow = (fname: string) => {
      const field = scan.fields[fname];
      const status = field?.status ?? FieldStatus.NOT_DETECTED;
      const isConflict = status === FieldStatus.CONFLICT;
      const isDose = fname === 'dose_instruction';
      const fieldLabel =
        getPhrase(fname, languageCode) === fname
          ? fname.replace(/_/g, ' ')
          : getPhrase(fname, languageCode);

      const valueStr = field?.value
        ? field.value
        : isConflict
        ? p('pdf_conflict_value')
        : p('status_NOT_DETECTED');
      const quoteStr = field?.source_quotation ? `"${field.source_quotation}"` : '';

      // No label image crops in the PDF; locations are printed as text.
      const extraRule =
        fname === 'dose_instruction'
          ? p('dose_warning')
          : fname === 'do_not_mix' || fname === 'tank_mixing'
          ? p('mixing_disclaimer')
          : '';

      const translatedVal =
        indic && field?.value ? scan.translations?.[languageCode]?.[fname] : undefined;

      ctx.font = `700 9px ${FONT_STACK}`;
      const fieldLines = wrapText(ctx, fieldLabel, COL_FIELD_W - 12);
      ctx.font = isDose ? `400 9px ${FONT_STACK}` : `600 9px ${FONT_STACK}`;
      const valLines = wrapText(ctx, translatedVal ?? valueStr, COL_VALUE_W - 14).slice(0, 38);
      ctx.font = `italic 400 8px ${FONT_STACK}`;
      const mtNoteLines = translatedVal ? wrapText(ctx, p('machine_translation_note'), COL_VALUE_W - 14) : [];
      ctx.font = `400 8.5px ${FONT_STACK}`;
      const englishLines = translatedVal ? wrapText(ctx, valueStr, COL_VALUE_W - 14).slice(0, 38) : [];
      const quoteLines =
        !translatedVal && fname !== 'dose_instruction' && quoteStr && quoteStr !== `"${valueStr}"`
          ? wrapText(ctx, quoteStr, COL_VALUE_W - 14).slice(0, 8)
          : [];
      const extraLines = extraRule ? wrapText(ctx, extraRule, COL_VALUE_W - 14) : [];

      const candidates = isConflict && field?.candidate_values?.length ? field.candidate_values.slice(0, 4) : [];
      const candRows = Math.ceil(candidates.length / 2);
      const candH = candRows > 0 ? candRows * 46 + 4 : 0;

      const statusText = p(`status_${status}`);
      ctx.font = `700 8px ${FONT_STACK}`;
      const statusLines = wrapText(ctx, statusText, COL_STATUS_W - 12);
      ctx.font = `400 8px ${FONT_STACK}`;
      const srcLines = wrapText(
        ctx,
        fieldLocationText(scan, field ?? null, languageCode),
        COL_STATUS_W - 12
      );

      const valueColH =
        10 +
        valLines.length * valueLH +
        (translatedVal ? mtNoteLines.length * smallLH + englishLines.length * smallLH + 6 : 0) +
        (quoteLines.length ? quoteLines.length * smallLH + 4 : 0) +
        (extraLines.length ? extraLines.length * smallLH + 4 : 0) +
        candH;
      const statusColH = 12 + statusLines.length * smallLH + srcLines.length * smallLH;
      const fieldColH = 12 + fieldLines.length * fieldLH;
      const rowH = Math.max(gap(34), fieldColH, valueColH, statusColH);

      return {
        fname, field, status, isConflict, isDose, fieldLabel, valueStr, translatedVal,
        fieldLines, valLines, mtNoteLines, englishLines, quoteLines, extraLines,
        candidates, candRows, candH, statusLines, srcLines, valueColH, rowH,
      };
    };

    type RowMeasure = ReturnType<typeof measureRow>;

    const drawRowChrome = (m: RowMeasure, chunkH: number) => {
      const doseFill = m.isDose && m.status === FieldStatus.READ_OK;
      const badFill = m.isConflict || m.status === FieldStatus.UNREADABLE;
      ctx.fillStyle = doseFill ? '#fff4d6' : badFill ? '#fcedec' : '#ffffff';
      ctx.fillRect(MARGIN, y, CONTENT_W, chunkH);
      ctx.strokeStyle = doseFill ? '#d49a00' : badFill ? '#b3261e' : '#d3dbd5';
      ctx.lineWidth = 1;
      ctx.strokeRect(MARGIN, y, CONTENT_W, chunkH);
      ctx.strokeStyle = '#d3dbd5';
      ctx.beginPath();
      ctx.moveTo(MARGIN + COL_FIELD_W, y);
      ctx.lineTo(MARGIN + COL_FIELD_W, y + chunkH);
      ctx.moveTo(MARGIN + COL_FIELD_W + COL_VALUE_W, y);
      ctx.lineTo(MARGIN + COL_FIELD_W + COL_VALUE_W, y + chunkH);
      ctx.stroke();
    };

    const drawRowSideCells = (m: RowMeasure) => {
      ctx.fillStyle = '#10221a';
      ctx.font = `700 9px ${FONT_STACK}`;
      drawLines(m.fieldLines, MARGIN + 6, y + (indic ? 16 : 14), fieldLH);
      ctx.font = `700 8px ${FONT_STACK}`;
      ctx.fillStyle =
        m.isConflict || m.status === FieldStatus.UNREADABLE
          ? '#b3261e'
          : m.status === FieldStatus.AMBIGUOUS
          ? '#8a4b00'
          : '#44546a';
      drawLines(m.statusLines, MARGIN + COL_FIELD_W + COL_VALUE_W + 6, y + (indic ? 16 : 14), smallLH);
      ctx.font = `400 8px ${FONT_STACK}`;
      ctx.fillStyle = '#4d5e55';
      drawLines(
        m.srcLines,
        MARGIN + COL_FIELD_W + COL_VALUE_W + 6,
        y + (indic ? 17 : 15) + m.statusLines.length * smallLH,
        smallLH
      );
    };

    const drawRowWhole = (m: RowMeasure) => {
      ensureSpace(m.rowH + 2);
      drawRowChrome(m, m.rowH);
      drawRowSideCells(m);

      let vy = y + (indic ? 16 : 14);
      ctx.font = m.isDose ? `400 9px ${FONT_STACK}` : `600 9px ${FONT_STACK}`;
      ctx.fillStyle = '#10221a';
      drawLines(m.valLines, MARGIN + COL_FIELD_W + 7, vy, valueLH);
      vy += m.valLines.length * valueLH;

      if (m.translatedVal) {
        ctx.font = `italic 400 8px ${FONT_STACK}`;
        ctx.fillStyle = '#4d5e55';
        drawLines(m.mtNoteLines, MARGIN + COL_FIELD_W + 7, vy + 2, smallLH);
        vy += m.mtNoteLines.length * smallLH + 2;
        ctx.font = `400 8.5px ${FONT_STACK}`;
        drawLines(m.englishLines, MARGIN + COL_FIELD_W + 7, vy, smallLH);
        vy += m.englishLines.length * smallLH + 4;
        ctx.fillStyle = '#10221a';
      }

      if (m.quoteLines.length) {
        ctx.font = `italic 400 8px ${FONT_STACK}`;
        ctx.fillStyle = '#4d5e55';
        drawLines(m.quoteLines, MARGIN + COL_FIELD_W + 7, vy + 2, smallLH);
        vy += m.quoteLines.length * smallLH + 4;
      }

      if (m.candidates.length) {
        const halfW = (COL_VALUE_W - 18) / 2;
        const baseCy = vy + 2;
        m.candidates.forEach((cand, idx) => {
          const cx = MARGIN + COL_FIELD_W + 7 + (idx % 2) * (halfW + 4);
          const cy = baseCy + Math.floor(idx / 2) * 46;
          roundedBox(cx, cy, halfW, 40, '#ffffff', '#b3261e');
          ctx.fillStyle = '#b3261e';
          ctx.font = `700 7.5px ${FONT_STACK}`;
          ctx.fillText(sourceSideLabel(scan, cand.source_image_id, null, languageCode), cx + 4, cy + 11);
          ctx.font = `400 8px ${FONT_STACK}`;
          ctx.fillStyle = '#10221a';
          drawLines(wrapText(ctx, cand.value, halfW - 8).slice(0, 2), cx + 4, cy + 22, smallLH);
        });
        vy += m.candRows * 46 + 4;
      }

      if (m.extraLines.length) {
        ctx.font = `700 8px ${FONT_STACK}`;
        ctx.fillStyle = '#8a4b00';
        drawLines(m.extraLines, MARGIN + COL_FIELD_W + 7, vy + 2, smallLH);
      }

      y += m.rowH;
    };

    // Rows taller than the space left on a page (the multi-crop dose row
    // in Hindi/Kannada prints translation + English, so it can exceed a
    // whole page once the section heading is counted) are split at line
    // boundaries across pages instead of jumping to a fresh page and
    // stranding a nearly blank one. Field/status cells print on the
    // first chunk only.
    const drawRowSplit = (m: RowMeasure) => {
      type Item = { text: string; font: string; color: string; lh: number; gapBefore: number };
      const items: Item[] = [];
      const valFont = m.isDose ? `400 9px ${FONT_STACK}` : `600 9px ${FONT_STACK}`;
      m.valLines.forEach((text) => items.push({ text, font: valFont, color: '#10221a', lh: valueLH, gapBefore: 0 }));
      if (m.translatedVal) {
        m.mtNoteLines.forEach((text, i) => items.push({ text, font: `italic 400 8px ${FONT_STACK}`, color: '#4d5e55', lh: smallLH, gapBefore: i === 0 ? 2 : 0 }));
        m.englishLines.forEach((text) => items.push({ text, font: `400 8.5px ${FONT_STACK}`, color: '#10221a', lh: smallLH, gapBefore: 0 }));
      }
      if (m.quoteLines.length) {
        m.quoteLines.forEach((text, i) => items.push({ text, font: `italic 400 8px ${FONT_STACK}`, color: '#4d5e55', lh: smallLH, gapBefore: i === 0 ? 2 : 0 }));
      }
      if (m.extraLines.length) {
        m.extraLines.forEach((text, i) => items.push({ text, font: `700 8px ${FONT_STACK}`, color: '#8a4b00', lh: smallLH, gapBefore: i === 0 ? 2 : 0 }));
      }
      if (!items.length) {
        drawRowWhole(m);
        return;
      }
      if (y > CONTENT_TOP && FOOTER_TOP - 10 - y < 90) newPage();
      let idx = 0;
      let first = true;
      while (idx < items.length) {
        const topPad = first ? 10 : 6;
        let chunkH = topPad;
        let j = idx;
        while (j < items.length) {
          const h = items[j].lh + items[j].gapBefore;
          if (j > idx && y + chunkH + h > FOOTER_TOP - 10) break;
          chunkH += h;
          j++;
        }
        chunkH += 6;
        drawRowChrome(m, chunkH);
        if (first) drawRowSideCells(m);
        let cy = y + (first ? (indic ? 16 : 14) : 12);
        for (let k = idx; k < j; k++) {
          const it = items[k];
          cy += it.gapBefore;
          ctx.font = it.font;
          ctx.fillStyle = it.color;
          ctx.fillText(it.text, MARGIN + COL_FIELD_W + 7, cy);
          cy += it.lh;
        }
        y += chunkH;
        idx = j;
        first = false;
        if (idx < items.length) newPage();
      }
    };

    for (const group of groups) {
      const fields = group.fields.filter((f) => !drawn.has(f) && shouldIncludeField(f));
      if (!fields.length) continue;

      // Keep the section heading together with its first row: if the row
      // fits on a fresh page with the heading, move both there; a row
      // taller than that splits across pages (drawRowSplit) instead of
      // leaving a heading-only page behind.
      const firstRowH = measureRow(fields[0]).rowH;
      const freshAfterHeader = FOOTER_TOP - 10 - (CONTENT_TOP + 36);
      ensureSpace(36 + Math.min(firstRowH, freshAfterHeader) + 2);

      ctx.fillStyle = '#10221a';
      ctx.font = `700 12px ${FONT_STACK}`;
      ctx.fillText(p(group.titleKey), MARGIN, y + 12);
      y += 18;

      ctx.fillStyle = '#f1f3f0';
      ctx.fillRect(MARGIN, y, CONTENT_W, 18);
      ctx.strokeStyle = '#d3dbd5';
      ctx.lineWidth = 1;
      ctx.strokeRect(MARGIN, y, CONTENT_W, 18);
      ctx.fillStyle = '#10221a';
      ctx.font = `700 7.5px ${FONT_STACK}`;
      ctx.fillText(p('pdf_field_col'), MARGIN + 6, y + 11.5);
      ctx.fillText(p('pdf_value_col'), MARGIN + COL_FIELD_W + 6, y + 11.5);
      ctx.fillText(p('pdf_status_col'), MARGIN + COL_FIELD_W + COL_VALUE_W + 6, y + 11.5);
      y += 18;

      for (const fname of fields) {
        drawn.add(fname);
        const m = measureRow(fname);
        if (y + m.rowH + 2 <= FOOTER_TOP - 10) {
          drawRowWhole(m);
        } else if (m.candidates.length || m.rowH > m.valueColH + 1) {
          drawRowWhole(m);
        } else {
          drawRowSplit(m);
        }
      }
      y += gap(12);
    }

    // Footers with accurate page numbers now that pagination is known
    const totalPages = pages.length;
    pages.forEach(({ ctx: pctx }, idx) => {
      pctx.strokeStyle = '#d3dbd5';
      pctx.lineWidth = 1;
      pctx.beginPath();
      pctx.moveTo(MARGIN, FOOTER_TOP);
      pctx.lineTo(PAGE_W - MARGIN, FOOTER_TOP);
      pctx.stroke();
      pctx.font = `400 7.5px ${FONT_STACK}`;
      pctx.fillStyle = '#4d5e55';
      pctx.textAlign = 'left';
      pctx.fillText(p('pdf_footer_note'), MARGIN, FOOTER_TOP + 13);
      pctx.fillText(`${p('report_scan_id_label')} ${scan.scan_id}`, MARGIN, FOOTER_TOP + 25);
      pctx.textAlign = 'right';
      pctx.fillText(fill('pdf_page_of_template', { page: String(idx + 1), total: String(totalPages) }), PAGE_W - MARGIN, FOOTER_TOP + 25);
      pctx.textAlign = 'left';
    });
    return { pages, lastPageUsed: y - CONTENT_TOP };
  };
  // Two passes: if the standard layout strands a near-empty last page,
  // re-render once with slightly tighter gaps so the tail pulls back.
  let passResult = renderPass(false);
  if (passResult.pages.length > 1 && passResult.lastPageUsed < 300) {
    const compactResult = renderPass(true);
    if (compactResult.pages.length < passResult.pages.length || compactResult.lastPageUsed >= passResult.lastPageUsed) {
      passResult = compactResult;
    }
  }
  const pages = passResult.pages;

  const doc = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
  pages.forEach(({ canvas: c }, idx) => {
    if (idx > 0) doc.addPage();
    doc.addImage(c.toDataURL('image/jpeg', 0.85), 'JPEG', 0, 0, PAGE_W, PAGE_H);
  });
  return doc.output('blob');
}
