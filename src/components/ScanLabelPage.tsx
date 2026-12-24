import React, { useEffect, useRef, useState } from 'react';
import {
  DisplayLanguage,
  MAX_UPLOAD_BYTES,
  OCRDiagnostic,
  OCRScanResult,
  ProductCategory,
  QualityReport,
  ScanApiResponse,
} from '../../shared/types';
import { getPhrase } from '../../shared/phrases';
import { renderPdfToPngFiles } from '../utils/pdfRenderer';
import { CameraIcon, HazardIcon, RotateIcon, TrashIcon, UploadIcon } from './Icons';
import { ModalSheet } from './ModalSheet';

export interface SideUploadState {
  files: File[];
  originalPdf?: File;
  rawName: string;
  sizeKb: number;
  rotationDeg: number;
  previewDataUrl: string | null;
  dimensions: string | null;
  quality: QualityReport | null;
  previewError: string | null;
  inputMode: 'upload' | 'camera';
}

export function createEmptySideState(): SideUploadState {
  return {
    files: [],
    rawName: '',
    sizeKb: 0,
    rotationDeg: 0,
    previewDataUrl: null,
    dimensions: null,
    quality: null,
    previewError: null,
    inputMode: 'upload',
  };
}

interface ScanLabelPageProps {
  languageCode: DisplayLanguage;
  category: ProductCategory;
  onChangeCategory: (category: ProductCategory) => void;
  cropHint: string;
  onChangeCropHint: (crop: string) => void;
  ocrLangs: string[];
  diagnostic: OCRDiagnostic | null;
  profileHeaderId: string | null;
  frontSide: SideUploadState;
  backSide: SideUploadState;
  onUpdateSide: (side: 'front' | 'back', updater: (prev: SideUploadState) => SideUploadState) => void;
  onBeforeReading: () => void;
  onScanComplete: (res: ScanApiResponse) => void;
  onOcrFailure: (error: string, ocrResult: OCRScanResult | null, thumbnails: Record<string, { dataUrl: string; width: number; height: number }>) => void;
  onOpenSettings: () => void;
}

const MAX_MB = MAX_UPLOAD_BYTES / (1024 * 1024);

function hasBlockingQuality(
  q: QualityReport | null,
  p: (key: string) => string
): { blocked: boolean; title: string; advice: string } {
  if (!q) return { blocked: false, title: '', advice: '' };
  if (q.is_blurry) {
    return { blocked: true, title: p('scan_quality_blurry_title'), advice: p('scan_quality_blurry_advice') };
  }
  if (q.is_too_dark) {
    return { blocked: true, title: p('scan_quality_dark_title'), advice: p('scan_quality_dark_advice') };
  }
  if (q.is_too_bright) {
    return { blocked: true, title: p('scan_quality_bright_title'), advice: p('scan_quality_bright_advice') };
  }
  if (q.is_low_resolution) {
    return { blocked: true, title: p('scan_quality_small_title'), advice: p('scan_quality_small_advice') };
  }
  return { blocked: false, title: '', advice: '' };
}

