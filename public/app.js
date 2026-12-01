// Panel de casa: pinta los dispositivos agrupados por habitación y envía las órdenes.
const $ = (sel, el = document) => el.querySelector(sel);
const POLL_MS = 4000;

const state = { devices: [], room: localGet('room') || 'Todas', cards: new Map(), lockUntil: new Map() };

function localGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function localSet(k, v) { try { localStorage.setItem(k, v); } catch {} }

const ICONS = {
  light: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/></svg>',
  thermostat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M14 14.8V5a2 2 0 1 0-4 0v9.8a4 4 0 1 0 4 0z"/><path d="M12 17v-6"/></svg>',
  tv: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8"/></svg>',
};
const SWATCHES = ['#ff5a3c', '#ffb347', '#ffe66d', '#59d38c', '#4fb7ff', '#7a5cff', '#ff6bd6'];
const INPUT_NAMES = { digitalTv: 'TDT', HDMI1: 'HDMI 1', HDMI2: 'HDMI 2', HDMI3: 'HDMI 3', HDMI4: 'HDMI 4', USB: 'USB', dtv: 'TDT' };
const MODE_NAMES = { schedule: 'Programa', manual: 'Manual', away: 'Ausente', hg: 'Antihielo', off: 'Apagado', max: 'Máximo', home: 'Programa' };

// ---------- API ----------
async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `Error ${res.status}`);
  return json;
}

async function act(device, action, value) {
  lock(device.id);
  try {
    await api(`/api/devices/${encodeURIComponent(device.id)}/actions`, { method: 'POST', body: JSON.stringify({ action, value }) });
  } catch (err) {
    toast(`${device.name}: ${err.message}`);
    state.lockUntil.delete(device.id);
    refresh();
  }
}

function lock(id, ms = 3000) { state.lockUntil.set(id, Date.now() + ms); }
const isLocked = (id) => (state.lockUntil.get(id) || 0) > Date.now();

const debounce = (fn, ms) => {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
};

// ---------- Utilidades visuales ----------
function kelvinToHex(k) {
  const t = k / 100;
  const r = t <= 66 ? 255 : 329.7 * (t - 60) ** -0.1332;
  const g = t <= 66 ? 99.47 * Math.log(t) - 161.1 : 288.1 * (t - 60) ** -0.0755;
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5 * Math.log(t - 10) - 305;
  return '#' + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');
}
const glowFor = (d) => (d.type === 'light' ? (d.state.mode === 'color' ? d.state.color : kelvinToHex(d.state.ct)) : '');
const isOn = (d) => (d.type === 'thermostat' ? d.state.heating : !!d.state.power);
const fmtTemp = (v) => (v == null ? '–' : Number(v).toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));

function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), 3500);
}

function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

// ---------- Tarjetas ----------
function cardShell(d) {
  return el(`
    <article class="card" data-type="${d.type}">
      <div class="card-head">
        <div class="icon">${ICONS[d.type] || ''}</div>
        <div class="card-title"><strong></strong><small></small></div>
        <button class="more" type="button" aria-label="Editar">⋯</button>
      </div>
    </article>`);
}

function switchEl(label) {
  return el(`<label class="switch"><input type="checkbox" aria-label="${label}"><span></span></label>`);
}

function rangeRow(label, cls, min, max, step, unit) {
  const row = el(`<div class="row"><label></label><input type="range" class="${cls}" min="${min}" max="${max}" step="${step}"><output></output></div>`);
  $('label', row).textContent = label;
  row.unit = unit;
  return row;
}

function buildLight(d) {
  const card = cardShell(d);
  const sw = switchEl('Encender');
  $('.card-head', card).insertBefore(sw, $('.more', card));
  $('input', sw).addEventListener('change', (e) => act(current(d.id), 'power', e.target.checked));

  const parts = { sw: $('input', sw) };
  if (d.capabilities.includes('brightness')) {
    parts.bright = rangeRow('Brillo', 'r-bright', 1, 100, 1, '%');
    card.append(parts.bright);
  }
  if (d.capabilities.includes('ct')) {
    parts.ct = rangeRow('Tono', 'r-ct', 1700, 6500, 100, 'K');
    card.append(parts.ct);
  }
  for (const [key, action] of [['bright', 'brightness'], ['ct', 'ct']]) {
    const row = parts[key];
    if (!row) continue;
    const input = $('input', row);
    const send = debounce((v) => act(current(d.id), action, Number(v)), 250);
    input.addEventListener('input', () => {
      lock(d.id);
      $('output', row).textContent = input.value + row.unit;
      send(input.value);
    });
  }
  if (d.capabilities.includes('color')) {
    const sw2 = el('<div class="swatches"></div>');
    for (const c of SWATCHES) {
      const b = el(`<button type="button" aria-label="Color ${c}" style="background:${c}"></button>`);
      b.addEventListener('click', () => act(current(d.id), 'color', c));
      sw2.append(b);
    }
    const custom = el('<label aria-label="Elegir color"><input type="color"></label>');
    $('input', custom).addEventListener('change', (e) => act(current(d.id), 'color', e.target.value));
    sw2.append(custom);
    const warm = el('<button type="button" class="btn small white">Blanco</button>');
    warm.addEventListener('click', () => act(current(d.id), 'ct', 3000));
    sw2.append(warm);
    card.append(sw2);
  }
  card.update = (d) => {
    parts.sw.checked = !!d.state.power;
    for (const [key, val, unit] of [['bright', d.state.brightness, '%'], ['ct', d.state.ct, 'K']]) {
      if (!parts[key]) continue;
      $('input', parts[key]).value = val;
      $('output', parts[key]).textContent = val + unit;
    }
  };
  return card;
}

