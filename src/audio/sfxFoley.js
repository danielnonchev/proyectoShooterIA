// Foley del jugador: pasos por superficie, aterrizajes, equipo, daño recibido y latido.
// Firma: fn(b, t, out, p).
import { rnd, clamp } from './SoundBuilder.js';

/** Superficie del catálogo → familia de pisada. */
const STEP_KIND = {
  grass: 'grass', dirt: 'dirt', mud: 'mud', sand: 'sand', sandbag: 'dirt', flesh: 'dirt',
  rock: 'gravel', gravel: 'gravel',
  asphalt: 'concrete', concrete: 'concrete', brick: 'concrete',
  wood: 'wood', metal: 'metal', water: 'water',
};

export function stepKind(surface) { return STEP_KIND[surface] || 'dirt'; }

/**
 * Pisada. p.surface, p.level (0..1.5), p.sprinting, p.crouched, p.pan
 * Cada pisada son dos contactos (talón y punta) con variación aleatoria.
 */
export function step(b, t, out, p) {
  const kind = stepKind(p.surface);
  const L = clamp(p.level ?? 0.6, 0, 1.6) * rnd(0.85, 1.1);
  const pf = (p.pitch || 1) * rnd(0.92, 1.08);
  let o = out;
  if (p.pan) { o = b.stereo(p.pan); o.connect(out); }
  const toe = t + rnd(0.03, 0.055) * (p.sprinting ? 0.7 : 1);
  switch (kind) {
    case 'grass':
      b.burst(o, 'pink', t, { type: 'bandpass', freq: rnd(3000, 5000), Q: 0.6, a: rnd(0.01, 0.02), peak: 0.35 * L, d: rnd(0.09, 0.15) });
      b.burst(o, 'brown', t, { type: 'lowpass', freq: 260, a: 0.003, peak: 0.45 * L, d: 0.05 });
      b.burst(o, 'pink', toe, { type: 'highpass', freq: 2500, a: 0.01, peak: 0.15 * L, d: 0.08 });
      break;
    case 'dirt':
      b.burst(o, 'grains', t, { type: 'bandpass', freq: rnd(800, 1100) * pf, Q: 0.8, a: 0.004, peak: 0.6 * L, d: 0.08, rate: 0.6 });
      b.burst(o, 'brown', t, { type: 'lowpass', freq: 320, a: 0.002, peak: 0.5 * L, d: 0.05 });
      b.burst(o, 'grains', toe, { type: 'bandpass', freq: 1500 * pf, Q: 0.8, a: 0.004, peak: 0.3 * L, d: 0.06, rate: 0.7 });
      break;
    case 'gravel':
      b.burst(o, 'grains', t, { type: 'bandpass', freq: rnd(2400, 3200) * pf, Q: 0.7, a: 0.005, peak: 0.6 * L, d: 0.13 });
      b.burst(o, 'grains', toe, { type: 'bandpass', freq: rnd(2800, 3800) * pf, Q: 0.8, a: 0.004, peak: 0.45 * L, d: 0.11, rate: 1.2 });
      b.burst(o, 'brown', t, { type: 'lowpass', freq: 300, a: 0.002, peak: 0.4 * L, d: 0.05 });
      break;
    case 'sand':
      b.burst(o, 'grains', t, { type: 'highpass', freq: 1500, Q: 0.6, a: 0.012, peak: 0.4 * L, d: 0.15, rate: 0.8 });
      b.burst(o, 'brown', t, { type: 'lowpass', freq: 240, a: 0.006, peak: 0.35 * L, d: 0.06 });
      break;
    case 'concrete':
      b.burst(o, 'white', t, { type: 'bandpass', freq: rnd(1900, 2600) * pf, Q: 1.2, a: 0.0005, peak: 0.45 * L, d: 0.022 });
      b.burst(o, 'pink', t, { type: 'lowpass', freq: 420, a: 0.001, peak: 0.55 * L, d: 0.045 });
      b.burst(o, 'white', toe, { type: 'bandpass', freq: rnd(2600, 3400) * pf, Q: 1.4, a: 0.0005, peak: 0.25 * L, d: 0.018 });
      if (p.sprinting || Math.random() < 0.3) b.burst(o, 'pink', toe + 0.01, { type: 'highpass', freq: 3000, a: 0.01, peak: 0.08 * L, d: 0.07 });
      break;
    case 'wood':
      b.burst(o, 'white', t, { type: 'bandpass', freq: rnd(300, 420) * pf, Q: 4, a: 0.001, peak: 0.9 * L, d: 0.08 });
      b.tone(o, t, { f0: rnd(140, 190) * pf, f1: 110, glide: 0.06, peak: 0.3 * L, d: 0.11 });
      b.burst(o, 'white', toe, { type: 'bandpass', freq: rnd(600, 900) * pf, Q: 3, a: 0.001, peak: 0.35 * L, d: 0.04 });
      if (Math.random() < 0.06) creak(b, t + 0.05, o, L);
      break;
    case 'metal':
      b.burst(o, 'white', t, { type: 'bandpass', freq: rnd(1500, 2100) * pf, Q: 3, a: 0.0004, peak: 0.45 * L, d: 0.03 });
      b.ring(o, t, rnd(380, 480) * pf, [1, 2.33, 4.12, 6.1], { peak: 0.18 * L, d: rnd(0.18, 0.3) });
      b.burst(o, 'white', toe, { type: 'bandpass', freq: 2600 * pf, Q: 3, a: 0.0004, peak: 0.2 * L, d: 0.02 });
      break;
    case 'water': {
      // Chapoteo: golpe grave, salpicadura brillante y gotas
      b.burst(o, 'pink', t, { type: 'lowpass', freq: 500, Q: 1.5, a: 0.01, peak: 0.55 * L, d: 0.16, sweepTo: 1600, sweepTime: 0.1 });
      b.burst(o, 'white', t + 0.02, { type: 'bandpass', freq: rnd(2200, 3400), Q: 0.7, a: 0.015, peak: 0.3 * L, d: 0.22 });
      for (let i = 0; i < 3; i++) b.tone(o, t + rnd(0.1, 0.32), { f0: rnd(700, 1200), f1: rnd(1300, 2000), glide: 0.02, peak: 0.05 * L, d: 0.03 });
      break;
    }
    case 'mud': {
      b.burst(o, 'pink', t, { type: 'lowpass', freq: 300, Q: 2, a: 0.02, peak: 0.6 * L, d: 0.18, sweepTo: 1200, sweepTime: 0.08 });
      b.tone(o, t + 0.06, { f0: 220 * pf, f1: 90, glide: 0.08, peak: 0.12 * L, d: 0.09 });
      for (let i = 0; i < 2; i++) b.tone(o, t + rnd(0.08, 0.2), { f0: rnd(500, 900), f1: rnd(900, 1400), glide: 0.02, peak: 0.05 * L, d: 0.03 });
      break;
    }
  }
  if (p.sprinting) gear(b, t, o, 0.5 * L);
}

