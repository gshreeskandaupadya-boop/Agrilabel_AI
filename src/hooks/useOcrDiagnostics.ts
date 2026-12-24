import { useCallback, useEffect, useState } from 'react';
import { OCRDiagnostic } from '../../shared/types';

/** Loads OCR engine/pack diagnostics; refresh is admin-only server-side. */
export function useOcrDiagnostics(): {
  diagnostic: OCRDiagnostic | null;
  loadDiagnostics: (refresh?: boolean) => Promise<void>;
} {
  const [diagnostic, setDiagnostic] = useState<OCRDiagnostic | null>(null);

  const loadDiagnostics = useCallback(async (refresh = false) => {
    try {
      const resp = await fetch(refresh ? '/api/diagnostics/refresh' : '/api/diagnostics', {
        method: refresh ? 'POST' : 'GET',
      });
      if (resp.ok) setDiagnostic((await resp.json()) as OCRDiagnostic);
    } catch {
      // Ignore offline check error
    }
  }, []);

  useEffect(() => {
    void loadDiagnostics(false);
  }, [loadDiagnostics]);

  return { diagnostic, loadDiagnostics };
}
