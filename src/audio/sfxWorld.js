// Recetas del mundo: explosiones, impactos de bala por superficie, rebotes, silbido de balas,
// derrumbes y fauna (pájaros, insectos). Firma: fn(b, t, out, p).
import { rnd, pick, clamp, smooth } from './SoundBuilder.js';

const SIZE = { small: 0.65, medium: 1, large: 1.6 };

/** Explosión: golpe sub-grave, estallido, crujido, escombros y retumbar largo. */
export function explosion(b, t, out, p) {
  const s = SIZE[p.size] || 1;
  const d = p.distance || 0;
  const far = smooth(60, 600, d);
  const near = 1 - smooth(10, 120, d);
  const pf = (p.pitch || 1) * rnd(0.9, 1.1);

  // 1. Golpe sub-grave (lo que se siente en el pecho).
  b.tone(out, t, { f0: (68 / Math.pow(s, 0.3)) * pf, f1: 22, glide: 0.5 * s, a: 0.002 + far * 0.03, peak: 1.0, d: 1.1 * s });
  b.tone(out, t, { type: 'triangle', f0: 120 * pf, f1: 40, glide: 0.18, a: 0.002, peak: 0.5 * (1 - 0.7 * far), d: 0.35 * s });

  // 2. Estallido: ruido blanco con paso bajo que se cierra.
  b.burst(out, 'white', t, {
    type: 'lowpass', freq: (7000 - 6200 * far) * pf, Q: 0.5, a: 0.001 + far * 0.03, peak: 1.0, d: 0.7 * s * (1 + far),
    sweepTo: 220, sweepTime: 0.6 * s,
  });

  // 3. Crujido (chisporroteo del frente de choque).
  if (far < 0.8) {
    const cr = b.noise('crackle', t + 0.015, 1.3 * s, rnd(0.8, 1.2));
    const hp = b.filter('highpass', 1400, 0.7);
    const g = b.perc(t + 0.015, 0.01, 0.55 * (1 - far) * rnd(0.8, 1.1), 1.1 * s);
    b.chain(cr, hp, g, out);
  }

  // 4. Retumbar largo con trémolo lento (rebote en el terreno y el horizonte).
  const rumbleD = (3 + 2.5 * far) * s;
  const rb = b.noise('brown', t + 0.02, rumbleD + 0.2);
  const lp = b.filter('lowpass', 200 + 160 * (1 - far), 0.7);
  const g = b.gain(0);
  g.gain.setValueAtTime(0, t + 0.02);
  g.gain.linearRampToValueAtTime(0.75 * (0.6 + 0.6 * far), t + 0.15 + far * 0.3);
  g.gain.setTargetAtTime(0, t + 0.3 + far * 0.3, rumbleD / 4.6);
  // Trémolo: una ganancia intermedia de 0,75 ± 0,25 (nunca llega a cero ni se invierte).
  const tremNode = b.gain(0.75);
  const trem = b.osc('sine', rnd(2.5, 5), t, rumbleD + 0.2);
  const tremG = b.gain(0.25);
  trem.connect(tremG); tremG.connect(tremNode.gain);
  b.chain(rb, lp, tremNode, g, out);
  b.extend(t + rumbleD + 0.25);

  // 5. Retumbar lejano tipo trueno (sólo a distancia).
  if (far > 0.05) {
    b.burst(out, 'brown', t + rnd(0.1, 0.4), { type: 'lowpass', freq: 130, a: 0.35, peak: far * 0.9, d: 4 * s });
  }

  // 6. Escombros y tierra cayendo (cerca).
  if (near > 0.05) {
    const n = Math.round((6 + 8 * s) * near);
    for (let i = 0; i < n; i++) {
      const tt = t + rnd(0.25, 1.4 + s);
      b.burst(out, Math.random() < 0.5 ? 'pink' : 'white', tt, { type: 'bandpass', freq: rnd(600, 4000), Q: rnd(0.8, 2), a: 0.001, peak: rnd(0.04, 0.16) * near, d: rnd(0.02, 0.07) });
    }
    const dirt = b.noise('debris', t + 0.3, 1.6 * s);
    const bp = b.filter('bandpass', 1800, 0.6);
    const dg = b.swell(t + 0.3, 0.3, 0.4 * s, 0.25 * near, 1.0 * s);
    b.chain(dirt, bp, dg, out);
  }
}

