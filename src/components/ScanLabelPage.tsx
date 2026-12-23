import {AIConnection} from './AIConnection';
import React, { useEffect, useRef, useState } from 'react';
import { getPhrase } from '../../shared/phrases';
import {
  DisplayLanguage,
  MAX_UPLOAD_BYTES,
  OCRDiagnostic,
  OCRScanResult,
  ProductCategory,
  QualityReport,
  ScanApiResponse,
} from '../../shared/types';
import { renderPdfToPngFiles } from '../utils/pdfRenderer';
import { EvidenceCanvas } from './EvidenceCanvas';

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
  ocrLangs: string[];
  diagnostic: OCRDiagnostic | null;
  frontSide: SideUploadState;
  backSide: SideUploadState;
  ocrResult: OCRScanResult | null;
  thumbnails: Record<string, { dataUrl: string; width: number; height: number }>;
  onUpdateSide: (side: 'front' | 'back', updater: (prev: SideUploadState) => SideUploadState) => void;
  onScanComplete: (res: ScanApiResponse) => void;
  onOcrFailure: (error: string, ocrResult: OCRScanResult | null, thumbnails: Record<string, { dataUrl: string; width: number; height: number }>) => void;
  onRunDemo: (variant: 'educational' | 'rich_mock') => void;
  onResetScan: () => void;
}

const MAX_MB = MAX_UPLOAD_BYTES / (1024 * 1024);

