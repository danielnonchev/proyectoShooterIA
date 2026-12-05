// Claros y senderos del bosque de los flancos (datos puros, sin THREE ni DOM).
// Los senderos recorren los bosques laterales de norte a sur para poder flanquear a cubierto;
// los claros son pequeñas praderas dentro del bosque. Los usan heightfield.js (máscara de bosque y camino)
// y vegetation.js (no plantar árboles encima).
import { makePolyline, smoothstep } from './layout.js';

export const FOREST_CLEARINGS = [
  { x: -158, z: 95, r: 13 },
  { x: -166, z: -104, r: 12 },
  { x: 166, z: -80, r: 11 },
];

export const FOREST_TRAILS = [
  // oeste
  { w: 2.6, pts: [[-120, -182], [-142, -160], [-160, -128], [-166, -104], [-163, -62], [-182, -18], [-186, 28], [-180, 70], [-158, 95], [-146, 132], [-122, 168], [-112, 184]] },
  // este
  { w: 2.6, pts: [[120, -186], [150, -178], [180, -160], [185, -128], [180, -100], [166, -80], [184, -40], [186, 8], [184, 58], [176, 92], [150, 128], [128, 166], [114, 184]] },
];

const _trails = FOREST_TRAILS.map((t) => ({ ...t, line: makePolyline(t.pts, 6), far: makePolyline(t.pts, 30) }));

/** 0..1: dentro de un claro (1 en el centro, borde irregular). */
export function clearingMask(x, z, wobble = 0) {
  let m = 0;
  for (const c of FOREST_CLEARINGS) {
    const d = Math.hypot(x - c.x, z - c.z);
    if (d > c.r + 8) continue;
    const a = Math.atan2(z - c.z, x - c.x);
    const rr = c.r * (1 + 0.18 * Math.sin(a * 3 + c.x) + 0.1 * Math.sin(a * 5 + c.z)) + wobble;
    m = Math.max(m, 1 - smoothstep(rr - 4, rr + 2, d));
  }
  return m;
}

/** 0..1: sobre un sendero (1 en el eje). */
export function trailMask(x, z) {
  let m = 0;
  for (const t of _trails) {
    const d = t.line.dist(x, z, 6);
    if (d >= 6) continue;
    m = Math.max(m, 1 - smoothstep(t.w * 0.35, t.w * 0.5 + 0.9, d));
  }
  return m;
}

/** Distancia al sendero más cercano (cap = 30). */
export function trailDist(x, z) {
  let d = 30;
  for (const t of _trails) d = Math.min(d, t.far.dist(x, z, 30));
  return d;
}
