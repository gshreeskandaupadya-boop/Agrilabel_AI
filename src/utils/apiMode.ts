/**
 * Returns true when the app is configured to talk to a live HTTP API server
 * (VITE_API_MODE=http). In this mode, demo/sample buttons and synthetic data
 * generators are hidden from the UI.
 */
export function isHttpMode(): boolean {
  return import.meta.env.VITE_API_MODE === 'http';
}
