import React, { useEffect, useMemo, useState } from 'react';
import { cropRows } from '../../shared/cropRows';
import { getPhrase } from '../../shared/phrases';
import {
  DisplayLanguage,
  ExtractedField,
  FieldStatus,
  LabelScanResult,
  ProductCategory,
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
  buildLocalizedSpeechSegments,
  speakSegments,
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
  const p = (k: string) => getPhrase(k, languageCode);
  const fill = (k: string, vars: Record<string, string>) => {
    let out = p(k);
    for (const [kk, vv] of Object.entries(vars)) out = out.replace(`{${kk}}`, vv);
    return out;
  };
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
        <h1>{p('report_no_report_heading')}</h1>
        <p className="muted">{p('report_no_report_body')}</p>
        <div className="btn-row" style={{ marginTop: '1rem' }}>
          <button type="button" className="btn btn-primary" onClick={onGoScan}>
            <CameraIcon size={18} />
            <span>{p('home_scan_btn')}</span>
          </button>
          {!isHttpMode() && (
            <button type="button" className="btn" onClick={onRunDemo}>
              {p('home_sample_btn')}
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
      ? `${p('common_fertilizer')} ${p('common_label')}`
      : `${p('common_pesticide')} ${p('common_label')}`;

  const frontBackWord = (side: string) =>
    side === 'front'
      ? p('scan_front_side')
      : side === 'back'
      ? p('scan_back_side')
      : side;
  const pagesText = scan.source_images.length
    ? Array.from(new Set(scan.source_images.map((s) => s.side))).map(frontBackWord).join(` ${p('report_between')} `)
    : p('report_no_photo_saved');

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
        recommended_action: p('status_NOT_DETECTED'),
      });
    }
  }

  // Read aloud speaks in the selected language: translated phrases use a
  // hi/kn voice, printed English values use an English voice, queued in
  // order. Without a voice for the selected language we say so (and show
  // how to add one) instead of silently switching language.
  const selectedVoices = ttsDiag.voices_by_language[languageCode] ?? [];
  const canSpeak = selectedVoices.length > 0;
  const voiceLangName = (code: string) => p(`lang_display_${code}`);
  const noVoiceMessage = (codes: string[]) =>
    `${codes
      .map((c) => p('tts_no_voice_selected_template').replace('{language}', voiceLangName(c)))
      .join(' ')} ${p('tts_install_guidance_selected')}`;

  const handleToggleSpeech = () => {
    if (speaking) {
      stopOfflineSpeech();
      setSpeaking(false);
      setAudioMsg(p('report_audio_stopped'));
      return;
    }
    if (!canSpeak) return;
    const segments = buildLocalizedSpeechSegments(scan, languageCode);
    let missingNote = '';
    const spoken = speakSegments(segments, readAloudRate, (msg) => {
      if (msg.startsWith('missing:')) {
        missingNote = noVoiceMessage(msg.slice('missing:'.length).split(','));
        setAudioMsg(missingNote);
      } else if (msg === 'finished') {
        setSpeaking(false);
        setAudioMsg(missingNote || p('tts_finished'));
      } else if (msg === 'error') {
        setSpeaking(false);
        setAudioMsg(p('tts_speech_error'));
      }
    });
    if (!spoken) {
      setSpeaking(false);
      if (!missingNote) setAudioMsg(noVoiceMessage([languageCode]));
    } else {
      setSpeaking(true);
      if (!missingNote) setAudioMsg('');
    }
  };

  const renderEvidenceArea = (card: FieldCardData) => {
    const clip = clips[card.field_name];
    const sideLabel = sourceSideLabel(
      scan,
      card.bounding_boxes[0]?.image_id || scan.fields[card.field_name]?.source_image_id,
      scan.fields[card.field_name]?.source_page,
      languageCode
    );

    if (card.status === FieldStatus.CONFLICT) {
      return (
        <button
          type="button"
          className="btn btn-danger-outline btn-small"
          style={{ marginTop: '0.5rem' }}
          onClick={() => setConflictCard(card)}
        >
          {p('report_compare_front_back')}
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
          <img src={clip.dataUrl} alt={fill('report_evidence_alt_template', { title: card.title })} className="proof-clip" />
          <small>{sideLabel}. {p('report_tap_evidence')}</small>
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
                  {p('report_tap_evidence')}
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
          <StatusChip status={card.status} languageCode={languageCode} />
        </div>

        {isConflict ? (
          <div style={{ marginTop: '0.45rem' }}>
            <div className="conflict-grid">
              {(card.candidate_values.length ? card.candidate_values.slice(0, 2) : []).map((cand, idx) => (
                <div key={idx} className="conflict-card">
                  <small>{sourceSideLabel(scan, cand.source_image_id, null, languageCode)}</small>
                  <strong className="conflict-val">{cand.value}</strong>
                  {cand.source_quotation && (
                    <pre className="quote-box" style={{ marginBottom: 0 }}>“{cand.source_quotation}”</pre>
                  )}
                </div>
              ))}
            </div>
            <small style={{ marginTop: '0.45rem', color: 'var(--danger)', fontWeight: 700 }}>
              {p('report_conflict_between_note')}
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
                      {p('report_filter_crop_rows')}
                    </label>
                    <input
                      id="report-crop-filter"
                      type="text"
                      className="text-input"
                      placeholder={p('report_crop_placeholder')}
                      value={cropFilter}
                      onChange={(e) => setCropFilter(e.target.value)}
                      style={{ maxWidth: '320px' }}
                    />
                    <div style={{ overflowX: 'auto' }}>
                      <table className="dose-table">
                        <thead>
                          <tr>
                            <th>{p('report_crop_header')}</th>
                            <th>{p('report_crop_instructions_header')}</th>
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
                        {p('report_no_matching_crop')}
                      </p>
                    )}
                  </>
                );
              }
              return <pre className="dose-verbatim">{card.value}</pre>;
            })()}
            <p className="dose-warning">{p('dose_warning')}</p>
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
                {p('mixing_disclaimer')}
              </small>
            )}
            {renderEvidenceArea(card)}
          </>
        ) : (
          <p className="muted" style={{ margin: '0.35rem 0 0' }}>
            {card.action || p('status_NOT_DETECTED')}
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
        {synthetic && <span className="sample-pill">{p('report_sample_pill')}</span>}
        <h1>{title}</h1>
        <p className="muted" style={{ marginTop: 0 }}>
          {fertilizer ? p('common_fertilizer') : p('common_pesticide')}. {fill('report_scanned_template', { date: formatShortDate(scan.created_at) })}, {pagesText}.
        </p>

        {synthetic && (
          <div className="alert-slate">
            <strong>{p('report_synthetic_title')}</strong> {p('report_synthetic_body')}
          </div>
        )}
        {scan.ai_analysis && (
          <div className="alert-slate">
            <strong>
              {scan.ai_analysis.mode === 'hybrid'
                ? fill('report_hybrid_scan_template', {
                    provider: scan.ai_analysis.provider === 'gemini' ? 'Gemini' : 'OpenAI',
                  })
                : scan.ai_analysis.mode === 'fallback'
                ? p('report_offline_fallback')
                : p('report_offline_scan')}
            </strong>
            <p style={{ margin: '0.2rem 0 0' }}>{scan.ai_analysis.message}</p>
          </div>
        )}
        {categoryWarning && <div className="alert-amber">{categoryWarning}</div>}
        {languageCode !== 'en' && (
          <div className="alert-slate">{p('report_original_not_translated')}</div>
        )}

        {/* Check these on the bottle */}
        {checkFields.length > 0 && (
          <div className="check-box">
            <div className="check-box-title">
              <HazardIcon size={18} />
              <span>
                {fill(
                  checkFields.length === 1 ? 'report_check_things_one_template' : 'report_check_things_many_template',
                  { count: String(checkFields.length) }
                )}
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
                    <strong>{titleText}:</strong> {p(`status_${f.status}`) === `status_${f.status}` ? friendlyStatus(f.status) : p(`status_${f.status}`)}
                  </span>
                  <StatusChip status={f.status} languageCode={languageCode} />
                </button>
              );
            })}
          </div>
        )}

        {renderSection('sec-safety', p('report_sec_safety'), [...SAFETY_FIELDS, ...extraConflicts])}
        {renderSection('sec-use', p('report_sec_crop'), USE_FIELDS)}
        {renderSection('sec-storage', p('report_sec_storage'), STORAGE_FIELDS)}
        {renderSection('sec-about', p('report_sec_about'), ABOUT_FIELDS)}

        <details className="disclosure" style={{ marginTop: '1.25rem' }}>
          <summary>{p('report_raw_text')}</summary>
          <div className="disclosure-body">
            <p className="muted" style={{ fontSize: '0.88rem' }}>
              {scanSource || p('report_active_report')} · {p('report_scan_id_label')} <code>{scan.scan_id}</code>
            </p>
            <p className="muted" style={{ fontSize: '0.88rem' }}>
              <strong>{p('report_read_from_label_means')}</strong> {p('status_READ_OK')}
            </p>
            <pre className="raw-pre">{scan.raw_ocr_text || p('report_no_raw_text')}</pre>
          </div>
        </details>
      </div>

      {/* Desktop sticky 280px action rail */}
      <aside className="report-side" aria-label={p('report_actions_aria')}>
        <button
          type="button"
          className="btn btn-primary btn-wide"
          onClick={() => setPdfModalOpen(true)}
        >
          <DownloadIcon size={18} />
          <span>{p('report_download_pdf')}</span>
        </button>

        <button
          type="button"
          className="btn btn-wide"
          disabled={!canSpeak}
          onClick={handleToggleSpeech}
        >
          <VolumeIcon size={18} />
          <span>{speaking ? p('report_stop_reading') : p('report_listen_btn')}</span>
        </button>
        {!canSpeak && (
          <small>{noVoiceMessage([languageCode])}</small>
        )}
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

        {hasThumbs && thumbEntries.length > 0 && (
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

      {/* Mobile sticky dock above 5 bottom tabs */}
      <div className="mobile-dock">
        <button
          type="button"
          className="btn"
          disabled={!canSpeak}
          onClick={handleToggleSpeech}
          aria-label={canSpeak ? p('report_listen_btn') : noVoiceMessage([languageCode])}
        >
          <VolumeIcon size={18} />
          <span>{speaking ? p('report_stop_short') : p('report_listen_short')}</span>
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setPdfModalOpen(true)}
        >
          <DownloadIcon size={18} />
          <span>{p('report_download_pdf_short')}</span>
        </button>
      </div>

      {/* Screen 11: Evidence modal / bottom sheet */}
      {evidenceCard && (
        <ModalSheet
          title={evidenceCard.title}
          onClose={() => setEvidenceCard(null)}
          languageCode={languageCode}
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
              languageCode={languageCode}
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
              scan.fields[evidenceCard.field_name]?.source_page,
              languageCode
            )}
            . {p('report_evidence_box_note')}
          </small>
          <div style={{ marginTop: '1rem' }}>
            <button type="button" className="btn btn-wide" onClick={() => setEvidenceCard(null)}>
              {p('common_close')}
            </button>
          </div>
        </ModalSheet>
      )}

      {/* Screen 12: Conflict modal / bottom sheet */}
      {conflictCard && (
        <ModalSheet
          title={p('status_chip_CONFLICT')}
          onClose={() => setConflictCard(null)}
          languageCode={languageCode}
        >
          <p className="muted" style={{ marginTop: 0 }}>{conflictCard.title}</p>
          <div className="conflict-grid">
            {conflictCard.candidate_values.map((cand, idx) => (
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
          <button
            type="button"
            className="btn btn-primary btn-wide"
            onClick={() => setConflictCard(null)}
          >
            {p('report_i_will_check_bottle')}
          </button>
        </ModalSheet>
      )}

      {/* Screen 18: PDF ready modal / bottom sheet (SINGLE FORMAT ONLY) */}
      {pdfModalOpen && (
        <ModalSheet
          title={p('pdf_ready_heading')}
          onClose={() => setPdfModalOpen(false)}
          languageCode={languageCode}
        >
          <div className="file-box">
            <ReportIcon size={24} />
            <div>
              <strong>{pdfFilename}</strong>
              <small>{p('report_pdf_sub')}</small>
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
            <span>{p('report_download_pdf_short')}</span>
          </button>
          <small style={{ marginTop: '0.65rem' }}>{p('pdf_ready_note')}</small>
        </ModalSheet>
      )}
    </div>
  );
};
