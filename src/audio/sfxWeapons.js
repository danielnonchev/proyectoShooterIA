// Recetas de sonido de armas: disparos por tipo, lanzacohetes, casquillos, recarga,
// cambio de arma, gatillo en vacío y granadas. Firma: fn(b, t, out, p).
//   b: SoundBuilder · t: instante de inicio · out: nodo destino · p: parámetros
//   p.pitch (multiplicador), p.distance (m), p.isPlayer, p.wclass, p.suppressed...
import { rnd, pick, clamp, smooth } from './SoundBuilder.js';

const _classCache = new Map();

/** Clasifica un arma (string u objeto) en una familia de sonido. */
export function weaponClass(w) {
  let s = '';
  if (typeof w === 'string') s = w;
  else if (w) s = String(w.sound || w.soundClass || w.class || w.type || w.id || w.name || '');
  let c = _classCache.get(s);
  if (c) return c;
  const l = s.toLowerCase();
  if (/cohete|rocket|rpg|lanzacoh|launcher|bazooka|misil|missile|\bat4?\b/.test(l)) c = 'rocket';
  else if (/granada|grenade/.test(l)) c = 'grenade';
  else if (/pistol|revolver|handgun|sidearm/.test(l)) c = 'pistol';
  else if (/precisi|sniper|franco|dmr|marksman|cerrojo|bolt|tirador/.test(l)) c = 'sniper';
  else if (/escopeta|shotgun/.test(l)) c = 'shotgun';
  else if (/ametralladora|\blmg\b|\bmg\b|machine ?gun/.test(l)) c = 'lmg';
  else if (/subfusil|\bsmg\b|metralleta/.test(l)) c = 'smg';
  else c = 'rifle';
  if (_classCache.size > 200) _classCache.clear();
  _classCache.set(s, c);
  return c;
}

// Perfiles por familia. f = frecuencias de cuerpo [inicio, fin], dur en segundos.
const PROFILES = {
  pistol: { crack: 0.75, crackHP: 2600, crackD: 0.010, body: 0.75, bodyF: [210, 80], bodyD: 0.08, bark: 0.75, barkF: 1700, barkD: 0.06, tail: 0.22, tailD: 0.6, sub: 0.35 },
  smg: { crack: 0.7, crackHP: 2400, crackD: 0.011, body: 0.8, bodyF: [180, 70], bodyD: 0.08, bark: 0.8, barkF: 1400, barkD: 0.065, tail: 0.25, tailD: 0.7, sub: 0.4 },
  rifle: { crack: 1.0, crackHP: 2000, crackD: 0.015, body: 1.0, bodyF: [150, 52], bodyD: 0.12, bark: 0.85, barkF: 1150, barkD: 0.09, tail: 0.38, tailD: 1.1, sub: 0.6 },
  lmg: { crack: 1.0, crackHP: 1800, crackD: 0.016, body: 1.15, bodyF: [135, 46], bodyD: 0.14, bark: 0.9, barkF: 1000, barkD: 0.1, tail: 0.42, tailD: 1.2, sub: 0.7 },
  sniper: { crack: 1.35, crackHP: 1500, crackD: 0.022, body: 1.35, bodyF: [120, 36], bodyD: 0.22, bark: 1.0, barkF: 820, barkD: 0.15, tail: 0.7, tailD: 2.0, sub: 1.0 },
  shotgun: { crack: 0.85, crackHP: 1600, crackD: 0.014, body: 1.3, bodyF: [125, 44], bodyD: 0.18, bark: 1.05, barkF: 900, barkD: 0.13, tail: 0.5, tailD: 1.3, sub: 0.85 },
};

