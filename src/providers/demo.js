// Dispositivos simulados para probar el panel sin tocar nada de casa (DEMO=1).
export function createDemoProvider() {
  const light = (id, name, room, extra = {}) => ({
    id,
    type: 'light',
    name,
    room,
    online: true,
    model: 'color4',
    capabilities: ['power', 'brightness', 'ct', 'color'],
    state: { power: false, brightness: 80, ct: 3500, color: '#ffb36b', mode: 'ct', ...extra },
  });
  const devices = [
    light('salon-techo', 'Techo', 'Salón', { power: true }),
    light('salon-pie', 'Lámpara de pie', 'Salón', { power: true, brightness: 40, mode: 'color', color: '#7a5cff' }),
    light('cocina', 'Cocina', 'Cocina'),
    light('dormitorio', 'Mesilla', 'Dormitorio', { brightness: 20 }),
    light('pasillo', 'Pasillo', 'Pasillo'),
    {
      id: 'calef-salon', type: 'thermostat', name: 'Salón', room: 'Salón', online: true,
      capabilities: ['setpoint', 'schedule'],
      state: { current: 20.4, target: 21, mode: 'schedule', heating: true },
    },
    {
      id: 'calef-dormitorio', type: 'thermostat', name: 'Dormitorio', room: 'Dormitorio', online: true,
      capabilities: ['setpoint', 'schedule'],
      state: { current: 18.9, target: 18, mode: 'schedule', heating: false },
    },
    {
      id: 'tv-salon', type: 'tv', name: 'Tele del salón', room: 'Salón', online: true,
      capabilities: ['power', 'volume', 'mute', 'input'],
      state: { power: true, volume: 18, muted: false, input: 'HDMI1', inputs: ['digitalTv', 'HDMI1', 'HDMI2', 'USB'] },
    },
    {
      id: 'tv-dormitorio', type: 'tv', name: 'Tele del dormitorio', room: 'Dormitorio', online: true,
      capabilities: ['power', 'volume', 'mute', 'input'],
      state: { power: false, volume: 10, muted: false, input: 'digitalTv', inputs: ['digitalTv', 'HDMI1'] },
    },
  ];

  return {
    name: 'demo',
    async start() {},
    async list() {
      // La temperatura se mueve un poco hacia la consigna para que se vea vivo.
      for (const d of devices) {
        if (d.type !== 'thermostat') continue;
        const s = d.state;
        s.heating = s.current < s.target - 0.2;
        s.current = Math.round((s.current + (s.heating ? 0.1 : -0.05)) * 10) / 10;
      }
      return structuredClone(devices);
    },
    async act(id, action, value) {
      const d = devices.find((x) => x.id === id);
      if (!d) throw new Error('Dispositivo no encontrado');
      const s = d.state;
      if (action === 'power') s.power = !!value;
      else if (action === 'toggle') s.power = !s.power;
      else if (action === 'brightness') Object.assign(s, { brightness: Number(value), power: true });
      else if (action === 'ct') Object.assign(s, { ct: Number(value), mode: 'ct', power: true });
      else if (action === 'color') Object.assign(s, { color: value, mode: 'color', power: true });
      else if (action === 'setpoint') Object.assign(s, { target: Number(value), mode: 'manual' });
      else if (action === 'schedule') s.mode = 'schedule';
      else if (action === 'volume') s.volume = Number(value);
      else if (action === 'mute') s.muted = !!value;
      else if (action === 'input') s.input = value;
      else throw new Error(`Acción no soportada: ${action}`);
    },
  };
}
