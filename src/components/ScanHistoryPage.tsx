import React, { useState } from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage, ScanHistoryEntry } from '../../shared/types';

interface ScanHistoryPageProps {
  languageCode: DisplayLanguage;
  entries: ScanHistoryEntry[];
  onFilterChange: (filters: { query: string; category: string; datePrefix: string }) => void;
  onAskScan: (id:string)=>Promise<string|null>;
  onReopenScan: (scanId: string) => Promise<string | null>;
  onDeleteScan: (scanId: string) => Promise<void>;
  onClearAll: () => Promise<void>;
}

export const ScanHistoryPage: React.FC<ScanHistoryPageProps> = ({
  languageCode,
  entries,
  onFilterChange,
  onReopenScan,
  onAskScan,
  onDeleteScan,
  onClearAll,
}) => {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [datePrefix, setDatePrefix] = useState('');
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [confirmDeleteIds, setConfirmDeleteIds] = useState<Record<string, boolean>>({});
  const [statusError, setStatusError] = useState<string | null>(null);

  const applyFilter = (nextQ: string, nextCat: string, nextDate: string) => {
    setQuery(nextQ);
    setCategory(nextCat);
    setDatePrefix(nextDate);
    onFilterChange({ query: nextQ, category: nextCat, datePrefix: nextDate });
  };

  return (
    <div>
      <h2>{getPhrase('history_heading', languageCode)}</h2>
      <div className="alert alert-info">
        Scans are saved automatically on this computer with report text, reduced label previews and questions. Open any saved scan to review, ask questions or export.
      </div>

      <div className="grid-3" style={{ marginBottom: '0.85rem' }}>
        <div>
          <label htmlFor="hist-search-input" className="agri-label">
            Search by product name
          </label>
          <input
            id="hist-search-input"
            type="text"
            className="agri-input"
            value={query}
            onChange={(e) => applyFilter(e.target.value, category, datePrefix)}
          />
        </div>
        <div>
          <label htmlFor="hist-cat-select" className="agri-label">
            Category
          </label>
          <select
            id="hist-cat-select"
            className="agri-select"
            value={category}
            onChange={(e) => applyFilter(query, e.target.value, datePrefix)}
          >
            <option value="all">all</option>
            <option value="pesticide">pesticide</option>
            <option value="fertilizer">fertilizer</option>
          </select>
        </div>
        <div>
          <label htmlFor="hist-date-input" className="agri-label">
            Date prefix (YYYY-MM-DD)
          </label>
          <input
            id="hist-date-input"
            type="text"
            className="agri-input"
            placeholder="2026-12-18"
            value={datePrefix}
            onChange={(e) => applyFilter(query, category, e.target.value)}
          />
        </div>
      </div>

      {statusError && <div className="alert alert-error">{statusError}</div>}

      {entries.length === 0 ? (
        <div className="alert alert-info">No matching scan history entries found.</div>
      ) : (
        <>
          <div className="agri-card">
            <label className="agri-radio-option" style={{ marginBottom: '0.5rem' }}>
              <input
                type="checkbox"
                checked={confirmClearAll}
                onChange={(e) => setConfirmClearAll(e.target.checked)}
              />
              I understand that clearing history permanently deletes all saved reports.
            </label>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!confirmClearAll}
              onClick={async () => {
                await onClearAll();
                setConfirmClearAll(false);
              }}
            >
              Clear All Scan History
            </button>
          </div>

          {entries.map((entry) => (
            <div key={entry.scan_id} className="agri-card">
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '1rem',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <div>
                  <strong style={{ fontSize: '1.06rem' }}>
                    {entry.product_name || 'Unnamed product'}
                  </strong>
                  <p className="caption" style={{ margin: '0.2rem 0 0' }}>
                    {entry.product_category} · {entry.scan_date.slice(0, 19)} ·{' '}
                    {entry.scan_summary} · {entry.language.toUpperCase()}
                  </p>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.6rem', alignItems: 'center' }}>
                  {entry.has_full_report ? (
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={async () => {
                        const err = await onReopenScan(entry.scan_id);
                        if (err) setStatusError(err);
                      }}
                    >
                      Open Report
                    </button>
                  ) : (
                    <span className="caption">Summary only</span>
                  )}

                  {entry.has_full_report&&<button className="btn btn-secondary" onClick={async()=>{const err=await onAskScan(entry.scan_id);if(err)setStatusError(err);}}>Ask about label</button>}
                  <label className="agri-radio-option">
                    <input
                      type="checkbox"
                      checked={Boolean(confirmDeleteIds[entry.scan_id])}
                      onChange={(e) =>
                        setConfirmDeleteIds((prev) => ({
                          ...prev,
                          [entry.scan_id]: e.target.checked,
                        }))
                      }
                    />
                    Confirm delete
                  </label>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={!confirmDeleteIds[entry.scan_id]}
                    onClick={() => void onDeleteScan(entry.scan_id)}
                  >
                    Delete
                  </button>
                </div>
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  );
};
