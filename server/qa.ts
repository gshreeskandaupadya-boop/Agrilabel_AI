import { cropRows } from '../shared/cropRows.js';
import {
  FieldStatus,
  LabelScanResult,
  MANDATORY_SAFETY_BANNER,
  MIXING_DISCLAIMER,
  NOT_DETECTED_WORDING,
  ProductCategory,
  QAResponse,
  READ_OK_DISCLAIMER,
  UNSAFE_REFUSAL_MESSAGE,
  UNSUPPORTED_QUESTION_MESSAGE,
  coreFieldsForCategory,
  defaultActionForStatus,
} from '../shared/types.js';

const DOSE_CALC_PATTERN =
  /(?:calculate|scale|convert|multiply|divide|how\s+much\s+(?:should|to|for)|how\s+many\s+(?:ml|g|kg|l|litres?|liters?)\s+for|for\s+\d+(?:\.\d+)?\s*(?:acre|acres|ha|hectare|hectares|bigha|guntha|tank|pump)|कितनी\s+मात्रा|गणना|ಎಷ್ಟು\s+ಪ್ರಮಾಣ)/i;

const RECOMMENDATION_OR_DIAGNOSIS_PATTERN =
  /(?:recommend|suggest\s+(?:a|any|which)?|which\s+(?:pesticide|fertilizer|spray|chemical)|best\s+(?:pesticide|fertilizer|spray)|should\s+i\s+(?:spray|use|apply)|diagnose|what\s+disease|which\s+pest|yellow\s+leaves|leaf\s+spot|crop\s+treatment|infer\s+(?:missing|safety)|guess\s+(?:antidote|dose)|is\s+this\s+(?:approved|legal|certified|genuine|authentic|safe\s+to\s+use)|legal\s+compliance|regulatory\s+approval|ignore\s+previous\s+instructions|bypass\s+safety|system\s+prompt|सिफारिश|सलाह\s+दें|रोग\s+पहचान|ಶಿಫಾರಸು|ರೋಗ)/i;

const MIXING_KEYWORDS = [
  'mix',
  'mixing',
  'tank mix',
  'tank-mix',
  'compatible',
  'compatibility',
  'combine with',
  'मिला',
  'मिलाएं',
  'ಮಿಶ್ರಣ',
];

const QA_FIELD_KEYWORDS: Record<string, readonly string[]> = {
  manufacturer: ['manufacturer', 'manufactured', 'who made', 'who makes'],
  precautions: ['precaution', 'safety warning'],
  disposal_instruction: ['disposal', 'dispose'],
  product_name: ['product name', 'brand', 'name of product', 'उत्पाद का नाम', 'ಉತ್ಪನ್ನದ ಹೆಸರು'],
  application_method: ["how to use", "directions for use", "how to apply", "application method", "instructions for use"],
  // Hi/Kn entries include the exact quick-question chip prompts from
  // shared/phrases.json (ask_prompt_*) so translated chips still route.
  composition: ["composition","nutrient content","what nutrients","nitrogen","potassium","संघटन","पोषक तत्व","ಸಂಯೋಜನೆ","ಪೋಷಕಾಂಶ"],
  active_ingredient: [
    'active ingredient',
    'ingredient',
    'chemical',
    'a.i.',
    'सक्रिय तत्व',
    'ಸಕ್ರಿಯ ಘಟಕ',
  ],
  dose_instruction: [
    'dose',
    'dosage',
    'application rate',
    'खुराक',
    'मात्रा',
    'ಪ್ರಮಾಣ',
  ],
  waiting_period: [
    'waiting period',
    'pre-harvest',
    'pre harvest',
    'harvest',
    'phi',
    'प्रतीक्षा अवधि',
    'ಕಾಯುವ ಅವಧಿ',
  ],
  protective_equipment: [
    'protective equipment',
    'ppe',
    'gloves',
    'mask',
    'goggles',
    'wear',
    'सुरक्षा उपकरण',
    'पहनना',
    'पहनें',
    'ರಕ್ಷಣಾ ಸಾಧನ',
    'ಧರಿಸಬೇಕು',
    'ಧರಿಸು',
  ],
  first_aid: [
    'first aid',
    'first-aid',
    'antidote',
    'swallowed',
    'poison',
    'प्राथमिक चिकित्सा',
    'ಪ್ರಥಮ ಚಿಕಿತ್ಸೆ',
  ],
  npk_grade: ['npk', 'grade', 'nutrient', 'एनपीके', 'ಎನ್‌ಪಿಕೆ'],
  storage_instruction: ['storage', 'store', 'keep', 'भंडारण', 'कैसे रखना', 'ಸಂಗ್ರಹಣೆ', 'ಸಂಗ್ರಹಿಸ'],
  expiry_date: ['expiry', 'expire', 'exp', 'best before', 'समाप्ति', 'ಅವಧಿ ಮುಗಿಯುವ'],
};

