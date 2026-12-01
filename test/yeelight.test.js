import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { parseSsdp, Bulb } from '../src/providers/yeelight.js';

test('parseSsdp lee la respuesta de descubrimiento de una Yeelight', () => {
  const msg =
    'HTTP/1.1 200 OK\r\nCache-Control: max-age=3600\r\nLocation: yeelight://192.168.1.239:55443\r\n' +
    'id: 0x000000000015243f\r\nmodel: color\r\nsupport: get_prop set_power toggle set_bright set_ct_abx set_rgb\r\n' +
    'power: on\r\nbright: 100\r\ncolor_mode: 2\r\nct: 4000\r\nrgb: 16711680\r\nname: salon\r\n\r\n';
  const info = parseSsdp(Buffer.from(msg));
  assert.equal(info.id, '0x000000000015243f');
  assert.equal(info.host, '192.168.1.239');
  assert.equal(info.port, 55443);
  assert.ok(info.support.includes('set_rgb'));
  const bulb = new Bulb(info);
  assert.deepEqual(bulb.state, { power: true, brightness: 100, ct: 4000, color: '#ff0000', mode: 'ct', name: 'salon' });
  assert.deepEqual(bulb.capabilities(), ['power', 'brightness', 'ct', 'color']);
});

test('parseSsdp ignora respuestas que no son de Yeelight', () => {
  assert.equal(parseSsdp(Buffer.from('HTTP/1.1 200 OK\r\nLocation: http://x\r\n')), null);
});

test('Bulb envía órdenes por TCP y aplica las notificaciones de la bombilla', async () => {
  const received = [];
  const server = net.createServer((sock) => {
    let buf = '';
    sock.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const msg = JSON.parse(buf.slice(0, i));
        buf = buf.slice(i + 2);
        received.push(msg);
        if (msg.method === 'get_prop') {
          sock.write(JSON.stringify({ id: msg.id, result: ['off', '30', '2700', '255', '2', 'mesilla'] }) + '\r\n');
        } else {
          sock.write(JSON.stringify({ id: msg.id, result: ['ok'] }) + '\r\n');
          sock.write(JSON.stringify({ method: 'props', params: { power: 'on', bright: '55' } }) + '\r\n');
        }
      }
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const bulb = new Bulb({ id: 'test', host: '127.0.0.1', port: server.address().port });
  try {
    await bulb.refresh();
    assert.equal(bulb.state.power, false);
    assert.equal(bulb.state.brightness, 30);
    assert.equal(bulb.state.name, 'mesilla');

    await bulb.act('brightness', 55);
    // Al estar apagada, primero la enciende y luego ajusta el brillo.
    assert.deepEqual(received.slice(1).map((m) => [m.method, m.params[0]]), [['set_power', 'on'], ['set_bright', 55]]);
    assert.equal(bulb.state.power, true);
    assert.equal(bulb.state.brightness, 55);

    await bulb.act('color', '#00ff80');
    assert.deepEqual(received.at(-1).params, [0x00ff80, 'smooth', 300]);
    assert.equal(bulb.state.mode, 'color');
    await assert.rejects(bulb.act('color', 'rojo'), /Color no válido/);
  } finally {
    bulb.close();
    server.close();
  }
});
