import crypto from 'node:crypto';
import mockFertilizerJson from '../shared/mock_fertilizer_scan.json' with { type: 'json' };
import mockPesticideJson from '../shared/mock_pesticide_scan.json' with { type: 'json' };
import {
  ExtractedField,
  FieldStatus,
  LabelScanResult,
  MANDATORY_SAFETY_BANNER,
  OCRScanResult,
  OCRWord,
  ProductCategory,
  SCHEMA_VERSION,
  SourceImageInfo,
} from '../shared/types.js';
import { associateEvidenceForFields } from './evidence.js';
import {
  extractFieldsPipelineB,
  extractSupplementaryDetails,
  isLikelyNonAgriculturalText,
  makeField,
} from './extraction.js';
import { detectFrontBackConflicts, validateAndAssignStatuses } from './validation.js';

export const SAMPLE_TEXT = `SYNTHETIC DEMONSTRATION - NOT A REAL AGRICULTURAL PRODUCT
Product Name: Educational Sample
Active Ingredient: Fictional Placeholder
Manufacturer: Example Classroom
Storage: See original printed label.
`;

export interface TextPage {
  source_id: string;
  page: number;
  text: string;
  words: OCRWord[];
  embeddedText?: string;
  embeddedWords?: OCRWord[];
}

interface WordLine {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  bottom: number;
}

function groupWordLines(words: readonly OCRWord[]): WordLine[] {
  const sorted = [...words].sort((a, b) => a.y + a.height / 2 - (b.y + b.height / 2) || a.x - b.x);
  const lines: Array<{ words: OCRWord[]; anchorCenterY: number }> = [];
  for (const word of sorted) {
    const centerY = word.y + word.height / 2;
    // Anchor each cluster on its first word's centre so neighbouring
    // printed lines never chain-merge into one.
    const line = lines.find((l) => Math.abs(l.anchorCenterY - centerY) <= Math.max(6, word.height * 0.55));
    if (line) {
      line.words.push(word);
    } else {
      lines.push({ words: [word], anchorCenterY: centerY });
    }
  }
  const segments: WordLine[] = [];
  for (const line of lines) {
    const ws = [...line.words].sort((a, b) => a.x - b.x);
    // Split the row at column gaps so a left-column heading is not merged
    // with unrelated right-column text on the same printed row.
    const maxHeight = Math.max(...ws.map((w) => w.height), 1);
    const gapLimit = Math.max(18, maxHeight * 0.9);
    let current: OCRWord[] = [];
    const flush = () => {
      if (!current.length) return;
      const x = Math.min(...current.map((w) => w.x));
      const y = Math.min(...current.map((w) => w.y));
      const right = Math.max(...current.map((w) => w.x + w.width));
      const bottom = Math.max(...current.map((w) => w.y + w.height));
      segments.push({ text: current.map((w) => w.text).join(' ').trim(), x, y, width: right - x, height: bottom - y, bottom });
      current = [];
    };
    for (const word of ws) {
      const prev = current[current.length - 1];
      if (prev && word.x - (prev.x + prev.width) > gapLimit) flush();
      current.push(word);
    }
    flush();
  }
  return segments
    .filter((l) => l.text)
    .sort((a, b) => a.y - b.y || a.x - b.x);
}

const LOCATION_HEADING_KEYWORDS = [
  'FIRST AID', 'PRECAUTIONS', 'STORAGE', 'WARNING', 'DANGER', 'CAUTION',
  'DIRECTIONS FOR USE', 'DOSE RATES', 'DOSAGE', 'GUARANTEED ANALYSIS',
  'TANK MIXING', 'DISPOSAL', 'CONDITIONS OF SALE', 'NET WEIGHT', 'NET WT',
  'MANUFACTURED BY', 'MARKETED BY', 'COMPOSITION', 'ACTIVE INGREDIENT',
  'APPLICATION', 'PROTECTIVE', 'ANTIDOTE',
];

