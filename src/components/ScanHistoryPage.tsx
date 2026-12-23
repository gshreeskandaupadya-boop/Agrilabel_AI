import React, { useState } from 'react';
import {
  DisplayLanguage,
  FieldStatus,
  ProfileSummary,
  ScanHistoryEntry,
} from '../../shared/types';
import { formatShortDate } from '../utils/resultPresentation';
import { CameraIcon, DownloadIcon, SearchIcon, TrashIcon } from './Icons';
import { ModalSheet } from './ModalSheet';
import { StatusChip } from './StatusChip';

interface ScanHistoryPageProps {
  languageCode: DisplayLanguage;
  profile: ProfileSummary | null;
  entries: ScanHistoryEntry[];
  onFilterChange: (filters: { q: string; category: string; date: string }) => void;
  onOpenReport: (scanId: string) => void;
  onDownloadPdfForId: (scanId: string) => Promise<void>;
  onDeleteScan: (scanId: string) => Promise<void>;
  onClearAll: () => Promise<void>;
  onGoScan: () => void;
}

type DeleteTarget =
  | { kind: 'single'; entry: ScanHistoryEntry }
  | { kind: 'all' }
  | null;

export const ScanHistoryPage: React.FC<ScanHistoryPageProps> = ({
  profile,
  entries,
  onFilterChange,
  onOpenReport,
  onDownloadPdfForId,
  onDeleteScan,
  onClearAll,
  onGoScan,
}) => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [dateFilter, setDateFilter] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const hasFilters = Boolean(query.trim() || category !== 'all' || dateFilter);

  const applyFilters = (next: { q: string; category: string; date: string }) => {
    setQuery(next.q);
    setCategory(next.category);
    setDateFilter(next.date);
    onFilterChange(next);
  };

  const openDelete = (target: DeleteTarget) => {
    setConfirmed(false);
    setDeleteTarget(target);
  };

  const executeDelete = async () => {
    if (!deleteTarget || !confirmed) return;
    if (deleteTarget.kind === 'single') {
      await onDeleteScan(deleteTarget.entry.scan_id);
    } else {
      await onClearAll();
    }
    setDeleteTarget(null);
    setConfirmed(false);
  };

  return (
    <div>
      <h1>Saved reports</h1>

      {!profile ? (
        <div className="card" style={{ maxWidth: '540px' }}>
          <p style={{ marginTop: 0 }}>
            Guest sessions do not save reports. Create a local profile to keep your scan history on this device.
          </p>
          <button type="button" className="btn btn-primary" onClick={onGoScan}>
            <CameraIcon size={18} />
            <span>Scan a label</span>
          </button>
        </div>
      ) : (
        <>
          <div className="filters-bar">
            <div className="search-wrap">
              <SearchIcon size={18} />
              <label htmlFor="history-search" className="sr-only">
                Search product name
              </label>
              <input
                id="history-search"
                type="search"
                className="text-input"
                placeholder="Search product name"
                value={query}
                onChange={(e) => applyFilters({ q: e.target.value, category, date: dateFilter })}
              />
            </div>

            <div className="filter-pills" role="group" aria-label="Filter by category">
              {(['all', 'pesticide', 'fertilizer'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={category === cat ? 'active' : ''}
                  aria-pressed={category === cat}
                  onClick={() => applyFilters({ q: query, category: cat, date: dateFilter })}
                >
                  {cat === 'all' ? 'All' : cat === 'pesticide' ? 'Pesticide' : 'Fertilizer'}
                </button>
              ))}
            </div>

            <label htmlFor="history-date" className="sr-only">
              Filter by date
            </label>
            <input
              id="history-date"
              type="date"
              className="text-input"
              style={{ width: 'auto', minHeight: '44px' }}
              value={dateFilter}
              onChange={(e) => applyFilters({ q: query, category, date: e.target.value })}
            />
          </div>

          {entries.length === 0 ? (
            <div className="card" style={{ maxWidth: '520px' }}>
              {hasFilters ? (
                <>
                  <p style={{ marginTop: 0, fontWeight: 700 }}>No report matches your filters.</p>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => applyFilters({ q: '', category: 'all', date: '' })}
                  >
                    Clear filters
                  </button>
                </>
              ) : (
                <>
                  <p style={{ marginTop: 0, fontWeight: 700 }}>No saved reports yet.</p>
                  <p className="muted">Scan a label and it will be saved automatically in your profile.</p>
                  <button type="button" className="btn btn-primary" onClick={onGoScan}>
                    <CameraIcon size={18} />
                    <span>Scan a label</span>
                  </button>
                </>
              )}
            </div>
          ) : (
            <>
              <div className="list-card">
                {entries.map((entry) => {
                  const status =
                    entry.top_status ??
                    (entry.conflicts_detected > 0 ? FieldStatus.CONFLICT : FieldStatus.READ_OK);
                  const displayName =
                    entry.product_name || `${entry.product_category} label`;
                  return (
                    <div key={entry.scan_id} className="list-row">
                      <div className="list-row-main">
                        <strong>{displayName}</strong>
                        <div className="list-row-meta">
                          <span>{formatShortDate(entry.scan_date)}</span>
                          <span>·</span>
                          <span style={{ textTransform: 'capitalize' }}>
                            {entry.product_category}
                          </span>
                        </div>
                      </div>

                      <StatusChip status={status} />

                      <div className="list-row-actions btn-row" style={{ gap: '0.45rem' }}>
                        <button
                          type="button"
                          className="btn btn-small"
                          onClick={() => onOpenReport(entry.scan_id)}
                        >
                          Open
                        </button>
                        <button
                          type="button"
                          className="btn btn-small"
                          disabled={busyId === entry.scan_id}
                          onClick={() => {
                            setBusyId(entry.scan_id);
                            void onDownloadPdfForId(entry.scan_id).finally(() => setBusyId(null));
                          }}
                        >
                          <DownloadIcon size={15} />
                          <span>PDF</span>
                        </button>
                        <button
                          type="button"
                          className="btn-icon danger"
                          aria-label={`Delete report ${displayName}`}
                          onClick={() => openDelete({ kind: 'single', entry })}
                        >
                          <TrashIcon size={17} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <small style={{ marginTop: '0.85rem' }}>
                Photos are never saved. A reopened report shows the printed words without photo clips.
              </small>
              <div style={{ marginTop: '0.65rem' }}>
                <button
                  type="button"
                  className="link-btn danger"
                  onClick={() => openDelete({ kind: 'all' })}
                >
                  Clear all history
                </button>
              </div>
            </>
          )}
        </>
      )}

      {/* Screen 15: Delete confirmation modal / bottom sheet */}
      {deleteTarget && (
        <ModalSheet
          title={deleteTarget.kind === 'all' ? 'Clear all history?' : 'Delete this report?'}
          onClose={() => setDeleteTarget(null)}
        >
          <p style={{ marginTop: 0 }}>
            {deleteTarget.kind === 'all'
              ? `All ${entries.length} saved reports in this profile will be permanently deleted. This cannot be undone.`
              : `${deleteTarget.entry.product_name || deleteTarget.entry.product_category}, ${formatShortDate(deleteTarget.entry.scan_date)}. This cannot be undone.`}
          </p>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            <span>
              {deleteTarget.kind === 'all'
                ? 'Yes, delete all saved reports'
                : 'Yes, delete this report'}
            </span>
          </label>

          <div className="btn-stack">
            <button
              type="button"
              className="btn btn-danger btn-wide"
              disabled={!confirmed}
              onClick={() => void executeDelete()}
            >
              {deleteTarget.kind === 'all' ? 'Clear all history' : 'Delete report'}
            </button>
            <button
              type="button"
              className="btn btn-wide"
              onClick={() => setDeleteTarget(null)}
            >
              Keep it
            </button>
          </div>
        </ModalSheet>
      )}
    </div>
  );
};
