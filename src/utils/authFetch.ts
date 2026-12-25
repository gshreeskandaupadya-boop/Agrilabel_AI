// Adds the signed session token to every /api request. The token lasts until the tab is closed.
const TOKEN_KEY = 'agrilabel_token_v1';
let token: string | null = null;

function setToken(next: string | null): void {
  token = next;
  try {
    if (next) window.sessionStorage.setItem(TOKEN_KEY, next);
    else window.sessionStorage.removeItem(TOKEN_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function clearSession(): void {
  setToken(null);
}

export function installAuthFetch(): void {
  const plain = window.fetch.bind(window);
  try {
    token = window.sessionStorage.getItem(TOKEN_KEY);
  } catch {
    token = null;
  }
  window.fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : '';
    if (!url.startsWith('/api/') || url === '/api/health') return plain(input, init);

    const signingIn =
      (init.method === 'POST' &&
        (url === '/api/profiles' || url === '/api/profiles/login' || url === '/api/auth/login')) ||
      (init.method === 'PATCH' && /^\/api\/profiles\/[^/]+\/pin$/.test(url));
    if (!signingIn && !token) {
      const guest = await plain('/api/session/guest', { method: 'POST' });
      if (guest.ok) setToken((await guest.json()).token);
    }
    const headers = new Headers(init.headers);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const resp = await plain(input, { ...init, headers });
    if (signingIn && resp.ok) setToken((await resp.clone().json()).token);
    // An expired token sends the user back to sign in.
    if (resp.status === 401 && !signingIn) {
      const body = await resp.clone().json().catch(() => null);
      if (body?.error === 'Invalid or expired token.') {
        setToken(null);
        window.sessionStorage.clear();
        window.location.reload();
      }
    }
    return resp;
  };
}
