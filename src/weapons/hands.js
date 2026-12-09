// Manos enguantadas y antebrazos con manga de uniforme (procedurales).
//
// Marco local de una mano: el objeto agarrado es un cilindro de radio `r` a lo largo del eje Y local.
// La palma está en +X (en -X si es la izquierda, espejada), los dedos rodean el objeto pasando por -Z,
// y la muñeca queda hacia +Z. El índice está en +Y.
import * as THREE from 'three';
import { PartBuilder, flipWinding, basisQuat } from './util.js';
import { getMaterials } from './materials.js';

const templates = new Map();
const _up = new THREE.Vector3(0, 1, 0);

function capsuleBetween(b, mat, a, c, radius) {
  const A = new THREE.Vector3(...a), C = new THREE.Vector3(...c);
  const dir = new THREE.Vector3().subVectors(C, A);
  const len = Math.max(0.001, dir.length());
  const q = new THREE.Quaternion().setFromUnitVectors(_up, dir.normalize());
  const mid = A.add(C).multiplyScalar(0.5);
  b.addQ(new THREE.CapsuleGeometry(radius, Math.max(0.0005, len), 4, 12), mat, [mid.x, mid.y, mid.z], q);
}

/**
 * Plantilla de mano. Devuelve { parts: [{geometry, material}], wrist: Vector3 }.
 * opts: r (radio agarrado), mirror (mano izquierda), index: 'curl'|'trigger'|'straight', thumb: 'wrap'|'side'
 */
