import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  FieldStatus,
  LabelScanResult,
  MANDATORY_SAFETY_BANNER,
  ProductCategory,
  VERBATIM_DOSE_WARNING,
} from '../shared/types.js';
import { PHRASE_BANK } from '../shared/phrases.js';
import {
  createProfile,
  deleteProfile,
  getProfileTokenVersion,
  listProfiles,
  LOCKOUT_SECONDS,
  MAX_PIN_ATTEMPTS,
  profileNeedsCompletionById,
  recoverProfilePin,
  updateProfileContact,
  updateProfileLanguage,
  updateProfilePin,
  verifyProfilePin,
} from '../server/profileStore.js';
import {
  clearHistoryCacheForProfile,
  computeTopStatus,
  deleteAllHistory,
  insertScanSummary,
  loadHistoryRecord,
  searchScanHistory,
} from '../server/historyStore.js';
import {
  buildPdfFilename,
  friendlyStatus,
  statusChipClass,
} from '../src/utils/resultPresentation.js';
import { exportPdfBlob } from '../src/utils/exportReports.js';
import { renderLocalizedReportPdf } from '../src/utils/reportPdfCanvas.js';
import { buildLocalizedSpeechSegments, detectScriptLang } from '../src/utils/tts.js';
import {
  computeRenderScale,
  plannedRenderSize,
  MAX_RENDER_PIXELS,
  PDF_RENDER_SCALE,
} from '../src/utils/pdfRenderPlan.js';

const TEST_SECURITY_QUESTIONS = [
  { question_id: 'first_school_friend', answer: 'Asha', hint: 'Starts with A' },
  { question_id: 'childhood_nickname', answer: 'Chinnu', hint: '' },
  { question_id: 'first_bicycle', answer: 'blue', hint: 'Sky colour' },
];

function validProfileInput(name: string, pin: string, language?: string) {
  return {
    name,
    pin,
    language,
    email: `${name.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'user'}@example.com`,
    phone: '9876543210',
    security_questions: TEST_SECURITY_QUESTIONS,
  };
}

const MONGO_SKIP = process.env.MONGODB_URI ? false : 'MONGODB_URI not set (profile store tests need MongoDB)';

