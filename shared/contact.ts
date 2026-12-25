/**
 * Shared email / Indian mobile validation used identically by the browser
 * forms and the server. Validation is format-only: nothing here verifies
 * that an address or number belongs to the user (no OTP service).
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function normalizeEmail(value: unknown): string {
  return String(value ?? '').trim().toLowerCase();
}

export function isValidEmail(value: unknown): boolean {
  const email = normalizeEmail(value);
  if (!email || email.length > 254) return false;
  const local = email.split('@')[0] ?? '';
  if (!local || local.length > 64) return false;
  return EMAIL_RE.test(email);
}

/**
 * Normalise an Indian mobile number to its 10-digit form.
 * Accepts optional +91 / 91 / 0 prefixes and separators, then requires a
 * 10-digit Indian mobile number (starting 6-9). Returns null when invalid.
 */
export function normalizeIndianPhone(value: unknown): string | null {
  let digits = String(value ?? '').replace(/[\s\-().]/g, '');
  if (digits.startsWith('+')) digits = digits.slice(1);
  if (!/^\d+$/.test(digits)) return null;
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

export function isValidIndianPhone(value: unknown): boolean {
  return normalizeIndianPhone(value) !== null;
}