/** Disparo genérico de arma de fuego (transitorio + cuerpo + chasquido + cola). */
export function gunshot(b, t, out, p) {
  const cls = p.wclass || 'rifle';
  if (cls === 'rocket') return rocketLaunch(b, t, out, p);
  if (cls === 'grenade') return grenadeLauncher(b, t, out, p);
  const P = PROFILES[cls] || PROFILES.rifle;
  const pf = (p.pitch || 1) * rnd(0.94, 1.06);
  const d = p.distance || 0;
  const far = smooth(50, 450, d);       // 0 cerca, 1 muy lejos
  const player = !!p.isPlayer;
  const v = rnd(0.88, 1.08);

  if (p.suppressed) return suppressedShot(b, t, out, p, P, pf, v);

  // 1. Transitorio seco (onda de presión): ráfaga de ruido muy corta y aguda.
  const crack = P.crack * (1 - 0.9 * far) * v;
  if (crack > 0.02) {
    b.burst(out, 'white', t, { type: 'highpass', freq: P.crackHP * rnd(0.85, 1.15), Q: 0.7, a: 0.0003, peak: crack, d: P.crackD * rnd(0.8, 1.2) });
    // Clic de alta energía
    b.tone(out, t, { type: 'square', f0: 3200 * pf, f1: 900 * pf, glide: 0.004, peak: crack * 0.25, d: 0.006 });
  }

  // 2. Cuerpo grave: seno con caída de tono + ruido marrón paso bajo. Lejos: más grave y largo ("bum").
  const bodyD = P.bodyD * (1 + 1.6 * far) * rnd(0.9, 1.15);
  const f0 = P.bodyF[0] * pf * (1 - 0.35 * far), f1 = P.bodyF[1] * pf * (1 - 0.25 * far);
  b.tone(out, t, { f0, f1, glide: bodyD * 0.7, a: 0.001 + far * 0.01, peak: P.body * v * (player ? 1 : 0.9), d: bodyD * 1.4 });
  b.burst(out, 'brown', t, { type: 'lowpass', freq: (500 - 250 * far) * pf, Q: 0.8, a: 0.001 + far * 0.015, peak: P.body * 0.9 * v, d: bodyD * 1.6 });

  // 3. Chasquido de rango medio (el "bark" que distingue cada arma).
  const bark = P.bark * (1 - 0.6 * far) * v;
  const barkF = P.barkF * pf * rnd(0.9, 1.1) * (1 - 0.45 * far);
  if (player) {
    // Jugador: dos capas ligeramente desplazadas a izquierda y derecha → imagen ancha y rica.
    const l = b.stereo(-0.45), r = b.stereo(0.45);
    l.connect(out); r.connect(out);
    b.burst(l, 'pink', t, { type: 'bandpass', freq: barkF * 0.9, Q: 1.1, a: 0.0006, peak: bark * 0.8, d: P.barkD * 1.1 });
    b.burst(r, 'pink', t + rnd(0.002, 0.006), { type: 'bandpass', freq: barkF * 1.12, Q: 1.1, a: 0.0006, peak: bark * 0.8, d: P.barkD * 1.05 });
    b.burst(out, 'white', t, { type: 'bandpass', freq: barkF * 2.6, Q: 0.9, a: 0.0004, peak: bark * 0.45, d: P.barkD * 0.5 });
  } else {
    b.burst(out, 'pink', t, { type: 'bandpass', freq: barkF, Q: 1.2, a: 0.0008 + far * 0.004, peak: bark, d: P.barkD * (1 + far) });
  }

  // 4. Cola: ruido rosa con filtro que se cierra (rebote del entorno). La convolución suma más cola.
  const tailD = P.tailD * (1 + 0.8 * far) * rnd(0.85, 1.15);
  const tail = b.burst(out, 'pink', t + 0.006, { type: 'lowpass', freq: (2600 - 1700 * far) * pf, Q: 0.6, a: 0.012 + 0.04 * far, peak: P.tail * v * (1 + 0.5 * far), d: tailD, sweepTo: 260 * pf, sweepTime: tailD * 0.8 });
  void tail;

  // 5. Jugador: sub-grave (golpe en el pecho) y mecánica del arma.
  if (player) {
    b.tone(out, t, { f0: 70 * pf, f1: 38, glide: 0.12, a: 0.002, peak: P.sub * v, d: 0.2 });
    mechanism(b, t + rnd(0.012, 0.03), out, cls, pf);
    if (cls === 'sniper') boltCycle(b, t + rnd(0.45, 0.55), out, pf, 0.5);
    if (cls === 'shotgun') pumpCycle(b, t + rnd(0.35, 0.42), out, pf, 0.6);
  }
}