function isHeadingLikeLine(text: string): boolean {
  const clean = text.trim().replace(/\s+/g, ' ');
  if (clean.length < 3 || clean.length > 48) return false;
  const letters = clean.match(/[\p{L}]/gu) ?? [];
  if (letters.length < 3) return false;
  const upper = clean.toUpperCase();
  if (LOCATION_HEADING_KEYWORDS.some((kw) => upper.includes(kw))) return true;
  if (clean.endsWith(':')) return true;
  const upperCount = letters.filter((ch) => ch === ch.toUpperCase() && ch !== ch.toLowerCase()).length;
  return upperCount / letters.length >= 0.65;
}

/**
 * Computes a field's printed location from its evidence boxes and the page
 * words: page, column (left/center/right third), vertical third, and the
 * nearest printed heading above (or the heading line at the top of the
 * field's own lines). Purely coordinate/text based — no cloud guessing.
 * When coordinates are unavailable only the page is reported.
 */
export function computeFieldLocation(
  field: ExtractedField,
  pages: readonly TextPage[],
  sourceImages: readonly SourceImageInfo[]
): ExtractedField['location'] {
  const boxes = field.bounding_boxes ?? [];
  const pageNum = field.source_page ?? boxes[0]?.page ?? null;
  if (!boxes.length) {
    return field.value && pageNum ? { page: pageNum } : undefined;
  }
  const boxX = Math.min(...boxes.map((b) => b.x));
  const boxY = Math.min(...boxes.map((b) => b.y));
  const boxRight = Math.max(...boxes.map((b) => b.x + b.width));
  const boxBottom = Math.max(...boxes.map((b) => b.y + b.height));
  const boxImageId = boxes[0].image_id;
  const boxPage = boxes[0].page;
  const page = pages.find((p) => p.source_id === (field.source_image_id ?? boxImageId) && p.page === (pageNum ?? boxPage))
    ?? pages.find((p) => p.source_id === boxImageId && p.page === boxPage);
  const boxWordIds = new Set(boxes.flatMap((b) => b.word_ids ?? []));
  const wordSets = [page?.embeddedWords ?? [], page?.words ?? []].filter((ws) => ws.length > 0);
  const words = wordSets.sort(
    (a, b) => b.filter((w) => boxWordIds.has(w.word_id)).length - a.filter((w) => boxWordIds.has(w.word_id)).length
  )[0] ?? [];
  const dims = sourceImages.find((s) => s.image_id === boxImageId && s.page === boxPage);
  const pageWidth = dims?.width || (words.length ? Math.max(...words.map((w) => w.x + w.width)) : 0);
  const pageHeight = dims?.height || (words.length ? Math.max(...words.map((w) => w.y + w.height)) : 0);
  const centerX = (boxX + boxRight) / 2;
  const centerY = (boxY + boxBottom) / 2;
  const column = pageWidth > 0
    ? centerX / pageWidth < 0.38 ? 'left' as const : centerX / pageWidth > 0.62 ? 'right' as const : 'center' as const
    : undefined;
  const vertical = pageHeight > 0
    ? centerY / pageHeight < 0.34 ? 'top' as const : centerY / pageHeight > 0.66 ? 'bottom' as const : 'middle' as const
    : undefined;

  let heading: string | undefined;
  let relation: 'under' | 'next_to' | undefined;
  if (words.length) {
    const lines = groupWordLines(words);
    const boxHeight = Math.max(1, boxBottom - boxY);
    // Heading line at the top of the field's own lines (value printed under it).
    const ownTop = lines
      .filter((l) => l.y >= boxY - 2 && l.y <= boxY + boxHeight * 0.5 && l.x < boxRight && l.x + l.width > boxX)
      .sort((a, b) => a.y - b.y)[0];
    if (ownTop && isHeadingLikeLine(ownTop.text) && ownTop.text.trim().toLowerCase() !== String(field.value ?? '').trim().toLowerCase()) {
      heading = ownTop.text.trim().replace(/:$/, '').trim();
      relation = 'under';
    } else {
      // Nearest heading-like printed line above the field box.
      const above = lines
        .filter((l) => l.bottom <= boxY + 2 && boxY - l.bottom <= Math.max(120, boxHeight * 4) && l.x < boxRight && l.x + l.width > boxX)
        .sort((a, b) => b.bottom - a.bottom)[0];
      if (above && isHeadingLikeLine(above.text)) {
        heading = above.text.trim().replace(/:$/, '').trim();
        relation = 'under';
      }
    }
  }
  return { page: pageNum ?? boxPage, column, vertical, heading, relation };
}

