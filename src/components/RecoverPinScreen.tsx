import React, { useState } from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage } from '../../shared/types';
import { HazardIcon } from './Icons';
import { PinInput } from './PinInput';
import { SafetyBanner } from './SafetyBanner';
import { isValidIndianPhone, normalizeIndianPhone } from '../../shared/contact';
import { SECURITY_QUESTIONS } from '../../shared/securityQuestions';

const QUESTION_PHRASE_KEY: Record<string, string> = Object.fromEntries(
  SECURITY_QUESTIONS.map((q) => [q.id, q.phraseKey])
);

interface PublicQuestion {
  question_id: string;
  hint: string | null;
}

/**
 * Forgot-PIN recovery: profile name + phone, then the 3 security answers.
 * At least 2 correct answers set a new PIN. Hints are shown only after a
 * wrong attempt (the server flags show_hints). All errors are generic.
 */
export const RecoverPinScreen: React.FC<{
  languageCode: DisplayLanguage;
  onBack: () => void;
}> = ({ languageCode, onBack }) => {
  const p = (k: string) => getPhrase(k, languageCode);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [questions, setQuestions] = useState<PublicQuestion[] | null>(null);
  const [answers, setAnswers] = useState<string[]>(['', '', '']);
  const [showHints, setShowHints] = useState(false);
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [lockedSeconds, setLockedSeconds] = useState<number | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const questionText = (questionId: string) => {
    const key = QUESTION_PHRASE_KEY[questionId];
    if (!key) return questionId;
    const text = getPhrase(key, languageCode);
    return text === key ? questionId : text;
  };

  const handleStart = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setErrorMsg('');
    setLockedSeconds(null);
    try {
      const resp = await fetch('/api/auth/recover/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), phone: normalizeIndianPhone(phone) ?? phone.trim() }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !Array.isArray(data.questions)) {
        setErrorMsg(p('recover_generic_error'));
        return;
      }
      setQuestions(data.questions as PublicQuestion[]);
      setAnswers(data.questions.map(() => ''));
      setShowHints(false);
    } catch {
      setErrorMsg(p('recover_generic_error'));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !questions) return;
    if (!/^\d{4}$/.test(newPin) || newPin !== confirmPin) return;
    setBusy(true);
    setErrorMsg('');
    setLockedSeconds(null);
    try {
      const resp = await fetch('/api/auth/recover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          phone: normalizeIndianPhone(phone) ?? phone.trim(),
          answers: questions.map((q, i) => ({ question_id: q.question_id, answer: answers[i] ?? '' })),
          new_pin: newPin,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        if (data.code === 'recover_locked' || data.locked_seconds) {
          setLockedSeconds(Number(data.locked_seconds || 3600));
          setErrorMsg(p('recover_locked'));
        } else if (data.code === 'answers_incorrect') {
          setErrorMsg(p('recover_answers_error'));
          if (data.show_hints && Array.isArray(data.questions)) {
            setQuestions(data.questions as PublicQuestion[]);
            setShowHints(true);
          }
        } else if (data.code === 'invalid_pin') {
          setErrorMsg(data.error || p('recover_answers_error'));
        } else {
          setErrorMsg(p('recover_generic_error'));
        }
        return;
      }
      setDone(true);
    } catch {
      setErrorMsg(p('recover_generic_error'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="gate-shell">
      <SafetyBanner languageCode={languageCode} />
      <div className="gate-center">
        <div className="gate-panel">
          <h1>{p('recover_heading')}</h1>

          {done ? (
            <>
              <p className="muted">{p('recover_success')}</p>
              <button type="button" className="btn btn-primary btn-wide" onClick={onBack}>
                {p('recover_back_btn')}
              </button>
            </>
          ) : !questions ? (
            <form onSubmit={(e) => void handleStart(e)}>
              <p className="muted">{p('recover_intro')}</p>
              <label className="field-label" htmlFor="recover-name">
                {p('create_profile_name')}
              </label>
              <input
                id="recover-name"
                type="text"
                className="text-input"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
              <label className="field-label" htmlFor="recover-phone">
                {p('profile_phone_label')}
              </label>
              <input
                id="recover-phone"
                type="tel"
                className="text-input"
                inputMode="tel"
                autoComplete="tel"
                placeholder={p('profile_phone_placeholder')}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                required
              />
              {phone.trim() && !isValidIndianPhone(phone) && (
                <div className="err-inline" role="alert">
                  <HazardIcon size={16} />
                  <span>{p('profile_phone_invalid')}</span>
                </div>
              )}
              {errorMsg && (
                <div className="err-inline" role="alert">
                  <HazardIcon size={16} />
                  <span>{errorMsg}</span>
                </div>
              )}
              <button type="submit" className="btn btn-primary btn-wide" disabled={busy || !name.trim() || !isValidIndianPhone(phone)}>
                {p('recover_start_btn')}
              </button>
              <button type="button" className="btn btn-wide" onClick={onBack} style={{ marginTop: '0.6rem' }}>
                {p('recover_back_btn')}
              </button>
            </form>
          ) : (
            <form onSubmit={(e) => void handleSubmit(e)}>
              {questions.map((q, i) => (
                <div key={q.question_id} style={{ marginBottom: '0.9rem' }}>
                  <label className="field-label" htmlFor={`recover-answer-${i}`}>
                    {questionText(q.question_id)}
                  </label>
                  <input
                    id={`recover-answer-${i}`}
                    type="text"
                    className="text-input"
                    value={answers[i] ?? ''}
                    onChange={(e) => setAnswers((prev) => prev.map((a, idx) => (idx === i ? e.target.value : a)))}
                    autoComplete="off"
                    maxLength={120}
                  />
                  {showHints && q.hint && (
                    <small className="muted" style={{ display: 'block', marginTop: '0.3rem' }}>
                      {p('recover_hint_label')}: {q.hint}
                    </small>
                  )}
                </div>
              ))}

              <label className="field-label" htmlFor="recover-new-pin-0">
                {p('create_profile_pin')}
              </label>
              <PinInput idPrefix="recover-new-pin" value={newPin} onChange={setNewPin} ariaLabelPrefix={p('create_new_pin_digit')} languageCode={languageCode} />
              <label className="field-label" htmlFor="recover-confirm-pin-0">
                {p('create_profile_pin_confirm')}
              </label>
              <PinInput
                idPrefix="recover-confirm-pin"
                value={confirmPin}
                error={confirmPin.length === 4 && newPin !== confirmPin}
                onChange={setConfirmPin}
                ariaLabelPrefix={p('create_confirm_pin_digit')}
                languageCode={languageCode}
              />

              {errorMsg && (
                <div className="err-inline" role="alert">
                  <HazardIcon size={16} />
                  <span>
                    {errorMsg}
                    {lockedSeconds ? ` (${Math.ceil(lockedSeconds / 60)} min)` : ''}
                  </span>
                </div>
              )}
              <button
                type="submit"
                className="btn btn-primary btn-wide"
                disabled={busy || !/^\d{4}$/.test(newPin) || newPin !== confirmPin || answers.some((a) => !a.trim())}
              >
                {p('recover_submit_btn')}
              </button>
              <button type="button" className="btn btn-wide" onClick={onBack} style={{ marginTop: '0.6rem' }}>
                {p('recover_back_btn')}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
