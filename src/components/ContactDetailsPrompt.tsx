import React, { useState } from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage, ProfileSummary } from '../../shared/types';
import { isValidEmail, isValidIndianPhone, normalizeEmail, normalizeIndianPhone } from '../../shared/contact';
import { HazardIcon } from './Icons';
import { ModalSheet } from './ModalSheet';

/**
 * Shown right after sign-in when an older profile has no email/phone yet.
 * "Later" dismisses it for this sign-in only — it is asked again next
 * sign-in. Saving keeps the same profile_id, so history stays linked.
 */
export const ContactDetailsPrompt: React.FC<{
  languageCode: DisplayLanguage;
  profile: ProfileSummary;
  onSaved: (profile: ProfileSummary) => void;
  onLater: () => void;
}> = ({ languageCode, profile, onSaved, onLater }) => {
  const p = (k: string) => getPhrase(k, languageCode);
  const [email, setEmail] = useState(profile.email ?? '');
  const [phone, setPhone] = useState(profile.phone ?? '');
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const validEmail = isValidEmail(email);
  const validPhone = isValidIndianPhone(phone);
  const canSubmit = validEmail && validPhone && !submitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      const resp = await fetch(`/api/profiles/${encodeURIComponent(profile.profile_id)}/contact`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalizeEmail(email), phone: normalizeIndianPhone(phone) ?? '' }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setErrorMsg(
          data.code === 'invalid_email'
            ? p('profile_email_invalid')
            : data.code === 'invalid_phone'
            ? p('profile_phone_invalid')
            : data.error || p('login_could_not_reach')
        );
        return;
      }
      onSaved(data.profile as ProfileSummary);
    } catch {
      setErrorMsg(p('login_could_not_reach'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalSheet title={p('profile_contact_prompt_title')} onClose={onLater} languageCode={languageCode}>
      <form onSubmit={(e) => void handleSubmit(e)}>
        <p className="muted" style={{ marginTop: 0 }}>
          {p('profile_contact_prompt_body')}
        </p>

        <label className="field-label" htmlFor="prompt-email" style={{ marginTop: 0 }}>
          {p('profile_email_label')}
        </label>
        <input
          id="prompt-email"
          type="email"
          className="text-input"
          autoComplete="email"
          placeholder={p('profile_email_placeholder')}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        {email.trim() && !validEmail && (
          <div className="err-inline" role="alert">
            <HazardIcon size={16} />
            <span>{p('profile_email_invalid')}</span>
          </div>
        )}

        <label className="field-label" htmlFor="prompt-phone">
          {p('profile_phone_label')}
        </label>
        <input
          id="prompt-phone"
          type="tel"
          className="text-input"
          autoComplete="tel"
          inputMode="tel"
          placeholder={p('profile_phone_placeholder')}
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          required
        />
        {phone.trim() && !validPhone && (
          <div className="err-inline" role="alert">
            <HazardIcon size={16} />
            <span>{p('profile_phone_invalid')}</span>
          </div>
        )}

        <small style={{ marginTop: '0.65rem' }}>{p('profile_contact_why_note')}</small>

        {errorMsg && (
          <div className="err-inline" role="alert">
            <HazardIcon size={16} />
            <span>{errorMsg}</span>
          </div>
        )}

        <div className="btn-stack" style={{ marginTop: '0.75rem' }}>
          <button type="submit" className="btn btn-primary btn-wide" disabled={!canSubmit}>
            {p('profile_add_both_btn')}
          </button>
          <button type="button" className="btn btn-wide" onClick={onLater}>
            {p('common_later')}
          </button>
        </div>
      </form>
    </ModalSheet>
  );
};