const REQUIRED_DISPLAY_FIELDS = [
  'product_name',
  'product_type',
  'active_ingredient',
  'composition',
  'concentration',
  'manufacturer',
  'crops_printed',
  'dose_instruction',
  'application_method',
  'waiting_period',
  'protective_equipment',
  'precautions',
  'first_aid',
  'do_not_mix',
  'toxicity_warning',
  'storage_instruction',
  'disposal_instruction',
  'net_weight',
  'pack_size',
] as const;

export function buildReport(
  pages: TextPage[],
  category: ProductCategory,
  language: string = 'en',
  options?: {
    synthetic?: boolean;
    source_images?: SourceImageInfo[];
    extraWarnings?: string[];
  }
): LabelScanResult {
  const synthetic = options?.synthetic ?? false;
  const sourceImages = options?.source_images ?? [];
  let merged: Record<string, ExtractedField> = {};

  for (const page of pages) {
    let current = {
      ...extractFieldsPipelineB(page.text, category, page.source_id, page.page),
      ...extractSupplementaryDetails(page.text, category, page.source_id, page.page),
    };

    // A high-confidence model-like token directly above a re-read printed grade is
    // shown as a product code, never fabricated into a full commercial name.
    if(category===ProductCategory.FERTILIZER && current.product_name?.status!==FieldStatus.READ_OK) {
      const grade=page.words.find(w=>w.word_id.endsWith('_detail') && (w.confidence??0)>=80);
      if(grade) {
        const above=page.words.filter(w=>/^[A-Z]{2,12}-\d{1,5}$/.test(w.text) && (w.confidence??0)>=85 && w.y<grade.y && grade.y-w.y<grade.height*3 && Math.abs(w.x-grade.x)<grade.width*0.6).sort((a,b)=>b.y-a.y)[0];
        if(above) current.product_identifier=makeField({field_name:'product_identifier',value:above.text,status:FieldStatus.READ_OK,source_quotation:above.text,source_image_id:page.source_id,source_page:page.page,validation_notes:['Printed code near the grade; full brand/product name has not been established.']});
      }
    }

    for (const [name, field] of Object.entries(current)) {
      if (
        field.value &&
        (!field.source_quotation ||
          !page.text.includes(field.source_quotation) ||
          !field.source_quotation.includes(field.value))
      ) {
        current[name] = {
          ...field,
          value: null,
          source_quotation: null,
          status: FieldStatus.AMBIGUOUS,
          recommended_action: 'Check the physical label carefully.',
          validation_notes: [
            ...field.validation_notes,
            'Quotation/value could not be verified against this source.',
          ],
        };
      }
    }

    if (page.words.length > 0) {
      current = associateEvidenceForFields(current, page.words);
    }

    const qMap: Record<string, NonNullable<SourceImageInfo['quality_report']>> = {};
    const cMap: Record<string, number> = {};
    for (const si of sourceImages) {
      if (si.quality_report) qMap[si.image_id] = si.quality_report;
    }
    const pageConfs = page.words
      .map((w) => w.confidence)
      .filter((c): c is number => c !== null);
    if (pageConfs.length) {
      cMap[page.source_id] = pageConfs.reduce((a, b) => a + b, 0) / pageConfs.length;
    }

    current = validateAndAssignStatuses(current, qMap, cMap);
    if (page.embeddedText) {
      const nativeText = page.embeddedText;
      let native = {...extractFieldsPipelineB(nativeText,category,page.source_id,page.page), ...extractSupplementaryDetails(nativeText,category,page.source_id,page.page)};
      for(const [key, field] of Object.entries(native)) {
        if (field.value && (!field.source_quotation || !nativeText.includes(field.source_quotation) || !field.source_quotation.includes(field.value))) {
          native[key] = {...field,value:null,status:FieldStatus.AMBIGUOUS};
        }
        native[key].validation_notes.push('Source: embedded PDF text (not OCR).');
      }
      native=associateEvidenceForFields(native,page.embeddedWords??[]);
      native=validateAndAssignStatuses(native,{},{});
      // Prefer actual selectable label text when available; otherwise keep independently recognized image fields.
      for(const [key,field] of Object.entries(native)) {
        if (field.status===FieldStatus.READ_OK && field.value && field.ocr_word_ids.length>0) current[key]=field;
        else if(key==='first_aid' && field.status===FieldStatus.UNREADABLE && current[key]?.status!==FieldStatus.READ_OK) current[key]=field;
      }
    }
    merged = detectFrontBackConflicts(merged, current);
  }

  for (const fieldName of REQUIRED_DISPLAY_FIELDS) {
    if (!merged[fieldName]) {
      merged[fieldName] = makeField({
        field_name: fieldName,
        status: FieldStatus.NOT_DETECTED,
      });
    }
  }

  // Printed location for each value, computed from coordinates/words only.
  for (const field of Object.values(merged)) {
    const location = computeFieldLocation(field, pages, sourceImages);
    if (location) field.location = location;
  }

  if (synthetic) {
    for (const [fieldName, field] of Object.entries(merged)) {
      if (field.status === FieldStatus.READ_OK) {
        merged[fieldName] = {
          ...field,
          recommended_action: 'Matches pre-transcribed sample text; live OCR was bypassed.',
        };
      }
    }
  }

  const conflictsDetected = Object.values(merged).filter(
    (f) => f.status === FieldStatus.CONFLICT
  ).length;

  const warnings: string[] = [...(options?.extraWarnings ?? [])];
  if (synthetic) {
    warnings.push(
      'Synthetic demonstration — not a real agricultural product. Pre-transcribed sample text; live OCR was bypassed.'
    );
  }
  if (conflictsDetected > 0) {
    warnings.push(
      'Front and back label images contain conflicting values. Compare the physical packaging and consult an agricultural officer.'
    );
  }

  const rawOcrText = pages.map((p) => `[${p.source_id} — image OCR]\n${p.text}${p.embeddedText ? '\n[Embedded PDF text]\n'+p.embeddedText : ''}`).join('\n\n');
  if (!synthetic && category === ProductCategory.PESTICIDE && /\bfertili[sz]ers?\b/i.test(rawOcrText) && !/\b(?:pesticide|insecticide|fungicide|herbicide)\b/i.test(rawOcrText)) warnings.push('The label appears to describe a fertilizer, but Pesticide is selected. Confirm product category and rescan.');
  const nonAg = !synthetic && isLikelyNonAgriculturalText(rawOcrText, merged);
  if (nonAg) {
    warnings.push(
      'Heuristic warning: The scanned text did not match common agricultural label terms or core fields. Confirm that the image shows a pesticide or fertilizer label.'
    );
  }

  return {
    schema_version: SCHEMA_VERSION,
    scan_id: `${synthetic ? 'synthetic-' : 'scan-'}${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
    product_category: category,
    language,
    safety_banner: MANDATORY_SAFETY_BANNER,
    read_ok_disclaimer: synthetic
      ? 'Matches pre-transcribed sample text; live OCR was bypassed.'
      : 'Matches scanned text. Not independently verified.',
    source_images: sourceImages,
    fields: merged,
    raw_ocr_text: rawOcrText,
    warnings: Array.from(new Set(warnings)),
    conflicts_detected: conflictsDetected,
    created_at: new Date().toISOString(),
  };
}

export function reportFromOcr(
  ocr: OCRScanResult,
  language: string = 'en'
): { report: LabelScanResult; isNonAg: boolean } {
  const errors = ocr.sources.filter((s) => s.error).map((s) => s.error);
  if (errors.length) throw new Error(errors.join(' '));
  if (
    !ocr.sources.length ||
    ocr.sources.some((s) => !s.raw_text.trim() && !s.embedded_pdf_text?.trim())
  ) {
    throw new Error('No complete OCR text is available. Please retake or replace the image.');
  }
  if (ocr.status !== 'OCR_COMPLETE') {
    throw new Error(
      'OCR is incomplete. Retake or replace the affected image before generating a report.'
    );
  }

  for (const source of ocr.sources) {
    // A source with no OCR text but readable embedded PDF text (e.g. the
    // browser-rendered page image was blank) is read from the PDF text
    // layer; photo quality scores do not apply to it.
    if (!source.raw_text.trim() && source.embedded_pdf_text?.trim()) continue;
    if (
      source.quality.is_blurry ||
      source.quality.is_too_dark ||
      source.quality.is_too_bright
    ) {
      throw new Error(
        'Image quality may prevent reliable reading. Retake a clear, evenly lit image before generating a report.'
      );
    }
    const scores = source.words
      .map((w) => w.confidence)
      .filter((c): c is number => c !== null);
    if (scores.length && scores.reduce((a, b) => a + b, 0) / scores.length < 45) {
      throw new Error(
        'OCR recognition was poor. Retake a clearer image before generating a report.'
      );
    }
  }

  const pages: TextPage[] = ocr.sources.map((s) => ({
    source_id: s.source_id,
    page: s.page,
    // Embedded PDF text is the readable source when OCR found nothing
    // (blank browser render); its words carry the evidence boxes.
    text: s.raw_text.trim() ? s.raw_text : (s.embedded_pdf_text ?? ''),
    words: s.words.length ? s.words : (s.embedded_pdf_words ?? []),
    embeddedText: s.embedded_pdf_text,
    embeddedWords: s.embedded_pdf_words,
  }));
  const images: SourceImageInfo[] = ocr.sources.map((s) => ({
    image_id: s.source_id,
    filename: s.filename,
    side: s.side,
    page: s.page,
    width: s.original_width,
    height: s.original_height,
    quality_report: s.quality,
  }));

  const extraWarnings = ocr.sources.flatMap((s) => [...s.quality.warnings, ...s.warnings]);
  const native=pages.map(p=>p.embeddedText??'').join('\n');
  const inferredFertilizer=ocr.product_category===ProductCategory.PESTICIDE&&/^\s*EC FERTILISER\s*$/im.test(native)&&/fertili[sz]er solution/i.test(native)&&!/^.*\b(?:pesticide|insecticide|fungicide|herbicide)\b.*$/im.test(native);
  if(inferredFertilizer) extraWarnings.push('Category corrected from Pesticide to Fertilizer using the explicit product type in the original PDF. Confirm against the printed label.');
  const report = buildReport(pages, inferredFertilizer?ProductCategory.FERTILIZER:ocr.product_category, language, {
    source_images: images,
    extraWarnings,
  });
  const isNonAg = isLikelyNonAgriculturalText(report.raw_ocr_text, report.fields);
  return { report, isNonAg };
}

export function syntheticDemo(
  category: ProductCategory,
  language: string = 'en',
  variant: 'educational' | 'rich_mock' = 'educational'
): LabelScanResult {
  if (variant === 'rich_mock') {
    const raw =
      category === ProductCategory.PESTICIDE ? mockPesticideJson : mockFertilizerJson;
    return {
      ...(raw as unknown as LabelScanResult),
      language,
      created_at: new Date().toISOString(),
    };
  }
  return buildReport(
    [{ source_id: 'synthetic_text', page: 1, text: SAMPLE_TEXT, words: [] }],
    category,
    language,
    { synthetic: true }
  );
}
