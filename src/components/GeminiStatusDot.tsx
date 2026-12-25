import React, { useCallback, useEffect, useRef, useState } from 'react';
import { getPhrase } from '../../shared/phrases';
import { DisplayLanguage } from '../../shared/types';

type DotState = 'checking' | 'connected' | 'local' | 'unreachable';

interface AiHealth {
  enabled?: boolean;
  configured?: boolean;
  reachable?: boolean;
  checked?: boolean;
  provider?: string;
  mode?: string;
}

const BASE_POLL_MS = 30_000;
const CHECKING_POLL_MS = 4_000;
const MAX_POLL_MS = 120_000;

function providerName(provider: string | undefined, p: (k: string) => string): string {
  if (provider === 'openai') return 'OpenAI';
  if (provider === 'gemini') return 'Gemini';
  return p('ai_cloud_name');
}

/**
 * Live cloud-AI connection indicator shown beside the AgriLabel logo.
 * Green (blinking) only after the server has really verified that the
 * provider accepts the configured key (cached ~5 minutes server-side).
 * Grey when cloud reading is not set up or not checked yet, red when the
 * configured provider cannot be reached. Clicking shows only the status
 * and Close (admins also get the connection test button).
 */
export const GeminiStatusDot: React.FC<{
  languageCode: DisplayLanguage;
  isAdmin?: boolean;
}> = ({ languageCode, isAdmin = false }) => {
  const [state, setState] = useState<DotState>('checking');
  const [ai, setAi] = useState<AiHealth | null>(null);
  const [open, setOpen] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const failuresRef = useRef(0);

  const p = (k: string) => getPhrase(k, languageCode);
  const fill = (k: string, vars: Record<string, string>) => {
    let out = p(k);
    for (const [kk, vv] of Object.entries(vars)) out = out.replace(`{${kk}}`, vv);
    return out;
  };

  /** Returns the delay before the next poll (exponential backoff on failure). */
  const check = useCallback(async (): Promise<number> => {
    try {
      const resp = await fetch('/api/health');
      if (!resp.ok) throw new Error(`health ${resp.status}`);
      const data = await resp.json();
      const health = (data.ai ?? null) as AiHealth | null;
      setAi(health);
      const configured = Boolean(health?.configured ?? health?.enabled);
      if (health?.reachable) setState('connected');
      else if (!configured) setState('local');
      else if (health?.checked) setState('unreachable');
      else setState('checking');
      failuresRef.current = 0;
      // While the first real check is still running server-side, poll soon.
      return configured && !health?.checked ? CHECKING_POLL_MS : BASE_POLL_MS;
    } catch {
      setState('unreachable');
      failuresRef.current += 1;
      return Math.min(BASE_POLL_MS * 2 ** failuresRef.current, MAX_POLL_MS);
    }
  }, []);

  useEffect(() => {
    let live = true;
    const loop = async () => {
      const delay = await check();
      if (!live) return;
      timerRef.current = window.setTimeout(() => void loop(), delay);
    };
    void loop();

    const recheck = () => {
      failuresRef.current = 0;
      void check();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') recheck();
    };
    window.addEventListener('online', recheck);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      live = false;
      if (timerRef.current) window.clearTimeout(timerRef.current);
      window.removeEventListener('online', recheck);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [check]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const provider = providerName(ai?.provider, p);
  const statusText =
    state === 'connected'
      ? fill('ai_status_connected_template', { provider })
      : state === 'local'
      ? fill('ai_status_not_configured_template', { provider })
      : state === 'unreachable'
      ? ai && (ai.configured ?? ai.enabled)
        ? fill('ai_status_gemini_unreachable_template', { provider })
        : p('ai_status_unreachable')
      : p('ai_status_checking');

  const runTest = async () => {
    setTesting(true);
    setTestMsg(null);
    try {
      const resp = await fetch('/api/ai/test', { method: 'POST' });
      const data = await resp.json().catch(() => null);
      setTestMsg(data?.message || p('ai_could_not_reach_server'));
      if (resp.ok) await check();
    } catch {
      setTestMsg(p('ai_could_not_reach_server'));
    } finally {
      setTesting(false);
    }
  };

  return (
    <span className="gemini-dot-wrap">
      <button
        type="button"
        className={`gemini-dot gemini-dot--${state}`}
        aria-label={statusText}
        title={statusText}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="gemini-dot-core" aria-hidden="true" />
      </button>

      {open && (
        <>
          <span
            className="gemini-panel-backdrop"
            aria-hidden="true"
            onClick={() => setOpen(false)}
          />
          <span className="gemini-panel" role="dialog" aria-label={statusText}>
            <span className="gemini-panel-title">
              <span className={`gemini-dot gemini-dot--${state}`} aria-hidden="true">
                <span className="gemini-dot-core" />
              </span>
              <strong>{statusText}</strong>
            </span>
            {isAdmin && testMsg && (
              <span className="gemini-panel-body" role="status">
                {testMsg}
              </span>
            )}
            <span className="gemini-panel-actions">
              {isAdmin && (
                <button
                  type="button"
                  className="btn btn-small"
                  disabled={testing}
                  onClick={() => void runTest()}
                >
                  {testing
                    ? p('ai_testing')
                    : fill('ai_test_connection_template', { provider })}
                </button>
              )}
              <button type="button" className="btn btn-small" onClick={() => setOpen(false)}>
                {p('common_close')}
              </button>
            </span>
          </span>
        </>
      )}
    </span>
  );
};
