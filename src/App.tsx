import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  DisplayLanguage,
  LabelScanResult,
  OCRDiagnostic,
  ProductCategory,
  ProfileSummary,
  QAResponse,
  ScanApiResponse,
  ScanHistoryEntry,
} from '../shared/types';
import { AboutPage } from './components/AboutPage';
import {
  DesktopRail,
  MobileBottomTabs,
  MobileTopBar,
  ScreenRoute,
} from './components/AppShellChrome';
import { AskAgriLabelPage } from './components/AskAgriLabelPage';
import {
  ClosedSessionScreen,
  CreateProfileScreen,
  LoginScreen,
  WelcomeScreen,
} from './components/AuthScreens';
import { HomePage } from './components/HomePage';
import { DownloadIcon, HazardIcon, LogoutIcon } from './components/Icons';
import { ModalSheet } from './components/ModalSheet';
import { SafetyBanner } from './components/SafetyBanner';
import { SafetyReportPage } from './components/SafetyReportPage';
import { ScanHistoryPage } from './components/ScanHistoryPage';
import {
  ScanLabelPage,
  SideUploadState,
  createEmptySideState,
} from './components/ScanLabelPage';
import { SettingsPage, TextScale } from './components/SettingsPage';
import { EvidenceClipResult } from './utils/evidenceClips';
import { exportPdfBlob, triggerDownload } from './utils/exportReports';
import { buildPdfFilename } from './utils/resultPresentation';
import { clearSession } from './utils/authFetch';
import { readSession, writeSession } from './utils/sessionState';
import { TtsDiagnostics, getTtsDiagnostics, stopOfflineSpeech } from './utils/tts';

type GateView = 'welcome' | 'login' | 'create' | 'app' | 'closed';

const WELCOMED_KEY = 'agrilabel_welcomed_v2';
const LANG_KEY = 'agrilabel_lang_v2';
const SCALE_KEY = 'agrilabel_scale_v2';
const RATE_KEY = 'agrilabel_tts_rate_v2';

function readStored<T extends string>(key: string, fallback: T, allowed: readonly T[]): T {
  try {
    const val = window.localStorage.getItem(key) as T | null;
    if (val && allowed.includes(val)) return val;
  } catch {
    // Ignore storage errors
  }
  return fallback;
}

function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage errors
  }
}

