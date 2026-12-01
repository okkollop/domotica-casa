import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server.js';
import { createDemoProvider } from '../src/providers/demo.js';
import { JsonStore } from '../src/store.js';

async function withServer(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'domotica-'));
  const store = new JsonStore(path.join(dir, 'store.json'));
  const server = http.createServer(createApp({ providers: [createDemoProvider()], store }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (p, opts = {}) => {
    const res = await fetch(base + p, { headers: { 'Content-Type': 'application/json' }, ...opts });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  try {
    await fn(call, dir);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('la API lista, controla y renombra dispositivos', async () => {
  await withServer(async (call, dir) => {
    const { body } = await call('/api/devices');
    assert.ok(body.devices.length > 0);
    const cocina = body.devices.find((d) => d.id === 'demo:cocina');
    assert.equal(cocina.state.power, false);

    const r = await call('/api/devices/demo%3Acocina/actions', { method: 'POST', body: JSON.stringify({ action: 'power', value: true }) });
    assert.equal(r.status, 200);

    await call('/api/devices/demo%3Acocina/meta', { method: 'PUT', body: JSON.stringify({ name: 'Encimera', room: 'Cocina abierta' }) });
    const after = (await call('/api/devices')).body.devices.find((d) => d.id === 'demo:cocina');
    assert.equal(after.state.power, true);
    assert.equal(after.name, 'Encimera');
    assert.equal(after.room, 'Cocina abierta');
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'store.json'), 'utf8')).devices['demo:cocina'].name, 'Encimera');
  });
});

test('la API devuelve errores claros', async () => {
  await withServer(async (call) => {
    assert.equal((await call('/api/devices/nada%3Ax/actions', { method: 'POST', body: '{}' })).status, 404);
    const bad = await call('/api/devices/demo%3Acocina/actions', { method: 'POST', body: JSON.stringify({ action: 'volar' }) });
    assert.equal(bad.status, 500);
    assert.match(bad.body.error, /no soportada/);
    assert.equal((await call('/../package.json')).status, 404);
  });
});