function suppressedShot(b, t, out, p, P, pf, v) {
  const player = !!p.isPlayer;
  b.burst(out, 'pink', t, { type: 'bandpass', freq: 1100 * pf, Q: 0.9, a: 0.001, peak: 0.55 * v, d: 0.06 });
  b.burst(out, 'white', t, { type: 'highpass', freq: 4000, Q: 0.7, a: 0.0005, peak: 0.12 * v, d: 0.02 });
  b.tone(out, t, { f0: P.bodyF[0] * 0.8 * pf, f1: P.bodyF[1] * pf, glide: 0.05, peak: 0.45 * v, d: 0.08 });
  b.burst(out, 'pink', t + 0.01, { type: 'lowpass', freq: 900, a: 0.01, peak: 0.08, d: 0.35 });
  if (player) mechanism(b, t + 0.01, out, p.wclass, pf, 1.4);
}

/** Acción mecánica del arma del jugador: cerrojo, muelle y resonancia metálica. */
function mechanism(b, t, out, cls, pf, level = 1) {
  const k = (cls === 'pistol' ? 0.5 : cls === 'sniper' ? 0.35 : 0.42) * level;
  b.burst(out, 'white', t, { type: 'bandpass', freq: rnd(3200, 4200) * pf, Q: 2.5, a: 0.0003, peak: k, d: 0.018 });
  b.burst(out, 'white', t + rnd(0.012, 0.022), { type: 'bandpass', freq: rnd(2200, 2900) * pf, Q: 3, a: 0.0003, peak: k * 0.7, d: 0.02 });
  b.ring(out, t, rnd(1900, 2500) * pf, [1, 1.47, 2.31, 3.6], { peak: 0.06 * level, d: 0.07 });
  // Muelle del cargador (zumbido muy tenue)
  b.tone(out, t + 0.005, { type: 'triangle', f0: rnd(780, 920), f1: rnd(600, 700), glide: 0.05, peak: 0.025 * level, d: 0.06 });
}

function boltCycle(b, t, out, pf, level) {
  click(b, t, out, 2600 * pf, 0.35 * level);
  slide(b, t + 0.03, out, 0.11, 1800 * pf, 3400 * pf, 0.22 * level);
  clack(b, t + 0.18, out, 2200 * pf, 0.4 * level);
  slide(b, t + 0.25, out, 0.08, 3000 * pf, 1600 * pf, 0.18 * level);
  clack(b, t + 0.34, out, 1800 * pf, 0.45 * level);
  click(b, t + 0.4, out, 3100 * pf, 0.3 * level);
}

function pumpCycle(b, t, out, pf, level) {
  slide(b, t, out, 0.09, 900 * pf, 1600 * pf, 0.3 * level);
  clack(b, t + 0.1, out, 1300 * pf, 0.45 * level);
  slide(b, t + 0.16, out, 0.08, 1500 * pf, 900 * pf, 0.3 * level);
  clack(b, t + 0.25, out, 1500 * pf, 0.5 * level);
}

/** Lanzacohetes: golpe de lanzamiento, siseo del motor que se aleja y cola larga. */
export function rocketLaunch(b, t, out, p) {
  const pf = (p.pitch || 1) * rnd(0.95, 1.05);
  const far = smooth(50, 450, p.distance || 0);
  const player = !!p.isPlayer;
  b.tone(out, t, { f0: 95 * pf, f1: 30, glide: 0.3, a: 0.003, peak: 1.1, d: 0.6 });
  b.burst(out, 'white', t, { type: 'lowpass', freq: 4000 * (1 - 0.7 * far), Q: 0.6, a: 0.002, peak: 0.9, d: 0.3, sweepTo: 300, sweepTime: 0.3 });
  b.burst(out, 'white', t, { type: 'highpass', freq: 1800, a: 0.0005, peak: 0.6 * (1 - far), d: 0.03 });
  // Siseo del motor: banda que sube y se aleja.
  const hiss = b.noise('white', t + 0.02, 1.8);
  const bp = b.filter('bandpass', 500 * pf, 0.9);
  bp.frequency.setValueAtTime(500 * pf, t + 0.02);
  bp.frequency.exponentialRampToValueAtTime(2600 * pf, t + 0.35);
  bp.frequency.exponentialRampToValueAtTime(1300 * pf, t + 1.8);
  const hg = b.gain(0);
  hg.gain.setValueAtTime(0, t + 0.02);
  hg.gain.linearRampToValueAtTime(0.55, t + 0.12);
  hg.gain.setTargetAtTime(0, t + 0.3, 0.38);
  b.chain(hiss, bp, hg, out);
  b.extend(t + 1.8);
  // Retumbar del entorno
  b.burst(out, 'brown', t + 0.01, { type: 'lowpass', freq: 380, a: 0.02, peak: 0.7, d: 1.8 });
  if (player) {
    clack(b, t + 0.005, out, 900 * pf, 0.6);
    b.ring(out, t + 0.01, 420 * pf, [1, 2.1, 3.3], { peak: 0.15, d: 0.4 });
  }
}

