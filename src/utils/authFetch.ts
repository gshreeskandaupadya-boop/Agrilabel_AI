// Adds the signed session token to every /api request. The token is kept in memory only.
let token: string | null = null;

export function clearSession(): void {
  token = null;
}

export function installAuthFetch(): void {
  const plain = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === 'string' ? input : '';
    if (!url.startsWith('/api/') || url === '/api/health') return plain(input, init);

    const signingIn = init.method === 'POST' && (url === '/api/profiles' || url === '/api/profiles/login');
    const listing = url === '/api/profiles' && !init.method;
    if (!signingIn && !listing && !token) {
      const guest = await plain('/api/session/guest', { method: 'POST' });
      if (guest.ok) token = (await guest.json()).token;
    }
    const headers = new Headers(init.headers);
    if (token) headers.set('Authorization', `Bearer ${token}`);
    const resp = await plain(input, { ...init, headers });
    if (signingIn && resp.ok) token = (await resp.clone().json()).token;
    return resp;
  };
}
