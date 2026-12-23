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
        <p className="lead">
          Read a pesticide or fertilizer label clearly, on your own device.
        </p>

        <span className="field-label">Choose your language</span>
        <div className="seg" role="group" aria-label="Choose your language">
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
          Hindi and Kannada wording is still waiting for native-speaker review. Printed label text is shown as printed, never translated.
        </small>

        <button type="button" className="btn btn-primary btn-wide" onClick={onContinue}>
          Continue
        </button>
        <small className="center-text" style={{ marginTop: '0.75rem' }}>
          Works without internet. No fees.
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
}> = ({
  languageCode,
  profiles,
  loading,
  onSignedIn,
  onGuest,
  onGoCreate,
  onRefreshProfiles,
}) => {
  const [selectedId, setSelectedId] = useState<string>(profiles[0]?.profile_id || '');
  const [pin, setPin] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [lockedSecs, setLockedSecs] = useState(0);
  const [submitting, setSubmitting] = useState(false);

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
        setErrorMsg(data.error || 'Wrong PIN.');
        if (typeof data.locked_seconds === 'number' && data.locked_seconds > 0) {
          setLockedSecs(data.locked_seconds);
        }
        await onRefreshProfiles();
        return;
      }
      onSignedIn(data.profile as ProfileSummary);
    } catch {
      setErrorMsg('Could not reach the local server. Try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="gate-shell">
      <SafetyBanner languageCode={languageCode} />
      <div className="gate-center">
        <div className="gate-panel">
          <div className="brand" style={{ padding: 0, marginBottom: '0.85rem' }}>
            <LogoMark size={26} />
            <span>AgriLabel AI</span>
          </div>
          <h1>Who is using this device?</h1>

          {loading ? (
            <p className="muted">Loading local profiles...</p>
          ) : profiles.length === 0 ? (
            <div className="alert-slate">
              No profiles on this device yet. Create a local profile to save reports, or continue as guest.
            </div>
          ) : (
            <div role="radiogroup" aria-label="Local profiles" style={{ marginTop: '0.65rem' }}>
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
                Enter 4-digit PIN
              </label>
              <PinInput
                idPrefix="login-pin"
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
                      ? `Too many wrong tries. Wait ${lockedSecs} seconds and try again.`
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
                <span>{submitting ? 'Signing in...' : 'Sign in'}</span>
              </button>

              {errorMsg && (
                <small style={{ marginTop: '0.5rem' }}>
                  Forgot the PIN? Create a new profile. Old reports of this profile stay locked until you delete it.
                </small>
              )}
            </form>
          )}

          <div className="btn-stack" style={{ marginTop: '0.85rem' }}>
            <button type="button" className="btn btn-wide" onClick={onGuest}>
              Continue as guest
            </button>
            <small className="center-text">
              Guest scans are erased when you end the session.
            </small>
            <div className="center-text" style={{ marginTop: '0.2rem' }}>
              <button type="button" className="link-btn" onClick={onGoCreate}>
                Create a new profile
              </button>
            </div>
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
        setErrorMsg(data.error || 'Could not create profile.');
        return;
      }
      onCreated(data.profile as ProfileSummary);
    } catch {
      setErrorMsg('Could not reach the local server.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="gate-shell">
      <SafetyBanner languageCode={languageCode} />
      <div className="gate-center">
        <form className="gate-panel" onSubmit={(e) => void handleSubmit(e)}>
          <h1>Create a profile</h1>
          <p className="muted">
            The profile stays on this device only. No phone number or email is needed.
          </p>

          <label className="field-label" htmlFor="new-profile-name">
            Name
          </label>
          <input
            id="new-profile-name"
            type="text"
            className="text-input"
            maxLength={40}
            placeholder="e.g. Ramesh"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />

          <label className="field-label" htmlFor="new-pin-0">
            4-digit PIN
          </label>
          <PinInput idPrefix="new-pin" value={pin} onChange={setPin} ariaLabelPrefix="New PIN digit" />

          <label className="field-label" htmlFor="confirm-pin-0">
            Type PIN again
          </label>
          <PinInput
            idPrefix="confirm-pin"
            value={confirmPin}
            error={confirmPin.length === 4 && pin !== confirmPin}
            onChange={setConfirmPin}
            ariaLabelPrefix="Confirm PIN digit"
          />

          {confirmPin.length === 4 && pin !== confirmPin && (
            <div className="err-inline" role="alert">
              <HazardIcon size={16} />
              <span>PINs do not match yet.</span>
            </div>
          )}

          <span className="field-label">Language</span>
          <div className="seg" role="group" aria-label="Profile language">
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
            The PIN separates saved reports between users. It does not encrypt them.
          </small>

          {errorMsg && (
            <div className="err-inline" role="alert">
              <HazardIcon size={16} />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="btn-stack">
            <button type="submit" className="btn btn-primary btn-wide" disabled={!canSubmit}>
              {submitting ? 'Creating...' : 'Create profile'}
            </button>
            <button type="button" className="btn btn-wide" onClick={onBack}>
              Back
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
        <h1>Session ended</h1>

        <ul className="prog-list" style={{ marginTop: '1rem' }}>
          <li className="done">Photos cleared. They were never saved.</li>
          <li className="done">Questions and audio cleared.</li>
          <li className="done">
            {wasGuest
              ? 'Guest reports were erased from memory.'
              : 'Saved reports stay in your profile on this device.'}
          </li>
        </ul>

        <div className="alert-amber">
          <strong>Before you spray</strong>
          <p style={{ margin: 0 }}>
            Read the printed label again, wear the protection it names, and ask an agri officer if anything is unclear.
          </p>
        </div>

        <button type="button" className="btn btn-primary btn-wide" onClick={onSignInAgain}>
          Sign in again
        </button>
        <small className="center-text" style={{ marginTop: '0.65rem' }}>
          You can now close this tab.
        </small>
      </div>
    </div>
  </div>
);
