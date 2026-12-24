import React from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage, MAX_UPLOAD_BYTES } from '../../shared/types';
import { hasBlockingQuality } from '../utils/photoQuality';
import { SideUploadState } from './ScanLabelPage';
import { CameraIcon, RotateIcon, TrashIcon, UploadIcon } from './Icons';

const MAX_MB = MAX_UPLOAD_BYTES / (1024 * 1024);

interface SlotPreviewCardProps {
  side: 'front' | 'back';
  state: SideUploadState;
  languageCode: DisplayLanguage;
  isBadSide: boolean;
  onRotate: (side: 'front' | 'back') => void;
  onRetake: (side: 'front' | 'back') => void;
  onRemove: (side: 'front' | 'back') => void;
}

export const SlotPreviewCard: React.FC<SlotPreviewCardProps> = ({
  side,
  state,
  languageCode,
  isBadSide,
  onRotate,
  onRetake,
  onRemove,
}) => {
  const p = (k: string) => getPhrase(k, languageCode);
  const fill = (k: string, vars: Record<string, string>) => {
    let out = p(k);
    for (const [kk, vv] of Object.entries(vars)) out = out.replace(`{${kk}}`, vv);
    return out;
  };
  const block = hasBlockingQuality(state.quality, p);
  const isBad = block.blocked || Boolean(state.previewError) || isBadSide;
  const softWarnings =
    state.quality?.warnings?.filter((w) => !block.blocked && w.trim().length > 0) ?? [];
  const sideTitle = side === 'front' ? p('scan_front_side') : p('scan_back_side');

  return (
    <div className={`shot-card${isBad ? ' bad' : ''}`}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 style={{ margin: 0 }}>{sideTitle}</h3>
        <small>{state.files.length > 1 ? fill('scan_pages_count_template', { count: String(state.files.length) }) : state.dimensions || ''}</small>
      </div>

      {state.previewDataUrl ? (
        <img
          src={state.previewDataUrl}
          alt={`${sideTitle} ${p('scan_label_preview_suffix')}`}
          className="shot-img"
        />
      ) : (
        <div className="alert-slate" style={{ textAlign: 'center' }}>
          {state.previewError || p('scan_checking_photo')}
        </div>
      )}

      <p className="shot-status" style={{ fontSize: '0.92rem', margin: '0.4rem 0' }}>
        {state.previewError
          ? state.previewError
          : block.blocked
          ? block.title
          : isBadSide
          ? p('scan_could_not_read_reliably')
          : p('check_clear')}
      </p>

      {softWarnings.length > 0 && (
        <div className="shot-warn">
          {softWarnings.join(' ')} {p('scan_soft_warning_suffix')}
        </div>
      )}

      <div className="btn-row" style={{ marginTop: '0.65rem' }}>
        <button type="button" className="btn btn-small" onClick={() => onRotate(side)}>
          <RotateIcon size={15} />
          <span>{p('check_rotate')}</span>
        </button>
        <button
          type="button"
          className={`btn btn-small${isBad ? ' btn-primary' : ''}`}
          onClick={() => onRetake(side)}
        >
          <CameraIcon size={15} />
          <span>{p('check_retake')}</span>
        </button>
        <button type="button" className="btn btn-small" onClick={() => onRemove(side)}>
          <TrashIcon size={15} />
          <span>{p('check_remove')}</span>
        </button>
      </div>
    </div>
  );
};

interface EmptySlotCardProps {
  side: 'front' | 'back';
  languageCode: DisplayLanguage;
  onTakePhoto: (side: 'front' | 'back') => void;
  onChooseFile: (side: 'front' | 'back') => void;
}

export const EmptySlotCard: React.FC<EmptySlotCardProps> = ({
  side,
  languageCode,
  onTakePhoto,
  onChooseFile,
}) => {
  const p = (k: string) => getPhrase(k, languageCode);
  const fill = (k: string, vars: Record<string, string>) => {
    let out = p(k);
    for (const [kk, vv] of Object.entries(vars)) out = out.replace(`{${kk}}`, vv);
    return out;
  };
  const needed = side === 'front';

  return (
    <div className="drop-slot">
      <h3>{needed ? p('scan_front_title') : p('scan_back_title')}</h3>
      <small style={{ marginBottom: '0.9rem' }}>{needed ? p('scan_front_sub') : p('scan_back_sub')}</small>
      <div className="btn-stack">
        <button
          type="button"
          className="btn btn-primary btn-wide"
          onClick={() => onTakePhoto(side)}
        >
          <CameraIcon size={18} />
          <span>{p('scan_take_photo')}</span>
        </button>
        <button
          type="button"
          className="btn btn-wide"
          onClick={() => onChooseFile(side)}
        >
          <UploadIcon size={18} />
          <span>{p('scan_choose_file')}</span>
        </button>
      </div>
      {needed && (
        <small style={{ marginTop: '0.7rem' }}>
          {fill('scan_formats_note_template', { mb: String(MAX_MB) })}
        </small>
      )}
    </div>
  );
};