// ── Impactos de bala ──────────────────────────────────────────────────────────────────

const GROUP = {
  grass: 'soft', dirt: 'soft', mud: 'mud', sand: 'sand', sandbag: 'soft',
  rock: 'hard', asphalt: 'hard', concrete: 'hard', brick: 'hard',
  wood: 'wood', metal: 'metal', flesh: 'flesh',
};

export function impact(b, t, out, p) {
  const g = GROUP[p.surface] || 'soft';
  const pf = (p.pitch || 1) * rnd(0.9, 1.1);
  const v = rnd(0.8, 1.1);
  switch (g) {
    case 'hard':
      b.burst(out, 'white', t, { type: 'bandpass', freq: rnd(2400, 3600) * pf, Q: 1.4, a: 0.0003, peak: 0.9 * v, d: 0.03 });
      b.burst(out, 'pink', t, { type: 'lowpass', freq: 1300 * pf, a: 0.001, peak: 0.45 * v, d: 0.07 });
      // Esquirlas y polvo que caen
      for (let i = 0; i < 3; i++) b.burst(out, 'white', t + rnd(0.04, 0.25), { type: 'bandpass', freq: rnd(3000, 6000), Q: 2, peak: rnd(0.03, 0.08), d: 0.012 });
      if (Math.random() < 0.18) ricochet(b, t + 0.005, out, p);
      break;
    case 'metal':
      b.burst(out, 'white', t, { type: 'bandpass', freq: rnd(2600, 3400) * pf, Q: 2, a: 0.0002, peak: 0.8 * v, d: 0.02 });
      b.ring(out, t, rnd(650, 1300) * pf, [1, 2.32, 4.25, 6.63], { peak: 0.35 * v, d: rnd(0.3, 0.6) });
      if (Math.random() < 0.3) ricochet(b, t + 0.004, out, p);
      break;
    case 'wood':
      b.burst(out, 'white', t, { type: 'bandpass', freq: rnd(500, 900) * pf, Q: 3, a: 0.0005, peak: 0.95 * v, d: 0.06 });
      b.tone(out, t, { f0: rnd(170, 260) * pf, f1: 130, glide: 0.05, peak: 0.35 * v, d: 0.09 });
      b.burst(out, 'white', t + 0.004, { type: 'highpass', freq: 2800, peak: 0.25 * v, d: 0.035 }); // astillas
      break;
    case 'flesh':
      b.burst(out, 'pink', t, { type: 'lowpass', freq: 750 * pf, a: 0.002, peak: 0.9 * v, d: 0.07 });
      b.tone(out, t, { f0: 130 * pf, f1: 60, glide: 0.05, peak: 0.45 * v, d: 0.07 });
      b.burst(out, 'white', t + 0.003, { type: 'bandpass', freq: 1300, Q: 4, peak: 0.25 * v, d: 0.035 });
      break;
    case 'mud':
      b.burst(out, 'pink', t, { type: 'lowpass', freq: 600 * pf, a: 0.002, peak: 0.8 * v, d: 0.08, sweepTo: 1400, sweepTime: 0.05 });
      b.tone(out, t + 0.02, { f0: 500, f1: 900, glide: 0.03, peak: 0.08, d: 0.04 });
      break;
    case 'sand':
      b.burst(out, 'pink', t, { type: 'lowpass', freq: 900 * pf, a: 0.001, peak: 0.6 * v, d: 0.05 });
      b.burst(out, 'grains', t + 0.004, { type: 'highpass', freq: 2500, a: 0.005, peak: 0.35 * v, d: 0.18 });
      break;
    default: // soft: hierba, tierra, sacos
      b.burst(out, 'pink', t, { type: 'lowpass', freq: rnd(900, 1500) * pf, a: 0.001, peak: 0.8 * v, d: 0.06 });
      b.tone(out, t, { f0: 95 * pf, f1: 50, glide: 0.04, peak: 0.4 * v, d: 0.05 });
      b.burst(out, 'grains', t + 0.005, { type: 'bandpass', freq: 1800, Q: 0.7, peak: 0.25 * v, d: 0.1 });
  }
}

