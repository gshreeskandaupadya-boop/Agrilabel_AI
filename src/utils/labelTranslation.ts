import { DisplayLanguage, LabelScanResult } from '../../shared/types';

/** Fields whose values may be machine-translated (mirrors server/translate.ts). */
export const TRANSLATABLE_FIELD_NAMES = [
  'composition',
  'concentration',
  'crops_printed',
  'dose_instruction',
  'application_method',
  'waiting_period',
  'protective_equipment',
  'precautions',
  'first_aid',
  'do_not_mix',
  'tank_mixing',
  'toxicity_warning',
  'storage_instruction',
  'disposal_instruction',
  'product_type',
] as const;

export function translatedFieldValue(
  scan: LabelScanResult | null | undefined,
  fieldName: string,
  languageCode: DisplayLanguage
): string | null {
  if (!scan || languageCode === 'en') return null;
  const value = scan.translations?.[languageCode]?.[fieldName];
  return value && value.trim() ? value : null;
}

/** Translatable fields that have a value but no saved translation yet. */
export function missingTranslationFields(
  scan: LabelScanResult,
  languageCode: DisplayLanguage
): string[] {
  if (languageCode === 'en') return [];
  const have = scan.translations?.[languageCode] ?? {};
  return TRANSLATABLE_FIELD_NAMES.filter((f) => scan.fields[f]?.value && !(f in have));
}

interface TranslateResponse {
  language: 'hi' | 'kn';
  translations: Record<string, string>;
  unavailable_fields?: string[];
  status?: 'ok' | 'partial' | 'unavailable';
}

/**
 * Asks the server to translate this scan's missing label values and save
 * them with the scan. Returns a new scan object with translations merged.
 * Throws when the request fails so callers can show the retry state.
 */
export async function requestScanTranslations(
  scan: LabelScanResult,
  languageCode: 'hi' | 'kn'
): Promise<LabelScanResult> {
  const resp = await fetch('/api/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ language: languageCode, scan_id: scan.scan_id }),
  });
  const data = (await resp.json().catch(() => ({}))) as TranslateResponse & { error?: string };
  if (!resp.ok) throw new Error(data.error || 'Translation request failed.');
  const status = data.status ?? (data.unavailable_fields?.length ? 'partial' : 'ok');
  return {
    ...scan,
    translations: {
      ...scan.translations,
      [languageCode]: { ...(scan.translations?.[languageCode] ?? {}), ...(data.translations ?? {}) },
    },
    translation_status: { ...scan.translation_status, [languageCode]: status },
  };
}

/** Stateless translation of arbitrary label-derived texts (Ask answers/quotes). */
export async function requestTextsTranslation(
  texts: Record<string, string>,
  languageCode: 'hi' | 'kn'
): Promise<{ translations: Record<string, string>; unavailable: string[] }> {
  const resp = await fetch('/api/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ language: languageCode, texts }),
  });
  const data = (await resp.json().catch(() => ({}))) as TranslateResponse & { error?: string };
  if (!resp.ok) throw new Error(data.error || 'Translation request failed.');
  return { translations: data.translations ?? {}, unavailable: data.unavailable_fields ?? [] };
}
