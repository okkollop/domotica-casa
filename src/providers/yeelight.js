// Control local de bombillas Yeelight (protocolo "LAN Control").
// Descubrimiento: SSDP por multicast 239.255.255.250:1982.
// Control: TCP al puerto 55443, un JSON por línea terminado en \r\n.
// Requisito: activar "Control LAN" en la app Yeelight para cada bombilla.
import dgram from 'node:dgram';
import net from 'node:net';

const MCAST_ADDR = '239.255.255.250';
const MCAST_PORT = 1982;
const SEARCH =
  'M-SEARCH * HTTP/1.1\r\n' +
  `HOST: ${MCAST_ADDR}:${MCAST_PORT}\r\n` +
  'MAN: "ssdp:discover"\r\n' +
  'ST: wifi_bulb\r\n';

const PROPS = ['power', 'bright', 'ct', 'rgb', 'color_mode', 'name'];
const clamp = (v, min, max) => Math.min(max, Math.max(min, Math.round(Number(v))));

export function parseSsdp(msg) {
  const headers = {};
  for (const line of msg.toString().split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  if (!headers.location?.startsWith('yeelight://')) return null;
  const [host, port] = headers.location.slice('yeelight://'.length).split(':');
  const props = {};
  for (const p of PROPS) if (p in headers) props[p] = headers[p];
  return {
    id: headers.id,
    host,
    port: Number(port) || 55443,
    model: headers.model,
    support: (headers.support || '').split(' ').filter(Boolean),
    props,
  };
}

function rgbToHex(rgb) {
  return '#' + (Number(rgb) || 0).toString(16).padStart(6, '0');
}

export class Bulb {
  constructor({ id, host, port = 55443, model, support = [], props = {} }) {
    this.id = id;
    this.host = host;
    this.port = port;
    this.model = model || 'desconocido';
    this.support = support;
    this.state = { power: false, brightness: 100, ct: 4000, color: '#ffffff', mode: 'ct', name: '' };
    this.online = false;
    this.socket = null;
    this.connecting = null;
    this.pending = new Map();
    this.nextId = 1;
    this.buffer = '';
    this.applyProps(props);
  }

  applyProps(props) {
    const s = this.state;
    if (props.power !== undefined) s.power = props.power === 'on';
    if (props.bright !== undefined && props.bright !== '') s.brightness = Number(props.bright);
    if (props.ct !== undefined && props.ct !== '') s.ct = Number(props.ct);
    if (props.rgb !== undefined && props.rgb !== '') s.color = rgbToHex(props.rgb);
    if (props.color_mode !== undefined) s.mode = String(props.color_mode) === '1' ? 'color' : 'ct';
    if (props.name !== undefined) s.name = props.name;
  }

  capabilities() {
    // Si no sabemos qué soporta (bombilla añadida por IP), asumimos lo habitual.
    const has = (m) => this.support.length === 0 || this.support.includes(m);
    const caps = ['power'];
    if (has('set_bright')) caps.push('brightness');
    if (has('set_ct_abx')) caps.push('ct');
    if (has('set_rgb')) caps.push('color');
    return caps;
  }

  connect() {
    if (this.socket) return Promise.resolve(this.socket);
    if (this.connecting) return this.connecting;
    this.connecting = new Promise((resolve, reject) => {
      const socket = net.createConnection({ host: this.host, port: this.port });
      const timer = setTimeout(() => socket.destroy(new Error('Tiempo de conexión agotado')), 3000);
      socket.setEncoding('utf8');
      socket.once('connect', () => {
        clearTimeout(timer);
        socket.setKeepAlive(true, 30000);
        this.socket = socket;
        this.online = true;
        this.connecting = null;
        resolve(socket);
      });
      socket.on('data', (chunk) => this.onData(chunk));
      socket.on('error', (err) => {
        clearTimeout(timer);
        if (this.connecting) {
          this.connecting = null;
          reject(err);
        }
      });
      socket.on('close', () => {
        this.socket = null;
        this.online = false;
        this.buffer = '';
        for (const { reject: rej, timer: t } of this.pending.values()) {
          clearTimeout(t);
          rej(new Error('Conexión cerrada por la bombilla'));
        }
        this.pending.clear();
      });
    });
    return this.connecting;
  }

  onData(chunk) {
    this.buffer += chunk;
    let idx;
    while ((idx = this.buffer.indexOf('\r\n')) >= 0) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 2);
      if (!line) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue;
      }
      if (msg.method === 'props' && msg.params) {
        this.applyProps(msg.params);
      } else if (msg.id !== undefined && this.pending.has(msg.id)) {
        const { resolve, reject, timer } = this.pending.get(msg.id);
        clearTimeout(timer);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`Yeelight: ${msg.error.message || 'error'}`));
        else resolve(msg.result);
      }
    }
  }

  async send(method, params = []) {
    const socket = await this.connect();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`La bombilla no respondió a ${method}`));
      }, 3000);
      this.pending.set(id, { resolve, reject, timer });
      socket.write(JSON.stringify({ id, method, params }) + '\r\n');
    });
  }

  async refresh() {
    const result = await this.send('get_prop', PROPS);
    const props = {};
    PROPS.forEach((p, i) => (props[p] = result[i]));
    this.applyProps(props);
  }

  async act(action, value) {
    const s = this.state;
    switch (action) {
      case 'power':
        await this.send('set_power', [value ? 'on' : 'off', 'smooth', 300]);
        s.power = !!value;
        break;
      case 'toggle':
        await this.send('toggle', []);
        s.power = !s.power;
        break;
      case 'brightness': {
        const v = clamp(value, 1, 100);
        if (!s.power) await this.act('power', true);
        await this.send('set_bright', [v, 'smooth', 300]);
        s.brightness = v;
        break;
      }
      case 'ct': {
        const v = clamp(value, 1700, 6500);
        if (!s.power) await this.act('power', true);
        await this.send('set_ct_abx', [v, 'smooth', 300]);
        Object.assign(s, { ct: v, mode: 'ct' });
        break;
      }
      case 'color': {
        const hex = String(value).replace('#', '');
        if (!/^[0-9a-f]{6}$/i.test(hex)) throw new Error('Color no válido');
        if (!s.power) await this.act('power', true);
        await this.send('set_rgb', [parseInt(hex, 16), 'smooth', 300]);
        Object.assign(s, { color: '#' + hex.toLowerCase(), mode: 'color' });
        break;
      }
      default:
        throw new Error(`Acción no soportada en bombilla: ${action}`);
    }
  }

  close() {
    this.socket?.destroy();
  }
}

