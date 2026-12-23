import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { DisplayLanguage } from '../shared/types.js';

export const MAX_PIN_ATTEMPTS = 5;
export const LOCKOUT_SECONDS = 60;
const PBKDF2_ITERATIONS = 200_000;
const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface StoredProfile {
  profile_id: string;
  name: string;
  language: DisplayLanguage;
  pin_salt: string;
  pin_hash: string;
  failed_attempts: number;
  locked_until: number; // epoch ms
  created_at: string;
  last_scan_at: string | null;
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
}

export type VerifyPinResult =
  | { ok: true; profile: PublicProfile }
  | { ok: false; code: 'not_found' | 'invalid_pin' | 'wrong_pin' | 'locked'; message: string; remaining_attempts?: number; locked_seconds?: number };

export function isValidProfileId(id: string): boolean {
  return UUID_V4_RE.test(id);
}

function dataRoot(): string {
  return process.env.AGRILABEL_DATA_DIR || path.resolve('data');
}

function profilesFile(): string {
  return path.join(dataRoot(), 'profiles.json');
}

export function profileHistoryFile(profileId: string): string {
  if (!isValidProfileId(profileId)) {
    throw new Error('Invalid profile identifier.');
  }
  return path.join(dataRoot(), 'profiles', `${profileId}.json`);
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

function loadProfiles(): StoredProfile[] {
  const file = profilesFile();
  if (!fs.existsSync(file)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (p): p is StoredProfile =>
        p &&
        typeof p.profile_id === 'string' &&
        isValidProfileId(p.profile_id) &&
        typeof p.name === 'string' &&
        typeof p.pin_salt === 'string' &&
        typeof p.pin_hash === 'string'
    );
  } catch {
    return [];
  }
}

