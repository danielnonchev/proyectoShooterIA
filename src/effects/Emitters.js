// Emisores persistentes (pool fijo): fuego, humo, columnas lejanas, humo de cráter, ceniza y polvo junto a la cámara.
import * as THREE from 'three';
import { P, resetP } from './ParticlePool.js';
import { F } from './textures.js';
import { flame, ember, smokePuff } from './recipes.js';

const rnd = (a, b) => a + Math.random() * (b - a);
const _cam = new THREE.Vector3();

export class EmitterManager {
  constructor(fx, capacity = 48) {
    this.fx = fx;
    this.slots = [];
    this._nextId = 1;
    for (let i = 0; i < capacity; i++) {
      this.slots.push({
        active: false, id: 0, kind: '', x: 0, y: 0, z: 0, t: 0, duration: 0, scale: 1, acc0: 0, acc1: 0, acc2: 0,
        tone: 0.1, rate: 1, light: false, ambient: false, color: null, ground: 0, fade: 1,
      });
    }
  }

  /**
   * Arranca un emisor. kind: 'fire' | 'smoke' | 'column' | 'crater' | 'ash' | 'motes'.
   * opts: {duration (s, Infinity = permanente), scale, rate, tone, color:[r,g,b], light, ambient}
   * @returns {number} id (para stop())
   */
  start(kind, x, y, z, opts = {}) {
    let s = this.slots.find((e) => !e.active);
    if (!s) {
      // Reemplaza el emisor no permanente más cercano a terminar
      let best = null, bestLeft = Infinity;
      for (const e of this.slots) {
        const left = e.duration - e.t;
        if (!e.ambient && left < bestLeft) { best = e; bestLeft = left; }
      }
      if (!best) return 0;
      this._release(best);
      s = best;
    }
    s.active = true; s.id = this._nextId++; s.kind = kind;
    s.x = x; s.y = y; s.z = z; s.t = 0;
    s.duration = opts.duration ?? 20; s.scale = opts.scale ?? 1; s.rate = opts.rate ?? 1;
    s.tone = opts.tone ?? 0.08; s.color = opts.color || null; s.light = opts.light ?? (kind === 'fire');
    s.ambient = !!opts.ambient; s.acc0 = s.acc1 = s.acc2 = 0; s.fade = 1;
    s.ground = this.fx.physics.getHeightAt(x, z);
    return s.id;
  }

  stop(id) {
    for (const s of this.slots) if (s.active && s.id === id) { s.duration = Math.min(s.duration, s.t + 2); return true; }
    return false;
  }

  _release(s) {
    s.active = false;
    this.fx.explo.releaseLight(s);
  }

  clear(keepAmbient = true) {
    for (const s of this.slots) if (s.active && !(keepAmbient && s.ambient)) this._release(s);
  }

  update(dt) {
    const fx = this.fx;
    fx.camera.getWorldPosition(_cam);
    const q = fx.ambientScale;
    for (const s of this.slots) {
      if (!s.active) continue;
      s.t += dt;
      if (s.t >= s.duration) { this._release(s); continue; }
      // Intensidad: entra rápido, se apaga en los últimos 25 %
      const left = s.duration - s.t;
      s.fade = Math.min(1, s.t / 0.6, s.duration === Infinity ? 1 : left / Math.max(1, s.duration * 0.25));
      const dist = Math.hypot(s.x - _cam.x, s.z - _cam.z);
      switch (s.kind) {
        case 'fire': this._fire(s, dt, dist); break;
        case 'smoke': this._smoke(s, dt, dist); break;
        case 'column': this._column(s, dt, q); break;
        case 'crater': this._crater(s, dt, dist); break;
        case 'ash': this._ash(s, dt, q); break;
        case 'motes': this._motes(s, dt, q); break;
        default: break;
      }
    }
  }

