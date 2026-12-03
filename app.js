(() => {
'use strict';
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const stage = $('#stage');
const fit = () => stage.style.setProperty('--s', Math.min(innerWidth / 1600, innerHeight / 1015));
addEventListener('resize', fit); fit();

/* ---------- состояние ---------- */
const S = { az: 61, loss: false, echoUntil: 0, driftUntil: 0, bump: 0, lvl: [.3, .3], dist: 166.4, nextDrift: 6000 };
const SWEEP_DEG_PER_SEC = 72;            // 12 об/мин
const SWEEP_LEAD = 61;                   // ведущая кромка луча в Radar_sweep.svg лежит на 61° от севера
const TARGETS = [61, 117, 180, 229, 304]; // азимуты контрольных точек радара (ВДЖР-01, 02, 05, 03, 04)
const POT_OFFSET = 33;                   // в potentiometer.svg метка стоит на ~33° от вертикали
const LED_TOP = 20.85, LED_BOT = 255.9, LED_STEPS = 57, SPLIT = 38;

const pairs = {};
['carrier', 'drift', 'echo', 'lost'].forEach(id => pairs[id] = { el: $('#' + id), on: null });
const setPair = (id, on) => { const p = pairs[id]; if (p.on !== on) { p.on = on; p.el.classList.toggle('lit', on); } };
setPair('carrier', true); ['drift', 'echo', 'lost'].forEach(id => setPair(id, false));

/* ---------- переключатели ---------- */
const labels = {
  sw1: ['ВКЛЮЧЕНО', 'ОЖИДАНИЕ', 'amber'], sw2: ['ВКЛЮЧЕНО', 'ОЖИДАНИЕ', 'amber'],
  sw3: ['ГОТОВО', 'ОЖИДАНИЕ', 'amber'], sw4: ['АКТИВЕН', 'ОЖИДАНИЕ', 'green']
};
function paintSwitch(id) {
  const on = $('#' + id).dataset.on === '1', n = id.slice(2), l = labels[id], st = $('#st' + n);
  st.textContent = on ? l[0] : l[1];
  st.className = 'p st' + (on ? ' ' + l[2] : '');
  $(`[data-sw="${id}"]`).setAttribute('aria-pressed', on);
}
$$('[data-sw]').forEach(b => b.addEventListener('click', () => {
  const sw = $('#' + b.dataset.sw); sw.dataset.on = sw.dataset.on === '1' ? '0' : '1'; paintSwitch(b.dataset.sw);
}));
Object.keys(labels).forEach(paintSwitch);
const swOn = id => $('#' + id).dataset.on === '1';

/* ---------- ручки ---------- */
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const KNOBS = [
  { id: 'k0', t: .3889, val: t => 39 + t * 1000, fmt: v => Math.round(v) + ' Гц' },
  { id: 'k1', t: .68, val: t => t * 100, fmt: v => Math.round(v) + ' %' },
  { id: 'k2', t: (166.4 - 120) / 70, val: t => 120 + t * 70, fmt: v => v.toFixed(1) + ' А.Е.' },
  { id: 'k3', t: .36, val: t => .5 + t * 7.5, fmt: v => v.toFixed(1) + ' с' }
].map((k, i) => {
  k.el = $('#' + k.id); k.pot = k.el.querySelector('.pot'); k.son = k.el.querySelector('.son'); k.out = $('#r' + i);
  k.cur = k.t; k.shown = null; k.dirty = true;
  const set = t => { t = clamp(t); if (t !== k.t) { k.t = t; if (i === 0) S.driftUntil = performance.now() + 700; if (i === 2) { S.dist = k.val(t); drawDist(); } } };
  let y0 = 0, t0 = 0, drag = false;
  k.el.addEventListener('pointerdown', e => { drag = true; y0 = e.clientY; t0 = k.t; k.el.setPointerCapture(e.pointerId); e.preventDefault(); });
  k.el.addEventListener('pointermove', e => { if (drag) set(t0 + (y0 - e.clientY) / (220 * parseFloat(stage.style.getPropertyValue('--s') || 1))); });
  ['pointerup', 'pointercancel'].forEach(n => k.el.addEventListener(n, () => drag = false));
  k.el.addEventListener('wheel', e => { e.preventDefault(); set(k.t - Math.sign(e.deltaY) * .03); }, { passive: false });
  k.el.addEventListener('keydown', e => {
    const d = { ArrowUp: .02, ArrowRight: .02, ArrowDown: -.02, ArrowLeft: -.02 }[e.key];
    if (d) { e.preventDefault(); set(k.t + d); }
  });
  return k;
});
function drawKnobs() {
  KNOBS.forEach(k => {
    const d = k.t - k.cur;
    if (Math.abs(d) > .0004) { k.cur += d * .3; k.dirty = true; } else if (k.cur !== k.t) { k.cur = k.t; k.dirty = true; }
    if (k.dirty) {
      k.dirty = false;
      const a = 270 * k.cur;                                     // 0…270°, отсчёт от −135°
      k.pot.style.transform = `rotate(${a - 135 - POT_OFFSET}deg)`;
      const m = `conic-gradient(from -135deg at 50% 50%, #000 0deg, #000 ${a}deg, transparent ${a}deg)`;
      k.son.style.webkitMaskImage = m; k.son.style.maskImage = m;
      k.el.setAttribute('aria-valuenow', Math.round(k.t * 100));
    }
    const txt = k.fmt(k.val(k.t));
    if (txt !== k.shown) { k.shown = txt; k.out.textContent = txt; }
  });
}

/* ---------- табло дистанции ---------- */
const DG = [0, 1, 2, 3].map(i => $('#dg' + i));
function drawDist() {
  const s = S.dist.toFixed(1).replace('.', '');
  DG.forEach((el, i) => { const u = `assets/Seven-segment_digit_${s[i]}.svg`; if (el.getAttribute('src') !== u) el.setAttribute('src', u); });
}
drawDist();
setInterval(() => {
  if (S.loss) return;
  S.dist = Math.min(190, S.dist + .1);
  const k = KNOBS[2]; k.t = (S.dist - 120) / 70; drawDist();
}, 4200);

/* ---------- сценарий «Потеря связи» ---------- */
const radar = $('#radar'), sweep = $('#sweep'), track = $('#track'), screens = $$('.scr');
let nextLoss;
function startLoss() {
  if (S.loss) return;
  S.loss = true;
  clearTimeout(nextLoss); nextLoss = setTimeout(startLoss, 22000);
  radar.classList.add('dim'); sweep.classList.add('hid'); track.classList.add('hid');
  stage.classList.add('flick');
  screens.forEach((s, i) => {
    setTimeout(() => { screens.forEach((o, j) => o.classList.toggle('vis', j === i)); }, 500 + i * 1000);
  });
  setTimeout(endLoss, 7000);
}
function endLoss() {
  screens.forEach(s => s.classList.remove('vis'));
  radar.classList.remove('dim'); sweep.classList.remove('hid'); track.classList.remove('hid');
  stage.classList.remove('flick');
  S.loss = false; last = performance.now();
}
nextLoss = setTimeout(startLoss, 22000);
$('#lostHit').addEventListener('click', startLoss);

/* ---------- стерео-индикатор ---------- */
const mEl = [$('#mL'), $('#mR')];
const clipLevel = (el, lvl, side) => {
  const q = Math.round(clamp(lvl) * LED_STEPS) / LED_STEPS, y = LED_BOT - q * (LED_BOT - LED_TOP);
  el.style.clipPath = side ? `inset(${y}px 0 0 ${SPLIT}px)` : `inset(${y}px ${76 - SPLIT}px 0 0)`;
};
function drawMeter(dt) {
  const rad = S.az * Math.PI / 180, srcs = (swOn('sw1') ? 1 : 0) + (swOn('sw2') ? 1 : 0);
  S.bump *= Math.pow(.02, dt);
  const tg = S.loss ? [.02, .02] : [
    (.3 + .06 * srcs) + .2 * Math.abs(Math.sin(rad * 2)) + S.bump + Math.random() * .05,
    (.3 + .06 * srcs) + .2 * Math.abs(Math.sin(rad * 2 + 1.1)) + S.bump * .85 + Math.random() * .05];
  tg.forEach((t, i) => { S.lvl[i] += (t - S.lvl[i]) * (t > S.lvl[i] ? .4 : .12); clipLevel(mEl[i], S.lvl[i], i); });
}
['mL', 'mR'].forEach((id, i) => clipLevel($('#' + id), .3, i));

/* ---------- шина модуляции и телеметрия ---------- */
const wave = $('#wave path');
function drawWave(t) {
  const lv = (S.lvl[0] + S.lvl[1]) / 2, o = swOn('sw1'), n = swOn('sw2'), tm = t / 1000, pts = [];
  for (let x = 0; x <= 246; x += 3) {
    let v = 0;
    if (o) v += .5 * Math.sin(x * .09 + tm * 6) + .35 * Math.sin(x * .23 + tm * 3.1) + .2 * Math.sin(x * .6 + tm * 9);
    if (n) v += (Math.random() - .5) * .7;
    if (!o && !n) v = .04 * Math.sin(x * .2 + tm);
    if (S.loss) v = (Math.random() - .5) * .06;
    pts.push(`${x ? 'L' : 'M'}${x} ${(54 - v * 34 * (.4 + lv)).toFixed(1)}`);
  }
  wave.setAttribute('d', pts.join(''));
}
let teleT = 0;
function drawTele(t) {
  if (t - teleT < 160) return; teleT = t;
  const pk = Math.max(S.lvl[0], S.lvl[1]), avg = (S.lvl[0] + S.lvl[1]) / 2;
  $('#pk').textContent = (-(1 - pk) * 48).toFixed(1);
  $('#bus').textContent = (-(1 - avg) * 48 - 2).toFixed(1) + ' dB';
  $('#nz').textContent = (S.loss ? -41 + Math.random() * 2 : -62.1 + (Math.random() - .5) * .4).toFixed(1);
  const c = $('#cap'); c.textContent = S.loss ? 'НЕТ' : 'ЕСТЬ'; c.style.color = S.loss ? '#E0735F' : '';
}

/* ---------- главный цикл ---------- */
let last = performance.now();
const crossed = (a, b, tg) => { const d = (tg - a + 360) % 360, st = (b - a + 360) % 360; return d > 0 && d <= st; };
function frame(t) {
  const dt = Math.min(.05, (t - last) / 1000); last = t;
  if (!S.loss) {
    const prev = S.az; S.az = (S.az + SWEEP_DEG_PER_SEC * dt) % 360;
    sweep.style.transform = `rotate(${S.az - SWEEP_LEAD}deg)`;
    $('#azi').textContent = String(Math.floor(S.az)).padStart(3, '0') + '°';
    if (TARGETS.some(a => crossed(prev, S.az, a))) { S.echoUntil = t + 400; S.bump = .4; }
    if (t > S.nextDrift) { S.driftUntil = Math.max(S.driftUntil, t + 350); S.nextDrift = t + 9000 + Math.random() * 6000; }
  } else $('#azi').textContent = '---°';
  setPair('echo', !S.loss && t < S.echoUntil);
  setPair('drift', !S.loss && t < S.driftUntil);
  setPair('carrier', !S.loss);
  setPair('lost', S.loss);
  drawKnobs(); drawMeter(dt); drawWave(t); drawTele(t);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
})();
