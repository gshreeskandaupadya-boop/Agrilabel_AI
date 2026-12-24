import React from 'react';
import { getPhrase } from '../../../shared/phrases';
import { DisplayLanguage, LabelScanResult } from '../../../shared/types';
import { EvidenceClipResult } from '../../utils/evidenceClips';
import { FieldCardData } from '../../utils/fieldCards';
import { sourceSideLabel } from '../../utils/resultPresentation';
import { EvidenceCanvas } from '../EvidenceCanvas';
import { DownloadIcon, ReportIcon } from '../Icons';
import { ModalSheet } from '../ModalSheet';

interface EvidenceModalProps {
  scan: LabelScanResult;
  card: FieldCardData;
  thumbnails: Record<string, { dataUrl: string; width: number; height: number }>;
  languageCode: DisplayLanguage;
  onClose: () => void;
}

/** Screen 11: evidence clip on the source photo. */
export const EvidenceModal: React.FC<EvidenceModalProps> = ({
  scan,
  card,
  thumbnails,
  languageCode,
  onClose,
}) => {
  const p = (k: string) => getPhrase(k, languageCode);
  const imageId = card.bounding_boxes[0]?.image_id || scan.fields[card.field_name]?.source_image_id;
  return (
    <ModalSheet title={card.title} onClose={onClose} languageCode={languageCode}>
      <div className="evidence-stage">
        <EvidenceCanvas
          imageId={imageId}
          boxes={card.bounding_boxes}
          thumbnails={thumbnails}
          largeView
          languageCode={languageCode}
        />
      </div>
      {card.value && (
        <p className="report-val" style={{ marginTop: 0 }}>{card.value}</p>
      )}
      <small>
        {sourceSideLabel(scan, imageId, scan.fields[card.field_name]?.source_page, languageCode)}.{' '}
        {p('report_evidence_box_note')}
      </small>
      <div style={{ marginTop: '1rem' }}>
        <button type="button" className="btn btn-wide" onClick={onClose}>
          {p('common_close')}
        </button>
      </div>
    </ModalSheet>
  );
};

interface ConflictModalProps {
  scan: LabelScanResult;
  card: FieldCardData;
  languageCode: DisplayLanguage;
  onClose: () => void;
}

/** Screen 12: front/back conflict comparison. The app never picks a winner. */
export const ConflictModal: React.FC<ConflictModalProps> = ({ scan, card, languageCode, onClose }) => {
  const p = (k: string) => getPhrase(k, languageCode);
  return (
    <ModalSheet title={p('status_chip_CONFLICT')} onClose={onClose} languageCode={languageCode}>
      <p className="muted" style={{ marginTop: 0 }}>{card.title}</p>
      <div className="conflict-grid">
        {card.candidate_values.map((cand, idx) => (
          <div key={idx} className="conflict-card">
            <small>{sourceSideLabel(scan, cand.source_image_id, null, languageCode)}</small>
            <strong className="conflict-val">{cand.value}</strong>
            {cand.source_quotation && (
              <pre className="quote-box" style={{ marginBottom: 0 }}>“{cand.source_quotation}”</pre>
            )}
          </div>
        ))}
      </div>
      <p style={{ marginTop: '0.85rem', fontWeight: 600 }}>{p('report_conflict_modal_body')}</p>
      <button type="button" className="btn btn-primary btn-wide" onClick={onClose}>
        {p('report_i_will_check_bottle')}
      </button>
    </ModalSheet>
  );
};

interface PdfReadyModalProps {
  filename: string;
  clips: Record<string, EvidenceClipResult>;
  languageCode: DisplayLanguage;
  onClose: () => void;
  onDownload: (clips: Record<string, EvidenceClipResult>) => void;
}

/** Screen 18: PDF ready (single format only). */
export const PdfReadyModal: React.FC<PdfReadyModalProps> = ({
  filename,
  clips,
  languageCode,
  onClose,
  onDownload,
}) => {
  const p = (k: string) => getPhrase(k, languageCode);
  return (
    <ModalSheet title={p('pdf_ready_heading')} onClose={onClose} languageCode={languageCode}>
      <div className="file-box">
        <ReportIcon size={24} />
        <div>
          <strong>{filename}</strong>
          <small>{p('report_pdf_sub')}</small>
        </div>
      </div>
      <button
        type="button"
        className="btn btn-primary btn-wide"
        onClick={() => {
          onDownload(clips);
          onClose();
        }}
      >
        <DownloadIcon size={18} />
        <span>{p('report_download_pdf_short')}</span>
      </button>
      <small style={{ marginTop: '0.65rem' }}>{p('pdf_ready_note')}</small>
    </ModalSheet>
  );
};