export function getHandTemplate(key, { r = 0.02, mirror = false, index = 'curl', thumb = 'wrap', wrap = 1 } = {}) {
  if (templates.has(key)) return templates.get(key);
  const M = getMaterials();
  const S = M.skin;
  const b = new PartBuilder();
  const px = r + 0.013;

  // Palma y dorso abombado
  b.rbox(S, 0.02, 0.078, 0.084, 0.0095, px - 0.001, -0.002, 0.032);
  b.sphere(S, 0.05, px + 0.004, -0.002, 0.034, [0.26, 0.86, 0.98], 22, 16);
  const ys = [0.031, 0.011, -0.009, -0.028];
  // Muñeca (la manga la tapa a partir de la mitad) con el hueso del cúbito marcado
  b.add(new THREE.CylinderGeometry(0.027, 0.025, 0.085, 16), S, [px - 0.002, -0.002, 0.105], [-Math.PI / 2, 0, 0], [0.82, 1, 1]);
  b.sphere(S, 0.009, px + 0.014, -0.022, 0.088, null, 8, 6);
  // Eminencias tenar e hipotenar (la carne de la palma)
  b.sphere(S, 0.02, px - 0.002, 0.024, 0.035, [0.75, 1.15, 1.3], 12, 10);
  b.sphere(S, 0.017, px - 0.004, -0.03, 0.04, [0.7, 1.0, 1.4], 10, 8);

  // Dedos: falanges que se estrechan, nudillos marcados y uña en la última
  const ls = [1.0, 1.08, 1.0, 0.8];
  const rs = [0.0092, 0.0096, 0.009, 0.0079];
  const base = [0.042, 0.026, 0.021];
  const nail = (P, prev, rad, out) => {
    // Uña: lámina abombada sobre el dorso de la última falange, apuntando hacia la yema
    const dir = new THREE.Vector3(P[0] - prev[0], P[1] - prev[1], P[2] - prev[2]).normalize();
    const o = new THREE.Vector3(...out).normalize();
    const q = basisQuat(o, dir);
    const c = new THREE.Vector3(...P).addScaledVector(dir, -rad * 0.6).addScaledVector(o, rad * 0.78);
    b.addQ(new THREE.SphereGeometry(rad * 0.82, 10, 6), M.nail, [c.x, c.y, c.z], q, [1, 0.32, 1.15]);
  };
  for (let f = 0; f < 4; f++) {
    const y = ys[f], rad = rs[f];
    const K = [r + 0.016, y, -0.01];
    b.sphere(S, rad * 1.28, K[0], K[1], K[2], [1.05, 1, 1], 10, 8);
    if (f === 0 && (index === 'trigger' || index === 'straight')) {
      const P1 = index === 'trigger' ? [r * 0.55, y + 0.012, -r - 0.024] : [r + 0.008, y + 0.004, -0.05];
      const P2 = index === 'trigger' ? [0.0005, y + 0.014, -r - 0.037] : [r + 0.006, y + 0.005, -0.075];
      const P3 = index === 'trigger' ? [-0.002, y + 0.001, -r - 0.041] : [r + 0.004, y + 0.005, -0.095];
      capsuleBetween(b, S, K, P1, rad);
      b.sphere(S, rad * 1.08, P1[0], P1[1], P1[2], null, 8, 6);
      capsuleBetween(b, S, P1, P2, rad * 0.93);
      b.sphere(S, rad * 0.98, P2[0], P2[1], P2[2], null, 8, 6);
      capsuleBetween(b, S, P2, P3, rad * 0.86);
      nail(P3, P2, rad * 0.86, index === 'trigger' ? [0, 1, 0.3] : [1, 0, 0]);
      continue;
    }
    const R = r + rad + 0.0006;
    let th = Math.atan2(K[2], K[0]);
    let prev = K;
    for (let j = 0; j < 3; j++) {
      const L = base[j] * ls[f] * wrap;
      th -= L / R;
      const P = [Math.cos(th) * R, y - j * 0.0015, Math.sin(th) * R];
      const rj = rad * (1 - j * 0.08);
      capsuleBetween(b, S, prev, P, rj);
      if (j < 2) b.sphere(S, rj * 1.07, P[0], P[1], P[2], null, 8, 6);            // articulación
      else nail(P, prev, rj, [Math.cos(th), 0, Math.sin(th)]);
      prev = P;
    }
  }

  // Pulgar
  {
    const rad = 0.0108;
    const T0 = [px - 0.004, 0.04, 0.03];
    b.sphere(S, rad * 1.35, T0[0], T0[1], T0[2], null, 10, 8);
    if (thumb === 'wrap') {
      const R = r + rad + 0.001;
      let th = Math.atan2(T0[2], T0[0]);
      let prev = T0;
      const lens = [0.03, 0.027, 0.022];
      for (let j = 0; j < 3; j++) {
        th += lens[j] / R;
        const P = [Math.cos(th) * R, 0.046 + j * 0.002, Math.sin(th) * R];
        const rj = rad * (1 - j * 0.08);
        capsuleBetween(b, S, prev, P, rj);
        if (j < 2) b.sphere(S, rj * 1.06, P[0], P[1], P[2], null, 8, 6);
        else nail(P, prev, rj, [Math.cos(th), 0.25, Math.sin(th)]);
        prev = P;
      }
    } else {
      // Pulgar estirado a lo largo del objeto (hacia +Y)
      const P1 = [r + 0.006, 0.07, 0.006];
      const P2 = [r + 0.004, 0.095, -0.004];
      capsuleBetween(b, S, T0, P1, rad);
      b.sphere(S, rad * 1.04, P1[0], P1[1], P1[2], null, 8, 6);
      capsuleBetween(b, S, P1, P2, rad * 0.9);
      nail(P2, P1, rad * 0.9, [1, 0, 0]);
    }
  }

  const tmp = new THREE.Group();
  b.build(tmp);
  const parts = tmp.children.map((m) => {
    const g = m.geometry;
    if (mirror) { g.scale(-1, 1, 1); flipWinding(g); g.computeBoundingSphere(); }
    return { geometry: g, material: m.material };
  });
  const wrist = new THREE.Vector3(mirror ? -(px - 0.002) : px - 0.002, -0.002, 0.125);
  const tpl = { parts, wrist, r, mirror };
  templates.set(key, tpl);
  return tpl;
}

let sleeveGeo = null, cuffGeo = null, upperGeo = null, elbowGeo = null;

/** Manga con forma de antebrazo (estrecha en la muñeca, ancha bajo el codo) y arrugas de tela. y=0 muñeca, y=1 codo. */
function forearmSleeve() {
  const prof = [[0.044, 0], [0.047, 0.08], [0.052, 0.3], [0.056, 0.55], [0.057, 0.78], [0.054, 0.93], [0.05, 1]];
  const rad = (y) => {
    for (let i = 1; i < prof.length; i++) if (y <= prof[i][1]) {
      const [r0, y0] = prof[i - 1], [r1, y1] = prof[i];
      return r0 + (r1 - r0) * (y - y0) / (y1 - y0);
    }
    return prof[prof.length - 1][0];
  };
  const RS = 22, YS = 26;
  const g = new THREE.CylinderGeometry(1, 1, 1, RS, YS, true);
  g.translate(0, 0.5, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const a = Math.atan2(z, x);
    // arrugas: pliegues diagonales que se concentran cerca de la muñeca y del codo
    const fold = Math.sin(a * 3 + y * 19) * 0.5 + Math.sin(a * 5 - y * 31 + 1.3) * 0.3;
    const k = 0.35 + 0.65 * Math.max(Math.exp(-y * 6), Math.exp(-(1 - y) * 7));
    const r = rad(y) * (1 + fold * 0.045 * k) * (1 + 0.04 * Math.cos(a)); // algo ovalado
    p.setXYZ(i, Math.cos(a) * r, y, Math.sin(a) * r * 0.9);
  }
  g.computeVertexNormals();
  return g;
}

