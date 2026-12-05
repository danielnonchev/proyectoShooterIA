// Mundo de colisiones ligero y rápido, compartido por todos los sistemas.
//  - Terreno: función de altura registrada por WorldSystem (setHeightProvider).
//  - Estáticos: cajas alineadas a ejes (AABB) en una rejilla espacial XZ (edificios, muros, rocas, sacos...).
//    Pueden ser destructibles: EffectsSystem los elimina con removeStatic(id).
//  - Entidades: cilindro vertical (cuerpo) + esfera (cabeza), o entity.raycast() si la entidad lo define.
// Ver ARCHITECTURE.md §4 para la API completa.
import * as THREE from 'three';

const CELL = 8;
const _v = new THREE.Vector3();
const _box = new THREE.Box3();

function cellKey(ix, iz) { return (ix + 32768) * 65536 + (iz + 32768); }

export class PhysicsWorld {
  constructor(bus) {
    this.bus = bus;
    this.entities = null;          // EntityManager (lo asigna main.js)
    this.statics = new Map();      // id -> collider
    this.grid = new Map();         // cellKey -> Set<collider>
    this.gravity = -9.81;
    this.bounds = { minX: -200, maxX: 200, minZ: -200, maxZ: 200 };
    this._nextId = 1;
    this._stamp = 0;
    this._heightFn = () => 0;
    this._surfaceFn = () => 'dirt';
    this.maxTerrainHeight = 0;
  }

  // ───────────── Terreno ─────────────
  /** fn(x,z) -> altura Y del terreno. maxHeight acelera los raycasts. */
  setHeightProvider(fn, maxHeight = 100) { this._heightFn = fn; this.maxTerrainHeight = maxHeight; }
  getHeightAt(x, z) { return this._heightFn(x, z); }

  getNormalAt(x, z, target = new THREE.Vector3()) {
    const e = 0.5, h = this._heightFn;
    return target.set(h(x - e, z) - h(x + e, z), 2 * e, h(x, z - e) - h(x, z + e)).normalize();
  }

  /** fn(x,z) -> 'grass'|'dirt'|'mud'|'rock'|'sand'|'asphalt'... */
  setSurfaceProvider(fn) { this._surfaceFn = fn; }
  getSurfaceAt(x, z) { return this._surfaceFn(x, z); }

  setBounds(minX, maxX, minZ, maxZ) { this.bounds = { minX, maxX, minZ, maxZ }; }

  clampToBounds(pos, margin = 1) {
    const b = this.bounds;
    pos.x = Math.min(b.maxX - margin, Math.max(b.minX + margin, pos.x));
    pos.z = Math.min(b.maxZ - margin, Math.max(b.minZ + margin, pos.z));
    return pos;
  }

  // ───────────── Estáticos (AABB) ─────────────
  /**
   * Registra un colisionador estático.
   * @param {{box:THREE.Box3, material?:string, destructible?:boolean, health?:number,
   *          object?:THREE.Object3D, userData?:object}} desc
   * @returns {number} id
   */
  addStatic(desc) {
    const c = {
      id: this._nextId++,
      box: desc.box.clone(),
      material: desc.material || 'concrete',
      destructible: !!desc.destructible,
      health: desc.health ?? 100,
      object: desc.object || null,
      userData: desc.userData || {},
      _stamp: 0,
      _cells: [],
    };
    this._insert(c);
    this.statics.set(c.id, c);
    return c.id;
  }

  removeStatic(id) {
    const c = this.statics.get(id);
    if (!c) return null;
    this._unlink(c);
    this.statics.delete(id);
    this.bus.emit('physics:staticRemoved', { id, collider: c });
    return c;
  }

  /** Cambia la caja de un estático (p.ej. muro parcialmente derruido). */
  updateStatic(id, box) {
    const c = this.statics.get(id);
    if (!c) return;
    this._unlink(c);
    c.box.copy(box);
    this._insert(c);
  }

  getStatic(id) { return this.statics.get(id) || null; }

