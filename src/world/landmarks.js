// Estructuras singulares del mapa: escaleras de caracol transitables (campanario, torre de agua y torres de
// observación), búnkeres del puente, silo de la granja, patio de contenedores y pórtico grúa del depósito.
// Todo con cajas alineadas a ejes (los colisionadores son AABB) y determinista (sin Math.random).
//
// Escaleras: el jugador sube peldaños de hasta T.stepHeight (0,45 m) sin saltar; aquí la contrahuella es
// ≤ 0,39 m y cada peldaño es una losa (no un pilar), así se puede pasar por debajo de los tramos superiores.
import * as THREE from 'three';
import { addBox, decoBatches } from './structures.js';
import { merge, xform } from './props.js';
import { scaleUV } from './instancing.js';

const MAX_RISE = 0.39;
const HEADROOM = 2.2; // altura libre necesaria bajo un forjado (jugador 1,8 m + losa)

/** Lote de cajas de acero/hierro (color por instancia) para estructuras metálicas. */
function steelBatch(W) {
  W._steelMat ??= new THREE.MeshStandardMaterial({ color: 0xffffff, normalMap: W.mats.metalGrey.normalMap, roughness: 0.55, metalness: 0.45 });
  return W.batches.get('steelFrame', W.boxGeo, W._steelMat, { name: 'steelFrame' });
}
function steelBox(W, x, y, z, sx, sy, sz, color, collider) {
  return steelBatch(W).add({ x, y, z, sx, sy, sz, color, collider: collider === false ? null : { material: 'metal', destructible: false, ...(collider || {}) } });
}

/** Resta un rectángulo (hueco) de otro: hasta 4 rectángulos {x0,x1,z0,z1}. */
function subtractRect(R, H) {
  const h = { x0: Math.max(R.x0, H.x0), x1: Math.min(R.x1, H.x1), z0: Math.max(R.z0, H.z0), z1: Math.min(R.z1, H.z1) };
  if (h.x0 >= h.x1 || h.z0 >= h.z1) return [R];
  const out = [
    { x0: R.x0, x1: R.x1, z0: R.z0, z1: h.z0 },
    { x0: R.x0, x1: R.x1, z0: h.z1, z1: R.z1 },
    { x0: R.x0, x1: h.x0, z0: h.z0, z1: h.z1 },
    { x0: h.x1, x1: R.x1, z0: h.z0, z1: h.z1 },
  ];
  return out.filter((r) => r.x1 - r.x0 > 0.05 && r.z1 - r.z0 > 0.05);
}

/**
 * Escalera de caracol cuadrada alrededor de un machón central.
 * o: {cx, cz, core (semilado del machón), width (ancho del tiro), y0, y1, start (esquina inicial 0..3: NO, NE, SE, SO),
 *     style, tint, rail (barandilla exterior con colisión), coreTop}
 * Recorre NO→NE→SE→SO (sentido horario visto desde arriba con el norte = -Z).
 * Devuelve {steps:[{x0,x1,z0,z1,top}], hole} — hole = rectángulo que debe quedar libre en el forjado de llegada.
 */
