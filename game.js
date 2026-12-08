/* Nautilus Rheostat — G0635
 * Ballast / coil resistance balancing under hull pressure.
 */
'use strict';

const canvas = document.getElementById('stage');
const ctx = canvas.getContext('2d');

const el = {
  unit: document.getElementById('unit'),
  depth: document.getElementById('depth'),
  score: document.getElementById('score'),
  best: document.getElementById('best'),
  ballast: document.getElementById('ballast'),
  coil: document.getElementById('coil'),
  ballastVal: document.getElementById('ballast-val'),
  coilVal: document.getElementById('coil-val'),
  ballastBand: document.getElementById('ballast-band'),
  coilBand: document.getElementById('coil-band'),
  pressureFill: document.getElementById('pressure-fill'),
  pressureVal: document.getElementById('pressure-val'),
  sealFill: document.getElementById('seal-fill'),
  sealVal: document.getElementById('seal-val'),
  overlay: document.getElementById('overlay'),
  oTitle: document.getElementById('overlay-title'),
  oBody: document.getElementById('overlay-body'),
  oBtn: document.getElementById('overlay-btn'),
};

const UNITS = [
  { width: 18, holdNeed: 2.0 },
  { width: 15, holdNeed: 2.5 },
  { width: 12, holdNeed: 3.0 },
  { width: 10, holdNeed: 3.4 },
  { width: 8, holdNeed: 3.8 },
];

let W = 960;
let H = 430;

const state = {
  mode: 'ready', // ready | playing | paused | won | lost
  unit: 0,
  sealed: UNITS.map(() => false),
  pressure: 0,
  seal: 0,
  score: 0,
  streak: 0,
  unitTime: 0,
  surgeClock: 13,
  surgeFlash: 0,
  ballast: 50,
  coil: 50,
  target: { ballast: [38, 58], coil: [38, 58] },
  drift: { ballast: 0, coil: 0 },
  driftClock: 1.2,
  inputCooldown: 0,
  time: 0,
  bubbles: [],
  pulses: [],
  flash: 0,
  shake: 0,
  parts: [],
  floats: [],
  freeze: 0,
};

/* ------------------------------------------------ persisted progression */

const STORE_KEY = 'gamehub:g0635:v2';
const prefs = (() => {
  try {
    return Object.assign({ best: 0, muted: false, plays: 0 }, JSON.parse(localStorage.getItem(STORE_KEY)) || {});
  } catch (e) {
    return { best: 0, muted: false, plays: 0 };
  }
})();

function savePrefs() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(prefs)); } catch (e) { /* storage blocked */ }
}

function commitScore(score) {
  prefs.plays += 1;
  const record = score > prefs.best;
  if (record) prefs.best = score;
  savePrefs();
  return record;
}

function ratingHtml(score) {
  const stars = score >= 2000 ? 3 : score >= 1300 ? 2 : 1;
  const label = stars === 3 ? 'Master diver' : stars === 2 ? 'Clean descent' : 'Made the bottom';
  return '<span class="rating">' + '★'.repeat(stars) + '☆'.repeat(3 - stars) + ' · ' + label + '</span><br />';
}

let audio = null;
function tone(freq, dur, type, gain) {
  if (prefs.muted) return;
  try {
    audio = audio || new (window.AudioContext || window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume();
    const t = audio.currentTime;
    const osc = audio.createOscillator();
    const amp = audio.createGain();
    osc.type = type || 'triangle';
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(50, freq * 0.7), t + dur);
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.exponentialRampToValueAtTime(gain || 0.06, t + 0.012);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(amp).connect(audio.destination);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  } catch (e) { /* audio unavailable */ }
}

const sfx = {
  seal: () => { tone(660, 0.16, 'sine', 0.06); setTimeout(() => tone(990, 0.18, 'sine', 0.05), 110); },
  surge: () => tone(120, 0.32, 'sawtooth', 0.055),
  win: () => [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.22, 'sine', 0.06), i * 110)),
  lose: () => [330, 262, 196].forEach((f, i) => setTimeout(() => tone(f, 0.3, 'sawtooth', 0.06), i * 140)),
};

let paused = false;

/* ---------------------------------------------------------------- setup */

function resize() {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  W = rect.width;
  H = rect.height;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  state.bubbles = Array.from({ length: 34 }, () => newBubble(true));
}

