// Edificios del pueblo, muros sueltos, molino y puente.
// Las casas se levantan con mampostería por bloques (masonry.js): cada bloque es un colisionador destructible y
// los adornos (zócalo, cornisas, recercados, contraventanas, balcones...) cuelgan de su bloque.
import * as THREE from 'three';
import { scaleUV } from './instancing.js';
import { CELL_HEALTH } from './masonry.js';

export const STYLE = {
  brick: { phys: 'brick', health: 75, tints: [0xffffff, 0xf2dcd0, 0xe8c8b8, 0xdcb8a8] },
  plaster: { phys: 'brick', health: 55, tints: [0xf3ead2, 0xe9d3a2, 0xe2c08c, 0xdcd8cc, 0xe8c6a8, 0xc9d1cf, 0xf0e2c0, 0xd9c7a0] },
  concrete: { phys: 'concrete', health: 150, tints: [0xdddddd, 0xcfcfc8, 0xe6e2da] },
  wood: { phys: 'wood', health: 40, tints: [0xd6bd9c, 0xc4a885, 0xb99a76] },
  stone: { phys: 'rock', health: 175, tints: [0xffffff, 0xf4eee2, 0xe8e0d0] },
};
const ROOF_TINTS = [0xffffff, 0xf0d8c8, 0xe0c0a8, 0xd0b098, 0xc0a898, 0xb8a8a0];
const SHUTTERS = [0x4f6b4a, 0x45606f, 0x6b4a32, 0x7a3b2e, 0x6f7a63, 0x8a8478, 0x3f5560];
const FRAMES = [0xece6d8, 0xd8d0c0, 0x5d4632, 0x4a5a48];
const tintVar = (hex, v) => new THREE.Color(hex).multiplyScalar(v).getHex();
const pick = (rand, arr) => arr[Math.floor(rand() * arr.length)];

/** Caja instanciada con colisionador (atrezo, puentes, muros sueltos). `s` = clave de estilo. */
export function addBox(W, s, cx, cy, cz, sx, sy, sz, o = {}) {
  const st = STYLE[s];
  const batch = W.styleBatch(s);
  const tint = o.tint ?? st.tints[0];
  return batch.add({
    x: cx, y: cy, z: cz, sx, sy, sz, yaw: o.yaw || 0,
    color: tintVar(tint, 0.86 + W.rand() * 0.22),
    collider: o.noCollider ? null : {
      material: o.material || st.phys, destructible: o.destructible ?? true, health: o.health ?? st.health * Math.min(1.6, Math.max(0.5, Math.min(sx, sz) / 0.4)),
      cover: o.cover || null, userData: o.userData,
    },
  });
}

// ───────────────────────── Utilidades compartidas (casas y catedral) ─────────────────────────

/** Lotes de adornos (sin colisionador). */
export function decoBatches(W) {
  const M = W.mats;
  return {
    stone: W.batches.get('decoStone', W.boxGeo, M.stone, { name: 'decoStone' }),
    paint: W.batches.get('decoPaint', W.boxGeo, M.paint, { name: 'decoPaint' }),
    iron: W.batches.get('decoIron', W.boxGeo, M.iron, { name: 'decoIron', castShadow: true }),
    brick: W.batches.get('decoBrick', W.boxGeo, M.brick, { name: 'decoBrick' }),
    ridge: W.batches.get('decoRidge', W.boxGeo, M.roof, { name: 'decoRidge' }),
    wood: W.batches.get('decoWood', W.boxGeo, M.wood, { name: 'decoWood' }),
  };
}

/** Bloque vivo de cualquiera de los muros que contiene el punto del mundo (x, y, z) → {wall, k} o null. */
export function findCell(walls, x, y, z, slack = 0.12) {
  for (const w of walls) {
    const dx = x - w.x, dz = z - w.z;
    const u = dx * w.cos - dz * w.sin, n = dx * w.sin + dz * w.cos;
    if (Math.abs(n) > w.t / 2 + slack || u < -w.L / 2 - 0.02 || u > w.L / 2 + 0.02) continue;
    const k = w.cellAt(Math.max(-w.L / 2 + 1e-3, Math.min(w.L / 2 - 1e-3, u)), y);
    if (k >= 0) return { wall: w, k };
  }
  return null;
}

/**
 * Adorno colgado de un bloque. Posición en coordenadas del muro `wall` (u, y, n = hacia fuera desde el eje del muro).
 * `probe` = [u, y] del bloque que lo sostiene (por defecto el propio punto). Devuelve false si el bloque no existe.
 */
export function deco(batch, wall, u, y, n, sx, sy, sz, color, o = {}) {
  const pu = o.probe ? o.probe[0] : u, py = o.probe ? o.probe[1] : y;
  let host = null;
  if (o.walls) {
    const p = wall.world(pu, py, 0);
    host = findCell(o.walls, p.x, py, p.z);
  } else {
    const k = wall.cellAt(pu, py);
    if (k >= 0) host = { wall, k };
  }
  if (!host && !o.free) return false;
  const p = wall.world(u, y, n);
  const index = batch.add({ x: p.x, y: p.y, z: p.z, sx, sy, sz, yaw: wall.yaw + (o.yaw || 0), pitch: o.pitch || 0, roll: o.roll || 0, color: color ?? 0xffffff });
  if (host) host.wall.attach(host.k, { batch, index });
  else if (o.piece) o.piece.decos.push({ batch, index });
  return true;
}

/** Material con color por vértice que comparte el parche de UV de mundo del original. */
export function vcMaterial(W, key) {
  const k = key + 'VC';
  if (!W.mats[k]) {
    const base = W.mats[key];
    const m = base.clone();
    m.vertexColors = true;
    m.onBeforeCompile = base.onBeforeCompile;
    m.customProgramCacheKey = () => base.customProgramCacheKey() + '-vc';
    W.mats[k] = m;
  }
  return W.mats[k];
}

/** Acumulador de triángulos con color por vértice y dos grupos de material (0 = cubierta, 1 = muro). */
class TriBuf {
  constructor() { this.g = [[], []]; }
  tri(grp, a, b, c, col, uvs, hint) {
    // orienta la cara hacia `hint` (normal deseada aproximada)
    if (hint) {
      const e1x = b[0] - a[0], e1y = b[1] - a[1], e1z = b[2] - a[2], e2x = c[0] - a[0], e2y = c[1] - a[1], e2z = c[2] - a[2];
      const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
      if (nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) { const t = b; b = c; c = t; if (uvs) uvs = [uvs[0], uvs[2], uvs[1]]; }
    }
    const L = this.g[grp];
    const U = uvs || [[0, 0], [1, 0], [0, 1]];
    L.push([a, U[0], col], [b, U[1], col], [c, U[2], col]);
  }
  quad(grp, a, b, c, d, col, uvs, hint) {
    const U = uvs || [[0, 0], [1, 0], [1, 1], [0, 1]];
    this.tri(grp, a, b, c, col, [U[0], U[1], U[2]], hint);
    this.tri(grp, a, c, d, col, [U[0], U[2], U[3]], hint);
  }
  mark() { return [this.g[0].length, this.g[1].length]; }
}

