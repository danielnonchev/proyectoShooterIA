// Pool de partículas en CPU + un único draw call instanciado (quads orientados a cámara).
//  - Capacidad fija reservada una vez (no hay `new` por frame). Límite efectivo = preset.maxParticles.
//  - Mezcla premultiplicada: humo (normal, iluminado con el sol) y fuego/chispas (aditivo) en el mismo pase,
//    ordenados de atrás hacia delante con un sort numérico sobre Float64Array (rápido, sin comparador).
//  - "Partículas suaves" sin buffer de profundidad: fundido contra el suelo (altura guardada por partícula)
//    y cerca de la cámara.
import * as THREE from 'three';
import { PARTICLE_VERT, PARTICLE_FRAG } from './shaders.js';
import { GRID } from './textures.js';

// Disposición de datos por partícula (SoA empaquetado, stride fijo)
const S = 36;
const PX = 0, PY = 1, PZ = 2, VX = 3, VY = 4, VZ = 5, AGE = 6, LIFE = 7, S0 = 8, S1 = 9, ROT = 10, ROTV = 11,
  R0 = 12, G0 = 13, B0 = 14, R1 = 15, G1 = 16, B1 = 17, A0 = 18, FIN = 19, FOUT = 20, ADD0 = 21, ADD1 = 22,
  LIT = 23, EM = 24, DRAG = 25, GRAV = 26, FRAME = 27, STRETCH = 28, GROUND = 29, BOUNCE = 30, WIND = 31,
  TURB = 32, SEED = 33, SPOW = 34;

/** Parámetros de emisión reutilizables (rellenar con resetP() y modificar campos). */
export const P = {};
const DEFAULTS = {
  x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 1, size0: 1, size1: 1, rot: 0, rotV: 0,
  r0: 1, g0: 1, b0: 1, r1: -1, g1: -1, b1: -1, alpha: 1, fadeIn: 0.1, fadeOut: 0.6,
  add0: 0, add1: -1, lit: 0, emissive: 0, drag: 0, grav: 0, frame: 0, stretch: 0,
  ground: -1e5, bounce: 0, wind: 0, turb: 0, sizePow: 2,
};
export function resetP() { return Object.assign(P, DEFAULTS); }
resetP();