function buildThermostat(d) {
  const card = cardShell(d);
  const body = el(`
    <div class="thermo">
      <div><div class="temp-now"><span></span><small> °C</small></div><div class="tag"></div></div>
      <div class="stepper">
        <button type="button" data-step="-0.5" aria-label="Bajar">−</button>
        <output></output>
        <button type="button" data-step="0.5" aria-label="Subir">+</button>
      </div>
    </div>`);
  const back = el('<button type="button" class="btn small">Volver al programa</button>');
  card.append(body, back);
  let target = d.state.target;
  const send = debounce(() => act(current(d.id), 'setpoint', target), 700);
  for (const b of body.querySelectorAll('[data-step]')) {
    b.addEventListener('click', () => {
      lock(d.id, 4000);
      target = Math.min(30, Math.max(7, Math.round((target + Number(b.dataset.step)) * 2) / 2));
      $('output', body).textContent = `${fmtTemp(target)}°`;
      send();
    });
  }
  back.addEventListener('click', () => act(current(d.id), 'schedule'));
  card.update = (d) => {
    target = d.state.target;
    $('.temp-now span', body).textContent = fmtTemp(d.state.current);
    $('output', body).textContent = `${fmtTemp(target)}°`;
    const tag = $('.tag', body);
    tag.textContent = (d.state.heating ? 'Calentando · ' : '') + (MODE_NAMES[d.state.mode] || d.state.mode || '');
    tag.classList.toggle('heating', !!d.state.heating);
    back.hidden = d.state.mode === 'schedule' || d.state.mode === 'home';
  };
  return card;
}

function buildTv(d) {
  const card = cardShell(d);
  const sw = switchEl('Encender tele');
  $('.card-head', card).insertBefore(sw, $('.more', card));
  $('input', sw).addEventListener('change', (e) => act(current(d.id), 'power', e.target.checked));
  const vol = rangeRow('Volumen', 'r-vol', 0, 100, 1, '');
  const volInput = $('input', vol);
  const sendVol = debounce((v) => act(current(d.id), 'volume', Number(v)), 300);
  volInput.addEventListener('input', () => {
    lock(d.id);
    $('output', vol).textContent = volInput.value;
    sendVol(volInput.value);
  });
  const controls = el('<div class="row"><button type="button" class="btn small">Silencio</button><select aria-label="Fuente"></select></div>');
  const mute = $('button', controls);
  const select = $('select', controls);
  mute.addEventListener('click', () => {
    const muted = mute.getAttribute('aria-pressed') !== 'true';
    mute.setAttribute('aria-pressed', muted);
    act(current(d.id), 'mute', muted);
  });
  select.addEventListener('change', () => act(current(d.id), 'input', select.value));
  card.append(vol, controls);
  card.update = (d) => {
    $('input', sw).checked = !!d.state.power;
    vol.hidden = d.state.volume == null;
    volInput.value = d.state.volume ?? 0;
    $('output', vol).textContent = d.state.volume ?? '';
    mute.setAttribute('aria-pressed', !!d.state.muted);
    const inputs = d.state.inputs || [];
    if (select.dataset.opts !== inputs.join('|')) {
      select.dataset.opts = inputs.join('|');
      select.replaceChildren(...inputs.map((i) => new Option(INPUT_NAMES[i] || i, i)));
    }
    select.hidden = inputs.length === 0;
    select.value = d.state.input ?? '';
  };
  return card;
}

const BUILDERS = { light: buildLight, thermostat: buildThermostat, tv: buildTv };
const current = (id) => state.devices.find((d) => d.id === id);

function getCard(d) {
  let card = state.cards.get(d.id);
  if (!card) {
    const build = BUILDERS[d.type];
    if (!build) return null;
    card = build(d);
    $('.more', card).addEventListener('click', () => openEdit(current(d.id)));
    state.cards.set(d.id, card);
  }
  return card;
}

function updateCard(card, d) {
  $('.card-title strong', card).textContent = d.name;
  $('.card-title small', card).textContent = d.online ? subtitle(d) : 'Sin conexión';
  card.classList.toggle('on', isOn(d));
  card.classList.toggle('offline', !d.online);
  const glow = glowFor(d);
  if (glow) card.style.setProperty('--glow', glow);
  if (!isLocked(d.id)) card.update(d);
}

