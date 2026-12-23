import React, { useEffect, useMemo, useState } from 'react';
import { cropRows } from '../../shared/cropRows';
import {
  DisplayLanguage,
  ExtractedField,
  FieldStatus,
  LabelScanResult,
  MIXING_DISCLAIMER,
  ProductCategory,
  READ_OK_DISCLAIMER,
  VERBATIM_DOSE_WARNING,
} from '../../shared/types';
import { EvidenceClipResult, generateClipMapForScan } from '../utils/evidenceClips';
import { FieldCardData, buildFieldCardData } from '../utils/exportReports';
import {
  buildPdfFilename,
  compositionLines,
  firstAidSections,
  formatShortDate,
  friendlyStatus,
  isSyntheticScan,
  sourceSideLabel,
} from '../utils/resultPresentation';
import {
  TtsDiagnostics,
  buildSafetyWarningsSpeechText,
  speakOfflineText,
  stopOfflineSpeech,
} from '../utils/tts';
import { isHttpMode } from '../utils/apiMode';
import { EvidenceCanvas } from './EvidenceCanvas';
import { CameraIcon, DownloadIcon, HazardIcon, ReportIcon, VolumeIcon } from './Icons';
import { ModalSheet } from './ModalSheet';
import { StatusChip } from './StatusChip';

interface SafetyReportPageProps {
  scan: LabelScanResult | null;
  scanSource: string | null;
  languageCode: DisplayLanguage;
  initialCropFilter: string;
  readAloudRate: number;
  thumbnails: Record<string, { dataUrl: string; width: number; height: number }>;
  ttsDiag: TtsDiagnostics;
  onGoScan: () => void;
  onRunDemo: () => void;
  onGoQa: () => void;
  onDownloadPdf: (clips: Record<string, EvidenceClipResult>) => void;
}

const SAFETY_FIELDS = [
  'protective_equipment',
  'toxicity_warning',
  'precautions',
  'first_aid',
  'do_not_mix',
  'tank_mixing',
];
const USE_FIELDS = ['dose_instruction', 'crops_printed', 'application_method', 'waiting_period'];
const STORAGE_FIELDS = ['storage_instruction', 'disposal_instruction'];
const ABOUT_FIELDS = [
  'active_ingredient',
  'composition',
  'concentration',
  'product_identifier',
  'manufacturer',
  'guarantor',
  'expiry_date',
  'npk_grade',
];