/**
 * Tejado a dos aguas por tramos, en un solo Mesh por edificio. Cada tramo es una pieza estructural
 * (colisionador propio) que depende de los bloques de coronación que tiene debajo.
 * o: {cx, cz, along:'x'|'z', L (largo cumbrera), Wd (ancho), yE (alero), rh (altura), over (vuelo), segLen,
 *     roofMat:'roofVC'|'slateVC', tint, gableKey, gableTint, gableT, gables:[bool,bool], walls, broken, rand,
 *     chimney, ridgeTint, eaveDrop}
 */
export function buildGableRoof(W, o) {
  const rand = o.rand || W.rand;
  const D = decoBatches(W);
  const ew = o.Wd / 2 + (o.over ?? 0.5), half = o.L / 2, el = half + (o.over ?? 0.5) * 0.7;
  const yE = o.yE, rh = o.rh, yR = yE + rh, thick = 0.16;
  const nSeg = Math.max(1, Math.round(o.L / (o.segLen || 3.2)));
  const col = new THREE.Color(o.tint ?? 0xffffff);
  const under = new THREE.Color(0x4a3a2c);
  const gcol = new THREE.Color(o.gableTint ?? 0xffffff);
  const buf = new TriBuf();
  const S = 0.32; // escala de UV de las tejas
  const segs = [];
  // local: x a lo largo de la cumbrera, z transversal. Conversión a mundo:
  const toW = (x, y, z) => (o.along === 'x' ? [x, y, z] : [z, y, -x]);
  const P = (x, y, z) => toW(x, y, z);
  const hintW = (x, y, z) => toW(x, y, z);
  const slopeY = (zz) => yR - (rh * Math.abs(zz)) / ew;
  for (let s = 0; s < nSeg; s++) {
    const a = s === 0 ? -el : -half + (o.L * s) / nSeg, b = s === nSeg - 1 ? el : -half + (o.L * (s + 1)) / nSeg;
    const missing = o.broken && rand() < o.broken * 0.55 ? (rand() < 0.5 ? -1 : 1) : 0; // falta un faldón
    const m0 = buf.mark();
    const cs = col.clone().multiplyScalar(0.9 + rand() * 0.14);
    for (const zs of [-1, 1]) {
      if (zs === missing) continue;
      const ze = zs * ew, sl = Math.hypot(ew, rh);
      // cara superior
      buf.quad(0, P(a, yE, ze), P(b, yE, ze), P(b, yR, 0), P(a, yR, 0), cs, [[a * S, 0], [b * S, 0], [b * S, sl * S], [a * S, sl * S]], hintW(0, 1, zs * rh / ew));
      // cara inferior (tablazón oscura)
      buf.quad(0, P(a, yE - thick, ze), P(b, yE - thick, ze), P(b, yR - thick, 0), P(a, yR - thick, 0), under, null, hintW(0, -1, -zs * rh / ew));
      // canto del alero
      buf.quad(0, P(a, yE, ze), P(b, yE, ze), P(b, yE - thick, ze), P(a, yE - thick, ze), under, null, hintW(0, 0, zs));
      // cantos de los extremos
      for (const [x, sx] of [[a, -1], [b, 1]]) if ((sx < 0 && s === 0) || (sx > 0 && s === nSeg - 1)) {
        buf.quad(0, P(x, yE, ze), P(x, yR, 0), P(x, yR - thick, 0), P(x, yE - thick, ze), under, null, hintW(sx, 0, 0));
      }
    }
    // hastiales (en el plano exterior del muro de fachada)
    for (const [x, sx, end] of [[-half, -1, 0], [half, 1, 1]]) {
      if ((end === 0 && s !== 0) || (end === 1 && s !== nSeg - 1) || !(o.gables?.[end] ?? true)) continue;
      const wz = o.Wd / 2, yTopW = o.yTopWall ?? yE + 0.1;
      const ap = slopeY(0) - thick, side = slopeY(wz) - thick;
      for (const [xx, sgn] of [[x, sx], [x - sx * (o.gableT || 0.4), -sx]]) {
        const base = Math.max(side, yTopW);
        if (side > yTopW + 0.01) buf.quad(1, P(xx, yTopW, -wz), P(xx, yTopW, wz), P(xx, side, wz), P(xx, side, -wz), gcol, null, hintW(sgn, 0, 0));
        buf.tri(1, P(xx, base, -wz), P(xx, base, wz), P(xx, ap, 0), gcol, null, hintW(sgn, 0, 0));
      }
    }
    const m1 = buf.mark();
    segs.push({ a, b, missing, r0: [m0[0], m1[0]], r1: [m0[1], m1[1]] });
  }
  // ── Geometría ──
  const all = [...buf.g[0], ...buf.g[1]];
  const n = all.length;
  const pos = new Float32Array(n * 3), uv = new Float32Array(n * 2), cc = new Float32Array(n * 3);
  all.forEach((v, i) => { pos.set(v[0], i * 3); uv.set(v[1], i * 2); cc[i * 3] = v[2].r; cc[i * 3 + 1] = v[2].g; cc[i * 3 + 2] = v[2].b; });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.BufferAttribute(cc, 3));
  g.addGroup(0, buf.g[0].length, 0);
  g.addGroup(buf.g[0].length, buf.g[1].length, 1);
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, [W.mats[o.roofMat || 'roofVC'], vcMaterial(W, o.gableKey || 'plaster')]);
  mesh.position.set(o.cx, 0, o.cz);
  mesh.castShadow = mesh.receiveShadow = true;
  W.scene.add(mesh); W.meshes.push(mesh);
  const off1 = buf.g[0].length;
  const worldXZ = (x, z) => { const q = toW(x, 0, z); return [o.cx + q[0], o.cz + q[2]]; };

  // ── Piezas estructurales y adornos por tramo ──
  const ridgeCol = tintVar(o.ridgeTint ?? 0xb08070, 1);
  for (let s = 0; s < segs.length; s++) {
    const sg = segs[s];
    // apoyos: bloques de coronación bajo el tramo (aleros) y hastiales en los extremos
    const sup = [];
    const yProbe = (o.yTopWall ?? yE) - 0.25;
    for (let x = Math.max(sg.a, -half + 0.2); x <= Math.min(sg.b, half - 0.2) + 1e-3; x += 0.6) {
      for (const zz of [-o.Wd / 2 + 0.2, o.Wd / 2 - 0.2]) {
        const [wx, wz] = worldXZ(x, zz);
        const c = findCell(o.walls || [], wx, yProbe, wz, 0.3);
        if (c && !sup.some((q) => q.wall === c.wall && q.k === c.k)) sup.push(c);
      }
    }
    for (const [x, end] of [[-half + 0.2, 0], [half - 0.2, 1]]) {
      if ((end === 0 && s !== 0) || (end === 1 && s !== segs.length - 1)) continue;
      for (const zz of [-1.2, 0, 1.2]) {
        const [wx, wz] = worldXZ(x, zz);
        const c = findCell(o.walls || [], wx, yProbe, wz, 0.3);
        if (c && !sup.some((q) => q.wall === c.wall && q.k === c.k)) sup.push(c);
      }
    }
    const pc = W.masonry.piece(sup);
    // colisionador del tramo (mitad baja del volumen, como antes)
    const c0 = worldXZ(sg.a, -ew), c1 = worldXZ(sg.b, ew);
    const box = new THREE.Box3(
      new THREE.Vector3(Math.min(c0[0], c1[0]), yE - 0.2, Math.min(c0[1], c1[1])),
      new THREE.Vector3(Math.max(c0[0], c1[0]), yE + rh * 0.55, Math.max(c0[1], c1[1])));
    const id = W.physics.addStatic({
      box, material: 'wood', destructible: true, health: 140, object: mesh,
      userData: { burnable: true, structural: true, onDestroyed: () => { collapseRange(g, sg.r0, sg.r1, off1); W.masonry.pieceGone(pc); } },
    });
    W.colliders.push(id);
    pc.id = id;
    sg.pc = pc;
    // caballete (teja de cumbrera)
    if (!sg.missing) {
      const [rx, rz] = worldXZ((sg.a + sg.b) / 2, 0);
      const it = D.ridge.add({ x: rx, y: yR + 0.02, z: rz, sx: sg.b - sg.a, sy: 0.2, sz: 0.2, yaw: o.along === 'x' ? 0 : Math.PI / 2, pitch: Math.PI / 4, color: ridgeCol });
      pc.decos.push({ batch: D.ridge, index: it });
    } else {
      // faldón hundido: vigas (cabios) a la vista
      const zs = sg.missing;
      for (let x = sg.a + 0.35; x < sg.b - 0.2; x += 0.6) {
        if (rand() < 0.25) continue;
        const len = Math.hypot(ew, rh) * (rand() < 0.3 ? 0.4 + rand() * 0.4 : 1);
        const mz = zs * ew * 0.5 * (len / Math.hypot(ew, rh)), my = yR - thick - rh * 0.5 * (len / Math.hypot(ew, rh));
        const [bx, bz] = worldXZ(x, mz);
        const ang = Math.atan2(rh, ew);
        const it = D.wood.add({ x: bx, y: my, z: bz, sx: 0.1, sy: 0.14, sz: len, yaw: o.along === 'x' ? 0 : Math.PI / 2, pitch: zs * ang * (o.along === 'x' ? 1 : 1), color: 0x8a7458 });
        pc.decos.push({ batch: D.wood, index: it });
      }
    }
    // chimenea
    if (o.chimney && s === o.chimney.seg && sg.missing !== o.chimney.side) {
      const zc = o.chimney.side * ew * 0.45, base = slopeY(zc);
      const [hx, hz] = worldXZ((sg.a + sg.b) / 2, zc);
      const hgt = yR - base + 0.9;
      let it = D.brick.add({ x: hx, y: base + hgt / 2 - 0.3, z: hz, sx: 0.62, sy: hgt + 0.6, sz: 0.62, color: 0xe8d8cc });
      pc.decos.push({ batch: D.brick, index: it });
      it = D.stone.add({ x: hx, y: base + hgt + 0.02, z: hz, sx: 0.76, sy: 0.1, sz: 0.76, color: 0xcfc6b4 });
      pc.decos.push({ batch: D.stone, index: it });
    }
  }
  return { mesh, yR, segs };
}