function withTempDataDir(fn: (dir: string) => void | Promise<void>) {
  return async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agrilabel-ui-test-'));
    const prev = process.env.AGRILABEL_DATA_DIR;
    process.env.AGRILABEL_DATA_DIR = dir;
    try {
      await fn(dir);
    } finally {
      if (prev === undefined) delete process.env.AGRILABEL_DATA_DIR;
      else process.env.AGRILABEL_DATA_DIR = prev;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
}

function makeSampleScan(overrides?: Partial<LabelScanResult>): LabelScanResult {
  return {
    schema_version: '1.0.0',
    scan_id: 'test-scan-001',
    product_category: ProductCategory.PESTICIDE,
    language: 'en',
    safety_banner: MANDATORY_SAFETY_BANNER,
    read_ok_disclaimer: 'Matches scanned text. Not independently verified.',
    source_images: [
      {
        image_id: 'front_1',
        filename: 'front.png',
        side: 'front',
        page: 1,
        width: 800,
        height: 1000,
        quality_report: {
          width: 800,
          height: 1000,
          blur_score: 200,
          mean_brightness: 150,
          is_blurry: false,
          is_too_dark: false,
          is_too_bright: false,
          is_low_resolution: false,
          orientation_angle: 0,
          warnings: [],
          preliminary_note: '',
        },
      },
    ],
    fields: {
      product_name: {
        field_name: 'product_name',
        value: 'SampleGuard Demo',
        status: FieldStatus.READ_OK,
        source_quotation: 'SampleGuard Demo',
        source_image_id: 'front_1',
        source_page: 1,
        bounding_boxes: [],
        ocr_word_ids: [],
        ocr_confidence: 95,
        validation_notes: [],
        candidate_values: [],
        recommended_action: '',
      },
      dose_instruction: {
        field_name: 'dose_instruction',
        value: 'Mix XX ml in YY litres of water (placeholder)',
        status: FieldStatus.READ_OK,
        source_quotation: 'Dose: Mix XX ml in YY litres of water (placeholder)',
        source_image_id: 'front_1',
        source_page: 1,
        bounding_boxes: [],
        ocr_word_ids: [],
        ocr_confidence: 90,
        validation_notes: [],
        candidate_values: [],
        recommended_action: '',
      },
      waiting_period: {
        field_name: 'waiting_period',
        value: null,
        status: FieldStatus.CONFLICT,
        source_quotation: null,
        source_image_id: 'front_1',
        source_page: 1,
        bounding_boxes: [],
        ocr_word_ids: [],
        ocr_confidence: null,
        validation_notes: [],
        candidate_values: [
          {
            value: '14 days',
            source_image_id: 'front_1',
            source_quotation: 'Waiting period: 14 days before harvest',
            bounding_boxes: [],
            ocr_confidence: 91,
          },
          {
            value: '21 days',
            source_image_id: 'back_1',
            source_quotation: 'Pre-harvest interval: 21 days',
            bounding_boxes: [],
            ocr_confidence: 89,
          },
        ],
        recommended_action: '',
      },
    },
    raw_ocr_text: 'SampleGuard Demo\nDose: Mix XX ml in YY litres of water (placeholder)',
    warnings: [],
    conflicts_detected: 1,
    created_at: '2026-12-23T08:00:00.000Z',
    ...overrides,
  };
}

test('profile store hashes PINs, enforces 5-try/60s lockout, updates PIN/language, and deletes cleanly', { skip: MONGO_SKIP }, withTempDataDir(async () => {
  const created = await createProfile(validProfileInput('Ramesh', '1234', 'en'));
  assert.equal(created.ok, true);
  if (!created.ok) return;

  // Duplicate name rejected
  const dup = await createProfile({ ...validProfileInput('ramesh', '5678'), email: 'other@example.com', phone: '9876543211' });
  assert.equal(dup.ok, false);

  // PIN material is never exposed on the public profile, and a complete
  // new profile does not need forced completion.
  assert.equal('pin_hash' in created.profile, false);
  assert.equal('pin_salt' in created.profile, false);
  assert.equal(created.profile.needs_completion, false);
  assert.equal(created.profile.has_security_questions, true);
  assert.equal(await profileNeedsCompletionById(created.profile.profile_id), false);

  // 4 wrong attempts show decreasing tries left, 5th locks for 60s
  for (let i = 1; i < MAX_PIN_ATTEMPTS; i++) {
    const res = await verifyProfilePin(created.profile.profile_id, '0000');
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.code, 'wrong_pin');
      assert.equal(res.remaining_attempts, MAX_PIN_ATTEMPTS - i);
    }
  }
  const locked = await verifyProfilePin(created.profile.profile_id, '0000');
  assert.equal(locked.ok, false);
  if (!locked.ok) {
    assert.equal(locked.code, 'locked');
    assert.equal(locked.locked_seconds, LOCKOUT_SECONDS);
  }

  // Even correct PIN is rejected while locked
  const duringLock = await verifyProfilePin(created.profile.profile_id, '1234');
  assert.equal(duringLock.ok, false);
  if (!duringLock.ok) assert.equal(duringLock.code, 'locked');

  // Create a second profile to verify update PIN, language, and delete
  const p2 = await createProfile({ ...validProfileInput('Lakshmi Agro', '2468', 'kn'), phone: '9876543212' });
  assert.equal(p2.ok, true);
  if (!p2.ok) return;

  const updatedLang = await updateProfileLanguage(p2.profile.profile_id, 'hi');
  assert.equal(updatedLang?.language, 'hi');

  const tokenBefore = await getProfileTokenVersion(p2.profile.profile_id);
  const changed = await updateProfilePin(p2.profile.profile_id, '2468', '1357');
  assert.equal(changed.ok, true);
  // PIN change signs out older sessions (token version bump).
  assert.equal(await getProfileTokenVersion(p2.profile.profile_id), tokenBefore + 1);
  const oldFail = await verifyProfilePin(p2.profile.profile_id, '2468');
  assert.equal(oldFail.ok, false);
  const newOk = await verifyProfilePin(p2.profile.profile_id, '1357');
  assert.equal(newOk.ok, true);

  // Contact changes require the present PIN, checked on the server.
  const noPin = await updateProfileContact(p2.profile.profile_id, 'lakshmi@example.com', '9876543212', undefined);
  assert.equal(noPin.ok, false);
  const wrongPin = await updateProfileContact(p2.profile.profile_id, 'lakshmi@example.com', '9876543212', '9999');
  assert.equal(wrongPin.ok, false);
  const withPin = await updateProfileContact(p2.profile.profile_id, 'lakshmi@example.com', '9876543212', '1357');
  assert.equal(withPin.ok, true);

  const all = await listProfiles();
  assert.ok(all.some((x) => x.profile_id === created.profile.profile_id));
  assert.ok(all.some((x) => x.profile_id === p2.profile.profile_id));
  assert.equal(await deleteProfile(p2.profile.profile_id), true);
  assert.equal((await listProfiles()).some((x) => x.profile_id === p2.profile.profile_id), false);
  await clearHistoryCacheForProfile(created.profile.profile_id);
  await clearHistoryCacheForProfile(p2.profile.profile_id);
}));

