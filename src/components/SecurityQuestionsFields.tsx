import React from 'react';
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

export const SecurityQuestionsFields: React.FC<{
  languageCode: DisplayLanguage;
  value: SecurityQuestionEntry[];
  onChange: (next: SecurityQuestionEntry[]) => void;
  idPrefix: string;
}> = ({ languageCode, value, onChange, idPrefix }) => {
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
        <div key={`${idPrefix}-q-${i}`} style={{ marginBottom: '0.9rem' }}>
          <label className="field-label" htmlFor={`${idPrefix}-question-${i}`}>
            {p('sq_question_template').replace('{n}', String(i + 1))}
          </label>
          <select
            id={`${idPrefix}-question-${i}`}
            className="text-input"
            value={entry.question_id}
            onChange={(e) => update(i, { question_id: e.target.value })}
          >
            {SECURITY_QUESTIONS.map((q) => (
              <option key={q.id} value={q.id}>
                {getPhrase(q.phraseKey, languageCode)}
              </option>
            ))}
          </select>
          <label className="field-label" htmlFor={`${idPrefix}-answer-${i}`}>
            {p('sq_answer_label')}
          </label>
          <input
            id={`${idPrefix}-answer-${i}`}
            type="text"
            className="text-input"
            value={entry.answer}
            onChange={(e) => update(i, { answer: e.target.value })}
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
            autoComplete="off"
            maxLength={120}
          />
        </div>
      ))}
    </div>
  );
};
