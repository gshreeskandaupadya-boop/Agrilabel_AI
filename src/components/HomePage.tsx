import React from 'react';
import {
  DisplayLanguage,
  FieldStatus,
  ProfileSummary,
  ScanHistoryEntry,
} from '../../shared/types';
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
  profile,
  recentEntries,
  onGoScan,
  onRunDemo,
  onOpenReport,
  onGoHistory,
}) => {
  const recent = recentEntries.slice(0, 5);
  const greetingName = profile ? profile.name : 'Guest';

  return (
    <div>
      <h1>Hello, {greetingName}</h1>
      <p className="lead">Keep the bottle or bag with you, then scan its label.</p>

      <div className="hero-scan">
        <div className="hero-scan-copy">
          <h2>Scan a label</h2>
          <p>Take a photo of the front, and the back if it has text.</p>
          <div className="btn-row">
            <button type="button" className="btn btn-primary" onClick={onGoScan}>
              <CameraIcon size={18} />
              <span>Scan a label</span>
            </button>
            {!isHttpMode() && (
              <button type="button" className="btn" onClick={onRunDemo}>
                Try a sample
              </button>
            )}
          </div>
        </div>
        <img
          src="/assets/demo/synthetic_label.png"
          alt="Sample synthetic label illustration"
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
        <h2 style={{ margin: 0 }}>Recent reports</h2>
        {recentEntries.length > 5 && (
          <button type="button" className="link-btn" onClick={onGoHistory}>
            See all ({recentEntries.length})
          </button>
        )}
      </div>

      {!profile ? (
        <div className="card">
          <p style={{ margin: 0, color: 'var(--muted)' }}>
            Guest session: reports are temporary and are not saved after you end the session.
          </p>
        </div>
      ) : recent.length === 0 ? (
        <div className="card">
          <p style={{ margin: 0, color: 'var(--muted)' }}>
            No saved reports yet. Scan your first label.
          </p>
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
                  <strong>{entry.product_name || `${entry.product_category} label`}</strong>
                  <div className="list-row-meta">
                    <span>{formatShortDate(entry.scan_date)}</span>
                    <span>·</span>
                    <span style={{ textTransform: 'capitalize' }}>{entry.product_category}</span>
                  </div>
                </div>
                <StatusChip status={topStatus} />
                <button
                  type="button"
                  className="btn btn-small"
                  onClick={() => onOpenReport(entry.scan_id)}
                >
                  Open
                </button>
              </div>
            );
          })}
        </div>
      )}

      <div className="not-do-note">
        <strong>What this app will not do</strong>
        <p>
          It does not calculate doses, choose a spray, name a crop disease, pick a winner between front and back, or approve tank mixing.
        </p>
      </div>
    </div>
  );
};