export class ParticlePool {
  constructor(ctx, atlas, capacity) {
    this.ctx = ctx;
    this.capacity = capacity;
    this.limit = capacity;
    this.count = 0;
    this.data = new Float32Array(capacity * S);
    this.keys = new Float64Array(capacity);
    this.windX = 0; this.windZ = 0;

    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      -0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0,
    ]), 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    const mk = (n) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * n), n);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    this.aPos = mk(4); this.aVel = mk(4); this.aColor = mk(4); this.aMisc = mk(4); this.aExtra = mk(2);
    geo.setAttribute('iPos', this.aPos);
    geo.setAttribute('iVel', this.aVel);
    geo.setAttribute('iColor', this.aColor);
    geo.setAttribute('iMisc', this.aMisc);
    geo.setAttribute('iExtra', this.aExtra);
    geo.instanceCount = 0;
    this.geometry = geo;
    this._attrs4 = [this.aPos, this.aVel, this.aColor, this.aMisc];

    this.uniforms = THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uAtlas: { value: null },
        uGrid: { value: GRID },
        uSunDirView: { value: new THREE.Vector3(0, 1, 0) },
        uSunColor: { value: new THREE.Color(1, 0.95, 0.85) },
        uAmbient: { value: new THREE.Color(0.35, 0.37, 0.4) },
        uGlowColor: { value: new THREE.Color(1.6, 0.55, 0.15) },
      },
    ]);
    this.uniforms.uAtlas.value = atlas;
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      fog: true,
      premultipliedAlpha: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10;
    this.mesh.name = 'fx-particles';
    this._camPos = new THREE.Vector3();
    this._camFwd = new THREE.Vector3();
  }

  setLimit(n) {
    this.limit = Math.max(64, Math.min(this.capacity, n | 0));
    if (this.count > this.limit) this.count = this.limit;
  }

  get free() { return this.limit - this.count; }
  get usage() { return this.count / this.limit; }

  /** Emite una partícula con los campos actuales de P. Devuelve false si el pool está lleno. */
  spawn(p = P) {
    if (this.count >= this.limit) return false;
    const o = this.count * S, d = this.data;
    d[o + PX] = p.x; d[o + PY] = p.y; d[o + PZ] = p.z;
    d[o + VX] = p.vx; d[o + VY] = p.vy; d[o + VZ] = p.vz;
    d[o + AGE] = 0; d[o + LIFE] = Math.max(0.016, p.life);
    d[o + S0] = p.size0; d[o + S1] = p.size1;
    d[o + ROT] = p.rot; d[o + ROTV] = p.rotV;
    d[o + R0] = p.r0; d[o + G0] = p.g0; d[o + B0] = p.b0;
    d[o + R1] = p.r1 < 0 ? p.r0 : p.r1; d[o + G1] = p.g1 < 0 ? p.g0 : p.g1; d[o + B1] = p.b1 < 0 ? p.b0 : p.b1;
    d[o + A0] = p.alpha; d[o + FIN] = Math.max(0.001, p.fadeIn); d[o + FOUT] = Math.min(0.999, p.fadeOut);
    d[o + ADD0] = p.add0; d[o + ADD1] = p.add1 < 0 ? p.add0 : p.add1;
    d[o + LIT] = p.lit; d[o + EM] = p.emissive;
    d[o + DRAG] = p.drag; d[o + GRAV] = p.grav; d[o + FRAME] = p.frame; d[o + STRETCH] = p.stretch;
    d[o + GROUND] = p.ground; d[o + BOUNCE] = p.bounce; d[o + WIND] = p.wind; d[o + TURB] = p.turb;
    d[o + SEED] = Math.random() * 100; d[o + SPOW] = p.sizePow;
    this.count++;
    return true;
  }

  clear() { this.count = 0; this.geometry.instanceCount = 0; }

  update(dt, camera) {
    const d = this.data;
    const wx = this.windX, wz = this.windZ;
    let n = this.count;
    // ── Simulación ──
    for (let i = 0; i < n; i++) {
      const o = i * S;
      const age = d[o + AGE] + dt;
      if (age >= d[o + LIFE]) {
        // swap-remove
        n--;
        if (i !== n) d.copyWithin(o, n * S, n * S + S);
        i--;
        continue;
      }
      d[o + AGE] = age;
      const drag = d[o + DRAG];
      let vx = d[o + VX], vy = d[o + VY], vz = d[o + VZ];
      if (drag > 0) { const f = 1 / (1 + drag * dt); vx *= f; vy *= f; vz *= f; }
      vy += d[o + GRAV] * dt;
      const w = d[o + WIND];
      if (w > 0) { vx += (wx - vx) * Math.min(1, w * dt); vz += (wz - vz) * Math.min(1, w * dt); }
      const tb = d[o + TURB];
      if (tb > 0) {
        const s = d[o + SEED];
        vx += Math.sin(age * 1.7 + s) * tb * dt;
        vz += Math.cos(age * 1.3 + s * 1.7) * tb * dt;
        vy += Math.sin(age * 2.3 + s * 0.6) * tb * 0.4 * dt;
      }
      let px = d[o + PX] + vx * dt, py = d[o + PY] + vy * dt, pz = d[o + PZ] + vz * dt;
      const b = d[o + BOUNCE];
      if (b !== 0 && py < d[o + GROUND]) {
        py = d[o + GROUND];
        if (b > 0) { vy = -vy * b; vx *= 0.6; vz *= 0.6; }
        else { vx = vy = vz = 0; d[o + BOUNCE] = 0; d[o + AGE] = Math.max(age, d[o + LIFE] * 0.8); }
      }
      d[o + PX] = px; d[o + PY] = py; d[o + PZ] = pz;
      d[o + VX] = vx; d[o + VY] = vy; d[o + VZ] = vz;
      d[o + ROT] += d[o + ROTV] * dt;
    }
    this.count = n;

    // ── Orden de atrás hacia delante ──
    camera.getWorldPosition(this._camPos);
    camera.getWorldDirection(this._camFwd);
    const cx = this._camPos.x, cy = this._camPos.y, cz = this._camPos.z;
    const fx = this._camFwd.x, fy = this._camFwd.y, fz = this._camFwd.z;
    const keys = this.keys;
    let m = 0;
    for (let i = 0; i < n; i++) {
      const o = i * S;
      const depth = (d[o + PX] - cx) * fx + (d[o + PY] - cy) * fy + (d[o + PZ] - cz) * fz;
      const t = d[o + AGE] / d[o + LIFE];
      const size = d[o + S0] + (d[o + S1] - d[o + S0]) * (1 - Math.pow(1 - t, d[o + SPOW]));
      const ext = size + Math.abs(d[o + STRETCH]) * 60;
      if (depth < -ext) continue; // detrás de la cámara
      let k = 2000 - depth;
      if (k < 0) k = 0; else if (k > 4095) k = 4095;
      keys[m++] = Math.floor(k * 16) * 65536 + i;
    }
    const sorted = keys.subarray(0, m);
    sorted.sort();

    // ── Escritura de atributos ──
    const ap = this.aPos.array, av = this.aVel.array, ac = this.aColor.array, am = this.aMisc.array, ae = this.aExtra.array;
    for (let j = 0; j < m; j++) {
      const i = sorted[j] % 65536;
      const o = i * S;
      const t = d[o + AGE] / d[o + LIFE];
      const size = d[o + S0] + (d[o + S1] - d[o + S0]) * (1 - Math.pow(1 - t, d[o + SPOW]));
      const fin = t < d[o + FIN] ? t / d[o + FIN] : 1;
      const fo = d[o + FOUT];
      const fout = t > fo ? 1 - (t - fo) / (1 - fo) : 1;
      const alpha = d[o + A0] * fin * fout;
      const j4 = j * 4, j2 = j * 2;
      ap[j4] = d[o + PX]; ap[j4 + 1] = d[o + PY]; ap[j4 + 2] = d[o + PZ]; ap[j4 + 3] = size;
      av[j4] = d[o + VX]; av[j4 + 1] = d[o + VY]; av[j4 + 2] = d[o + VZ]; av[j4 + 3] = d[o + STRETCH];
      ac[j4] = d[o + R0] + (d[o + R1] - d[o + R0]) * t;
      ac[j4 + 1] = d[o + G0] + (d[o + G1] - d[o + G0]) * t;
      ac[j4 + 2] = d[o + B0] + (d[o + B1] - d[o + B0]) * t;
      ac[j4 + 3] = alpha;
      am[j4] = d[o + ROT]; am[j4 + 1] = d[o + FRAME];
      am[j4 + 2] = d[o + ADD0] + (d[o + ADD1] - d[o + ADD0]) * t;
      am[j4 + 3] = d[o + GROUND];
      const e = 1 - t;
      ae[j2] = d[o + LIT]; ae[j2 + 1] = d[o + EM] * e * e;
    }
    for (const a of this._attrs4) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, Math.max(1, m) * 4);
      a.needsUpdate = true;
    }
    this.aExtra.clearUpdateRanges();
    this.aExtra.addUpdateRange(0, Math.max(1, m) * 2);
    this.aExtra.needsUpdate = true;
    this.geometry.instanceCount = m;
  }
}
