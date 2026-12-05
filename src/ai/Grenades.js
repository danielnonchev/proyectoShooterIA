// Granadas de respaldo para la IA: solo se usan si weapons.throwGrenade() no existe.
// Pool fijo de mallas, balística simple con rebotes contra terreno y estáticos; al detonar emite 'explosion'
// (Combat aplica el daño, Effects lo pinta y Audio lo suena).
import * as THREE from 'three';

const POOL = 8;
const _p = new THREE.Vector3();
const _n = new THREE.Vector3();

export class FallbackGrenades {
  constructor(ctx) {
    this.ctx = ctx;
    this.items = [];
    const geo = new THREE.CylinderGeometry(0.035, 0.035, 0.1, 8);
    const mat = new THREE.MeshStandardMaterial({ color: '#3b4232', roughness: 0.7, metalness: 0.3 });
    for (let i = 0; i < POOL; i++) {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.visible = false;
      ctx.scene.add(mesh);
      this.items.push({ mesh, active: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(), fuse: 0, owner: null, team: null });
    }
  }

  throw({ origin, velocity, owner = null, team = null, fuse = 3.5 }) {
    let g = this.items.find((x) => !x.active);
    if (!g) return null;
    g.active = true;
    g.pos.copy(origin);
    g.vel.copy(velocity);
    g.fuse = fuse;
    g.owner = owner;
    g.team = team;
    g.mesh.visible = true;
    g.mesh.position.copy(origin);
    return g;
  }

  update(dt) {
    const { physics, bus } = this.ctx;
    for (const g of this.items) {
      if (!g.active) continue;
      g.fuse -= dt;
      g.vel.y += physics.gravity * dt;
      _p.copy(g.pos).addScaledVector(g.vel, dt);
      // estáticos
      if (physics.isInsideStatic(_p)) {
        // rebote simple: invierte la componente dominante
        const ax = Math.abs(g.vel.x), ay = Math.abs(g.vel.y), az = Math.abs(g.vel.z);
        if (ay >= ax && ay >= az) g.vel.y *= -0.3;
        else if (ax >= az) g.vel.x *= -0.35;
        else g.vel.z *= -0.35;
        g.vel.multiplyScalar(0.6);
        _p.copy(g.pos);
      }
      // terreno
      const h = physics.getHeightAt(_p.x, _p.z) + 0.04;
      if (_p.y < h) {
        _p.y = h;
        physics.getNormalAt(_p.x, _p.z, _n);
        const vn = g.vel.dot(_n);
        if (vn < 0) g.vel.addScaledVector(_n, -1.35 * vn);
        g.vel.multiplyScalar(0.55);
        if (g.vel.lengthSq() < 0.04) g.vel.set(0, 0, 0);
      }
      g.pos.copy(_p);
      g.mesh.position.copy(_p);
      g.mesh.rotation.x += dt * 9 * Math.min(1, g.vel.length() * 0.2);
      g.mesh.rotation.z += dt * 5 * Math.min(1, g.vel.length() * 0.2);
      if (g.fuse <= 0) {
        g.active = false;
        g.mesh.visible = false;
        bus.emit('explosion', {
          position: g.pos.clone().setY(g.pos.y + 0.1), radius: 8, damage: 115,
          source: g.owner, team: g.team, weapon: 'Granada', size: 'medium',
        });
        g.owner = null;
      }
    }
  }

  clear() {
    for (const g of this.items) { g.active = false; g.mesh.visible = false; g.owner = null; }
  }
}
