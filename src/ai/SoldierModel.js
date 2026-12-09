// Modelo humanoide procedural del soldado (años 40) + esqueleto (jerarquía de Object3D) + animación procedural.
//
// Geometrías: una por "pieza rígida" (pelvis, torso, casco, brazos, antebrazos con mano, muslos, espinillas con
// polaina, pies con bota, cabeza, fusil), fusionadas a partir de "lofts" (tubos de sección superelíptica) y
// primitivas con colores por vértice. Se comparten entre todos los soldados del mismo equipo y se dibujan con
// InstancedMesh (ver SoldierRenderer.js): cada hueso del rig escribe su matrixWorld en una instancia.
// Al morir, Ragdoll.js escribe directamente las matrixWorld de los huesos.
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
  headY: 0.5, headCenter: 0.12, headRadius: 0.13,
};

/** Índices de pieza (orden de las InstancedMesh por equipo). */
export const PART = {
  PELVIS: 0, TORSO: 1, HELMET: 2, UARM_L: 3, UARM_R: 4, FARM_L: 5, FARM_R: 6,
  THIGH_L: 7, THIGH_R: 8, SHIN_L: 9, SHIN_R: 10, HEAD: 11, RIFLE: 12, FOOT_L: 13, FOOT_R: 14,
};
export const PART_COUNT = 15;

// Puntos del fusil en su espacio local (origen = empuñadura, cañón hacia -Z)
export const RIFLE_PTS = {
  muzzle: new THREE.Vector3(0, 0.04, -0.75),
  rightGrip: new THREE.Vector3(0, -0.045, 0.035),
  leftGrip: new THREE.Vector3(0, -0.012, -0.27),
  mag: new THREE.Vector3(0, -0.04, -0.08),
};

// ───────────────────────── Paletas (uniformes de campaña) ─────────────────────────
const PALETTE = {
  blue: {
    jacket: '#59636c', jacketDark: '#48515a', pants: '#4c555d', web: '#7a7560', webDark: '#5f5a49',
    helmet: '#4d575b', pack: '#5c5f57', gaiter: '#7d7867', bedroll: '#4a5257',
    accent: '#3d9bff', wood: '#5a3a22',
  },
  red: {
    jacket: '#6d6046', jacketDark: '#5a4f3a', pants: '#615641', web: '#8a7f5d', webDark: '#6d6449',
    helmet: '#575034', pack: '#6a6249', gaiter: '#8e8160', bedroll: '#5d4a38',
    accent: '#ff4636', wood: '#6e4527',
  },
};
const BOOT = '#2c2118', SOLE = '#16110e', LEATHER = '#3e2b1c', METAL = '#34363a', BRASS = '#6a5c3e';
const HAND = '#c29274', HAIR = '#2e2118', CANTEEN = '#5d5944', SKIN = '#ffffff', DARK = '#141210';

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _col = new THREE.Color();
const UVS = 4; // repeticiones de la textura de tela por metro

/** Aplica transformación y color por vértice a una primitiva. */
function P(geo, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), _s.set(sx, sy, sz));
  return paint(geo.applyMatrix4(_m), color);
}
function paint(geo, color) {
  _col.set(color);
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = _col.r; arr[i * 3 + 1] = _col.g; arr[i * 3 + 2] = _col.b; }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}
/** UV fijas en la esquina lisa de la textura de tela (piel de las manos, metal): sin trama. */
function flat(geo) {
  const uv = geo.attributes.uv;
  if (uv) for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.02, 0.02);
  return geo;
}
/** Caja entre dos puntos (correas, cinchas): ancho w en la dirección de `side`, grosor t. */
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _bx = new THREE.Vector3(), _by = new THREE.Vector3(), _bz = new THREE.Vector3();
function beam(a, b, w, t, color, side = [1, 0, 0]) {
  _a.fromArray(a); _b.fromArray(b);
  _by.subVectors(_b, _a); const len = _by.length(); _by.divideScalar(len);
  _bx.fromArray(side); _bx.addScaledVector(_by, -_bx.dot(_by)).normalize();
  _bz.crossVectors(_bx, _by);
  const g = new THREE.BoxGeometry(w, len, t);
  _m.makeBasis(_bx, _by, _bz).setPosition(_a.add(_b).multiplyScalar(0.5));
  return paint(g.applyMatrix4(_m), color);
}

/**
 * Tubo de secciones superelípticas a lo largo de Y. rings: [y, rx, rz, cx=0, cz=0].
 * Tapas planas en ambos extremos. Normales suaves (costura promediada). UV en metros × UVS.
 */
