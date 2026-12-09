// Tanque ligero de época (diseño propio): casco con glacis inclinado y guardabarros, torreta facetada de
// planchas soldadas con mantelete, cañón con manguito y freno de boca de doble deflector, cúpula del jefe con
// bloques de visión, escotillas, periscopios, cesta de equipo en la trasera de la torreta con petates, rejillas
// del motor, tubos de escape, herramientas y bidones en los guardabarros, eslabones de repuesto en el glacis y
// tren de rodaje completo: rueda motriz dentada delante, cinco pares de ruedas de rodaje con brazos de
// torsión, rodillos de retorno, rueda tensora y la oruga eslabón a eslabón con sus tacos.
// Mismo sistema que el jeep: piezas fusionadas por material (pocas llamadas de dibujo), pintura oliva con
// desgaste y barro en colores de vértice (más barro cuanto más abajo).
//
// Coordenadas: frente hacia -Z, suelo en y = 0. Devuelve { root, body, turret, gun, muzzle, turretPos } con la
// torreta en (0, 1.45, -0.2) del casco y el cañón en (0, 0.32, -0.95) de la torreta (las usa Vehicles.js).
import * as THREE from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import { Bucket, jeepMats, starGeometry } from './jeepModel.js';

const PI = Math.PI;
let _mats = null;
function tankMats() {
  if (_mats) return _mats;
  const J = jeepMats();
  const std = (o) => new THREE.MeshStandardMaterial(o);
  _mats = {
    paint: J.paint,
    metal: J.metal,
    glass: std({ color: 0x1c2a2e, roughness: 0.06, metalness: 0.6, envMapIntensity: 1.4 }),
    rubber: std({ color: 0x1b1b19, vertexColors: true, roughness: 0.93 }),
    track: std({ color: 0x34312b, vertexColors: true, roughness: 0.7, metalness: 0.65 }),
    bare: std({ color: 0x6d6a62, vertexColors: true, roughness: 0.42, metalness: 0.9 }),   // acero gastado (dientes, tacos)
    canvas: J.canvas,
    wood: std({ color: 0x6b5236, vertexColors: true, roughness: 0.85 }),
    star: J.star, blue: J.blue, red: J.red,
  };
  return _mats;
}

/** Sólido convexo a partir de una lista de puntos [x, y, z] (caras planas: planchas de blindaje). */
function convex(B, mat, pts, x = 0, y = 0, z = 0) {
  return B.add(mat, new ConvexGeometry(pts.map((p) => new THREE.Vector3(p[0], p[1], p[2]))), x, y, z);
}
/** Espeja en X una lista de puntos [±x, y, z] dada solo con x ≥ 0. */
const sym = (list) => list.flatMap(([x, y, z]) => (x === 0 ? [[0, y, z]] : [[x, y, z], [-x, y, z]]));

// ───────────────────────── Tren de rodaje ─────────────────────────
const TX = 1.25;                         // eje de la oruga (centro en X)
const TW = 0.46;                         // ancho de la oruga
const ROAD = [-1.72, -0.88, -0.04, 0.8, 1.64];
const WR = 0.31, WY = 0.41;              // ruedas de rodaje
const SPR = { z: -2.5, y: 0.8, r: 0.3 }; // rueda motriz (delante, elevada)
const IDL = { z: 2.42, y: 0.64, r: 0.27 };

