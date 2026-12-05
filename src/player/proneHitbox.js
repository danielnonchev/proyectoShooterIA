// Hitbox del jugador tumbado: cápsula horizontal (cuerpo) + esfera (cabeza) orientadas según el yaw.
import * as THREE from 'three';

const _pa = new THREE.Vector3();
const _pb = new THREE.Vector3();
const _hc = new THREE.Vector3();

/** Rayo vs cápsula (segmento pa-pb, radio r). Devuelve t o -1. */
function rayCapsule(ro, rd, pa, pb, r) {
  const bax = pb.x - pa.x, bay = pb.y - pa.y, baz = pb.z - pa.z;
  const oax = ro.x - pa.x, oay = ro.y - pa.y, oaz = ro.z - pa.z;
  const baba = bax * bax + bay * bay + baz * baz;
  const bard = bax * rd.x + bay * rd.y + baz * rd.z;
  const baoa = bax * oax + bay * oay + baz * oaz;
  const rdoa = rd.x * oax + rd.y * oay + rd.z * oaz;
  const oaoa = oax * oax + oay * oay + oaz * oaz;
  const a = baba - bard * bard;
  if (a > 1e-9) {
    const b = baba * rdoa - baoa * bard;
    const c = baba * oaoa - baoa * baoa - r * r * baba;
    const h = b * b - a * c;
    if (h < 0) return -1;
    const t = (-b - Math.sqrt(h)) / a;
    const yy = baoa + t * bard;
    if (yy > 0 && yy < baba) return t;
  }
  // Tapas esféricas
  let best = -1;
  for (let k = 0; k < 2; k++) {
    const p = k === 0 ? pa : pb;
    const ox = ro.x - p.x, oy = ro.y - p.y, oz = ro.z - p.z;
    const b = rd.x * ox + rd.y * oy + rd.z * oz;
    const c = ox * ox + oy * oy + oz * oz - r * r;
    const h = b * b - c;
    if (h > 0) {
      const t = -b - Math.sqrt(h);
      if (t >= 0 && (best < 0 || t < best)) best = t;
    }
  }
  return best;
}

function raySphere(ro, rd, c, r) {
  const ox = ro.x - c.x, oy = ro.y - c.y, oz = ro.z - c.z;
  const b = rd.x * ox + rd.y * oy + rd.z * oz;
  const cc = ox * ox + oy * oy + oz * oz - r * r;
  const h = b * b - cc;
  if (h < 0) return -1;
  const t = -b - Math.sqrt(h);
  return t >= 0 ? t : -1;
}

/**
 * Raycast contra el cuerpo tumbado. `pos` = pies (centro de cadera en el suelo), `yaw` = orientación.
 * @returns {{distance, point, normal, headshot} | null}
 */
export function proneRaycast(pos, yaw, origin, dir, maxDist) {
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  // Piernas detrás, torso delante; cabeza al frente.
  _pa.set(pos.x - fx * 0.85, pos.y + 0.17, pos.z - fz * 0.85);
  _pb.set(pos.x + fx * 0.42, pos.y + 0.22, pos.z + fz * 0.42);
  _hc.set(pos.x + fx * 0.62, pos.y + 0.27, pos.z + fz * 0.62);
  const tb = rayCapsule(origin, dir, _pa, _pb, 0.2);
  const th = raySphere(origin, dir, _hc, 0.13);
  let t = -1, headshot = false;
  if (tb >= 0) t = tb;
  if (th >= 0 && (t < 0 || th < t)) { t = th; headshot = true; }
  if (t < 0 || t > maxDist) return null;
  const point = new THREE.Vector3().copy(dir).multiplyScalar(t).add(origin);
  let normal;
  if (headshot) normal = new THREE.Vector3().subVectors(point, _hc).normalize();
  else {
    // Normal respecto al punto más cercano del eje de la cápsula
    const bax = _pb.x - _pa.x, bay = _pb.y - _pa.y, baz = _pb.z - _pa.z;
    const len2 = bax * bax + bay * bay + baz * baz;
    let u = ((point.x - _pa.x) * bax + (point.y - _pa.y) * bay + (point.z - _pa.z) * baz) / len2;
    u = Math.max(0, Math.min(1, u));
    normal = new THREE.Vector3(point.x - (_pa.x + bax * u), point.y - (_pa.y + bay * u), point.z - (_pa.z + baz * u)).normalize();
  }
  return { distance: t, point, normal, headshot };
}
