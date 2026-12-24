import React from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage, ProfileSummary } from '../../shared/types';
import {
  AskIcon,
  CameraIcon,
  HelpIcon,
  HistoryIcon,
  HomeIcon,
  LogoMark,
  LogoutIcon,
  ReportIcon,
  SettingsIcon,
  UserIcon,
} from './Icons';
import { GeminiStatusDot } from './GeminiStatusDot';

export type ScreenRoute =
  | 'home'
  | 'scan'
  | 'report'
  | 'ask'
  | 'history'
  | 'help'
  | 'settings';

const LANG_LABEL: Record<DisplayLanguage, string> = {
  en: 'English',
  hi: 'हिन्दी',
  kn: 'ಕನ್ನಡ',
};

interface AppShellChromeProps {
  route: ScreenRoute;
  languageCode: DisplayLanguage;
  profile: ProfileSummary | null; // null = guest
  onNavigate: (next: ScreenRoute) => void;
  onCycleLanguage: () => void;
  onRequestEndSession: () => void;
  isAdmin?: boolean;
}

export const DesktopRail: React.FC<AppShellChromeProps> = ({
  route,
  languageCode,
  profile,
  onNavigate,
  onRequestEndSession,
  isAdmin = false,
}) => {
  const mainItems: Array<{ id: ScreenRoute; label: string; icon: React.ReactNode }> = [
    { id: 'home', label: getPhrase('nav_home_short', languageCode), icon: <HomeIcon size={20} /> },
    { id: 'scan', label: getPhrase('nav_scan_short', languageCode), icon: <CameraIcon size={20} /> },
    { id: 'report', label: getPhrase('nav_report_short', languageCode), icon: <ReportIcon size={20} /> },
    { id: 'ask', label: getPhrase('nav_ask_short', languageCode), icon: <AskIcon size={20} /> },
    { id: 'history', label: getPhrase('nav_history_short', languageCode), icon: <HistoryIcon size={20} /> },
  ];

  const secondaryItems: Array<{ id: ScreenRoute; label: string; icon: React.ReactNode }> = [
    { id: 'help', label: getPhrase('nav_help_short', languageCode), icon: <HelpIcon size={20} /> },
    { id: 'settings', label: getPhrase('nav_settings_short', languageCode), icon: <SettingsIcon size={20} /> },
  ];

  return (
    <aside className="side-rail" aria-label={getPhrase('shell_main_navigation', languageCode)}>
      <div className="brand">
        <LogoMark size={26} />
        <span>
          {getPhrase('app_title', languageCode)}
          <span className="brand-sub">{getPhrase('shell_offline_label_reader', languageCode)}</span>
        </span>
        <span className="brand-dot">
          <GeminiStatusDot languageCode={languageCode} isAdmin={isAdmin} />
        </span>
      </div>

      <nav className="side-nav">
        {mainItems.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`nav-item${route === item.id ? ' active' : ''}`}
            aria-current={route === item.id ? 'page' : undefined}
            onClick={() => onNavigate(item.id)}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}

        <div className="nav-sep" role="separator" />

        {secondaryItems.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`nav-item${route === item.id ? ' active' : ''}`}
            aria-current={route === item.id ? 'page' : undefined}
            onClick={() => onNavigate(item.id)}
          >
            {item.icon}
            <span>{item.label}</span>
          </button>
        ))}
      </nav>

      <div className="rail-foot">
        <div className="rail-profile">
          <span className="avatar" aria-hidden="true">
            <UserIcon size={17} />
          </span>
          <div>
            <strong>{profile ? profile.name : getPhrase('common_guest', languageCode)}</strong>
            <small>{profile ? getPhrase('shell_local_profile', languageCode) : getPhrase('shell_temporary_session', languageCode)}</small>
          </div>
        </div>
        <button type="button" className="btn btn-small btn-wide" onClick={onRequestEndSession}>
          <LogoutIcon size={16} />
          <span>{getPhrase('end_session', languageCode)}</span>
        </button>
      </div>
    </aside>
  );
};

export const MobileTopBar: React.FC<{
  languageCode: DisplayLanguage;
  onCycleLanguage: () => void;
  onOpenSettings: () => void;
  isAdmin?: boolean;
}> = ({ languageCode, onCycleLanguage, onOpenSettings, isAdmin = false }) => (
  <header className="mobile-top">
    <div className="brand">
      <LogoMark size={24} />
      <span>{getPhrase('app_title', languageCode)}</span>
    </div>
    <div className="mobile-top-actions">
      <GeminiStatusDot languageCode={languageCode} isAdmin={isAdmin} />
      <button
        type="button"
        className="lang-btn"
        onClick={onCycleLanguage}
        aria-label={getPhrase('shell_change_language_aria', languageCode).replace('{language}', LANG_LABEL[languageCode])}
      >
        {LANG_LABEL[languageCode]}
      </button>
      <button
        type="button"
        className="btn-icon"
        onClick={onOpenSettings}
        aria-label={getPhrase('shell_open_settings', languageCode)}
      >
        <SettingsIcon size={20} />
      </button>
    </div>
  </header>
);

export const MobileBottomTabs: React.FC<{
  route: ScreenRoute;
  languageCode: DisplayLanguage;
  onNavigate: (next: ScreenRoute) => void;
}> = ({ route, languageCode, onNavigate }) => {
  const tabs: Array<{ id: ScreenRoute; label: string; icon: React.ReactNode }> = [
    { id: 'home', label: getPhrase('nav_home_short', languageCode), icon: <HomeIcon size={20} /> },
    { id: 'scan', label: getPhrase('nav_scan_short', languageCode), icon: <CameraIcon size={20} /> },
    { id: 'report', label: getPhrase('nav_report_short', languageCode), icon: <ReportIcon size={20} /> },
    { id: 'ask', label: getPhrase('nav_ask_short', languageCode), icon: <AskIcon size={20} /> },
    { id: 'history', label: getPhrase('nav_history_short', languageCode), icon: <HistoryIcon size={20} /> },
  ];

  return (
    <nav className="mobile-tabs" aria-label={getPhrase('shell_bottom_tabs', languageCode)}>
      {tabs.map((tab) => (
        <button
          key={tab.id}
          type="button"
          className={`mobile-tab${route === tab.id ? ' active' : ''}`}
          aria-current={route === tab.id ? 'page' : undefined}
          onClick={() => onNavigate(tab.id)}
        >
          {tab.icon}
          <span>{tab.label}</span>
        </button>
      ))}
    </nav>
  );
};
