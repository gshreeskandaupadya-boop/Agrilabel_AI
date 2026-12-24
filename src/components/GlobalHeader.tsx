import React from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage, OCRDiagnostic } from '../../shared/types';
import { TtsDiagnostics } from '../utils/tts';

interface GlobalHeaderProps {
  languageCode: DisplayLanguage;
  diagnostic: OCRDiagnostic | null;
  ttsDiag: TtsDiagnostics;
}

const LANG_LABELS: Record<DisplayLanguage, string> = {
  en: 'English',
  hi: 'हिन्दी (Hindi)',
  kn: 'ಕನ್ನಡ (Kannada)',
};

export const GlobalHeader: React.FC<GlobalHeaderProps> = ({
  languageCode,
  diagnostic,
}) => {
  const tagline = getPhrase('tagline', languageCode);
  const ocrReady =
    Boolean(diagnostic?.executable_found) &&
    (diagnostic?.installed_languages ?? []).some((l) => l === 'eng' || l === 'hin');
  const ocrBadge = getPhrase(ocrReady ? 'scanner_available' : 'scanner_unavailable', languageCode);


  return (
    <header className="agri-topbar" role="banner">
      <div className="agri-brand">
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="38"
          height="38"
          viewBox="0 0 40 40"
          aria-hidden="true"
          focusable="false"
        >
          <path
            d="M20 3 L34 8.5 V19.5 C34 28.2 27.9 34.8 20 37.5 C12.1 34.8 6 28.2 6 19.5 V8.5 Z"
            fill="#14532D"
            stroke="#DCFCE7"
            strokeWidth="2"
          />
          <path
            d="M20 11 C25.5 11.5 28.5 15.8 28 21.5 C23 22 18.8 19.2 18 14.5 C15.2 17 14 21 15 26 C12.2 22.5 12 17 15.5 13 C16.9 11.5 18.4 11 20 11 Z"
            fill="#DCFCE7"
          />
          <path
            d="M19.5 16.5 V28.5"
            stroke="#16A34A"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
        <div>
          <div className="agri-brand-name">{getPhrase('app_title', languageCode)}</div>
          <div className="agri-brand-tag">{tagline}</div>
        </div>
      </div>
      <div className="agri-status-pills">
        <span className="agri-pill">🌐 {LANG_LABELS[languageCode]}</span>
        <span className={ocrReady ? 'agri-pill' : 'agri-pill agri-pill-warn'}>
          📷 {ocrBadge}
        </span>

      </div>
    </header>
  );
};
