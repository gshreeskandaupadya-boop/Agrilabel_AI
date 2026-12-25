import crypto from 'node:crypto';
import type { DisplayLanguage } from '../shared/types.js';
import { isValidEmail, isValidIndianPhone, normalizeEmail, normalizeIndianPhone } from '../shared/contact.js';
import { normalizeSecurityAnswer, validateSecurityQuestionInputs } from '../shared/securityQuestions.js';
import { getDb, ObjectId } from './db.js';

export const MAX_PIN_ATTEMPTS = 5;
export const LOCKOUT_SECONDS = 60;
export const MAX_RECOVER_ATTEMPTS = 3;
export const RECOVER_LOCKOUT_SECONDS = 3600;
export const TEMP_PIN_TTL_MS = 24 * 60 * 60 * 1000;
const PBKDF2_ITERATIONS = 200_000;
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface StoredProfile {
  _id?: ObjectId;
  profile_id: string;
  name: string;
  language: DisplayLanguage;
  pin_salt: string;
  pin_hash: string;
  failed_attempts: number;
  locked_until: number;
  created_at: string;
  last_scan_at: string | null;
  /** Owner-only contact details; absent on profiles created before this field existed. */
  email?: string | null;
  phone?: string | null;
  /** Salted PBKDF2 hashes of normalised answers; plaintext is never stored. */
  security_questions?: Array<{ question_id: string; answer_hash: string; salt: string; hint: string | null }>;
  token_version?: number;
  must_change_pin?: boolean;
  temp_pin_expires_at?: number | null;
  recover_failed_attempts?: number;
  recover_locked_until?: number | null;
}

export interface PublicProfile {
  profile_id: string;
  name: string;
  language: DisplayLanguage;
  failed_attempts: number;
  locked_until: number;
  locked_seconds: number;
  created_at: string;
  last_scan_at: string | null;
  email: string | null;
  phone: string | null;
  has_email: boolean;
  has_phone: boolean;
  has_security_questions: boolean;
  needs_completion: boolean;
  must_change_pin: boolean;
  temp_pin_expires_at: number | null;
}

export type VerifyPinResult =
  | { ok: true; profile: PublicProfile }
  | { ok: false; code: 'not_found' | 'invalid_pin' | 'wrong_pin' | 'locked' | 'invalid_name'; message: string; remaining_attempts?: number; locked_seconds?: number };

export const WRONG_NAME_OR_PIN = 'Wrong name or PIN.';

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeName(name: unknown): string {
  return String(name ?? '').trim().replace(/\s+/g, ' ');
}

export function isValidProfileId(id: string): boolean {
  return UUID_V4_RE.test(id);
}

function hashPin(pin: string, saltHex: string): string {
  const salt = Buffer.from(saltHex, 'hex');
  return crypto.pbkdf2Sync(pin, salt, PBKDF2_ITERATIONS, 32, 'sha256').toString('hex');
}

