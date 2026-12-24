import React from 'react';
import {
  DisplayLanguage,
  FieldStatus,
  ProfileSummary,
  ScanHistoryEntry,
} from '../../shared/types';
import { getPhrase } from '../../shared/phrases';
import { formatShortDate } from '../utils/resultPresentation';
import { isHttpMode } from '../utils/apiMode';
import { CameraIcon } from './Icons';
import { StatusChip } from './StatusChip';

interface HomePageProps {
  languageCode: DisplayLanguage;
  profile: ProfileSummary | null;
  recentEntries: ScanHistoryEntry[];
  onGoScan: () => void;
  onRunDemo: () => void;
  onOpenReport: (scanId: string) => void;
  onGoHistory: () => void;
}

export const HomePage: React.FC<HomePageProps> = ({
  languageCode,
  profile,
  recentEntries,
  onGoScan,
  onRunDemo,
  onOpenReport,
  onGoHistory,
}) => {
  const recent = recentEntries.slice(0, 5);
  const greetingName = profile ? profile.name : getPhrase('common_guest', languageCode);
  const p = (k: string) => getPhrase(k, languageCode);
  const categoryWord = (cat: string) => p(cat === 'fertilizer' || cat === 'Fertilizer' ? 'common_fertilizer' : 'common_pesticide');

  return (
    <div>
      <h1>{p('home_greeting_template').replace('{name}', greetingName)}</h1>
      <p className="lead">{p('home_sub')}</p>

      <div className="hero-scan">
        <div className="hero-scan-copy">
          <h2>{p('home_scan_title')}</h2>
          <p>{p('home_scan_body')}</p>
          <div className="btn-row">
            <button type="button" className="btn btn-primary" onClick={onGoScan}>
              <CameraIcon size={18} />
              <span>{p('home_scan_btn')}</span>
            </button>
            {!isHttpMode() && (
              <button type="button" className="btn" onClick={onRunDemo}>
                {p('home_sample_btn')}
              </button>
            )}
          </div>
        </div>
        <img
          src="/assets/demo/synthetic_label.png"
          alt={p('home_sample_alt')}
          className="hero-tilt"
        />
      </div>

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'baseline',
          marginTop: '1.75rem',
          marginBottom: '0.6rem',
        }}
      >
        <h2 style={{ margin: 0 }}>{p('home_recent')}</h2>
        {recentEntries.length > 5 && (
          <button type="button" className="link-btn" onClick={onGoHistory}>
            {p('home_see_all_template').replace('{count}', String(recentEntries.length))}
          </button>
        )}
      </div>

      {!profile ? (
        <div className="card">
          <p style={{ margin: 0, color: 'var(--muted)' }}>{p('home_guest_note')}</p>
        </div>
      ) : recent.length === 0 ? (
        <div className="card">
          <p style={{ margin: 0, color: 'var(--muted)' }}>{p('home_empty')}</p>
        </div>
      ) : (
        <div className="list-card">
          {recent.map((entry) => {
            const topStatus =
              entry.top_status ??
              (entry.conflicts_detected > 0 ? FieldStatus.CONFLICT : FieldStatus.READ_OK);
            return (
              <div key={entry.scan_id} className="list-row">
                <div className="list-row-main">
                  <strong>{entry.product_name || `${categoryWord(entry.product_category)} ${p('common_label')}`}</strong>
                  <div className="list-row-meta">
                    <span>{formatShortDate(entry.scan_date)}</span>
                    <span>·</span>
                    <span>{categoryWord(entry.product_category)}</span>
                  </div>
                </div>
                <StatusChip status={topStatus} languageCode={languageCode} />
                <button
                  type="button"
                  className="btn btn-small"
                  onClick={() => onOpenReport(entry.scan_id)}
                >
                  {p('common_open')}
                </button>
              </div>
            );
          })}
        </div>
      )}

      <div className="not-do-note">
        <strong>{p('home_wont_do_title')}</strong>
        <p>{p('home_wont_do_body')}</p>
      </div>
    </div>
  );
};
