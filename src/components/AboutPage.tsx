import React from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage, FieldStatus } from '../../shared/types';
import { isHttpMode } from '../utils/apiMode';
import { StatusChip } from './StatusChip';

interface AboutPageProps {
  languageCode: DisplayLanguage;
  onRunDemo: () => void;
}

export const AboutPage: React.FC<AboutPageProps> = ({ languageCode, onRunDemo }) => {
  const p = (k: string) => getPhrase(k, languageCode);
  return (
    <div style={{ maxWidth: '780px' }}>
      <h1>{p('help_heading_new')}</h1>

      <div className="card" style={{ marginBottom: '1rem' }}>
        <h2 style={{ marginTop: 0 }}>{p('about_how_it_works')}</h2>
        <ol style={{ margin: '0.4rem 0 0', paddingLeft: '1.3rem', lineHeight: 1.65 }}>
          <li>
            <strong>{p('about_step_scan_title')}</strong> {p('about_step_scan_body')}
          </li>
          <li>
            <strong>{p('about_step_read_title')}</strong> {p('about_step_read_body')}
          </li>
          <li>
            <strong>{p('about_step_check_title')}</strong> {p('about_step_check_body')}
          </li>
        </ol>
      </div>

      <div className="card" style={{ marginBottom: '1rem' }}>
        <h2 style={{ marginTop: 0 }}>{p('about_status_meanings')}</h2>
        <div className="report-row">
          <StatusChip status={FieldStatus.READ_OK} languageCode={languageCode} />
          <p className="muted" style={{ marginBottom: 0 }}>{p('status_READ_OK')}</p>
        </div>
        <div className="report-row">
          <StatusChip status={FieldStatus.AMBIGUOUS} languageCode={languageCode} />
          <p className="muted" style={{ marginBottom: 0 }}>{p('about_status_ambiguous')}</p>
        </div>
        <div className="report-row">
          <StatusChip status={FieldStatus.UNREADABLE} languageCode={languageCode} />
          <p className="muted" style={{ marginBottom: 0 }}>{p('about_status_unreadable')}</p>
        </div>
        <div className="report-row">
          <StatusChip status={FieldStatus.CONFLICT} languageCode={languageCode} />
          <p className="muted" style={{ marginBottom: 0 }}>{p('about_status_conflict')}</p>
        </div>
        <div className="report-row">
          <StatusChip status={FieldStatus.NOT_DETECTED} languageCode={languageCode} />
          <p className="muted" style={{ marginBottom: 0 }}>{p('about_status_not_detected')}</p>
        </div>
      </div>

      <div className="card" style={{ marginBottom: '1rem' }}>
        <h2 style={{ marginTop: 0 }}>{p('about_limits_heading')}</h2>
        <ul style={{ margin: '0.35rem 0 0', paddingLeft: '1.3rem', lineHeight: 1.6 }}>
          <li>{p('about_limit_no_dose')}</li>
          <li>{p('about_limit_never_chooses')}</li>
          <li>{p('about_limit_label_original')}</li>
          <li>{p('about_limit_drafts')}</li>
          <li>{p('about_limit_photos_never')}</li>
          <li>{p('about_limit_pins')}</li>
        </ul>
      </div>

      <details className="disclosure">
        <summary>{p('about_project')}</summary>
        <div className="disclosure-body">
          <p>
            <strong>{p('about_architecture_label')}</strong> {p('about_architecture_body')}
          </p>
          <p>
            <strong>{p('about_cloud_ai_label')}</strong> {p('about_cloud_ai_before')} <code>.env</code>{p('about_cloud_ai_after')}
          </p>
          <p>
            <strong>{p('about_fonts_label')}</strong> {p('about_fonts_body')}
          </p>
          {!isHttpMode() && (
            <button type="button" className="btn btn-small" onClick={onRunDemo}>
              {p('about_try_sample_report')}
            </button>
          )}
        </div>
      </details>
    </div>
  );
};
