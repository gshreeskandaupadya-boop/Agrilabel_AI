import React from 'react';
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
}

export const DesktopRail: React.FC<AppShellChromeProps> = ({
  route,
  profile,
  onNavigate,
  onRequestEndSession,
}) => {
  const mainItems: Array<{ id: ScreenRoute; label: string; icon: React.ReactNode }> = [
    { id: 'home', label: 'Home', icon: <HomeIcon size={20} /> },
    { id: 'scan', label: 'Scan', icon: <CameraIcon size={20} /> },
    { id: 'report', label: 'Report', icon: <ReportIcon size={20} /> },
    { id: 'ask', label: 'Ask', icon: <AskIcon size={20} /> },
    { id: 'history', label: 'History', icon: <HistoryIcon size={20} /> },
  ];

  const secondaryItems: Array<{ id: ScreenRoute; label: string; icon: React.ReactNode }> = [
    { id: 'help', label: 'Help and about', icon: <HelpIcon size={20} /> },
    { id: 'settings', label: 'Settings', icon: <SettingsIcon size={20} /> },
  ];

  return (
    <aside className="side-rail" aria-label="Main navigation">
      <div className="brand">
        <LogoMark size={26} />
        <span>
          AgriLabel AI
          <span className="brand-sub">Offline label reader</span>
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
            <strong>{profile ? profile.name : 'Guest'}</strong>
            <small>{profile ? 'Local profile' : 'Temporary session'}</small>
          </div>
        </div>
        <button type="button" className="btn btn-small btn-wide" onClick={onRequestEndSession}>
          <LogoutIcon size={16} />
          <span>End session</span>
        </button>
      </div>
    </aside>
  );
};

export const MobileTopBar: React.FC<{
  languageCode: DisplayLanguage;
  onCycleLanguage: () => void;
  onOpenSettings: () => void;
}> = ({ languageCode, onCycleLanguage, onOpenSettings }) => (
  <header className="mobile-top">
    <div className="brand">
      <LogoMark size={24} />
      <span>AgriLabel AI</span>
    </div>
    <button
      type="button"
      className="lang-btn"
      onClick={onCycleLanguage}
      aria-label={`Change screen language. Current: ${LANG_LABEL[languageCode]}`}
    >
      {LANG_LABEL[languageCode]}
    </button>
    <button
      type="button"
      className="btn-icon"
      onClick={onOpenSettings}
      aria-label="Open settings"
    >
      <SettingsIcon size={20} />
    </button>
  </header>
);

export const MobileBottomTabs: React.FC<{
  route: ScreenRoute;
  onNavigate: (next: ScreenRoute) => void;
}> = ({ route, onNavigate }) => {
  const tabs: Array<{ id: ScreenRoute; label: string; icon: React.ReactNode }> = [
    { id: 'home', label: 'Home', icon: <HomeIcon size={20} /> },
    { id: 'scan', label: 'Scan', icon: <CameraIcon size={20} /> },
    { id: 'report', label: 'Report', icon: <ReportIcon size={20} /> },
    { id: 'ask', label: 'Ask', icon: <AskIcon size={20} /> },
    { id: 'history', label: 'History', icon: <HistoryIcon size={20} /> },
  ];

  return (
    <nav className="mobile-tabs" aria-label="Bottom tabs">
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