function verifyHash(pin: string, saltHex: string, expectedHex: string): boolean {
  const actual = Buffer.from(hashPin(pin, saltHex), 'hex');
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

function profileNeedsCompletion(p: StoredProfile): boolean {
  return !p.email || !p.phone || (p.security_questions?.length ?? 0) !== 3 || Boolean(p.must_change_pin);
}

function hashSecurityAnswer(answer: string, saltHex: string): string {
  const salt = Buffer.from(saltHex, 'hex');
  return crypto.pbkdf2Sync(answer, salt, PBKDF2_ITERATIONS, 32, 'sha256').toString('hex');
}

function makeSecurityQuestions(questions: Array<{ question_id: string; answer: string; hint: string | null }>) {
  return questions.map((q) => {
    const salt = crypto.randomBytes(16).toString('hex');
    return { question_id: q.question_id, answer_hash: hashSecurityAnswer(q.answer, salt), salt, hint: q.hint };
  });
}

function verifySecurityAnswer(stored: { answer_hash: string; salt: string }, answer: string): boolean {
  const actual = Buffer.from(hashSecurityAnswer(normalizeSecurityAnswer(answer), stored.salt), 'hex');
  const expected = Buffer.from(stored.answer_hash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export async function getProfileTokenVersion(profileId: string): Promise<number> {
  if (!isValidProfileId(profileId)) return 0;
  const col = await profilesCol();
  const doc = await col.findOne({ profile_id: profileId }, { projection: { token_version: 1 } });
  return (doc as any)?.token_version ?? 0;
}

export async function profileNeedsCompletionById(profileId: string): Promise<boolean> {
  if (!isValidProfileId(profileId)) return false;
  const col = await profilesCol();
  const doc = await col.findOne({ profile_id: profileId });
  if (!doc) return false;
  return profileNeedsCompletion(doc as any as StoredProfile);
}

function toPublic(p: StoredProfile, includeContact = true): PublicProfile {
  const remainingMs = Math.max(0, (p.locked_until || 0) - Date.now());
  const email = includeContact ? (p.email ?? null) : null;
  const phone = includeContact ? (p.phone ?? null) : null;
  return {
    profile_id: p.profile_id,
    name: p.name,
    language: (['en', 'hi', 'kn'].includes(p.language) ? p.language : 'en') as DisplayLanguage,
    failed_attempts: p.failed_attempts || 0,
    locked_until: p.locked_until || 0,
    locked_seconds: Math.ceil(remainingMs / 1000),
    created_at: p.created_at,
    last_scan_at: p.last_scan_at ?? null,
    email,
    phone,
    has_email: Boolean(email),
    has_phone: Boolean(phone),
    has_security_questions: (p.security_questions?.length ?? 0) === 3,
    needs_completion: profileNeedsCompletion(p),
    must_change_pin: Boolean(p.must_change_pin),
    temp_pin_expires_at: p.temp_pin_expires_at ?? null,
  };
}

function cleanLanguage(lang: unknown): DisplayLanguage {
  const val = String(lang || 'en').toLowerCase();
  if (val === 'hi' || val === 'kn') return val;
  return 'en';
}

function validatePin(pin: unknown): string | null {
  const str = String(pin ?? '').trim();
  return /^\d{4}$/.test(str) ? str : null;
}

async function profilesCol() {
  const db = await getDb();
  return db.collection('profiles');
}

export async function listProfiles(): Promise<PublicProfile[]> {
  const col = await profilesCol();
  const docs = await col.find({}).toArray();
  const profiles = docs.map((d: any) => ({
    _id: d._id,
    profile_id: d.profile_id,
    name: d.name,
    language: d.language,
    pin_salt: d.pin_salt,
    pin_hash: d.pin_hash,
    failed_attempts: d.failed_attempts || 0,
    locked_until: d.locked_until || 0,
    created_at: d.created_at,
    last_scan_at: d.last_scan_at ?? null,
    email: d.email ?? null,
    phone: d.phone ?? null,
    security_questions: d.security_questions,
    token_version: d.token_version,
    must_change_pin: d.must_change_pin,
    temp_pin_expires_at: d.temp_pin_expires_at ?? null,
    recover_failed_attempts: d.recover_failed_attempts,
    recover_locked_until: d.recover_locked_until ?? null,
  })) as StoredProfile[];

  // Contact details are never exposed in list views — only to the owner
  // through their own create/sign-in/update responses.
  return profiles
    .map((p) => toPublic(p, false))
    .sort((a, b) => {
      const aTime = a.last_scan_at || a.created_at;
      const bTime = b.last_scan_at || b.created_at;
      return bTime.localeCompare(aTime);
    });
}

export async function getPublicProfile(profileId: string): Promise<PublicProfile | null> {
  if (!isValidProfileId(profileId)) return null;
  const col = await profilesCol();
  const doc = await col.findOne({ profile_id: profileId });
  if (!doc) return null;
  return toPublic(doc as any as StoredProfile);
}

export async function createProfile(input: {
  name: unknown;
  pin: unknown;
  email?: unknown;
  phone?: unknown;
  language?: unknown;
  security_questions?: unknown;
}): Promise<{ ok: true; profile: PublicProfile } | { ok: false; error: string; code?: string }> {
  const name = normalizeName(input.name);
  if (!name || name.length > 40) {
    return { ok: false, error: 'Enter a name between 1 and 40 characters.', code: 'invalid_name' };
  }
  if (!isValidEmail(input.email)) {
    return { ok: false, error: 'Enter a valid email address.', code: 'invalid_email' };
  }
  const phone = normalizeIndianPhone(input.phone);
  if (!phone) {
    return { ok: false, error: 'Enter a valid 10-digit Indian mobile number.', code: 'invalid_phone' };
  }
  const pin = validatePin(input.pin);
  if (!pin) {
    return { ok: false, error: 'Enter a 4-digit PIN using numbers only.', code: 'invalid_pin' };
  }
  const sq = validateSecurityQuestionInputs(input.security_questions);
  if (!sq.ok) return { ok: false, error: sq.error, code: sq.code };
  const col = await profilesCol();
  const existing = await col.findOne({ name: { $regex: new RegExp(`^${escapeRegExp(name)}$`, 'i') } });
  if (existing) {
    return { ok: false, error: 'A profile with this name already exists.', code: 'name_taken' };
  }
  const saltHex = crypto.randomBytes(16).toString('hex');
  const created: StoredProfile = {
    profile_id: crypto.randomUUID(),
    name,
    language: cleanLanguage(input.language),
    pin_salt: saltHex,
    pin_hash: hashPin(pin, saltHex),
    failed_attempts: 0,
    locked_until: 0,
    created_at: new Date().toISOString(),
    last_scan_at: null,
    email: normalizeEmail(input.email),
    phone,
    security_questions: makeSecurityQuestions(sq.questions),
    token_version: 0,
    must_change_pin: false,
    temp_pin_expires_at: null,
    recover_failed_attempts: 0,
    recover_locked_until: null,
  };
  await col.insertOne(created as any);
  return { ok: true, profile: toPublic(created) };
}

async function checkPinAgainstProfile(
  col: Awaited<ReturnType<typeof profilesCol>>,
  profile: StoredProfile,
  pin: string,
  unifiedError: boolean
): Promise<VerifyPinResult> {
  const now = Date.now();
  if (profile.locked_until && profile.locked_until > now) {
    const secs = Math.ceil((profile.locked_until - now) / 1000);
    return {
      ok: false,
      code: 'locked',
      message: `Too many wrong tries. Wait ${secs} seconds and try again.`,
      locked_seconds: secs,
      remaining_attempts: 0,
    };
  }

  // Clear expired lockout
  if (profile.locked_until && profile.locked_until <= now) {
    profile.failed_attempts = 0;
    profile.locked_until = 0;
  }

  if (profile.temp_pin_expires_at && profile.temp_pin_expires_at <= now) {
    return {
      ok: false,
      code: 'wrong_pin',
      message: unifiedError ? WRONG_NAME_OR_PIN : 'This temporary PIN has expired.',
      remaining_attempts: 0,
    };
  }

  if (verifyHash(pin, profile.pin_salt, profile.pin_hash)) {
    await col.updateOne(
      { profile_id: profile.profile_id },
      { $set: { failed_attempts: 0, locked_until: 0 } }
    );
    return { ok: true, profile: toPublic(profile) };
  }

  const nextAttempts = (profile.failed_attempts || 0) + 1;
  profile.failed_attempts = nextAttempts;
  if (nextAttempts >= MAX_PIN_ATTEMPTS) {
    profile.locked_until = now + LOCKOUT_SECONDS * 1000;
    await col.updateOne(
      { profile_id: profile.profile_id },
      { $set: { failed_attempts: nextAttempts, locked_until: profile.locked_until } }
    );
    return {
      ok: false,
      code: 'locked',
      message: `Too many wrong tries. Wait ${LOCKOUT_SECONDS} seconds and try again.`,
      locked_seconds: LOCKOUT_SECONDS,
      remaining_attempts: 0,
    };
  }

  const remaining = MAX_PIN_ATTEMPTS - nextAttempts;
  await col.updateOne(
    { profile_id: profile.profile_id },
    { $set: { failed_attempts: nextAttempts } }
  );
  return {
    ok: false,
    code: 'wrong_pin',
    message: unifiedError
      ? WRONG_NAME_OR_PIN
      : `Wrong PIN. ${remaining} ${remaining === 1 ? 'try' : 'tries'} left.`,
    remaining_attempts: remaining,
  };
}

export async function verifyProfilePin(profileId: string, rawPin: unknown): Promise<VerifyPinResult> {
  if (!isValidProfileId(profileId)) {
    return { ok: false, code: 'not_found', message: 'Profile not found.' };
  }
  const pin = validatePin(rawPin);
  if (!pin) {
    return { ok: false, code: 'invalid_pin', message: 'Enter all 4 digits of your PIN.' };
  }
  const col = await profilesCol();
  const doc = await col.findOne({ profile_id: profileId });
  if (!doc) {
    return { ok: false, code: 'not_found', message: 'Profile not found.' };
  }
  return checkPinAgainstProfile(col, doc as any as StoredProfile, pin, false);
}

/**
 * Private sign-in by name + PIN. Name matching is case-insensitive and the
 * error is unified ("Wrong name or PIN.") so the response never reveals
 * whether a profile with that name exists. The per-profile lockout from
 * verifyProfilePin applies unchanged.
 */
export async function verifyProfileByName(nameInput: unknown, rawPin: unknown): Promise<VerifyPinResult> {
  const name = normalizeName(nameInput);
  if (!name) {
    return { ok: false, code: 'invalid_name', message: WRONG_NAME_OR_PIN };
  }
  const pin = validatePin(rawPin);
  if (!pin) {
    return { ok: false, code: 'invalid_pin', message: WRONG_NAME_OR_PIN };
  }
  const col = await profilesCol();
  const doc = await col.findOne({
    name: { $regex: new RegExp(`^${escapeRegExp(name)}$`, 'i') },
  });
  if (!doc) {
    return { ok: false, code: 'not_found', message: WRONG_NAME_OR_PIN };
  }
  return checkPinAgainstProfile(col, doc as any as StoredProfile, pin, true);
}

export async function updateProfilePin(
  profileId: string,
  currentPin: unknown,
  newPin: unknown
): Promise<VerifyPinResult> {
  const checked = await verifyProfilePin(profileId, currentPin);
  if (!checked.ok) return checked;
  const nextPin = validatePin(newPin);
  if (!nextPin) {
    return { ok: false, code: 'invalid_pin', message: 'New PIN must be 4 digits.' };
  }
  const col = await profilesCol();
  const saltHex = crypto.randomBytes(16).toString('hex');
  await col.updateOne(
    { profile_id: profileId },
    {
      $set: { pin_salt: saltHex, pin_hash: hashPin(nextPin, saltHex), failed_attempts: 0, locked_until: 0, must_change_pin: false, temp_pin_expires_at: null },
      $inc: { token_version: 1 },
    }
  );
  const doc = await col.findOne({ profile_id: profileId });
  if (!doc) return { ok: false, code: 'not_found', message: 'Profile not found.' };
  return { ok: true, profile: toPublic(doc as any as StoredProfile) };
}

export async function updateProfileLanguage(profileId: string, language: unknown): Promise<PublicProfile | null> {
  if (!isValidProfileId(profileId)) return null;
  const col = await profilesCol();
  const result = await col.updateOne(
    { profile_id: profileId },
    { $set: { language: cleanLanguage(language) } }
  );
  if (result.matchedCount === 0) return null;
  const doc = await col.findOne({ profile_id: profileId });
  if (!doc) return null;
  return toPublic(doc as any as StoredProfile);
}

/**
 * Add/replace the owner's email + phone (used by the after-sign-in prompt
 * for older profiles). Both must be valid; the profile_id never changes,
 * so saved history stays linked.
 */
export async function updateProfileContact(
  profileId: string,
  emailInput: unknown,
  phoneInput: unknown,
  pinInput?: unknown
): Promise<{ ok: true; profile: PublicProfile } | { ok: false; error: string; code?: string; locked_seconds?: number }> {
  if (!isValidProfileId(profileId)) {
    return { ok: false, error: 'Profile not found.', code: 'not_found' };
  }
  // Completing/correcting contact details always requires the present PIN,
  // checked on the server with the usual attempt limits.
  const checked = await verifyProfilePin(profileId, pinInput);
  if (!checked.ok) {
    return { ok: false, error: checked.message, code: checked.code, locked_seconds: checked.locked_seconds };
  }
  if (!isValidEmail(emailInput)) {
    return { ok: false, error: 'Enter a valid email address.', code: 'invalid_email' };
  }
  const phone = normalizeIndianPhone(phoneInput);
  if (!phone) {
    return { ok: false, error: 'Enter a valid 10-digit Indian mobile number.', code: 'invalid_phone' };
  }
  const col = await profilesCol();
  const result = await col.updateOne(
    { profile_id: profileId },
    { $set: { email: normalizeEmail(emailInput), phone } }
  );
  if (result.matchedCount === 0) {
    return { ok: false, error: 'Profile not found.', code: 'not_found' };
  }
  const doc = await col.findOne({ profile_id: profileId });
  if (!doc) return { ok: false, error: 'Profile not found.', code: 'not_found' };
  return { ok: true, profile: toPublic(doc as any as StoredProfile) };
}

/**
 * Settings change of name/email/phone after PIN verification. Name must
 * stay unique case-insensitively (excluding this profile). History is
 * keyed by profile_id, so it remains linked after a rename.
 */
export async function updateProfileDetails(
  profileId: string,
  input: { pin: unknown; name?: unknown; email?: unknown; phone?: unknown; security_questions?: unknown }
): Promise<{ ok: true; profile: PublicProfile } | { ok: false; error: string; code?: string; locked_seconds?: number }> {
  if (!isValidProfileId(profileId)) {
    return { ok: false, error: 'Profile not found.', code: 'not_found' };
  }
  const checked = await verifyProfilePin(profileId, input.pin);
  if (!checked.ok) {
    return { ok: false, error: checked.message, code: checked.code, locked_seconds: checked.locked_seconds };
  }
  const name = normalizeName(input.name);
  if (!name || name.length > 40) {
    return { ok: false, error: 'Enter a name between 1 and 40 characters.', code: 'invalid_name' };
  }
  if (!isValidEmail(input.email)) {
    return { ok: false, error: 'Enter a valid email address.', code: 'invalid_email' };
  }
  const phone = normalizeIndianPhone(input.phone);
  if (!phone) {
    return { ok: false, error: 'Enter a valid 10-digit Indian mobile number.', code: 'invalid_phone' };
  }
  const col = await profilesCol();
  const clash = await col.findOne({
    profile_id: { $ne: profileId },
    name: { $regex: new RegExp(`^${escapeRegExp(name)}$`, 'i') },
  });
  if (clash) {
    return { ok: false, error: 'A profile with this name already exists.', code: 'name_taken' };
  }
  const setFields: Record<string, unknown> = { name, email: normalizeEmail(input.email), phone };
  if (input.security_questions !== undefined) {
    const sq = validateSecurityQuestionInputs(input.security_questions);
    if (!sq.ok) return { ok: false, error: sq.error, code: sq.code };
    setFields.security_questions = makeSecurityQuestions(sq.questions);
  }
  await col.updateOne(
    { profile_id: profileId },
    { $set: setFields }
  );
  const doc = await col.findOne({ profile_id: profileId });
  if (!doc) return { ok: false, error: 'Profile not found.', code: 'not_found' };
  return { ok: true, profile: toPublic(doc as any as StoredProfile) };
}

export interface PublicSecurityQuestion {
  question_id: string;
  hint: string | null;
}

export async function getSecurityQuestionsForProfile(profileId: string): Promise<PublicSecurityQuestion[] | null> {
  if (!isValidProfileId(profileId)) return null;
  const col = await profilesCol();
  const doc = await col.findOne({ profile_id: profileId });
  if (!doc) return null;
  const stored = (doc as any as StoredProfile).security_questions ?? [];
  if (stored.length !== 3) return null;
  return stored.map((q) => ({ question_id: q.question_id, hint: q.hint }));
}

export async function updateProfileSecurityQuestions(
  profileId: string,
  currentPin: unknown,
  securityQuestions: unknown
): Promise<{ ok: true; profile: PublicProfile } | { ok: false; error: string; code?: string; locked_seconds?: number }> {
  if (!isValidProfileId(profileId)) {
    return { ok: false, error: 'Profile not found.', code: 'not_found' };
  }
  const checked = await verifyProfilePin(profileId, currentPin);
  if (!checked.ok) {
    return { ok: false, error: checked.message, code: checked.code, locked_seconds: checked.locked_seconds };
  }
  const sq = validateSecurityQuestionInputs(securityQuestions);
  if (!sq.ok) return { ok: false, error: sq.error, code: sq.code };
  const col = await profilesCol();
  await col.updateOne(
    { profile_id: profileId },
    { $set: { security_questions: makeSecurityQuestions(sq.questions) } }
  );
  const doc = await col.findOne({ profile_id: profileId });
  if (!doc) return { ok: false, error: 'Profile not found.', code: 'not_found' };
  return { ok: true, profile: toPublic(doc as any as StoredProfile) };
}

export type RecoverPinResult =
  | { ok: true }
  | { ok: false; code: string; error: string; locked_seconds?: number; show_hints?: boolean; questions?: PublicSecurityQuestion[] };

/**
 * Forgot-PIN recovery: profile name + phone must match, then at least 2 of
 * the 3 security answers must be correct (case/space-insensitive). 3 failed
 * attempts lock recovery for 1 hour. Errors stay generic. On success the
 * PIN is replaced, old sessions are signed out (token_version bump) and
 * saved history stays linked to the same profile_id.
 */
export async function recoverProfilePin(input: {
  name?: unknown;
  phone?: unknown;
  answers?: unknown;
  new_pin?: unknown;
}): Promise<RecoverPinResult> {
  const generic: RecoverPinResult = { ok: false, code: 'recovery_mismatch', error: 'Details did not match.' };
  const name = normalizeName(input.name);
  const phone = normalizeIndianPhone(input.phone);
  if (!name || !phone) return generic;
  const col = await profilesCol();
  const doc = await col.findOne({ name: { $regex: new RegExp(`^${escapeRegExp(name)}$`, 'i') } });
  if (!doc) return generic;
  const profile = doc as any as StoredProfile;
  if (!profile.phone || profile.phone !== phone) return generic;
  const now = Date.now();
  if (profile.recover_locked_until && profile.recover_locked_until > now) {
    return { ok: false, code: 'recover_locked', error: 'Too many wrong tries.', locked_seconds: Math.ceil((profile.recover_locked_until - now) / 1000) };
  }
  const stored = profile.security_questions ?? [];
  if (stored.length !== 3) return generic;
  const newPin = validatePin(input.new_pin);
  if (!newPin) return { ok: false, code: 'invalid_pin', error: 'New PIN must be 4 digits.' };
  const provided = new Map<string, string>();
  if (Array.isArray(input.answers)) {
    for (const raw of input.answers as Array<{ question_id?: unknown; answer?: unknown }>) {
      const qid = String(raw?.question_id ?? '');
      if (qid) provided.set(qid, String(raw?.answer ?? ''));
    }
  }
  let correct = 0;
  for (const sq of stored) {
    const given = provided.get(sq.question_id);
    if (given !== undefined && verifySecurityAnswer(sq, given)) correct += 1;
  }
  if (correct < 2) {
    const attempts = (profile.recover_failed_attempts || 0) + 1;
    const update: Record<string, unknown> = { recover_failed_attempts: attempts };
    let lockedSeconds: number | undefined;
    if (attempts >= MAX_RECOVER_ATTEMPTS) {
      update.recover_locked_until = now + RECOVER_LOCKOUT_SECONDS * 1000;
      update.recover_failed_attempts = 0;
      lockedSeconds = RECOVER_LOCKOUT_SECONDS;
    }
    await col.updateOne({ profile_id: profile.profile_id }, { $set: update });
    return {
      ok: false,
      code: 'answers_incorrect',
      error: 'Not enough correct answers.',
      ...(attempts >= MAX_RECOVER_ATTEMPTS - 1 ? { show_hints: true } : {}),
      ...(lockedSeconds ? { locked_seconds: lockedSeconds } : {}),
      questions: stored.map((q) => ({ question_id: q.question_id, hint: q.hint })),
    };
  }
  const saltHex = crypto.randomBytes(16).toString('hex');
  await col.updateOne(
    { profile_id: profile.profile_id },
    {
      $set: {
        pin_salt: saltHex,
        pin_hash: hashPin(newPin, saltHex),
        failed_attempts: 0,
        locked_until: 0,
        must_change_pin: false,
        temp_pin_expires_at: null,
        recover_failed_attempts: 0,
        recover_locked_until: null,
      },
      $inc: { token_version: 1 },
    }
  );
  return { ok: true };
}

/** Admin-issued temporary PIN (24h). Returned once for the admin to hand over. */
export async function issueTemporaryPin(
  profileId: string
): Promise<{ ok: true; pin: string; expires_at: number } | { ok: false; error: string; code?: string }> {
  if (!isValidProfileId(profileId)) return { ok: false, error: 'Profile not found.', code: 'not_found' };
  const col = await profilesCol();
  const doc = await col.findOne({ profile_id: profileId });
  if (!doc) return { ok: false, error: 'Profile not found.', code: 'not_found' };
  let pin = '';
  for (let i = 0; i < 4; i += 1) pin += String(crypto.randomInt(0, 10));
  const saltHex = crypto.randomBytes(16).toString('hex');
  const expiresAt = Date.now() + TEMP_PIN_TTL_MS;
  await col.updateOne(
    { profile_id: profileId },
    {
      $set: {
        pin_salt: saltHex,
        pin_hash: hashPin(pin, saltHex),
        failed_attempts: 0,
        locked_until: 0,
        must_change_pin: true,
        temp_pin_expires_at: expiresAt,
        recover_failed_attempts: 0,
        recover_locked_until: null,
      },
      $inc: { token_version: 1 },
    }
  );
  return { ok: true, pin, expires_at: expiresAt };
}

export async function touchProfileLastScan(profileId: string, isoDate: string | null): Promise<void> {
  if (!isValidProfileId(profileId)) return;
  const col = await profilesCol();
  await col.updateOne(
    { profile_id: profileId },
    { $set: { last_scan_at: isoDate } }
  );
}

export async function deleteProfile(profileId: string): Promise<boolean> {
  if (!isValidProfileId(profileId)) return false;
  const col = await profilesCol();
  const result = await col.deleteOne({ profile_id: profileId });
  return result.deletedCount > 0;
}

export function profileHistoryFile(_profileId: string): string {
  // Stub kept for backward compatibility — MongoDB replaces file storage.
  return '';
}

/** Recovery step 1: resolve name+phone to the public question list (generic null on any mismatch). */
export async function getSecurityQuestionsByNamePhone(nameInput: unknown, phoneInput: unknown): Promise<PublicSecurityQuestion[] | null> {
  const name = normalizeName(nameInput);
  const phone = normalizeIndianPhone(phoneInput);
  if (!name || !phone) return null;
  const col = await profilesCol();
  const doc = await col.findOne({ name: { $regex: new RegExp(`^${escapeRegExp(name)}$`, 'i') } });
  if (!doc) return null;
  const profile = doc as any as StoredProfile;
  if (!profile.phone || profile.phone !== phone) return null;
  const stored = profile.security_questions ?? [];
  if (stored.length !== 3) return null;
  return stored.map((q) => ({ question_id: q.question_id, hint: q.hint }));
}