export function createYeelightProvider({ hosts = [], discovery = true, intervalMs = 60000 } = {}) {
  const bulbs = new Map();
  let timer;

  function upsert(info) {
    let bulb = bulbs.get(info.id);
    if (!bulb) {
      // Una bombilla añadida a mano por IP se identifica por "ip:<host>" hasta
      // que el descubrimiento la encuentra; entonces se queda con su ID real.
      const byHost = [...bulbs.values()].find((b) => b.host === info.host);
      if (byHost) {
        bulbs.delete(byHost.id);
        byHost.id = info.id;
        bulb = byHost;
      } else {
        bulb = new Bulb(info);
      }
      bulbs.set(info.id, bulb);
    }
    bulb.host = info.host;
    bulb.port = info.port;
    if (info.model) bulb.model = info.model;
    if (info.support?.length) bulb.support = info.support;
    bulb.applyProps(info.props || {});
    bulb.connect().catch(() => {});
  }

  function discover(timeoutMs = 2500) {
    return new Promise((resolve) => {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      const finish = () => {
        try {
          socket.close();
        } catch {}
        resolve();
      };
      socket.on('message', (msg) => {
        const info = parseSsdp(msg);
        if (info?.id) upsert(info);
      });
      socket.on('error', (err) => {
        console.warn(`[yeelight] Error en descubrimiento: ${err.message}`);
        finish();
      });
      socket.bind(() => {
        const buf = Buffer.from(SEARCH);
        socket.send(buf, MCAST_PORT, MCAST_ADDR);
        setTimeout(() => socket.send(buf, MCAST_PORT, MCAST_ADDR), 500);
        setTimeout(finish, timeoutMs);
      });
    });
  }

  return {
    name: 'yeelight',
    async start() {
      for (const host of hosts) {
        const bulb = new Bulb({ id: `ip:${host}`, host });
        bulbs.set(bulb.id, bulb);
        bulb.refresh().catch((err) => console.warn(`[yeelight] ${host}: ${err.message}`));
      }
      if (discovery) {
        await discover();
        timer = setInterval(() => discover(), intervalMs);
        timer.unref();
      }
      console.log(`[yeelight] ${bulbs.size} bombilla(s) encontradas`);
    },
    async list() {
      // Las que llevan tiempo sin conexión se intentan reconectar en segundo plano.
      for (const b of bulbs.values()) if (!b.online) b.connect().then(() => b.refresh()).catch(() => {});
      return [...bulbs.values()].map((b) => ({
        id: b.id,
        type: 'light',
        name: b.state.name || `Bombilla ${b.host}`,
        online: b.online,
        model: b.model,
        capabilities: b.capabilities(),
        state: { power: b.state.power, brightness: b.state.brightness, ct: b.state.ct, color: b.state.color, mode: b.state.mode },
      }));
    },
    async act(id, action, value) {
      const bulb = bulbs.get(id);
      if (!bulb) throw new Error('Bombilla no encontrada');
      await bulb.act(action, value);
    },
    async stop() {
      clearInterval(timer);
      for (const b of bulbs.values()) b.close();
    },
  };
}
