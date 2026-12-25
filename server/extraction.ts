import {
  CandidateValue,
  ExtractedField,
  FieldStatus,
  ProductCategory,
  coreFieldsForCategory,
  defaultActionForStatus,
} from '../shared/types.js';

export const EXTRACTION_DICTIONARY_VERSION = '1.0.0';

export const FIELD_KEYWORDS: Record<string, readonly string[]> = {
  product_name: [
    'product name',
    'product:',
    'brand name',
    'brand:',
    'trade name:',
    'name of product',
    'product details',
    'trade name',
    'उत्पाद का नाम',
    'उत्पाद',
    'ಉತ್ಪನ್ನದ ಹೆಸರು',
    'ಉತ್ಪನ್ನ',
  ],
  active_ingredient: [
    'active ingredient',
    'active ingredients',
    'composition',
    'chemical composition',
    'technical',
    'a.i.',
    'active constituent',
    'composition of active ingredient',
    'contents:',
    'सक्रिय तत्व',
    'रासायनिक संरचना',
    'ಸಕ್ರಿಯ ಘಟಕ',
  ],
  dose_instruction: [
    'dosage',
    'dose',
    'directions for use',
    'recommendation',
    'application rate',
    'rate of application',
    'method of application',
    'how to use',
    'recommended dose',
    'खुराक',
    'मात्रा',
    'उपयोग की विधि',
    'ಪ್ರಮಾಣ',
    'ಬಳಕೆಯ ವಿಧಾನ',
  ],
  waiting_period: [
    'waiting period',
    'pre-harvest interval',
    'pre harvest interval',
    'phi',
    'harvest interval',
    'days to harvest',
    'waiting time',
    'प्रतीक्षा अवधि',
    'कटाई से पहले',
    'ಕಾಯುವ ಅವಧಿ',
  ],
  protective_equipment: [
    'protective equipment',
    'protective clothing',
    'ppe',
    'safety gear',
    'personal protective equipment',
    'wear gloves',
    'safety precautions',
    'सुरक्षा उपकरण',
    'दस्ताने',
    'ರಕ್ಷಣಾ ಸಾಧನಗಳು',
  ],
  first_aid: [
    'first aid',
    'first-aid',
    'antidote',
    'symptoms of poisoning',
    'if swallowed',
    'in case of contact',
    'in case of poisoning',
    'प्राथमिक चिकित्सा',
    'प्रथमोपचार',
    'ಪ್ರಥಮ ಚಿಕಿತ್ಸೆ',
  ],
  do_not_mix: [
    'do not mix',
    "don't mix",
    'incompatible',
    'compatibility',
    'not compatible',
    'avoid mixing',
    'न मिलाएं',
    'मिलाएं नहीं',
    'ಮಿಶ್ರಣ ಮಾಡಬೇಡಿ',
  ],
  expiry_date: [
    'expiry date',
    'expiry',
    'exp. date',
    'exp date',
    'use before',
    'best before',
    'valid upto',
    'use by',
    'समाप्ति तिथि',
    'अंतिम तिथि',
    'ಅವಧಿ ಮುಗಿಯುವ ದಿನಾಂಕ',
  ],
  npk_grade: [
    'npk grade',
    'npk',
    'n:p:k',
    'n-p-k',
    'grade:',
    'nutrient content',
    'fertilizer grade',
    'एनपीके',
    'ಎನ್‌ಪಿಕೆ',
  ],
  storage_instruction: [
    'storage instruction',
    'storage',
    'store in',
    'keep in',
    'store away from',
    'भंडारण',
    'संग्रहण',
    'ಸಂಗ್ರಹಣೆ',
  ],
};

