// Atrezo militar y civil: sacos terreros, cajas, barriles, barreras, erizos, tiendas, torres de vigilancia, vallas,
// postes, rocas, balas de heno y vehículos destruidos. Todo instanciado o fusionado.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../core/noise.js';
import { aabbFor } from './instancing.js';
import { addBox } from './structures.js';

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3();

function clean(g) {
  const out = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(out.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') out.deleteAttribute(k);
  if (!out.attributes.uv) out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(out.attributes.position.count * 2), 2));
  return out;
}
export function xform(g, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _e.set(rx, ry, rz, 'YXZ'); _q.setFromEuler(_e);
  _m.compose(_v.set(x, y, z), _q, _s.set(sx, sy, sz));
  const c = clean(g.clone()); c.applyMatrix4(_m); return c;
}
export function merge(parts) { return mergeGeometries(parts.map(clean), false); }

// ───────────── Plantillas de geometría ─────────────
function makeSandbagWall(rows, bagsPerRow = 4, seed = 5) {
  const rand = mulberry32(seed);
  const parts = [];
  const bw = 0.5, bh = 0.2, bd = 0.3;
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * 0.25;
    for (let layer = 0; layer < 2; layer++) {
      for (let i = 0; i < bagsPerRow; i++) {
        const g = new THREE.BoxGeometry(bw * 0.97, bh, bd * 0.97, 2, 1, 1);
        const p = g.attributes.position, n = g.attributes.normal;
        const hx = bw * 0.485, hy = bh / 2, hz = bd * 0.485;
        for (let k = 0; k < p.count; k++) {
          const qx = p.getX(k) / hx, qy = p.getY(k) / hy, qz = p.getZ(k) / hz;
          const rr = Math.sqrt(qx * qx + qy * qy + qz * qz) / 1.732;
          const sc = 1 - 0.28 * rr * rr;
          p.setXYZ(k, p.getX(k) * sc, p.getY(k) * (sc + 0.12), p.getZ(k) * sc);
          // el centro del saco se abulta
          p.setY(k, p.getY(k) + (1 - Math.abs(qx)) * (1 - Math.abs(qz)) * Math.sign(qy) * 0.03);
          const nv = new THREE.Vector3(qx / hx, qy / hy, qz / hz).normalize();
          n.setXYZ(k, nv.x, nv.y, nv.z);
        }
        const x = -bagsPerRow * bw / 2 + bw / 2 + i * bw + off + (rand() - 0.5) * 0.03;
        const y = bh / 2 + r * bh * 0.95;
        const z = (layer - 0.5) * (bd * 0.98) + (rand() - 0.5) * 0.02;
        parts.push(xform(g, x, y, z, (rand() - 0.5) * 0.08, (rand() - 0.5) * 0.12, (rand() - 0.5) * 0.06));
      }
    }
  }
  const g = merge(parts);
  g.computeBoundingBox();
  return g;
}

function makeBarrierGeo() {
  const shape = new THREE.Shape();
  shape.moveTo(-0.4, 0); shape.lineTo(0.4, 0); shape.lineTo(0.4, 0.22); shape.lineTo(0.17, 0.62); shape.lineTo(0.12, 0.82);
  shape.lineTo(-0.12, 0.82); shape.lineTo(-0.17, 0.62); shape.lineTo(-0.4, 0.22); shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth: 3, bevelEnabled: false });
  g.translate(0, 0, -1.5); g.rotateY(Math.PI / 2);
  const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 0.4, uv.getY(i) * 0.4);
  return g;
}

function makeHedgehogGeo() {
  const bar = new THREE.BoxGeometry(0.1, 1.5, 0.1);
  return merge([
    xform(bar, 0, 0.55, 0, 0, 0, Math.PI / 4),
    xform(bar, 0, 0.55, 0, Math.PI / 4, 0, 0),
    xform(bar, 0, 0.55, 0, 0, 0, -Math.PI / 4, 1, 1, 1),
  ].concat([xform(bar, 0, 0.55, 0, 0, Math.PI / 2, Math.PI / 4)]));
}

