// Escombros con física simple: un único InstancedMesh (trozo irregular facetado) con color por instancia.
//  - Escala no uniforme por instancia → cascotes, losas, tablones o chapas con la misma geometría.
//  - Rebotan contra el terreno y los techos de cajas (physics.getGroundHeight) y se quedan quietos.
//  - Los fragmentos de estructuras son persistentes (se reciclan los más viejos); los de explosión se hunden y desaparecen.
//  - Límite preset.maxDebris.
import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';

const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _dq = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _c = new THREE.Color();
const _e = new THREE.Euler();

const FREE = 0, MOVING = 1, RESTING = 2, SINKING = 3;

function makeChunkGeometry() {
  const g = new THREE.BoxGeometry(1, 1, 1, 2, 2, 2);
  const pos = g.getAttribute('position');
  // Deformación coherente: función de la posición (los vértices duplicados en aristas se mueven igual)
  const h = (x, y, z) => {
    const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
    return s - Math.floor(s);
  };
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const k = 0.72 + h(x, y, z) * 0.5;
    const edge = (Math.abs(x) > 0.49 ? 1 : 0) + (Math.abs(y) > 0.49 ? 1 : 0) + (Math.abs(z) > 0.49 ? 1 : 0);
    const shrink = edge >= 3 ? 0.78 : edge === 2 ? 0.9 : 1.0; // esquinas desgastadas
    pos.setXYZ(i, x * k * shrink + (h(y, z, x) - 0.5) * 0.12, y * k * shrink + (h(z, x, y) - 0.5) * 0.12, z * k * shrink);
  }
  g.computeVertexNormals();
  return g;
}

