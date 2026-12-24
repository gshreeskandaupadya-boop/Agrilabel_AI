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