function loft(rings, seg = 12, pw = 2) {
  const pos = [], uv = [], idx = [];
  const nR = rings.length, ex = 2 / pw;
  let v = 0;
  const ring = (r, out) => {
    const [y, rx, rz, cx = 0, cz = 0] = rings[r];
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      out.push(cx + rx * Math.sign(c) * Math.pow(Math.abs(c), ex), y, cz + rz * Math.sign(s) * Math.pow(Math.abs(s), ex));
    }
  };
  for (let r = 0; r < nR; r++) {
    const [y, rx, rz] = rings[r];
    if (r > 0) v += Math.hypot(y - rings[r - 1][0], rx - rings[r - 1][1]);
    const circ = Math.PI * (rx + rz);
    ring(r, pos);
    for (let i = 0; i <= seg; i++) uv.push((i / seg) * circ * UVS, v * UVS);
  }
  const up = rings[nR - 1][0] > rings[0][0];
  for (let r = 0; r < nR - 1; r++) for (let i = 0; i < seg; i++) {
    const a = r * (seg + 1) + i, b = a + 1, c = a + seg + 1, d = c + 1;
    if (up) idx.push(a, c, b, b, c, d); else idx.push(a, b, c, b, d, c);
  }
  // tapas (vértices propios para que el borde quede marcado)
  const cap = (r, bottom) => {
    const base = pos.length / 3;
    ring(r, pos);
    for (let i = 0; i <= seg; i++) uv.push(0.02, 0.02);
    const [y, , , cx = 0, cz = 0] = rings[r];
    pos.push(cx, y, cz); uv.push(0.02, 0.02);
    const C = base + seg + 1;
    for (let i = 0; i < seg; i++) {
      if (bottom) idx.push(C, base + i, base + i + 1); else idx.push(C, base + i + 1, base + i);
    }
  };
  const lowFirst = !up;
  cap(0, !lowFirst); cap(nR - 1, lowFirst);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // costura: promedia la normal de la primera y la última columna
  const n = g.attributes.normal;
  for (let r = 0; r < nR; r++) {
    const a = r * (seg + 1), b = a + seg;
    _p.set(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize();
    n.setXYZ(a, _p.x, _p.y, _p.z); n.setXYZ(b, _p.x, _p.y, _p.z);
  }
  return g;
}

function merge(list) {
  const clean = list.map((g) => {
    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv' && k !== 'color') g.deleteAttribute(k);
    }
    if (!g.attributes.uv) {
      const n = g.attributes.position.count;
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n * 2).fill(0.02), 2));
    }
    if (g.index === null) {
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
const cyl = (rt, rb, h, seg = 10, open = false) => new THREE.CylinderGeometry(rt, rb, h, seg, 1, open);
const sph = (r, ws = 12, hs = 10) => new THREE.SphereGeometry(r, ws, hs);

function lathe(pts, seg, color) {
  return paint(new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg), color);
}

/** Fusil de cerrojo/semiautomático de época: culata de madera perfilada, cajón, cañón, abrazaderas y portafusil. */
function buildRifle(c) {
  const sh = new THREE.Shape();
  const pts = [
    [0.37, -0.118], [0.37, 0.022], [0.3, 0.03], [0.13, 0.036], [0.07, 0.03], [0.0, 0.024], [-0.2, 0.026],
    [-0.45, 0.03], [-0.48, 0.014], [-0.465, -0.012], [-0.2, -0.02], [-0.03, -0.022], [0.02, -0.03],
    [0.055, -0.07], [0.09, -0.068], [0.12, -0.05],
  ];
  sh.moveTo(-pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) sh.lineTo(-pts[i][0], pts[i][1]);
  const W = 0.042;
  const stock = new THREE.ExtrudeGeometry(sh, { depth: W, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 1, curveSegments: 4 });
  stock.translate(0, 0, -W / 2);
  stock.rotateY(Math.PI / 2);
  // la extrusión trae UV enormes (coordenadas de la forma): se fijan a la esquina lisa
  const parts = [
    flat(paint(stock, c.wood)),
    flat(P(box(0.036, 0.04, 0.25), METAL, 0, 0.046, -0.07)),                 // cajón
    flat(P(box(0.03, 0.018, 0.25), c.wood, 0, 0.052, -0.32)),                // guardamanos superior
    flat(P(cyl(0.0105, 0.0105, 0.32, 8), METAL, 0, 0.04, -0.6, Math.PI / 2)), // cañón
    flat(P(cyl(0.022, 0.022, 0.014, 8), METAL, 0, 0.026, -0.28, Math.PI / 2)),
    flat(P(cyl(0.02, 0.02, 0.014, 8), METAL, 0, 0.028, -0.43, Math.PI / 2)),
    flat(P(box(0.006, 0.024, 0.01), METAL, 0, 0.058, -0.735)),               // punto de mira
    flat(P(box(0.022, 0.018, 0.03), METAL, 0, 0.07, 0.03)),                   // alza
    flat(P(cyl(0.006, 0.006, 0.05, 6), METAL, 0.03, 0.05, 0.02, 0, 0, Math.PI / 2)), // cerrojo
    flat(P(sph(0.011, 6, 4), METAL, 0.056, 0.048, 0.02)),
    flat(P(box(0.012, 0.006, 0.07), METAL, 0, -0.048, 0.0)),                 // guardamonte
    flat(P(box(0.004, 0.025, 0.006), METAL, 0, -0.03, -0.005, 0.3)),         // gatillo
    flat(P(box(0.03, 0.012, 0.075), METAL, 0, -0.026, -0.085)),              // chapa del depósito
    flat(P(box(0.044, 0.118, 0.012), DARK, 0, -0.048, 0.372)),               // cantonera
    beam([-0.026, -0.1, 0.3], [-0.026, -0.135, -0.03], 0.024, 0.006, LEATHER, [0, 0, 1]),  // portafusil
    beam([-0.026, -0.135, -0.03], [-0.026, -0.02, -0.42], 0.024, 0.006, LEATHER, [0, 0, 1]),
  ];
  return merge(parts);
}

