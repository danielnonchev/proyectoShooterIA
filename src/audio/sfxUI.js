// Recetas de interfaz y retroalimentación: hitmarker, baja confirmada, banderas, fin de partida,
// clics de menú y voces de radio sintéticas (murmullos sin palabras). Firma: fn(b, t, out, p).
import { rnd, pick, clamp } from './SoundBuilder.js';

const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);

/** Clic suave al acertar. p.headshot → "tink" metálico más brillante. */
export function hitmarker(b, t, out, p) {
  const v = rnd(0.9, 1.05);
  b.tone(out, t, { type: 'triangle', f0: 2300 * v, f1: 1900 * v, glide: 0.02, a: 0.0005, peak: 0.18, d: 0.04 });
  b.burst(out, 'white', t, { type: 'highpass', freq: 5000, a: 0.0003, peak: 0.1, d: 0.01 });
  if (p.headshot) {
    b.ring(out, t + 0.005, 3900 * v, [1, 1.5, 2.2], { peak: 0.12, d: 0.18 });
  }
}

/** Baja confirmada: golpe seco + nota limpia. */
export function kill(b, t, out, p) {
  b.tone(out, t, { f0: 820, f1: 560, glide: 0.05, a: 0.001, peak: 0.22, d: 0.08 });
  b.burst(out, 'pink', t, { type: 'lowpass', freq: 600, a: 0.001, peak: 0.25, d: 0.06 });
  b.tone(out, t + 0.07, { type: 'sine', f0: 1320, a: 0.003, peak: 0.12, d: 0.25 });
  b.tone(out, t + 0.07, { type: 'sine', f0: 1980, a: 0.003, peak: 0.05, d: 0.2 });
  if (p.headshot) b.ring(out, t + 0.07, 2640, [1, 1.5], { peak: 0.06, d: 0.3 });
}

/** Acorde sintetizado (metales suaves). */
function chord(b, t, out, notes, { dur = 1.2, peak = 0.12, type = 'sawtooth', cutoff = 1800, a = 0.05, stagger = 0 } = {}) {
  const lp = b.filter('lowpass', cutoff, 0.8);
  lp.frequency.setValueAtTime(cutoff * 0.4, t);
  lp.frequency.linearRampToValueAtTime(cutoff, t + a + 0.1);
  lp.frequency.setTargetAtTime(cutoff * 0.3, t + a + 0.2, dur / 3);
  lp.connect(out);
  notes.forEach((n, i) => {
    const tt = t + i * stagger;
    const f = midi(n);
    for (const det of [-6, 6]) {
      const o = b.osc(type, f, tt, dur + 0.1);
      o.detune.value = det + rnd(-2, 2);
      const g = b.swell(tt, a, dur * 0.3, peak / notes.length, dur * 0.7);
      b.chain(o, g, lp);
    }
  });
}

export function flagCaptured(b, t, out) {
  chord(b, t, out, [62, 69, 74], { dur: 1.1, peak: 0.35, stagger: 0.09, cutoff: 2600 });
  chord(b, t + 0.3, out, [50, 62, 66, 69], { dur: 1.6, peak: 0.25, type: 'triangle', cutoff: 3000, a: 0.1 });
  b.burst(out, 'pink', t, { type: 'highpass', freq: 3000, a: 0.3, peak: 0.04, d: 0.8 });
}

export function flagLost(b, t, out) {
  chord(b, t, out, [64, 58], { dur: 0.9, peak: 0.3, stagger: 0.25, cutoff: 1400 });
  chord(b, t + 0.5, out, [40, 46, 52], { dur: 1.8, peak: 0.3, cutoff: 900, a: 0.15 });
  b.tone(out, t + 0.5, { f0: 55, f1: 41, glide: 1, a: 0.05, peak: 0.25, d: 1.5 });
}

/** Neutralización / bandera enemiga perdida por ellos (tono neutro). */
export function flagNeutral(b, t, out) {
  chord(b, t, out, [62, 67], { dur: 0.8, peak: 0.2, stagger: 0.12, type: 'triangle', cutoff: 2200 });
}

export function matchWin(b, t, out) {
  chord(b, t, out, [50, 57, 62, 66], { dur: 2.5, peak: 0.35, stagger: 0.12, cutoff: 2400, a: 0.2 });
  chord(b, t + 1.4, out, [55, 62, 67, 71, 74], { dur: 3.5, peak: 0.35, type: 'triangle', cutoff: 3200, a: 0.4 });
  b.tone(out, t, { f0: 60, f1: 35, glide: 0.4, peak: 0.5, d: 1.2 });
}

export function matchLose(b, t, out) {
  chord(b, t, out, [50, 53, 57], { dur: 2.5, peak: 0.35, cutoff: 1200, a: 0.3 });
  chord(b, t + 1.6, out, [46, 49, 53, 56], { dur: 3.5, peak: 0.3, cutoff: 900, a: 0.5 });
  b.tone(out, t, { f0: 50, f1: 30, glide: 1.5, peak: 0.45, d: 2.5 });
}

export function uiClick(b, t, out) {
  b.tone(out, t, { type: 'triangle', f0: 1500, f1: 1100, glide: 0.02, peak: 0.12, d: 0.04 });
  b.burst(out, 'white', t, { type: 'bandpass', freq: 3500, Q: 2, a: 0.0003, peak: 0.08, d: 0.01 });
}