export function spiralStair(W, o) {
  const { cx, cz, core, width } = o;
  const H = o.y1 - o.y0;
  const N = Math.max(2, Math.ceil(H / MAX_RISE));
  const rise = H / N;
  const r0 = core, r1 = core + width;
  // esquinas (cuadrado de lado width) y tramos rectos entre ellas
  const cornerRect = (k) => {
    const sx = k === 1 || k === 2 ? 1 : -1, sz = k >= 2 ? 1 : -1;
    const ax = cx + sx * r0, bx = cx + sx * r1, az = cz + sz * r0, bz = cz + sz * r1;
    return { x0: Math.min(ax, bx), x1: Math.max(ax, bx), z0: Math.min(az, bz), z1: Math.max(az, bz) };
  };
  const nTread = Math.max(2, Math.round((2 * core) / 0.34));
  const treadRect = (k, i) => {
    const f0 = i / nTread, f1 = (i + 1) / nTread;
    if (k === 0) { const a = cx - r0 + 2 * r0 * f0, b = cx - r0 + 2 * r0 * f1; return { x0: a, x1: b, z0: cz - r1, z1: cz - r0 }; }       // norte, hacia +X
    if (k === 1) { const a = cz - r0 + 2 * r0 * f0, b = cz - r0 + 2 * r0 * f1; return { x0: cx + r0, x1: cx + r1, z0: a, z1: b }; }       // este, hacia +Z
    if (k === 2) { const a = cx + r0 - 2 * r0 * f0, b = cx + r0 - 2 * r0 * f1; return { x0: b, x1: a, z0: cz + r0, z1: cz + r1 }; }       // sur, hacia -X
    const a = cz + r0 - 2 * r0 * f0, b = cz + r0 - 2 * r0 * f1; return { x0: cx - r1, x1: cx - r0, z0: b, z1: a };                         // oeste, hacia -Z
  };
  const seq = [];
  let k = o.start ?? 0;
  while (seq.length < N) {
    seq.push({ ...cornerRect(k), side: -1, k });
    for (let i = 0; i < nTread && seq.length < N; i++) seq.push({ ...treadRect(k, i), side: k, k });
    k = (k + 1) % 4;
  }
  const style = o.style || 'stone';
  const tint = o.tint ?? 0xd8d0c0;
  const mat = style === 'stone' ? 'rock' : undefined;
  const steps = [];
  for (let i = 0; i < N; i++) {
    const s = seq[i];
    const top = o.y0 + rise * (i + 1);
    const th = Math.min(0.34, top - o.y0);
    addBox(W, style, (s.x0 + s.x1) / 2, top - th / 2, (s.z0 + s.z1) / 2, s.x1 - s.x0 + 0.01, th, s.z1 - s.z0 + 0.01, { tint, destructible: false, material: mat });
    steps.push({ ...s, top });
    if (o.rail) {
      // barandilla en el borde exterior (chapa de 1 m sobre la huella)
      const outer = [];
      const kk = s.k;
      if (s.side === -1) {
        const sx = kk === 1 || kk === 2 ? 1 : -1, sz = kk >= 2 ? 1 : -1;
        outer.push(['x', sx], ['z', sz]);
      } else if (s.side === 0) outer.push(['z', -1]);
      else if (s.side === 1) outer.push(['x', 1]);
      else if (s.side === 2) outer.push(['z', 1]);
      else outer.push(['x', -1]);
      for (const [ax, sg] of outer) {
        if (ax === 'x') { const x = sg > 0 ? s.x1 + 0.03 : s.x0 - 0.03; steelBox(W, x, top + 0.5, (s.z0 + s.z1) / 2, 0.05, 1.0, s.z1 - s.z0 + 0.05, 0x5a5650); }
        else { const z = sg > 0 ? s.z1 + 0.03 : s.z0 - 0.03; steelBox(W, (s.x0 + s.x1) / 2, top + 0.5, z, s.x1 - s.x0 + 0.05, 1.0, 0.05, 0x5a5650); }
      }
    }
  }
  // machón central
  const coreTop = o.coreTop ?? o.y1 - 0.3;
  addBox(W, style, cx, (o.y0 - 0.4 + coreTop) / 2, cz, 2 * core, coreTop - o.y0 + 0.4, 2 * core, { tint, destructible: false, material: mat });
  // hueco del forjado: peldaños que no tendrían altura libre bajo él
  let hole = null;
  for (const s of steps) {
    if (s.top <= o.y1 - HEADROOM) continue;
    if (!hole) hole = { x0: s.x0, x1: s.x1, z0: s.z0, z1: s.z1 };
    else { hole.x0 = Math.min(hole.x0, s.x0); hole.x1 = Math.max(hole.x1, s.x1); hole.z0 = Math.min(hole.z0, s.z0); hole.z1 = Math.max(hole.z1, s.z1); }
  }
  return { steps, hole, rise };
}

/** Forjado con hueco de escalera. region/hole: {x0,x1,z0,z1}. */
function slabWithHole(W, region, hole, yTop, th, style, o = {}) {
  const parts = hole ? subtractRect(region, hole) : [region];
  for (const r of parts) addBox(W, style, (r.x0 + r.x1) / 2, yTop - th / 2, (r.z0 + r.z1) / 2, r.x1 - r.x0, th, r.z1 - r.z0, { destructible: false, ...o });
}

