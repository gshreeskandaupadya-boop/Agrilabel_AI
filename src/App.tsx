import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  DisplayLanguage,
  LabelScanResult,
  ProductCategory,
  ProfileSummary,
  QAResponse,
  ScanApiResponse,
  ScanHistoryEntry,
} from '../shared/types';
import { getPhrase } from '../shared/phrases';
import {
  DesktopRail,
  MobileBottomTabs,
  MobileTopBar,
  ScreenRoute,
} from './components/AppShellChrome';
import {
  ClosedSessionScreen,
  CreateProfileScreen,
  LoginScreen,
  WelcomeScreen,
} from './components/AuthScreens';
import { HomePage } from './components/HomePage';
import { SafetyBanner } from './components/SafetyBanner';
import { SafetyReportPage } from './components/SafetyReportPage';
import {
  ScanLabelPage,
  SideUploadState,
  createEmptySideState,
} from './components/ScanLabelPage';
import type { TextScale } from './components/SettingsPage';
import { EndSessionModal } from './components/EndSessionModal';
import { ContactDetailsPrompt } from './components/ContactDetailsPrompt';
import { useOcrDiagnostics } from './hooks/useOcrDiagnostics';
import { useTtsDiagnostics } from './hooks/useTtsDiagnostics';

// Less-used screens load on demand instead of bloating the main bundle.
const AboutPage = lazy(() => import('./components/AboutPage').then((m) => ({ default: m.AboutPage })));
const AskAgriLabelPage = lazy(() => import('./components/AskAgriLabelPage').then((m) => ({ default: m.AskAgriLabelPage })));
const ScanHistoryPage = lazy(() => import('./components/ScanHistoryPage').then((m) => ({ default: m.ScanHistoryPage })));
const SettingsPage = lazy(() => import('./components/SettingsPage').then((m) => ({ default: m.SettingsPage })));
import type { EvidenceClipResult } from './utils/evidenceClips';

