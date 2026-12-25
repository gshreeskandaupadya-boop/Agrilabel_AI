import React, { useEffect, useRef, useState } from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage } from '../../shared/types';
import { SECURITY_QUESTIONS } from '../../shared/securityQuestions';

export interface SecurityQuestionEntry {
  question_id: string;
  answer: string;
  hint: string;
}

export function defaultSecurityQuestionEntries(): SecurityQuestionEntry[] {
  return SECURITY_QUESTIONS.slice(0, 3).map((q) => ({ question_id: q.id, answer: '', hint: '' }));
}

/**
 * Question picker whose chosen text is always fully visible (it wraps).
 * A native <select> truncates long Hindi/Kannada questions at small
 * widths, so this is a button + listbox popup instead.
 */
const QuestionSelect: React.FC<{
  languageCode: DisplayLanguage;
  value: string;
  onChange: (questionId: string) => void;
  label: string;
  onBlurField?: () => void;
}> = ({ languageCode, value, onChange, label, onBlurField }) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const selected = SECURITY_QUESTIONS.find((q) => q.id === value) ?? SECURITY_QUESTIONS[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="sq-select-wrap" ref={wrapRef}>
      <button
        type="button"
        className="sq-select-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((v) => !v)}
        onBlur={() => {
          if (!open) onBlurField?.();
        }}
      >
        <span className="sq-select-btn-text">{getPhrase(selected.phraseKey, languageCode)}</span>
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d={open ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6'} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && (
        <ul className="sq-options" role="listbox" aria-label={label}>
          {SECURITY_QUESTIONS.map((q) => (
            <li key={q.id}>
              <button
                type="button"
                role="option"
                aria-selected={q.id === value}
                className="sq-option"
                onClick={() => {
                  onChange(q.id);
                  setOpen(false);
                  onBlurField?.();
                }}
              >
                {getPhrase(q.phraseKey, languageCode)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export const SecurityQuestionsFields: React.FC<{
  languageCode: DisplayLanguage;
  value: SecurityQuestionEntry[];
  onChange: (next: SecurityQuestionEntry[]) => void;
  idPrefix: string;
  /** Called when the user leaves any field in this group (drives error timing). */
  onFieldBlur?: () => void;
}> = ({ languageCode, value, onChange, idPrefix, onFieldBlur }) => {
  const p = (k: string) => getPhrase(k, languageCode);
  const update = (index: number, patch: Partial<SecurityQuestionEntry>) => {
    onChange(value.map((entry, i) => (i === index ? { ...entry, ...patch } : entry)));
  };

  return (
    <div>
      <span className="field-label">{p('sq_heading')}</span>
      <small className="muted" style={{ display: 'block', marginBottom: '0.6rem' }}>
        {p('sq_hint_note')}
      </small>
      {value.map((entry, i) => (
        <fieldset key={`${idPrefix}-q-${i}`} className="sq-group">
          <legend>{p('sq_question_template').replace('{n}', String(i + 1))}</legend>
          <QuestionSelect
            languageCode={languageCode}
            label={p('sq_question_template').replace('{n}', String(i + 1))}
            value={entry.question_id}
            onChange={(questionId) => update(i, { question_id: questionId })}
            onBlurField={onFieldBlur}
          />
          <label className="field-label" htmlFor={`${idPrefix}-answer-${i}`}>
            {p('sq_answer_label')}
          </label>
          <input
            id={`${idPrefix}-answer-${i}`}
            type="text"
            className="text-input"
            value={entry.answer}
            onChange={(e) => update(i, { answer: e.target.value })}
            onBlur={() => onFieldBlur?.()}
            autoComplete="off"
            maxLength={120}
          />
          <label className="field-label" htmlFor={`${idPrefix}-hint-${i}`}>
            {p('sq_hint_label')}
          </label>
          <input
            id={`${idPrefix}-hint-${i}`}
            type="text"
            className="text-input"
            value={entry.hint}
            onChange={(e) => update(i, { hint: e.target.value })}
            onBlur={() => onFieldBlur?.()}
            autoComplete="off"
            maxLength={120}
          />
        </fieldset>
      ))}
    </div>
  );
};