function subtitle(d) {
  if (d.type === 'light') return d.state.power ? `${d.state.brightness}%` : 'Apagada';
  if (d.type === 'tv') return d.state.power ? INPUT_NAMES[d.state.input] || d.state.input || 'Encendida' : 'Apagada';
  return '';
}

// ---------- Render ----------
const TYPE_ORDER = { light: 0, thermostat: 1, tv: 2 };

function render() {
  const devices = state.devices;
  const rooms = [...new Set(devices.map((d) => d.room))].sort((a, b) => (a === 'Sin habitación') - (b === 'Sin habitación') || a.localeCompare(b, 'es'));
  if (state.room !== 'Todas' && !rooms.includes(state.room)) state.room = 'Todas';

  // Filtro de habitaciones
  const nav = $('#rooms');
  const names = ['Todas', ...rooms];
  if (nav.dataset.names !== names.join('|')) {
    nav.dataset.names = names.join('|');
    nav.replaceChildren(...names.map((r) => {
      const b = el('<button type="button"></button>');
      b.textContent = r;
      b.addEventListener('click', () => { state.room = r; localSet('room', r); render(); });
      return b;
    }));
    $('#room-list').replaceChildren(...rooms.filter((r) => r !== 'Sin habitación').map((r) => new Option(r)));
  }
  for (const b of nav.children) b.setAttribute('aria-pressed', b.textContent === state.room);

  // Resumen
  const lights = devices.filter((d) => d.type === 'light');
  const thermos = devices.filter((d) => d.type === 'thermostat' && d.state.current != null);
  const tvs = devices.filter((d) => d.type === 'tv');
  const pills = [];
  if (lights.length) pills.push(`<b>${lights.filter((d) => d.state.power).length}</b> de ${lights.length} luces encendidas`);
  if (thermos.length) pills.push(`<b>${fmtTemp(thermos.reduce((s, d) => s + d.state.current, 0) / thermos.length)} °C</b> de media en casa`);
  if (tvs.length) pills.push(`<b>${tvs.filter((d) => d.state.power).length}</b> ${tvs.filter((d) => d.state.power).length === 1 ? 'tele encendida' : 'teles encendidas'}`);
  $('#summary').innerHTML = pills.map((p) => `<span class="pill">${p}</span>`).join('');
  $('#all-off').hidden = !lights.some((d) => d.state.power);

  // Secciones por habitación
  const main = $('#main');
  const visible = state.room === 'Todas' ? rooms : [state.room];
  const sections = visible.map((room) => {
    let sec = main.querySelector(`section[data-room="${CSS.escape(room)}"]`);
    if (!sec) {
      sec = el('<section class="room"><h2></h2><div class="grid"></div></section>');
      sec.dataset.room = room;
      $('h2', sec).textContent = room;
    }
    const grid = $('.grid', sec);
    const cards = devices
      .filter((d) => d.room === room)
      .sort((a, b) => TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || a.name.localeCompare(b.name, 'es'))
      .map((d) => { const c = getCard(d); if (c) updateCard(c, d); return c; })
      .filter(Boolean);
    if (cards.some((c, i) => grid.children[i] !== c) || grid.children.length !== cards.length) grid.replaceChildren(...cards);
    return sec;
  });
  const empty = $('#empty');
  empty.hidden = devices.length > 0;
  if (!devices.length) empty.textContent = 'No se ha encontrado ningún dispositivo todavía.';
  if (sections.some((s, i) => main.children[i + 1] !== s) || main.children.length !== sections.length + 1) {
    main.replaceChildren(empty, ...sections);
  }
}

async function refresh() {
  try {
    const { devices, errors } = await api('/api/devices');
    state.devices = devices;
    const errs = Object.entries(errors || {});
    const banner = $('#banner');
    banner.hidden = errs.length === 0;
    banner.textContent = errs.map(([p, e]) => `${p}: ${e}`).join(' · ');
    render();
  } catch (err) {
    const banner = $('#banner');
    banner.hidden = false;
    banner.textContent = `No hay conexión con el servidor del panel (${err.message}).`;
  }
}

// ---------- Editar nombre / habitación ----------
function openEdit(d) {
  if (!d) return;
  const dlg = $('#edit');
  const form = $('#edit-form');
  form.name.value = d.name;
  form.room.value = d.room === 'Sin habitación' ? '' : d.room;
  dlg.onclose = async () => {
    if (dlg.returnValue !== 'save') return;
    try {
      await api(`/api/devices/${encodeURIComponent(d.id)}/meta`, { method: 'PUT', body: JSON.stringify({ name: form.name.value, room: form.room.value }) });
      refresh();
    } catch (err) {
      toast(err.message);
    }
  };
  dlg.showModal();
}

$('#all-off').addEventListener('click', () => {
  for (const d of state.devices) if (d.type === 'light' && d.state.power) { d.state.power = false; act(d, 'power', false); }
  render();
});

function tick() {
  $('#clock').textContent = new Date().toLocaleString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
}
tick();
setInterval(tick, 15000);

refresh();
setInterval(() => { if (!document.hidden) refresh(); }, POLL_MS);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