// ───────────── Campanario de la catedral ─────────────
/**
 * Escalera dentro de la torre norte hasta el cuerpo de campanas. inner: interior libre de la torre {x0,x1,z0,z1},
 * y0 = suelo, y1 = suelo del campanario. La puerta está en la cara oeste, centrada: el primer tramo arranca en la
 * esquina NO hacia el este y el tramo oeste de la primera vuelta queda ya por encima del dintel.
 */
export function buildBelfry(W, inner, y0, y1) {
  const cx = (inner.x0 + inner.x1) / 2, cz = (inner.z0 + inner.z1) / 2;
  const half = Math.min(inner.x1 - inner.x0, inner.z1 - inner.z0) / 2;
  const width = 1.1, core = half - width;
  const st = spiralStair(W, { cx, cz, core, width, y0, y1, start: 0, style: 'stone', tint: 0xd6cebe });
  slabWithHole(W, inner, st.hole, y1, 0.3, 'stone', { tint: 0xcfc6b4, material: 'rock' });
  // vigas y campana (decorado, sin colisión: no estorba el paso)
  const D = decoBatches(W);
  const yb = y1 + 4.0;
  D.wood.add({ x: cx, y: yb, z: cz, sx: inner.x1 - inner.x0 + 0.6, sy: 0.3, sz: 0.3, color: 0x6e5236 });
  D.wood.add({ x: cx, y: yb, z: cz, sx: 0.3, sy: 0.3, sz: inner.z1 - inner.z0 + 0.6, color: 0x6e5236 });
  const bell = W.batches.get('decoBell', () => {
    const pts = [];
    for (let i = 0; i <= 12; i++) { const t = i / 12; pts.push(new THREE.Vector2(0.18 + 0.52 * Math.pow(t, 2.2) + (t > 0.9 ? (t - 0.9) * 1.2 : 0), -t * 1.15)); }
    const g = new THREE.LatheGeometry(pts, 16);
    return merge([g, xform(new THREE.CylinderGeometry(0.06, 0.06, 0.5, 6), 0, 0.2, 0), xform(new THREE.SphereGeometry(0.12, 8, 6), 0, -1.0, 0)]);
  }, W.mats.iron, { name: 'decoBell' });
  bell.add({ x: cx, y: yb - 0.2, z: cz, color: 0x8a6a3a });
  return st;
}

// ───────────── Torre con escalera de caracol (agua / observación) ─────────────
/**
 * o: {x, z, platH (altura del forjado sobre el suelo), half (semilado de la plataforma), kind: 'water'|'watch'}
 * Patas de acero en las esquinas, escalera de caracol alrededor de un tubo central, plataforma con pretil.
 */
