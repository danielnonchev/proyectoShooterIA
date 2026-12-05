// Bosque: árboles cercanos en 3D (tronco + tarjetas de follaje con alpha test, instanciados, con colisión en el tronco)
// y masa forestal lejana con tarjetas cruzadas (impostores). Recreable en caliente (cambio de calidad).
import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';
import { Batch, scaleUV } from './instancing.js';
import { merge } from './props.js';
import { BASES, FLAGS, smoothstep } from './layout.js';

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

function deciduousTemplate(seed) {
  const rand = mulberry32(seed);
  const trunkH = 3.6 + rand() * 1.2;
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.13, 0.3, trunkH + 1.6, 7); trunk.translate(0, (trunkH + 1.6) / 2, 0);
  parts.push(trunk);
  for (let i = 0; i < 4; i++) {
    const a = rand() * 6.28, len = 1.8 + rand() * 1.2;
    const br = new THREE.CylinderGeometry(0.04, 0.11, len, 5); br.translate(0, len / 2, 0);
    br.rotateZ(-(0.7 + rand() * 0.4)); br.rotateY(a); br.translate(0, trunkH - 0.2 + rand() * 1.4, 0);
    parts.push(br);
  }
  const tg = merge(parts); scaleUV(tg, 2, 4);
  const cards = [], center = [0, trunkH + 1.7, 0], R = [2.5 + rand() * 0.6, 2.0 + rand() * 0.4, 2.5 + rand() * 0.6];
  const q = new THREE.Quaternion(), e = new THREE.Euler();
  for (let i = 0; i < 40; i++) {
    let x, y, z;
    do { x = rand() * 2 - 1; y = rand() * 2 - 1; z = rand() * 2 - 1; } while (x * x + y * y + z * z > 1);
    e.set((rand() - 0.5) * 2.2, rand() * 6.28, (rand() - 0.5) * 2.2);
    q.setFromEuler(e);
    cards.push({ pos: [x * R[0], center[1] + y * R[1], z * R[2]], quat: q.clone(), w: 2.3 + rand() * 1.6, h: 2.3 + rand() * 1.6, shade: 0.8 + rand() * 0.35, center, rad: R[1] });
  }
  return { trunk: tg, foliage: foliageGeometry(cards), height: trunkH + 4, trunkH };
}

