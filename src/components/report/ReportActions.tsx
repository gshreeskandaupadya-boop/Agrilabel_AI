import React from 'react';
import { getPhrase } from '../../../shared/phrases';
import { DisplayLanguage } from '../../../shared/types';
import { CameraIcon, DownloadIcon, VolumeIcon } from '../Icons';

interface ReportActionsProps {
  languageCode: DisplayLanguage;
  canSpeak: boolean;
  speaking: boolean;
  audioMsg: string;
  noVoiceMessage: string;
  thumbnails: Record<string, { dataUrl: string; width: number; height: number }>;
  showThumbs: boolean;
  onOpenPdf: () => void;
  onToggleSpeech: () => void;
  onGoQa: () => void;
  onGoScan: () => void;
}

/** Desktop action rail + mobile sticky dock (PDF / listen / ask / jump links). */
export const ReportActions: React.FC<ReportActionsProps> = ({
  languageCode,
  canSpeak,
  speaking,
  audioMsg,
  noVoiceMessage,
  thumbnails,
  showThumbs,
  onOpenPdf,
  onToggleSpeech,
  onGoQa,
  onGoScan,
}) => {
  const p = (k: string) => getPhrase(k, languageCode);
  const fill = (k: string, vars: Record<string, string>) => {
    let out = p(k);
    for (const [kk, vv] of Object.entries(vars)) out = out.replace(`{${kk}}`, vv);
    return out;
  };
  const thumbEntries = Object.entries(thumbnails).slice(0, 2);

  return (
    <>
      <aside className="report-side" aria-label={p('report_actions_aria')}>
        <button type="button" className="btn btn-primary btn-wide" onClick={onOpenPdf}>
          <DownloadIcon size={18} />
          <span>{p('report_download_pdf')}</span>
        </button>

        <button type="button" className="btn btn-wide" disabled={!canSpeak} onClick={onToggleSpeech}>
          <VolumeIcon size={18} />
          <span>{speaking ? p('report_stop_reading') : p('report_listen_btn')}</span>
        </button>
        {!canSpeak && <small>{noVoiceMessage}</small>}
        {audioMsg && <small role="status">{audioMsg}</small>}

        <button type="button" className="btn btn-wide" onClick={onGoQa}>
          {p('report_ask_btn')}
        </button>

        <div className="report-jump">
          <a href="#sec-safety">{p('report_sec_safety')}</a>
          <a href="#sec-use">{p('report_sec_crop')}</a>
          <a href="#sec-storage">{p('report_sec_storage')}</a>
          <a href="#sec-about">{p('report_sec_about')}</a>
        </div>

        {showThumbs && thumbEntries.length > 0 && (
          <div className="report-thumbs">
            {thumbEntries.map(([id, t]) => (
              <img key={id} src={t.dataUrl} alt={fill('report_scanned_page_alt_template', { id })} />
            ))}
          </div>
        )}

        <button type="button" className="btn btn-small btn-wide" onClick={onGoScan}>
          <CameraIcon size={16} />
          <span>{p('report_scan_another')}</span>
        </button>
      </aside>

      <div className="mobile-dock">
        <button
          type="button"
          className="btn"
          disabled={!canSpeak}
          onClick={onToggleSpeech}
          aria-label={canSpeak ? p('report_listen_btn') : noVoiceMessage}
        >
          <VolumeIcon size={18} />
          <span>{speaking ? p('report_stop_short') : p('report_listen_short')}</span>
        </button>
        <button type="button" className="btn btn-primary" onClick={onOpenPdf}>
          <DownloadIcon size={18} />
          <span>{p('report_download_pdf_short')}</span>
        </button>
      </div>
    </>
  );
};