export const ScanLabelPage: React.FC<ScanLabelPageProps> = ({
  languageCode,
  category,
  onChangeCategory,
  cropHint,
  onChangeCropHint,
  ocrLangs,
  diagnostic,
  profileHeaderId,
  frontSide,
  backSide,
  onUpdateSide,
  onBeforeReading,
  onScanComplete,
  onOcrFailure,
  onOpenSettings,
}) => {
  // Cloud AI is opt-in only: unchecked by default on every scan.
  const [useAI, setUseAI] = useState(false);
  const [aiConfig, setAiConfig] = useState<{ enabled: boolean; provider: string; model: string } | null>(null);
  const [isReading, setIsReading] = useState(false);
  const [readingStep, setReadingStep] = useState(0); // 0..3
  const [scanError, setScanError] = useState<string | null>(null);
  const [badSide, setBadSide] = useState<'front' | 'back' | null>(null);
  const [cameraSide, setCameraSide] = useState<'front' | 'back' | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const p = (k: string) => getPhrase(k, languageCode);
  const fill = (k: string, vars: Record<string, string>) => {
    let out = p(k);
    for (const [kk, vv] of Object.entries(vars)) out = out.replace(`{${kk}}`, vv);
    return out;
  };

  const frontFileRef = useRef<HTMLInputElement | null>(null);
  const backFileRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const stepTimerRef = useRef<number[]>([]);

  useEffect(() => {
    let live = true;
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (live && d?.ai) setAiConfig(d.ai);
      })
      .catch(() => {});
    return () => {
      live = false;
      stopCamera();
      clearTimers();
    };
  }, []);

  const clearTimers = () => {
    stepTimerRef.current.forEach((id) => window.clearTimeout(id));
    stepTimerRef.current = [];
  };

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraSide(null);
    setCameraError(null);
  };

  const startCamera = async (side: 'front' | 'back') => {
    setCameraError(null);
    setCameraSide(side);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
    } catch {
      setCameraError(p('scan_camera_error'));
    }
  };

  const captureFromCamera = async () => {
    if (!videoRef.current || !cameraSide) return;
    const video = videoRef.current;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 960;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const side = cameraSide;
    stopCamera();
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `${side}_camera_${Date.now()}.png`, { type: 'image/png' });
        void handleFilesSelected(side, [file]);
      },
      'image/png',
      0.95
    );
  };

  const requestPreview = async (
    side: 'front' | 'back',
    files: File[],
    rawName: string,
    totalBytes: number,
    rotationDeg: number
  ) => {
    if (!files.length) return;
    if (totalBytes > MAX_UPLOAD_BYTES) {
      onUpdateSide(side, (prev) => ({
        ...prev,
        files: [],
        rawName,
        previewDataUrl: null,
        quality: null,
        previewError: fill('scan_file_too_large_template', { name: rawName, mb: String(MAX_MB) }),
      }));
      return;
    }

    const formData = new FormData();
    formData.append('file', files[0]);
    formData.append('rotation_deg', String(rotationDeg));

    try {
      const resp = await fetch('/api/preview', { method: 'POST', body: formData });
      const data = await resp.json();
      if (!resp.ok) {
        onUpdateSide(side, (prev) => ({
          ...prev,
          previewDataUrl: null,
          quality: null,
          previewError: data.error || fill('scan_cannot_preview_template', { name: rawName }),
        }));
        return;
      }
      onUpdateSide(side, (prev) => ({
        ...prev,
        previewDataUrl: data.thumbnailDataUrl,
        dimensions: data.dimensions,
        sizeKb: data.sizeKb,
        quality: data.quality,
        previewError: null,
      }));
    } catch {
      onUpdateSide(side, (prev) => ({
        ...prev,
        previewError: p('scan_could_not_reach_preview'),
      }));
    }
  };

  const handleFilesSelected = async (side: 'front' | 'back', rawFiles: File[]) => {
    if (!rawFiles.length) return;
    setScanError(null);
    setBadSide(null);

    const file = rawFiles[0];
    if (file.size > MAX_UPLOAD_BYTES) {
      onUpdateSide(side, (prev) => ({
        ...prev,
        files: [],
        originalPdf: undefined,
        rawName: file.name,
        previewError: fill('scan_file_too_large_template', { name: file.name, mb: String(MAX_MB) }),
      }));
      return;
    }

    try {
      let processedFiles: File[] = rawFiles;
      let originalPdf: File | undefined;
      if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
        originalPdf = file;
        processedFiles = await renderPdfToPngFiles(file);
      }

      onUpdateSide(side, (prev) => ({
        ...prev,
        files: processedFiles,
        originalPdf,
        rawName: file.name,
        sizeKb: Math.round((file.size / 1024) * 10) / 10,
        rotationDeg: 0,
        previewError: null,
      }));

      await requestPreview(side, processedFiles, file.name, file.size, 0);
    } catch (err) {
      onUpdateSide(side, (prev) => ({
        ...prev,
        files: [],
        previewDataUrl: null,
        quality: null,
        previewError: err instanceof Error ? err.message : p('scan_could_not_open_file'),
      }));
    }
  };

  const handleRotate = async (side: 'front' | 'back') => {
    const state = side === 'front' ? frontSide : backSide;
    if (!state.files.length) return;
    const nextRot = (state.rotationDeg + 90) % 360;
    onUpdateSide(side, (prev) => ({ ...prev, rotationDeg: nextRot }));
    await requestPreview(side, state.files, state.rawName, state.sizeKb * 1024, nextRot);
  };

  const handleRemove = (side: 'front' | 'back') => {
    onUpdateSide(side, () => createEmptySideState());
    if (badSide === side) {
      setBadSide(null);
      setScanError(null);
    }
  };

  const triggerRetake = (side: 'front' | 'back') => {
    handleRemove(side);
    if (side === 'front') frontFileRef.current?.click();
    else backFileRef.current?.click();
  };

  const frontBlock = hasBlockingQuality(frontSide.quality, p);
  const backBlock = hasBlockingQuality(backSide.quality, p);
  const hasFront = frontSide.files.length > 0;
  const hasAnyRetake = Boolean(
    frontBlock.blocked ||
      backBlock.blocked ||
      frontSide.previewError ||
      backSide.previewError ||
      scanError
  );
  const ocrMissing = Boolean(diagnostic && !diagnostic.installed_languages.includes('eng'));

  // Determine step indicator: 0=Add, 1=Check, 2=Read, 3=Report
  const stepIndex = isReading ? 2 : hasFront ? 1 : 0;

  const handleReadLabel = async () => {
    if (!hasFront || isReading || frontBlock.blocked || backBlock.blocked) return;
    onBeforeReading();
    setScanError(null);
    setBadSide(null);
    setIsReading(true);
    setReadingStep(0);
    clearTimers();

    // Advance honest visual stages as request proceeds
    stepTimerRef.current = [
      window.setTimeout(() => setReadingStep(1), 400),
      window.setTimeout(() => setReadingStep(2), 1100),
    ];

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const formData = new FormData();
      formData.append('category', category);
      formData.append('language', languageCode);
      formData.append('ocr_langs', (ocrLangs.length ? ocrLangs : ['eng']).join(','));
      formData.append('front_rot', String(frontSide.rotationDeg));
      formData.append('back_rot', String(backSide.rotationDeg));
      formData.append('use_ai', String(useAI));
      if (frontSide.originalPdf) formData.append('front_pdf', frontSide.originalPdf);
      if (backSide.originalPdf) formData.append('back_pdf', backSide.originalPdf);
      frontSide.files.forEach((f) => formData.append('front_files', f));
      backSide.files.forEach((f) => formData.append('back_files', f));

      const headers: Record<string, string> = {};
      if (profileHeaderId) headers['x-profile-id'] = profileHeaderId;

      const resp = await fetch('/api/scan', {
        method: 'POST',
        headers,
        body: formData,
        signal: controller.signal,
      });
      const data = await resp.json();
      clearTimers();

      if (!resp.ok) {
        setIsReading(false);
        setBadSide('front');
        const msg = data.error || p('scan_read_failed_fallback');
        setScanError(msg);
        onOcrFailure(msg, data.ocr_result ?? null, data.thumbnails ?? {});
        return;
      }

      setReadingStep(3);
      window.setTimeout(() => {
        setIsReading(false);
        onScanComplete(data as ScanApiResponse);
      }, 280);
    } catch (err) {
      clearTimers();
      setIsReading(false);
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      setBadSide('front');
      setScanError(p('scan_could_not_complete'));
    }
  };

  const handleCancelReading = () => {
    abortRef.current?.abort();
    clearTimers();
    setIsReading(false);
    setReadingStep(0);
  };

  const StepsBar = () => (
    <ol className="steps-bar" aria-label={p('scan_heading')}>
      {[p('step_add_photos'), p('step_check_photos'), p('step_read_label'), p('step_report')].map((label, idx) => (
        <li
          key={label}
          className={idx < stepIndex ? 'done' : idx === stepIndex ? 'current' : ''}
        >
          {label}
        </li>
      ))}
    </ol>
  );

  // ---- Screen 09: Reading ----
  if (isReading) {
    const stepLabels = [
      p('reading_step_photos_opened'),
      p('reading_step_quality_checked'),
      frontSide.files.length > 1
        ? fill('reading_step_page_template', { count: String(frontSide.files.length) })
        : p('reading_step_reading_words'),
      p('reading_step_matching'),
    ];
    return (
      <div>
        <StepsBar />
        <div className="reading-box">
          {frontSide.previewDataUrl && (
            <img src={frontSide.previewDataUrl} alt={p('scan_front_being_read')} className="reading-thumb" />
          )}
          <h1>{p('reading_heading')}</h1>
          <p className="muted">{p('reading_sub_cloud')}</p>

          <ul className="prog-list" aria-live="polite">
            {stepLabels.map((lbl, idx) => (
              <li
                key={lbl}
                className={idx < readingStep ? 'done' : idx === readingStep ? 'now' : ''}
              >
                {lbl}
              </li>
            ))}
          </ul>

          <button type="button" className="btn" onClick={handleCancelReading}>
            {p('reading_cancel')}
          </button>
        </div>
      </div>
    );
  }

  const renderSlotPreview = (side: 'front' | 'back', state: SideUploadState) => {
    const block = hasBlockingQuality(state.quality, p);
    const isBad = block.blocked || Boolean(state.previewError) || badSide === side;
    const softWarnings = state.quality?.warnings?.filter(
      (w) => !block.blocked && w.trim().length > 0
    ) ?? [];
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
            : badSide === side
            ? p('scan_could_not_read_reliably')
            : p('check_clear')}
        </p>

        {softWarnings.length > 0 && (
          <div className="shot-warn">
            {softWarnings.join(' ')} {p('scan_soft_warning_suffix')}
          </div>
        )}

        <div className="btn-row" style={{ marginTop: '0.65rem' }}>
          <button type="button" className="btn btn-small" onClick={() => void handleRotate(side)}>
            <RotateIcon size={15} />
            <span>{p('check_rotate')}</span>
          </button>
          <button
            type="button"
            className={`btn btn-small${isBad ? ' btn-primary' : ''}`}
            onClick={() => triggerRetake(side)}
          >
            <CameraIcon size={15} />
            <span>{p('check_retake')}</span>
          </button>
          <button type="button" className="btn btn-small" onClick={() => handleRemove(side)}>
            <TrashIcon size={15} />
            <span>{p('check_remove')}</span>
          </button>
        </div>
      </div>
    );
  };

  const renderEmptySlot = (side: 'front' | 'back') => {
    const needed = side === 'front';
    const fileRef = side === 'front' ? frontFileRef : backFileRef;
    return (
      <div className="drop-slot">
        <h3>{needed ? p('scan_front_title') : p('scan_back_title')}</h3>
        <small style={{ marginBottom: '0.9rem' }}>{needed ? p('scan_front_sub') : p('scan_back_sub')}</small>
        <div className="btn-stack">
          <button
            type="button"
            className="btn btn-primary btn-wide"
            onClick={() => void startCamera(side)}
          >
            <CameraIcon size={18} />
            <span>{p('scan_take_photo')}</span>
          </button>
          <button
            type="button"
            className="btn btn-wide"
            onClick={() => fileRef.current?.click()}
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

  return (
    <div>
      <StepsBar />

      {/* Hidden file inputs so Retake / Choose file work cleanly on all devices */}
      <input
        ref={frontFileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        className="sr-only"
        aria-label={p('scan_choose_front_file')}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) void handleFilesSelected('front', files);
        }}
      />
      <input
        ref={backFileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        className="sr-only"
        aria-label={p('scan_choose_back_file')}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = '';
          if (files.length) void handleFilesSelected('back', files);
        }}
      />

      {/* Screen 08: OCR missing or retake alert */}
      {ocrMissing && (
        <div className="alert-danger" role="alert">
          <HazardIcon size={24} />
          <div>
            <h2>{p('scan_ocr_missing_title')}</h2>
            <p>
              {p('scan_ocr_missing_before')}
              <code>eng.traineddata</code>
              {p('scan_ocr_missing_after')}
              <code>.tessdata-cache</code>
              {p('scan_ocr_missing_after2')}
            </p>
            <button
              type="button"
              className="btn btn-small"
              style={{ marginTop: '0.6rem' }}
              onClick={onOpenSettings}
            >
              {p('scan_open_settings')}
            </button>
          </div>
        </div>
      )}

      {hasAnyRetake && !ocrMissing && (
        <div className="alert-danger" role="alert">
          <HazardIcon size={24} />
          <div>
            <h2>
              {frontBlock.blocked
                ? frontBlock.title
                : backBlock.blocked
                ? backBlock.title
                : p('scan_could_not_read_label')}
            </h2>
            <p>
              {frontBlock.blocked
                ? frontBlock.advice
                : backBlock.blocked
                ? backBlock.advice
                : scanError || frontSide.previewError || backSide.previewError}
            </p>
            <button
              type="button"
              className="btn btn-danger btn-small"
              style={{ marginTop: '0.6rem' }}
              onClick={() => triggerRetake(backBlock.blocked ? 'back' : 'front')}
            >
              <CameraIcon size={16} />
              <span>{fill('scan_retake_photo_template', { side: backBlock.blocked ? p('scan_side_back_lower') : p('scan_side_front_lower') })}</span>
            </button>
          </div>
        </div>
      )}

      <h1>{hasFront ? p('check_heading') : p('scan_add_heading')}</h1>

      {!hasFront && (
        <>
          <span className="field-label" style={{ marginTop: '0.5rem' }}>
            {p('scan_product_type')}
          </span>
          <div className="seg seg-two" role="group" aria-label={p('scan_product_type')}>
            <button
              type="button"
              className={category === ProductCategory.PESTICIDE ? 'active' : ''}
              aria-pressed={category === ProductCategory.PESTICIDE}
              onClick={() => onChangeCategory(ProductCategory.PESTICIDE)}
            >
              {p('common_pesticide')}
            </button>
            <button
              type="button"
              className={category === ProductCategory.FERTILIZER ? 'active' : ''}
              aria-pressed={category === ProductCategory.FERTILIZER}
              onClick={() => onChangeCategory(ProductCategory.FERTILIZER)}
            >
              {p('common_fertilizer')}
            </button>
          </div>

          <label className="field-label" htmlFor="crop-hint-input" style={{ marginTop: 0 }}>
            {p('scan_crop_label')}
          </label>
          <input
            id="crop-hint-input"
            type="text"
            className="text-input"
            style={{ maxWidth: '420px', marginBottom: '1.2rem' }}
            placeholder={p('scan_crop_placeholder')}
            value={cropHint}
            onChange={(e) => onChangeCropHint(e.target.value)}
          />
        </>
      )}

      <div className="grid-2">
        {hasFront ? renderSlotPreview('front', frontSide) : renderEmptySlot('front')}
        {backSide.files.length > 0 ? renderSlotPreview('back', backSide) : renderEmptySlot('back')}
      </div>

      {hasFront && !frontBlock.blocked && !backBlock.blocked && (
        <div style={{ marginTop: '1.25rem' }}>
          {aiConfig?.enabled && (
            <label className="checkbox-row" style={{ marginBottom: '0.5rem' }}>
              <input
                type="checkbox"
                checked={useAI}
                onChange={(e) => setUseAI(e.target.checked)}
              />
              <span>
                {fill('scan_use_ai_label_template', {
                  provider: aiConfig.provider === 'gemini' ? 'Gemini' : 'OpenAI',
                })}
              </span>
            </label>
          )}
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void handleReadLabel()}
            >
              {p('check_read_btn')}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                handleRemove('front');
                handleRemove('back');
              }}
            >
              {p('check_start_again')}
            </button>
          </div>
        </div>
      )}

      {!hasFront && (
        <ul className="tips-list">
          <li>{p('scan_tip_flat')}</li>
          <li>{p('scan_tip_fit')}</li>
          <li>{p('scan_tip_back')}</li>
        </ul>
      )}

      {cameraSide && (
        <ModalSheet
          title={fill('scan_take_photo_title_template', { side: cameraSide === 'front' ? p('scan_side_front_lower') : p('scan_side_back_lower') })}
          onClose={stopCamera}
          languageCode={languageCode}
        >
          {cameraError ? (
            <div className="alert-danger">
              <HazardIcon size={20} />
              <p>{cameraError}</p>
            </div>
          ) : (
            <video
              ref={videoRef}
              playsInline
              muted
              style={{
                width: '100%',
                borderRadius: '10px',
                background: '#111',
                maxHeight: '60vh',
              }}
            />
          )}
          <div className="btn-row" style={{ marginTop: '1rem' }}>
            {!cameraError && (
              <button type="button" className="btn btn-primary" onClick={() => void captureFromCamera()}>
                <CameraIcon size={18} />
                <span>{p('scan_capture_photo')}</span>
              </button>
            )}
            <button type="button" className="btn" onClick={stopCamera}>
              {p('reading_cancel')}
            </button>
          </div>
        </ModalSheet>
      )}
    </div>
  );
};