function getSleeveGeos() {
  if (sleeveGeo) return { sleeveGeo, cuffGeo, upperGeo, elbowGeo };
  const M = getMaterials();
  sleeveGeo = forearmSleeve();
  // Brazo superior (del codo al hombro, fuera de cámara)
  upperGeo = new THREE.CylinderGeometry(0.058, 0.064, 1, 18, 1, true);
  upperGeo.translate(0, 0.5, 0);
  elbowGeo = new THREE.SphereGeometry(0.056, 16, 12);
  // Puño de la manga de lana: borde doblado y un botón de hueso
  const b = new PartBuilder();
  b.cylY(M.sleeve, 0.049, 0.047, 0.03, 0, 0.018, 0, 18);
  b.add(new THREE.TorusGeometry(0.047, 0.0055, 6, 20), M.sleeve, [0, 0.004, 0], [Math.PI / 2, 0, 0]);
  b.cylZ(M.cloth, 0.004, 0.004, 0.003, 0, 0.022, 0.0485, 8);
  const tmp = new THREE.Group();
  b.build(tmp);
  cuffGeo = tmp.children.map((m) => ({ geometry: m.geometry, material: m.material }));
  return { sleeveGeo, cuffGeo, upperGeo, elbowGeo };
}

const _w = new THREE.Vector3();
const _d = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _u = new THREE.Vector3();
const FOREARM = 0.27; // longitud real muñeca-codo (antes los antebrazos medían hasta 0,45 m)

/** Brazo: mano (plantilla) + antebrazo hacia el codo + brazo superior hacia el hombro. Vive dentro del grupo del arma. */
export class Arm {
  constructor(parent, template, elbow) {
    const M = getMaterials();
    const G = getSleeveGeos();
    this.template = template;
    this.elbow = new THREE.Vector3(...elbow);
    this.hand = new THREE.Group();
    for (const p of template.parts) this.hand.add(new THREE.Mesh(p.geometry, p.material));
    this.sleeve = new THREE.Mesh(G.sleeveGeo, M.sleeve);
    this.upper = new THREE.Mesh(G.upperGeo, M.sleeve);
    this.elbowJoint = new THREE.Mesh(G.elbowGeo, M.sleeve);
    this.cuff = new THREE.Group();
    for (const p of G.cuffGeo) this.cuff.add(new THREE.Mesh(p.geometry, p.material));
    parent.add(this.hand, this.sleeve, this.cuff, this.upper, this.elbowJoint);
    this.side = template.mirror ? -1 : 1;
    this.restPos = new THREE.Vector3();
    this.restQuat = new THREE.Quaternion();
  }

  setRest(pos, quat) {
    this.restPos.copy(pos); this.restQuat.copy(quat);
    this.hand.position.copy(pos); this.hand.quaternion.copy(quat);
    this.update();
  }

  /** Recalcula antebrazo y brazo superior según la pose actual de la mano. */
  update() {
    _w.copy(this.template.wrist).applyQuaternion(this.hand.quaternion).add(this.hand.position);
    _d.subVectors(this.elbow, _w);
    const dist = Math.max(0.05, _d.length());
    _d.divideScalar(dist);
    const len = Math.min(dist, FOREARM);
    // La manga arranca un poco detrás de la muñeca para solaparse con el puño del guante.
    this.sleeve.position.copy(_w).addScaledVector(_d, 0.012);
    this.sleeve.quaternion.setFromUnitVectors(_up, _d);
    this.sleeve.scale.set(1, len, 1);
    this.cuff.position.copy(this.sleeve.position);
    this.cuff.quaternion.copy(this.sleeve.quaternion);
    // Codo real y brazo superior: baja y se abre hacia fuera, hacia el hombro (queda fuera de cámara).
    _e2.copy(this.sleeve.position).addScaledVector(_d, len);
    this.elbowJoint.position.copy(_e2);
    _u.set(this.side * 0.35, -1, 0.55).addScaledVector(_d, 0.4).normalize();
    this.upper.position.copy(_e2);
    this.upper.quaternion.setFromUnitVectors(_up, _u);
    this.upper.scale.set(1, 0.32, 1);
  }

  set visible(v) { this.hand.visible = v; this.sleeve.visible = v; this.cuff.visible = v; this.upper.visible = v; this.elbowJoint.visible = v; }
}