export function App() {
  const [saved] = useState(readSession);
  const [gate, setGate] = useState<GateView>(() => {
    if (saved.gate) return saved.gate;
    try {
      return window.localStorage.getItem(WELCOMED_KEY) === '1' ? 'login' : 'welcome';
    } catch {
      return 'welcome';
    }
  });
  const [route, setRoute] = useState<ScreenRoute>(saved.route ?? 'home');

  // Preferences (persisted locally — no sensitive data)
  const [languageCode, setLanguageCode] = useState<DisplayLanguage>(() =>
    readStored<DisplayLanguage>(LANG_KEY, 'en', ['en', 'hi', 'kn'])
  );
  const [textScale, setTextScale] = useState<TextScale>(() =>
    readStored<TextScale>(SCALE_KEY, '100', ['100', '115', '130'])
  );
  const [readAloudRate, setReadAloudRate] = useState<number>(() => {
    try {
      const n = Number(window.localStorage.getItem(RATE_KEY) || '1');
      return n >= 0.8 && n <= 1.4 ? n : 1.0;
    } catch {
      return 1.0;
    }
  });
  const [ocrLangs, setOcrLangs] = useState<string[]>(['eng']);

  // Profiles & session
  const [profiles, setProfiles] = useState<ProfileSummary[]>([]);
  const [profilesLoading, setProfilesLoading] = useState(true);
  const [activeProfile, setActiveProfile] = useState<ProfileSummary | null>(saved.activeProfile ?? null); // null = guest
  const [wasGuestClosed, setWasGuestClosed] = useState(false);

  // Active scan state (strictly in memory — photos never saved)
  const [category, setCategory] = useState<ProductCategory>(saved.category ?? ProductCategory.PESTICIDE);
  const [cropHint, setCropHint] = useState<string>(saved.cropHint ?? '');
  const [frontSide, setFrontSide] = useState<SideUploadState>(createEmptySideState);
  const [backSide, setBackSide] = useState<SideUploadState>(createEmptySideState);
  const [scanResult, setScanResult] = useState<LabelScanResult | null>(saved.scanResult ?? null);
  const [thumbnails, setThumbnails] = useState<
    Record<string, { dataUrl: string; width: number; height: number }>
  >({});
  const [scanSource, setScanSource] = useState<string | null>(saved.scanSource ?? null);
  const [qaHistory, setQaHistory] = useState<QAResponse[]>(saved.qaHistory ?? []);
  const [pdfDownloadedForScan, setPdfDownloadedForScan] = useState<boolean>(saved.pdfDownloadedForScan ?? false);

  // Diagnostics & History
  const [diagnostic, setDiagnostic] = useState<OCRDiagnostic | null>(null);
  const [ttsDiag, setTtsDiag] = useState<TtsDiagnostics>(() => getTtsDiagnostics());
  const [historyEntries, setHistoryEntries] = useState<ScanHistoryEntry[]>([]);
  const [historyFilters, setHistoryFilters] = useState({ q: '', category: 'all', date: '' });

  // Screen 19: End session modal
  const [endSessionOpen, setEndSessionOpen] = useState(false);

  const activeScanIdRef = useRef<string | null>(null);
  activeScanIdRef.current = scanResult?.scan_id ?? null;

  const profileHeaderId = activeProfile ? activeProfile.profile_id : 'guest';

  useEffect(() => {
    writeSession({ gate, route, activeProfile, category, cropHint, scanResult, scanSource, qaHistory, pdfDownloadedForScan });
  }, [gate, route, activeProfile, category, cropHint, scanResult, scanSource, qaHistory, pdfDownloadedForScan]);

  // Apply root text scale (100% / 115% / 130%)
  useEffect(() => {
    document.documentElement.dataset.scale = textScale;
    writeStored(SCALE_KEY, textScale);
  }, [textScale]);

  useEffect(() => {
    writeStored(LANG_KEY, languageCode);
    document.documentElement.lang = languageCode;
  }, [languageCode]);

  useEffect(() => {
    writeStored(RATE_KEY, String(readAloudRate));
  }, [readAloudRate]);

  const loadProfiles = useCallback(async () => {
    setProfilesLoading(true);
    try {
      const resp = await fetch('/api/profiles');
      if (resp.ok) {
        const data = (await resp.json()) as { profiles: ProfileSummary[] };
        setProfiles(data.profiles ?? []);
      }
    } finally {
      setProfilesLoading(false);
    }
  }, []);

  const loadDiagnostics = useCallback(async (refresh = false) => {
    try {
      const resp = await fetch(refresh ? '/api/diagnostics/refresh' : '/api/diagnostics', {
        method: refresh ? 'POST' : 'GET',
      });
      if (resp.ok) setDiagnostic((await resp.json()) as OCRDiagnostic);
    } catch {
      // Ignore offline check error
    }
  }, []);

  const loadHistory = useCallback(
    async (profile: ProfileSummary | null, filters?: { q: string; category: string; date: string }) => {
      if (!profile) {
        setHistoryEntries([]);
        return;
      }
      const f = filters ?? historyFilters;
      const params = new URLSearchParams();
      if (f.q.trim()) params.set('q', f.q.trim());
      if (f.category && f.category !== 'all') params.set('category', f.category);
      if (f.date) params.set('date', f.date);
      try {
        const resp = await fetch(`/api/history?${params.toString()}`, {
          headers: { 'x-profile-id': profile.profile_id },
        });
        if (resp.ok) {
          const data = (await resp.json()) as { entries: ScanHistoryEntry[] };
          setHistoryEntries(data.entries ?? []);
        }
      } catch {
        // Ignore transient failure
      }
    },
    [historyFilters]
  );

  useEffect(() => {
    void loadProfiles();
    void loadDiagnostics(false);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const updateVoices = () => setTtsDiag(getTtsDiagnostics());
      window.speechSynthesis.addEventListener('voiceschanged', updateVoices);
      return () => {
        window.speechSynthesis.removeEventListener('voiceschanged', updateVoices);
      };
    }
  }, [loadProfiles, loadDiagnostics]);

  // After a refresh, reload the signed-in profile's history.
  useEffect(() => {
    if (saved.gate === 'app' && saved.activeProfile) {
      void loadHistory(saved.activeProfile, { q: '', category: 'all', date: '' });
    }
  }, []);

  const handleLanguageChange = (nextLang: DisplayLanguage) => {
    setLanguageCode(nextLang);
    if (scanResult) {
      setScanResult({ ...scanResult, language: nextLang });
    }
    if (activeProfile) {
      void fetch(`/api/profiles/${encodeURIComponent(activeProfile.profile_id)}/language`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ language: nextLang }),
      }).catch(() => {});
    }
  };

  const cycleLanguage = () => {
    const order: DisplayLanguage[] = ['en', 'hi', 'kn'];
    const next = order[(order.indexOf(languageCode) + 1) % order.length];
    handleLanguageChange(next);
  };

  const handleToggleOcrLang = (lang: string) => {
    setOcrLangs((prev) => {
      const exists = prev.includes(lang);
      if (exists && prev.length === 1) return prev;
      return exists ? prev.filter((l) => l !== lang) : [...prev, lang];
    });
  };

  const clearSessionData = () => {
    stopOfflineSpeech();
    setScanResult(null);
    setThumbnails({});
    setScanSource(null);
    setQaHistory([]);
    setFrontSide(createEmptySideState());
    setBackSide(createEmptySideState());
    setCropHint('');
    setPdfDownloadedForScan(false);
  };

  const enterApp = (profile: ProfileSummary | null) => {
    clearSessionData();
    setActiveProfile(profile);
    if (profile) {
      setLanguageCode(profile.language);
    }
    setRoute('home');
    setGate('app');
    void loadHistory(profile, { q: '', category: 'all', date: '' });
  };

  const activateDemo = async (target: ScreenRoute = 'report') => {
    const resp = await fetch('/api/demo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category, language: languageCode, variant: 'rich_mock' }),
    });
    if (!resp.ok) return;
    const data = (await resp.json()) as ScanApiResponse;
    setScanResult(data.scan_result);
    setThumbnails({});
    setScanSource('Synthetic sample — pre-transcribed text; live OCR bypassed');
    setQaHistory([]);
    setPdfDownloadedForScan(false);
    setRoute(target);
  };

  const handleOpenReport = async (scanId: string) => {
    if (!activeProfile) return;
    const resp = await fetch(`/api/history/${encodeURIComponent(scanId)}`, {
      headers: { 'x-profile-id': activeProfile.profile_id },
    });
    if (!resp.ok) return;
    const data = (await resp.json()) as {
      scan: LabelScanResult;
      qaHistory?: QAResponse[];
    };
    setScanResult({ ...data.scan, language: languageCode });
    setThumbnails({}); // Photos are never saved
    setCategory(data.scan.product_category);
    setScanSource('Reopened from history (no photo clips saved)');
    setQaHistory(data.qaHistory ?? []);
    setPdfDownloadedForScan(true); // Already saved report
    setRoute('report');
  };

  const handleDownloadPdfForScan = (scan: LabelScanResult, clips: Record<string, EvidenceClipResult>) => {
    const blob = exportPdfBlob(scan, clips);
    triggerDownload(buildPdfFilename(scan), blob, 'application/pdf');
    if (scanResult?.scan_id === scan.scan_id) {
      setPdfDownloadedForScan(true);
    }
  };

  const handleDownloadPdfForId = async (scanId: string) => {
    if (!activeProfile) return;
    const resp = await fetch(`/api/history/${encodeURIComponent(scanId)}`, {
      headers: { 'x-profile-id': activeProfile.profile_id },
    });
    if (!resp.ok) return;
    const data = (await resp.json()) as { scan: LabelScanResult };
    handleDownloadPdfForScan(data.scan, {});
  };

  const handleDeleteHistory = async (scanId: string) => {
    if (!activeProfile) return;
    const resp = await fetch(`/api/history/${encodeURIComponent(scanId)}`, {
      method: 'DELETE',
      headers: { 'x-profile-id': activeProfile.profile_id },
    });
    if (resp.ok && scanResult?.scan_id === scanId) {
      clearSessionData();
    }
    await loadHistory(activeProfile);
    await loadProfiles();
  };

  const handleClearAllHistory = async () => {
    if (!activeProfile) return;
    const resp = await fetch('/api/history', {
      method: 'DELETE',
      headers: { 'x-profile-id': activeProfile.profile_id },
    });
    if (resp.ok) clearSessionData();
    await loadHistory(activeProfile);
    await loadProfiles();
  };

  const confirmEndSession = () => {
    setWasGuestClosed(!activeProfile);
    setEndSessionOpen(false);
    clearSessionData();
    clearSession();
    setActiveProfile(null);
    setHistoryEntries([]);
    setGate('closed');
    void loadProfiles();
  };

  // ---- Gate views: 01, 02, 03, 04, 20 ----
  if (gate === 'welcome') {
    return (
      <WelcomeScreen
        languageCode={languageCode}
        onChangeLanguage={setLanguageCode}
        onContinue={() => {
          writeStored(WELCOMED_KEY, '1');
          setGate('login');
          void loadProfiles();
        }}
      />
    );
  }

  if (gate === 'login') {
    return (
      <LoginScreen
        languageCode={languageCode}
        profiles={profiles}
        loading={profilesLoading}
        onSignedIn={(profile) => enterApp(profile)}
        onGuest={() => {
          clearSession();
          enterApp(null);
        }}
        onGoCreate={() => setGate('create')}
        onRefreshProfiles={loadProfiles}
      />
    );
  }

  if (gate === 'create') {
    return (
      <CreateProfileScreen
        languageCode={languageCode}
        onCreated={(profile) => {
          void loadProfiles();
          enterApp(profile);
        }}
        onBack={() => setGate('login')}
      />
    );
  }

  if (gate === 'closed') {
    return (
      <ClosedSessionScreen
        languageCode={languageCode}
        wasGuest={wasGuestClosed}
        onSignInAgain={() => {
          void loadProfiles();
          setGate('login');
        }}
      />
    );
  }

  // ---- Authenticated / Guest App Shell (05–19) ----
  const showDock = route === 'report' && Boolean(scanResult);

  return (
    <div className="app-shell">
      <DesktopRail
        route={route}
        languageCode={languageCode}
        profile={activeProfile}
        onNavigate={setRoute}
        onCycleLanguage={cycleLanguage}
        onRequestEndSession={() => setEndSessionOpen(true)}
      />

      <div className="app-col">
        <MobileTopBar
          languageCode={languageCode}
          onCycleLanguage={cycleLanguage}
          onOpenSettings={() => setRoute('settings')}
        />
        <SafetyBanner languageCode={languageCode} />

        <main className={`main-area${showDock ? ' has-dock' : ''}`}>
          {route === 'home' && (
            <HomePage
              languageCode={languageCode}
              profile={activeProfile}
              recentEntries={historyEntries}
              onGoScan={() => setRoute('scan')}
              onRunDemo={() => void activateDemo('report')}
              onOpenReport={(id) => void handleOpenReport(id)}
              onGoHistory={() => setRoute('history')}
            />
          )}

          {route === 'scan' && (
            <ScanLabelPage
              languageCode={languageCode}
              category={category}
              onChangeCategory={setCategory}
              cropHint={cropHint}
              onChangeCropHint={setCropHint}
              ocrLangs={ocrLangs}
              diagnostic={diagnostic}
              profileHeaderId={profileHeaderId}
              frontSide={frontSide}
              backSide={backSide}
              onUpdateSide={(side, updater) =>
                side === 'front' ? setFrontSide(updater) : setBackSide(updater)
              }
              onBeforeReading={() => {
                setScanResult(null);
                setThumbnails({});
                setQaHistory([]);
                setPdfDownloadedForScan(false);
              }}
              onScanComplete={(res) => {
                setScanResult(res.scan_result);
                setCategory(res.scan_result.product_category);
                setThumbnails(res.thumbnails);
                setScanSource('Uploaded label');
                setQaHistory([]);
                setPdfDownloadedForScan(false);
                if (activeProfile) {
                  void loadHistory(activeProfile);
                  void loadProfiles();
                }
                setRoute('report');
              }}
              onOcrFailure={(_err, _failedOcr, failedThumbs) => {
                setScanResult(null);
                setThumbnails(failedThumbs);
                setQaHistory([]);
              }}
              onOpenSettings={() => setRoute('settings')}
            />
          )}

          {route === 'report' && (
            <SafetyReportPage
              key={scanResult?.scan_id || 'empty'}
              scan={scanResult}
              scanSource={scanSource}
              languageCode={languageCode}
              initialCropFilter={cropHint}
              readAloudRate={readAloudRate}
              thumbnails={thumbnails}
              ttsDiag={ttsDiag}
              onGoScan={() => setRoute('scan')}
              onRunDemo={() => void activateDemo('report')}
              onGoQa={() => setRoute('ask')}
              onDownloadPdf={(clips) => {
                if (scanResult) handleDownloadPdfForScan(scanResult, clips);
              }}
            />
          )}

          {route === 'ask' && (
            <AskAgriLabelPage
              key={scanResult?.scan_id || 'empty'}
              scan={scanResult}
              languageCode={languageCode}
              profileHeaderId={profileHeaderId}
              qaHistory={qaHistory}
              onAppendQa={(resp) => {
                if (activeScanIdRef.current === scanResult?.scan_id) {
                  setQaHistory((prev) => [...prev, resp]);
                }
              }}
              onClearQa={() => {
                if (scanResult && activeProfile) {
                  void fetch(
                    `/api/history/${encodeURIComponent(scanResult.scan_id)}/qa`,
                    {
                      method: 'DELETE',
                      headers: { 'x-profile-id': activeProfile.profile_id },
                    }
                  ).catch(() => {});
                }
                setQaHistory([]);
              }}
              onGoScan={() => setRoute('scan')}
              onTryDemoAndStay={() => void activateDemo('ask')}
            />
          )}

          {route === 'history' && (
            <ScanHistoryPage
              languageCode={languageCode}
              profile={activeProfile}
              entries={historyEntries}
              onFilterChange={(next) => {
                setHistoryFilters(next);
                void loadHistory(activeProfile, next);
              }}
              onOpenReport={(id) => void handleOpenReport(id)}
              onDownloadPdfForId={handleDownloadPdfForId}
              onDeleteScan={handleDeleteHistory}
              onClearAll={handleClearAllHistory}
              onGoScan={() => setRoute('scan')}
            />
          )}

          {route === 'help' && (
            <AboutPage
              languageCode={languageCode}
              onRunDemo={() => void activateDemo('report')}
            />
          )}

          {route === 'settings' && (
            <SettingsPage
              languageCode={languageCode}
              textScale={textScale}
              ocrLangs={ocrLangs}
              readAloudRate={readAloudRate}
              profile={activeProfile}
              diagnostic={diagnostic}
              ttsDiag={ttsDiag}
              onChangeLanguage={handleLanguageChange}
              onChangeTextScale={setTextScale}
              onToggleOcrLang={handleToggleOcrLang}
              onChangeReadAloudRate={setReadAloudRate}
              onRefreshDiagnostics={() => void loadDiagnostics(true)}
              onOpenHelp={() => setRoute('help')}
              onRequestEndSession={() => setEndSessionOpen(true)}
              onProfileDeleted={() => {
                clearSession();
                clearSessionData();
                setActiveProfile(null);
                setHistoryEntries([]);
                void loadProfiles();
                setGate('login');
              }}
            />
          )}
        </main>
      </div>

      <MobileBottomTabs route={route} onNavigate={setRoute} />

      {/* Screen 19: End session modal / bottom sheet */}
      {endSessionOpen && (
        <ModalSheet
          title="End this session?"
          onClose={() => setEndSessionOpen(false)}
        >
          {scanResult && !pdfDownloadedForScan && (
            <div className="alert-amber" style={{ display: 'flex', gap: '0.6rem', alignItems: 'center' }}>
              <HazardIcon size={20} />
              <span>
                The report for <strong>{scanResult.fields.product_name?.value || 'this label'}</strong> has not been downloaded.
              </span>
            </div>
          )}
          <div className="btn-stack" style={{ marginTop: '0.9rem' }}>
            {scanResult && !pdfDownloadedForScan && (
              <button
                type="button"
                className="btn btn-primary btn-wide"
                onClick={() => handleDownloadPdfForScan(scanResult, {})}
              >
                <DownloadIcon size={18} />
                <span>Download PDF first</span>
              </button>
            )}
            <button
              type="button"
              className={`btn ${!scanResult || pdfDownloadedForScan ? 'btn-primary ' : ''}btn-wide`}
              onClick={confirmEndSession}
            >
              <LogoutIcon size={18} />
              <span>End session</span>
            </button>
            <button
              type="button"
              className="btn btn-wide"
              onClick={() => setEndSessionOpen(false)}
            >
              Stay here
            </button>
          </div>
        </ModalSheet>
      )}
    </div>
  );
}

export default App;