/** Lanzagranadas: "tump" hueco. */
function grenadeLauncher(b, t, out, p) {
  const pf = (p.pitch || 1) * rnd(0.95, 1.05);
  b.tone(out, t, { f0: 160 * pf, f1: 70, glide: 0.06, peak: 0.9, d: 0.15 });
  b.burst(out, 'pink', t, { type: 'bandpass', freq: 600 * pf, Q: 1.5, peak: 0.6, d: 0.08 });
  b.burst(out, 'pink', t + 0.01, { type: 'lowpass', freq: 900, a: 0.01, peak: 0.15, d: 0.5 });
  if (p.isPlayer) clack(b, t + 0.02, out, 1400 * pf, 0.35);
}

// ── Piezas de foley mecánico reutilizables ────────────────────────────────────────────

export function click(b, t, out, f, amp) {
  b.burst(out, 'white', t, { type: 'bandpass', freq: f * rnd(0.9, 1.1), Q: 2.2, a: 0.0002, peak: amp, d: 0.014 });
  b.tone(out, t, { f0: f * rnd(1.25, 1.45), peak: amp * 0.18, d: 0.035 });
}

export function clack(b, t, out, f, amp) {
  b.burst(out, 'white', t, { type: 'bandpass', freq: f * rnd(0.9, 1.1), Q: 1.1, a: 0.0003, peak: amp, d: 0.035 });
  b.burst(out, 'pink', t, { type: 'lowpass', freq: 700, Q: 0.8, a: 0.001, peak: amp * 0.55, d: 0.05 });
  b.ring(out, t, f * rnd(0.8, 1.0), [1, 1.53, 2.42, 3.17], { peak: amp * 0.12, d: 0.09 });
}

export function slide(b, t, out, dur, f0, f1, amp) {
  const s = b.noise('white', t, dur + 0.02);
  const f = b.filter('bandpass', f0, 1.6);
  f.frequency.setValueAtTime(f0, t);
  f.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  const g = b.gain(0);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(amp, t + dur * 0.4);
  g.gain.linearRampToValueAtTime(0, t + dur);
  b.chain(s, f, g, out);
  b.extend(t + dur + 0.02);
}

export function rustle(b, t, out, dur, amp) {
  const n = 2 + ((Math.random() * 3) | 0);
  for (let i = 0; i < n; i++) {
    const tt = t + (i / n) * dur * rnd(0.8, 1.1);
    b.burst(out, 'pink', tt, { type: 'bandpass', freq: rnd(1500, 3500), Q: 0.6, a: rnd(0.01, 0.03), peak: amp * rnd(0.5, 1), d: rnd(0.05, 0.12) });
  }
}

// ── Casquillos ────────────────────────────────────────────────────────────────────────

const SOFT = new Set(['grass', 'dirt', 'mud', 'sand', 'sandbag', 'flesh']);

