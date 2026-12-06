// Bosque: árboles cercanos en 3D (tronco + tarjetas de follaje con alpha test, instanciados, con colisión en el tronco)
// y masa forestal lejana con tarjetas cruzadas (impostores). Recreable en caliente (cambio de calidad).
import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';
import { Batch, scaleUV } from './instancing.js';
import { merge } from './props.js';
import { BASES, FLAGS, EXT_FLAGS, EXT_X0, PLAY_X, PLAY_Z, smoothstep } from './layout.js';
import { trailMask, trailDist, clearingMask } from './forest.js';

const _n = new THREE.Vector3();

function foliageGeometry(cards) {
  // cards: [{pos:[x,y,z], quat:Quaternion, w, h, shade, center:[x,y,z], originEdge:boolean}]
  const P = [], N = [], U = [], C = [], I = [];
  let base = 0;
  const v = new THREE.Vector3();
  for (const c of cards) {
    const x0 = c.originEdge ? 0 : -c.w / 2, x1 = c.originEdge ? c.w : c.w / 2, z0 = -c.h / 2, z1 = c.h / 2;
    const corners = [[x0, 0, z0, 0, 0], [x1, 0, z0, 1, 0], [x1, 0, z1, 1, 1], [x0, 0, z1, 0, 1]];
    for (const [cx, , cz, u, vv] of corners) {
      v.set(cx, 0, cz).applyQuaternion(c.quat).add(_n.set(...c.pos));
      P.push(v.x, v.y, v.z);
      // normal: hacia fuera de la copa + un poco hacia arriba (iluminación volumétrica suave)
      const nx = v.x - c.center[0], ny = v.y - c.center[1], nz = v.z - c.center[2];
      const l = Math.hypot(nx, ny, nz) || 1;
      let ox = nx / l, oy = nx * 0 + ny / l * 0.6 + 0.55, oz = nz / l;
      const ll = Math.hypot(ox, oy, oz);
      N.push(ox / ll, oy / ll, oz / ll);
      U.push(u, 1 - vv);
      const s = c.shade * (0.62 + 0.38 * Math.min(1, Math.max(0, (v.y - c.center[1]) / (c.rad || 2) * 0.5 + 0.5)));
      C.push(s, s, s);
    }
    I.push(base, base + 1, base + 2, base, base + 2, base + 3);
    base += 4;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.setIndex(I);
  return g;
}

/**
 * Árbol de hoja ancha genérico (caducifolio, roble, abedul): tronco + ramas + copa de tarjetas.
 * o: {trunkH:[a,b], rTop, rBase, crown:[rx,ry,rz], crownJit, cards, card:[a,b], branches, brLen:[a,b], brTilt:[a,b], crownUp}
 */
function broadleafTemplate(seed, o) {
  const rand = mulberry32(seed);
  const trunkH = o.trunkH[0] + rand() * (o.trunkH[1] - o.trunkH[0]);
  const parts = [];
  const trunk = new THREE.CylinderGeometry(o.rTop, o.rBase, trunkH + 1.6, 7); trunk.translate(0, (trunkH + 1.6) / 2, 0);
  parts.push(trunk);
  for (let i = 0; i < o.branches; i++) {
    const a = rand() * 6.28, len = o.brLen[0] + rand() * (o.brLen[1] - o.brLen[0]);
    const br = new THREE.CylinderGeometry(o.rTop * 0.3, o.rTop * 0.85, len, 5); br.translate(0, len / 2, 0);
    br.rotateZ(-(o.brTilt[0] + rand() * (o.brTilt[1] - o.brTilt[0]))); br.rotateY(a); br.translate(0, trunkH - 0.2 + rand() * 1.4, 0);
    parts.push(br);
  }
  const tg = merge(parts); scaleUV(tg, o.uvU ?? 2, o.uvV ?? 4);
  const j = o.crownJit ?? 0.5;
  const cards = [], center = [0, trunkH + (o.crownUp ?? 1.7), 0];
  const R = [o.crown[0] + rand() * j, o.crown[1] + rand() * j * 0.7, o.crown[2] + rand() * j];
  const q = new THREE.Quaternion(), e = new THREE.Euler();
  for (let i = 0; i < o.cards; i++) {
    let x, y, z;
    do { x = rand() * 2 - 1; y = rand() * 2 - 1; z = rand() * 2 - 1; } while (x * x + y * y + z * z > 1);
    e.set((rand() - 0.5) * 2.2, rand() * 6.28, (rand() - 0.5) * 2.2);
    q.setFromEuler(e);
    const s = o.card[0] + rand() * (o.card[1] - o.card[0]);
    cards.push({ pos: [x * R[0], center[1] + y * R[1], z * R[2]], quat: q.clone(), w: s, h: s * (0.85 + rand() * 0.3), shade: 0.8 + rand() * 0.35, center, rad: R[1] });
  }
  return { trunk: tg, foliage: foliageGeometry(cards), height: center[1] + R[1], trunkH, trunkR: o.rBase };
}

const deciduousTemplate = (seed) => broadleafTemplate(seed, {
  trunkH: [3.6, 4.8], rTop: 0.13, rBase: 0.3, crown: [2.5, 2.0, 2.5], crownJit: 0.6, cards: 40, card: [2.3, 3.9],
  branches: 4, brLen: [1.8, 3.0], brTilt: [0.7, 1.1],
});
const oakTemplate = (seed) => broadleafTemplate(seed, {
  trunkH: [2.4, 3.0], rTop: 0.22, rBase: 0.5, crown: [3.6, 2.5, 3.6], crownJit: 0.7, cards: 48, card: [2.6, 4.2],
  branches: 6, brLen: [2.4, 3.6], brTilt: [0.95, 1.3], crownUp: 1.9,
});
const birchTemplate = (seed) => broadleafTemplate(seed, {
  trunkH: [5.6, 7.0], rTop: 0.07, rBase: 0.17, crown: [1.5, 2.7, 1.5], crownJit: 0.4, cards: 30, card: [1.4, 2.4],
  branches: 5, brLen: [1.0, 1.9], brTilt: [0.35, 0.65], crownUp: 0.9, uvU: 1, uvV: 3,
});

/** Pino: o = {H:[a,b], bare (fracción de tronco sin ramas), L (largo de rama base), whorls}. */
function pineTemplate(seed, o = {}) {
  const rand = mulberry32(seed);
  const Hr = o.H || [8, 10];
  const H = Hr[0] + rand() * (Hr[1] - Hr[0]);
  const rBase = o.rBase ?? 0.26;
  const trunk = new THREE.CylinderGeometry(0.06, rBase, H, 6); trunk.translate(0, H / 2, 0);
  scaleUV(trunk, 2, 4);
  const cards = [], center = [0, H * 0.55, 0];
  const q = new THREE.Quaternion(), e = new THREE.Euler();
  const whorls = o.whorls ?? 11, y0 = o.y0 ?? 1.6, L0 = o.L ?? 2.9;
  const roll = new THREE.Quaternion();
  for (let i = 0; i < whorls; i++) {
    const t = i / (whorls - 1), y = y0 + t * (H - y0 - 0.6), L = L0 * (1 - t * 0.8) + 0.35, n = Math.max(4, Math.round(8 - t * 4));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * 6.28 + i * 0.7 + rand() * 0.3;
      e.set(0, a, -(0.2 + rand() * 0.35), 'YXZ'); // inclinación hacia abajo
      q.setFromEuler(e);
      const py = y + (rand() - 0.5) * 0.3, shade = 0.8 + rand() * 0.3, Lk = L * (0.85 + rand() * 0.3);
      cards.push({ pos: [0, py, 0], quat: q.clone(), w: Lk, h: Lk * 0.9, shade, center, rad: H * 0.5, originEdge: true });
      // segunda tarjeta girada sobre el eje de la rama: da volumen visto de lado (si no, las ramas son líneas finas)
      roll.setFromAxisAngle(_n.set(1, 0, 0), 1.25 + rand() * 0.3);
      cards.push({ pos: [0, py - 0.05, 0], quat: q.clone().multiply(roll), w: Lk * 0.95, h: Lk * 0.6, shade: shade * 0.9, center, rad: H * 0.5, originEdge: true });
    }
  }
  for (let k = 0; k < 3; k++) { e.set(-1.2, k * 2.1, 0, 'YXZ'); q.setFromEuler(e); cards.push({ pos: [0, H - 0.5, 0], quat: q.clone(), w: 1.2, h: 1.0, shade: 1, center, rad: H * 0.5, originEdge: true }); }
  return { trunk, foliage: foliageGeometry(cards), height: H, trunkH: H, trunkR: rBase };
}

