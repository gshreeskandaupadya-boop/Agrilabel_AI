import { jsPDF } from 'jspdf';
import { getPhrase } from '../../shared/phrases';
import {
  DisplayLanguage,
  FieldStatus,
  LabelScanResult,
  ProductCategory,
} from '../../shared/types';
import { EvidenceClipResult } from './evidenceClips';
import { isSyntheticScan, sourceSideLabel } from './resultPresentation';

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
    fields: ['dose_instruction', 'crops_printed', 'application_method', 'waiting_period'],
  },
  {
    titleKey: 'report_sec_storage',
    fields: ['storage_instruction', 'disposal_instruction'],
  },
  {
    titleKey: 'report_sec_about',
    fields: ['active_ingredient', 'composition', 'concentration', 'npk_grade', 'product_identifier', 'manufacturer', 'guarantor', 'expiry_date'],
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

function wrapText(ctx: any, text: string, maxWidth: number): string[] {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const lines: string[] = [];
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
      // Single word wider than the column: break by characters.
      let chunk = '';
      for (const ch of word) {
        const t = chunk + ch;
        if (ctx.measureText(t).width > maxWidth && chunk) {
          lines.push(chunk);
          chunk = ch;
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
    y += h + 10;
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

  // "Check these on the bottle" box (localized)
  const checkItems = Object.values(scan.fields).filter((f) =>
    [FieldStatus.CONFLICT, FieldStatus.UNREADABLE, FieldStatus.AMBIGUOUS, FieldStatus.NOT_DETECTED].includes(f.status)
  );
  if (checkItems.length > 0) {
    const itemLines: string[] = [];
    for (const item of checkItems) {
      const label = getPhrase(item.field_name, languageCode) === item.field_name
        ? item.field_name.replace(/_/g, ' ')
        : getPhrase(item.field_name, languageCode);
      itemLines.push(`- ${label}: ${p(`status_${item.status}`)}`);
    }
    const heading = fill(
      checkItems.length === 1 ? 'report_check_things_one_template' : 'report_check_things_many_template',
      { count: String(checkItems.length) }
    );
    ctx.font = `400 8.5px ${FONT_STACK}`;
    const wrapped: string[] = [];
    for (const ln of itemLines.slice(0, 10)) wrapped.push(...wrapText(ctx, ln, CONTENT_W - 20));
    if (itemLines.length > 10) wrapped.push(fill('pdf_more_items_template', { count: String(itemLines.length - 10) }));
    const boxH = 26 + (wrapped.length + 1) * 12;
    ensureSpace(boxH + 10);
    roundedBox(MARGIN, y, CONTENT_W, boxH, '#fff4d6', '#d49a00');
    ctx.fillStyle = '#8a4b00';
    ctx.font = `700 10px ${FONT_STACK}`;
    ctx.fillText(heading, MARGIN + 10, y + 15);
    ctx.font = `400 8.5px ${FONT_STACK}`;
    drawLines(wrapped, MARGIN + 10, y + 29, 12);
    y += boxH + 12;
  }

  const shouldIncludeField = (fname: string): boolean => {
    const f = scan.fields[fname];
    if (f?.status === FieldStatus.NOT_APPLICABLE) return false;
    if (fertilizer && (fname === 'active_ingredient' || fname === 'waiting_period' || fname === 'do_not_mix')) return false;
    if (!fertilizer && fname === 'npk_grade') return false;
    return true;
  };

  const drawn = new Set<string>();
  const groups = [...PDF_GROUPS];
  const extraConflicts = Object.keys(scan.fields).filter(
    (k) => !PDF_GROUPS.some((g) => g.fields.includes(k)) && scan.fields[k].status === FieldStatus.CONFLICT
  );
  if (extraConflicts.length) groups.push({ titleKey: 'pdf_extra_conflicts', fields: extraConflicts });

  for (const group of groups) {
    const fields = group.fields.filter((f) => !drawn.has(f) && shouldIncludeField(f));
    if (!fields.length) continue;

    ensureSpace(60);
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

      const clip = !synthetic && !isConflict ? clips[fname] : undefined;
      const hasClip = Boolean(clip && clip.dataUrl.startsWith('data:image/'));
      const clipTargetW = COL_VALUE_W - 14;
      const clipTargetH = hasClip
        ? Math.min(54, Math.max(20, Math.round((clip!.height / Math.max(1, clip!.width)) * clipTargetW)))
        : 0;

      const extraRule =
        fname === 'dose_instruction'
          ? p('dose_warning')
          : fname === 'do_not_mix' || fname === 'tank_mixing'
          ? p('mixing_disclaimer')
          : '';

      ctx.font = `700 9px ${FONT_STACK}`;
      const fieldLines = wrapText(ctx, fieldLabel, COL_FIELD_W - 12);
      ctx.font = isDose ? `400 9px ${FONT_STACK}` : `600 9px ${FONT_STACK}`;
      const valLines = wrapText(ctx, valueStr, COL_VALUE_W - 14).slice(0, 38);
      const quoteLines =
        !hasClip && quoteStr && quoteStr !== `"${valueStr}"`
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
        sourceSideLabel(scan, field?.source_image_id, field?.source_page, languageCode),
        COL_STATUS_W - 12
      );

      const valueColH =
        10 +
        valLines.length * 10.5 +
        (hasClip ? clipTargetH + 6 : 0) +
        (quoteLines.length ? quoteLines.length * 9.5 + 4 : 0) +
        (extraLines.length ? extraLines.length * 9.5 + 4 : 0) +
        candH;
      const statusColH = 12 + statusLines.length * 9.5 + srcLines.length * 9.5;
      const fieldColH = 12 + fieldLines.length * 10.5;
      const rowH = Math.max(34, fieldColH, valueColH, statusColH);

      ensureSpace(rowH + 2);

      const rowFill = isDose && status === FieldStatus.READ_OK
        ? '#fff4d6'
        : isConflict || status === FieldStatus.UNREADABLE
        ? '#fcedec'
        : '#ffffff';
      const rowStroke = isDose && status === FieldStatus.READ_OK
        ? '#d49a00'
        : isConflict || status === FieldStatus.UNREADABLE
        ? '#b3261e'
        : '#d3dbd5';
      ctx.fillStyle = rowFill;
      ctx.fillRect(MARGIN, y, CONTENT_W, rowH);
      ctx.strokeStyle = rowStroke;
      ctx.lineWidth = 1;
      ctx.strokeRect(MARGIN, y, CONTENT_W, rowH);
      ctx.strokeStyle = '#d3dbd5';
      ctx.beginPath();
      ctx.moveTo(MARGIN + COL_FIELD_W, y);
      ctx.lineTo(MARGIN + COL_FIELD_W, y + rowH);
      ctx.moveTo(MARGIN + COL_FIELD_W + COL_VALUE_W, y);
      ctx.lineTo(MARGIN + COL_FIELD_W + COL_VALUE_W, y + rowH);
      ctx.stroke();

      ctx.fillStyle = '#10221a';
      ctx.font = `700 9px ${FONT_STACK}`;
      drawLines(fieldLines, MARGIN + 6, y + 14, 10.5);

      let vy = y + 14;
      ctx.font = isDose ? `400 9px ${FONT_STACK}` : `600 9px ${FONT_STACK}`;
      drawLines(valLines, MARGIN + COL_FIELD_W + 7, vy, 10.5);
      vy += valLines.length * 10.5;

      if (hasClip && clip) {
        try {
          const img = await loadImage(clip.dataUrl);
          ctx.drawImage(img, MARGIN + COL_FIELD_W + 7, vy, clipTargetW, clipTargetH);
          vy += clipTargetH + 5;
        } catch {
          // Skip invalid clip safely
        }
      } else if (quoteLines.length) {
        ctx.font = `italic 400 8px ${FONT_STACK}`;
        ctx.fillStyle = '#4d5e55';
        drawLines(quoteLines, MARGIN + COL_FIELD_W + 7, vy + 2, 9.5);
        vy += quoteLines.length * 9.5 + 4;
      }

      if (candidates.length) {
        const halfW = (COL_VALUE_W - 18) / 2;
        const baseCy = vy + 2;
        candidates.forEach((cand, idx) => {
          const cx = MARGIN + COL_FIELD_W + 7 + (idx % 2) * (halfW + 4);
          const cy = baseCy + Math.floor(idx / 2) * 46;
          roundedBox(cx, cy, halfW, 40, '#ffffff', '#b3261e');
          ctx.fillStyle = '#b3261e';
          ctx.font = `700 7.5px ${FONT_STACK}`;
          ctx.fillText(sourceSideLabel(scan, cand.source_image_id, null, languageCode), cx + 4, cy + 11);
          ctx.font = `400 8px ${FONT_STACK}`;
          ctx.fillStyle = '#10221a';
          drawLines(wrapText(ctx, cand.value, halfW - 8).slice(0, 2), cx + 4, cy + 22, 9.5);
        });
        vy += candRows * 46 + 4;
      }

      if (extraLines.length) {
        ctx.font = `700 8px ${FONT_STACK}`;
        ctx.fillStyle = '#8a4b00';
        drawLines(extraLines, MARGIN + COL_FIELD_W + 7, vy + 2, 9.5);
      }

      ctx.font = `700 8px ${FONT_STACK}`;
      ctx.fillStyle =
        isConflict || status === FieldStatus.UNREADABLE
          ? '#b3261e'
          : status === FieldStatus.AMBIGUOUS
          ? '#8a4b00'
          : '#44546a';
      drawLines(statusLines, MARGIN + COL_FIELD_W + COL_VALUE_W + 6, y + 14, 9.5);
      ctx.font = `400 8px ${FONT_STACK}`;
      ctx.fillStyle = '#4d5e55';
      drawLines(
        srcLines,
        MARGIN + COL_FIELD_W + COL_VALUE_W + 6,
        y + 15 + statusLines.length * 9.5,
        9.5
      );

      y += rowH;
    }
    y += 12;
  }

  // Tail note (localized; review-status note stays as generated)
  ctx.font = `400 8px ${FONT_STACK}`;
  ctx.fillStyle = '#4d5e55';
  const tailText = `${p('report_read_from_label_means')} ${p('status_READ_OK')}`;
  const tailLines = wrapText(ctx, tailText, CONTENT_W);
  ensureSpace(tailLines.length * 10 + 12);
  drawLines(tailLines, MARGIN, y + 10, 10);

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

  const doc = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
  pages.forEach(({ canvas: c }, idx) => {
    if (idx > 0) doc.addPage();
    doc.addImage(c.toDataURL('image/jpeg', 0.85), 'JPEG', 0, 0, PAGE_W, PAGE_H);
  });
  return doc.output('blob');
}
