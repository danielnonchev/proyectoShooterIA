// Ampliación M4 del mapa: franjas oeste (F · Caserío fortificado en una loma) y este (G · Estación con andén,
// vía y vagones de madera). Años 40: nada de contenedores ni grúas.
//
// Determinismo: se construye después de colocar todo lo antiguo y antes de W.batches.buildAll, con semilla propia
// (W.rand se sustituye mientras tanto). Lo que va a los lotes compartidos se añade al final de cada lote, así que
// los índices de instancia y las claves de destrucción de lo que ya existía no cambian (comprobado: las 13 489
// claves antiguas siguen idénticas). Lo nuevo también es determinista.
//
// Coste (llamadas de dibujo): el atrezo pequeño (sacos, alambradas, setos, rocas, cajas…) entra en los lotes
// compartidos del mapa → 0 llamadas nuevas. Lo único que pesa (casas, vagones, vía) va en un BatchSet por zona
// (recorte por frustum por zona) y WorldSystem oculta zonas enteras por distancia a su caja (cullOutskirts).
import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';
import { BatchSet } from './instancing.js';
import { buildBuilding } from './structures.js';
import { merge, xform } from './props.js';
import { EXT_BUILDINGS, EXT_ROADS, EXT_FLAGS, RAILWAY, STATION, PLAY_X, PLAY_Z, EXT_X0, distToSegment } from './layout.js';

const STONE_TINTS = [0xffffff, 0xf2ece0, 0xe6ddd0];

// ───────────── Geometrías ─────────────
/** Tramo de vía de 10 m (eje Z): carriles (acero) y traviesas (madera). y = 0 en la cara superior del balasto. */
function trackParts() {
  const L = 10, sleepers = [], rails = [];
  for (let i = 0; i < 15; i++) sleepers.push(xform(new THREE.BoxGeometry(2.4, 0.14, 0.24), 0, 0.07, -L / 2 + (i + 0.5) * (L / 15)));
  for (const s of [-1, 1]) {
    rails.push(xform(new THREE.BoxGeometry(0.07, 0.13, L + 0.02), s * 0.7175, 0.14 + 0.065, 0));
    rails.push(xform(new THREE.BoxGeometry(0.15, 0.03, L + 0.02), s * 0.7175, 0.155, 0)); // patín
  }
  return { sleepers: merge(sleepers), rails: merge(rails) };
}

/** Balasto: prisma trapezoidal de 10 m (base 3,8 m, coronación 2,8 m, 0,4 m de alto). */
function ballastGeo() {
  const L = 5, b = 1.9, t = 1.4, h = 0.4;
  const shape = new THREE.Shape([new THREE.Vector2(-b, -0.25), new THREE.Vector2(b, -0.25), new THREE.Vector2(t, h - 0.25), new THREE.Vector2(-t, h - 0.25)]);
  const g = new THREE.ExtrudeGeometry(shape, { depth: 2 * L, bevelEnabled: false });
  g.translate(0, 0, -L);
  return merge([g]);
}

/**
 * Vagón de mercancías cerrado de dos ejes (tipo G de los años 30–40): caja de tablas con montantes, techo
 * abombado, bastidor, ruedas y topes. y = 0 a la altura de la cabeza del carril; eje largo en Z (8,4 m).
 */
