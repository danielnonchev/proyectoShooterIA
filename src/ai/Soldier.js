// Soldado de IA: cumple la interfaz de entidad de ctx.entities (ARCHITECTURE.md §4) y contiene su estado
// de movimiento, animación y combate. La toma de decisiones vive en Brain.js; el dibujo en SoldierRenderer.js.
import * as THREE from 'three';
import { AI } from './constants.js';
import { SoldierRig } from './SoldierModel.js';
import { Ragdoll } from './Ragdoll.js';
import { botClassFor } from '../game/Classes.js';

const PATH_CAP = 40;
const _v = new THREE.Vector3();

let _soldierSeq = 0;

export class Soldier {
  constructor(sys, team, name) {
    this.sys = sys;
    // ── Interfaz de entidad ──
    this.id = undefined;            // lo asigna EntityManager.add
    this.team = team;
    this.isPlayer = false;
    this.isAI = true;
    this.name = name;
    this.position = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.radius = AI.radius;
    this.height = AI.heightStand;
    this.health = AI.maxHealth;
    this.maxHealth = AI.maxHealth;
    this.alive = false;
    this.rig = new SoldierRig();
    this.object3D = this.rig.root;
    this.object3D.userData.entity = this;

    // ── Interno ──
    this.index = _soldierSeq++;
    this.cls = botClassFor(this.index);           // clase (arma, daño, cadencia, reanimar)
    this.reviveTarget = null; this.reviveT = 0; this.diedAt = -1e9;
    this.slot = -1;
    this.skill = 0.35 + Math.random() * 0.55;      // 0..1 (puntería, reacción)
    this.yaw = team === 'blue' ? 0 : Math.PI;      // azul mira al norte (-Z)
    this.aimYaw = this.yaw;
    this.aimPitch = 0;
    this.vy = 0;
    this.lod = 0;
    this.distToCam = 0;
    this.thinkTimer = Math.random() * 0.3;
    this.visionTimer = Math.random() * 0.3;
    this.headCenter = new THREE.Vector3();
    this.muzzle = new THREE.Vector3();

    this.anim = {
      crouch: 0, aim: 0, speed: 0, run: 0, moveF: 1, moveS: 0, phase: Math.random() * 6.28,
      pitch: 0, reload: -1, flinch: 0, flinchSide: 1, headYaw: 0, twist: 0, lean: 0, kick: 0,
      deathT: -1, crumple: 0, fallAngle: 0, fallOmega: 0, fallTarget: Math.PI / 2, fallRest: false,
      fallAxis: new THREE.Vector3(1, 0, 0),
      kneel: 0, breath: Math.random() * 6.28, throwT: -1,
    };
    this.ragdoll = null;      // Ragdoll.js (se crea la primera vez que muere cerca de la cámara)
    this.ragdollOn = false;

    // ── Navegación ──
    this.path = [];
    for (let i = 0; i < PATH_CAP; i++) this.path.push(new THREE.Vector3());
    this.pathCount = 0;
    this.pathIdx = 0;
    this.goal = new THREE.Vector3();
    this.hasGoal = false;
    this.pathPending = false;
    this.arrived = false;
    this.moveMode = 'run';       // 'walk' | 'run' | 'sprint'
    this.wantCrouch = false;
    this.stuckTimer = 0;
    this.progressRef = new THREE.Vector3();
    this.unstickTimer = 0;
    this.unstickDir = new THREE.Vector3();

    // ── Comportamiento ──
    this.state = 'objective';
    this.stateTime = 0;
    this.objective = null;
    this.objTimer = 0;
    this.objOffset = new THREE.Vector3();
    this.flagBias = [Math.random() * 25, Math.random() * 25, Math.random() * 25, Math.random() * 25, Math.random() * 25];
    this.role = Math.random() < 0.3 ? 'defend' : 'attack';
    this.holdTimer = 0;
    this.wanderTimer = 0;
    this.lookTimer = 0;
    this.lookYaw = this.yaw;
    this.headYawWanted = 0;

    // ── Combate ──
    this.target = null;
    this.targetVisible = false;
    this.lastSeen = new THREE.Vector3();
    this.lastSeenTime = -1e9;
    this.lastVisibleTime = -1e9;
    this.engageStart = 0;
    this.reactionLeft = 0;
    this.aimSettle = 0;
    this.aimNoise = new THREE.Vector2();
    this.aimNoiseVel = new THREE.Vector2();
    this.mag = AI.magSize;
    this.reloadT = -1;
    this.burstLeft = 0;
    this.fireCooldown = 0.5;
    this.suppression = 0;
    this.lastHitTime = -1e9;
    this.heardPos = new THREE.Vector3();
    this.heardTime = -1e9;
    this.alertUntil = 0;
    this.grenadeReady = AI.grenadeCooldown[0] * Math.random();
    this.strafeTimer = 0;
    this.holdFire = false;

    // Cobertura
    this.coverPos = new THREE.Vector3();
    this.peekPos = new THREE.Vector3();
    this.hasCover = false;
    this.coverHigh = false;
    this.coverId = -1;
    this.coverPhase = 'move';
    this.coverPhaseTime = 0;
    this.coverStart = 0;

    // Flanqueo
    this.flankPos = new THREE.Vector3();

    // Muerte / reaparición
    this.respawnTimer = 0;
    this.deadTime = 0;
    this.reviveTarget = null; this.reviveT = 0;
  }

