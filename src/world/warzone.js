// El pueblo como línea del frente: días de combate encima.
//  - placeWarzone (antes de construir los lotes): coches y carros quemados, restos de un tanque, cajas de munición,
//    sacos reventados, más alambradas y erizos en la tierra de nadie, y puntos de humo permanente.
//  - damageTown (después): boquetes de obús y tejados hundidos en casas del pueblo (retirando sillares sin efectos,
//    con el mismo apoyo estructural que en partida), ventanas tapiadas con tablones y cascotes al pie.
//  - addCraters (después): cráteres en prados, caminos y calles, sólo donde no hay nada encima.
// Determinista: semillas propias. W.rand se sustituye mientras se coloca, para no alterar la secuencia que usan el
// resto del atrezo y la vegetación (las claves de red de los destructibles existentes no cambian).
import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';
import { ROADS, FLAGS, BASES, BUILDINGS, CREEK, makePolyline } from './layout.js';
import { aabbFor, BatchSet } from './instancing.js';
import { merge, xform, makeCartGeo, vehicleParts } from './props.js';
import { hideInstance } from './masonry.js';

const TOWN = 72; // radio (m) del pueblo alrededor de la plaza

// ───────────── Índice de ocupación (todo lo ya colocado, con o sin colisión) ─────────────
class Occupancy {
  constructor(cell = 6) { this.cell = cell; this.map = new Map(); }
  key(ix, iz) { return ix * 8192 + iz; }
  addBox(x0, z0, x1, z1) {
    const c = this.cell, b = { x0, z0, x1, z1 };
    for (let ix = Math.floor(x0 / c); ix <= Math.floor(x1 / c); ix++) {
      for (let iz = Math.floor(z0 / c); iz <= Math.floor(z1 / c); iz++) {
        const k = this.key(ix, iz);
        (this.map.get(k) ?? this.map.set(k, []).get(k)).push(b);
      }
    }
  }
  addItem(it) {
    const c = it.collider;
    if (c) {
      const s = c.size || [it.sx ?? 1, it.sy ?? 1, it.sz ?? 1];
      const b = aabbFor(it.x, it.y, it.z, it.yaw || 0, s[0], s[1], s[2]);
      this.addBox(b.min.x, b.min.z, b.max.x, b.max.z);
    } else {
      const r = Math.min(4, Math.max(it.sx ?? 0.6, it.sz ?? 0.6) * 0.6);
      this.addBox(it.x - r, it.z - r, it.x + r, it.z + r);
    }
  }
  /** ¿Hay algo a menos de `r` del rectángulo [x0,x1]×[z0,z1]? */
  hitRect(x0, z0, x1, z1, r = 0) {
    const c = this.cell;
    for (let ix = Math.floor((x0 - r) / c); ix <= Math.floor((x1 + r) / c); ix++) {
      for (let iz = Math.floor((z0 - r) / c); iz <= Math.floor((z1 + r) / c); iz++) {
        const l = this.map.get(this.key(ix, iz));
        if (!l) continue;
        for (const b of l) if (b.x1 > x0 - r && b.x0 < x1 + r && b.z1 > z0 - r && b.z0 < z1 + r) return true;
      }
    }
    return false;
  }
  hit(x, z, r) { return this.hitRect(x, z, x, z, r); }
}

function occupancyOf(W, sets) {
  const occ = new Occupancy();
  for (const set of sets) for (const b of set.map.values()) for (const it of b.items) occ.addItem(it);
  for (const c of W.physics.statics.values()) occ.addBox(c.box.min.x, c.box.min.z, c.box.max.x, c.box.max.z);
  return occ;
}

// ───────────── Geometrías ─────────────
/** Saco terrero suelto (mismo perfil que los muros de sacos). */
function bagGeo() {
  const bw = 0.5, bh = 0.2, bd = 0.3;
  const g = new THREE.BoxGeometry(bw * 0.97, bh, bd * 0.97, 2, 1, 1);
  const p = g.attributes.position;
  const hx = bw * 0.485, hy = bh / 2, hz = bd * 0.485;
  for (let k = 0; k < p.count; k++) {
    const qx = p.getX(k) / hx, qy = p.getY(k) / hy, qz = p.getZ(k) / hz;
    const rr = Math.sqrt(qx * qx + qy * qy + qz * qz) / 1.732;
    const sc = 1 - 0.28 * rr * rr;
    p.setXYZ(k, p.getX(k) * sc, p.getY(k) * (sc + 0.12) + (1 - Math.abs(qx)) * (1 - Math.abs(qz)) * Math.sign(qy) * 0.03, p.getZ(k) * sc);
  }
  g.computeVertexNormals();
  return g;
}

