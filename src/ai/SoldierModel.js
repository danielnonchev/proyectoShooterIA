// Modelo humanoide procedural del soldado + esqueleto (jerarquía de Object3D) + animación procedural.
//
// Geometrías: una por "pieza rígida" (pelvis, torso+chaleco, casco, brazos, piernas, cabeza, fusil), fusionadas
// a partir de primitivas con colores por vértice. Se comparten entre todos los soldados del mismo equipo y se
// dibujan con InstancedMesh (ver SoldierRenderer.js): cada hueso del rig escribe su matrixWorld en una instancia.
//
// Convenciones del rig: el soldado mira hacia -Z local. Los huesos de extremidades "cuelgan" hacia -Y.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../core/noise.js';

export const DIM = {
  thigh: 0.43, shin: 0.43, ankle: 0.07,
  upperArm: 0.3, foreArm: 0.31,
  hipX: 0.1,
  spineY: 0.07,
  shoulderX: 0.2, shoulderY: 0.41,
  headY: 0.5, headCenter: 0.11, headRadius: 0.13,
};

/** Índices de pieza (orden de las InstancedMesh por equipo). */
export const PART = {
  PELVIS: 0, TORSO: 1, HELMET: 2, UARM_L: 3, UARM_R: 4, FARM_L: 5, FARM_R: 6,
  THIGH_L: 7, THIGH_R: 8, SHIN_L: 9, SHIN_R: 10, HEAD: 11, RIFLE: 12,
};
export const PART_COUNT = 13;

// Puntos del fusil en su espacio local (origen = empuñadura, cañón hacia -Z)
export const RIFLE_PTS = {
  muzzle: new THREE.Vector3(0, 0.04, -0.72),
  rightGrip: new THREE.Vector3(0, -0.05, 0.02),
  leftGrip: new THREE.Vector3(0, -0.015, -0.27),
  mag: new THREE.Vector3(0, -0.12, -0.12),
};

// ───────────────────────── Paletas ─────────────────────────
const PALETTE = {
  blue: {
    uniform: '#4d5a66', pants: '#434e58', vest: '#3a4046', vestDark: '#2c3136', pack: '#3d4540',
    helmet: '#3f4a50', accent: '#4aa3ff', gear: '#2e3236',
    furniture: '#1c1d1e', steel: '#2a2c2f',
  },
  red: {
    uniform: '#6a5848', pants: '#5c4c3f', vest: '#4a3d33', vestDark: '#382d25', pack: '#54473a',
    helmet: '#4f4538', accent: '#ff4a4a', gear: '#35302a',
    furniture: '#4a2f1d', steel: '#2b2a29',
  },
};
const GLOVE = '#1e1d1c', BOOT = '#1b1917', BELT = '#2a2622', DARK = '#121212', SKIN = '#ffffff';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _col = new THREE.Color();

/** Aplica transformación y color por vértice a una primitiva. */
function P(geo, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(sx, sy, sz));
  geo.applyMatrix4(_m);
  _col.set(color);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = _col.r; arr[i * 3 + 1] = _col.g; arr[i * 3 + 2] = _col.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

function merge(list) {
  // Homogeneiza: solo position/normal/uv/color, todas indexadas.
  const clean = list.map((g) => {
    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv' && k !== 'color') g.deleteAttribute(k);
    }
    if (!g.index) {
      const idx = new Array(g.attributes.position.count);
      for (let i = 0; i < idx.length; i++) idx[i] = i;
      g.setIndex(idx);
    }
    return g;
  });
  const out = mergeGeometries(clean, false);
  for (const g of clean) g.dispose();
  out.computeBoundingSphere();
  return out;
}

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt, rb, h, seg = 10) => new THREE.CylinderGeometry(rt, rb, h, seg, 1);
const cap = (r, len, rs = 8) => new THREE.CapsuleGeometry(r, len, 3, rs);
const sph = (r, ws = 12, hs = 10, ts = 0, tl = Math.PI) => new THREE.SphereGeometry(r, ws, hs, 0, Math.PI * 2, ts, tl);

