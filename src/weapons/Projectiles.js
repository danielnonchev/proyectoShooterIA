// Granadas de mano (rebote, fricción, mecha, explosión) y casquillos expulsados (instanciados).
import * as THREE from 'three';
import { makeGrenadeMesh } from './models.js';
import { getMaterials } from './materials.js';

const _n = new THREE.Vector3();
const _vt = new THREE.Vector3();
const _disp = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _qs = new THREE.Quaternion();
const _sc = new THREE.Vector3();
const _ax = new THREE.Vector3();
const _opts = { entities: false };

const HARD = new Set(['concrete', 'asphalt', 'metal', 'rock', 'brick']);
const SOFT = new Set(['grass', 'dirt', 'mud', 'sand', 'sandbag', 'flesh']);

class Grenade {
  constructor(parent) {
    this.active = false;
    this.mesh = makeGrenadeMesh(false, true);
    this.mesh.visible = false;
    parent.add(this.mesh);
    this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3();
    this.spin = new THREE.Vector3(); this.fuse = 0; this.owner = null; this.team = null;
    this.rest = false; this.bounceT = 0;
  }
}

export class GrenadePool {
  constructor(ctx, size = 8) {
    this.ctx = ctx;
    this.pool = [];
    for (let i = 0; i < size; i++) this.pool.push(new Grenade(ctx.scene));
    this.cursor = 0;
  }

  throw({ origin, velocity, owner = null, team = null, fuse = 3.5, damage = 150, remote = false, smoke = false }) {
    let g = null;
    for (const c of this.pool) if (!c.active) { g = c; break; }
    if (!g) { g = this.pool[this.cursor]; this.cursor = (this.cursor + 1) % this.pool.length; }
    g.active = true; g.rest = false;
    g.pos.copy(origin); g.vel.copy(velocity);
    g.spin.set((Math.random() - 0.5) * 14, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 14);
    g.fuse = fuse; g.owner = owner; g.team = team || (owner && owner.team) || null;
    g.damage = damage; // 0 = copia visual de una granada de otro jugador (el daño lo calcula su dueño)
    g.smoke = !!smoke; // granada de humo: cortina, sin daño
    g.mesh.visible = true; g.mesh.position.copy(g.pos);
    g.mesh.quaternion.set(0, 0, 0, 1);
    g.bounceT = 0;
    this.ctx.bus.emit('grenade:throw', { position: g.pos.clone(), velocity: g.vel.clone(), fuse, owner, remote, smoke: g.smoke });
    return g;
  }

  update(dt) {
    const { physics, bus } = this.ctx;
    const grav = physics.gravity ?? -9.81;
    for (const g of this.pool) {
      if (!g.active) continue;
      g.fuse -= dt; g.bounceT -= dt;
      if (g.fuse <= 0) { this._explode(g); continue; }
      if (!g.rest) {
        g.vel.y += grav * dt;
        g.vel.multiplyScalar(1 - 0.12 * dt);
        const len = g.vel.length() * dt;
        if (len > 1e-5) {
          _dir.copy(g.vel).multiplyScalar(dt / len);
          const R = 0.045;
          const hit = physics.raycast(g.pos, _dir, len + R, _opts);
          if (hit && hit.distance <= len + R) {
            _n.copy(hit.normal);
            if (_n.dot(_dir) > 0) _n.negate();
            g.pos.copy(hit.point).addScaledVector(_n, R + 0.002);
            const vn = g.vel.dot(_n);
            const e = HARD.has(hit.surface) ? 0.5 : SOFT.has(hit.surface) ? 0.2 : 0.38;
            if (vn < 0) {
              const impact = -vn;
              g.vel.addScaledVector(_n, -(1 + e) * vn);
              _vt.copy(g.vel).addScaledVector(_n, -g.vel.dot(_n));
              g.vel.addScaledVector(_vt, -(HARD.has(hit.surface) ? 0.12 : 0.3));
              g.spin.multiplyScalar(0.6);
              if (impact > 1.5 && g.bounceT <= 0) {
                g.bounceT = 0.08;
                bus.emit('grenade:bounce', { position: g.pos.clone(), speed: impact, surface: hit.surface });
              }
            }
            if (g.vel.length() < 0.9 && _n.y > 0.6) { g.rest = true; g.vel.set(0, 0, 0); }
          } else {
            g.pos.addScaledVector(g.vel, dt);
          }
        }
        // Rotación
        const w = g.spin.length();
        if (w > 1e-3) {
          _ax.copy(g.spin).divideScalar(w);
          _qs.setFromAxisAngle(_ax, w * dt);
          g.mesh.quaternion.premultiply(_qs);
        }
      }
      g.mesh.position.copy(g.pos);
    }
  }