/** Recorrido cerrado de la línea media de la oruga en el plano (z, y), muestreado cada `step` m. */
function trackPath(step) {
  const pts = [];
  const arc = (c, R, a0, a1) => {
    const n = Math.ceil(Math.abs(a1 - a0) / 0.12);
    for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; pts.push([c.z + Math.cos(a) * R, c.y + Math.sin(a) * R]); }
  };
  const T = 0.035;                        // media del grosor de la oruga
  pts.push([1.95, WY - WR - T]);
  pts.push([-1.98, WY - WR - T]);
  arc(SPR, SPR.r + T + 0.02, PI * 1.3, PI * 0.5);   // sube por delante rodeando la rueda motriz
  pts.push([-0.6, SPR.y + SPR.r + T - 0.06]);         // tramo superior con algo de comba
  arc(IDL, IDL.r + T, PI * 0.5, -PI * 0.32);          // baja por detrás rodeando la tensora
  // Remuestreo por longitud de arco
  const out = [];
  let acc = 0;
  const seg = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    seg.push({ a, b, len: Math.hypot(b[0] - a[0], b[1] - a[1]) });
  }
  const total = seg.reduce((s, q) => s + q.len, 0);
  const n = Math.round(total / step);
  const st = total / n;
  let si = 0, sOff = 0;
  for (let k = 0; k < n; k++) {
    const d = k * st;
    while (si < seg.length - 1 && d > sOff + seg[si].len) { sOff += seg[si].len; si++; }
    const q = seg[si], t = q.len ? (d - sOff) / q.len : 0;
    const z = q.a[0] + (q.b[0] - q.a[0]) * t, y = q.a[1] + (q.b[1] - q.a[1]) * t;
    out.push({ z, y, tz: (q.b[0] - q.a[0]) / (q.len || 1), ty: (q.b[1] - q.a[1]) / (q.len || 1) });
    acc += st;
  }
  return out;
}

function addRunningGear(B, M) {
  const P = M.paint, K = M.metal;
  const path = trackPath(0.145);
  let cz = 0, cy = 0;
  for (const p of path) { cz += p.z; cy += p.y; }
  cz /= path.length; cy /= path.length;
  for (const sx of [-1, 1]) {
    const x = sx * TX;
    // Oruga: eslabón (placa) + taco exterior + guía interior, orientados según el recorrido
    for (const p of path) {
      const ang = Math.atan2(p.ty, p.tz);                       // ángulo del tramo en el plano (z, y)
      let nz = -p.ty, ny = p.tz;                                // normal; hacia fuera del recorrido
      if (nz * (p.z - cz) + ny * (p.y - cy) < 0) { nz = -nz; ny = -ny; }
      const rx = -ang;
      B.box(M.track, TW, 0.045, 0.125, x, p.y, p.z, rx, 0, 0);
      B.box(M.bare, TW * 0.92, 0.028, 0.03, x, p.y + ny * 0.033, p.z + nz * 0.033, rx, 0, 0);
      B.box(M.track, 0.05, 0.05, 0.06, x, p.y - ny * 0.045, p.z - nz * 0.045, rx, 0, 0);
    }
    // Ruedas de rodaje dobles con su llanta, tapacubos y tornillos; brazos de torsión hacia el casco
    for (const z of ROAD) {
      for (const dx of [-0.105, 0.105]) {
        B.cyl(M.rubber, WR, WR, 0.12, 22, x + dx, WY, z, 0, 0, PI / 2);
        B.cyl(P, WR - 0.06, WR - 0.06, 0.13, 18, x + dx, WY, z, 0, 0, PI / 2);
      }
      const ox = x + sx * 0.175;
      B.cyl(P, 0.1, 0.1, 0.05, 12, ox, WY, z, 0, 0, PI / 2);
      B.cyl(K, 0.05, 0.05, 0.07, 8, ox + sx * 0.02, WY, z, 0, 0, PI / 2);
      for (let k = 0; k < 6; k++) {
        const a = k / 6 * PI * 2;
        B.cyl(K, 0.012, 0.012, 0.03, 5, ox + sx * 0.02, WY + Math.sin(a) * 0.075, z + Math.cos(a) * 0.075, 0, 0, PI / 2);
      }
      B.box(P, 0.08, 0.09, 0.5, sx * 1.0, WY + 0.16, z + 0.2, -0.45, 0, 0);
    }
    // Rodillos de retorno
    for (const z of [-1.3, -0.2, 0.9]) {
      B.cyl(M.rubber, 0.085, 0.085, 0.16, 12, x, SPR.y + SPR.r - 0.1, z, 0, 0, PI / 2);
      B.cyl(K, 0.03, 0.03, 0.3, 6, x - sx * 0.15, SPR.y + SPR.r - 0.1, z, 0, 0, PI / 2);
    }
    // Rueda motriz dentada (delante) y tensora (detrás)
    for (const dx of [-0.13, 0.13]) {
      B.cyl(P, SPR.r - 0.04, SPR.r - 0.04, 0.06, 20, x + dx, SPR.y, SPR.z, 0, 0, PI / 2);
      for (let k = 0; k < 13; k++) {
        const a = k / 13 * PI * 2;
        B.box(M.bare, 0.055, 0.06, 0.07, x + dx, SPR.y + Math.sin(a) * (SPR.r - 0.02), SPR.z + Math.cos(a) * (SPR.r - 0.02), -a, 0, 0);
      }
      B.cyl(M.rubber, IDL.r, IDL.r, 0.11, 20, x + dx * 0.85, IDL.y, IDL.z, 0, 0, PI / 2);
      B.cyl(P, IDL.r - 0.07, IDL.r - 0.07, 0.12, 16, x + dx * 0.85, IDL.y, IDL.z, 0, 0, PI / 2);
    }
    B.cyl(P, 0.13, 0.15, 0.22, 14, x + sx * 0.15, SPR.y, SPR.z, 0, 0, PI / 2);      // cubo y reductora
    B.cyl(K, 0.06, 0.06, 0.06, 10, x + sx * 0.27, SPR.y, SPR.z, 0, 0, PI / 2);
    B.cyl(P, 0.08, 0.08, 0.2, 10, x + sx * 0.12, IDL.y, IDL.z, 0, 0, PI / 2);
  }
}

