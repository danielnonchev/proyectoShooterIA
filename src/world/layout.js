// Diseño del mapa "Valle de Hierro" (datos puros, sin THREE ni DOM → testeable en Node).
// Coordenadas en metros. Jugable: -200..200 en X y Z. Azul al sur (+Z), rojo al norte (-Z).
import { mulberry32 } from '../core/noise.js';

export const MAP_HALF = 200;
export const HF_HALF = 256;          // extensión del heightmap fino (1 m/muestra)
export const HF_N = HF_HALF * 2 + 1; // 513 muestras por lado
export const FAR_HALF = 1296;        // extensión del anillo lejano
export const FAR_STEP = 16;          // resolución del heightmap lejano
export const FAR_N = FAR_HALF * 2 / FAR_STEP + 1; // 163

export const BASES = {
  blue: { x: 0, z: 172, r: 26 },
  red: { x: 0, z: -172, r: 26 },
};

export const FLAGS = [
  { id: 'A', name: 'Molino', x: -100, z: 100 },
  { id: 'B', name: 'Granja', x: 100, z: 86 },
  { id: 'C', name: 'Iglesia', x: 0, z: 0 },
  { id: 'D', name: 'Depósito', x: -92, z: -94 },
  { id: 'E', name: 'Puente', x: 96, z: -64 },
];

// Carreteras: type 'asphalt' (asfalto roto) o 'dirt' (camino de tierra). w = anchura total.
export const ROADS = [
  { type: 'asphalt', w: 6.5, pts: [[6, 236], [4, 190], [-2, 150], [-6, 110], [-3, 70], [0, 35], [0, 0], [1, -35], [4, -70], [2, -110], [-4, -150], [-6, -190], [-8, -236]] },
  { type: 'dirt', w: 4.5, pts: [[0, 0], [40, 1], [70, 8], [88, 30], [98, 60], [100, 86], [96, 120], [70, 150], [30, 168], [4, 180]] },
  { type: 'dirt', w: 4.5, pts: [[88, 30], [92, -10], [91, -50], [90, -88], [86, -120], [60, -155], [25, -168], [2, -175]] },
  { type: 'dirt', w: 4.5, pts: [[0, 0], [-40, 0], [-70, 8], [-92, 40], [-100, 80], [-100, 100], [-104, 112]] },
  { type: 'dirt', w: 4.5, pts: [[-70, 8], [-80, -30], [-90, -70], [-92, -94], [-80, -140], [-40, -165], [-2, -172]] },
  { type: 'dirt', w: 3.2, pts: [[-100, 100], [-60, 120], [-20, 150], [-4, 165]] },
  { type: 'dirt', w: 3.2, pts: [[91, -50], [130, -40], [170, -60], [215, -55]] },
  { type: 'dirt', w: 3.2, pts: [[-92, 40], [-140, 45], [-180, 70], [-220, 72]] },
];

// Arroyo seco que cruza el mapa de oeste a este, al norte del pueblo.
export const CREEK = [[-240, -28], [-185, -40], [-135, -36], [-80, -50], [-35, -64], [5, -68], [50, -80], [90, -90], [130, -86], [180, -102], [240, -98]];

// Campos de cultivo (rectángulos girados). type: 'plowed' (arado) | 'wheat' (rastrojo/trigo seco).
export const FIELDS = [
  { x: -58, z: 58, w: 62, d: 40, rot: 0.12, type: 'plowed' },
  { x: 56, z: 48, w: 54, d: 34, rot: -0.1, type: 'wheat' },
  { x: -150, z: 28, w: 44, d: 62, rot: 0.05, type: 'wheat' },
  { x: 150, z: 18, w: 46, d: 70, rot: -0.06, type: 'plowed' },
  { x: 45, z: -125, w: 52, d: 34, rot: 0.08, type: 'plowed' },
  { x: -40, z: -118, w: 40, d: 32, rot: -0.1, type: 'wheat' },
  { x: 150, z: -132, w: 44, d: 48, rot: 0.1, type: 'wheat' },
  { x: -52, z: 132, w: 40, d: 28, rot: -0.05, type: 'wheat' },
];

