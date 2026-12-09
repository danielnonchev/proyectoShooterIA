// Ragdoll de partículas (Verlet) para las muertes: 18 partículas del cuerpo + 2 del fusil, unidas por varillas
// (huesos y refuerzos del tronco), con límites de articulación sencillos (rodillas y codos que no se doblan al
// revés, piernas que no se pliegan del todo), choque con el suelo (terreno y techos de cajas) y con paredes.
// Se inicializa desde la pose viva del rig y escribe directamente las matrixWorld de sus huesos, de modo que
// SoldierRenderer dibuja el cuerpo sin cambios. Al quedar quieto se "duerme" y la pose se queda como cadáver.
import * as THREE from 'three';

const MAX_ACTIVE = 10;
let _active = 0;

// Índices de partícula
const WAIST = 0, CHEST = 1, NECK = 2, HEAD = 3, SHL = 4, SHR = 5, ELL = 6, ELR = 7, HAL = 8, HAR = 9,
  HIPL = 10, HIPR = 11, KNL = 12, KNR = 13, ANL = 14, ANR = 15, TOL = 16, TOR = 17, RG = 18, RM = 19;
const N = 20;
const WALL_PARTS = [WAIST, HEAD];
const RADIUS = [0.12, 0.13, 0.07, 0.12, 0.07, 0.07, 0.05, 0.05, 0.045, 0.045, 0.08, 0.08, 0.06, 0.06, 0.05, 0.05, 0.035, 0.035, 0.03, 0.025];

// [a, b, rigidez]: longitud de reposo tomada de la pose inicial
const STICKS = [
  [WAIST, CHEST, 1], [CHEST, NECK, 1], [NECK, HEAD, 1], [SHL, SHR, 1], [SHL, NECK, 1], [SHR, NECK, 1], [SHL, CHEST, 1], [SHR, CHEST, 1],
  [HIPL, HIPR, 1], [HIPL, WAIST, 1], [HIPR, WAIST, 1],
  [SHL, ELL, 1], [ELL, HAL, 1], [SHR, ELR, 1], [ELR, HAR, 1],
  [HIPL, KNL, 1], [KNL, ANL, 1], [ANL, TOL, 1], [HIPR, KNR, 1], [KNR, ANR, 1], [ANR, TOR, 1],
  [KNL, TOL, 0.5], [KNR, TOR, 0.5],
  // refuerzos del tronco (blandos: la columna se puede doblar un poco)
  [SHL, HIPL, 0.45], [SHR, HIPR, 0.45], [SHL, HIPR, 0.35], [SHR, HIPL, 0.35], [CHEST, HIPL, 0.6], [CHEST, HIPR, 0.6],
  [HEAD, CHEST, 0.4], [HEAD, SHL, 0.25], [HEAD, SHR, 0.25],
  [RG, RM, 1],
];
// [a, b, distancia mínima]
const MINS = [
  [HIPL, ANL, 0.26], [HIPR, ANR, 0.26], [SHL, HAL, 0.17], [SHR, HAR, 0.17], [HEAD, WAIST, 0.48],
  [KNL, KNR, 0.12], [ANL, ANR, 0.1], [HAL, CHEST, 0.12], [HAR, CHEST, 0.12], [HEAD, HAL, 0.12], [HEAD, HAR, 0.12],
];

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _fw = new THREE.Vector3();
const _xs = new THREE.Vector3(), _zs = new THREE.Vector3();
const _m = new THREE.Matrix4(), _mr = new THREE.Matrix4(), _q = new THREE.Quaternion();
const _cyl = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const FOOT_FIX = new THREE.Matrix4().makeRotationX(Math.atan2(0.03, 0.17));

export class Ragdoll {
  constructor() {
    this.p = new Float32Array(N * 3);
    this.o = new Float32Array(N * 3);   // posiciones anteriores
    this.g = new Float32Array(N);       // altura del suelo bajo cada partícula
    this.rest = new Float32Array(STICKS.length);
    this.on = false;
    this.asleep = false;
    this.t = 0;
    this.still = 0;
    this.rifleHeld = 0;
    this.rifleRoll = 0;
    this.prevDt = 1 / 60;
  }

  static canStart() { return _active < MAX_ACTIVE; }