  // ───────────── Interfaz de entidad ─────────────
  getEyePosition(target = new THREE.Vector3()) {
    return target.set(this.position.x, this.position.y + this.height - 0.17, this.position.z);
  }

  onDamaged(info) { this.sys.brain.onDamaged(this, info); }
  onKilled(info) { this.sys._onSoldierKilled(this, info); }

  /** Impacto contra el cuerpo: cilindro vertical (torso/piernas) + esfera de cabeza en la posición real del hueso. */
  raycast(o, d, maxDist) {
    const p = this.position;
    // Esfera envolvente (descarte rápido)
    const cy = p.y + 0.95;
    const ox = o.x - p.x, oy = o.y - cy, oz = o.z - p.z;
    const b0 = ox * d.x + oy * d.y + oz * d.z;
    const c0 = ox * ox + oy * oy + oz * oz - 1.21;
    if (c0 > 0 && b0 > 0) return null;
    if (b0 * b0 - c0 < 0) return null;

    let bestT = Infinity, headshot = false;
    const h = this.headCenter;
    const HR = 0.135;
    // Cabeza
    {
      const hx = o.x - h.x, hy = o.y - h.y, hz = o.z - h.z;
      const b = hx * d.x + hy * d.y + hz * d.z;
      const c = hx * hx + hy * hy + hz * hz - HR * HR;
      const disc = b * b - c;
      if (disc >= 0) {
        const t = -b - Math.sqrt(disc);
        if (t >= 0) { bestT = t; headshot = true; }
      }
    }
    // Cuerpo: cilindro centrado entre los pies y la cabeza (sigue la inclinación al agacharse)
    const bx = (p.x + h.x) * 0.5, bz = (p.z + h.z) * 0.5;
    const top = h.y - HR * 0.9;
    const r = 0.27;
    {
      const cx = o.x - bx, cz = o.z - bz;
      const a = d.x * d.x + d.z * d.z;
      if (a > 1e-9) {
        const bb = 2 * (cx * d.x + cz * d.z);
        const cc = cx * cx + cz * cz - r * r;
        const dd = bb * bb - 4 * a * cc;
        if (dd >= 0) {
          const t = (-bb - Math.sqrt(dd)) / (2 * a);
          if (t >= 0 && t < bestT) {
            const y = o.y + d.y * t;
            if (y >= p.y && y <= top) { bestT = t; headshot = false; }
          }
        }
      }
      if (d.y < -1e-6) {
        const t = (top - o.y) / d.y;
        if (t >= 0 && t < bestT) {
          const x = o.x + d.x * t - bx, z = o.z + d.z * t - bz;
          if (x * x + z * z <= r * r) { bestT = t; headshot = false; }
        }
      }
    }
    if (bestT > maxDist || bestT === Infinity) return null;
    const point = new THREE.Vector3().copy(d).multiplyScalar(bestT).add(o);
    const normal = headshot
      ? new THREE.Vector3().subVectors(point, h).normalize()
      : new THREE.Vector3(point.x - bx, 0, point.z - bz).normalize();
    return { distance: bestT, point, normal, headshot };
  }

  // ───────────── Navegación ─────────────
  /** Pide moverse a (x,z). El camino se calcula de forma diferida (presupuesto de A* por frame). */
  moveTo(x, z, mode = 'run') {
    this.moveMode = mode;
    const dx = x - this.goal.x, dz = z - this.goal.z;
    if (this.hasGoal && dx * dx + dz * dz < 2.25 && (this.pathCount > 0 || this.pathPending)) return;
    this.goal.set(x, 0, z);
    this.hasGoal = true;
    this.arrived = false;
    this.stuckTimer = 0;
    this.progressRef.copy(this.position);
    if (!this.pathPending) { this.pathPending = true; this.sys.requestPath(this); }
  }

