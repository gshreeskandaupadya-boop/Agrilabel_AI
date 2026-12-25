export enum FieldStatus {
  READ_OK = 'READ_OK',
  UNREADABLE = 'UNREADABLE',
  AMBIGUOUS = 'AMBIGUOUS',
  NOT_DETECTED = 'NOT_DETECTED',
  CONFLICT = 'CONFLICT',
  NOT_APPLICABLE = 'NOT_APPLICABLE',
}

export enum ProductCategory {
  PESTICIDE = 'pesticide',
  FERTILIZER = 'fertilizer',
}

export type DisplayLanguage = 'en' | 'hi' | 'kn';

export type NavPage =
  | 'Home'
  | 'Scan Label'
  | 'Safety Report'
  | 'Ask AgriLabel'
  | 'Scan History'
  | 'Help & About';

export const MANDATORY_SAFETY_BANNER = 'Follow the label and consult an agri officer.';
export const READ_OK_DISCLAIMER = 'Matches scanned text. Not independently verified.';
export const NOT_DETECTED_WORDING = 'Not detected by scan. Check the printed label.';
export const MIXING_DISCLAIMER = 'Not being listed does not mean it is safe to mix.';
export const UNSAFE_REFUSAL_MESSAGE =
  'I can only explain information printed on this label. ' +
  'I cannot calculate a dose or recommend an application. ' +
  'Please follow the label and consult an agricultural officer.';
export const UNSUPPORTED_QUESTION_MESSAGE =
  'I could not match this question to reliable scanned label text. Check the original label or ask an agricultural officer.';
export const VERBATIM_DOSE_WARNING = 'Never calculate or scale a dose.';
export const EVIDENCE_UNAVAILABLE_MESSAGE = 'Evidence location unavailable.';

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
/** Total bytes accepted in one multipart scan request (compressed uploads). */
export const MAX_SCAN_REQUEST_BYTES = 32 * 1024 * 1024;
export const MAX_IMAGE_PIXELS = 25_000_000;
/**
 * Longest side kept for a photo after browser compression. 3600 px matches
 * the server OCR working size: measured on real label fixtures, 2500 px
 * loses small print (grades/composition NOT_DETECTED) while 3600 px keeps
 * it, and the canvas stays inside mobile limits (≤4096 px sides, ≤12 MP).
 */
export const MAX_IMAGE_LONG_SIDE = 3600;
export const MAX_PDF_PAGES = 5;

export const SCHEMA_VERSION = '1.0.0';
export const DICTIONARY_VERSION = '1.0.0';

export const QUALITY_THRESHOLDS = {
  low_contrast_std_max: 18.0,
  min_width_px: 400,
  min_height_px: 400,
  blur_laplacian_var_min: 80.0,
  darkness_mean_luma_min: 45.0,
  brightness_mean_luma_max: 225.0,
  glare_pixel_luma_min: 245,
  glare_area_ratio_max: 0.12,
} as const;

export const PESTICIDE_CORE_FIELDS = [
  'product_name',
  'active_ingredient',
  'dose_instruction',
  'waiting_period',
  'protective_equipment',
  'first_aid',
  'do_not_mix',
  'expiry_date',
] as const;

export const FERTILIZER_CORE_FIELDS = [
  'product_name',
  'npk_grade',
  'storage_instruction',
] as const;

export const STATUS_ACTIONS: Record<FieldStatus, string> = {
  [FieldStatus.READ_OK]: READ_OK_DISCLAIMER,
  [FieldStatus.UNREADABLE]: 'Retake the photograph in clear, even light.',
  [FieldStatus.AMBIGUOUS]: 'Check the physical label carefully.',
  [FieldStatus.NOT_DETECTED]: NOT_DETECTED_WORDING,
  [FieldStatus.CONFLICT]:
    'Compare the physical packaging and consult an agricultural officer if unresolved.',
  [FieldStatus.NOT_APPLICABLE]: 'No further action required for this product category.',
};

export function coreFieldsForCategory(category: ProductCategory): readonly string[] {
  return category === ProductCategory.PESTICIDE
    ? PESTICIDE_CORE_FIELDS
    : FERTILIZER_CORE_FIELDS;
}

export function defaultActionForStatus(status: FieldStatus): string {
  return STATUS_ACTIONS[status];
}

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
  image_id: string;
  page: number;
  word_ids: string[];
}

export interface OCRWord {
  word_id: string;
  text: string;
  confidence: number | null;
  x: number;
  y: number;
  width: number;
  height: number;
  block_num: number;
  par_num: number;
  line_num: number;
  image_id: string;
  page: number;
}

export interface QualityReport {
  width: number;
  height: number;
  blur_score: number;
  mean_brightness: number;
  is_blurry: boolean;
  is_too_dark: boolean;
  is_too_bright: boolean;
  is_low_resolution: boolean;
  is_low_contrast: boolean;
  possible_glare: boolean;
  possible_crop: boolean;
  contrast_std: number | null;
  glare_ratio: number | null;
  orientation_angle: number;
  warnings: string[];
  preliminary_note: string;
}

export interface SourceImageInfo {
  image_id: string;
  filename: string;
  side: string;
  page: number;
  width: number;
  height: number;
  quality_report: QualityReport | null;
}