function newBubble(anywhere) {
  return {
    x: Math.random() * W,
    y: anywhere ? Math.random() * H : H + 10,
    r: 1 + Math.random() * 3.2,
    vy: 18 + Math.random() * 42,
    sway: Math.random() * Math.PI * 2,
  };
}

function makeTarget(width) {
  const half = width / 2;
  const c = (v) => Math.round(Math.min(100 - half - 1, Math.max(half + 1, v)));
  const pick = () => {
    let center = 20 + Math.random() * 60;
    return { lo: c(center - half), hi: c(center + half) };
  };
  let b = pick();
  let k = pick();
  // make sure the player starts outside at least one window
  state.ballast = 50;
  state.coil = 50;
  let guard = 0;
  while (inBand(state.ballast, b) && inBand(state.coil, k) && guard++ < 20) {
    b = pick();
    k = pick();
  }
  state.target = { ballast: [b.lo, b.hi], coil: [k.lo, k.hi] };
  state.seal = 0;
  // decorative initial offset so the first move always matters
  state.ballast = Math.round(Math.random() < 0.5 ? 22 : 78);
  state.coil = Math.round(Math.random() < 0.5 ? 26 : 74);
  syncSliders();
}

function inBand(v, band) {
  return v >= band[0] && v <= band[1];
}

function bandScore() {
  const b = inBand(state.ballast, state.target.ballast) ? 1 : 0;
  const c = inBand(state.coil, state.target.coil) ? 1 : 0;
  return b + c;
}

/* ---------------------------------------------------------------- state */

function syncSliders() {
  el.ballast.value = String(Math.round(state.ballast));
  el.coil.value = String(Math.round(state.coil));
  el.ballastVal.textContent = Math.round(state.ballast) + '%';
  el.coilVal.textContent = Math.round(state.coil) + '%';

  el.ballastBand.textContent = state.target.ballast[0] + '–' + state.target.ballast[1];
  el.coilBand.textContent = state.target.coil[0] + '–' + state.target.coil[1];

  paintSlider(el.ballast, state.target.ballast);
  paintSlider(el.coil, state.target.coil);

  el.unit.textContent = Math.min(state.unit + 1, UNITS.length) + ' / ' + UNITS.length;
  el.depth.textContent = (40 + state.sealed.filter(Boolean).length * 180) + ' m';
  if (el.score) el.score.textContent = String(state.score);
  if (el.best) el.best.textContent = String(prefs.best);
}

function paintSlider(input, band) {
  const hi = 'rgba(216, 176, 98, 0.55)';
  const lo = 'rgba(95, 214, 196, 0.10)';
  input.style.background =
    'linear-gradient(90deg,' + lo + ' 0%,' + lo + ' ' + band[0] + '%,' +
    hi + ' ' + band[0] + '%,' + hi + ' ' + band[1] + '%,' +
    lo + ' ' + band[1] + '%,' + lo + ' 100%)';
}

function showOverlay(title, body, button) {
  el.oTitle.textContent = title;
  el.oBody.innerHTML = body;
  el.oBtn.textContent = button;
  el.overlay.classList.remove('hidden');
}

function hideOverlay() {
  el.overlay.classList.add('hidden');
}

function resetGame() {
  state.mode = 'playing';
  state.unit = 0;
  state.sealed = UNITS.map(() => false);
  state.pressure = 0;
  state.seal = 0;
  state.score = 0;
  state.streak = 0;
  state.unitTime = 0;
  state.surgeClock = 13;
  state.surgeFlash = 0;
  state.drift = { ballast: 0, coil: 0 };
  state.driftClock = 1.2;
  state.inputCooldown = 0;
  state.flash = 0;
  state.shake = 0;
  state.parts = [];
  state.floats = [];
  state.freeze = 0;
  makeTarget(UNITS[0].width);
  syncSliders();
  hideOverlay();
}