test('forgot-PIN recovery needs name+phone and 2 of 3 answers, then locks after 3 failures', { skip: MONGO_SKIP }, withTempDataDir(async () => {
  const created = await createProfile({ ...validProfileInput('Recovery User', '1234'), phone: '9876543215' });
  assert.equal(created.ok, true);
  if (!created.ok) return;
  const id = created.profile.profile_id;
  const tokenBefore = await getProfileTokenVersion(id);

  // Wrong phone -> generic mismatch (no hints, no lockout progress).
  const wrongPhone = await recoverProfilePin({
    name: 'Recovery User',
    phone: '9000000000',
    answers: [
      { question_id: 'first_school_friend', answer: 'Asha' },
      { question_id: 'childhood_nickname', answer: 'Chinnu' },
    ],
    new_pin: '4321',
  });
  assert.equal(wrongPhone.ok, false);
  if (!wrongPhone.ok) assert.equal(wrongPhone.code, 'recovery_mismatch');

  // Only 1 of 3 correct -> fails; hints appear on the last allowed attempt.
  const oneCorrect = [
    { question_id: 'first_school_friend', answer: 'asha' },
    { question_id: 'childhood_nickname', answer: 'wrong' },
    { question_id: 'first_bicycle', answer: 'wrong' },
  ];
  const fail1 = await recoverProfilePin({ name: 'Recovery User', phone: '9876543215', answers: oneCorrect, new_pin: '4321' });
  assert.equal(fail1.ok, false);
  if (!fail1.ok) assert.equal(fail1.code, 'answers_incorrect');
  const fail2 = await recoverProfilePin({ name: 'Recovery User', phone: '9876543215', answers: oneCorrect, new_pin: '4321' });
  assert.equal(fail2.ok, false);
  if (!fail2.ok) assert.equal(Boolean(fail2.show_hints), true);
  const fail3 = await recoverProfilePin({ name: 'Recovery User', phone: '9876543215', answers: oneCorrect, new_pin: '4321' });
  assert.equal(fail3.ok, false);
  if (!fail3.ok) assert.equal(fail3.locked_seconds, 3600);

  // While recovery-locked even correct answers are refused.
  const duringLock = await recoverProfilePin({
    name: 'Recovery User',
    phone: '9876543215',
    answers: [
      { question_id: 'first_school_friend', answer: 'ASHA' },
      { question_id: 'childhood_nickname', answer: '  Chinnu ' },
      { question_id: 'first_bicycle', answer: 'blue' },
    ],
    new_pin: '4321',
  });
  assert.equal(duringLock.ok, false);
  if (!duringLock.ok) assert.equal(duringLock.code, 'recover_locked');

  await deleteProfile(id);
}));

test('profile history is isolated per profile and never saves photo thumbnails', { skip: MONGO_SKIP }, withTempDataDir(async () => {
  const a = await createProfile({ ...validProfileInput('User A', '1111'), phone: '9876543213' });
  const b = await createProfile({ ...validProfileInput('User B', '2222'), phone: '9876543214' });
  assert.equal(a.ok && b.ok, true);
  if (!a.ok || !b.ok) return;

  const scan = makeSampleScan();
  await insertScanSummary(
    scan,
    { front_1: { dataUrl: 'data:image/png;base64,AAAA', width: 100, height: 100 } },
    a.profile.profile_id
  );

  // User A sees entry without photo thumbnails; User B sees nothing
  const entriesA = await searchScanHistory({ profileId: a.profile.profile_id });
  const entriesB = await searchScanHistory({ profileId: b.profile.profile_id });
  assert.equal(entriesA.length, 1);
  assert.equal(entriesA[0].top_status, FieldStatus.CONFLICT);
  assert.equal(entriesB.length, 0);

  const loadedA = await loadHistoryRecord(scan.scan_id, a.profile.profile_id);
  assert.deepEqual(loadedA?.thumbnails, {});

  await deleteAllHistory(a.profile.profile_id);
  assert.equal((await searchScanHistory({ profileId: a.profile.profile_id })).length, 0);

  await clearHistoryCacheForProfile(a.profile.profile_id);
  await clearHistoryCacheForProfile(b.profile.profile_id);
}));