/** Arbusto bajo: solo tarjetas de follaje en media esfera aplastada. */
function bushTemplate(seed) {
  const rand = mulberry32(seed);
  const cards = [], center = [0, -0.25, 0], R = [1.0, 0.62, 1.0];
  const q = new THREE.Quaternion(), e = new THREE.Euler();
  for (let i = 0; i < 16; i++) {
    let x, y, z;
    do { x = rand() * 2 - 1; y = rand(); z = rand() * 2 - 1; } while (x * x + y * y + z * z > 1);
    e.set((rand() - 0.5) * 2.0, rand() * 6.28, (rand() - 0.5) * 2.0);
    q.setFromEuler(e);
    const s = 0.9 + rand() * 0.7;
    cards.push({ pos: [x * R[0], 0.15 + y * R[1], z * R[2]], quat: q.clone(), w: s, h: s, shade: 0.85 + rand() * 0.3, center, rad: 1.2 });
  }
  return foliageGeometry(cards);
}

/** Tronco caído: cilindro a lo largo de X (largo 1, diámetro 1) con los extremos algo irregulares. */
function logGeometry() {
  const g = new THREE.CylinderGeometry(0.5, 0.44, 1, 8, 1, false);
  g.rotateZ(Math.PI / 2);
  scaleUV(g, 1.5, 3);
  return g;
}