function sealUnit() {
  const sealIndex = state.unit;
  const unit = UNITS[state.unit];
  const speed = Math.max(0, 1 - state.unitTime / (unit.holdNeed * 3.4));
  const gain = Math.round(160 + speed * 150 + (100 - state.pressure) * 2.4);
  state.score += gain;
  state.streak = state.pressure < 62 ? state.streak + 1 : 0;
  if (state.streak >= 2) state.score += 60 * state.streak;

  state.sealed[state.unit] = true;
  state.pressure = Math.max(0, state.pressure - 28);
  state.seal = 0;
  state.unitTime = 0;
  state.flash = 0.6;
  state.pulses.push({ y: 0, life: 1 });
  sfx.seal();
  state.shake = 10;
  burst(W * 0.48, H * 0.5, '#5fd6c4', 16, 220);
  state.floats.push({ x: W * 0.48, y: H * 0.5 - 20, text: '+' + gain, life: 0.9, max: 0.9, color: '#5fd6c4', vy: -70 });
  if (state.streak >= 2) state.floats.push({ x: W * 0.48, y: H * 0.5 - 40, text: '+streak x' + state.streak, life: 0.9, max: 0.9, color: '#d8b062', vy: -70 });
  state.freeze = 0.06;
  state.unit += 1;
  if (window.__metaComplete) window.__metaComplete(sealIndex, state.pressure < 40 ? 3 : state.pressure < 70 ? 2 : 1);

  if (state.unit >= UNITS.length) {
    if (window.__metaEndless) {
      const prev = UNITS[UNITS.length - 1];
      UNITS.push({ width: Math.max(9, prev.width - 1), holdNeed: Math.min(4.4, prev.holdNeed + 0.2) });
      makeTarget(UNITS[state.unit].width);
      syncSliders();
      return;
    }
    const pressureBonus = Math.round((100 - state.pressure) * 3);
    state.score += pressureBonus;
    const record = commitScore(state.score);
    state.mode = 'won';
    syncSliders();
    sfx.win();
    state.shake = 14;
    burst(W * 0.48, H * 0.5, '#5fd6c4', 24, 260);
    state.floats.push({ x: W * 0.48, y: H * 0.5 - 20, text: '+bonus ' + pressureBonus, life: 1.0, max: 1.0, color: '#5fd6c4', vy: -70 });
    state.freeze = 0.1;
    showOverlay(
      'Rig network sealed',
      ratingHtml(state.score) +
        'All <b>' + UNITS.length + '</b> trench units are pressurised and locked to the nautilus line.<br />' +
        'Pressure bonus <b>+' + pressureBonus + '</b> · score <b>' + state.score +
        '</b> · hull pressure left <b>' + Math.round(state.pressure) + '%</b>.<br />' +
        (record ? 'New personal best!' : 'Personal best <b>' + prefs.best + '</b>.'),
      'Dive again'
    );
    return;
  }

  makeTarget(UNITS[state.unit].width);
  syncSliders();
}

/* --------------------------------------------------------------- update */