export function casing(b, t, out, p) {
  const soft = SOFT.has(p.surface);
  const big = p.wclass === 'sniper' || p.wclass === 'lmg';
  const shot = p.wclass === 'shotgun';
  const base = (shot ? 1700 : big ? 3600 : p.wclass === 'pistol' ? 5200 : 4500) * rnd(0.92, 1.08);
  const bounces = soft ? 1 : 2 + ((Math.random() * 2) | 0);
  let tt = t + rnd(0.32, 0.5);
  let amp = (soft ? 0.12 : 0.22) * (p.level || 1);
  let gap = rnd(0.09, 0.14);
  for (let i = 0; i < bounces; i++) {
    if (soft) {
      b.burst(out, 'pink', tt, { type: 'bandpass', freq: 1400, Q: 0.8, a: 0.001, peak: amp, d: 0.03 });
    } else if (shot) {
      b.burst(out, 'pink', tt, { type: 'bandpass', freq: 900, Q: 1.2, peak: amp, d: 0.04 });
      b.ring(out, tt, base, [1, 1.9], { peak: amp * 0.3, d: 0.06 });
    } else {
      b.burst(out, 'white', tt, { type: 'highpass', freq: 3500, a: 0.0002, peak: amp * 0.6, d: 0.006 });
      b.ring(out, tt, base * rnd(0.97, 1.03), [1, 1.62, 2.43, 3.11], { peak: amp, d: rnd(0.07, 0.16) });
    }
    tt += gap; gap *= rnd(0.45, 0.7); amp *= rnd(0.4, 0.6);
  }
}

// ── Recarga ───────────────────────────────────────────────────────────────────────────

export function reload(b, t, out, p) {
  const D = clamp(p.duration || 2.2, 0.6, 6);
  const cls = p.wclass || 'rifle';
  const pf = (p.pitch || 1) * rnd(0.96, 1.04);
  const L = p.level || 1;
  switch (cls) {
    case 'pistol':
      click(b, t + 0.1 * D, out, 3000 * pf, 0.4 * L);
      slide(b, t + 0.16 * D, out, 0.07, 2400 * pf, 1300 * pf, 0.25 * L);
      rustle(b, t + 0.3 * D, out, 0.2, 0.12 * L);
      slide(b, t + 0.55 * D, out, 0.06, 1300 * pf, 2400 * pf, 0.25 * L);
      clack(b, t + 0.6 * D, out, 2000 * pf, 0.5 * L);
      clack(b, t + 0.86 * D, out, 2600 * pf, 0.6 * L);
      break;
    case 'sniper': {
      click(b, t + 0.08 * D, out, 2400 * pf, 0.4 * L);
      slide(b, t + 0.12 * D, out, 0.12, 1800 * pf, 3200 * pf, 0.25 * L);
      clack(b, t + 0.2 * D, out, 2100 * pf, 0.45 * L);
      const n = 4;
      for (let i = 0; i < n; i++) {
        const tt = t + (0.32 + i * 0.075) * D;
        slide(b, tt, out, 0.05, 2600 * pf, 1800 * pf, 0.15 * L);
        click(b, tt + 0.05, out, 3600 * pf, 0.3 * L);
      }
      slide(b, t + 0.72 * D, out, 0.09, 3200 * pf, 1700 * pf, 0.22 * L);
      clack(b, t + 0.8 * D, out, 1800 * pf, 0.5 * L);
      click(b, t + 0.86 * D, out, 3000 * pf, 0.4 * L);
      break;
    }
    case 'shotgun': {
      const n = 4 + ((Math.random() * 3) | 0);
      for (let i = 0; i < n; i++) {
        const tt = t + (0.12 + i * (0.6 / n)) * D;
        slide(b, tt, out, 0.06, 1100 * pf, 700 * pf, 0.25 * L);
        clack(b, tt + 0.06, out, 1300 * pf, 0.35 * L);
      }
      pumpCycle(b, t + 0.82 * D, out, pf, 0.8 * L);
      break;
    }
    case 'rocket':
      clack(b, t + 0.15 * D, out, 700 * pf, 0.5 * L);
      rustle(b, t + 0.25 * D, out, 0.4, 0.18 * L);
      slide(b, t + 0.45 * D, out, 0.35, 600 * pf, 1100 * pf, 0.3 * L);
      clack(b, t + 0.78 * D, out, 1100 * pf, 0.6 * L);
      click(b, t + 0.85 * D, out, 2600 * pf, 0.4 * L);
      break;
    default: { // rifle, smg, lmg
      const heavy = cls === 'lmg';
      click(b, t + 0.1 * D, out, 2800 * pf, 0.45 * L);
      slide(b, t + 0.14 * D, out, 0.1, 2200 * pf, 1100 * pf, 0.28 * L);
      if (heavy) { clack(b, t + 0.2 * D, out, 900 * pf, 0.5 * L); slide(b, t + 0.3 * D, out, 0.2, 3000 * pf, 1500 * pf, 0.2 * L); }
      rustle(b, t + 0.28 * D, out, 0.22, 0.14 * L);
      slide(b, t + 0.52 * D, out, 0.08, 1100 * pf, 2100 * pf, 0.3 * L);
      clack(b, t + 0.6 * D, out, 1900 * pf, 0.6 * L);
      // Cerrojo: tirar (trinquete) y soltar.
      slide(b, t + 0.76 * D, out, 0.09, 1500 * pf, 3500 * pf, 0.3 * L);
      click(b, t + 0.82 * D, out, 3300 * pf, 0.35 * L);
      clack(b, t + 0.87 * D, out, 2300 * pf, 0.75 * L);
      b.tone(out, t + 0.87 * D, { type: 'triangle', f0: 840, f1: 620, glide: 0.08, peak: 0.04 * L, d: 0.12 });
    }
  }
  b.extend(t + D + 0.1);
}