export interface CandidateValue {
  value: string;
  source_quotation?: string | null;
  source_image_id?: string | null;
  source_page?: number | null;
  bounding_boxes: BoundingBox[];
  ocr_confidence?: number | null;
}

/**
 * Where a value sits on the scanned label, computed on the server from
 * OCR/text-layer word coordinates and nearby printed headings. Never
 * produced by the cloud model. `heading` is printed label text kept
 * verbatim; surrounding location words are translated for display.
 */
export interface FieldLocation {
  page: number;
  column?: 'left' | 'center' | 'right';
  vertical?: 'top' | 'middle' | 'bottom';
  heading?: string;
  relation?: 'under' | 'next_to';
}

export interface ExtractedField {
  field_name: string;
  value: string | null;
  status: FieldStatus;
  source_quotation: string | null;
  source_image_id: string | null;
  source_page: number | null;
  bounding_boxes: BoundingBox[];
  ocr_word_ids: string[];
  ocr_confidence: number | null;
  validation_notes: string[];
  candidate_values: CandidateValue[];
  recommended_action: string;
  /** Server-computed label location (page/column/heading). Absent on old saved scans. */
  location?: FieldLocation;
}

export interface LabelScanResult {
  ai_analysis?: {mode:"offline"|"hybrid"|"fallback"; model?:string;provider?:string;message:string};
  /** Verified label-value translations, saved with the scan (never re-requested). */
  translations?: Partial<Record<'hi' | 'kn', Record<string, string>>>;
  translation_status?: Partial<Record<'hi' | 'kn', 'ok' | 'partial' | 'unavailable'>>;
  schema_version: string;
  scan_id: string;
  product_category: ProductCategory;
  language: string;
  safety_banner: string;
  read_ok_disclaimer: string;
  source_images: SourceImageInfo[];
  fields: Record<string, ExtractedField>;
  supplementary_fields?: Record<string, ExtractedField>;
  raw_ocr_text: string;
  warnings: string[];
  conflicts_detected: number;
  created_at: string;
}

export interface OCRSourceResult {
  source_id: string;
  side: 'front' | 'back';
  filename: string;
  content_sha256: string;
  page: number;
  original_width: number;
  original_height: number;
  processed_width: number;
  processed_height: number;
  rotation_degrees: number;
  scale_x: number;
  scale_y: number;
  auto_rotation_degrees: number;
  orientation_confidence: number | null;
  skew_degrees: number;
  quality: QualityReport;
  quality_status: 'ACCEPTABLE' | 'WARNING' | 'REUPLOAD_REQUIRED';
  raw_text: string;
  words: OCRWord[];
  embedded_pdf_text?: string;
  embedded_pdf_words?: OCRWord[];
  warnings: string[];
  error: string | null;
}

export interface OCRScanResult {
  scan_id: string;
  product_category: ProductCategory;
  selected_languages: string[];
  engine_version: string | null;
  sources: OCRSourceResult[];
  duration_seconds: number;
  status: 'OCR_COMPLETE' | 'REUPLOAD_REQUIRED' | 'ERROR';
  agricultural_indicator: 'possible' | 'uncertain';
}

export interface OCRDiagnostic {
  executable_found: boolean;
  executable_path: string | null;
  version: string | null;
  installed_languages: string[];
  requested_languages: string[];
  missing_languages: string[];
  kannada_ocr_enabled: boolean;
  ocr_test_passed: boolean;
  ocr_test_detail: string;
}

export interface QAResponse {
  ai_mode?: "offline"|"hybrid"|"fallback";
  ai_provider?:string;
  evidence?: {field:string;quote:string;source_id:string|null;page:number|null}[];
  question: string;
  answer: string;
  matched_field: string | null;
  status: string | null;
  source_quotation: string | null;
  source_image_id: string | null;
  source_page: number | null;
  bounding_boxes: BoundingBox[];
  refused: boolean;
  warnings: string[];
  safety_banner: string;
}

export interface ScanHistoryEntry {
  scan_id: string;
  scan_date: string;
  product_name: string | null;
  product_category: string;
  scan_summary: string;
  language: string;
  conflicts_detected: number;
  has_full_report: boolean;
  top_status?: FieldStatus;
}

export interface ProfileSummary {
  profile_id: string;
  name: string;
  language: DisplayLanguage;
  failed_attempts: number;
  locked_until: number;
  locked_seconds: number;
  created_at: string;
  last_scan_at: string | null;
  /**
   * Owner-only contact details. Present only in responses to the signed-in
   * owner (never in tokens, never sent to other users or to cloud AI).
   * Older profiles may have neither field filled in yet.
   */
  email?: string | null;
  phone?: string | null;
  has_email?: boolean;
  has_phone?: boolean;
  has_security_questions?: boolean;
  /** True when email/phone/security questions are missing or a temporary PIN must be changed. */
  needs_completion?: boolean;
  must_change_pin?: boolean;
  temp_pin_expires_at?: number | null;
}

export interface ScanApiResponse {
  scan_result: LabelScanResult;
  ocr_result: OCRScanResult | null;
  thumbnails: Record<string, { dataUrl: string; width: number; height: number }>;
  is_non_agricultural_warning: boolean;
}