function update(dt) {
  if (state.freeze > 0) { state.freeze = Math.max(0, state.freeze - dt); return; }
  state.time += dt;
  state.bubbles.forEach((b) => {
    b.y -= b.vy * dt;
    b.sway += dt * 2;
    b.x += Math.sin(b.sway) * 12 * dt;
    if (b.y < -10) Object.assign(b, newBubble(false));
  });
  state.pulses.forEach((p) => { p.life -= dt * 1.6; p.y += dt * 120; });
  state.pulses = state.pulses.filter((p) => p.life > 0);
  state.flash = Math.max(0, state.flash - dt * 1.5);
  state.shake = Math.max(0, state.shake - dt * 30);
  for (const p of state.parts) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 380 * dt; p.life -= dt; }
  state.parts = state.parts.filter((p) => p.life > 0);
  for (const f of state.floats) { f.y += f.vy * dt; f.vy += 40 * dt; f.life -= dt; }
  state.floats = state.floats.filter((f) => f.life > 0);

  if (state.mode !== 'playing') return;

  state.inputCooldown = Math.max(0, state.inputCooldown - dt);
  state.unitTime += dt;
  state.surgeFlash = Math.max(0, state.surgeFlash - dt);

  // Currents drift the dials
  state.driftClock -= dt;
  if (state.driftClock <= 0) {
    state.driftClock = 1.1 + Math.random() * 1.3;
    const scale = 1 + state.unit * 0.5;
    state.drift.ballast = (Math.random() - 0.5) * 9 * scale;
    state.drift.coil = (Math.random() - 0.5) * 9 * scale;
  }

  // Current surge: a hard kick to both dials, warning shown on the canvas
  state.surgeClock -= dt;
  if (state.surgeClock <= 0) {
    state.surgeClock = 11 + Math.random() * 5 - Math.min(3, state.unit);
    const kick = (Math.random() < 0.5 ? -1 : 1) * (6 + Math.random() * 7);
    state.ballast = clamp(state.ballast + kick, 0, 100);
    state.coil = clamp(state.coil - kick, 0, 100);
    state.shake = 10;
    state.flash = 0.35;
    state.surgeFlash = 1.6;
    sfx.surge();
    burst(W * 0.5, H * 0.5, '#ff8a5a', 12, 200);
    state.shake = Math.max(state.shake, 10);
  }

  if (state.inputCooldown <= 0) {
    state.ballast = clamp(state.ballast + state.drift.ballast * dt, 0, 100);
    state.coil = clamp(state.coil + state.drift.coil * dt, 0, 100);
    syncSliders();
  }

  const out = 2 - bandScore();
  const unit = UNITS[state.unit];
  const holdNeed = unit.holdNeed;

  // Pressure climbs faster the further the rig is from its seal window
  state.pressure += dt * (1.5 + out * 2.1 + state.unit * 0.35);

  if (out === 0) {
    state.seal += dt;
    if (state.seal >= holdNeed) sealUnit();
  } else {
    state.seal = Math.max(0, state.seal - dt * 1.4);
  }

  state.sealFill = Math.min(1, state.seal / holdNeed);

  if (state.pressure >= 100) {
    state.pressure = 100;
    state.mode = 'lost';
    state.flash = 1;
    state.shake = 20;
    const record = commitScore(state.score);
    sfx.lose();
    state.shake = 20;
    burst(W * 0.5, H * 0.5, '#ff6b5b', 26, 280);
    state.freeze = 0.15;
    showOverlay(
      'Hull breach',
      'The pressure shell failed at unit <b>' + (state.unit + 1) + '</b>.<br />Sealed <b>' +
        state.sealed.filter(Boolean).length + ' of ' + UNITS.length + '</b> units · score <b>' +
        state.score + '</b>.<br />' +
        (record ? 'New personal best!' : 'Personal best <b>' + prefs.best + '</b>.'),
      'Retry dive'
    );
  }

  el.pressureFill.style.width = state.pressure + '%';
  el.pressureVal.textContent = Math.round(state.pressure) + '%';
  el.pressureVal.style.color = state.pressure > 78 ? '#ff7a6b' : '#eaf4f5';
  el.sealFill.style.width = (state.sealFill * 100) + '%';
  el.sealVal.textContent = Math.round(state.sealFill * 100) + '%';
}

function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }

function burst(x, y, color, n, speed) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const v = speed * (0.4 + Math.random() * 0.6);
    state.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 60, size: 1.5 + Math.random() * 2.5, color, life: 0.5 + Math.random() * 0.3, max: 0.8 });
  }
}

/* ----------------------------------------------------------------- draw */

