// Mampostería destructible por bloques.
//  - Cada muro es una rejilla de bloques (≈1,3 × 1,2 m) recortada exactamente por puertas y ventanas.
//  - Cada bloque es un colisionador independiente: una explosión sólo abre un boquete donde estalla.
//  - Soporte estructural: un bloque se sostiene si tiene bloque debajo, o si hace de dintel entre dos apoyos
//    (o vuela un solo bloque desde un apoyo). Al perder el apoyo se derrumba en cascada, de abajo arriba.
//  - Los adornos (marcos, alféizares, cornisas...) van colgados de un bloque y desaparecen con él.
//  - Las "piezas" (tramos de tejado, forjados, chapiteles) dependen de bloques concretos y caen si los pierden.
import * as THREE from 'three';

const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
const _o = new THREE.Vector3();

/** Oculta una instancia de un Batch ya construido (escala 0). */
export function hideInstance(ref) {
  const mesh = ref.batch.mesh;
  if (!mesh) return;
  mesh.getMatrixAt(ref.index, _m);
  _m.decompose(_p, _q, _s);
  _s.set(0, 0, 0);
  _m.compose(_p, _q, _s);
  mesh.setMatrixAt(ref.index, _m);
  mesh.instanceMatrix.needsUpdate = true;
}

export const CELL_HEALTH = { brick: 95, plaster: 80, stone: 175, concrete: 165, wood: 45 };
const PHYS = { brick: 'brick', plaster: 'brick', stone: 'rock', concrete: 'concrete', wood: 'wood' };
const tintVar = (hex, v) => new THREE.Color(hex).multiplyScalar(v).getHex();

/** Puntos de corte ordenados, sin duplicados y subdivididos para que ningún tramo supere `maxLen`. */
function cuts(a, b, inner, maxLen) {
  const pts = [a, b];
  for (const v of inner) if (v > a + 0.05 && v < b - 0.05) pts.push(v);
  pts.sort((x, y) => x - y);
  const clean = [pts[0]];
  for (let i = 1; i < pts.length; i++) if (pts[i] - clean[clean.length - 1] > 0.06) clean.push(pts[i]);
  clean[clean.length - 1] = b;
  const out = [clean[0]];
  for (let i = 1; i < clean.length; i++) {
    const s = clean[i - 1], e = clean[i], n = Math.max(1, Math.ceil((e - s) / maxLen - 0.08));
    for (let k = 1; k <= n; k++) out.push(s + ((e - s) * k) / n);
  }
  return out;
}

export class Wall {
  /**
   * o: {x, z: centro; yaw: giro (u local = (cos, 0, -sin)); L largo; t grosor; yBot, yTop;
   *     style; tint; openings: [{u0,u1,y0,y1}]; lines: [y] cortes extra (forjados);
   *     maxW, maxH; ends: [apoyoIzq, apoyoDer] (esquinas trabadas con otro muro)}
   */
  constructor(M, o) {
    this.M = M;
    this.x = o.x; this.z = o.z; this.yaw = o.yaw || 0;
    this.cos = Math.cos(this.yaw); this.sin = Math.sin(this.yaw);
    this.L = o.L; this.t = o.t; this.style = o.style; this.tint = o.tint;
    this.ends = o.ends || [true, true];
    this.health = o.health ?? CELL_HEALTH[o.style] ?? 90;
    this.openings = o.openings || [];
    const ou = [], oy = [...(o.lines || [])];
    for (const op of this.openings) { ou.push(op.u0, op.u1); oy.push(op.y0, op.y1); }
    this.us = cuts(-o.L / 2, o.L / 2, ou, o.maxW ?? 1.35);
    this.ys = cuts(o.yBot, o.yTop, oy, o.maxH ?? 1.25);
    this.nu = this.us.length - 1; this.nv = this.ys.length - 1;
    const n = this.nu * this.nv;
    this.alive = new Uint8Array(n);
    this.solid = new Uint8Array(n);
    this.items = new Array(n).fill(null);
    this.decos = new Array(n).fill(null);
    for (let j = 0; j < this.nv; j++) for (let i = 0; i < this.nu; i++) {
      const uc = (this.us[i] + this.us[i + 1]) / 2, yc = (this.ys[j] + this.ys[j + 1]) / 2;
      let hole = false;
      for (const op of this.openings) if (uc > op.u0 && uc < op.u1 && yc > op.y0 && yc < op.y1) { hole = true; break; }
      if (!hole) this.alive[j * this.nu + i] = this.solid[j * this.nu + i] = 1;
    }
    this.dependents = [];
    this.dirtyAt = -1;
    this.links = [null, null]; // esquinas trabadas con otro muro: {wall, end}
  }