// Edificios (siempre alineados a ejes: los colisionadores son AABB).
// x,z centro; w ancho en X; d fondo en Z. doors: lados con puerta en planta baja ('n' = -Z, 's' = +Z, 'w' = -X, 'e' = +X).
export const BUILDINGS = [
  // ── Pueblo (alrededor de la plaza de la catedral) ──
  { x: 20, z: 16, w: 10, d: 8, floors: 2, style: 'brick', roof: 'gable', doors: ['n', 'e'], ruin: 0.25, balcony: 'n' },
  { x: 36, z: 17, w: 8, d: 9, floors: 1, style: 'plaster', roof: 'none', doors: ['n'], ruin: 0.6 },
  { x: 24, z: 34, w: 12, d: 9, floors: 3, style: 'concrete', roof: 'flat', doors: ['n', 'w'], ruin: 0.35 },
  { x: -19, z: 15, w: 9, d: 8, floors: 2, style: 'plaster', roof: 'gable', doors: ['n', 'w'], ruin: 0.3, balcony: 'n' },
  { x: -34, z: 18, w: 8, d: 8, floors: 2, style: 'brick', roof: 'none', doors: ['n'], ruin: 0.7 },
  { x: -20, z: 33, w: 10, d: 7, floors: 1, style: 'concrete', roof: 'flat', doors: ['n', 'e'], ruin: 0.2 },
  { x: -22, z: -18, w: 14, d: 10, floors: 2, style: 'plaster', roof: 'gable', doors: ['s', 'e'], ruin: 0.3, balcony: 's' },
  { x: -40, z: -17, w: 8, d: 8, floors: 2, style: 'brick', roof: 'gable', doors: ['s'], ruin: 0.45 },
  { x: -22, z: -38, w: 9, d: 8, floors: 1, style: 'brick', roof: 'gable', doors: ['s', 'e'], ruin: 0.3 },
  { x: 46, z: -28, w: 9, d: 8, floors: 2, style: 'plaster', roof: 'gable', doors: ['w', 's'], ruin: 0.3 },
  // casas nuevas a lo largo de la calle mayor y de los caminos
  { x: -9.6, z: 16, w: 6.6, d: 9, floors: 2, style: 'plaster', roof: 'gable', doors: ['e'], ruin: 0.15, balcony: 'e' },
  { x: -9.6, z: 29.5, w: 6.6, d: 9, floors: 3, style: 'plaster', roof: 'gable', doors: ['e'], ruin: 0.2, balcony: 'e' },
  { x: -9.6, z: 45, w: 7, d: 8, floors: 2, style: 'brick', roof: 'gable', doors: ['e'], ruin: 0.35 },
  { x: 9.8, z: 15.5, w: 6.6, d: 8, floors: 2, style: 'plaster', roof: 'gable', doors: ['w'], ruin: 0.2, balcony: 'w' },
  { x: 9.8, z: 28, w: 6.6, d: 9, floors: 2, style: 'brick', roof: 'gable', doors: ['w', 's'], ruin: 0.3 },
  { x: 10, z: 44, w: 7, d: 8, floors: 1, style: 'plaster', roof: 'gable', doors: ['w'], ruin: 0.4 },
  { x: 40, z: 32, w: 9, d: 8, floors: 2, style: 'plaster', roof: 'gable', doors: ['w', 'n'], ruin: 0.25, balcony: 'w' },
  { x: -9.6, z: -15, w: 6.6, d: 9, floors: 2, style: 'brick', roof: 'gable', doors: ['e'], ruin: 0.2, balcony: 'e' },
  { x: -9.6, z: -30, w: 6.6, d: 10, floors: 3, style: 'plaster', roof: 'gable', doors: ['e'], ruin: 0.25, balcony: 'e' },
  { x: -9.5, z: -46, w: 7, d: 8, floors: 2, style: 'plaster', roof: 'gable', doors: ['e'], ruin: 0.35 },
  { x: -40, z: -34, w: 9, d: 8, floors: 2, style: 'plaster', roof: 'gable', doors: ['n', 'e'], ruin: 0.3 },
  { x: 10.5, z: -41, w: 7, d: 8, floors: 2, style: 'plaster', roof: 'gable', doors: ['w'], ruin: 0.3, balcony: 'w' },
  { x: 25, z: -40, w: 10, d: 8, floors: 2, style: 'brick', roof: 'gable', doors: ['n', 'w'], ruin: 0.35 },
  { x: -54, z: -7, w: 8, d: 7, floors: 2, style: 'plaster', roof: 'gable', doors: ['s'], ruin: 0.3, balcony: 's' },
  { x: -55, z: 16, w: 8, d: 8, floors: 1, style: 'brick', roof: 'gable', doors: ['n'], ruin: 0.45 },
  { x: 56, z: -8, w: 8, d: 7, floors: 2, style: 'plaster', roof: 'gable', doors: ['s'], ruin: 0.35, balcony: 's' },
  { x: 52, z: 18, w: 8, d: 8, floors: 1, style: 'plaster', roof: 'gable', doors: ['n', 'w'], ruin: 0.4 },
  // caseríos
  { x: 114, z: 74, w: 10, d: 8, floors: 2, style: 'plaster', roof: 'gable', doors: ['w', 's'], ruin: 0.3 },
  { x: -86, z: 118, w: 8, d: 6, floors: 1, style: 'brick', roof: 'gable', doors: ['e', 's'], ruin: 0.4 },
  { x: 112, z: -54, w: 8, d: 7, floors: 2, style: 'brick', roof: 'gable', doors: ['w'], ruin: 0.4 },
  { x: -76, z: -110, w: 8, d: 6, floors: 1, style: 'concrete', roof: 'flat', doors: ['e', 'n'], ruin: 0.2 },
  // Especiales
  { x: 92, z: 104, w: 14, d: 10, floors: 1, floorH: 5.5, style: 'wood', roof: 'gable', doors: ['w', 'e'], bigDoors: true, ruin: 0.35, kind: 'barn' },
  { x: -112, z: -96, w: 22, d: 14, floors: 1, floorH: 6.5, style: 'concrete', roof: 'flatBroken', doors: ['e', 'w'], bigDoors: true, ruin: 0.2, kind: 'warehouse' },
];