function impostorGeometry(u0, u1, w, h) {
  const P = [], U = [], I = [], C = [], N = [];
  for (let k = 0; k < 2; k++) {
    const a = k * Math.PI / 2, c = Math.cos(a), s = Math.sin(a), b = P.length / 3;
    for (const [x, y, u, v] of [[-w / 2, 0, u0, 0], [w / 2, 0, u1, 0], [w / 2, h, u1, 1], [-w / 2, h, u0, 1]]) {
      P.push(x * c, y, -x * s); U.push(u, 1 - v); C.push(0.85, 0.85, 0.85); N.push(0, 1, 0); // v invertida: la fila 0 de la textura es la copa
    }
    I.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.setIndex(I);
  return g;
}

const swayUniforms = { uTime: { value: 0 }, uWindStr: { value: 0.7 } };
let swayPatched = false;
function patchSway(mats, impostorMat) {
  if (swayPatched) return;
  swayPatched = true;
  for (const m of mats) {
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = swayUniforms.uTime; sh.uniforms.uWindStr = swayUniforms.uWindStr;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime; uniform float uWindStr;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          float sw = max(position.y - 2.2, 0.0) * 0.013;
          vec3 ip = vec3(0.0);
          #ifdef USE_INSTANCING
            ip = instanceMatrix[3].xyz;
          #endif
          transformed.x += sin(uTime * 1.25 + ip.x * 0.31 + ip.z * 0.17 + position.y * 0.45) * sw * uWindStr;
          transformed.z += cos(uTime * 1.05 + ip.z * 0.27 + position.x * 0.4) * sw * uWindStr * 0.8;
        }`);
    };
    const prevFrag = m.onBeforeCompile;
    m.onBeforeCompile = (sh) => {
      prevFrag(sh);
      sh.fragmentShader = sh.fragmentShader.replace('#include <alphatest_fragment>', `
        #ifdef USE_MAP
        {
          vec2 ts = vec2(textureSize(map, 0));
          vec2 ddx = dFdx(vMapUv * ts), ddy = dFdy(vMapUv * ts);
          float mipL = max(0.0, 0.5 * log2(max(dot(ddx, ddx), dot(ddy, ddy))));
          diffuseColor.a *= 1.0 + mipL * 0.3;
        }
        #endif
        #include <alphatest_fragment>`);
      if (m === impostorMat) {
        // Los impostores son tarjetas planas: de cerca se ven como siluetas. Se ocultan a menos de 48 m.
        sh.fragmentShader = sh.fragmentShader.replace('#include <alphatest_fragment>', `#include <alphatest_fragment>
        if (length(vViewPosition) < 48.0) discard; // corte limpio: de cerca ya hay árboles 3D`);
      }
    };
    m.customProgramCacheKey = () => (m === impostorMat ? 'sway-imp' : 'sway');
    m.needsUpdate = true;
  }
}
export function updateVegetation(elapsed, windStrength) { swayUniforms.uTime.value = elapsed; swayUniforms.uWindStr.value = 0.45 + windStrength * 0.9; }