  /**
   * Arranca desde la pose actual del rig.
   * @param rig SoldierRig (matrixWorld actualizadas)
   * @param vel velocidad del cuerpo (m/s)
   * @param info {direction?, headshot?, type?, amount?}
   * @param yaw orientación del soldado
   */
  start(rig, vel, info, yaw) {
    if (!this.on || this.asleep) _active++;
    this.on = true; this.asleep = false; this.t = 0; this.still = 0;
    const set = (i, obj, x, y, z) => {
      _v.set(x, y, z).applyMatrix4(obj.matrixWorld);
      this.p[i * 3] = _v.x; this.p[i * 3 + 1] = _v.y; this.p[i * 3 + 2] = _v.z;
    };
    set(WAIST, rig.spine, 0, 0, 0); set(CHEST, rig.spine, 0, 0.3, 0);
    set(NECK, rig.head, 0, 0, 0); set(HEAD, rig.head, 0, 0.12, 0);
    set(SHL, rig.uarmL, 0, 0, 0); set(SHR, rig.uarmR, 0, 0, 0);
    set(ELL, rig.farmL, 0, 0, 0); set(ELR, rig.farmR, 0, 0, 0);
    set(HAL, rig.farmL, 0, -0.29, 0); set(HAR, rig.farmR, 0, -0.29, 0);
    set(HIPL, rig.thighL, 0, 0, 0); set(HIPR, rig.thighR, 0, 0, 0);
    set(KNL, rig.shinL, 0, 0, 0); set(KNR, rig.shinR, 0, 0, 0);
    set(ANL, rig.footL, 0, 0, 0); set(ANR, rig.footR, 0, 0, 0);
    set(TOL, rig.footL, 0, -0.03, -0.17); set(TOR, rig.footR, 0, -0.03, -0.17);
    set(RG, rig.rifle, 0, 0, 0); set(RM, rig.rifle, 0, 0, -0.7);
    for (let s = 0; s < STICKS.length; s++) {
      const [a, b] = STICKS[s];
      this.rest[s] = Math.hypot(this.p[a * 3] - this.p[b * 3], this.p[a * 3 + 1] - this.p[b * 3 + 1], this.p[a * 3 + 2] - this.p[b * 3 + 2]);
    }
    this.gripLen = Math.hypot(this.p[RG * 3] - this.p[HAR * 3], this.p[RG * 3 + 1] - this.p[HAR * 3 + 1], this.p[RG * 3 + 2] - this.p[HAR * 3 + 2]);
    this.rifleHeld = 0.12 + Math.random() * 0.15;
    this.rifleRoll = (Math.random() < 0.5 ? -1 : 1) * (1.1 + Math.random() * 0.5);

    // Velocidades iniciales: la del cuerpo + el impulso del golpe
    const dt = 1 / 60;
    this.prevDt = dt;
    let dx = 0, dz = 0;
    if (info && info.direction) { dx = info.direction.x; dz = info.direction.z; }
    let l = Math.hypot(dx, dz);
    if (l < 1e-3) { dx = Math.sin(yaw); dz = Math.cos(yaw); l = 1; }
    dx /= l; dz /= l;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);    // frente del soldado
    const explosive = info && info.type === 'explosion';
    const push = explosive ? Math.min(9, 2 + (info.amount || 60) / 14) : 0;
    const imp = new Float32Array(N * 3);
    const add = (i, s, up = 0) => { imp[i * 3] += dx * s; imp[i * 3 + 1] += up; imp[i * 3 + 2] += dz * s; };
    if (explosive) {
      for (let i = 0; i < N; i++) {
        add(i, push * (0.8 + Math.random() * 0.4), 2.4 + push * 0.45 + (Math.random() - 0.5) * 1.2);
        imp[i * 3] += (Math.random() - 0.5) * 1.4; imp[i * 3 + 2] += (Math.random() - 0.5) * 1.4;
      }
    } else {
      const hs = info && info.headshot;
      add(HEAD, hs ? 4.2 : 2.2); add(NECK, hs ? 2.8 : 2.2); add(CHEST, hs ? 1.2 : 2.6);
      add(SHL, 1.8); add(SHR, 1.8); add(WAIST, 0.9);
      // las rodillas ceden hacia delante y la cadera cae: el cuerpo se desploma en vez de caer como un tablón
      for (const k of [KNL, KNR]) { imp[k * 3] += fx * 1.1; imp[k * 3 + 2] += fz * 1.1; imp[k * 3 + 1] -= 0.4; }
      imp[WAIST * 3 + 1] -= 1.2; imp[HIPL * 3 + 1] -= 1.0; imp[HIPR * 3 + 1] -= 1.0;
      // giro aleatorio
      const tw = (Math.random() - 0.5) * 1.6;
      imp[SHL * 3] += -fz * tw; imp[SHL * 3 + 2] += fx * tw; imp[SHR * 3] -= -fz * tw; imp[SHR * 3 + 2] -= fx * tw;
    }
    for (let i = 0; i < N; i++) {
      const vx = (vel ? vel.x : 0) + imp[i * 3], vy = (vel ? Math.max(0, vel.y) : 0) + imp[i * 3 + 1], vz = (vel ? vel.z : 0) + imp[i * 3 + 2];
      this.o[i * 3] = this.p[i * 3] - vx * dt;
      this.o[i * 3 + 1] = this.p[i * 3 + 1] - vy * dt;
      this.o[i * 3 + 2] = this.p[i * 3 + 2] - vz * dt;
    }
  }

  stop() {
    if (this.on && !this.asleep) _active--;
    this.on = false; this.asleep = false;
  }

  _sleep() {
    if (!this.asleep) { this.asleep = true; _active--; }
  }

  /** Avanza la simulación. physics: ctx.physics. */
  step(dt, physics) {
    if (!this.on || this.asleep) return;
    dt = Math.min(1 / 30, Math.max(1 / 240, dt));
    this.t += dt;
    const p = this.p, o = this.o, g = this.g;
    // Suelo bajo cada partícula. Solo se consultan las cajas (suelos, tejados, escombros) si el cuerpo está
    // sobre una estructura; en campo abierto basta el terreno (mucho más barato).
    const wx = p[WAIST * 3], wy = p[WAIST * 3 + 1], wz = p[WAIST * 3 + 2];
    const terr = physics.getHeightAt(wx, wz);
    let onStruct = false;
    if (physics.getGroundHeight && (this._structCheck = (this._structCheck || 0) - 1) <= 0) {
      this._structCheck = 4;
      this._onStruct = physics.getGroundHeight(wx, wz, wy + 0.4, 0.5, 0) > terr + 0.05;
    }
    onStruct = !!this._onStruct;
    for (let i = 0; i < N; i++) {
      const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
      const h = onStruct ? physics.getGroundHeight(x, z, y + 0.25, 0.08, 0) : physics.getHeightAt(x, z);
      g[i] = Number.isFinite(h) ? h : terr;
    }
    const sub = dt > 1 / 50 ? 2 : 1;
    const h = dt / sub;
    let maxMove = 0;
    for (let s = 0; s < sub; s++) {
      const k = h / this.prevDt;
      this.prevDt = h;
      for (let i = 0; i < N; i++) {
        const j = i * 3;
        const vx = (p[j] - o[j]) * k * 0.995, vy = (p[j + 1] - o[j + 1]) * k * 0.995, vz = (p[j + 2] - o[j + 2]) * k * 0.995;
        o[j] = p[j]; o[j + 1] = p[j + 1]; o[j + 2] = p[j + 2];
        p[j] += vx; p[j + 1] += vy - 9.81 * h * h; p[j + 2] += vz;
      }
      for (let it = 0; it < 6; it++) {
        this._constraints();
        this._ground(false);
      }
      this._hinges();
      this._ground(true);
    }
    // paredes: tronco y cabeza (cada 2 pasos)
    this._wallTick = !this._wallTick;
    if (this._wallTick) for (const i of WALL_PARTS) {
      const r = RADIUS[i];
      _cyl.set(p[i * 3], p[i * 3 + 1] - r, p[i * 3 + 2]);
      const bx = _cyl.x, bz = _cyl.z;
      physics.resolveCylinder(_cyl, r, r * 2, 0);
      if (_cyl.x !== bx || _cyl.z !== bz) {
        p[i * 3] = _cyl.x; p[i * 3 + 2] = _cyl.z;
        o[i * 3] = p[i * 3]; o[i * 3 + 2] = p[i * 3 + 2];
      }
    }
    for (let i = 0; i < 18; i++) {
      const j = i * 3;
      const m = Math.abs(p[j] - o[j]) + Math.abs(p[j + 1] - o[j + 1]) + Math.abs(p[j + 2] - o[j + 2]);
      if (m > maxMove) maxMove = m;
    }
    if (maxMove < 0.0025 * sub && this.t > 0.6) this.still += dt; else this.still = 0;
    if (this.still > 0.5 || this.t > 7) this._sleep();
  }

  _constraints() {
    const p = this.p;
    for (let s = 0; s < STICKS.length; s++) {
      const [a, b, stiff] = STICKS[s];
      this._dist(a, b, this.rest[s], stiff, 0);
    }
    for (const [a, b, min] of MINS) this._dist(a, b, min, 1, 1);
    // el fusil sigue en la mano un instante y luego cae suelto
    if (this.t < this.rifleHeld) this._dist(HAR, RG, this.gripLen, 0.8, 0, true);
    void p;
  }

  /** mode 0: igualdad; 1: solo distancia mínima. onlyB: mueve solo b. */
  _dist(a, b, L, stiff, mode, onlyB = false) {
    const p = this.p;
    const ax = a * 3, bx = b * 3;
    const dx = p[bx] - p[ax], dy = p[bx + 1] - p[ax + 1], dz = p[bx + 2] - p[ax + 2];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
    if (mode === 1 && d >= L) return;
    const diff = ((d - L) / d) * stiff;
    if (onlyB) {
      p[bx] -= dx * diff; p[bx + 1] -= dy * diff; p[bx + 2] -= dz * diff;
      return;
    }
    const h = diff * 0.5;
    p[ax] += dx * h; p[ax + 1] += dy * h; p[ax + 2] += dz * h;
    p[bx] -= dx * h; p[bx + 1] -= dy * h; p[bx + 2] -= dz * h;
  }

  _ground(friction) {
    const p = this.p, o = this.o, g = this.g;
    for (let i = 0; i < N; i++) {
      const j = i * 3, floor = g[i] + RADIUS[i] * 0.7;
      if (p[j + 1] < floor) {
        p[j + 1] = floor;
        if (friction) {
          // rozamiento: reduce la velocidad horizontal de lo que toca el suelo
          o[j] = p[j] - (p[j] - o[j]) * 0.55;
          o[j + 2] = p[j + 2] - (p[j + 2] - o[j + 2]) * 0.55;
          if (o[j + 1] < p[j + 1]) o[j + 1] = p[j + 1] - (p[j + 1] - o[j + 1]) * 0.3;
        }
      }
    }
  }

  /** Rodillas hacia delante y codos hacia atrás respecto al tronco. */
  _hinges() {
    const p = this.p;
    this._frame(_x, _y, _z);
    _fw.copy(_z).negate();
    const fix = (hip, knee, ankle, dirSign, minOff) => {
      _a.set(p[hip * 3] + p[ankle * 3], p[hip * 3 + 1] + p[ankle * 3 + 1], p[hip * 3 + 2] + p[ankle * 3 + 2]).multiplyScalar(0.5);
      _b.set(p[knee * 3] - _a.x, p[knee * 3 + 1] - _a.y, p[knee * 3 + 2] - _a.z);
      const d = _b.dot(_fw) * dirSign;
      if (d < minOff) {
        const k = (minOff - d) * dirSign;
        p[knee * 3] += _fw.x * k; p[knee * 3 + 1] += _fw.y * k; p[knee * 3 + 2] += _fw.z * k;
      }
    };
    fix(HIPL, KNL, ANL, 1, 0.015); fix(HIPR, KNR, ANR, 1, 0.015);
    fix(SHL, ELL, HAL, -1, -0.04); fix(SHR, ELR, HAR, -1, -0.04);
  }

  /** Ejes del tronco: x (derecha), y (arriba), z (atrás). */
  _frame(x, y, z) {
    const p = this.p;
    x.set(p[HIPR * 3] - p[HIPL * 3] + p[SHR * 3] - p[SHL * 3], p[HIPR * 3 + 1] - p[HIPL * 3 + 1] + p[SHR * 3 + 1] - p[SHL * 3 + 1], p[HIPR * 3 + 2] - p[HIPL * 3 + 2] + p[SHR * 3 + 2] - p[SHL * 3 + 2]).normalize();
    y.set(p[NECK * 3] - p[WAIST * 3], p[NECK * 3 + 1] - p[WAIST * 3 + 1], p[NECK * 3 + 2] - p[WAIST * 3 + 2]).normalize();
    z.crossVectors(x, y).normalize();
    y.crossVectors(z, x);
  }

  _pt(i, out) { return out.set(this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]); }

  /** Posición del cuerpo en el suelo (para reanimar / marcar el cadáver). */
  getRestPosition(out) {
    this._pt(WAIST, out);
    out.y = this.g[WAIST];
    return out;
  }

  /** Escribe las matrixWorld de los huesos del rig a partir de las partículas. */
  writeRig(rig) {
    // pelvis
    this._pt(HIPL, _a); this._pt(HIPR, _b);
    _x.subVectors(_b, _a).normalize();
    _c.addVectors(_a, _b).multiplyScalar(0.5);
    this._pt(WAIST, _v); _y.subVectors(_v, _c).normalize();
    _z.crossVectors(_x, _y).normalize(); _y.crossVectors(_z, _x);
    rig.hips.matrixWorld.makeBasis(_x, _y, _z).setPosition(_c);
    const zP = _w.copy(_z);
    // tronco
    this._pt(SHL, _a); this._pt(SHR, _b);
    _xs.subVectors(_b, _a).normalize();
    this._pt(NECK, _c); this._pt(WAIST, _v);
    _y.subVectors(_c, _v).normalize();
    _zs.crossVectors(_xs, _y).normalize(); _xs.crossVectors(_y, _zs);
    rig.spine.matrixWorld.makeBasis(_xs, _y, _zs).setPosition(_v);
    // cabeza
    this._pt(HEAD, _a);
    _y.subVectors(_a, _c).normalize();
    _z.crossVectors(_xs, _y).normalize(); _x.crossVectors(_y, _z);
    rig.head.matrixWorld.makeBasis(_x, _y, _z).setPosition(_c);
    // extremidades
    const zT = _fw.copy(_zs);
    this._limb(rig.uarmL, SHL, ELL, zT, _xs); this._limb(rig.farmL, ELL, HAL, _lastZ, _xs);
    this._limb(rig.uarmR, SHR, ELR, zT, _xs); this._limb(rig.farmR, ELR, HAR, _lastZ, _xs);
    this._limb(rig.thighL, HIPL, KNL, zP, _xs); this._limb(rig.shinL, KNL, ANL, _lastZ, _xs);
    this._foot(rig.footL, ANL, TOL, _lastX);
    this._limb(rig.thighR, HIPR, KNR, zP, _xs); this._limb(rig.shinR, KNR, ANR, _lastZ, _xs);
    this._foot(rig.footR, ANR, TOR, _lastX);
    // fusil
    this._pt(RG, _a); this._pt(RM, _b);
    _z.subVectors(_a, _b).normalize();
    _x.crossVectors(UP, _z);
    if (_x.lengthSq() < 1e-6) _x.set(1, 0, 0);
    _x.normalize(); _y.crossVectors(_z, _x);
    _m.makeBasis(_x, _y, _z).setPosition(_a);
    _mr.makeRotationZ(this.rifleRoll * Math.min(1, this.t * 1.5));
    rig.rifle.matrixWorld.multiplyMatrices(_m, _mr);
  }

  _limb(obj, a, b, zRef, xFallback) {
    this._pt(a, _a); this._pt(b, _b);
    _y.subVectors(_a, _b).normalize();
    _x.crossVectors(_y, zRef);
    if (_x.lengthSq() < 1e-5) _x.copy(xFallback);
    _x.normalize();
    _z.crossVectors(_x, _y).normalize();
    obj.matrixWorld.makeBasis(_x, _y, _z).setPosition(_a);
    _lastZ.copy(_z); _lastX.copy(_x);
  }

  _foot(obj, a, toe, xRef) {
    this._pt(a, _a); this._pt(toe, _b);
    _z.subVectors(_a, _b).normalize();                 // -adelante
    _x.copy(xRef).addScaledVector(_z, -xRef.dot(_z));
    if (_x.lengthSq() < 1e-5) _x.set(1, 0, 0);
    _x.normalize();
    _y.crossVectors(_z, _x);
    _m.makeBasis(_x, _y, _z).setPosition(_a);
    obj.matrixWorld.multiplyMatrices(_m, FOOT_FIX);
    void _q;
  }
}

const _lastZ = new THREE.Vector3(), _lastX = new THREE.Vector3();