// Catedral gótica junto a la plaza (ver cathedral.js). Fachada oeste en x0; ábside hasta x1.
export const CATHEDRAL = { x0: 14, x1: 47, z0: -25, z1: -3, zc: -14 };
export const WINDMILL = { x: -116, z: 112, r: 3.6, height: 11 };
export const BRIDGE = { x: 90, z0: -104, z1: -73, w: 6 };

// Muros sueltos semiderruidos (alineados a ejes). axis 'x' = el muro corre en X.
export const RUINED_WALLS = [
  { x: 62, z: 92, len: 9, axis: 'x', h: 2.6 },
  { x: -62, z: -72, len: 8, axis: 'z', h: 2.4 },
  { x: 30, z: -96, len: 10, axis: 'x', h: 2.2 },
  { x: -132, z: 62, len: 7, axis: 'z', h: 2.8 },
  { x: 140, z: -36, len: 8, axis: 'x', h: 2.5 },
  { x: -10, z: 92, len: 7, axis: 'x', h: 2.0 },
  { x: 8, z: -104, len: 6, axis: 'z', h: 2.3 },
  { x: 58, z: 4, len: 6, axis: 'z', h: 2.4 },
];

// Trincheras (polilíneas). side: lado del parapeto (hacia el enemigo) en Z: -1 = norte, +1 = sur.
export const TRENCHES = [
  { pts: [[-46, 131], [-28, 126], [-12, 131], [10, 126], [28, 131], [46, 127]], side: -1 },
  { pts: [[-46, -131], [-28, -126], [-12, -131], [10, -126], [28, -131], [46, -127]], side: 1 },
  { pts: [[-112, -72], [-96, -76], [-80, -72]], side: 1 },
  { pts: [[-118, 84], [-102, 80], [-86, 84]], side: -1 },
];

// Vehículos destruidos. rot = guiñada (múltiplos de 90° ± poco, por los AABB).
export const VEHICLES = [
  { type: 'tank', x: -9, z: 62, rot: 0.08 },
  { type: 'tank', x: 72, z: -110, rot: Math.PI / 2 - 0.1 },
  { type: 'truck', x: 58, z: 9, rot: Math.PI / 2 + 0.06 },
  { type: 'truck', x: -78, z: -22, rot: 0.1 },
  { type: 'truck', x: 98, z: -46, rot: -0.05 },
  { type: 'car', x: 7, z: -24, rot: 0.15 },
  { type: 'car', x: -48, z: 4, rot: Math.PI / 2 - 0.2 },
  { type: 'car', x: 104, z: 64, rot: 0.3 },
  { type: 'apc', x: -6, z: -112, rot: Math.PI + 0.05 },
  { type: 'apc', x: 112, z: 120, rot: Math.PI / 2 },
];