function draw() {
  ctx.save();
  if (!prefs.reducedMotion && state.shake > 0.3) {
    ctx.translate((Math.random() - 0.5) * state.shake, (Math.random() - 0.5) * state.shake);
  }

  // Water column
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#0b2b3a');
  g.addColorStop(0.5, '#08202c');
  g.addColorStop(1, '#04121a');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // Light shafts
  for (let i = 0; i < 5; i++) {
    const x = (W / 5) * i + 40;
    const lg = ctx.createLinearGradient(x, 0, x + 70, H);
    lg.addColorStop(0, 'rgba(120, 220, 210, 0.09)');
    lg.addColorStop(1, 'rgba(120, 220, 210, 0)');
    ctx.fillStyle = lg;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 70, 0);
    ctx.lineTo(x + 150, H);
    ctx.lineTo(x + 40, H);
    ctx.closePath();
    ctx.fill();
  }

  // Trench walls
  ctx.fillStyle = 'rgba(9, 24, 32, 0.95)';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  for (let y = 0; y <= H; y += 26) {
    ctx.lineTo(60 + Math.sin(y * 0.018) * 26 + Math.cos(y * 0.007) * 12, y);
  }
  ctx.lineTo(0, H);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(W, 0);
  for (let y = 0; y <= H; y += 26) {
    ctx.lineTo(W - (60 + Math.cos(y * 0.016) * 24 + Math.sin(y * 0.009) * 14), y);
  }
  ctx.lineTo(W, H);
  ctx.closePath();
  ctx.fill();

  // Bubbles
  ctx.strokeStyle = 'rgba(140, 235, 225, 0.35)';
  ctx.lineWidth = 1;
  for (const b of state.bubbles) {
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Rig rail
  const railX = W * 0.48;
  const topY = 44;
  const bottomY = H - 54;
  const stepY = (bottomY - topY - 40) / Math.max(1, UNITS.length - 1);
  ctx.strokeStyle = 'rgba(95, 214, 196, 0.22)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(railX, topY);
  ctx.lineTo(railX, bottomY);
  ctx.stroke();

  // Three units along the rail
  for (let i = 0; i < UNITS.length; i++) {
    const y = topY + 18 + i * stepY;
    const active = i === state.unit && state.mode === 'playing';
    const sealed = state.sealed[i];
    const pulse = 0.5 + 0.5 * Math.sin(state.time * 3 + i);

    ctx.save();
    ctx.translate(railX, y);

    if (active) {
      ctx.shadowColor = 'rgba(95, 214, 196, 0.6)';
      ctx.shadowBlur = 22;
    }
    ctx.fillStyle = sealed
      ? 'rgba(95, 214, 196, 0.30)'
      : active
        ? 'rgba(216, 176, 98, ' + (0.16 + pulse * 0.14) + ')'
        : 'rgba(120, 150, 160, 0.10)';
    ctx.strokeStyle = sealed ? '#5fd6c4' : active ? '#d8b062' : 'rgba(160, 190, 200, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(-92, -15, 184, 30, 8);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = sealed ? '#a9f0e4' : 'rgba(220, 236, 240, 0.75)';
    ctx.font = '600 12px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('UNIT ' + (i + 1) + (sealed ? ' · SEALED' : ''), railX, y + 4);
  }

  // Submersible
  const sealedCount = state.sealed.filter(Boolean).length;
  const subY = topY + 18 + Math.min(UNITS.length - 1, sealedCount) * stepY;
  ctx.save();
  ctx.translate(railX, subY);
  ctx.fillStyle = 'rgba(216, 176, 98, 0.16)';
  ctx.strokeStyle = '#d8b062';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.ellipse(0, 0, 44, 22, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(-16, 0, 8, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(14, 0, 12, 0, Math.PI * 2);
  ctx.stroke();
  // propeller
  const spin = state.time * 12;
  ctx.beginPath();
  ctx.moveTo(-44, -8);
  ctx.lineTo(-54, -8 + Math.sin(spin) * 6);
  ctx.moveTo(-44, 8);
  ctx.lineTo(-54, 8 + Math.sin(spin) * 6);
  ctx.stroke();
  ctx.restore();

  // Pressure gauge, bottom-left
  const gx = 84;
  const gy = H - 46;
  const gr = 40;
  ctx.strokeStyle = 'rgba(160, 200, 205, 0.25)';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.arc(gx, gy, gr, Math.PI, Math.PI * 2);
  ctx.stroke();

  const pg = ctx.createLinearGradient(gx - gr, 0, gx + gr, 0);
  pg.addColorStop(0, '#5fd6c4');
  pg.addColorStop(0.62, '#d8b062');
  pg.addColorStop(1, '#ff6b5b');
  ctx.strokeStyle = pg;
  ctx.beginPath();
  ctx.arc(gx, gy, gr, Math.PI, Math.PI + Math.PI * (state.pressure / 100));
  ctx.stroke();

  const needle = Math.PI + Math.PI * (state.pressure / 100);
  ctx.strokeStyle = '#eaf4f5';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(gx, gy);
  ctx.lineTo(gx + Math.cos(needle) * (gr - 6), gy + Math.sin(needle) * (gr - 6));
  ctx.stroke();

  ctx.fillStyle = 'rgba(234, 244, 245, 0.75)';
  ctx.font = '600 11px "Segoe UI", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('PSI ' + Math.round(state.pressure), gx, gy + 16);

  // Seal pulse rings
  for (const p of state.pulses) {
    ctx.strokeStyle = 'rgba(95, 214, 196, ' + Math.max(0, p.life * 0.5) + ')';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(railX, H * 0.5 + p.y, 40 + (1 - p.life) * 120, 0, Math.PI * 2);
    ctx.stroke();
  }

  for (const p of state.parts) {
    ctx.globalAlpha = Math.max(0, p.life / p.max);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  for (const f of state.floats) {
    const a = Math.max(0, f.life / f.max);
    ctx.globalAlpha = a;
    ctx.fillStyle = f.color;
    ctx.font = '700 18px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(f.text, f.x, f.y);
  }
  ctx.globalAlpha = 1;

  ctx.restore();

  if (state.surgeFlash > 0) {
    ctx.fillStyle = 'rgba(255, 138, 90, ' + Math.min(1, state.surgeFlash) * 0.9 + ')';
    ctx.font = '700 16px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('CURRENT SURGE', W / 2, 28);
  }

  if (state.flash > 0) {
    ctx.fillStyle = 'rgba(95, 214, 196, ' + state.flash * 0.25 + ')';
    ctx.fillRect(0, 0, W, H);
  }
}

/* ----------------------------------------------------------------- loop */

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!paused) update(dt);
  draw();
  if (paused) drawPausedFrame();
  requestAnimationFrame(frame);
}

/* ---------------------------------------------------------------- input */

function bindSlider(input, key) {
  input.addEventListener('input', () => {
    state[key] = Number(input.value);
    state.inputCooldown = 1.0;
    syncSliders();
  });
}

bindSlider(el.ballast, 'ballast');
bindSlider(el.coil, 'coil');

window.addEventListener('keydown', (e) => {
  if (state.mode !== 'playing') {
    if (e.code === 'Space' || e.code === 'Enter') {
      e.preventDefault();
      el.oBtn.click();
    }
    return;
  }
  const step = e.shiftKey ? 5 : 1;
  let handled = true;
  switch (e.code) {
    case 'ArrowLeft':
    case 'KeyA':
      state.ballast = clamp(state.ballast - step, 0, 100);
      break;
    case 'ArrowRight':
    case 'KeyD':
      state.ballast = clamp(state.ballast + step, 0, 100);
      break;
    case 'ArrowUp':
    case 'KeyW':
      state.coil = clamp(state.coil + step, 0, 100);
      break;
    case 'ArrowDown':
    case 'KeyS':
      state.coil = clamp(state.coil - step, 0, 100);
      break;
    default:
      handled = false;
  }
  if (handled) {
    e.preventDefault();
    state.inputCooldown = 1.0;
    syncSliders();
  }
});

el.oBtn.addEventListener('click', resetGame);
window.addEventListener('resize', resize);
resize();
syncSliders();
requestAnimationFrame(frame);
/* ------------------------------------------------------- system controls */

const btnPause = document.getElementById('btn-pause');
const btnMute = document.getElementById('btn-mute');

function paintControls() {
  if (btnPause) {
    btnPause.textContent = paused ? 'Resume' : 'Pause';
    btnPause.classList.toggle('is-on', paused);
    btnPause.setAttribute('aria-pressed', String(paused));
  }
  if (btnMute) {
    btnMute.textContent = prefs.muted ? 'Sound off' : 'Sound on';
    btnMute.classList.toggle('is-on', !prefs.muted);
    btnMute.setAttribute('aria-pressed', String(!prefs.muted));
  }
}

function togglePause() {
  if (!paused && state.mode !== 'playing') return;
  paused = !paused;
  paintControls();
}

function toggleMute() {
  prefs.muted = !prefs.muted;
  savePrefs();
  paintControls();
}

function drawPausedFrame() {
  ctx.fillStyle = 'rgba(4, 10, 16, 0.62)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#eaf4f5';
  ctx.font = '700 30px "Segoe UI", system-ui, sans-serif';
  ctx.fillText('PAUSED', W / 2, H / 2 - 8);
  ctx.font = '500 14px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(234, 244, 245, 0.72)';
  ctx.fillText('P or Esc resumes · R restarts · M mutes', W / 2, H / 2 + 22);
}

btnPause.addEventListener('click', togglePause);
btnMute.addEventListener('click', toggleMute);

window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyP' || e.code === 'Escape') {
    e.preventDefault();
    togglePause();
  } else if (e.code === 'KeyM') {
    toggleMute();
  } else if (e.code === 'KeyR') {
    e.preventDefault();
    paused = false;
    resetGame();
    paintControls();
  }
});