import { buildPdfFilename } from './utils/resultPresentation';
import { missingTranslationFields, requestScanTranslations } from './utils/labelTranslation';
import { clearSession } from './utils/authFetch';
import { readSession, writeSession } from './utils/sessionState';
import { stopOfflineSpeech } from './utils/tts';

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
  const [admin, setAdmin] = useState<{ username: string; role: string } | null>(
    saved.admin && typeof saved.admin.username === 'string' ? saved.admin : null
  );
  const isAdminUser = admin?.role === 'admin';
  const appP = (k: string) => getPhrase(k, languageCode);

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
  const [translationLoading, setTranslationLoading] = useState(false);
  const [translationNonce, setTranslationNonce] = useState(0);
  const translationRequestedRef = useRef<Set<string>>(new Set());

  // Diagnostics & History
  const { diagnostic, loadDiagnostics } = useOcrDiagnostics();
  const ttsDiag = useTtsDiagnostics();
  const [historyEntries, setHistoryEntries] = useState<ScanHistoryEntry[]>([]);
  const [historyFilters, setHistoryFilters] = useState({ q: '', category: 'all', date: '' });

  // Screen 19: End session modal
  const [endSessionOpen, setEndSessionOpen] = useState(false);
  // Older profiles prompt once per sign-in for missing email/phone.

  const activeScanIdRef = useRef<string | null>(null);
  activeScanIdRef.current = scanResult?.scan_id ?? null;

  const profileHeaderId = activeProfile ? activeProfile.profile_id : 'guest';

  useEffect(() => {
    writeSession({ gate, route, activeProfile, admin, category, cropHint, scanResult, scanSource, qaHistory, pdfDownloadedForScan });
  }, [gate, route, activeProfile, admin, category, cropHint, scanResult, scanSource, qaHistory, pdfDownloadedForScan]);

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

  // After a refresh, reload the signed-in profile's history.
  useEffect(() => {
    if (saved.gate === 'app' && saved.activeProfile) {
      void loadHistory(saved.activeProfile, { q: '', category: 'all', date: '' });
    }
  }, []);

  // On-demand label translation for hi/kn (also covers old scans and
  // language changes). Translations are saved with the scan server-side,
  // so each scan+language is requested once; Retry clears the guard.
  useEffect(() => {
    if (!scanResult || languageCode === 'en') return;
    const lang = languageCode;
    if (!missingTranslationFields(scanResult, lang).length) return;
    const key = `${scanResult.scan_id}:${lang}`;
    if (translationRequestedRef.current.has(key)) return;
    translationRequestedRef.current.add(key);
    let cancelled = false;
    setTranslationLoading(true);
    requestScanTranslations(scanResult, lang)
      .then((updated) => {
        if (!cancelled) {
          setScanResult((prev) => (prev && prev.scan_id === updated.scan_id ? updated : prev));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setScanResult((prev) =>
            prev ? { ...prev, translation_status: { ...prev.translation_status, [lang]: 'unavailable' as const } } : prev
          );
        }
      })
      .finally(() => {
        if (!cancelled) setTranslationLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanResult?.scan_id, languageCode, translationNonce]);

  const retryTranslation = useCallback(() => {
    if (!scanResult || languageCode === 'en') return;
    translationRequestedRef.current.delete(`${scanResult.scan_id}:${languageCode}`);
    setTranslationNonce((v) => v + 1);
  }, [scanResult, languageCode]);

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
    setScanSource(appP('source_synthetic_sample'));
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
    setQaHistory(data.qaHistory ?? []);
    setPdfDownloadedForScan(true); // Already saved report
    setRoute('report');
  };

  const handleDownloadPdfForScan = async (scan: LabelScanResult, clips: Record<string, EvidenceClipResult>) => {
    // jsPDF is large: load the PDF exporter only when a report is downloaded.
    const { exportReportPdfBlob, triggerDownload } = await import('./utils/exportReports');
    const blob = await exportReportPdfBlob({ ...scan, language: languageCode }, clips);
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
    await handleDownloadPdfForScan({ ...data.scan, language: languageCode }, {});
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
  };

  const handleClearAllHistory = async () => {
    if (!activeProfile) return;
    const resp = await fetch('/api/history', {
      method: 'DELETE',
      headers: { 'x-profile-id': activeProfile.profile_id },
    });
    if (resp.ok) clearSessionData();
    await loadHistory(activeProfile);
  };

  const confirmEndSession = () => {
    setWasGuestClosed(!activeProfile);
    setEndSessionOpen(false);
    clearSessionData();
    clearSession();
    setAdmin(null);
    setActiveProfile(null);
    setHistoryEntries([]);
    setGate('closed');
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
        }}
      />
    );
  }

  if (gate === 'login') {
    return (
      <LoginScreen
        languageCode={languageCode}
        onSignedIn={(profile) => enterApp(profile)}
        onGuest={() => {
          clearSession();
          enterApp(null);
        }}
        onGoCreate={() => setGate('create')}
        onAdminSignedIn={(signedInAdmin) => {
          setAdmin(signedInAdmin);
          enterApp(null);
        }}
      />
    );
  }

  if (gate === 'create') {
    return (
      <CreateProfileScreen
        languageCode={languageCode}
        onCreated={(profile) => {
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
        isAdmin={isAdminUser}
      />

      <div className="app-col">
        <MobileTopBar
          languageCode={languageCode}
          onCycleLanguage={cycleLanguage}
          onOpenSettings={() => setRoute('settings')}
          isAdmin={isAdminUser}
        />
        <SafetyBanner languageCode={languageCode} />

        <main className={`main-area${showDock ? ' has-dock' : ''}`}>
          <Suspense
            fallback={
              <div className="card">
                <p className="muted">{appP('common_loading')}</p>
              </div>
            }
          >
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
                setScanSource(appP('source_uploaded_label'));
                setQaHistory([]);
                setPdfDownloadedForScan(false);
                if (activeProfile) {
                  void loadHistory(activeProfile);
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
              languageCode={languageCode}
              initialCropFilter={cropHint}
              readAloudRate={readAloudRate}
              thumbnails={thumbnails}
              ttsDiag={ttsDiag}
              onGoScan={() => setRoute('scan')}
              onRunDemo={() => void activateDemo('report')}
              onGoQa={() => setRoute('ask')}
              onDownloadPdf={(clips) => {
                if (scanResult) void handleDownloadPdfForScan(scanResult, clips);
              }}
              translationLoading={translationLoading}
              onRetryTranslation={retryTranslation}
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
              onProfileUpdated={(updated) => setActiveProfile(updated)}
              isAdmin={isAdminUser}
              onProfileDeleted={() => {
                clearSession();
                clearSessionData();
                setAdmin(null);
                setActiveProfile(null);
                setHistoryEntries([]);
                setGate('login');
              }}
            />
          )}
          </Suspense>
        </main>
      </div>

      <MobileBottomTabs route={route} languageCode={languageCode} onNavigate={setRoute} />

      {/* Forced completion: profiles missing email/phone/security questions
          (or on a temporary PIN) must finish setup or log out. */}
      {activeProfile?.needs_completion && (
        <ContactDetailsPrompt
          languageCode={languageCode}
          profile={activeProfile}
          onSaved={(updated) => setActiveProfile(updated)}
          onLogout={confirmEndSession}
        />
      )}

      {/* Screen 19: End session modal / bottom sheet */}
      {endSessionOpen && (
        <EndSessionModal
          languageCode={languageCode}
          scanResult={scanResult}
          pdfDownloadedForScan={pdfDownloadedForScan}
          onClose={() => setEndSessionOpen(false)}
          onDownloadPdf={() => {
            if (scanResult) void handleDownloadPdfForScan(scanResult, {});
          }}
          onConfirm={confirmEndSession}
        />
      )}
    </div>
  );
}

export default App;