function makeTentGeo() {
  // prisma 4 x 6 m, cumbrera 2.3 m, paredes laterales de 1.1 m
  const w = 2, l = 3, wh = 1.1, rh = 2.3;
  const v = [], uv = [];
  const tri = (a, b, c) => { v.push(...a, ...b, ...c); uv.push(0, 0, 1, 0, 0.5, 1); };
  const A = [-w, 0, -l], B = [w, 0, -l], C = [w, 0, l], D = [-w, 0, l];
  const A2 = [-w, wh, -l], B2 = [w, wh, -l], C2 = [w, wh, l], D2 = [-w, wh, l];
  const R0 = [0, rh, -l], R1 = [0, rh, l];
  const quad = (a, b, c, d) => { tri(a, b, c); tri(a, c, d); };
  quad(A, A2, D2, D); quad(C, C2, B2, B); // paredes laterales
  quad(A2, R0, R1, D2); quad(B2, C2, R1, R0); // faldones
  tri(A, B, B2); tri(A, B2, A2); tri(A2, B2, R0); // frente
  tri(C, D, D2); tri(C, D2, C2); tri(C2, D2, R1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

function makeFenceGeo() {
  const post = new THREE.BoxGeometry(0.1, 1.15, 0.1), rail = new THREE.BoxGeometry(2.4, 0.07, 0.04);
  return merge([xform(post, -1.15, 0.575, 0), xform(post, 1.15, 0.575, 0), xform(post, 0, 0.575, 0, 0, 0, 0, 0.8, 0.95, 0.8),
    xform(rail, 0, 0.35, 0.03), xform(rail, 0, 0.7, 0.03), xform(rail, 0, 1.0, 0.03, 0, 0, 0.03)]);
}

function makeRockGeo(seed) {
  const rand = mulberry32(seed);
  const g = new THREE.IcosahedronGeometry(1, 2);
  const p = g.attributes.position;
  const phase = [rand() * 10, rand() * 10, rand() * 10];
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = 0.78 + 0.22 * Math.sin(x * 2.3 + phase[0]) * Math.cos(z * 2.1 + phase[1]) + 0.12 * Math.sin(y * 3.7 + x * 1.9 + phase[2]);
    p.setXYZ(i, x * n * 1.1, (y < 0 ? y * 0.55 : y * 0.85) * n, z * n);
  }
  g.computeVertexNormals();
  const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 3, uv.getY(i) * 2);
  return g;
}

/** Seto de 2,4 m: matas abultadas fusionadas (el borde se solapa con el tramo vecino). */
function makeHedgeGeo(seed) {
  const rand = mulberry32(seed);
  const parts = [];
  for (let i = 0; i < 6; i++) {
    const g = new THREE.IcosahedronGeometry(1, 0);
    // normales esféricas (sombreado suave aunque la malla sea de 20 caras: barato en calidad baja)
    const p = g.attributes.position, nr = g.attributes.normal;
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k), y = p.getY(k), z = p.getZ(k), l = Math.hypot(x, y, z) || 1;
      nr.setXYZ(k, x / l, y / l, z / l);
    }
    const r = 0.62 + rand() * 0.2;
    parts.push(xform(g, -1.1 + i * 0.44 + (rand() - 0.5) * 0.12, 0.62 + rand() * 0.35, (rand() - 0.5) * 0.15, 0, rand() * 3, 0, r * 1.05, r * 1.25, r * 0.85));
  }
  const g = merge(parts);
  const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2.5, uv.getY(i) * 2.5);
  return g;
}

/** Carro de madera volcado de costado (largo en Z, apoyado en el suelo). */
function makeCartGeo() {
  const B = (w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) => xform(new THREE.BoxGeometry(w, h, d), x, y, z, rx, ry, rz);
  const P = [
    B(1.7, 0.1, 3.0, 0, 0.9, 0), B(0.08, 0.55, 3.0, -0.85, 1.22, 0), B(0.08, 0.55, 3.0, 0.85, 1.22, 0),
    B(1.7, 0.55, 0.08, 0, 1.22, -1.5), B(1.7, 0.45, 0.08, 0, 1.17, 1.5, 0.15),
    B(0.08, 0.08, 2.2, -0.45, 0.82, 2.4, -0.12), B(0.08, 0.08, 2.2, 0.45, 0.82, 2.4, -0.12),
    B(2.1, 0.12, 0.12, 0, 0.66, 0.2),
  ];
  for (const sx of [-1, 1]) {
    P.push(xform(new THREE.CylinderGeometry(0.66, 0.66, 0.1, 14), sx * 1.0, 0.66, 0.2, 0, 0, Math.PI / 2));
    P.push(xform(new THREE.CylinderGeometry(0.16, 0.16, 0.18, 8), sx * 1.0, 0.66, 0.2, 0, 0, Math.PI / 2));
  }
  const g = merge(P);
  // volcado sobre el costado izquierdo y apoyado en y=0
  g.rotateZ(Math.PI / 2 - 0.08);
  g.computeBoundingBox();
  const bb = g.boundingBox;
  g.translate(-(bb.min.x + bb.max.x) / 2, -bb.min.y, 0);
  return g;
}

/** Alambrada de 3 m: dos piquetes, tres hilos y una concertina en hélice. */
function makeWireGeo() {
  const P = [];
  for (const x of [-1.45, 1.45]) P.push(xform(new THREE.BoxGeometry(0.07, 1.05, 0.07), x, 0.5, 0, 0, 0, (x > 0 ? 1 : -1) * 0.06));
  for (const y of [0.3, 0.62, 0.92]) P.push(xform(new THREE.BoxGeometry(3.0, 0.016, 0.016), 0, y, 0));
  const pts = [];
  for (let i = 0; i <= 84; i++) {
    const t = i / 84, a = t * Math.PI * 2 * 7;
    pts.push(new THREE.Vector3(-1.5 + t * 3, 0.38 + Math.sin(a) * 0.36, Math.cos(a) * 0.38 + 0.05));
  }
  P.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 84, 0.014, 3, false));
  return merge(P);
}

