import assert from 'node:assert/strict';
import test from 'node:test';
import {
  TRANSLATABLE_FIELDS,
  extractVerifiableTokens,
  translateLabelTexts,
  verifyTranslation,
} from '../server/translate.js';
import type { AIRequester } from '../server/aiClient.js';

test('translatable field list excludes names, identifiers, grades, manufacturers and measurements', () => {
  for (const excluded of ['product_name', 'product_identifier', 'npk_grade', 'active_ingredient', 'manufacturer', 'guarantor', 'expiry_date', 'net_weight', 'pack_size']) {
    assert.equal((TRANSLATABLE_FIELDS as readonly string[]).includes(excluded), false, `${excluded} must never be translated`);
  }
  assert.ok((TRANSLATABLE_FIELDS as readonly string[]).includes('dose_instruction'));
  assert.ok((TRANSLATABLE_FIELDS as readonly string[]).includes('first_aid'));
});

test('token extraction captures numbers, units and contacts', () => {
  const tokens = extractVerifiableTokens('Mix 2.5 ml in 10 litres (500 g) — see https://example.com/label');
  assert.deepEqual(tokens.numbers, ['10', '2.5', '500']);
  assert.deepEqual(tokens.units, ['g', 'ml']); // symbol units only; 'litres' is a translatable word
  assert.deepEqual(tokens.contacts, ['https://example.com/label']);
});

test('verification accepts identical numbers/units and rejects any change', () => {
  const source = 'Apply 45 g/l at 5 l/ha. Wait 14 days.';
  assert.equal(verifyTranslation(source, '45 g/l ಹಾಕಿ 5 l/ha. 14 ದಿನ ಕಾಯಿರಿ.'), true);
  assert.equal(verifyTranslation(source, 'Apply 46 g/l at 5 l/ha. Wait 14 days.'), false); // number changed
  assert.equal(verifyTranslation(source, 'Apply 45 kg/l at 5 l/ha. Wait 14 days.'), false); // unit added
  assert.equal(verifyTranslation(source, 'Apply 45 g/l at 5 l/ha.'), false); // number dropped
  assert.equal(verifyTranslation(source, ''), false);
  assert.equal(verifyTranslation('Help: a@b.example or https://x.example', 'ಸಹಾಯ: a@b.example'), false); // contact dropped
});

test('translateLabelTexts verifies every item and reports failures', async () => {
  const fakeRequester: AIRequester = async (_instructions, input) => {
    const parsed = JSON.parse(String(input)) as { items: Array<{ key: string; text: string }> };
    return {
      items: parsed.items.map((item) =>
        item.key === 'bad'
          ? { key: item.key, text: item.text.replace('5', '9') } // tampered number
          : { key: item.key, text: `TRANSLATED(${item.text})` }
      ),
    };
  };
  const prevKey = process.env.GEMINI_API_KEY;
  const prevProvider = process.env.AI_PROVIDER;
  process.env.GEMINI_API_KEY = 'test-key';
  delete process.env.AI_PROVIDER;
  try {
    const result = await translateLabelTexts(
      {
        good: 'Apply 5 ml per litre.',
        bad: 'Apply 5 ml per litre.',
        empty: '   ',
      },
      'kn',
      fakeRequester
    );
    assert.deepEqual(Object.keys(result.translations), ['good']);
    assert.deepEqual(result.failed, ['bad']);
  } finally {
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
    if (prevProvider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = prevProvider;
  }
});

test('translateLabelTexts fails soft when Gemini errors or is not configured', async () => {
  const throwing: AIRequester = async () => {
    throw new Error('quota');
  };
  const prevKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'test-key';
  try {
    const errored = await translateLabelTexts({ a: 'Dose 5 ml.' }, 'hi', throwing);
    assert.deepEqual(errored.failed, ['a']);
    assert.deepEqual(errored.translations, {});
  } finally {
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
  const prevProvider = process.env.AI_PROVIDER;
  process.env.AI_PROVIDER = 'none';
  try {
    const disabled = await translateLabelTexts({ a: 'Dose 5 ml.' }, 'hi', throwing);
    assert.deepEqual(disabled.failed, ['a']);
  } finally {
    if (prevProvider === undefined) delete process.env.AI_PROVIDER;
    else process.env.AI_PROVIDER = prevProvider;
  }
});
