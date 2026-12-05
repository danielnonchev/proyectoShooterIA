// Cohetes del lanzacohetes LC-90: proyectil lento con caída, estela de humo y explosión al impactar.
// El daño a la infantería va por el evento 'explosion' (Combat); el daño a vehículos lo calcula Vehicles
// con `vehicleDamage` y el blindaje por zonas (`directVehicle` = impacto directo en el casco).
// Las réplicas de red (replica:true) solo dibujan: su explosión no hace daño.
import * as THREE from 'three';
import { makeRocketMesh } from './models.js';
import { smokePuff } from '../effects/recipes.js';

const MAX_ROCKETS = 8;
const FWD = new THREE.Vector3(0, 0, -1);
const _d = new THREE.Vector3();
const _p = new THREE.Vector3();

let _glowGeo = null, _glowMat = null;
function glowMesh() {
  if (!_glowGeo) {
    _glowGeo = new THREE.SphereGeometry(0.07, 8, 6);
    _glowMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(6, 3.2, 1.2), transparent: true, opacity: 0.9, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false, fog: false,
    });
  }
  const m = new THREE.Mesh(_glowGeo, _glowMat);
  m.position.z = 0.5;
  m.scale.set(1, 1, 2.2);
  return m;
}

export class RocketPool {
  constructor(ctx) {
    this.ctx = ctx;
    this.active = [];
    this.free = [];
  }

  _mesh() {
    const r = this.free.pop();
    if (r) return r;
    const g = makeRocketMesh();
    g.add(glowMesh());
    g.name = 'Cohete';
    return g;
  }

  /**
   * p = {origin, direction, owner, team, weapon, rocket:{speed, gravity, life, damage, radius, vehicle}, replica}
   */
  fire(p) {
    if (!p?.origin || !p?.direction) return null;
    if (this.active.length >= MAX_ROCKETS) this._remove(0);
    const R = p.rocket;
    const mesh = this._mesh();
    mesh.position.copy(p.origin);
    _d.copy(p.direction).normalize();
    mesh.quaternion.setFromUnitVectors(FWD, _d);
    this.ctx.scene.add(mesh);
    const r = {
      mesh, pos: p.origin.clone(), vel: _d.clone().multiplyScalar(R.speed * 0.7), life: R.life, age: 0, R,
      owner: p.owner || null, team: p.team || null, weapon: p.weapon || 'Lanzacohetes', replica: !!p.replica, trail: 0,
    };
    this.active.push(r);
    // Fogonazo y polvo de salida (sin daño)
    const fx = this.ctx.systems.effects;
    try { fx?.spawnMuzzleFlash?.(p.origin, _d, 2.2); } catch { /* */ }
    return r;
  }

  _remove(i) {
    const r = this.active[i];
    r.mesh.removeFromParent();
    this.free.push(r.mesh);
    this.active.splice(i, 1);
  }

  clear() { while (this.active.length) this._remove(0); }

  _explode(r, point, hit) {
    const R = r.R;
    this.ctx.bus.emit('explosion', {
      position: point.clone(), radius: R.radius, damage: r.replica ? 0 : R.damage, source: r.owner, team: r.team,
      weapon: r.weapon, size: 'medium', replica: r.replica, atRocket: true, vehicleDamage: R.vehicle,
      directVehicle: hit?.collider?.userData?.vehicle || null,
    });
  }

  update(dt) {
    if (!this.active.length) return;
    const { physics } = this.ctx;
    const fx = this.ctx.systems.effects;
    const q = this.ctx.config.preset?.maxParticles >= 3000 ? 1 : 0.5;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const r = this.active[i];
      const R = r.R;
      r.age += dt;
      r.life -= dt;
      // Motor: acelera hasta la velocidad de crucero en ~0,3 s; después solo cae
      const sp = r.vel.length();
      if (sp < R.speed) r.vel.multiplyScalar(Math.min(R.speed, sp + R.speed * 1.2 * dt) / sp);
      r.vel.y -= R.gravity * dt;
      const step = r.vel.length() * dt;
      _d.copy(r.vel).normalize();
      const hit = physics.raycast(r.pos, _d, step + 0.1, { ignore: r.owner });
      if (hit || r.life <= 0) {
        const pt = hit ? _p.copy(hit.point).addScaledVector(_d, -0.15) : _p.copy(r.pos);
        this._explode(r, pt, hit);
        this._remove(i);
        continue;
      }
      r.pos.addScaledVector(r.vel, dt);
      r.mesh.position.copy(r.pos);
      r.mesh.quaternion.setFromUnitVectors(FWD, _d);
      // Estela de humo gris claro (partículas del sistema de efectos)
      if (fx?.particles) {
        r.trail += dt * 34 * q * (r.age < 1.5 ? 1 : 0.6);
        while (r.trail >= 1) {
          r.trail -= 1;
          _p.copy(r.pos).addScaledVector(_d, -0.6 - Math.random() * step);
          try { smokePuff(fx, _p.x, _p.y, _p.z, 0.22, 0.55, { life: 2.2, rise: 0.3, grow: 0.7, alpha: 0.55, buoy: 0.2, wind: 0.5 }); } catch { /* */ }
        }
      }
    }
  }
}