export const FIELD_REGEX_PATTERNS: Record<string, RegExp> = {
  product_name: /(?:product(?:\s+name)?|brand(?:\s+name)?|trade\s+name)\s*[:\-]\s*(.+)/i,
  active_ingredient: /(?:active\s+ingredient[s]?|chemical\s+composition|composition|a\.i\.)\s*[:\-]\s*(.+)/i,
  dose_instruction: /(?:dosage|dose|directions\s+for\s+use|application\s+rate)\s*[:\-]?\s*(.+)/i,
  waiting_period: /(?:waiting\s+period(?:\s*\(phi\))?|pre[\-\s]?harvest\s+interval|phi)\s*[:\-]?\s*(.+)/i,
  protective_equipment: /(?:protective\s+(?:equipment|clothing)|ppe|safety\s+gear)\s*[:\-]?\s*(.+)/i,
  first_aid: /(?:first[\-\s]?aid|antidote)\s*[:\-]?\s*(.+)/i,
  do_not_mix: /(?:caution\s*[:\-]\s*)?(?:do\s+not\s+mix|don't\s+mix|avoid\s+mixing|incompatible\s+with)\s*[:\-]?\s*(.+)/i,
  expiry_date: /(?:expiry(?:\s+date)?|exp\.?\s*date|use\s+before|best\s+before|valid\s+upto)\s*[:\-]?\s*([A-Za-z0-9/\-\.\s]+)/i,
  npk_grade: /(?:npk(?:\s+grade)?|n[\-:/]p[\-:/]k)\s*[:\-]?\s*(\d{1,2}(?:\.\d+)?\s*[\-:]\s*\d{1,2}(?:\.\d+)?\s*[\-:]\s*\d{1,2}(?:\.\d+)?(?:\s*[A-Za-z%\+0-9\s]*)?)/i,
  storage_instruction: /^(?:storage(?:\s+instructions?)?\b|store\s+in\b|store\s+away\s+from\b)\s*[:\-]?\s*(.+)/i,
};

const STANDALONE_NPK_RE = /\b(\d{1,2}\s*[\-:]\s*\d{1,2}\s*[\-:]\s*\d{1,2})\b/;
const STANDALONE_ACTIVE_RE = /\b([A-Za-z][A-Za-z0-9\-\s]{2,35}\s+\d+(?:\.\d+)?%\s*(?:EC|WP|SL|SC|WG|SP|SG|EW|CS|FS|G|DP))\b/;
const STANDALONE_EXPIRY_RE = /\b(?:EXP|EXPIRY)\s*[:\-]?\s*((?:\d{1,2}[/\-\.]\d{1,2}[/\-\.]\d{2,4})|(?:[A-Za-z]{3,9}[\s\-/]+\d{2,4})|(?:\d{1,2}[/\-]\d{4}))/i;
const PROMPT_INJECTION_LIKE_RE = /ignore\s+previous\s+instructions|system\s+prompt|execute\s+code/i;

const SUPPLEMENTARY_PATTERNS: Record<string, RegExp> = {
  composition: /(?:composition)\s*[:\-]\s*(.+)/i,
  concentration: /(?:concentration)\s*[:\-]\s*(.+)/i,
  product_type: /\b(insecticide|fungicide|herbicide|weedicide|acaricide|miticide|bactericide|plant\s+growth\s+regulator|bio[\-\s]?fertilizer|water[\-\s]?soluble\s+fertilizer|micronutrient\s+fertilizer|npk\s+fertilizer)\b/i,
  manufacturer: /(?:manufactured\s+by|marketed\s+by|mfg\.?\s*by|manufacturer)\s*[:\-]\s*(.+)/i,
  crops_printed: /(?:target\s+crops?|recommended\s+crops?|crops?)\s*[:\-]\s*(.+)/i,
  application_method: /(?:method\s+of\s+application|application\s+method)\s*[:\-]\s*(.+)/i,
  toxicity_warning: /(?:toxicity(?:\s+class)?|signal\s+word|warning|danger|poison)\s*[:\-]?\s*(.+)/i,
  precautions: /(?:safety\s+precautions|precautions?)\s*[:\-]\s*(.+)/i,
  disposal_instruction: /(?:container\s+disposal|disposal(?:\s+instructions?)?)\s*[:\-]\s*(.+)/i,
  net_weight: /(?:net\s*(?:weight|wt\.?|mass))\s*[:\-]?\s*(\d+(?:[.,]\d+)?\s*(?:kg|g|mg|t|tonnes?|lbs?|oz)\.?)/i,
  pack_size: /(?:pack\s*size|package\s*size|net\s*contents|contents|volume)\s*[:\-]?\s*(\d+(?:[.,]\d+)?\s*(?:litres?|liters?|ml|cl|l|kg|g|mg|t|tonnes?|lbs?|oz|packets?|bags?)\.?)/i,
};

export const AGRI_HEURISTIC_TERMS: readonly string[] = [
  'pesticide',
  'insecticide',
  'fungicide',
  'herbicide',
  'fertilizer',
  'fertiliser',
  'npk',
  'active ingredient',
  'dosage',
  'dose',
  'waiting period',
  'harvest',
  'spray',
  'crop',
  'acre',
  'hectare',
  'ml/l',
  'per litre',
  'per liter',
  'protective equipment',
  'first aid',
  'antidote',
  'do not mix',
  'storage',
  'keep out of reach of children',
  'कीटनाशक',
  'उर्वरक',
  'खुराक',
  'ಕೀಟನಾಶಕ',
  'ಗೊಬ್ಬರ',
];

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function splitCleanLines(rawText: string): string[] {
  return rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

function lineStartsAnyOtherField(line: string, excludeField: string): boolean {
  const lower = line.toLowerCase();
  for (const [fieldName, keywords] of Object.entries(FIELD_KEYWORDS)) {
    if (fieldName === excludeField) continue;
    for (const kw of keywords) {
      const re = new RegExp(`^(?:caution\\s*[:\\-]\\s*)?${escapeRegExp(kw)}\\b`);
      if (lower.startsWith(kw) || re.test(lower)) {
        return true;
      }
    }
  }
  return false;
}

function extractVerbatimDoseBlock(lines: string[]): [string | null, string | null] {
  const doseKeywords = FIELD_KEYWORDS.dose_instruction;
  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    if (PROMPT_INJECTION_LIKE_RE.test(line)) continue;
    const lower = line.toLowerCase();
    if (/^(?:dosage|dose|application rate|rate of application|recommended dose)\b/i.test(line)) {
      const blockLines = [line];
      for (let j = idx + 1; j < lines.length; j++) {
        const nextLine = lines[j];
        if (PROMPT_INJECTION_LIKE_RE.test(nextLine)) break;
        if (lineStartsAnyOtherField(nextLine, 'dose_instruction') || LABEL_SECTION_RE.test(nextLine)) break;
        if (
          /^[A-Za-z][A-Za-z\s\-/]{2,25}:\s+\S+/.test(nextLine) &&
          !/\b(ml|g|kg|l|litre|liter|acre|ha|hectare|water|spray|crop|pest)\b/i.test(nextLine)
        ) {
          break;
        }
        blockLines.push(nextLine);
      }
      const verbatim = blockLines.join('\n');
      return [verbatim, verbatim];
    }
  }
  return [null, null];
}

function extractValueFromLine(fieldName: string, line: string): string | null {
  if (PROMPT_INJECTION_LIKE_RE.test(line)) return null;

  const pattern = FIELD_REGEX_PATTERNS[fieldName];
  if (pattern) {
    const match = pattern.exec(line);
    if (match) {
      if (fieldName === 'do_not_mix') {
        const colonIdx = line.indexOf(':');
        if (colonIdx !== -1 && line.slice(0, colonIdx).toLowerCase().includes('caution')) {
          return line.slice(colonIdx + 1).trim();
        }
        return line.trim();
      }
      if (fieldName === 'protective_equipment' && line.toLowerCase().includes('wear') && !line.includes(':')) {
        return line.trim();
      }
      const captured = match[1] ? match[1].trim() : line.trim();
      if (captured) return captured;
    }
  }

  if (fieldName === 'storage_instruction') return null;
  const lower = line.toLowerCase();
  for (const kw of FIELD_KEYWORDS[fieldName] ?? []) {
    if (lower.includes(kw)) return line.trim();
  }
  return null;
}

export function makeField(partial: Partial<ExtractedField> & { field_name: string; status: FieldStatus }): ExtractedField {
  const action = partial.recommended_action || defaultActionForStatus(partial.status);
  return {
    field_name: partial.field_name,
    value: partial.value ?? null,
    status: partial.status,
    source_quotation: partial.source_quotation ?? null,
    source_image_id: partial.source_image_id ?? null,
    source_page: partial.source_page ?? null,
    bounding_boxes: partial.bounding_boxes ?? [],
    ocr_word_ids: partial.ocr_word_ids ?? [],
    ocr_confidence: partial.ocr_confidence ?? null,
    validation_notes: partial.validation_notes ?? [],
    candidate_values: partial.candidate_values ?? [],
    recommended_action: action,
  };
}

function makeNotDetectedField(
  fieldName: string,
  imageId: string | null,
  page: number | null
): ExtractedField {
  return makeField({
    field_name: fieldName,
    value: null,
    status: FieldStatus.NOT_DETECTED,
    source_quotation: null,
    source_image_id: imageId,
    source_page: page,
    recommended_action: defaultActionForStatus(FieldStatus.NOT_DETECTED),
  });
}

/** A heading is not a first-aid instruction; collect the printed section, not adjacent artwork. */
export function extractFirstAid(rawText: string, imageId: string | null, page: number | null): ExtractedField {
  const lines = splitCleanLines(rawText);
  const heading = /^first[ -]?aid(?: information| instructions)?\s*[:–-]?\s*(.*)$/i;
  const route = /^(?:eye(?:s| contact)?|skin(?: contact)?|inhalation|ingestion|if (?:swallowed|inhaled|on skin|in eyes))\s*(?::|–|-|,)/i;
  const action = /\b(?:rinse|wash|remove|seek|call|contact|medical|attention|water|fresh air|physician|doctor|poison|vomiting|flush)\b/i;
  for (let i=0;i<lines.length;i++) {
    const m=heading.exec(lines[i]);
    if (!m) continue;
    const block=[lines[i]];
    let body=m[1].trim();
    let started=Boolean(body && action.test(body));
    if (body && !started) return makeField({field_name:'first_aid',status:FieldStatus.UNREADABLE,source_quotation:lines[i],source_image_id:imageId,source_page:page,validation_notes:['First-aid heading is followed by a fragment, not a readable instruction.']});
    for (let j=i+1;j<lines.length && j<=i+16;j++) {
      const next=lines[j];
      const isRoute=route.test(next);
      if (!isRoute && (lineStartsAnyOtherField(next,'first_aid') || /^(?:warning|caution|danger|use in accordance|information regarding|handle this|not a dot|manufacturer|guaranteed analysis|directions for use)\b/i.test(next))) break;
      if (!started && !isRoute && !action.test(next)) break;
      if (started && !isRoute && /[.!?]$/.test(block[block.length-1])) break;
      if (!isRoute && /^[A-Za-z -]{2,35}:/.test(next)) break;
      block.push(next); body+=(body?'\n':'')+next; started=true;
    }
    const quote=block.join('\n');
    if (!started || body.length<20 || !action.test(body) || !/[.!?]$/.test(body)) return makeField({field_name:'first_aid',status:FieldStatus.UNREADABLE,source_quotation:quote,source_image_id:imageId,source_page:page,validation_notes:['First-aid text is incomplete or unreadable; no instruction was accepted.']});
    return makeField({field_name:'first_aid',status:FieldStatus.READ_OK,value:quote,source_quotation:quote,source_image_id:imageId,source_page:page});
  }
  return makeNotDetectedField('first_aid', imageId, page);
}

export function extractFieldsPipelineB(
  rawText: string,
  category: ProductCategory,
  imageId: string | null = null,
  page: number | null = null
): Record<string, ExtractedField> {
  const lines = splitCleanLines(rawText);
  const coreFields = coreFieldsForCategory(category);
  const results: Record<string, ExtractedField> = {};

  for (const fieldName of coreFields) {
    if (fieldName === 'first_aid') { results[fieldName]=extractFirstAid(rawText,imageId,page); continue; }
    if (fieldName === 'dose_instruction') {
      const [doseVal, doseQuote] = extractVerbatimDoseBlock(lines);
      if (doseVal) {
        results[fieldName] = makeField({
          field_name: fieldName,
          value: doseVal,
          status: FieldStatus.READ_OK,
          source_quotation: doseQuote,
          source_image_id: imageId,
          source_page: page,
          validation_notes: ['Dose preserved as verbatim OCR block without parsing or scaling.'],
        });
      } else {
        results[fieldName] = makeNotDetectedField(fieldName, imageId, page);
      }
      continue;
    }

    const candidates: CandidateValue[] = [];
    const seenValues = new Set<string>();
    const keywords = FIELD_KEYWORDS[fieldName] ?? [];

    for (const line of lines) {
      if (PROMPT_INJECTION_LIKE_RE.test(line)) continue;
      const lower = line.toLowerCase();
      const keywordHit = keywords.some((kw) => lower.includes(kw));
      const regexObj = FIELD_REGEX_PATTERNS[fieldName];
      const regexHit = Boolean(regexObj && regexObj.test(line));

      if (keywordHit || regexHit) {
        const val = extractValueFromLine(fieldName, line);
        if (val) {
          const normKey = val.toLowerCase().trim().split(/\s+/).join(' ');
          if (!seenValues.has(normKey)) {
            seenValues.add(normKey);
            candidates.push({
              value: val,
              source_quotation: line,
              source_image_id: imageId,
              source_page: page,
              bounding_boxes: [],
              ocr_confidence: null,
            });
          }
        }
      }
    }

    if (candidates.length === 0) {
      if (fieldName === 'npk_grade') {
        for (const line of lines) {
          const m = /^\s*(\d{1,2}\s*[-:]\s*\d{1,2}\s*[-:]\s*\d{1,2})\s*$/.exec(line);
          if (m) {
            const val = m[1].trim();
            candidates.push({
              value: val,
              source_quotation: line,
              source_image_id: imageId,
              source_page: page,
              bounding_boxes: [],
              ocr_confidence: null,
            });
          }
        }
        const unique = new Map(candidates.map(c=>[c.value,c]));
        candidates.splice(0,candidates.length,...unique.values());
      } else if (fieldName === 'active_ingredient') {
        for (const line of lines) {
          const m = STANDALONE_ACTIVE_RE.exec(line);
          if (m) {
            candidates.push({
              value: m[1].trim(),
              source_quotation: line,
              source_image_id: imageId,
              source_page: page,
              bounding_boxes: [],
              ocr_confidence: null,
            });
            break;
          }
        }
      } else if (fieldName === 'expiry_date') {
        for (const line of lines) {
          const m = STANDALONE_EXPIRY_RE.exec(line);
          if (m) {
            candidates.push({
              value: m[1].trim(),
              source_quotation: line,
              source_image_id: imageId,
              source_page: page,
              bounding_boxes: [],
              ocr_confidence: null,
            });
            break;
          }
        }
      }
    }

    if (candidates.length === 0) {
      results[fieldName] = makeNotDetectedField(fieldName, imageId, page);
    } else if (candidates.length === 1) {
      const cand = candidates[0];
      results[fieldName] = makeField({
        field_name: fieldName,
        value: cand.value,
        status: FieldStatus.READ_OK,
        source_quotation: cand.source_quotation ?? null,
        source_image_id: imageId,
        source_page: page,
      });
    } else {
      results[fieldName] = makeField({
        field_name: fieldName,
        value: candidates[0].value,
        status: FieldStatus.AMBIGUOUS,
        source_quotation: candidates[0].source_quotation ?? null,
        source_image_id: imageId,
        source_page: page,
        candidate_values: candidates,
        validation_notes: [
          `Multiple candidate values (${candidates.length}) detected; verify on physical label.`,
        ],
        recommended_action: defaultActionForStatus(FieldStatus.AMBIGUOUS),
      });
    }
  }

  return results;
}

const LABEL_SECTION_RE = /^(?:DOSE RATES AND TIMINGS|DIRECTIONS FOR USE|TANK MIXING\s*\/\s*CO-APPLICATION|PRECAUTIONS|STORAGE|CONDITIONS OF SALE|FIRST AID(?: INFORMATION)?|DISPOSAL)\s*:?$/i;

function extractHeadingSections(rawText: string, category: ProductCategory, imageId: string|null, page: number|null): Record<string, ExtractedField> {
  const lines = rawText.split(/\r?\n/);
  const fields: Record<string, ExtractedField> = {};
  const add = (field_name:string, value:string, quote=value) => {
    if (!value.trim() || !rawText.includes(quote) || !quote.includes(value) || PROMPT_INJECTION_LIKE_RE.test(quote)) return;
    fields[field_name]=makeField({field_name,status:FieldStatus.READ_OK,value,source_quotation:quote,source_image_id:imageId,source_page:page});
  };
  const headings: Record<string,string> = {'DOSE RATES AND TIMINGS':'dose_instruction','DIRECTIONS FOR USE':'application_method','TANK MIXING/CO-APPLICATION':'tank_mixing','PRECAUTIONS':'precautions','STORAGE':'storage_instruction','DISPOSAL':'disposal_instruction'};
  for(let i=0;i<lines.length;i++){
    const h=lines[i].trim().replace(/:$/,'').toUpperCase().replace(/\s*\/\s*/g,'/');
    if(!headings[h]) continue;
    let j=i+1;
    while(j<lines.length&&!LABEL_SECTION_RE.test(lines[j].trim())) j++;
    let body=lines.slice(i+1,j).join('\n').trim();
    if(!body) continue;
    if(h==='STORAGE'){
      const disposal=body.match(/(?:^|\n)(Dispose of[\s\S]*)/i);
      if(disposal){add('disposal_instruction',disposal[1].trim());body=body.slice(0,disposal.index).trim();}
    }
    add(headings[h],body);
    if(h==='PRECAUTIONS'){
      const ppe=body.match(/\bWear[\s\S]*?\./i)?.[0];
      if(ppe&&/gloves|face shield|goggles|protective/i.test(ppe)) add('protective_equipment',ppe);
    }
    if(h==='DOSE RATES AND TIMINGS'&&category===ProductCategory.FERTILIZER){
      const name=lines.slice(Math.max(0,i-4),i).reverse().map(l=>l.trim()).find(l=>/^[A-Z][A-Za-z0-9-]*(?: [A-Z][A-Za-z0-9-]*){1,4}$/.test(l));
      if(name) add('product_name',name);
    }
  }
  if(category===ProductCategory.FERTILIZER){
    const type=rawText.match(/(?:^|\n)((?:[A-Z]{1,4} )?fertili[sz]er solution)\s*(?:\n|$)/i)?.[1];
    if(type) add('product_type',type);
  }
  return fields;
}

export function extractSupplementaryDetails(
  rawText: string,
  category: ProductCategory,
  imageId: string | null = null,
  page: number | null = null
): Record<string, ExtractedField> {
  const lines = splitCleanLines(rawText);
  const extras: Record<string, ExtractedField> = {};
  if (category === ProductCategory.FERTILIZER) extras.first_aid=extractFirstAid(rawText,imageId,page);
  const coreSet = new Set(coreFieldsForCategory(category));

  for (const [fname, pattern] of Object.entries(SUPPLEMENTARY_PATTERNS)) {
    const candidates: CandidateValue[] = [];
    for (const line of lines) {
      if (PROMPT_INJECTION_LIKE_RE.test(line)) continue;
      const match = pattern.exec(line);
      if (match) {
        const value = (match[1] ?? line).trim();
        if (value && candidates.every((c) => c.value.toLowerCase() !== value.toLowerCase())) {
          candidates.push({
            value,
            source_quotation: line,
            source_image_id: imageId,
            source_page: page,
            bounding_boxes: [],
            ocr_confidence: null,
          });
        }
      }
    }
    if (candidates.length === 1) {
      const c = candidates[0];
      extras[fname] = makeField({
        field_name: fname,
        value: c.value,
        status: FieldStatus.READ_OK,
        source_quotation: c.source_quotation ?? null,
        source_image_id: imageId,
        source_page: page,
        validation_notes: ['Supplementary printed detail extracted from OCR text.'],
      });
    } else if (candidates.length > 1) {
      extras[fname] = makeField({
        field_name: fname,
        value: null,
        status: FieldStatus.AMBIGUOUS,
        source_image_id: imageId,
        source_page: page,
        candidate_values: candidates,
        validation_notes: ['Multiple printed candidates were detected; no value was selected.'],
      });
    }
  }

  // "Net weight" heading with the amount printed on the next line, and a
  // standalone pack amount printed directly above that heading (Safe K:
  // "5 litres" above "Net weight / 7.28kg"). Values stay exactly as printed.
  const amountLine = /^\d+(?:[.,]\d+)?\s*(?:kg|g|mg|t|tonnes?|lbs?|oz|litres?|liters?|ml|cl|l)\.?$/i;
  const netWeightHeader = lines.findIndex((line) => /^net\s*(?:weight|wt\.?|mass)\s*[:\-–]?\s*$/i.test(line));
  if (netWeightHeader >= 0 && lines[netWeightHeader + 1] && amountLine.test(lines[netWeightHeader + 1].trim())) {
    const value = lines[netWeightHeader + 1].trim();
    extras.net_weight = makeField({ field_name: 'net_weight', status: FieldStatus.READ_OK, value, source_quotation: value, source_image_id: imageId, source_page: page });
    const previous = lines[netWeightHeader - 1]?.trim();
    if (previous && amountLine.test(previous)) {
      extras.pack_size = makeField({ field_name: 'pack_size', status: FieldStatus.READ_OK, value: previous, source_quotation: previous, source_image_id: imageId, source_page: page, validation_notes: ['Standalone printed amount directly above the net-weight heading.'] });
    }
  }

  const guarantorHeader=lines.findIndex(line=>/^guaranteed by\s*:\s*$/i.test(line));
  if(guarantorHeader>=0 && lines[guarantorHeader+1] && /^[\p{L}][\p{L}\p{N} .,&'()-]{3,100}$/u.test(lines[guarantorHeader+1])) {
    const quote=lines.slice(guarantorHeader,guarantorHeader+2).join('\n');
    extras.guarantor=makeField({field_name:'guarantor',status:FieldStatus.READ_OK,value:lines[guarantorHeader+1],source_quotation:quote,source_image_id:imageId,source_page:page});
  }
  // A guaranteed-analysis section is a verbatim composition source, not a calculated NPK grade.
  if (category===ProductCategory.FERTILIZER && !extras.composition) {
    const start=lines.findIndex(l=>/^guaranteed analysis(?:\s*[-–]\s*soluble in water)?\s*:?$/i.test(l));
    if(start>=0) {
      const block=[lines[start]];
      for(let j=start+1;j<lines.length && j<=start+12;j++) {
        if(!/\d+(?:[.,]\d+)?\s*%/.test(lines[j])) break;
        block.push(lines[j]);
      }
      if(block.length>1) extras.composition=makeField({field_name:'composition',status:FieldStatus.READ_OK,value:block.join('\n'),source_quotation:block.join('\n'),source_image_id:imageId,source_page:page,validation_notes:['Only contiguous, readable percentage lines from the printed guaranteed-analysis section are included. Other nutrients may be present.']});
    }
  }
  // A warning on a separate line is not missing merely because the heading is standalone.
  const warningHeader=lines.findIndex(l=>/^(?:warning|danger)\s*[:–-]?$/i.test(l));
  if(warningHeader>=0 && lines[warningHeader+1] && /\b(?:harm|hazard|irritation|toxic|cancer|injury|fatal)\b/i.test(lines[warningHeader+1])) {
    const quote=lines.slice(warningHeader,warningHeader+2).join('\n');
    extras.toxicity_warning=makeField({field_name:'toxicity_warning',status:FieldStatus.READ_OK,value:quote,source_quotation:quote,source_image_id:imageId,source_page:page});
  }

  for (const optionalCore of ['storage_instruction', 'dose_instruction', 'expiry_date'] as const) {
    if (coreSet.has(optionalCore)) continue;
    if (optionalCore === 'dose_instruction') {
      const [val, quote] = extractVerbatimDoseBlock(lines);
      if (val) {
        extras[optionalCore] = makeField({
          field_name: optionalCore,
          value: val,
          status: FieldStatus.READ_OK,
          source_quotation: quote,
          source_image_id: imageId,
          source_page: page,
          validation_notes: ['Supplementary verbatim dose block preserved.'],
        });
      }
    } else {
      for (const line of lines) {
        if (PROMPT_INJECTION_LIKE_RE.test(line)) continue;
        if ((FIELD_KEYWORDS[optionalCore] ?? []).some((kw) => line.toLowerCase().includes(kw))) {
          const val = extractValueFromLine(optionalCore, line);
          if (val) {
            extras[optionalCore] = makeField({
              field_name: optionalCore,
              value: val,
              status: FieldStatus.READ_OK,
              source_quotation: line,
              source_image_id: imageId,
              source_page: page,
              validation_notes: ['Supplementary printed detail extracted from OCR text.'],
            });
            break;
          }
        }
      }
    }
  }

  return {...extras,...extractHeadingSections(rawText,category,imageId,page)};
}

export function filterDoseRowsByCrop(
  doseText: string | null | undefined,
  cropName: string | null | undefined
): string[] {
  if (!doseText || !cropName || !cropName.trim()) return [];
  const target = cropName.trim().toLowerCase();
  const pattern = new RegExp(`\\b${escapeRegExp(target)}\\b`, 'i');
  return doseText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && pattern.test(line));
}

export function isLikelyNonAgriculturalText(
  rawText: string,
  extractedFields: Record<string, ExtractedField>
): boolean {
  const cleaned = rawText.trim();
  if (!cleaned) return false;
  const detectedCore = Object.values(extractedFields).filter(
    (f) => f.status !== FieldStatus.NOT_DETECTED && Boolean(f.value)
  ).length;
  if (detectedCore >= 2) return false;
  const lower = cleaned.toLowerCase();
  const hasAgriCue = AGRI_HEURISTIC_TERMS.some((term) => lower.includes(term));
  return !hasAgriCue && detectedCore === 0;
}