function pineTemplate(seed) {
  const rand = mulberry32(seed);
  const H = 8 + rand() * 2;
  const trunk = new THREE.CylinderGeometry(0.06, 0.26, H, 6); trunk.translate(0, H / 2, 0);
  scaleUV(trunk, 2, 4);
  const cards = [], center = [0, H * 0.55, 0];
  const q = new THREE.Quaternion(), e = new THREE.Euler();
  const whorls = 11;
  const roll = new THREE.Quaternion();
  for (let i = 0; i < whorls; i++) {
    const t = i / (whorls - 1), y = 1.6 + t * (H - 2.2), L = 2.9 * (1 - t * 0.8) + 0.35, n = Math.max(4, Math.round(8 - t * 4));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * 6.28 + i * 0.7 + rand() * 0.3;
      e.set(0, a, -(0.2 + rand() * 0.35), 'YXZ'); // inclinación hacia abajo
      q.setFromEuler(e);
      const py = y + (rand() - 0.5) * 0.3, shade = 0.8 + rand() * 0.3;
      cards.push({ pos: [0, py, 0], quat: q.clone(), w: L, h: L * 0.9, shade, center, rad: H * 0.5, originEdge: true });
      // segunda tarjeta girada sobre el eje de la rama: da volumen visto de lado (si no, las ramas son líneas finas)
      roll.setFromAxisAngle(_n.set(1, 0, 0), 1.25 + rand() * 0.3);
      cards.push({ pos: [0, py - 0.05, 0], quat: q.clone().multiply(roll), w: L * 0.95, h: L * 0.6, shade: shade * 0.9, center, rad: H * 0.5, originEdge: true });
    }
  }
  e.set(0, 0, 0); q.setFromEuler(e);
  for (let k = 0; k < 3; k++) { e.set(-1.2, k * 2.1, 0, 'YXZ'); q.setFromEuler(e); cards.push({ pos: [0, H - 0.5, 0], quat: q.clone(), w: 1.2, h: 1.0, shade: 1, center, rad: H * 0.5, originEdge: true }); }
  return { trunk, foliage: foliageGeometry(cards), height: H, trunkH: H };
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
  patchSway([M.leafA, M.leafB, M.pine, M.impostor], M.impostor);
  const rand = mulberry32(4242);
  const treeCount = preset.treeCount || 220;
  const scene = W.scene;
  const created = { meshes: [], ids: [] };

  const templates = [
    { t: deciduousTemplate(11), leaf: M.leafA, kind: 'dec' }, { t: deciduousTemplate(12), leaf: M.leafB, kind: 'dec' },
    { t: pineTemplate(13), leaf: M.pine, kind: 'pine' }, { t: pineTemplate(14), leaf: M.pine, kind: 'pine' },
  ];
  const trunkBatches = templates.map((tp, i) => new Batch(tp.t.trunk, M.bark, { name: 'treeTrunks' + i }));
  const leafBatches = templates.map((tp, i) => new Batch(tp.t.foliage, tp.leaf, { name: 'treeLeaves' + i }));

  // ── reglas de colocación ──
  const hash = new Map();
  const near = (x, z, r) => {
    const cx = Math.floor(x / 4), cz = Math.floor(z / 4);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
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
    return false;
  };

  let placed = 0, tries = 0;
  const target = treeCount;
  while (placed < target && tries++ < target * 80) {
    const x = (rand() * 2 - 1) * 218, z = (rand() * 2 - 1) * 218;
    const f = hf.forestMask(x, z);
    if (rand() > f * 0.95 + 0.012) continue;
    if (hf.slopeAt(x, z) > 0.28) continue;
    if (near(x, z, 3.4)) continue;
    if (blocked(x, z, 1.6)) continue;
    const pine = hf.n7(x / 150 + 3, z / 150) + rand() * 0.5 > 0.25 || Math.abs(x) > 150;
    const vi = pine ? 2 + (rand() < 0.5 ? 0 : 1) : (rand() < 0.5 ? 0 : 1);
    const sc = 0.8 + rand() * 0.55;
    const y = hf.getHeight(x, z) - 0.15;
    const tint = new THREE.Color().setHSL(0.24 + rand() * 0.06, 0.2 + rand() * 0.2, 0.62 + rand() * 0.3).getHex();
    const yaw = rand() * 6.28;
    trunkBatches[vi].add({ x, y, z, sx: sc, sy: sc, sz: sc, yaw, collider: { size: [0.5 * sc, templates[vi].t.trunkH * sc, 0.5 * sc], cy: templates[vi].t.trunkH * sc / 2, material: 'wood', destructible: false, cover: 'high' } });
    leafBatches[vi].add({ x, y, z, sx: sc, sy: sc, sz: sc, yaw, color: tint });
    mark(x, z); placed++;
  }
  for (const b of [...trunkBatches, ...leafBatches]) {
    const before = W.colliders.length;
    const coverBefore = W.cover.length;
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
    const pine = hf.n7(x / 150 + 3, z / 150) + rand() * 0.6 > 0.2 || Math.abs(x) > 150;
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
    putImp(x, z, 0.9 + rand() * 0.5); mark(x, z); nIn++;
  }
  let nOut = 0, triesOut = 0;
  const wantOut = Math.round(2600 * impScale);
  while (nOut < wantOut && triesOut++ < wantOut * 12) {
    const x = (rand() * 2 - 1) * 900, z = (rand() * 2 - 1) * 900;
    if (Math.abs(x) < 206 && Math.abs(z) < 206) continue;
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