test('status chips match UIUX_SPEC wording with zero green chip classes', () => {
  assert.equal(friendlyStatus(FieldStatus.READ_OK), 'Read from label');
  assert.equal(friendlyStatus(FieldStatus.AMBIGUOUS), 'Unclear, check bottle');
  assert.equal(friendlyStatus(FieldStatus.UNREADABLE), 'Could not read');
  assert.equal(friendlyStatus(FieldStatus.CONFLICT), 'Front and back differ');
  assert.equal(friendlyStatus(FieldStatus.NOT_DETECTED), 'Not detected by scan');

  for (const st of Object.values(FieldStatus)) {
    const cls = statusChipClass(st);
    assert.equal(/green|leaf|mint/i.test(cls), false);
  }

  const scan = makeSampleScan();
  assert.equal(computeTopStatus(scan), FieldStatus.CONFLICT);
  assert.equal(buildPdfFilename(scan), 'AgriLabel_SampleGuard_Demo_2026-12-23.pdf');
});

test('single A4 PDF export contains safety banner, non-certificate footer, verbatim dose rule, and conflict candidates', async () => {
  const scan = makeSampleScan();
  const blob = exportPdfBlob(scan);
  const bytes = Buffer.from(await blob.arrayBuffer());
  const text = bytes.toString('latin1');

  assert.equal(text.startsWith('%PDF-'), true);
  assert.ok(text.includes(MANDATORY_SAFETY_BANNER));
  assert.ok(text.includes('Not an official agricultural safety certificate'));
  assert.ok(text.includes(VERBATIM_DOSE_WARNING));
  assert.ok(text.includes('Scan ID: test-scan-001'));
  assert.ok(text.includes('Page 1 of '));
  assert.ok(text.includes('14 days'));
  assert.ok(text.includes('21 days'));
  // No team-review placeholder tail note in the report PDF.
  assert.equal(text.includes('PENDING_TEAM_REVIEW'), false);
  // No label image crops are embedded even when clips are supplied.
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
  const withClips = Buffer.from(await exportPdfBlob(scan, {
    dose_instruction: { dataUrl: tinyPng, width: 1, height: 1, image_id: 'front_1', page: 1, source_page: 1, box: { x: 0, y: 0, width: 1, height: 1, image_id: 'front_1', page: 1 } } as never,
  }).arrayBuffer()).toString('latin1');
  assert.equal(withClips.includes('/Subtype /Image'), false);
  // Dose value is printed exactly once (not repeated as a crop caption).
  const doseValue = 'Mix XX ml';
  const occurrences = withClips.split(doseValue).length - 1;
  assert.equal(occurrences, 1);
  // One short missing-items line instead of a repeated check list.
  assert.ok(withClips.includes('Not found by scan:'));
  assert.ok(withClips.includes('Check the bottle.'));
});

test('offline fonts are bundled and phrase bank matches EN/HI/KN key sets', () => {
  const expectedFonts = [
    'noto-sans-latin-400-normal.woff2',
    'noto-sans-latin-600-normal.woff2',
    'noto-sans-latin-700-normal.woff2',
    'noto-sans-latin-800-normal.woff2',
    'noto-sans-devanagari-devanagari-600-normal.woff2',
    'noto-sans-kannada-kannada-600-normal.woff2',
  ];
  for (const f of expectedFonts) {
    assert.equal(fs.existsSync(path.resolve('public/fonts', f)), true, `Missing public/fonts/${f}`);
  }

  const enKeys = Object.keys(PHRASE_BANK.languages.en.phrases).sort();
  const hiKeys = Object.keys(PHRASE_BANK.languages.hi.phrases).sort();
  const knKeys = Object.keys(PHRASE_BANK.languages.kn.phrases).sort();
  assert.ok(enKeys.length >= 220);
  assert.deepEqual(hiKeys, enKeys);
  assert.deepEqual(knKeys, enKeys);

  // Confirm no Google Fonts / external CDN links in index.html or theme.css
  const idx = fs.readFileSync(path.resolve('index.html'), 'utf8');
  const css = fs.readFileSync(path.resolve('src/styles/theme.css'), 'utf8');
  assert.equal(/googleapis|gstatic|cdnjs|unpkg|jsdelivr/i.test(idx + css), false);
});

