import React, { useState } from 'react';
import {
  DisplayLanguage,
  FieldStatus,
  ProfileSummary,
  ScanHistoryEntry,
} from '../../shared/types';
import { getPhrase } from '../../shared/phrases';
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
  languageCode,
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
  const p = (k: string) => getPhrase(k, languageCode);
  const fill = (k: string, vars: Record<string, string>) => { let o = p(k); for (const [kk, vv] of Object.entries(vars)) o = o.replace(`{${kk}}`, vv); return o; };
  const categoryWord = (cat: string) => p(cat === 'fertilizer' || cat === 'Fertilizer' ? 'common_fertilizer' : 'common_pesticide');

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
      <h1>{p('history_heading_new')}</h1>

      {!profile ? (
        <div className="card" style={{ maxWidth: '540px' }}>
          <p style={{ marginTop: 0 }}>{p('history_guest_body')}</p>
          <button type="button" className="btn btn-primary" onClick={onGoScan}>
            <CameraIcon size={18} />
            <span>{p('home_scan_btn')}</span>
          </button>
        </div>
      ) : (
        <>
          <div className="filters-bar">
            <div className="search-wrap">
              <SearchIcon size={18} />
              <label htmlFor="history-search" className="sr-only">
                {p('history_search_placeholder')}
              </label>
              <input
                id="history-search"
                type="search"
                className="text-input"
                placeholder={p('history_search_placeholder')}
                value={query}
                onChange={(e) => applyFilters({ q: e.target.value, category, date: dateFilter })}
              />
            </div>

            <div className="filter-pills" role="group" aria-label={p('history_filter_by_category')}>
              {(['all', 'pesticide', 'fertilizer'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={category === cat ? 'active' : ''}
                  aria-pressed={category === cat}
                  onClick={() => applyFilters({ q: query, category: cat, date: dateFilter })}
                >
                  {cat === 'all' ? p('common_all') : cat === 'pesticide' ? p('common_pesticide') : p('common_fertilizer')}
                </button>
              ))}
            </div>

            <label htmlFor="history-date" className="sr-only">
              {p('history_filter_by_date')}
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
                  <p style={{ marginTop: 0, fontWeight: 700 }}>{p('history_no_match_title')}</p>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => applyFilters({ q: '', category: 'all', date: '' })}
                  >
                    {p('history_clear_filters')}
                  </button>
                </>
              ) : (
                <>
                  <p style={{ marginTop: 0, fontWeight: 700 }}>{p('history_empty_title')}</p>
                  <p className="muted">{p('history_empty_body')}</p>
                  <button type="button" className="btn btn-primary" onClick={onGoScan}>
                    <CameraIcon size={18} />
                    <span>{p('home_scan_btn')}</span>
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
                    entry.product_name || `${categoryWord(entry.product_category)} ${p('common_label')}`;
                  return (
                    <div key={entry.scan_id} className="list-row">
                      <div className="list-row-main">
                        <strong>{displayName}</strong>
                        <div className="list-row-meta">
                          <span>{formatShortDate(entry.scan_date)}</span>
                          <span>·</span>
                          <span>{categoryWord(entry.product_category)}</span>
                        </div>
                      </div>

                      <StatusChip status={status} languageCode={languageCode} />

                      <div className="list-row-actions btn-row" style={{ gap: '0.45rem' }}>
                        <button
                          type="button"
                          className="btn btn-small"
                          onClick={() => onOpenReport(entry.scan_id)}
                        >
                          {p('common_open')}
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
                          <span>{p('common_pdf')}</span>
                        </button>
                        <button
                          type="button"
                          className="btn-icon danger"
                          aria-label={fill('history_delete_report_aria', { name: displayName })}
                          onClick={() => openDelete({ kind: 'single', entry })}
                        >
                          <TrashIcon size={17} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <small style={{ marginTop: '0.85rem' }}>{p('history_privacy_note')}</small>
              <div style={{ marginTop: '0.65rem' }}>
                <button
                  type="button"
                  className="link-btn danger"
                  onClick={() => openDelete({ kind: 'all' })}
                >
                  {p('history_clear_all')}
                </button>
              </div>
            </>
          )}
        </>
      )}

      {/* Screen 15: Delete confirmation modal / bottom sheet */}
      {deleteTarget && (
        <ModalSheet
          title={deleteTarget.kind === 'all' ? p('history_delete_all_title') : p('history_delete_one_title')}
          languageCode={languageCode}
          onClose={() => setDeleteTarget(null)}
        >
          <p style={{ marginTop: 0 }}>
            {deleteTarget.kind === 'all'
              ? fill('history_delete_all_body', { count: String(entries.length) })
              : fill('history_delete_one_body', {
                  name: deleteTarget.entry.product_name || categoryWord(deleteTarget.entry.product_category),
                  date: formatShortDate(deleteTarget.entry.scan_date),
                })}
          </p>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            <span>
              {deleteTarget.kind === 'all' ? p('history_yes_delete_all') : p('history_yes_delete_one')}
            </span>
          </label>

          <div className="btn-stack">
            <button
              type="button"
              className="btn btn-danger btn-wide"
              disabled={!confirmed}
              onClick={() => void executeDelete()}
            >
              {deleteTarget.kind === 'all' ? p('history_clear_all') : p('history_delete_report_btn')}
            </button>
            <button
              type="button"
              className="btn btn-wide"
              onClick={() => setDeleteTarget(null)}
            >
              {p('common_keep_it')}
            </button>
          </div>
        </ModalSheet>
      )}
    </div>
  );
};