export function buildStairTower(W, o) {
  const { x, z } = o;
  let g = -Infinity, gMin = Infinity;
  for (const dx of [-1, 0, 1]) for (const dz of [-1, 0, 1]) { const h = W.H(x + dx * o.half, z + dz * o.half); g = Math.max(g, h); gMin = Math.min(gMin, h); }
  const y0 = g + 0.05, y1 = y0 + o.platH;
  const water = o.kind === 'water';
  const legCol = water ? 0x8a8478 : 0x8d7a58;
  // zócalo para que el suelo bajo la escalera quede llano
  addBox(W, 'concrete', x, (gMin - 0.6 + y0) / 2, z, 2 * o.half - 0.6, y0 - gMin + 0.6, 2 * o.half - 0.6, { tint: 0xb4b0a4, destructible: false });
  const core = water ? 0.7 : 0.55, width = 1.0;
  const st = spiralStair(W, { cx: x, cz: z, core, width, y0, y1, start: o.start ?? 3, style: water ? 'concrete' : 'wood', tint: water ? 0xb8b4aa : 0x9c8462, rail: true, coreTop: water ? y1 + 2.2 : y1 - 0.25 });
  const region = { x0: x - o.half, x1: x + o.half, z0: z - o.half, z1: z + o.half };
  slabWithHole(W, region, st.hole, y1, 0.25, water ? 'concrete' : 'wood', { tint: water ? 0xa8a49a : 0x8d7a58 });
  // patas (esquinas, fuera del tiro de la escalera)
  const lp = o.half - 0.25, legTop = water ? y1 + 6.4 : y1 + 2.6;
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) steelBox(W, x + sx * lp, (gMin - 0.3 + legTop) / 2, z + sz * lp, 0.3, legTop - gMin + 0.3, 0.3, legCol);
  // arriostramiento en aspa (sin colisión)
  const D = decoBatches(W);
  const braceN = Math.floor(o.platH / 3.2);
  for (let i = 0; i < braceN; i++) {
    const ya = y0 + i * (o.platH / braceN), yb = ya + o.platH / braceN, ym = (ya + yb) / 2;
    const len = Math.hypot(2 * lp, yb - ya), ang = Math.atan2(yb - ya, 2 * lp);
    for (const s of [-1, 1]) {
      for (const d of [-1, 1]) {
        steelBatch(W).add({ x, y: ym, z: z + s * lp, sx: len, sy: 0.08, sz: 0.08, roll: d * ang, color: legCol });
        steelBatch(W).add({ x: x + s * lp, y: ym, z, sx: 0.08, sy: 0.08, sz: len, pitch: d * ang, color: legCol });
      }
    }
  }
  // pretil de la plataforma (alto en la observación: cubre agachado; barandilla en la de agua)
  const ph = water ? 1.05 : 1.15;
  const edges = [['z', z - o.half + 0.04], ['z', z + o.half - 0.04], ['x', x - o.half + 0.04], ['x', x + o.half - 0.04]];
  for (const [ax, p] of edges) {
    const len = 2 * o.half;
    if (water) {
      if (ax === 'z') steelBox(W, x, y1 + ph / 2, p, len, ph, 0.06, 0x6a665e); else steelBox(W, p, y1 + ph / 2, z, 0.06, ph, len, 0x6a665e);
    } else if (ax === 'z') addBox(W, 'wood', x, y1 + ph / 2, p, len, ph, 0.12, { tint: 0xa88f6c, health: 60 });
    else addBox(W, 'wood', p, y1 + ph / 2, z, 0.12, ph, len, { tint: 0xa88f6c, health: 60 });
  }
  if (water) {
    // depósito sobre las patas (altura libre de 2,6 m sobre la plataforma)
    const yt = y1 + 2.6, r = o.half - 0.55, h = 3.8;
    const geo = new THREE.CylinderGeometry(r, r, h, 18, 1);
    scaleUV(geo, 6, 1.5);
    const tank = new THREE.Mesh(geo, W.mats.metalGrey);
    tank.position.set(x, yt + h / 2, z);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(r + 0.15, 1.3, 18), W.mats.metalGrey);
    roof.position.set(x, yt + h + 0.65, z);
    for (const m of [tank, roof]) { m.castShadow = m.receiveShadow = true; m.name = 'waterTank'; W.scene.add(m); W.meshes.push(m); }
    const id = W.physics.addStatic({ box: new THREE.Box3(new THREE.Vector3(x - r * 0.85, yt, z - r * 0.85), new THREE.Vector3(x + r * 0.85, yt + h + 1, z + r * 0.85)), material: 'metal', object: tank, userData: { waterTank: true } });
    W.colliders.push(id);
  } else {
    // tejadillo a dos aguas sobre cuatro postes
    const yr = y1 + 2.5;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) addBox(W, 'wood', x + sx * (o.half - 0.1), (y1 + yr) / 2, z + sz * (o.half - 0.1), 0.14, yr - y1, 0.14, { noCollider: true, tint: 0x8d7a58 });
    for (const s of [-1, 1]) {
      W.styleBatch('wood').add({ x: x + s * o.half * 0.5, y: yr + 0.35, z, sx: o.half * 1.15, sy: 0.08, sz: 2 * o.half + 0.6, roll: s * 0.45, color: 0x6e5a40 });
    }
    addBox(W, 'wood', x, yr + 0.05, z, 2 * o.half, 0.1, 2 * o.half, { tint: 0x6e5a40, health: 40, destructible: false });
  }
  W.reserve(x, z, o.half + 0.6, o.half + 0.6);
  W.hf.markFootprint(x - o.half - 1, z - o.half - 1, x + o.half + 1, z + o.half + 1, 255, 0.6);
  return { y0, y1 };
}