function creak(b, t, out, L) {
  const o = b.osc('sawtooth', rnd(280, 420), t, 0.3);
  const vib = b.osc('sine', rnd(18, 30), t, 0.3);
  const vg = b.gain(rnd(15, 30));
  vib.connect(vg); vg.connect(o.frequency);
  const bp = b.filter('bandpass', rnd(800, 1100), 8);
  const g = b.swell(t, 0.08, 0.1, 0.06 * L, 0.12);
  b.chain(o, bp, g, out);
}

/** Tintineo del equipo (correajes, cargadores, hebillas). */
export function gear(b, t, out, L = 0.5) {
  const n = 2 + ((Math.random() * 3) | 0);
  for (let i = 0; i < n; i++) {
    const tt = t + rnd(0, 0.07);
    b.burst(out, 'white', tt, { type: 'bandpass', freq: rnd(2500, 5500), Q: 3, a: 0.0003, peak: rnd(0.05, 0.12) * L, d: 0.012 });
  }
  b.burst(out, 'pink', t, { type: 'bandpass', freq: 1800, Q: 0.5, a: 0.02, peak: 0.12 * L, d: 0.1 });
}

/** Aterrizaje tras salto o caída. */
export function land(b, t, out, p) {
  const k = clamp(((p.impactSpeed || 4) - 1.5) / 7, 0.15, 1.3);
  b.tone(out, t, { f0: 75, f1: 38, glide: 0.1, a: 0.002, peak: 0.7 * k, d: 0.14 });
  b.burst(out, 'brown', t, { type: 'lowpass', freq: 380, a: 0.002, peak: 0.6 * k, d: 0.1 });
  step(b, t, out, { surface: p.surface, level: 0.7 + 0.6 * k, pitch: 0.92 });
  gear(b, t + 0.01, out, 0.6 + 0.5 * k);
}

/** Daño recibido por el jugador: golpe sordo en el cuerpo. */
export function hurt(b, t, out, p) {
  const k = clamp((p.amount || 20) / 40, 0.35, 1.3);
  b.tone(out, t, { f0: 95, f1: 42, glide: 0.09, a: 0.002, peak: 0.7 * k, d: 0.16 });
  b.burst(out, 'pink', t, { type: 'lowpass', freq: 520, a: 0.001, peak: 0.6 * k, d: 0.1 });
  if (p.type === 'bullet') {
    b.burst(out, 'white', t, { type: 'bandpass', freq: 1100, Q: 2.5, a: 0.0005, peak: 0.35 * k, d: 0.04 });
    b.burst(out, 'white', t, { type: 'highpass', freq: 3500, a: 0.0003, peak: 0.12 * k, d: 0.015 });
  }
  // Exhalación ahogada muy tenue (ruido filtrado con forma de vocal).
  const n = b.noise('pink', t + 0.03, 0.25);
  const f1 = b.filter('bandpass', rnd(550, 700), 5);
  const g = b.swell(t + 0.03, 0.02, 0.05, 0.12 * k, 0.15);
  b.chain(n, f1, g, out);
}

/** Latido (vida baja): "lub-dub". */
export function heartbeat(b, t, out, p) {
  const L = p.level ?? 0.6;
  b.tone(out, t, { f0: 58, f1: 40, glide: 0.08, a: 0.004, peak: 0.8 * L, d: 0.14 });
  b.burst(out, 'brown', t, { type: 'lowpass', freq: 120, a: 0.004, peak: 0.4 * L, d: 0.1 });
  b.tone(out, t + 0.26, { f0: 52, f1: 38, glide: 0.08, a: 0.004, peak: 0.55 * L, d: 0.12 });
}