/** Rebote ("piuuu") con tono descendente y ligero vibrato. */
export function ricochet(b, t, out, p) {
  const f0 = rnd(2600, 4400) * (p.pitch || 1), f1 = f0 * rnd(0.3, 0.5);
  const dur = rnd(0.22, 0.45);
  const o = b.osc(pick(['sine', 'triangle']), f0, t, dur + 0.05);
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const vib = b.osc('sine', rnd(25, 45), t, dur + 0.05);
  const vg = b.gain(f0 * 0.015);
  vib.connect(vg); vg.connect(o.frequency);
  const g = b.perc(t, 0.006, rnd(0.12, 0.22), dur);
  b.chain(o, g, out);
  const n = b.noise('white', t, dur);
  const nf = b.filter('bandpass', f0, 6);
  nf.frequency.setValueAtTime(f0, t);
  nf.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const ng = b.perc(t, 0.005, 0.12, dur * 0.8);
  b.chain(n, nf, ng, out);
}

/**
 * Silbido de bala cerca (2D): chasquido supersónico + zumbido con barrido de tono (Doppler)
 * y paneo de un lado a otro según la trayectoria. p.pan0 / p.pan1 = paneo inicial / final.
 */
export function flyby(b, t, out, p) {
  const k = clamp(p.closeness ?? 1, 0.15, 1);
  const pan = b.stereo(p.pan0 || 0);
  if (pan.pan) {
    pan.pan.setValueAtTime(clamp(p.pan0 || 0, -1, 1), t);
    pan.pan.linearRampToValueAtTime(clamp(p.pan1 || 0, -1, 1), t + 0.16);
  }
  pan.connect(out);
  // Chasquido supersónico (onda en N).
  b.burst(pan, 'white', t, { type: 'highpass', freq: 3200, a: 0.0002, peak: 0.7 * k, d: 0.008 });
  b.tone(pan, t, { type: 'square', f0: 2500, f1: 600, glide: 0.003, peak: 0.2 * k, d: 0.005 });
  // Zumbido.
  const dur = rnd(0.12, 0.2);
  const f0 = rnd(3800, 5200), f1 = f0 * rnd(0.35, 0.5);
  const n = b.noise('white', t, dur + 0.02);
  const bp = b.filter('bandpass', f0, rnd(3, 6));
  bp.frequency.setValueAtTime(f0, t);
  bp.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const g = b.gain(0);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(0.55 * k, t + dur * 0.35);
  g.gain.linearRampToValueAtTime(0, t + dur);
  b.chain(n, bp, g, pan);
  const o = b.osc('sine', f0 * 0.5, t, dur);
  o.frequency.setValueAtTime(f0 * 0.5, t);
  o.frequency.exponentialRampToValueAtTime(f1 * 0.5, t + dur);
  const og = b.gain(0);
  og.gain.setValueAtTime(0, t);
  og.gain.linearRampToValueAtTime(0.06 * k, t + dur * 0.3);
  og.gain.linearRampToValueAtTime(0, t + dur);
  b.chain(o, og, pan);
  b.extend(t + dur + 0.03);
}

// ── Derrumbes de estructuras ──────────────────────────────────────────────────────────

const COLLAPSE = {
  wood: 'wood', metal: 'metal',
  concrete: 'stone', brick: 'stone', rock: 'stone', asphalt: 'stone', sandbag: 'soft',
  dirt: 'soft', sand: 'soft', mud: 'soft', grass: 'soft',
};