// ───────────── Búnker de hormigón ─────────────
/** Búnker de 6 × 4,4 m con tronera hacia `facing` ('n' = -Z, 's' = +Z) y puerta atrás. */
export function buildBunker(W, x, z, facing = 'n') {
  const w = 6, d = 4.4, t = 0.55, ih = 2.1, rt = 0.45;
  let g = -Infinity, gMin = Infinity;
  for (const dx of [-1, 0, 1]) for (const dz of [-1, 0, 1]) { const h = W.H(x + dx * w / 2, z + dz * d / 2); g = Math.max(g, h); gMin = Math.min(gMin, h); }
  const yF = g + 0.08, yB = gMin - 0.9, yT = yF + ih;
  const fz = facing === 'n' ? -1 : 1;                  // signo de la cara de la tronera
  const tint = 0xaaa69c;
  const C = (cx, cy, cz, sx, sy, sz, o = {}) => addBox(W, 'concrete', cx, cy, cz, sx, sy, sz, { tint, destructible: false, ...o });
  C(x, (yB + yF) / 2, z, w - 2 * t, yF - yB, d - 2 * t);                                        // suelo
  for (const s of [-1, 1]) C(x + s * (w / 2 - t / 2), (yB + yT) / 2, z, t, yT - yB, d, { cover: 'high' }); // laterales
  // frente con tronera (0,95–1,45 m sobre el suelo) y montante central
  const zf = z + fz * (d / 2 - t / 2), iw = w - 2 * t;
  C(x, (yB + yF + 0.95) / 2, zf, iw, yF + 0.95 - yB, t, { cover: 'low' });
  C(x, (yF + 1.45 + yT) / 2, zf, iw, yT - yF - 1.45, t);
  for (const ox of [-iw / 2 + 0.25, 0, iw / 2 - 0.25]) C(x + ox, yF + 1.2, zf, ox === 0 ? 0.3 : 0.5, 0.5, t);
  // fondo con puerta (1,2 m) a un lado
  const zb = z - fz * (d / 2 - t / 2), dx0 = 0.9, dx1 = 2.1 - 0.05;
  C(x + (-iw / 2 + dx0) / 2, (yB + yT) / 2, zb, iw / 2 + dx0, yT - yB, t, { cover: 'high' });
  if (iw / 2 - dx1 > 0.05) C(x + (dx1 + iw / 2) / 2, (yB + yT) / 2, zb, iw / 2 - dx1, yT - yB, t);
  C(x + (dx0 + dx1) / 2, yF + 1.98 + (yT - yF - 1.98) / 2, zb, dx1 - dx0, yT - yF - 1.98, t);
  // losa de cubierta y capa de sacos/tierra encima (decorado)
  C(x, yT + rt / 2, z, w + 0.3, rt, d + 0.3);
  const D = decoBatches(W);
  W.batches.get('decoBunkerTop', W.boxGeo, W.mats.burlap, { name: 'decoBunkerTop' }).add({ x, y: yT + rt + 0.12, z, sx: w - 0.2, sy: 0.24, sz: d - 0.4, color: 0xb8ab84 });
  D.iron.add({ x, y: yF + 1.45, z: zf + fz * (t / 2 + 0.05), sx: iw, sy: 0.05, sz: 0.1, color: 0x30302c });
  W.reserve(x, z, w / 2 + 0.6, d / 2 + 0.6);
  W.hf.markFootprint(x - w / 2 - 1.5, z - d / 2 - 1.5, x + w / 2 + 1.5, z + d / 2 + 1.5, 200, 0.7);
  return { yF, zf, zb };
}

