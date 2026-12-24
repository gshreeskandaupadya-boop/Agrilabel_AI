import {
  ExtractedField,
  FieldStatus,
  LabelScanResult,
  defaultActionForStatus,
} from '../../shared/types';
import { getPhrase } from '../../shared/phrases';

/**
 * Field-card presentation data for the report screen (titles, icons,
 * status labels, actions). Kept separate from exportReports.ts so the
 * jsPDF bundle stays lazy-loadable.
 */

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
