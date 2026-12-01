// Servidor del panel: une todos los proveedores bajo una sola API y sirve la web.
//   GET  /api/devices                 -> lista de dispositivos de todas las marcas
//   POST /api/devices/:id/actions     -> { action, value }
//   PUT  /api/devices/:id/meta        -> { name, room } (nombre y habitación propios)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JsonStore } from './store.js';
import { createYeelightProvider } from './providers/yeelight.js';
import { createNetatmoProvider } from './providers/netatmo.js';
import { createSmartThingsProvider } from './providers/smartthings.js';
import { createDemoProvider } from './providers/demo.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PUBLIC = path.join(ROOT, 'public');
const env = process.env;
const flag = (v, def) => (v === undefined || v === '' ? def : !['0', 'false', 'no'].includes(String(v).toLowerCase()));

export function buildProviders(store) {
  if (flag(env.DEMO, false)) return [createDemoProvider()];
  const list = [];
  if (flag(env.YEELIGHT_ENABLED, true)) {
    list.push(
      createYeelightProvider({
        discovery: flag(env.YEELIGHT_DISCOVERY, true),
        hosts: (env.YEELIGHT_HOSTS || '').split(',').map((s) => s.trim()).filter(Boolean),
      }),
    );
  }
  if (env.NETATMO_CLIENT_ID) {
    list.push(
      createNetatmoProvider({
        clientId: env.NETATMO_CLIENT_ID,
        clientSecret: env.NETATMO_CLIENT_SECRET,
        refreshToken: env.NETATMO_REFRESH_TOKEN,
        manualHours: Number(env.NETATMO_MANUAL_HOURS) || 3,
        store,
      }),
    );
  }
  if (env.SMARTTHINGS_TOKEN || env.SMARTTHINGS_CLIENT_ID) {
    list.push(
      createSmartThingsProvider({
        token: env.SMARTTHINGS_TOKEN,
        clientId: env.SMARTTHINGS_CLIENT_ID,
        clientSecret: env.SMARTTHINGS_CLIENT_SECRET,
        refreshToken: env.SMARTTHINGS_REFRESH_TOKEN,
        store,
      }),
    );
  }
  return list;
}

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 1e5) req.destroy();
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        reject(new Error('JSON no válido'));
      }
    });
    req.on('error', reject);
  });
}

export function createApp({ providers, store }) {
  const errors = {};
  const meta = () => store.get('devices', {});

  async function listAll() {
    const results = await Promise.allSettled(providers.map((p) => p.list()));
    const devices = [];
    results.forEach((r, i) => {
      const p = providers[i];
      if (r.status === 'fulfilled') {
        delete errors[p.name];
        for (const d of r.value) {
          const id = `${p.name}:${d.id}`;
          const m = meta()[id] || {};
          devices.push({ ...d, id, provider: p.name, name: m.name || d.name, room: m.room || d.room || 'Sin habitación' });
        }
      } else {
        errors[p.name] = r.reason?.message || String(r.reason);
      }
    });
    return devices;
  }

  function splitId(fullId) {
    const i = fullId.indexOf(':');
    const provider = providers.find((p) => p.name === fullId.slice(0, i));
    if (!provider) throw Object.assign(new Error('Dispositivo no encontrado'), { status: 404 });
    return [provider, fullId.slice(i + 1)];
  }

  return async function handler(req, res) {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname === '/api/devices' && req.method === 'GET') {
        const devices = await listAll();
        return send(res, 200, { devices, errors });
      }
      const m = url.pathname.match(/^\/api\/devices\/([^/]+)\/(actions|meta)$/);
      if (m) {
        const id = decodeURIComponent(m[1]);
        const body = await readBody(req);
        if (m[2] === 'actions' && req.method === 'POST') {
          const [provider, localId] = splitId(id);
          await provider.act(localId, body.action, body.value);
          return send(res, 200, { ok: true });
        }
        if (m[2] === 'meta' && req.method === 'PUT') {
          splitId(id);
          const all = { ...meta() };
          const entry = { ...all[id] };
          for (const k of ['name', 'room']) {
            if (typeof body[k] === 'string') {
              const v = body[k].trim().slice(0, 60);
              if (v) entry[k] = v;
              else delete entry[k];
            }
          }
          all[id] = entry;
          store.set('devices', all);
          return send(res, 200, { ok: true });
        }
      }
      if (url.pathname.startsWith('/api/')) return send(res, 404, { error: 'No encontrado' });

      // Ficheros estáticos
      const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
      const file = path.resolve(PUBLIC, rel);
      if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
        res.writeHead(404);
        return res.end('No encontrado');
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    } catch (err) {
      send(res, err.status || 500, { error: err.message });
    }
  };
}

async function main() {
  const store = new JsonStore(path.join(env.DATA_DIR || path.join(ROOT, 'data'), 'store.json'));
  const providers = buildProviders(store);
  if (providers.length === 0) console.warn('No hay ninguna marca configurada. Revisa el fichero .env o usa DEMO=1.');
  await Promise.all(
    providers.map((p) => p.start().catch((err) => console.error(`[${p.name}] No se pudo iniciar: ${err.message}`))),
  );
  const port = Number(env.PORT) || 8099;
  http.createServer(createApp({ providers, store })).listen(port, () => {
    console.log(`Panel disponible en http://localhost:${port}`);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