// ───────────────────────── Casco ─────────────────────────
function addHull(B, M, team) {
  const P = M.paint, K = M.metal;
  // Casco inferior entre las orugas, con la proa inclinada
  convex(B, P, sym([[0.98, 0.36, -2.15], [0.98, 0.36, 2.2], [0.98, 0.95, -2.88], [0.98, 0.62, -2.72],
    [0.98, 1.02, 2.58], [0.98, 0.55, 2.52]]));
  // Superestructura: glacis inclinado, techo y trasera, ancha sobre las orugas
  convex(B, P, sym([[1.2, 0.98, -2.9], [1.2, 1.44, -2.0], [1.2, 1.44, 2.3], [1.2, 1.32, 2.62], [1.2, 0.98, 2.62]]));
  // Soldaduras: cordones en las aristas del glacis
  for (const sx of [-1, 1]) B.box(P, 0.03, 0.03, 0.98, sx * 1.19, 1.21, -2.45, -0.55, 0, 0);
  B.box(P, 2.38, 0.03, 0.03, 0, 1.445, -2.0);
  // Guardabarros sobre las orugas: tramo plano, faldón delantero y trasero, y soportes
  for (const sx of [-1, 1]) {
    const x = sx * (TX + 0.02);
    B.box(P, 0.55, 0.025, 4.85, x, 1.16, -0.05);
    B.box(P, 0.55, 0.025, 0.55, x, 1.03, -2.7, 0.5, 0, 0);
    B.box(P, 0.55, 0.025, 0.35, x, 1.08, 2.5, -0.45, 0, 0);
    B.box(P, 0.025, 0.07, 4.85, sx * (TX + 0.29), 1.14, -0.05);                     // pestaña exterior
    for (const z of [-1.7, -0.4, 0.9, 2.0]) B.box(K, 0.3, 0.02, 0.04, sx * 1.33, 1.13, z);
  }
  // Escotillas del conductor y del ayudante con periscopios; ametralladora de proa en rótula
  for (const sx of [-1, 1]) {
    B.rbox(P, 0.56, 0.06, 0.62, 0.025, sx * 0.5, 1.46, -1.62);
    B.cyl(K, 0.03, 0.03, 0.08, 8, sx * 0.5 + 0.22 * -sx, 1.48, -1.34, 0, 0, PI / 2);  // bisagra
    B.box(K, 0.05, 0.03, 0.08, sx * 0.5, 1.5, -1.85);                               // tirador
    B.rbox(P, 0.2, 0.1, 0.14, 0.015, sx * 0.5, 1.5, -1.98);                         // carcasa del periscopio
    B.box(M.glass, 0.16, 0.05, 0.012, sx * 0.5, 1.5, -2.055, 0.3, 0, 0);
  }
  B.add(P, new THREE.SphereGeometry(0.13, 14, 10), 0.55, 1.18, -2.47);
  B.cyl(K, 0.026, 0.026, 0.42, 8, 0.55, 1.22, -2.68, PI / 2 - 0.12, 0, 0);
  // Faros con rejilla protectora y bocina; ganchos de remolque
  for (const sx of [-1, 1]) {
    B.cyl(K, 0.095, 0.1, 0.11, 14, sx * 0.95, 1.27, -2.5, PI / 2 - 0.55, 0, 0);
    B.add(M.glass, new THREE.CircleGeometry(0.08, 14), sx * 0.95, 1.31, -2.56, -0.55 - PI / 2 + PI, PI, 0);
    for (const dx of [-0.08, 0, 0.08]) B.box(K, 0.012, 0.012, 0.22, sx * 0.95 + dx, 1.36, -2.52, -0.55, 0, 0);
    B.torus(K, 0.07, 0.022, 6, 12, sx * 0.62, 0.62, -2.8, 0, PI / 2, 0, PI * 1.2);
    B.torus(K, 0.07, 0.022, 6, 12, sx * 0.62, 0.62, 2.6, 0, PI / 2, 0, PI * 1.2);
  }
  // Eslabones de repuesto sujetos al glacis
  for (let i = 0; i < 4; i++) {
    const z = -2.66 + i * 0.13, y = 1.06 + i * 0.083;
    B.box(M.track, 0.62, 0.05, 0.12, -0.35, y + 0.03, z, -0.55, 0, 0);
    B.box(M.bare, 0.58, 0.025, 0.03, -0.35, y + 0.065, z - 0.02, -0.55, 0, 0);
  }
  B.box(K, 0.04, 0.03, 0.6, -0.68, 1.26, -2.43, -0.55, 0, 0);
  B.box(K, 0.04, 0.03, 0.6, -0.02, 1.26, -2.43, -0.55, 0, 0);
  // Cubierta del motor: rejillas de lamas, tapas de registro, tapones y asideros
  for (const sx of [-1, 1]) {
    B.rbox(P, 0.86, 0.04, 0.9, 0.015, sx * 0.55, 1.46, 1.25);                       // tapa
    for (let i = 0; i < 6; i++) B.box(K, 0.86, 0.02, 0.05, sx * 0.55, 1.485, 0.92 + i * 0.13);
    B.cyl(K, 0.06, 0.06, 0.04, 10, sx * 0.85, 1.47, 0.6);                           // tapón del depósito
    B.torus(K, 0.05, 0.01, 4, 8, sx * 0.25, 1.46, 1.85, PI / 2, 0, 0, PI);
  }
  B.box(K, 2.0, 0.02, 0.36, 0, 1.455, 2.05);                                        // rejilla de salida de aire
  for (let i = 0; i < 9; i++) B.box(M.track, 0.012, 0.03, 0.34, -0.8 + i * 0.2, 1.47, 2.05);
  // Escapes en la trasera con su chapa protectora y deflector
  for (const sx of [-1, 1]) {
    B.cyl(K, 0.11, 0.11, 0.62, 12, sx * 0.5, 1.12, 2.7, 0, 0, PI / 2);
    B.cyl(M.track, 0.07, 0.07, 0.06, 10, sx * 0.83, 1.12, 2.7, 0, 0, PI / 2);
    B.box(P, 0.72, 0.02, 0.26, sx * 0.5, 1.26, 2.72);
  }
  // Herramientas en los guardabarros: pala, pico y palanca; bidones y caja de equipo detrás
  const sx = 1, fx = sx * (TX + 0.1);
  B.cyl(M.wood, 0.018, 0.018, 1.05, 6, fx, 1.2, -1.2, PI / 2, 0, 0);
  B.box(K, 0.2, 0.012, 0.26, fx, 1.19, -1.85);
  B.cyl(M.wood, 0.02, 0.02, 0.85, 6, fx + 0.14, 1.2, -0.6, PI / 2, 0, 0);
  B.box(K, 0.06, 0.03, 0.5, fx + 0.14, 1.2, -1.05, 0, 0, 0);
  B.cyl(K, 0.016, 0.016, 1.3, 6, fx - 0.1, 1.19, 0.1, PI / 2, 0, 0);
  for (const s of [-1, 1]) {
    for (const z of [1.55, 1.9]) {
      B.rbox(P, 0.2, 0.42, 0.32, 0.03, s * (TX + 0.05), 1.39, z);
      B.box(K, 0.21, 0.02, 0.34, s * (TX + 0.05), 1.47, z);
      B.cyl(K, 0.025, 0.025, 0.05, 8, s * (TX + 0.05), 1.62, z - 0.1);
    }
  }
  B.rbox(P, 0.42, 0.34, 0.95, 0.03, -(TX + 0.07), 1.34, 0.25);
  for (const z of [-0.1, 0.6]) B.box(K, 0.03, 0.06, 0.05, -(TX + 0.29), 1.4, z);
  // Cable de remolque enrollado en la trasera
  B.torus(K, 0.28, 0.025, 6, 20, 0, 1.0, 2.64, 0, 0, 0);
  B.torus(K, 0.24, 0.025, 6, 20, 0, 1.0, 2.66, 0, 0, 0);
  // Marcas: estrella en los costados y en la cubierta; franja del bando
  const tm = team === 'red' ? M.red : M.blue;
  for (const s of [-1, 1]) {
    B.add(M.star, starGeometry(0.26, 0.1), s * 1.205, 1.2, -0.6, 0, s * PI / 2, 0);
    B.box(tm, 0.012, 0.12, 1.1, s * 1.205, 1.38, 0.7);
  }
  B.add(M.star, starGeometry(0.34, 0.13), 0, 1.505, 1.25, -PI / 2, 0, 0);
  B.box(tm, 1.6, 0.12, 0.012, 0, 1.2, 2.625);
}

