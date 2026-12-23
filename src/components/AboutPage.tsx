import React from 'react';
import { DisplayLanguage, FieldStatus } from '../../shared/types';
import { isHttpMode } from '../utils/apiMode';
import { StatusChip } from './StatusChip';

interface AboutPageProps {
  languageCode: DisplayLanguage;
  onRunDemo: () => void;
}

export const AboutPage: React.FC<AboutPageProps> = ({ onRunDemo }) => {
  return (
    <div style={{ maxWidth: '780px' }}>
      <h1>Help and about</h1>

      <div className="card" style={{ marginBottom: '1rem' }}>
        <h2 style={{ marginTop: 0 }}>How it works</h2>
        <ol style={{ margin: '0.4rem 0 0', paddingLeft: '1.3rem', lineHeight: 1.65 }}>
          <li>
            <strong>Scan.</strong> Add clear photos of the front label, and the back if it has text.
          </li>
          <li>
            <strong>Read.</strong> The app reads the printed words on your device without changing them.
          </li>
          <li>
            <strong>Check.</strong> Compare every detail in the report with the actual bottle or bag before use.
          </li>
        </ol>
      </div>

      <div className="card" style={{ marginBottom: '1rem' }}>
        <h2 style={{ marginTop: 0 }}>What the status words mean</h2>
        <div className="report-row">
          <StatusChip status={FieldStatus.READ_OK} />
          <p className="muted" style={{ marginBottom: 0 }}>
            Matches the scanned text. Not independently verified.
          </p>
        </div>
        <div className="report-row">
          <StatusChip status={FieldStatus.AMBIGUOUS} />
          <p className="muted" style={{ marginBottom: 0 }}>
            More than one reading, or the words were not clear. Check the bottle.
          </p>
        </div>
        <div className="report-row">
          <StatusChip status={FieldStatus.UNREADABLE} />
          <p className="muted" style={{ marginBottom: 0 }}>
            Could not read this part clearly. Retake in bright, even light.
          </p>
        </div>
        <div className="report-row">
          <StatusChip status={FieldStatus.CONFLICT} />
          <p className="muted" style={{ marginBottom: 0 }}>
            Two pages say different things. The app never picks a winner.
          </p>
        </div>
        <div className="report-row">
          <StatusChip status={FieldStatus.NOT_DETECTED} />
          <p className="muted" style={{ marginBottom: 0 }}>
            The scan did not find it. It may still be printed on the label.
          </p>
        </div>
      </div>

      <div className="card" style={{ marginBottom: '1rem' }}>
        <h2 style={{ marginTop: 0 }}>Important limits</h2>
        <ul style={{ margin: '0.35rem 0 0', paddingLeft: '1.3rem', lineHeight: 1.6 }}>
          <li>This tool never calculates, scales, or recommends a chemical dose.</li>
          <li>It never chooses a product, diagnoses a crop disease, or approves tank mixing.</li>
          <li>Printed label text is kept in its original language and is not automatically translated.</li>
          <li>Hindi and Kannada interface labels are drafts awaiting native-speaker review.</li>
          <li>Photos are never saved on this device. Reopened reports show text without photo clips.</li>
          <li>Local PINs separate profiles on a shared device. They do not encrypt the report files.</li>
        </ul>
      </div>

      <details className="disclosure">
        <summary>About this project</summary>
        <div className="disclosure-body">
          <p>
            <strong>Architecture:</strong> React 19, TypeScript, Vite, and Express running locally with Tesseract.js OCR, embedded PDF text extraction, verbatim field extraction, front/back conflict preservation, rule-based label Q&amp;A, and A4 PDF generation.
          </p>
          <p>
            <strong>Optional cloud AI:</strong> If an API key is configured in <code>.env</code>, you can opt in per scan or question to use Gemini or OpenAI for assisted reading. When off or unavailable, scanning and Q&amp;A run locally.
          </p>
          <p>
            <strong>Fonts &amp; offline design:</strong> Noto Sans, Noto Sans Devanagari, and Noto Sans Kannada are bundled directly inside the app with zero external CDN requests.
          </p>
          {!isHttpMode() && (
            <button type="button" className="btn btn-small" onClick={onRunDemo}>
              Try a sample report
            </button>
          )}
        </div>
      </details>
    </div>
  );
};
