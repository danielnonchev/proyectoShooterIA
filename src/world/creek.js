// Arroyo con agua (datos puros, sin THREE ni DOM → se puede probar en Node).
// A partir de la polilínea CREEK de layout.js genera un eje suavizado (Catmull-Rom + meandro suave) muestreado
// cada metro y, por muestra: nivel del agua, semianchura del cauce, profundidad, pendiente de la orilla y "vado".
// Lo usan heightfield.js (para excavar el cauce) y water.js (malla del agua).
import { smoothstep } from './layout.js';

const STEP = 1;           // m entre muestras del eje
const BUCKET = 8;         // m de las celdas del índice espacial
export const CREEK_REACH = 22; // distancia máxima (m) a la que el cauce modifica el terreno

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

function gaussSmooth(src, sigma) {
  const n = src.length, out = new Float32Array(n), r = Math.ceil(sigma * 2.5);
  const w = []; for (let k = -r; k <= r; k++) w.push(Math.exp(-(k * k) / (2 * sigma * sigma)));
  for (let i = 0; i < n; i++) {
    let s = 0, ws = 0;
    for (let k = -r; k <= r; k++) { const j = i + k; if (j < 0 || j >= n) continue; s += src[j] * w[k + r]; ws += w[k + r]; }
    out[i] = s / ws;
  }
  return out;
}

