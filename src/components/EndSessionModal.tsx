import React from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage, LabelScanResult } from '../../shared/types';
import { DownloadIcon, HazardIcon, LogoutIcon } from './Icons';
import { ModalSheet } from './ModalSheet';

interface EndSessionModalProps {
  languageCode: DisplayLanguage;
  scanResult: LabelScanResult | null;
  pdfDownloadedForScan: boolean;
  onClose: () => void;
  onDownloadPdf: () => void;
  onConfirm: () => void;
}

export const EndSessionModal: React.FC<EndSessionModalProps> = ({
  languageCode,
  scanResult,
  pdfDownloadedForScan,
  onClose,
  onDownloadPdf,
  onConfirm,
}) => {
  const p = (k: string) => getPhrase(k, languageCode);
  const notDownloaded = Boolean(scanResult) && !pdfDownloadedForScan;

  return (
    <ModalSheet title={p('end_session_title')} onClose={onClose} languageCode={languageCode}>
      {notDownloaded && (
        <div className="alert-amber" style={{ display: 'flex', gap: '0.6rem', alignItems: 'center' }}>
          <HazardIcon size={20} />
          <span>
            {p('end_session_not_downloaded_template').replace(
              '{name}',
              // Product names are printed label text: shown verbatim, never translated.
              scanResult?.fields.product_name?.value || p('end_session_this_label')
            )}
          </span>
        </div>
      )}
      <div className="btn-stack" style={{ marginTop: '0.9rem' }}>
        {notDownloaded && (
          <button type="button" className="btn btn-primary btn-wide" onClick={onDownloadPdf}>
            <DownloadIcon size={18} />
            <span>{p('end_session_download_first')}</span>
          </button>
        )}
        <button
          type="button"
          className={`btn ${!notDownloaded ? 'btn-primary ' : ''}btn-wide`}
          onClick={onConfirm}
        >
          <LogoutIcon size={18} />
          <span>{p('end_session')}</span>
        </button>
        <button type="button" className="btn btn-wide" onClick={onClose}>
          {p('end_session_stay')}
        </button>
      </div>
    </ModalSheet>
  );
};
