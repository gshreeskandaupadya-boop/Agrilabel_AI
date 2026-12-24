// Keeps the current screen across a page refresh. sessionStorage is cleared when the tab closes.
// Photos are deliberately left out.
const KEY = 'agrilabel_session_v1';

export function readSession(): Record<string, any> {
  try {
    return JSON.parse(window.sessionStorage.getItem(KEY) || '{}');
  } catch {
    return {};
  }
}

export function writeSession(state: Record<string, unknown>): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Storage unavailable or full: the app still works, it just will not restore.
  }
}