/** Tronco caído de 7 m a lo largo de X con muñones de ramas y raigambre. */
function makeLogGeo() {
  const trunk = new THREE.CylinderGeometry(0.46, 0.58, 7, 10, 3);
  const p = trunk.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setX(i, p.getX(i) * (1 + 0.06 * Math.sin(y * 1.7))); }
  trunk.computeVertexNormals();
  const uv = trunk.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 3, uv.getY(i) * 5);
  const P = [xform(trunk, 0, 0.5, 0, 0, 0, Math.PI / 2)];
  P.push(xform(new THREE.CylinderGeometry(0.08, 0.16, 1.4, 6), 1.2, 1.0, 0.2, 0.5, 0, -0.4));
  P.push(xform(new THREE.CylinderGeometry(0.07, 0.13, 1.1, 6), -1.6, 0.7, -0.5, -0.9, 0, 0.3));
  P.push(xform(new THREE.CylinderGeometry(1.15, 0.85, 0.35, 9), -3.6, 0.75, 0, 0, 0, Math.PI / 2));
  return merge(P);
}

/** Contenedor de 20 pies (6,06 × 2,59 × 2,44) con chapa ondulada y puertas en +X; base en y=0. */
function makeContainerGeo() {
  const L = 6.06, H = 2.59, Wd = 2.44;
  const B = (w, h, d, x, y, z) => xform(new THREE.BoxGeometry(w, h, d), x, y, z);
  const P = [B(L - 0.1, H - 0.12, Wd - 0.08, 0, H / 2, 0)];
  for (let i = 0; i < 20; i++) {
    const x = -L / 2 + 0.3 + i * ((L - 0.6) / 19);
    for (const s of [-1, 1]) P.push(B(0.13, H - 0.3, 0.06, x, H / 2, s * (Wd / 2 - 0.02)));
  }
  for (const s of [-1, 1]) for (const yy of [0.06, H - 0.06]) P.push(B(L, 0.12, 0.1, 0, yy, s * (Wd / 2 - 0.05)));
  for (const s of [-1, 1]) for (const zz of [-1, 1]) P.push(B(0.14, H, 0.14, s * (L / 2 - 0.07), H / 2, zz * (Wd / 2 - 0.07)));
  for (const zz of [-0.75, -0.35, 0.35, 0.75]) P.push(B(0.05, H - 0.3, 0.05, L / 2 + 0.02, H / 2, zz));
  return merge(P);
}

