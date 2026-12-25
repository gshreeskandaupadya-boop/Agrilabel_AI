import crypto from 'node:crypto';
import type { DisplayLanguage } from '../shared/types.js';
import { isValidEmail, isValidIndianPhone, normalizeEmail, normalizeIndianPhone } from '../shared/contact.js';
import { getDb, ObjectId } from './db.js';

export const MAX_PIN_ATTEMPTS = 5;
export const LOCKOUT_SECONDS = 60;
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
    { $set: { pin_salt: saltHex, pin_hash: hashPin(nextPin, saltHex), failed_attempts: 0, locked_until: 0 } }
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
  phoneInput: unknown
): Promise<{ ok: true; profile: PublicProfile } | { ok: false; error: string; code?: string }> {
  if (!isValidProfileId(profileId)) {
    return { ok: false, error: 'Profile not found.', code: 'not_found' };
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
  input: { pin: unknown; name?: unknown; email?: unknown; phone?: unknown }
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
  await col.updateOne(
    { profile_id: profileId },
    { $set: { name, email: normalizeEmail(input.email), phone } }
  );
  const doc = await col.findOne({ profile_id: profileId });
  if (!doc) return { ok: false, error: 'Profile not found.', code: 'not_found' };
  return { ok: true, profile: toPublic(doc as any as StoredProfile) };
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
