import {
  CandidateValue,
  ExtractedField,
  FieldStatus,
  NOT_DETECTED_WORDING,
  QualityReport,
  READ_OK_DISCLAIMER,
  defaultActionForStatus,
} from '../shared/types.js';

export const LOW_OCR_CONFIDENCE_THRESHOLD = 45.0;
export const BLUR_CONFIDENCE_THRESHOLD = 60.0;

const NPK_FORMAT_RE = /\b\d{1,2}(?:\.\d+)?\s*[\-:]\s*\d{1,2}(?:\.\d+)?\s*[\-:]\s*\d{1,2}(?:\.\d+)?\b/;
const HAS_DIGIT_RE = /\d/;

export const CONFLICT_COMPARISON_FIELDS = new Set<string>([
  'product_name',
  'active_ingredient',
  'dose_instruction',
  'waiting_period',
  'expiry_date',
  'npk_grade',
  'protective_equipment',
  'first_aid',
  'do_not_mix',
  'storage_instruction',
  'product_type',
  'manufacturer',
  'composition',
  'concentration',
  'crops_printed',
  'application_method',
  'toxicity_warning',
  'precautions',
  'disposal_instruction',
]);

function normalizeWhitespace(text: string): string {
  return text.trim().split(/\s+/).join(' ');
}

function normalizeForComparison(value: string): string {
  return value.trim().toLowerCase().split(/\s+/).join(' ');
}

