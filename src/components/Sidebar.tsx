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

  const p = (k: string) => getPhrase(k, languageCode);

  return (
    <aside className={`agri-sidebar ${open ? 'open' : ''}`} aria-label={p('sidebar_controls')}>
      <div>
        <h2 className="agri-sidebar-title">{p('app_title')}</h2>
        <p className="agri-sidebar-caption">{p('sidebar_caption')}</p>
      </div>

      <div>
        <label htmlFor="display-lang-select" className="agri-label">
          {p('sidebar_display_language')}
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

      <nav className="agri-nav-list" aria-label={p('sidebar_primary_navigation')}>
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
        <span className="agri-label">{p('scan_product_type')}</span>
        <div className="agri-radio-row">
          <label className="agri-radio-option">
            <input
              type="radio"
              name="sidebar_category"
              checked={category === ProductCategory.PESTICIDE}
              onChange={() => onChangeCategory(ProductCategory.PESTICIDE)}
            />
            {p('common_pesticide')}
          </label>
          <label className="agri-radio-option">
            <input
              type="radio"
              name="sidebar_category"
              checked={category === ProductCategory.FERTILIZER}
              onChange={() => onChangeCategory(ProductCategory.FERTILIZER)}
            />
            {p('common_fertilizer')}
          </label>
        </div>
      </div>

      <hr className="agri-divider" />

      <div>
        {diagnostic?.executable_found ? (
          <div className="alert alert-success" style={{ padding: '0.5rem 0.7rem', margin: '0 0 0.45rem' }}>
            {p('scanner_available')}
          </div>
        ) : (
          <div className="alert alert-error" style={{ padding: '0.5rem 0.7rem', margin: '0 0 0.45rem' }}>
            {p('sidebar_scanner_unavailable_check')}
          </div>
        )}



        <span className="agri-label" style={{ marginTop: '0.5rem' }}>
          {p('sidebar_printed_label_language')}
        </span>
        <div className="agri-radio-row" style={{ marginBottom: '0.4rem' }}>
          {availableOcr.map((lang) => (
            <label key={lang} className="agri-radio-option">
              <input
                type="checkbox"
                checked={ocrLangs.includes(lang)}
                onChange={() => onToggleOcrLang(lang)}
              />
              {p(lang === 'eng' ? 'ocr_lang_eng' : 'ocr_lang_hin')}
            </label>
          ))}
        </div>
        <p className="caption" style={{ marginTop: 0 }}>{p('sidebar_kannada_not_available')}</p>

        <button
          type="button"
          className="btn btn-secondary btn-block"
          onClick={onRefreshDiagnostics}
        >
          {p('sidebar_refresh_scanner')}
        </button>

        <details className="agri-expander" style={{ marginTop: '0.5rem' }}>
          <summary>{p('sidebar_advanced_scanner_details')}</summary>
          <div className="agri-expander-body">
            <p className="caption">
              {p('sidebar_engine_template').replace('{value}', diagnostic?.executable_path || p('sidebar_not_found'))}
            </p>
            <p className="caption">
              {diagnostic?.ocr_test_detail || p('sidebar_diagnostics_not_loaded')}
            </p>
            <p className="caption">{p('sidebar_kannada_disabled_note')}</p>
          </div>
        </details>
      </div>

      <details className="agri-expander">
        <summary>{p('sidebar_recent_scan_history_template').replace('{count}', String(historyEntries.length))}</summary>
        <div className="agri-expander-body">
          <p className="caption">{p('sidebar_saved_locally_note')}</p>
          {historyEntries.length === 0 ? (
            <div className="alert alert-info">{p('sidebar_no_saved_scans')}</div>
          ) : (
            <>
              <label className="agri-radio-option" style={{ marginBottom: '0.4rem' }}>
                <input
                  type="checkbox"
                  checked={confirmClearAll}
                  onChange={(e) => setConfirmClearAll(e.target.checked)}
                />
                {p('sidebar_confirm_clear_all')}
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
                {p('history_clear_all')}
              </button>
              <div style={{ marginTop: '0.6rem' }}>
                {historyEntries.slice(0, 5).map((entry) => (
                  <div key={entry.scan_id} className="agri-card" style={{ padding: '0.65rem' }}>
                    <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>
                      {entry.product_name || p('sidebar_unnamed_product')}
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
                      {p('sidebar_confirm_delete')}
                    </label>
                    <button
                      type="button"
                      className="btn btn-secondary btn-block"
                      style={{ marginTop: '0.3rem', minHeight: '2.2rem', fontSize: '0.85rem' }}
                      disabled={!confirmDeleteIds[entry.scan_id]}
                      onClick={() => onDeleteHistoryEntry(entry.scan_id)}
                    >
                      {p('common_delete')}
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