function buildTeamGeometries(team) {
  const c = PALETTE[team];
  const g = [];
  // PELVIS (hueso caderas; origen = articulación de la cadera)
  g[PART.PELVIS] = merge([
    P(box(0.31, 0.2, 0.2), c.pants, 0, 0.03, 0),
    P(box(0.335, 0.05, 0.215), BELT, 0, 0.11, 0),
    P(box(0.08, 0.08, 0.05), c.gear, 0.12, 0.08, 0.1),
    P(box(0.08, 0.08, 0.05), c.gear, -0.12, 0.08, 0.1),
    P(box(0.06, 0.1, 0.08), c.gear, 0.175, 0.04, 0.0),
  ]);
  // TORSO (hueso columna; origen = cintura)
  g[PART.TORSO] = merge([
    P(cyl(0.165, 0.15, 0.22), c.uniform, 0, 0.1, 0, 0, 0, 0, 1, 1, 0.7),
    P(cyl(0.2, 0.168, 0.25), c.uniform, 0, 0.31, 0, 0, 0, 0, 1, 1, 0.66),
    P(cap(0.072, 0.29), c.uniform, 0, 0.41, 0.005, 0, 0, Math.PI / 2),
    P(cyl(0.068, 0.075, 0.07), c.uniform, 0, 0.475, 0),
    // chaleco táctico
    P(box(0.37, 0.33, 0.25), c.vest, 0, 0.27, 0),
    P(box(0.3, 0.06, 0.27), c.vestDark, 0, 0.42, 0),
    P(box(0.075, 0.12, 0.05), c.vestDark, -0.095, 0.2, -0.145),
    P(box(0.075, 0.12, 0.05), c.vestDark, 0, 0.2, -0.145),
    P(box(0.075, 0.12, 0.05), c.vestDark, 0.095, 0.2, -0.145),
    P(box(0.09, 0.07, 0.04), c.gear, 0.11, 0.34, -0.14),
    // mochila / radio
    P(box(0.27, 0.3, 0.12), c.pack, 0, 0.27, 0.18),
    P(box(0.22, 0.06, 0.13), c.vestDark, 0, 0.12, 0.185),
    P(cyl(0.008, 0.008, 0.32, 5), DARK, 0.1, 0.55, 0.2),
  ]);
  // CASCO (hueso cabeza; origen = base del cuello)
  g[PART.HELMET] = merge([
    P(sph(0.13, 14, 7, 0, Math.PI * 0.5), c.helmet, 0, 0.125, 0.005, 0, 0, 0, 1, 0.92, 1.1),
    P(cyl(0.134, 0.14, 0.028, 14), c.helmet, 0, 0.122, 0.005, 0, 0, 0, 1, 1, 1.1),
    P(cyl(0.1315, 0.1315, 0.026, 14), c.accent, 0, 0.16, 0.005, 0, 0, 0, 1, 1, 1.1),
    P(box(0.15, 0.035, 0.03), DARK, 0, 0.205, -0.115, 0.35),
    P(box(0.012, 0.09, 0.012), DARK, 0.115, 0.08, 0.0),
    P(box(0.012, 0.09, 0.012), DARK, -0.115, 0.08, 0.0),
  ]);
  // BRAZOS (cuelgan hacia -Y desde el hombro)
  const upper = (side) => merge([
    P(cap(0.058, 0.2), c.uniform, 0, -0.15, 0),
    P(cyl(0.066, 0.066, 0.06, 10), side < 0 ? c.accent : c.uniform, 0, -0.085, 0),
  ]);
  g[PART.UARM_L] = upper(-1);
  g[PART.UARM_R] = upper(1);
  const fore = () => merge([
    P(cap(0.05, 0.19), c.uniform, 0, -0.125, 0),
    P(cyl(0.056, 0.052, 0.05, 8), c.uniform, 0, -0.215, 0),
    P(box(0.065, 0.09, 0.045), GLOVE, 0, -0.285, 0),
    P(box(0.02, 0.05, 0.03), GLOVE, 0.03, -0.27, -0.02),
  ]);
  g[PART.FARM_L] = fore();
  g[PART.FARM_R] = fore();
  // PIERNAS
  const thigh = (side) => merge([
    P(cap(0.082, 0.27), c.pants, 0, -0.21, 0),
    P(box(0.045, 0.13, 0.11), c.pants, side * 0.085, -0.22, 0),
  ]);
  g[PART.THIGH_L] = thigh(-1);
  g[PART.THIGH_R] = thigh(1);
  const shin = () => merge([
    P(cap(0.062, 0.3), c.pants, 0, -0.2, 0),
    P(box(0.1, 0.11, 0.06), c.gear, 0, -0.02, -0.055),
    P(cyl(0.066, 0.068, 0.13, 10), BOOT, 0, -0.37, 0),
    P(box(0.11, 0.1, 0.27), BOOT, 0, -0.45, -0.045),
  ]);
  g[PART.SHIN_L] = shin();
  g[PART.SHIN_R] = shin();
  // CABEZA (piel; el tono lo pone instanceColor)
  g[PART.HEAD] = merge([
    P(cyl(0.052, 0.058, 0.11, 8), SKIN, 0, 0.03, 0.005),
    P(sph(0.1, 12, 10), SKIN, 0, 0.11, 0, 0, 0, 0, 0.92, 1.12, 1.0),
    P(box(0.026, 0.045, 0.035), SKIN, 0, 0.1, -0.098, 0.15),
    P(box(0.02, 0.045, 0.03), SKIN, 0.094, 0.11, 0.0),
    P(box(0.02, 0.045, 0.03), SKIN, -0.094, 0.11, 0.0),
    P(box(0.03, 0.012, 0.01), DARK, 0.036, 0.132, -0.091),
    P(box(0.03, 0.012, 0.01), DARK, -0.036, 0.132, -0.091),
    P(box(0.04, 0.008, 0.01), '#5a3a33', 0, 0.06, -0.093),
  ]);
  // FUSIL (origen = empuñadura, cañón hacia -Z)
  g[PART.RIFLE] = merge([
    P(box(0.045, 0.1, 0.24), c.furniture, 0, 0.0, 0.2),
    P(box(0.05, 0.13, 0.04), c.furniture, 0, -0.015, 0.31),
    P(box(0.055, 0.08, 0.32), c.steel, 0, 0.03, -0.07),
    P(box(0.062, 0.066, 0.24), c.furniture, 0, 0.03, -0.33),
    P(cyl(0.012, 0.012, 0.24, 8), c.steel, 0, 0.04, -0.56, Math.PI / 2),
    P(cyl(0.018, 0.018, 0.06, 8), DARK, 0, 0.04, -0.69, Math.PI / 2),
    P(box(0.034, 0.17, 0.07), DARK, 0, -0.08, -0.12, 0.28),
    P(box(0.036, 0.1, 0.045), c.furniture, 0, -0.045, 0.02, -0.3),
    P(box(0.03, 0.045, 0.1), DARK, 0, 0.092, -0.08),
    P(cyl(0.02, 0.02, 0.09, 8), DARK, 0, 0.1, -0.07, Math.PI / 2),
    P(box(0.012, 0.05, 0.012), c.steel, 0, 0.08, -0.48),
  ]);
  return g;
}

