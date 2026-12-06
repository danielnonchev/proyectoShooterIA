// Rejilla de navegación 2D (1 m) sobre el terreno, construida a partir de ctx.physics:
//  - celdas bloqueadas por estáticos que cortan la franja del cuerpo (0,5–1,7 m sobre el suelo),
//  - pendientes excesivas y el borde del mapa.
// A* con presupuesto de nodos (resultado parcial si se agota) + suavizado por línea de visión en la rejilla.
// Se actualiza localmente con 'physics:staticRemoved' (estructuras destruidas abren camino).
import * as THREE from 'three';

const STATIC = 1, SLOPE = 2, BORDER = 4;
const BLOCK = STATIC | SLOPE | BORDER;
const SQRT2 = Math.SQRT2;
const INFLATE = 0.28;
const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DZ = [0, 0, 1, -1, 1, -1, 1, -1];

const _box = new THREE.Box3();
const _list = [];

export class NavGrid {
  constructor(ctx) {
    this.ctx = ctx;
    this.cell = 1;
    this.built = false;
    this.w = 0; this.h = 0;
    this.minX = -200; this.minZ = -200;
    this._searchStamp = 0;
    this._staticCount = -1;
  }

  /** (Re)construye la rejilla completa. ~150 ms en el peor caso; se llama al empezar la partida. */
  build() {
    const { physics } = this.ctx;
    const b = physics.bounds;
    const cell = this.cell;
    this.minX = b.minX; this.minZ = b.minZ;
    const w = this.w = Math.max(4, Math.ceil((b.maxX - b.minX) / cell));
    const h = this.h = Math.max(4, Math.ceil((b.maxZ - b.minZ) / cell));
    const N = w * h;
    if (!this.ground || this.ground.length !== N) {
      this.ground = new Float32Array(N);
      this.flags = new Uint8Array(N);
      this.gScore = new Float32Array(N);
      this.parent = new Int32Array(N);
      this.openStamp = new Uint32Array(N);
      this.closedStamp = new Uint32Array(N);
      this.heap = new Int32Array(N);
      this.heapF = new Float32Array(N);
      this.tmpPath = new Int32Array(4096);
    } else {
      this.flags.fill(0);
    }
    const g = this.ground, f = this.flags;
    for (let iz = 0; iz < h; iz++) {
      const z = this.minZ + (iz + 0.5) * cell;
      for (let ix = 0; ix < w; ix++) {
        const x = this.minX + (ix + 0.5) * cell;
        let y = 0;
        try { y = physics.getHeightAt(x, z); } catch { y = 0; }
        g[iz * w + ix] = Number.isFinite(y) ? y : 0;
      }
    }
    // Pendientes y borde
    for (let iz = 0; iz < h; iz++) {
      for (let ix = 0; ix < w; ix++) {
        const i = iz * w + ix;
        if (ix < 2 || iz < 2 || ix >= w - 2 || iz >= h - 2) { f[i] |= BORDER; continue; }
        const gx = (g[i + 1] - g[i - 1]) / (2 * cell);
        const gz = (g[i + w] - g[i - w]) / (2 * cell);
        if (gx * gx + gz * gz > 1.0) f[i] |= SLOPE; // > 45°
      }
    }
    // Estáticos
    _box.min.set(b.minX - 10, -1e5, b.minZ - 10);
    _box.max.set(b.maxX + 10, 1e5, b.maxZ + 10);
    _list.length = 0;
    physics.queryBox(_box, _list);
    for (const c of _list) this._rasterize(c.box, -1, -1, -1, -1);
    _list.length = 0;
    this._staticCount = physics.statics ? physics.statics.size : -1;
    this.built = true;
  }

  /** ¿Hace falta reconstruir (no construida o cambió el número de estáticos sin aviso)? */
  needsRebuild() {
    if (!this.built) return true;
    const s = this.ctx.physics.statics;
    return !!s && s.size !== this._staticCount;
  }

