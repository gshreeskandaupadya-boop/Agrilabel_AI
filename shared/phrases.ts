import rawPhrases from './phrases.json';

export interface LanguagePack {
  language_name: string;
  review_status: string;
  reviewer: string | null;
  phrases: Record<string, string>;
  reviewed?: boolean;
}

export interface PhraseBank {
  version: string;
  languages: Record<string, LanguagePack>;
}

export const PHRASE_BANK: PhraseBank = rawPhrases as PhraseBank;

export function getPhrase(key: string, language: string = 'en'): string {
  const pack = PHRASE_BANK.languages[language] ?? PHRASE_BANK.languages['en'];
  if (pack && key in pack.phrases) {
    return pack.phrases[key];
  }
  const enPack = PHRASE_BANK.languages['en'];
  if (enPack && key in enPack.phrases) {
    return enPack.phrases[key];
  }
  return key;
}

