import {
  FieldStatus,
  LabelScanResult,
  MANDATORY_SAFETY_BANNER,
  MIXING_DISCLAIMER,
  coreFieldsForCategory,
} from '../../shared/types';
import { FieldCardData } from './exportReports';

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

function formatFieldForSpeech(fieldName: string, scan: LabelScanResult): string {
  const label = fieldName.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
  const field = scan.fields[fieldName];
  if (!field || field.status === FieldStatus.NOT_DETECTED) {
    return `${label}: Not detected by scan. Check the printed label.`;
  }
  if (field.status === FieldStatus.CONFLICT) {
    return `${label}: Conflict detected between label images. Do not treat either value as confirmed. Check the physical label and consult an agricultural officer.`;
  }
  if (field.status === FieldStatus.UNREADABLE || field.status === FieldStatus.AMBIGUOUS) {
    return `${label}: Status is ${field.status}. Check the physical label carefully.`;
  }
  if (field.status === FieldStatus.NOT_APPLICABLE) {
    return `${label}: Not applicable.`;
  }
  const extra = fieldName === 'do_not_mix' ? ` ${MIXING_DISCLAIMER}` : '';
  const note = scan.scan_id.startsWith('synthetic-')
    ? 'Matches pre-transcribed sample text. Live OCR was bypassed.'
    : 'Matches scanned text, not independently verified.';
  return `${label}: ${field.value}. ${note}${extra}`;
}

export function buildSafetyWarningsSpeechText(scan: LabelScanResult): string {
  const parts = [`Safety notice: ${MANDATORY_SAFETY_BANNER}`];
  if (scan.scan_id.startsWith('synthetic-')) {
    parts.push('Synthetic demonstration, not a real agricultural product. Live OCR was bypassed.');
  }
  const safetyFields =
    scan.product_category === 'pesticide'
      ? ['protective_equipment', 'first_aid', 'do_not_mix', 'waiting_period']
      : ['protective_equipment','first_aid','toxicity_warning','precautions','do_not_mix','storage_instruction','disposal_instruction'];
  for (const fname of safetyFields) {
    parts.push(formatFieldForSpeech(fname, scan));
  }
  if (scan.conflicts_detected > 0) {
    parts.push(
      `Warning: ${scan.conflicts_detected} conflicting field detected. Compare the physical packaging and consult an agricultural officer.`
    );
  }
  return parts.join(' ');
}

export function buildFullReportSpeechText(scan: LabelScanResult): string {
  const parts = [`AgriLabel AI report. ${MANDATORY_SAFETY_BANNER}`];
  if (scan.scan_id.startsWith('synthetic-')) {
    parts.push('Synthetic demonstration, not a real agricultural product. Live OCR was bypassed.');
  }
  for (const fname of Array.from(new Set([...coreFieldsForCategory(scan.product_category),...Object.keys(scan.fields)]))) {
    parts.push(formatFieldForSpeech(fname, scan));
  }
  return parts.join(' ');
}

export function buildSectionSpeechText(
  sectionTitle: string,
  cards: FieldCardData[]
): string {
  const parts = [`${sectionTitle}.`];
  for (const card of cards) {
    const title = card.field_name.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
    if (card.status === FieldStatus.CONFLICT) {
      parts.push(
        `${title}: Conflict detected. Compare the physical label and consult an agricultural officer.`
      );
    } else if (card.status === FieldStatus.READ_OK && card.value) {
      parts.push(
        `${title}: ${card.value}. ${card.disclaimer || 'Matches scanned text, not independently verified.'}`
      );
    } else {
      parts.push(`${title}: ${card.action || card.status}`);
    }
  }
  return parts.join(' ');
}

export function speakOfflineText(
  text: string,
  language: 'en' | 'hi' | 'kn',
  rateMultiplier: number,
  onStatus?: (msg: string) => void
): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    onStatus?.('Speech synthesis is unavailable in this browser.');
    return false;
  }

  const voices = window.speechSynthesis.getVoices();
  const matchedVoice = voices.find((v) =>
    (v.lang || '').toLowerCase().startsWith(language)
  );

  if (!matchedVoice) {
    onStatus?.(
      `No offline '${language.toUpperCase()}' voice is installed on this device. AgriLabel AI never substitutes English audio when Hindi or Kannada is requested.`
    );
    return false;
  }

  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.voice = matchedVoice;
  utter.lang = matchedVoice.lang;
  utter.rate = rateMultiplier;
  utter.onend = () => onStatus?.(`Finished reading (${matchedVoice.name}).`);
  utter.onerror = () => onStatus?.('Offline speech playback encountered an error.');
  window.speechSynthesis.speak(utter);
  onStatus?.(`Playing offline audio using ${matchedVoice.name} (${matchedVoice.lang}).`);
  return true;
}

export function stopOfflineSpeech(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}