/** Parapeto de sacos reventado: restos de la hilera, sacos caídos y otros aplastados (≈2 × 0,6 m). */
function tornBagsGeo(seed) {
  const rand = mulberry32(seed);
  const bag = bagGeo();
  const P = [];
  for (let i = 0; i < 4; i++) { // base que queda en pie
    if (rand() < 0.25) continue;
    P.push(xform(bag, -0.75 + i * 0.5 + (rand() - 0.5) * 0.06, 0.1, (rand() - 0.5) * 0.08, 0, (rand() - 0.5) * 0.2, 0));
  }
  for (let i = 0; i < 3; i++) { // segunda fila, incompleta
    if (rand() < 0.4) continue;
    P.push(xform(bag, -0.5 + i * 0.5 + (rand() - 0.5) * 0.1, 0.29, (rand() - 0.5) * 0.1, (rand() - 0.5) * 0.2, (rand() - 0.5) * 0.4, (rand() - 0.5) * 0.3));
  }
  for (let i = 0; i < 6; i++) { // desparramados y aplastados delante y detrás
    const sx = -1 + rand() * 2, sz = (rand() < 0.5 ? -1 : 1) * (0.35 + rand() * 0.5);
    const flat = rand() < 0.5 ? 0.5 : 1;
    P.push(xform(bag, sx, 0.08 * flat, sz, (rand() - 0.5) * 0.4, rand() * 3, (rand() - 0.5) * 0.4, 1, flat, 1));
  }
  return merge(P);
}

/** Pila de cajas de munición metálicas (≈1,6 × 0,75 × 0,8 m). */
function ammoStackGeo() {
  const P = [];
  const crate = (x, y, z, ry = 0) => {
    P.push(xform(new THREE.BoxGeometry(0.72, 0.32, 0.34), x, y + 0.16, z, 0, ry, 0));
    P.push(xform(new THREE.BoxGeometry(0.74, 0.04, 0.36), x, y + 0.33, z, 0, ry, 0));                  // tapa
    for (const s of [-1, 1]) P.push(xform(new THREE.BoxGeometry(0.06, 0.05, 0.14), x + Math.cos(ry) * s * 0.38, y + 0.22, z - Math.sin(ry) * s * 0.38, 0, ry, 0)); // asas
  };
  crate(-0.38, 0, -0.19); crate(0.38, 0, -0.19); crate(-0.38, 0, 0.19); crate(0.38, 0, 0.19, 0.05);
  crate(-0.36, 0.35, 0, 0.1); crate(0.4, 0.35, 0.02, -0.08);
  P.push(xform(new THREE.BoxGeometry(0.34, 0.32, 0.72), 0.95, 0.16, 0.1, 0, 0.3, 0.12)); // una tirada al lado
  return merge(P);
}

/** Coche quemado: chapa abollada, techo hundido, sin cristales ni neumáticos (llantas sobre el suelo). */
function burnedCarGeo() {
  const { parts } = vehicleParts(null, 'car');
  const P = [];
  parts.forEach((p, i) => {
    if (p.mat === 'glass') return;
    if (p.mat === 'tire') { P.push(xform(p.geo, 0, -0.12, 0, 0, 0, 0, 0.72, 0.72, 1)); return; }
    if (i === 1) { P.push(xform(p.geo, 0, -0.3, 0, 0.04, 0, -0.05, 1, 0.62, 1)); return; } // techo hundido
    P.push(xform(p.geo, 0, -0.18, 0));
  });
  return merge(P);
}