function makeCamoTexture(seed) {
  const size = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d');
  const rnd = mulberry32(seed);
  g.fillStyle = 'rgb(208,208,208)';
  g.fillRect(0, 0, size, size);
  const tones = [150, 236, 118, 182];
  for (let i = 0; i < 70; i++) {
    const t = tones[i % tones.length];
    g.fillStyle = `rgb(${t},${t},${t})`;
    const x = rnd() * size, y = rnd() * size, r = 10 + rnd() * 26;
    g.beginPath();
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * Math.PI * 2;
      const rr = r * (0.6 + rnd() * 0.6);
      const px = x + Math.cos(a) * rr * 1.4, py = y + Math.sin(a) * rr * 0.8;
      if (k === 0) g.moveTo(px, py); else g.lineTo(px, py);
    }
    g.closePath();
    g.fill();
    // copia en los bordes para que sea periódica
    if (x < 50 || x > size - 50 || y < 50 || y > size - 50) {
      g.save();
      g.translate(x < size / 2 ? size : -size, 0); g.fill(); g.restore();
      g.save(); g.translate(0, y < size / 2 ? size : -size); g.fill(); g.restore();
    }
  }
  // grano de tela
  const img = g.getImageData(0, 0, size, size);
  const d = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const weave = ((x + y) & 1) ? 6 : -6;
      const n = (rnd() - 0.5) * 22 + weave;
      d[i] = Math.max(0, Math.min(255, d[i] + n));
      d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
      d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