  _fire(s, dt, dist) {
    const fx = this.fx, sc = s.scale;
    const lodF = dist > 220 ? 0.35 : dist > 90 ? 0.65 : 1;
    const pr = fx.priority(s.ambient ? 0 : 1);
    s.acc0 += dt * 26 * sc * s.fade * lodF * pr;
    while (s.acc0 >= 1) { s.acc0 -= 1; flame(fx, s.x, s.y, s.z, sc * (0.7 + 0.3 * s.fade), s.ground); }
    s.acc1 += dt * 4 * sc * lodF * pr;
    while (s.acc1 >= 1) {
      s.acc1 -= 1;
      smokePuff(fx, s.x, s.y + 1.2 * sc, s.z, sc * 1.1, 0.06, { life: 9, emissive: 0.5, alpha: 0.85, rise: 2, buoy: 0.7, grow: 1.3, wind: 0.9, ground: s.ground });
    }
    s.acc2 += dt * 3 * sc * lodF * pr;
    while (s.acc2 >= 1) { s.acc2 -= 1; ember(fx, s.x, s.y, s.z, sc, s.ground); }
    // Luz parpadeante si está cerca
    if (s.light) {
      if (dist < 45) {
        const L = fx.explo.claimLight(s);
        if (L) {
          L.light.position.set(s.x, s.y + 1.0 * sc, s.z);
          L.light.distance = 14 * sc + 6;
          L.light.color.setRGB(1, 0.55, 0.22);
          const t = s.t;
          L.light.intensity = 35 * sc * s.fade * (0.75 + 0.15 * Math.sin(t * 13.1) + 0.1 * Math.sin(t * 31.7 + 1.3));
        }
      } else if (dist > 55) fx.explo.releaseLight(s);
    }
  }

  _smoke(s, dt, dist) {
    const fx = this.fx;
    const lodF = dist > 250 ? 0.4 : 1;
    s.acc0 += dt * 3 * s.rate * s.scale * lodF * fx.priority(s.ambient ? 0 : 1);
    while (s.acc0 >= 1) {
      s.acc0 -= 1;
      smokePuff(fx, s.x, s.y + 0.3 * s.scale, s.z, s.scale, s.tone, { life: 8, color: s.color, alpha: 0.75 * s.fade, ground: s.ground });
    }
  }

  // Columna de humo negro lejana (ambiente): grande, lenta, doblada por el viento, con brasas en la base
  _column(s, dt, q) {
    const fx = this.fx, sc = s.scale;
    s.acc0 += dt * 2.2 * q * fx.priority(0);
    while (s.acc0 >= 1) {
      s.acc0 -= 1;
      resetP();
      P.x = s.x + rnd(-3, 3) * sc; P.y = s.y + rnd(1, 4) * sc; P.z = s.z + rnd(-3, 3) * sc;
      P.vx = rnd(-0.4, 0.4); P.vy = rnd(3.5, 5.5) * sc; P.vz = rnd(-0.4, 0.4);
      P.frame = F.SMOKE0 + ((Math.random() * 6) | 0);
      P.size0 = rnd(6, 9) * sc; P.size1 = rnd(28, 40) * sc; P.life = rnd(28, 38);
      const g = rnd(0.035, 0.06);
      P.r0 = g; P.g0 = g * 0.96; P.b0 = g * 0.93; P.r1 = g * 2.2; P.g1 = g * 2.15; P.b1 = g * 2.1;
      P.lit = 1; P.emissive = 0.35; P.alpha = rnd(0.75, 0.95);
      P.drag = 0.08; P.grav = 0.05; P.wind = 0.12; P.turb = 0.8;
      P.rot = rnd(0, 6.28); P.rotV = rnd(-0.05, 0.05); P.fadeIn = 0.04; P.fadeOut = 0.6; P.sizePow = 1.5;
      P.ground = s.ground - 2;
      fx.particles.spawn(P);
    }
    s.acc1 += dt * 5 * q * fx.priority(0);
    while (s.acc1 >= 1) {
      s.acc1 -= 1;
      resetP();
      P.x = s.x + rnd(-2.5, 2.5) * sc; P.y = s.y + rnd(0, 1.5); P.z = s.z + rnd(-2.5, 2.5) * sc;
      P.vy = rnd(2, 4); P.frame = Math.random() < 0.5 ? F.FLAME0 : F.FLAME1;
      P.size0 = rnd(3, 5) * sc; P.size1 = rnd(1, 2) * sc; P.life = rnd(0.6, 1.1);
      P.r0 = 4; P.g0 = 1.8; P.b0 = 0.5; P.r1 = 1.2; P.g1 = 0.2; P.b1 = 0.03; P.add0 = 1; P.alpha = 0.8;
      P.fadeIn = 0.15; P.fadeOut = 0.5; P.ground = s.ground - 5; P.turb = 1;
      fx.particles.spawn(P);
    }
  }