export function uiHover(b, t, out) {
  b.tone(out, t, { type: 'sine', f0: 2200, a: 0.002, peak: 0.04, d: 0.03 });
}

export function uiBack(b, t, out) {
  b.tone(out, t, { type: 'triangle', f0: 900, f1: 650, glide: 0.04, peak: 0.12, d: 0.06 });
}

export function respawn(b, t, out) {
  b.burst(out, 'pink', t, { type: 'bandpass', freq: 1800, Q: 0.6, a: 0.05, peak: 0.12, d: 0.3 }); // equipo
  b.burst(out, 'white', t + 0.15, { type: 'bandpass', freq: 2800, Q: 2, a: 0.0003, peak: 0.2, d: 0.02 });
  b.burst(out, 'white', t + 0.32, { type: 'bandpass', freq: 2300, Q: 1.2, a: 0.0003, peak: 0.3, d: 0.035 });
}

// ── Voces sintéticas (murmullos, sin palabras) ────────────────────────────────────────

const VOWELS = [
  [730, 1090, 2440], [530, 1840, 2480], [300, 2290, 3010], [570, 840, 2410], [320, 870, 2240], [660, 1720, 2410],
];

/**
 * Murmullo/grito sintético: fuente glotal (sierra) con contorno de entonación aleatorio y
 * tres formantes que saltan de vocal en vocal sílaba a sílaba.
 * p.radio → banda telefónica + saturación + chasquidos de squelch (aliados).
 * p.urgent → más agudo y rápido (granada, contacto...).
 */
export function callout(b, t, out, p) {
  const urgent = !!p.urgent;
  const radio = !!p.radio;
  const syll = 3 + ((Math.random() * (urgent ? 4 : 6)) | 0);
  const sylD = urgent ? rnd(0.08, 0.11) : rnd(0.1, 0.15);
  const dur = syll * sylD * 1.3 + 0.1;
  const f0 = (p.voicePitch || rnd(100, 140)) * (urgent ? 1.35 : 1);
  const t0 = radio ? t + 0.08 : t;

  // Bus de la voz
  let vout = out;
  if (radio) {
    const hp = b.filter('highpass', 450, 0.8);
    const lp = b.filter('lowpass', 2700, 0.9);
    const drive = b.shaper(b.B.driveHard);
    const post = b.gain(0.35);
    b.chain(hp, lp, drive, post, out);
    vout = hp;
    // Squelch de apertura y cierre + siseo de fondo
    b.burst(out, 'white', t, { type: 'bandpass', freq: 2600, Q: 0.7, a: 0.002, peak: 0.12, d: 0.07 });
    b.tone(out, t, { type: 'square', f0: 1800, a: 0.0005, peak: 0.04, d: 0.012 });
    const hiss = b.noise('white', t, dur + 0.25);
    const hf = b.filter('bandpass', 3000, 0.8);
    const hg = b.swell(t, 0.01, dur + 0.1, 0.025, 0.05);
    b.chain(hiss, hf, hg, out);
    const tEnd = t0 + dur + 0.02;
    b.burst(out, 'white', tEnd, { type: 'bandpass', freq: 2200, Q: 0.7, a: 0.002, peak: 0.14, d: 0.1 });
    b.tone(out, tEnd, { type: 'square', f0: 1500, a: 0.0005, peak: 0.035, d: 0.012 });
  }

  const src = b.osc('sawtooth', f0, t0, dur);
  const vib = b.osc('sine', rnd(4, 6), t0, dur);
  const vg = b.gain(f0 * 0.02);
  vib.connect(vg); vg.connect(src.frequency);
  const breath = b.noise('pink', t0, dur);
  const bg = b.gain(0.15);
  breath.connect(bg);

  const amp = b.gain(0);
  src.connect(amp); bg.connect(amp);
  const formants = [b.filter('bandpass', 700, 8), b.filter('bandpass', 1200, 10), b.filter('bandpass', 2500, 12)];
  const fGains = [b.gain(1), b.gain(0.6), b.gain(0.3)];
  for (let i = 0; i < 3; i++) { amp.connect(formants[i]); formants[i].connect(fGains[i]); fGains[i].connect(vout); }

  const level = (urgent ? 0.9 : 0.65) * (p.level || 1);
  let tt = t0;
  const fp = src.frequency;
  fp.setValueAtTime(f0, t0);
  amp.gain.setValueAtTime(0, t0);
  for (let i = 0; i < syll; i++) {
    const v = pick(VOWELS);
    const d = sylD * rnd(0.7, 1.3);
    const scale = rnd(0.95, 1.08);
    for (let k = 0; k < 3; k++) formants[k].frequency.setTargetAtTime(v[k] * scale, tt, 0.02);
    const contour = i === syll - 1 ? (urgent ? 1.15 : 0.85) : rnd(0.9, 1.15);
    fp.linearRampToValueAtTime(f0 * contour, tt + d);
    const pk = level * rnd(0.6, 1);
    amp.gain.linearRampToValueAtTime(pk, tt + d * 0.25);
    amp.gain.linearRampToValueAtTime(pk * 0.7, tt + d * 0.7);
    amp.gain.linearRampToValueAtTime(rnd(0, 0.1) * level, tt + d * 0.95);
    tt += d;
  }
  amp.gain.linearRampToValueAtTime(0, Math.min(t0 + dur, tt + 0.03));
  b.extend(t0 + dur + 0.3);
  return clamp(dur, 0, 4);
}
