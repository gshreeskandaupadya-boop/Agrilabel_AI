import React from 'react';
import { getReviewStatusNote } from '../../shared/phrases';
import { DisplayLanguage, OCRDiagnostic } from '../../shared/types';
import { STATUS_LABELS } from '../utils/exportReports';
import { TtsDiagnostics } from '../utils/tts';

interface AboutPageProps {
  languageCode: DisplayLanguage;
  diagnostic: OCRDiagnostic | null;
  ttsDiag: TtsDiagnostics;
  onRunDemo: () => void;
}

export const AboutPage: React.FC<AboutPageProps> = ({
  languageCode,
  diagnostic,
  ttsDiag,
  onRunDemo,
}) => {
  return (
    <div>
      <h2>About AgriLabel AI</h2>

      <div className="agri-card">
        <h3>1 · Introduction</h3>
        <p style={{ marginBottom: 0 }}>
          An offline-first agricultural label reading prototype for farmers, workers, retailers and students. Its workflow separates extraction, validation and explanation, with evidence rather than agricultural recommendations.
        </p>
      </div>

      <div className="agri-card">
        <h3>2 · Problem and scope</h3>
        <p style={{ marginBottom: 0 }}>
          Dense labels, small print and language barriers make safety information hard to find. Inputs are front/back label images or PDFs; outputs are extracted text, status, source evidence and evidence-grounded answers. The application does not certify products or provide treatment advice.
        </p>
      </div>

      <div className="agri-card">
        <h3>3 · Tools and actual integration</h3>
        <table className="agri-table">
          <thead>
            <tr>
              <th>Technology</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Gemini or OpenAI Vision and semantic Q&A</td>
              <td>
                Optional cloud Vision and evidence selection via Gemini GenerateContent or OpenAI Responses API. Configure GEMINI_API_KEY (or OPENAI_API_KEY for OpenAI); check connection on Scan Label. Browser TTS remains local.
              </td>
            </tr>
            <tr>
              <td>Tesseract.js + Sharp + pdfjs-dist</td>
              <td>
                Local CPU-only OCR, image preprocessing, quality heuristics, and PDF page rendering.
              </td>
            </tr>
            <tr>
              <td>TypeScript, React, Express, Session History</td>
              <td>UI, frozen JSON contracts, deterministic extraction/validation/Q&amp;A, and persistent local scan history.</td>
            </tr>
            <tr>
              <td>Offline TTS (Browser SpeechSynthesis)</td>
              <td>Optional; depends on locally installed OS/browser voices (no silent English fallback).</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="agri-card">
        <h3>4 · Actual workflow</h3>
        <img
          src="/assets/architecture.svg"
          alt="AgriLabel AI local prototype architecture"
          style={{ width: '100%', maxWidth: '880px', borderRadius: '10px' }}
        />
        <p className="caption" style={{ marginBottom: 0 }}>
          Local processing foundation (optional cloud AI checks supplement these steps)
        </p>
      </div>

      <div className="agri-card">
        <h3>5 · Status Badge Guide &amp; Limitations</h3>
        <div className="alert alert-info">
          READ_OK means text matched scanned OCR text — it does NOT mean the physical label, dose, or product has been independently verified or certified safe.
        </div>
        <ul>
          {Object.entries(STATUS_LABELS).map(([status, desc]) => (
            <li key={status}>
              <code>{status}</code>: {desc}
            </li>
          ))}
        </ul>
        <p>
          OCR engine: {diagnostic?.executable_found ? 'detected' : 'not detected'}; installed packs:{' '}
          {diagnostic?.installed_languages.join(', ') || 'none detected'}.
        </p>
        <p className="caption">
          Real-label accuracy evaluation and native-speaker review are pending. OCR errors, image quality and rule-based extraction can miss or misread information.
        </p>
        <details className="agri-expander">
          <summary>Technical System Diagnostics &amp; Limitations</summary>
          <div className="agri-expander-body">
            <pre className="agri-pre">
              {JSON.stringify(
                {
                  ocr_found: diagnostic?.executable_found ?? false,
                  ocr_engine: diagnostic?.executable_path ?? null,
                  ocr_version: diagnostic?.version ?? null,
                  installed_ocr_languages: diagnostic?.installed_languages ?? [],
                  kannada_ocr_enabled: diagnostic?.kannada_ocr_enabled ?? false,
                  tts_engine: ttsDiag.engine_name,
                  tts_voices: ttsDiag.voices_by_language,
                  evaluation_status: 'PENDING (awaiting 20-30 real annotated labels)',
                },
                null,
                2
              )}
            </pre>
            <p className="caption" style={{ marginBottom: 0 }}>
              {getReviewStatusNote(languageCode)}
            </p>
          </div>
        </details>
      </div>

      <button type="button" className="btn btn-primary" onClick={onRunDemo}>
        Try Sample Demo
      </button>
    </div>
  );
};
