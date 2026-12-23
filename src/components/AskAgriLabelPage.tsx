import React, { useEffect, useState } from 'react';
import {
  DisplayLanguage,
  LabelScanResult,
  ProductCategory,
  QAResponse,
} from '../../shared/types';
import { isHttpMode } from '../utils/apiMode';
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
  const [useAI, setUseAI] = useState(true);
  const [aiEnabled, setAiEnabled] = useState(false);
  const [aiProvider, setAiProvider] = useState('');

  useEffect(() => {
    let live = true;
    fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (live && d?.ai?.enabled) {
          setAiEnabled(true);
          setAiProvider(d.ai.provider === 'gemini' ? 'Gemini' : 'OpenAI');
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  if (!scan) {
    return (
      <div className="card" style={{ maxWidth: '520px' }}>
        <h1>Scan a label first</h1>
        <p className="muted">
          Questions are answered only from the printed words of an active label report.
        </p>
        <div className="btn-row" style={{ marginTop: '1rem' }}>
          <button type="button" className="btn btn-primary" onClick={onGoScan}>
            <CameraIcon size={18} />
            <span>Scan a label</span>
          </button>
          {!isHttpMode() && (
            <button type="button" className="btn" onClick={onTryDemoAndStay}>
              Try a sample
            </button>
          )}
        </div>
      </div>
    );
  }

  const isFert = scan.product_category === ProductCategory.FERTILIZER;
  const quickChips = isFert
    ? [
        'NPK grade',
        'Guaranteed composition',
        'Dose instruction',
        'Storage',
        'Protective equipment',
        'First aid',
      ]
    : [
        'Active ingredient',
        'Waiting period',
        'Protective equipment',
        'Mixing',
        'Storage',
        'First aid',
      ];

  const chipToPrompt = (chip: string): string => {
    switch (chip) {
      case 'Active ingredient':
        return 'What is the active ingredient?';
      case 'Waiting period':
        return 'What is the waiting period?';
      case 'Protective equipment':
        return 'What should I wear?';
      case 'Mixing':
        return 'What should I not mix this with?';
      case 'Storage':
        return 'How should I store this?';
      case 'First aid':
        return 'What is the first aid instruction?';
      case 'NPK grade':
        return 'What nutrients are listed?';
      case 'Guaranteed composition':
        return 'What is the composition?';
      case 'Dose instruction':
        return 'What dose rates are printed?';
      default:
        return chip;
    }
  };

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
          use_ai: aiEnabled && useAI,
        }),
      });
      if (!resp.ok) throw new Error('Unable to answer. Check the local server.');
      const data = (await resp.json()) as QAResponse;
      onAppendQa(data);
      if (rawQ === question) setQuestion('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not answer the question.');
    } finally {
      setIsAsking(false);
    }
  };

  const productLabel =
    scan.fields.product_name?.value || `${scan.product_category} label`;
  const printedDose = scan.fields.dose_instruction?.value || null;

  return (
    <div>
      <h1>Ask about this label</h1>
      <p className="muted" style={{ marginTop: 0 }}>
        {productLabel}. Answers come only from the printed words.
      </p>

      <div className="quick-chips" role="group" aria-label="Quick questions">
        {quickChips.map((chip) => (
          <button
            key={chip}
            type="button"
            className="quick-chip"
            disabled={isAsking}
            onClick={() => void submitQuestion(chipToPrompt(chip))}
          >
            {chip}
          </button>
        ))}
      </div>

      {aiEnabled && (
        <label className="checkbox-row" style={{ marginTop: 0, marginBottom: '0.5rem' }}>
          <input
            type="checkbox"
            checked={useAI}
            onChange={(e) => setUseAI(e.target.checked)}
          />
          <span style={{ fontSize: '0.9rem' }}>
            Use {aiProvider} to locate label quotes (uncheck to stay strictly offline)
          </span>
        </label>
      )}

      {error && (
        <div className="alert-danger" role="alert">
          <HazardIcon size={20} />
          <p>{error}</p>
        </div>
      )}

      <div className="chat-thread" aria-live="polite">
        {qaHistory.length === 0 ? (
          <div className="alert-slate">
            Tap a quick question above or type a question about this label below.
          </div>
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
                        {isDoseRefusal ? 'I cannot calculate a dose' : 'Cannot answer from this label'}
                      </span>
                    </div>
                  )}
                  <p style={{ margin: '0.2rem 0 0.45rem', whiteSpace: 'pre-wrap' }}>
                    {item.answer}
                  </p>
                  {isDoseRefusal && printedDose && (
                    <div className="dose-box" style={{ margin: '0.5rem 0' }}>
                      <small style={{ color: 'var(--amber)', fontWeight: 700 }}>
                        This is the dose exactly as printed:
                      </small>
                      <pre className="dose-verbatim" style={{ fontSize: '0.98rem', margin: '0.35rem 0 0' }}>
                        {printedDose}
                      </pre>
                    </div>
                  )}
                  {item.source_quotation && !item.refused && (
                    <pre className="quote-box">“{item.source_quotation}”</pre>
                  )}
                  {item.evidence && item.evidence.length > 0 && (
                    <div style={{ marginTop: '0.35rem' }}>
                      {item.evidence.map((ev, i) => (
                        <small key={i}>
                          {ev.field.replace(/_/g, ' ')}: “{ev.quote}”
                        </small>
                      ))}
                    </div>
                  )}
                  {item.source_image_id && (
                    <small>
                      Source: {item.source_image_id.includes('back') ? 'Back of label' : 'Front of label'}
                      {item.source_page ? `, page ${item.source_page}` : ''}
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
          Ask a question about the label
        </label>
        <input
          id="qa-input"
          type="text"
          className="text-input"
          placeholder="Example: What is the waiting period?"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
        />
        <button
          type="submit"
          className="btn btn-primary"
          disabled={!question.trim() || isAsking}
        >
          {isAsking ? 'Checking...' : 'Ask'}
        </button>
      </form>

      {qaHistory.length > 0 && (
        <div style={{ marginTop: '1rem' }}>
          <button type="button" className="link-btn" onClick={onClearQa}>
            Clear conversation
          </button>
        </div>
      )}
    </div>
  );
};
