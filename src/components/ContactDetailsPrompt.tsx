import React, { useState } from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage, ProfileSummary } from '../../shared/types';
import { HazardIcon } from './Icons';
import { PinInput } from './PinInput';
import { isValidEmail, isValidIndianPhone, normalizeEmail, normalizeIndianPhone } from '../../shared/contact';
import { validateSecurityQuestionInputs } from '../../shared/securityQuestions';
import { SecurityQuestionsFields, SecurityQuestionEntry, defaultSecurityQuestionEntries } from './SecurityQuestionsFields';

/**
 * Forced profile completion after sign-in. Shown when the profile is
 * missing email/phone/security questions, or when an admin-issued
 * temporary PIN must be changed. There is deliberately no Later button,
 * no close (X) button and no backdrop/Escape dismissal: the only ways
 * out are Save (with the present PIN) or Log out. The server enforces
 * the same rule, so other app features stay blocked until completion.
 */
export const ContactDetailsPrompt: React.FC<{
  languageCode: DisplayLanguage;
  profile: ProfileSummary;
  onSaved: (updated: ProfileSummary) => void;
  onLogout: () => void;
}> = ({ languageCode, profile, onSaved, onLogout }) => {
  const p = (k: string) => getPhrase(k, languageCode);
  const needsSecurity = !profile.has_security_questions;
  const mustChangePin = Boolean(profile.must_change_pin);
  const [email, setEmail] = useState(profile.email ?? '');
  const [phone, setPhone] = useState(profile.phone ?? '');
  const [pin, setPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [securityQuestions, setSecurityQuestions] = useState<SecurityQuestionEntry[]>(defaultSecurityQuestionEntries());
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const validEmail = isValidEmail(email);
  const validPhone = isValidIndianPhone(phone);
  const pinsOk = !mustChangePin || (/^\d{4}$/.test(newPin) && newPin === confirmPin);
  const sqCheck = needsSecurity ? validateSecurityQuestionInputs(securityQuestions) : { ok: true as const };
  const canSave = validEmail && validPhone && pin.length === 4 && pinsOk && sqCheck.ok && !busy;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) {
      if (needsSecurity && !sqCheck.ok) setErrorMsg(p('sq_invalid'));
      return;
    }
    setBusy(true);
    setErrorMsg('');
    try {
      let effectivePin = pin;
      let latest: ProfileSummary | null = null;

      if (mustChangePin) {
        const pinResp = await fetch(`/api/profiles/${encodeURIComponent(profile.profile_id)}/pin`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ current_pin: pin, new_pin: newPin }),
        });
        const pinData = await pinResp.json().catch(() => ({}));
        if (!pinResp.ok) {
          setErrorMsg(pinData.error || p('settings_could_not_update_pin'));
          return;
        }
        latest = pinData.profile as ProfileSummary;
        effectivePin = newPin;
      }

      const contactResp = await fetch(`/api/profiles/${encodeURIComponent(profile.profile_id)}/contact`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalizeEmail(email), phone: normalizeIndianPhone(phone) ?? '', pin: effectivePin }),
      });
      const contactData = await contactResp.json().catch(() => ({}));
      if (!contactResp.ok) {
        setErrorMsg(contactData.error || p('settings_could_not_update_pin'));
        return;
      }
      latest = contactData.profile as ProfileSummary;

      if (needsSecurity) {
        const sqResp = await fetch(`/api/profiles/${encodeURIComponent(profile.profile_id)}/security-questions`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin: effectivePin, security_questions: securityQuestions }),
        });
        const sqData = await sqResp.json().catch(() => ({}));
        if (!sqResp.ok) {
          setErrorMsg(sqData.code?.startsWith('invalid_') || sqData.code === 'hint_contains_answer' ? p('sq_invalid') : sqData.error || p('sq_invalid'));
          return;
        }
        latest = sqData.profile as ProfileSummary;
      }

      if (latest) onSaved(latest);
    } catch {
      setErrorMsg(p('login_could_not_reach_short'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={p('complete_heading')}>
      <div className="modal-card">
        <h2>{p('complete_heading')}</h2>
        <p className="muted">{p('complete_body')}</p>
        {mustChangePin && (
          <div className="err-inline" role="alert">
            <HazardIcon size={16} />
            <span>{p('temp_pin_notice')}</span>
          </div>
        )}

        <form onSubmit={(e) => void handleSave(e)}>
          <label className="field-label" htmlFor="complete-email">
            {p('profile_email_label')}
          </label>
          <input
            id="complete-email"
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

          <label className="field-label" htmlFor="complete-phone">
            {p('profile_phone_label')}
          </label>
          <input
            id="complete-phone"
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

          {needsSecurity && (
            <SecurityQuestionsFields
              languageCode={languageCode}
              value={securityQuestions}
              onChange={setSecurityQuestions}
              idPrefix="complete-sq"
            />
          )}

          <label className="field-label" htmlFor="complete-pin-0">
            {mustChangePin ? p('settings_current_pin') : p('create_profile_pin')}
          </label>
          <PinInput idPrefix="complete-pin" value={pin} onChange={setPin} ariaLabelPrefix={p('create_new_pin_digit')} languageCode={languageCode} />

          {mustChangePin && (
            <>
              <label className="field-label" htmlFor="complete-new-pin-0">
                {p('create_profile_pin')}
              </label>
              <PinInput idPrefix="complete-new-pin" value={newPin} onChange={setNewPin} ariaLabelPrefix={p('create_new_pin_digit')} languageCode={languageCode} />
              <label className="field-label" htmlFor="complete-confirm-pin-0">
                {p('create_profile_pin_confirm')}
              </label>
              <PinInput
                idPrefix="complete-confirm-pin"
                value={confirmPin}
                error={confirmPin.length === 4 && newPin !== confirmPin}
                onChange={setConfirmPin}
                ariaLabelPrefix={p('create_confirm_pin_digit')}
                languageCode={languageCode}
              />
              {confirmPin.length === 4 && newPin !== confirmPin && (
                <div className="err-inline" role="alert">
                  <HazardIcon size={16} />
                  <span>{p('create_pins_not_match')}</span>
                </div>
              )}
            </>
          )}

          {errorMsg && (
            <div className="err-inline" role="alert">
              <HazardIcon size={16} />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="modal-actions">
            <button type="button" className="btn" onClick={onLogout} disabled={busy}>
              {p('common_logout')}
            </button>
            <button type="submit" className="btn btn-primary" disabled={!canSave}>
              {p('complete_save_btn')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