// ───────────── Silo ─────────────
export function buildSilo(W, x, z, r = 2.6, h = 12) {
  const y0 = W.H(x, z) - 0.4;
  const geo = new THREE.CylinderGeometry(r, r, h, 16, 1, true);
  scaleUV(geo, r * 2.4, h * 0.35);
  const body = new THREE.Mesh(geo, W.mats.concrete);
  body.position.set(x, y0 + h / 2, z);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(r * 1.02, 16, 6, 0, Math.PI * 2, 0, Math.PI / 2), W.mats.metalGrey);
  dome.position.set(x, y0 + h, z);
  const g = new THREE.Group();
  for (const m of [body, dome]) { m.castShadow = m.receiveShadow = true; g.add(m); }
  // escalerilla de gato y aros (decorado)
  const D = decoBatches(W);
  for (const s of [-0.25, 0.25]) D.iron.add({ x: x + s, y: y0 + h / 2 + 0.5, z: z + r + 0.18, sx: 0.05, sy: h - 1, sz: 0.05, color: 0x404040 });
  for (let yy = 1.2; yy < h; yy += 0.4) D.iron.add({ x, y: y0 + yy, z: z + r + 0.18, sx: 0.5, sy: 0.04, sz: 0.04, color: 0x404040 });
  g.name = 'silo';
  W.scene.add(g); W.meshes.push(g);
  const a = r, c = r * 0.72;
  for (const [sx, sz] of [[a, c], [c, a]]) {
    const id = W.physics.addStatic({ box: new THREE.Box3(new THREE.Vector3(x - sx, y0, z - sz), new THREE.Vector3(x + sx, y0 + h + r * 0.6, z + sz)), material: 'concrete', object: null, userData: { silo: true } });
    W.colliders.push(id);
  }
  W.cover.push({ box: new THREE.Box3(new THREE.Vector3(x - c, y0, z - c), new THREE.Vector3(x + c, y0 + h, z + c)), id: W.colliders[W.colliders.length - 1], kind: 'high' });
  W.reserve(x, z, r + 0.8, r + 0.8);
  W.hf.markFootprint(x - r - 1, z - r - 1, x + r + 1, z + r + 1, 255, 0.5);
}

// ───────────── Pórtico grúa ─────────────
/** Pórtico de contenedores: patas en (x0|x1, z0|z1), viga a `h` m. Las patas tienen colisión; las vigas no estorban. */
export function buildGantry(W, x0, x1, z0, z1, h = 11) {
  const col = 0xc9a227;
  let g = Infinity;
  for (const x of [x0, x1]) for (const z of [z0, z1]) g = Math.min(g, W.H(x, z));
  const yt = g + h;
  for (const x of [x0, x1]) for (const z of [z0, z1]) {
    const yb = W.H(x, z) - 0.3;
    steelBox(W, x, (yb + yt) / 2, z, 0.7, yt - yb, 0.7, col);
    addBox(W, 'concrete', x, yb + 0.35, z, 1.4, 0.8, 1.4, { tint: 0xb0aca2, destructible: false }); // zapata
  }
  // vigas principales (corren en X sobre cada línea de patas) y testeros
  for (const z of [z0, z1]) steelBox(W, (x0 + x1) / 2, yt + 0.6, z, x1 - x0 + 1.4, 1.2, 0.8, col, false);
  for (const x of [x0, x1]) steelBox(W, x, yt - 0.4, (z0 + z1) / 2, 0.6, 0.8, z1 - z0, col, false);
  // carro con cabina y cables
  const cx = x0 + (x1 - x0) * 0.62, cz = (z0 + z1) / 2;
  steelBox(W, cx, yt + 1.5, cz, 2.6, 0.9, z1 - z0 + 0.4, 0x8a7a3a, false);
  steelBox(W, cx + 0.9, yt + 0.2, z0 + 1.0, 1.4, 1.6, 1.6, 0x6a6a62, false);
  for (const dz of [-0.6, 0.6]) steelBatch(W).add({ x: cx, y: yt - 2.5, z: cz + dz, sx: 0.04, sy: 6, sz: 0.04, color: 0x202020 });
  steelBox(W, cx, yt - 5.6, cz, 2.4, 0.3, 0.6, 0x8a7a3a, false); // spreader
  W.hf.markFootprint(x0 - 1, z0 - 1, x1 + 1, z1 + 1, 140, 0.4);
}