// ───────────── Vehículos ─────────────
function vehicleParts(M, type) {
  const box = (w, h, d, x, y, z, mat, rx = 0, ry = 0, rz = 0) => ({ geo: xform(new THREE.BoxGeometry(w, h, d), x, y, z, rx, ry, rz), mat });
  const cyl = (rt, rb, h, x, y, z, mat, rx = 0, ry = 0, rz = 0, seg = 14) => ({ geo: xform(new THREE.CylinderGeometry(rt, rb, h, seg), x, y, z, rx, ry, rz), mat });
  const wheel = (x, y, z, r, wd) => cyl(r, r, wd, x, y, z, 'tire', 0, 0, Math.PI / 2, 14);
  const P = [];
  let cols = [], height = 2;
  if (type === 'tank') {
    P.push(box(2.0, 0.9, 6.8, 0, 1.0, 0, 'olive'));
    P.push(box(0.9, 0.95, 7.2, -1.55, 0.55, 0, 'dark'), box(0.9, 0.95, 7.2, 1.55, 0.55, 0, 'dark'));
    P.push(box(2.3, 0.35, 2.2, 0, 1.55, -2.2, 'olive', 0.25));
    P.push(cyl(1.25, 1.35, 0.7, 0.1, 1.95, 0.3, 'olive'));
    P.push(box(1.6, 0.5, 1.4, 0.1, 2.1, 0.9, 'olive'));
    P.push(cyl(0.11, 0.13, 4.2, 0.1, 2.05, 3.0, 'steel', Math.PI / 2 - 0.12, 0, 0, 10));
    P.push(cyl(0.3, 0.3, 0.2, -0.5, 2.4, 0.2, 'dark'));
    cols = [{ s: [3.9, 1.3, 7.2], o: [0, 0.65, 0] }, { s: [2.5, 0.8, 2.8], o: [0.1, 1.7, 0.4] }];
    height = 2.5;
  } else if (type === 'truck') {
    P.push(box(2.4, 0.4, 7.0, 0, 0.95, 0, 'dark'));
    P.push(box(2.3, 1.7, 2.0, 0, 1.95, 2.4, 'sand'));
    P.push(box(2.1, 0.7, 0.1, 0, 2.2, 3.42, 'glass'));
    P.push(box(2.5, 1.3, 4.5, 0, 1.9, -1.1, 'canvas'));
    P.push(box(2.55, 0.12, 4.6, 0, 1.2, -1.1, 'dark'));
    for (const z of [-2.7, -0.9, 2.4]) { P.push(wheel(-1.2, 0.55, z, 0.55, 0.38), wheel(1.2, 0.55, z, 0.55, 0.38)); }
    cols = [{ s: [2.5, 1.6, 2.2], o: [0, 1.7, 2.4] }, { s: [2.6, 1.7, 4.8], o: [0, 1.8, -1.1] }];
    height = 2.8;
  } else if (type === 'car') {
    P.push(box(1.85, 0.62, 4.3, 0, 0.7, 0, 'grey'));
    P.push(box(1.6, 0.58, 2.2, 0, 1.28, -0.25, 'grey'));
    P.push(box(1.5, 0.4, 0.06, 0, 1.3, 0.9, 'glass', -0.5));
    for (const z of [-1.35, 1.4]) { P.push(wheel(-0.9, 0.32, z, 0.32, 0.22), wheel(0.9, 0.32, z, 0.32, 0.22)); }
    cols = [{ s: [1.95, 1.0, 4.4], o: [0, 0.78, 0] }, { s: [1.7, 0.6, 2.2], o: [0, 1.4, -0.25] }];
    height = 1.6;
  } else { // apc
    P.push(box(2.8, 1.3, 6.4, 0, 1.15, 0, 'olive'));
    P.push(box(2.6, 0.5, 2.0, 0, 1.55, 3.3, 'olive', 0.55));
    P.push(box(2.0, 0.7, 2.2, 0, 2.05, -0.8, 'olive'));
    P.push(cyl(0.07, 0.07, 2.0, 0.4, 2.2, 0.8, 'steel', Math.PI / 2, 0, 0, 8));
    for (const z of [-2.2, -0.7, 0.8, 2.3]) { P.push(wheel(-1.45, 0.62, z, 0.62, 0.45), wheel(1.45, 0.62, z, 0.62, 0.45)); }
    cols = [{ s: [3.0, 1.7, 6.6], o: [0, 1.0, 0] }, { s: [2.2, 0.8, 2.4], o: [0, 2.1, -0.8] }];
    height = 2.5;
  }
  return { parts: P, cols, height };
}

