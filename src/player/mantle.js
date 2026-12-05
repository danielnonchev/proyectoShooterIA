// Detección de obstáculos saltables (mantle = encaramarse, vault = saltar por encima).
import * as THREE from 'three';

const _qbox = new THREE.Box3();
const _list = [];
const _tmp = new THREE.Vector3();

/**
 * Cima del obstáculo en la columna (x,z): el techo más alto de las cajas que empiezan por debajo de `yMaxStart`
 * y terminan por encima de `yMin`. Devuelve también si la cima viene de un estático (no del terreno).
 */
function columnTop(physics, x, z, yMin, yMaxStart, halfW, out) {
  const terrain = physics.getHeightAt(x, z);
  let top = terrain, collider = null;
  _qbox.min.set(x - halfW, yMin, z - halfW);
  _qbox.max.set(x + halfW, yMaxStart, z + halfW);
  _list.length = 0;
  physics.queryBox(_qbox, _list);
  for (let i = 0; i < _list.length; i++) {
    const c = _list[i];
    if (c.box.min.y < yMaxStart && c.box.max.y > top) { top = c.box.max.y; collider = c; }
  }
  out.top = top;
  out.terrain = terrain;
  out.collider = collider;
  return out;
}

const _col = { top: 0, terrain: 0, collider: null };

/** ¿Cabe un cilindro en `p` sin que lo empujen los estáticos? */
function fits(physics, p, radius, height) {
  _tmp.copy(p);
  physics.resolveCylinder(_tmp, radius * 0.92, height, 0.08);
  const dx = _tmp.x - p.x, dz = _tmp.z - p.z;
  return dx * dx + dz * dz < 0.06 * 0.06;
}

/**
 * Busca un obstáculo saltable delante del jugador.
 * @param {PhysicsWorld} physics
 * @param {THREE.Vector3} pos  pies
 * @param {THREE.Vector3} fwd  dirección horizontal normalizada
 * @param {number} radius
 * @param {{min:number, max:number}} lim  alturas mínima y máxima relativas a los pies
 * @returns {null | {type:'climb'|'vault', ledgeY:number, start:Vector3, over:Vector3, end:Vector3,
 *                   stance:'stand'|'crouch', surface:string, height:number}}
 */
export function findMantle(physics, pos, fwd, radius, lim) {
  const y = pos.y;
  const maxH = lim.max, minH = lim.min;

  // 1) Borde frontal del obstáculo
  let d0 = -1, H = 0, surface = 'concrete';
  for (let s = 0.04; s <= 0.8; s += 0.08) {
    const d = radius + s;
    const x = pos.x + fwd.x * d, z = pos.z + fwd.z * d;
    columnTop(physics, x, z, y + 0.05, y + maxH, 0.07, _col);
    const rel = _col.top - y;
    if (_col.collider && _col.top > _col.terrain + 0.12) {
      if (rel > maxH + 0.03) return null;           // muro demasiado alto
      if (rel >= minH) { d0 = d; H = _col.top; surface = _col.collider.material || 'concrete'; break; }
    } else if (rel > 0.6) {
      return null;                                  // ladera de terreno muy empinada: no es un obstáculo
    }
  }
  if (d0 < 0) return null;

  // 2) Profundidad del obstáculo (¿muro fino → saltar por encima, o plataforma → encaramarse?)
  let farEdge = -1, landY = H;
  for (let s = d0 + 0.08; s <= d0 + 1.6; s += 0.08) {
    const x = pos.x + fwd.x * s, z = pos.z + fwd.z * s;
    columnTop(physics, x, z, y + 0.05, H + 0.35, 0.07, _col);
    if (_col.top > H + 0.3) {
      // Algo más alto justo detrás: solo vale si hay sitio para ponerse encima antes
      if (s - d0 < radius * 2 + 0.1) return null;
      break;
    }
    if (_col.top < H - 0.3) { farEdge = s; landY = _col.top; break; }
  }

  // Espacio para la cabeza en la posición actual
  const ceilHere = physics.getCeilingHeight(pos.x, pos.z, y + 0.1, radius);
  if (ceilHere < H + 0.95) return null;

  const start = pos.clone();
  const depth = farEdge < 0 ? Infinity : farEdge - d0;

  if (depth <= 0.95) {
    // ── Vault: por encima de un muro bajo, aterrizando al otro lado ──
    const mid = (d0 + farEdge) * 0.5;
    const over = new THREE.Vector3(pos.x + fwd.x * mid, H + 0.22, pos.z + fwd.z * mid);
    const ceilOver = physics.getCeilingHeight(over.x, over.z, H + 0.02, radius);
    if (ceilOver < H + 0.95) return null;
    const endD = farEdge + radius + 0.18;
    const end = new THREE.Vector3(pos.x + fwd.x * endD, 0, pos.z + fwd.z * endD);
    const ground = physics.getGroundHeight(end.x, end.z, H - 0.05, radius, 0);
    // Si la caída al otro lado es grande, el vault termina en el aire y la gravedad hace el resto.
    end.y = H - ground > 1.0 ? H - 0.15 : ground;
    if (!fits(physics, end, radius, 1.2)) return null;
    const ceilEnd = physics.getCeilingHeight(end.x, end.z, end.y + 0.05, radius);
    if (ceilEnd - end.y < 1.25) return null;
    return {
      type: 'vault', ledgeY: H, start, over, end, height: H - y, surface,
      stance: ceilEnd - end.y >= 1.85 ? 'stand' : 'crouch', landY,
    };
  }

  // ── Climb: encaramarse a la plataforma ──
  const endD = d0 + radius + 0.14;
  const end = new THREE.Vector3(pos.x + fwd.x * endD, 0, pos.z + fwd.z * endD);
  end.y = physics.getGroundHeight(end.x, end.z, H + 0.05, radius, 0.1);
  if (Math.abs(end.y - H) > 0.25) return null;
  const ceilEnd = physics.getCeilingHeight(end.x, end.z, end.y + 0.05, radius);
  if (ceilEnd - end.y < 1.25) return null;
  const stance = ceilEnd - end.y >= 1.85 ? 'stand' : 'crouch';
  if (!fits(physics, end, radius, stance === 'stand' ? 1.8 : 1.2)) return null;
  const over = new THREE.Vector3(pos.x + fwd.x * (d0 - 0.05), H + 0.06, pos.z + fwd.z * (d0 - 0.05));
  return { type: 'climb', ledgeY: H, start, over, end, height: H - y, surface, stance, landY: H };
}