  /** Estado del bloque vecino fuera del muro (esquina): 0 = no hay, 1 = existe pero sin apoyo debajo, 2 = firme. */
  _ext(side, j) {
    const lk = this.links[side];
    if (!lk) return this.ends[side] ? 2 : 0;
    const o = lk.wall, col = lk.end === 0 ? 0 : o.nu - 1;
    const r = o.row((this.ys[j] + this.ys[j + 1]) / 2);
    if (r < 0 || !o.alive[o.idx(col, r)]) return 0;
    return r === 0 || o.alive[o.idx(col, r - 1)] ? 2 : 1;
  }

  idx(i, j) { return j * this.nu + i; }
  isAlive(i, j) {
    if (j < 0) return true;
    if (i < 0) return this._ext(0, j) > 0;
    if (i >= this.nu) return this._ext(1, j) > 0;
    if (j >= this.nv) return false;
    return this.alive[j * this.nu + i] === 1;
  }
  /** Índices de columna/fila que contienen (u, y); -1 si fuera. */
  col(u) { for (let i = 0; i < this.nu; i++) if (u >= this.us[i] - 1e-4 && u <= this.us[i + 1] + 1e-4) return i; return -1; }
  row(y) { for (let j = 0; j < this.nv; j++) if (y >= this.ys[j] - 1e-4 && y <= this.ys[j + 1] + 1e-4) return j; return -1; }
  /** Bloque vivo en (u, y) → índice, o -1. */
  cellAt(u, y) {
    const i = this.col(u), j = this.row(y);
    if (i < 0 || j < 0) return -1;
    const k = this.idx(i, j);
    return this.alive[k] ? k : -1;
  }
  /** ¿Existen todos los bloques que tocan el rectángulo [u0,u1]×[y0,y1]? */
  solidRect(u0, u1, y0, y1) {
    for (let j = 0; j < this.nv; j++) {
      if (this.ys[j + 1] <= y0 + 1e-3 || this.ys[j] >= y1 - 1e-3) continue;
      for (let i = 0; i < this.nu; i++) {
        if (this.us[i + 1] <= u0 + 1e-3 || this.us[i] >= u1 - 1e-3) continue;
        if (!this.alive[this.idx(i, j)]) return false;
      }
    }
    return true;
  }

  /** ¿La columna del extremo (col) llega intacta desde el suelo hasta la altura y? */
  groundedAt(col, y) {
    const r = this.row(y);
    if (r < 0) return false;
    for (let j = 0; j <= r; j++) if (!this.alive[this.idx(col, j)]) return false;
    return true;
  }
  /** Vecino fuera del muro (esquina trabada): ¿existe y es firme? */
  _extStrong(side, j) {
    const lk = this.links[side];
    if (!lk) return this.ends[side];
    const o = lk.wall, col = lk.end === 0 ? 0 : o.nu - 1;
    return o.groundedAt(col, (this.ys[j] + this.ys[j + 1]) / 2);
  }