export function collapse(b, t, out, p) {
  const s = clamp(p.scale || 1, 0.4, 2.5);
  const kind = COLLAPSE[p.material] || 'stone';
  // Golpe inicial común
  b.tone(out, t, { f0: 80, f1: 35, glide: 0.25, a: 0.003, peak: 0.7, d: 0.5 * s });
  if (kind === 'wood') {
    const n = Math.round(5 + 4 * s);
    for (let i = 0; i < n; i++) {
      const tt = t + rnd(0, 0.5 * s);
      b.burst(out, 'white', tt, { type: 'bandpass', freq: rnd(900, 3200), Q: 2, a: 0.0005, peak: rnd(0.25, 0.6), d: rnd(0.02, 0.06) });
    }
    // Crujido de la estructura (vibrato lento sobre sierra filtrada)
    const o = b.osc('sawtooth', rnd(90, 140), t + 0.05, 0.9 * s);
    o.frequency.setValueAtTime(rnd(110, 150), t + 0.05);
    o.frequency.linearRampToValueAtTime(rnd(60, 90), t + 0.8 * s);
    const bp = b.filter('bandpass', 450, 6);
    const g = b.swell(t + 0.05, 0.15, 0.3 * s, 0.25, 0.4);
    b.chain(o, bp, g, out);
    const m = Math.round(3 + 3 * s);
    for (let i = 0; i < m; i++) {
      const tt = t + rnd(0.3, 1.3 * s);
      b.burst(out, 'white', tt, { type: 'bandpass', freq: rnd(300, 700), Q: 3, peak: rnd(0.2, 0.5), d: 0.08 });
      b.tone(out, tt, { f0: rnd(150, 230), f1: 110, glide: 0.06, peak: 0.25, d: 0.1 });
    }
  } else if (kind === 'metal') {
    b.ring(out, t, rnd(140, 260), [1, 2.76, 5.4, 8.93], { peak: 0.5, d: 1.6 * s });
    const o = b.osc('sawtooth', rnd(200, 320), t + 0.1, 1.2 * s);
    o.frequency.setValueAtTime(rnd(250, 330), t + 0.1);
    o.frequency.exponentialRampToValueAtTime(rnd(90, 140), t + 1.1 * s);
    const bp = b.filter('bandpass', 1200, 8);
    const g = b.swell(t + 0.1, 0.2, 0.4 * s, 0.15, 0.6);
    b.chain(o, bp, g, out);
    for (let i = 0; i < 4; i++) {
      const tt = t + rnd(0.3, 1.4 * s);
      b.ring(out, tt, rnd(300, 700), [1, 2.32, 4.25], { peak: rnd(0.1, 0.25), d: 0.5 });
    }
  } else {
    // Piedra / hormigón / tierra: avalancha granular grave + trozos.
    const soft = kind === 'soft';
    const gr = b.noise('grains', t, 1.8 * s, soft ? 0.35 : 0.55);
    const lp = b.filter('lowpass', soft ? 900 : 2200, 0.7);
    const g = b.swell(t, 0.05, 0.5 * s, soft ? 0.45 : 0.65, 1.0 * s);
    b.chain(gr, lp, g, out);
    b.burst(out, 'brown', t, { type: 'lowpass', freq: 170, a: 0.03, peak: 0.8, d: 1.8 * s });
    const n = Math.round(4 + 5 * s);
    for (let i = 0; i < n; i++) {
      const tt = t + rnd(0.05, 1.3 * s);
      b.burst(out, 'pink', tt, { type: 'lowpass', freq: rnd(500, 1500), a: 0.001, peak: rnd(0.2, 0.5), d: rnd(0.05, 0.12) });
      b.tone(out, tt, { f0: rnd(70, 140), f1: 45, glide: 0.06, peak: rnd(0.15, 0.35), d: 0.1 });
    }
    // Polvo que sigue cayendo
    const dust = b.noise('debris', t + 0.6 * s, 1.5 * s);
    const hp = b.filter('bandpass', 3000, 0.6);
    const dg = b.swell(t + 0.6 * s, 0.2, 0.4 * s, 0.12, 0.8);
    b.chain(dust, hp, dg, out);
  }
}

// ── Fauna ─────────────────────────────────────────────────────────────────────────────

