// Jeep militar ligero de época (diseño propio): bañera de chapa, guardabarros curvos, capó con rejilla de
// ranuras, parabrisas abatible con marco, volante y asientos de lona, rueda de repuesto y bidón, faros redondos,
// ganchos de remolque y antena. Todo se fusiona en pocas mallas (una por material) con una textura procedural
// de pintura oliva mate con desgaste; el barro va en colores de vértice según la altura (más abajo, más barro).
// Las ruedas van aparte (giran, suben y bajan con la suspensión y las delanteras viran): 2 llamadas cada una.
//
// Coordenadas del modelo: frente hacia -Z, suelo en y = 0 con la suspensión en reposo. Se dibuja a escala
// JEEP_SCALE para encajar con el colisionador del juego; las plazas y la ametralladora (en Vehicles.js) usan
// coordenadas ya escaladas.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export const JEEP_SCALE = 1.1;
const S = JEEP_SCALE;
// Medidas sin escalar: radio y ancho de rueda, distancia de cada eje al centro, semivía
const WR = 0.4, WW = 0.26, AXZ = 1.05, TRK = 0.68;
/** Medidas ya escaladas (las usa la simulación de suspensión). */
export const JEEP_DIM = { wheelR: WR * S, axleZ: AXZ * S, track: TRK * S, wheelbase: 2 * AXZ * S };

// ───────────────────────── Texturas y materiales ─────────────────────────
function hash(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); }