export const SafetyReportPage: React.FC<SafetyReportPageProps> = ({
  scan,
  scanSource,
  languageCode,
  initialCropFilter,
  readAloudRate,
  thumbnails,
  ttsDiag,
  onGoScan,
  onRunDemo,
  onGoQa,
  onDownloadPdf,
}) => {
  const [cropFilter, setCropFilter] = useState(initialCropFilter);
  const [clips, setClips] = useState<Record<string, EvidenceClipResult>>({});
  const [audioMsg, setAudioMsg] = useState('');
  const [speaking, setSpeaking] = useState(false);

  // Modals: 11_evidence, 12_conflict, 18_pdf_ready
  const [evidenceCard, setEvidenceCard] = useState<FieldCardData | null>(null);
  const [conflictCard, setConflictCard] = useState<FieldCardData | null>(null);
  const [pdfModalOpen, setPdfModalOpen] = useState(false);

  const synthetic = isSyntheticScan(scan);
  const hasThumbs = Object.keys(thumbnails).length > 0 && !synthetic;

  useEffect(() => {
    let active = true;
    if (!scan || !hasThumbs) {
      setClips({});
      return;
    }
    const items = Object.values(scan.fields)
      .filter((f) => f.status !== FieldStatus.CONFLICT && f.bounding_boxes.length > 0)
      .map((f) => ({
        fieldName: f.field_name,
        imageId: f.source_image_id || f.bounding_boxes[0]?.image_id || null,
        boxes: f.bounding_boxes,
      }));
    void generateClipMapForScan(items, thumbnails).then((map) => {
      if (active) setClips(map);
    });
    return () => {
      active = false;
    };
  }, [scan, hasThumbs, thumbnails]);

  useEffect(() => {
    return () => {
      stopOfflineSpeech();
    };
  }, []);

  const cardsByName = useMemo(() => {
    if (!scan) return new Map<string, FieldCardData>();
    const map = new Map<string, FieldCardData>();
    const allKeys = new Set([
      ...SAFETY_FIELDS,
      ...USE_FIELDS,
      ...STORAGE_FIELDS,
      ...ABOUT_FIELDS,
      ...Object.keys(scan.fields),
    ]);
    for (const k of allKeys) {
      map.set(k, buildFieldCardData(scan, k, languageCode));
    }
    return map;
  }, [scan, languageCode]);

  if (!scan) {
    return (
      <div className="card" style={{ maxWidth: '520px' }}>
        <h1>No report yet</h1>
        <p className="muted">Scan a label first to see its safety summary, dose box, and printed evidence.</p>
        <div className="btn-row" style={{ marginTop: '1rem' }}>
          <button type="button" className="btn btn-primary" onClick={onGoScan}>
            <CameraIcon size={18} />
            <span>Scan a label</span>
          </button>
          {!isHttpMode() && (
            <button type="button" className="btn" onClick={onRunDemo}>
              Try a sample
            </button>
          )}
        </div>
      </div>
    );
  }

  const fertilizer = scan.product_category === ProductCategory.FERTILIZER;
  const titleCard = cardsByName.get('product_name');
  const idCard = cardsByName.get('product_identifier');
  const title =
    titleCard?.status === FieldStatus.READ_OK && titleCard.value
      ? titleCard.value
      : idCard?.status === FieldStatus.READ_OK && idCard.value
      ? idCard.value
      : fertilizer
      ? 'Fertilizer label'
      : 'Pesticide label';

  const pagesText = scan.source_images.length
    ? Array.from(new Set(scan.source_images.map((s) => s.side))).join(' and ')
    : 'no photo saved';

  const shouldShowField = (name: string): boolean => {
    const field = scan.fields[name];
    if (field?.status === FieldStatus.NOT_APPLICABLE) return false;
    if (fertilizer && (name === 'active_ingredient' || name === 'waiting_period' || name === 'do_not_mix')) {
      return false;
    }
    if (!fertilizer && name === 'npk_grade') return false;
    if (!field) {
      return (
        name === 'expiry_date' ||
        name === 'npk_grade' ||
        SAFETY_FIELDS.slice(0, 4).includes(name) ||
        name === 'dose_instruction'
      );
    }
    if (
      name === 'crops_printed' &&
      cropRows(scan.fields.dose_instruction?.value ?? '').length > 0
    ) {
      return false;
    }
    return true;
  };

  // Every conflict, unclear, unreadable, and not-detected item
  const checkFields: ExtractedField[] = Object.values(scan.fields).filter(
    (f) =>
      shouldShowField(f.field_name) &&
      [
        FieldStatus.CONFLICT,
        FieldStatus.UNREADABLE,
        FieldStatus.AMBIGUOUS,
        FieldStatus.NOT_DETECTED,
      ].includes(f.status)
  );
  // Ensure expiry_date / npk_grade show up in check box if absent for category
  for (const extra of fertilizer ? ['npk_grade'] : ['expiry_date']) {
    if (!scan.fields[extra] && shouldShowField(extra)) {
      checkFields.push({
        field_name: extra,
        value: null,
        status: FieldStatus.NOT_DETECTED,
        source_quotation: null,
        source_image_id: null,
        source_page: null,
        bounding_boxes: [],
        ocr_word_ids: [],
        ocr_confidence: null,
        validation_notes: [],
        candidate_values: [],
        recommended_action: 'Not detected by scan. Check the printed label.',
      });
    }
  }

  // Read aloud is English only and needs a local voice (per UIUX_SPEC.md)
  const englishVoices = ttsDiag.voices_by_language.en ?? [];
  const canSpeak = englishVoices.length > 0;

  const handleToggleSpeech = () => {
    if (speaking) {
      stopOfflineSpeech();
      setSpeaking(false);
      setAudioMsg('Audio stopped.');
      return;
    }
    if (!canSpeak) return;
    setSpeaking(true);
    speakOfflineText(buildSafetyWarningsSpeechText(scan), 'en', readAloudRate, (msg) => {
      setAudioMsg(msg);
      if (/finished|stopped|unavailable|no /i.test(msg)) setSpeaking(false);
    });
  };

  const renderEvidenceArea = (card: FieldCardData) => {
    const clip = clips[card.field_name];
    const sideLabel = sourceSideLabel(
      scan,
      card.bounding_boxes[0]?.image_id || scan.fields[card.field_name]?.source_image_id,
      scan.fields[card.field_name]?.source_page
    );

    if (card.status === FieldStatus.CONFLICT) {
      return (
        <button
          type="button"
          className="btn btn-danger-outline btn-small"
          style={{ marginTop: '0.5rem' }}
          onClick={() => setConflictCard(card)}
        >
          Compare front and back
        </button>
      );
    }

    if (clip) {
      return (
        <button
          type="button"
          className="proof-btn"
          onClick={() => setEvidenceCard(card)}
        >
          <img src={clip.dataUrl} alt={`Printed line for ${card.title}`} className="proof-clip" />
          <small>{sideLabel}. Tap to see on photo</small>
        </button>
      );
    }

    if (card.source_quotation) {
      return (
        <div>
          <pre className="quote-box">“{card.source_quotation}”</pre>
          <small>
            {sideLabel}
            {hasThumbs && card.bounding_boxes.length > 0 ? (
              <>
                {' · '}
                <button
                  type="button"
                  className="link-btn"
                  style={{ fontSize: 'inherit', padding: 0 }}
                  onClick={() => setEvidenceCard(card)}
                >
                  Tap to see on photo
                </button>
              </>
            ) : null}
          </small>
        </div>
      );
    }

    return null;
  };

  const renderFieldRow = (fieldName: string) => {
    const card = cardsByName.get(fieldName);
    if (!card || !shouldShowField(fieldName)) return null;

    const isDose = fieldName === 'dose_instruction';
    const isMix = fieldName === 'do_not_mix' || fieldName === 'tank_mixing';
    const isConflict = card.status === FieldStatus.CONFLICT;

    return (
      <div key={fieldName} id={`field-${fieldName}`} className="report-row">
        <div className="report-row-head">
          <span className="report-row-label">{card.title}</span>
          <StatusChip status={card.status} />
        </div>

        {isConflict ? (
          <div style={{ marginTop: '0.45rem' }}>
            <div className="conflict-grid">
              {(card.candidate_values.length ? card.candidate_values.slice(0, 2) : []).map((cand, idx) => (
                <div key={idx} className="conflict-card">
                  <small>{sourceSideLabel(scan, cand.source_image_id, null)}</small>
                  <strong className="conflict-val">{cand.value}</strong>
                  {cand.source_quotation && (
                    <pre className="quote-box" style={{ marginBottom: 0 }}>“{cand.source_quotation}”</pre>
                  )}
                </div>
              ))}
            </div>
            <small style={{ marginTop: '0.45rem', color: 'var(--danger)', fontWeight: 700 }}>
              The app does not choose between them. Check the bottle and ask an agri officer.
            </small>
            {renderEvidenceArea(card)}
          </div>
        ) : isDose && card.status === FieldStatus.READ_OK && card.value ? (
          <div className="dose-box">
            {(() => {
              const rows = cropRows(card.value);
              if (rows.length > 0) {
                const filtered = rows.filter((r) =>
                  r.crop.toLowerCase().includes(cropFilter.trim().toLowerCase())
                );
                return (
                  <>
                    <label className="field-label" htmlFor="report-crop-filter" style={{ marginTop: 0 }}>
                      Filter printed crop rows
                    </label>
                    <input
                      id="report-crop-filter"
                      type="text"
                      className="text-input"
                      placeholder="e.g. Cotton or Maize"
                      value={cropFilter}
                      onChange={(e) => setCropFilter(e.target.value)}
                      style={{ maxWidth: '320px' }}
                    />
                    <div style={{ overflowX: 'auto' }}>
                      <table className="dose-table">
                        <thead>
                          <tr>
                            <th>Crop</th>
                            <th>Printed rate, timing and water instructions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {filtered.map((r) => (
                            <tr key={r.crop}>
                              <th scope="row">{r.crop}</th>
                              <td>{r.instructions.replace(/\n/g, ' ')}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {filtered.length === 0 && (
                      <p className="muted" style={{ marginTop: '0.5rem' }}>
                        No matching crop in the extracted text. Clear the filter to see all printed rows.
                      </p>
                    )}
                  </>
                );
              }
              return <pre className="dose-verbatim">{card.value}</pre>;
            })()}
            <p className="dose-warning">{VERBATIM_DOSE_WARNING}</p>
            {renderEvidenceArea(card)}
          </div>
        ) : card.status === FieldStatus.READ_OK && card.value ? (
          <>
            {fieldName === 'first_aid' ? (
              <div className="aid-grid">
                {firstAidSections(card.value).map((s, idx) => (
                  <div key={idx} className="aid-item">
                    <strong>{s.title}</strong>
                    <p>{s.text}</p>
                  </div>
                ))}
              </div>
            ) : fieldName === 'composition' ? (
              <ul className="comp-list">
                {compositionLines(card.value).map((l, idx) => (
                  <li key={idx}>{l}</li>
                ))}
              </ul>
            ) : (
              <p className="report-val">{card.value}</p>
            )}
            {isMix && (
              <small style={{ color: 'var(--amber)', fontWeight: 700, marginBottom: '0.25rem' }}>
                {MIXING_DISCLAIMER}
              </small>
            )}
            {renderEvidenceArea(card)}
          </>
        ) : (
          <p className="muted" style={{ margin: '0.35rem 0 0' }}>
            {card.action || 'Not detected by scan. Check the printed label.'}
          </p>
        )}
      </div>
    );
  };

  const renderSection = (id: string, heading: string, fields: string[]) => {
    const visible = fields.filter((f) => shouldShowField(f) && cardsByName.has(f));
    if (!visible.length) return null;
    return (
      <section key={id} id={id} className="report-section">
        <h2>{heading}</h2>
        {visible.map(renderFieldRow)}
      </section>
    );
  };

  const extraConflicts = Object.keys(scan.fields).filter(
    (k) =>
      scan.fields[k].status === FieldStatus.CONFLICT &&
      ![...SAFETY_FIELDS, ...USE_FIELDS, ...STORAGE_FIELDS, ...ABOUT_FIELDS].includes(k)
  );

  const thumbEntries = Object.entries(thumbnails).slice(0, 2);
  const categoryWarning = scan.warnings.find(
    (w) => w.includes('Pesticide is selected') || w.includes('Category corrected')
  );
  const pdfFilename = buildPdfFilename(scan);

  return (
    <div className="report-layout">
      <div>
        {synthetic && <span className="sample-pill">Sample data: fictional product</span>}
        <h1>{title}</h1>
        <p className="muted" style={{ marginTop: 0 }}>
          {fertilizer ? 'Fertilizer' : 'Pesticide'}. Scanned {formatShortDate(scan.created_at)}, {pagesText}.
        </p>

        {synthetic && (
          <div className="alert-slate">
            <strong>Synthetic demonstration, not a real product.</strong> Live OCR was bypassed, so no photo clips or boxes are shown.
          </div>
        )}
        {scan.ai_analysis && (
          <div className="alert-slate">
            <strong>
              {scan.ai_analysis.mode === 'hybrid'
                ? `Hybrid scan — ${scan.ai_analysis.provider === 'gemini' ? 'Gemini' : 'OpenAI'} Vision used`
                : scan.ai_analysis.mode === 'fallback'
                ? 'Offline fallback — cloud AI unavailable'
                : 'Offline scan'}
            </strong>
            <p style={{ margin: '0.2rem 0 0' }}>{scan.ai_analysis.message}</p>
          </div>
        )}
        {categoryWarning && <div className="alert-amber">{categoryWarning}</div>}
        {languageCode !== 'en' && (
          <div className="alert-slate">
            Original printed text is shown as printed and is never automatically translated.
          </div>
        )}

        {/* Check these on the bottle */}
        {checkFields.length > 0 && (
          <div className="check-box">
            <div className="check-box-title">
              <HazardIcon size={18} />
              <span>
                Check {checkFields.length} {checkFields.length === 1 ? 'thing' : 'things'} on the bottle
              </span>
            </div>
            {checkFields.map((f) => {
              const titleText =
                cardsByName.get(f.field_name)?.title ||
                f.field_name.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
              return (
                <button
                  key={f.field_name}
                  type="button"
                  className="check-item"
                  onClick={() => {
                    if (f.status === FieldStatus.CONFLICT) {
                      const c = cardsByName.get(f.field_name);
                      if (c) setConflictCard(c);
                    } else {
                      document.getElementById(`field-${f.field_name}`)?.scrollIntoView({ behavior: 'smooth' });
                    }
                  }}
                >
                  <span>
                    <strong>{titleText}:</strong> {friendlyStatus(f.status)}
                  </span>
                  <StatusChip status={f.status} />
                </button>
              );
            })}
          </div>
        )}

        {renderSection('sec-safety', 'Safety first', [...SAFETY_FIELDS, ...extraConflicts])}
        {renderSection('sec-use', 'Use on the crop', USE_FIELDS)}
        {renderSection('sec-storage', 'Storage and disposal', STORAGE_FIELDS)}
        {renderSection('sec-about', 'About the product', ABOUT_FIELDS)}

        <details className="disclosure" style={{ marginTop: '1.25rem' }}>
          <summary>Show all scanned text</summary>
          <div className="disclosure-body">
            <p className="muted" style={{ fontSize: '0.88rem' }}>
              {scanSource || 'Active report'} · Scan ID: <code>{scan.scan_id}</code>
            </p>
            <p className="muted" style={{ fontSize: '0.88rem' }}>
              <strong>Read from label means:</strong> {READ_OK_DISCLAIMER}
            </p>
            <pre className="raw-pre">{scan.raw_ocr_text || 'No raw text available.'}</pre>
          </div>
        </details>
      </div>

      {/* Desktop sticky 280px action rail */}
      <aside className="report-side" aria-label="Report actions">
        <button
          type="button"
          className="btn btn-primary btn-wide"
          onClick={() => setPdfModalOpen(true)}
        >
          <DownloadIcon size={18} />
          <span>Download PDF report</span>
        </button>

        <button
          type="button"
          className="btn btn-wide"
          disabled={!canSpeak}
          onClick={handleToggleSpeech}
        >
          <VolumeIcon size={18} />
          <span>{speaking ? 'Stop reading' : 'Read safety warnings aloud'}</span>
        </button>
        {!canSpeak && (
          <small>Read aloud needs an English offline voice installed on this device.</small>
        )}
        {audioMsg && <small role="status">{audioMsg}</small>}

        <button type="button" className="btn btn-wide" onClick={onGoQa}>
          Ask about this label
        </button>

        <div className="report-jump">
          <a href="#sec-safety">Safety first</a>
          <a href="#sec-use">Use on the crop</a>
          <a href="#sec-storage">Storage and disposal</a>
          <a href="#sec-about">About the product</a>
        </div>

        {hasThumbs && thumbEntries.length > 0 && (
          <div className="report-thumbs">
            {thumbEntries.map(([id, t]) => (
              <img key={id} src={t.dataUrl} alt={`Scanned label page ${id}`} />
            ))}
          </div>
        )}

        <button type="button" className="btn btn-small btn-wide" onClick={onGoScan}>
          <CameraIcon size={16} />
          <span>Scan another label</span>
        </button>
      </aside>

      {/* Mobile sticky dock above 5 bottom tabs */}
      <div className="mobile-dock">
        <button
          type="button"
          className="btn"
          disabled={!canSpeak}
          onClick={handleToggleSpeech}
          aria-label={canSpeak ? 'Read safety warnings aloud' : 'Read aloud unavailable (no local English voice)'}
        >
          <VolumeIcon size={18} />
          <span>{speaking ? 'Stop' : 'Listen'}</span>
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setPdfModalOpen(true)}
        >
          <DownloadIcon size={18} />
          <span>Download PDF</span>
        </button>
      </div>

      {/* Screen 11: Evidence modal / bottom sheet */}
      {evidenceCard && (
        <ModalSheet
          title={evidenceCard.title}
          onClose={() => setEvidenceCard(null)}
        >
          <div className="evidence-stage">
            <EvidenceCanvas
              imageId={
                evidenceCard.bounding_boxes[0]?.image_id ||
                scan.fields[evidenceCard.field_name]?.source_image_id
              }
              boxes={evidenceCard.bounding_boxes}
              thumbnails={thumbnails}
              largeView
            />
          </div>
          {evidenceCard.value && (
            <p className="report-val" style={{ marginTop: 0 }}>{evidenceCard.value}</p>
          )}
          <small>
            {sourceSideLabel(
              scan,
              evidenceCard.bounding_boxes[0]?.image_id ||
                scan.fields[evidenceCard.field_name]?.source_image_id,
              scan.fields[evidenceCard.field_name]?.source_page
            )}
            . The green box marks the words used. OCR word confidence is not a safety rating.
          </small>
          <div style={{ marginTop: '1rem' }}>
            <button type="button" className="btn btn-wide" onClick={() => setEvidenceCard(null)}>
              Close
            </button>
          </div>
        </ModalSheet>
      )}

      {/* Screen 12: Conflict modal / bottom sheet */}
      {conflictCard && (
        <ModalSheet
          title="Front and back differ"
          onClose={() => setConflictCard(null)}
        >
          <p className="muted" style={{ marginTop: 0 }}>{conflictCard.title}</p>
          <div className="conflict-grid">
            {conflictCard.candidate_values.map((cand, idx) => (
              <div key={idx} className="conflict-card">
                <small>{sourceSideLabel(scan, cand.source_image_id, null)}</small>
                <strong className="conflict-val">{cand.value}</strong>
                {cand.source_quotation && (
                  <pre className="quote-box" style={{ marginBottom: 0 }}>“{cand.source_quotation}”</pre>
                )}
              </div>
            ))}
          </div>
          <p style={{ marginTop: '0.85rem', fontWeight: 600 }}>
            The app does not choose between them. Look at the bottle and ask an agri officer before use.
          </p>
          <button
            type="button"
            className="btn btn-primary btn-wide"
            onClick={() => setConflictCard(null)}
          >
            I will check the bottle
          </button>
        </ModalSheet>
      )}

      {/* Screen 18: PDF ready modal / bottom sheet (SINGLE FORMAT ONLY) */}
      {pdfModalOpen && (
        <ModalSheet
          title="Your PDF report is ready"
          onClose={() => setPdfModalOpen(false)}
        >
          <div className="file-box">
            <ReportIcon size={24} />
            <div>
              <strong>{pdfFilename}</strong>
              <small>A4, safety summary first</small>
            </div>
          </div>
          <button
            type="button"
            className="btn btn-primary btn-wide"
            onClick={() => {
              onDownloadPdf(clips);
              setPdfModalOpen(false);
            }}
          >
            <DownloadIcon size={18} />
            <span>Download PDF</span>
          </button>
          <small style={{ marginTop: '0.65rem' }}>
            Print it or share it with an agri officer. It is not an official safety certificate.
          </small>
        </ModalSheet>
      )}
    </div>
  );
};