export function validateFieldStatus(
  fieldObj: ExtractedField,
  qualityReport?: QualityReport | null,
  pageMeanConfidence?: number | null
): ExtractedField {
  const notes = [...fieldObj.validation_notes];

  if (fieldObj.status === FieldStatus.NOT_APPLICABLE) {
    return {
      ...fieldObj,
      recommended_action: defaultActionForStatus(FieldStatus.NOT_APPLICABLE),
    };
  }

  if (fieldObj.status === FieldStatus.CONFLICT) {
    return {
      ...fieldObj,
      recommended_action: defaultActionForStatus(FieldStatus.CONFLICT),
    };
  }

  if (fieldObj.status === FieldStatus.AMBIGUOUS || fieldObj.candidate_values.length > 1) {
    return {
      ...fieldObj,
      status: FieldStatus.AMBIGUOUS,
      validation_notes: notes,
      recommended_action: defaultActionForStatus(FieldStatus.AMBIGUOUS),
    };
  }

  if (fieldObj.status === FieldStatus.UNREADABLE) return { ...fieldObj, value:null, recommended_action:defaultActionForStatus(FieldStatus.UNREADABLE) };

  if (fieldObj.status === FieldStatus.NOT_DETECTED || !fieldObj.value) {
    return {
      ...fieldObj,
      value: null,
      status: FieldStatus.NOT_DETECTED,
      recommended_action: NOT_DETECTED_WORDING,
    };
  }

  if (!fieldObj.source_quotation || !fieldObj.source_quotation.trim()) {
    notes.push('No source quotation; the value cannot be confirmed.');
    return {
      ...fieldObj,
      status: FieldStatus.AMBIGUOUS,
      validation_notes: notes,
      recommended_action: defaultActionForStatus(FieldStatus.AMBIGUOUS),
    };
  }

  const effectiveConf =
    fieldObj.ocr_confidence !== null && fieldObj.ocr_confidence !== undefined
      ? fieldObj.ocr_confidence
      : pageMeanConfidence ?? null;

  const safetyFields = new Set(['first_aid','protective_equipment','precautions','toxicity_warning','dose_instruction','do_not_mix','storage_instruction','disposal_instruction']);
  if (safetyFields.has(fieldObj.field_name)) {
    const value = fieldObj.value;
    const letters = Array.from(value).filter(c=>/\p{L}/u.test(c)).length;
    const symbols = Array.from(value).filter(c=>!/[\p{L}\p{N}\s.,:;!?%()/+–—'’°-]/u.test(c)).length;
    const nativePdf = fieldObj.validation_notes.includes('Source: embedded PDF text (not OCR).');
    if (letters < 8 || symbols > Math.max(2,value.length*0.035) || (!nativePdf && effectiveConf !== null && (fieldObj.ocr_confidence === null || fieldObj.ocr_confidence < 75))) {
      notes.push('Safety field is incomplete, noisy or lacks sufficiently confident aligned word evidence.');
      return {...fieldObj,value:null,status:FieldStatus.UNREADABLE,validation_notes:notes,recommended_action:defaultActionForStatus(FieldStatus.UNREADABLE)};
    }
  }

  if (effectiveConf !== null && effectiveConf < LOW_OCR_CONFIDENCE_THRESHOLD) {
    notes.push(
      `OCR confidence (${effectiveConf.toFixed(1)}%) is below ${LOW_OCR_CONFIDENCE_THRESHOLD}%.`
    );
    return {
      ...fieldObj,
      status: FieldStatus.UNREADABLE,
      validation_notes: notes,
      recommended_action: defaultActionForStatus(FieldStatus.UNREADABLE),
    };
  }

  if (
    qualityReport &&
    (qualityReport.is_blurry || qualityReport.is_too_dark) &&
    effectiveConf !== null &&
    effectiveConf < BLUR_CONFIDENCE_THRESHOLD
  ) {
    notes.push('Image quality warning combined with moderate OCR confidence; mark UNREADABLE.');
    return {
      ...fieldObj,
      status: FieldStatus.UNREADABLE,
      validation_notes: notes,
      recommended_action: defaultActionForStatus(FieldStatus.UNREADABLE),
    };
  }

  if (fieldObj.field_name === 'dose_instruction' && fieldObj.source_quotation) {
    if (
      !normalizeWhitespace(fieldObj.source_quotation).includes(
        normalizeWhitespace(fieldObj.value)
      )
    ) {
      notes.push('Dose value diverged from verbatim source quotation; check physical label.');
      return {
        ...fieldObj,
        status: FieldStatus.AMBIGUOUS,
        validation_notes: notes,
        recommended_action: defaultActionForStatus(FieldStatus.AMBIGUOUS),
      };
    }
  }

  if (fieldObj.field_name === 'npk_grade' && !NPK_FORMAT_RE.test(fieldObj.value)) {
    notes.push('NPK grade does not match standard N-P-K numeric triple.');
    return {
      ...fieldObj,
      status: FieldStatus.AMBIGUOUS,
      validation_notes: notes,
      recommended_action: defaultActionForStatus(FieldStatus.AMBIGUOUS),
    };
  }

  if (
    (fieldObj.field_name === 'waiting_period' || fieldObj.field_name === 'expiry_date') &&
    !HAS_DIGIT_RE.test(fieldObj.value)
  ) {
    notes.push(`${fieldObj.field_name} has no printed digit; verify on physical label.`);
    return {
      ...fieldObj,
      status: FieldStatus.AMBIGUOUS,
      validation_notes: notes,
      recommended_action: defaultActionForStatus(FieldStatus.AMBIGUOUS),
    };
  }

  return {
    ...fieldObj,
    status: FieldStatus.READ_OK,
    validation_notes: notes,
    recommended_action: READ_OK_DISCLAIMER,
  };
}

export function validateAndAssignStatuses(
  fields: Record<string, ExtractedField>,
  qualityReportsByImage?: Record<string, QualityReport>,
  meanConfByImage?: Record<string, number>
): Record<string, ExtractedField> {
  const qMap = qualityReportsByImage ?? {};
  const cMap = meanConfByImage ?? {};
  const validated: Record<string, ExtractedField> = {};

  for (const [name, fieldObj] of Object.entries(fields)) {
    const imgId = fieldObj.source_image_id ?? '';
    validated[name] = validateFieldStatus(fieldObj, qMap[imgId], cMap[imgId]);
  }
  return validated;
}

export function detectFrontBackConflicts(
  frontFields: Record<string, ExtractedField>,
  backFields: Record<string, ExtractedField>
): Record<string, ExtractedField> {
  const merged: Record<string, ExtractedField> = {};
  const allKeys = Array.from(
    new Set([...Object.keys(frontFields), ...Object.keys(backFields)])
  );

  for (const fieldName of allKeys) {
    const front = frontFields[fieldName];
    const back = backFields[fieldName];

    if (!front && back) {
      merged[fieldName] = back;
      continue;
    }
    if (!back && front) {
      merged[fieldName] = front;
      continue;
    }
    if (!front || !back) continue;

    // Once a conflict has been found, an additional page cannot silently
    // resolve it. Preserve all conflicting candidates and their evidence.
    if (front.status === FieldStatus.CONFLICT || back.status === FieldStatus.CONFLICT) {
      const conflict = front.status === FieldStatus.CONFLICT ? front : back;
      const other = conflict === front ? back : front;
      const candidates = [...conflict.candidate_values, ...other.candidate_values];
      if (other.value) candidates.push({
        value: other.value, source_quotation: other.source_quotation,
        source_image_id: other.source_image_id, source_page: other.source_page,
        bounding_boxes: [...other.bounding_boxes], ocr_confidence: other.ocr_confidence,
      });
      merged[fieldName] = {
        ...conflict, candidate_values: candidates,
        source_quotation: [conflict.source_quotation, other.source_quotation].filter(Boolean).join(' | ') || null,
        bounding_boxes: [...conflict.bounding_boxes, ...other.bounding_boxes],
        ocr_word_ids: Array.from(new Set([...conflict.ocr_word_ids, ...other.ocr_word_ids])),
      };
      continue;
    }

    if (front.status === FieldStatus.AMBIGUOUS || back.status === FieldStatus.AMBIGUOUS) {
      const candidates: CandidateValue[] = [
        ...front.candidate_values,
        ...back.candidate_values,
      ];
      for (const cf of [front, back]) {
        if (cf.value) {
          candidates.push({
            value: cf.value,
            source_quotation: cf.source_quotation,
            source_image_id: cf.source_image_id,
            source_page: cf.source_page,
            bounding_boxes: [...cf.bounding_boxes],
            ocr_confidence: cf.ocr_confidence,
          });
        }
      }
      const deduped: CandidateValue[] = [];
      const seen = new Set<string>();
      for (const candidate of candidates) {
        const sig = `${candidate.value}::${candidate.source_image_id ?? ''}::${candidate.source_page ?? ''}`;
        if (candidate.value && !seen.has(sig)) {
          seen.add(sig);
          deduped.push(candidate);
        }
      }
      merged[fieldName] = {
        field_name: fieldName,
        value: null,
        status: FieldStatus.AMBIGUOUS,
        source_quotation:
          [front.source_quotation, back.source_quotation].filter(Boolean).join(' | ') || null,
        source_image_id:
          Array.from(
            new Set([front.source_image_id, back.source_image_id].filter(Boolean))
          ).join(', ') || null,
        source_page: null,
        bounding_boxes: [...front.bounding_boxes, ...back.bounding_boxes],
        ocr_word_ids: Array.from(new Set([...front.ocr_word_ids, ...back.ocr_word_ids])),
        ocr_confidence: null,
        candidate_values: deduped,
        validation_notes: Array.from(
          new Set([
            ...front.validation_notes,
            ...back.validation_notes,
            'At least one side contains an ambiguous extraction; no value was selected.',
          ])
        ),
        recommended_action: defaultActionForStatus(FieldStatus.AMBIGUOUS),
      };
      continue;
    }

    const frontHasVal = Boolean(front.value) && front.status !== FieldStatus.NOT_DETECTED;
    const backHasVal = Boolean(back.value) && back.status !== FieldStatus.NOT_DETECTED;

    if (!frontHasVal && !backHasVal) {
      merged[fieldName] = front;
      continue;
    }
    if (frontHasVal && !backHasVal) {
      merged[fieldName] = front;
      continue;
    }
    if (backHasVal && !frontHasVal) {
      merged[fieldName] = back;
      continue;
    }

    if (
      front.value &&
      back.value &&
      CONFLICT_COMPARISON_FIELDS.has(fieldName) &&
      normalizeForComparison(front.value) !== normalizeForComparison(back.value)
    ) {
      const candidates: CandidateValue[] = [
        {
          value: front.value,
          source_quotation: front.source_quotation,
          source_image_id: front.source_image_id,
          source_page: front.source_page,
          bounding_boxes: [...front.bounding_boxes],
          ocr_confidence: front.ocr_confidence,
        },
        {
          value: back.value,
          source_quotation: back.source_quotation,
          source_image_id: back.source_image_id,
          source_page: back.source_page,
          bounding_boxes: [...back.bounding_boxes],
          ocr_confidence: back.ocr_confidence,
        },
      ];
      merged[fieldName] = {
        field_name: fieldName,
        value: null,
        status: FieldStatus.CONFLICT,
        source_quotation: `Front: ${front.source_quotation || front.value} | Back: ${back.source_quotation || back.value}`,
        source_image_id: `${front.source_image_id ?? 'front'}, ${back.source_image_id ?? 'back'}`,
        source_page: front.source_page,
        bounding_boxes: [...front.bounding_boxes, ...back.bounding_boxes],
        ocr_word_ids: [...front.ocr_word_ids, ...back.ocr_word_ids],
        ocr_confidence: null,
        candidate_values: candidates,
        validation_notes: [
          'Front and back label images produced conflicting values; no winner selected automatically.',
        ],
        recommended_action: defaultActionForStatus(FieldStatus.CONFLICT),
      };
    } else {
      merged[fieldName] = front;
    }
  }

  return merged;
}
