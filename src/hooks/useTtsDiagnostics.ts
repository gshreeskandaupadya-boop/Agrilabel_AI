import { useEffect, useState } from 'react';
import { TtsDiagnostics, getTtsDiagnostics } from '../utils/tts';

/**
 * Tracks locally installed speech voices. The list is read immediately,
 * again on `voiceschanged`, and retried a few times over the first
 * seconds because some browsers populate voices only after a delay.
 */
export function useTtsDiagnostics(): TtsDiagnostics {
  const [ttsDiag, setTtsDiag] = useState<TtsDiagnostics>(() => getTtsDiagnostics());

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const updateVoices = () => setTtsDiag(getTtsDiagnostics());
    updateVoices();
    window.speechSynthesis.addEventListener('voiceschanged', updateVoices);
    const retries = [300, 1000, 2000, 3500].map((ms) => window.setTimeout(updateVoices, ms));
    return () => {
      window.speechSynthesis.removeEventListener('voiceschanged', updateVoices);
      retries.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  return ttsDiag;
}