function buildTeamGeometries(team) {
  const c = PALETTE[team];
  const g = [];

  // PELVIS (hueso caderas; origen = articulación de la cadera). Cintura en y≈0.07.
  g[PART.PELVIS] = merge([
    paint(loft([[-0.13, 0.13, 0.092, 0, 0.006], [-0.06, 0.154, 0.103, 0, 0.005], [0.0, 0.158, 0.107], [0.06, 0.154, 0.105], [0.1, 0.15, 0.103]], 12, 2.4), c.pants),
    P(cyl(0.05, 0.05, 0.14, 8), CANTEEN, 0.135, -0.005, 0.075, 0, 0, 0, 1, 1, 0.72),   // cantimplora
    flat(P(cyl(0.014, 0.014, 0.02, 8), METAL, 0.135, 0.075, 0.075)),
    P(box(0.03, 0.26, 0.02), LEATHER, -0.158, -0.06, 0.05, 0.12, 0, 0.08),                // vaina de bayoneta
  ]);

  // TORSO (hueso columna; origen = cintura). Hombros en (±0.2, 0.41), base del cuello en y=0.5.
  const frontZ = (y) => (y < 0.2 ? -0.11 - (y - 0.1) * 0.08 : y < 0.36 ? -0.119 - (y - 0.2) * 0.03 : -0.124 + (y - 0.36) * 0.2);
  const torso = [
    paint(loft([
      [-0.16, 0.17, 0.12, 0, 0.004], [-0.09, 0.164, 0.114, 0, 0.002], [-0.02, 0.153, 0.106], [0.06, 0.156, 0.108], [0.16, 0.166, 0.113, 0, -0.003], [0.26, 0.18, 0.118, 0, -0.006],
      [0.34, 0.188, 0.118, 0, -0.006], [0.39, 0.186, 0.112, 0, -0.002], [0.43, 0.165, 0.1, 0, 0.005],
      [0.46, 0.115, 0.082, 0, 0.008], [0.48, 0.07, 0.06, 0, 0.005],
    ], 12, 2.5), c.jacket),
    paint(loft([[0.455, 0.088, 0.078, 0, 0.004], [0.515, 0.074, 0.068, 0, 0.008]], 10, 2), c.jacketDark), // cuello
    P(sph(0.074, 8, 5), c.jacket, 0.19, 0.405, 0.0), P(sph(0.074, 8, 5), c.jacket, -0.19, 0.405, 0.0),     // hombros
  ];
  // cinto de cartucheras sobre la chaqueta, con hebilla y bolsas
  torso.push(
    paint(loft([[-0.03, 0.162, 0.114], [0.035, 0.16, 0.112]], 12, 2.4), c.web),
    flat(P(box(0.05, 0.042, 0.012), BRASS, 0, 0.003, -0.117)),
    P(box(0.05, 0.062, 0.034), c.web, 0.05, 0.0, -0.127), P(box(0.05, 0.062, 0.034), c.web, -0.05, 0.0, -0.127),
    P(box(0.05, 0.062, 0.034), c.web, 0.108, 0.0, -0.103, 0, 0.45), P(box(0.05, 0.062, 0.034), c.web, -0.108, 0.0, -0.103, 0, -0.45),
    P(box(0.052, 0.014, 0.038), c.webDark, 0.05, 0.032, -0.128), P(box(0.052, 0.014, 0.038), c.webDark, -0.05, 0.032, -0.128),
  );
  for (const y of [0.13, 0.21, 0.29, 0.37]) torso.push(flat(P(box(0.014, 0.014, 0.006), BRASS, 0, y, frontZ(y) - 0.003)));
  for (const s of [-1, 1]) {
    torso.push(
      P(box(0.075, 0.085, 0.016), c.jacket, s * 0.085, 0.31, -0.112, 0, s * 0.35),            // bolsillos de pecho
      P(box(0.08, 0.03, 0.02), c.jacketDark, s * 0.085, 0.348, -0.114, 0, s * 0.35),
      P(box(0.08, 0.085, 0.016), c.jacket, s * 0.095, -0.09, -0.104, 0, s * 0.5),             // bolsillos bajos (faldón)
      P(box(0.084, 0.026, 0.02), c.jacketDark, s * 0.095, -0.05, -0.106, 0, s * 0.5),
      // tirantes en Y del correaje: delante, sobre el hombro y por detrás
      beam([s * 0.07, 0.03, -0.116], [s * 0.078, 0.3, -0.127], 0.034, 0.012, c.web),
      beam([s * 0.078, 0.3, -0.127], [s * 0.105, 0.45, -0.07], 0.034, 0.012, c.web),
      beam([s * 0.105, 0.45, -0.07], [s * 0.1, 0.472, 0.02], 0.034, 0.012, c.web),
      beam([s * 0.1, 0.472, 0.02], [s * 0.07, 0.4, 0.115], 0.034, 0.012, c.web),
      flat(P(box(0.02, 0.016, 0.014), BRASS, s * 0.072, 0.2, -0.125)),
      // tiras de la mochila
      P(box(0.024, 0.2, 0.01), c.webDark, s * 0.06, 0.3, 0.214),
    );
  }
  torso.push(
    // mochila (macuto) con solapa y manta enrollada encima
    paint(loft([[0.17, 0.122, 0.048, 0, 0.163], [0.2, 0.128, 0.052, 0, 0.165], [0.38, 0.126, 0.052, 0, 0.165], [0.41, 0.118, 0.046, 0, 0.163]], 8, 4), c.pack),
    P(box(0.256, 0.1, 0.108), c.webDark, 0, 0.365, 0.166),
    P(cyl(0.05, 0.05, 0.34, 8), c.bedroll, 0, 0.46, 0.15, 0, 0, Math.PI / 2),
    P(cyl(0.053, 0.053, 0.022, 8), LEATHER, 0.1, 0.46, 0.15, 0, 0, Math.PI / 2),
    P(cyl(0.053, 0.053, 0.022, 8), LEATHER, -0.1, 0.46, 0.15, 0, 0, Math.PI / 2),
    // pala de trinchera bajo la mochila
    P(box(0.13, 0.14, 0.03), c.webDark, 0, 0.08, 0.13),
    P(cyl(0.012, 0.012, 0.14, 6), LEATHER, 0, 0.0, 0.135),
  );
  g[PART.TORSO] = merge(torso);

  // CASCO (hueso cabeza; origen = base del cuello). Se inclina un poco hacia atrás para dejar ver los ojos.
  const helm = (geo) => geo.applyMatrix4(_m.compose(_p.set(0, -0.012, 0.006), _q.setFromEuler(_e.set(0.05, 0, 0)), _s.set(1, 1, 1.12)));
  const shell = [[0.0, 0.262], [0.045, 0.259], [0.08, 0.25], [0.105, 0.234], [0.122, 0.212], [0.131, 0.19], [0.135, 0.17],
    [0.137, 0.155], [0.142, 0.146], [0.152, 0.142], [0.157, 0.139], [0.152, 0.134], [0.132, 0.138]];
  // forro interior (perfil invertido y algo menor): el casco se ve bien también desde abajo
  const liner = [shell[0], shell[2], shell[4], shell[6], shell[8]].map(([r, y]) => [Math.max(0, r - 0.007), y - 0.004]);
  g[PART.HELMET] = merge([
    helm(lathe(shell.slice().reverse(), 14, c.helmet)),
    helm(lathe(liner, 12, '#2a2620')),
    helm(lathe([[0.1378, 0.168], [0.1372, 0.178], [0.136, 0.186]], 14, c.accent)),       // cinta del bando
    beam([0.124, 0.15, 0.005], [0.072, 0.05, -0.035], 0.014, 0.006, LEATHER, [0, 0, 1]), // barboquejo
    beam([-0.124, 0.15, 0.005], [-0.072, 0.05, -0.035], 0.014, 0.006, LEATHER, [0, 0, 1]),
    P(box(0.15, 0.012, 0.022), LEATHER, 0, 0.042, -0.04, -0.35),
  ]);

  // BRAZOS (cuelgan hacia -Y desde el hombro). Brazalete del bando en ambos brazos.
  const upper = () => merge([
    paint(loft([[0.05, 0.062, 0.064], [0.0, 0.072, 0.07], [-0.08, 0.066, 0.066], [-0.18, 0.06, 0.06], [-0.27, 0.052, 0.054], [-0.315, 0.046, 0.048]], 10, 2.2), c.jacket),
    paint(loft([[-0.095, 0.0675, 0.0675], [-0.15, 0.0645, 0.0645]], 10, 2), c.accent),
  ]);
  g[PART.UARM_L] = upper();
  g[PART.UARM_R] = upper();
  const fore = () => merge([
    P(sph(0.052, 8, 5), c.jacket, 0, 0, 0),
    paint(loft([[0.03, 0.05, 0.052], [-0.03, 0.054, 0.054], [-0.12, 0.05, 0.049], [-0.2, 0.044, 0.043], [-0.24, 0.047, 0.046]], 10, 2.2), c.jacket),
    flat(paint(loft([[-0.225, 0.029, 0.027], [-0.262, 0.029, 0.026]], 6, 2), HAND)),                    // muñeca
    flat(paint(loft([[-0.255, 0.035, 0.026], [-0.285, 0.042, 0.032], [-0.32, 0.039, 0.032], [-0.342, 0.022, 0.022]], 8, 2.6), HAND)), // puño
    flat(P(new THREE.CapsuleGeometry(0.012, 0.035, 2, 6), HAND, 0.036, -0.285, -0.014, 0.4, 0, 0.35)),         // pulgar
  ]);
  g[PART.FARM_L] = fore();
  g[PART.FARM_R] = fore();

  // PIERNAS
  const thigh = () => paint(loft([[0.075, 0.084, 0.094], [0.0, 0.09, 0.098], [-0.1, 0.088, 0.094, 0, -0.004], [-0.22, 0.079, 0.085, 0, -0.004], [-0.34, 0.068, 0.073], [-0.45, 0.058, 0.062]], 10, 2.2), c.pants);
  g[PART.THIGH_L] = thigh();
  g[PART.THIGH_R] = thigh();
  const shin = (s) => merge([
    P(sph(0.064, 8, 5), c.pants, 0, 0, -0.004),
    paint(loft([[0.03, 0.064, 0.068], [-0.06, 0.062, 0.066], [-0.18, 0.058, 0.061], [-0.25, 0.056, 0.058]], 10, 2.2), c.pants),
    paint(loft([[-0.22, 0.061, 0.064], [-0.3, 0.057, 0.059], [-0.4, 0.054, 0.056], [-0.44, 0.057, 0.06]], 10, 2.2), c.gaiter), // polaina
    P(box(0.012, 0.17, 0.02), c.webDark, s * 0.056, -0.33, -0.012),
    flat(P(box(0.016, 0.012, 0.012), METAL, s * 0.06, -0.27, -0.02)), flat(P(box(0.016, 0.012, 0.012), METAL, s * 0.058, -0.37, -0.02)),
  ]);
  g[PART.SHIN_L] = shin(-1);
  g[PART.SHIN_R] = shin(1);
  // PIES (origen = tobillo; el suelo queda en y = -0.07; puntera hacia -Z)
  const foot = () => {
    const bootBody = loft([[-0.075, 0.034, 0.034, 0, -0.035], [-0.055, 0.045, 0.044, 0, -0.03], [0.0, 0.048, 0.045, 0, -0.03],
      [0.07, 0.05, 0.035, 0, -0.04], [0.13, 0.048, 0.029, 0, -0.045], [0.18, 0.038, 0.023, 0, -0.05], [0.205, 0.02, 0.014, 0, -0.055]], 10, 2.6);
    bootBody.rotateX(-Math.PI / 2);
    return merge([
      flat(paint(loft([[0.045, 0.054, 0.058], [-0.035, 0.052, 0.058]], 8, 2), BOOT)),
      flat(paint(bootBody, BOOT)),
      flat(P(box(0.098, 0.016, 0.27), SOLE, 0, -0.064, -0.062)),
    ]);
  };
  g[PART.FOOT_L] = foot();
  g[PART.FOOT_R] = foot();

  // CABEZA (piel; el tono lo pone instanceColor). Cara hacia -Z; centro de la cabeza en y≈0.12.
  g[PART.HEAD] = merge([
    paint(loft([[-0.03, 0.05, 0.052, 0, 0.006], [0.07, 0.047, 0.05, 0, 0.006]], 8, 2), SKIN),              // cuello
    paint(loft([
      [0.032, 0.026, 0.026, 0, -0.05], [0.048, 0.05, 0.052, 0, -0.032], [0.075, 0.066, 0.075, 0, -0.012],
      [0.105, 0.074, 0.088, 0, -0.004], [0.135, 0.08, 0.097], [0.165, 0.083, 0.1, 0, 0.003],
      [0.195, 0.078, 0.095, 0, 0.005], [0.22, 0.062, 0.078, 0, 0.006], [0.238, 0.034, 0.045, 0, 0.006], [0.244, 0.012, 0.015, 0, 0.006],
    ], 12, 2.2), SKIN),
    P(box(0.022, 0.045, 0.03), SKIN, 0, 0.116, -0.098, -0.28),                                            // nariz
    P(sph(0.011, 6, 4), SKIN, 0, 0.098, -0.108),
    P(box(0.11, 0.016, 0.02), SKIN, 0, 0.147, -0.092),                                                     // arco de las cejas
    P(box(0.018, 0.012, 0.008), DARK, 0.032, 0.132, -0.091), P(box(0.018, 0.012, 0.008), DARK, -0.032, 0.132, -0.091),     // ojos
    P(box(0.034, 0.008, 0.01), HAIR, 0.033, 0.153, -0.101, 0, 0, -0.08), P(box(0.034, 0.008, 0.01), HAIR, -0.033, 0.153, -0.101, 0, 0, 0.08),
    P(box(0.036, 0.006, 0.01), '#6b3f35', 0, 0.078, -0.09),                                                // boca
    P(sph(0.028, 6, 4), SKIN, 0.082, 0.128, 0.008, 0, 0, 0, 0.35, 1, 0.7), P(sph(0.028, 6, 4), SKIN, -0.082, 0.128, 0.008, 0, 0, 0, 0.35, 1, 0.7),
    P(sph(0.086, 10, 6), HAIR, 0, 0.17, 0.02, 0, 0, 0, 1.0, 0.8, 1.06),                                   // pelo (nuca y sienes)
  ]);

  // FUSIL (origen = empuñadura, cañón hacia -Z)
  g[PART.RIFLE] = buildRifle(c);
  return g;
}

