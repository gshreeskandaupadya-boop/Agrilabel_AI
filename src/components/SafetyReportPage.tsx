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
import type { EvidenceClipResult } from '../utils/evidenceClips';
import { FieldCardData, buildFieldCardData } from '../utils/fieldCards';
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
import { translatedFieldValue } from '../utils/labelTranslation';
import { CameraIcon } from './Icons';
import { CheckBox } from './report/CheckBox';
import { ReportActions } from './report/ReportActions';
import { ConflictModal, EvidenceModal, PdfReadyModal } from './report/ReportModals';
import { StatusChip } from './StatusChip';

interface SafetyReportPageProps {
  scan: LabelScanResult | null;
  languageCode: DisplayLanguage;
  initialCropFilter: string;
  readAloudRate: number;
  thumbnails: Record<string, { dataUrl: string; width: number; height: number }>;
  ttsDiag: TtsDiagnostics;
  onGoScan: () => void;
  onRunDemo: () => void;
  onGoQa: () => void;
  onDownloadPdf: (clips: Record<string, EvidenceClipResult>) => void;
  translationLoading?: boolean;
  onRetryTranslation?: () => void;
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
  'net_weight',
  'pack_size',
];

export const SafetyReportPage: React.FC<SafetyReportPageProps> = ({
  scan,
  languageCode,
  initialCropFilter,
  readAloudRate,
  thumbnails,
  ttsDiag,
  onGoScan,
  onRunDemo,
  onGoQa,
  onDownloadPdf,
  translationLoading = false,
  onRetryTranslation,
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
    void import('../utils/evidenceClips')
      .then(({ generateClipMapForScan }) => generateClipMapForScan(items, thumbnails))
      .then((map) => {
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

  const translatedFor = (fname: string) => translatedFieldValue(scan, fname, languageCode);
  const translationStatus =
    scan && languageCode !== 'en' ? scan.translation_status?.[languageCode] : undefined;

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
    const translated = translatedFor(fieldName);

    const doseEnglish = card.value ? (
      <>
        {(() => {
          const rows = cropRows(card.value!);
          if (rows.length > 0) {
            const filtered = rows.filter((r) => r.crop.toLowerCase().includes(cropFilter.trim().toLowerCase()));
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
      </>
    ) : null;

    const valueEnglish = card.value ? (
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
      </>
    ) : null;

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
            {translated ? (
              <>
                <div className="report-val" style={{ whiteSpace: 'pre-wrap' }}>{translated}</div>
                <small className="mt-note">{p('machine_translation_note')}</small>
                <div className="original-below">
                  <small className="mt-note">{p('original_text_label')}</small>
                  {doseEnglish}
                </div>
              </>
            ) : (
              doseEnglish
            )}
            {renderEvidenceArea(card)}
          </div>
        ) : card.status === FieldStatus.READ_OK && card.value ? (
          <>
            {translated ? (
              <>
                {fieldName === 'composition' ? (
                  <ul className="comp-list">
                    {compositionLines(translated).map((l, idx) => (
                      <li key={idx}>{l}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="report-val" style={{ whiteSpace: 'pre-wrap' }}>{translated}</p>
                )}
                <small className="mt-note">{p('machine_translation_note')}</small>
                <div className="original-below">
                  <small className="mt-note">{p('original_text_label')}</small>
                  {valueEnglish}
                </div>
              </>
            ) : (
              valueEnglish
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
                    provider: scan.ai_analysis.provider === 'gemini' ? 'Gemini' : p('ai_cloud_name'),
                  })
                : scan.ai_analysis.mode === 'fallback'
                ? p('report_offline_fallback')
                : p('report_offline_scan')}
            </strong>
            <p style={{ margin: '0.2rem 0 0' }}>{scan.ai_analysis.message.replace(/OpenAI/g, p('ai_cloud_name'))}</p>
          </div>
        )}
        {categoryWarning && <div className="alert-amber">{categoryWarning}</div>}
        {languageCode !== 'en' && (translationLoading || translationStatus === 'unavailable' || translationStatus === 'partial') && (
          <div className="alert-amber" style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <span>{translationLoading ? p('common_loading') : p('translation_unavailable')}</span>
            {!translationLoading && onRetryTranslation && (
              <button type="button" className="btn btn-small" onClick={onRetryTranslation}>
                {p('translation_retry')}
              </button>
            )}
          </div>
        )}

        {/* Check these on the bottle */}
        <CheckBox
          checkFields={checkFields}
          cardsByName={cardsByName}
          languageCode={languageCode}
          onConflictCard={setConflictCard}
        />

        {renderSection('sec-safety', p('report_sec_safety'), [...SAFETY_FIELDS, ...extraConflicts])}
        {renderSection('sec-use', p('report_sec_crop'), USE_FIELDS)}
        {renderSection('sec-storage', p('report_sec_storage'), STORAGE_FIELDS)}
        {renderSection('sec-about', p('report_sec_about'), ABOUT_FIELDS)}

      </div>

      <ReportActions
        languageCode={languageCode}
        canSpeak={canSpeak}
        speaking={speaking}
        audioMsg={audioMsg}
        noVoiceMessage={noVoiceMessage([languageCode])}
        thumbnails={thumbnails}
        showThumbs={hasThumbs}
        onOpenPdf={() => setPdfModalOpen(true)}
        onToggleSpeech={handleToggleSpeech}
        onGoQa={onGoQa}
        onGoScan={onGoScan}
      />

      {/* Screen 11: Evidence modal / bottom sheet */}
      {evidenceCard && (
        <EvidenceModal
          scan={scan}
          card={evidenceCard}
          thumbnails={thumbnails}
          languageCode={languageCode}
          onClose={() => setEvidenceCard(null)}
        />
      )}

      {/* Screen 12: Conflict modal / bottom sheet */}
      {conflictCard && (
        <ConflictModal
          scan={scan}
          card={conflictCard}
          languageCode={languageCode}
          onClose={() => setConflictCard(null)}
        />
      )}

      {/* Screen 18: PDF ready modal / bottom sheet (SINGLE FORMAT ONLY) */}
      {pdfModalOpen && (
        <PdfReadyModal
          filename={pdfFilename}
          clips={clips}
          languageCode={languageCode}
          onClose={() => setPdfModalOpen(false)}
          onDownload={onDownloadPdf}
        />
      )}
    </div>
  );
};
