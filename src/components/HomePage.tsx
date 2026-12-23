import React from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage, OCRDiagnostic } from '../../shared/types';
import { TtsDiagnostics } from '../utils/tts';

interface HomePageProps {
  languageCode: DisplayLanguage;
  diagnostic: OCRDiagnostic | null;
  ttsDiag: TtsDiagnostics;
  onGoScan: () => void;
  onRunDemo: (variant?: 'educational' | 'rich_mock') => void;
}

export const HomePage: React.FC<HomePageProps> = ({
  languageCode,
  diagnostic,
  ttsDiag,
  onGoScan,
  onRunDemo,
}) => {
  const features = ['scanner', 'report', 'language', 'voice', 'evidence', 'qa'] as const;

  return (
    <div>
      <section className="agri-hero">
        <div className="agri-hero-title">{getPhrase('hero_title', languageCode)}</div>
        <p className="agri-hero-sub">{getPhrase('tagline', languageCode)}</p>
        <p className="agri-hero-body">{getPhrase('hero_description', languageCode)}</p>
      </section>

      <div className="grid-2" style={{ marginBottom: '0.75rem' }}>
        <button type="button" className="btn btn-primary btn-block" onClick={onGoScan}>
          📷 {getPhrase('cta_scan_label', languageCode)}
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-block"
          onClick={() => onRunDemo('educational')}
        >
          🧪 {getPhrase('cta_try_demo', languageCode)}
        </button>
      </div>

      <div className="agri-section-header">{getPhrase('how_it_works', languageCode)}</div>
      <div className="grid-3">
        {[1, 2, 3].map((step) => (
          <div key={step} className="step-card">
            <div className="step-title">
              {getPhrase(`step_${step}_title`, languageCode)}
            </div>
            <div>{getPhrase(`step_${step}_desc`, languageCode)}</div>
          </div>
        ))}
      </div>

      <div className="agri-section-header">{getPhrase('features_heading', languageCode)}</div>
      <div className="grid-3">
        {features.map((feature) => (
          <div key={feature} className="agri-card" style={{ marginBottom: 0 }}>
            <strong>{getPhrase(`feature_${feature}`, languageCode)}</strong>
            <p className="caption" style={{ marginBottom: 0, marginTop: '0.35rem' }}>
              {getPhrase(`feature_${feature}_desc`, languageCode)}
            </p>
          </div>
        ))}
      </div>

      <div className="grid-2" style={{ marginTop: '1rem' }}>
        <div className="agri-card">
          <strong>⛔ {getPhrase('cannot_do_title', languageCode)}</strong>
          <p style={{ marginBottom: 0, marginTop: '0.45rem' }}>
            {getPhrase('cannot_do_body', languageCode)}
          </p>
        </div>
        <div className="agri-card">
          <strong>💻 Offline &amp; OCR Readiness</strong>
          <p style={{ marginBottom: '0.35rem', marginTop: '0.45rem' }}>
            Tesseract OCR:{' '}
            {diagnostic?.executable_found
              ? `Ready (${diagnostic.version})`
              : 'Not installed'}{' '}
            | Offline Audio: {ttsDiag.detail || ttsDiag.engine_name}
          </p>
          <p className="caption" style={{ marginBottom: 0 }}>
            Local OCR and browser-native speech; optional Gemini or OpenAI Vision and evidence-grounded Q&A when configured. API usage may incur charges.
          </p>
        </div>
      </div>
    </div>
  );
};
