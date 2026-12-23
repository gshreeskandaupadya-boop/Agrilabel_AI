import React, { useState } from 'react';
import { DisplayLanguage, OCRDiagnostic, ProfileSummary } from '../../shared/types';
import { TtsDiagnostics } from '../utils/tts';
import { AIConnection } from './AIConnection';
import { HazardIcon, HelpIcon, LogoutIcon } from './Icons';
import { ModalSheet } from './ModalSheet';
import { PinInput } from './PinInput';

export type TextScale = '100' | '115' | '130';

interface SettingsPageProps {
  languageCode: DisplayLanguage;
  textScale: TextScale;
  ocrLangs: string[];
  readAloudRate: number;
  profile: ProfileSummary | null;
  diagnostic: OCRDiagnostic | null;
  ttsDiag: TtsDiagnostics;
  onChangeLanguage: (lang: DisplayLanguage) => void;
  onChangeTextScale: (scale: TextScale) => void;
  onToggleOcrLang: (lang: string) => void;
  onChangeReadAloudRate: (rate: number) => void;
  onRefreshDiagnostics: () => void;
  onOpenHelp: () => void;
  onRequestEndSession: () => void;
  onProfileDeleted: () => void;
}

const LANG_OPTIONS: Array<{ code: DisplayLanguage; label: string }> = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'हिन्दी' },
  { code: 'kn', label: 'ಕನ್ನಡ' },
];

