import React, { useEffect, useState } from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage, ProfileSummary } from '../../shared/types';
import { HazardIcon, LockIcon, LogoMark } from './Icons';
import { PinInput } from './PinInput';
import { isValidEmail, isValidIndianPhone, normalizeEmail, normalizeIndianPhone } from '../../shared/contact';
import { SafetyBanner } from './SafetyBanner';
import { RecoverPinScreen } from './RecoverPinScreen';
import { SecurityQuestionsFields, SecurityQuestionEntry, defaultSecurityQuestionEntries } from './SecurityQuestionsFields';
import { validateSecurityQuestionInputs } from '../../shared/securityQuestions';

const LANG_OPTIONS: Array<{ code: DisplayLanguage; label: string }> = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'हिन्दी' },
  { code: 'kn', label: 'ಕನ್ನಡ' },
];

const LAST_NAME_KEY = 'agrilabel_last_name_v1';

export const WelcomeScreen: React.FC<{
  languageCode: DisplayLanguage;
  onChangeLanguage: (lang: DisplayLanguage) => void;
  onContinue: () => void;
}> = ({ languageCode, onChangeLanguage, onContinue }) => (
  <div className="gate-shell">
    <SafetyBanner languageCode={languageCode} />
    <div className="gate-center">
      <div className="gate-panel">
        <div className="gate-logo">
          <LogoMark size={38} />
        </div>
        <h1>{getPhrase('app_title', languageCode)}</h1>
        <p className="lead">{getPhrase('welcome_purpose', languageCode)}</p>

        <span className="field-label">{getPhrase('welcome_choose_lang', languageCode)}</span>
        <div className="seg" role="group" aria-label={getPhrase('welcome_choose_lang', languageCode)}>
          {LANG_OPTIONS.map((opt) => (
            <button
              key={opt.code}
              type="button"
              className={languageCode === opt.code ? 'active' : ''}
              aria-pressed={languageCode === opt.code}
              onClick={() => onChangeLanguage(opt.code)}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <small style={{ marginTop: '0.6rem', marginBottom: '1.1rem' }}>
          {getPhrase('welcome_review_note', languageCode)}
        </small>

        <button type="button" className="btn btn-primary btn-wide" onClick={onContinue}>
          {getPhrase('welcome_continue', languageCode)}
        </button>
        <small className="center-text" style={{ marginTop: '0.75rem' }}>
          {getPhrase('welcome_footer', languageCode)}
        </small>
      </div>
    </div>
  </div>
);

export const LoginScreen: React.FC<{
  languageCode: DisplayLanguage;
  onSignedIn: (profile: ProfileSummary) => void;
  onGuest: () => void;
  onGoCreate: () => void;
  onAdminSignedIn: (admin: { username: string; role: string }) => void;
}> = ({ languageCode, onSignedIn, onGuest, onGoCreate, onAdminSignedIn }) => {
  const p = (k: string) => getPhrase(k, languageCode);
  const [recovering, setRecovering] = useState(false);
  // Private sign-in: name + PIN only. The last-used name is remembered on
  // this device only (localStorage), never sent anywhere else.
  const [name, setName] = useState<string>(() => {
    try {
      return window.localStorage.getItem(LAST_NAME_KEY) || '';
    } catch {
      return '';
    }
  });
  const [pin, setPin] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [lockedSecs, setLockedSecs] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [showAdmin, setShowAdmin] = useState(false);
  const [adminUsername, setAdminUsername] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminError, setAdminError] = useState('');
  const [adminBusy, setAdminBusy] = useState(false);

  useEffect(() => {
    if (lockedSecs <= 0) return;
    const t = window.setInterval(() => {
      setLockedSecs((s) => (s > 1 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(t);
  }, [lockedSecs]);

  const submitPin = async (pinValue: string) => {
    const trimmedName = name.trim();
    if (!trimmedName || pinValue.length !== 4 || submitting || lockedSecs > 0) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      const resp = await fetch('/api/profiles/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmedName, pin: pinValue }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setPin('');
        if (data.code === 'rate_limited') {
          setErrorMsg(p('login_rate_limited'));
        } else if (data.code === 'locked') {
          if (typeof data.locked_seconds === 'number' && data.locked_seconds > 0) {
            setLockedSecs(data.locked_seconds);
          }
          setErrorMsg(p('login_wrong_name_or_pin'));
        } else {
          setErrorMsg(p('login_wrong_name_or_pin'));
        }
        return;
      }
      try {
        window.localStorage.setItem(LAST_NAME_KEY, trimmedName);
      } catch {
        // Ignore storage errors
      }
      onSignedIn(data.profile as ProfileSummary);
    } catch {
      setErrorMsg(p('login_could_not_reach'));
    } finally {
      setSubmitting(false);
    }
  };

  const submitAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (adminBusy || !adminUsername.trim() || !adminPassword) return;
    setAdminBusy(true);
    setAdminError('');
    try {
      const resp = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: adminUsername.trim(), password: adminPassword }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setAdminError(p('admin_invalid_credentials'));
        return;
      }
      const admin = (data as { admin?: { username: string; role: string } }).admin;
      if (admin) onAdminSignedIn(admin);
    } catch {
      setAdminError(p('login_could_not_reach'));
    } finally {
      setAdminPassword('');
      setAdminBusy(false);
    }
  };


  if (recovering) {
    return <RecoverPinScreen languageCode={languageCode} onBack={() => setRecovering(false)} />;
  }
  return (
    <div className="gate-shell">
      <SafetyBanner languageCode={languageCode} />
      <div className="gate-center">
        <div className="gate-panel">
          <div className="brand" style={{ padding: 0, marginBottom: '0.85rem' }}>
            <LogoMark size={26} />
            <span>{p('app_title')}</span>
          </div>
          <h1>{p('login_heading')}</h1>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitPin(pin);
            }}
            style={{ marginTop: '0.8rem' }}
          >
            <label className="field-label" htmlFor="login-name" style={{ marginTop: 0 }}>
              {p('create_profile_name')}
            </label>
            <input
              id="login-name"
              type="text"
              className="text-input"
              autoComplete="username"
              value={name}
              disabled={submitting}
              onChange={(e) => {
                setName(e.target.value);
                if (errorMsg) setErrorMsg('');
              }}
            />

            <label className="field-label" htmlFor="login-pin-0" style={{ marginTop: '0.7rem' }}>
              {p('login_pin_label')}
            </label>
            <PinInput
              idPrefix="login-pin"
              languageCode={languageCode}
              value={pin}
              error={Boolean(errorMsg)}
              disabled={submitting || lockedSecs > 0}
              onChange={(next) => {
                setPin(next);
                if (errorMsg && next.length > 0 && lockedSecs <= 0) setErrorMsg('');
              }}
            />

            {(errorMsg || lockedSecs > 0) && (
              <div className="err-inline" role="alert">
                <HazardIcon size={16} />
                <span>
                  {lockedSecs > 0
                    ? p('login_locked_template').replace('{seconds}', String(lockedSecs))
                    : errorMsg}
                </span>
              </div>
            )}

            <button
              type="submit"
              className="btn btn-primary btn-wide"
              disabled={!name.trim() || pin.length !== 4 || submitting || lockedSecs > 0}
            >
              <LockIcon size={16} />
              <span>{submitting ? p('login_signing_in') : p('login_sign_in')}</span>
            </button>

            <div className="center-text" style={{ marginTop: '0.5rem' }}>
              <button type="button" className="link-btn" onClick={() => setRecovering(true)}>
                {p('login_forgot_pin')}
              </button>
            </div>
          </form>

          <div className="btn-stack" style={{ marginTop: '0.85rem' }}>
            <button type="button" className="btn btn-wide" onClick={onGuest}>
              {p('login_guest')}
            </button>
            <small className="center-text">{p('login_guest_note')}</small>
            <div className="center-text" style={{ marginTop: '0.2rem' }}>
              <button type="button" className="link-btn" onClick={onGoCreate}>
                {p('login_create_profile')}
              </button>
            </div>
            <div className="center-text" style={{ marginTop: '0.2rem' }}>
              <button
                type="button"
                className="link-btn"
                aria-expanded={showAdmin}
                onClick={() => {
                  setShowAdmin((v) => !v);
                  setAdminError('');
                }}
              >
                {p('admin_sign_in')}
              </button>
            </div>
            {showAdmin && (
              <form onSubmit={(e) => void submitAdmin(e)} style={{ marginTop: '0.5rem', textAlign: 'left' }}>
                <label className="field-label" htmlFor="admin-username">
                  {p('admin_username')}
                </label>
                <input
                  id="admin-username"
                  type="text"
                  className="text-input"
                  autoComplete="username"
                  value={adminUsername}
                  onChange={(e) => setAdminUsername(e.target.value)}
                  required
                />
                <label className="field-label" htmlFor="admin-password">
                  {p('admin_password')}
                </label>
                <input
                  id="admin-password"
                  type="password"
                  className="text-input"
                  autoComplete="current-password"
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  required
                />
                {adminError && (
                  <div className="err-inline" role="alert">
                    <HazardIcon size={16} />
                    <span>{adminError}</span>
                  </div>
                )}
                <button
                  type="submit"
                  className="btn btn-wide form-actions"
                  disabled={adminBusy || !adminUsername.trim() || !adminPassword}
                >
                  {adminBusy ? p('login_signing_in') : p('admin_sign_in')}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export const CreateProfileScreen: React.FC<{
  languageCode: DisplayLanguage;
  onCreated: (profile: ProfileSummary) => void;
  onBack: () => void;
}> = ({ languageCode, onCreated, onBack }) => {
  const p = (k: string) => getPhrase(k, languageCode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [lang, setLang] = useState<DisplayLanguage>(languageCode);
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [securityQuestions, setSecurityQuestions] = useState<SecurityQuestionEntry[]>(defaultSecurityQuestionEntries());
  const [step, setStep] = useState(1);
  const [sqTouched, setSqTouched] = useState(false);
  const [sqAttempted, setSqAttempted] = useState(false);

  const validName = name.trim().length >= 1 && name.trim().length <= 40;
  const validEmail = isValidEmail(email);
  const validPhone = isValidIndianPhone(phone);
  const pinsMatch = /^\d{4}$/.test(pin) && pin === confirmPin;
  const sqValid = validateSecurityQuestionInputs(securityQuestions).ok;
  const canSubmit = validName && validEmail && validPhone && pinsMatch && sqValid && !submitting;

  const step1Valid = validName && validEmail && validPhone;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    // Enter key moves through the wizard instead of submitting early.
    if (step === 1) {
      if (step1Valid) setStep(2);
      return;
    }
    if (step === 2) {
      if (sqValid) setStep(3);
      else setSqAttempted(true);
      return;
    }
    if (!canSubmit) {
      setSqAttempted(true);
      return;
    }
    setSubmitting(true);
    setErrorMsg('');
    try {
      const resp = await fetch('/api/profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), email: normalizeEmail(email), phone: normalizeIndianPhone(phone) ?? '', pin, language: lang, security_questions: securityQuestions }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setErrorMsg(
          data.code === 'name_taken'
            ? p('create_name_taken')
            : data.code === 'invalid_email'
            ? p('profile_email_invalid')
            : data.code === 'invalid_phone'
            ? p('profile_phone_invalid')
            : data.code === 'invalid_security_questions' || data.code === 'invalid_security_answer' || data.code === 'invalid_security_hint' || data.code === 'hint_contains_answer'
            ? p('sq_invalid')
            : data.code === 'rate_limited'
            ? p('login_rate_limited')
            : data.error || p('login_could_not_create')
        );
        return;
      }
      onCreated(data.profile as ProfileSummary);
    } catch {
      setErrorMsg(p('login_could_not_reach_short'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="gate-shell">
      <SafetyBanner languageCode={languageCode} />
      <div className="gate-center">
        <form className="gate-panel" onSubmit={(e) => void handleSubmit(e)}>
          <h1>{p('create_profile_heading')}</h1>
          <p className="muted">{p('create_profile_note')}</p>
          <p className="muted" role="status" style={{ marginTop: 0, fontWeight: 700 }}>
            {p('step_of_template').replace('{n}', String(step)).replace('{total}', '3')}
          </p>

          {step === 1 && (
            <>
              <label className="field-label" htmlFor="new-profile-name">
                {p('create_profile_name')}
              </label>
              <input
                id="new-profile-name"
                type="text"
                className="text-input"
                maxLength={40}
                placeholder={p('create_name_placeholder')}
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />

              <label className="field-label" htmlFor="new-profile-email">
                {p('profile_email_label')}
              </label>
              <input
                id="new-profile-email"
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

              <label className="field-label" htmlFor="new-profile-phone">
                {p('profile_phone_label')}
              </label>
              <input
                id="new-profile-phone"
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

              <span className="field-label">{p('create_profile_lang')}</span>
              <div className="seg" role="group" aria-label={p('create_profile_lang')}>
                {LANG_OPTIONS.map((opt) => (
                  <button
                    key={opt.code}
                    type="button"
                    className={lang === opt.code ? 'active' : ''}
                    aria-pressed={lang === opt.code}
                    onClick={() => setLang(opt.code)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <SecurityQuestionsFields
                languageCode={languageCode}
                value={securityQuestions}
                onChange={setSecurityQuestions}
                idPrefix="create-sq"
                onFieldBlur={() => setSqTouched(true)}
              />
              {(sqTouched || sqAttempted) && !sqValid && (
                <div className="err-inline" role="alert">
                  <HazardIcon size={16} />
                  <span>{p('sq_invalid')}</span>
                </div>
              )}
            </>
          )}

          {step === 3 && (
            <>
              <label className="field-label" htmlFor="new-pin-0">
                {p('create_profile_pin')}
              </label>
              <PinInput idPrefix="new-pin" value={pin} onChange={setPin} ariaLabelPrefix={p('create_new_pin_digit')} languageCode={languageCode} />

              <label className="field-label" htmlFor="confirm-pin-0">
                {p('create_profile_pin_confirm')}
              </label>
              <PinInput
                idPrefix="confirm-pin"
                value={confirmPin}
                error={confirmPin.length === 4 && pin !== confirmPin}
                onChange={setConfirmPin}
                ariaLabelPrefix={p('create_confirm_pin_digit')}
                languageCode={languageCode}
              />

              {confirmPin.length === 4 && pin !== confirmPin && (
                <div className="err-inline" role="alert">
                  <HazardIcon size={16} />
                  <span>{p('create_pins_not_match')}</span>
                </div>
              )}

              <small style={{ marginTop: '0.65rem', marginBottom: '0.9rem' }}>
                {p('create_profile_encrypt_note')}
              </small>

              {errorMsg && (
                <div className="err-inline" role="alert">
                  <HazardIcon size={16} />
                  <span>{errorMsg}</span>
                </div>
              )}
            </>
          )}

          <div className="modal-actions">
            {step === 1 ? (
              <button type="button" className="btn" onClick={onBack}>
                {p('back_label')}
              </button>
            ) : (
              <button type="button" className="btn" onClick={() => setStep((v) => Math.max(1, v - 1))}>
                {p('back_label')}
              </button>
            )}
            {step < 3 ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={step === 1 ? !step1Valid : false}
                onClick={() => {
                  if (step === 2 && !sqValid) {
                    setSqAttempted(true);
                    return;
                  }
                  setStep((v) => Math.min(3, v + 1));
                }}
              >
                {p('common_next')}
              </button>
            ) : (
              <button type="submit" className="btn btn-primary" disabled={!canSubmit}>
                {submitting ? p('create_creating') : p('create_profile_submit')}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};

export const ClosedSessionScreen: React.FC<{
  languageCode: DisplayLanguage;
  wasGuest: boolean;
  onSignInAgain: () => void;
}> = ({ languageCode, wasGuest, onSignInAgain }) => (
  <div className="gate-shell">
    <SafetyBanner languageCode={languageCode} />
    <div className="gate-center">
      <div className="gate-panel">
        <div className="gate-logo">
          <LogoMark size={38} />
        </div>
        <h1>{getPhrase('closed_heading', languageCode)}</h1>

        <ul className="prog-list" style={{ marginTop: '1rem' }}>
          <li className="done">{getPhrase('closed_photos_cleared', languageCode)}</li>
          <li className="done">{getPhrase('closed_questions_cleared', languageCode)}</li>
          <li className="done">
            {wasGuest
              ? getPhrase('closed_guest_erased', languageCode)
              : getPhrase('closed_saved_stay', languageCode)}
          </li>
        </ul>

        <div className="alert-amber">
          <strong>{getPhrase('closed_before_spray', languageCode)}</strong>
          <p style={{ margin: 0 }}>{getPhrase('closed_advice', languageCode)}</p>
        </div>

        <button type="button" className="btn btn-primary btn-wide" onClick={onSignInAgain}>
          {getPhrase('closed_sign_in_again', languageCode)}
        </button>
        <small className="center-text" style={{ marginTop: '0.65rem' }}>
          {getPhrase('closed_tab_note', languageCode)}
        </small>
      </div>
    </div>
  </div>
);