  _rasterize(box, rx0, rz0, rx1, rz1) {
    const cell = this.cell, w = this.w, h = this.h;
    let x0 = Math.floor((box.min.x - INFLATE - this.minX) / cell);
    let x1 = Math.floor((box.max.x + INFLATE - this.minX) / cell);
    let z0 = Math.floor((box.min.z - INFLATE - this.minZ) / cell);
    let z1 = Math.floor((box.max.z + INFLATE - this.minZ) / cell);
    if (rx0 >= 0) { x0 = Math.max(x0, rx0); x1 = Math.min(x1, rx1); z0 = Math.max(z0, rz0); z1 = Math.min(z1, rz1); }
    x0 = Math.max(0, x0); z0 = Math.max(0, z0); x1 = Math.min(w - 1, x1); z1 = Math.min(h - 1, z1);
    const g = this.ground, f = this.flags;
    for (let iz = z0; iz <= z1; iz++) {
      const cz = this.minZ + (iz + 0.5) * cell;
      if (cz < box.min.z - INFLATE || cz > box.max.z + INFLATE) continue;
      for (let ix = x0; ix <= x1; ix++) {
        const cx = this.minX + (ix + 0.5) * cell;
        if (cx < box.min.x - INFLATE || cx > box.max.x + INFLATE) continue;
        const i = iz * w + ix;
        const gy = g[i];
        if (box.max.y > gy + 0.5 && box.min.y < gy + 1.7) f[i] |= STATIC;
      }
    }
  }

  /** Reabre las celdas de un estático eliminado (y re-rasteriza los vecinos que sigan ahí). */
  onStaticRemoved(collider) {
    if (!this.built || !collider || !collider.box) return;
    const box = collider.box, cell = this.cell, w = this.w, h = this.h;
    const x0 = Math.max(0, Math.floor((box.min.x - INFLATE - this.minX) / cell) - 1);
    const x1 = Math.min(w - 1, Math.floor((box.max.x + INFLATE - this.minX) / cell) + 1);
    const z0 = Math.max(0, Math.floor((box.min.z - INFLATE - this.minZ) / cell) - 1);
    const z1 = Math.min(h - 1, Math.floor((box.max.z + INFLATE - this.minZ) / cell) + 1);
    const f = this.flags;
    for (let iz = z0; iz <= z1; iz++) for (let ix = x0; ix <= x1; ix++) f[iz * w + ix] &= ~STATIC;
    _box.min.set(this.minX + x0 * cell - 1, -1e5, this.minZ + z0 * cell - 1);
    _box.max.set(this.minX + (x1 + 1) * cell + 1, 1e5, this.minZ + (z1 + 1) * cell + 1);
    _list.length = 0;
    this.ctx.physics.queryBox(_box, _list);
    for (const c of _list) if (c !== collider) this._rasterize(c.box, x0, z0, x1, z1);
    _list.length = 0;
    this._staticCount = this.ctx.physics.statics ? this.ctx.physics.statics.size : -1;
  }

  /** Re-rasteriza los estáticos de una zona (derrumbes que quitan y añaden colisiones). b = {minX,maxX,minZ,maxZ} */
  refreshArea(b) {
    if (!this.built || !b) return;
    const cell = this.cell, w = this.w, h = this.h;
    const x0 = Math.max(0, Math.floor((b.minX - INFLATE - this.minX) / cell) - 1);
    const x1 = Math.min(w - 1, Math.floor((b.maxX + INFLATE - this.minX) / cell) + 1);
    const z0 = Math.max(0, Math.floor((b.minZ - INFLATE - this.minZ) / cell) - 1);
    const z1 = Math.min(h - 1, Math.floor((b.maxZ + INFLATE - this.minZ) / cell) + 1);
    if (x1 < x0 || z1 < z0) return;
    const f = this.flags;
    for (let iz = z0; iz <= z1; iz++) for (let ix = x0; ix <= x1; ix++) f[iz * w + ix] &= ~STATIC;
    _box.min.set(this.minX + x0 * cell - 1, -1e5, this.minZ + z0 * cell - 1);
    _box.max.set(this.minX + (x1 + 1) * cell + 1, 1e5, this.minZ + (z1 + 1) * cell + 1);
    _list.length = 0;
    this.ctx.physics.queryBox(_box, _list);
    for (const c of _list) this._rasterize(c.box, x0, z0, x1, z1);
    _list.length = 0;
    this._staticCount = this.ctx.physics.statics ? this.ctx.physics.statics.size : -1;
  }

