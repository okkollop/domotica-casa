// Teles Samsung a través de la API de SmartThings (nube).
// Autenticación: token personal (SMARTTHINGS_TOKEN) o, si se configura,
// OAuth con refresh token, que no caduca cada 24 h como los tokens personales nuevos.
import { createTokenManager } from './oauth.js';

const API = 'https://api.smartthings.com/v1';

export function createSmartThingsProvider({ token, clientId, clientSecret, refreshToken, store, cacheMs = 10000 }) {
  const getToken = clientId
    ? createTokenManager({
        name: 'smartthings',
        tokenUrl: 'https://auth-global.api.smartthings.com/oauth/token',
        clientId,
        clientSecret,
        initialRefreshToken: refreshToken,
        store,
        basicAuth: true,
      })
    : async () => token;

  let tvs = [];
  let tvsAt = 0;
  const status = new Map();

  async function call(path, body) {
    const res = await fetch(`${API}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${await getToken()}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`SmartThings: ${json.error?.message || res.status}`);
    return json;
  }

  async function loadTvs() {
    if (Date.now() - tvsAt < 600000) return tvs;
    const { items = [] } = await call('/devices');
    tvs = items.filter((d) => {
      const caps = (d.components || []).flatMap((c) => (c.capabilities || []).map((x) => x.id));
      return d.ocf?.ocfDeviceType === 'oic.d.tv' || caps.includes('tvChannel');
    });
    tvsAt = Date.now();
    return tvs;
  }

  async function readStatus(tv) {
    const cached = status.get(tv.deviceId);
    if (cached && Date.now() - cached.at < cacheMs) return cached.device;
    let main = {};
    let online = true;
    try {
      main = (await call(`/devices/${tv.deviceId}/status`)).components?.main || {};
      const health = await call(`/devices/${tv.deviceId}/health`).catch(() => null);
      if (health?.state) online = health.state === 'ONLINE';
    } catch {
      online = false;
    }
    const input = main.mediaInputSource || main['samsungvd.mediaInputSource'] || {};
    const device = {
      id: tv.deviceId,
      type: 'tv',
      name: tv.label || tv.name || 'Tele Samsung',
      online,
      capabilities: ['power', 'volume', 'mute', 'input'],
      state: {
        power: main.switch?.switch?.value === 'on',
        volume: main.audioVolume?.volume?.value ?? null,
        muted: main.audioMute?.mute?.value === 'muted',
        input: input.inputSource?.value ?? null,
        inputs: (input.supportedInputSources?.value || []).map((x) => (typeof x === 'string' ? x : x.id)),
      },
    };
    status.set(tv.deviceId, { at: Date.now(), device });
    return device;
  }

  const command = (id, capability, cmd, args = []) =>
    call(`/devices/${id}/commands`, { commands: [{ component: 'main', capability, command: cmd, arguments: args }] });

  return {
    name: 'smartthings',
    async start() {
      console.log(`[smartthings] ${(await loadTvs()).length} tele(s)`);
    },
    async list() {
      return Promise.all((await loadTvs()).map(readStatus));
    },
    async act(id, action, value) {
      const dev = status.get(id)?.device;
      switch (action) {
        case 'power':
          await command(id, 'switch', value ? 'on' : 'off');
          if (dev) dev.state.power = !!value;
          break;
        case 'volume': {
          const v = Math.max(0, Math.min(100, Math.round(Number(value))));
          await command(id, 'audioVolume', 'setVolume', [v]);
          if (dev) dev.state.volume = v;
          break;
        }
        case 'mute':
          await command(id, 'audioMute', value ? 'mute' : 'unmute');
          if (dev) dev.state.muted = !!value;
          break;
        case 'input': {
          const samsungInput = !!(await call(`/devices/${id}/status`)).components?.main?.['samsungvd.mediaInputSource'];
          await command(id, samsungInput ? 'samsungvd.mediaInputSource' : 'mediaInputSource', 'setInputSource', [String(value)]);
          if (dev) dev.state.input = String(value);
          break;
        }
        default:
          throw new Error(`Acción no soportada en tele: ${action}`);
      }
      status.delete(id);
      if (dev) status.set(id, { at: Date.now(), device: dev });
    },
  };
}
