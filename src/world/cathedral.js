// Catedral gótica de la plaza (bandera C). Planta de cruz latina orientada al este:
// fachada oeste con dos torres y agujas, portada con arquivoltas y tímpano, rosetón con vidriera,
// nave con ventanales ojivales y contrafuertes, crucero con aguja (flecha) y ábside poligonal.
// Todo es mampostería por bloques (masonry.js): cada sillar cae donde estalla la granada.
import * as THREE from 'three';
import { decoBatches, deco, findCell, buildGableRoof, addBox } from './structures.js';
import { buildBelfry } from './landmarks.js';

const S60 = Math.sin(Math.PI / 3);

// ── Geometrías unitarias ──
/** Puntos de un arco apuntado (equilátero) de luz w: lado izquierdo de abajo al vértice o derecho del vértice abajo. */
function arcLeft(w, y0, n = 10) { const p = []; for (let i = 0; i <= n; i++) { const a = (i / n) * (Math.PI / 3); p.push([w / 2 - w * Math.cos(a), y0 + w * Math.sin(a)]); } return p; }
function arcRight(w, y0, n = 10) { const p = []; for (let i = n; i >= 0; i--) { const a = (i / n) * (Math.PI / 3); p.push([-w / 2 + w * Math.cos(a), y0 + w * Math.sin(a)]); } return p; }
const shape = (pts) => { const s = new THREE.Shape(); s.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]); s.closePath(); return s; };
const extrude = (shapes, depth = 1) => { const g = new THREE.ExtrudeGeometry(shapes, { depth, bevelEnabled: false, curveSegments: 6 }); g.translate(0, 0, -depth / 2); return g; };

/** Relleno de las enjutas sobre el arranque de un arco apuntado (luz 1, altura 0,866). */
function archHeadGeo() {
  const L = [...arcLeft(1, 0), [-0.5, S60]];
  const R = [[0.5, S60], ...arcRight(1, 0).reverse()];
  return extrude([shape(L), shape(R)]);
}
/** Ventanal ojival de luz w y altura total h (base en y=0) con UV 0..1. */
function lancetGeo(w, h) {
  const ys = h - w * S60;
  const pts = [[-w / 2, 0], [w / 2, 0], [w / 2, ys], ...arcRight(w, ys).slice(1), ...arcLeft(w, ys).reverse().slice(1)];
  const g = new THREE.ShapeGeometry(shape(pts));
  const uv = g.attributes.uv, p = g.attributes.position;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) / w + 0.5, p.getY(i) / h);
  return g;
}
/** Tímpano: sólo la parte del arco (luz 1). */
function tympanumGeo() { return extrude([shape([[-0.5, 0], [0.5, 0], ...arcRight(1, 0).slice(1), ...arcLeft(1, 0).reverse().slice(1, -1)])]); }
/** Arquivolta: banda entre dos arcos apuntados de luces wi < wo (arranque común en y=0). */
function archRingGeo(wi, wo, depth) {
  const outerL = arcLeft(wo, 0), outerR = arcRight(wo, 0);
  const innerL = arcLeft(wi, 0), innerR = arcRight(wi, 0);
  const pts = [...outerL, ...outerR.slice(1), ...innerR.reverse(), ...innerL.reverse().slice(1)];
  return extrude([shape(pts)], depth);
}
/** Esquina del marco del rosetón (cuadrado de lado 2 menos círculo de radio 1). */
function roseCornerGeo() {
  const pts = [[1, 0], [1, 1], [0, 1]];
  for (let i = 1; i < 16; i++) { const a = Math.PI / 2 - (i / 16) * (Math.PI / 2); pts.push([Math.cos(a), Math.sin(a)]); }
  return extrude([shape(pts)]);
}

