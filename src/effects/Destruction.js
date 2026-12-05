// Destrucción de estructuras (la seña de identidad del género).
//  - 'explosion' → physics.querySphere → daño estructural a estáticos `destructible` según distancia y material.
//  - Al llegar a 0: physics.removeStatic, ocultar malla/instancia, fragmentos persistentes del mismo color,
//    gran nube de polvo, decals pegados fuera y evento 'destructible:destroyed'.
//  - Barriles `userData.explosive` → explosión en cadena (con retardo, nunca reentrante) + incendio.
//  - Balas: dañan un poco madera (vallas) y barriles explosivos.
import * as THREE from 'three';
import { P, resetP } from './ParticlePool.js';
import { F } from './textures.js';
import { SURFACE_COLORS } from './recipes.js';

const rnd = (a, b) => a + Math.random() * (b - a);
const SMOKES = [F.SMOKE0, F.SMOKE1, F.SMOKE2, F.SMOKE3, F.SMOKE4, F.SMOKE5];

// Multiplicador de daño estructural por material (madera cede fácil, hormigón aguanta)
const STRUCT_FACTOR = {
  wood: 1.7, sandbag: 0.7, brick: 0.95, concrete: 0.75, metal: 0.6, rock: 0.35, asphalt: 0.3,
};
// Daño de una bala a destructibles (solo madera y explosivos)
const BULLET_DAMAGE = { wood: 9 };
// Mampostería por bloques (userData.structural): radio estructural reducido → boquete donde estalla.
const STRUCT_RADIUS = 0.34;   // fracción del radio de la explosión
const STRUCT_MAT = { brick: 1, rock: 0.8, concrete: 0.85, wood: 1.6 };
// Estructuras pesadas (userData.heavy = {hp, max}: puente…): un fondo de vida compartido por varias piezas que sólo
// gastan los explosivos, con peso según el tamaño de la carga. Al agotarse se destruye la pieza más cercana.
const HEAVY_WEIGHT = { large: 1, medium: 0.45, small: 0.2 };

const _c = new THREE.Vector3();
const _size = new THREE.Vector3();
const _p = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _col = new THREE.Color();
const _rgb = [0, 0, 0];

export class Destruction {
  constructor(fx) {
    this.fx = fx;
    this.queue = []; // explosiones en cadena pendientes {time, position, radius, damage, source, team, weapon, size}
    this._list = [];
    this.history = new Set();   // claves de todo lo destruido en esta sesión (sincronización en red)
    this.netApplying = false;   // true mientras se aplica una destrucción recibida por red
  }

  /** Clave estable de un colisionador (centro de su caja, al decímetro): igual en todos los equipos. */
  static keyOf(c) {
    c.box.getCenter(_c);
    return `${Math.round(_c.x * 10)},${Math.round(_c.y * 10)},${Math.round(_c.z * 10)}`;
  }

  findByKey(k) {
    for (const c of this.fx.physics.statics.values()) {
      if (c.destructible && (c._dkey || (c._dkey = Destruction.keyOf(c))) === k) return c;
    }
    return null;
  }

  /** Destrucción recibida por red: mismo resultado visual, sin daño ni reenvío. */
  applyNet(key, origin, strength = 0.5, cause = 'explosion') {
    const c = this.findByKey(key);
    if (!c) { this.history.add(key); return false; }
    this.netApplying = true;
    try { this.destroy(c, origin || c.box.getCenter(new THREE.Vector3()), strength, { cause, net: true }); } finally { this.netApplying = false; }
    return true;
  }

  /** Daño estructural de una explosión. */
  applyExplosion(e) {
    const { physics } = this.fx;
    const pos = e.position;
    if (!pos || e.replica) return;    // réplica de red: la destrucción llega aparte, ya calculada
    const radius = (e.radius ?? 6) * 1.0;
    const damage = e.damage ?? 100;
    // Re-entrada posible si un listener de 'destructible:destroyed' emite otra explosión: lista propia entonces.
    const reentrant = this._busy;
    this._busy = true;
    if (!reentrant) this._list.length = 0;
    const list = physics.querySphere(pos, radius, reentrant ? [] : this._list);
    try { this._applyList(list, pos, radius, damage, e); } finally { this._busy = reentrant; }
  }