/** Degenera (colapsa a un punto) los triángulos de un tramo de tejado ya destruido. */
function collapseRange(g, r0, r1, off1) {
  const pos = g.attributes.position;
  const kill = (from, to) => {
    if (to <= from) return;
    const x = pos.getX(from), y = pos.getY(from), z = pos.getZ(from);
    for (let i = from; i < to; i++) pos.setXYZ(i, x, y, z);
  };
  kill(r0[0], r0[1]);
  kill(off1 + r1[0], off1 + r1[1]);
  pos.needsUpdate = true;
}

/**
 * Forjado (o cubierta plana) por baldosas estructurales con huecos. Cada baldosa depende de los bloques de los
 * muros que hay justo debajo de su borde.
 */
export function buildSlab(W, walls, rect, y, th, style, o = {}) {
  const tile = o.tile || 2.8;
  const nx = Math.max(1, Math.round((rect.x1 - rect.x0) / tile)), nz = Math.max(1, Math.round((rect.z1 - rect.z0) / tile));
  const tint = o.tint ?? (style === 'wood' ? 0x9a8468 : 0xbdb8ad);
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const x0 = rect.x0 + ((rect.x1 - rect.x0) * i) / nx, x1 = rect.x0 + ((rect.x1 - rect.x0) * (i + 1)) / nx;
    const z0 = rect.z0 + ((rect.z1 - rect.z0) * j) / nz, z1 = rect.z0 + ((rect.z1 - rect.z0) * (j + 1)) / nz;
    if (o.skip?.(i, j)) continue;
    // apoyos: bloques bajo el contorno de la franja (los cuatro muros, en la proyección de la baldosa)
    const sup = [];
    const add = (x, z) => { const c = findCell(walls, x, y - 0.35, z, 0.6); if (c && !sup.some((q) => q.wall === c.wall && q.k === c.k)) sup.push(c); };
    for (let x = x0 + 0.3; x < x1; x += 0.9) { add(x, rect.z0 - 0.2); add(x, rect.z1 + 0.2); }
    for (let z = z0 + 0.3; z < z1; z += 0.9) { add(rect.x0 - 0.2, z); add(rect.x1 + 0.2, z); }
    const pc = sup.length ? W.masonry.piece(sup) : null;
    const it = {
      x: (x0 + x1) / 2, y: y - th / 2, z: (z0 + z1) / 2, sx: x1 - x0 + 0.004, sy: th, sz: z1 - z0 + 0.004,
      color: tintVar(tint, 0.9 + W.rand() * 0.15),
      collider: {
        material: STYLE[style].phys, destructible: true, health: style === 'wood' ? 60 : 160,
        userData: { structural: true, onDestroyed: () => pc && W.masonry.pieceGone(pc) },
      },
    };
    W.styleBatch(style).add(it);
    if (pc) pc.item = it;
  }
}