/** Carro de combate destruido: casco sin torre y la torre volcada a un lado (tumbada boca abajo). */
function wreckTankGeo() {
  const { parts } = vehicleParts(null, 'tank');
  const P = [];
  parts.forEach((p, i) => {
    if (i <= 3) P.push(xform(p.geo, 0, -0.15, 0, 0, 0, i === 3 ? 0.04 : 0));
    else P.push(xform(xform(p.geo, -0.1, -2.0, -0.5), 3.6, 0.55, -1.2, 0.25, 0.9, Math.PI * 0.86)); // torre arrancada, volcada
  });
  return merge(P);
}

// ───────────── Colocación (antes de construir los lotes) ─────────────
export function placeWarzone(W) {
  const savedRand = W.rand;
  const rand = (W.rand = mulberry32(6060));
  const P = W.props, H = W.H, hf = W.hf, M = W.mats;
  const occ = occupancyOf(W, [W.batches]);
  const roads = ROADS.map((r) => ({ line: makePolyline(r.pts, r.w / 2 + 12), half: r.w / 2, r }));
  const creek = makePolyline(CREEK, 12);
  const roadDist = (x, z) => { let best = 99; for (const r of roads) best = Math.min(best, r.line.dist(x, z, 99) - r.half); return best; };
  const stats = { cars: 0, carts: 0, tanks: 0, ammo: 0, bags: 0, wire: 0, hedgehogs: 0 };
  const placedRects = [];
  /** ¿Cabe un rectángulo girado (hw × hd) en (x,z)? margin = holgura con lo existente. */
  const fits = (x, z, hw, hd, yaw, o = {}) => {
    const b = aabbFor(x, 0, z, yaw, hw * 2, 1, hd * 2);
    const m = o.margin ?? 0.8;
    if (Math.abs(x) > 188 || Math.abs(z) > 188) return false;
    // reservas (casas, catedral, estructuras…) contra el rectángulo real, no contra un círculo
    const bx = (b.max.x - b.min.x) / 2, bz = (b.max.z - b.min.z) / 2, hm = o.house ?? 1.2;
    for (const q of W.reserved) if (Math.abs(x - q.x) < q.hw + bx + hm && Math.abs(z - q.z) < q.hd + bz + hm) return false;
    if (occ.hitRect(b.min.x, b.min.z, b.max.x, b.max.z, m)) return false;
    if (creek.dist(x, z, 99) < Math.max(hw, hd) + 6) return false;
    for (const f of FLAGS) if (Math.hypot(x - f.x, z - f.z) < (o.flag ?? 11)) return false;
    for (const t of ['blue', 'red']) if (Math.hypot(x - BASES[t].x, z - BASES[t].z) < BASES[t].r + 12) return false;
    if (o.road !== undefined && roadDist(x, z) < o.road) return false;
    if (hf.slopeAt(x, z) > (o.slope ?? 0.12)) return false;
    return true;
  };
  const claim = (x, z, hw, hd, yaw) => {
    const b = aabbFor(x, 0, z, yaw, hw * 2, 1, hd * 2);
    occ.addBox(b.min.x, b.min.z, b.max.x, b.max.z);
    W.reserve(x, z, (b.max.x - b.min.x) / 2, (b.max.z - b.min.z) / 2);
    placedRects.push({ x, z, hw, hd, yaw });
  };
  /** Dirección de la carretera más cercana en (x,z) → {yaw (a lo largo), nx, nz (normal), d (distancia al eje)} */
  const roadFrame = (x, z) => {
    let best = null, bd = 1e9;
    for (const r of roads) for (const s of r.line.segs) {
      const dx = s.bx - s.ax, dz = s.bz - s.az, l2 = dx * dx + dz * dz;
      let t = ((x - s.ax) * dx + (z - s.az) * dz) / l2; t = Math.max(0, Math.min(1, t));
      const qx = s.ax + dx * t, qz = s.az + dz * t, d = Math.hypot(x - qx, z - qz);
      if (d < bd) { bd = d; const l = Math.sqrt(l2); best = { ux: dx / l, uz: dz / l, half: r.half, qx, qz, d }; }
    }
    return best;
  };

  const charTint = () => [0x6a5a4e, 0x55504a, 0x7a6450, 0x4a4440, 0x806a58][Math.floor(rand() * 5)];
  const carB = W.batches.get('decoWreckCar', burnedCarGeo, M.charredMesh, { name: 'decoWreckCar' });
  const cartB = W.batches.get('decoWreckCart', () => makeCartGeo(), M.charredMesh, { name: 'decoWreckCart' });
  const tankB = W.batches.get('wreckTank', wreckTankGeo, M.charredMesh, { name: 'wreckTank' });
  const ammoB = W.batches.get('decoAmmo', ammoStackGeo, M.metalOlive, { name: 'decoAmmo' });
  const bagsB = [0, 1].map((v) => W.batches.get('decoTornBags' + v, () => tornBagsGeo(300 + v * 17), M.burlap, { name: 'decoTornBags' + v }));

  // ── Coches quemados en las cunetas de las calles del pueblo ──
  const tryCar = (x, z) => {
    const fr = roadFrame(x, z);
    if (!fr || fr.d > 10) return false;
    // al borde de la calzada, alineado con ella (deja libre un carril de ≥ 3,8 m para el tanque)
    const side = (x - fr.qx) * -fr.uz + (z - fr.qz) * fr.ux >= 0 ? 1 : -1;
    const off = fr.half + 0.75 + rand() * 0.6;
    const cx = fr.qx - fr.uz * side * off, cz = fr.qz + fr.ux * side * off;
    const yaw = Math.atan2(fr.ux, fr.uz) + (rand() < 0.5 ? 0 : Math.PI) + (rand() - 0.5) * 0.35;
    if (!fits(cx, cz, 1.0, 2.25, yaw, { margin: 0.8, house: 0.9 })) return false;
    const y = H(cx, cz);
    carB.add({ x: cx, y, z: cz, yaw, roll: (rand() - 0.5) * 0.08, color: charTint(),
      collider: { size: [1.95, 1.25, 4.4], cy: 0.55, material: 'metal', destructible: false, cover: 'low', userData: { burnable: true, wreck: true } } });
    claim(cx, cz, 1.0, 2.25, yaw);
    W.hf.markFootprint(cx - 2.5, cz - 2.5, cx + 2.5, cz + 2.5, 200, 0.3);
    stats.cars++;
    return true;
  };
  for (const r of roads) {
    for (let i = 0; i < r.r.pts.length - 1; i++) {
      const [ax, az] = r.r.pts[i], [bx, bz] = r.r.pts[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      for (let s = 4 + rand() * 6; s < len; s += 11 + rand() * 9) {
        const x = ax + (bx - ax) * s / len, z = az + (bz - az) * s / len;
        if (Math.hypot(x, z) > TOWN || stats.cars >= 9) continue;
        if (rand() < 0.3) continue;
        // un lado o el otro, y algo adelante o atrás si no cabe
        for (let k = 0; k < 6; k++) {
          const sd = (k & 1 ? -1 : 1) * 0.5, fw = (k >> 1) * 2.5 * (k & 2 ? -1 : 1);
          const l = Math.hypot(bx - ax, bz - az), ux = (bx - ax) / l, uz = (bz - az) / l;
          if (tryCar(x + ux * fw - uz * sd, z + uz * fw + ux * sd)) break;
        }
      }
    }
  }

  // ── Restos de un carro de combate (cobertura grande) en un cruce del pueblo ──
  for (const [x, z, yaw] of [[-30, -6, Math.PI / 2 + 0.12], [30, -6, Math.PI / 2 - 0.1], [-16, 46, 0.2], [24, 52, -0.15], [-46, 30, 0.4], [44, -48, 0.3]]) {
    if (stats.tanks >= 1) break;
    if (!fits(x, z, 3.4, 4.2, yaw, { margin: 1, house: 2.5, flag: 16, slope: 0.1 })) continue;
    const y = H(x, z);
    tankB.add({ x, y, z, yaw, color: 0x7a7068,
      collider: { size: [3.9, 1.6, 7.2], cy: 0.7, material: 'metal', destructible: false, cover: 'high', userData: { wreck: true } } });
    // torre arrancada a un lado: colisión propia (instancia invisible que sólo lleva la caja)
    const tx = x + Math.cos(yaw) * 3.6 + Math.sin(yaw) * -1.2, tz = z - Math.sin(yaw) * 3.6 + Math.cos(yaw) * -1.2;
    tankB.add({ x: tx, y: H(tx, tz), z: tz, sx: 0, sy: 0, sz: 0, yaw,
      collider: { size: [2.6, 1.3, 2.6], cy: 0.55, material: 'metal', destructible: false, cover: 'high', userData: { wreck: true } } });
    claim(x + Math.cos(yaw) * 1.2, z - Math.sin(yaw) * 1.2, 3.6, 4.2, yaw);
    W.hf.markFootprint(x - 5, z - 5, x + 5, z + 5, 230, 0.5);
    W.warTank = { x, z };
    stats.tanks++;
  }

  // ── Carros de labranza quemados (pueblo y caseríos) ──
  for (let t = 0; t < 60 && stats.carts < 4; t++) {
    const a = rand() * Math.PI * 2, r = 18 + rand() * (TOWN - 10);
    const x = Math.cos(a) * r, z = Math.sin(a) * r, yaw = rand() * Math.PI;
    if (!fits(x, z, 0.75, 1.7, yaw, { road: 1.5, house: 1.4 })) continue;
    cartB.add({ x, y: H(x, z) - 0.05, z, yaw, color: charTint(),
      collider: { size: [1.25, 1.75, 3.1], cy: 0.88, material: 'wood', destructible: true, health: 90, cover: 'high', userData: { burnable: true } } });
    claim(x, z, 0.75, 1.7, yaw);
    stats.carts++;
  }

  // ── Cajas de munición (puestos improvisados junto a las banderas y en el pueblo) ──
  const ammoAt = (x, z, yaw) => {
    if (!fits(x, z, 0.95, 0.5, yaw, { road: 1, flag: 6.5, margin: 0.6, house: 1 })) return false;
    ammoB.add({ x, y: H(x, z) - 0.02, z, yaw, color: [0xffffff, 0xe6ecd8, 0xd8dcc8][Math.floor(rand() * 3)],
      collider: { size: [1.7, 0.72, 0.85], cy: 0.36, material: 'metal', destructible: true, health: 60, cover: 'low' } });
    claim(x, z, 0.95, 0.5, yaw);
    stats.ammo++;
    return true;
  };
  for (const f of FLAGS) {
    let n = 0;
    for (let t = 0; t < 24 && n < 2; t++) {
      const a = rand() * Math.PI * 2, r = 5 + rand() * 5;
      if (ammoAt(f.x + Math.cos(a) * r, f.z + Math.sin(a) * r, rand() * Math.PI)) n++;
    }
  }
  for (let t = 0; t < 50 && stats.ammo < 16; t++) {
    const a = rand() * Math.PI * 2, r = 8 + rand() * (TOWN - 14);
    ammoAt(Math.cos(a) * r, Math.sin(a) * r, rand() * Math.PI);
  }

  // ── Parapetos de sacos reventados (pueblo y bordes de la tierra de nadie) ──
  const bagsAt = (x, z, yaw) => {
    if (!fits(x, z, 1.15, 0.7, yaw, { road: 0.8, flag: 9, margin: 0.5, house: 0.9 })) return false;
    bagsB[(stats.bags & 1)].add({ x, y: H(x, z) - 0.03, z, yaw, color: [0xe2d6b8, 0xd0c4a0, 0xc2b690, 0xb8ab84][Math.floor(rand() * 4)],
      collider: { size: [2.1, 0.62, 1.0], cy: 0.31, material: 'sandbag', destructible: true, health: 35, cover: 'low' } });
    claim(x, z, 1.15, 0.7, yaw);
    stats.bags++;
    return true;
  };
  for (let t = 0; t < 120 && stats.bags < 22; t++) {
    const town = t % 2 === 0;
    const x = town ? (rand() * 2 - 1) * TOWN : (rand() * 2 - 1) * 150;
    const z = town ? (rand() * 2 - 1) * TOWN : (rand() < 0.5 ? -1 : 1) * (60 + rand() * 55);
    bagsAt(x, z, rand() < 0.6 ? (rand() - 0.5) * 0.4 : Math.PI / 2 + (rand() - 0.5) * 0.4);
  }

  // ── Más alambradas y erizos checos en la tierra de nadie (con huecos: canalizan, no cierran) ──
  for (let t = 0; t < 400 && stats.wire < 14; t++) {
    const x = (rand() * 2 - 1) * 150, z = (rand() < 0.5 ? -1 : 1) * (58 + rand() * 60);
    const len = 6 + Math.floor(rand() * 3) * 3, yaw = (rand() - 0.5) * 0.5 + (rand() < 0.25 ? Math.PI / 2 : 0);
    const ux = Math.cos(yaw), uz = -Math.sin(yaw);
    if (!fits(x, z, len / 2 + 0.5, 0.8, yaw, { road: 3, flag: 18, margin: 1.2, slope: 0.18 })) continue;
    P.wireLine(x - ux * len / 2, z - uz * len / 2, x + ux * len / 2, z + uz * len / 2, 0.1);
    claim(x, z, len / 2 + 0.5, 0.8, yaw);
    stats.wire++;
  }
  for (let t = 0; t < 400 && stats.hedgehogs < 30; t++) {
    const x = (rand() * 2 - 1) * 155, z = (rand() < 0.5 ? -1 : 1) * (50 + rand() * 70);
    if (!fits(x, z, 2.6, 1.2, 0, { road: 2.5, flag: 16, margin: 1, slope: 0.18 })) continue;
    const n = 2 + Math.floor(rand() * 2);
    for (let i = 0; i < n; i++) P.hedgehog(x + (i - (n - 1) / 2) * 2.3 + (rand() - 0.5) * 0.6, z + (rand() - 0.5) * 1.2);
    claim(x, z, 2.6, 1.2, 0);
    stats.hedgehogs += n;
  }

  // ── D Depósito: patio que dejó libre el pórtico grúa → mercancía de época (cajas de madera y bidones) ──
  let depot = 0;
  for (const [x, z] of [[-83, -85.5], [-77, -93], [-69.5, -85.5], [-75.5, -76.5], [-84.5, -88.5], [-66.5, -93], [-81.5, -75]]) {
    if (depot >= 4) break;
    if (!fits(x, z, 1.3, 1.3, 0, { margin: 0.7, flag: 7, house: 0.4, slope: 0.15 })) continue;
    if (depot % 2 === 0) P.crateStack(x, z, rand() * 0.6 - 0.3, 3);
    else P.barrelCluster(x, z, 3, 'grey');
    claim(x, z, 1.3, 1.3, 0);
    depot++;
  }
  stats.depot = depot;

  // ── Humo permanente: casas sin tejado del pueblo y el tanque ──
  const smoke = [];
  if (W.warTank) smoke.push({ x: W.warTank.x, z: W.warTank.z, scale: 1.5 });
  for (const b of BUILDINGS) if (b.roof === 'none' && Math.hypot(b.x, b.z) < TOWN) smoke.push({ x: b.x, z: b.z, scale: 1.8 });
  W.warSmoke = smoke.map((s) => ({ ...s, y: H(s.x, s.z) + 0.5 }));
  W.warStats = stats;
  W.rand = savedRand;
  return stats;
}

// ───────────── Daños previos en las casas (después de construir) ─────────────
/** Retira un colisionador sin efectos (estado de partida, no un evento): oculta su instancia y avisa a su dueño. */
function silentDestroy(W, id) {
  const c = id != null ? W.physics.getStatic(id) : null;
  if (!c) return false;
  W.physics.removeStatic(id);
  const ud = c.userData || {};
  if (ud.instancedMesh && ud.instanceId != null) hideInstance({ batch: { mesh: ud.instancedMesh }, index: ud.instanceId });
  try { ud.onDestroyed?.(c); } catch (err) { console.warn('[world] daño previo', err); }
  return true;
}

/** Igual que Masonry.update pero instantáneo y sin efectos: cae lo que se ha quedado sin apoyo. */
function settleSilently(W) {
  const M = W.masonry;
  for (let guard = 0; guard < 40 && M.dirty.size; guard++) {
    for (const wall of [...M.dirty]) {
      M.dirty.delete(wall);
      const st = wall.computeSupport();
      for (let k = 0; k < st.length; k++) {
        if (!wall.alive[k] || st[k]) continue;
        if (!silentDestroy(W, wall.items[k]?.id)) M.cellGone(wall, k);
      }
      for (const pc of wall.dependents) {
        if (!pc.alive || pc.check()) continue;
        silentDestroy(W, pc.id ?? pc.item?.id);
        M.pieceGone(pc);
      }
    }
  }
  M.dirty.clear();
}

/**
 * infos: resultado de buildBuilding por cada BUILDINGS (mismo orden). Abre boquetes, hunde tejados, tapia ventanas.
 * Devuelve el BatchSet de tablones y cascotes (ya construido).
 */
export function damageTown(W, infos) {
  const rand = mulberry32(8086);
  const set = new BatchSet();
  const M = W.mats;
  const boards = set.get('decoBoards', W.boxGeo, M.wood, { name: 'decoBoards' });
  const rubble = set.get('rubbleWar', W.boxGeo, M.rubble, { name: 'rubbleWar' });
  const stats = { houses: 0, holes: 0, roofs: 0, boarded: 0 };
  const pendingBoards = [];
  infos.forEach((info, bi) => {
    const b = BUILDINGS[bi];
    if (!info?.walls || b.kind) return;
    if (Math.hypot(b.x, b.z) > TOWN) return;
    const hit = rand() < 0.6;
    if (hit) {
      stats.houses++;
      // ── boquetes de obús (1–2) ──
      const nH = 1 + (rand() < 0.45 ? 1 : 0);
      for (let h = 0; h < nH; h++) {
        const wall = info.walls[Math.floor(rand() * info.walls.length)];
        const u = (rand() - 0.5) * wall.L * 0.6;
        const y = info.yFloor + 0.9 + rand() * Math.max(0.5, info.top - info.yFloor - 2.2);
        const ru = 0.7 + rand() * 0.7, ry = 0.6 + rand() * 0.5;
        let n = 0;
        for (let j = 0; j < wall.nv; j++) for (let i = 0; i < wall.nu; i++) {
          const k = wall.idx(i, j);
          if (!wall.alive[k]) continue;
          const du = ((wall.us[i] + wall.us[i + 1]) / 2 - u) / ru, dy = ((wall.ys[j] + wall.ys[j + 1]) / 2 - y) / ry;
          if (du * du + dy * dy < 1 && silentDestroy(W, wall.items[k]?.id)) n++;
        }
        if (n) {
          stats.holes++;
          // cascotes al pie, fuera
          for (let r = 0; r < 4 + n; r++) {
            const uu = u + (rand() - 0.5) * ru * 2.4, nn = wall.t / 2 + 0.3 + rand() * 1.4;
            const p = wall.world(uu, 0, nn);
            const s = 0.25 + rand() * 0.45;
            rubble.add({ x: p.x, y: W.H(p.x, p.z) + s * 0.2, z: p.z, sx: s * (1 + rand()), sy: s * 0.6, sz: s * (0.8 + rand()), yaw: rand() * 6.28, pitch: (rand() - 0.5) * 0.6, roll: (rand() - 0.5) * 0.6,
              color: [0xc8bfb0, 0xa59c90, 0x8e857a, 0xb89a80][Math.floor(rand() * 4)] });
          }
        }
      }
      // ── tejado hundido: 1–2 tramos seguidos (con cascotes dentro) ──
      const roof = info.roof;
      if (roof?.segs?.length > 1 && rand() < 0.55) {
        const s0 = Math.floor(rand() * roof.segs.length), cnt = roof.segs.length > 2 && rand() < 0.5 ? 2 : 1;
        for (let s = s0; s < Math.min(roof.segs.length, s0 + cnt); s++) {
          const pc = roof.segs[s].pc;
          if (pc?.alive && silentDestroy(W, pc.id)) { W.masonry.pieceGone(pc); stats.roofs++; }
        }
        for (let r = 0; r < 10; r++) {
          const x = info.cx + (rand() - 0.5) * (info.w - 1.6), z = info.cz + (rand() - 0.5) * (info.d - 1.6), s = 0.3 + rand() * 0.5;
          rubble.add({ x, y: info.yFloor + s * 0.2, z, sx: s * (1.2 + rand()), sy: s * 0.5, sz: s * (1 + rand()), yaw: rand() * 6.28, pitch: (rand() - 0.5) * 0.5,
            color: [0x9a6a58, 0x8a5a48, 0xa59c90][Math.floor(rand() * 3)] });
        }
      }
    }
    // ── ventanas tapiadas con tablones (también en casas sin daños) ──
    for (const wall of info.walls) {
      for (const op of wall.openings || []) {
        if (op.door || op.slit || op.french || op.u1 - op.u0 > 2) continue;
        if (rand() > 0.22) continue;
        pendingBoards.push({ wall, op, seed: Math.floor(rand() * 1e6) });
      }
    }
  });
  settleSilently(W);
  // Tablones: sólo si el hueco sigue entero tras los daños; cuelgan de los bloques de las jambas
  for (const { wall, op, seed } of pendingBoards) {
    const r = mulberry32(seed);
    const ow = op.u1 - op.u0, oh = op.y1 - op.y0, uc = (op.u0 + op.u1) / 2;
    const kl = wall.cellAt(op.u0 - 0.15, (op.y0 + op.y1) / 2), kr = wall.cellAt(op.u1 + 0.15, (op.y0 + op.y1) / 2);
    if (kl < 0 || kr < 0) continue;
    const n = 2 + Math.floor(r() * 3), n0 = wall.t / 2 + 0.03;
    for (let i = 0; i < n; i++) {
      const y = op.y0 + oh * (0.15 + 0.7 * (i + r() * 0.5) / n);
      const roll = (r() - 0.5) * (i === n - 1 && r() < 0.5 ? 0.9 : 0.25);
      const p = wall.world(uc + (r() - 0.5) * 0.1, y, n0);
      const idx = boards.add({ x: p.x, y: p.y, z: p.z, sx: ow + 0.35, sy: 0.16 + r() * 0.06, sz: 0.035, yaw: wall.yaw, roll, color: [0x8a7458, 0x7a6448, 0x9a8468, 0x6e5a44][Math.floor(r() * 4)] });
      wall.attach(r() < 0.5 ? kl : kr, { batch: boards, index: idx });
    }
    stats.boarded++;
  }
  set.buildAll(W);
  W.extraBatchSets = [...(W.extraBatchSets || []), set];
  W.townDamage = stats;
  return set;
}

// ───────────── Cráteres tardíos (sólo donde no hay nada) ─────────────
export function addCraters(W) {
  const rand = mulberry32(1916);
  const hf = W.hf, physics = W.physics;
  const occ = occupancyOf(W, [W.batches, ...(W.extraBatchSets || [])]);
  const creek = makePolyline(CREEK, 14);
  const placed = [];
  const _b = new THREE.Box3();
  const tryAt = (x, z, r) => {
    if (Math.abs(x) > 185 || Math.abs(z) > 185) return false;
    if (!W.free(x, z, r + 1.2)) return false;
    if (creek.dist(x, z, 99) < r + 8) return false;
    for (const f of FLAGS) if (Math.hypot(x - f.x, z - f.z) < 12 + r) return false;
    for (const t of ['blue', 'red']) if (Math.hypot(x - BASES[t].x, z - BASES[t].z) < BASES[t].r + r + 6) return false;
    for (const c of placed) if (Math.hypot(x - c.x, z - c.z) < c.r + r + 2) return false;
    for (const c of hf.craters) if (Math.hypot(x - c.x, z - c.z) < c.r + r + 2) return false;
    const R = r * 1.6 + 0.6;
    if (occ.hitRect(x - R, z - R, x + R, z + R, 0)) return false;
    _b.min.set(x - R, -1e4, z - R); _b.max.set(x + R, 1e4, z + R);
    if (physics.queryBox(_b, []).length) return false;
    if (hf.slopeAt(x, z) > 0.1) return false;
    hf.addCrater(x, z, r, 0.32 * r * (0.75 + rand() * 0.35));
    placed.push({ x, z, r });
    return true;
  };
  let town = 0, field = 0;
  for (let t = 0; t < 900 && town < 18; t++) {
    const a = rand() * Math.PI * 2, d = 6 + rand() * (TOWN + 8);
    if (tryAt(Math.cos(a) * d, Math.sin(a) * d, 1.1 + rand() * 1.3)) town++;
  }
  for (let t = 0; t < 900 && field < 16; t++) {
    const x = (rand() * 2 - 1) * 170, z = (rand() < 0.5 ? -1 : 1) * (45 + rand() * 80);
    if (tryAt(x, z, 1.6 + rand() * 1.8)) field++;
  }
  W.lateCraters = placed;
  return placed;
}