let _assets = null;

/** Geometrías y materiales compartidos (se crean una sola vez). */
export function getSoldierAssets() {
  if (_assets) return _assets;
  let camo = null;
  try { camo = makeCamoTexture(7781); } catch { camo = null; }
  const cloth = new THREE.MeshStandardMaterial({ vertexColors: true, map: camo, roughness: 0.9, metalness: 0.0 });
  const skin = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.58, metalness: 0.0 });
  const gun = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.55 });
  cloth.name = 'ai-cloth'; skin.name = 'ai-skin'; gun.name = 'ai-gun';
  const materialFor = (part) => (part === PART.HEAD ? skin : part === PART.RIFLE ? gun : cloth);
  _assets = {
    geometries: { blue: buildTeamGeometries('blue'), red: buildTeamGeometries('red') },
    materials: { cloth, skin, gun },
    materialFor,
  };
  return _assets;
}

// ───────────────────────── Rig y animación ─────────────────────────
const DOWN = new THREE.Vector3(0, -1, 0);
const _d = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _perp = new THREE.Vector3();
const _elbow = new THREE.Vector3();
const _u = new THREE.Vector3();
const _f = new THREE.Vector3();
const _qi = new THREE.Quaternion();
const _tR = new THREE.Vector3();
const _tL = new THREE.Vector3();
const _tmp = new THREE.Vector3();
const _poleR = new THREE.Vector3(0.9, -1, 0.15);
const _poleL = new THREE.Vector3(-0.7, -1, 0.1);

const AIM_POS = new THREE.Vector3(0.07, 0.43, -0.22);
const LOW_POS = new THREE.Vector3(0.07, 0.24, -0.25);
const RELOAD_POS = new THREE.Vector3(0.05, 0.3, -0.26);
const POUCH_POS = new THREE.Vector3(-0.05, 0.2, -0.2);
const SHOULDER_L = new THREE.Vector3(-DIM.shoulderX, DIM.shoulderY, 0);
const SHOULDER_R = new THREE.Vector3(DIM.shoulderX, DIM.shoulderY, 0);

function lerp(a, b, t) { return a + (b - a) * t; }

function legHeight(t, k) {
  return DIM.thigh * Math.cos(t) + DIM.shin * Math.cos(t - k) + DIM.ankle;
}

export class SoldierRig {
  constructor() {
    const O = () => new THREE.Object3D();
    this.root = O(); this.root.name = 'soldier';
    this.body = O();
    this.hips = O();
    this.spine = O();
    this.head = O();
    this.uarmL = O(); this.uarmR = O();
    this.farmL = O(); this.farmR = O();
    this.thighL = O(); this.thighR = O();
    this.shinL = O(); this.shinR = O();
    this.rifle = O();
    this.helmet = this.head; // el casco comparte hueso con la cabeza

    this.root.add(this.body);
    this.body.add(this.hips);
    this.hips.add(this.thighL, this.thighR, this.spine);
    this.thighL.position.set(-DIM.hipX, 0, 0);
    this.thighR.position.set(DIM.hipX, 0, 0);
    this.thighL.add(this.shinL); this.thighR.add(this.shinR);
    this.shinL.position.y = -DIM.thigh; this.shinR.position.y = -DIM.thigh;
    this.spine.position.y = DIM.spineY;
    this.spine.add(this.head, this.uarmL, this.uarmR, this.rifle);
    this.head.position.y = DIM.headY;
    this.uarmL.position.copy(SHOULDER_L);
    this.uarmR.position.copy(SHOULDER_R);
    this.uarmL.add(this.farmL); this.uarmR.add(this.farmR);
    this.farmL.position.y = -DIM.upperArm; this.farmR.position.y = -DIM.upperArm;
    this.hips.position.y = DIM.thigh + DIM.shin + DIM.ankle;

    // Orden = PART
    this.parts = [
      this.hips, this.spine, this.head, this.uarmL, this.uarmR, this.farmL, this.farmR,
      this.thighL, this.thighR, this.shinL, this.shinR, this.head, this.rifle,
    ];
    this.root.updateMatrixWorld(true);
  }