  // ───────────── Consultas ─────────────
  ix(x) { return Math.floor((x - this.minX) / this.cell); }
  iz(z) { return Math.floor((z - this.minZ) / this.cell); }
  inside(ix, iz) { return ix >= 0 && iz >= 0 && ix < this.w && iz < this.h; }

  walkableCell(ix, iz) {
    if (!this.built) return true;
    if (!this.inside(ix, iz)) return false;
    return (this.flags[iz * this.w + ix] & BLOCK) === 0;
  }

  isWalkable(x, z) { return this.walkableCell(this.ix(x), this.iz(z)); }

  /** ¿Hay algún estático en las 3×3 celdas alrededor? (decide si merece la pena resolver colisiones) */
  nearStatic(x, z) {
    if (!this.built) return true;
    const cx = this.ix(x), cz = this.iz(z);
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const ix = cx + dx, iz = cz + dz;
        if (!this.inside(ix, iz)) return true;
        if (this.flags[iz * this.w + ix] & STATIC) return true;
      }
    }
    return false;
  }

  /** Busca la celda transitable más cercana (espiral hasta `maxR` celdas). Escribe en `out` (Vector3). */
  nearestWalkable(x, z, out, maxR = 8) {
    const cx = this.ix(x), cz = this.iz(z);
    if (this.walkableCell(cx, cz)) { out.set(x, 0, z); return true; }
    for (let r = 1; r <= maxR; r++) {
      let best = -1, bestD = Infinity;
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dz) !== r) continue;
          const ix = cx + dx, iz = cz + dz;
          if (!this.walkableCell(ix, iz)) continue;
          const d = dx * dx + dz * dz;
          if (d < bestD) { bestD = d; best = iz * this.w + ix; }
        }
      }
      if (best >= 0) {
        out.set(this.minX + ((best % this.w) + 0.5) * this.cell, 0, this.minZ + (Math.floor(best / this.w) + 0.5) * this.cell);
        return true;
      }
    }
    out.set(x, 0, z);
    return false;
  }

  /** Línea recta transitable en la rejilla (muestreo cada media celda). */
  lineWalkable(ax, az, bx, bz) {
    if (!this.built) return true;
    const dx = bx - ax, dz = bz - az;
    const len = Math.sqrt(dx * dx + dz * dz);
    const steps = Math.max(1, Math.ceil(len / (this.cell * 0.5)));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      if (!this.walkableCell(this.ix(ax + dx * t), this.iz(az + dz * t))) return false;
    }
    return true;
  }

  // ───────────── A* ─────────────
  _heapPush(n, fv) {
    const heap = this.heap, hf = this.heapF;
    let i = this._heapSize++;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (hf[p] <= fv) break;
      heap[i] = heap[p]; hf[i] = hf[p]; i = p;
    }
    heap[i] = n; hf[i] = fv;
  }

  _heapPop() {
    const heap = this.heap, hf = this.heapF;
    const top = heap[0];
    const n = --this._heapSize;
    if (n > 0) {
      const ln = heap[n], lf = hf[n];
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && hf[c + 1] < hf[c]) c++;
        if (hf[c] >= lf) break;
        heap[i] = heap[c]; hf[i] = hf[c]; i = c;
      }
      heap[i] = ln; hf[i] = lf;
    }
    return top;
  }

  /**
   * Calcula un camino de (sx,sz) a (gx,gz). Escribe puntos (Vector3 con y = suelo) en `out` (array de Vector3
   * preasignados) y devuelve cuántos escribió (0 si no hay camino). Si se agota el presupuesto, devuelve
   * un camino parcial hacia el nodo más prometedor.
   */
  findPath(sx, sz, gx, gz, out, maxNodes = 7000) {
    const w = this.w, cell = this.cell;
    if (!this.built) {
      out[0].set(gx, 0, gz);
      return 1;
    }
    const sv = _sv, gv = _gv;
    this.nearestWalkable(sx, sz, sv, 6);
    if (!this.nearestWalkable(gx, gz, gv, 10)) return 0;
    const sIx = this.ix(sv.x), sIz = this.iz(sv.z);
    const gIx = this.ix(gv.x), gIz = this.iz(gv.z);
    const start = sIz * w + sIx, goal = gIz * w + gIx;

    // Atajo: línea directa
    if (start === goal || this.lineWalkable(sx, sz, gv.x, gv.z)) {
      out[0].set(gv.x, this.ground[goal], gv.z);
      return 1;
    }

    const stamp = ++this._searchStamp;
    if (stamp >= 0xfffffff0) { this.openStamp.fill(0); this.closedStamp.fill(0); this._searchStamp = 1; }
    const st = this._searchStamp;
    const gS = this.gScore, par = this.parent, os = this.openStamp, cs = this.closedStamp, flags = this.flags;
    this._heapSize = 0;
    gS[start] = 0; par[start] = -1; os[start] = st;
    const h0 = octile(sIx - gIx, sIz - gIz);
    this._heapPush(start, h0);
    let bestNode = start, bestH = h0, expanded = 0, found = false;

    while (this._heapSize > 0) {
      const cur = this._heapPop();
      if (cs[cur] === st) continue;
      cs[cur] = st;
      if (cur === goal) { found = true; break; }
      if (++expanded > maxNodes) break;
      const cx = cur % w, cz = (cur - cx) / w;
      const hc = octile(cx - gIx, cz - gIz);
      if (hc < bestH) { bestH = hc; bestNode = cur; }
      const gc = gS[cur];
      for (let k = 0; k < 8; k++) {
        const nx = cx + DX[k], nz = cz + DZ[k];
        if (nx < 0 || nz < 0 || nx >= w || nz >= this.h) continue;
        const ni = nz * w + nx;
        if (flags[ni] & BLOCK) continue;
        if (cs[ni] === st) continue;
        if (k >= 4) { // sin cortar esquinas
          if ((flags[cz * w + nx] & BLOCK) || (flags[nz * w + cx] & BLOCK)) continue;
        }
        // Coste extra por desnivel (evita subir colinas innecesariamente)
        const dy = Math.abs(this.ground[ni] - this.ground[cur]);
        const ng = gc + (k < 4 ? 1 : SQRT2) + dy * 1.5;
        if (os[ni] === st && ng >= gS[ni]) continue;
        os[ni] = st; gS[ni] = ng; par[ni] = cur;
        this._heapPush(ni, ng + octile(nx - gIx, nz - gIz) * 1.05);
      }
    }

    const end = found ? goal : bestNode;
    if (end === start) return 0;
    // Reconstrucción (de la meta al inicio)
    const tmp = this.tmpPath;
    let n = 0, c = end;
    while (c !== -1 && n < tmp.length) { tmp[n++] = c; c = c === start ? -1 : par[c]; }
    // Invertir
    for (let i = 0, j = n - 1; i < j; i++, j--) { const t = tmp[i]; tmp[i] = tmp[j]; tmp[j] = t; }

    // Suavizado (string pulling) por línea de visión en la rejilla
    let count = 0;
    let ax = sx, az = sz;
    let i = 0;
    const cap = out.length;
    while (i < n - 1 && count < cap - 1) {
      let j = Math.min(n - 1, i + 48);
      for (; j > i + 1; j--) {
        const p = tmp[j];
        const px = this.minX + ((p % w) + 0.5) * cell, pz = this.minZ + (Math.floor(p / w) + 0.5) * cell;
        if (this.lineWalkable(ax, az, px, pz)) break;
      }
      const p = tmp[j];
      const px = this.minX + ((p % w) + 0.5) * cell, pz = this.minZ + (Math.floor(p / w) + 0.5) * cell;
      out[count++].set(px, this.ground[p], pz);
      ax = px; az = pz; i = j;
    }
    if (found && count < cap) {
      const last = out[count - 1];
      if (!last || last.x !== gv.x || last.z !== gv.z) out[count++].set(gv.x, this.ground[goal], gv.z);
    }
    return count;
  }
}

const _sv = new THREE.Vector3();
const _gv = new THREE.Vector3();

function octile(dx, dz) {
  dx = Math.abs(dx); dz = Math.abs(dz);
  return dx > dz ? dx + (SQRT2 - 1) * dz : dz + (SQRT2 - 1) * dx;
}