const PAINT_HEX = '#4a5030';
const PAINT_LIN = new THREE.Color(PAINT_HEX).convertSRGBToLinear();
/** Pintura oliva mate: moteado, grano, desconchones y arañazos. Se repite cada ~1,4 m. */
export function paintTexture() {
  const N = 256;
  const c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d');
  g.fillStyle = PAINT_HEX; g.fillRect(0, 0, N, N);
  for (let i = 0; i < 260; i++) {
    const l = hash(i, 4);
    g.fillStyle = l < 0.5 ? `rgba(40,44,24,${0.05 + l * 0.12})` : `rgba(104,108,74,${0.03 + (l - 0.5) * 0.1})`;
    g.beginPath(); g.arc(hash(i, 1) * N, hash(i, 2) * N, 6 + hash(i, 3) * 26, 0, Math.PI * 2); g.fill();
  }
  const img = g.getImageData(0, 0, N, N), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (hash(i, 9) - 0.5) * 14;
    d[i] += n; d[i + 1] += n; d[i + 2] += n * 0.8;
  }
  g.putImageData(img, 0, 0);
  g.fillStyle = 'rgba(46,43,36,0.6)';
  for (let i = 0; i < 28; i++) {
    const x = hash(i, 7) * N, y = hash(i, 8) * N;
    g.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = k / 6 * Math.PI * 2, r = 0.8 + hash(i, k + 10) * 2.6;
      g[k ? 'lineTo' : 'moveTo'](x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    g.fill();
  }
  g.lineWidth = 0.7;
  for (let i = 0; i < 70; i++) {
    const x = hash(i, 20) * N, y = hash(i, 21) * N, a = hash(i, 22) * Math.PI, l = 4 + hash(i, 23) * 22;
    g.strokeStyle = `rgba(160,160,128,${0.12 + hash(i, 24) * 0.2})`;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

let _mats = null;
export function jeepMats() {
  if (_mats) return _mats;
  const std = (o) => new THREE.MeshStandardMaterial(o);
  _mats = {
    paint: std({ color: 0xffffff, map: paintTexture(), vertexColors: true, roughness: 0.88, metalness: 0.1 }),
    metal: std({ color: 0x2e302a, vertexColors: true, roughness: 0.6, metalness: 0.55 }),
    canvas: std({ color: 0x4d4532, vertexColors: true, roughness: 0.95 }),
    glass: std({ color: 0x9fb2b8, roughness: 0.08, metalness: 0.3, transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide }),
    lens: std({ color: 0xd9d4bc, emissive: 0x3a3628, vertexColors: true, roughness: 0.15, metalness: 0.4 }),
    star: std({ color: 0xd8d3c0, vertexColors: true, roughness: 0.8 }),
    blue: std({ color: 0x3f7fd8, vertexColors: true, roughness: 0.7 }),
    red: std({ color: 0xc8392e, vertexColors: true, roughness: 0.7 }),
    // Cubierta: el color entero (goma y barro) va en los vértices
    tire: std({ color: 0xffffff, vertexColors: true, roughness: 0.96 }),
    rim: std({ color: 0x3a3f27, vertexColors: true, roughness: 0.7, metalness: 0.35 }),
  };
  return _mats;
}

// Barro (lineal) dividido por el color base de cada material: el color de vértice lo multiplica
const MUD_LIN = new THREE.Color(0x7a6040).convertSRGBToLinear();
function mudFactor(mat) {
  const base = mat.map ? PAINT_LIN : mat.color;                                // color medio de la textura oliva
  return [MUD_LIN.r / Math.max(base.r, 0.01), MUD_LIN.g / Math.max(base.g, 0.01), MUD_LIN.b / Math.max(base.b, 0.01)].map((k) => Math.min(k, 8));
}

// ───────────────────────── Piezas que se fusionan por material ─────────────────────────
const _m = new THREE.Matrix4();
const _qq = new THREE.Quaternion();
const _eu = new THREE.Euler();
const _one = new THREE.Vector3(1, 1, 1);
const _p = new THREE.Vector3();

export class Bucket {
  constructor() { this.by = new Map(); }
  add(mat, geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
    _m.compose(_p.set(x, y, z), _qq.setFromEuler(_eu.set(rx, ry, rz)), _one);
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    geo.dispose();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    g.applyMatrix4(_m);
    if (!this.by.has(mat)) this.by.set(mat, []);
    this.by.get(mat).push(g);
    return g;
  }
  box(mat, w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) { return this.add(mat, new THREE.BoxGeometry(w, h, d), x, y, z, rx, ry, rz); }
  rbox(mat, w, h, d, r, x, y, z, rx = 0, ry = 0, rz = 0) { return this.add(mat, new RoundedBoxGeometry(w, h, d, 2, r), x, y, z, rx, ry, rz); }
  cyl(mat, rt, rb, h, seg, x, y, z, rx = 0, ry = 0, rz = 0) { return this.add(mat, new THREE.CylinderGeometry(rt, rb, h, seg), x, y, z, rx, ry, rz); }
  torus(mat, R, t, rs, ts, x, y, z, rx = 0, ry = 0, rz = 0, arc = Math.PI * 2) { return this.add(mat, new THREE.TorusGeometry(R, t, rs, ts, arc), x, y, z, rx, ry, rz); }
  /**
   * Chapa curvada en el plano YZ: arco de centro (cy, cz) y radio r entre los ángulos a0 y a1
   * (0 = hacia atrás +Z, π/2 = arriba, π = hacia delante -Z). w = ancho en X, t = grosor.
   * Si `fillTo` es un número, añade bajo/sobre cada tramo una chapa vertical hasta esa altura (en `fillX`).
   */
  arc(mat, w, t, x, cy, cz, r, a0, a1, segs, fillTo = null, fillX = x) {
    const len = Math.abs(a1 - a0) / segs * r * 1.08;
    for (let i = 0; i < segs; i++) {
      const a = a0 + (a1 - a0) * (i + 0.5) / segs;
      const y = cy + Math.sin(a) * r, z = cz + Math.cos(a) * r;
      this.box(mat, w, t, len, x, y, z, Math.PI / 2 - a, 0, 0);
      if (fillTo !== null && Math.abs(fillTo - y) > 0.02) {
        const zl = Math.abs(Math.sin(a)) * len + 0.01;
        this.box(mat, 0.04, Math.abs(fillTo - y), zl, fillX, (fillTo + y) / 2, z);
      }
    }
  }
  /** Fusiona por material, con UV proyectadas (textura que se repite) y barro por altura en los vértices. */
  build(parent, opts = {}) {
    const out = [];
    for (const [mat, list] of this.by) {
      const geo = mergeGeometries(list, false);
      for (const g of list) g.dispose();
      paintMud(geo, mat, opts.mud ?? 1);
      const k = opts.scale ?? S;
      geo.scale(k, k, k);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = opts.castShadow !== false;
      mesh.receiveShadow = true;
      parent.add(mesh);
      out.push(mesh);
    }
    this.by.clear();
    return out;
  }
}

function paintMud(geo, mat, mudK) {
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  const n = pos.count;
  const uv = new Float32Array(n * 2), col = new Float32Array(n * 3);
  const f = mudFactor(mat);
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const ax = Math.abs(nor.getX(i)), ay = Math.abs(nor.getY(i)), az = Math.abs(nor.getZ(i));
    let u, v;
    if (ay >= ax && ay >= az) { u = x; v = z; } else if (ax >= az) { u = z; v = y; } else { u = x; v = y; }
    uv[i * 2] = u * 0.7; uv[i * 2 + 1] = v * 0.7;
    // Barro fuerte por debajo de ~0,5 m que se desvanece hacia ~1 m, a salpicaduras; menos en lo que mira arriba
    const splash = hash(Math.round(x * 7), Math.round(z * 7) + Math.round(y * 7) * 13);
    let m = 1 - THREE.MathUtils.smoothstep(y, 0.55, 1.05);
    m *= (0.55 + 0.45 * splash) * (1 - 0.5 * Math.max(0, nor.getY(i)));
    m = Math.min(1, m * mudK);
    const wear = 1 - 0.1 * hash(Math.round(x * 3), Math.round(z * 3 + y * 5));
    col[i * 3] = THREE.MathUtils.lerp(1, f[0], m) * wear;
    col[i * 3 + 1] = THREE.MathUtils.lerp(1, f[1], m) * wear;
    col[i * 3 + 2] = THREE.MathUtils.lerp(1, f[2], m) * wear;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

// ───────────────────────── Rueda (compartida por las cuatro y la de repuesto) ─────────────────────────
let _wheelGeo = null;
/** Cubierta con tacos en espiga + llanta de acero: un grupo por material. Eje de giro = X local. Ya escalada. */
function wheelGeometry() {
  if (_wheelGeo) return _wheelGeo;
  const M = jeepMats();
  const tire = new Bucket(), rim = new Bucket();
  const prof = [[0.235, -WW / 2], [0.3, -WW / 2 - 0.006], [WR - 0.035, -WW / 2 + 0.004], [WR - 0.006, -WW / 2 + 0.03],
    [WR, -WW / 2 + 0.07], [WR, WW / 2 - 0.07], [WR - 0.006, WW / 2 - 0.03], [WR - 0.035, WW / 2 - 0.004], [0.3, WW / 2 + 0.006], [0.235, WW / 2]]
    .map(([r, y]) => new THREE.Vector2(r, y));
  tire.add(M.tire, new THREE.LatheGeometry(prof, 28), 0, 0, 0, 0, 0, Math.PI / 2);
  const LUGS = 18;
  for (let i = 0; i < LUGS; i++) {
    for (const side of [-1, 1]) {
      const a = (i + (side > 0 ? 0.5 : 0)) / LUGS * Math.PI * 2;
      tire.box(M.tire, WW * 0.44, 0.03, 0.075, side * WW * 0.22, Math.cos(a) * (WR + 0.01), Math.sin(a) * (WR + 0.01), -a, side * 0.4, 0);
    }
  }
  rim.cyl(M.rim, 0.235, 0.235, WW * 0.8, 20, 0, 0, 0, 0, 0, Math.PI / 2);
  rim.cyl(M.rim, 0.1, 0.12, WW * 0.9, 12, 0, 0, 0, 0, 0, Math.PI / 2);
  for (const sx of [-1, 1]) {
    rim.cyl(M.rim, 0.045, 0.06, 0.05, 10, sx * WW * 0.47, 0, 0, 0, 0, Math.PI / 2);
    for (let k = 0; k < 5; k++) {
      const a = k / 5 * Math.PI * 2;
      rim.cyl(M.rim, 0.014, 0.014, 0.03, 6, sx * WW * 0.46, Math.cos(a) * 0.085, Math.sin(a) * 0.085, 0, 0, Math.PI / 2);
    }
  }
  const tl = [...tire.by.values()].flat(), rl = [...rim.by.values()].flat();
  const tg = mergeGeometries(tl, false), rg = mergeGeometries(rl, false);
  for (const g of [...tl, ...rl]) g.dispose();
  // Goma oscura con barro seco pegado en la banda de rodadura y salpicado en los flancos
  const rub = new THREE.Color(0x1d1c1a).convertSRGBToLinear();
  const pos = tg.attributes.position, tc = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const r = Math.hypot(pos.getY(i), pos.getZ(i));
    const a = Math.atan2(pos.getY(i), pos.getZ(i));
    const m = THREE.MathUtils.smoothstep(r, 0.3, WR) * (0.2 + 0.55 * hash(Math.round(a * 5), Math.round(pos.getX(i) * 30)));
    tc[i * 3] = THREE.MathUtils.lerp(rub.r, MUD_LIN.r * 0.8, m);
    tc[i * 3 + 1] = THREE.MathUtils.lerp(rub.g, MUD_LIN.g * 0.8, m);
    tc[i * 3 + 2] = THREE.MathUtils.lerp(rub.b, MUD_LIN.b * 0.8, m);
  }
  tg.setAttribute('color', new THREE.BufferAttribute(tc, 3));
  tg.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
  paintMud(rg, M.rim, 0.35);
  const geo = mergeGeometries([tg, rg], true);
  tg.dispose(); rg.dispose();
  geo.scale(S, S, S);
  _wheelGeo = geo;
  return geo;
}

function wheelMesh() {
  const M = jeepMats();
  const m = new THREE.Mesh(wheelGeometry(), [M.tire, M.rim]);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}

export function starGeometry(r0, r1) {
  const sh = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const a = Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? r1 : r0;
    if (i) sh.lineTo(Math.cos(a) * r, Math.sin(a) * r); else sh.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  return new THREE.ShapeGeometry(sh);
}

// ───────────────────────── Jeep completo ─────────────────────────
/**
 * Devuelve { root, body, chassis, wheels, meshes }:
 *   root    : posición y orientación sobre el terreno (la pone Vehicles)
 *   chassis : las cuatro ruedas (pivote = suspensión y dirección → malla que rueda)
 *   body    : carrocería sobre la suspensión (balanceo en curvas, cabeceo al frenar o acelerar)
 */
export function buildJeepModel(team) {
  const M = jeepMats();
  const root = new THREE.Group();
  const chassis = new THREE.Group(); root.add(chassis);
  const body = new THREE.Group(); root.add(body);
  const B = new Bucket();
  const P = M.paint, K = M.metal;
  const ARC_R = WR + 0.1;                           // radio de los pasos de rueda (deja recorrido a la suspensión)

  // Bastidor, ejes, ballestas y escape
  for (const sx of [-1, 1]) B.box(K, 0.08, 0.13, 3.3, sx * 0.33, 0.52, 0.02);
  for (const sz of [-1, 1]) {
    B.cyl(K, 0.045, 0.045, TRK * 2 - 0.12, 8, 0, WR, sz * AXZ, 0, 0, Math.PI / 2);
    B.cyl(K, 0.12, 0.12, 0.2, 10, 0.1 * sz, WR, sz * AXZ, 0, 0, Math.PI / 2);
    for (const sx of [-1, 1]) B.box(K, 0.06, 0.04, 0.9, sx * 0.33, 0.46, sz * AXZ);
  }
  B.cyl(K, 0.04, 0.04, 0.9, 8, 0.2, 0.47, 0.45, Math.PI / 2, 0, 0);

  // Bañera: suelo, cortafuegos, trasera y laterales con el paso de rueda recortado
  B.rbox(P, 1.0, 0.08, 2.02, 0.02, 0, 0.66, 0.62);
  for (const sx of [-1, 1]) {
    B.box(P, 0.22, 0.08, 0.94, sx * 0.6, 0.66, 0.1);                                // suelo delantero, a los lados
    B.rbox(P, 0.05, 0.27, 0.55, 0.02, sx * 0.695, 0.8, -0.08);                      // lateral bajo del hueco de entrada
    B.box(P, 0.07, 0.035, 0.55, sx * 0.705, 0.95, -0.08);                           // borde del hueco
    B.rbox(P, 0.05, 0.5, 0.4, 0.02, sx * 0.695, 0.91, 0.38);                        // lateral entre asiento y rueda
    B.rbox(P, 0.05, 0.5, 0.12, 0.02, sx * 0.695, 0.91, 1.6);                        // esquina trasera
    B.rbox(P, 0.05, 0.24, 1.0, 0.02, sx * 0.695, 1.05, AXZ);                        // lateral sobre la rueda
    // Paso de rueda: aleta exterior con chapa hasta el lateral, y túnel interior con su pared hasta el suelo
    B.arc(P, 0.1, 0.035, sx * 0.735, WR + 0.02, AXZ, ARC_R + 0.02, 0.22, Math.PI - 0.22, 10, 0.95, sx * 0.695);
    B.arc(P, 0.2, 0.035, sx * 0.6, WR + 0.02, AXZ, ARC_R, 0.32, Math.PI - 0.32, 10, 0.66, sx * 0.5);
    B.box(P, 0.08, 0.035, 1.92, sx * 0.71, 1.17, 0.68);                             // borde superior del lateral
  }
  B.rbox(P, 1.44, 0.52, 0.05, 0.02, 0, 0.91, 1.65);                                 // trasera
  B.box(P, 1.44, 0.035, 0.08, 0, 1.17, 1.62);
  B.rbox(P, 1.42, 0.5, 0.05, 0.02, 0, 0.92, -0.38);                                 // cortafuegos
  B.rbox(P, 1.44, 0.1, 0.3, 0.03, 0, 1.13, -0.48);                                  // capota del salpicadero
  B.box(K, 0.6, 0.12, 0.03, -0.2, 1.02, -0.36);                                     // cuadro de mandos
  for (let i = 0; i < 3; i++) B.cyl(M.lens, 0.035, 0.035, 0.02, 10, -0.42 + i * 0.12, 1.03, -0.345, Math.PI / 2, 0, 0);

  // Capó: bloque del motor estrecho (deja girar las ruedas), costados hasta los guardabarros y tapa
  B.rbox(P, 0.9, 0.4, 1.28, 0.03, 0, 0.93, -1.04);
  for (const sx of [-1, 1]) {
    B.box(P, 0.03, 0.15, 1.28, sx * 0.575, 1.06, -1.04);
    B.box(K, 0.05, 0.05, 0.06, sx * 0.6, 1.08, -1.4);                              // cierres
  }
  B.rbox(P, 1.18, 0.07, 1.32, 0.03, 0, 1.135, -1.05);
  B.box(K, 0.025, 0.02, 1.22, 0, 1.175, -1.05);                                     // bisagra central
  // Calandra de ranuras verticales y faros redondos
  B.rbox(P, 1.02, 0.56, 0.06, 0.02, 0, 0.87, -1.69);
  for (let i = 0; i < 9; i++) B.box(K, 0.036, 0.38, 0.04, (i - 4) * 0.075, 0.84, -1.72);
  for (const sx of [-1, 1]) {
    B.cyl(K, 0.088, 0.095, 0.07, 14, sx * 0.41, 0.98, -1.73, Math.PI / 2, 0, 0);
    B.add(M.lens, new THREE.CircleGeometry(0.074, 14), sx * 0.41, 0.98, -1.768, 0, Math.PI, 0);
    B.cyl(K, 0.035, 0.035, 0.03, 8, sx * 0.25, 1.06, -1.725, Math.PI / 2, 0, 0);   // luces de posición
  }
  // Guardabarros delanteros: parte plana y curvas hacia el parachoques y hacia el estribo
  for (const sx of [-1, 1]) {
    const x = sx * 0.73;
    B.box(P, 0.32, 0.04, 0.9, x, 1.0, -1.1);
    B.arc(P, 0.32, 0.04, x, 1.0 - 0.22, -1.55, 0.22, Math.PI / 2, Math.PI * 0.98, 6);
    B.arc(P, 0.32, 0.04, x, 1.0 - 0.36, -0.65, 0.36, Math.PI / 2, 0.06, 6);
    B.box(P, 0.03, 0.1, 0.9, sx * 0.885, 0.96, -1.1);                               // faldón exterior
    B.box(P, 0.26, 0.035, 0.58, sx * 0.79, 0.6, -0.12);                             // estribo
  }
  // Parachoques, ganchos de remolque, pilotos y topes traseros
  B.box(K, 1.74, 0.13, 0.1, 0, 0.56, -1.82);
  for (const sx of [-1, 1]) {
    B.box(K, 0.06, 0.14, 0.18, sx * 0.33, 0.56, -1.7);
    B.torus(K, 0.05, 0.015, 6, 10, sx * 0.55, 0.5, -1.89, 0, Math.PI / 2, 0, Math.PI * 1.3);
    B.box(K, 0.16, 0.11, 0.12, sx * 0.56, 0.6, 1.73);
    B.box(M.red, 0.08, 0.07, 0.02, sx * 0.62, 0.72, 1.685);
  }
  B.torus(K, 0.045, 0.015, 6, 10, 0, 0.52, 1.8, 0, Math.PI / 2, 0, Math.PI * 1.3);
  // Parabrisas abatible: marco con dos cristales, inclinado hacia atrás
  {
    const W = new Bucket();
    W.box(K, 1.42, 0.06, 0.05, 0, 0.03, 0);
    W.box(K, 1.42, 0.05, 0.05, 0, 0.53, 0);
    for (const sx of [-1, 0, 1]) W.box(K, 0.05, 0.5, 0.05, sx * 0.69, 0.28, 0);
    for (const sx of [-1, 1]) {
      W.add(M.glass, new THREE.PlaneGeometry(0.63, 0.44), sx * 0.345, 0.28, 0);
      W.box(K, 0.04, 0.06, 0.12, sx * 0.72, 0.02, 0.03);                            // bisagras
    }
    _m.makeRotationX(0.16).setPosition(0, 1.17, -0.52);
    for (const [mat, list] of W.by) for (const g of list) {
      g.applyMatrix4(_m);
      if (!B.by.has(mat)) B.by.set(mat, []);
      B.by.get(mat).push(g);
    }
  }
  // Interior: volante, columna, palancas, asientos de lona y banco trasero
  B.torus(K, 0.17, 0.017, 6, 22, -0.36, 1.25, -0.2, -0.95, 0, 0);
  for (let k = 0; k < 3; k++) B.box(K, 0.33, 0.014, 0.014, -0.36, 1.25, -0.2, -0.95, 0, k * Math.PI / 3);
  B.cyl(K, 0.022, 0.022, 0.55, 6, -0.36, 1.03, -0.36, 0.62, 0, 0);
  B.box(K, 0.02, 0.34, 0.02, 0.05, 0.84, -0.05, -0.3, 0, 0);
  B.box(K, 0.02, 0.28, 0.02, 0.12, 0.82, -0.08, -0.2, 0, 0);
  for (const sx of [-1, 1]) {
    B.rbox(M.canvas, 0.44, 0.1, 0.44, 0.04, sx * 0.36, 0.87, 0.06);
    B.rbox(M.canvas, 0.44, 0.44, 0.08, 0.04, sx * 0.36, 1.1, 0.3, -0.12, 0, 0);
    B.box(K, 0.4, 0.15, 0.04, sx * 0.36, 0.76, 0.06);                              // patas del asiento
  }
  B.rbox(M.canvas, 0.66, 0.1, 0.4, 0.04, 0, 0.92, 1.2);                             // banco trasero, entre los pasos de rueda
  B.rbox(M.canvas, 0.66, 0.32, 0.07, 0.03, 0, 1.1, 1.52, -0.1, 0, 0);
  B.box(K, 0.6, 0.2, 0.05, 0, 0.78, 1.2);
  // Pedestal de la ametralladora (entre los asientos delanteros y el banco)
  B.cyl(K, 0.045, 0.06, 0.74, 8, 0, 1.06, 0.62);
  B.cyl(K, 0.12, 0.14, 0.04, 10, 0, 0.71, 0.62);
  // Soporte de la rueda de repuesto, bidón con su soporte, antena y asideros
  B.box(K, 0.26, 0.05, 0.16, 0.3, 0.98, 1.72);
  B.rbox(P, 0.17, 0.44, 0.31, 0.02, -0.42, 0.98, 1.78);
  for (const dy of [-0.1, 0.1]) B.box(P, 0.18, 0.02, 0.32, -0.42, 0.98 + dy, 1.78);
  B.cyl(K, 0.025, 0.025, 0.05, 8, -0.42, 1.23, 1.7);
  B.box(K, 0.21, 0.04, 0.04, -0.42, 0.75, 1.78);
  B.box(K, 0.21, 0.04, 0.04, -0.42, 1.21, 1.78);
  B.cyl(K, 0.035, 0.045, 0.09, 8, -0.64, 1.22, 1.6);
  B.cyl(K, 0.007, 0.004, 1.6, 4, -0.64, 2.06, 1.6);
  for (const sx of [-1, 1]) B.torus(K, 0.06, 0.011, 4, 8, sx * 0.725, 1.08, 0.38, 0, Math.PI / 2, 0, Math.PI);
  const meshes = B.build(body);
  const spare = wheelMesh();
  spare.position.set(0.3 * S, 0.98 * S, 1.84 * S); spare.rotation.y = Math.PI / 2;
  body.add(spare);
  meshes.push(spare);

  // Marcas: estrellas del capó y de los laterales, franjas del bando en los costados del capó y la trasera
  B.add(M.star, starGeometry(0.2, 0.08), 0, 1.174, -1.05, -Math.PI / 2, 0, 0);
  for (const sx of [-1, 1]) B.add(M.star, starGeometry(0.09, 0.036), sx * 0.722, 1.05, AXZ, 0, sx * Math.PI / 2, 0);
  const tm = team === 'red' ? M.red : M.blue;
  B.box(tm, 0.5, 0.07, 0.012, -0.05, 1.08, 1.68);
  for (const sx of [-1, 1]) B.box(tm, 0.012, 0.07, 0.7, sx * 0.592, 1.06, -1.0);
  meshes.push(...B.build(body, { castShadow: false, mud: 0.5 }));

  // Ruedas: pivote (suspensión y dirección) → malla que rueda
  const wheels = [];
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const pivot = new THREE.Group();
    pivot.position.set(sx * TRK * S, WR * S, sz * AXZ * S);
    const spin = wheelMesh();
    pivot.add(spin);
    chassis.add(pivot);
    wheels.push({ pivot, spin, front: sz < 0, side: sx, x: sx * TRK * S, z: sz * AXZ * S, y0: WR * S, susp: 0, suspV: 0 });
  }
  return { root, body, chassis, wheels, meshes };
}