/** Tela neutra (se tiñe con el color por vértice) + mapa de normales de trama y arrugas. Esquina lisa reservada. */
function makeFabricTextures(seed) {
  const S = 256, rnd = mulberry32(seed);
  const h = new Float32Array(S * S);
  // arrugas: ondas suaves estiradas + trama
  const waves = [];
  for (let k = 0; k < 7; k++) waves.push([rnd() * 6.28, 2 + Math.floor(rnd() * 4), Math.floor(rnd() * 3) - 1, rnd() * 6.28]);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S;
    let w = 0;
    for (const [ph, fx, fy, ph2] of waves) w += Math.sin((u * fx + v * (fy * 2 + 1)) * 6.2832 + ph + 0.6 * Math.sin(v * 12.566 + ph2));
    const weave = ((x >> 1) + (y >> 1)) & 1 ? 0.5 : -0.5;
    h[y * S + x] = w * 0.12 + weave * 0.06 + (rnd() - 0.5) * 0.05;
  }
  const cvA = document.createElement('canvas'), cvN = document.createElement('canvas');
  cvA.width = cvA.height = cvN.width = cvN.height = S;
  const ga = cvA.getContext('2d'), gn = cvN.getContext('2d');
  const ia = ga.createImageData(S, S), inn = gn.createImageData(S, S);
  // manchas de desgaste muy suaves
  const blot = [];
  for (let k = 0; k < 14; k++) blot.push([rnd() * S, rnd() * S, 18 + rnd() * 40, (rnd() - 0.5) * 30]);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x, o = i * 4;
    const smooth = x < 14 && y < 14;
    let a = 214 + h[i] * 60;
    for (const [bx, by, br, bv] of blot) {
      const dx = Math.min(Math.abs(x - bx), S - Math.abs(x - bx)), dy = Math.min(Math.abs(y - by), S - Math.abs(y - by));
      const d2 = (dx * dx + dy * dy) / (br * br);
      if (d2 < 1) a += bv * (1 - d2) * (1 - d2);
    }
    if (smooth) a = 232;
    ia.data[o] = ia.data[o + 1] = ia.data[o + 2] = Math.max(0, Math.min(255, a)); ia.data[o + 3] = 255;
    const hx = h[y * S + ((x + 1) % S)] - h[y * S + ((x + S - 1) % S)];
    const hy = h[((y + 1) % S) * S + x] - h[((y + S - 1) % S) * S + x];
    let nx = -hx * 2.2, ny = -hy * 2.2, nz = 1;
    if (smooth) { nx = 0; ny = 0; }
    const l = Math.hypot(nx, ny, nz);
    inn.data[o] = (nx / l * 0.5 + 0.5) * 255; inn.data[o + 1] = (ny / l * 0.5 + 0.5) * 255; inn.data[o + 2] = (nz / l * 0.5 + 0.5) * 255; inn.data[o + 3] = 255;
  }
  ga.putImageData(ia, 0, 0); gn.putImageData(inn, 0, 0);
  const map = new THREE.CanvasTexture(cvA), normal = new THREE.CanvasTexture(cvN);
  map.colorSpace = THREE.SRGBColorSpace;
  for (const t of [map, normal]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; }
  return { map, normal };
}

