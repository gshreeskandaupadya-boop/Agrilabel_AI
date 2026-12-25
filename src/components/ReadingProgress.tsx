import React from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage } from '../../shared/types';
import { StepsBar } from './StepsBar';

interface ReadingProgressProps {
  languageCode: DisplayLanguage;
  stepIndex: number;
  readingStep: number;
  previewDataUrl: string | null;
  frontFileCount: number;
  onCancel: () => void;
}

/** Screen 09: reading progress with honest staged messages. */
export const ReadingProgress: React.FC<ReadingProgressProps> = ({
  languageCode,
  stepIndex,
  readingStep,
  previewDataUrl,
  frontFileCount,
  onCancel,
}) => {
  const p = (k: string) => getPhrase(k, languageCode);
  const fill = (k: string, vars: Record<string, string>) => {
    let out = p(k);
    for (const [kk, vv] of Object.entries(vars)) out = out.replace(`{${kk}}`, vv);
    return out;
  };
  const stepLabels = [
    p('reading_step_photos_opened'),
    p('reading_step_quality_checked'),
    frontFileCount > 1
      ? fill('reading_step_page_template', { count: String(frontFileCount) })
      : p('reading_step_reading_words'),
    p('reading_step_matching'),
  ];

  return (
    <div>
      <StepsBar stepIndex={stepIndex} languageCode={languageCode} />
      <div className="reading-box">
        {previewDataUrl && (
          <img src={previewDataUrl} alt={p('scan_front_being_read')} className="reading-thumb" />
        )}
        <h1>{p('reading_heading')}</h1>
        <p className="muted">{p('reading_sub_cloud')}</p>
        <p className="muted">{p('scan_please_wait')}</p>

        <ul className="prog-list" aria-live="polite">
          {stepLabels.map((lbl, idx) => (
            <li
              key={lbl}
              className={idx < readingStep ? 'done' : idx === readingStep ? 'now' : ''}
            >
              {lbl}
            </li>
          ))}
        </ul>

        <button type="button" className="btn" onClick={onCancel}>
          {p('reading_cancel')}
        </button>
      </div>
    </div>
  );
};