// ───────────────────────── Casa ─────────────────────────

export function buildBuilding(W, b) {
  const rand = W.rand;
  const M = W.masonry;
  const D = decoBatches(W);
  const kind = b.kind || '';
  const floors = b.floors, floorH = b.floorH ?? 3.3, style = b.style || 'brick';
  const t = kind === 'tower' ? 0.7 : floorH > 5 ? 0.5 : 0.42;
  const cx = b.x, cz = b.z, w = b.w, d = b.d, hx = w / 2, hz = d / 2;
  const st = STYLE[style];
  const tint = b.tint ?? pick(rand, st.tints);
  const roofKind = b.roof || 'none';
  const ruin = b.ruin || 0;
  const fancy = style === 'plaster' || style === 'brick';
  const trim = style === 'brick' ? 0xe6dccb : style === 'plaster' ? pick(rand, [0xd9d0bf, 0xcfc5b0, 0xe4dccb]) : 0xc8c4bc;
  const shutterCol = pick(rand, SHUTTERS), frameCol = pick(rand, FRAMES);

  // Altura del terreno en la huella
  let yMin = Infinity, yMax = -Infinity;
  for (const [ox, oz] of [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1], [0, -1], [0, 1], [-1, 0], [1, 0]]) {
    const y = W.H(cx + ox * hx, cz + oz * hz);
    yMin = Math.min(yMin, y); yMax = Math.max(yMax, y);
  }
  const yFloor = yMax + 0.04, yBot = yMin - 0.7;
  const yTop = yFloor + floors * floorH;
  const flat = roofKind === 'flat' || roofKind === 'flatBroken';
  const yWall = flat ? yTop + 0.6 : yTop; // pretil integrado en el muro
  const info = { cx, cz, w, d, yFloor, top: yTop };

  // Suelo de planta baja (no destructible)
  addBox(W, 'concrete', cx, (yBot + yFloor) / 2, cz, w - 2 * t + 0.1, yFloor - yBot, d - 2 * t + 0.1, { tint: 0xb8b4a8, destructible: false, material: 'concrete' });

  // ── Huecos de fachada ──
  const doors = b.doors || [];
  const big = !!b.bigDoors;
  const tall = floorH >= 5;
  const dw = big ? 3.6 : 1.25, dh = big ? Math.min(4.2, floorH - 0.8) : Math.min(2.3, floorH - 0.5);
  const winW = tall ? 1.3 : 1.05, winH = tall ? 1.9 : 1.45, sill = tall ? floorH * 0.45 : 0.95;
  const SIDES = {
    // yaw: normal = (sin, cos). L: largo. pos: centro del muro.
    n: { yaw: Math.PI, L: w, x: cx, z: cz - hz + t / 2, ext: 0.07 },
    s: { yaw: 0, L: w, x: cx, z: cz + hz - t / 2, ext: 0.07 },
    w: { yaw: -Math.PI / 2, L: d - 2 * t, x: cx - hx + t / 2, z: cz, ext: t + 0.07 },
    e: { yaw: Math.PI / 2, L: d - 2 * t, x: cx + hx - t / 2, z: cz, ext: t + 0.07 },
  };
  const walls = [], wallBySide = {}, openingsBySide = {};
  const lines = [];
  for (let s = 0; s <= floors; s++) lines.push(yFloor + s * floorH);
  if (fancy) lines.push(yFloor + 0.55);
  for (const side of ['n', 's', 'w', 'e']) {
    const S = SIDES[side];
    const L = S.L;
    const ops = [];
    const hasDoor = doors.includes(side);
    const doorU = hasDoor ? (big || L < 6 ? 0 : (rand() < 0.5 ? -1 : 1) * Math.min(L * 0.22, L / 2 - dw / 2 - 1.1) * (rand() < 0.4 ? 0 : 1)) : 0;
    const blind = !hasDoor && (side === 'w' || side === 'e') && rand() < 0.3 && kind === '';
    const balcony = b.balcony === side && floors > 1;
    for (let f = 0; f < floors; f++) {
      const y0 = yFloor + f * floorH;
      if (hasDoor && f === 0) ops.push({ u0: doorU - dw / 2, u1: doorU + dw / 2, y0: yBot - 1, y1: y0 + dh, door: true, floor: f });
      if (kind === 'tower') {
        if (!(hasDoor && f === 0)) ops.push({ u0: -0.45, u1: 0.45, y0: y0 + floorH * 0.62, y1: y0 + floorH * 0.62 + 3.2, slit: true, floor: f });
        continue;
      }
      if (blind) continue;
      const nWin = Math.max(1, Math.floor((L - 0.9) / (tall ? 4.2 : 2.7)));
      for (let i = 0; i < nWin; i++) {
        const u = -L / 2 + (L / nWin) * (i + 0.5);
        if (hasDoor && f === 0 && Math.abs(u - doorU) < dw / 2 + winW / 2 + 0.45) continue;
        const french = balcony && f >= 1;
        const v0 = french ? 0.02 : sill, v1 = french ? Math.min(2.35, floorH - 0.5) : Math.min(sill + winH, floorH - 0.45);
        ops.push({ u0: u - winW / 2, u1: u + winW / 2, y0: y0 + v0, y1: y0 + v1, floor: f, french });
      }
    }
    const wall = M.wall({ x: S.x, z: S.z, yaw: S.yaw, L, t, yBot, yTop: yWall, style, tint, openings: ops, lines, ends: [true, true] });
    wall.side = side; wall.ext = S.ext;
    walls.push(wall); wallBySide[side] = wall; openingsBySide[side] = ops;
  }

  M.linkCorners(walls);
  // ── Daños previos ──
  if (ruin > 0) {
    const topFree = roofKind === 'none' || roofKind === 'flatBroken';
    for (const wall of walls) {
      if (topFree) wall.breakTop(ruin * (roofKind === 'none' ? 0.85 : 0.35), rand, yTop - floorH * 1.3);
    }
    const nHoles = Math.round(ruin * (2 + rand() * 3));
    for (let h = 0; h < nHoles; h++) {
      const wall = walls[Math.floor(rand() * walls.length)];
      const u = (rand() - 0.5) * wall.L * 0.8, y = yFloor + 0.6 + rand() * (yTop - yFloor - 1.2);
      wall.punch(u, y, 0.7 + rand() * 1.0, 0.6 + rand() * 0.7);
    }
    for (const wall of walls) wall.settle();
  }
  for (const wall of walls) wall.emit(W);

  // ── Adornos ──
  for (const wall of walls) {
    const side = wall.side, ops = openingsBySide[side];
    const L = wall.L, n0 = t / 2, ext = wall.ext;
    // bandas horizontales: troceadas por bloque para que caigan con él
    const band = (yc, hgt, depth, color, batch = D.stone) => {
      for (let i = 0; i < wall.nu; i++) {
        let u0 = wall.us[i], u1 = wall.us[i + 1];
        if (i === 0) u0 -= ext; if (i === wall.nu - 1) u1 += ext;
        deco(batch, wall, (u0 + u1) / 2, yc, n0 + depth / 2, u1 - u0, hgt, depth, color, { probe: [(wall.us[i] + wall.us[i + 1]) / 2, Math.min(yc, wall.ys[wall.nv] - 0.05)] });
      }
    };
    if (fancy) band(yFloor - 0.08, 1.26, 0.07, tintVar(trim, 0.85)); // zócalo (de yFloor-0.71 a +0.55)
    if (fancy || style === 'concrete') {
      if (!flat) { band(yTop - 0.16, 0.3, 0.2, trim); band(yTop - 0.38, 0.12, 0.1, trim); } // cornisa
      else band(yWall - 0.05, 0.12, 0.08, trim); // albardilla del pretil
      for (let f = 1; f < floors; f++) band(yFloor + f * floorH + 0.06, 0.16, 0.07, trim); // imposta
    }
    // sillares de esquina (sólo en n/s, que llevan la esquina; se ven también en la cara lateral)
    if (fancy && (side === 'n' || side === 's') && kind !== 'barn') {
      let k = 0;
      for (let y = yFloor + 0.55; y < yTop - 0.4; y += 0.42, k++) {
        const long = k % 2 === 0;
        for (const end of [-1, 1]) {
          const lenF = long ? 0.62 : 0.36;
          const u = end * (L / 2 - lenF / 2 + 0.03);
          deco(D.stone, wall, u, y + 0.2, n0 + 0.025, lenF, 0.38, 0.05, tintVar(trim, 0.95 + rand() * 0.08), { probe: [end * (L / 2 - 0.1), y + 0.2] });
          // cara lateral: la esquina de este muro (grosor t) más un trozo del muro lateral
          const lenS = long ? 0.36 : 0.62;
          const p = wall.world(end * (L / 2 + 0.025), y + 0.2, n0 - lenS / 2 + 0.03);
          const k2 = wall.cellAt(end * (L / 2 - 0.1), y + 0.2);
          if (k2 >= 0) {
            const idx = D.stone.add({ x: p.x, y: p.y, z: p.z, sx: 0.05, sy: 0.38, sz: lenS, yaw: wall.yaw, color: tintVar(trim, 0.95 + rand() * 0.08) });
            wall.attach(k2, { batch: D.stone, index: idx });
          }
        }
      }
    }
    // canecillos bajo el alero (sólo muros de alero de tejados a dos aguas)
    const ridgeX = w >= d;
    const eaveWall = (ridgeX && (side === 'n' || side === 's')) || (!ridgeX && (side === 'w' || side === 'e'));
    if (!flat && roofKind !== 'none' && roofKind !== 'pyramid' && eaveWall && fancy) {
      for (let u = -L / 2 + 0.35; u < L / 2 - 0.2; u += 0.62) deco(D.wood, wall, u, yTop + 0.04, n0 + 0.15, 0.09, 0.12, 0.3, 0x6e5a44, { probe: [u, yTop - 0.2] });
    }
    // tabla de relleno entre la coronación y el faldón (muros de alero)
    if (!flat && roofKind !== 'none' && roofKind !== 'pyramid' && eaveWall) {
      for (let i = 0; i < wall.nu; i++) {
        const u0 = wall.us[i], u1 = wall.us[i + 1];
        deco(D.wood, wall, (u0 + u1) / 2, yTop + 0.17, 0, u1 - u0, 0.34, t, 0x5e4a38, { probe: [(u0 + u1) / 2, yTop - 0.2] });
      }
    }
    // huecos
    for (const op of ops) {
      const uc = (op.u0 + op.u1) / 2, ow = op.u1 - op.u0;
      if (op.slit) continue;
      if (op.door) {
        const y0 = yFloor, y1 = op.y1;
        if (fancy) {
          deco(D.stone, wall, op.u0 - 0.09, (y0 + y1) / 2, n0 + 0.03, 0.18, y1 - y0, 0.06, trim, { probe: [op.u0 - 0.15, y0 + 0.8] });
          deco(D.stone, wall, op.u1 + 0.09, (y0 + y1) / 2, n0 + 0.03, 0.18, y1 - y0, 0.06, trim, { probe: [op.u1 + 0.15, y0 + 0.8] });
          deco(D.stone, wall, uc, y1 + 0.12, n0 + 0.04, ow + 0.4, 0.24, 0.08, trim, { probe: [uc, y1 + 0.3] });
        }
        deco(D.stone, wall, uc, yFloor - 0.08, n0 + 0.22, ow + 0.3, 0.16, 0.5, tintVar(trim, 0.8), { probe: [op.u0 - 0.15, yFloor + 0.3] }); // escalón
        // hoja de puerta entreabierta (hacia dentro) o arrancada
        if (!big && rand() > 0.3) {
          const a = 0.9 + rand() * 0.9, hw = ow - 0.06;
          const hu = op.u0 + 0.04, hn = -n0 + 0.06;
          const lu = hu + Math.cos(a) * hw / 2, ln = hn - Math.sin(a) * hw / 2;
          deco(D.paint, wall, lu, yFloor + (dh - 0.04) / 2, ln, hw, dh - 0.04, 0.06, pick(rand, SHUTTERS), { yaw: a, probe: [op.u0 - 0.15, yFloor + 1] });
        } else if (big) {
          const a = 1.2 + rand() * 0.6;
          for (const sgn of [-1, 1]) {
            if (rand() < 0.35) continue;
            const hw = ow / 2 - 0.05, hu = sgn < 0 ? op.u0 + 0.05 : op.u1 - 0.05, hn = n0 + 0.04;
            const aa = sgn < 0 ? -a : a;
            const lu = hu - sgn * Math.cos(a) * hw / 2, ln = hn + Math.sin(a) * hw / 2;
            deco(D.paint, wall, lu, yFloor + (dh - 0.1) / 2, ln, hw, dh - 0.1, 0.08, 0x7a5a3a, { yaw: aa, probe: [sgn < 0 ? op.u0 - 0.2 : op.u1 + 0.2, yFloor + 1] });
          }
        }
        continue;
      }
      // ventana
      const y0 = op.y0, y1 = op.y1, oh = y1 - y0, yc = (y0 + y1) / 2;
      const left = [op.u0 - 0.15, yc], right = [op.u1 + 0.15, yc];
      if (!op.french) deco(D.stone, wall, uc, y0 - 0.05, n0 + 0.06, ow + 0.24, 0.1, 0.24, trim, { probe: [uc, y0 - 0.25] }); // alféizar
      if (fancy) {
        deco(D.stone, wall, op.u0 - 0.07, yc, n0 + 0.025, 0.14, oh + 0.04, 0.05, trim, { probe: left });
        deco(D.stone, wall, op.u1 + 0.07, yc, n0 + 0.025, 0.14, oh + 0.04, 0.05, trim, { probe: right });
        deco(D.stone, wall, uc, y1 + 0.1, n0 + 0.035, ow + 0.34, 0.2, 0.07, trim, { probe: [uc, y1 + 0.3] }); // dintel
        if (style === 'brick') deco(D.stone, wall, uc, y1 + 0.12, n0 + 0.05, 0.22, 0.26, 0.08, trim, { probe: [uc, y1 + 0.3] }); // clave
      }
      // carpintería (retranqueada): marco, montante y travesaño; a veces rota
      const fn = -n0 + 0.14, fcol = frameCol;
      if (rand() > 0.2) {
        deco(D.paint, wall, op.u0 + 0.03, yc, fn, 0.06, oh, 0.07, fcol, { probe: left });
        deco(D.paint, wall, op.u1 - 0.03, yc, fn, 0.06, oh, 0.07, fcol, { probe: right });
        deco(D.paint, wall, uc, y1 - 0.03, fn, ow, 0.06, 0.07, fcol, { probe: [uc, y1 + 0.3] });
        deco(D.paint, wall, uc, y0 + 0.03, fn, ow, 0.06, 0.07, fcol, { probe: [uc, y0 - 0.25] });
        if (rand() > 0.35) deco(D.paint, wall, uc, yc, fn, 0.05, oh - 0.1, 0.05, fcol, { probe: left, roll: (rand() - 0.5) * 0.15 });
        if (!op.french && rand() > 0.4) deco(D.paint, wall, uc, y0 + oh * 0.62, fn, ow - 0.1, 0.05, 0.05, fcol, { probe: left });
      }
      // contraventanas abiertas contra la fachada
      if (fancy && rand() < 0.75) {
        const lw = ow / 2 + 0.02;
        for (const sgn of [-1, 1]) {
          const r = rand();
          if (r < 0.18) continue; // arrancada
          const u = sgn < 0 ? op.u0 - lw / 2 - 0.16 : op.u1 + lw / 2 + 0.16;
          const askew = r < 0.32 ? (rand() - 0.5) * 0.5 : 0;
          deco(D.paint, wall, u, yc - Math.abs(askew) * 0.3, n0 + 0.035, lw, oh, 0.04, tintVar(shutterCol, 0.88 + rand() * 0.2), { roll: askew, probe: [sgn < 0 ? op.u0 - 0.3 : op.u1 + 0.3, yc] });
          // listones horizontales de la persiana
          deco(D.paint, wall, u, yc + oh * 0.3, n0 + 0.06, lw * 0.9, 0.05, 0.02, tintVar(shutterCol, 0.75), { roll: askew, probe: [sgn < 0 ? op.u0 - 0.3 : op.u1 + 0.3, yc] });
          deco(D.paint, wall, u, yc - oh * 0.3, n0 + 0.06, lw * 0.9, 0.05, 0.02, tintVar(shutterCol, 0.75), { roll: askew, probe: [sgn < 0 ? op.u0 - 0.3 : op.u1 + 0.3, yc] });
        }
      }
      // balcón de forja
      if (op.french) {
        const by = y0 - 0.02, probe = [uc, by - 0.3];
        const bw = ow + 0.7, bd = 0.78;
        if (deco(D.stone, wall, uc, by - 0.07, n0 + bd / 2, bw, 0.14, bd, trim, { probe })) {
          for (const sgn of [-1, 1]) deco(D.stone, wall, uc + sgn * (bw / 2 - 0.15), by - 0.3, n0 + 0.22, 0.14, 0.32, 0.4, trim, { probe });
          deco(D.iron, wall, uc, by + 0.98, n0 + bd - 0.04, bw, 0.05, 0.05, 0x222222, { probe });
          deco(D.iron, wall, uc, by + 0.12, n0 + bd - 0.04, bw, 0.03, 0.03, 0x222222, { probe });
          for (let u = uc - bw / 2 + 0.03; u <= uc + bw / 2 - 0.02; u += 0.13) deco(D.iron, wall, u, by + 0.55, n0 + bd - 0.04, 0.018, 0.86, 0.018, 0x222222, { probe });
          for (const sgn of [-1, 1]) {
            deco(D.iron, wall, uc + sgn * (bw / 2 - 0.02), by + 0.98, n0 + bd / 2, 0.05, 0.05, bd, 0x222222, { probe });
            for (let nn = n0 + 0.12; nn < n0 + bd - 0.06; nn += 0.13) deco(D.iron, wall, uc + sgn * (bw / 2 - 0.02), by + 0.55, nn, 0.018, 0.86, 0.018, 0x222222, { probe });
          }
        }
      }
    }
  }

  // ── Escaleras y forjados ──
  const OPP = { n: 's', s: 'n', e: 'w', w: 'e' };
  const iw = w - 2 * t, id = d - 2 * t;
  const nSteps = Math.ceil(floorH / 0.3), rise = floorH / nSteps, tread = 0.4, run = nSteps * tread, sw = 1.2;
  let sideA = null;
  const canRun = (side) => (side === 'n' || side === 's' ? iw : id) >= run + 1.0 && (side === 'n' || side === 's' ? id : iw) >= sw * 2 + 1.0;
  if (floors > 1 && kind !== 'tower') {
    for (const s of ['s', 'n', 'e', 'w']) if (!doors.includes(s) && canRun(s)) { sideA = s; break; }
    if (!sideA) for (const s of ['s', 'n']) if (canRun(s) && !doors.includes(OPP[s])) { sideA = s; break; }
  }
  const x0 = cx - hx + t, x1 = cx + hx - t, z0 = cz - hz + t, z1 = cz + hz - t;
  const stairRect = (k) => {
    const side = k % 2 === 1 ? sideA : OPP[sideA];
    const alongX = side === 'n' || side === 's';
    let pc;
    if (side === 's') pc = z1 - sw / 2 - 0.05; else if (side === 'n') pc = z0 + sw / 2 + 0.05;
    else if (side === 'e') pc = x1 - sw / 2 - 0.05; else pc = x0 + sw / 2 + 0.05;
    const amin = (alongX ? x0 : z0) + 0.05;
    return { side, alongX, pc, amin, amax: amin + run };
  };
  const slabStyle = style === 'concrete' ? 'concrete' : 'wood';
  for (let k = 1; k < floors; k++) {
    const Y = yFloor + k * floorH;
    const holes = [];
    if (sideA) {
      const r = stairRect(k);
      const odd = k % 2 === 1;
      const yBase = yFloor + (k - 1) * floorH;
      for (let i = 0; i < nSteps; i++) {
        const along = odd ? r.amin + tread / 2 + i * tread : r.amax - tread / 2 - i * tread;
        const top = yBase + (i + 1) * rise;
        const sx = r.alongX ? tread : sw, sz = r.alongX ? sw : tread;
        const px = r.alongX ? along : r.pc, pz = r.alongX ? r.pc : along;
        addBox(W, 'concrete', px, (yBase + top) / 2, pz, sx, top - yBase, sz, { tint: 0xa8a49a, destructible: false, material: 'concrete' });
      }
      holes.push(r.alongX ? { x0: r.amin, x1: r.amax, z0: r.pc - sw / 2 - 0.02, z1: r.pc + sw / 2 + 0.02 } : { x0: r.pc - sw / 2 - 0.02, x1: r.pc + sw / 2 + 0.02, z0: r.amin, z1: r.amax });
    }
    const rects = [{ x0, x1, z0, z1 }];
    for (const h of holes) {
      const out = [];
      for (const r of rects) {
        const ix0 = Math.max(r.x0, h.x0), ix1 = Math.min(r.x1, h.x1), iz0 = Math.max(r.z0, h.z0), iz1 = Math.min(r.z1, h.z1);
        if (ix0 >= ix1 || iz0 >= iz1) { out.push(r); continue; }
        if (ix0 > r.x0) out.push({ x0: r.x0, x1: ix0, z0: r.z0, z1: r.z1 });
        if (ix1 < r.x1) out.push({ x0: ix1, x1: r.x1, z0: r.z0, z1: r.z1 });
        if (iz0 > r.z0) out.push({ x0: ix0, x1: ix1, z0: r.z0, z1: iz0 });
        if (iz1 < r.z1) out.push({ x0: ix0, x1: ix1, z0: iz1, z1: r.z1 });
      }
      rects.length = 0; rects.push(...out);
    }
    for (const r of rects) {
      if (r.x1 - r.x0 < 0.03 || r.z1 - r.z0 < 0.03) continue;
      buildSlab(W, walls, { x0: r.x0, x1: r.x1, z0: r.z0, z1: r.z1 }, Y, 0.24, slabStyle);
    }
  }

  // ── Cubierta ──
  if (flat) {
    const broken = roofKind === 'flatBroken';
    buildSlab(W, walls, { x0, x1, z0, z1 }, yTop, 0.3, 'concrete', { tile: 3.2, tint: 0xa9a59b, skip: broken ? () => rand() < 0.3 : null });
  } else if (roofKind === 'gable' || roofKind === 'gableBroken') {
    const ridgeX = w >= d;
    const L = ridgeX ? w : d, Wd = ridgeX ? d : w;
    const rh = b.roofH ?? Math.max(1.6, Wd * 0.36);
    info.roof = buildGableRoof(W, {
      cx, cz, along: ridgeX ? 'x' : 'z', L, Wd, yE: yTop + 0.12, yTopWall: yTop, rh, over: 0.5, segLen: 3,
      roofMat: 'roofVC', tint: pick(rand, ROOF_TINTS), gableKey: style, gableTint: tintVar(tint, 0.97), gableT: t,
      walls, broken: roofKind === 'gableBroken' ? 0.9 : ruin > 0.35 ? 0.25 : 0, rand,
      chimney: fancy && rand() < 0.75 ? { seg: Math.floor(rand() * Math.max(1, Math.round(L / 3))), side: rand() < 0.5 ? -1 : 1 } : null,
    });
  } else if (roofKind === 'pyramid') {
    // chapitel de torre: pieza que depende de la coronación de los cuatro muros
    const rh = b.roofH ?? 5, e = w / 2 + 0.35;
    const geo = new THREE.ConeGeometry(e * Math.SQRT2, rh, 4, 1);
    geo.rotateY(Math.PI / 4);
    scaleUV(geo, 3, 2);
    const mesh = new THREE.Mesh(geo, W.mats.roof);
    mesh.position.set(cx, yTop + rh / 2 - 0.1, cz);
    mesh.castShadow = mesh.receiveShadow = true;
    W.scene.add(mesh); W.meshes.push(mesh);
    const sup = [];
    for (const wall of walls) for (let i = 0; i < wall.nu; i++) { const k = wall.idx(i, wall.nv - 1); if (wall.alive[k]) sup.push({ wall, k }); }
    const pc = M.piece(sup);
    const box = new THREE.Box3(new THREE.Vector3(cx - e, yTop - 0.2, cz - e), new THREE.Vector3(cx + e, yTop + rh * 0.5, cz + e));
    pc.id = W.physics.addStatic({ box, material: 'wood', destructible: true, health: 150, object: mesh, userData: { structural: true, onDestroyed: () => M.pieceGone(pc) } });
    W.colliders.push(pc.id);
  }

  // Interior: algunas cajas y mobiliario como cobertura
  if (kind !== 'tower' && W.props) {
    const nC = Math.min(3, 1 + Math.floor(rand() * 2.4));
    for (let i = 0; i < nC; i++) {
      const px = x0 + 0.9 + rand() * (iw - 1.8), pz = z0 + 0.9 + rand() * (id - 1.8);
      if (doors.some((s) => (s === 'n' && pz < z0 + 1.6) || (s === 's' && pz > z1 - 1.6) || (s === 'w' && px < x0 + 1.6) || (s === 'e' && px > x1 - 1.6))) continue;
      if (sideA && floors > 1) continue;
      W.props.crate(px, yFloor, pz, rand() * 3, 0.8 + rand() * 0.4);
    }
  }
  if (ruin > 0.25) W.rubbleAround(cx, cz, hx + 1.2, hz + 1.2, Math.round(6 + ruin * 18));
  W.hf.markFootprint(cx - hx, cz - hz, cx + hx, cz + hz, 255, 1.2);
  info.walls = walls;
  return info;
}