// ───────────────────────── Torreta y cañón ─────────────────────────
function addTurret(B, M, team) {
  const P = M.paint, K = M.metal;
  // Anillo y cuerpo facetado (más ancho abajo, con la cesta trasera)
  B.cyl(K, 0.98, 1.0, 0.08, 28, 0, 0.0, -0.05);
  convex(B, P, sym([[0.55, 0.02, -1.0], [0.9, 0.02, -0.55], [0.92, 0.02, 0.55], [0.74, 0.02, 1.22],
    [0.42, 0.64, -0.8], [0.7, 0.64, -0.45], [0.72, 0.64, 0.55], [0.58, 0.62, 1.1]]));
  // Cordones de soldadura en las aristas laterales
  for (const s of [-1, 1]) B.box(P, 0.03, 0.03, 1.08, s * 0.81, 0.33, 0.0, 0, 0, s * -0.3);
  // Cúpula del jefe con bloques de visión y tapa abierta; escotilla del cargador y periscopios
  B.cyl(P, 0.33, 0.35, 0.22, 20, -0.45, 0.75, 0.35);
  for (let k = 0; k < 6; k++) {
    const a = k / 6 * PI * 2 + 0.3;
    B.box(M.glass, 0.13, 0.07, 0.03, -0.45 + Math.cos(a) * 0.335, 0.76, 0.35 + Math.sin(a) * 0.335, 0, -a + PI / 2, 0);
  }
  B.cyl(P, 0.3, 0.3, 0.05, 20, -0.45, 0.88, 0.35);
  B.box(K, 0.08, 0.04, 0.1, -0.45, 0.92, 0.6);                                     // bisagra de la tapa
  B.rbox(P, 0.48, 0.05, 0.5, 0.02, 0.4, 0.66, 0.3);
  B.box(K, 0.05, 0.03, 0.07, 0.4, 0.7, 0.1);
  for (const [x, z] of [[0.45, -0.25], [-0.1, -0.35]]) {
    B.rbox(P, 0.16, 0.12, 0.14, 0.015, x, 0.7, z);
    B.box(M.glass, 0.13, 0.05, 0.012, x, 0.71, z - 0.072);
  }
  // Ganchos de izado y ventilador
  for (const [x, z] of [[0.62, -0.5], [-0.62, -0.5], [0.55, 0.85], [-0.55, 0.85]]) B.torus(K, 0.05, 0.014, 4, 8, x, 0.66, z, 0, PI / 2, 0, PI);
  B.cyl(P, 0.12, 0.13, 0.08, 12, 0.05, 0.67, 0.75);
  // Antena
  B.cyl(K, 0.04, 0.05, 0.12, 8, 0.6, 0.68, 1.0);
  B.cyl(K, 0.006, 0.004, 2.0, 4, 0.6, 1.72, 1.0);
  // Cesta de equipo en la trasera: barandillas, petates de lona y una caja de munición
  for (const s of [-1, 1]) {
    B.box(K, 0.025, 0.025, 0.55, s * 0.78, 0.6, 1.5);
    B.box(K, 0.025, 0.3, 0.025, s * 0.78, 0.45, 1.76);
  }
  B.box(K, 1.58, 0.025, 0.025, 0, 0.6, 1.77);
  B.box(K, 1.58, 0.025, 0.025, 0, 0.32, 1.77);
  B.box(K, 1.5, 0.02, 0.5, 0, 0.3, 1.5);
  B.cyl(M.canvas, 0.13, 0.13, 1.1, 10, -0.15, 0.44, 1.42, 0, 0, PI / 2);
  B.cyl(M.canvas, 0.11, 0.11, 0.9, 10, -0.05, 0.42, 1.66, 0, 0, PI / 2);
  B.rbox(P, 0.3, 0.2, 0.22, 0.02, 0.55, 0.42, 1.55);
  // Marcas: estrella en la cesta y franja del bando en la barandilla
  const tm = team === 'red' ? M.red : M.blue;
  B.add(M.star, starGeometry(0.15, 0.06), 0.15, 0.46, 1.79, 0, 0, 0);
  for (const s of [-1, 1]) B.box(tm, 0.03, 0.08, 0.5, s * 0.795, 0.52, 1.5);
}