export function createProps(W) {
  const { mats: M, rand } = W;
  const T = {};
  const lazy = (k, f) => (T[k] ??= f());
  const props = {};

  // ───── Sacos terreros ─────
  props.sandbagWall = (x, z, yaw, rows = 3, o = {}) => {
    const geo = lazy('sb' + rows, () => makeSandbagWall(rows, 4, 5 + rows));
    const b = W.batches.get('sandbag' + rows, geo, M.burlap, { name: 'sandbags' + rows });
    const y = W.H(x, z) - 0.04;
    const tint = [0xe2d6b8, 0xd0c4a0, 0xc2b690, 0xb8ab84][Math.floor(rand() * 4)];
    b.add({
      x, y, z, yaw, color: tint,
      collider: { size: [2.05, rows * 0.19 + 0.04, 0.62], cy: (rows * 0.19 + 0.04) / 2, material: 'sandbag', destructible: o.destructible ?? true, health: 45, cover: rows >= 4 ? 'high' : 'low' },
    });
  };
  /** Hilera de sacos a lo largo de un tramo recto (de a→b). */
  props.sandbagLine = (ax, az, bx, bz, rows = 3, o = {}) => {
    const len = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(len / 1.95));
    const yaw = Math.atan2(-(bz - az), bx - ax);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      props.sandbagWall(ax + (bx - ax) * t, az + (bz - az) * t, yaw, rows, o);
    }
  };

  // ───── Cajas y barriles ─────
  props.crate = (x, y, z, yaw = 0, size = 1, o = {}) => {
    const b = W.styleBatch('wood');
    const sx = size, sy = size * (0.7 + rand() * 0.25), sz = size * (0.8 + rand() * 0.3);
    b.add({ x, y: y + sy / 2, z, sx, sy, sz, yaw, color: [0xb9a07a, 0x8d7a58, 0x6e7258, 0x7e6a4a][Math.floor(rand() * 4)],
      collider: { material: 'wood', destructible: true, health: 35, cover: sy > 0.65 ? 'low' : null, userData: { burnable: true } } });
    return sy;
  };
  props.crateStack = (x, z, yaw = 0, n = 3) => {
    const y = W.H(x, z);
    let top = 0;
    for (let i = 0; i < n; i++) {
      const l = i === 0 ? 0 : 1;
      const ox = (i % 2) * 0.9 - 0.45 + (rand() - 0.5) * 0.15, oz = (rand() - 0.5) * 0.15;
      if (i < 2) props.crate(x + ox * Math.cos(yaw), y, z + ox * -Math.sin(yaw) + oz, yaw + (rand() - 0.5) * 0.2, 0.9);
      else props.crate(x, y + 0.7, z, yaw + 0.3, 0.8);
    }
  };
  const barrelGeo = () => lazy('barrel', () => { const g = new THREE.CylinderGeometry(0.28, 0.28, 0.9, 14); g.translate(0, 0.45, 0); return g; });
  props.barrel = (x, z, kind = 'red', upright = true) => {
    const mat = kind === 'red' ? M.barrelRed : kind === 'green' ? M.barrelGreen : M.barrelGrey;
    const b = W.batches.get('barrel' + kind, barrelGeo, mat, { name: 'barrels_' + kind });
    const y = W.H(x, z);
    b.add({ x, y, z, yaw: rand() * 6.28,
      collider: { size: [0.58, 0.9, 0.58], cy: 0.45, material: 'metal', destructible: true, health: 26, cover: 'low', userData: { explosive: kind !== 'grey' } } });
  };
  props.barrelCluster = (x, z, n = 4, kind) => {
    for (let i = 0; i < n; i++) {
      const a = rand() * 6.28, r = 0.4 + rand() * 1.1;
      props.barrel(x + Math.cos(a) * r, z + Math.sin(a) * r, kind || ['red', 'green', 'grey'][Math.floor(rand() * 3)]);
    }
  };

  // ───── Barreras, erizos, tiendas ─────
  props.barrier = (x, z, yaw) => {
    const b = W.batches.get('barrier', () => makeBarrierGeo(), M.concrete, { name: 'barriers' });
    b.add({ x, y: W.H(x, z) - 0.02, z, yaw, color: 0xd8d4ca, collider: { size: [3, 0.82, 0.8], cy: 0.41, material: 'concrete', destructible: true, health: 220, cover: 'low' } });
  };
  props.hedgehog = (x, z) => {
    const b = W.batches.get('hedgehog', () => makeHedgehogGeo(), M.steel, { name: 'hedgehogs' });
    b.add({ x, y: W.H(x, z), z, yaw: rand() * 6.28, collider: { size: [1.3, 1.2, 1.3], cy: 0.6, material: 'metal', destructible: false, cover: 'low' } });
  };
  props.tent = (x, z, yaw, sand = false) => {
    const b = W.batches.get('tent' + sand, () => makeTentGeo(), sand ? M.canvasSand : M.canvas, { name: 'tents' });
    const y = W.H(x, z) - 0.05;
    b.add({ x, y, z, yaw, collider: { size: [4.1, 1.8, 6.1], cy: 0.9, material: 'wood', destructible: true, health: 50 } });
    W.hf.markFootprint(x - 3, z - 3, x + 3, z + 3, 255, 0.4);
  };
  props.fence = (x, z, yaw) => {
    const b = W.batches.get('fence', () => makeFenceGeo(), M.wood, { name: 'fences' });
    b.add({ x, y: W.H(x, z) - 0.05, z, yaw, collider: { size: [2.4, 1.15, 0.14], cy: 0.575, material: 'wood', destructible: true, health: 22 } });
  };
  props.fenceLine = (ax, az, bx, bz, gapChance = 0.15) => {
    const len = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(len / 2.4));
    const yaw = Math.atan2(-(bz - az), bx - ax);
    for (let i = 0; i < n; i++) {
      if (rand() < gapChance) continue;
      const t = (i + 0.5) / n;
      props.fence(ax + (bx - ax) * t, az + (bz - az) * t, yaw + (rand() - 0.5) * 0.05);
    }
  };
  props.pole = (x, z, lean = 0) => {
    const b = W.batches.get('pole', () => merge([xform(new THREE.CylinderGeometry(0.11, 0.16, 8.5, 8), 0, 4.25, 0), xform(new THREE.BoxGeometry(2.2, 0.1, 0.12), 0, 8.0, 0), xform(new THREE.BoxGeometry(1.6, 0.1, 0.12), 0, 7.3, 0)]), M.wood, { name: 'poles' });
    b.add({ x, y: W.H(x, z) - 0.1, z, yaw: rand() * 3, pitch: lean * 0.1, roll: lean * 0.06, collider: { size: [0.36, 8, 0.36], cy: 4, material: 'wood', destructible: true, health: 55 } });
  };
  props.hay = (x, z, yaw = 0) => {
    const b = W.batches.get('hay', () => { const g = new THREE.CylinderGeometry(0.7, 0.7, 1.35, 14); g.rotateZ(Math.PI / 2); g.translate(0, 0.7, 0); return g; }, M.hay, { name: 'hay' });
    b.add({ x, y: W.H(x, z) - 0.05, z, yaw, color: [0xe8d9a8, 0xd8c690, 0xcdb878][Math.floor(rand() * 3)], collider: { size: [1.4, 1.4, 1.4], cy: 0.7, material: 'sandbag', destructible: true, health: 35, userData: { burnable: true } } });
  };
  props.rock = (x, z, s = 1, variant = 0) => {
    const b = W.batches.get('rock' + (variant % 3), () => makeRockGeo(100 + variant * 7), M.rock, { name: 'rocks' });
    const sy = s * (0.7 + rand() * 0.4);
    b.add({ x, y: W.H(x, z) - 0.15 * s, z, yaw: rand() * 6.28, sx: s * (1 + rand() * 0.4), sy, sz: s * (0.9 + rand() * 0.4), color: [0xffffff, 0xe6e0d6, 0xd0cfc8][Math.floor(rand() * 3)],
      collider: s > 0.9 ? { size: [s * 1.6, sy * 1.15, s * 1.6], cy: sy * 0.4, material: 'rock', destructible: false, cover: s > 1.3 ? 'high' : 'low' } : null });
  };
  props.rubbleBit = (x, z, s) => {
    const b = W.batches.get('rubble', W.boxGeo, M.rubble, { name: 'rubble', castShadow: true });
    const sx = s * (0.5 + rand()), sy = s * (0.3 + rand() * 0.5), sz = s * (0.5 + rand());
    b.add({ x, y: W.H(x, z) + sy * 0.3, z, sx, sy, sz, yaw: rand() * 6.28, pitch: (rand() - 0.5) * 0.7, roll: (rand() - 0.5) * 0.7, color: [0xc8bfb0, 0xa59c90, 0x8e857a, 0xb89a80][Math.floor(rand() * 4)] });
  };

  // ───── Tierra de nadie: setos, pajares, pacas, carros, alambradas, troncos ─────
  // Lotes con prefijo "deco": en calidad baja no proyectan sombra (ver WorldSystem DETAIL_SHADOW_RE).
  const hedgeMat = lazy('hedgeMat', () => new THREE.MeshStandardMaterial({ color: 0x9cbc58, map: M.hay.map, normalMap: M.hay.normalMap, roughness: 1 }));
  /** Seto: tramo de 2,4 m (cobertura alta, la cortan balas y explosiones). */
  props.hedge = (x, z, yaw) => {
    const b = W.batches.get('decoHedge', () => makeHedgeGeo(77), hedgeMat, { name: 'decoHedge' });
    const sy = 0.85 + rand() * 0.25;
    b.add({ x, y: W.H(x, z) - 0.15, z, yaw: yaw + (rand() < 0.5 ? 0 : Math.PI), sx: 1, sy, sz: 0.9 + rand() * 0.2,
      color: [0xffffff, 0xe8f0d8, 0xd8e4c0, 0xf0e8d0][Math.floor(rand() * 4)],
      collider: { size: [2.4, 1.75 * sy, 1.0], cy: 0.85 * sy, material: 'wood', destructible: true, health: 110, cover: 'high', userData: { burnable: true, hedge: true } } });
  };
  /** Pajar (almiar): mole de paja de 3 m, sólo cae con explosivos. */
  props.haystack = (x, z) => {
    const b = W.batches.get('decoHaystack', () => merge([
      xform(new THREE.CylinderGeometry(1.45, 1.55, 1.8, 12), 0, 0.9, 0),
      xform(new THREE.ConeGeometry(1.62, 1.6, 12), 0, 1.8 + 0.8, 0),
    ]), M.hay, { name: 'decoHaystack' });
    b.add({ x, y: W.H(x, z) - 0.1, z, yaw: rand() * 6.28, sx: 1, sy: 0.9 + rand() * 0.2, sz: 1, color: [0xe8d9a8, 0xd8c690, 0xc9b27a][Math.floor(rand() * 3)],
      collider: { size: [2.9, 2.9, 2.9], cy: 1.45, material: 'sandbag', destructible: true, health: 120, cover: 'high', userData: { burnable: true } } });
  };
  /** Pila de pacas rectangulares (cobertura baja). yaw 0 → la pila corre en X. */
  props.baleStack = (x, z, yaw = 0) => {
    const b = W.batches.get('decoBales', () => {
      const bale = new THREE.BoxGeometry(1.12, 0.5, 0.56);
      const r = mulberry32(61), P = [];
      for (let l = 0; l < 2; l++) for (let i = 0; i < 2; i++) for (let k = 0; k < 2; k++) {
        P.push(xform(bale, (i - 0.5) * 1.15 + (r() - 0.5) * 0.06, 0.25 + l * 0.5, (k - 0.5) * 0.58, 0, (r() - 0.5) * 0.08, 0));
      }
      P.push(xform(bale, 0.3, 1.25, 0.1, 0, 0.5, 0));
      return merge(P);
    }, M.hay, { name: 'decoBales' });
    b.add({ x, y: W.H(x, z) - 0.04, z, yaw, color: [0xf0e0b0, 0xe0cc98, 0xd4c088][Math.floor(rand() * 3)],
      collider: { size: [2.35, 1.02, 1.2], cy: 0.51, material: 'sandbag', destructible: true, health: 70, cover: 'low', userData: { burnable: true } } });
  };
  /** Carro de labranza volcado de costado. yaw 0 → corre en Z. */
  props.cart = (x, z, yaw = 0) => {
    const b = W.batches.get('decoCart', () => makeCartGeo(), M.wood, { name: 'decoCart' });
    b.add({ x, y: W.H(x, z) - 0.05, z, yaw, color: [0xb89a72, 0x9c8462, 0xa88f6c][Math.floor(rand() * 3)],
      collider: { size: [1.25, 1.75, 3.1], cy: 0.88, material: 'wood', destructible: true, health: 130, cover: 'high', userData: { burnable: true } } });
  };
  const wireMat = lazy('wireMat', () => new THREE.MeshStandardMaterial({ color: 0x6a625a, roughness: 0.55, metalness: 0.6 }));
  /** Tramo de alambrada de 3 m (postes + concertina). No para balas; frena el paso y cae con explosivos. */
  props.wire = (x, z, yaw) => {
    const b = W.batches.get('decoWire', () => makeWireGeo(), wireMat, { name: 'decoWire' });
    b.add({ x, y: W.H(x, z) - 0.05, z, yaw: yaw + (rand() - 0.5) * 0.06,
      collider: { size: [3.0, 0.62, 0.8], cy: 0.31, material: 'metal', destructible: true, health: 45, userData: { wire: true } } });
  };
  props.wireLine = (ax, az, bx, bz, gapChance = 0.12) => {
    const len = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.round(len / 3));
    const yaw = Math.atan2(-(bz - az), bx - ax);
    for (let i = 0; i < n; i++) {
      if (i > 0 && rand() < gapChance) continue;
      const t = (i + 0.5) / n;
      props.wire(ax + (bx - ax) * t, az + (bz - az) * t, yaw);
    }
  };
  /** Tronco caído (axis 'x' o 'z'): cobertura baja indestructible. */
  props.log = (x, z, axis = 'x', len = 7) => {
    const b = W.batches.get('decoLog', () => makeLogGeo(), M.bark, { name: 'decoLog' });
    const yaw = (axis === 'x' ? 0 : Math.PI / 2) + (rand() < 0.5 ? 0 : Math.PI);
    const s = len / 7;
    b.add({ x, y: W.H(x, z) - 0.12, z, yaw, sx: s, sy: 1, sz: 1, color: [0xffffff, 0xe0d8cc][Math.floor(rand() * 2)],
      collider: { size: [len + 0.2, 1.05, 1.25], cy: 0.5, material: 'wood', destructible: false, cover: 'low' } });
  };
  const contMat = lazy('contMat', () => new THREE.MeshStandardMaterial({ color: 0xffffff, normalMap: M.metalGrey.normalMap, roughness: 0.6, metalness: 0.3 }));
  /** Contenedor marítimo de 20 pies. axis 'x' → largo en X. level: 0 suelo, 1 apilado. */
  props.container = (x, z, axis = 'x', level = 0, color) => {
    const b = W.batches.get('container', () => makeContainerGeo(), contMat, { name: 'containers' });
    const yaw = (axis === 'x' ? 0 : Math.PI / 2) + (rand() < 0.5 ? 0 : Math.PI);
    let y = W.H(x, z);
    for (const [dx, dz] of [[3, 1.2], [-3, 1.2], [3, -1.2], [-3, -1.2]]) {
      const [ox, oz] = axis === 'x' ? [dx, dz] : [dz, dx];
      y = Math.max(y, W.H(x + ox, z + oz));
    }
    y += level * 2.6 - 0.02;
    b.add({ x, y, z, yaw, color: color ?? [0xb4583a, 0x4f7aa6, 0x5f8a4e, 0xc9c4b8, 0xb08a3a, 0x8a3a32][Math.floor(rand() * 6)],
      collider: { size: [6.1, 2.6, 2.46], cy: 1.3, material: 'metal', destructible: false, cover: level === 0 ? 'high' : null } });
    return y + 2.6;
  };

  // ───── Torre de vigilancia (con escalera) ─────
  props.watchtower = (x, z, yaw = 0) => {
    const y0 = W.H(x, z) - 0.3, hgt = 5.2;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const L = (lx, lz) => [x + lx * c + lz * s, z - lx * s + lz * c];
    const bx = (lx, lz, ya, yb, sx, sz, o = {}) => { const [px, pz] = L(lx, lz); addBox(W, 'wood', px, (ya + yb) / 2, pz, sx, yb - ya, sz, { tint: 0xa88f6c, yaw, ...o }); };
    for (const lx of [-1.4, 1.4]) for (const lz of [-1.4, 1.4]) bx(lx, lz, y0, y0 + hgt, 0.3, 0.3, { health: 70, destructible: false });
    bx(0, 0, y0 + hgt - 0.1, y0 + hgt + 0.15, 3.4, 3.4, { health: 60, destructible: false });
    for (const [lx, lz, sx, sz] of [[0, -1.6, 3.4, 0.12], [0, 1.6, 3.4, 0.12], [-1.6, 0, 0.12, 3.4], [1.6, 0.9, 0.12, 1.8]]) bx(lx, lz, y0 + hgt + 0.15, y0 + hgt + 1.15, sx, sz, { cover: 'high', health: 30 });
    // techo
    bx(0, 0, y0 + hgt + 2.5, y0 + hgt + 2.7, 3.8, 3.8, { health: 25, noCollider: false });
    for (const lx of [-1.6, 1.6]) for (const lz of [-1.6, 1.6]) bx(lx, lz, y0 + hgt + 1.15, y0 + hgt + 2.5, 0.12, 0.12, { noCollider: true });
    // escalera lateral (peldaños). Arranca a ras del terreno en su pie (en ladera puede necesitar más peldaños)
    // y el último queda frente al hueco de la barandilla este (lz -1,7..0) para poder pasar a la plataforma.
    const topY = y0 + hgt;
    let yFoot = Infinity, n = 15;
    for (let it = 0; it < 3; it++) {
      const [fx, fz] = L(2.0, -0.8 + (n - 1) * 0.24 + 0.3);
      yFoot = Math.min(yFoot, W.H(fx, fz) - 0.05, topY - 2);
      n = Math.max(8, Math.ceil((topY - yFoot) / 0.36));
    }
    const rise = (topY - yFoot) / n;
    for (let i = 0; i < n; i++) {
      const top = yFoot + (i + 1) * rise;
      const [px, pz] = L(2.0, -0.8 + (n - 1 - i) * 0.24);
      addBox(W, 'wood', px, (yFoot - 0.6 + top) / 2, pz, 0.9, top - (yFoot - 0.6), 0.26, { tint: 0x8d7a58, yaw, destructible: false, health: 40 });
    }
    W.hf.markFootprint(x - 2.5, z - 2.5, x + 2.5, z + 2.5, 255, 0.5);
  };

  // ───── Vehículos ─────
  const vehMat = (k, type) => ({
    olive: M.metalOlive, sand: M.metalSand, grey: M.metalGrey, dark: M.charredMesh, steel: M.steel, tire: M.tire, glass: M.glassDark, canvas: type === 'truck' ? M.canvas : M.canvas,
  })[k];
  props.vehicle = (v) => {
    const { parts, cols, height } = vehicleParts(M, v.type);
    // fusionar por material
    const byMat = new Map();
    for (const p of parts) { const k = p.mat; (byMat.get(k) ?? byMat.set(k, []).get(k)).push(p.geo); }
    const group = new THREE.Group();
    for (const [k, geos] of byMat) {
      const mesh = new THREE.Mesh(mergeGeometries(geos, false), vehMat(k, v.type));
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    }
    // inclinación según terreno
    const fl = v.type === 'tank' ? 3.2 : v.type === 'car' ? 2.0 : 3.0;
    const ca = Math.cos(v.rot), sa = Math.sin(v.rot);
    const fx = sa, fz = ca; // adelante local (+z) tras yaw
    const yC = W.H(v.x, v.z);
    const yF = W.H(v.x + fx * fl, v.z + fz * fl), yB = W.H(v.x - fx * fl, v.z - fz * fl);
    const yR = W.H(v.x + fz * 1.4, v.z - fx * 1.4), yL = W.H(v.x - fz * 1.4, v.z + fx * 1.4);
    const pitch = -Math.atan2(yF - yB, fl * 2), roll = Math.atan2(yR - yL, 2.8);
    const y = Math.max(yC, (yF + yB) / 2) - (v.type === 'tank' ? 0.25 : 0.12);
    group.position.set(v.x, y, v.z);
    group.rotation.set(0, v.rot, 0, 'YXZ');
    group.rotateX(pitch * 0.8); group.rotateZ(roll * 0.8);
    // un coche volcado/inclinado dramático
    if (v.type === 'car' && v.tilt) group.rotateZ(v.tilt);
    group.name = 'Vehicle_' + v.type;
    W.scene.add(group); W.meshes.push(group);
    const destructible = v.type === 'car' || v.type === 'truck';
    for (const c of cols) {
      const lx = c.o[0], lz = c.o[2];
      const wx = v.x + lx * ca + lz * sa, wz = v.z - lx * sa + lz * ca;
      const box = aabbFor(wx, y, wz, v.rot, c.s[0], c.s[1], c.s[2], c.o[1]);
      const id = W.physics.addStatic({ box, material: 'metal', destructible, health: v.type === 'car' ? 90 : 160, object: group, userData: { burnable: true, vehicle: v.type } });
      W.colliders.push(id);
      W.cover.push({ box, id, kind: box.max.y - box.min.y > 1.4 ? 'high' : 'low' });
    }
    W.hf.markFootprint(v.x - 3, v.z - 4, v.x + 3, v.z + 4, 200, 0.5);
    return group;
  };

  return props;
}