export function createVegetation(W, preset) {
  const { hf, mats: M, physics } = W;
  patchSway([M.leafA, M.leafB, M.leafBirch, M.pine, M.impostor], M.impostor);
  const rand = mulberry32(4242);
  const treeCount = preset.treeCount || 220;
  const created = { meshes: [], ids: [] };

  // Especies (plantillas). kind: pine | dec | oak | birch. space: separación mínima con otros árboles.
  const templates = [
    { t: deciduousTemplate(11), leaf: M.leafA, bark: M.bark, kind: 'dec', space: 3.6 },
    { t: deciduousTemplate(12), leaf: M.leafB, bark: M.bark, kind: 'dec', space: 3.6 },
    { t: pineTemplate(13), leaf: M.pine, bark: M.bark, kind: 'pine', space: 3.2 },
    { t: pineTemplate(14), leaf: M.pine, bark: M.bark, kind: 'pine', space: 3.2 },
    { t: pineTemplate(15, { H: [12, 14.5], y0: 4.6, L: 2.6, whorls: 12, rBase: 0.34 }), leaf: M.pine, bark: M.bark, kind: 'pineTall', space: 3.6 },
    { t: pineTemplate(16, { H: [4.2, 5.6], y0: 0.45, L: 1.9, whorls: 8, rBase: 0.14 }), leaf: M.pine, bark: M.bark, kind: 'pineYoung', space: 2.4 },
    { t: oakTemplate(17), leaf: M.leafA, bark: M.bark, kind: 'oak', space: 5.2 },
    { t: birchTemplate(18), leaf: M.leafBirch, bark: M.birchBark, kind: 'birch', space: 2.6 },
  ];
  const T = Object.fromEntries(templates.map((tp, i) => [tp.kind + (tp.kind === 'dec' || tp.kind === 'pine' ? i % 2 : ''), i]));
  const trunkBatches = templates.map((tp, i) => new Batch(tp.t.trunk, tp.bark, { name: 'treeTrunks' + i }));
  const leafBatches = templates.map((tp, i) => new Batch(tp.t.foliage, tp.leaf, { name: 'treeLeaves' + i }));

  // ── reglas de colocación ──
  const hash = new Map();
  const near = (x, z, r) => {
    const cx = Math.floor(x / 4), cz = Math.floor(z / 4), k = Math.ceil(r / 4);
    for (let i = -k; i <= k; i++) for (let j = -k; j <= k; j++) {
      const l = hash.get((cx + i) * 4096 + (cz + j));
      if (l) for (const p of l) if ((p[0] - x) ** 2 + (p[1] - z) ** 2 < r * r) return true;
    }
    return false;
  };
  const mark = (x, z) => { const k = Math.floor(x / 4) * 4096 + Math.floor(z / 4); (hash.get(k) ?? hash.set(k, []).get(k)).push([x, z]); };
  const box = new THREE.Box3();
  const blocked = (x, z, r) => {
    for (const f of FLAGS) if (Math.hypot(x - f.x, z - f.z) < 14) return true;
    for (const k of ['blue', 'red']) if (Math.hypot(x - BASES[k].x, z - BASES[k].z) < BASES[k].r + 4) return true;
    box.min.set(x - r, -1e3, z - r); box.max.set(x + r, 1e3, z + r);
    if (physics.queryBox(box, []).length) return true;
    const sp = hf.splatAt(x, z);
    if (sp && (sp.asphalt > 0.04 || sp.dirt > 0.08 || sp.mud > 0.3 || sp.plowed > 0.25 || sp.wheat > 0.35 || sp.trodden > 0.3)) return true;
    if (hf.waterDepthAt(x, z) > 0) return true;
    return false;
  };

  // ── Troncos caídos (antes que los árboles y con su propia semilla: igual en todas las calidades,
  //    porque tienen colisión y en multijugador todos deben ver lo mismo) ──
  const lrand = mulberry32(5151);
  const logBatch = new Batch(logGeometry(), M.bark, { name: 'decoLogs' });
  let nLogs = 0, lt = 0;
  while (nLogs < 26 && lt++ < 4000) {
    const x = (lrand() * 2 - 1) * 196, z = (lrand() * 2 - 1) * 196;
    const len = 3 + lrand() * 4, diam = 0.32 + lrand() * 0.26;
    const axisX = lrand() < 0.5, yaw = (axisX ? 0 : Math.PI / 2) + (lrand() - 0.5) * 0.24;
    const tint = new THREE.Color().setHSL(0.08 + lrand() * 0.05, 0.12 + lrand() * 0.1, 0.32 + lrand() * 0.12).getHex();
    if (hf.forestMask(x, z) < 0.45 || trailMask(x, z) > 0.05) continue;
    const dx = Math.cos(yaw) * len / 2, dz = -Math.sin(yaw) * len / 2;
    const h1 = hf.getHeight(x - dx, z - dz), h2 = hf.getHeight(x + dx, z + dz), h0 = hf.getHeight(x, z);
    if (Math.abs(h2 - h1) > 0.6 || hf.slopeAt(x, z) > 0.2) continue;
    const hw = axisX ? len / 2 + 0.4 : 0.6, hd = axisX ? 0.6 : len / 2 + 0.4;
    if (blocked(x, z, 0.8) || blocked(x - dx, z - dz, 0.6) || blocked(x + dx, z + dz, 0.6)) continue;
    if (!W.free(x, z, Math.max(hw, hd))) continue;
    const y = Math.min(h0, (h1 + h2) / 2) - diam * 0.22;
    const roll = Math.atan2(h2 - h1, len);
    logBatch.add({
      x, y: y + diam / 2, z, sx: len, sy: diam, sz: diam, yaw, roll, color: tint,
      collider: { size: [len, diam + Math.abs(h2 - h1), diam], cy: 0, material: 'wood', destructible: false, cover: diam > 0.5 ? 'low' : undefined },
    });
    mark(x - dx * 0.5, z - dz * 0.5); mark(x + dx * 0.5, z + dz * 0.5); mark(x, z);
    nLogs++;
  }

  // ── Árboles: bosque mixto ──
  let placed = 0, tries = 0;
  const target = treeCount;
  while (placed < target && tries++ < target * 80) {
    const x = (rand() * 2 - 1) * 218, z = (rand() * 2 - 1) * 218;
    const f = hf.forestMask(x, z);
    const r0 = rand(), r1 = rand(), r2 = rand(), r3 = rand();
    if (r0 > f * 0.95 + 0.012) continue;
    if (hf.slopeAt(x, z) > 0.28) continue;
    // especie: pinos en las zonas altas y el anillo exterior; abedules en los bordes de claros y senderos;
    // robles y caducifolios en el resto
    const zone = hf.n7(x / 150 + 3, z / 150);
    const ring = Math.abs(x) > 150 || Math.abs(z) > 185;
    const open = trailDist(x, z) < 11 || clearingMask(x, z, 10) > 0.2 || f < 0.35;
    const pPine = Math.min(0.85, Math.max(0.12, 0.34 + zone * 0.55 + (ring ? 0.16 : 0) - (open ? 0.18 : 0)));
    let vi;
    if (r1 < pPine) vi = r2 < 0.3 ? T.pineTall : r2 < 0.78 ? (r3 < 0.5 ? T.pine0 : T.pine1) : T.pineYoung;
    else {
      const pb = 0.26 + (open ? 0.34 : 0);
      vi = r2 < pb ? T.birch : r2 < pb + 0.24 ? T.oak : (r3 < 0.5 ? T.dec0 : T.dec1);
    }
    const tp = templates[vi];
    if (near(x, z, tp.space)) continue;
    if (blocked(x, z, 1.6)) continue;
    const young = tp.kind === 'pineYoung';
    const sc = young ? 0.7 + rand() * 0.55 : tp.kind === 'oak' ? 0.85 + rand() * 0.4 : 0.78 + rand() * 0.52;
    const y = hf.getHeight(x, z) - 0.15;
    const tint = tp.kind === 'birch'
      ? new THREE.Color().setHSL(0.2 + rand() * 0.06, 0.25 + rand() * 0.2, 0.7 + rand() * 0.25).getHex()
      : new THREE.Color().setHSL(0.24 + rand() * 0.06, 0.2 + rand() * 0.2, 0.62 + rand() * 0.3).getHex();
    const yaw = rand() * 6.28;
    const tw = Math.max(0.3, tp.t.trunkR * 1.7 * sc);
    const th = tp.t.trunkH * sc;
    trunkBatches[vi].add({ x, y, z, sx: sc, sy: sc, sz: sc, yaw, collider: { size: [tw, th, tw], cy: th / 2, material: 'wood', destructible: false, cover: tw > 0.35 ? 'high' : undefined } });
    leafBatches[vi].add({ x, y, z, sx: sc, sy: sc, sz: sc, yaw, color: tint });
    mark(x, z); placed++;
  }

  // ── Árboles de la ampliación M4 (franjas |x| > EXT_X0): semilla propia, mismos lotes (sin llamadas nuevas) ──
  {
    const srand = mulberry32(7373);
    const want = Math.round(treeCount * 0.45);
    let n = 0, t = 0;
    while (n < want && t++ < want * 90) {
      const side = srand() < 0.5 ? -1 : 1;
      const x = side * (EXT_X0 + srand() * (PLAY_X + 30 - EXT_X0)), z = (srand() * 2 - 1) * (PLAY_Z + 30);
      const f = hf.forestMask(x, z);
      const r0 = srand(), r1 = srand(), r2 = srand(), r3 = srand();
      if (r0 > f * 0.95 + 0.01) continue;
      if (hf.slopeAt(x, z) > 0.3) continue;
      const pPine = Math.min(0.85, Math.max(0.15, 0.4 + hf.n7(x / 150 + 3, z / 150) * 0.55));
      let vi;
      if (r1 < pPine) vi = r2 < 0.3 ? T.pineTall : r2 < 0.78 ? (r3 < 0.5 ? T.pine0 : T.pine1) : T.pineYoung;
      else vi = r2 < 0.26 ? T.birch : r2 < 0.5 ? T.oak : (r3 < 0.5 ? T.dec0 : T.dec1);
      const tp = templates[vi];
      if (near(x, z, tp.space)) continue;
      if (EXT_FLAGS.some((g) => Math.hypot(x - g.x, z - g.z) < 16)) continue;
      if (blocked(x, z, 1.6)) continue;
      const sc = tp.kind === 'pineYoung' ? 0.7 + srand() * 0.55 : 0.8 + srand() * 0.5;
      const y = hf.getHeight(x, z) - 0.15;
      const tint = new THREE.Color().setHSL(0.24 + srand() * 0.06, 0.2 + srand() * 0.2, 0.62 + srand() * 0.3).getHex();
      const yaw = srand() * 6.28;
      const tw = Math.max(0.3, tp.t.trunkR * 1.7 * sc), th = tp.t.trunkH * sc;
      trunkBatches[vi].add({ x, y, z, sx: sc, sy: sc, sz: sc, yaw, collider: { size: [tw, th, tw], cy: th / 2, material: 'wood', destructible: false, cover: tw > 0.35 ? 'high' : undefined } });
      leafBatches[vi].add({ x, y, z, sx: sc, sy: sc, sz: sc, yaw, color: tint });
      mark(x, z); n++;
    }
    placed += n;
  }

  // ── Arbustos bajos (sin colisión; más en los bordes del bosque) ──
  const brand = mulberry32(6262);
  const bushTpl = [bushTemplate(21), bushTemplate(22)];
  // sin sombra propia: son bajos y muchos (la sombra de los árboles ya oscurece el sotobosque)
  const bushBatches = [new Batch(bushTpl[0], M.leafA, { name: 'decoBushes0', castShadow: false }), new Batch(bushTpl[1], M.leafB, { name: 'decoBushes1', castShadow: false })];
  const wantBush = Math.round(treeCount * 1.1);
  let nb = 0, bt = 0;
  while (nb < wantBush && bt++ < wantBush * 60) {
    const x = (brand() * 2 - 1) * 214, z = (brand() * 2 - 1) * 214;
    const f = hf.forestMask(x, z);
    const w = f * (1 - f) * 2.8 + f * 0.25 + clearingMask(x, z, 6) * (1 - clearingMask(x, z, -3)) * 0.8;
    if (brand() > w) continue;
    if (trailMask(x, z) > 0.2 || hf.slopeAt(x, z) > 0.3) continue;
    if (near(x, z, 1.4) || blocked(x, z, 0.9)) continue;
    const s = 0.55 + brand() * 0.75;
    const tint = new THREE.Color().setHSL(0.22 + brand() * 0.07, 0.25 + brand() * 0.2, 0.68 + brand() * 0.25).getHex();
    bushBatches[nb % 2].add({ x, y: hf.getHeight(x, z) - 0.1, z, sx: s * (0.9 + brand() * 0.4), sy: s, sz: s * (0.9 + brand() * 0.4), yaw: brand() * 6.28, color: tint });
    nb++;
  }

  for (const b of [logBatch, ...trunkBatches, ...leafBatches, ...bushBatches]) {
    const before = W.colliders.length;
    const mesh = b.build(W);
    if (mesh) created.meshes.push(mesh);
    for (let i = before; i < W.colliders.length; i++) created.ids.push(W.colliders[i]);
  }
  created.placedTrees = placed;

  // ── Bosque lejano (impostores) ──
  const impScale = Math.max(0.35, treeCount / 320);
  const impGeoC = impostorGeometry(0.0, 0.5, 8, 11), impGeoB = impostorGeometry(0.5, 1.0, 9, 10);
  const bc = new Batch(impGeoC, M.impostor, { name: 'farConifers', castShadow: false, receiveShadow: false });
  const bb = new Batch(impGeoB, M.impostor, { name: 'farBroadleaf', castShadow: false, receiveShadow: false });
  const putImp = (x, z, s) => {
    const y = hf.getHeight(x, z) - 0.3;
    const pine = hf.n7(x / 150 + 3, z / 150) + rand() * 0.6 > 0.05;
    const tone = new THREE.Color().setHSL(0.25 + rand() * 0.05, 0.25, 0.4 + rand() * 0.35).getHex();
    (pine ? bc : bb).add({ x, y, z, sx: s, sy: s * (0.9 + rand() * 0.3), sz: s, yaw: rand() * 3.14, color: tone });
  };
  let nIn = 0, triesIn = 0;
  const wantIn = Math.round(1100 * impScale);
  while (nIn < wantIn && triesIn++ < wantIn * 40) {
    const x = (rand() * 2 - 1) * 232, z = (rand() * 2 - 1) * 232;
    const f = hf.forestMask(x, z);
    if (rand() > f * 0.9) continue;
    if (hf.slopeAt(x, z) > 0.4) continue;
    if (near(x, z, 2.4)) continue;
    if (Math.abs(x) < 200 && Math.abs(z) < 200 && blocked(x, z, 1.2)) continue;
    if (Math.abs(x) > 200 && Math.abs(x) < PLAY_X + 12 && Math.abs(z) < PLAY_Z) continue; // ampliación: árboles de verdad
    putImp(x, z, 0.9 + rand() * 0.5); mark(x, z); nIn++;
  }
  let nOut = 0, triesOut = 0;
  const wantOut = Math.round(2600 * impScale);
  while (nOut < wantOut && triesOut++ < wantOut * 12) {
    const x = (rand() * 2 - 1) * 900, z = (rand() * 2 - 1) * 900;
    if (Math.abs(x) < PLAY_X + 14 && Math.abs(z) < 206) continue;
    const h = hf.getHeight(x, z);
    if (rand() > smoothstep(150, 60, h) * 0.95) continue;
    if (hf.slopeAt(x, z) > 0.55) continue;
    putImp(x, z, 1.5 + rand() * 1.6); nOut++;
  }
  for (const b of [bc, bb]) { const m = b.build(W); if (m) { created.meshes.push(m); m.frustumCulled = true; } }
  created.dispose = () => {
    for (const id of created.ids) physics.removeStatic(id);
    W.colliders = W.colliders.filter((id) => !created.ids.includes(id));
    for (const m of created.meshes) { m.removeFromParent(); m.geometry.dispose?.(); m.dispose?.(); }
    // los colisionadores de cobertura de árboles se limpian por id
    W.cover = W.cover.filter((c) => !created.ids.includes(c.id));
    W.meshes = W.meshes.filter((m) => !created.meshes.includes(m));
  };
  return created;
}
