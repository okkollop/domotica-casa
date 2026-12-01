// Calefacción Netatmo (termostato / válvulas) mediante la API oficial Energy.
// Cada habitación con calefacción aparece como un termostato en el panel.
// Netatmo limita a ~500 peticiones/hora, por eso el estado se cachea.
import { createTokenManager } from './oauth.js';

const API = 'https://api.netatmo.com';

export function createNetatmoProvider({ clientId, clientSecret, refreshToken, store, manualHours = 3, cacheMs = 60000 }) {
  const getToken = createTokenManager({
    name: 'netatmo',
    tokenUrl: `${API}/oauth2/token`,
    clientId,
    clientSecret,
    initialRefreshToken: refreshToken,
    store,
  });

  let homes = null;
  let homesAt = 0;
  let devices = [];
  let devicesAt = 0;

  async function call(path, params = {}, method = 'GET') {
    const token = await getToken();
    const qs = new URLSearchParams(params);
    const opts = { method, headers: { Authorization: `Bearer ${token}` } };
    let url = `${API}/api/${path}`;
    if (method === 'GET') url += `?${qs}`;
    else {
      opts.headers['Content-Type'] = 'application/x-www-form-urlencoded';
      opts.body = qs;
    }
    const res = await fetch(url, opts);
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.error) throw new Error(`Netatmo: ${json.error?.message || res.status}`);
    return json.body ?? json;
  }

  async function loadHomes() {
    if (homes && Date.now() - homesAt < 3600000) return homes;
    const body = await call('homesdata');
    homes = body.homes || [];
    homesAt = Date.now();
    return homes;
  }

  async function refresh() {
    const out = [];
    for (const home of await loadHomes()) {
      const status = (await call('homestatus', { home_id: home.id })).home || {};
      const roomNames = Object.fromEntries((home.rooms || []).map((r) => [r.id, r.name]));
      for (const room of status.rooms || []) {
        if (room.therm_setpoint_temperature === undefined) continue;
        out.push({
          id: `${home.id}:${room.id}`,
          type: 'thermostat',
          name: roomNames[room.id] || `Habitación ${room.id}`,
          room: roomNames[room.id],
          online: room.reachable !== false,
          capabilities: ['setpoint', 'schedule'],
          state: {
            current: room.therm_measured_temperature,
            target: room.therm_setpoint_temperature,
            mode: room.therm_setpoint_mode, // schedule | manual | away | hg | off | max
            heating: (room.heating_power_request ?? 0) > 0,
          },
        });
      }
    }
    devices = out;
    devicesAt = Date.now();
    return devices;
  }

  return {
    name: 'netatmo',
    async start() {
      const list = await refresh();
      console.log(`[netatmo] ${list.length} habitación(es) con calefacción`);
    },
    async list() {
      if (Date.now() - devicesAt > cacheMs) await refresh();
      return devices;
    },
    async act(id, action, value) {
      const [homeId, roomId] = id.split(':');
      const dev = devices.find((d) => d.id === id);
      if (action === 'setpoint') {
        const temp = Math.round(Number(value) * 2) / 2;
        if (!(temp >= 7 && temp <= 30)) throw new Error('Temperatura fuera de rango (7–30 °C)');
        await call(
          'setroomthermpoint',
          { home_id: homeId, room_id: roomId, mode: 'manual', temp, endtime: Math.floor(Date.now() / 1000) + manualHours * 3600 },
          'POST',
        );
        if (dev) Object.assign(dev.state, { target: temp, mode: 'manual' });
      } else if (action === 'schedule') {
        await call('setroomthermpoint', { home_id: homeId, room_id: roomId, mode: 'home' }, 'POST');
        if (dev) dev.state.mode = 'schedule';
        devicesAt = 0; // la consigna del programa la sabremos en la próxima lectura
      } else {
        throw new Error(`Acción no soportada en calefacción: ${action}`);
      }
    },
  };
}
