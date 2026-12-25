/**
 * Predefined PIN-recovery security questions.
 *
 * The list deliberately avoids facts neighbours/colleagues would routinely
 * know (birthplace, school name, pet name, mother's maiden name, favourite
 * food/colour). Question text lives in the phrase bank (sq_q1..sq_q8) so it
 * can be shown in English, Hindi or Kannada; only the stable id is stored.
 */
export interface SecurityQuestionDef {
  id: string;
  phraseKey: string;
}

export const SECURITY_QUESTIONS: readonly SecurityQuestionDef[] = [
  { id: 'first_school_friend', phraseKey: 'sq_q1' },
  { id: 'first_solo_trip_city', phraseKey: 'sq_q2' },
  { id: 'childhood_nickname', phraseKey: 'sq_q3' },
  { id: 'first_book_read', phraseKey: 'sq_q4' },
  { id: 'first_bicycle', phraseKey: 'sq_q5' },
  { id: 'favourite_teacher_surname', phraseKey: 'sq_q6' },
  { id: 'childhood_play_area', phraseKey: 'sq_q7' },
  { id: 'first_prize_sweet', phraseKey: 'sq_q8' },
] as const;

export const SECURITY_QUESTION_IDS: readonly string[] = SECURITY_QUESTIONS.map((q) => q.id);

export function isSecurityQuestionId(value: unknown): value is string {
  return typeof value === 'string' && SECURITY_QUESTION_IDS.includes(value);
}

/**
 * Canonical form used for every security-answer hash and comparison:
 * Unicode-normalised, trimmed, inner whitespace collapsed, lower-cased.
 * Works for Latin, Devanagari and Kannada text alike.
 */
export function normalizeSecurityAnswer(value: unknown): string {
  return String(value ?? '')
    .normalize('NFC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/** A hint must never contain the answer (in either direction, for hints of 3+ chars). */
export function hintContainsAnswer(answer: unknown, hint: unknown): boolean {
  const a = normalizeSecurityAnswer(answer);
  const h = normalizeSecurityAnswer(hint);
  if (!a || !h) return false;
  if (h.includes(a)) return true;
  if (h.length >= 3 && a.includes(h)) return true;
  return false;
}

export interface SecurityQuestionInput {
  question_id?: unknown;
  answer?: unknown;
  hint?: unknown;
}

/**
 * Validates exactly 3 distinct listed questions with non-empty answers and
 * optional hints that do not contain the answer. Returns normalised
 * answers (to be hashed by the caller); plaintext answers are never stored.
 */
export function validateSecurityQuestionInputs(
  input: unknown
): { ok: true; questions: Array<{ question_id: string; answer: string; hint: string | null }> } | { ok: false; code: string; error: string } {
  if (!Array.isArray(input) || input.length !== 3) {
    return { ok: false, code: 'invalid_security_questions', error: 'Choose 3 security questions and answer each one.' };
  }
  const seen = new Set<string>();
  const questions: Array<{ question_id: string; answer: string; hint: string | null }> = [];
  for (const raw of input as SecurityQuestionInput[]) {
    const questionId = String(raw?.question_id ?? '');
    if (!isSecurityQuestionId(questionId)) {
      return { ok: false, code: 'invalid_security_questions', error: 'Choose questions from the list.' };
    }
    if (seen.has(questionId)) {
      return { ok: false, code: 'invalid_security_questions', error: 'Choose 3 different questions.' };
    }
    seen.add(questionId);
    const answer = normalizeSecurityAnswer(raw?.answer);
    if (!answer || answer.length < 2 || answer.length > 120) {
      return { ok: false, code: 'invalid_security_answer', error: 'Write a short answer for each security question.' };
    }
    const hintRaw = String(raw?.hint ?? '').trim().replace(/\s+/g, ' ');
    if (hintRaw.length > 120) {
      return { ok: false, code: 'invalid_security_hint', error: 'Keep each hint short.' };
    }
    if (hintRaw && hintContainsAnswer(answer, hintRaw)) {
      return { ok: false, code: 'hint_contains_answer', error: 'A hint must not contain the answer.' };
    }
    questions.push({ question_id: questionId, answer, hint: hintRaw || null });
  }
  return { ok: true, questions };
}
