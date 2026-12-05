// Balística compartida (jugador e IA): proyectiles con velocidad, caída, resistencia leve,
// raycast por segmentos contra terreno/estáticos/entidades, penetración en madera, cabezazos,
// trazadoras instanciadas y silbido de paso (bullet:flyby). Sin asignaciones en el bucle caliente salvo los
// payloads de eventos.
import * as THREE from 'three';

const _o = new THREE.Vector3();
const _d = new THREE.Vector3();
const _w = new THREE.Vector3();
const _s = new THREE.Vector3();
const _c = new THREE.Vector3();
const _u = new THREE.Vector3();
const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _sc = new THREE.Vector3();
const _z = new THREE.Vector3(0, 0, 1);
const _ign = [];
let _skip = null;
let _skipId = 0;               // colisionador que la bala ignora (el vehículo desde el que se dispara)
const _opts = { ignore: _ign, filter: (c) => c !== _skip && (!_skipId || c.id !== _skipId) };

const DEFAULT_FALLOFF = { start: 60, end: 350, min: 0.5 };
const FLYBY_DIST = 3.2;
const TRACER_LEN = 9;
const PENETRABLE = { wood: 0.5 };

class Bullet {
  constructor() {
    this.active = false;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.vis = new THREE.Vector3(); // desplazamiento visual (boca del arma → ojo) que se disipa con la distancia
    this.owner = null; this.team = null; this.weapon = ''; this.damage = 0; this.hsMul = 2;
    this.travel = 0; this.maxDist = 800; this.age = 0; this.gravity = true; this.tracer = false;
    this.flyby = false; this.pen = false; this.falloff = DEFAULT_FALLOFF; this.isPlayer = false;
  }
}

