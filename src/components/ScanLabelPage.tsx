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
import { CameraIcon, HazardIcon } from './Icons';
import { ModalSheet } from './ModalSheet';
import { hasBlockingQuality } from '../utils/photoQuality';
import { resizePhotoFile } from '../utils/photoResize';
import { ReadingProgress } from './ReadingProgress';
import { EmptySlotCard, SlotPreviewCard } from './ScanSlots';
import { StepsBar } from './StepsBar';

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
  /** True while pages render / the server preview is still pending. */
  processing?: boolean;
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
    processing: false,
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
/** Server preview must answer within this long, else show an error. */
const PREVIEW_TIMEOUT_MS = 30_000;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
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
  // Cloud AI assist runs automatically whenever it is configured on the
  // server; there is no per-scan off switch. The one short line by the
  // scan button tells the user photos are sent for reading help.
  const [aiConfig, setAiConfig] = useState<{ enabled: boolean; configured?: boolean; provider: string } | null>(null);
  const aiConfigured = Boolean(aiConfig?.configured ?? aiConfig?.enabled);
  const aiProviderName = aiConfig?.provider === 'openai' ? 'OpenAI' : 'Google Gemini';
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
        const file = new File([blob], `${side}_camera_${Date.now()}.jpg`, { type: 'image/jpeg' });
        void handleFilesSelected(side, [file]);
      },
      'image/jpeg',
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
    if (!files.length) {
      onUpdateSide(side, (prev) => ({ ...prev, processing: false }));
      return;
    }
    if (files[0].size > MAX_UPLOAD_BYTES) {
      onUpdateSide(side, (prev) => ({
        ...prev,
        files: [],
        rawName,
        previewDataUrl: null,
        quality: null,
        processing: false,
        previewError: fill('scan_file_too_large_template', { name: rawName, mb: String(MAX_MB) }),
      }));
      return;
    }

    const formData = new FormData();
    formData.append('file', files[0]);
    formData.append('rotation_deg', String(rotationDeg));

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), PREVIEW_TIMEOUT_MS);
    try {
      const resp = await fetch('/api/preview', {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      });
      const data = await resp.json();
      if (!resp.ok) {
        // Keep any local preview visible; only the error is new.
        onUpdateSide(side, (prev) => ({
          ...prev,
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
      // Timeout or network failure: never leave the slot stuck on an
      // endless "Checking photo…". The local preview (if any) stays.
      onUpdateSide(side, (prev) => ({
        ...prev,
        previewError: p('scan_could_not_reach_preview'),
      }));
    } finally {
      window.clearTimeout(timeoutId);
      onUpdateSide(side, (prev) => ({ ...prev, processing: false }));
    }
  };

  const handleFilesSelected = async (side: 'front' | 'back', rawFiles: File[]) => {
    if (!rawFiles.length) return;
    setScanError(null);
    setBadSide(null);

    const file = rawFiles[0];
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (isPdf && file.size > MAX_UPLOAD_BYTES) {
      onUpdateSide(side, (prev) => ({
        ...prev,
        files: [],
        originalPdf: undefined,
        rawName: file.name,
        processing: false,
        previewError: fill('scan_file_too_large_template', { name: file.name, mb: String(MAX_MB) }),
      }));
      return;
    }

    // Show progress immediately: resizing / PDF rendering can take a few
    // seconds, and before this the slot silently stayed empty.
    onUpdateSide(side, (prev) => ({
      ...prev,
      processing: true,
      rawName: file.name,
      previewDataUrl: null,
      dimensions: null,
      quality: null,
      previewError: null,
    }));

    try {
      let processedFiles: File[];
      let originalPdf: File | undefined;
      if (isPdf) {
        originalPdf = file;
        // pdf.js is large: load it only when a PDF label is chosen. Pages
        // render one by one (small previews when the text layer is good).
        const { renderPdfToImageFiles } = await import('../utils/pdfRenderer');
        processedFiles = await renderPdfToImageFiles(file);
      } else {
        // Automatic in-browser resize + JPEG compression (orientation
        // corrected, longest side capped, never enlarged). The farmer
        // never has to resize or split a photo.
        try {
          processedFiles = [await resizePhotoFile(file)];
        } catch {
          onUpdateSide(side, (prev) => ({
            ...prev,
            files: [],
            processing: false,
            previewError: p('scan_photo_prepare_failed'),
          }));
          return;
        }
      }

      const totalBytes = processedFiles.reduce((sum, f) => sum + f.size, 0);
      if (totalBytes > MAX_UPLOAD_BYTES) {
        onUpdateSide(side, (prev) => ({
          ...prev,
          files: [],
          originalPdf: undefined,
          rawName: file.name,
          processing: false,
          previewError: fill('scan_file_too_large_template', { name: file.name, mb: String(MAX_MB) }),
        }));
        return;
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

      // Show page 1 right away from the local file while the server
      // preview/quality check runs (which always ends in a result or a
      // clear error with retry — never an endless "Checking photo...").
      try {
        const localPreview = await blobToDataUrl(processedFiles[0]);
        onUpdateSide(side, (prev) =>
          prev.files.length ? { ...prev, previewDataUrl: localPreview } : prev
        );
      } catch {
        // Server preview below is the fallback.
      }

      await requestPreview(side, processedFiles, file.name, totalBytes, 0);
    } catch (err) {
      onUpdateSide(side, (prev) => ({
        ...prev,
        files: [],
        previewDataUrl: null,
        quality: null,
        processing: false,
        previewError: err instanceof Error ? err.message : p('scan_could_not_open_file'),
      }));
    }
  };

  const handleRotate = async (side: 'front' | 'back') => {
    const state = side === 'front' ? frontSide : backSide;
    if (!state.files.length) return;
    const nextRot = (state.rotationDeg + 90) % 360;
    onUpdateSide(side, (prev) => ({ ...prev, rotationDeg: nextRot, processing: true }));
    await requestPreview(side, state.files, state.rawName, state.files.reduce((sum, f) => sum + f.size, 0), nextRot);
  };

  const handleRetryPreview = async (side: 'front' | 'back') => {
    const state = side === 'front' ? frontSide : backSide;
    if (!state.files.length) return;
    setScanError(null);
    onUpdateSide(side, (prev) => ({ ...prev, processing: true, previewError: null }));
    await requestPreview(side, state.files, state.rawName, state.files.reduce((sum, f) => sum + f.size, 0), state.rotationDeg);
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
  const showScanRetry = Boolean(scanError && hasFront && !frontBlock.blocked && !backBlock.blocked);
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
      formData.append('use_ai', 'true');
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
        const msg =
          data.code === 'scan_busy'
            ? p('scan_please_wait')
            : data.code === 'too_large' || resp.status >= 500
            ? p('scan_server_try_again')
            : data.error || p('scan_read_failed_fallback');
        setScanError(msg);
        if (data.code !== 'scan_busy') {
          onOcrFailure(msg, data.ocr_result ?? null, data.thumbnails ?? {});
        }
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
      setScanError(p('scan_server_try_again'));
    }
  };

  const handleCancelReading = () => {
    abortRef.current?.abort();
    clearTimers();
    setIsReading(false);
    setReadingStep(0);
  };

  const renderProcessingCard = (side: 'front' | 'back', state: SideUploadState) => (
    <div className="shot-card" aria-live="polite">
      <h3 style={{ margin: 0 }}>{side === 'front' ? p('scan_front_side') : p('scan_back_side')}</h3>
      <div className="alert-slate" style={{ textAlign: 'center' }}>
        {p('scan_checking_photo')}
      </div>
      <p className="shot-status" style={{ fontSize: '0.92rem', margin: '0.4rem 0' }}>
        {state.rawName}
      </p>
    </div>
  );

  // ---- Screen 09: Reading ----
  if (isReading) {
    return (
      <ReadingProgress
        languageCode={languageCode}
        stepIndex={stepIndex}
        readingStep={readingStep}
        previewDataUrl={frontSide.previewDataUrl}
        frontFileCount={frontSide.files.length}
        onCancel={handleCancelReading}
      />
    );
  }

  return (
    <div>
      <StepsBar stepIndex={stepIndex} languageCode={languageCode} />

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
            {showScanRetry ? (
              <button
                type="button"
                className="btn btn-primary btn-small"
                style={{ marginTop: '0.6rem' }}
                onClick={() => void handleReadLabel()}
              >
                <span>{p('scan_try_again')}</span>
              </button>
            ) : !frontBlock.blocked && !backBlock.blocked && (frontSide.previewError || backSide.previewError) ? (
              <button
                type="button"
                className="btn btn-primary btn-small"
                style={{ marginTop: '0.6rem' }}
                onClick={() => void handleRetryPreview(frontSide.previewError ? 'front' : 'back')}
              >
                <span>{p('scan_try_again')}</span>
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-danger btn-small"
                style={{ marginTop: '0.6rem' }}
                onClick={() => triggerRetake(backBlock.blocked ? 'back' : 'front')}
              >
                <CameraIcon size={16} />
                <span>{fill('scan_retake_photo_template', { side: backBlock.blocked ? p('scan_side_back_lower') : p('scan_side_front_lower') })}</span>
              </button>
            )}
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
        {hasFront ? (
          <SlotPreviewCard
            side="front"
            state={frontSide}
            languageCode={languageCode}
            isBadSide={badSide === 'front'}
            onRotate={(s) => void handleRotate(s)}
            onRetake={triggerRetake}
            onRemove={handleRemove}
          />
        ) : frontSide.processing ? (
          renderProcessingCard('front', frontSide)
        ) : (
          <EmptySlotCard
            side="front"
            languageCode={languageCode}
            onTakePhoto={(s) => void startCamera(s)}
            onChooseFile={(s) => (s === 'front' ? frontFileRef : backFileRef).current?.click()}
          />
        )}
        {backSide.files.length > 0 ? (
          <SlotPreviewCard
            side="back"
            state={backSide}
            languageCode={languageCode}
            isBadSide={badSide === 'back'}
            onRotate={(s) => void handleRotate(s)}
            onRetake={triggerRetake}
            onRemove={handleRemove}
          />
        ) : backSide.processing ? (
          renderProcessingCard('back', backSide)
        ) : (
          <EmptySlotCard
            side="back"
            languageCode={languageCode}
            onTakePhoto={(s) => void startCamera(s)}
            onChooseFile={(s) => (s === 'front' ? frontFileRef : backFileRef).current?.click()}
          />
        )}
      </div>

      {hasFront && !frontBlock.blocked && !backBlock.blocked && (
        <div style={{ marginTop: '1.25rem' }}>
          {aiConfigured && (
            <p className="caption" style={{ marginBottom: '0.5rem' }}>
              {fill('scan_gemini_sent_template', { provider: aiProviderName })}
            </p>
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
