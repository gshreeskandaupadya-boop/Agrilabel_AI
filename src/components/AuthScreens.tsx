import React, { useEffect, useState } from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage, ProfileSummary } from '../../shared/types';
import { formatProfileDate } from '../utils/resultPresentation';
import { HazardIcon, LockIcon, LogoMark, UserIcon } from './Icons';
import { PinInput } from './PinInput';
import { SafetyBanner } from './SafetyBanner';

const LANG_OPTIONS: Array<{ code: DisplayLanguage; label: string }> = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'हिन्दी' },
  { code: 'kn', label: 'ಕನ್ನಡ' },
];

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
  profiles: ProfileSummary[];
  loading: boolean;
  onSignedIn: (profile: ProfileSummary) => void;
  onGuest: () => void;
  onGoCreate: () => void;
  onRefreshProfiles: () => Promise<void>;
  onAdminSignedIn: (admin: { username: string; role: string }) => void;
}> = ({
  languageCode,
  profiles,
  loading,
  onSignedIn,
  onGuest,
  onGoCreate,
  onRefreshProfiles,
  onAdminSignedIn,
}) => {
  const p = (k: string) => getPhrase(k, languageCode);
  const [selectedId, setSelectedId] = useState<string>(profiles[0]?.profile_id || '');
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
    if (!selectedId && profiles.length > 0) {
      setSelectedId(profiles[0].profile_id);
    } else if (selectedId && !profiles.some((p) => p.profile_id === selectedId)) {
      setSelectedId(profiles[0]?.profile_id || '');
    }
  }, [profiles, selectedId]);

  const selectedProfile = profiles.find((p) => p.profile_id === selectedId) || null;

  useEffect(() => {
    if (!selectedProfile) {
      setLockedSecs(0);
      return;
    }
    const rem = Math.max(0, Math.ceil(((selectedProfile.locked_until || 0) - Date.now()) / 1000));
    setLockedSecs(rem);
  }, [selectedProfile]);

  useEffect(() => {
    if (lockedSecs <= 0) return;
    const t = window.setInterval(() => {
      setLockedSecs((s) => (s > 1 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(t);
  }, [lockedSecs]);

  const submitPin = async (pinValue: string) => {
    if (!selectedId || pinValue.length !== 4 || submitting || lockedSecs > 0) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      const resp = await fetch('/api/profiles/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile_id: selectedId, pin: pinValue }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setPin('');
        setErrorMsg(data.error || p('login_wrong_pin'));
        if (typeof data.locked_seconds === 'number' && data.locked_seconds > 0) {
          setLockedSecs(data.locked_seconds);
        }
        await onRefreshProfiles();
        return;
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

          {loading ? (
            <p className="muted">{p('login_loading')}</p>
          ) : profiles.length === 0 ? (
            <div className="alert-slate">{p('login_no_profiles')}</div>
          ) : (
            <div role="radiogroup" aria-label={p('login_local_profiles')} style={{ marginTop: '0.65rem' }}>
              {profiles.map((p) => {
                const isSel = p.profile_id === selectedId;
                return (
                  <button
                    key={p.profile_id}
                    type="button"
                    role="radio"
                    aria-checked={isSel}
                    className={`profile-row${isSel ? ' selected' : ''}`}
                    onClick={() => {
                      setSelectedId(p.profile_id);
                      setPin('');
                      setErrorMsg('');
                    }}
                  >
                    <span className="avatar" aria-hidden="true">
                      <UserIcon size={18} />
                    </span>
                    <span style={{ flex: 1 }}>
                      <strong>{p.name}</strong>
                      <small>{formatProfileDate(p.last_scan_at)}</small>
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {selectedProfile && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitPin(pin);
              }}
              style={{ marginTop: '0.8rem' }}
            >
              <label className="field-label" htmlFor="login-pin-0" style={{ marginTop: 0 }}>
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
                disabled={pin.length !== 4 || submitting || lockedSecs > 0}
                style={{ marginTop: '0.5rem' }}
              >
                <LockIcon size={16} />
                <span>{submitting ? p('login_signing_in') : p('login_sign_in')}</span>
              </button>

              {errorMsg && (
                <small style={{ marginTop: '0.5rem' }}>{p('login_forgot_pin')}</small>
              )}
            </form>
          )}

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
                  className="btn btn-wide"
                  disabled={adminBusy || !adminUsername.trim() || !adminPassword}
                  style={{ marginTop: '0.5rem' }}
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
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [lang, setLang] = useState<DisplayLanguage>(languageCode);
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const validName = name.trim().length >= 1 && name.trim().length <= 40;
  const pinsMatch = /^\d{4}$/.test(pin) && pin === confirmPin;
  const canSubmit = validName && pinsMatch && !submitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      const resp = await fetch('/api/profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), pin, language: lang }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        setErrorMsg(data.error || p('login_could_not_create'));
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

          <small style={{ marginTop: '0.65rem', marginBottom: '0.9rem' }}>
            {p('create_profile_encrypt_note')}
          </small>

          {errorMsg && (
            <div className="err-inline" role="alert">
              <HazardIcon size={16} />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="btn-stack">
            <button type="submit" className="btn btn-primary btn-wide" disabled={!canSubmit}>
              {submitting ? p('create_creating') : p('create_profile_submit')}
            </button>
            <button type="button" className="btn btn-wide" onClick={onBack}>
              {p('back_label')}
            </button>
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
