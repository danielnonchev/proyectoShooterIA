// Diseño jugable de la tierra de nadie y de las banderas exteriores.
//  - Muros de linde de piedra seca y setos entre campos (FIELD_WALLS), recortados solos donde pisarían caminos,
//    banderas, trincheras u otros objetos.
//  - Relleno de coberturas a lo largo de las rutas habituales (COVER_ROUTES): si en un punto de la ruta no hay
//    nada tras lo que cubrirse a menos de GAP m, se coloca algo a un lado (nunca sobre caminos: el tanque
//    mide ~3,6 × 7 m y las carreteras quedan libres con margen).
//  - Flanqueo por el linde del bosque (rocas grandes y troncos caídos).
//  - Identidad de cada bandera: A Molino (corral y casa de labor), B Granja (silo, establo, cercados, pajares),
//    D Depósito (contenedores, torre de agua, bidones explosivos, pilas de cajas), E Puente (búnkeres y nidos).
//  - Torres de observación de 8 m en las bases.
// Determinista: semilla propia (mulberry32) y orden fijo; nunca Math.random (la destrucción se sincroniza por
// la posición de cada colisionador).
import { mulberry32 } from '../core/noise.js';
import {
  ROADS, FLAGS, BASES, TRENCHES, CREEK, FIELD_WALLS, COVER_ROUTES, FLANK_COVER, SILO, WATER_TOWER, OBS_TOWERS,
  BUNKERS, MG_NESTS, CONTAINERS, GANTRY, EXPLOSIVE_BARRELS, makePolyline,
} from './layout.js';
import { buildStairTower, buildBunker, buildSilo } from './landmarks.js';

const GAP = 13;          // distancia máxima (m) desde un punto de ruta a la cobertura más cercana
const ROAD_CLEAR = 2.5;  // margen libre a cada lado de caminos y carreteras
const STONE_TINTS = [0xd8d2c4, 0xcfc8b8, 0xc4bcaa, 0xe0d8c8];

/** Reserva el suelo de las estructuras singulares antes de que el atrezo aleatorio lo ocupe. */
export function reserveFrontline(W) {
  for (const b of BUNKERS) W.reserve(b.x, b.z, 3.8, 3.2);
  for (const t of OBS_TOWERS) W.reserve(t.x, t.z, 3, 3);
  W.reserve(WATER_TOWER.x, WATER_TOWER.z, WATER_TOWER.half + 0.8, WATER_TOWER.half + 0.8);
  W.reserve(SILO.x, SILO.z, SILO.r + 1, SILO.r + 1);
  for (const [x, z, axis] of CONTAINERS) W.reserve(x, z, axis === 'x' ? 3.4 : 1.6, axis === 'x' ? 1.6 : 3.4);
  for (const x of [GANTRY.x0, GANTRY.x1]) for (const z of [GANTRY.z0, GANTRY.z1]) W.reserve(x, z, 1, 1);
}