  _insert(c) {
    const b = c.box;
    const x0 = Math.floor(b.min.x / CELL), x1 = Math.floor(b.max.x / CELL);
    const z0 = Math.floor(b.min.z / CELL), z1 = Math.floor(b.max.z / CELL);
    c._cells.length = 0;
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const k = cellKey(ix, iz);
        let set = this.grid.get(k);
        if (!set) { set = new Set(); this.grid.set(k, set); }
        set.add(c);
        c._cells.push(k);
      }
    }
  }

  _unlink(c) {
    for (const k of c._cells) { const s = this.grid.get(k); if (s) s.delete(c); }
    c._cells.length = 0;
  }

  /** Estáticos cuya caja intersecta `box`. */
  queryBox(box, out = []) {
    const stamp = ++this._stamp;
    const x0 = Math.floor(box.min.x / CELL), x1 = Math.floor(box.max.x / CELL);
    const z0 = Math.floor(box.min.z / CELL), z1 = Math.floor(box.max.z / CELL);
    for (let ix = x0; ix <= x1; ix++) {
      for (let iz = z0; iz <= z1; iz++) {
        const set = this.grid.get(cellKey(ix, iz));
        if (!set) continue;
        for (const c of set) {
          if (c._stamp === stamp) continue;
          c._stamp = stamp;
          if (c.box.intersectsBox(box)) out.push(c);
        }
      }
    }
    return out;
  }

  /** Estáticos que tocan una esfera. */
  querySphere(center, radius, out = []) {
    _box.min.set(center.x - radius, center.y - radius, center.z - radius);
    _box.max.set(center.x + radius, center.y + radius, center.z + radius);
    const tmp = this.queryBox(_box, []);
    for (const c of tmp) {
      c.box.clampPoint(center, _v);
      if (_v.distanceToSquared(center) <= radius * radius) out.push(c);
    }
    return out;
  }

  /** ¿Está el punto dentro de algún estático? */
  isInsideStatic(p) {
    _box.min.copy(p); _box.max.copy(p);
    for (const c of this.queryBox(_box, [])) if (c.box.containsPoint(p)) return c;
    return null;
  }

  // ───────────── Raycast ─────────────
  /**
   * Lanza un rayo contra terreno, estáticos y entidades.
   * @param {THREE.Vector3} origin
   * @param {THREE.Vector3} dir  NORMALIZADO
   * @param {number} maxDist
   * @param {{terrain?:boolean, statics?:boolean, entities?:boolean, ignore?:object|object[], filter?:(collider)=>boolean}} opts
   * @returns {null | {distance, point:Vector3, normal:Vector3, type:'terrain'|'static'|'entity',
   *                   surface:string, collider?, entity?, headshot?:boolean, object?:Object3D}}
   */
  raycast(origin, dir, maxDist = 1000, opts = {}) {
    let best = null;
    let limit = maxDist;
    if (opts.statics !== false) {
      const h = this._raycastStatics(origin, dir, limit, opts.filter);
      if (h) { best = h; limit = h.distance; }
    }
    if (opts.terrain !== false) {
      const h = this._raycastTerrain(origin, dir, limit);
      if (h) { best = h; limit = h.distance; }
    }
    if (opts.entities !== false && this.entities) {
      const ignore = opts.ignore;
      for (const e of this.entities.list) {
        if (!e.alive) continue;
        if (ignore && (ignore === e || (Array.isArray(ignore) && ignore.includes(e)))) continue;
        const h = e.raycast ? e.raycast(origin, dir, limit) : this._raycastEntity(e, origin, dir, limit);
        if (h && h.distance < limit) {
          limit = h.distance;
          best = {
            distance: h.distance, point: h.point, normal: h.normal, type: 'entity',
            surface: 'flesh', entity: e, headshot: !!h.headshot, object: e.object3D || null,
          };
        }
      }
    }
    return best;
  }

  /** true si no hay terreno ni estáticos entre a y b. */
  lineOfSight(a, b) {
    const d = _v.subVectors(b, a);
    const len = d.length();
    if (len < 1e-4) return true;
    const dir = d.clone().divideScalar(len);
    return !this.raycast(a, dir, len - 0.05, { entities: false });
  }

  _raycastStatics(o, d, maxDist, filter) {
    const stamp = ++this._stamp;
    let ix = Math.floor(o.x / CELL), iz = Math.floor(o.z / CELL);
    const stepX = d.x > 0 ? 1 : -1, stepZ = d.z > 0 ? 1 : -1;
    let tMaxX = Math.abs(d.x) > 1e-9 ? ((ix + (stepX > 0 ? 1 : 0)) * CELL - o.x) / d.x : Infinity;
    let tMaxZ = Math.abs(d.z) > 1e-9 ? ((iz + (stepZ > 0 ? 1 : 0)) * CELL - o.z) / d.z : Infinity;
    const tDX = Math.abs(d.x) > 1e-9 ? CELL / Math.abs(d.x) : Infinity;
    const tDZ = Math.abs(d.z) > 1e-9 ? CELL / Math.abs(d.z) : Infinity;
    let t = 0, bestT = maxDist, best = null, iter = 0;
    while (t <= bestT && iter++ < 4096) {
      const set = this.grid.get(cellKey(ix, iz));
      if (set) {
        for (const c of set) {
          if (c._stamp === stamp) continue;
          c._stamp = stamp;
          if (filter && !filter(c)) continue;
          const h = rayBox(o, d, c.box, bestT);
          if (h && h.t < bestT) { bestT = h.t; best = { c, h }; }
        }
      }
      if (tMaxX < tMaxZ) { t = tMaxX; tMaxX += tDX; ix += stepX; }
      else { t = tMaxZ; tMaxZ += tDZ; iz += stepZ; }
      if (!isFinite(t) || t > maxDist) break;
    }
    if (!best) return null;
    const { c, h } = best;
    const normal = new THREE.Vector3();
    if (h.axis < 0) normal.copy(d).negate(); else normal.setComponent(h.axis, h.sign);
    return {
      distance: h.t, point: new THREE.Vector3().copy(d).multiplyScalar(h.t).add(o), normal,
      type: 'static', surface: c.material, collider: c, object: c.object,
    };
  }

  _raycastTerrain(o, d, maxDist) {
    const H = this._heightFn;
    let px = o.x, py = o.y, pz = o.z;
    let above = py - H(px, pz);
    if (above <= 0) {
      return { distance: 0, point: o.clone(), normal: new THREE.Vector3(0, 1, 0), type: 'terrain', surface: this._surfaceFn(o.x, o.z) };
    }
    let t = 0, prevT = 0, iter = 0;
    while (t < maxDist && iter++ < 2000) {
      prevT = t;
      t = Math.min(maxDist, t + Math.min(10, Math.max(0.25, above * 0.6)));
      px = o.x + d.x * t; py = o.y + d.y * t; pz = o.z + d.z * t;
      above = py - H(px, pz);
      if (above <= 0) {
        let lo = prevT, hi = t;
        for (let i = 0; i < 10; i++) {
          const mid = (lo + hi) * 0.5;
          const my = o.y + d.y * mid;
          if (my - H(o.x + d.x * mid, o.z + d.z * mid) > 0) lo = mid; else hi = mid;
        }
        const point = new THREE.Vector3(o.x + d.x * hi, 0, o.z + d.z * hi);
        point.y = H(point.x, point.z);
        return {
          distance: hi, point, normal: this.getNormalAt(point.x, point.z), type: 'terrain',
          surface: this._surfaceFn(point.x, point.z),
        };
      }
      if (d.y >= 0 && py > this.maxTerrainHeight) break;
      if (t >= maxDist) break;
    }
    return null;
  }

  _raycastEntity(e, o, d, maxDist) {
    const p = e.position;
    const headR = Math.min(0.14, e.height * 0.12);
    const top = p.y + e.height;
    const bodyTop = top - headR * 2;
    let bestT = Infinity, headshot = false;

    // Cabeza (esfera)
    const hcx = p.x, hcy = top - headR, hcz = p.z;
    const ox = o.x - hcx, oy = o.y - hcy, oz = o.z - hcz;
    const b = ox * d.x + oy * d.y + oz * d.z;
    const c = ox * ox + oy * oy + oz * oz - headR * headR;
    const disc = b * b - c;
    if (disc >= 0) {
      const th = -b - Math.sqrt(disc);
      if (th >= 0 && th < bestT) { bestT = th; headshot = true; }
    }

    // Cuerpo (cilindro vertical)
    const r = e.radius;
    const cx = o.x - p.x, cz = o.z - p.z;
    const a = d.x * d.x + d.z * d.z;
    if (a > 1e-9) {
      const bb = 2 * (cx * d.x + cz * d.z);
      const cc = cx * cx + cz * cz - r * r;
      const dd = bb * bb - 4 * a * cc;
      if (dd >= 0) {
        const tc = (-bb - Math.sqrt(dd)) / (2 * a);
        if (tc >= 0) {
          const y = o.y + d.y * tc;
          if (y >= p.y && y <= bodyTop && tc < bestT) { bestT = tc; headshot = false; }
        }
      }
    }
    // Tapa superior del cuerpo (rayos casi verticales desde arriba)
    if (d.y < -1e-6) {
      const tt = (bodyTop - o.y) / d.y;
      if (tt >= 0 && tt < bestT) {
        const x = o.x + d.x * tt - p.x, z = o.z + d.z * tt - p.z;
        if (x * x + z * z <= r * r) { bestT = tt; headshot = false; }
      }
    }

    if (bestT > maxDist) return null;
    const point = new THREE.Vector3().copy(d).multiplyScalar(bestT).add(o);
    const normal = new THREE.Vector3(point.x - p.x, headshot ? point.y - hcy : 0, point.z - p.z).normalize();
    return { distance: bestT, point, normal, headshot };
  }

  // ───────────── Movimiento de personajes ─────────────
  /**
   * Empuja horizontalmente un cilindro (pies en `pos`) fuera de los estáticos. Muta `pos`.
   * Cajas cuya cara superior esté por debajo de pos.y + stepHeight se ignoran (se pueden pisar).
   * @returns {{collided:boolean, normal:THREE.Vector3}}
   */
  resolveCylinder(pos, radius, height, stepHeight = 0.45) {
    const res = { collided: false, normal: new THREE.Vector3() };
    for (let iter = 0; iter < 3; iter++) {
      _box.min.set(pos.x - radius, pos.y, pos.z - radius);
      _box.max.set(pos.x + radius, pos.y + height, pos.z + radius);
      const list = this.queryBox(_box, []);
      let any = false;
      for (const c of list) {
        const b = c.box;
        if (b.max.y <= pos.y + stepHeight) continue;
        if (b.min.y >= pos.y + height) continue;
        const qx = Math.min(b.max.x, Math.max(b.min.x, pos.x));
        const qz = Math.min(b.max.z, Math.max(b.min.z, pos.z));
        let dx = pos.x - qx, dz = pos.z - qz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= radius * radius) continue;
        if (d2 > 1e-8) {
          const dist = Math.sqrt(d2);
          const push = radius - dist;
          dx /= dist; dz /= dist;
          pos.x += dx * push; pos.z += dz * push;
          res.normal.x += dx; res.normal.z += dz;
        } else {
          // El centro está dentro de la caja: sacar por el lado más cercano
          const l = pos.x - b.min.x, rr = b.max.x - pos.x, n = pos.z - b.min.z, f = b.max.z - pos.z;
          const m = Math.min(l, rr, n, f);
          if (m === l) { pos.x = b.min.x - radius; res.normal.x -= 1; }
          else if (m === rr) { pos.x = b.max.x + radius; res.normal.x += 1; }
          else if (m === n) { pos.z = b.min.z - radius; res.normal.z -= 1; }
          else { pos.z = b.max.z + radius; res.normal.z += 1; }
        }
        res.collided = true; any = true;
      }
      if (!any) break;
    }
    if (res.collided) res.normal.normalize();
    return res;
  }

  /** Altura del suelo bajo (x,z): máximo entre terreno y techos de cajas por debajo de fromY + stepHeight. */
  getGroundHeight(x, z, fromY = Infinity, radius = 0.25, stepHeight = 0.45) {
    let g = this._heightFn(x, z);
    const r = radius * 0.7;
    _box.min.set(x - r, -1e5, z - r);
    _box.max.set(x + r, fromY + stepHeight, z + r);
    for (const c of this.queryBox(_box, [])) {
      const top = c.box.max.y;
      if (top <= fromY + stepHeight && top > g) g = top;
    }
    return g;
  }

  /** Altura del techo más bajo por encima de fromY en (x,z), o Infinity. */
  getCeilingHeight(x, z, fromY, radius = 0.25) {
    let ceil = Infinity;
    const r = radius * 0.7;
    _box.min.set(x - r, fromY, z - r);
    _box.max.set(x + r, 1e5, z + r);
    for (const c of this.queryBox(_box, [])) {
      if (c.box.min.y >= fromY && c.box.min.y < ceil) ceil = c.box.min.y;
    }
    return ceil;
  }
}

/** Rayo vs AABB (método de las placas). Devuelve { t, axis, sign } o null. axis = -1 si el origen está dentro. */
export function rayBox(o, d, box, maxT) {
  let tmin = 0, tmax = maxT, axis = -1, sign = 0;
  for (let a = 0; a < 3; a++) {
    const oa = a === 0 ? o.x : a === 1 ? o.y : o.z;
    const da = a === 0 ? d.x : a === 1 ? d.y : d.z;
    const mn = a === 0 ? box.min.x : a === 1 ? box.min.y : box.min.z;
    const mx = a === 0 ? box.max.x : a === 1 ? box.max.y : box.max.z;
    if (Math.abs(da) < 1e-9) {
      if (oa < mn || oa > mx) return null;
      continue;
    }
    const inv = 1 / da;
    let t1 = (mn - oa) * inv, t2 = (mx - oa) * inv, s = -1;
    if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; s = 1; }
    if (t1 > tmin) { tmin = t1; axis = a; sign = s; }
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) return null;
  }
  return { t: tmin, axis, sign };
}
