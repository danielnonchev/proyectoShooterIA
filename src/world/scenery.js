// Colocación de atrezo: bases, fortificaciones de banderas, trincheras, postes, vallas, rocas, torres.
import { BASES, FLAGS, TRENCHES, FIELDS, ROADS, BUILDINGS, BRIDGE, toRectLocal } from './layout.js';

export function buildScenery(W) {
  const P = W.props, rand = W.rand, hf = W.hf;
  const lerp = (a, b, t) => a + (b - a) * t;

  // ───── Bases ─────
  for (const team of ['blue', 'red']) {
    const b = BASES[team], dz = team === 'blue' ? -1 : 1; // dz = hacia el enemigo
    const bx = b.x, bz = b.z;
    // parapeto defensivo delantero con huecos
    const zf = bz + dz * 20;
    P.sandbagLine(-24, zf, -9, zf, 4); P.sandbagLine(9, zf, 24, zf, 4);
    P.sandbagLine(-9, zf - dz * 0.2, -6, zf - dz * 2, 3, { destructible: true }); P.sandbagLine(9, zf - dz * 0.2, 6, zf - dz * 2, 3);
    P.barrier(-3.5, zf + dz * 1.6, 0.0); P.barrier(3.5, zf + dz * 1.6, 0.0);
    P.hedgehog(0, zf + dz * 5); P.hedgehog(-8, zf + dz * 6); P.hedgehog(8, zf + dz * 6);
    // flancos
    P.sandbagLine(-25, zf, -26, bz + dz * 6, 3); P.sandbagLine(25, zf, 26, bz + dz * 6, 3);
    // campamento
    for (const [tx, tz, yaw, sand] of [[-17, 9, 0, false], [17, 9, 0.05, false], [-17, 22, 0.1, true], [14, 20, -0.08, true]]) {
      const x = bx + tx, z = bz - dz * tz;
      if (Math.abs(z) < 197) P.tent(x, z, yaw + (dz > 0 ? 0 : 0), sand);
    }
    P.crateStack(bx - 8, bz - dz * 13, 0.2, 3); P.crateStack(bx + 9, bz - dz * 12, -0.3, 3); P.crateStack(bx - 2, bz - dz * 24, 0.1, 3);
    P.barrelCluster(bx + 11, bz - dz * 18, 5); P.barrelCluster(bx - 12, bz - dz * 15, 4);
    P.barrier(bx - 11, bz - dz * 4, Math.PI / 2); P.barrier(bx + 12, bz - dz * 5, Math.PI / 2);
    P.watchtower(bx + 25, bz + dz * 10, 0); P.watchtower(bx - 25, bz + dz * 10, 0);
    W.reserve(bx - 25, bz + dz * 10, 3, 3); W.reserve(bx + 25, bz + dz * 10, 3, 3);
  }

  // ───── Banderas: anillos de sacos y suministros ─────
  FLAGS.forEach((f, fi) => {
    const R = 8.5, phase = fi * 0.7;
    for (let k = 0; k < 6; k++) {
      if (rand() < 0.22) continue;
      const a = phase + (k * Math.PI) / 3, da = 0.3;
      const x0 = f.x + Math.cos(a - da) * R, z0 = f.z + Math.sin(a - da) * R, x1 = f.x + Math.cos(a + da) * R, z1 = f.z + Math.sin(a + da) * R;
      if (W.free(f.x + Math.cos(a) * R, f.z + Math.sin(a) * R, 3)) P.sandbagLine(x0, z0, x1, z1, k % 2 === 0 ? 4 : 3);
    }
    const ox = 4 * Math.cos(phase + 1), oz = 4 * Math.sin(phase + 1);
    if (W.free(f.x + ox, f.z + oz, 2)) P.crateStack(f.x + ox, f.z + oz, rand() * 3, 3);
    if (W.free(f.x - ox, f.z - oz, 2)) P.barrelCluster(f.x - ox * 1.2, f.z - oz * 1.2, 3);
  });
  // Detalles temáticos
  for (const [x, z] of [[-96, 104], [-106, 106], [-92, 93]]) if (W.free(x, z, 2)) P.hay(x, z, rand() * 3);
  for (const [x, z] of [[104, 91], [96, 80], [108, 82]]) if (W.free(x, z, 2)) P.hay(x, z, rand() * 3);
  for (const [x, z] of [[-86, -98], [-98, -88], [-100, -102]]) if (W.free(x, z, 2)) P.barrelCluster(x, z, 5);
  P.hedgehog(92, -70); P.hedgehog(88, -108); P.barrier(88, -69, 0.1); P.barrier(93.5, -108, -0.1);
  P.hedgehog(101, -68);

  // ───── Trincheras: parapeto de sacos + entibado de tablones ─────
  for (const tr of TRENCHES) {
    const pts = tr.pts;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
      const len = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / len, dz = (bz - az) / len;
      let nx = -dz, nz = dx;
      if (nz * tr.side < 0) { nx = -nx; nz = -nz; }
      const n = Math.max(1, Math.round(len / 1.95));
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n, cx = lerp(ax, bx, t), cz = lerp(az, bz, t);
        if (k % 7 === 6) continue; // brecha
        P.sandbagWall(cx + nx * 2.05, cz + nz * 2.05, Math.atan2(-dz, dx), 3);
      }
      // tablones en las paredes
      const nPl = Math.max(1, Math.round(len / 2.2));
      for (let k = 0; k < nPl; k++) {
        const t = (k + 0.5) / nPl, cx = lerp(ax, bx, t), cz = lerp(az, bz, t);
        const yb = W.H(cx, cz) - 0.02;
        for (const sd of [-1, 1]) {
          W.styleBatch('wood').add({ x: cx + nx * sd * 0.98, y: yb + 0.7, z: cz + nz * sd * 0.98, sx: len / nPl + 0.05, sy: 1.4, sz: 0.07, yaw: Math.atan2(-dz, dx), color: 0x7e6a4c });
        }
      }
    }
  }

  // ───── Carretera principal: postes y puestos de control ─────
  const main = ROADS[0].pts;
  let acc = 0;
  for (let i = 0; i < main.length - 1; i++) {
    const [ax, az] = main[i], [bx, bz] = main[i + 1];
    const len = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / len, dz = (bz - az) / len;
    for (let s = acc % 42; s < len; s += 42) {
      const x = ax + dx * s + 5.4, z = az + dz * s;
      if (Math.abs(z) > 195 || Math.abs(z) < 12 || !W.free(x, z, 1.5)) continue;
      P.pole(x, z, rand() < 0.25 ? 1 : 0);
    }
    acc += len;
  }
  // puesto de control en el centro de la carretera
  for (const zz of [-52, 52]) { P.barrier(-2.8, zz, 0); P.barrier(3.4, zz + 1.8, 0); P.hedgehog(0.5, zz + (zz > 0 ? 7 : -7)); P.sandbagLine(5, zz - 1, 9, zz - 1, 3); }

  // ───── Campos: vallas y balas de heno ─────
  FIELDS.forEach((f, fi) => {
    const c = Math.cos(f.rot), s = Math.sin(f.rot);
    const corner = (u, v) => [f.x + u * c - v * s, f.z + u * s + v * c];
    const hw = f.w / 2 + 1.5, hd = f.d / 2 + 1.5;
    const edges = [[[-hw, -hd], [hw, -hd]], [[hw, -hd], [hw, hd]], [[hw, hd], [-hw, hd]], [[-hw, hd], [-hw, -hd]]];
    for (let e = 0; e < 4; e++) {
      if ((e + fi) % 3 === 0) continue;
      const a = corner(...edges[e][0]), b = corner(...edges[e][1]);
      if (Math.abs(a[0]) > 195 || Math.abs(a[1]) > 195 || Math.abs(b[0]) > 195 || Math.abs(b[1]) > 195) continue;
      P.fenceLine(a[0], a[1], b[0], b[1], 0.3);
    }
    if (f.type === 'wheat') for (let k = 0; k < 4; k++) {
      const [x, z] = corner((rand() - 0.5) * f.w * 0.8, (rand() - 0.5) * f.d * 0.8);
      if (W.free(x, z, 2)) P.hay(x, z, rand() * 3);
    }
  });

  // ───── Torres de vigilancia en tierra de nadie ─────
  for (const [x, z] of [[-150, 20], [150, -20]]) if (W.free(x, z, 4)) { P.watchtower(x, z, 0); W.reserve(x, z, 3, 3); }

  // ───── Rocas ─────
  let nr = 0, tries = 0;
  while (nr < 90 && tries++ < 3000) {
    const x = (rand() * 2 - 1) * 215, z = (rand() * 2 - 1) * 215;
    const slope = hf.slopeAt(x, z);
    if (rand() > 0.15 + slope * 5) continue;
    if (!W.free(x, z, 3)) continue;
    const sp = hf.splatAt(x, z);
    if (sp && (sp.asphalt > 0.02 || sp.dirt > 0.05 || sp.trodden > 0.2 || sp.mud > 0.4)) continue;
    if (FLAGS.some((f) => Math.hypot(x - f.x, z - f.z) < 14)) continue;
    if (Math.abs(z) > 150 && Math.abs(x) < 40) continue;
    P.rock(x, z, 0.55 + rand() * rand() * 2.6, Math.floor(rand() * 3)); nr++;
  }

  // ───── Vehículos destruidos ─────
  for (const v of W.layout.VEHICLES) {
    P.vehicle(v);
    W.reserve(v.x, v.z, 3.2, 4.2);
  }
  // restos junto a los vehículos
  for (const v of W.layout.VEHICLES) W.rubbleAround(v.x, v.z, 2.4, 3.4, 3);
  // Barriles sueltos y cajas en el pueblo
  for (const b of BUILDINGS) {
    if (rand() < 0.55) {
      const x = b.x + (rand() < 0.5 ? -1 : 1) * (b.w / 2 + 1.6), z = b.z + (rand() - 0.5) * b.d;
      if (W.free(x, z, 1.2)) P.barrelCluster(x, z, 1 + Math.floor(rand() * 3));
    }
    if (rand() < 0.4) {
      const x = b.x + (rand() - 0.5) * b.w, z = b.z + (rand() < 0.5 ? -1 : 1) * (b.d / 2 + 1.5);
      if (W.free(x, z, 1.2)) P.crateStack(x, z, rand() * 3, 2);
    }
  }
}