// ───────────────────────── Otras estructuras ─────────────────────────

export function buildRuinedWall(W, wall) {
  const { x, z, len, axis, h } = wall;
  const rand = W.rand;
  const yMid = W.H(x, z);
  const L = len, t = 0.5;
  const yBot = yMid - 0.6;
  const wl = W.masonry.wall({ x, z, yaw: axis === 'x' ? 0 : Math.PI / 2, L, t, yBot, yTop: yMid + h, style: 'brick', tint: pick(rand, STYLE.brick.tints), openings: [], maxW: 1.1, maxH: 0.9, ends: [false, false] });
  wl.breakTop(0.55, rand, yMid + 0.5);
  wl.settle();
  wl.emit(W);
  // la cobertura la dan los propios bloques bajos (cover 'high' en la fila del suelo)
  W.rubbleAround(x, z, axis === 'x' ? len / 2 + 0.6 : 1, axis === 'x' ? 1 : len / 2 + 0.6, 8);
}

export function buildWindmill(W, m) {
  const { x, z, r, height } = m;
  const y0 = W.H(x, z) - 0.3;
  const sides = 12;
  const geo = new THREE.CylinderGeometry(r * 0.68, r, height, sides, 1, true);
  scaleUV(geo, r * 2.5, height * 0.3);
  const body = new THREE.Mesh(geo, W.mats.plaster);
  body.position.set(x, y0 + height / 2, z);
  body.castShadow = body.receiveShadow = true;
  W.scene.add(body); W.meshes.push(body);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(r * 0.85, r * 1.1, sides), W.mats.roof);
  cap.position.set(x, y0 + height + r * 0.5, z);
  cap.castShadow = true;
  W.scene.add(cap); W.meshes.push(cap);
  const hub = new THREE.Group();
  hub.position.set(x, y0 + height * 0.8, z + r * 0.62);
  const beamGeo = new THREE.BoxGeometry(0.28, 15, 0.22), sailGeo = new THREE.BoxGeometry(2.6, 4.8, 0.06);
  for (let i = 0; i < 4; i++) {
    const arm = new THREE.Group();
    arm.rotation.z = (i * Math.PI) / 2 + 0.4;
    const beam = new THREE.Mesh(beamGeo, W.mats.wood); beam.castShadow = true;
    const sail = new THREE.Mesh(sailGeo, W.mats.canvasSand); sail.position.set(1.5, 3.8, 0.12); sail.castShadow = true;
    sail.rotation.z = 0.05;
    arm.add(beam, sail); hub.add(arm);
  }
  const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 1.2, 8), W.mats.steel);
  axle.rotation.x = Math.PI / 2; hub.add(axle);
  W.scene.add(hub); W.windmillHub = hub;
  const a = r * 1.0, c = r * 0.72;
  for (const [sx, sz] of [[a, c], [c, a]]) {
    const id = W.physics.addStatic({ box: new THREE.Box3(new THREE.Vector3(x - sx, y0, z - sz), new THREE.Vector3(x + sx, y0 + height, z + sz)), material: 'brick', object: null, userData: { windmill: true } });
    W.colliders.push(id);
  }
  W.cover.push({ box: new THREE.Box3(new THREE.Vector3(x - a, y0, z - a), new THREE.Vector3(x + a, y0 + height, z + a)), id: W.colliders[W.colliders.length - 1], kind: 'high' });
  W.hf.markFootprint(x - r - 1, z - r - 1, x + r + 1, z + r + 1, 255, 0.5);
}