  stop() {
    this.hasGoal = false;
    this.pathCount = 0;
    this.pathIdx = 0;
    this.arrived = true;
  }

  distTo(v) {
    const dx = v.x - this.position.x, dz = v.z - this.position.z;
    return Math.sqrt(dx * dx + dz * dz);
  }

  /** Movimiento, colisiones y suelo. Se ejecuta cada frame. */
  updateMovement(dt, now) {
    const { physics } = this.sys.ctx;
    const nav = this.sys.nav;
    const pos = this.position;
    let wantX = 0, wantZ = 0, speed = 0;

    if (this.hasGoal) {
      let wp = this.goal;
      let final = true;
      if (this.pathCount > 0 && this.pathIdx < this.pathCount) {
        wp = this.path[this.pathIdx];
        final = this.pathIdx === this.pathCount - 1;
      }
      let dx = wp.x - pos.x, dz = wp.z - pos.z;
      let dist = Math.sqrt(dx * dx + dz * dz);
      const arriveR = final ? 0.7 : 1.1;
      if (dist < arriveR) {
        if (!final) {
          this.pathIdx++;
          wp = this.path[this.pathIdx];
          dx = wp.x - pos.x; dz = wp.z - pos.z;
          dist = Math.sqrt(dx * dx + dz * dz);
        } else if (this.pathPending) {
          dist = 0;
        } else {
          this.stop();
          dist = 0;
        }
      }
      if (dist > 1e-3) {
        wantX = dx / dist; wantZ = dz / dist;
        speed = this.moveMode === 'sprint' ? AI.sprintSpeed : this.moveMode === 'walk' ? AI.walkSpeed : AI.runSpeed;
        if (this.anim.crouch > 0.5) speed = Math.min(speed, AI.crouchSpeed);
        if (final && this.pathIdx >= this.pathCount - 1) speed *= Math.min(1, 0.35 + dist / 2.5);
        speed *= 1 - Math.min(0.35, this.suppression * 0.3);
      }
      // Atasco: si no avanza, rodea por un lado durante un momento y recalcula
      this.stuckTimer += dt;
      if (this.stuckTimer > 1.4) {
        const moved = pos.distanceToSquared(this.progressRef);
        this.progressRef.copy(pos);
        this.stuckTimer = 0;
        if (moved < 0.3 && speed > 0) {
          this.unstickTimer = 0.9;
          const side = Math.random() < 0.5 ? 1 : -1;
          this.unstickDir.set(-wantZ * side - wantX * 0.4, 0, wantX * side - wantZ * 0.4).normalize();
          if (!this.pathPending) { this.pathPending = true; this.sys.requestPath(this); }
        }
      }
    }
    if (this.unstickTimer > 0) {
      this.unstickTimer -= dt;
      wantX = this.unstickDir.x; wantZ = this.unstickDir.z;
      speed = Math.max(speed, AI.walkSpeed);
    }

    // Separación entre soldados cercanos (solo los del mismo grupo de LOD alto)
    if (this.lod < 2 && speed > 0) {
      const list = this.sys.soldiers;
      for (let i = 0; i < list.length; i++) {
        const o = list[i];
        if (o === this || !o.alive) continue;
        const sx = pos.x - o.position.x, sz = pos.z - o.position.z;
        const d2 = sx * sx + sz * sz;
        if (d2 < 1.0 && d2 > 1e-6) {
          const dd = Math.sqrt(d2);
          const k = (1 - dd) * 1.5 / dd;
          wantX += sx * k; wantZ += sz * k;
        }
      }
    }

    // Aceleración hacia la velocidad deseada
    const k = Math.min(1, AI.accel * dt);
    const vx = wantX * speed, vz = wantZ * speed;
    this.velocity.x += (vx - this.velocity.x) * k;
    this.velocity.z += (vz - this.velocity.z) * k;
    pos.x += this.velocity.x * dt;
    pos.z += this.velocity.z * dt;

    // Colisiones con estáticos solo si hay alguno cerca (la rejilla lo sabe)
    const near = nav.nearStatic(pos.x, pos.z);
    if (near) physics.resolveCylinder(pos, this.radius, this.height, AI.stepHeight);
    physics.clampToBounds(pos, 2);

    // Suelo y gravedad
    let ground;
    if (near) ground = physics.getGroundHeight(pos.x, pos.z, pos.y + 0.05, this.radius, AI.stepHeight);
    else ground = physics.getHeightAt(pos.x, pos.z);
    if (!Number.isFinite(ground)) ground = pos.y;
    if (pos.y > ground + 0.08) {
      this.vy += physics.gravity * dt;
      pos.y += this.vy * dt;
      if (pos.y <= ground) { pos.y = ground; this.vy = 0; }
    } else {
      pos.y = ground;
      this.vy = 0;
    }
    this.velocity.y = this.vy;
  }