export function buildCathedral(W, C) {
  const rand = W.rand, M = W.masonry, D = decoBatches(W), mats = W.mats;
  const tint = 0xf4ecdc, trim = 0xfff8ea, trimDark = 0xe2d8c4;
  const B = (key, geo, mat, o) => W.batches.get(key, geo, mat, o);
  const archHead = B('cath_archHead', archHeadGeo, mats.stone);
  const tymp = B('cath_tymp', tympanumGeo, mats.stone);
  const roseCorner = B('cath_roseCorner', roseCornerGeo, mats.stone);
  const roseGlass = B('cath_roseGlass', () => new THREE.CircleGeometry(1, 48), mats.glassRose, { castShadow: false });
  const roseRing = B('cath_roseRing', () => new THREE.TorusGeometry(1, 0.07, 8, 48), mats.stone);
  const pinnacle = B('cath_pinnacle', () => { const g = new THREE.ConeGeometry(0.5, 1, 4); g.rotateY(Math.PI / 4); g.translate(0, 0.5, 0); return g; }, mats.stone);
  const shaft = B('cath_shaft', () => { const g = new THREE.CylinderGeometry(0.5, 0.5, 1, 10); return g; }, mats.stone);
  const lancetBatch = (w, h) => B(`cath_glass_${w}_${h}`, () => lancetGeo(w, h), mats.glassLancet, { castShadow: false });

  // ── Cota del suelo ──
  let yMin = Infinity, yMax = -Infinity;
  for (let x = C.x0; x <= C.x1; x += 2) for (let z = C.z0; z <= C.z1; z += 2) { const y = W.H(x, z); yMin = Math.min(yMin, y); yMax = Math.max(yMax, y); }
  const yF = yMax + 0.3, yBot = yMin - 0.9;
  const zc = C.zc;
  // planta: coordenadas absolutas
  const X0 = C.x0;                    // fachada (cara oeste)
  const TW = 6, TT = 1.0;             // torres 6×6, muros de 1 m
  const NW = 10, NT = 0.95;           // nave: ancho exterior 10
  const nz0 = zc - NW / 2, nz1 = zc + NW / 2; // -19 / -9
  const XT0 = X0 + 16, XT1 = XT0 + 7; // crucero
  const XA = X0 + 28;                 // arranque del ábside
  const TZ0 = nz0 - 6, TZ1 = nz1 + 6; // brazos del crucero
  const HN = 15, HT = 24;             // alturas de nave y torres
  const yTop = yF + HN;

  // ── Basamento (no destructible) ──
  const base = (x0, x1, z0, z1) => addBox(W, 'stone', (x0 + x1) / 2, (yBot + yF) / 2, (z0 + z1) / 2, x1 - x0, yF - yBot, z1 - z0, { tint: 0xd8d0c0, destructible: false, material: 'rock' });
  base(X0, XA, nz0, nz1); base(X0, X0 + TW, nz0 - TW, nz0); base(X0, X0 + TW, nz1, nz1 + TW);
  base(XT0, XT1, TZ0, nz0); base(XT0, XT1, nz1, TZ1); base(XA, XA + 4.6, nz0 + 0.6, nz1 - 0.6);
  // escalinata de la portada
  {
    const g = W.H(X0 - 2, zc), n = Math.max(2, Math.ceil((yF - g) / 0.2));
    for (let i = 0; i < n; i++) {
      const top = g + ((yF - g) * (i + 1)) / n, depth = 3.2 - i * (3.0 / n);
      addBox(W, 'stone', X0 - depth / 2, (yBot + top) / 2, zc, depth, top - yBot, NW - 0.4 - i * 0.2, { tint: 0xd6cebe, destructible: false, material: 'rock' });
    }
  }

  // ── Muros ──
  const walls = [];
  /** Muro alineado a ejes. axis 'x': corre en X entre a0..a1, grosor p0..p1 en Z; out = signo de la normal exterior. */
  const axisWall = (o) => {
    const t = o.p1 - o.p0, perp = (o.p0 + o.p1) / 2, L = o.a1 - o.a0, ac = (o.a0 + o.a1) / 2;
    let x, z, yaw, sign;
    if (o.axis === 'x') { x = ac; z = perp; yaw = o.out > 0 ? 0 : Math.PI; sign = o.out > 0 ? 1 : -1; }
    else { x = perp; z = ac; yaw = o.out > 0 ? Math.PI / 2 : -Math.PI / 2; sign = o.out > 0 ? -1 : 1; }
    const ops = (o.ops || []).map((op) => {
      const u0 = op.u0 ?? sign * (op.a0 - ac), u1 = op.u1 ?? sign * (op.a1 - ac);
      return { ...op, u0: Math.min(u0, u1), u1: Math.max(u0, u1) };
    });
    const w = M.wall({ x, z, yaw, L, t, yBot: o.yBot ?? yBot, yTop: o.yTop ?? yTop, style: 'stone', tint: o.tint ?? tint, openings: ops, lines: o.lines || [], maxW: o.maxW ?? 1.6, maxH: o.maxH ?? 1.6, ends: o.ends || [true, true] });
    w.ops = ops; w.ac = ac; w.sign = sign; w.axis = o.axis;
    w.toU = (a) => sign * (a - ac);
    walls.push(w);
    return w;
  };
  const lines = [yF + 0.9, yF + 4.2, yTop - 0.5];
  const lancet = (a, y0, w, h) => ({ a0: a - w / 2, a1: a + w / 2, y0, y1: y0 + h, kind: 'lancet', w, h });

  // Fachada central (entre torres)
  const facade = axisWall({ axis: 'z', a0: nz0, a1: nz1, p0: X0, p1: X0 + 1.1, out: -1, lines: [...lines, yF + 3.6, yF + 8.2, yF + 12.6],
    ops: [{ a0: zc - 1.6, a1: zc + 1.6, y0: yBot - 1, y1: yF + 3.6, kind: 'portal' }, { a0: zc - 2.2, a1: zc + 2.2, y0: yF + 8.2, y1: yF + 12.6, kind: 'rose' }] });
  // Torres
  const towers = [];
  for (const [tz0, tz1] of [[nz0 - TW, nz0], [nz1, nz1 + TW]]) {
    const tzc = (tz0 + tz1) / 2, yTT = yF + HT;
    const tl = [yF + 0.9, yF + 6, yF + 12, yF + 18, yTT - 0.6];
    const bel = (a) => [lancet(a - 1.2, yF + 18.6, 1.0, 3.6), lancet(a + 1.2, yF + 18.6, 1.0, 3.6)];
    const tw = [
      axisWall({ axis: 'z', a0: tz0, a1: tz1, p0: X0, p1: X0 + TT, out: -1, yTop: yTT, lines: tl, maxH: 1.8,
        ops: [{ a0: tzc - 0.65, a1: tzc + 0.65, y0: yBot - 1, y1: yF + 2.7, kind: 'door' }, lancet(tzc, yF + 7.4, 0.9, 3), lancet(tzc, yF + 13.2, 0.9, 3), ...bel(tzc)] }),
      axisWall({ axis: 'z', a0: tz0, a1: tz1, p0: X0 + TW - TT, p1: X0 + TW, out: 1, yTop: yTT, lines: tl, maxH: 1.8, ops: [lancet(tzc, yF + 13.2, 0.9, 3), ...bel(tzc)] }),
      axisWall({ axis: 'x', a0: X0 + TT, a1: X0 + TW - TT, p0: tz0, p1: tz0 + TT, out: -1, yTop: yTT, lines: tl, maxH: 1.8, ops: [lancet(X0 + TW / 2, yF + 13.2, 0.9, 3), lancet(X0 + TW / 2, yF + 18.6, 1.1, 3.6)] }),
      axisWall({ axis: 'x', a0: X0 + TT, a1: X0 + TW - TT, p0: tz1 - TT, p1: tz1, out: 1, yTop: yTT, lines: tl, maxH: 1.8, ops: [lancet(X0 + TW / 2, yF + 13.2, 0.9, 3), lancet(X0 + TW / 2, yF + 18.6, 1.1, 3.6)] }),
    ];
    for (const w of tw) w.tower = true;
    towers.push({ walls: tw, x: X0 + TW / 2, z: tzc, yTop: yTT });
  }
  // Nave (interrumpida por el crucero)
  const naveWin = (a) => lancet(a, yF + 4.6, 1.8, 7.4);
  const nave = [
    axisWall({ axis: 'x', a0: X0 + TW, a1: XT0 + NT, p0: nz0, p1: nz0 + NT, out: -1, lines, ops: [naveWin(X0 + 9), naveWin(X0 + 13.5)] }),
    axisWall({ axis: 'x', a0: X0 + TW, a1: XT0 + NT, p0: nz1 - NT, p1: nz1, out: 1, lines, ops: [naveWin(X0 + 9), naveWin(X0 + 13.5), { a0: X0 + 6.9, a1: X0 + 8.3, y0: yBot - 1, y1: yF + 3, kind: 'door' }] }),
    axisWall({ axis: 'x', a0: XT1 - NT, a1: XA, p0: nz0, p1: nz0 + NT, out: -1, lines, ops: [naveWin((XT1 + XA) / 2)] }),
    axisWall({ axis: 'x', a0: XT1 - NT, a1: XA, p0: nz1 - NT, p1: nz1, out: 1, lines, ops: [naveWin((XT1 + XA) / 2)] }),
  ];
  // Facha de la nave entre la torre y la nave: los muros de las torres cierran los lados.
  // Brazos del crucero
  const tc = (XT0 + XT1) / 2;
  const transept = [];
  for (const [z0, z1, out] of [[TZ0, nz0, -1], [nz1, TZ1, 1]]) {
    const endZ0 = out < 0 ? z0 : z1 - NT, endZ1 = out < 0 ? z0 + NT : z1;
    transept.push(
      axisWall({ axis: 'z', a0: z0, a1: z1, p0: XT0, p1: XT0 + NT, out: -1, lines, ops: [] }),
      axisWall({ axis: 'z', a0: z0, a1: z1, p0: XT1 - NT, p1: XT1, out: 1, lines, ops: [lancet((z0 + z1) / 2, yF + 5, 1.6, 6.6)] }),
      axisWall({ axis: 'x', a0: XT0 + NT, a1: XT1 - NT, p0: endZ0, p1: endZ1, out, lines, ops: [
        lancet(tc, yF + 4.6, 2.4, 8.6),
        ...(out > 0 ? [{ a0: tc - 0.9, a1: tc + 0.9, y0: yBot - 1, y1: yF + 3.2, kind: 'door' }] : []),
      ] }),
    );
  }
  // Ábside: medio decágono de radio exterior NW/2
  const apse = [];
  const R = NW / 2, segN = 5, segL = 2 * R * Math.sin(Math.PI / (2 * segN)), At = 0.95;
  for (let k = 0; k < segN; k++) {
    const phi = -Math.PI / 2 + (Math.PI / segN) * (k + 0.5);
    const rc = R * Math.cos(Math.PI / (2 * segN)) - At / 2;
    const yaw = Math.PI / 2 - phi;
    const ops = k >= 1 && k <= 3 ? [{ u0: -0.7, u1: 0.7, y0: yF + 4.6, y1: yF + 11.2, kind: 'lancet', w: 1.4, h: 6.6 }] : [];
    const w = M.wall({ x: XA + Math.cos(phi) * rc, z: zc + Math.sin(phi) * rc, yaw, L: segL + 0.12, t: At, yBot, yTop, style: 'stone', tint, openings: ops, lines, maxW: 1.6, maxH: 1.6, ends: [true, true] });
    w.ops = ops; w.apse = true;
    walls.push(w); apse.push(w);
  }
  // Contrafuertes escalonados (muro de una columna orientado hacia fuera)
  const buttresses = [];
  const buttress = (x, z, ux, uz, h = 12) => {
    const len = 1.9, yaw = Math.atan2(-uz, ux);
    const w = M.wall({ x: x + ux * len / 2, z: z + uz * len / 2, yaw, L: len, t: 0.85, yBot, yTop: yF + h, style: 'stone', tint: 0xece4d2,
      openings: [{ u0: 0.05, u1: len / 2 + 0.2, y0: yF + h * 0.62, y1: yF + h + 1 }], lines: [yF + 0.9, yF + h * 0.62], maxW: 1.0, maxH: 1.7, ends: [true, false] });
    w.ops = []; w.buttress = { len, h };
    walls.push(w); buttresses.push(w);
  };
  for (const xb of [X0 + 11.25, X0 + 15.35]) { buttress(xb, nz0, 0, -1); buttress(xb, nz1, 0, 1); }
  for (const zb of [TZ0, TZ1]) for (const xb of [XT0 + 0.45, XT1 - 0.45]) buttress(xb, zb, 0, Math.sign(zb - zc));
  for (let k = 1; k < segN; k++) {
    const phi = -Math.PI / 2 + (Math.PI / segN) * k;
    buttress(XA + Math.cos(phi) * (R - 0.2), zc + Math.sin(phi) * (R - 0.2), Math.cos(phi), Math.sin(phi));
  }

  // ── Daños de guerra (pocos: la catedral sigue en pie) ──
  nave[1].punch(nave[1].toU(X0 + 11.4), yF + 3.2, 1.3, 1.1);
  transept[2].punch(transept[2].toU(tc + 2.3), yF + 1.6, 0.9, 1.1);
  M.linkCorners(walls.filter((w) => !w.buttress), 0.8);
  for (const w of walls) { w.settle(); w.emit(W); }

  // ── Adornos ──
  const band = (wall, yc, hgt, depth, color, ext = 0.1) => {
    const n0 = wall.t / 2;
    for (let i = 0; i < wall.nu; i++) {
      let u0 = wall.us[i], u1 = wall.us[i + 1];
      if (i === 0) u0 -= ext; if (i === wall.nu - 1) u1 += ext;
      deco(D.stone, wall, (u0 + u1) / 2, yc, n0 + depth / 2, u1 - u0, hgt, depth, color, { probe: [(wall.us[i] + wall.us[i + 1]) / 2, yc] });
    }
  };
  for (const w of walls) {
    const n0 = w.t / 2, top = w.ys[w.nv];
    if (w.buttress) {
      const { len, h } = w.buttress;
      // tejadillos de los retranqueos y pináculos
      deco(D.stone, w, len / 4, yF + h * 0.62 + 0.12, 0, len / 2 + 0.1, 0.24, 1.0, trim, { probe: [len / 4, yF + h * 0.62 - 0.3] });
      deco(pinnacle, w, len / 4, yF + h * 0.62 + 0.2, 0, 0.6, 1.8, 0.6, trim, { probe: [len / 4, yF + h * 0.62 - 0.3] });
      deco(D.stone, w, -len / 4 + 0.05, top + 0.1, 0, len / 2 + 0.2, 0.2, 1.0, trim, { probe: [-len / 4, top - 0.3] });
      deco(pinnacle, w, -len / 4 + 0.05, top + 0.2, 0, 0.7, 2.6, 0.7, trim, { probe: [-len / 4, top - 0.3] });
      deco(D.stone, w, 0, yF + 0.3, 0, len + 0.15, 1.2, 1.0, trimDark, { probe: [0, yF + 0.3] });
      continue;
    }
    band(w, yF + 0.3, 1.2, 0.1, trimDark, w.tower ? 0.15 : 0.1);              // zócalo
    if (!w.tower) {
      band(w, yF + 4.2, 0.18, 0.12, trim);                                       // imposta bajo los ventanales
      band(w, top - 0.2, 0.4, 0.28, trim); band(w, top - 0.55, 0.14, 0.14, trim); // cornisa
    } else {
      for (const y of [yF + 6, yF + 12, yF + 18]) band(w, y + 0.05, 0.22, 0.14, trim, 0.15);
      band(w, top - 0.25, 0.5, 0.3, trim, 0.3);
    }
    for (const op of w.ops || []) {
      const uc = (op.u0 + op.u1) / 2, ow = op.u1 - op.u0;
      if (op.kind === 'lancet') {
        const ys = op.y1 - ow * S60;
        deco(archHead, w, uc, ys, 0, ow, ow, w.t, tint, { probe: [uc, op.y1 + 0.3] });
        // los vanos del cuerpo de campanas quedan abiertos (sin vidriera): el campanario es transitable
        if (!(w.tower && op.y0 >= yF + 18)) {
          const gb = lancetBatch(+ow.toFixed(2), +(op.y1 - op.y0).toFixed(2));
          deco(gb, w, uc, op.y0, -0.05, 1, 1, 1, 0xffffff, { probe: [op.u0 - 0.2, (op.y0 + op.y1) / 2] });
        }
        // derrame: columnillas en las jambas y vierteaguas
        for (const sgn of [-1, 1]) deco(shaft, w, uc + sgn * (ow / 2 + 0.08), (op.y0 + ys) / 2, n0 + 0.02, 0.16, ys - op.y0, 0.16, trim, { probe: [uc + sgn * (ow / 2 + 0.25), (op.y0 + ys) / 2] });
        deco(D.stone, w, uc, op.y0 - 0.06, n0 + 0.08, ow + 0.35, 0.14, 0.26, trim, { probe: [uc, op.y0 - 0.3] });
        // guardapolvo (arco moldurado) sobre la ventana
        const owr = +ow.toFixed(2);
        const ring = B(`cath_hood_${owr}`, () => archRingGeo(owr + 0.12, owr + 0.42, 0.16), mats.stone);
        deco(ring, w, uc, ys, n0 + 0.08, 1, 1, 1, trim, { probe: [uc, op.y1 + 0.3] });
      } else if (op.kind === 'portal') {
        // tímpano, arquivoltas y columnas acodilladas
        const yS = op.y1, wd = ow;
        deco(D.stone, w, uc, yS + 0.15, n0 + 0.12, wd + 0.3, 0.3, 0.24, trim, { probe: [uc, yS + 0.5] }); // dintel
        deco(tymp, w, uc, yS + 0.3, n0 + 0.06, wd, wd, 0.12, trimDark, { probe: [uc, yS + 0.8] });
        for (let r = 0; r < 4; r++) {
          const wi = wd + r * 0.5, wo = wi + 0.42;
          const ring = B(`cath_arch_${r}`, () => archRingGeo(wi, wo, 0.3), mats.stone);
          deco(ring, w, uc, yS + 0.3, n0 + 0.15 + (3 - r) * 0.12, 1, 1, 1, r % 2 ? trim : trimDark, { probe: [uc, yS + 0.8] });
          for (const sgn of [-1, 1]) deco(shaft, w, uc + sgn * (wi / 2 + 0.21), (yF + yS + 0.3) / 2, n0 + 0.15 + (3 - r) * 0.12, 0.26, yS + 0.3 - yF, 0.26, trim, { probe: [uc + sgn * (wd / 2 + 0.4), yF + 1.5] });
        }
        // hojas de la puerta (una abierta)
        deco(D.paint, w, uc - wd / 4, (yF + yS) / 2, -n0 + 0.12, wd / 2 - 0.04, yS - yF - 0.05, 0.12, 0x5a3e28, { probe: [op.u0 - 0.3, yF + 1] });
        deco(D.paint, w, uc + wd / 2 - 0.08, (yF + yS) / 2, -n0 - 0.75, wd / 2 - 0.04, yS - yF - 0.05, 0.12, 0x5a3e28, { probe: [op.u1 + 0.3, yF + 1], yaw: 1.35 });
      } else if (op.kind === 'rose') {
        const rc = (op.y0 + op.y1) / 2, rr = ow / 2;
        for (let q = 0; q < 4; q++) deco(roseCorner, w, uc, rc, 0, rr, rr, w.t, tint, { probe: [q < 2 ? op.u1 + 0.2 : op.u0 - 0.2, rc], roll: (q * Math.PI) / 2 });
        deco(roseGlass, w, uc, rc, -0.05, rr, rr, 1, 0xffffff, { probe: [op.u0 - 0.2, rc] });
        deco(roseRing, w, uc, rc, n0 - 0.02, rr, rr, 2, trim, { probe: [op.u0 - 0.2, rc] });
        deco(roseRing, w, uc, rc, 0, rr * 0.32, rr * 0.32, 4, trim, { probe: [op.u0 - 0.2, rc] });
        for (let s = 0; s < 6; s++) deco(D.stone, w, uc, rc, 0, rr * 2 - 0.1, 0.09, 0.2, trim, { probe: [op.u0 - 0.2, rc], roll: (s * Math.PI) / 6 });
      } else if (op.kind === 'door') {
        const yS = op.y1;
        deco(D.stone, w, uc, yS + 0.12, n0 + 0.06, ow + 0.4, 0.24, 0.12, trim, { probe: [uc, yS + 0.4] });
        deco(tymp, w, uc, yS + 0.24, n0 + 0.04, ow + 0.2, ow + 0.2, 0.1, trimDark, { probe: [uc, yS + 0.6] });
        deco(D.paint, w, uc, (yF + yS) / 2, -n0 + 0.1, ow - 0.06, yS - yF - 0.05, 0.1, 0x5a3e28, { probe: [op.u0 - 0.3, yF + 1] });
      }
    }
  }
  // Galería ciega (arquillos) en la fachada, sobre la portada
  for (let i = -3; i <= 3; i++) {
    const u = facade.toU(zc) + i * 1.25;
    if (Math.abs(i) <= 1) continue;
    deco(tymp, facade, u, yF + 5.6, facade.t / 2 + 0.05, 0.9, 0.9, 0.1, trimDark, { probe: [u, yF + 6] });
    deco(shaft, facade, u - 0.5, yF + 5.0, facade.t / 2 + 0.06, 0.12, 1.2, 0.12, trim, { probe: [u, yF + 5] });
    deco(shaft, facade, u + 0.5, yF + 5.0, facade.t / 2 + 0.06, 0.12, 1.2, 0.12, trim, { probe: [u, yF + 5] });
  }

  // ── Tejados de pizarra ──
  const roofWalls = [...nave, ...apse, facade, ...transept];
  buildGableRoof(W, {
    cx: (X0 + XA) / 2, cz: zc, along: 'x', L: XA - X0, Wd: NW, yE: yTop + 0.1, yTopWall: yTop, rh: 7.4, over: 0.45, segLen: 3.5,
    roofMat: 'slateVC', tint: 0xdfe3e8, gableKey: 'stone', gableTint: tint, gableT: 1.1, gables: [true, false], walls: roofWalls,
    broken: 0.12, rand, ridgeTint: 0x6a6e74,
  });
  buildGableRoof(W, {
    cx: tc, cz: zc, along: 'z', L: TZ1 - TZ0, Wd: XT1 - XT0, yE: yTop + 0.1, yTopWall: yTop, rh: 6.0, over: 0.45, segLen: 3.6,
    roofMat: 'slateVC', tint: 0xd8dde2, gableKey: 'stone', gableTint: tint, gableT: NT, gables: [true, true], walls: roofWalls,
    broken: 0, rand, ridgeTint: 0x6a6e74,
  });
  // cruces de remate en los hastiales
  const cross = (x, y, z, s = 1, yaw = 0) => {
    D.iron.add({ x, y: y + 0.9 * s, z, sx: 0.12 * s, sy: 1.8 * s, sz: 0.12 * s, yaw });
    D.iron.add({ x, y: y + 1.25 * s, z, sx: 0.9 * s, sy: 0.12 * s, sz: 0.12 * s, yaw });
  };
  cross(X0 + 0.5, yTop + 0.1 + 7.4, zc, 1, Math.PI / 2);
  cross(tc, yTop + 0.1 + 6.0, TZ0 + 0.5, 1); cross(tc, yTop + 0.1 + 6.0, TZ1 - 0.5, 1);

  // ── Piezas con apoyo: agujas, cubierta del ábside, flecha del crucero ──
  const topCells = (ws, filter) => {
    const sup = [];
    for (const w of ws) for (let i = 0; i < w.nu; i++) { const k = w.idx(i, w.nv - 1); if (w.alive[k] && (!filter || filter(w, i))) sup.push({ wall: w, k }); }
    return sup;
  };
  const solidPiece = (mesh, sup, box, health = 220, onGone = null) => {
    W.scene.add(mesh); W.meshes.push(mesh);
    mesh.castShadow = mesh.receiveShadow = true;
    const pc = M.piece(sup);
    // onGone(c): la aguja del campanario no se oculta, se cae (collapse.js); suelta c.object para que Destruction no la esconda
    const gone = (c) => { if (onGone) { if (c) c.object = null; onGone(c); } else mesh.visible = false; M.pieceGone(pc); };
    pc.id = W.physics.addStatic({ box, material: 'rock', destructible: true, health, object: mesh, userData: { structural: true, onDestroyed: gone } });
    W.colliders.push(pc.id);
    return pc;
  };
  for (const T of towers) {
    const yT = T.yTop, rS = 2.6, hS = 13;
    const belfryTower = T === towers[0]; // torre norte: la del campanario (se puede derrumbar)
    const g = new THREE.Group();
    const spire = new THREE.Mesh(new THREE.ConeGeometry(rS, hS, 8, 1), mats.slate);
    spire.position.y = hS / 2 + 1.4; spire.rotation.y = Math.PI / 8;
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(rS * 0.98, rS * 1.02, 1.4, 8), mats.stone);
    drum.position.y = 0.7; drum.rotation.y = Math.PI / 8;
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(rS * 1.08, rS * 1.08, 0.25, 8), mats.stone);
    crown.position.y = 1.45; crown.rotation.y = Math.PI / 8;
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), mats.iron); ball.position.y = hS + 1.5;
    const cv = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.2, 0.14), mats.iron); cv.position.y = hS + 2.6;
    const ch = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 1.1), mats.iron); ch.position.y = hS + 3.0;
    for (const m of [spire, drum, crown, ball, cv, ch]) { m.castShadow = true; m.receiveShadow = true; g.add(m); }
    // buhardillas (lucernas) en cuatro caras de la aguja
    for (let q = 0; q < 4; q++) {
      const a = (q * Math.PI) / 2, luc = new THREE.Mesh(new THREE.ConeGeometry(0.6, 1.6, 4), mats.slate);
      luc.position.set(Math.cos(a) * rS * 0.62, 3.4, Math.sin(a) * rS * 0.62); luc.rotation.y = Math.PI / 4;
      g.add(luc);
    }
    g.position.set(T.x, yT, T.z);
    const box = new THREE.Box3(new THREE.Vector3(T.x - rS, yT, T.z - rS), new THREE.Vector3(T.x + rS, yT + hS * 0.6, T.z + rS));
    const pc = solidPiece(g, topCells(T.walls), box, 300, belfryTower ? (c) => W.towerCollapse?.spireHit(c) : null);
    if (belfryTower) T.spire = { group: g, piece: pc, rS, hS };
    // pináculos de las esquinas de la torre
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const px = T.x + dx * (TW / 2 - 0.45), pz = T.z + dz * (TW / 2 - 0.45);
      const host = findCell(T.walls, px, yT - 0.3, pz, 0.6);
      if (!host) continue;
      let idx = shaft.add({ x: px, y: yT + 0.6, z: pz, sx: 0.7, sy: 1.2, sz: 0.7, color: trim });
      host.wall.attach(host.k, { batch: shaft, index: idx });
      idx = pinnacle.add({ x: px, y: yT + 1.2, z: pz, sx: 0.9, sy: 3.2, sz: 0.9, color: trim });
      host.wall.attach(host.k, { batch: pinnacle, index: idx });
    }
    void pc;
  }
  {
    // cubierta cónica del ábside
    const geo = new THREE.ConeGeometry(R + 0.45, 6.2, 10, 1, true, 0, Math.PI);
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: mats.slate.map, normalMap: mats.slate.normalMap, roughness: 0.6, side: THREE.DoubleSide }));
    mesh.position.set(XA, yTop + 0.1 + 3.1, zc);
    const box = new THREE.Box3(new THREE.Vector3(XA, yTop, zc - R), new THREE.Vector3(XA + R, yTop + 3.5, zc + R));
    solidPiece(mesh, topCells(apse), box, 180);
  }
  {
    // flecha del crucero
    const g = new THREE.Group();
    const yb = yTop + 0.1 + 7.4 - 1.2;
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.35, 3, 8), mats.stone); drum.position.y = 1.5;
    const sp = new THREE.Mesh(new THREE.ConeGeometry(1.35, 9, 8), mats.slate); sp.position.y = 3 + 4.5;
    const cv = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.8, 0.12), mats.iron); cv.position.y = 12.9;
    const ch = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.9), mats.iron); ch.position.y = 13.2;
    for (const m of [drum, sp, cv, ch]) { m.castShadow = true; g.add(m); }
    for (let q = 0; q < 8; q++) {
      const a = (q * Math.PI) / 4, arch = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.6, 0.7), mats.glassDark);
      arch.position.set(Math.cos(a) * 1.28, 1.6, Math.sin(a) * 1.28); arch.rotation.y = -a; g.add(arch);
    }
    g.position.set(tc, yb, zc);
    const sup = topCells(transept, (w, i) => true).filter((s) => Math.abs(s.wall.z - zc) < 9 || s.wall.axis === 'z');
    const box = new THREE.Box3(new THREE.Vector3(tc - 1.3, yb, zc - 1.3), new THREE.Vector3(tc + 1.3, yb + 6, zc + 1.3));
    solidPiece(g, sup.length ? sup : topCells(nave), box, 200);
  }

  // ── Interior: bancos, presbiterio y altar ──
  for (let x = X0 + TW + 1.6; x < XT0 - 0.6; x += 1.3) {
    for (const zz of [zc - 2.55, zc + 2.55]) {
      if (rand() < 0.12) continue; // bancos volcados/arrancados
      const yaw = (rand() - 0.5) * 0.12;
      W.styleBatch('wood').add({ x, y: yF + 0.45, z: zz, sx: 0.42, sy: 0.08, sz: 3.2, yaw, color: 0x8a6a48,
        collider: { size: [0.6, 1.0, 3.2], cy: 0.05, material: 'wood', destructible: true, health: 40, cover: 'low' } });
      W.styleBatch('wood').add({ x: x + 0.2, y: yF + 0.72, z: zz, sx: 0.06, sy: 0.55, sz: 3.2, yaw, color: 0x7a5c3e });
      for (const e of [-1.5, 1.5]) W.styleBatch('wood').add({ x: x + 0.02, y: yF + 0.45, z: zz + e, sx: 0.5, sy: 0.9, sz: 0.07, yaw, color: 0x6e5236 });
    }
  }
  addBox(W, 'stone', XT1 + 1.6, yF + 0.2, zc, 3.4, 0.4, NW - 2 * NT - 0.4, { tint: 0xe6dccb, destructible: false, material: 'rock' }); // presbiterio
  addBox(W, 'stone', XA + 0.6, yF + 0.4 + 0.55, zc, 1.1, 1.1, 2.6, { tint: 0xf2ebdc, health: 220, cover: 'high', material: 'rock' }); // altar
  D.stone.add({ x: XA + 0.6, y: yF + 1.52, z: zc, sx: 1.3, sy: 0.08, sz: 2.8, color: trim });
  cross(XA + 2.6, yF + 0.4, zc, 1.6, Math.PI / 2);

  // ── Campanario accesible: escalera de caracol en la torre norte hasta el cuerpo de campanas ──
  // (alféizar de los ventanales a 1 m del forjado: se dispara de pie y se cubre agachado)
  // Se apuntan todas las piezas que añade (peldaños, forjado, vigas, campana) para retirarlas si se derrumba la torre.
  const lens = new Map();
  for (const b of W.batches.map.values()) lens.set(b, b.items.length);
  buildBelfry(W, { x0: X0 + TT, x1: X0 + TW - TT, z0: nz0 - TW + TT, z1: nz0 - TT }, yF, yF + 17.6);
  const belfryRefs = [];
  for (const b of W.batches.map.values()) for (let i = lens.get(b) ?? 0; i < b.items.length; i++) belfryRefs.push({ batch: b, index: i });
  const NT0 = towers[0];
  W.cathedralTower = {
    walls: NT0.walls, spire: NT0.spire, belfry: belfryRefs, x: NT0.x, z: NT0.z, half: TW / 2, yF, yTop: NT0.yTop,
    // cae hacia la plaza (oeste), algo hacia el norte para no tapar la portada
    fall: { x: -0.97, z: -0.24 },
  };

  W.hf.markFootprint(X0 - 3, TZ0, XA + R, TZ1, 255, 1.2);
  return { walls, yF };
}
