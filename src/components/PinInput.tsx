import React, { useRef } from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage } from '../../shared/types';

interface PinInputProps {
  value: string;
  onChange: (next: string) => void;
  error?: boolean;
  disabled?: boolean;
  idPrefix: string;
  ariaLabelPrefix?: string;
  onComplete?: (pin: string) => void;
  languageCode?: DisplayLanguage;
}

export const PinInput: React.FC<PinInputProps> = ({
  value,
  onChange,
  error = false,
  disabled = false,
  idPrefix,
  ariaLabelPrefix,
  onComplete,
  languageCode = 'en',
}) => {
  const digitPrefix = ariaLabelPrefix || getPhrase('pin_digit', languageCode);
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const digits = [0, 1, 2, 3].map((i) => value[i] ?? '');

  const setDigit = (index: number, raw: string) => {
    const clean = raw.replace(/\D/g, '');
    if (!clean) {
      const nextArr = [...digits];
      nextArr[index] = '';
      onChange(nextArr.join(''));
      return;
    }

    const nextArr = [...digits];
    if (clean.length > 1) {
      for (let k = 0; k < clean.length && index + k < 4; k++) {
        nextArr[index + k] = clean[k];
      }
      const nextVal = nextArr.join('').slice(0, 4);
      onChange(nextVal);
      const focusIdx = Math.min(3, index + clean.length);
      refs.current[focusIdx]?.focus();
      if (nextVal.length === 4 && onComplete) onComplete(nextVal);
      return;
    }

    nextArr[index] = clean[0];
    const nextVal = nextArr.join('');
    onChange(nextVal);
    if (index < 3) {
      refs.current[index + 1]?.focus();
    } else if (nextVal.length === 4 && onComplete) {
      onComplete(nextVal);
    }
  };

  return (
    <div className={`pin-grid${error ? ' bad' : ''}`} role="group" aria-label={getPhrase('create_profile_pin', languageCode)}>
      {digits.map((d, idx) => (
        <input
          key={idx}
          ref={(el) => {
            refs.current[idx] = el;
          }}
          id={`${idPrefix}-${idx}`}
          type="password"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={4}
          autoComplete="off"
          aria-label={getPhrase('pin_digit_position', languageCode).replace('{prefix}', digitPrefix).replace('{index}', String(idx + 1))}
          className="pin-cell"
          value={d}
          disabled={disabled}
          onChange={(e) => setDigit(idx, e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && !digits[idx] && idx > 0) {
              refs.current[idx - 1]?.focus();
            }
          }}
        />
      ))}
    </div>
  );
};
