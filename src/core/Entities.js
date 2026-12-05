// Registro de entidades combatientes (jugador y soldados IA).
//
// Interfaz mínima de una entidad (ver ARCHITECTURE.md §4):
// {
//   id, team: 'blue'|'red', isPlayer: bool, name: string,
//   position: THREE.Vector3   // posición de los PIES
//   velocity: THREE.Vector3,
//   radius: number,           // ~0.35
//   height: number,           // 1.8 de pie, 1.2 agachado, 0.5 tumbado
//   health, maxHealth, alive,
//   object3D: THREE.Object3D, // malla visible (null para el jugador)
//   getEyePosition(target: Vector3): Vector3,
//   onDamaged?(info), onKilled?(info),
//   raycast?(origin, dir, maxDist) -> { distance, point, normal, headshot } | null   // opcional, sustituye al cilindro por defecto
// }
import * as THREE from 'three';

export class EntityManager {
  constructor(bus) {
    this.bus = bus;
    this.list = [];
    this._nextId = 1;
  }

  add(entity) {
    if (entity.id == null) entity.id = this._nextId++;
    if (!this.list.includes(entity)) this.list.push(entity);
    this.bus.emit('entity:added', { entity });
    return entity;
  }

  remove(entity) {
    const i = this.list.indexOf(entity);
    if (i >= 0) { this.list.splice(i, 1); this.bus.emit('entity:removed', { entity }); }
  }

  all() { return this.list; }

  get player() { return this.list.find((e) => e.isPlayer) || null; }

  /**
   * Consulta entidades.
   * @param {{team?:string, notTeam?:string, alive?:boolean, center?:THREE.Vector3, radius?:number, exclude?:object}} q
   */
  query(q = {}) {
    const out = [];
    const r2 = q.radius != null ? q.radius * q.radius : Infinity;
    const aliveOnly = q.alive !== false;
    for (const e of this.list) {
      if (aliveOnly && !e.alive) continue;
      if (q.team && e.team !== q.team) continue;
      if (q.notTeam && e.team === q.notTeam) continue;
      if (q.exclude && e === q.exclude) continue;
      if (q.center && e.position.distanceToSquared(q.center) > r2) continue;
      out.push(e);
    }
    return out;
  }

  /** Entidad viva más cercana que cumpla el filtro. */
  nearest(center, q = {}) {
    let best = null, bestD = Infinity;
    for (const e of this.query(q)) {
      const d = e.position.distanceToSquared(center);
      if (d < bestD) { bestD = d; best = e; }
    }
    return best;
  }
}

/** Utilidad: punto central (pecho) de una entidad. */
export function entityCenter(e, target = new THREE.Vector3()) {
  return target.copy(e.position).setY(e.position.y + e.height * 0.6);
}