paintControls();

/* ---------------------------------------------------- Tier 1: pause on blur */
document.addEventListener('visibilitychange', () => { if (document.hidden && typeof paused !== 'undefined' && !paused && typeof togglePause === 'function') togglePause(); });
window.addEventListener('blur', () => { if (typeof paused !== 'undefined' && !paused && typeof togglePause === 'function') togglePause(); });

/* ---------------------------------------------------- Tier 1: touch controls wiring */
(function wireTouchControls() {
  const buttons = document.querySelectorAll('.touch-controls button[data-code]');
  if (!buttons.length) return;
  buttons.forEach((btn) => {
    const code = btn.getAttribute('data-code');
    const key = code === 'Space' ? ' ' : code.replace('Digit', '');
    const fire = (type) => {
      const ev = new KeyboardEvent(type, { code, key, bubbles: true });
      window.dispatchEvent(ev);
      if (type === 'keydown' && ['Space'].includes(code)) {
        // also click primary overlay button if present
        const ob = document.getElementById('overlay-btn');
        if (ob && !ob.disabled) ob.click();
      }
    };
    btn.addEventListener('touchstart', (e) => { e.preventDefault(); fire('keydown'); btn.classList.add('is-on'); }, { passive: false });
    btn.addEventListener('touchend', (e) => { e.preventDefault(); fire('keyup'); btn.classList.remove('is-on'); }, { passive: false });
    btn.addEventListener('touchcancel', () => { fire('keyup'); btn.classList.remove('is-on'); });
    // mouse fallback for testing
    btn.addEventListener('mousedown', (e) => { e.preventDefault(); fire('keydown'); });
    btn.addEventListener('mouseup', () => fire('keyup'));
    btn.addEventListener('mouseleave', () => fire('keyup'));
  });
})();

