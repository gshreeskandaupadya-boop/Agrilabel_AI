import assert from 'node:assert/strict';
import test from 'node:test';
import {
  SECURITY_QUESTIONS,
  hintContainsAnswer,
  normalizeSecurityAnswer,
  validateSecurityQuestionInputs,
} from '../shared/securityQuestions.js';
import { PHRASE_BANK } from '../shared/phrases.js';

test('security question list has 8 distinct questions with phrase keys in every language', () => {
  assert.equal(SECURITY_QUESTIONS.length, 8);
  assert.equal(new Set(SECURITY_QUESTIONS.map((q) => q.id)).size, 8);
  for (const q of SECURITY_QUESTIONS) {
    for (const lang of ['en', 'hi', 'kn'] as const) {
      const text = PHRASE_BANK.languages[lang].phrases[q.phraseKey];
      assert.ok(text && text.trim().length > 0, `${lang} missing ${q.phraseKey}`);
    }
  }
});

test('answer normalisation ignores case and extra spaces, including Kannada/Hindi text', () => {
  assert.equal(normalizeSecurityAnswer('  BLUE   Bicycle '), 'blue bicycle');
  assert.equal(normalizeSecurityAnswer('ನನ್ನ  ಮನೆ'), 'ನನ್ನ ಮನೆ');
  assert.equal(normalizeSecurityAnswer('  मेरा   घर '), 'मेरा घर');
  assert.equal(normalizeSecurityAnswer('ASHa'), 'asha');
});

test('validation accepts 3 distinct listed questions with answers and safe hints', () => {
  const res = validateSecurityQuestionInputs([
    { question_id: 'first_school_friend', answer: '  Asha ', hint: 'Starts with A' },
    { question_id: 'childhood_nickname', answer: 'Chinnu', hint: '' },
    { question_id: 'first_bicycle', answer: 'blue', hint: 'Sky colour' },
  ]);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.questions[0].answer, 'asha');
    assert.equal(res.questions[1].hint, null);
  }
});

test('validation rejects duplicates, unknown questions, missing answers and hints containing the answer', () => {
  const dup = validateSecurityQuestionInputs([
    { question_id: 'first_bicycle', answer: 'blue', hint: '' },
    { question_id: 'first_bicycle', answer: 'red', hint: '' },
    { question_id: 'sq_q3', answer: 'x', hint: '' },
  ]);
  assert.equal(dup.ok, false);

  const unknown = validateSecurityQuestionInputs([
    { question_id: 'mother_maiden_name', answer: 'something', hint: '' },
    { question_id: 'first_bicycle', answer: 'blue', hint: '' },
    { question_id: 'childhood_nickname', answer: 'chinnu', hint: '' },
  ]);
  assert.equal(unknown.ok, false);

  const hintLeak = validateSecurityQuestionInputs([
    { question_id: 'first_school_friend', answer: 'Asha', hint: 'Her name is Asha' },
    { question_id: 'first_bicycle', answer: 'blue', hint: '' },
    { question_id: 'childhood_nickname', answer: 'chinnu', hint: '' },
  ]);
  assert.equal(hintLeak.ok, false);
  if (!hintLeak.ok) assert.equal(hintLeak.code, 'hint_contains_answer');

  assert.equal(hintContainsAnswer('Blue', 'sky BLUE colour'), true);
  assert.equal(hintContainsAnswer('blue', 'sky colour'), false);
});

test('removed UI phrases are gone from every language pack', () => {
  const removed = [
    'profile_contact_why_note',
    'report_raw_text',
    'report_no_raw_text',
    'report_active_report',
    'report_read_from_label_means',
    'profile_contact_prompt_title',
    'profile_contact_prompt_body',
    'common_later',
    'source_reopened_history',
    'pdf_more_items_template',
  ];
  for (const lang of ['en', 'hi', 'kn'] as const) {
    for (const key of removed) {
      assert.equal(PHRASE_BANK.languages[lang].phrases[key], undefined, `${lang} still has ${key}`);
    }
    // New security/location phrases exist everywhere.
    for (const key of ['net_weight', 'pack_size', 'recover_heading', 'complete_heading', 'sq_heading', 'admin_temp_pin_heading']) {
      assert.ok(PHRASE_BANK.languages[lang].phrases[key]?.trim(), `${lang} missing ${key}`);
    }
  }
});