test('safety banner always shows the exact English line plus the selected-language line', () => {
  const en = PHRASE_BANK.languages.en.phrases;
  const hi = PHRASE_BANK.languages.hi.phrases;
  const kn = PHRASE_BANK.languages.kn.phrases;
  assert.equal(en['mandatory_safety_warning'], 'Follow the label and consult an agri officer.');
  assert.equal(en['mandatory_safety_warning'], MANDATORY_SAFETY_BANNER);
  assert.ok(hi['mandatory_safety_warning']?.trim().length > 0, 'Hindi safety line missing');
  assert.ok(kn['mandatory_safety_warning']?.trim().length > 0, 'Kannada safety line missing');
  assert.notEqual(hi['mandatory_safety_warning'], en['mandatory_safety_warning']);
  assert.notEqual(kn['mandatory_safety_warning'], en['mandatory_safety_warning']);

  const banner = fs.readFileSync(path.resolve('src/components/SafetyBanner.tsx'), 'utf8');
  assert.ok(
    banner.includes("getPhrase('mandatory_safety_warning', 'en')"),
    'SafetyBanner must always render the English line'
  );
  assert.ok(
    banner.includes('getPhrase(\'mandatory_safety_warning\', languageCode)'),
    'SafetyBanner must render the selected-language line when Hindi/Kannada is selected'
  );
  assert.equal(
    /getPhrase\(\s*'safety_banner'/.test(banner),
    false,
    'SafetyBanner must not look up the missing safety_banner key'
  );
});

test('no screen can render a raw phrase key (every referenced key exists in en/hi/kn)', () => {
  const langs = ['en', 'hi', 'kn'] as const;
  const banks = langs.map((l) => PHRASE_BANK.languages[l].phrases);
  const files = [
    ...fs
      .readdirSync(path.resolve('src/components'))
      .filter((f) => f.endsWith('.tsx'))
      .map((f) => path.resolve('src/components', f)),
    path.resolve('src/App.tsx'),
  ];
  const referenced = new Set<string>();
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/(?:getPhrase|appP|fill|p)\(\s*'([a-z][a-z0-9_]*)'/g)) {
      referenced.add(m[1]);
    }
    for (const m of text.matchAll(/phraseKey:\s*'([a-z][a-z0-9_]*)'/g)) {
      referenced.add(m[1]);
    }
  }
  // Dynamic keys built from FieldStatus values.
  for (const s of Object.values(FieldStatus)) {
    referenced.add(`status_${s}`);
    referenced.add(`status_chip_${s}`);
  }
  assert.ok(referenced.size > 100, 'expected many referenced phrase keys');
  for (const key of referenced) {
    for (const [i, lang] of langs.entries()) {
      assert.ok(
        typeof banks[i][key] === 'string' && banks[i][key].trim().length > 0,
        `phrase key "${key}" missing or empty in ${lang}`
      );
    }
  }
  // The banner must never show a key: the old missing key is absent everywhere.
  for (const bank of banks) {
    assert.equal(typeof bank['safety_banner'], 'undefined');
  }
});

test('read-aloud segments queue English line, translated line, and script-voiced values', () => {
  assert.equal(detectScriptLang('Hello farmer'), 'en');
  assert.equal(detectScriptLang('नमस्ते किसान'), 'hi');
  assert.equal(detectScriptLang('ಹಲೋ ರೈತ'), 'kn');

  const scan = makeSampleScan();
  scan.fields.first_aid = {
    field_name: 'first_aid',
    value: 'पानी से धोएं और डॉक्टर को दिखाएं।',
    status: FieldStatus.READ_OK,
    source_quotation: 'पानी से धोएं',
    source_image_id: 'front_1',
    source_page: 1,
    bounding_boxes: [],
    ocr_word_ids: [],
    ocr_confidence: 0.9,
    validation_notes: [],
    candidate_values: [],
    recommended_action: '',
  };

  const hi = buildLocalizedSpeechSegments(scan, 'hi');
  assert.deepEqual(hi[0], { text: MANDATORY_SAFETY_BANNER, lang: 'en' });
  assert.equal(hi[1].lang, 'hi');
  assert.ok(hi[1].text.length > 0);
  const hindiValue = hi.find((s) => s.text.includes('पानी से धोएं'));
  assert.equal(hindiValue?.lang, 'hi');

  const en = buildLocalizedSpeechSegments(scan, 'en');
  assert.deepEqual(en[0], { text: MANDATORY_SAFETY_BANNER, lang: 'en' });
  assert.ok(en.every((s) => s.lang === 'en' || s.lang === 'hi' || s.lang === 'kn'));
});

