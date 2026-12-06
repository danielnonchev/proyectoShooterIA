// Derrumbes grandes y raros: el vano del puente de la bandera E y el campanario de la catedral (bandera C).
//
// Red: todo arranca de colisionadores destructibles normales, así que la red ya lo replica por clave
// (Destruction.keyOf): el tramo del puente que agota el fondo de vida, la aguja, los sillares de la torre…
// Cada equipo ejecuta la misma secuencia al ver caer esas piezas; lo que se añade después (escombros con
// colisión, aguja tumbada) es determinista y no es destructible, así que no necesita clave.
//
// Eventos (bus):
//  - 'world:bridgeDestroyed' {position, bounds}           puente caído (sólo se cruza el arroyo por los vados)
//  - 'world:towerCollapsed'  {position, bounds, phase}     phase 1 = cae la aguja, 2 = se derrumba la torre
//  - 'world:navChanged'      {bounds, reason}              zona cuyas colisiones cambiaron (la IA recalcula rutas)
//    bounds = {minX, maxX, minZ, maxZ}
import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';
import { hideInstance } from './masonry.js';
import { aabbFor } from './instancing.js';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const _v = new THREE.Vector3(), _ax = new THREE.Vector3();
const DUST_STONE = [0.62, 0.58, 0.52];
const DUST_WATER = [0.7, 0.72, 0.7];

const idOf = (ref) => ref?.batch?.items?.[ref.index]?.id;

/** Retira una pieza: destructible → Destruction (con escombros, polvo y clave de red); si no, en silencio. */
function breakRef(W, ref, origin, strength = 0.25) {
  const id = idOf(ref);
  const physics = W.physics;
  if (id == null || !physics.getStatic(id)) return false;
  const c = physics.getStatic(id);
  const fx = W.ctx.systems?.effects;
  if (c.destructible && fx?.destroyStatic) { fx.destroyStatic(id, origin, { strength, cause: 'collapse' }); return true; }
  physics.removeStatic(id);
  hideInstance(ref);
  return true;
}

