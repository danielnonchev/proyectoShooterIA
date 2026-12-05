// Daño centralizado. TODO el daño pasa por ctx.combat.damage() para que los eventos sean coherentes.
//
// info = {
//   amount: number,
//   source: entity|null,      // quién causa el daño
//   team: 'blue'|'red'|null,  // equipo del causante
//   weapon: string,           // 'Fusil AR-7', 'Granada', ...
//   type: 'bullet'|'explosion'|'melee'|'fall'|'environment',
//   point?: Vector3, direction?: Vector3, headshot?: boolean
// }
import * as THREE from 'three';

const _c = new THREE.Vector3();
const _dir = new THREE.Vector3();

export class Combat {
  constructor(ctx) {
    this.ctx = ctx;
    // Toda explosión emitida por cualquier sistema aplica daño radial aquí.
    ctx.bus.on('explosion', (e) => this.radialDamage(e));
  }

  /** Aplica daño a una entidad. Devuelve el daño aplicado. */
  damage(target, info) {
    if (!target || !target.alive) return 0;
    const { config } = this.ctx;
    const amount = Math.max(0, info.amount || 0);
    if (amount <= 0) return 0;
    const sameTeam = info.team && target.team === info.team;
    if (sameTeam && !config.friendlyFire && info.source !== target) return 0;
    // Dentro de un vehículo blindado solo se muere si el vehículo explota
    if (target.inVehicle?.T?.armored && !info.vehicleKill) return 0;
    // Multijugador: la vida de un soldado remoto la lleva su dueño; se le envía el daño.
    if (target.netRemote && this.ctx.net) return this.ctx.net.remoteDamage(target, info);

    target.health = Math.max(0, target.health - amount);
    const full = { ...info, amount, target };
    if (target.onDamaged) target.onDamaged(full);
    this.ctx.bus.emit('entity:damaged', full);

    if (target.health <= 0) {
      target.alive = false;
      if (target.onKilled) target.onKilled(full);
      this.ctx.bus.emit('entity:killed', {
        victim: target, killer: info.source || null, weapon: info.weapon || '', headshot: !!info.headshot,
        type: info.type, point: info.point, direction: info.direction,
      });
    }
    return amount;
  }

  /**
   * Daño radial con caída lineal. Se llama automáticamente con el evento 'explosion'
   * { position, radius, damage, source, team, weapon }.
   * Si hay cobertura (terreno/estático) entre la explosión y el pecho, el daño se reduce al 25%.
   */
  radialDamage({ position, radius = 6, damage = 100, source = null, team = null, weapon = 'Explosión' }) {
    if (!damage || damage <= 0) return;
    const { entities, physics } = this.ctx;
    for (const e of entities.query({ center: position, radius: radius + 1 })) {
      _c.copy(e.position); _c.y += e.height * 0.5;
      const dist = _c.distanceTo(position);
      if (dist > radius) continue;
      let amount = damage * (1 - dist / radius);
      const eye = position.clone(); eye.y += 0.3;
      if (!physics.lineOfSight(eye, _c)) amount *= 0.25;
      if (amount < 1) continue;
      _dir.subVectors(_c, position).normalize();
      this.damage(e, {
        amount, source, team, weapon, type: 'explosion', point: _c.clone(), direction: _dir.clone(),
      });
    }
  }
}