export const SettingsPage: React.FC<SettingsPageProps> = ({
  languageCode,
  textScale,
  ocrLangs,
  readAloudRate,
  profile,
  diagnostic,
  ttsDiag,
  onChangeLanguage,
  onChangeTextScale,
  onToggleOcrLang,
  onChangeReadAloudRate,
  onRefreshDiagnostics,
  onOpenHelp,
  onRequestEndSession,
  onProfileDeleted,
}) => {
  const [devUseAI, setDevUseAI] = useState(true);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [curPin, setCurPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [pinMsg, setPinMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirmed, setDeleteConfirmed] = useState(false);

  const handleChangePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || curPin.length !== 4 || newPin.length !== 4) return;
    setPinMsg(null);
    const resp = await fetch(`/api/profiles/${encodeURIComponent(profile.profile_id)}/pin`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ current_pin: curPin, new_pin: newPin }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      setPinMsg({ ok: false, text: data.error || 'Could not update PIN.' });
      return;
    }
    setPinMsg({ ok: true, text: 'PIN updated on this device.' });
    setCurPin('');
    setNewPin('');
    window.setTimeout(() => setPinModalOpen(false), 700);
  };

  const handleDeleteProfile = async () => {
    if (!profile || !deleteConfirmed) return;
    const resp = await fetch(`/api/profiles/${encodeURIComponent(profile.profile_id)}`, {
      method: 'DELETE',
    });
    if (resp.ok) {
      setDeleteOpen(false);
      onProfileDeleted();
    }
  };

  const installedList = diagnostic?.installed_languages ?? [];
  const labelLangText = ocrLangs
    .map((c) => (c === 'eng' ? 'English' : c === 'hin' ? 'Hindi' : 'Kannada'))
    .join(', ');

  return (
    <div style={{ maxWidth: '760px' }}>
      <h1>Settings</h1>

      <div className="card" style={{ marginBottom: '1rem' }}>
        <span className="field-label" style={{ marginTop: 0 }}>
          Screen language
        </span>
        <div className="seg" role="group" aria-label="Screen language">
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

        <span className="field-label">Text size</span>
        <div className="seg" role="group" aria-label="Text size">
          {([
            { value: '100', label: 'Normal' },
            { value: '115', label: 'Large' },
            { value: '130', label: 'Extra large' },
          ] as Array<{ value: TextScale; label: string }>).map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={textScale === opt.value ? 'active' : ''}
              aria-pressed={textScale === opt.value}
              onClick={() => onChangeTextScale(opt.value)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <h2 style={{ marginTop: '1.35rem' }}>Reading and audio</h2>
      <div className="card">
        <div className="settings-row">
          <div className="settings-row-info">
            <strong>Label reading language</strong>
            <small>{labelLangText || 'English'}</small>
          </div>
          <div className="btn-row" style={{ gap: '0.4rem' }}>
            {[
              { code: 'eng', label: 'English' },
              { code: 'hin', label: 'Hindi' },
            ].map((lang) => (
              <button
                key={lang.code}
                type="button"
                className={`btn btn-small${ocrLangs.includes(lang.code) ? ' btn-primary' : ''}`}
                aria-pressed={ocrLangs.includes(lang.code)}
                onClick={() => onToggleOcrLang(lang.code)}
              >
                {lang.label}
              </button>
            ))}
          </div>
        </div>

        <div className="settings-row">
          <div className="settings-row-info">
            <strong>Kannada label reading</strong>
            <small>
              {ocrLangs.includes('kan')
                ? 'On (experimental — always check bottle)'
                : 'Off until reviewed'}
            </small>
          </div>
          <button
            type="button"
            className={`btn btn-small${ocrLangs.includes('kan') ? ' btn-primary' : ''}`}
            aria-pressed={ocrLangs.includes('kan')}
            onClick={() => onToggleOcrLang('kan')}
          >
            {ocrLangs.includes('kan') ? 'On' : 'Off'}
          </button>
        </div>

        <div className="settings-row">
          <div className="settings-row-info">
            <strong>Read-aloud voice</strong>
            <small>
              {ttsDiag.voices_by_language.en.length > 0
                ? `English (${ttsDiag.voices_by_language.en.length} local ${ttsDiag.voices_by_language.en.length === 1 ? 'voice' : 'voices'})`
                : 'No local English voice installed'}
            </small>
          </div>
        </div>

        <div className="settings-row">
          <div className="settings-row-info">
            <strong>Reading speed</strong>
            <small>{readAloudRate.toFixed(1)}x</small>
          </div>
          <div className="btn-row" style={{ gap: '0.35rem' }}>
            {[0.8, 1.0, 1.2, 1.4].map((r) => (
              <button
                key={r}
                type="button"
                className={`btn btn-small${Math.abs(readAloudRate - r) < 0.01 ? ' btn-primary' : ''}`}
                onClick={() => onChangeReadAloudRate(r)}
              >
                {r.toFixed(1)}x
              </button>
            ))}
          </div>
        </div>
      </div>

      <h2 style={{ marginTop: '1.35rem' }}>Profile</h2>
      <div className="card">
        <div className="settings-row">
          <div className="settings-row-info">
            <strong>Signed in as</strong>
            <small>{profile ? profile.name : 'Guest (temporary session)'}</small>
          </div>
          <button type="button" className="btn btn-small" onClick={onOpenHelp}>
            <HelpIcon size={16} />
            <span>Help and about</span>
          </button>
        </div>

        {profile && (
          <>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>Change PIN</strong>
                <small>Updates the 4-digit PIN on this device.</small>
              </div>
              <button
                type="button"
                className="btn btn-small"
                onClick={() => {
                  setPinMsg(null);
                  setCurPin('');
                  setNewPin('');
                  setPinModalOpen(true);
                }}
              >
                Change PIN
              </button>
            </div>

            <div className="settings-row">
              <div className="settings-row-info">
                <strong style={{ color: 'var(--danger)' }}>Delete profile and its reports</strong>
                <small>Permanently removes this profile and all saved reports.</small>
              </div>
              <button
                type="button"
                className="btn btn-danger-outline btn-small"
                onClick={() => {
                  setDeleteConfirmed(false);
                  setDeleteOpen(true);
                }}
              >
                Delete profile
              </button>
            </div>
          </>
        )}

        <div className="settings-row">
          <div className="settings-row-info">
            <strong>End session</strong>
            <small>Clears active photos, questions, and audio from memory.</small>
          </div>
          <button type="button" className="btn btn-small" onClick={onRequestEndSession}>
            <LogoutIcon size={16} />
            <span>End session</span>
          </button>
        </div>
      </div>

      {/* Collapsed developer OCR diagnostics (kept off the scan page per UIUX_SPEC.md) */}
      <details className="disclosure" style={{ marginTop: '1.25rem' }}>
        <summary>For developers</summary>
        <div className="disclosure-body">
          <p className="muted" style={{ fontSize: '0.9rem' }}>
            <strong>OCR engine:</strong>{' '}
            {diagnostic ? diagnostic.version || 'Tesseract.js' : 'Checking...'}
          </p>
          <p className="muted" style={{ fontSize: '0.9rem' }}>
            <strong>Installed packs:</strong>{' '}
            {installedList.length ? installedList.join(', ') : 'None detected in .tessdata-cache'}
          </p>
          {diagnostic?.missing_languages && diagnostic.missing_languages.length > 0 && (
            <div className="alert-amber" style={{ fontSize: '0.88rem' }}>
              Missing language packs: {diagnostic.missing_languages.join(', ')}. Place <code>.traineddata</code> files in <code>.tessdata-cache/</code> and refresh.
            </div>
          )}
          <div className="btn-row" style={{ marginBottom: '0.9rem' }}>
            <button type="button" className="btn btn-small" onClick={onRefreshDiagnostics}>
              Refresh OCR availability
            </button>
          </div>

          <AIConnection enabled={devUseAI} onChange={setDevUseAI} kind="scan" />
        </div>
      </details>

      {pinModalOpen && profile && (
        <ModalSheet title="Change 4-digit PIN" onClose={() => setPinModalOpen(false)}>
          <form onSubmit={(e) => void handleChangePin(e)}>
            <label className="field-label" htmlFor="cur-pin-0" style={{ marginTop: 0 }}>
              Current PIN
            </label>
            <PinInput idPrefix="cur-pin" value={curPin} onChange={setCurPin} ariaLabelPrefix="Current PIN digit" />

            <label className="field-label" htmlFor="upd-pin-0">
              New 4-digit PIN
            </label>
            <PinInput idPrefix="upd-pin" value={newPin} onChange={setNewPin} ariaLabelPrefix="New PIN digit" />

            {pinMsg && (
              <div
                className={pinMsg.ok ? 'alert-slate' : 'err-inline'}
                role="alert"
                style={{ marginTop: '0.5rem' }}
              >
                {!pinMsg.ok && <HazardIcon size={16} />}
                <span>{pinMsg.text}</span>
              </div>
            )}

            <button
              type="submit"
              className="btn btn-primary btn-wide"
              disabled={curPin.length !== 4 || newPin.length !== 4}
              style={{ marginTop: '0.75rem' }}
            >
              Save new PIN
            </button>
          </form>
        </ModalSheet>
      )}

      {deleteOpen && profile && (
        <ModalSheet title="Delete profile and reports?" onClose={() => setDeleteOpen(false)}>
          <p style={{ marginTop: 0 }}>
            Profile <strong>{profile.name}</strong> and all of its saved reports will be permanently deleted from this device. This cannot be undone.
          </p>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={deleteConfirmed}
              onChange={(e) => setDeleteConfirmed(e.target.checked)}
            />
            <span>Yes, delete this profile and its reports</span>
          </label>
          <div className="btn-stack">
            <button
              type="button"
              className="btn btn-danger btn-wide"
              disabled={!deleteConfirmed}
              onClick={() => void handleDeleteProfile()}
            >
              Delete profile
            </button>
            <button type="button" className="btn btn-wide" onClick={() => setDeleteOpen(false)}>
              Keep it
            </button>
          </div>
        </ModalSheet>
      )}
    </div>
  );
};
