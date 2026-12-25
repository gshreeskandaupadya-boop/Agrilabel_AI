import React, { useState } from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage, ProfileSummary } from '../../shared/types';
import { HazardIcon } from './Icons';
import { PinInput } from './PinInput';
import { isValidEmail, isValidIndianPhone, normalizeEmail, normalizeIndianPhone } from '../../shared/contact';
import { validateSecurityQuestionInputs } from '../../shared/securityQuestions';
import { SecurityQuestionsFields, SecurityQuestionEntry, defaultSecurityQuestionEntries } from './SecurityQuestionsFields';

/**
 * Forced profile completion after sign-in, as a 3-step wizard
 * (1 details, 2 security questions, 3 PIN) with typed values kept
 * between steps. The title and buttons stay visible while the middle
 * scrolls. There is deliberately no Later button, no close (X) button
 * and no backdrop/Escape dismissal: the only ways out are Save (with
 * the present PIN) or Log out. The server enforces the same rule.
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
  const steps: Array<'details' | 'security' | 'pin'> = needsSecurity
    ? ['details', 'security', 'pin']
    : ['details', 'pin'];
  const [stepIdx, setStepIdx] = useState(0);
  const step = steps[stepIdx];
  const [email, setEmail] = useState(profile.email ?? '');
  const [phone, setPhone] = useState(profile.phone ?? '');
  const [pin, setPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [securityQuestions, setSecurityQuestions] = useState<SecurityQuestionEntry[]>(defaultSecurityQuestionEntries());
  const [sqTouched, setSqTouched] = useState(false);
  const [sqAttempted, setSqAttempted] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const validEmail = isValidEmail(email);
  const validPhone = isValidIndianPhone(phone);
  const detailsValid = validEmail && validPhone;
  const pinsOk = !mustChangePin || (/^\d{4}$/.test(newPin) && newPin === confirmPin);
  const sqCheck = needsSecurity ? validateSecurityQuestionInputs(securityQuestions) : { ok: true as const };
  const canSave = detailsValid && pin.length === 4 && pinsOk && sqCheck.ok && !busy;

  const isLastStep = stepIdx === steps.length - 1;

  const goNext = () => {
    setErrorMsg('');
    if (step === 'security' && !sqCheck.ok) {
      setSqAttempted(true);
      return;
    }
    setStepIdx((v) => Math.min(steps.length - 1, v + 1));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isLastStep) {
      goNext();
      return;
    }
    if (!canSave) {
      if (needsSecurity && !sqCheck.ok) setSqAttempted(true);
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
      <div className="modal-card modal-card-fixed">
        <div className="modal-fixed-head">
          <h2>{p('complete_heading')}</h2>
          <p className="muted" style={{ marginTop: 0 }}>{p('complete_body')}</p>
          <p className="muted" role="status" style={{ marginTop: 0, fontWeight: 700 }}>
            {p('step_of_template').replace('{n}', String(stepIdx + 1)).replace('{total}', String(steps.length))}
          </p>
          {mustChangePin && (
            <div className="err-inline" role="alert">
              <HazardIcon size={16} />
              <span>{p('temp_pin_notice')}</span>
            </div>
          )}
        </div>

        <form onSubmit={(e) => void handleSave(e)} style={{ display: 'contents' }}>
          <div className="modal-scroll-body">
            {step === 'details' && (
              <>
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
              </>
            )}

            {step === 'security' && (
              <>
                <SecurityQuestionsFields
                  languageCode={languageCode}
                  value={securityQuestions}
                  onChange={setSecurityQuestions}
                  idPrefix="complete-sq"
                  onFieldBlur={() => setSqTouched(true)}
                />
                {(sqTouched || sqAttempted) && !sqCheck.ok && (
                  <div className="err-inline" role="alert">
                    <HazardIcon size={16} />
                    <span>{p('sq_invalid')}</span>
                  </div>
                )}
              </>
            )}

            {step === 'pin' && (
              <>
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
              </>
            )}
          </div>

          <div className="modal-fixed-foot">
            <div className="modal-actions">
              <button type="button" className="btn" onClick={onLogout} disabled={busy}>
                {p('common_logout')}
              </button>
              {stepIdx > 0 && (
                <button type="button" className="btn" onClick={() => { setErrorMsg(''); setStepIdx((v) => Math.max(0, v - 1)); }} disabled={busy}>
                  {p('back_label')}
                </button>
              )}
              {isLastStep ? (
                <button type="submit" className="btn btn-primary" disabled={!canSave}>
                  {p('complete_save_btn')}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={step === 'details' ? !detailsValid : false}
                  onClick={goNext}
                >
                  {p('common_next')}
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