  _explode(g) {
    g.active = false; g.mesh.visible = false;
    const p = g.pos.clone(); p.y += 0.15;
    if (g.smoke) { this.ctx.bus.emit('grenade:smoke', { position: p, owner: g.owner }); return; }
    this.ctx.bus.emit('explosion', {
      position: p, radius: 10, damage: g.damage ?? 150, source: g.owner, team: g.team, weapon: 'Granada', size: 'medium',
      replica: !!g.remote,
    });
  }

  clear() { for (const g of this.pool) { g.active = false; g.mesh.visible = false; } }
}

// ───────────────────────── Casquillos ─────────────────────────
export class CasingPool {
  constructor(ctx, size = 48) {
    this.ctx = ctx;
    this.size = size;
    const M = getMaterials();
    const geo = new THREE.CylinderGeometry(0.0027, 0.0031, 0.03, 8, 1);
    this.mesh = new THREE.InstancedMesh(geo, M.brass, size);
    this.mesh.frustumCulled = false; this.mesh.castShadow = false; this.mesh.count = 0;
    ctx.scene.add(this.mesh);
    this.items = [];
    for (let i = 0; i < size; i++) {
      this.items.push({
        active: false, pos: new THREE.Vector3(), vel: new THREE.Vector3(), quat: new THREE.Quaternion(),
        ax: new THREE.Vector3(1, 0, 0), w: 0, life: 0, scale: 1, rest: false,
      });
    }
    this.cursor = 0;
    this.high = 0;
  }

  spawn(pos, vel, scale = 1) {
    const n = this.size;
    let c = null;
    for (let i = 0; i < n; i++) {
      const it = this.items[(this.cursor + i) % n];
      if (!it.active) { c = it; this.cursor = (this.cursor + i + 1) % n; break; }
    }
    if (!c) { c = this.items[this.cursor]; this.cursor = (this.cursor + 1) % n; }
    c.active = true; c.rest = false; c.life = 0; c.scale = scale;
    c.pos.copy(pos); c.vel.copy(vel);
    c.quat.set(Math.random(), Math.random(), Math.random(), Math.random()).normalize();
    c.ax.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
    c.w = 20 + Math.random() * 25;
    this.high = n;
  }

  update(dt) {
    if (!this.high) return;
    const { physics } = this.ctx;
    const grav = physics.gravity ?? -9.81;
    let count = 0, any = false;
    for (let i = 0; i < this.size; i++) {
      const c = this.items[i];
      if (!c.active) { _sc.set(0, 0, 0); _m.compose(c.pos, c.quat, _sc); this.mesh.setMatrixAt(i, _m); continue; }
      any = true;
      c.life += dt;
      if (c.life > 7) { c.active = false; _sc.set(0, 0, 0); _m.compose(c.pos, c.quat, _sc); this.mesh.setMatrixAt(i, _m); continue; }
      if (!c.rest) {
        c.vel.y += grav * dt;
        c.pos.addScaledVector(c.vel, dt);
        const gy = physics.getHeightAt(c.pos.x, c.pos.z) + 0.004;
        if (c.pos.y < gy) {
          c.pos.y = gy;
          if (c.vel.y < -0.8) {
            c.vel.y *= -0.32; c.vel.x *= 0.55; c.vel.z *= 0.55; c.w *= 0.5;
          } else { c.rest = true; c.vel.set(0, 0, 0); }
        }
        _qs.setFromAxisAngle(c.ax, c.w * dt * (c.rest ? 0 : 1));
        c.quat.premultiply(_qs);
      }
      const s = c.scale * (c.life > 6 ? Math.max(0, 7 - c.life) : 1);
      _sc.set(s, s, s);
      _m.compose(c.pos, c.quat, _sc);
      this.mesh.setMatrixAt(i, _m);
      count = i + 1;
    }
    this.mesh.count = this.size;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (!any) { this.high = 0; this.mesh.count = 0; }
  }
}