export const ScanLabelPage: React.FC<ScanLabelPageProps> = ({
  languageCode,
  category,
  onChangeCategory,
  ocrLangs,
  diagnostic,
  frontSide,
  backSide,
  ocrResult,
  thumbnails,
  onUpdateSide,
  onScanComplete,
  onOcrFailure,
  onRunDemo,
  onResetScan,
}) => {
  const [useAI,setUseAI]=useState(true);
  const [demoMode, setDemoMode] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [cameraSide, setCameraSide] = useState<'front' | 'back' | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setCameraSide(null);
  };

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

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
        previewError: `'${rawName}' exceeds the ${MAX_MB} MB limit.`,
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
          previewError: data.error || `Cannot preview '${rawName}'.`,
        }));
        return;
      }
      onUpdateSide(side, (prev) => ({
        ...prev,
        files,
        rawName,
        sizeKb: Math.round((totalBytes / 1024) * 10) / 10,
        rotationDeg,
        previewDataUrl: data.thumbnailDataUrl,
        dimensions: data.dimensions,
        quality: data.quality,
        previewError: null,
      }));
    } catch (err) {
      onUpdateSide(side, (prev) => ({
        ...prev,
        previewError: err instanceof Error ? err.message : 'Preview request failed.',
      }));
    }
  };

  const handleFileSelected = async (side: 'front' | 'back', file: File | null) => {
    setScanError(null);
    if (!file) return;
    setDemoMode(false);
    onUpdateSide(side, (prev) => ({ ...createEmptySideState(), inputMode: prev.inputMode, rawName: file.name }));
    if (file.size > MAX_UPLOAD_BYTES) {
      onUpdateSide(side, (prev) => ({
        ...prev,
        files: [], previewDataUrl: null, quality: null,
        previewError: `'${file.name}' exceeds the ${MAX_MB} MB limit.`,
      }));
      return;
    }

    try {
      let processedFiles: File[] = [file];
      if (file.name.toLowerCase().endsWith('.pdf')) {
        processedFiles = await renderPdfToPngFiles(file);
      }
      onUpdateSide(side, (prev) => ({
        ...prev,
        files: processedFiles,
        originalPdf: file.name.toLowerCase().endsWith('.pdf') ? file : undefined,
        rawName: file.name,
        sizeKb: Math.round((file.size / 1024) * 10) / 10,
        rotationDeg: 0,
        previewDataUrl: null, quality: null, dimensions: null,
        previewError: null,
      }));
      await requestPreview(side, processedFiles, file.name, file.size, 0);
    } catch (err) {
      onUpdateSide(side, (prev) => ({
        ...prev,
        files: [],
        previewDataUrl: null,
        quality: null,
        previewError: err instanceof Error ? err.message : 'Failed to open uploaded file.',
      }));
    }
  };

  const handleRotate = async (side: 'front' | 'back') => {
    const current = side === 'front' ? frontSide : backSide;
    if (!current.files.length) return;
    const nextRot = (current.rotationDeg + 90) % 360;
    onUpdateSide(side, (prev) => ({ ...prev, rotationDeg: nextRot, previewDataUrl: null, quality: null }));
    await requestPreview(
      side,
      current.files,
      current.rawName,
      current.files.reduce((s, f) => s + f.size, 0),
      nextRot
    );
  };

  const handleClearSide = (side: 'front' | 'back') => {
    setScanError(null);
    onUpdateSide(side, (prev) => ({
      ...createEmptySideState(),
      inputMode: prev.inputMode,
    }));
  };

  const startLiveCamera = async (side: 'front' | 'back') => {
    setCameraError(null);
    stopCamera();
    setCameraSide(side);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
    } catch (err) {
      setCameraError(
        err instanceof Error
          ? `Camera unavailable (${err.message}). You can also upload a photo from your device.`
          : 'Camera permission denied or unavailable.'
      );
    }
  };

  const captureFromCamera = async () => {
    if (!cameraSide || !videoRef.current) return;
    const video = videoRef.current;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.92)
    );
    if (!blob) return;
    const capturedFile = new File([blob], `${cameraSide}_camera.jpg`, {
      type: 'image/jpeg',
    });
    const targetSide = cameraSide;
    stopCamera();
    await handleFileSelected(targetSide, capturedFile);
  };

  const loadSampleFixtureImage = async (
    variant: 'clean' | 'conflict' | 'blurred'
  ) => {
    setScanError(null);
    const fetchAsFile = async (url: string, filename: string) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error('Sample image could not be loaded.');
      const blob = await res.blob();
      return new File([blob], filename, { type: 'image/png' });
    };

    if (variant === 'clean') {
      const front = await fetchAsFile('/assets/fixtures/synthetic_clean.png', 'synthetic_clean.png');
      handleClearSide('back');
      await handleFileSelected('front', front);
    } else if (variant === 'conflict') {
      const front = await fetchAsFile(
        '/assets/fixtures/synthetic_conflict_front.png',
        'synthetic_conflict_front.png'
      );
      const back = await fetchAsFile(
        '/assets/fixtures/synthetic_conflict_back.png',
        'synthetic_conflict_back.png'
      );
      await handleFileSelected('front', front);
      await handleFileSelected('back', back);
    } else {
      const blurred = await fetchAsFile(
        '/assets/fixtures/synthetic_blurred.png',
        'synthetic_blurred.png'
      );
      handleClearSide('back');
      await handleFileSelected('front', blurred);
    }
  };

  const handleRunScan = async () => {
    setScanError(null);
    if (demoMode) {
      onRunDemo('educational');
      return;
    }
    if (!frontSide.files.length || frontSide.previewError || backSide.previewError) return;

    setIsScanning(true);
    try {
      const formData = new FormData();
      for (const f of frontSide.files) {
        formData.append('front_files', f);
      }
      for (const f of backSide.files) {
        formData.append('back_files', f);
      }
      if (frontSide.originalPdf) formData.append('front_pdf', frontSide.originalPdf);
      if (backSide.originalPdf) formData.append('back_pdf', backSide.originalPdf);
      formData.append('category', category);
      formData.append('use_ai',String(useAI));
      formData.append('language', languageCode);
      formData.append('ocr_langs', ocrLangs.join(','));
      formData.append('front_rot', String(frontSide.rotationDeg));
      formData.append('back_rot', String(backSide.rotationDeg));

      const resp = await fetch('/api/scan', { method: 'POST', body: formData });
      const data = await resp.json();
      if (!resp.ok) {
        const msg = data.error || 'Scan failed. Check the file and OCR configuration.';
        setScanError(msg);
        onOcrFailure(msg, data.ocr_result ?? null, data.thumbnails ?? {});
        return;
      }
      onScanComplete(data as ScanApiResponse);
    } catch (err) {
      onOcrFailure('Scan request failed.', null, {});
      const msg =
        err instanceof Error
          ? err.message
          : 'The scan failed. Check the file and local OCR installation.';
      setScanError(msg);
    } finally {
      setIsScanning(false);
    }
  };

  const renderSidePanel = (side: 'front' | 'back', state: SideUploadState) => {
    const titleKey = side === 'front' ? 'front_label_title' : 'back_label_title';
    const qualityFlags: Array<[keyof QualityReport, string]> = [
      ['is_blurry', 'quality_blur'],
      ['is_too_dark', 'quality_dark'],
      ['is_too_bright', 'quality_bright'],
      ['is_low_contrast', 'quality_contrast'],
      ['possible_glare', 'quality_glare'],
      ['possible_crop', 'quality_crop'],
      ['is_low_resolution', 'quality_resolution'],
    ];

    return (
      <div className="agri-card">
        <strong>{getPhrase(titleKey, languageCode)}</strong>
        <div className="agri-radio-row" style={{ margin: '0.5rem 0' }}>
          <label className="agri-radio-option">
            <input
              type="radio"
              name={`${side}_input_mode`}
              checked={state.inputMode === 'upload'}
              onChange={() =>
                onUpdateSide(side, (prev) => ({ ...prev, inputMode: 'upload' }))
              }
            />
            Upload file
          </label>
          <label className="agri-radio-option">
            <input
              type="radio"
              name={`${side}_input_mode`}
              checked={state.inputMode === 'camera'}
              onChange={() =>
                onUpdateSide(side, (prev) => ({ ...prev, inputMode: 'camera' }))
              }
            />
            Use camera
          </label>
        </div>

        {state.inputMode === 'upload' ? (
          <div className="upload-dropzone">
            <input
              type="file"
              accept=".png,.jpg,.jpeg,.bmp,.tif,.tiff,.webp,.pdf"
              aria-label={getPhrase(titleKey, languageCode)}
              onChange={(e) => {
                const file = e.target.files?.[0] ?? null;
                void handleFileSelected(side, file);
                e.currentTarget.value = '';
              }}
            />
            <p className="caption" style={{ marginBottom: 0, marginTop: '0.45rem' }}>
              Maximum {MAX_MB} MB per file (PNG, JPG, WebP, BMP, TIFF, PDF — max 5 pages).
            </p>
          </div>
        ) : (
          <div style={{ margin: '0.6rem 0' }}>
            <button
              type="button"
              className="btn btn-secondary btn-block"
              onClick={() => void startLiveCamera(side)}
            >
              📷 Open Camera for {side === 'front' ? 'Front' : 'Back'} Label
            </button>
            <div style={{ marginTop: '0.45rem' }}>
              <label className="caption">
                Or capture directly via mobile camera picker:
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  style={{ display: 'block', marginTop: '0.3rem' }}
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    void handleFileSelected(side, file);
                    e.currentTarget.value = '';
                  }}
                />
              </label>
            </div>
          </div>
        )}

        {cameraSide === side && (
          <div className="agri-card" style={{ background: '#F8FAF5', marginTop: '0.6rem' }}>
            {cameraError ? (
              <div className="alert alert-warning">{cameraError}</div>
            ) : (
              <>
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  style={{ width: '100%', borderRadius: '10px', background: '#000' }}
                />
                <div className="grid-2" style={{ marginTop: '0.5rem' }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void captureFromCamera()}
                  >
                    Capture Photo
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={stopCamera}>
                    Cancel
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {state.previewError && (
          <div className="alert alert-error">{state.previewError}</div>
        )}

        {state.files.length > 0 && !state.previewError && (
          <div style={{ marginTop: '0.6rem' }}>
            <div className="grid-2" style={{ marginBottom: '0.5rem' }}>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void handleRotate(side)}
              >
                ↻ Rotate 90° ({state.rotationDeg}°)
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => handleClearSide(side)}
              >
                ✕ {state.inputMode === 'camera' ? 'Clear photo' : 'Remove'}
              </button>
            </div>

            {state.previewDataUrl && (
              <img
                src={state.previewDataUrl}
                alt={`${side} label preview`}
                style={{
                  width: '260px',
                  maxWidth: '100%',
                  borderRadius: '10px',
                  border: '1px solid var(--agri-border)',
                  display: 'block',
                }}
              />
            )}

            <p className="caption" style={{ margin: '0.4rem 0' }}>
              {state.rawName} · {state.sizeKb} KB · {state.dimensions || 'preview ready'}
              {state.files.length > 1 ? ` · ${state.files.length} pages` : ''}
            </p>

            {state.quality &&
              qualityFlags.map(([attr, phraseKey]) =>
                state.quality && state.quality[attr] ? (
                  <div key={attr} className="alert alert-warning" style={{ padding: '0.45rem 0.7rem' }}>
                    {getPhrase(phraseKey, languageCode)}
                  </div>
                ) : null
              )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div>
      <h2>{getPhrase('scan_heading', languageCode)}</h2>
      <AIConnection enabled={useAI} onChange={setUseAI} busy={isScanning}/>
      <div className="scan-category-choice"><label htmlFor="scan-category"><strong>What are you scanning?</strong></label><select id="scan-category" className="agri-select" value={category} disabled={isScanning} onChange={e=>onChangeCategory(e.target.value as ProductCategory)}><option value={ProductCategory.FERTILIZER}>Fertilizer</option><option value={ProductCategory.PESTICIDE}>Pesticide</option></select></div>
      <p className="caption">For PDF artwork, upload the original PDF. For a photo, position the label close to the camera and capture the information panel separately if the text is small.</p>
      <p>{getPhrase('scan_instructions', languageCode)}</p>

      <details className="agri-expander">
        <summary>Tips for a clear scan</summary>
        <ul style={{ margin: '0.45rem 0 0', paddingLeft: '1.25rem' }}>
          {[1, 2, 3, 4, 5].map((i) => (
            <li key={i}>{getPhrase(`photo_guide_${i}`, languageCode)}</li>
          ))}
        </ul>
      </details>

      <fieldset disabled={isScanning} className="scan-fieldset"><details className="agri-expander" style={{ padding: '0.75rem 1rem' }}><summary>Test samples (optional)</summary><div className="agri-expander-body">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem', alignItems: 'center', justifyContent: 'space-between' }}>
          <label className="agri-radio-option">
            <input
              type="checkbox"
              checked={demoMode}
              onChange={(e) => setDemoMode(e.target.checked)}
            />
            Load synthetic demo (no real OCR)
          </label>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem', alignItems: 'center' }}>
            <span className="caption">Load sample test label image:</span>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ minHeight: '2.1rem', fontSize: '0.84rem', padding: '0.25rem 0.65rem' }}
              onClick={() => void loadSampleFixtureImage('clean')}
            >
              Clean Sample
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ minHeight: '2.1rem', fontSize: '0.84rem', padding: '0.25rem 0.65rem' }}
              onClick={() => void loadSampleFixtureImage('conflict')}
            >
              Front/Back Conflict Pair
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ minHeight: '2.1rem', fontSize: '0.84rem', padding: '0.25rem 0.65rem' }}
              onClick={() => void loadSampleFixtureImage('blurred')}
            >
              Blurry Safeguard Test
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ minHeight: '2.1rem', fontSize: '0.84rem', padding: '0.25rem 0.65rem' }}
              onClick={() => onRunDemo('rich_mock')}
            >
              Load Rich Mock Fixture
            </button>
          </div>
        </div>
        {demoMode && (
          <div className="alert alert-info" style={{ marginBottom: 0 }}>
            Demo mode loads synthetic sample fixtures. It does not process uploaded files.
          </div>
        )}
      </div></details>

      <div className="grid-2">
        {renderSidePanel('front', frontSide)}
        {renderSidePanel('back', backSide)}
      </div></fieldset>

      <div className="grid-2" style={{ gridTemplateColumns: '2fr 1fr', marginTop: '0.6rem' }}>
        <button
          type="button"
          className="btn btn-primary btn-block"
          disabled={
            isScanning ||
            (!demoMode &&
              (!frontSide.files.length ||
                !frontSide.previewDataUrl || !!frontSide.previewError || !!backSide.previewError ||
                (backSide.files.length > 0 && !backSide.previewDataUrl) ||
                ocrLangs.length === 0 ||
                !diagnostic?.executable_found))
          }
          onClick={() => void handleRunScan()}
        >
          {isScanning
            ? 'Checking image quality and reading text locally…'
            : demoMode
              ? 'Try synthetic demo'
              : 'Scan & Analyse Label'}
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-block"
          disabled={isScanning}
          onClick={() => {
            setScanError(null);
            onResetScan();
          }}
        >
          Reset scan
        </button>
      </div>

      {isScanning && <div className="scan-progress" role="status"><span className="scan-spinner"/> Reading fine print and checking extracted fields. Large labels may take a few seconds.</div>}
      {scanError && <div className="alert alert-error" role="alert">{scanError}</div>}

      {ocrResult && (
        <details className="agri-expander" style={{ marginTop: '1rem' }}>
          <summary>Advanced OCR diagnostics and JSON</summary>
          <div className="agri-expander-body">
            {ocrResult.status === 'REUPLOAD_REQUIRED' ? (
              <div className="alert alert-error">
                An image appears blank or unreadable. Please retake it; no safety report has been generated.
              </div>
            ) : ocrResult.status === 'ERROR' ? (
              <div className="alert alert-error">
                OCR did not complete for every source. Check the errors below and retry.
              </div>
            ) : (
              <div className="alert alert-info">
                OCR completed. Matches scanned text. Not independently verified.
              </div>
            )}

            {ocrResult.agricultural_indicator === 'uncertain' && (
              <div className="alert alert-warning">
                Could not identify common agricultural label terms. Check that this is an agricultural product label; this heuristic is not a product classification.
              </div>
            )}

            <p className="caption">
              {ocrResult.scan_id} · {ocrResult.duration_seconds.toFixed(2)} s ·{' '}
              {ocrResult.selected_languages.join(', ')} ·{' '}
              {ocrResult.engine_version || 'version unavailable'}
            </p>

            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                const blob = new Blob([JSON.stringify(ocrResult, null, 2)], {
                  type: 'application/json',
                });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = 'agrilabel_ocr.json';
                a.click();
                URL.revokeObjectURL(url);
              }}
            >
              Download OCR JSON
            </button>

            {ocrResult.sources.map((source) => (
              <details key={source.source_id} className="agri-expander">
                <summary>
                  {source.side.toUpperCase()} · page {source.page} · {source.words.length} words (
                  {source.quality_status})
                </summary>
                <div className="agri-expander-body">
                  <p className="caption">
                    {source.source_id} · {source.original_width} × {source.original_height} px ·
                    quality: {source.quality_status}
                  </p>
                  {source.warnings.map((w, idx) => (
                    <div key={idx} className="alert alert-warning">
                      {w}
                    </div>
                  ))}
                  {source.error && <div className="alert alert-error">{source.error}</div>}
                  <pre className="agri-pre">
                    {source.raw_text || 'No readable label text was detected.'}
                  </pre>
                  {source.embedded_pdf_text && <details className="agri-expander"><summary>Original embedded PDF text</summary><pre className="agri-pre">{source.embedded_pdf_text}</pre></details>}
                  <EvidenceCanvas
                    imageId={source.source_id}
                    words={source.words}
                    thumbnails={thumbnails}
                    largeView
                    numbered={false}
                  />
                  <details className="agri-expander">
                    <summary>Measurements and quality JSON</summary>
                    <div className="agri-expander-body">
                      <pre className="agri-pre">
                        {JSON.stringify(source.quality, null, 2)}
                      </pre>
                    </div>
                  </details>
                </div>
              </details>
            ))}
          </div>
        </details>
      )}
    </div>
  );
};