/** Canto de pájaro: serie de notas con barridos de tono y FM leve. */
export function bird(b, t, out, p) {
  const species = p.species ?? ((Math.random() * 3) | 0);
  const notes = 2 + ((Math.random() * 5) | 0);
  let tt = t;
  const base = [2600, 3400, 4300][species % 3] * rnd(0.9, 1.1);
  for (let i = 0; i < notes; i++) {
    const dur = species === 0 ? rnd(0.05, 0.1) : species === 1 ? rnd(0.12, 0.22) : rnd(0.03, 0.06);
    const f0 = base * rnd(0.85, 1.2), f1 = f0 * (species === 1 ? rnd(0.6, 0.8) : rnd(1.1, 1.5));
    const o = b.osc('sine', f0, tt, dur + 0.02);
    o.frequency.setValueAtTime(f0, tt);
    o.frequency.exponentialRampToValueAtTime(f1, tt + dur);
    const fm = b.osc('sine', rnd(40, 90), tt, dur + 0.02);
    const fmg = b.gain(f0 * rnd(0.01, 0.05));
    fm.connect(fmg); fmg.connect(o.frequency);
    const g = b.gain(0);
    g.gain.setValueAtTime(0, tt);
    g.gain.linearRampToValueAtTime(0.25 * rnd(0.6, 1), tt + dur * 0.25);
    g.gain.linearRampToValueAtTime(0, tt + dur);
    b.chain(o, g, out);
    tt += dur + rnd(0.03, 0.12);
  }
  b.extend(tt + 0.05);
}

/** Insectos (grillo/cigarra): trenes de pulsos agudos. */
export function insect(b, t, out, p) {
  const f = rnd(4200, 5200) * (p.pitch || 1);
  const trains = 2 + ((Math.random() * 4) | 0);
  const total = trains * 0.6 + 0.1;
  const o = b.osc('sine', f, t, total + 0.1);
  const o2 = b.osc('sine', f * 2.01, t, total + 0.1);
  const g = b.gain(0);
  const g2 = b.gain(0.15);
  o2.connect(g2); g2.connect(g);
  o.connect(g); g.connect(out);
  const pulses = 3 + ((Math.random() * 3) | 0);
  const pr = rnd(0.028, 0.04);
  let tt = t;
  g.gain.setValueAtTime(0, t);
  for (let k = 0; k < trains; k++) {
    for (let i = 0; i < pulses; i++) {
      g.gain.setValueAtTime(0, tt);
      g.gain.linearRampToValueAtTime(0.2, tt + pr * 0.3);
      g.gain.linearRampToValueAtTime(0, tt + pr * 0.85);
      tt += pr;
    }
    tt += rnd(0.15, 0.3);
  }
  b.extend(tt + 0.1);
}

// ── Artillería y ambiente inmersivo ───────────────────────────────────────────────────

/**
 * Silbido de un proyectil que cae (3D en el punto de impacto). Dura p.eta segundos y se corta
 * justo al impactar: tono descendente (Doppler), volumen creciente y un rugido de aire debajo.
 */
export function shellWhistle(b, t, out, p) {
  const dur = clamp(p.eta || 1.9, 0.4, 2.4);
  const f0 = rnd(1250, 1650), f1 = rnd(330, 430);
  const o = b.osc('sine', f0, t, dur + 0.02);
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(f1, t + dur);
  const vib = b.osc('sine', rnd(5, 8), t, dur);
  const vg = b.gain(f0 * 0.006);
  vib.connect(vg); vg.connect(o.frequency);
  const og = b.gain(0);
  og.gain.setValueAtTime(0.0001, t);
  og.gain.exponentialRampToValueAtTime(0.32, t + dur * 0.92);
  og.gain.linearRampToValueAtTime(0, t + dur + 0.015);
  b.chain(o, og, out);
  // Aire desgarrado: ruido de banda estrecha que sigue al tono
  const n = b.noise('white', t, dur + 0.02);
  const nf = b.filter('bandpass', f0, 5);
  nf.frequency.setValueAtTime(f0, t);
  nf.frequency.exponentialRampToValueAtTime(f1 * 1.1, t + dur);
  const ng = b.gain(0);
  ng.gain.setValueAtTime(0.0001, t);
  ng.gain.exponentialRampToValueAtTime(0.5, t + dur * 0.95);
  ng.gain.linearRampToValueAtTime(0, t + dur + 0.015);
  b.chain(n, nf, ng, out);
  // Rugido grave que crece en el último medio segundo
  const r = b.noise('brown', t + dur * 0.55, dur * 0.45 + 0.02);
  const rf = b.filter('lowpass', 260, 0.8);
  const rg = b.gain(0);
  rg.gain.setValueAtTime(0.0001, t + dur * 0.55);
  rg.gain.exponentialRampToValueAtTime(0.55, t + dur);
  rg.gain.linearRampToValueAtTime(0, t + dur + 0.02);
  b.chain(r, rf, rg, out);
  b.extend(t + dur + 0.05);
}