export class DebrisSystem {
  constructor(ctx, detailTex, capacity = 220) {
    this.ctx = ctx;
    this.capacity = capacity;
    this.limit = capacity;
    this.head = 0;
    this.maxUsed = 0;
    this.pos = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.quat = new Float32Array(capacity * 4);
    this.ang = new Float32Array(capacity * 3);
    this.scale = new Float32Array(capacity * 3);
    this.age = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.state = new Uint8Array(capacity);
    this.rand = mulberry32(8080);

    const mat = new THREE.MeshStandardMaterial({ map: detailTex, roughness: 0.92, metalness: 0.02 });
    this.mesh = new THREE.InstancedMesh(makeChunkGeometry(), mat, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.name = 'fx-debris';
    _m.makeScale(0, 0, 0);
    _c.setRGB(1, 1, 1);
    for (let i = 0; i < capacity; i++) { this.mesh.setMatrixAt(i, _m); this.mesh.setColorAt(i, _c); }
    this.mesh.count = 0;
  }

  setLimit(n) {
    this.limit = Math.max(8, Math.min(this.capacity, n | 0));
    if (this.head >= this.limit) this.head = 0;
    for (let i = this.limit; i < this.capacity; i++) this._free(i);
  }

  _free(i) {
    this.state[i] = FREE;
    _m.makeScale(0, 0, 0);
    this.mesh.setMatrixAt(i, _m);
  }

  /** Elige ranura: primero libres, después la más vieja (anillo). */
  _slot() {
    for (let k = 0; k < this.limit; k++) {
      const i = (this.head + k) % this.limit;
      if (this.state[i] === FREE) { this.head = (i + 1) % this.limit; return i; }
    }
    const i = this.head;
    this.head = (this.head + 1) % this.limit;
    return i;
  }

  /**
   * Lanza un escombro.
   * @param persistent true = se queda en el suelo hasta reciclarse; false = se hunde tras `life` segundos.
   */
  spawn(x, y, z, vx, vy, vz, sx, sy, sz, r, g, b, persistent = false, life = 5) {
    const i = this._slot();
    const r3 = i * 3, r4 = i * 4, rand = this.rand;
    this.pos[r3] = x; this.pos[r3 + 1] = y; this.pos[r3 + 2] = z;
    this.vel[r3] = vx; this.vel[r3 + 1] = vy; this.vel[r3 + 2] = vz;
    _q.setFromEuler(_e.set(rand() * 6.28, rand() * 6.28, rand() * 6.28));
    this.quat[r4] = _q.x; this.quat[r4 + 1] = _q.y; this.quat[r4 + 2] = _q.z; this.quat[r4 + 3] = _q.w;
    const spin = 4 + rand() * 10;
    this.ang[r3] = (rand() - 0.5) * spin; this.ang[r3 + 1] = (rand() - 0.5) * spin; this.ang[r3 + 2] = (rand() - 0.5) * spin;
    this.scale[r3] = sx; this.scale[r3 + 1] = sy; this.scale[r3 + 2] = sz;
    this.age[i] = 0;
    this.life[i] = persistent ? Infinity : life;
    this.state[i] = MOVING;
    _c.setRGB(r, g, b);
    this.mesh.setColorAt(i, _c);
    this.mesh.instanceColor.needsUpdate = true;
    if (i + 1 > this.maxUsed) this.maxUsed = i + 1;
    this.mesh.count = this.maxUsed;
    this._write(i, 1);
    return i;
  }

  _write(i, scaleMul) {
    const r3 = i * 3, r4 = i * 4;
    _p.set(this.pos[r3], this.pos[r3 + 1], this.pos[r3 + 2]);
    _q.set(this.quat[r4], this.quat[r4 + 1], this.quat[r4 + 2], this.quat[r4 + 3]);
    _s.set(this.scale[r3] * scaleMul, this.scale[r3 + 1] * scaleMul, this.scale[r3 + 2] * scaleMul);
    _m.compose(_p, _q, _s);
    this.mesh.setMatrixAt(i, _m);
  }

  update(dt) {
    const physics = this.ctx.physics;
    const g = physics.gravity;
    let dirty = false;
    for (let i = 0; i < this.maxUsed; i++) {
      const st = this.state[i];
      if (st === FREE || st === RESTING && this.life[i] === Infinity) continue;
      this.age[i] += dt;
      const r3 = i * 3, r4 = i * 4;
      if (st === RESTING || st === SINKING) {
        if (this.age[i] > this.life[i]) {
          this.state[i] = SINKING;
          const k = 1 - (this.age[i] - this.life[i]) / 1.5;
          if (k <= 0) { this._free(i); dirty = true; continue; }
          this._write(i, k);
          dirty = true;
        }
        continue;
      }
      // MOVING
      let vx = this.vel[r3], vy = this.vel[r3 + 1] + g * dt, vz = this.vel[r3 + 2];
      const air = 1 / (1 + 0.15 * dt);
      vx *= air; vz *= air;
      let x = this.pos[r3] + vx * dt, y = this.pos[r3 + 1] + vy * dt, z = this.pos[r3 + 2] + vz * dt;
      const half = Math.min(this.scale[r3], this.scale[r3 + 1], this.scale[r3 + 2]) * 0.4;
      const ground = physics.getGroundHeight(x, z, this.pos[r3 + 1] + 0.1, 0.05, 0.0);
      let ax = this.ang[r3], ay = this.ang[r3 + 1], az = this.ang[r3 + 2];
      if (y - half < ground) {
        y = ground + half;
        if (vy < 0) vy = -vy * 0.28;
        vx *= 0.55; vz *= 0.55;
        ax *= 0.55; ay *= 0.55; az *= 0.55;
        if (Math.abs(vy) < 0.9 && vx * vx + vz * vz < 0.4) {
          vx = vy = vz = 0; ax = ay = az = 0;
          this.state[i] = RESTING;
        }
      }
      this.pos[r3] = x; this.pos[r3 + 1] = y; this.pos[r3 + 2] = z;
      this.vel[r3] = vx; this.vel[r3 + 1] = vy; this.vel[r3 + 2] = vz;
      this.ang[r3] = ax; this.ang[r3 + 1] = ay; this.ang[r3 + 2] = az;
      const w = Math.hypot(ax, ay, az);
      if (w > 1e-3) {
        _axis.set(ax / w, ay / w, az / w);
        _dq.setFromAxisAngle(_axis, w * dt);
        _q.set(this.quat[r4], this.quat[r4 + 1], this.quat[r4 + 2], this.quat[r4 + 3]).premultiply(_dq).normalize();
        this.quat[r4] = _q.x; this.quat[r4 + 1] = _q.y; this.quat[r4 + 2] = _q.z; this.quat[r4 + 3] = _q.w;
      }
      if (this.age[i] > 12 && this.state[i] === MOVING) this.state[i] = RESTING; // seguridad
      this._write(i, 1);
      dirty = true;
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
  }

  clear() {
    for (let i = 0; i < this.capacity; i++) this._free(i);
    this.maxUsed = 0; this.head = 0; this.mesh.count = 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