function saveProfiles(profiles: StoredProfile[]): void {
  const file = profilesFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(profiles, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function toPublic(p: StoredProfile): PublicProfile {
  const remainingMs = Math.max(0, (p.locked_until || 0) - Date.now());
  return {
    profile_id: p.profile_id,
    name: p.name,
    language: (['en', 'hi', 'kn'].includes(p.language) ? p.language : 'en') as DisplayLanguage,
    failed_attempts: p.failed_attempts || 0,
    locked_until: p.locked_until || 0,
    locked_seconds: Math.ceil(remainingMs / 1000),
    created_at: p.created_at,
    last_scan_at: p.last_scan_at ?? null,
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

export function listProfiles(): PublicProfile[] {
  return loadProfiles()
    .map(toPublic)
    .sort((a, b) => {
      const aTime = a.last_scan_at || a.created_at;
      const bTime = b.last_scan_at || b.created_at;
      return bTime.localeCompare(aTime);
    });
}

export function getPublicProfile(profileId: string): PublicProfile | null {
  if (!isValidProfileId(profileId)) return null;
  const found = loadProfiles().find((p) => p.profile_id === profileId);
  return found ? toPublic(found) : null;
}

export function createProfile(input: {
  name: unknown;
  pin: unknown;
  language?: unknown;
}): { ok: true; profile: PublicProfile } | { ok: false; error: string } {
  const name = String(input.name ?? '').trim().replace(/\s+/g, ' ');
  if (!name || name.length > 40) {
    return { ok: false, error: 'Enter a name between 1 and 40 characters.' };
  }
  const pin = validatePin(input.pin);
  if (!pin) {
    return { ok: false, error: 'Enter a 4-digit PIN using numbers only.' };
  }
  const profiles = loadProfiles();
  if (profiles.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
    return { ok: false, error: 'A profile with this name already exists on this device.' };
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
  };
  profiles.push(created);
  saveProfiles(profiles);
  return { ok: true, profile: toPublic(created) };
}

export function verifyProfilePin(profileId: string, rawPin: unknown): VerifyPinResult {
  if (!isValidProfileId(profileId)) {
    return { ok: false, code: 'not_found', message: 'Profile not found.' };
  }
  const pin = validatePin(rawPin);
  if (!pin) {
    return { ok: false, code: 'invalid_pin', message: 'Enter all 4 digits of your PIN.' };
  }
  const profiles = loadProfiles();
  const idx = profiles.findIndex((p) => p.profile_id === profileId);
  if (idx < 0) {
    return { ok: false, code: 'not_found', message: 'Profile not found.' };
  }

  const profile = profiles[idx];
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

  // Clear expired lockout window before checking attempt count
  if (profile.locked_until && profile.locked_until <= now) {
    profile.failed_attempts = 0;
    profile.locked_until = 0;
  }

  if (verifyHash(pin, profile.pin_salt, profile.pin_hash)) {
    profile.failed_attempts = 0;
    profile.locked_until = 0;
    profiles[idx] = profile;
    saveProfiles(profiles);
    return { ok: true, profile: toPublic(profile) };
  }

  const nextAttempts = (profile.failed_attempts || 0) + 1;
  profile.failed_attempts = nextAttempts;
  if (nextAttempts >= MAX_PIN_ATTEMPTS) {
    profile.locked_until = now + LOCKOUT_SECONDS * 1000;
    profiles[idx] = profile;
    saveProfiles(profiles);
    return {
      ok: false,
      code: 'locked',
      message: `Too many wrong tries. Wait ${LOCKOUT_SECONDS} seconds and try again.`,
      locked_seconds: LOCKOUT_SECONDS,
      remaining_attempts: 0,
    };
  }

  const remaining = MAX_PIN_ATTEMPTS - nextAttempts;
  profiles[idx] = profile;
  saveProfiles(profiles);
  return {
    ok: false,
    code: 'wrong_pin',
    message: `Wrong PIN. ${remaining} ${remaining === 1 ? 'try' : 'tries'} left.`,
    remaining_attempts: remaining,
  };
}

export function updateProfilePin(
  profileId: string,
  currentPin: unknown,
  newPin: unknown
): VerifyPinResult {
  const checked = verifyProfilePin(profileId, currentPin);
  if (!checked.ok) return checked;
  const nextPin = validatePin(newPin);
  if (!nextPin) {
    return { ok: false, code: 'invalid_pin', message: 'New PIN must be 4 digits.' };
  }
  const profiles = loadProfiles();
  const idx = profiles.findIndex((p) => p.profile_id === profileId);
  if (idx < 0) {
    return { ok: false, code: 'not_found', message: 'Profile not found.' };
  }
  const saltHex = crypto.randomBytes(16).toString('hex');
  profiles[idx] = {
    ...profiles[idx],
    pin_salt: saltHex,
    pin_hash: hashPin(nextPin, saltHex),
    failed_attempts: 0,
    locked_until: 0,
  };
  saveProfiles(profiles);
  return { ok: true, profile: toPublic(profiles[idx]) };
}

export function updateProfileLanguage(profileId: string, language: unknown): PublicProfile | null {
  if (!isValidProfileId(profileId)) return null;
  const profiles = loadProfiles();
  const idx = profiles.findIndex((p) => p.profile_id === profileId);
  if (idx < 0) return null;
  profiles[idx] = { ...profiles[idx], language: cleanLanguage(language) };
  saveProfiles(profiles);
  return toPublic(profiles[idx]);
}

export function touchProfileLastScan(profileId: string, isoDate: string | null): void {
  if (!isValidProfileId(profileId)) return;
  const profiles = loadProfiles();
  const idx = profiles.findIndex((p) => p.profile_id === profileId);
  if (idx < 0) return;
  profiles[idx] = { ...profiles[idx], last_scan_at: isoDate };
  saveProfiles(profiles);
}

export function deleteProfile(profileId: string): boolean {
  if (!isValidProfileId(profileId)) return false;
  const profiles = loadProfiles();
  const remaining = profiles.filter((p) => p.profile_id !== profileId);
  if (remaining.length === profiles.length) return false;
  saveProfiles(remaining);
  try {
    const hFile = profileHistoryFile(profileId);
    if (fs.existsSync(hFile)) fs.unlinkSync(hFile);
  } catch {
    // Ignore missing history file cleanup errors
  }
  return true;
}