let _assets = null;

/** Geometrías y materiales compartidos (se crean una sola vez). */
export function getSoldierAssets() {
  if (_assets) return _assets;
  let fab = null;
  try { fab = makeFabricTextures(7781); } catch { fab = null; }
  const cloth = new THREE.MeshStandardMaterial({
    vertexColors: true, map: fab?.map || null, normalMap: fab?.normal || null, roughness: 0.9, metalness: 0.0,
  });
  if (fab) cloth.normalScale.set(0.7, 0.7);
  const skin = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.0 });
  const gun = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.3 });
  cloth.name = 'ai-cloth'; skin.name = 'ai-skin'; gun.name = 'ai-gun';
  const materialFor = (part) => (part === PART.HEAD ? skin : part === PART.RIFLE ? gun : cloth);
  _assets = {
    geometries: { blue: buildTeamGeometries('blue'), red: buildTeamGeometries('red') },
    materials: { cloth, skin, gun },
    materialFor,
  };
  return _assets;
}

// ───────────────────────── Figuras estáticas (ocupantes de vehículos) ─────────────────────────
const _figCache = new Map();
/**
 * Soldado en pose fija fusionado en ≤3 mallas (tela, piel, metal), para los ocupantes de los vehículos.
 * kind 'driver': sentado (origen = asiento, cadera a 0.12 m). kind 'gunner': de pie tras la ametralladora
 * (origen desplazado para que el centro de la cabeza quede en (0, 0.06, 0.6), como las figuras antiguas).
 */