function boxcarParts() {
  const wood = [], iron = [];
  const W2 = 1.35, L2 = 4.0, y0 = 1.05, y1 = 3.35;
  wood.push(xform(new THREE.BoxGeometry(W2 * 2, y1 - y0, L2 * 2), 0, (y0 + y1) / 2, 0));
  // montantes y riostras exteriores (relieve de la caja)
  for (const s of [-1, 1]) {
    for (let i = 0; i <= 8; i++) {
      if (i === 4) continue; // puerta corredera
      wood.push(xform(new THREE.BoxGeometry(0.06, y1 - y0, 0.12), s * (W2 + 0.03), (y0 + y1) / 2, -L2 + i * (L2 / 4)));
    }
    wood.push(xform(new THREE.BoxGeometry(0.05, 0.1, L2 * 2), s * (W2 + 0.02), y0 + 0.06, 0));
    // puerta corredera y su carril
    wood.push(xform(new THREE.BoxGeometry(0.07, y1 - y0 - 0.15, 1.7), s * (W2 + 0.07), (y0 + y1) / 2 - 0.05, 0));
    iron.push(xform(new THREE.BoxGeometry(0.06, 0.06, 3.6), s * (W2 + 0.1), y1 - 0.08, 0.4));
    for (const d of [-1, 1]) wood.push(xform(new THREE.BoxGeometry(0.05, 1.6, 0.1), s * (W2 + 0.04), (y0 + y1) / 2, d * 2.0, d * s * 0.55, 0, 0));
  }
  // techo abombado (tres faldones, tela alquitranada)
  iron.push(xform(new THREE.BoxGeometry(1.5, 0.1, L2 * 2 + 0.3), 0, y1 + 0.22, 0));
  for (const s of [-1, 1]) iron.push(xform(new THREE.BoxGeometry(0.75, 0.09, L2 * 2 + 0.3), s * 1.06, y1 + 0.12, 0, 0, 0, -s * 0.26));
  // bastidor, topes y ganchos
  iron.push(xform(new THREE.BoxGeometry(2.3, 0.28, L2 * 2 + 0.2), 0, y0 - 0.16, 0));
  for (const e of [-1, 1]) {
    iron.push(xform(new THREE.BoxGeometry(2.7, 0.32, 0.18), 0, y0 - 0.12, e * (L2 + 0.15)));
    for (const s of [-1, 1]) iron.push(xform(new THREE.CylinderGeometry(0.17, 0.17, 0.42, 10), s * 0.88, y0 - 0.12, e * (L2 + 0.42), Math.PI / 2, 0, 0));
  }
  // ejes: ruedas, cajas de grasa y ballestas
  for (const az of [-2.5, 2.5]) {
    iron.push(xform(new THREE.CylinderGeometry(0.07, 0.07, 1.7, 6), 0, 0.46, az, 0, 0, Math.PI / 2));
    for (const s of [-1, 1]) {
      iron.push(xform(new THREE.CylinderGeometry(0.46, 0.46, 0.13, 16), s * 0.7175, 0.46, az, 0, 0, Math.PI / 2));
      iron.push(xform(new THREE.BoxGeometry(0.2, 0.3, 0.3), s * 0.92, 0.55, az));
      iron.push(xform(new THREE.BoxGeometry(0.12, 0.12, 1.4), s * 0.92, 0.78, az));
    }
  }
  return { wood: merge(wood), iron: merge(iron) };
}

/** Plataforma (bordes bajos y teleros) del mismo bastidor: para cajas y sacos. */
function flatcarParts() {
  const wood = [], iron = [];
  const W2 = 1.35, L2 = 4.0, y0 = 1.05;
  wood.push(xform(new THREE.BoxGeometry(W2 * 2, 0.12, L2 * 2), 0, y0 + 0.06, 0));
  for (const s of [-1, 1]) wood.push(xform(new THREE.BoxGeometry(0.08, 0.45, L2 * 2), s * (W2 - 0.04), y0 + 0.34, 0));
  for (const e of [-1, 1]) wood.push(xform(new THREE.BoxGeometry(W2 * 2, 0.45, 0.08), 0, y0 + 0.34, e * (L2 - 0.04)));
  for (const s of [-1, 1]) for (let i = 0; i < 5; i++) iron.push(xform(new THREE.BoxGeometry(0.08, 0.9, 0.08), s * (W2 + 0.02), y0 + 0.5, -L2 + 0.6 + i * 1.7));
  iron.push(xform(new THREE.BoxGeometry(2.3, 0.28, L2 * 2 + 0.2), 0, y0 - 0.16, 0));
  for (const e of [-1, 1]) {
    iron.push(xform(new THREE.BoxGeometry(2.7, 0.32, 0.18), 0, y0 - 0.12, e * (L2 + 0.15)));
    for (const s of [-1, 1]) iron.push(xform(new THREE.CylinderGeometry(0.17, 0.17, 0.42, 10), s * 0.88, y0 - 0.12, e * (L2 + 0.42), Math.PI / 2, 0, 0));
  }
  for (const az of [-2.5, 2.5]) {
    iron.push(xform(new THREE.CylinderGeometry(0.07, 0.07, 1.7, 6), 0, 0.46, az, 0, 0, Math.PI / 2));
    for (const s of [-1, 1]) {
      iron.push(xform(new THREE.CylinderGeometry(0.46, 0.46, 0.13, 16), s * 0.7175, 0.46, az, 0, 0, Math.PI / 2));
      iron.push(xform(new THREE.BoxGeometry(0.2, 0.3, 0.3), s * 0.92, 0.55, az));
    }
  }
  return { wood: merge(wood), iron: merge(iron) };
}