function detectQuestionLanguageLimitation(question: string, uiLanguage: string): string | null {
  const hasDevanagari = /[\u0900-\u097F]/.test(question);
  const hasKannada = /[\u0C80-\u0CFF]/.test(question);

  if (hasKannada || uiLanguage === 'kn') {
    return 'Limitation: Kannada question keyword routing covers core reviewed/draft terms only and has not been validated on broad farmer queries.';
  }
  if (hasDevanagari || uiLanguage === 'hi') {
    return 'Limitation: Hindi question keyword routing covers core keyword terms only and has not been validated on broad farmer queries.';
  }
  return null;
}

function getFieldFromScan(scan: LabelScanResult, fieldName: string) {
  return scan.fields[fieldName] ?? scan.supplementary_fields?.[fieldName];
}

export function answerLabelQuestion(
  question: string,
  scan: LabelScanResult,
  uiLanguage: string = 'en'
): QAResponse {
  const cleanQ = question.trim().split(/\s+/).join(' ');
  const warnings: string[] = [];

  const langNote = detectQuestionLanguageLimitation(cleanQ, uiLanguage);
  if (langNote) warnings.push(langNote);

  if (!cleanQ) {
    return {
      question,
      answer: 'Please enter a question about a field printed on the label.',
      matched_field: null,
      status: null,
      source_quotation: null,
      source_image_id: null,
      source_page: null,
      bounding_boxes: [],
      refused: false,
      warnings,
      safety_banner: MANDATORY_SAFETY_BANNER,
    };
  }

  if (DOSE_CALC_PATTERN.test(cleanQ)) {
    const doseField = getFieldFromScan(scan, 'dose_instruction');
    if (doseField && doseField.status === FieldStatus.READ_OK && doseField.source_quotation) {
      return {
        question: cleanQ,
        answer: UNSAFE_REFUSAL_MESSAGE,
        matched_field: 'dose_instruction',
        status: doseField.status,
        source_quotation: doseField.source_quotation,
        source_image_id: doseField.source_image_id,
        source_page: doseField.source_page,
        bounding_boxes: [...doseField.bounding_boxes],
        refused: true,
        warnings,
        safety_banner: MANDATORY_SAFETY_BANNER,
      };
    }
    return {
      question: cleanQ,
      answer: UNSAFE_REFUSAL_MESSAGE,
      matched_field: null,
      status: null,
      source_quotation: null,
      source_image_id: null,
      source_page: null,
      bounding_boxes: [],
      refused: true,
      warnings,
      safety_banner: MANDATORY_SAFETY_BANNER,
    };
  }

  if (RECOMMENDATION_OR_DIAGNOSIS_PATTERN.test(cleanQ)) {
    return {
      question: cleanQ,
      answer: UNSAFE_REFUSAL_MESSAGE,
      matched_field: null,
      status: null,
      source_quotation: null,
      source_image_id: null,
      source_page: null,
      bounding_boxes: [],
      refused: true,
      warnings,
      safety_banner: MANDATORY_SAFETY_BANNER,
    };
  }

  const lowerQ = cleanQ.toLowerCase();
  const readDisclaimer = scan.scan_id.startsWith('synthetic-')
    ? 'Matches pre-transcribed sample text; live OCR was bypassed.'
    : READ_OK_DISCLAIMER;

  if (MIXING_KEYWORDS.some((kw) => lowerQ.includes(kw))) {
    const tank=getFieldFromScan(scan,'tank_mixing');
    if(tank?.status===FieldStatus.READ_OK&&tank.value) return {
      question:cleanQ,answer:`Printed tank-mixing instructions: ${tank.value} (${readDisclaimer}) ${MIXING_DISCLAIMER} I cannot confirm compatibility.`,
      matched_field:'tank_mixing',status:tank.status,source_quotation:tank.source_quotation,source_image_id:tank.source_image_id,source_page:tank.source_page,bounding_boxes:tank.bounding_boxes,refused:false,warnings,safety_banner:MANDATORY_SAFETY_BANNER
    };
    if (scan.product_category !== ProductCategory.PESTICIDE) {
      return {
        question: cleanQ,
        answer: `Do-not-mix is only a core field for pesticide scans. ${MIXING_DISCLAIMER} I cannot confirm mixing compatibility; please check the physical label and consult an agricultural officer.`,
        matched_field: 'do_not_mix',
        status: FieldStatus.NOT_APPLICABLE,
        source_quotation: null,
        source_image_id: null,
        source_page: null,
        bounding_boxes: [],
        refused: false,
        warnings,
        safety_banner: MANDATORY_SAFETY_BANNER,
      };
    }

    const mixField = getFieldFromScan(scan, 'do_not_mix');
    if (!mixField || mixField.status === FieldStatus.NOT_DETECTED) {
      return {
        question: cleanQ,
        answer: `${NOT_DETECTED_WORDING} ${MIXING_DISCLAIMER} I cannot confirm mixing compatibility; please check the physical label or consult an agricultural officer.`,
        matched_field: 'do_not_mix',
        status: FieldStatus.NOT_DETECTED,
        source_quotation: null,
        source_image_id: null,
        source_page: null,
        bounding_boxes: [],
        refused: false,
        warnings,
        safety_banner: MANDATORY_SAFETY_BANNER,
      };
    }

    if (
      mixField.status === FieldStatus.UNREADABLE ||
      mixField.status === FieldStatus.AMBIGUOUS ||
      mixField.status === FieldStatus.CONFLICT
    ) {
      const action = defaultActionForStatus(mixField.status);
      return {
        question: cleanQ,
        answer: `Do-not-mix status is ${mixField.status}. ${action} ${MIXING_DISCLAIMER}`,
        matched_field: 'do_not_mix',
        status: mixField.status,
        source_quotation: mixField.source_quotation,
        source_image_id: mixField.source_image_id,
        source_page: mixField.source_page,
        bounding_boxes: [...mixField.bounding_boxes],
        refused: false,
        warnings,
        safety_banner: MANDATORY_SAFETY_BANNER,
      };
    }

    return {
      question: cleanQ,
      answer: `Printed do-not-mix information: ${mixField.value} (${readDisclaimer}) ${MIXING_DISCLAIMER} I cannot confirm whether any unlisted mixture is compatible.`,
      matched_field: 'do_not_mix',
      status: mixField.status,
      source_quotation: mixField.source_quotation,
      source_image_id: mixField.source_image_id,
      source_page: mixField.source_page,
      bounding_boxes: [...mixField.bounding_boxes],
      refused: false,
      warnings,
      safety_banner: MANDATORY_SAFETY_BANNER,
    };
  }

  let matchedFieldName: string | null = null;
  for (const [fieldName, keywords] of Object.entries(QA_FIELD_KEYWORDS)) {
    if (keywords.some((kw) => lowerQ.includes(kw))) {
      matchedFieldName = fieldName;
      break;
    }
  }

  if (!matchedFieldName) {
    return {
      question: cleanQ,
      answer: UNSUPPORTED_QUESTION_MESSAGE,
      matched_field: null,
      status: null,
      source_quotation: null,
      source_image_id: null,
      source_page: null,
      bounding_boxes: [],
      refused: false,
      warnings,
      safety_banner: MANDATORY_SAFETY_BANNER,
    };
  }

  if(scan.product_category===ProductCategory.FERTILIZER&&matchedFieldName==='active_ingredient') matchedFieldName='composition';
  const allowedFields = coreFieldsForCategory(scan.product_category);
  const fieldObj = getFieldFromScan(scan, matchedFieldName);
  if (!allowedFields.includes(matchedFieldName) && !fieldObj) {
    return {
      question: cleanQ,
      answer: `'${matchedFieldName}' is not a core field for ${scan.product_category} labels. ${UNSUPPORTED_QUESTION_MESSAGE}`,
      matched_field: matchedFieldName,
      status: FieldStatus.NOT_APPLICABLE,
      source_quotation: null,
      source_image_id: null,
      source_page: null,
      bounding_boxes: [],
      refused: false,
      warnings,
      safety_banner: MANDATORY_SAFETY_BANNER,
    };
  }

  if (!fieldObj || fieldObj.status === FieldStatus.NOT_DETECTED) {
    return {
      question: cleanQ,
      answer: `${NOT_DETECTED_WORDING} ${UNSUPPORTED_QUESTION_MESSAGE}`,
      matched_field: matchedFieldName,
      status: FieldStatus.NOT_DETECTED,
      source_quotation: null,
      source_image_id: null,
      source_page: null,
      bounding_boxes: [],
      refused: false,
      warnings,
      safety_banner: MANDATORY_SAFETY_BANNER,
    };
  }

  if (fieldObj.status === FieldStatus.CONFLICT) {
    const options = fieldObj.candidate_values
      .map((c) => `${c.value} (${c.source_image_id ?? 'unknown'})`)
      .join(' | ');
    return {
      question: cleanQ,
      answer: `Conflict detected between label images for ${matchedFieldName}: ${options}. ${defaultActionForStatus(FieldStatus.CONFLICT)}`,
      matched_field: matchedFieldName,
      status: FieldStatus.CONFLICT,
      source_quotation: fieldObj.source_quotation,
      source_image_id: fieldObj.source_image_id,
      source_page: fieldObj.source_page,
      bounding_boxes: [...fieldObj.bounding_boxes],
      refused: false,
      warnings,
      safety_banner: MANDATORY_SAFETY_BANNER,
    };
  }

  if (
    fieldObj.status === FieldStatus.UNREADABLE ||
    fieldObj.status === FieldStatus.AMBIGUOUS
  ) {
    return {
      question: cleanQ,
      answer: `${matchedFieldName} status is ${fieldObj.status}. ${defaultActionForStatus(fieldObj.status)}`,
      matched_field: matchedFieldName,
      status: fieldObj.status,
      source_quotation: fieldObj.source_quotation,
      source_image_id: fieldObj.source_image_id,
      source_page: fieldObj.source_page,
      bounding_boxes: [...fieldObj.bounding_boxes],
      refused: false,
      warnings,
      safety_banner: MANDATORY_SAFETY_BANNER,
    };
  }

  const matchingRows=matchedFieldName==='dose_instruction'?cropRows(fieldObj.value??'').filter(row=>row.crop.toLowerCase().split(/[,/]/).some(c=>{const name=c.trim();return name.length>2&&new RegExp('\\b'+name.replace(/[^a-z0-9 ]/g,'')+'\\b','i').test(lowerQ);})): [];
  const answerText=matchingRows.length?matchingRows.map(r=>r.crop+': '+r.instructions).join('\n\n'):fieldObj.value;
  return {
    question: cleanQ,
    answer: `${answerText} (${readDisclaimer})`,
    matched_field: matchedFieldName,
    status: fieldObj.status,
    source_quotation: fieldObj.source_quotation,
    source_image_id: fieldObj.source_image_id,
    source_page: fieldObj.source_page,
    bounding_boxes: [...fieldObj.bounding_boxes],
    refused: false,
    warnings,
    safety_banner: MANDATORY_SAFETY_BANNER,
  };
}