  /**
   * Coloca todos los huesos según el estado de animación `a` (ver Soldier.anim) y actualiza matrixWorld.
   */
  pose(position, yaw, a) {
    const c = a.crouch, aim = a.aim;
    const dead = a.deathT >= 0;
    const crumple = dead ? a.crumple : 0;

    // ── Piernas ──
    const moving = dead ? 0 : 1;
    const amp = Math.min(0.78, a.speed * 0.165) * (1 - 0.45 * c) * moving;
    const sinP = Math.sin(a.phase), cosP = Math.cos(a.phase);
    const fwd = a.moveF, side = a.moveS;
    const ct = 1.2 * c + 0.75 * crumple, ck = 2.05 * c + 1.5 * crumple;
    const swing = amp * sinP;
    const tL = ct + swing * fwd, tR = ct - swing * fwd;
    const kL = ck + amp * (0.12 + 1.15 * Math.max(0, cosP)) + 0.04;
    const kR = ck + amp * (0.12 + 1.15 * Math.max(0, -cosP)) + 0.04;
    this.thighL.rotation.set(tL, 0, swing * side * 0.45 + 0.035 + 0.25 * crumple);
    this.thighR.rotation.set(tR, 0, -swing * side * 0.45 - 0.035 - 0.15 * crumple);
    this.shinL.rotation.set(-kL, 0, 0);
    this.shinR.rotation.set(-kR, 0, 0);

    // Altura de cadera = pierna de apoyo más larga
    const hL = legHeight(tL, kL), hR = legHeight(tR, kR);
    const runBob = a.run * Math.abs(sinP) * 0.035;
    this.hips.position.y = Math.max(hL, hR) - 0.012 + runBob;
    this.hips.position.z = c * 0.1;
    this.hips.rotation.set(0, swing * 0.18 * fwd, 0);

    // ── Columna ──
    const lean = 0.24 * a.run + 0.3 * c * (1 - 0.4 * aim) + 0.5 * crumple;
    this.spine.rotation.set(
      a.pitch * 0.55 * aim - lean - a.flinch * 0.25,
      -swing * 0.14 * fwd + a.flinch * a.flinchSide * 0.3 + a.twist,
      a.flinch * a.flinchSide * 0.15 + a.lean,
    );

    // ── Cabeza ──
    this.head.rotation.set(
      a.pitch * (1 - 0.55 * aim) + lean * 0.85 - 0.07 * aim + (dead ? 0.5 * crumple : 0),
      a.headYaw,
      0.1 * aim,
    );

    // ── Fusil ──
    const r = a.reload; // -1 o 0..1
    const rw = r >= 0 ? Math.min(1, Math.sin(Math.PI * Math.min(1, r)) * 2.2) : 0;
    const rf = this.rifle;
    rf.position.lerpVectors(LOW_POS, AIM_POS, aim);
    if (rw > 0) rf.position.lerp(RELOAD_POS, rw);
    let rx = lerp(-0.55 + lean * 0.6, a.pitch * 0.45 + lean, aim);
    let ry = lerp(0.55, 0.0, aim);
    let rz = lerp(0.35, 0.0, aim);
    if (rw > 0) { rx = lerp(rx, 0.3, rw); ry = lerp(ry, 0.25, rw); rz = lerp(rz, -0.55, rw); }
    if (dead) { rx += crumple * 0.6; rz += crumple * 0.8; }
    rx += a.kick * 0.07;
    rf.position.z += a.kick * 0.035;
    rf.rotation.set(rx, ry, rz);
    rf.updateMatrix();

    // ── IK de brazos (en espacio de la columna) ──
    _tR.copy(RIFLE_PTS.rightGrip).applyMatrix4(rf.matrix);
    _tL.copy(RIFLE_PTS.leftGrip).applyMatrix4(rf.matrix);
    if (rw > 0) {
      // mano izquierda: cargador → bolsillo del chaleco → cargador → guardamanos
      _tmp.copy(RIFLE_PTS.mag).applyMatrix4(rf.matrix);
      let hand;
      if (r < 0.15) hand = r / 0.15;                        // al cargador
      else if (r < 0.45) hand = 1 + (r - 0.15) / 0.3;       // al bolsillo
      else if (r < 0.75) hand = 2 - (r - 0.45) / 0.3;       // vuelta al cargador
      else hand = 1 - (r - 0.75) / 0.25;                    // al guardamanos
      if (hand <= 1) _tL.lerp(_tmp, hand);
      else _tL.copy(_tmp).lerp(POUCH_POS, hand - 1);
    }
    solveArm(this.uarmR, this.farmR, SHOULDER_R, _tR, _poleR);
    solveArm(this.uarmL, this.farmL, SHOULDER_L, _tL, _poleL);

    // ── Raíz y caída ──
    this.root.position.copy(position);
    this.root.rotation.set(0, yaw, 0);
    if (dead) {
      this.body.quaternion.setFromAxisAngle(a.fallAxis, a.fallAngle);
      this.body.position.set(0, 0.1 * Math.sin(a.fallAngle), 0);
    } else if (this.body.position.y !== 0 || this.body.quaternion.w !== 1) {
      this.body.quaternion.identity();
      this.body.position.set(0, 0, 0);
    }
    this.root.updateMatrixWorld(true);
  }