  /**
   * Calcula el apoyo de cada bloque (fila a fila, de abajo arriba): 2 = firme (columna hasta el suelo, o dintel
   * entre dos apoyos firmes a ≤3 bloques), 1 = voladizo de un bloque junto a uno firme (no carga nada), 0 = cae.
   */
  computeSupport() {
    const nu = this.nu, n = nu * this.nv;
    const st = this._st && this._st.length === n ? this._st : (this._st = new Uint8Array(n));
    const row = this._row && this._row.length === nu ? this._row : (this._row = new Uint8Array(nu));
    for (let j = 0; j < this.nv; j++) {
      for (let i = 0; i < nu; i++) {
        const k = this.idx(i, j);
        row[i] = this.alive[k] && (j === 0 || st[this.idx(i, j - 1)] === 2) ? 2 : 0;
      }
      const strongAt = (ii) => (ii < 0 ? this._extStrong(0, j) : ii >= nu ? this._extStrong(1, j) : row[ii] === 2);
      const existsAt = (ii) => (ii < 0 || ii >= nu ? true : this.alive[this.idx(ii, j)] === 1);
      for (let i = 0; i < nu; i++) {
        const k = this.idx(i, j);
        if (!this.alive[k]) { st[k] = 0; continue; }
        if (row[i] === 2) { st[k] = 2; continue; }
        const span = (dir) => {
          for (let d = 1; d <= 3; d++) {
            const ii = i + dir * d;
            if (!existsAt(ii)) return false;
            if (strongAt(ii)) return true;
            if (ii < 0 || ii >= nu) return false;
          }
          return false;
        };
        if (span(-1) && span(1)) st[k] = 2;
        else st[k] = strongAt(i - 1) || strongAt(i + 1) ? 1 : 0;
      }
    }
    return st;
  }

  /** Daños previos (en construcción): coronación irregular. amount 0..1 = fracción de altura perdida. */
  breakTop(amount, rand, yFrom = -Infinity) {
    let drop = rand() * amount;
    for (let i = 0; i < this.nu; i++) {
      drop = Math.min(1, Math.max(0, drop + (rand() - 0.5) * 0.5 * amount));
      const h = this.ys[this.nv] - Math.max(this.ys[0], yFrom);
      const yCut = this.ys[this.nv] - h * drop;
      for (let j = 0; j < this.nv; j++) if ((this.ys[j] + this.ys[j + 1]) / 2 > yCut && this.ys[j] >= yFrom - 1e-3) this.alive[this.idx(i, j)] = 0;
    }
  }

  /** Daños previos: boquete elíptico de obús. */
  punch(u, y, ru, ry) {
    for (let j = 0; j < this.nv; j++) for (let i = 0; i < this.nu; i++) {
      const du = ((this.us[i] + this.us[i + 1]) / 2 - u) / ru, dy = ((this.ys[j] + this.ys[j + 1]) / 2 - y) / ry;
      if (du * du + dy * dy < 1) this.alive[this.idx(i, j)] = 0;
    }
  }

  /** Quita (en construcción) todo lo que quedaría flotando. */
  settle() {
    let changed = true, guard = 0;
    while (changed && guard++ < 50) {
      changed = false;
      const st = this.computeSupport();
      for (let k = 0; k < st.length; k++) if (this.alive[k] && !st[k]) { this.alive[k] = 0; changed = true; }
    }
  }

  /** Punto en el mundo para (u, y, desplazamiento perpendicular n hacia +normal). Normal = (sin, 0, cos). */
  world(u, y, n = 0, out = _o) {
    return out.set(this.x + u * this.cos + n * this.sin, y, this.z - u * this.sin + n * this.cos);
  }

  /** Añade los bloques vivos al lote del estilo (con colisionador). */
  emit(W) {
    const batch = W.styleBatch(this.style);
    const rand = W.rand;
    for (let j = 0; j < this.nv; j++) for (let i = 0; i < this.nu; i++) {
      const k = this.idx(i, j);
      if (!this.alive[k]) continue;
      const u0 = this.us[i], u1 = this.us[i + 1], y0 = this.ys[j], y1 = this.ys[j + 1];
      const p = this.world((u0 + u1) / 2, (y0 + y1) / 2);
      const wall = this, idx = k;
      const it = {
        x: p.x, y: p.y, z: p.z, sx: u1 - u0 + 0.004, sy: y1 - y0 + 0.004, sz: this.t, yaw: this.yaw,
        color: tintVar(this.tint, 0.92 + rand() * 0.12),
        collider: {
          material: PHYS[this.style] || 'brick', destructible: true,
          health: this.health * Math.min(1.4, Math.max(0.6, (u1 - u0) * (y1 - y0) / 1.5)),
          cover: j === 0 || (y0 - this.ys[0] < 0.5) ? 'high' : null,
          userData: { masonry: true, structural: true, onDestroyed: () => wall.M.cellGone(wall, idx) },
        },
      };
      batch.add(it);
      this.items[k] = it;
    }
    this.M.walls.push(this);
  }

