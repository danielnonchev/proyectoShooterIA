// Utilidades de cámara: sacudida por "trauma" con ruido suave y muelles amortiguados.
import { createNoise } from '../core/noise.js';

/** Interpolación exponencial independiente del framerate. */
export function damp(current, target, rate, dt) {
  return current + (target - current) * (1 - Math.exp(-rate * dt));
}

export function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

export function smoothstep(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Sacudida de cámara basada en trauma (0..1). La intensidad visible es trauma²,
 * así los golpes pequeños apenas se notan y los grandes sacuden con fuerza.
 * Usa ruido coherente (simplex) en lugar de aleatorio por frame: sin jitter feo.
 */
export class TraumaShake {
  constructor(seed = 911) {
    this.noise = createNoise(seed).noise2D;
    this.trauma = 0;
    this.decay = 1;
    this.t = 0;
    this.maxPitch = 0.055;
    this.maxYaw = 0.045;
    this.maxRoll = 0.075;
    this.maxOffset = 0.045;
    this.out = { pitch: 0, yaw: 0, roll: 0, x: 0, y: 0, z: 0 };
  }

  add(intensity, duration = 0.4) {
    const i = clamp(Number(intensity) || 0, 0, 1);
    if (i <= 0) return;
    const prev = this.trauma;
    const prevRemaining = prev > 0 ? prev / this.decay : 0;
    this.trauma = Math.min(1, Math.max(prev, i) + Math.min(prev, i) * 0.35);
    const remaining = Math.max(prevRemaining, Math.max(0.12, Number(duration) || 0.4));
    this.decay = this.trauma / remaining;
  }

  reset() { this.trauma = 0; const o = this.out; o.pitch = o.yaw = o.roll = o.x = o.y = o.z = 0; }

  update(dt) {
    this.t += dt;
    this.trauma = Math.max(0, this.trauma - this.decay * dt);
    const o = this.out;
    const s = this.trauma * this.trauma;
    if (s <= 1e-5) { o.pitch = o.yaw = o.roll = o.x = o.y = o.z = 0; return o; }
    const n = this.noise, t = this.t;
    // Mezcla de una banda rápida (temblor) y otra lenta (bamboleo pesado).
    const fast = 17 + 6 * this.trauma, slow = 4.5;
    const ch = (lane) => 0.68 * n(t * fast, lane) + 0.32 * n(t * slow, lane + 50);
    o.pitch = this.maxPitch * s * ch(1.3);
    o.yaw = this.maxYaw * s * ch(7.9);
    o.roll = this.maxRoll * s * ch(13.1);
    o.x = this.maxOffset * s * ch(21.7);
    o.y = this.maxOffset * s * ch(29.3);
    o.z = this.maxOffset * 0.5 * s * ch(37.1);
    return o;
  }
}

/** Muelle amortiguado 1D (integración semi-implícita, con subpasos para estabilidad). */
export class Spring {
  constructor(stiffness = 120, damping = 14) {
    this.k = stiffness;
    this.c = damping;
    this.x = 0;
    this.v = 0;
  }
  impulse(v) { this.v += v; }
  reset() { this.x = 0; this.v = 0; }
  update(dt) {
    const steps = dt > 0.02 ? Math.ceil(dt / 0.016) : 1;
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      const a = -this.k * this.x - this.c * this.v;
      this.v += a * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}
