// Gestor de token OAuth con refresh token rotatorio. Netatmo y SmartThings
// devuelven un refresh token nuevo en cada renovación, así que se guarda en disco
// para que siga funcionando tras reiniciar el contenedor.
export function createTokenManager({ name, tokenUrl, clientId, clientSecret, initialRefreshToken, store, basicAuth = false }) {
  const key = `${name}.refresh_token`;
  let access = null;
  let expiresAt = 0;
  let inflight = null;

  async function renew() {
    const refreshToken = store.get(key) || initialRefreshToken;
    if (!refreshToken) throw new Error(`${name}: falta el refresh token`);
    const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId });
    const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
    if (basicAuth) headers.Authorization = 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    else body.set('client_secret', clientSecret);

    const res = await fetch(tokenUrl, { method: 'POST', headers, body });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.access_token) {
      throw new Error(`${name}: no se pudo renovar el token (${res.status} ${json.error || ''})`.trim());
    }
    access = json.access_token;
    expiresAt = Date.now() + (Number(json.expires_in) || 3600) * 1000;
    if (json.refresh_token && json.refresh_token !== refreshToken) store.set(key, json.refresh_token);
    return access;
  }

  return async function getToken() {
    if (access && Date.now() < expiresAt - 60000) return access;
    inflight ??= renew().finally(() => (inflight = null));
    return inflight;
  };
}