test('Hindi canvas PDF draws localized headings with the English safety line', async () => {
  const scan = { ...makeSampleScan(), language: 'hi' as const };
  const drawn: string[] = [];
  const fakeCtx = () => {
    const noop = () => {};
    return {
      fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '',
      scale: noop, fillRect: noop, strokeRect: noop, beginPath: noop, rect: noop, fill: noop,
      stroke: noop, roundRect: noop, moveTo: noop, lineTo: noop, drawImage: noop,
      fillText: (t: string) => { drawn.push(String(t)); },
      measureText: (t: string) => ({ width: String(t).length * 6 }),
    };
  };
  const blob = await renderLocalizedReportPdf(scan, {}, 'hi', {
    createCanvas: ((w: number, h: number) => ({
      width: w,
      height: h,
      getContext: () => fakeCtx(),
      toDataURL: () => 'data:image/jpeg;base64,eA==',
    })) as never,
    loadImage: async () => { throw new Error('no image in test'); },
    ensureFonts: async () => {},
  });
  const text = Buffer.from(await blob.arrayBuffer()).toString('latin1');
  assert.equal(text.startsWith('%PDF-'), true);
  assert.ok(drawn.some((d) => d.includes(MANDATORY_SAFETY_BANNER)), 'English safety line must be drawn');
  assert.ok(
    drawn.some((d) => d.includes(PHRASE_BANK.languages.hi.phrases['mandatory_safety_warning'])),
    'Hindi safety line must be drawn'
  );
  assert.ok(
    drawn.some((d) => d.includes(PHRASE_BANK.languages.hi.phrases['report_sec_safety'])),
    'Hindi section heading must be drawn'
  );
});

test('PDF render plan caps huge-format pages inside mobile canvas limits', () => {
  // Ordinary A4 label page: full 200 DPI.
  assert.equal(computeRenderScale(595, 842), PDF_RENDER_SCALE);
  const a4 = plannedRenderSize(595, 842);
  assert.ok(a4.width * a4.height <= MAX_RENDER_PIXELS);

  // Huge-format bag-label page (1923x1481 pt): at 200 DPI uncapped this
  // is ~22 MP, beyond mobile canvas limits. The plan must shrink it.
  const uncappedPixels = 1923 * PDF_RENDER_SCALE * (1481 * PDF_RENDER_SCALE);
  assert.ok(uncappedPixels > MAX_RENDER_PIXELS, 'fixture sanity: uncapped exceeds cap');
  const big = plannedRenderSize(1923, 1481);
  assert.ok(big.scale < PDF_RENDER_SCALE);
  assert.ok(big.width * big.height <= MAX_RENDER_PIXELS + 4096);

  // Degenerate dimensions fall back to the base scale instead of NaN.
  assert.equal(computeRenderScale(0, 0), PDF_RENDER_SCALE);
  assert.equal(computeRenderScale(Number.NaN, 100), PDF_RENDER_SCALE);
});

test('pdf.js runtime assets are vendored and wired for browser PDF rendering', () => {
  // Without these served assets, pdf.js cannot decode JPEG2000/JBIG2
  // label art in the browser and rendered PDF pages come out blank.
  for (const rel of [
    'public/pdfjs/wasm/openjpeg.wasm',
    'public/pdfjs/wasm/jbig2.wasm',
    'public/pdfjs/wasm/openjpeg_nowasm_fallback.js',
    'public/pdfjs/standard_fonts/LiberationSans-Regular.ttf',
    'public/pdfjs/cmaps/78-H.bcmap',
    'public/pdfjs/iccs/CGATS001Compat-v2-micro.icc',
  ]) {
    assert.ok(fs.existsSync(path.join(process.cwd(), rel)), `${rel} must exist`);
  }
  const renderer = fs.readFileSync(path.join(process.cwd(), 'src/utils/pdfRenderer.ts'), 'utf8');
  assert.ok(renderer.includes("wasmUrl: '/pdfjs/wasm/'"));
  assert.ok(renderer.includes("standardFontDataUrl: '/pdfjs/standard_fonts/'"));
  assert.ok(renderer.includes("cMapUrl: '/pdfjs/cmaps/'"));
});