  /** Suaviza los parámetros de animación a partir del estado actual. */
  updateAnimParams(dt) {
    const a = this.anim;
    const hs = Math.sqrt(this.velocity.x * this.velocity.x + this.velocity.z * this.velocity.z);
    a.speed = hs;
    const runTarget = hs > 3 ? Math.min(1, (hs - 3) / 1.5) : 0;
    a.run += (runTarget - a.run) * Math.min(1, dt * 6);
    if (hs > 0.15) {
      const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
      const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
      const mf = (this.velocity.x * fx + this.velocity.z * fz) / hs;
      const ms = (this.velocity.x * rx + this.velocity.z * rz) / hs;
      a.moveF += (mf - a.moveF) * Math.min(1, dt * 8);
      a.moveS += (ms - a.moveS) * Math.min(1, dt * 8);
      const stride = 0.85 + 0.5 * a.run;
      a.phase += (hs * dt * Math.PI) / stride;
      if (a.phase > 1e4) a.phase -= 6283.1853;
    }
    const wantC = this.wantCrouch ? 1 : 0;
    a.crouch += (wantC - a.crouch) * Math.min(1, dt * 5);
    this.height = AI.heightStand + (AI.heightCrouch - AI.heightStand) * a.crouch;
    a.flinch = Math.max(0, a.flinch - dt * 4);
    a.kick = Math.max(0, a.kick - dt * 12);
    a.twist *= Math.max(0, 1 - dt * 5);
    a.reload = this.reloadT;
    a.breath += dt * 1.7;
    // agachado y quieto: rodilla en tierra
    const wantKneel = this.wantCrouch && hs < 0.35 ? 1 : 0;
    a.kneel += (wantKneel - a.kneel) * Math.min(1, dt * 4);
    if (a.throwT >= 0) { a.throwT += dt / 0.8; if (a.throwT >= 1) a.throwT = -1; }
    // la mirada vuelve suavemente
    a.headYaw += (this.headYawWanted - a.headYaw) * Math.min(1, dt * 3);
  }

  /** Animación de muerte: caída tipo péndulo invertido desde los pies + colapso de piernas. */
  updateDeath(dt) {
    const a = this.anim;
    a.deathT += dt;
    if (this.ragdollOn) {
      const rd = this.ragdoll;
      rd.step(dt, this.sys.ctx.physics);
      a.crumple = 1;
      rd.getRestPosition(this.position);
      if (rd.asleep) { a.fallRest = true; a.fallOmega = 0; this.velocity.set(0, 0, 0); } else a.fallRest = false;
      return;
    }
    a.crumple = Math.min(1, a.crumple + dt * 2.6);
    if (!a.fallRest) {
      a.fallOmega += 7.5 * Math.sin(Math.max(0.08, a.fallAngle)) * dt;
      a.fallAngle += a.fallOmega * dt;
      if (a.fallAngle >= a.fallTarget) {
        a.fallAngle = a.fallTarget;
        a.fallOmega *= -0.22;
        if (Math.abs(a.fallOmega) < 0.35) { a.fallOmega = 0; a.fallRest = true; }
      }
    }
    // deslizamiento (impulso de explosión) con rozamiento
    const pos = this.position;
    const hv = this.velocity.x * this.velocity.x + this.velocity.z * this.velocity.z;
    if (hv > 1e-4) {
      pos.x += this.velocity.x * dt;
      pos.z += this.velocity.z * dt;
      const f = Math.max(0, 1 - dt * 3.5);
      this.velocity.x *= f; this.velocity.z *= f;
      this.sys.ctx.physics.clampToBounds(pos, 2);
      const g = this.sys.ctx.physics.getHeightAt(pos.x, pos.z);
      if (Number.isFinite(g)) pos.y = Math.max(g, pos.y - dt * 4);
    }
  }