/** Aviso por radio: squelch, dos pitidos de alarma y siseo (2D). */
export function radioAlert(b, t, out) {
  const hp = b.filter('highpass', 500, 0.8);
  const lp = b.filter('lowpass', 3000, 0.9);
  const drive = b.shaper(b.B.driveHard);
  const post = b.gain(0.4);
  b.chain(hp, lp, drive, post, out);
  b.burst(out, 'white', t, { type: 'bandpass', freq: 2600, Q: 0.7, a: 0.002, peak: 0.16, d: 0.08 });
  for (let i = 0; i < 3; i++) {
    const tt = t + 0.12 + i * 0.22;
    b.tone(hp, tt, { type: 'square', f0: i === 2 ? 880 : 1175, a: 0.004, peak: 0.35, d: 0.16 });
  }
  const hiss = b.noise('white', t, 1.0);
  const hf = b.filter('bandpass', 3200, 0.7);
  const hg = b.swell(t, 0.01, 0.8, 0.03, 0.1);
  b.chain(hiss, hf, hg, out);
  b.burst(out, 'white', t + 0.86, { type: 'bandpass', freq: 2200, Q: 0.7, a: 0.002, peak: 0.16, d: 0.1 });
}

/** Sirena antiaérea lejana (3D, muy reverberada): sube, se mantiene y cae dos veces. */
export function siren(b, t, out, p) {
  const cycles = 2;
  const cyc = 5.5;
  const dur = cycles * cyc;
  const o1 = b.osc('sawtooth', 300, t, dur + 0.2);
  const o2 = b.osc('sawtooth', 302, t, dur + 0.2);
  for (const o of [o1, o2]) {
    const f = o.frequency;
    f.setValueAtTime(220, t);
    for (let c = 0; c < cycles; c++) {
      const tc = t + c * cyc;
      f.setValueAtTime(220, tc);
      f.linearRampToValueAtTime(640, tc + 2.2);
      f.setValueAtTime(640, tc + 3.2);
      f.exponentialRampToValueAtTime(230, tc + cyc);
    }
  }
  const lp = b.filter('lowpass', 1500, 0.7);
  const bp = b.filter('peaking', 900, 1.2, 6);
  const g = b.swell(t, 1.2, dur - 1.8, 0.22 * (p.level ?? 1), 1.6);
  o1.connect(lp); o2.connect(lp);
  b.chain(lp, bp, g, out);
}

/** Crujido de vigas y polvo que cae (2D) cuando una explosión sacude el edificio donde estás. */
export function creak(b, t, out, p) {
  const k = clamp(p.level ?? 0.6, 0.1, 1);
  // Gemido de la madera: dientes de sierra muy graves con fricción
  const dur = rnd(0.6, 1.3);
  const f = rnd(70, 140);
  const o = b.osc('sawtooth', f, t, dur);
  o.frequency.setValueAtTime(f, t);
  o.frequency.linearRampToValueAtTime(f * rnd(0.75, 1.3), t + dur);
  const fm = b.osc('square', rnd(18, 34), t, dur);
  const fmg = b.gain(f * 0.4);
  fm.connect(fmg); fmg.connect(o.frequency);
  const bp = b.filter('bandpass', rnd(380, 700), 3);
  const g = b.swell(t, dur * 0.3, dur * 0.3, 0.16 * k, dur * 0.4);
  b.chain(o, bp, g, out);
  // Polvo y arenilla cayendo
  const n = Math.round(6 + 10 * k);
  for (let i = 0; i < n; i++) {
    b.burst(out, 'white', t + rnd(0.1, 1.6), { type: 'bandpass', freq: rnd(2500, 6000), Q: 1.5, a: 0.001, peak: rnd(0.02, 0.07) * k, d: rnd(0.01, 0.03) });
  }
  const dust = b.noise('grains', t + 0.15, 1.8);
  const df = b.filter('highpass', 3000, 0.6);
  const dg = b.swell(t + 0.15, 0.4, 0.5, 0.06 * k, 0.9);
  b.chain(dust, df, dg, out);
}