  _applyList(list, pos, radius, damage, e) {
    const { physics } = this.fx;
    let heavy = null, heavyF = 0;
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!c.destructible || !physics.getStatic(c.id)) continue;
      c.box.clampPoint(pos, _p);
      const dist = _p.distanceTo(pos);
      if (c.userData?.heavy) {
        const f = 1 - dist / radius;
        if (f > heavyF) { heavyF = f; heavy = c; }
        continue;
      }
      if (c.userData?.structural) {
        const rs = Math.max(2.2, radius * STRUCT_RADIUS) * (c.material === 'wood' ? 1.3 : 1);
        const fs = 1 - dist / rs;
        if (fs <= 0) continue;
        c.health -= damage * 1.6 * Math.pow(fs, 1.4) * (STRUCT_MAT[c.material] ?? 1);
        if (c.health <= 0) this.destroy(c, pos, Math.max(0.35, fs), { source: e.source ?? null, team: e.team ?? null, cause: 'explosion' });
        continue;
      }
      const f = 1 - dist / radius;
      if (f <= 0) continue;
      const factor = STRUCT_FACTOR[c.material] ?? 1;
      const explosive = !!c.userData?.explosive;
      const dmg = Math.max(damage, 60) * (0.3 + 0.7 * f) * (explosive ? 2 : factor);
      c.health -= dmg;
      if (c.health <= 0) this.destroy(c, pos, f, { source: e.source ?? null, team: e.team ?? null, cause: 'explosion' });
    }
    if (heavy) this._heavyHit(heavy, pos, heavyF, damage, e);
  }

  /** Daño a una estructura pesada: una vez por explosión (la pieza más cercana), acumulado en el fondo común. */
  _heavyHit(c, pos, f, damage, e) {
    const pool = c.userData.heavy;
    if (!pool || pool.hp <= 0) return;
    const w = e.artillery ? 1.15 : e.tankShell ? 1 : (HEAVY_WEIGHT[e.size] ?? 0.45);
    pool.hp -= damage * (0.25 + 0.75 * f * f) * w;
    // aviso visual: polvo y cascotes que se desprenden donde ha pegado
    c.box.clampPoint(pos, _p);
    this.dustBurst(_p, 1.2 + 1.5 * f, SURFACE_COLORS[c.material] || SURFACE_COLORS.concrete, Math.round(4 + 8 * f));
    this.fx.bus.emit('destructible:heavyDamaged', { id: c.id, kind: pool.kind || 'heavy', hp: Math.max(0, pool.hp), max: pool.max, position: _p.clone() });
    if (pool.hp <= 0) this.destroy(c, pos, Math.max(0.4, f), { source: e.source ?? null, team: e.team ?? null, cause: 'explosion' });
  }

  /**
   * Nube de polvo y cascotes pequeños sin destruir nada (golpes a estructuras pesadas, derrumbes, impacto de la
   * aguja). center: Vector3; size: metros; tone: [r,g,b]; n: nubes de polvo aproximadas.
   */
  dustBurst(center, size = 2, tone = SURFACE_COLORS.concrete, n = 10, opts = {}) {
    const fx = this.fx;
    const lod = Math.max(0.3, fx.lod(center, 400));
    const ground = opts.ground ?? fx.physics.getHeightAt(center.x, center.z);
    const nd = Math.max(2, Math.round(n * lod));
    for (let i = 0; i < nd; i++) {
      resetP();
      P.x = center.x + rnd(-0.5, 0.5) * size; P.y = Math.max(ground + 0.2, center.y + rnd(-0.3, 0.5) * size); P.z = center.z + rnd(-0.5, 0.5) * size;
      const sp = opts.spread ?? 1.6;
      P.vx = rnd(-sp, sp); P.vy = rnd(0.4, 2.4) * (opts.rise ?? 1); P.vz = rnd(-sp, sp);
      P.frame = Math.random() < 0.4 ? F.DUST : SMOKES[(Math.random() * 6) | 0];
      const s0 = Math.min(4, 0.6 + size * 0.35);
      P.size0 = s0 * rnd(0.8, 1.3); P.size1 = s0 * rnd(2.6, 3.8); P.life = rnd(4, 8) * (opts.life ?? 1);
      const sh = rnd(0.85, 1.1);
      P.r0 = tone[0] * sh; P.g0 = tone[1] * sh; P.b0 = tone[2] * sh;
      P.lit = 1; P.alpha = rnd(0.55, 0.85); P.drag = 1.1; P.grav = 0.18; P.wind = 0.5; P.turb = 0.5;
      P.rot = rnd(0, 6.28); P.rotV = rnd(-0.2, 0.2); P.fadeIn = 0.03; P.fadeOut = 0.5; P.sizePow = 3; P.ground = ground;
      fx.particles.spawn(P);
    }
    for (let i = 0, m = Math.round(nd * 1.2); i < m; i++) {
      resetP();
      P.x = center.x + rnd(-0.5, 0.5) * size; P.y = center.y + rnd(-0.2, 0.4) * size; P.z = center.z + rnd(-0.5, 0.5) * size;
      P.vx = rnd(-2.5, 2.5); P.vy = rnd(0, 3); P.vz = rnd(-2.5, 2.5);
      P.frame = F.CHUNK; P.size0 = P.size1 = rnd(0.05, 0.14);
      P.life = rnd(1.5, 3); const sh = rnd(0.55, 0.9);
      P.r0 = tone[0] * sh; P.g0 = tone[1] * sh; P.b0 = tone[2] * sh; P.lit = 1;
      P.grav = -9.8; P.drag = 0.2; P.rot = rnd(0, 6.28); P.rotV = rnd(-10, 10); P.fadeIn = 0.001; P.fadeOut = 0.85;
      P.ground = ground; P.bounce = -1;
      fx.particles.spawn(P);
    }
  }

  /** Impacto de bala sobre un estático. */
  bulletHit(collider, point, direction, owner) {
    if (!collider || !collider.destructible || collider.userData?.structural) return;
    const { physics } = this.fx;
    if (!physics.getStatic(collider.id)) return;
    const explosive = !!collider.userData?.explosive;
    const dmg = explosive ? 22 : BULLET_DAMAGE[collider.material] || 0;
    if (!dmg) return;
    collider.health -= dmg;
    if (collider.health <= 0) {
      this.destroy(collider, point, 0.15, { source: owner ?? null, team: owner?.team ?? null, cause: 'bullet', direction });
    }
  }

  /** Color representativo del estático (instancia, material de la malla o tabla por material). */
  _colorOf(c, out) {
    const ud = c.userData || {};
    const im = ud.instancedMesh;
    let got = false;
    if (im && ud.instanceId != null && im.instanceColor) { im.getColorAt(ud.instanceId, _col); got = true; }
    if (!got) {
      const obj = c.object || im;
      let mat = obj?.material;
      if (Array.isArray(mat)) mat = mat[0];
      if (!mat && obj?.isObject3D) {
        obj.traverse?.((o) => { if (!mat && o.material) mat = Array.isArray(o.material) ? o.material[0] : o.material; });
      }
      if (mat?.color) {
        _col.copy(mat.color);
        // Mallas texturizadas suelen tener color blanco: mezclar con la tabla
        got = !(mat.map && _col.r + _col.g + _col.b > 2.4);
      }
    }
    const t = SURFACE_COLORS[c.material] || SURFACE_COLORS.concrete;
    if (got) { out[0] = _col.r * 0.75 + t[0] * 0.25; out[1] = _col.g * 0.75 + t[1] * 0.25; out[2] = _col.b * 0.75 + t[2] * 0.25; }
    else { out[0] = t[0]; out[1] = t[1]; out[2] = t[2]; }
    return out;
  }

  _hide(c) {
    const { physics } = this.fx;
    const ud = c.userData || {};
    try { ud.onDestroyed?.(c); } catch (err) { console.warn('[effects] onDestroyed falló', err); }
    const im = ud.instancedMesh;
    if (im && ud.instanceId != null) {
      im.getMatrixAt(ud.instanceId, _m);
      _m.decompose(_p, _q, _s);
      _s.set(0, 0, 0);
      _m.compose(_p, _q, _s);
      im.setMatrixAt(ud.instanceId, _m);
      im.instanceMatrix.needsUpdate = true;
      return;
    }
    const obj = c.object;
    if (!obj || obj.isInstancedMesh) return;
    // Si otro colisionador vivo comparte la misma malla (p. ej. edificio de varias cajas), no la ocultamos.
    for (const other of physics.statics.values()) if (other.object === obj) return;
    obj.visible = false;
  }

  /**
   * Destruye un estático.
   * @param origin  punto de la explosión/impacto
   * @param strength 0..1 (cercanía a la explosión)
   */
  destroy(c, origin, strength = 0.5, info = {}) {
    const fx = this.fx;
    const { physics, bus } = fx;
    if (!physics.getStatic(c.id)) return;
    const key = c._dkey || Destruction.keyOf(c);
    const fromNet = !!info.net || this.netApplying;
    this.history.add(key);
    physics.removeStatic(c.id);
    this._hide(c);
    fx.decals.removeByCollider(c.id);

    const box = c.box;
    box.getCenter(_c);
    box.getSize(_size);
    const center = _c.clone();
    const size = _size.clone();
    const mat = c.material || 'concrete';
    const col = this._colorOf(c, _rgb);
    const volume = Math.max(0.05, size.x * size.y * size.z);
    const lod = Math.max(0.3, fx.lod(center, 400));
    const ground = physics.getHeightAt(center.x, center.z);

    // ── Fragmentos persistentes ──
    const debrisBudget = Math.max(4, Math.floor(fx.debris.limit * 0.45));
    const collapse = info.cause === 'collapse';
    // Los bloques de mampostería caen en grupo: cada uno aporta poco polvo para que el conjunto no sea una niebla
    const block = c.userData?.masonry ? 0.3 : 1;
    let n = Math.round(Math.min(debrisBudget, Math.max(6, 4 + volume * 2.2)) * Math.min(1, lod * 1.3));
    if (c.userData?.explosive) n = Math.min(n, 6);
    if (collapse) n = Math.min(n, 3);
    else if (block < 1) n = Math.min(n, 5);
    const minDim = Math.max(0.03, Math.min(size.x, size.y, size.z));
    const chunk = Math.max(0.12, Math.min(0.9, Math.cbrt(volume / Math.max(1, n)) * 0.9));
    const bulletCause = info.cause === 'bullet';
    for (let i = 0; i < n; i++) {
      const px = box.min.x + Math.random() * size.x;
      const py = box.min.y + Math.random() * size.y;
      const pz = box.min.z + Math.random() * size.z;
      let sx, sy, sz;
      switch (mat) {
        case 'wood': // tablones
          sx = rnd(0.5, 1.3) * Math.min(1.4, Math.max(size.x, size.z)); sy = rnd(0.08, 0.18); sz = Math.min(minDim, rnd(0.03, 0.06)); break;
        case 'metal': // chapas
          sx = rnd(0.3, 0.9); sy = rnd(0.015, 0.03); sz = rnd(0.25, 0.7); break;
        case 'sandbag':
          sx = rnd(0.35, 0.55); sy = rnd(0.12, 0.18); sz = rnd(0.22, 0.32); break;
        case 'brick':
          sx = chunk * rnd(0.6, 1.4); sy = chunk * rnd(0.4, 0.8); sz = Math.min(minDim, chunk) * rnd(0.6, 1.0); break;
        default: // hormigón / roca: losas y cascotes
          sx = chunk * rnd(0.6, 1.5); sy = chunk * rnd(0.5, 1.1); sz = Math.min(minDim * 1.1, chunk) * rnd(0.6, 1.0);
      }
      let vx, vy, vz;
      if (bulletCause && info.direction) {
        const sp = rnd(0.5, 2.5);
        vx = info.direction.x * sp + rnd(-0.6, 0.6); vy = rnd(0.2, 1.5); vz = info.direction.z * sp + rnd(-0.6, 0.6);
      } else {
        let dx = px - origin.x, dz = pz - origin.z;
        const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
        const sp = 2 + 11 * strength * rnd(0.4, 1.1);
        vx = dx * sp + rnd(-1.2, 1.2); vy = rnd(1, 3) + 6 * strength * Math.random(); vz = dz * sp + rnd(-1.2, 1.2);
      }
      const sh = rnd(0.82, 1.08);
      fx.debris.spawn(px, py, pz, vx, vy, vz, sx, sy, sz, col[0] * sh, col[1] * sh, col[2] * sh, true);
    }

    // ── Nube de polvo ──
    const dustTone = SURFACE_COLORS[mat] || SURFACE_COLORS.concrete;
    const nd = Math.round(Math.min(55, Math.max(10, 8 + volume * 2.5)) * lod * (c.userData?.explosive ? 0.4 : 1) * (collapse ? 0.45 : 1) * block);
    for (let i = 0; i < nd; i++) {
      resetP();
      P.x = box.min.x + Math.random() * size.x; P.y = box.min.y + Math.random() * size.y * 0.8; P.z = box.min.z + Math.random() * size.z;
      P.vx = rnd(-1.2, 1.2); P.vy = rnd(0.3, 2.2); P.vz = rnd(-1.2, 1.2);
      if (!bulletCause) {
        let dx = P.x - origin.x, dz = P.z - origin.z; const dl = Math.hypot(dx, dz) || 1;
        P.vx += dx / dl * 3 * strength; P.vz += dz / dl * 3 * strength;
      }
      P.frame = Math.random() < 0.4 ? F.DUST : SMOKES[(Math.random() * 6) | 0];
      const s0 = Math.min(3, 0.8 + Math.max(size.x, size.y, size.z) * 0.25) * (block < 1 ? 0.75 : 1);
      P.size0 = s0 * rnd(0.8, 1.3); P.size1 = s0 * rnd(2.6, 3.8); P.life = rnd(4.5, 9) * (block < 1 ? 0.7 : 1);
      const sh = rnd(0.85, 1.1);
      P.r0 = (dustTone[0] * 0.6 + col[0] * 0.4) * sh; P.g0 = (dustTone[1] * 0.6 + col[1] * 0.4) * sh; P.b0 = (dustTone[2] * 0.6 + col[2] * 0.4) * sh;
      P.lit = 1; P.alpha = rnd(0.6, 0.85); P.drag = 1.1; P.grav = 0.18; P.wind = 0.5; P.turb = 0.5;
      P.rot = rnd(0, 6.28); P.rotV = rnd(-0.2, 0.2); P.fadeIn = 0.03; P.fadeOut = 0.5; P.sizePow = 3; P.ground = ground;
      fx.particles.spawn(P);
    }
    // Cascotes pequeños (partículas) que caen
    for (let i = 0, m = Math.round(Math.min(40, 10 + volume * 3) * lod * (collapse ? 0.5 : 1) * (block < 1 ? 0.5 : 1)); i < m; i++) {
      resetP();
      P.x = box.min.x + Math.random() * size.x; P.y = box.min.y + Math.random() * size.y; P.z = box.min.z + Math.random() * size.z;
      P.vx = rnd(-3, 3) * (0.3 + strength); P.vy = rnd(0, 4) * (0.3 + strength); P.vz = rnd(-3, 3) * (0.3 + strength);
      P.frame = mat === 'wood' ? F.SPLINTER : F.CHUNK; P.size0 = P.size1 = rnd(0.04, 0.12);
      P.life = rnd(1.5, 3); const sh = rnd(0.6, 0.95);
      P.r0 = col[0] * sh; P.g0 = col[1] * sh; P.b0 = col[2] * sh; P.lit = 1;
      P.grav = -9.8; P.drag = 0.2; P.rot = rnd(0, 6.28); P.rotV = rnd(-10, 10); P.fadeIn = 0.001; P.fadeOut = 0.85;
      P.ground = ground; P.bounce = -1;
      fx.particles.spawn(P);
    }
    if (volume > 3) fx.emitters.start('smoke', center.x, ground, center.z, { duration: 6, scale: Math.min(2.5, 0.8 + volume * 0.05), tone: 0.45, color: [dustTone[0] / 0.5, dustTone[1] / 0.5, dustTone[2] / 0.5], rate: 1 });

    // ── Barril explosivo → explosión en cadena + incendio ──
    const ud = c.userData || {};
    if (ud.explosive) {
      this.queue.push({
        time: fx.time + rnd(0.08, 0.3),
        position: new THREE.Vector3(center.x, box.min.y + Math.min(0.6, size.y * 0.5), center.z),
        radius: ud.explosionRadius ?? 7, damage: fromNet ? 0 : (ud.explosionDamage ?? 120), replica: fromNet,
        source: info.source ?? null, team: info.team ?? null, weapon: ud.weaponName || 'Barril explosivo',
        size: ud.explosionSize || 'medium', fire: ud.fire !== false,
      });
    }

    bus.emit('destructible:destroyed', { id: c.id, position: center, size, material: mat, key, origin: origin.clone(), strength, cause: info.cause || 'explosion', net: fromNet });
  }

  update() {
    if (!this.queue.length) return;
    const fx = this.fx;
    for (let i = this.queue.length - 1; i >= 0; i--) {
      const q = this.queue[i];
      if (fx.time < q.time) continue;
      this.queue.splice(i, 1);
      fx.bus.emit('explosion', {
        position: q.position, radius: q.radius, damage: q.damage, source: q.source, team: q.team,
        weapon: q.weapon, size: q.size, replica: !!q.replica,
      });
      if (q.fire) {
        const g = fx.physics.getHeightAt(q.position.x, q.position.z);
        fx.spawnFire(new THREE.Vector3(q.position.x, Math.max(g, q.position.y - 0.5), q.position.z), { duration: rnd(18, 30), scale: 0.8 });
      }
    }
  }

  clear() { this.queue.length = 0; }
}