export function buildFigure(team, kind = 'driver', skinHex = 0xc68e64) {
  const key = `${team}|${kind}|${skinHex}`;
  let geos = _figCache.get(key);
  if (!geos) {
    const A = getSoldierAssets();
    const rig = new SoldierRig();
    const a = {
      crouch: 0, aim: kind === 'gunner' ? 1 : 0.3, speed: 0, run: 0, moveF: 1, moveS: 0, phase: 0, pitch: 0, reload: -1,
      flinch: 0, flinchSide: 1, headYaw: 0, twist: 0, lean: 0, kick: 0, deathT: -1, crumple: 0, fallAngle: 0,
      fallAxis: new THREE.Vector3(1, 0, 0), kneel: 0, breath: 0, throwT: -1,
    };
    rig.pose(new THREE.Vector3(), 0, a);
    if (kind === 'driver') {
      rig.thighL.rotation.set(1.45, 0, 0.12); rig.thighR.rotation.set(1.45, 0, -0.12);
      rig.shinL.rotation.set(-1.35, 0, 0); rig.shinR.rotation.set(-1.35, 0, 0);
      rig.footL.rotation.set(-0.1, 0, 0); rig.footR.rotation.set(-0.1, 0, 0);
      rig.root.updateMatrixWorld(true);
    }
    const ref = new THREE.Vector3();
    if (kind === 'driver') ref.setFromMatrixPosition(rig.hips.matrixWorld).sub(_p.set(0, 0.12, 0));
    else rig.getHeadCenter(ref).sub(_p.set(0, 0.06, 0.6));
    const tone = new THREE.Color(skinHex);
    const buckets = { cloth: [], skin: [], gun: [] };
    for (let p = 0; p < PART_COUNT; p++) {
      if (p === PART.RIFLE) continue;
      const g = A.geometries[team][p].clone().applyMatrix4(rig.parts[p].matrixWorld).translate(-ref.x, -ref.y, -ref.z);
      if (p === PART.HEAD) {
        const c = g.attributes.color;
        for (let i = 0; i < c.count; i++) c.setXYZ(i, c.getX(i) * tone.r, c.getY(i) * tone.g, c.getZ(i) * tone.b);
        buckets.skin.push(g);
      } else buckets.cloth.push(g);
    }
    geos = {};
    for (const k in buckets) if (buckets[k].length) geos[k] = mergeGeometries(buckets[k], false);
    _figCache.set(key, geos);
  }
  const A = getSoldierAssets();
  const grp = new THREE.Group();
  for (const k in geos) {
    const m = new THREE.Mesh(geos[k], A.materials[k]);
    m.castShadow = true; m.receiveShadow = true;
    grp.add(m);
  }
  return grp;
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
const _poleThrow = new THREE.Vector3(1, 0.2, 0.4);

const AIM_POS = new THREE.Vector3(0.07, 0.43, -0.22);
const LOW_POS = new THREE.Vector3(0.07, 0.24, -0.25);
const PORT_POS = new THREE.Vector3(0.0, 0.31, -0.24);
const RELOAD_POS = new THREE.Vector3(0.05, 0.3, -0.26);
const POUCH_POS = new THREE.Vector3(-0.05, 0.2, -0.2);
const THROW_RIFLE = new THREE.Vector3(-0.1, 0.2, -0.2);
const THROW_BACK = new THREE.Vector3(0.24, 0.6, 0.16);
const THROW_OUT = new THREE.Vector3(0.12, 0.52, -0.46);
const SHOULDER_L = new THREE.Vector3(-DIM.shoulderX, DIM.shoulderY, 0);
const SHOULDER_R = new THREE.Vector3(DIM.shoulderX, DIM.shoulderY, 0);

// Rodilla en tierra (agachado y quieto): pierna izquierda adelantada, rodilla derecha en el suelo
const KNEEL = { tL: 1.6, kL: 1.6, fL: 0.0, tR: 0.12, kR: 1.72, fR: 0.4, hipY: 0.5 };

function lerp(a, b, t) { return a + (b - a) * t; }
const smooth01 = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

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
    this.footL = O(); this.footR = O();
    this.rifle = O();
    this.helmet = this.head; // el casco comparte hueso con la cabeza

    this.root.add(this.body);
    this.body.add(this.hips);
    this.hips.add(this.thighL, this.thighR, this.spine);
    this.thighL.position.set(-DIM.hipX, 0, 0);
    this.thighR.position.set(DIM.hipX, 0, 0);
    this.thighL.add(this.shinL); this.thighR.add(this.shinR);
    this.shinL.position.y = -DIM.thigh; this.shinR.position.y = -DIM.thigh;
    this.shinL.add(this.footL); this.shinR.add(this.footR);
    this.footL.position.y = -DIM.shin; this.footR.position.y = -DIM.shin;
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
      this.thighL, this.thighR, this.shinL, this.shinR, this.head, this.rifle, this.footL, this.footR,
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
    const kn = dead ? 0 : (a.kneel || 0);

    // ── Piernas: zancada, apoyo del pie (talón/puntera) y rodilla en tierra ──
    const moving = dead ? 0 : 1;
    const amp = Math.min(0.78, a.speed * 0.165) * (1 - 0.45 * c) * moving;
    const sinP = Math.sin(a.phase), cosP = Math.cos(a.phase);
    const fwd = a.moveF, side = a.moveS;
    const ct = 1.2 * c + 0.75 * crumple, ck = 2.05 * c + 1.5 * crumple;
    const swing = amp * sinP;
    let tL = ct + swing * fwd, tR = ct - swing * fwd;
    let kL = ck + amp * (0.12 + 1.15 * Math.max(0, cosP)) + 0.04;
    let kR = ck + amp * (0.12 + 1.15 * Math.max(0, -cosP)) + 0.04;
    const sgn = fwd >= 0 ? 1 : -1;
    let fL = kL - tL + amp * (0.3 * Math.max(0, sinP * sgn) - 0.55 * Math.max(0, -sinP * sgn) * Math.max(0, cosP));
    let fR = kR - tR + amp * (0.3 * Math.max(0, -sinP * sgn) - 0.55 * Math.max(0, sinP * sgn) * Math.max(0, -cosP));
    if (kn > 0) {
      tL = lerp(tL, KNEEL.tL, kn); kL = lerp(kL, KNEEL.kL, kn); fL = lerp(fL, KNEEL.fL, kn);
      tR = lerp(tR, KNEEL.tR, kn); kR = lerp(kR, KNEEL.kR, kn); fR = lerp(fR, KNEEL.fR, kn);
    }
    this.thighL.rotation.set(tL, 0, (swing * side * 0.45 + 0.035 + 0.25 * crumple) * (1 - kn) + kn * 0.06);
    this.thighR.rotation.set(tR, 0, (-swing * side * 0.45 - 0.035 - 0.15 * crumple) * (1 - kn) - kn * 0.04);
    this.shinL.rotation.set(-kL, 0, 0);
    this.shinR.rotation.set(-kR, 0, 0);
    this.footL.rotation.set(fL, 0, 0);
    this.footR.rotation.set(fR, 0, 0);

    // Altura de cadera = pierna de apoyo más larga (o la de rodilla en tierra)
    const hL = legHeight(tL, kL), hR = legHeight(tR, kR);
    const runBob = a.run * Math.abs(sinP) * 0.035;
    this.hips.position.y = lerp(Math.max(hL, hR) - 0.012 + runBob, KNEEL.hipY, kn);
    this.hips.position.z = lerp(c * 0.1, 0.06, kn);
    this.hips.rotation.set(0, swing * 0.18 * fwd + kn * 0.18, -cosP * 0.045 * amp);

    // ── Columna: inclinación, contrarrotación de la zancada, respiración ──
    const lean = (0.24 * a.run + 0.3 * c * (1 - 0.4 * aim) + 0.5 * crumple) * (1 - 0.7 * kn) + kn * 0.08;
    const breath = Math.sin(a.breath || 0) * 0.014 * (1 - Math.min(1, amp * 2));
    // lanzamiento de granada: torsión (atrás al armar, adelante al soltar)
    const th = a.throwT >= 0 ? a.throwT : -1;
    let throwTwist = 0, throwW = 0;
    if (th >= 0) {
      throwW = th < 0.15 ? th / 0.15 : th > 0.8 ? (1 - th) / 0.2 : 1;
      throwTwist = th < 0.35 ? -0.45 * smooth01(th / 0.35) : th < 0.6 ? lerp(-0.45, 0.4, smooth01((th - 0.35) / 0.25)) : lerp(0.4, 0, smooth01((th - 0.6) / 0.4));
    }
    this.spine.rotation.set(
      a.pitch * 0.55 * aim - lean - a.flinch * 0.25 + breath + (th >= 0 && th > 0.35 && th < 0.7 ? -0.18 * throwW : 0),
      -swing * 0.14 * fwd + a.flinch * a.flinchSide * 0.3 + a.twist + throwTwist - kn * 0.18,
      a.flinch * a.flinchSide * 0.15 + a.lean + cosP * 0.04 * amp,
    );

    // ── Cabeza (compensa la columna para mantener la mirada) ──
    this.head.rotation.set(
      a.pitch * (1 - 0.55 * aim) + lean * 0.85 - 0.07 * aim + (dead ? 0.5 * crumple : 0) - breath * 0.5,
      a.headYaw - throwTwist * 0.6,
      0.1 * aim - cosP * 0.05 * amp,
    );

    // ── Fusil: bajo (alerta) ↔ en diagonal (carrera) ↔ encarado ──
    const r = a.reload; // -1 o 0..1
    const rw = r >= 0 ? Math.min(1, Math.sin(Math.PI * Math.min(1, r)) * 2.2) : 0;
    const rf = this.rifle;
    const port = a.run * (1 - aim) * (1 - throwW);
    rf.position.lerpVectors(LOW_POS, PORT_POS, port);
    rf.position.lerp(AIM_POS, aim * (1 - throwW));
    if (rw > 0) rf.position.lerp(RELOAD_POS, rw);
    if (throwW > 0) rf.position.lerp(THROW_RIFLE, throwW);
    let rx = lerp(lerp(-0.55 + lean * 0.6, 0.62, port), a.pitch * 0.45 + lean, aim * (1 - throwW));
    let ry = lerp(lerp(0.55, 0.85, port), 0.0, aim * (1 - throwW));
    let rz = lerp(lerp(0.35, 0.75, port), 0.0, aim * (1 - throwW));
    if (rw > 0) { rx = lerp(rx, 0.3, rw); ry = lerp(ry, 0.25, rw); rz = lerp(rz, -0.55, rw); }
    if (throwW > 0) { rx = lerp(rx, -0.7, throwW); ry = lerp(ry, 0.3, throwW); rz = lerp(rz, 0.5, throwW); }
    if (dead) { rx += crumple * 0.6; rz += crumple * 0.8; }
    rx += a.kick * 0.07;
    rf.position.z += a.kick * 0.035;
    // balanceo con los pasos
    rf.position.y += Math.sin(a.phase * 2) * 0.009 * amp;
    rf.position.x += sinP * 0.007 * amp;
    rf.rotation.set(rx, ry, rz);
    rf.updateMatrix();

    // ── IK de brazos (en espacio de la columna) ──
    _tR.copy(RIFLE_PTS.rightGrip).applyMatrix4(rf.matrix);
    _tL.copy(RIFLE_PTS.leftGrip).applyMatrix4(rf.matrix);
    if (rw > 0) {
      // mano izquierda: cargador → bolsillo del correaje → cargador → guardamanos
      _tmp.copy(RIFLE_PTS.mag).applyMatrix4(rf.matrix);
      let hand;
      if (r < 0.15) hand = r / 0.15;
      else if (r < 0.45) hand = 1 + (r - 0.15) / 0.3;
      else if (r < 0.75) hand = 2 - (r - 0.45) / 0.3;
      else hand = 1 - (r - 0.75) / 0.25;
      if (hand <= 1) _tL.lerp(_tmp, hand);
      else _tL.copy(_tmp).lerp(POUCH_POS, hand - 1);
    }
    let poleR = _poleR;
    if (throwW > 0) {
      // mano derecha: armar detrás de la cabeza → soltar adelante → volver a la empuñadura
      if (th < 0.35) _tmp.copy(_tR).lerp(THROW_BACK, smooth01(th / 0.35));
      else if (th < 0.6) _tmp.copy(THROW_BACK).lerp(THROW_OUT, smooth01((th - 0.35) / 0.25));
      else _tmp.copy(THROW_OUT).lerp(_tR, smooth01((th - 0.6) / 0.4));
      _tR.copy(_tmp);
      poleR = _poleThrow;
      // la mano izquierda sujeta el fusil por el guardamanos (ya está en _tL)
    }
    solveArm(this.uarmR, this.farmR, SHOULDER_R, _tR, poleR);
    solveArm(this.uarmL, this.farmL, SHOULDER_L, _tL, _poleL);

    // ── Raíz y caída (caída simple, si no hay ragdoll) ──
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