  // Humo residual de un cráter: gris pardo, cada vez menos denso
  _crater(s, dt, dist) {
    const fx = this.fx, sc = s.scale;
    const lodF = dist > 200 ? 0.3 : dist > 80 ? 0.6 : 1;
    const decay = 1 - s.t / s.duration;
    s.acc0 += dt * 2.6 * sc * decay * lodF * fx.priority(1);
    while (s.acc0 >= 1) {
      s.acc0 -= 1;
      smokePuff(fx, s.x, s.y + 0.3, s.z, sc * 0.9, rnd(0.1, 0.18), {
        life: 9, alpha: 0.6 * decay + 0.15, rise: 1.4, buoy: 0.35, grow: 1.2, wind: 1.0, ground: s.ground, color: [1, 0.95, 0.88],
        emissive: s.t < 2 ? 0.5 : 0,
      });
    }
    if (s.t < 4) {
      s.acc1 += dt * 4 * sc * lodF;
      while (s.acc1 >= 1) { s.acc1 -= 1; ember(fx, s.x, s.y, s.z, sc * 0.7, s.ground); }
    }
  }

  // Ceniza que cae alrededor de la cámara
  _ash(s, dt, q) {
    const fx = this.fx;
    s.acc0 += dt * 9 * q * fx.priority(0);
    while (s.acc0 >= 1) {
      s.acc0 -= 1;
      resetP();
      P.x = _cam.x + rnd(-16, 16); P.y = _cam.y + rnd(-1, 9); P.z = _cam.z + rnd(-16, 16);
      P.vx = rnd(-0.3, 0.3); P.vy = rnd(-0.6, -0.15); P.vz = rnd(-0.3, 0.3);
      const hot = Math.random() < 0.06;
      P.frame = hot ? F.EMBER : F.CHUNK; P.size0 = P.size1 = hot ? rnd(0.03, 0.05) : rnd(0.025, 0.045);
      P.life = rnd(6, 10);
      if (hot) { P.r0 = 4; P.g0 = 1.6; P.b0 = 0.4; P.r1 = 0.8; P.g1 = 0.1; P.b1 = 0.01; P.add0 = 1; }
      else { const g = rnd(0.05, 0.12); P.r0 = g; P.g0 = g; P.b0 = g; P.lit = 0.6; }
      P.alpha = 0.9; P.drag = 1.2; P.grav = -0.05; P.turb = 0.9; P.wind = 0.9; P.rot = rnd(0, 6.28); P.rotV = rnd(-3, 3);
      P.fadeIn = 0.15; P.fadeOut = 0.7; P.ground = this.fx.physics.getHeightAt(P.x, P.z);
      fx.particles.spawn(P);
    }
  }

  // Motas de polvo flotando a la luz
  _motes(s, dt, q) {
    const fx = this.fx;
    s.acc0 += dt * 6 * q * fx.priority(0);
    while (s.acc0 >= 1) {
      s.acc0 -= 1;
      resetP();
      P.x = _cam.x + rnd(-8, 8); P.y = _cam.y + rnd(-1.2, 3); P.z = _cam.z + rnd(-8, 8);
      P.vx = rnd(-0.1, 0.1); P.vy = rnd(-0.05, 0.08); P.vz = rnd(-0.1, 0.1);
      P.frame = F.EMBER; P.size0 = P.size1 = rnd(0.012, 0.025); P.life = rnd(5, 9);
      P.r0 = 0.85; P.g0 = 0.78; P.b0 = 0.62; P.lit = 1; P.alpha = 0.45;
      P.drag = 0.5; P.turb = 0.35; P.wind = 0.3; P.fadeIn = 0.25; P.fadeOut = 0.6;
      fx.particles.spawn(P);
    }
  }
}
