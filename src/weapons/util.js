// Utilidades del sistema de armas: muelles, easing, construcción y fusión de geometrías.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
export const smoother = (t) => { t = clamp(t, 0, 1); return t * t * t * (t * (t * 6 - 15) + 10); };
/** Progreso suavizado de t dentro del tramo [a, b]. */
export const seg = (t, a, b) => smooth((t - a) / (b - a));
export const easeOutCubic = (t) => { t = clamp(t, 0, 1); return 1 - (1 - t) ** 3; };
export const easeInCubic = (t) => { t = clamp(t, 0, 1); return t * t * t; };
export const randRange = (a, b) => a + Math.random() * (b - a);
/** Aproximación gaussiana barata en [-1, 1]. */
export const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;

/** Muelle amortiguado sobre un Vector3 (integración semiimplícita con subpasos). */
export class SpringV3 {
  constructor(stiffness = 200, damping = 18) {
    this.k = stiffness;
    this.d = damping;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.target = new THREE.Vector3();
  }
  impulse(x, y, z) { this.vel.x += x; this.vel.y += y; this.vel.z += z; }
  update(dt) {
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / steps;
    const p = this.pos, v = this.vel, t = this.target, k = this.k, d = this.d;
    for (let i = 0; i < steps; i++) {
      v.x += ((t.x - p.x) * k - v.x * d) * h;
      v.y += ((t.y - p.y) * k - v.y * d) * h;
      v.z += ((t.z - p.z) * k - v.z * d) * h;
      p.x += v.x * h; p.y += v.y * h; p.z += v.z * h;
    }
    return p;
  }
  reset() { this.pos.set(0, 0, 0); this.vel.set(0, 0, 0); this.target.set(0, 0, 0); }
}