export function weaponSwitch(b, t, out, p) {
  const pf = (p.pitch || 1) * rnd(0.95, 1.05);
  rustle(b, t, out, 0.18, 0.18);
  slide(b, t + 0.08, out, 0.08, 1400 * pf, 2400 * pf, 0.15);
  clack(b, t + 0.2, out, 1700 * pf, 0.35);
  click(b, t + 0.27, out, 3200 * pf, 0.2);
}

export function dryfire(b, t, out, p) {
  const pf = (p.pitch || 1) * rnd(0.95, 1.05);
  b.burst(out, 'white', t, { type: 'bandpass', freq: 2300 * pf, Q: 2, a: 0.0002, peak: 0.4, d: 0.012 });
  b.tone(out, t, { f0: 320 * pf, f1: 220, glide: 0.02, peak: 0.25, d: 0.04 });
  b.ring(out, t, 2900 * pf, [1, 1.7], { peak: 0.05, d: 0.04 });
}

// ── Granadas ──────────────────────────────────────────────────────────────────────────

export function grenadePin(b, t, out) {
  b.ring(out, t, rnd(3000, 3400), [1, 1.41, 2.13, 2.97], { peak: 0.2, d: 0.25 });
  click(b, t, out, 3800, 0.3);
  // Cuchara que salta
  click(b, t + 0.22, out, 4200, 0.2);
  b.ring(out, t + 0.22, rnd(4800, 5300), [1, 1.55], { peak: 0.1, d: 0.15 });
}

export function grenadeThrow(b, t, out, p) {
  if (p.isPlayer) grenadePin(b, t, out, p);
  const tt = t + (p.isPlayer ? 0.32 : 0);
  // Silbido de lanzamiento: banda de ruido con barrido de ida y vuelta.
  const s = b.noise('pink', tt, 0.35);
  const f = b.filter('bandpass', 500, 1.2);
  f.frequency.setValueAtTime(500, tt);
  f.frequency.exponentialRampToValueAtTime(1800, tt + 0.14);
  f.frequency.exponentialRampToValueAtTime(600, tt + 0.32);
  const g = b.gain(0);
  g.gain.setValueAtTime(0, tt);
  g.gain.linearRampToValueAtTime(p.isPlayer ? 0.3 : 0.2, tt + 0.12);
  g.gain.linearRampToValueAtTime(0, tt + 0.33);
  b.chain(s, f, g, out);
  rustle(b, tt - 0.05, out, 0.15, 0.12);
  if (!p.isPlayer) click(b, t, out, 4200, 0.15);
  b.extend(tt + 0.36);
}

export function grenadeBounce(b, t, out, p) {
  const k = clamp((p.speed || 5) / 8, 0.2, 1);
  const hard = !SOFT.has(p.surface);
  b.burst(out, 'pink', t, { type: 'bandpass', freq: hard ? 1200 : 500, Q: 1, a: 0.0005, peak: 0.5 * k, d: hard ? 0.05 : 0.07 });
  b.tone(out, t, { f0: rnd(220, 280), f1: 140, glide: 0.04, peak: 0.3 * k, d: 0.06 });
  if (hard) b.ring(out, t, rnd(1300, 1700), [1, 2.1, 3.4], { peak: 0.12 * k, d: 0.12 });
}

export { pick };