/** Vida del tramo central del puente (fondo común): ~8 cañonazos de tanque o ~30 granadas bien puestas. */
export const BRIDGE_HP = 2200;

/**
 * Puente de hormigón por tramos. Los tramos que vuelan sobre el cauce (más de 1 m sobre el terreno) forman el vano
 * destructible: comparten un fondo de vida (userData.heavy) que sólo gastan los explosivos; al agotarse se cae el
 * vano entero (ver collapse.js). Devuelve las referencias que necesita BridgeCollapse.
 */
export function buildBridge(W, br) {
  const segN = Math.max(6, Math.round((br.z1 - br.z0) / 3));
  const h0 = W.H(br.x, br.z0 - 3), h1 = W.H(br.x, br.z1 + 3);
  const segL = (br.z1 - br.z0) / segN;
  const batch = W.styleBatch('concrete');
  const pool = { hp: BRIDGE_HP, max: BRIDGE_HP, kind: 'bridge' };
  const span = { br, segL, pool, segs: [] };
  let prev = null;
  for (let i = 0; i < segN; i++) {
    const zc = br.z0 + segL * (i + 0.5), t = (i + 0.5) / segN;
    let y = h0 + (h1 - h0) * t;
    for (let k = -2; k <= 2; k++) y = Math.max(y, W.H(br.x + k * 1.3, zc) - 0.05);
    y = Math.round(y * 5) / 5 + 0.1;
    if (prev !== null) y = Math.min(prev + 0.28, Math.max(prev - 0.28, y));
    prev = y;
    const inSpan = y - W.H(br.x, zc) > 1.0;
    const seg = { i, zc, y, deck: null, parapets: [], pillars: [] };
    const deckO = inSpan
      ? { tint: 0xb4b0a4, destructible: true, health: 1e9, userData: { heavy: pool, bridge: true, onDestroyed: () => W.bridgeCollapse?.trigger() } }
      : { tint: 0xb4b0a4, destructible: false };
    seg.deck = { batch, index: addBox(W, 'concrete', br.x, y - 0.3, zc, br.w, 0.6, segL + 0.04, deckO) };
    for (const sx of [-1, 1]) seg.parapets.push({ batch, index: addBox(W, 'concrete', br.x + sx * (br.w / 2 - 0.12), y + 0.45, zc, 0.24, 0.9, segL + 0.04, { tint: 0xa8a49a, health: 120, cover: 'low' }) });
    if (i % 3 === 1) for (const sx of [-1, 1]) {
      const gy = W.H(br.x + sx * (br.w / 2 - 0.6), zc);
      if (y - gy > 0.9) seg.pillars.push({ batch, index: addBox(W, 'concrete', br.x + sx * (br.w / 2 - 0.6), (gy + y - 0.5) / 2 - 0.2, zc, 0.7, y - gy - 0.1, 0.7, { tint: 0x9a968c, destructible: false }) });
    }
    if (inSpan) span.segs.push(seg);
  }
  return span;
}

export { CELL_HEALTH };