export function buildFrontline(W) {
  const P = W.props, hf = W.hf;
  const rand = mulberry32(5150);
  const roads = ROADS.map((r) => ({ line: makePolyline(r.pts, r.w / 2 + 8), half: r.w / 2 }));
  const trenches = TRENCHES.map((t) => makePolyline(t.pts, 8));
  const creek = makePolyline(CREEK, 10);
  const stats = { walls: 0, hedges: 0, filler: 0, flank: 0 };
  const rejects = (W.frontlineRejects = []); // tramos de muro recortados y por qué (depuración)

  // ── Índice espacial de lo ya colocado (colisionadores de los lotes) ──
  const CELL = 8, occ = new Map(), cover = [];
  const key = (ix, iz) => ix * 4096 + iz;
  const occAdd = (x, z, r, isCover) => {
    const it = { x, z, r };
    for (let ix = Math.floor((x - r) / CELL); ix <= Math.floor((x + r) / CELL); ix++) {
      for (let iz = Math.floor((z - r) / CELL); iz <= Math.floor((z + r) / CELL); iz++) {
        const k = key(ix, iz);
        (occ.get(k) ?? occ.set(k, []).get(k)).push(it);
      }
    }
    if (isCover) cover.push(it);
  };
  const occNear = (x, z, r) => {
    for (let ix = Math.floor((x - r) / CELL); ix <= Math.floor((x + r) / CELL); ix++) {
      for (let iz = Math.floor((z - r) / CELL); iz <= Math.floor((z + r) / CELL); iz++) {
        const l = occ.get(key(ix, iz));
        if (l) for (const it of l) if (Math.hypot(x - it.x, z - it.z) < it.r + r) return true;
      }
    }
    return false;
  };
  for (const b of W.batches.map.values()) {
    for (const it of b.items) {
      const c = it.collider;
      if (!c) continue;
      const s = c.size || [it.sx ?? 1, it.sy ?? 1, it.sz ?? 1];
      occAdd(it.x, it.z, Math.max(s[0], s[2]) / 2, !!c.cover || s[1] >= 0.9);
    }
  }
  // Edificios, catedral, molino, vehículos…: cobertura según la distancia a su rectángulo
  const rects = W.reserved.slice();
  const coverDist = (x, z) => {
    let best = Infinity;
    for (const c of cover) { const d = Math.hypot(x - c.x, z - c.z) - c.r; if (d < best) best = d; }
    for (const q of rects) {
      const dx = Math.max(0, Math.abs(x - q.x) - q.hw), dz = Math.max(0, Math.abs(z - q.z) - q.hd);
      const d = Math.hypot(dx, dz); if (d < best) best = d;
    }
    return best;
  };

  /** Motivo por el que no cabe algo de radio r en (x,z) ('' = se puede colocar). */
  const whyNot = (x, z, r, o = {}) => {
    if (Math.abs(x) > 192 || Math.abs(z) > 192) return 'borde';
    if (!W.free(x, z, r)) return 'reservado';
    for (const rd of roads) if (rd.line.dist(x, z, 99) < rd.half + r + ROAD_CLEAR) return 'camino';
    const fp = o.flagPad ?? 11;
    for (const f of FLAGS) if (Math.hypot(x - f.x, z - f.z) < fp + r) return 'bandera';
    for (const t of ['blue', 'red']) { const b = BASES[t]; if (Math.hypot(x - b.x, z - b.z) < b.r + 8 + r) return 'base'; }
    for (const t of trenches) if (t.dist(x, z, 99) < 3.2 + r) return 'trinchera';
    if (!o.creek && creek.dist(x, z, 99) < 5 + r) return 'arroyo';
    if (hf.slopeAt(x, z) > (o.slope ?? 0.3)) return 'pendiente';
    if (!o.forest && hf.forestMask(x, z) > 0.45) return 'bosque';
    if (occNear(x, z, r + (o.spacing ?? 0.8))) return 'ocupado';
    return '';
  };
  const spotOk = (x, z, r, o) => !whyNot(x, z, r, o);
  W.frontlineWhy = whyNot; // depuración (consola: __game.systems.world.W.frontlineWhy(x, z, r))

  // ── Constructores ──
  /** Muro de piedra seca a lo largo de un eje (tramos de ≤ 5 m, cada uno asentado en su terreno). */
  const stoneRun = (x0, z0, x1, z1, h, tint) => {
    const axis = Math.abs(x1 - x0) >= Math.abs(z1 - z0) ? 'x' : 'z';
    const L = axis === 'x' ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
    const n = Math.max(1, Math.ceil(L / 5));
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, cx = x0 + (x1 - x0) * t, cz = z0 + (z1 - z0) * t, l = L / n;
      const ea = axis === 'x' ? [cx - l / 2, cz] : [cx, cz - l / 2], eb = axis === 'x' ? [cx + l / 2, cz] : [cx, cz + l / 2];
      const ys = [W.H(cx, cz), W.H(...ea), W.H(...eb)];
      const yLo = Math.min(...ys), yHi = Math.max(...ys);
      const wall = W.masonry.wall({ x: cx, z: cz, yaw: axis === 'x' ? 0 : Math.PI / 2, L: l + 0.02, t: 0.62, yBot: yLo - 0.45, yTop: yHi + h,
        style: 'stone', tint, openings: [], maxW: 1.15, maxH: 0.62, ends: [false, false], health: 150 });
      wall.breakTop(0.28, rand, yHi + 0.75);
      wall.settle();
      wall.emit(W);
      // los muretes de linde son cobertura baja (agachado), no de pie
      for (const it of wall.items) if (it?.collider?.cover) it.collider.cover = 'low';
      occAdd(cx, cz, l / 2 + 0.3, true);
      if (rand() < 0.6) {
        const a = (rand() - 0.5) * l, p = rand() < 0.5 ? -0.85 : 0.85;
        P.rubbleBit(axis === 'x' ? cx + a : cx + p, axis === 'x' ? cz + p : cz + a, 0.3 + rand() * 0.3);
      }
    }
    stats.walls++;
  };
  /** Tramo recto recortado: sólo construye las partes libres (≥ 2,4 m seguidos). */
  const clippedLine = (x, z, len, axis, kind, h = 1.2) => {
    const step = kind === 'hedge' ? 2.4 : 1.2;
    const n = Math.max(1, Math.round(len / step));
    const ux = axis === 'x' ? 1 : 0, uz = axis === 'x' ? 0 : 1;
    const ok = [];
    for (let i = 0; i < n; i++) {
      const s = (i + 0.5 - n / 2) * step;
      const why = whyNot(x + ux * s, z + uz * s, 0.75, { flagPad: 10.5, spacing: 0.4, forest: true });
      if (why) rejects.push([+(x + ux * s).toFixed(1), +(z + uz * s).toFixed(1), why]);
      ok.push(!why);
    }
    if (kind === 'hedge') {
      for (let i = 0; i < n; i++) {
        if (!ok[i]) continue;
        const s = (i + 0.5 - n / 2) * step, px = x + ux * s, pz = z + uz * s;
        P.hedge(px, pz, axis === 'x' ? 0 : Math.PI / 2);
        occAdd(px, pz, 1.3, true);
        stats.hedges++;
      }
      return;
    }
    const tint = STONE_TINTS[Math.floor(rand() * STONE_TINTS.length)];
    let i = 0;
    while (i < n) {
      if (!ok[i]) { i++; continue; }
      let j = i;
      while (j + 1 < n && ok[j + 1]) j++;
      if (j - i + 1 >= 2) {
        const s0 = (i - n / 2) * step, s1 = (j + 1 - n / 2) * step;
        stoneRun(x + ux * s0, z + uz * s0, x + ux * s1, z + uz * s1, h, tint);
      }
      i = j + 1;
    }
  };
  const sandbagNest = (x, z, fz, rows = 3) => {
    P.sandbagLine(x - 2, z + fz * 1.4, x + 2, z + fz * 1.4, rows);
    P.sandbagLine(x - 2.3, z + fz * 1.2, x - 2.3, z - fz * 0.9, rows);
    P.sandbagLine(x + 2.3, z + fz * 1.2, x + 2.3, z - fz * 0.9, rows);
    occAdd(x, z, 3, true);
  };

  // ── 1. Muros de linde y setos ──
  for (const [x, z, len, axis, kind, h] of FIELD_WALLS) clippedLine(x, z, len, axis, kind, h);

  // ── 2. Banderas exteriores ──
  const placeIf = (x, z, r, fn, o) => { if (!spotOk(x, z, r, { flagPad: 9.5, ...o })) return false; fn(); occAdd(x, z, r, true); return true; };
  // A Molino: el corral está en FIELD_WALLS; pajares, carro y pacas alrededor de la casa de labor
  placeIf(-70, 95, 1.7, () => P.haystack(-70, 95));
  placeIf(-112, 84.5, 1.7, () => P.baleStack(-112, 87, 0));
  placeIf(-92, 115, 1.8, () => P.cart(-92, 115, Math.PI / 2));
  placeIf(-128, 108, 1.7, () => P.haystack(-128, 108));
  placeIf(-82, 95, 1.2, () => P.baleStack(-82, 95, Math.PI / 2), { flagPad: 8 });
  // B Granja: silo, cercados de madera, pajares y pacas entre granero y establo
  buildSilo(W, SILO.x, SILO.z, SILO.r, SILO.h);
  {
    const fx0 = 106, fx1 = 116, fz0 = 92, fz1 = 104;
    const fence = (ax, az, bx, bz, gapAt) => {
      const len = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(len / 2.4));
      const yaw = Math.atan2(-(bz - az), bx - ax);
      for (let i = 0; i < n; i++) {
        if (i === gapAt) continue;
        const t = (i + 0.5) / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t;
        if (spotOk(x, z, 0.6, { flagPad: 9, spacing: 0.2 })) { P.fence(x, z, yaw); occAdd(x, z, 1.2, false); }
      }
    };
    fence(fx0, fz0, fx1, fz0, 2); fence(fx1, fz0, fx1, fz1, -1); fence(fx1, fz1, fx0, fz1, 1); fence(fx0, fz1, fx0, fz0, 3);
    placeIf(111, 98, 1.2, () => P.baleStack(111, 98, 0));
    placeIf(130, 110, 1.7, () => P.haystack(130, 110));
    placeIf(128, 84, 1.8, () => P.cart(128, 84, 0.04));
    placeIf(118, 86, 1.2, () => P.baleStack(118, 86, 0));
    placeIf(104, 128, 1.7, () => P.haystack(104, 128));
    placeIf(86, 72, 1.2, () => P.baleStack(86, 72, Math.PI / 2));
  }
  // D Depósito: contenedores, torre de agua y bidones explosivos (reacción en cadena de Destruction)
  for (const [x, z, axis, stack] of CONTAINERS) {
    for (let l = 0; l < stack; l++) P.container(x, z, axis, l);
    occAdd(x, z, 3.4, true);
  }
  // (Aquí iba un pórtico grúa de puerto, impropio de la época: se quitó. Sus 4 zapatas gastaban W.rand;
  // se consume igual para que el resto del atrezo y la vegetación no se muevan. El patio sigue pisado.)
  for (let i = 0; i < 4; i++) W.rand();
  W.hf.markFootprint(GANTRY.x0 - 1, GANTRY.z0 - 1, GANTRY.x1 + 1, GANTRY.z1 + 1, 140, 0.4);
  for (const [x, z, n] of EXPLOSIVE_BARRELS) { P.barrelCluster(x, z, n, 'red'); occAdd(x, z, 1.6, true); }
  buildStairTower(W, { x: WATER_TOWER.x, z: WATER_TOWER.z, half: WATER_TOWER.half, platH: WATER_TOWER.platH, kind: 'water', start: 1 });
  occAdd(WATER_TOWER.x, WATER_TOWER.z, WATER_TOWER.half + 0.5, true);
  placeIf(-64, -102, 1.2, () => { P.crateStack(-64, -102, 0.1, 3); });
  placeIf(-100, -80, 1.6, () => P.sandbagLine(-102, -80, -98, -80, 4), { flagPad: 9 });
  // E Puente: búnker en cada orilla, nidos de ametralladora y alambradas en los accesos
  for (const b of BUNKERS) { buildBunker(W, b.x, b.z, b.facing); occAdd(b.x, b.z, 3.6, true); }
  for (const n of MG_NESTS) {
    const fz = n.facing === 'n' ? -1 : 1;
    sandbagNest(n.x, n.z, fz, 4);
    P.crateStack(n.x + 1.2, n.z - fz * 0.4, 0, 1);
  }
  for (const [ax, az, bx, bz] of [[70, -84, 80, -82], [100, -82, 112, -83], [70, -94, 80, -95], [101, -94, 112, -93]]) {
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    if (spotOk(mx, mz, 1.5, { flagPad: 8, creek: true, slope: 0.6 })) { P.wireLine(ax, az, bx, bz, 0.15); occAdd(mx, mz, 5, false); }
  }

  // ── 3. Torres de observación en las bases ──
  for (const t of OBS_TOWERS) {
    buildStairTower(W, { x: t.x, z: t.z, half: 2.4, platH: 8, kind: 'watch', start: t.start });
    occAdd(t.x, t.z, 3, true);
  }

  // ── 4. Flanqueo por el linde del bosque ──
  for (const f of FLANK_COVER) {
    let x = f.side * 110;
    while (Math.abs(x) < 185 && hf.forestMask(x, f.z) < 0.35) x += f.side * 2;
    x -= f.side * 3;
    const z = f.z;
    if (f.kind === 'log') {
      if (spotOk(x, z, 1.2, { forest: true, slope: 0.5 })) { P.log(x, z, 'z', 8); occAdd(x, z, 4, true); stats.flank++; }
      if (spotOk(x + f.side * 4, z + 7, 1.2, { forest: true, slope: 0.5 })) { P.log(x + f.side * 4, z + 7, 'x', 6); occAdd(x + f.side * 4, z + 7, 3, true); stats.flank++; }
    } else {
      for (const [dx, dz, s] of [[0, 0, 2.4], [f.side * 2.6, 3.2, 1.7], [-f.side * 1.5, -3.4, 1.35]]) {
        if (spotOk(x + dx, z + dz, s * 0.8, { forest: true, slope: 0.5, spacing: 0.1 })) { P.rock(x + dx, z + dz, s, Math.floor(rand() * 3)); occAdd(x + dx, z + dz, s * 0.8, true); stats.flank++; }
      }
    }
  }

  // ── 5. Relleno a lo largo de las rutas ──
  const nearestBase = (x, z) => Math.min(...['blue', 'red'].map((t) => Math.hypot(x - BASES[t].x, z - BASES[t].z)));
  const fillerAt = (x, z, dx, dz) => {
    const military = nearestBase(x, z) < 75 || creek.dist(x, z, 99) < 16;
    const along = Math.abs(dx) > Math.abs(dz) ? 'z' : 'x'; // el obstáculo cruza la ruta
    const fz = z > 0 ? -1 : 1;                              // hacia el enemigo más probable
    const r = rand();
    if (military) {
      if (r < 0.4) { if (!spotOk(x, z, 3)) return false; sandbagNest(x, z, fz, 3); return true; }
      if (r < 0.7) {
        if (!spotOk(x, z, 4.5)) return false;
        if (along === 'x') { P.sandbagLine(x - 2, z, x + 2, z, 3); P.wireLine(x - 4.5, z + fz * 3, x + 4.5, z + fz * 3); }
        else { P.sandbagLine(x, z - 2, x, z + 2, 3); P.wireLine(x + 3, z - 4.5, x + 3, z + 4.5); }
        occAdd(x, z, 4.5, true); return true;
      }
      if (r < 0.85) { if (!spotOk(x, z, 2.2)) return false; P.crateStack(x, z, rand() * 3, 3); P.hedgehog(x + 2.2, z + fz * 1.5); P.hedgehog(x - 2, z + fz * 1.8); occAdd(x, z, 2.5, true); return true; }
      if (!spotOk(x, z, 2)) return false;
      P.rock(x, z, 1.5 + rand() * 0.5, Math.floor(rand() * 3)); P.rock(x + 1.8, z + 1, 1.0, Math.floor(rand() * 3)); occAdd(x, z, 2.2, true); return true;
    }
    if (r < 0.34) {
      const len = 6 + Math.floor(rand() * 3) * 1.2;
      const ux = along === 'x' ? 1 : 0, uz = 1 - ux;
      for (const s of [-len / 2, 0, len / 2]) if (!spotOk(x + ux * s, z + uz * s, 0.9)) return false;
      stoneRun(x - ux * len / 2, z - uz * len / 2, x + ux * len / 2, z + uz * len / 2, 1.1 + rand() * 0.2, STONE_TINTS[Math.floor(rand() * 4)]);
      return true;
    }
    if (r < 0.54) {
      const ux = along === 'x' ? 1 : 0, uz = 1 - ux, n = 2 + Math.floor(rand() * 2);
      for (let i = 0; i < n; i++) if (!spotOk(x + ux * (i - (n - 1) / 2) * 2.4, z + uz * (i - (n - 1) / 2) * 2.4, 1.3)) return false;
      for (let i = 0; i < n; i++) { const px = x + ux * (i - (n - 1) / 2) * 2.4, pz = z + uz * (i - (n - 1) / 2) * 2.4; P.hedge(px, pz, along === 'x' ? 0 : Math.PI / 2); occAdd(px, pz, 1.3, true); stats.hedges++; }
      return true;
    }
    if (r < 0.64) { if (!spotOk(x, z, 1.8)) return false; P.haystack(x, z); occAdd(x, z, 1.8, true); return true; }
    if (r < 0.77) {
      if (!spotOk(x, z, 1.6)) return false;
      P.baleStack(x, z, along === 'x' ? 0 : Math.PI / 2);
      if (rand() < 0.5) P.hay(x + (along === 'x' ? 0 : 2.2), z + (along === 'x' ? 2.2 : 0), rand() * 3);
      occAdd(x, z, 2, true); return true;
    }
    if (r < 0.88) { if (!spotOk(x, z, 1.9)) return false; P.cart(x, z, along === 'x' ? Math.PI / 2 : 0); occAdd(x, z, 1.9, true); return true; }
    if (!spotOk(x, z, 2)) return false;
    P.rock(x, z, 1.4 + rand() * 0.6, Math.floor(rand() * 3));
    if (rand() < 0.6) P.rock(x - 1.6, z + 1.2, 0.95 + rand() * 0.3, Math.floor(rand() * 3));
    occAdd(x, z, 2.2, true); return true;
  };
  let side = 1;
  for (const route of COVER_ROUTES) {
    for (let i = 0; i < route.length - 1; i++) {
      const [ax, az] = route[i], [bx, bz] = route[i + 1];
      const len = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / len, dz = (bz - az) / len;
      for (let s = 0; s <= len; s += 2) {
        const x = ax + dx * s, z = az + dz * s;
        if (coverDist(x, z) <= GAP) continue;
        if (nearestBase(x, z) < 34) continue;
        side = -side;
        let done = false;
        for (let t = 0; t < 12 && !done; t++) {
          const lat = (5 + rand() * 4 + (t >> 2) * 3) * (t % 2 === 0 ? side : -side);
          const fwd = ((t >> 1) % 2) * 4;
          done = fillerAt(x - dz * lat + dx * fwd, z + dx * lat + dz * fwd, dx, dz);
        }
        if (done) stats.filler++;
      }
    }
  }
  // ── 6. Pasada en rejilla: ningún claro de pradera sin nada en ~12 m (fuera del pueblo y de las bases) ──
  const GRID = 20;
  for (let gz = -150; gz <= 150; gz += GRID) {
    for (let gx = -140; gx <= 140; gx += GRID) {
      const x = gx + (rand() - 0.5) * 8, z = gz + (rand() - 0.5) * 8;
      if (Math.hypot(x, z) < 62 || nearestBase(x, z) < 40) continue;
      if (hf.forestMask(x, z) > 0.4 || coverDist(x, z) <= 11) continue;
      let done = false;
      for (let t = 0; t < 12 && !done; t++) {
        const a = t * 2.4, rr = t === 0 ? 0 : 2 + t * 0.8;
        done = fillerAt(x + Math.cos(a) * rr, z + Math.sin(a) * rr, rand() < 0.5 ? 1 : 0.2, rand() < 0.5 ? 0.2 : 1);
      }
      if (done) stats.grid = (stats.grid || 0) + 1;
    }
  }
  W.frontlineStats = stats;
  return stats;
}