/** Muelle escalar. */
export class Spring1 {
  constructor(stiffness = 120, damping = 16, value = 0) {
    this.k = stiffness; this.d = damping; this.x = value; this.v = 0; this.target = value;
  }
  update(dt) {
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      this.v += ((this.target - this.x) * this.k - this.v * this.d) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

/** Quaternion a partir de los ejes deseados: `yAxis` exacto y `zHint` ortogonalizado (X = Y × Z). */
export function basisQuat(yAxis, zHint, out = new THREE.Quaternion()) {
  const y = new THREE.Vector3().copy(yAxis).normalize();
  const z = new THREE.Vector3().copy(zHint);
  z.addScaledVector(y, -z.dot(y)).normalize();
  const x = new THREE.Vector3().crossVectors(y, z).normalize();
  const m = new THREE.Matrix4().makeBasis(x, y, z);
  return out.setFromRotationMatrix(m);
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

/** Prepara una geometría para fusionarla: no indexada y solo con position/normal/uv. */
function normalizeGeo(g, uvScale = 1) {
  let geo = g.index ? g.toNonIndexed() : g;
  if (geo === g) geo = g.clone();
  for (const name of Object.keys(geo.attributes)) {
    if (name !== 'position' && name !== 'normal' && name !== 'uv') geo.deleteAttribute(name);
  }
  if (!geo.attributes.normal) geo.computeVertexNormals();
  if (!geo.attributes.uv) {
    const n = geo.attributes.position.count;
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  } else if (uvScale !== 1) {
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * uvScale, uv.getY(i) * uvScale);
  }
  geo.clearGroups();
  return geo;
}

/** Invierte el orden de los triángulos (tras un espejo en X) de una geometría no indexada. */
export function flipWinding(geo) {
  for (const name of ['position', 'normal', 'uv']) {
    const a = geo.attributes[name];
    if (!a) continue;
    const s = a.itemSize, arr = a.array;
    for (let i = 0; i < a.count; i += 3) {
      for (let c = 0; c < s; c++) {
        const i1 = (i + 1) * s + c, i2 = (i + 2) * s + c;
        const t = arr[i1]; arr[i1] = arr[i2]; arr[i2] = t;
      }
    }
    a.needsUpdate = true;
  }
  return geo;
}

/**
 * Acumula piezas (geometría + material + transformación) y las fusiona en una malla por material.
 * Todas las coordenadas en metros, espacio local del arma (x derecha, y arriba, -z adelante).
 */
export class PartBuilder {
  constructor() { this.byMat = new Map(); }

  /** Añade una geometría. `rot` = [rx, ry, rz] (Euler XYZ), `scale` = [sx, sy, sz]. */
  add(geo, mat, pos = [0, 0, 0], rot = null, scale = null, uvScale = 1) {
    const g = normalizeGeo(geo, uvScale);
    _p.set(pos[0], pos[1], pos[2]);
    if (rot) _q.setFromEuler(_e.set(rot[0], rot[1], rot[2])); else _q.identity();
    if (scale) _s.set(scale[0], scale[1], scale[2]); else _s.set(1, 1, 1);
    _m.compose(_p, _q, _s);
    g.applyMatrix4(_m);
    if (scale && scale[0] * scale[1] * scale[2] < 0) flipWinding(g);
    if (!this.byMat.has(mat)) this.byMat.set(mat, []);
    this.byMat.get(mat).push(g);
    geo.dispose?.();
    return this;
  }

  /** Añade con un quaternion ya calculado. */
  addQ(geo, mat, pos, quat, scale = null, uvScale = 1) {
    const g = normalizeGeo(geo, uvScale);
    _p.set(pos[0], pos[1], pos[2]);
    if (scale) _s.set(scale[0], scale[1], scale[2]); else _s.set(1, 1, 1);
    _m.compose(_p, quat, _s);
    g.applyMatrix4(_m);
    if (!this.byMat.has(mat)) this.byMat.set(mat, []);
    this.byMat.get(mat).push(g);
    return this;
  }

  // ── Primitivas ──
  box(mat, w, h, d, x, y, z, rot = null) {
    // Aristas ligeramente redondeadas: en primera persona las aristas vivas se ven como cajas de plástico.
    const m = Math.min(w, h, d);
    if (m < 0.003) return this.add(new THREE.BoxGeometry(w, h, d), mat, [x, y, z], rot, null, 1);
    const r = Math.min(0.0016, m * 0.22);
    return this.add(new RoundedBoxGeometry(w, h, d, 1, r), mat, [x, y, z], rot, null, 1);
  }
  rbox(mat, w, h, d, r, x, y, z, rot = null, seg = 2) {
    const rr = Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4);
    return this.add(new RoundedBoxGeometry(w, h, d, seg, Math.max(rr, 1e-4)), mat, [x, y, z], rot);
  }
  /** Cilindro a lo largo del eje Z (adelante = -Z). rFront = radio del extremo delantero. */
  cylZ(mat, rFront, rBack, len, x, y, zCenter, segs = 16, open = false) {
    // CylinderGeometry: radiusTop en +Y. Rotando -90° en X, +Y pasa a -Z (adelante).
    return this.add(new THREE.CylinderGeometry(rFront, rBack, len, segs, 1, open), mat, [x, y, zCenter], [-Math.PI / 2, 0, 0]);
  }
  /** Cilindro a lo largo de X. */
  cylX(mat, r, len, x, y, z, segs = 12) {
    return this.add(new THREE.CylinderGeometry(r, r, len, segs), mat, [x, y, z], [0, 0, Math.PI / 2]);
  }
  /** Cilindro a lo largo de Y. */
  cylY(mat, rTop, rBot, len, x, y, z, segs = 12, rot = null) {
    return this.add(new THREE.CylinderGeometry(rTop, rBot, len, segs), mat, [x, y, z], rot);
  }
  /** Cilindro entre dos puntos. */
  cylBetween(mat, r, a, b, segs = 8, r2 = r) {
    const A = new THREE.Vector3(...a), Bv = new THREE.Vector3(...b);
    const dir = new THREE.Vector3().subVectors(Bv, A);
    const len = dir.length();
    const q = new THREE.Quaternion().setFromUnitVectors(_up, dir.normalize());
    const mid = A.add(Bv).multiplyScalar(0.5);
    return this.addQ(new THREE.CylinderGeometry(r2, r, len, segs), mat, [mid.x, mid.y, mid.z], q);
  }
  sphere(mat, r, x, y, z, scale = null, ws = 12, hs = 8) {
    return this.add(new THREE.SphereGeometry(r, ws, hs), mat, [x, y, z], null, scale);
  }
  torusZ(mat, R, tube, x, y, z, rs = 8, ts = 20) {
    return this.add(new THREE.TorusGeometry(R, tube, rs, ts), mat, [x, y, z]);
  }
  /**
   * Perfil lateral extruido. `pts` = [[f, y], ...] con f = distancia hacia delante (f = -z).
   * Se extruye a lo ancho (X) centrado en `x`.
   */
  side(mat, pts, width, x = 0, bevel = 0.0025, curveSegs = 4) {
    const shape = new THREE.Shape();
    shape.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
    shape.closePath();
    const bw = Math.max(0.0005, width - bevel * 2);
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: bw, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * 0.8,
      bevelSegments: 3, curveSegments: curveSegs,
    });
    geo.translate(0, 0, -bw / 2);
    // shape.x (f) → -z ; extrusión (z) → x
    geo.rotateY(Math.PI / 2);
    return this.add(geo, mat, [x, 0, 0], null, null, 12);
  }
  /** Torno alrededor del eje Z: perfil [[r, f], ...] (f = adelante). */
  latheZ(mat, prof, x, y, z, segs = 20) {
    const pts = prof.map(([r, f]) => new THREE.Vector2(Math.max(r, 1e-5), f));
    const geo = new THREE.LatheGeometry(pts, segs);
    // Lathe gira alrededor de +Y; rotando -90° en X, +Y pasa a -Z.
    return this.add(geo, mat, [x, y, z], [-Math.PI / 2, 0, 0]);
  }
  /** Serie de cajas (dientes de rail, estrías...). */
  repeat(n, fn) { for (let i = 0; i < n; i++) fn(i); return this; }

  /** Construye las mallas fusionadas y las añade a `parent`. */
  build(parent, { castShadow = false, receiveShadow = false, renderOrder = 0 } = {}) {
    const meshes = [];
    for (const [mat, list] of this.byMat) {
      const merged = list.length === 1 ? list[0] : mergeGeometries(list, false);
      for (const g of list) if (g !== merged) g.dispose();
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      mesh.renderOrder = renderOrder;
      parent.add(mesh);
      meshes.push(mesh);
    }
    this.byMat.clear();
    return meshes;
  }
}

/** Crea un Group en `parent` con su propio PartBuilder; devuelve { group, b, done() }. */
export function makePart(parent, name, pos = [0, 0, 0]) {
  const group = new THREE.Group();
  group.name = name;
  group.position.set(pos[0], pos[1], pos[2]);
  parent.add(group);
  const b = new PartBuilder();
  return { group, b, done: (opts) => b.build(group, opts) };
}

/** Pool simple de objetos reutilizables. */
export class Pool {
  constructor(create, size) {
    this.items = [];
    for (let i = 0; i < size; i++) this.items.push(create(i));
    this.cursor = 0;
  }
  /** Devuelve un objeto libre (o recicla el más antiguo). */
  acquire() {
    const n = this.items.length;
    for (let i = 0; i < n; i++) {
      const it = this.items[(this.cursor + i) % n];
      if (!it.active) { this.cursor = (this.cursor + i + 1) % n; return it; }
    }
    const it = this.items[this.cursor];
    this.cursor = (this.cursor + 1) % n;
    return it;
  }
}
