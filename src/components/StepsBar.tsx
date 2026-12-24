import React from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage } from '../../shared/types';

export const StepsBar: React.FC<{ stepIndex: number; languageCode: DisplayLanguage }> = ({
  stepIndex,
  languageCode,
}) => {
  const p = (k: string) => getPhrase(k, languageCode);
  return (
    <ol className="steps-bar" aria-label={p('scan_heading')}>
      {[p('step_add_photos'), p('step_check_photos'), p('step_read_label'), p('step_report')].map(
        (label, idx) => (
          <li
            key={label}
            className={idx < stepIndex ? 'done' : idx === stepIndex ? 'current' : ''}
          >
            {label}
          </li>
        )
      )}
    </ol>
  );
};