// ───────────── Construcción ─────────────
export function buildOutskirts(W) {
  const savedRand = W.rand, savedBatches = W.batches;
  const rand = (W.rand = mulberry32(4040));
  const M = W.mats, H = W.H, hf = W.hf, physics = W.physics;
  // Atrezo ligero → lotes compartidos (sin llamadas de dibujo nuevas); el resto (casas, vagones, vía) → lotes de zona
  const P = new Proxy(W.props, {
    get(t, k) {
      const f = t[k];
      if (typeof f !== 'function') return f;
      return (...a) => { const b = W.batches; W.batches = savedBatches; try { return f(...a); } finally { W.batches = b; } };
    },
  });
  const zones = [];
  const stats = { buildings: 0, walls: 0, wagons: 0, track: 0, sandbags: 0, wire: 0, scatter: 0 };

  // ── ocupación local de la ampliación ──
  const occ = [];
  const claim = (x, z, hw, hd) => { occ.push({ x, z, hw, hd }); W.reserve(x, z, hw, hd); };
  const roadDist = (x, z) => {
    let best = 99;
    for (const r of EXT_ROADS) for (let i = 0; i < r.pts.length - 1; i++) {
      const [ax, az] = r.pts[i], [bx, bz] = r.pts[i + 1];
      best = Math.min(best, distToSegment(x, z, ax, az, bx, bz) - r.w / 2);
    }
    return best;
  };
  const railDist = (x, z) => {
    let d = Math.abs(x - RAILWAY.x);
    const s = RAILWAY.siding;
    if (z > s.z0 - 9 && z < s.z1 + 3) d = Math.min(d, Math.abs(x - s.x));
    return d;
  };
  const fits = (x, z, hw, hd, o = {}) => {
    if (Math.abs(x) > PLAY_X - 3 || Math.abs(z) > PLAY_Z - 3 || Math.abs(x) < EXT_X0 + 4) return false;
    const m = o.margin ?? 0.6;
    for (const q of occ) if (Math.abs(x - q.x) < q.hw + hw + m && Math.abs(z - q.z) < q.hd + hd + m) return false;
    for (const q of W.reserved) if (Math.abs(q.x) > EXT_X0 && Math.abs(x - q.x) < q.hw + hw + m && Math.abs(z - q.z) < q.hd + hd + m) return false;
    if (o.road !== false && roadDist(x, z) < (o.road ?? 1.2) + Math.max(hw, hd)) return false;
    if (x > 0 && railDist(x, z) < 3.2 + Math.max(hw, hd)) return false;
    if (o.flag !== undefined) for (const f of EXT_FLAGS) if (Math.hypot(x - f.x, z - f.z) < o.flag) return false;
    if (hf.slopeAt(x, z) > (o.slope ?? 0.3)) return false;
    return true;
  };

  /** Comienza una zona: lotes propios; al cerrar se construyen y se guardan sus mallas para el recorte por distancia. */
  const zone = (name, fn) => {
    const set = new BatchSet();
    W.batches = set;
    const m0 = W.meshes.length;
    fn();
    set.buildAll(W);
    const meshes = W.meshes.slice(m0);
    const box = new THREE.Box3();
    for (const m of meshes) {
      m.updateMatrixWorld?.(true);
      if (m.isInstancedMesh) { if (m.boundingBox) box.union(m.boundingBox); } else box.expandByObject(m);
    }
    zones.push({ name, meshes, box, visible: true });
  };

  /** Muro de piedra seca (mampostería destructible por bloques), recortado donde no cabe. */
  const stoneWall = (x0, z0, x1, z1, h = 1.3) => {
    const axis = Math.abs(x1 - x0) >= Math.abs(z1 - z0) ? 'x' : 'z';
    const L = axis === 'x' ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
    const step = 1.2, n = Math.max(1, Math.round(L / step));
    const ok = [];
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, px = x0 + (x1 - x0) * t, pz = z0 + (z1 - z0) * t;
      ok.push(fits(px, pz, 0.5, 0.5, { margin: 0.4, road: 1.0, slope: 0.45 }));
    }
    const tint = STONE_TINTS[Math.floor(rand() * STONE_TINTS.length)];
    let i = 0;
    while (i < n) {
      if (!ok[i]) { i++; continue; }
      let j = i;
      while (j + 1 < n && ok[j + 1]) j++;
      if (j - i + 1 >= 2) {
        const ta = i / n, tb = (j + 1) / n;
        const ax = x0 + (x1 - x0) * ta, az = z0 + (z1 - z0) * ta, bx = x0 + (x1 - x0) * tb, bz = z0 + (z1 - z0) * tb;
        const len = Math.hypot(bx - ax, bz - az), k = Math.max(1, Math.ceil(len / 5));
        for (let s = 0; s < k; s++) {
          const cx = ax + (bx - ax) * (s + 0.5) / k, cz = az + (bz - az) * (s + 0.5) / k, l = len / k;
          const ea = axis === 'x' ? [cx - l / 2, cz] : [cx, cz - l / 2], eb = axis === 'x' ? [cx + l / 2, cz] : [cx, cz + l / 2];
          const ys = [H(cx, cz), H(...ea), H(...eb)];
          const yLo = Math.min(...ys), yHi = Math.max(...ys);
          const wall = W.masonry.wall({ x: cx, z: cz, yaw: axis === 'x' ? 0 : Math.PI / 2, L: l + 0.02, t: 0.62, yBot: yLo - 0.45, yTop: yHi + h,
            style: 'stone', tint, openings: [], maxW: 1.15, maxH: 0.62, ends: [false, false], health: 150 });
          wall.breakTop(0.25, rand, yHi + 0.75);
          wall.settle();
          wall.emit(W);
          for (const it of wall.items) if (it?.collider?.cover) it.collider.cover = 'low';
        }
        claim((ax + bx) / 2, (az + bz) / 2, axis === 'x' ? len / 2 + 0.3 : 0.45, axis === 'x' ? 0.45 : len / 2 + 0.3);
        stats.walls++;
      }
      i = j + 1;
    }
  };
  /** Nido de sacos en U abierto hacia atrás (fx,fz = hacia el enemigo). */
  const nest = (x, z, fx, fz, rows = 4) => {
    if (!fits(x, z, 1.6, 1.6, { margin: 0.2, road: 0.5 })) return false;
    const rx = -fz, rz = fx;
    P.sandbagLine(x + fx * 1.3 - rx * 1.5, z + fz * 1.3 - rz * 1.5, x + fx * 1.3 + rx * 1.5, z + fz * 1.3 + rz * 1.5, rows);
    for (const s of [-1, 1]) P.sandbagLine(x + rx * s * 1.75 + fx * 0.9, z + rz * s * 1.75 + fz * 0.9, x + rx * s * 1.75 - fx * 0.9, z + rz * s * 1.75 - fz * 0.9, rows - 1);
    claim(x, z, 1.9, 1.9);
    stats.sandbags += 3;
    return true;
  };
  const sandbags = (ax, az, bx, bz, rows = 3) => {
    const mx = (ax + bx) / 2, mz = (az + bz) / 2, hl = Math.hypot(bx - ax, bz - az) / 2;
    const alongX = Math.abs(bx - ax) >= Math.abs(bz - az);
    if (!fits(mx, mz, alongX ? hl : 0.4, alongX ? 0.4 : hl, { margin: 0.3, road: 0.6 })) return false;
    P.sandbagLine(ax, az, bx, bz, rows);
    claim(mx, mz, alongX ? hl : 0.4, alongX ? 0.4 : hl);
    stats.sandbags++;
    return true;
  };
  const wire = (ax, az, bx, bz) => {
    const mx = (ax + bx) / 2, mz = (az + bz) / 2, hl = Math.hypot(bx - ax, bz - az) / 2;
    const alongX = Math.abs(bx - ax) >= Math.abs(bz - az);
    if (!fits(mx, mz, alongX ? hl : 0.5, alongX ? 0.5 : hl, { margin: 0.8, road: 1.5, slope: 0.4 })) return false;
    P.wireLine(ax, az, bx, bz, 0.15);
    claim(mx, mz, alongX ? hl : 0.5, alongX ? 0.5 : hl);
    stats.wire++;
    return true;
  };
  const putIf = (x, z, r, f, o) => { if (!fits(x, z, r, r, o)) return false; f(); claim(x, z, r, r); return true; };

  // Las casas reservan su solar antes de nada (los muros y el atrezo las respetan)
  for (const b of EXT_BUILDINGS) claim(b.x, b.z, b.w / 2 + 0.6, b.d / 2 + 0.6);

  // ═════════════ F · Caserío fortificado (oeste) ═════════════
  zone('F', () => {
    for (const b of EXT_BUILDINGS.filter((q) => q.x < 0)) { buildBuilding(W, b); stats.buildings++; }
    // Cerca de piedra del patio, con portillos (camino al este, prados al norte y al sur)
    stoneWall(-277, 22, -258, 22); stoneWall(-252, 22, -236, 22);         // lado norte (hacia el rojo)
    stoneWall(-277, 74, -262, 74); stoneWall(-255, 74, -238, 74);         // lado sur (hacia el azul)
    stoneWall(-278, 23, -278, 40); stoneWall(-278, 48, -278, 73);         // oeste
    stoneWall(-235, 23, -235, 52);                                        // este (portón del camino al sur)
    // Puestos de ametralladora en las esquinas y sacos tras los portillos
    nest(-273, 18, 0, -1); nest(-240, 18, 0, -1); nest(-272, 78, 0, 1); nest(-231, 72, 0.7, 0.7);
    sandbags(-258, 26, -252, 26, 3); sandbags(-262, 70, -255, 70, 3); sandbags(-238, 56, -238, 62, 3);
    // Trinchera de sacos en la ladera norte y alambradas en los accesos
    for (const [ax, bx] of [[-270, -262], [-258, -250], [-246, -238]]) sandbags(ax, 10, bx, 10, 3);
    for (const [ax, az, bx, bz] of [[-280, 0, -268, 0], [-262, -2, -250, -2], [-244, 0, -232, 2], [-282, 84, -270, 84], [-246, 84, -232, 86], [-288, 30, -288, 44], [-288, 56, -288, 68]]) wire(ax, az, bx, bz);
    // Vida de granja: pajares, pacas, carro, cercado, cajas y bidones
    for (const [x, z] of [[-270, 30], [-252, 66], [-242, 44]]) putIf(x, z, 1.6, () => P.haystack(x, z), { margin: 0.4 });
    for (const [x, z, yaw] of [[-256, 30, 0], [-248, 42, Math.PI / 2], [-270, 54, 0]]) putIf(x, z, 1.3, () => P.baleStack(x, z, yaw), { margin: 0.3 });
    putIf(-258, 58, 1.7, () => P.cart(-258, 58, 0.4), { margin: 0.3 });
    putIf(-242, 26, 1.7, () => P.cart(-242, 26, Math.PI / 2 + 0.2), { margin: 0.3 });
    if (fits(-272, 36, 3, 4, { margin: 0.2 })) { P.fenceLine(-275, 32, -269, 32); P.fenceLine(-275, 32, -275, 40); P.fenceLine(-275, 40, -269, 40); claim(-272, 36, 3.2, 4.2); }
    for (const [x, z] of [[-256, 38], [-266, 49], [-244, 66]]) putIf(x, z, 1.1, () => P.crateStack(x, z, rand() * 3, 3), { margin: 0.4, flag: 6 });
    for (const [x, z] of [[-249, 28], [-268, 66]]) putIf(x, z, 1.2, () => P.barrelCluster(x, z, 3, 'grey'), { margin: 0.4, flag: 6 });
    // Setos en los lindes de los campos (cobertura para acercarse)
    for (const [x0, z0, x1, z1] of [[-284, 76, -252, 77], [-252, 102, -220, 100], [-283, 22, -283, -16], [-249, -16, -282, -18]]) {
      const n = Math.round(Math.hypot(x1 - x0, z1 - z0) / 2.4), yaw = Math.abs(x1 - x0) > Math.abs(z1 - z0) ? 0 : Math.PI / 2;
      for (let i = 0; i < n; i++) {
        if (rand() < 0.18) continue;
        const t = (i + 0.5) / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
        if (fits(x, z, 1.2, 0.5, { margin: 0.1, road: 1.5, slope: 0.4 })) { P.hedge(x, z, yaw); claim(x, z, 1.2, 0.5); }
      }
    }
    scatter(-1);
  });

  // ═════════════ G · Estación (este) ═════════════
  zone('G', () => {
    for (const b of EXT_BUILDINGS.filter((q) => q.x > 0)) { buildBuilding(W, b); stats.buildings++; }
    // Andén: plataforma de hormigón con bordillo de piedra y rampas en los extremos
    const pl = STATION.platform, yP = H((pl.x0 + pl.x1) / 2, (pl.z0 + pl.z1) / 2);
    const plTop = yP + 0.86, nSeg = 5, segL = (pl.z1 - pl.z0) / nSeg;
    for (let i = 0; i < nSeg; i++) {
      const zc = pl.z0 + (i + 0.5) * segL;
      const bot = Math.min(H(pl.x0, zc), H(pl.x1, zc)) - 0.4;
      W.styleBatch('concrete').add({ x: (pl.x0 + pl.x1) / 2, y: (bot + plTop) / 2, z: zc, sx: pl.x1 - pl.x0, sy: plTop - bot, sz: segL + 0.01, color: 0xc8c2b6,
        collider: { material: 'concrete', destructible: false, cover: 'low' } });
      W.batches.get('decoStone', W.boxGeo, M.stone, { name: 'decoStone' }).add({ x: pl.x1 - 0.18, y: plTop + 0.02, z: zc, sx: 0.4, sy: 0.08, sz: segL, color: 0xe8e2d4 });
    }
    for (const [zc, d] of [[pl.z0 - 1.1, -1], [pl.z1 + 1.1, 1]]) {
      for (const [k, hh] of [[0, 0.58], [1, 0.3]]) {
        const z = zc + d * k * 0.9, bot = H((pl.x0 + pl.x1) / 2, z) - 0.3;
        W.styleBatch('concrete').add({ x: (pl.x0 + pl.x1) / 2, y: (bot + yP + hh) / 2, z, sx: pl.x1 - pl.x0, sy: yP + hh - bot, sz: 0.92, color: 0xbcb6aa,
          collider: { material: 'concrete', destructible: false } });
      }
    }
    W.reserve((pl.x0 + pl.x1) / 2, (pl.z0 + pl.z1) / 2, (pl.x1 - pl.x0) / 2, (pl.z1 - pl.z0) / 2 + 2);
    occ.push({ x: (pl.x0 + pl.x1) / 2, z: (pl.z0 + pl.z1) / 2, hw: (pl.x1 - pl.x0) / 2, hd: (pl.z1 - pl.z0) / 2 + 2 });
    // cartel con el nombre a cada lado del edificio y faroles (postes)
    const D = W.batches.get('decoWood', W.boxGeo, M.wood, { name: 'decoWood' });
    for (const z of [pl.z0 + 4, pl.z1 - 4]) {
      const x = pl.x0 + 1.0;
      for (const dz of [-1.4, 1.4]) D.add({ x, y: plTop + 1.3, z: z + dz, sx: 0.12, sy: 2.6, sz: 0.12, color: 0x6e5a44 });
      D.add({ x, y: plTop + 2.35, z, sx: 0.08, sy: 0.62, sz: 3.4, color: 0x2e3a2e });
      W.batches.get('decoPaint', W.boxGeo, M.paint, { name: 'decoPaint' }).add({ x: x - 0.05, y: plTop + 2.35, z, sx: 0.04, sy: 0.4, sz: 3.0, color: 0xe8e2d0 });
    }
    // sacos sobre el andén (parapetos bajos) y nido en la cabecera norte
    for (const z of [-60, -33]) { P.sandbagLine(263.2, z, 265.2, z, 3); stats.sandbags++; }
    // bancos de carga, cajas, bidones y barricada en la explanada
    for (const [x, z] of [[248, -58], [254, -30], [276, -58], [277, -24], [284, -54], [252, -62]]) putIf(x, z, 1.1, () => P.crateStack(x, z, rand() * 3, 3), { margin: 0.4, flag: 5 });
    for (const [x, z] of [[279, -66], [255, -27], [285, -28]]) putIf(x, z, 1.2, () => P.barrelCluster(x, z, 3, 'grey'), { margin: 0.4, flag: 5 });
    for (const [x, z, yaw] of [[244, -40, Math.PI / 2], [243, -54, Math.PI / 2 + 0.2]]) putIf(x, z, 1.6, () => P.barrier(x, z, yaw), { margin: 0.3, road: 0.4 });
    for (const [x, z] of [[236, -50], [238, -45], [241, -55]]) putIf(x, z, 0.8, () => P.hedgehog(x, z), { margin: 0.6, road: -1 });
    nest(258, -100, 0, -1); nest(282, -104, 0, -1); nest(252, 8, 0, 1); nest(283, 4, 0, 1);
    for (const [ax, az, bx, bz] of [[250, -116, 261, -116], [275, -116, 287, -116], [252, 16, 262, 16], [274, 16, 287, 16], [243, -86, 243, -74]]) wire(ax, az, bx, bz);
    putIf(286, -88, 1.7, () => P.cart(286, -88, 0.1), { margin: 0.3 });
    // garita: sacos delante
    sandbags(254, -86, 254, -79, 3);

    // ── Material rodante: vagones cerrados y plataformas en el apartadero, uno volcado y quemado ──
    const bc = boxcarParts(), fc = flatcarParts();
    const wWood = W.batches.get('wagonWood', bc.wood, M.wood, { name: 'wagonWood' });
    const wIron = W.batches.get('wagonIron', bc.iron, M.charredMesh, { name: 'wagonIron' });
    const fWood = W.batches.get('flatWood', fc.wood, M.wood, { name: 'flatWood' });
    const fIron = W.batches.get('flatIron', fc.iron, M.charredMesh, { name: 'flatIron' });
    const railTop = (x, z) => H(x, z) + 0.34;
    const solid = (box, kind = 'high') => {
      const id = physics.addStatic({ box, material: 'wood', destructible: false, health: 400, object: null, userData: { wagon: true } });
      W.colliders.push(id);
      W.cover.push({ box, id, kind });
    };
    const sd = RAILWAY.siding;
    const wagonAt = (z, type, tint) => {
      const x = sd.x, y = railTop(x, z);
      const pitch = -Math.atan2(railTop(x, z + 2.5) - railTop(x, z - 2.5), 5);
      if (type === 'box') {
        wWood.add({ x, y, z, pitch, color: tint }); wIron.add({ x, y, z, pitch, color: 0x9a948c });
        solid(new THREE.Box3(new THREE.Vector3(x - 1.45, y + 0.9, z - 4.35), new THREE.Vector3(x + 1.45, y + 3.6, z + 4.35)));
        solid(new THREE.Box3(new THREE.Vector3(x - 1.0, y, z - 3.0), new THREE.Vector3(x + 1.0, y + 0.9, z + 3.0)), 'low');
      } else {
        fWood.add({ x, y, z, pitch, color: tint }); fIron.add({ x, y, z, pitch, color: 0x9a948c });
        solid(new THREE.Box3(new THREE.Vector3(x - 1.4, y, z - 4.3), new THREE.Vector3(x + 1.4, y + 1.6, z + 4.3)), 'low');
        // carga: cajas sobre la plataforma
        for (const dz of [-2.2, 0.4, 2.6]) P.crate(x + (rand() - 0.5) * 0.6, y + 1.17, z + dz, (rand() - 0.5) * 0.3, 1.0);
      }
      stats.wagons++;
    };
    wagonAt(-88, 'box', 0x9a5a40); wagonAt(-79.2, 'box', 0x8a7a68); wagonAt(-70.4, 'flat', 0xb09070);
    wagonAt(-50, 'box', 0x7c5240); wagonAt(-41.2, 'flat', 0xa88a6a); wagonAt(-22, 'box', 0x96684c);
    // vagón volcado junto a la vía principal, al norte del andén (quemado)
    {
      const x = 260.6, z = -94, y = H(x, z);
      // tumbado de costado: giro en Z y desplazamiento (1,75 m al lado, 1,32 m arriba) girado con la guiñada
      const yaw = 0.12, roll = Math.PI / 2 - 0.08, ox = 1.75 * Math.cos(yaw), oz = -1.75 * Math.sin(yaw);
      wWood.add({ x: x + ox, y: y + 1.32, z: z + oz, yaw, roll, color: 0x3a322a });
      wIron.add({ x: x + ox, y: y + 1.32, z: z + oz, yaw, roll, color: 0x6a645c });
      solid(new THREE.Box3(new THREE.Vector3(x - 1.9, y, z - 4.6), new THREE.Vector3(x + 1.9, y + 2.7, z + 4.6)));
      claim(x, z, 2.0, 4.7);
      for (let i = 0; i < 6; i++) P.rubbleBit(x - 2.6 + rand() * 5.2, z - 5 + rand() * 10, 0.3 + rand() * 0.4);
      W.outskirtsSmoke = [{ x, y: y + 2.4, z: z + 1, scale: 0.8 }];
    }
    // topera al final del apartadero
    {
      const D = W.batches.get('decoWood', W.boxGeo, M.wood, { name: 'decoWood' }), y0 = H(sd.x, sd.z1 + 0.6) + 0.2;
      for (let i = 0; i < 4; i++) D.add({ x: sd.x, y: y0 + 0.12 + i * 0.23, z: sd.z1 + 0.6, sx: 2.4, sy: 0.22, sz: 0.26, color: 0x5e4a38 });
      D.add({ x: sd.x, y: y0 + 1.05, z: sd.z1 + 0.55, sx: 2.6, sy: 0.3, sz: 0.3, color: 0x7a5a3a });
      for (const s of [-1, 1]) D.add({ x: sd.x + s * 0.8, y: y0 + 0.6, z: sd.z1 + 1.15, sx: 0.22, sy: 1.2, sz: 1.4, pitch: -0.6, color: 0x5e4a38 });
    }
    solid(new THREE.Box3(new THREE.Vector3(sd.x - 1.3, H(sd.x, sd.z1) + 0.2, sd.z1), new THREE.Vector3(sd.x + 1.3, H(sd.x, sd.z1) + 1.3, sd.z1 + 1.5)), 'low');
    scatter(1);
  });

  // ═════════════ Vía (tramos instanciados a lo largo de toda la franja este) ═════════════
  zone('rail', () => {
    const tp = trackParts();
    const sleepers = W.batches.get('railSleepers', tp.sleepers, M.wood, { name: 'railSleepers', castShadow: false });
    const rails = W.batches.get('railSteel', tp.rails, M.steel, { name: 'railSteel', castShadow: false });
    const ballast = W.batches.get('railBallast', ballastGeo, M.rubble, { name: 'railBallast', castShadow: false });
    const lay = (x, z0, z1, poles) => {
      const n = Math.round((z1 - z0) / 10);
      for (let i = 0; i < n; i++) {
        const z = z0 + (i + 0.5) * 10;
        const ya = H(x, z - 5), yb = H(x, z + 5), y = Math.min(H(x, z), (ya + yb) / 2);
        const pitch = -Math.atan2(yb - ya, 10);
        ballast.add({ x, y: y + 0.05, z, pitch, color: 0x9a948a });
        sleepers.add({ x, y: y + 0.17, z, pitch, color: 0x6a5a48 });
        rails.add({ x, y: y + 0.17, z, pitch, color: 0xb8b0a8 });
        stats.track++;
      }
      // postes de telégrafo a lo largo de la línea (oeste de la vía), cada 40 m
      if (poles) for (let z = z0 + 15; z < z1; z += 40) if (fits(x - 4.2, z, 0.3, 0.3, { margin: 0.2, road: 0.3, slope: 0.6 })) { P.pole(x - 4.2, z, 0); claim(x - 4.2, z, 0.3, 0.3); }
    };
    lay(RAILWAY.x, RAILWAY.z0, RAILWAY.z1, true);
    lay(RAILWAY.siding.x, RAILWAY.siding.z0 - 4, RAILWAY.siding.z1, false);
  });

  /** Atrezo suelto de la franja (rocas, troncos, setos sueltos) para cruzarla a cubierto. */
  function scatter(side) {
    let nr = 0;
    for (let t = 0; t < 700 && nr < 26; t++) {
      const x = side * (EXT_X0 + 8 + rand() * (PLAY_X - EXT_X0 - 12)), z = (rand() * 2 - 1) * (PLAY_Z - 8);
      const s = 0.8 + rand() * rand() * 1.8, kind = rand();
      if (!fits(x, z, s + 0.6, s + 0.6, { margin: 1.5, road: 2, slope: 0.35, flag: 16 })) continue;
      if (hf.forestMask(x, z) > 0.75 && kind < 0.6) continue;
      if (kind < 0.7) P.rock(x, z, s, Math.floor(rand() * 3));
      else P.log(x, z, rand() < 0.5 ? 'x' : 'z', 5 + rand() * 3);
      claim(x, z, s + 0.5, s + 0.5);
      nr++; stats.scatter++;
    }
  }

  // Columna de humo del vagón quemado (WorldSystem la mantiene con las del pueblo)
  W.rand = savedRand;
  W.batches = savedBatches;
  W.outskirts = { zones, stats };
  return W.outskirts;
}

/**
 * Recorte por distancia de las zonas de la ampliación: oculta la zona entera (todas sus mallas) si la cámara
 * está a más de `range` m de su caja. Sin asignaciones por fotograma.
 */
const _p = new THREE.Vector3();
export function cullOutskirts(o, camera, range) {
  if (!o) return;
  camera.getWorldPosition(_p);
  for (const z of o.zones) {
    const d = z.box.isEmpty() ? 0 : z.box.distanceToPoint(_p);
    const vis = d < range;
    if (vis === z.visible) continue;
    z.visible = vis;
    for (const m of z.meshes) m.visible = vis;
  }
}