export class Ballistics {
  constructor(ctx, size = 160) {
    this.ctx = ctx;
    this.pool = [];
    for (let i = 0; i < size; i++) this.pool.push(new Bullet());
    this.cursor = 0;
    this.activeCount = 0;

    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(3.2, 2.3, 1.1), transparent: true, opacity: 0.9, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false, fog: false,
    });
    const geo = new THREE.BoxGeometry(1, 1, 1);
    this.tracers = new THREE.InstancedMesh(geo, mat, size);
    this.tracers.name = 'Tracers';
    this.tracers.frustumCulled = false;
    this.tracers.count = 0;
    this.tracers.castShadow = false; this.tracers.receiveShadow = false;
    ctx.scene.add(this.tracers);
  }

  /** Dispara un proyectil. Devuelve el objeto Bullet (no lo conserves). */
  fire(p) {
    const n = this.pool.length;
    let b = null;
    for (let i = 0; i < n; i++) {
      const c = this.pool[(this.cursor + i) % n];
      if (!c.active) { b = c; this.cursor = (this.cursor + i + 1) % n; break; }
    }
    if (!b) { b = this.pool[this.cursor]; this.cursor = (this.cursor + 1) % n; } // recicla el más antiguo
    const dir = p.direction;
    _d.copy(dir).normalize();
    const spread = p.spread || 0;
    if (spread > 0) {
      // Cono uniforme sin asignaciones
      if (Math.abs(_d.y) > 0.99) _u.set(1, 0, 0); else _u.set(0, 1, 0);
      _u.cross(_d).normalize();
      _v.crossVectors(_d, _u);
      const th = spread * Math.sqrt(Math.random());
      const ph = Math.random() * Math.PI * 2;
      _d.addScaledVector(_u, Math.cos(ph) * th).addScaledVector(_v, Math.sin(ph) * th).normalize();
    }
    const speed = p.speed || 850;
    b.active = true;
    b.pos.copy(p.origin);
    b.vel.copy(_d).multiplyScalar(speed);
    b.owner = p.owner || null; b.team = p.team || (p.owner && p.owner.team) || null;
    b.weapon = p.weapon || 'Fusil'; b.damage = p.damage ?? 30; b.hsMul = p.headshotMul ?? 2;
    b.travel = 0; b.age = 0; b.maxDist = p.maxDistance || 800;
    b.gravity = p.gravity !== false; b.tracer = p.tracer !== false;
    b.flyby = false; b.pen = false; b.falloff = p.falloff || DEFAULT_FALLOFF;
    b.isPlayer = !!(b.owner && b.owner.isPlayer);
    b.skipId = p.skipCollider || 0;
    if (p.muzzlePosition) b.vis.subVectors(p.muzzlePosition, p.origin); else b.vis.set(0, 0, 0);
    this.activeCount++;
    return b;
  }

  update(dt) {
    const { physics, bus, combat, config, camera, systems } = this.ctx;
    const player = systems.player?.entity;
    const playerAlive = !!(player && player.alive);
    const camPos = camera.position;
    const g = physics.gravity ?? -9.81;
    const friendly = !!config.friendlyFire;
    let tn = 0;
    const bounds = physics.bounds;

    for (let i = 0; i < this.pool.length; i++) {
      const b = this.pool[i];
      if (!b.active) continue;
      b.age += dt;
      if (b.gravity) b.vel.y += g * dt;
      const sp0 = b.vel.length();
      if (sp0 < 5) { this._kill(b); continue; }
      b.vel.multiplyScalar(1 - 0.06 * dt); // resistencia del aire
      const speed = sp0 * (1 - 0.06 * dt);
      _d.copy(b.vel).divideScalar(speed);
      let remaining = Math.min(speed * dt, b.maxDist - b.travel);
      _o.copy(b.pos);
      _ign.length = 0;
      if (b.owner) _ign.push(b.owner);
      _skip = null;
      _skipId = b.skipId || 0;
      let dead = false;

      for (let attempt = 0; attempt < 5 && remaining > 1e-4; attempt++) {
        const hit = physics.raycast(_o, _d, remaining, _opts);
        const segLen = hit ? hit.distance : remaining;

        // Silbido al pasar cerca del jugador
        if (!b.flyby && playerAlive && b.owner !== player && (!b.team || b.team !== player.team) && segLen > 0) {
          _w.subVectors(camPos, _o);
          const t = Math.min(Math.max(_w.dot(_d), 0), segLen);
          _c.copy(_o).addScaledVector(_d, t);
          const dd = _c.distanceTo(camPos);
          if (dd < FLYBY_DIST) {
            b.flyby = true;
            bus.emit('bullet:flyby', { position: _c.clone(), owner: b.owner, distance: dd });
          }
        }

        if (!hit) { _o.addScaledVector(_d, remaining); b.travel += remaining; remaining = 0; break; }

        b.travel += hit.distance;
        const ent = hit.entity;
        if (ent && ent !== b.owner && !friendly && b.team && ent.team === b.team) {
          // Los aliados no detienen la bala si no hay fuego amigo
          _ign.push(ent);
          _o.copy(hit.point).addScaledVector(_d, 0.02);
          remaining -= hit.distance + 0.02;
          continue;
        }

        const f = b.falloff;
        let k = 1;
        if (b.travel > f.start) k = 1 - (1 - f.min) * Math.min(1, (b.travel - f.start) / Math.max(1, f.end - f.start));

        if (ent) {
          const hs = !!hit.headshot;
          combat.damage(ent, {
            amount: b.damage * k * (hs ? b.hsMul : 1), source: b.owner, team: b.team, weapon: b.weapon,
            type: 'bullet', point: hit.point, direction: _d.clone(), headshot: hs,
          });
        }
        bus.emit('bullet:impact', {
          point: hit.point, normal: hit.normal, surface: hit.surface, type: hit.type,
          collider: hit.collider || null, entity: ent || null, object: hit.object || null,
          direction: _d.clone(), owner: b.owner, weapon: b.weapon,
        });

        const pk = hit.type === 'static' ? PENETRABLE[hit.surface] : undefined;
        if (pk && !b.pen && b.damage * k > 12) {
          b.pen = true; b.damage *= pk; b.vel.multiplyScalar(0.75);
          _skip = hit.collider;
          _o.copy(hit.point).addScaledVector(_d, 0.1);
          remaining -= hit.distance + 0.1;
          continue;
        }
        dead = true; break;
      }

      if (dead || b.travel >= b.maxDist - 1e-3 || b.age > 8 || _o.y < -80 || _o.y > 1200
        || (bounds && (Math.abs(_o.x) > 700 || Math.abs(_o.z) > 700))) {
        this._kill(b); continue;
      }
      b.pos.copy(_o);

      // Trazadora visual
      if (b.tracer) {
        const fade = Math.max(0, 1 - b.travel / 45);
        _c.copy(b.pos).addScaledVector(b.vis, fade); // cabeza visible
        const dCam = _c.distanceTo(camPos);
        if (dCam > 1.2) {
          const L = Math.min(TRACER_LEN, b.travel + 0.5, speed * dt * 0.9 + 3);
          const w = Math.min(0.14, 0.012 + dCam * 0.0007);
          _s.copy(_c).addScaledVector(_d, -L * 0.5);
          _q.setFromUnitVectors(_z, _d);
          _sc.set(w, w, L);
          _m.compose(_s, _q, _sc);
          this.tracers.setMatrixAt(tn++, _m);
        }
      }
    }
    this.tracers.count = tn;
    if (tn) this.tracers.instanceMatrix.needsUpdate = true;
  }

  _kill(b) { b.active = false; this.activeCount = Math.max(0, this.activeCount - 1); }

  clear() { for (const b of this.pool) b.active = false; this.activeCount = 0; this.tracers.count = 0; }
}