  /** Cuelga un adorno (ref de instancia) del bloque k. */
  attach(k, ref) { if (k < 0) return; (this.decos[k] ??= []).push(ref); }
}

/**
 * Pieza estructural (tramo de tejado, forjado, chapitel): un colisionador que depende de bloques de muro.
 * supports: [{wall, k}] — cae cuando ya no queda ninguno vivo.
 */
export class Piece {
  constructor(M, supports) { this.M = M; this.supports = supports; this.alive = true; this.id = null; this.decos = []; this.item = null; }
  check() { return this.supports.some((s) => s.wall.alive[s.k]); }
}

export class Masonry {
  constructor(W) {
    this.W = W;
    this.walls = [];
    this.pieces = [];
    this.dirty = new Set();
    this.time = 0;
  }

  wall(o) { return new Wall(this, o); }

  /** Traba las esquinas: une cada extremo de muro con el extremo de otro muro que llegue al mismo sitio. */
  linkCorners(walls, tol = 0.9) {
    const P = [];
    for (const w of walls) for (const end of [0, 1]) {
      const u = end === 0 ? -w.L / 2 : w.L / 2;
      const p = w.world(u, 0, 0);
      P.push({ w, end, x: p.x, z: p.z });
    }
    for (const a of P) {
      if (a.w.links[a.end]) continue;
      let best = null, bd = tol * Math.max(a.w.t, 0.4) + 0.05;
      for (const b of P) {
        if (b.w === a.w || b.w.links[b.end]) continue;
        const d = Math.hypot(a.x - b.x, a.z - b.z);
        if (d < bd) { bd = d; best = b; }
      }
      if (best) { a.w.links[a.end] = { wall: best.w, end: best.end }; best.w.links[best.end] = { wall: a.w, end: a.end }; }
    }
  }

  /** Pieza con colisionador propio. Registra su onDestroyed en el userData que se le pase. */
  piece(supports) {
    const pc = new Piece(this, supports);
    for (const s of supports) if (!s.wall.dependents.includes(pc)) s.wall.dependents.push(pc);
    this.pieces.push(pc);
    return pc;
  }
  pieceGone(pc) {
    if (!pc.alive) return;
    pc.alive = false;
    for (const d of pc.decos) hideInstance(d);
  }

  cellGone(wall, k) {
    if (!wall.alive[k]) return;
    wall.alive[k] = 0;
    const d = wall.decos[k];
    if (d) for (const ref of d) hideInstance(ref);
    wall.dirtyAt = this.time + 0.14 + Math.random() * 0.08;
    this.dirty.add(wall);
    for (const lk of wall.links) if (lk) { lk.wall.dirtyAt = wall.dirtyAt; this.dirty.add(lk.wall); }
  }

  update(dt) {
    this.time += dt;
    if (!this.dirty.size) return;
    const fx = this.W.ctx.systems?.effects;
    const physics = this.W.physics;
    for (const wall of [...this.dirty]) {
      if (this.time < wall.dirtyAt) continue;
      this.dirty.delete(wall);
      // Bloques que han perdido el apoyo (sólo una "capa" por paso: el derrumbe avanza visiblemente)
      const fall = [];
      const st = wall.computeSupport();
      for (let k = 0; k < st.length && fall.length < 48; k++) if (wall.alive[k] && !st[k]) fall.push(k);
      for (const k of fall) {
        const it = wall.items[k];
        if (it?.id != null && physics.getStatic(it.id) && fx?.destroyStatic) {
          _p.set(it.x, it.y + 0.6, it.z);
          fx.destroyStatic(it.id, _p, { strength: 0.06, cause: 'collapse' });
        } else this.cellGone(wall, k);
      }
      for (const pc of wall.dependents) {
        if (!pc.alive || pc.check()) continue;
        const id = pc.id ?? pc.item?.id;
        if (id != null && physics.getStatic(id) && fx?.destroyStatic) {
          const c = physics.getStatic(id);
          c.box.getCenter(_p); _p.y += 1;
          fx.destroyStatic(id, _p, { strength: 0.05, cause: 'collapse' });
        }
        this.pieceGone(pc);
      }
    }
  }
}