  /** Prepara la caída a partir del golpe final. */
  beginDeath(info) {
    const a = this.anim;
    a.deathT = 0; a.crumple = 0; a.fallAngle = 0.02; a.fallRest = false;
    a.reload = -1; this.reloadT = -1;
    let dx = 0, dz = 0;
    if (info && info.direction) { dx = info.direction.x; dz = info.direction.z; }
    const l = Math.sqrt(dx * dx + dz * dz);
    if (l > 1e-3) { dx /= l; dz /= l; } else { dx = Math.sin(this.yaw); dz = Math.cos(this.yaw); } // hacia atrás
    // algo de aleatoriedad lateral
    const jitter = (Math.random() - 0.5) * 0.8;
    const cj = Math.cos(jitter), sj = Math.sin(jitter);
    const wx = dx * cj - dz * sj, wz = dx * sj + dz * cj;
    // dirección de caída en espacio local de la raíz (rotación -yaw)
    const cy = Math.cos(-this.yaw), sy = Math.sin(-this.yaw);
    const lx = wx * cy + wz * sy, lz = -wx * sy + wz * cy;
    a.fallAxis.set(lz, 0, -lx).normalize();
    const explosive = info && info.type === 'explosion';
    a.fallOmega = explosive ? 3.2 : info && info.headshot ? 0.4 : 1.1 + Math.random() * 0.6;
    // ángulo final según la pendiente del terreno hacia donde cae
    const physics = this.sys.ctx.physics;
    const hx = this.position.x + wx * 1.45, hz = this.position.z + wz * 1.45;
    const hh = physics.getHeightAt(hx, hz);
    const slope = Number.isFinite(hh) ? Math.atan2(hh - this.position.y, 1.45) : 0;
    a.fallTarget = Math.min(1.95, Math.max(1.05, Math.PI / 2 - slope));
    // Ragdoll (cerca de la cámara y con hueco libre); si no, caída simple
    if (this.ragdollOn) { this.ragdoll.stop(); this.ragdollOn = false; }
    if (!this.inVehicle && (this.distToCam || 0) < 110 && Ragdoll.canStart()) {
      if (!this.ragdoll) this.ragdoll = new Ragdoll();
      this.ragdoll.start(this.rig, this.velocity, info, this.yaw);
      this.ragdollOn = true;
    }
    this.velocity.set(0, 0, 0);
    if (explosive && !this.ragdollOn) {
      const push = Math.min(6, (info.amount || 50) / 18);
      this.velocity.set(wx * push, 0, wz * push);
    }
    this.vy = 0;
  }

  resetForSpawn(pos) {
    this.position.copy(pos);
    this.velocity.set(0, 0, 0);
    this.vy = 0;
    this.health = this.maxHealth;
    this.alive = true;
    this.height = AI.heightStand;
    const a = this.anim;
    if (this.ragdollOn) { this.ragdoll.stop(); this.ragdollOn = false; }
    a.kneel = 0; a.throwT = -1;
    a.deathT = -1; a.crumple = 0; a.fallAngle = 0; a.fallOmega = 0; a.fallRest = false;
    a.crouch = 0; a.aim = 0; a.reload = -1; a.flinch = 0; a.kick = 0; a.twist = 0; a.speed = 0; a.run = 0;
    this.state = 'objective';
    this.stateTime = 0;
    this.objective = null;
    this.objTimer = 0;
    this.target = null;
    this.targetVisible = false;
    this.lastSeenTime = -1e9;
    this.lastVisibleTime = -1e9;
    this.heardTime = -1e9;
    this.alertUntil = 0;
    this.suppression = 0;
    this.mag = AI.magSize;
    this.reloadT = -1;
    this.burstLeft = 0;
    this.fireCooldown = 0.6;
    this.aimSettle = 0;
    this.hasCover = false;
    this.coverId = -1;
    this.wantCrouch = false;
    this.unstickTimer = 0;
    this.stop();
    this.hasGoal = false;
    this.pathPending = false;
    this.respawnTimer = 0;
    this.deadTime = 0;
    this.role = Math.random() < 0.3 ? 'defend' : 'attack';
    for (let i = 0; i < this.flagBias.length; i++) this.flagBias[i] = Math.random() * 25;
  }

  /** Recalcula la pose (huesos) y refresca la cabeza/boca del cañón para hitbox y disparos. */
  pose() {
    if (this.ragdollOn) { this.ragdoll.writeRig(this.rig); return; }
    this.rig.pose(this.position, this.yaw, this.anim);
    this.rig.getHeadCenter(this.headCenter);
    this.rig.getMuzzle(this.muzzle);
  }

  moveRigRoot() {
    // Frame sin pose completa: solo desplaza la raíz y mantiene la hitbox coherente.
    _v.copy(this.rig.root.position);
    this.rig.moveRoot(this.position, this.yaw);
    _v.subVectors(this.position, _v);
    this.headCenter.add(_v);
    this.rig.getMuzzle(this.muzzle);
  }
}