/** Lote de cajas instanciadas oculto hasta el derrumbe (una llamada de dibujo cuando se ve). */
class HiddenBoxes {
  constructor(W, material, name) {
    this.W = W; this.material = material; this.name = name; this.items = []; this.mesh = null;
  }
  add(x, y, z, sx, sy, sz, yaw = 0, pitch = 0, roll = 0, color = 0xffffff) { this.items.push({ x, y, z, sx, sy, sz, yaw, pitch, roll, color }); }
  build() {
    const n = this.items.length;
    if (!n) return;
    const mesh = new THREE.InstancedMesh(this.W.boxGeo, this.material, n);
    const col = new THREE.Color();
    this.items.forEach((it, i) => {
      _e.set(it.pitch, it.yaw, it.roll, 'YXZ'); _q.setFromEuler(_e);
      _m.compose(_p.set(it.x, it.y, it.z), _q, _s.set(it.sx, it.sy, it.sz));
      mesh.setMatrixAt(i, _m);
      mesh.setColorAt(i, col.set(it.color));
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.name = this.name;
    mesh.visible = false;
    this.W.scene.add(mesh);
    this.W.meshes.push(mesh);
    this.mesh = mesh;
  }
  show() { if (this.mesh) this.mesh.visible = true; }
}

/** Añade un colisionador no destructible (escombro) y su cobertura. */
function addRubbleCollider(W, box, cover = 'low') {
  const id = W.physics.addStatic({ box, material: 'rock', destructible: false, health: 1, object: null, userData: { collapseRubble: true } });
  W.colliders.push(id);
  if (cover) W.cover.push({ box, id, kind: cover });
  return id;
}

const boundsOf = (x0, x1, z0, z1) => ({ minX: Math.min(x0, x1), maxX: Math.max(x0, x1), minZ: Math.min(z0, z1), maxZ: Math.max(z0, z1) });

// ───────────────────────────────────────────── Puente ─────────────────────────────────────────────
export class BridgeCollapse {
  /** span: resultado de buildBridge (tramos sobre el cauce con sus referencias de instancia). */
  constructor(W, span) {
    this.W = W;
    this.span = span;
    this.down = false;
    this.t = 0;
    this.steps = [];
    this.wreck = new HiddenBoxes(W, W.mats.concrete, 'bridgeWreck');
    this.colliders = [];
    if (span.segs.length) this._planWreck();
    this.wreck.build();
  }

  get bounds() {
    const s = this.span, br = s.br, a = s.segs[0], b = s.segs[s.segs.length - 1];
    return boundsOf(br.x - br.w / 2 - 2, br.x + br.w / 2 + 2, a.zc - s.segL / 2 - 1, b.zc + s.segL / 2 + 1);
  }

  /** Losas caídas en el cauce: deterministas (semilla fija), calculadas al construir. */
  _planWreck() {
    const W = this.W, H = W.H, s = this.span, br = s.br, segs = s.segs;
    const rand = mulberry32(4711);
    const zN = segs[0].zc - s.segL / 2, zS = segs[segs.length - 1].zc + s.segL / 2;
    const yN = segs[0].y, yS = segs[segs.length - 1].y;
    const tint = (v) => new THREE.Color(0xb4b0a4).multiplyScalar(v).getHex();
    // Losa partida en dos trozos desde cada estribo hasta el lecho
    const slab = (z0, y0, dir, len, yEnd) => {
      // primer trozo: bisagra en el estribo, poco inclinado; segundo: más vertical, hasta el lecho
      const l1 = len * 0.45, l2 = len * 0.6;
      const zm = z0 + dir * l1 * 0.92, ym = y0 - 0.25 - l1 * 0.35;
      const zEnd = zm + dir * l2 * 0.8, yE = Math.max(yEnd, H(br.x, zEnd) + 0.25);
      for (const [za, ya, zb, yb, w] of [[z0, y0 - 0.3, zm, ym, br.w], [zm + dir * 0.15, ym - 0.2, zEnd, yE, br.w * 0.92]]) {
        const L = Math.hypot(zb - za, yb - ya), pitch = dir * Math.atan2(ya - yb, Math.abs(zb - za));
        const roll = (rand() - 0.5) * 0.16, yaw = (rand() - 0.5) * 0.08;
        const xo = (rand() - 0.5) * 0.5;
        this.wreck.add(br.x + xo, (ya + yb) / 2, (za + zb) / 2, w, 0.6, L, yaw, pitch, roll, tint(0.86 + rand() * 0.12));
        // pretil roto que sigue a la losa en un borde
        const side = rand() < 0.5 ? -1 : 1;
        this.wreck.add(br.x + xo + side * (w / 2 - 0.12), (ya + yb) / 2 + 0.45, (za + zb) / 2, 0.24, 0.9, L * (0.4 + rand() * 0.5), yaw, pitch, roll, tint(0.8));
        // colisión: dos escalones bajo la losa (los AABB no se pueden inclinar)
        for (const h of [0, 1]) {
          const z0 = za + (zb - za) * h / 2, z1 = za + (zb - za) * (h + 1) / 2;
          const yc = ya + (yb - ya) * (h + 0.5) / 2, zc = (z0 + z1) / 2;
          const g = Math.min(H(br.x, z0), H(br.x, z1));
          const top = yc + 0.25;
          if (top - g < 0.35) continue;
          this.colliders.push({
            box: new THREE.Box3(new THREE.Vector3(br.x - w / 2 + xo, g - 0.3, Math.min(z0, z1)), new THREE.Vector3(br.x + w / 2 + xo, top, Math.max(z0, z1))),
            cover: top - H(br.x, zc) > 1.1 ? 'high' : 'low',
          });
        }
      }
    };
    const gap = zS - zN;
    slab(zN, yN, 1, gap * 0.48, H(br.x, zN + gap * 0.45) + 0.3);
    slab(zS, yS, -1, gap * 0.48, H(br.x, zS - gap * 0.45) + 0.3);
    // trozos del centro, medio sumergidos
    const zc = (zN + zS) / 2;
    for (let i = 0; i < 6; i++) {
      const x = br.x + (rand() - 0.5) * (br.w + 2), z = zc + (rand() - 0.5) * gap * 0.35;
      const sx = 1.2 + rand() * 1.8, sy = 0.5 + rand() * 0.5, sz = 1.4 + rand() * 1.8;
      const g = H(x, z);
      this.wreck.add(x, g + sy * 0.3, z, sx, sy, sz, rand() * 3, (rand() - 0.5) * 0.6, (rand() - 0.5) * 0.6, tint(0.8 + rand() * 0.15));
      if (i < 3) this.colliders.push({ box: aabbFor(x, g - 0.2, z, 0, Math.min(sx, sz), sy + 0.4, Math.min(sx, sz)), cover: 'low' });
    }
    // pilar central volcado
    const pz = zc + (rand() - 0.5) * 2;
    this.wreck.add(br.x + 2.2, H(br.x + 2.2, pz) + 0.3, pz, 0.7, 0.7, 3.2, 0.3, Math.PI / 2 - 0.3, 0.1, tint(0.75));
  }

  /** Lo llama el onDestroyed de cualquier tramo del vano (local o recibido por red). */
  trigger() {
    if (this.down || !this.span.segs.length) return;
    this.down = true;
    this.t = 0;
    const segs = this.span.segs, n = segs.length, mid = (n - 1) / 2;
    // del centro a los estribos
    for (const seg of segs) this.steps.push({ at: 0.04 + Math.abs(seg.i - segs[0].i - mid) * 0.22, seg });
    const tEnd = 0.04 + Math.ceil(mid) * 0.22;
    this.steps.push({ at: tEnd - 0.1, wreck: true });
    this.steps.push({ at: tEnd + 0.3, done: true });
    this.steps.sort((a, b) => a.at - b.at);
  }

  update(dt) {
    if (!this.down || !this.steps.length) return;
    this.t += dt;
    const W = this.W, br = this.span.br;
    const fx = W.ctx.systems?.effects;
    while (this.steps.length && this.steps[0].at <= this.t) {
      const st = this.steps.shift();
      if (st.seg) {
        const seg = st.seg;
        _v.set(br.x, seg.y + 1.5, seg.zc);
        breakRef(W, seg.deck, _v, 0.18);
        for (const r of seg.parapets) breakRef(W, r, _v, 0.25);
        for (const r of seg.pillars) breakRef(W, r, _v, 0.2);
        // pilar o tablero que caen al agua: polvo y salpicadura
        const g = W.H(br.x, seg.zc);
        fx?.destruction?.dustBurst?.(_v.set(br.x, g + 0.8, seg.zc), 4, DUST_WATER, 10, { rise: 1.6 });
      } else if (st.wreck) {
        this.wreck.show();
        for (const c of this.colliders) addRubbleCollider(W, c.box, c.cover);
        const z = (this.span.segs[0].zc + this.span.segs[this.span.segs.length - 1].zc) / 2;
        fx?.destruction?.dustBurst?.(_v.set(br.x, W.H(br.x, z) + 1, z), 7, DUST_STONE, 16, { rise: 1.2, life: 1.4 });
        W.ctx.systems?.audio?.play?.('collapse', { position: _v.clone(), material: 'concrete', scale: 2.5, force: true });
      } else if (st.done) {
        const z = (this.span.segs[0].zc + this.span.segs[this.span.segs.length - 1].zc) / 2;
        const pos = new THREE.Vector3(br.x, W.H(br.x, z), z);
        const bounds = this.bounds;
        W.onCollapse?.(bounds);
        W.ctx.bus.emit('world:bridgeDestroyed', { position: pos, bounds });
        W.ctx.bus.emit('world:navChanged', { bounds, reason: 'bridge' });
      }
    }
  }
}

// ───────────────────────────────────────────── Campanario ─────────────────────────────────────────────
const PHASE1_LOSS = 0.15; // fracción de sillares bajos perdidos para que caiga la aguja
const PHASE2_LOSS = 0.32; // … y para que se derrumbe la torre
const BAND = 6.5;         // altura (sobre el suelo de la catedral) de la franja que sostiene la torre

export class TowerCollapse {
  /** T: W.cathedralTower (muros de la torre norte, aguja, piezas del campanario, caída). */
  constructor(W, T) {
    this.W = W;
    this.T = T;
    this.phase = 0;        // 0 en pie · 1 aguja caída o cayendo · 2 derrumbándose · 3 caída
    this.dirty = false;
    this.t = 0;
    this.steps = [];
    this.anim = null;      // animación de la aguja
    const d = T.fall, l = Math.hypot(d.x, d.z);
    this.dir = { x: d.x / l, z: d.z / l };
    // Sillares que sostienen la torre (franja baja)
    this.lower = [];
    for (const w of T.walls) for (let j = 0; j < w.nv; j++) {
      const yc = (w.ys[j] + w.ys[j + 1]) / 2;
      if (yc > T.yF + BAND) continue;
      for (let i = 0; i < w.nu; i++) { const k = w.idx(i, j); if (w.alive[k]) this.lower.push({ w, k }); }
    }
    this.box = new THREE.Box3(new THREE.Vector3(T.x - T.half - 1, -1e3, T.z - T.half - 1), new THREE.Vector3(T.x + T.half + 1, 1e3, T.z + T.half + 1));
    this.heap = new HiddenBoxes(W, W.mats.stone, 'towerRubble');
    this.heapColliders = [];
    this.spireColliders = [];
    this._planHeap();
    this.heap.build();
  }

  get bounds() {
    const T = this.T, d = this.dir, L = 22;
    return boundsOf(T.x - T.half - 3, T.x + d.x * L, T.z - T.half - 5 + Math.min(0, d.z * L), T.z + T.half + 5 + Math.max(0, d.z * L));
  }

  /** Montón de sillares hacia la plaza y dentro del muñón (determinista). */
  _planHeap() {
    const W = this.W, T = this.T, H = W.H, d = this.dir;
    const rand = mulberry32(1888);
    const px = -d.z, pz = d.x; // lateral
    const tint = (v) => new THREE.Color(0xf0e8d8).multiplyScalar(v).getHex();
    const prof = (s) => (s < 0 ? 2.6 : s < 5 ? 2.6 - s * 0.12 : Math.max(0.5, 2.0 - (s - 5) * 0.22));
    for (let i = 0; i < 120; i++) {
      const s = -T.half + rand() * (T.half + 12), wmax = s < T.half ? T.half + 0.5 : 4.2 - (s - T.half) * 0.18;
      const lat = (rand() * 2 - 1) * wmax * (0.4 + 0.6 * rand());
      const x = T.x + d.x * s + px * lat, z = T.z + d.z * s + pz * lat;
      const top = prof(s) * (1 - Math.pow(Math.abs(lat) / (wmax + 0.5), 2));
      const g = s < T.half - 0.5 ? T.yF : H(x, z);
      const sz = 0.5 + rand() * 0.9;
      this.heap.add(x, g + rand() * Math.max(0.2, top) - 0.1, z, sz * (1 + rand() * 0.8), sz * (0.55 + rand() * 0.4), sz * (0.8 + rand() * 0.5),
        rand() * 6.28, (rand() - 0.5) * 0.9, (rand() - 0.5) * 0.9, tint(0.78 + rand() * 0.2));
    }
    // colisión: tres tramos del montón (cada vez más bajos) y el relleno del muñón
    for (const [s0, s1, h, w] of [[T.half - 0.5, T.half + 4, 2.3, 6.4], [T.half + 4, T.half + 8, 1.6, 5.4], [T.half + 8, T.half + 11.5, 0.9, 4.2]]) {
      const cx = T.x + d.x * (s0 + s1) / 2, cz = T.z + d.z * (s0 + s1) / 2;
      const g = H(cx, cz);
      const yaw = Math.atan2(-d.z, d.x);
      this.heapColliders.push({ box: aabbFor(cx, g - 0.3, cz, Math.round(yaw / (Math.PI / 2)) * (Math.PI / 2), s1 - s0, h + 0.3, w, (h + 0.3) / 2), cover: h > 1.4 ? 'high' : 'low' });
    }
    this.heapColliders.push({ box: new THREE.Box3(new THREE.Vector3(T.x - T.half + 1, T.yF - 0.2, T.z - T.half + 1), new THREE.Vector3(T.x + T.half - 1, T.yF + 2.4, T.z + T.half - 1)), cover: null });
  }

  /** Aviso de 'destructible:destroyed': si es un sillar de la torre, recalcular su integridad. */
  onDestroyed(position) {
    if (this.phase >= 2 || !position) return;
    if (this.box.containsPoint(position)) this.dirty = true;
  }

  /** Fracción de sillares bajos perdidos (0..1). */
  loss() {
    if (!this.lower.length) return 0;
    let alive = 0;
    for (const c of this.lower) if (c.w.alive[c.k]) alive++;
    return 1 - alive / this.lower.length;
  }

  /** La aguja se ha roto (por daño directo, por perder los sillares de coronación o por la fase 1). */
  spireHit() {
    if (this.anim || !this.T.spire) return;
    if (this.phase < 1) this.phase = 1;
    this._startSpireFall();
    this.W.ctx.bus.emit('world:towerCollapsed', { position: new THREE.Vector3(this.T.x, this.T.yTop, this.T.z), bounds: this.bounds, phase: 1 });
  }

  _startSpireFall() {
    const sp = this.T.spire, g = sp.group, T = this.T, d = this.dir, H = this.W.H;
    // pose final: tumbada hacia la plaza, algo hundida (aplasta lo que pilla), con un giro lateral
    const land = T.half + 2.5;
    const ex = T.x + d.x * land, ez = T.z + d.z * land;
    const endY = H(ex, ez) + 1.0;
    this.anim = {
      t: 0, T1: 1.1, T2: 2.0, start: g.position.clone(), end: new THREE.Vector3(ex, endY, ez),
      hinge: new THREE.Vector3(T.x + d.x * T.half, T.yTop, T.z + d.z * T.half),
      thEnd: Math.PI / 2 + 0.16, landed: false,
    };
    _ax.set(d.z, 0, -d.x).normalize();
    this.anim.axis = _ax.clone();
  }

  _poseSpire(th, origin) {
    const g = this.T.spire.group;
    g.quaternion.setFromAxisAngle(this.anim.axis, th);
    g.position.copy(origin);
    g.updateMatrixWorld(true);
  }

  _updateSpire(dt) {
    const a = this.anim;
    if (!a || a.landed) return;
    a.t += dt;
    const g = this.T.spire.group;
    if (a.t < a.T1) {
      // vuelco sobre el borde de la torre
      const u = a.t / a.T1, th = 0.7 * u * u;
      _v.copy(a.start).sub(a.hinge).applyAxisAngle(a.axis, th).add(a.hinge);
      this._poseSpire(th, _v);
      return;
    }
    // caída libre hasta el suelo de la plaza
    const u = Math.min(1, (a.t - a.T1) / (a.T2 - a.T1));
    const th = 0.7 + (a.thEnd - 0.7) * (u * (0.6 + 0.4 * u));
    _v.copy(a.start).sub(a.hinge).applyAxisAngle(a.axis, 0.7).add(a.hinge); // pose al soltarse
    const ox = _v.x + (a.end.x - _v.x) * u, oz = _v.z + (a.end.z - _v.z) * u;
    const oy = _v.y + (a.end.y - _v.y) * (u * u);
    this._poseSpire(th, _p.set(ox, oy, oz));
    if (u >= 1) {
      a.landed = true;
      this._spireLanded();
      void g;
    }
  }

  _spireLanded() {
    const W = this.W, T = this.T, d = this.dir, sp = T.spire, a = this.anim;
    const fx = W.ctx.systems?.effects;
    // colisión: tres cajas a lo largo de la aguja tumbada (cada vez más bajas hacia la punta)
    const g0 = a.end;
    const segs = [[0, 3.2, 3.1, 2.6], [3.2, 8.5, 2.3, 2.0], [8.5, sp.hS + 1, 1.3, 1.1]];
    for (const [s0, s1, h, r] of segs) {
      const cx = g0.x + d.x * (s0 + s1) / 2, cz = g0.z + d.z * (s0 + s1) / 2;
      const gy = W.H(cx, cz);
      const yaw = Math.round(Math.atan2(-d.z, d.x) / (Math.PI / 2)) * (Math.PI / 2);
      const box = aabbFor(cx, gy - 0.3, cz, yaw, s1 - s0, h + 0.3, r * 2, (h + 0.3) / 2);
      this.spireColliders.push(addRubbleCollider(W, box, h > 1.4 ? 'high' : 'low'));
    }
    // golpe contra el suelo: polvo, cascotes, sacudida y estruendo
    for (const s of [1.5, 6, 11]) {
      _v.set(g0.x + d.x * s, W.H(g0.x + d.x * s, g0.z + d.z * s) + 0.8, g0.z + d.z * s);
      fx?.destruction?.dustBurst?.(_v, 4.5, DUST_STONE, 14, { rise: 1.3, life: 1.3 });
    }
    _v.set(g0.x + d.x * 5, g0.y, g0.z + d.z * 5);
    W.ctx.systems?.audio?.play?.('collapse', { position: _v.clone(), material: 'rock', scale: 2.5, force: true });
    const cam = W.ctx.camera;
    if (cam) {
      const dist = cam.position.distanceTo(_v);
      if (dist < 70) W.ctx.systems?.player?.addCameraShake?.(Math.min(0.7, 18 / Math.max(10, dist)), 0.8);
    }
    const bounds = boundsOf(g0.x - 3, g0.x + d.x * (sp.hS + 2), g0.z - 3 + Math.min(0, d.z * sp.hS), g0.z + 3 + Math.max(0, d.z * sp.hS));
    W.onCollapse?.(bounds);
    W.ctx.bus.emit('world:navChanged', { bounds, reason: 'spire' });
  }

  /** Fase 2: la torre se viene abajo de arriba abajo, deja un muñón irregular y un montón en la plaza. */
  _startCollapse() {
    if (this.phase >= 2) return;
    this.phase = 2;
    const W = this.W, T = this.T, d = this.dir;
    const rand = mulberry32(2024);
    const fx = W.ctx.systems?.effects;
    const delay = this.anim && !this.anim.landed ? Math.max(0, this.anim.T2 - this.anim.t) + 0.3 : 0.05;
    this.t = 0;
    // corte irregular del muñón por columna
    const cells = [];
    let yStump = Infinity;
    for (const w of T.walls) {
      for (let i = 0; i < w.nu; i++) {
        const yCut = T.yF + 4.8 + rand() * 3.2;
        yStump = Math.min(yStump, yCut);
        for (let j = 0; j < w.nv; j++) {
          const k = w.idx(i, j), yc = (w.ys[j] + w.ys[j + 1]) / 2;
          if (yc > yCut && w.alive[k]) cells.push({ w, k, y: yc });
        }
      }
    }
    cells.sort((a, b) => b.y - a.y);
    const yTop = cells.length ? cells[0].y : T.yF + 8;
    const dur = 1.7;
    for (const c of cells) {
      const f = (yTop - c.y) / Math.max(1, yTop - yStump);
      this.steps.push({ at: delay + f * dur, cell: c });
    }
    // escalera, forjado, vigas y campana del campanario: lo que queda por encima del muñón
    for (const ref of T.belfry) {
      const it = ref.batch.items[ref.index];
      if (!it || it.y < yStump - 1.2) continue;
      const f = (yTop - it.y) / Math.max(1, yTop - yStump);
      this.steps.push({ at: delay + Math.max(0, Math.min(1, f)) * dur, ref });
    }
    this.steps.push({ at: delay + dur * 0.45, heap: true });
    this.steps.push({ at: delay + dur + 0.4, done: true });
    this.steps.sort((a, b) => a.at - b.at);
    // la aguja, si seguía en su sitio, cae primero
    const sp = T.spire;
    if (sp && !this.anim) {
      const id = sp.piece.id;
      if (id != null && W.physics.getStatic(id) && fx?.destroyStatic) fx.destroyStatic(id, _v.set(T.x - d.x * 3, T.yTop, T.z - d.z * 3), { strength: 0.2, cause: 'collapse' });
      else this.spireHit();
    }
    this._yStump = yStump;
  }

  update(dt) {
    this._updateSpire(dt);
    if (this.dirty && this.phase < 2) {
      this.dirty = false;
      const loss = this.loss();
      if (loss >= PHASE2_LOSS) this._startCollapse();
      else if (loss >= PHASE1_LOSS && this.phase < 1 && this.T.spire) {
        const id = this.T.spire.piece.id, fx = this.W.ctx.systems?.effects;
        if (id != null && this.W.physics.getStatic(id) && fx?.destroyStatic) fx.destroyStatic(id, _v.set(this.T.x, this.T.yTop, this.T.z), { strength: 0.2, cause: 'collapse' });
        else this.spireHit();
      }
    }
    if (this.phase !== 2 || !this.steps.length) return;
    this.t += dt;
    const W = this.W, T = this.T, d = this.dir;
    const fx = W.ctx.systems?.effects;
    let budget = 40; // como mucho 40 piezas por frame
    while (this.steps.length && this.steps[0].at <= this.t && budget-- > 0) {
      const st = this.steps.shift();
      if (st.cell) {
        const { w, k } = st.cell;
        const it = w.items[k];
        if (it?.id != null && W.physics.getStatic(it.id) && fx?.destroyStatic) {
          // origen detrás de la torre: los cascotes salen despedidos hacia la plaza
          fx.destroyStatic(it.id, _v.set(it.x - d.x * 4, it.y + 0.5, it.z - d.z * 4), { strength: 0.32, cause: 'collapse' });
        } else W.masonry.cellGone(w, k);
      } else if (st.ref) {
        breakRef(W, st.ref, _v.set(T.x, st.ref.batch.items[st.ref.index]?.y ?? T.yF, T.z), 0.2);
        if (st.ref.batch.mesh && idOf(st.ref) == null) hideInstance(st.ref); // adornos sin colisión
      } else if (st.heap) {
        this.heap.show();
        for (const c of this.heapColliders) addRubbleCollider(W, c.box, c.cover);
        for (const s of [0, 4, 8, 12]) {
          const x = T.x + d.x * s, z = T.z + d.z * s;
          fx?.destruction?.dustBurst?.(_v.set(x, W.H(x, z) + 1.5, z), 6, DUST_STONE, 18, { rise: 1.5, life: 1.5, spread: 2.4 });
        }
        _v.set(T.x + d.x * 5, T.yF + 2, T.z + d.z * 5);
        W.ctx.systems?.audio?.play?.('collapse', { position: _v.clone(), material: 'rock', scale: 2.5, force: true });
        const cam = W.ctx.camera;
        if (cam) {
          const dist = cam.position.distanceTo(_v);
          if (dist < 90) W.ctx.systems?.player?.addCameraShake?.(Math.min(0.9, 25 / Math.max(12, dist)), 1.2);
        }
      } else if (st.done) {
        this.phase = 3;
        const bounds = this.bounds;
        W.onCollapse?.(bounds);
        W.ctx.bus.emit('world:towerCollapsed', { position: new THREE.Vector3(T.x, T.yF, T.z), bounds, phase: 2 });
        W.ctx.bus.emit('world:navChanged', { bounds, reason: 'tower' });
      }
    }
  }
}