function addGun(B, M) {
  const P = M.paint, K = M.metal;
  // Mantelete curvado con la ametralladora coaxial y la mira
  B.rbox(P, 0.98, 0.52, 0.22, 0.06, 0, 0, -0.02);
  B.cyl(P, 0.26, 0.26, 0.84, 18, 0, 0, -0.08, 0, 0, PI / 2);
  B.cyl(K, 0.022, 0.022, 0.3, 8, 0.3, -0.02, -0.25, PI / 2, 0, 0);
  B.box(P, 0.1, 0.1, 0.16, -0.3, 0.12, -0.16);
  // Cañón: manguito, tubo con leve conicidad y freno de boca de doble deflector
  B.cyl(P, 0.12, 0.13, 0.62, 16, 0, 0, -0.45, PI / 2, 0, 0);
  B.cyl(P, 0.072, 0.082, 2.45, 16, 0, 0, -1.95, PI / 2, 0, 0);
  B.cyl(K, 0.09, 0.09, 0.05, 14, 0, 0, -2.0, PI / 2, 0, 0);                        // abrazadera de la funda
  B.cyl(P, 0.1, 0.1, 0.34, 16, 0, 0, -3.08, PI / 2, 0, 0);
  for (const z of [-3.0, -3.14]) for (const s of [-1, 1]) B.box(M.track, 0.025, 0.11, 0.07, s * 0.098, 0, z);
  B.cyl(M.track, 0.05, 0.05, 0.02, 12, 0, 0, -3.255, PI / 2, 0, 0);
}

/** Modelo completo del tanque. */
export function buildTankModel(team) {
  const M = tankMats();
  const root = new THREE.Group();
  const body = new THREE.Group(); root.add(body);
  const B = new Bucket();
  addRunningGear(B, M);
  B.build(body, { scale: 1, mud: 0.3 });
  addHull(B, M, team);
  B.build(body, { scale: 1, mud: 0.8 });

  const turret = new THREE.Group(); turret.position.set(0, 1.45, -0.2); body.add(turret);
  addTurret(B, M, team);
  B.build(turret, { scale: 1, mud: 0.25 });

  const gun = new THREE.Group(); gun.position.set(0, 0.32, -0.95); turret.add(gun);
  addGun(B, M);
  B.build(gun, { scale: 1, mud: 0.1 });
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0, -3.27); gun.add(muzzle);
  return { root, body, turret, gun, muzzle, turretPos: turret.position.clone() };
}