  /** Solo mueve la raíz (frames sin recalcular la pose). */
  moveRoot(position, yaw) {
    this.root.position.copy(position);
    this.root.rotation.set(0, yaw, 0);
    this.root.updateMatrixWorld(true);
  }

  getMuzzle(out) { return out.copy(RIFLE_PTS.muzzle).applyMatrix4(this.rifle.matrixWorld); }
  getHeadCenter(out) { return out.set(0, DIM.headCenter, 0).applyMatrix4(this.head.matrixWorld); }
}

function solveArm(upper, fore, S, T, pole) {
  const L1 = DIM.upperArm, L2 = DIM.foreArm - 0.03;
  _d.subVectors(T, S);
  let d = _d.length();
  if (d < 1e-4) { _d.set(0, -1, 0); d = 0.05; }
  _dir.copy(_d).divideScalar(_d.length());
  d = Math.min(Math.max(d, 0.06), L1 + L2 - 0.002);
  const cosA = Math.min(1, Math.max(-1, (L1 * L1 + d * d - L2 * L2) / (2 * L1 * d)));
  const ang = Math.acos(cosA);
  _perp.copy(pole).addScaledVector(_dir, -pole.dot(_dir));
  if (_perp.lengthSq() < 1e-6) _perp.set(0, -1, 0);
  _perp.normalize();
  _elbow.copy(S).addScaledVector(_dir, Math.cos(ang) * L1).addScaledVector(_perp, Math.sin(ang) * L1);
  _u.subVectors(_elbow, S).normalize();
  upper.quaternion.setFromUnitVectors(DOWN, _u);
  // destino efectivo (alcanzable)
  _f.copy(S).addScaledVector(_dir, d).sub(_elbow).normalize();
  _qi.copy(upper.quaternion).invert();
  _f.applyQuaternion(_qi);
  fore.quaternion.setFromUnitVectors(DOWN, _f);
}
