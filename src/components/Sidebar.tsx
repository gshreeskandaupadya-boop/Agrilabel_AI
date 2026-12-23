import React, { useState } from 'react';
import { getPhrase, getReviewStatusNote } from '../../shared/phrases';
import {
  DisplayLanguage,
  NavPage,
  OCRDiagnostic,
  ProductCategory,
  ScanHistoryEntry,
} from '../../shared/types';

const DISPLAY_LANGUAGES: Array<{ label: string; code: DisplayLanguage }> = [
  { label: 'English', code: 'en' },
  { label: 'हिन्दी (Hindi)', code: 'hi' },
  { label: 'ಕನ್ನಡ (Kannada)', code: 'kn' },
];

const NAV_PAGES: Array<{ page: NavPage; phraseKey: string }> = [
  { page: 'Home', phraseKey: 'nav_home' },
  { page: 'Scan Label', phraseKey: 'nav_scan' },
  { page: 'Safety Report', phraseKey: 'nav_report' },
  { page: 'Ask AgriLabel', phraseKey: 'nav_qa' },
  { page: 'Scan History', phraseKey: 'nav_history' },
  { page: 'Help & About', phraseKey: 'nav_about' },
];

interface SidebarProps {
  open: boolean;
  activePage: NavPage;
  languageCode: DisplayLanguage;
  category: ProductCategory;
  ocrLangs: string[];
  diagnostic: OCRDiagnostic | null;
  historyEntries: ScanHistoryEntry[];
  onNavigate: (page: NavPage) => void;
  onChangeLanguage: (lang: DisplayLanguage) => void;
  onChangeCategory: (cat: ProductCategory) => void;
  onToggleOcrLang: (lang: string) => void;
  onRefreshDiagnostics: () => void;
  onDeleteHistoryEntry: (scanId: string) => void;
  onClearAllHistory: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  open,
  activePage,
  languageCode,
  category,
  ocrLangs,
  diagnostic,
  historyEntries,
  onNavigate,
  onChangeLanguage,
  onChangeCategory,
  onToggleOcrLang,
  onRefreshDiagnostics,
  onDeleteHistoryEntry,
  onClearAllHistory,
}) => {
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [confirmDeleteIds, setConfirmDeleteIds] = useState<Record<string, boolean>>({});

  const installed = diagnostic?.installed_languages ?? [];
  const availableOcr = ['eng', 'hin'].filter((l) => installed.includes(l));

  return (
    <aside className={`agri-sidebar ${open ? 'open' : ''}`} aria-label="Sidebar controls">
      <div>
        <h2 className="agri-sidebar-title">AgriLabel AI</h2>
        <p className="agri-sidebar-caption">Label intelligence for agriculture</p>
      </div>

      <div>
        <label htmlFor="display-lang-select" className="agri-label">
          Display language
        </label>
        <select
          id="display-lang-select"
          className="agri-select"
          value={languageCode}
          onChange={(e) => onChangeLanguage(e.target.value as DisplayLanguage)}
        >
          {DISPLAY_LANGUAGES.map((item) => (
            <option key={item.code} value={item.code}>
              {item.label}
            </option>
          ))}
        </select>
        <p className="caption" style={{ marginTop: '0.35rem' }}>
          {getReviewStatusNote(languageCode)}
        </p>
      </div>

      <nav className="agri-nav-list" aria-label="Primary navigation">
        {NAV_PAGES.map(({ page, phraseKey }) => (
          <button
            key={page}
            type="button"
            className={`btn btn-block ${activePage === page ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => onNavigate(page)}
          >
            {getPhrase(phraseKey, languageCode)}
          </button>
        ))}
      </nav>

      <hr className="agri-divider" />

      <div>
        <span className="agri-label">Product category</span>
        <div className="agri-radio-row">
          <label className="agri-radio-option">
            <input
              type="radio"
              name="sidebar_category"
              checked={category === ProductCategory.PESTICIDE}
              onChange={() => onChangeCategory(ProductCategory.PESTICIDE)}
            />
            Pesticide
          </label>
          <label className="agri-radio-option">
            <input
              type="radio"
              name="sidebar_category"
              checked={category === ProductCategory.FERTILIZER}
              onChange={() => onChangeCategory(ProductCategory.FERTILIZER)}
            />
            Fertilizer
          </label>
        </div>
      </div>

      <hr className="agri-divider" />

      <div>
        {diagnostic?.executable_found ? (
          <div className="alert alert-success" style={{ padding: '0.5rem 0.7rem', margin: '0 0 0.45rem' }}>
            Scanner available
          </div>
        ) : (
          <div className="alert alert-error" style={{ padding: '0.5rem 0.7rem', margin: '0 0 0.45rem' }}>
            Scanner unavailable. Check language settings.
          </div>
        )}



        <span className="agri-label" style={{ marginTop: '0.5rem' }}>
          Printed label language
        </span>
        <div className="agri-radio-row" style={{ marginBottom: '0.4rem' }}>
          {availableOcr.map((lang) => (
            <label key={lang} className="agri-radio-option">
              <input
                type="checkbox"
                checked={ocrLangs.includes(lang)}
                onChange={() => onToggleOcrLang(lang)}
              />
              {lang === 'eng' ? 'English' : 'Hindi'}
            </label>
          ))}
        </div>
        <p className="caption" style={{ marginTop: 0 }}>
          Kannada label recognition is not available yet.
        </p>

        <button
          type="button"
          className="btn btn-secondary btn-block"
          onClick={onRefreshDiagnostics}
        >
          Refresh scanner
        </button>

        <details className="agri-expander" style={{ marginTop: '0.5rem' }}>
          <summary>Advanced scanner details</summary>
          <div className="agri-expander-body">
            <p className="caption">
              Engine: {diagnostic?.executable_path || 'Not found'}
            </p>
            <p className="caption">
              {diagnostic?.ocr_test_detail || 'Diagnostics not loaded.'}
            </p>
            <p className="caption">
              Kannada OCR remains disabled by default until verified on 3 real Kannada labels.
            </p>
          </div>
        </details>
      </div>

      <details className="agri-expander">
        <summary>Recent scan history ({historyEntries.length})</summary>
        <div className="agri-expander-body">
          <p className="caption">Saved locally: reports, reduced previews and questions.</p>
          {historyEntries.length === 0 ? (
            <div className="alert alert-info">No saved scans yet.</div>
          ) : (
            <>
              <label className="agri-radio-option" style={{ marginBottom: '0.4rem' }}>
                <input
                  type="checkbox"
                  checked={confirmClearAll}
                  onChange={(e) => setConfirmClearAll(e.target.checked)}
                />
                Confirm clear all
              </label>
              <button
                type="button"
                className="btn btn-secondary btn-block"
                disabled={!confirmClearAll}
                onClick={() => {
                  onClearAllHistory();
                  setConfirmClearAll(false);
                }}
              >
                Clear all history
              </button>
              <div style={{ marginTop: '0.6rem' }}>
                {historyEntries.slice(0, 5).map((entry) => (
                  <div key={entry.scan_id} className="agri-card" style={{ padding: '0.65rem' }}>
                    <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>
                      {entry.product_name || 'Unnamed product'}
                    </div>
                    <p className="caption" style={{ margin: '0.2rem 0' }}>
                      {entry.product_category} · {entry.scan_date.slice(0, 10)}
                    </p>
                    <label className="agri-radio-option" style={{ fontSize: '0.84rem' }}>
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
                      className="btn btn-secondary btn-block"
                      style={{ marginTop: '0.3rem', minHeight: '2.2rem', fontSize: '0.85rem' }}
                      disabled={!confirmDeleteIds[entry.scan_id]}
                      onClick={() => onDeleteHistoryEntry(entry.scan_id)}
                    >
                      Delete
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </details>
    </aside>
  );
};