// ───────────── Utilidades geométricas ─────────────
export function distToSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = ax + dx * t - px, qz = az + dz * t - pz;
  return Math.sqrt(qx * qx + qz * qz);
}

/** Polilínea preprocesada para consultas de distancia rápidas (con cajas por segmento). */
export function makePolyline(pts, margin = 0) {
  const segs = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    segs.push({
      ax, az, bx, bz,
      minX: Math.min(ax, bx) - margin, maxX: Math.max(ax, bx) + margin,
      minZ: Math.min(az, bz) - margin, maxZ: Math.max(az, bz) + margin,
    });
  }
  return {
    segs,
    /** Distancia mínima (o `cap` si está más lejos que el margen de todas las cajas). */
    dist(x, z, cap = Infinity) {
      let best = cap;
      for (const s of segs) {
        if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
        const d = distToSegment(x, z, s.ax, s.az, s.bx, s.bz);
        if (d < best) best = d;
      }
      return best;
    },
  };
}

/** Punto en coordenadas locales de un rectángulo girado: devuelve {u, v} (u en el eje "w", v en el eje "d"). */
export function toRectLocal(rect, x, z) {
  const c = Math.cos(rect.rot || 0), s = Math.sin(rect.rot || 0);
  const dx = x - rect.x, dz = z - rect.z;
  return { u: dx * c + dz * s, v: -dx * s + dz * c };
}

export function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// ───────────── Elementos generados con semilla (cráteres) ─────────────
function rectBlocked(x, z, pad) {
  for (const b of BUILDINGS) {
    if (Math.abs(x - b.x) < b.w / 2 + pad && Math.abs(z - b.z) < b.d / 2 + pad) return true;
  }
  const c = CATHEDRAL;
  if (x > c.x0 - 4 - pad && x < c.x1 + pad && z > c.z0 - 2 - pad && z < c.z1 + pad) return true;
  return false;
}

export function generateCraters(seed = 7) {
  const rand = mulberry32(seed);
  const out = [];
  let guard = 0;
  while (out.length < 46 && guard++ < 4000) {
    const x = (rand() * 2 - 1) * 190, z = (rand() * 2 - 1) * 150;
    const r = 1.8 + rand() * rand() * 5.5;
    if (rectBlocked(x, z, r + 4)) continue;
    let bad = false;
    for (const f of FLAGS) if (Math.hypot(x - f.x, z - f.z) < 15 + r) bad = true;
    for (const t of ['blue', 'red']) if (Math.hypot(x - BASES[t].x, z - BASES[t].z) < BASES[t].r + r + 6) bad = true;
    if (Math.abs(x - BRIDGE.x) < 8 && z > BRIDGE.z0 - 6 && z < BRIDGE.z1 + 6) bad = true;
    for (const c of out) if (Math.hypot(x - c.x, z - c.z) < c.r + r + 3) bad = true;
    if (bad) continue;
    // Más cráteres en la franja central (tierra de nadie)
    if (Math.abs(z) > 110 && rand() < 0.6) continue;
    out.push({ x, z, r, depth: 0.35 * r * (0.7 + rand() * 0.4) });
  }
  return out;
}

/** Rectángulos donde el terreno se aplana (bases, banderas, edificios, plaza). */
export function getPads() {
  const pads = [];
  for (const t of ['blue', 'red']) {
    const b = BASES[t];
    pads.push({ kind: 'circle', x: b.x, z: b.z, r: b.r, fall: 18, strength: 1 });
  }
  for (const f of FLAGS) pads.push({ kind: 'circle', x: f.x, z: f.z, r: 13, fall: 12, strength: 0.9 });
  pads.push({ kind: 'circle', x: 0, z: 0, r: 58, fall: 30, strength: 0.85 }); // pueblo
  for (const b of BUILDINGS) pads.push({ kind: 'rect', x: b.x, z: b.z, hw: b.w / 2 + 1.5, hd: b.d / 2 + 1.5, fall: 5, strength: 1 });
  const c = CATHEDRAL;
  pads.push({ kind: 'rect', x: (c.x0 + c.x1) / 2 - 2, z: (c.z0 + c.z1) / 2, hw: (c.x1 - c.x0) / 2 + 4, hd: (c.z1 - c.z0) / 2 + 2, fall: 6, strength: 1 });
  pads.push({ kind: 'circle', x: WINDMILL.x, z: WINDMILL.z, r: WINDMILL.r + 2, fall: 5, strength: 1 });
  return pads;
}
