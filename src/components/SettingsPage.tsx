import React, { useState } from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage, OCRDiagnostic, ProfileSummary } from '../../shared/types';
import { TtsDiagnostics } from '../utils/tts';
import { HazardIcon, HelpIcon, LogoutIcon } from './Icons';
import { ModalSheet } from './ModalSheet';
import { SecurityQuestionsFields, SecurityQuestionEntry, defaultSecurityQuestionEntries } from './SecurityQuestionsFields';
import { validateSecurityQuestionInputs } from '../../shared/securityQuestions';
import { PinInput } from './PinInput';
import { isValidEmail, isValidIndianPhone, normalizeEmail, normalizeIndianPhone } from '../../shared/contact';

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
  onProfileUpdated?: (profile: ProfileSummary) => void;
  /** Developer options are only shown to a signed-in admin (item 4). */
  isAdmin?: boolean;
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
  onProfileUpdated,
  isAdmin = false,
}) => {
  const p = (k: string) => getPhrase(k, languageCode);
  const fill = (k: string, vars: Record<string, string>) => {
    let out = p(k);
    for (const [kk, vv] of Object.entries(vars)) out = out.replace(`{${kk}}`, vv);
    return out;
  };
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detName, setDetName] = useState('');
  const [detEmail, setDetEmail] = useState('');
  const [detPhone, setDetPhone] = useState('');
  const [detPin, setDetPin] = useState('');
  const [detMsg, setDetMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [detBusy, setDetBusy] = useState(false);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [curPin, setCurPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [pinMsg, setPinMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [securityOpen, setSecurityOpen] = useState(false);
  const [securityPin, setSecurityPin] = useState('');
  const [securityQuestions, setSecurityQuestions] = useState<SecurityQuestionEntry[]>(defaultSecurityQuestionEntries());
  const [securityMsg, setSecurityMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sqTouched, setSqTouched] = useState(false);
  const [sqAttempted, setSqAttempted] = useState(false);
  const [securityBusy, setSecurityBusy] = useState(false);
  const [adminProfileId, setAdminProfileId] = useState('');
  const [adminTempResult, setAdminTempResult] = useState<string | null>(null);
  const [adminTempBusy, setAdminTempBusy] = useState(false);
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
      setPinMsg({ ok: false, text: data.error || p('settings_could_not_update_pin') });
      return;
    }
    setPinMsg({ ok: true, text: p('settings_pin_updated') });
    setCurPin('');
    setNewPin('');
    window.setTimeout(() => setPinModalOpen(false), 700);
  };

  const handleSaveSecurityQuestions = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || securityBusy || securityPin.length !== 4) return;
    if (!validateSecurityQuestionInputs(securityQuestions).ok) {
      setSqAttempted(true);
      return;
    }
    setSecurityBusy(true);
    setSecurityMsg(null);
    try {
      const resp = await fetch(`/api/profiles/${encodeURIComponent(profile.profile_id)}/security-questions`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: securityPin, security_questions: securityQuestions }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setSecurityMsg({
          ok: false,
          text: data.code?.startsWith?.('invalid_') || data.code === 'hint_contains_answer' ? p('sq_invalid') : data.error || p('settings_could_not_update_pin'),
        });
        return;
      }
      setSecurityMsg({ ok: true, text: p('settings_details_updated') });
      onProfileUpdated?.(data.profile as ProfileSummary);
      window.setTimeout(() => setSecurityOpen(false), 700);
    } catch {
      setSecurityMsg({ ok: false, text: p('settings_could_not_update_pin') });
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || detBusy) return;
    const phone = normalizeIndianPhone(detPhone);
    if (!detName.trim() || detName.trim().length > 40 || !isValidEmail(detEmail) || !phone || detPin.length !== 4) return;
    setDetBusy(true);
    setDetMsg(null);
    try {
      const resp = await fetch(`/api/profiles/${encodeURIComponent(profile.profile_id)}/details`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: detPin, name: detName.trim(), email: normalizeEmail(detEmail), phone }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setDetMsg({
          ok: false,
          text:
            data.code === 'invalid_email'
              ? p('profile_email_invalid')
              : data.code === 'invalid_phone'
              ? p('profile_phone_invalid')
              : data.code === 'invalid_name'
              ? p('create_profile_name')
              : data.code === 'name_taken'
              ? p('create_name_taken')
              : data.error || p('settings_could_not_update_pin'),
        });
        return;
      }
      setDetMsg({ ok: true, text: p('settings_details_updated') });
      onProfileUpdated?.(data.profile as ProfileSummary);
      window.setTimeout(() => setDetailsOpen(false), 700);
    } catch {
      setDetMsg({ ok: false, text: p('settings_could_not_update_pin') });
    } finally {
      setDetBusy(false);
    }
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
    .map((c) => (c === 'eng' ? p('ocr_lang_eng') : c === 'hin' ? p('ocr_lang_hin') : p('ocr_lang_kan')))
    .join(', ');

  return (
    <div style={{ maxWidth: '760px' }}>
      <h1>{p('settings_heading')}</h1>

      <div className="card" style={{ marginBottom: '1rem' }}>
        <span className="field-label" style={{ marginTop: 0 }}>
          {p('settings_screen_lang')}
        </span>
        <div className="seg" role="group" aria-label={p('settings_screen_lang')}>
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

        <span className="field-label">{p('settings_text_size')}</span>
        <div className="seg" role="group" aria-label={p('settings_text_size')}>
          {([
            { value: '100', label: p('settings_text_normal') },
            { value: '115', label: p('settings_text_large') },
            { value: '130', label: p('settings_text_extra_large') },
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

      <h2 style={{ marginTop: '1.35rem' }}>{p('settings_reading_audio')}</h2>
      <div className="card">
        <div className="settings-row">
          <div className="settings-row-info">
            <strong>{p('settings_label_reading_language')}</strong>
            <small>{labelLangText || p('ocr_lang_eng')}</small>
          </div>
          <div className="btn-row" style={{ gap: '0.4rem' }}>
            {[
              { code: 'eng', label: p('ocr_lang_eng') },
              { code: 'hin', label: p('ocr_lang_hin') },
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
            <strong>{p('settings_kannada_reading')}</strong>
            <small>
              {ocrLangs.includes('kan')
                ? p('settings_kannada_on_note')
                : p('settings_kannada_off_note')}
            </small>
          </div>
          <button
            type="button"
            className={`btn btn-small${ocrLangs.includes('kan') ? ' btn-primary' : ''}`}
            aria-pressed={ocrLangs.includes('kan')}
            onClick={() => onToggleOcrLang('kan')}
          >
            {ocrLangs.includes('kan') ? p('common_on') : p('common_off')}
          </button>
        </div>

        <div className="settings-row">
          <div className="settings-row-info">
            <strong>{p('settings_read_aloud_voice')}</strong>
            <small>
              {(ttsDiag.voices_by_language[languageCode] ?? []).length > 0
                ? fill(
                    (ttsDiag.voices_by_language[languageCode] ?? []).length === 1
                      ? 'settings_voice_one_lang_template'
                      : 'settings_voice_many_lang_template',
                    {
                      name: p(`lang_display_${languageCode}`),
                      count: String((ttsDiag.voices_by_language[languageCode] ?? []).length),
                    }
                  )
                : p('tts_no_voice_selected_template').replace(
                    '{language}',
                    p(`lang_display_${languageCode}`)
                  )}
            </small>
            {(ttsDiag.voices_by_language[languageCode] ?? []).length === 0 && (
              <small style={{ display: 'block', marginTop: '0.3rem' }}>
                {p('tts_install_guidance_selected')}
              </small>
            )}
          </div>
        </div>

        <div className="settings-row">
          <div className="settings-row-info">
            <strong>{p('settings_reading_speed')}</strong>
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

      <h2 style={{ marginTop: '1.35rem' }}>{p('settings_profile')}</h2>
      <div className="card">
        <div className="settings-row">
          <div className="settings-row-info">
            <strong>{p('settings_signed_in_as')}</strong>
            <small>{profile ? profile.name : p('settings_guest_temporary')}</small>
          </div>
          <button type="button" className="btn btn-small" onClick={onOpenHelp}>
            <HelpIcon size={16} />
            <span>{p('nav_help_short')}</span>
          </button>
        </div>

        {profile && (
          <>
            <div className="settings-row">
              <div className="settings-row-info">
                <strong>{p('settings_change_pin')}</strong>
                <small>{p('settings_pin_updates_note')}</small>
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
                {p('settings_change_pin')}
              </button>
            </div>

            <div className="settings-row">
              <div className="settings-row-info">
                <strong>{p('settings_change_security')}</strong>
                <small>{p('settings_security_note')}</small>
              </div>
              <button
                type="button"
                className="btn btn-small"
                onClick={() => {
                  setSecurityMsg(null);
                  setSecurityPin('');
                  setSecurityQuestions(defaultSecurityQuestionEntries());
                  setSqTouched(false);
                  setSqAttempted(false);
                  setSecurityOpen(true);
                }}
              >
                {p('settings_change_security')}
              </button>
            </div>

            <div className="settings-row">
              <div className="settings-row-info">
                <strong>{p('settings_change_details')}</strong>
                <small>{p('settings_details_note')}</small>
              </div>
              <button
                type="button"
                className="btn btn-small"
                onClick={() => {
                  setDetName(profile.name);
                  setDetEmail(profile.email ?? '');
                  setDetPhone(profile.phone ?? '');
                  setDetPin('');
                  setDetMsg(null);
                  setDetailsOpen(true);
                }}
              >
                {p('settings_change_details')}
              </button>
            </div>

            <div className="settings-row">
              <div className="settings-row-info">
                <strong style={{ color: 'var(--danger)' }}>{p('settings_delete_profile_reports')}</strong>
                <small>{p('settings_delete_profile_permanent')}</small>
              </div>
              <button
                type="button"
                className="btn btn-danger-outline btn-small"
                onClick={() => {
                  setDeleteConfirmed(false);
                  setDeleteOpen(true);
                }}
              >
                {p('common_delete_profile')}
              </button>
            </div>
          </>
        )}

        <div className="settings-row">
          <div className="settings-row-info">
            <strong>{p('end_session')}</strong>
            <small>{p('settings_end_session_note')}</small>
          </div>
          <button type="button" className="btn btn-small" onClick={onRequestEndSession}>
            <LogoutIcon size={16} />
            <span>{p('end_session')}</span>
          </button>
        </div>
      </div>

      {/* Developer options: shown only to a signed-in admin. Routes are
          also protected server-side with adminOnly (item 4). */}
      {isAdmin && (
        <details className="disclosure" style={{ marginTop: '1.25rem' }}>
          <summary>{p('settings_developers')}</summary>
          <div className="disclosure-body">
            <p className="muted" style={{ fontSize: '0.9rem' }}>
              {fill('settings_ocr_engine_template', {
                value: diagnostic ? diagnostic.version || 'Tesseract.js' : p('settings_checking'),
              })}
            </p>
            <p className="muted" style={{ fontSize: '0.9rem' }}>
              {installedList.length
                ? fill('settings_installed_packs_template', { packs: installedList.join(', ') })
                : p('settings_no_packs')}
            </p>
            {diagnostic?.missing_languages && diagnostic.missing_languages.length > 0 && (
              <div className="alert-amber" style={{ fontSize: '0.88rem' }}>
                {fill('settings_missing_packs_before_template', {
                  packs: diagnostic.missing_languages.join(', '),
                })}{' '}
                <code>.traineddata</code> {p('settings_missing_packs_files')}{' '}
                <code>.tessdata-cache/</code> {p('settings_missing_packs_after')}
              </div>
            )}
            <div className="btn-row" style={{ marginBottom: '0.9rem' }}>
              <button type="button" className="btn btn-small" onClick={onRefreshDiagnostics}>
                {p('settings_refresh_ocr')}
              </button>
            </div>

            <div style={{ borderTop: '1px solid var(--border, #ddd)', paddingTop: '0.9rem' }}>
              <strong>{p('admin_temp_pin_heading')}</strong>
              <label className="field-label" htmlFor="admin-temp-profile-id">
                {p('admin_profile_id_label')}
              </label>
              <input
                id="admin-temp-profile-id"
                type="text"
                className="text-input"
                value={adminProfileId}
                onChange={(e) => setAdminProfileId(e.target.value)}
                autoComplete="off"
              />
              <button
                type="button"
                className="btn btn-small"
                disabled={adminTempBusy || !adminProfileId.trim()}
                onClick={async () => {
                  setAdminTempBusy(true);
                  setAdminTempResult(null);
                  try {
                    const resp = await fetch(`/api/admin/profiles/${encodeURIComponent(adminProfileId.trim())}/temp-pin`, { method: 'POST' });
                    const data = await resp.json().catch(() => ({}));
                    if (!resp.ok) {
                      setAdminTempResult(data.error || 'Could not issue a temporary PIN.');
                      return;
                    }
                    setAdminTempResult(
                      p('admin_temp_pin_shown_template')
                        .replace('{pin}', String(data.pin))
                        .replace('{date}', new Date(Number(data.expires_at)).toLocaleString())
                    );
                  } catch {
                    setAdminTempResult('Could not reach the server.');
                  } finally {
                    setAdminTempBusy(false);
                  }
                }}
              >
                {p('admin_temp_pin_btn')}
              </button>
              {adminTempResult && (
                <p className="muted" role="status" style={{ marginTop: '0.6rem' }}>
                  {adminTempResult}
                </p>
              )}
            </div>

          </div>
        </details>
      )}

      {pinModalOpen && profile && (
        <ModalSheet title={p('settings_change_pin_title')} onClose={() => setPinModalOpen(false)} languageCode={languageCode}>
          <form onSubmit={(e) => void handleChangePin(e)}>
            <label className="field-label" htmlFor="cur-pin-0" style={{ marginTop: 0 }}>
              {p('settings_current_pin')}
            </label>
            <PinInput idPrefix="cur-pin" value={curPin} onChange={setCurPin} ariaLabelPrefix={p('settings_current_pin_digit')} languageCode={languageCode} />

            <label className="field-label" htmlFor="upd-pin-0">
              {p('settings_new_pin')}
            </label>
            <PinInput idPrefix="upd-pin" value={newPin} onChange={setNewPin} ariaLabelPrefix={p('create_new_pin_digit')} languageCode={languageCode} />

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
            >
              {p('settings_save_new_pin')}
            </button>
          </form>
        </ModalSheet>
      )}

      {detailsOpen && profile && (
        <ModalSheet title={p('settings_details_title')} onClose={() => setDetailsOpen(false)} languageCode={languageCode}>
          <form onSubmit={(e) => void handleSaveDetails(e)}>
            <p className="muted" style={{ marginTop: 0 }}>{p('settings_details_note')}</p>

            <label className="field-label" htmlFor="details-pin-0" style={{ marginTop: 0 }}>
              {p('settings_current_pin')}
            </label>
            <PinInput idPrefix="details-pin" value={detPin} onChange={setDetPin} ariaLabelPrefix={p('settings_current_pin_digit')} languageCode={languageCode} />

            <label className="field-label" htmlFor="details-name">
              {p('create_profile_name')}
            </label>
            <input
              id="details-name"
              type="text"
              className="text-input"
              maxLength={40}
              value={detName}
              onChange={(e) => setDetName(e.target.value)}
              required
            />

            <label className="field-label" htmlFor="details-email">
              {p('profile_email_label')}
            </label>
            <input
              id="details-email"
              type="email"
              className="text-input"
              autoComplete="email"
              placeholder={p('profile_email_placeholder')}
              value={detEmail}
              onChange={(e) => setDetEmail(e.target.value)}
              required
            />
            {detEmail.trim() && !isValidEmail(detEmail) && (
              <div className="err-inline" role="alert"><HazardIcon size={16} /><span>{p('profile_email_invalid')}</span></div>
            )}

            <label className="field-label" htmlFor="details-phone">
              {p('profile_phone_label')}
            </label>
            <input
              id="details-phone"
              type="tel"
              className="text-input"
              autoComplete="tel"
              inputMode="tel"
              placeholder={p('profile_phone_placeholder')}
              value={detPhone}
              onChange={(e) => setDetPhone(e.target.value)}
              required
            />
            {detPhone.trim() && !isValidIndianPhone(detPhone) && (
              <div className="err-inline" role="alert"><HazardIcon size={16} /><span>{p('profile_phone_invalid')}</span></div>
            )}

            {detMsg && (
              <div className={detMsg.ok ? 'alert-slate' : 'err-inline'} role="alert" style={{ marginTop: '0.5rem' }}>
                {!detMsg.ok && <HazardIcon size={16} />}
                <span>{detMsg.text}</span>
              </div>
            )}

            <button
              type="submit"
              className="btn btn-primary btn-wide"
              disabled={detBusy || detPin.length !== 4 || !detName.trim() || !isValidEmail(detEmail) || !isValidIndianPhone(detPhone)}
            >
              {p('profile_save_details_btn')}
            </button>
          </form>
        </ModalSheet>
      )}

      {securityOpen && profile && (
        <ModalSheet title={p('settings_change_security')} onClose={() => setSecurityOpen(false)} languageCode={languageCode}>
          <form onSubmit={(e) => void handleSaveSecurityQuestions(e)}>
            <p className="muted" style={{ marginTop: 0 }}>{p('settings_security_note')}</p>
            <SecurityQuestionsFields
              languageCode={languageCode}
              value={securityQuestions}
              onChange={setSecurityQuestions}
              idPrefix="settings-sq"
              onFieldBlur={() => setSqTouched(true)}
            />
            {(sqTouched || sqAttempted) && !validateSecurityQuestionInputs(securityQuestions).ok && (
              <div className="err-inline" role="alert">
                <HazardIcon size={16} />
                <span>{p('sq_invalid')}</span>
              </div>
            )}
            <label className="field-label" htmlFor="settings-sq-pin-0">
              {p('settings_current_pin')}
            </label>
            <PinInput idPrefix="settings-sq-pin" value={securityPin} onChange={setSecurityPin} ariaLabelPrefix={p('settings_current_pin_digit')} languageCode={languageCode} />
            {securityMsg && (
              <div className={securityMsg.ok ? 'alert-slate' : 'err-inline'} role="alert" style={{ marginTop: '0.5rem' }}>
                {!securityMsg.ok && <HazardIcon size={16} />}
                <span>{securityMsg.text}</span>
              </div>
            )}
            <button
              type="submit"
              className="btn btn-primary btn-wide"
              disabled={securityBusy || securityPin.length !== 4 || !validateSecurityQuestionInputs(securityQuestions).ok}
            >
              {p('profile_save_details_btn')}
            </button>
          </form>
        </ModalSheet>
      )}

      {deleteOpen && profile && (
        <ModalSheet title={p('settings_delete_modal_title')} onClose={() => setDeleteOpen(false)} languageCode={languageCode}>
          <p style={{ marginTop: 0 }}>
            {p('settings_delete_modal_before')} <strong>{profile.name}</strong> {p('settings_delete_modal_after')}
          </p>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={deleteConfirmed}
              onChange={(e) => setDeleteConfirmed(e.target.checked)}
            />
            <span>{p('settings_yes_delete_profile')}</span>
          </label>
          <div className="btn-stack">
            <button
              type="button"
              className="btn btn-danger btn-wide"
              disabled={!deleteConfirmed}
              onClick={() => void handleDeleteProfile()}
            >
              {p('common_delete_profile')}
            </button>
            <button type="button" className="btn btn-wide" onClick={() => setDeleteOpen(false)}>
              {p('common_keep_it')}
            </button>
          </div>
        </ModalSheet>
      )}
    </div>
  );
};
