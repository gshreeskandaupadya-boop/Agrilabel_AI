import React, { useEffect, useRef, useState } from 'react';
import {
  DisplayLanguage,
  LabelScanResult,
  ProductCategory,
  QAResponse,
} from '../../shared/types';
import { getPhrase } from '../../shared/phrases';
import { isHttpMode } from '../utils/apiMode';
import { requestTextsTranslation, translatedFieldValue } from '../utils/labelTranslation';
import { CameraIcon, HazardIcon } from './Icons';

interface AskAgriLabelPageProps {
  scan: LabelScanResult | null;
  languageCode: DisplayLanguage;
  profileHeaderId: string | null;
  qaHistory: QAResponse[];
  onAppendQa: (resp: QAResponse) => void;
  onClearQa: () => void;
  onGoScan: () => void;
  onTryDemoAndStay: () => void;
}

export const AskAgriLabelPage: React.FC<AskAgriLabelPageProps> = ({
  scan,
  languageCode,
  profileHeaderId,
  qaHistory,
  onAppendQa,
  onClearQa,
  onGoScan,
  onTryDemoAndStay,
}) => {
  const [question, setQuestion] = useState('');
  const [isAsking, setIsAsking] = useState(false);
  const [error, setError] = useState('');
  const [qaTr, setQaTr] = useState<Record<string, { translations: Record<string, string>; unavailable: boolean; loading: boolean }>>({});
  const [qaTrNonce, setQaTrNonce] = useState(0);
  const qaTrRequestedRef = useRef<Set<string>>(new Set());

  // Translate Ask answers/quotes (printed-language label text) on demand
  // for hi/kn; cached per answer+language, with retry on failure.
  useEffect(() => {
    if (languageCode === 'en' || !scan) return;
    const lang = languageCode;
    qaHistory.forEach((item, idx) => {
      const cacheKey = `${lang}:${idx}`;
      if (qaTrRequestedRef.current.has(cacheKey)) return;
      qaTrRequestedRef.current.add(cacheKey);
      const texts: Record<string, string> = {};
      if (item.answer) texts.answer = item.answer;
      if (item.source_quotation) texts.srcq = item.source_quotation;
      (item.evidence ?? []).forEach((ev, i) => {
        texts[`ev${i}`] = ev.quote;
      });
      if (!Object.keys(texts).length) return;
      setQaTr((prev) => ({ ...prev, [cacheKey]: { translations: {}, unavailable: false, loading: true } }));
      requestTextsTranslation(texts, lang)
        .then(({ translations, unavailable }) =>
          setQaTr((prev) => ({ ...prev, [cacheKey]: { translations, unavailable: unavailable.length > 0, loading: false } }))
        )
        .catch(() =>
          setQaTr((prev) => ({ ...prev, [cacheKey]: { translations: {}, unavailable: true, loading: false } }))
        );
    });
  }, [qaHistory, languageCode, qaTrNonce, scan]);

  const retryQaTranslation = (idx: number) => {
    qaTrRequestedRef.current.delete(`${languageCode}:${idx}`);
    setQaTrNonce((v) => v + 1);
  };
  const p = (k: string) => getPhrase(k, languageCode);

  if (!scan) {
    return (
      <div className="card" style={{ maxWidth: '520px' }}>
        <h1>{p('ask_empty')}</h1>
        <p className="muted">{p('ask_empty_body')}</p>
        <div className="btn-row" style={{ marginTop: '1rem' }}>
          <button type="button" className="btn btn-primary" onClick={onGoScan}>
            <CameraIcon size={18} />
            <span>{p('home_scan_btn')}</span>
          </button>
          {!isHttpMode() && (
            <button type="button" className="btn" onClick={onTryDemoAndStay}>
              {p('home_sample_btn')}
            </button>
          )}
        </div>
      </div>
    );
  }

  const isFert = scan.product_category === ProductCategory.FERTILIZER;
  // Visible chip labels and the (also visible, in the chat thread) prompt
  // both come from the phrase bank. The server Q&A routes core Hindi /
  // Kannada terms for these prompts (see server/qa.ts keyword lists).
  const quickChips: Array<{ labelKey: string; promptKey: string }> = isFert
    ? [
        { labelKey: 'ask_chip_npk', promptKey: 'ask_prompt_nutrients' },
        { labelKey: 'composition', promptKey: 'ask_prompt_composition' },
        { labelKey: 'ask_chip_dose', promptKey: 'ask_prompt_dose' },
        { labelKey: 'ask_chip_storage', promptKey: 'ask_prompt_store' },
        { labelKey: 'ask_chip_ppe', promptKey: 'ask_prompt_wear' },
        { labelKey: 'ask_chip_first_aid', promptKey: 'ask_prompt_first_aid' },
      ]
    : [
        { labelKey: 'ask_chip_active', promptKey: 'ask_prompt_active' },
        { labelKey: 'ask_chip_waiting', promptKey: 'ask_prompt_waiting' },
        { labelKey: 'ask_chip_ppe', promptKey: 'ask_prompt_wear' },
        { labelKey: 'ask_chip_mixing', promptKey: 'ask_prompt_mixing' },
        { labelKey: 'ask_chip_storage', promptKey: 'ask_prompt_store' },
        { labelKey: 'ask_chip_first_aid', promptKey: 'ask_prompt_first_aid' },
      ];

  const submitQuestion = async (rawQ: string) => {
    const clean = rawQ.trim();
    if (!clean || isAsking) return;
    setIsAsking(true);
    setError('');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (profileHeaderId) headers['x-profile-id'] = profileHeaderId;

      const resp = await fetch('/api/qa', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          question: clean,
          scan,
          scan_id: scan.scan_id,
          ui_language: languageCode,
          use_ai: true,
        }),
      });
      if (!resp.ok) throw new Error(p('ask_unable'));
      const data = (await resp.json()) as QAResponse;
      onAppendQa(data);
      if (rawQ === question) setQuestion('');
    } catch (err) {
      setError(err instanceof Error ? err.message : p('ask_could_not'));
    } finally {
      setIsAsking(false);
    }
  };

  const productLabel =
    scan.fields.product_name?.value ||
    `${scan.product_category === ProductCategory.FERTILIZER ? p('common_fertilizer') : p('common_pesticide')} ${p('common_label')}`;
  const printedDose = scan.fields.dose_instruction?.value || null;

  return (
    <div>
      <h1>{p('ask_heading')}</h1>
      <p className="muted" style={{ marginTop: 0 }}>
        {p('ask_answers_template').replace('{product}', productLabel)}
      </p>

      <div className="quick-chips" role="group" aria-label={p('ask_quick_questions')}>
        {quickChips.map((chip) => (
          <button
            key={chip.labelKey}
            type="button"
            className="quick-chip"
            disabled={isAsking}
            onClick={() => void submitQuestion(p(chip.promptKey))}
          >
            {p(chip.labelKey)}
          </button>
        ))}
      </div>

      {error && (
        <div className="alert-danger" role="alert">
          <HazardIcon size={20} />
          <p>{error}</p>
        </div>
      )}

      <div className="chat-thread" aria-live="polite">
        {qaHistory.length === 0 ? (
          <div className="alert-slate">{p('ask_tap_hint')}</div>
        ) : (
          qaHistory.map((item, idx) => {
            const isDoseRefusal =
              item.refused && /dose|acre|hectare|litre|liter|spray|mix/i.test(item.question);
            return (
              <React.Fragment key={idx}>
                <div className="bubble-me">{item.question}</div>
                <div className={`bubble-bot${item.refused ? ' refuse' : ''}`}>
                  {item.refused && (
                    <div className="refuse-head">
                      <HazardIcon size={18} />
                      <span>
                        {isDoseRefusal ? p('ask_cannot_calculate_dose') : p('ask_cannot_answer_label')}
                      </span>
                    </div>
                  )}
                  {(() => {
                    const tr = qaTr[`${languageCode}:${idx}`];
                    const translatedAnswer = languageCode !== 'en' ? tr?.translations?.answer : undefined;
                    return (
                      <>
                        <p style={{ margin: '0.2rem 0 0.45rem', whiteSpace: 'pre-wrap' }}>
                          {translatedAnswer ?? item.answer}
                        </p>
                        {translatedAnswer && (
                          <>
                            <small className="mt-note">{p('machine_translation_note')}</small>
                            <div className="original-below">
                              <small className="mt-note">{p('original_text_label')}</small>
                              <p style={{ margin: '0.2rem 0 0.45rem', whiteSpace: 'pre-wrap' }}>{item.answer}</p>
                            </div>
                          </>
                        )}
                        {languageCode !== 'en' && tr?.loading && <small className="mt-note">{p('common_loading')}</small>}
                        {languageCode !== 'en' && tr?.unavailable && !translatedAnswer && (
                          <p style={{ margin: '0.2rem 0 0.45rem' }}>
                            <small className="mt-note" style={{ display: 'inline' }}>{p('translation_unavailable')}</small>{' '}
                            <button type="button" className="link-btn" onClick={() => retryQaTranslation(idx)}>
                              {p('translation_retry')}
                            </button>
                          </p>
                        )}
                      </>
                    );
                  })()}
                  {item.ai_mode === 'fallback' && (
                    <small>
                      {p('ask_ai_local_fallback_template').replace(
                        '{provider}',
                        item.ai_provider === 'gemini' ? 'Gemini' : p('ai_cloud_name')
                      )}
                    </small>
                  )}
                  {isDoseRefusal && printedDose && (
                    <div className="dose-box" style={{ margin: '0.5rem 0' }}>
                      <small style={{ color: 'var(--amber)', fontWeight: 700 }}>
                        {p('ask_printed_dose_intro')}
                      </small>
                      {(() => {
                        const translatedDose = translatedFieldValue(scan, 'dose_instruction', languageCode);
                        return translatedDose ? (
                          <>
                            <p style={{ margin: '0.35rem 0 0', whiteSpace: 'pre-wrap' }}>{translatedDose}</p>
                            <small className="mt-note">{p('machine_translation_note')}</small>
                            <div className="original-below">
                              <small className="mt-note">{p('original_text_label')}</small>
                              <pre className="dose-verbatim" style={{ fontSize: '0.98rem', margin: '0.35rem 0 0' }}>
                                {printedDose}
                              </pre>
                            </div>
                          </>
                        ) : (
                          <pre className="dose-verbatim" style={{ fontSize: '0.98rem', margin: '0.35rem 0 0' }}>
                            {printedDose}
                          </pre>
                        );
                      })()}
                    </div>
                  )}
                  {item.source_quotation && !item.refused && (
                    <>
                      {(() => {
                        const tq = languageCode !== 'en' ? qaTr[`${languageCode}:${idx}`]?.translations?.srcq : undefined;
                        return tq ? (
                          <>
                            <pre className="quote-box">“{tq}”</pre>
                            <small className="mt-note">{p('machine_translation_note')}</small>
                            <div className="original-below">
                              <small className="mt-note">{p('original_text_label')}</small>
                              <pre className="quote-box">“{item.source_quotation}”</pre>
                            </div>
                          </>
                        ) : (
                          <pre className="quote-box">“{item.source_quotation}”</pre>
                        );
                      })()}
                    </>
                  )}
                  {item.evidence && item.evidence.length > 0 && (
                    <div style={{ marginTop: '0.35rem' }}>
                      {item.evidence.map((ev, i) => {
                        const tq = languageCode !== 'en' ? qaTr[`${languageCode}:${idx}`]?.translations?.[`ev${i}`] : undefined;
                        const label = p(ev.field) === ev.field ? ev.field.replace(/_/g, ' ') : p(ev.field);
                        return (
                          <small key={i} style={{ display: 'block', marginBottom: '0.2rem' }}>
                            {label}: “{tq ?? ev.quote}”
                            {tq && (
                              <>
                                {' '}
                                <span className="mt-note" style={{ display: 'inline' }}>({p('machine_translation_note')})</span>
                              </>
                            )}
                          </small>
                        );
                      })}
                    </div>
                  )}
                  {item.source_image_id && (
                    <small>
                      {p('ask_source_template').replace(
                        '{side}',
                        item.source_image_id.includes('back') ? p('scan_back_title') : p('scan_front_title')
                      )}
                      {item.source_page
                        ? p('ask_page_suffix').replace('{page}', String(item.source_page))
                        : ''}
                    </small>
                  )}
                </div>
              </React.Fragment>
            );
          })
        )}
      </div>

      <form
        className="ask-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submitQuestion(question);
        }}
      >
        <label htmlFor="qa-input" className="sr-only">
          {p('ask_question_sr_label')}
        </label>
        <input
          id="qa-input"
          type="text"
          className="text-input"
          placeholder={p('ask_placeholder_example')}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
        <button
          type="submit"
          className="btn btn-primary"
          disabled={!question.trim() || isAsking}
        >
          {isAsking ? p('ask_checking') : p('ask_send')}
        </button>
      </form>

      {qaHistory.length > 0 && (
        <div style={{ marginTop: '1rem' }}>
          <button type="button" className="link-btn" onClick={onClearQa}>
            {p('ask_clear')}
          </button>
        </div>
      )}
    </div>
  );
};