/* ---------------------------------------------------- Tier 2: settings & accessibility */
(function initSettings() {
  const panel = document.getElementById('settings');
  const openBtn = document.getElementById('btn-settings');
  if (!panel || !openBtn) return;
  const motion = document.getElementById('opt-motion');
  const resetBtn = document.getElementById('opt-reset');
  const closeBtn = document.getElementById('opt-close');
  const mq = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

  if (typeof prefs !== 'undefined' && prefs.reducedMotion === undefined) {
    prefs.reducedMotion = !!(mq && mq.matches);
    try { savePrefs(); } catch (e) { /* storage blocked */ }
  }
  if (motion) motion.checked = !!(typeof prefs !== 'undefined' && prefs.reducedMotion);

  let wasPlaying = false;
  openBtn.addEventListener('click', () => {
    wasPlaying = (typeof paused !== 'undefined' && !paused && typeof togglePause === 'function');
    if (wasPlaying) togglePause();
    panel.classList.remove('hidden');
  });
  if (closeBtn) closeBtn.addEventListener('click', () => {
    panel.classList.add('hidden');
    if (wasPlaying && typeof paused !== 'undefined' && paused && typeof togglePause === 'function') togglePause();
    wasPlaying = false;
  });
  if (motion) motion.addEventListener('change', () => {
    prefs.reducedMotion = motion.checked;
    try { savePrefs(); } catch (e) { /* storage blocked */ }
  });
  if (resetBtn) resetBtn.addEventListener('click', () => {
    prefs.best = 0;
    try { savePrefs(); } catch (e) { /* storage blocked */ }
    const b = document.getElementById('best');
    if (b) b.textContent = '0';
    if (typeof syncHud === 'function') { try { syncHud(); } catch (e) { /* noop */ } }
    resetBtn.textContent = 'Best reset';
    setTimeout(() => { resetBtn.textContent = 'Reset best score'; }, 1200);
  });
})();

/* ------------------------------------------------------- Tier 3: levels & endless */
window.__LEVELS = ['Unit 1', 'Unit 2', 'Unit 3', 'Unit 4', 'Unit 5'];
window.__startLevel = function (i) {
  window.__metaEndless = false;
  resetGame();
  state.unit = i;
  state.sealed = UNITS.map(function (_, k) { return k < i; });
  makeTarget(UNITS[i].width);
  syncSliders();
};
window.__startEndless = function () { window.__metaEndless = true; resetGame(); };
