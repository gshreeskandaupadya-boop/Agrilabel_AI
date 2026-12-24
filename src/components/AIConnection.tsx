import React, { useEffect, useState } from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage } from '../../shared/types';

export function AIConnection({
  enabled,
  onChange,
  busy = false,
  kind = 'scan',
  languageCode = 'en',
}: {
  enabled: boolean;
  onChange: (v: boolean) => void;
  busy?: boolean;
  kind?: 'scan' | 'qa';
  languageCode?: DisplayLanguage;
}) {
  const [config, setConfig] = useState<{ enabled: boolean; model: string; provider: string } | null>(null);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const p = (key: string) => getPhrase(key, languageCode);
  const fill = (key: string, vars: Record<string, string>) => {
    let out = p(key);
    for (const [k, v] of Object.entries(vars)) out = out.replace(`{${k}}`, v);
    return out;
  };

  useEffect(() => {
    let live = true;
    fetch('/api/health')
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((d) => {
        if (live) setConfig(d.ai);
      })
      .catch(() => {
        if (live) setResult({ ok: false, message: p('ai_cannot_reach_server') });
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function test() {
    setTesting(true);
    setResult(null);
    try {
      const r = await fetch('/api/ai/test', { method: 'POST' });
      if (!r.ok) throw Error();
      setResult(await r.json());
    } catch {
      setResult({ ok: false, message: p('ai_could_not_reach_server') });
    } finally {
      setTesting(false);
    }
  }

  const provider =
    config?.provider === 'gemini' ? 'Gemini' : config?.provider === 'openai' ? 'OpenAI' : p('ai_cloud_name');

  return (
    <div className="agri-card" style={{ marginBottom: '1rem' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '.7rem' }}>
        <strong>
          {config?.enabled
            ? fill('ai_hybrid_configured_template', { provider })
            : config
            ? p('ai_offline_no_key')
            : p('ai_checking_config')}
        </strong>
        <button className="btn btn-secondary" disabled={!config?.enabled || testing || busy} onClick={() => void test()}>
          {testing ? p('ai_testing') : fill('ai_test_connection_template', { provider })}
        </button>
      </div>
      {config?.enabled ? (
        <>
          <label className="agri-radio-option" style={{ marginTop: '.65rem' }}>
            <input type="checkbox" checked={enabled} disabled={busy} onChange={(e) => onChange(e.target.checked)} />{' '}
            {kind === 'scan'
              ? fill('ai_use_vision_scan_template', { provider })
              : fill('ai_use_evidence_template', { provider })}
          </label>
          <p className="caption">
            {fill(kind === 'scan' ? 'ai_sent_scan_template' : 'ai_sent_qa_template', {
              model: config.model,
              provider,
            })}{' '}
            {config.provider === 'gemini' && p('ai_google_free_tier')}
          </p>
        </>
      ) : (
        <p className="caption">{p('ai_add_key_offline')}</p>
      )}
      {result && (
        <div role="status" className={result.ok ? 'alert alert-info' : 'alert alert-warning'}>
          {result.message}
        </div>
      )}
    </div>
  );
}
