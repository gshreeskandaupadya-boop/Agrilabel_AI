import React, { useCallback, useEffect, useState, useRef } from 'react';
import {
  DisplayLanguage,
  LabelScanResult,
  NavPage,
  OCRDiagnostic,
  OCRScanResult,
  ProductCategory,
  QAResponse,
  ScanApiResponse,
  ScanHistoryEntry,
} from '../shared/types';
import { getTtsDiagnostics, TtsDiagnostics } from './utils/tts';
import { Sidebar } from './components/Sidebar';
import { GlobalHeader } from './components/GlobalHeader';
import { SafetyBanner } from './components/SafetyBanner';
import { HomePage } from './components/HomePage';
import {
  ScanLabelPage,
  SideUploadState,
  createEmptySideState,
} from './components/ScanLabelPage';
import { SafetyReportPage } from './components/SafetyReportPage';
import { AskAgriLabelPage } from './components/AskAgriLabelPage';
import { ScanHistoryPage } from './components/ScanHistoryPage';
import { AboutPage } from './components/AboutPage';

export function App() {
  const [activePage, setActivePage] = useState<NavPage>('Home');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [languageCode, setLanguageCode] = useState<DisplayLanguage>('en');
  const [category, setCategory] = useState<ProductCategory>(ProductCategory.PESTICIDE);
  const [ocrLangs, setOcrLangs] = useState<string[]>(['eng']);
  const [diagnostic, setDiagnostic] = useState<OCRDiagnostic | null>(null);
  const [ttsDiag, setTtsDiag] = useState<TtsDiagnostics>(() => getTtsDiagnostics());

  const [frontSide, setFrontSide] = useState<SideUploadState>(() => createEmptySideState());
  const [backSide, setBackSide] = useState<SideUploadState>(() => createEmptySideState());

  const [scanResult, setScanResult] = useState<LabelScanResult | null>(null);
  const activeScanId=useRef<string|null>(null);
  activeScanId.current=scanResult?.scan_id??null;
  const [ocrResult, setOcrResult] = useState<OCRScanResult | null>(null);
  const [thumbnails, setThumbnails] = useState<
    Record<string, { dataUrl: string; width: number; height: number }>
  >({});
  const [scanSource, setScanSource] = useState<string | null>(null);
  const [qaHistory, setQaHistory] = useState<QAResponse[]>([]);
  const [historyEntries, setHistoryEntries] = useState<ScanHistoryEntry[]>([]);
  const [historyFilters, setHistoryFilters] = useState({
    query: '',
    category: 'all',
    datePrefix: '',
  });

  const loadDiagnostics = useCallback(async (refresh = false) => {
    try {
      const resp = await fetch(
        refresh ? '/api/diagnostics/refresh' : '/api/diagnostics',
        { method: refresh ? 'POST' : 'GET' }
      );
      if (resp.ok) {
        const data = (await resp.json()) as OCRDiagnostic;
        setDiagnostic(data);
        setOcrLangs((prev) => {
          const valid = prev.filter((lang) => data.installed_languages.includes(lang));
          return valid.length ? valid : data.installed_languages.slice(0, 1);
        });
      }
    } catch {
      // keep null diagnostic if unreachable
    }
  }, []);

  const loadHistory = useCallback(
    async (filters = historyFilters) => {
      try {
        const params = new URLSearchParams();
        if (filters.query) params.set('q', filters.query);
        if (filters.category) params.set('category', filters.category);
        if (filters.datePrefix) params.set('date', filters.datePrefix);
        const resp = await fetch(`/api/history?${params.toString()}`);
        if (resp.ok) {
          const data = (await resp.json()) as { entries: ScanHistoryEntry[] };
          setHistoryEntries(data.entries ?? []);
        }
      } catch {
        // ignore transient errors
      }
    },
    [historyFilters]
  );

  useEffect(() => {
    void loadDiagnostics(false);
    void loadHistory();

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const updateVoices = () => setTtsDiag(getTtsDiagnostics());
      window.speechSynthesis.addEventListener('voiceschanged', updateVoices);
      return () => {
        window.speechSynthesis.removeEventListener('voiceschanged', updateVoices);
      };
    }
  }, [loadDiagnostics, loadHistory]);

  const handleLanguageChange = (nextLang: DisplayLanguage) => {
    setLanguageCode(nextLang);
    if (scanResult) {
      setScanResult({ ...scanResult, language: nextLang });
    }
  };

  const handleCategoryChange = (nextCat: ProductCategory) => {
    setCategory(nextCat);
    setOcrResult(null);
    if (scanSource) {
      setScanResult(null);
      setThumbnails({});
      setScanSource(null);
    }
  };

  const handleToggleOcrLang = (lang: string) => {
    setOcrLangs((prev) =>
      prev.includes(lang) ? prev.filter((l) => l !== lang) : [...prev, lang]
    );
    setOcrResult(null);
  };

  const activateDemo = async (
    variant: 'educational' | 'rich_mock' = 'educational',
    targetPage: NavPage = 'Safety Report'
  ) => {
    const resp = await fetch('/api/demo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category, language: languageCode, variant }),
    });
    if (!resp.ok) return;
    const data = (await resp.json()) as ScanApiResponse;
    setScanResult(data.scan_result);
    setOcrResult(null);
    setThumbnails({});
    setScanSource(
      variant === 'rich_mock'
        ? 'Synthetic mock fixture — live OCR bypassed'
        : 'Synthetic demo — pre-transcribed text; live OCR bypassed'
    );
    setQaHistory([]);
    setActivePage(targetPage);
  };

  const handleSaveHistory = async (scan: LabelScanResult) => {
    const response = await fetch('/api/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scan, thumbnails }),
    });
    if (!response.ok) throw new Error('Unable to save report');
    await loadHistory();
  };

  const handleReopenScan = async (scanId: string, targetPage: NavPage = 'Safety Report'): Promise<string | null> => {
    const resp = await fetch(`/api/history/${encodeURIComponent(scanId)}`);
    if (!resp.ok) {
      return 'Saved report data could not be loaded (missing or corrupted).';
    }
    const data = (await resp.json()) as { scan: LabelScanResult; thumbnails?: ScanApiResponse["thumbnails"]; qaHistory?: QAResponse[] };
    setScanResult({ ...data.scan, language: languageCode });
    setThumbnails(data.thumbnails??{});
    setCategory(data.scan.product_category);
    setOcrResult(null);
    setFrontSide(createEmptySideState());setBackSide(createEmptySideState());
    setScanSource('Reopened from history');
    setQaHistory(data.qaHistory??[]);
    setActivePage(targetPage);
    return null;
  };

  const handleDeleteHistory = async (scanId: string) => {
    const response=await fetch(`/api/history/${encodeURIComponent(scanId)}`, { method: 'DELETE' });
    if(response.ok&&scanResult?.scan_id===scanId)handleResetScan();
    await loadHistory();
  };

  const handleClearAllHistory = async () => {
    const response=await fetch('/api/history', { method: 'DELETE' });
    if(response.ok)handleResetScan();
    await loadHistory();
  };

  const handleResetScan = () => {
    setScanResult(null);
    setOcrResult(null);
    setThumbnails({});
    setScanSource(null);
    setQaHistory([]);
    setFrontSide(createEmptySideState());
    setBackSide(createEmptySideState());
  };

  return (
    <div className="app-shell">
      <div className="mobile-bar">
        <strong style={{ color: 'var(--agri-forest)' }}>🌱 AgriLabel AI</strong>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ minHeight: '2.2rem', padding: '0.25rem 0.75rem' }}
          onClick={() => setSidebarOpen((s) => !s)}
        >
          {sidebarOpen ? 'Close Menu' : 'Menu'}
        </button>
      </div>

      <Sidebar
        open={sidebarOpen}
        activePage={activePage}
        languageCode={languageCode}
        category={category}
        ocrLangs={ocrLangs}
        diagnostic={diagnostic}
        historyEntries={historyEntries}
        onNavigate={(page) => {
          setActivePage(page);
          setSidebarOpen(false);
        }}
        onChangeLanguage={handleLanguageChange}
        onChangeCategory={handleCategoryChange}
        onToggleOcrLang={handleToggleOcrLang}
        onRefreshDiagnostics={() => void loadDiagnostics(true)}
        onDeleteHistoryEntry={(id) => void handleDeleteHistory(id)}
        onClearAllHistory={() => void handleClearAllHistory()}
      />

      <main className="agri-main">
        <div className="agri-container">
          <GlobalHeader
            languageCode={languageCode}
            diagnostic={diagnostic}
            ttsDiag={ttsDiag}
          />
          <SafetyBanner languageCode={languageCode} />

          {activePage === 'Home' && (
            <HomePage
              languageCode={languageCode}
              diagnostic={diagnostic}
              ttsDiag={ttsDiag}
              onGoScan={() => setActivePage('Scan Label')}
              onRunDemo={(variant) => void activateDemo(variant ?? 'educational')}
            />
          )}

          {activePage === 'Scan Label' && (
            <ScanLabelPage
              languageCode={languageCode}
              category={category}
              onChangeCategory={handleCategoryChange}
              ocrLangs={ocrLangs}
              diagnostic={diagnostic}
              frontSide={frontSide}
              backSide={backSide}
              ocrResult={ocrResult}
              thumbnails={thumbnails}
              onUpdateSide={(side, updater) =>
                side === 'front' ? setFrontSide(updater) : setBackSide(updater)
              }
              onScanComplete={(res) => {
                setScanResult(res.scan_result);
                setCategory(res.scan_result.product_category);
                setOcrResult(res.ocr_result);
                setThumbnails(res.thumbnails);
                setScanSource('Uploaded label');
                setQaHistory([]);
                void loadHistory();
                void fetch(`/api/history/${encodeURIComponent(res.scan_result.scan_id)}`).then(r=>r.ok?r.json():null).then(d=>{if(d&&activeScanId.current===res.scan_result.scan_id)setQaHistory(d.qaHistory??[]);}).catch(()=>{});
                setActivePage('Safety Report');
              }}
              onOcrFailure={(_err, failedOcr, failedThumbs) => {
                setScanResult(null);
                setOcrResult(failedOcr);
                setThumbnails(failedThumbs);
                setQaHistory([]);
              }}
              onRunDemo={(variant) => void activateDemo(variant)}
              onResetScan={handleResetScan}
            />
          )}

          {activePage === 'Safety Report' && (
            <SafetyReportPage
              key={scanResult?.scan_id || 'empty'}
              scan={scanResult}
              scanSource={scanSource}
              languageCode={languageCode}
              thumbnails={thumbnails}
              ttsDiag={ttsDiag}
              onGoScan={() => setActivePage('Scan Label')}
              onRunDemo={() => void activateDemo('educational')}
              onGoQa={() => setActivePage('Ask AgriLabel')}
              onSaveHistory={handleSaveHistory}
            />
          )}

          {activePage === 'Ask AgriLabel' && (
            <AskAgriLabelPage
              key={scanResult?.scan_id||"empty"}
              scan={scanResult}
              languageCode={languageCode}
              thumbnails={thumbnails}
              qaHistory={qaHistory}
              onAppendQa={(resp) => {if(activeScanId.current===scanResult?.scan_id)setQaHistory((prev) => [...prev, resp]);}}
              onClearQa={() => { if(scanResult) void fetch(`/api/history/${encodeURIComponent(scanResult.scan_id)}/qa`,{method:"DELETE"}).then(r=>{if(r.ok)setQaHistory([]);}); }}
              onTryDemoAndStay={() => void activateDemo('educational', 'Ask AgriLabel')}
            />
          )}

          {activePage === 'Scan History' && (
            <ScanHistoryPage
              languageCode={languageCode}
              entries={historyEntries}
              onFilterChange={(nextFilters) => {
                setHistoryFilters(nextFilters);
                void loadHistory(nextFilters);
              }}
              onReopenScan={handleReopenScan}
              onAskScan={(id)=>handleReopenScan(id,"Ask AgriLabel")}
              onDeleteScan={handleDeleteHistory}
              onClearAll={handleClearAllHistory}
            />
          )}

          {activePage === 'Help & About' && (
            <AboutPage
              languageCode={languageCode}
              diagnostic={diagnostic}
              ttsDiag={ttsDiag}
              onRunDemo={() => void activateDemo('educational')}
            />
          )}
        </div>
      </main>
    </div>
  );
}

export default App;
