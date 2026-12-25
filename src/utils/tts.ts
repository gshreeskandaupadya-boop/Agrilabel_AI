import { getPhrase } from '../../shared/phrases';
import {
  FieldStatus,
  LabelScanResult,
  ProductCategory,
} from '../../shared/types';

export interface TtsDiagnostics {
  engine_available: boolean;
  engine_name: string;
  voices_by_language: Record<'en' | 'hi' | 'kn', string[]>;
  available_languages: Array<'en' | 'hi' | 'kn'>;
  detail: string;
  setup_guidance: string;
}

export function getTtsDiagnostics(): TtsDiagnostics {
  const setupGuidance =
    'Browser offline speech uses locally installed OS/browser voices. Install English, Hindi, or Kannada speech packs in your operating system settings if a language voice is missing.';

  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return {
      engine_available: false,
      engine_name: 'Unavailable',
      voices_by_language: { en: [], hi: [], kn: [] },
      available_languages: [],
      detail: 'Web Speech synthesis is unavailable in this browser.',
      setup_guidance: setupGuidance,
    };
  }

  const voices = window.speechSynthesis.getVoices();
  const grouped: Record<'en' | 'hi' | 'kn', string[]> = {
    en: [],
    hi: [],
    kn: [],
  };

  for (const v of voices) {
    const langLow = (v.lang || '').toLowerCase();
    if (langLow.startsWith('en')) grouped.en.push(`${v.name} (${v.lang})`);
    else if (langLow.startsWith('hi')) grouped.hi.push(`${v.name} (${v.lang})`);
    else if (langLow.startsWith('kn')) grouped.kn.push(`${v.name} (${v.lang})`);
  }

  const available = (['en', 'hi', 'kn'] as const).filter((l) => grouped[l].length > 0);

  if (available.length === 0) {
    return {
      engine_available: false,
      engine_name: 'Web Speech API (no local voices loaded yet)',
      voices_by_language: grouped,
      available_languages: [],
      detail: 'No offline TTS voice was detected on this browser/device.',
      setup_guidance: setupGuidance,
    };
  }

  return {
    engine_available: true,
    engine_name: 'Browser SpeechSynthesis (Local Voices)',
    voices_by_language: grouped,
    available_languages: available,
    detail: `Installed voices: ${available.map((l) => `${l.toUpperCase()} (${grouped[l].length})`).join(', ')}`,
    setup_guidance: setupGuidance,
  };
}

export type SpeechLang = 'en' | 'hi' | 'kn';

export interface SpeechSegment {
  text: string;
  lang: SpeechLang;
}

/** Language of a printed value, by script. Latin printed text stays English. */
export function detectScriptLang(text: string): SpeechLang {
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (/[\u0C80-\u0CFF]/.test(text)) return 'kn';
  return 'en';
}

const SAFETY_SPEECH_FIELDS_PESTICIDE = ['protective_equipment', 'first_aid', 'do_not_mix', 'waiting_period'];
const SAFETY_SPEECH_FIELDS_FERTILIZER = [
  'protective_equipment',
  'first_aid',
  'toxicity_warning',
  'precautions',
  'do_not_mix',
  'storage_instruction',
  'disposal_instruction',
];

/**
 * Builds the read-aloud queue in speaking order: translated UI phrases in
 * the selected language, printed label values verbatim (voiced by script).
 * The English safety line always comes first, with the translated line
 * immediately after it when Hindi/Kannada is selected.
 */
export function buildLocalizedSpeechSegments(
  scan: LabelScanResult,
  languageCode: SpeechLang
): SpeechSegment[] {
  const p = (k: string) => getPhrase(k, languageCode);
  const segments: SpeechSegment[] = [];
  const push = (text: string, lang: SpeechLang) => {
    const clean = (text ?? '').trim();
    if (clean) segments.push({ text: clean, lang });
  };

  push(getPhrase('mandatory_safety_warning', 'en'), 'en');
  if (languageCode !== 'en') push(p('mandatory_safety_warning'), languageCode);

  if (scan.scan_id.startsWith('synthetic-')) {
    push(`${p('report_synthetic_title')} ${p('report_synthetic_body')}`, languageCode);
  }

  const titleValue = scan.fields.product_name?.value || scan.fields.product_identifier?.value;
  if (titleValue) {
    push(titleValue, detectScriptLang(titleValue));
  } else {
    const cat = scan.product_category === ProductCategory.FERTILIZER ? p('common_fertilizer') : p('common_pesticide');
    push(`${cat} ${p('common_label')}`, languageCode);
  }

  const safetyFields =
    scan.product_category === ProductCategory.PESTICIDE
      ? SAFETY_SPEECH_FIELDS_PESTICIDE
      : SAFETY_SPEECH_FIELDS_FERTILIZER;

  for (const fname of safetyFields) {
    const field = scan.fields[fname];
    const labelText = getPhrase(fname, languageCode);
    push(labelText === fname ? fname.replace(/_/g, ' ') : labelText, languageCode);
    const status = field?.status ?? FieldStatus.NOT_DETECTED;
    push(p(`status_${status}`), languageCode);
    if (status === FieldStatus.CONFLICT) {
      push(p('report_conflict_modal_body'), languageCode);
      continue;
    }
    if (status === FieldStatus.READ_OK && field?.value) {
      const translated =
        languageCode !== 'en' ? scan.translations?.[languageCode]?.[fname] : undefined;
      if (translated) {
        // Read the verified translation first, then the exact printed text.
        push(translated, languageCode);
        push(p('machine_translation_note'), languageCode);
        push(field.value, detectScriptLang(field.value));
      } else {
        push(field.value, detectScriptLang(field.value));
      }
      push(p('status_READ_OK'), languageCode);
    }
    if (fname === 'do_not_mix' || fname === 'tank_mixing') {
      push(p('mixing_disclaimer'), languageCode);
    }
  }

  if (scan.conflicts_detected > 0) {
    push(p('report_conflict_between_note'), languageCode);
  }

  return segments;
}

/**
 * Speaks queued segments in order, each with a voice for its own language.
 * A segment whose language has no installed voice is never voiced in a
 * different language; it is reported via onStatus("missing:<langs>") so
 * the caller can explain and show install guidance.
 * onStatus codes: "missing:hi,kn" | "finished" | "error" | "unavailable".
 */
export function speakSegments(
  segments: SpeechSegment[],
  rateMultiplier: number,
  onStatus?: (msg: string) => void
): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    onStatus?.('unavailable');
    return false;
  }

  const voices = window.speechSynthesis.getVoices();
  const voiceFor = (lang: SpeechLang) =>
    voices.find((v) => (v.lang || '').toLowerCase().startsWith(lang));

  const missing = new Set<SpeechLang>();
  const utterances: SpeechSynthesisUtterance[] = [];
  for (const seg of segments) {
    const voice = voiceFor(seg.lang);
    if (!voice) {
      missing.add(seg.lang);
      continue;
    }
    const utter = new SpeechSynthesisUtterance(seg.text);
    utter.voice = voice;
    utter.lang = voice.lang;
    utter.rate = rateMultiplier;
    utterances.push(utter);
  }

  if (missing.size > 0) {
    onStatus?.(`missing:${[...missing].join(',')}`);
  }
  if (!utterances.length) return false;

  window.speechSynthesis.cancel();
  const last = utterances[utterances.length - 1];
  last.onend = () => onStatus?.('finished');
  last.onerror = () => onStatus?.('error');
  for (const u of utterances) window.speechSynthesis.speak(u);
  return true;
}

export function stopOfflineSpeech(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}