export class CreekPath {
  /**
   * @param pts polilínea [[x,z]…] (CREEK)
   * @param opts { pools:[{x,z,r,depth,width}], fordAt:(x,z)=>0..1, ground:(x,z)=>altura natural, xLimit }
   */
  constructor(pts, opts) {
    // 1) Eje: Catmull-Rom denso, luego remuestreo cada STEP m
    const dense = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      for (let k = 0; k < 40; k++) {
        const t = k / 40;
        dense.push([catmull(p0[0], p1[0], p2[0], p3[0], t), catmull(p0[1], p1[1], p2[1], p3[1], t)]);
      }
    }
    dense.push(pts[pts.length - 1]);
    const X = [], Z = [];
    let acc = 0;
    X.push(dense[0][0]); Z.push(dense[0][1]);
    for (let i = 1; i < dense.length; i++) {
      const [ax, az] = dense[i - 1], [bx, bz] = dense[i];
      const l = Math.hypot(bx - ax, bz - az);
      let t = STEP - acc;
      while (t <= l) { X.push(ax + (bx - ax) * t / l); Z.push(az + (bz - az) * t / l); t += STEP; }
      acc = l - (t - STEP);
    }
    const n = (this.n = X.length);
    // 2) Meandro suave: desplazamiento lateral con dos senos (determinista)
    const tx = new Float32Array(n), tz = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 2), b = Math.min(n - 1, i + 2);
      const dx = X[b] - X[a], dz = Z[b] - Z[a], l = Math.hypot(dx, dz) || 1;
      tx[i] = dx / l; tz[i] = dz / l;
    }
    this.x = new Float32Array(n); this.z = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const s = i * STEP;
      const off = 2.6 * Math.sin(s / 21 + 0.7) + 1.3 * Math.sin(s / 8.3 + 2.1);
      // el meandro se apaga junto al puente para que lo cruce en perpendicular
      const k = opts.straightAt ? 1 - opts.straightAt(X[i], Z[i]) : 1;
      this.x[i] = X[i] - tz[i] * off * k; this.z[i] = Z[i] + tx[i] * off * k;
    }
    // tangentes finales
    this.tx = new Float32Array(n); this.tz = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 2), b = Math.min(n - 1, i + 2);
      const dx = this.x[b] - this.x[a], dz = this.z[b] - this.z[a], l = Math.hypot(dx, dz) || 1;
      this.tx[i] = dx / l; this.tz[i] = dz / l;
    }

    // 3) Perfil: nivel del agua a partir del terreno natural suavizado
    const g = new Float32Array(n);
    // mínimo del terreno en la sección (el cauce puede ir a media ladera: el agua no debe quedar por encima de un lado)
    for (let i = 0; i < n; i++) {
      let m = Infinity;
      for (const o of [-11, -6, 0, 6, 11]) m = Math.min(m, opts.ground(this.x[i] - this.tz[i] * o, this.z[i] + this.tx[i] * o) + Math.abs(o) * 0.04);
      g[i] = m;
    }
    const gs = gaussSmooth(g, 11);
    const lvl = new Float32Array(n);
    for (let i = 0; i < n; i++) lvl[i] = Math.min(gs[i] - 1.55, g[i] - 1.05);
    this.level = gaussSmooth(lvl, 4);

    // 4) Anchura, profundidad, vados y pozas
    const ford = new Float32Array(n);
    for (let i = 0; i < n; i++) ford[i] = opts.fordAt ? opts.fordAt(this.x[i], this.z[i]) : 0;
    this.ford = gaussSmooth(ford, 3).map((v, i) => Math.max(v, ford[i]));
    this.halfW = new Float32Array(n); this.depth = new Float32Array(n); this.bank = new Float32Array(n);
    this.fade = new Float32Array(n);
    const lim = opts.xLimit ?? 226;
    for (let i = 0; i < n; i++) {
      const s = i * STEP, x = this.x[i], z = this.z[i];
      let w = 3.1 + 0.7 * Math.sin(s / 17 + 1.3) + 0.35 * Math.sin(s / 6.1);
      let d = 0.72 + 0.16 * Math.sin(s / 13 + 0.4) + 0.08 * Math.sin(s / 4.7);
      for (const p of opts.pools || []) {
        const q = Math.exp(-((x - p.x) ** 2 + (z - p.z) ** 2) / (p.r * p.r));
        w += p.width * q; d += p.depth * q;
      }
      const f = this.ford[i];
      d = d + (0.24 - d) * f;
      w += 1.2 * f;
      // extremos: el arroyo nace/se pierde en el monte (se estrecha y se hace somero)
      const e = smoothstep(lim, lim - 22, Math.abs(x));
      this.fade[i] = e;
      w = 0.6 + (w - 0.6) * e; d = 0.12 + (d - 0.12) * e;
      this.halfW[i] = w; this.depth[i] = d;
      this.bank[i] = 0.62 + (0.2 - 0.62) * f; // pendiente de la orilla (m/m); en los vados, suave
    }

    // 5) Índice espacial de segmentos
    this.buckets = new Map();
    const R = CREEK_REACH + 2;
    for (let i = 0; i < n - 1; i++) {
      const x0 = Math.min(this.x[i], this.x[i + 1]) - R, x1 = Math.max(this.x[i], this.x[i + 1]) + R;
      const z0 = Math.min(this.z[i], this.z[i + 1]) - R, z1 = Math.max(this.z[i], this.z[i + 1]) + R;
      for (let bx = Math.floor(x0 / BUCKET); bx <= Math.floor(x1 / BUCKET); bx++) {
        for (let bz = Math.floor(z0 / BUCKET); bz <= Math.floor(z1 / BUCKET); bz++) {
          const k = bx * 65536 + bz;
          let l = this.buckets.get(k);
          if (!l) this.buckets.set(k, (l = []));
          if (l[l.length - 1] !== i) l.push(i);
        }
      }
    }
    // resultado de project()
    this.qd = Infinity; this.qi = 0; this.qt = 0; this.qside = 1;
  }

  /** Proyecta (x,z) sobre el eje. Devuelve la distancia (o Infinity si está lejos) y deja qi/qt (muestra y fracción). */
  project(x, z) {
    const l = this.buckets.get(Math.floor(x / BUCKET) * 65536 + Math.floor(z / BUCKET));
    this.qd = Infinity;
    if (!l) return Infinity;
    const X = this.x, Z = this.z;
    let best = Infinity, bi = 0, bt = 0, bs = 1;
    for (const i of l) {
      const ax = X[i], az = Z[i], dx = X[i + 1] - ax, dz = Z[i + 1] - az;
      const l2 = dx * dx + dz * dz;
      let t = ((x - ax) * dx + (z - az) * dz) / l2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const qx = ax + dx * t - x, qz = az + dz * t - z;
      const d2 = qx * qx + qz * qz;
      if (d2 < best) { best = d2; bi = i; bt = t; bs = dx * (z - az) - dz * (x - ax) > 0 ? 1 : -1; }
    }
    this.qi = bi; this.qt = bt; this.qside = bs;
    return (this.qd = Math.sqrt(best));
  }

  /** Interpola un array por muestra en la última proyección. */
  at(arr) { const i = this.qi; return arr[i] + (arr[i + 1] - arr[i]) * this.qt; }
}
