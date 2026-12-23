import {AIConnection} from './AIConnection';
import React, { useState } from 'react';
import { getPhrase } from '../../shared/phrases';
import {
  DisplayLanguage,
  EVIDENCE_UNAVAILABLE_MESSAGE,
  LabelScanResult,
  QAResponse,
} from '../../shared/types';
import { EvidenceCanvas } from './EvidenceCanvas';

interface AskAgriLabelPageProps {
  scan: LabelScanResult | null;
  languageCode: DisplayLanguage;
  thumbnails: Record<string, { dataUrl: string; width: number; height: number }>;
  qaHistory: QAResponse[];
  onAppendQa: (resp: QAResponse) => void;
  onClearQa: () => void;
  onTryDemoAndStay: () => void;
}

export const AskAgriLabelPage: React.FC<AskAgriLabelPageProps> = ({
  scan,
  languageCode,
  thumbnails,
  qaHistory,
  onAppendQa,
  onClearQa,
  onTryDemoAndStay,
}) => {
  const [useAI,setUseAI]=useState(true);
  const [question, setQuestion] = useState('');
  const [isAsking, setIsAsking] = useState(false);
  const [error,setError]=useState('');

  if (!scan) {
    return (
      <div>
        <div className="alert alert-info">{getPhrase('error_no_scan', languageCode)}</div>
        <button type="button" className="btn btn-primary" onClick={onTryDemoAndStay}>
          🧪 {getPhrase('cta_try_demo', languageCode)}
        </button>
      </div>
    );
  }

  const chips = [
    scan.product_category==='fertilizer'?'What nutrients are listed?':getPhrase('qa_chip_active', languageCode),
    'How to use this product?',
    'What dose rates are printed?',
    getPhrase('qa_chip_ppe', languageCode),
    getPhrase('qa_chip_mixing', languageCode),
    getPhrase('qa_chip_storage', languageCode),
    getPhrase('qa_chip_first_aid', languageCode),
  ];

  const submitQuestion = async (qText: string) => {
    if (isAsking) return;
    setIsAsking(true);setError('');
    try {
      const resp = await fetch('/api/qa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: qText,
          scan,
          scan_id: scan.scan_id,
          ui_language: languageCode,
          use_ai:useAI,
        }),
      });
      if(!resp.ok) throw new Error('Unable to answer. Check the local server.');
      const data = (await resp.json()) as QAResponse;
      onAppendQa(data);
      if (qText === question) setQuestion('');
    } catch(err) {setError(err instanceof Error?err.message:"Could not answer the question.");} finally {
      setIsAsking(false);
    }
  };

  return (
    <div>
      <h2>{getPhrase('qa_heading', languageCode)}</h2>
      <AIConnection enabled={useAI} onChange={setUseAI} busy={isAsking} kind="qa"/>
      <p className="caption">{getPhrase('qa_subtitle', languageCode)}</p>
      <p><strong>Active label:</strong> {scan.fields.product_name?.value||scan.product_category+' label'}</p>{error&&<div role="alert" className="alert alert-warning">{error}</div>}

      <div className="grid-3" style={{ marginBottom: '0.85rem' }}>
        {chips.map((chip) => (
          <button
            key={chip}
            type="button"
            className="btn btn-secondary"
            disabled={isAsking}
            onClick={() => void submitQuestion(chip)}
          >
            {chip}
          </button>
        ))}
      </div>

      <form
        className="agri-card"
        onSubmit={(e) => {
          e.preventDefault();
          void submitQuestion(question);
        }}
      >
        <label htmlFor="qa-question-input" className="agri-label">
          {getPhrase('qa_input_label', languageCode)}
        </label>
        <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
          <input
            id="qa-question-input"
            type="text"
            className="agri-input"
            style={{ flex: 1, minWidth: '240px' }}
            placeholder="Example: What is the waiting period?"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
          />
          <button type="submit" className="btn btn-primary" disabled={isAsking}>
            {getPhrase('qa_send_btn', languageCode)}
          </button>
        </div>
      </form>

      {qaHistory.length > 0 && (
        <div>
          <button
            type="button"
            className="btn btn-secondary"
            style={{ marginBottom: '0.75rem' }}
            onClick={onClearQa}
          >
            Clear Q&amp;A conversation
          </button>

          {[...qaHistory].reverse().map((resp, idx) => (
            <div key={idx}>
              <div className="chat-msg chat-user">
                <strong>You:</strong> {resp.question}
              </div>
              <div className="chat-msg chat-assistant">
                {resp.refused && (
                  <div
                    className="status-pill"
                    style={{
                      backgroundColor: '#B91C1C',
                      display: 'inline-block',
                      marginBottom: '0.4rem',
                    }}
                  >
                    Request refused (safety guardrail)
                  </div>
                )}
                {resp.ai_mode&&<p className="caption"><strong>{resp.ai_mode==="hybrid"?(resp.ai_provider==="gemini"?"Gemini":"OpenAI")+"-assisted evidence":resp.ai_mode==="fallback"?"Local fallback — API unavailable":"Offline evidence"}</strong></p>}
                <div style={{whiteSpace:"pre-line",lineHeight:1.65}}>{resp.answer}</div>
                {resp.evidence&&resp.evidence.length>1&&<details className="agri-expander"><summary>All answer sources</summary>{resp.evidence.map((e,i)=><div key={i}><p className="caption">{e.field.replace(/_/g," ")} · {e.source_id} · Page {e.page}</p><div className="ocr-quote">{e.quote}</div></div>)}</details>}
                {(resp.bounding_boxes.length > 0 || resp.source_image_id) && (
                  <details className="agri-expander">
                    <summary>View answer evidence</summary>
                    <div className="agri-expander-body">
                      {resp.source_quotation&&<div className="ocr-quote">{resp.source_quotation}</div>}
                      {resp.source_image_id && (
                        <p className="caption">
                          Source: {resp.source_image_id}
                          {resp.source_page ? ` · Page ${resp.source_page}` : ''}
                        </p>
                      )}
                      {resp.bounding_boxes.length > 0 ? (
                        <EvidenceCanvas
                          imageId={resp.source_image_id}
                          boxes={resp.bounding_boxes}
                          thumbnails={thumbnails}
                        />
                      ) : (
                        <p className="caption">{EVIDENCE_UNAVAILABLE_MESSAGE}</p>
                      )}
                    </div>
                  </details>
                )}
                {resp.warnings.map((w, wIdx) => (
                  <p key={wIdx} className="caption" style={{ marginBottom: 0 }}>
                    {w}
                  </p>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
