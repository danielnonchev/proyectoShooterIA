// Agente 3 — Jugador y controles FPS.
// Movimiento con inercia, posturas, carrera con estamina, salto, saltar obstáculos, pendientes,
// cámara viva (balanceo, inclinación, lean, aterrizajes, retroceso, sacudidas), supresión, vida y muerte.
// API pública: ver ARCHITECTURE.md §6.3.
import * as THREE from 'three';
import { STANCES, T } from './tuning.js';
import { TraumaShake, Spring, damp, clamp, smoothstep } from './cameraFx.js';
import { findMantle } from './mantle.js';
import { proneRaycast } from './proneHitbox.js';

const TWO_PI = Math.PI * 2;
const SIZE_K = { small: 0.7, medium: 1, large: 1.4 };

// Temporales (sin `new` en el bucle caliente)
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _wish = new THREE.Vector3();
const _n = new THREE.Vector3();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _eye = new THREE.Vector3();
const _q = new THREE.Vector3();
const _box = new THREE.Box3();
const _list = [];
const _DOWN = new THREE.Vector3(0, -1, 0);

function wrapAngle(a) {
  a = (a + Math.PI) % TWO_PI;
  if (a < 0) a += TWO_PI;
  return a - Math.PI;
}

export default class PlayerSystem {
  constructor(ctx) {
    this.ctx = ctx;

    // ── Estado público ──
    this.yaw = 0;
    this.pitch = 0;
    this.stance = 'stand';
    this.isSprinting = false;
    this.isADS = false;
    this.grounded = true;
    this.stamina = 1;
    this.isExhausted = false;
    this.lean = 0;            // -1 (izq.) .. 1 (der.)
    this.isSliding = false;

    // ── Interno ──
    this._time = 0;
    this._adsZoom = 1;
    this._adsScope = false;
    this._fov = ctx.config?.fov || 75;
    this._eyeH = STANCES.stand.eye;
    this._stanceTimer = 0;
    this._stanceProne = false;   // la transición actual implica tumbarse/levantarse del suelo
    this._jumpCooldown = 0;
    this._jumped = false;
    this._slipping = false;
    this._slideTimer = 0;
    this._sprintOut = 0;
    this._sprintBlend = 0;
    this._lastSprintTime = -10;
    this._stepPhase = 0;
    this._bobW = 0;
    this._stepSmooth = 0;
    this._yawRate = 0;
    this._leanAllowed = 0;
    this._mantle = null;
    this._mantleRetry = 0;
    this._dead = null;
    this._fallStartY = 0;
    this._lastDamage = -1e9;
    this._hitPulse = 0;
    this._suppression = 0;
    this._lastSuppress = -1e9;
    this._flash = 0;
    this._postSent = { damageVignette: -1, suppression: -1, flash: -1 };
    this._lastGroundY = 0;
    this._groundOnStatic = false;
    this._inputF = 0;
    this._inputS = 0;

    // Retroceso
    this._kickP = 0; this._kickY = 0;
    this._recP = 0; this._recY = 0;
    this._lastRecoil = -1e9;

    // Cámara
    this._shake = new TraumaShake(4242);
    this._landSpring = new Spring(140, 15);
    this._landPitch = new Spring(110, 13);
    this._punch = new Spring(260, 24);     // golpe visual de retroceso / impacto
    this._punchYaw = new Spring(260, 24);
    this._camOffsetSide = 0;

    const self = this;
    this.entity = {
      team: 'blue', isPlayer: true, name: 'Tú',
      position: new THREE.Vector3(), velocity: new THREE.Vector3(),
      radius: 0.35, height: STANCES.stand.height,
      health: 100, maxHealth: 100, alive: true, object3D: null,
      raycast: null,
      getEyePosition(target = new THREE.Vector3()) { return self._eyePosition(target); },
      onKilled(info) { self._onKilled(info); },
    };
    this._proneRaycast = (o, d, max) => proneRaycast(this.entity.position, this.yaw, o, d, max);
  }

  // ───────────────────────── Ciclo de vida ─────────────────────────
  async init() {
    const { bus, entities, systems } = this.ctx;
    entities.add(this.entity);

    bus.on('player:ads', (e) => {
      this.isADS = !!(e && e.active);
      this._adsZoom = this.isADS ? Math.max(1, Number(e.zoom) || 1) : 1;
      this._adsScope = this.isADS && !!e.scope;
      if (this.isADS) this.isSprinting = false;
    });
    bus.on('explosion', (e) => this._onExplosion(e));
    bus.on('bullet:flyby', (e) => this._onFlyby(e));
    bus.on('entity:damaged', (e) => this._onDamaged(e));
    bus.on('config:changed', (e) => {
      if (e && e.key === 'fov' && !this.isADS) this._fov = this.ctx.config.fov;
    });

    let sp = null;
    try {
      const pts = systems.world?.getSpawnPoints?.('blue');
      if (pts && pts.length) sp = pts[0];
    } catch (err) { console.warn('[player] getSpawnPoints falló', err); }
    this.spawn(sp || new THREE.Vector3(0, 0, 170));
  }

  /** Reaparece en `position` (pies). Restaura vida, postura y efectos. */
  spawn(position) {
    const { physics, bus } = this.ctx;
    const e = this.entity;
    const p = position || new THREE.Vector3(0, 0, 170);
    e.position.set(p.x, 0, p.z);
    physics.clampToBounds(e.position, 1.5);
    const terrain = physics.getHeightAt(e.position.x, e.position.z);
    const fromY = Math.max(Number.isFinite(p.y) ? p.y : terrain, terrain) + 0.6;
    e.position.y = physics.getGroundHeight(e.position.x, e.position.z, fromY, e.radius, 0);
    physics.resolveCylinder(e.position, e.radius, STANCES.stand.height, T.stepHeight);
    e.position.y = physics.getGroundHeight(e.position.x, e.position.z, e.position.y + 0.1, e.radius, T.stepHeight);

    e.velocity.set(0, 0, 0);
    e.health = e.maxHealth;
    e.alive = true;

    // Mirar hacia el centro del mapa (o hacia el norte/sur según equipo)
    const dx = -e.position.x, dz = -e.position.z;
    if (dx * dx + dz * dz > 25) this.yaw = Math.atan2(-dx, -dz);
    else this.yaw = e.team === 'blue' ? 0 : Math.PI;
    this.pitch = 0;

    this.stance = 'stand';
    e.height = STANCES.stand.height;
    e.raycast = null;
    this._stanceTimer = 0; this._stanceProne = false;
    this.isSprinting = false; this.isSliding = false; this._slideTimer = 0;
    this.grounded = true; this._jumped = false; this._jumpCooldown = 0; this._slipping = false;
    this.stamina = 1; this.isExhausted = false;
    this.lean = 0; this._leanAllowed = 0;
    this._mantle = null; this._dead = null;
    this._kickP = this._kickY = this._recP = this._recY = 0;
    this._eyeH = STANCES.stand.eye;
    this._stepSmooth = 0; this._bobW = 0; this._sprintBlend = 0; this._yawRate = 0;
    this._fallStartY = e.position.y;
    this._lastDamage = -1e9;
    this._hitPulse = 0; this._suppression = 0; this._flash = 0;
    this._shake.reset();
    this._landSpring.reset(); this._landPitch.reset(); this._punch.reset(); this._punchYaw.reset();
    this._fov = this.isADS ? this.ctx.config.fov / this._adsZoom : this.ctx.config.fov;
    this._postSent.damageVignette = this._postSent.suppression = this._postSent.flash = -1;
    this._pushPostEffects(true);

    this.ctx.input.consumeMouseDelta();
    this._updateCamera(0);
    bus.emit('player:spawn', { position: e.position.clone() });
    bus.emit('player:stance', { stance: 'stand' });
  }

  // ───────────────────────── API pública ─────────────────────────
  get velocity() { return this.entity.velocity; }
  get isDead() { return !this.entity.alive; }
  get isMantling() { return !!this._mantle; }
  get health() { return this.entity.health; }

  /** Retroceso: sube la mira con suavidad y luego recupera parte del recorrido. Positivo = arriba / izquierda. */
  addRecoil(pitchRad = 0, yawRad = 0) {
    if (!this.entity.alive) return;
    const stanceMul = this.stance === 'prone' ? 0.55 : this.stance === 'crouch' ? 0.8 : 1;
    this._kickP += pitchRad * stanceMul;
    this._kickY += yawRad * stanceMul;
    this._lastRecoil = this._time;
    this._punch.impulse(pitchRad * 9 * stanceMul);
    this._punchYaw.impulse(yawRad * 6 * stanceMul);
  }

  /** Sacudida con modelo de trauma (0..1) que se desvanece en `duration` segundos. */
  addCameraShake(intensity = 0.3, duration = 0.4) {
    this._shake.add(intensity, duration);
  }

  /** Rayo de puntería: desde la cámara (con lean y balanceo) hacia delante. */
  getAimRay() {
    const cam = this.ctx.camera;
    const origin = cam.position.clone();
    const direction = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion).normalize();
    return { origin, direction };
  }

  canShoot() {
    if (!this.entity.alive || this._dead) return false;
    if (this.isSprinting || this._sprintOut > 0) return false;
    if (this._mantle) return false;
    if (this._stanceProne && this._stanceTimer > 0) return false;
    return true;
  }

  // ───────────────────────── Bucle ─────────────────────────
  update(dt) {
    if (!(dt > 0)) return;
    this._time += dt;
    const { input, config } = this.ctx;
    const e = this.entity;

    // ── Ratón ──
    const { dx, dy } = input.consumeMouseDelta();
    if (e.alive && !this._dead) {
      const sens = (config.mouseSensitivity || 0.0022) * this._sensScale();
      const inv = config.invertY ? -1 : 1;
      const dYaw = -dx * sens;
      const dPitch = -dy * sens * inv;
      this.yaw += dYaw;
      this.pitch += dPitch;
      // Si el jugador ya compensa el retroceso bajando el ratón, no recuperamos de más.
      if (dPitch < 0 && this._recP > 0) this._recP = Math.max(0, this._recP + dPitch);
      this._yawRate = damp(this._yawRate, dYaw / dt, 10, dt);
    } else {
      this._yawRate = damp(this._yawRate, 0, 10, dt);
    }
    this._updateRecoil(dt);
    // Tumbado no se puede mirar tan abajo: se corrige con suavidad para no dar un salto de cámara
    const minPitch = this.stance === 'prone' && !this._dead ? T.pitchMinProne : -T.pitchMax;
    if (this.pitch < minPitch) this.pitch = Math.max(-T.pitchMax, damp(this.pitch, minPitch, 9, dt));
    this.pitch = clamp(this.pitch, -T.pitchMax, T.pitchMax);
    this.yaw = wrapAngle(this.yaw);

    // ── En un vehículo: lo conduce Vehicles (movimiento y cámara en tercera persona) ──
    if (this.vehicleCtl && e.alive && !this._dead) {
      this._updateHealth(dt);
      this.vehicleCtl.drive(dt);
      if (this.vehicleCtl) {
        this._updateScreenFx(dt);
        this.vehicleCtl.camera(dt);
        return;
      }
    }

    // ── Simulación ──
    if (e.alive && !this._dead) {
      if (this._stanceTimer > 0) this._stanceTimer = Math.max(0, this._stanceTimer - dt);
      if (this._jumpCooldown > 0) this._jumpCooldown -= dt;
      if (this._sprintOut > 0) this._sprintOut -= dt;
      if (this._mantle) this._updateMantle(dt);
      else {
        this._handleStanceInput(dt);
        this._updateMovement(dt);
      }
      this._updateStamina(dt);
      this._updateHealth(dt);
    } else if (this._dead) {
      this._updateDeath(dt);
    }

    this._updateScreenFx(dt);
    this._updateCamera(dt);
  }

  /** El retroceso se aplica en unos 60 ms (subida suave) y luego se recupera una parte. */
  _updateRecoil(dt) {
    const a = 1 - Math.exp(-T.recoilApplyRate * dt);
    const ap = this._kickP * a, ay = this._kickY * a;
    this._kickP -= ap; this._kickY -= ay;
    this.pitch += ap; this.yaw += ay;
    this._recP += ap * T.recoilRecoverFrac;
    this._recY += ay * T.recoilRecoverYawFrac;
    if (this._time - this._lastRecoil > T.recoilRecoverDelay) {
      const r = 1 - Math.exp(-T.recoilRecoverRate * dt);
      const rp = this._recP * r, ry = this._recY * r;
      this.pitch -= rp; this.yaw -= ry;
      this._recP -= rp; this._recY -= ry;
      if (Math.abs(this._recP) < 1e-5) this._recP = 0;
      if (Math.abs(this._recY) < 1e-5) this._recY = 0;
    }
  }

  // ───────────────────────── Entrada de postura ─────────────────────────
  _handleStanceInput(dt) {
    const { input } = this.ctx;
    const e = this.entity;

    if (input.pressed('KeyC') || input.pressed('ControlLeft')) {
      if (this.stance === 'stand') {
        const hs = Math.hypot(e.velocity.x, e.velocity.z);
        if (this.isSprinting && this.grounded && hs > T.slideMinSpeed) this._startSlide();
        this._setStance('crouch');
      } else if (this.stance === 'crouch') {
        this._setStance('stand');
      } else {
        this._setStance('crouch');
      }
    }

    if (input.pressed('KeyZ')) {
      if (this.stance !== 'prone') {
        if (this.grounded) { this._endSlide(); this._setStance('prone'); }
      } else if (!this._setStance('stand')) {
        this._setStance('crouch');
      }
    }

    // Espacio: saltar obstáculo > levantarse > saltar
    if (input.pressed('Space')) {
      if (this._tryMantle(true)) return;
      if (this.stance === 'prone') this._setStance('crouch');
      else if (this.stance === 'crouch' && !this.isSliding) this._setStance('stand');
      else if (this.grounded && !this._slipping && this._jumpCooldown <= 0) {
        if (this.isSliding) { this._endSlide(); this._setStance('stand'); }
        if (this.stance === 'stand') this._jump();
      }
    } else if (!this.grounded && input.isDown('Space') && this._inputF > 0) {
      // Agarrarse a un borde en pleno salto
      this._mantleRetry -= dt;
      if (this._mantleRetry <= 0) { this._mantleRetry = 0.08; this._tryMantle(false); }
    }
  }

  /** Cambia de postura si cabe. Devuelve true si la postura final es `s`. */
  _setStance(s) {
    if (this.stance === s) return true;
    const prev = this.stance;
    const h = STANCES[s].height;
    if (h > this.entity.height + 0.01 && !this._canFit(h)) return false;
    this.stance = s;
    this.entity.height = h;
    this.entity.raycast = s === 'prone' ? this._proneRaycast : null;
    this._stanceProne = s === 'prone' || prev === 'prone';
    this._stanceTimer = this._stanceProne ? T.proneTransition : T.crouchTransition;
    if (s !== 'crouch') this._endSlide();
    if (s === 'prone') { this.isSprinting = false; this.addCameraShake(0.12, 0.3); }
    this.ctx.bus.emit('player:stance', { stance: s });
    return true;
  }

  _canFit(height) {
    const { physics } = this.ctx;
    const p = this.entity.position, r = this.entity.radius;
    const ceil = physics.getCeilingHeight(p.x, p.z, p.y + 0.05, r);
    if (ceil - p.y < height - 0.02) return false;
    _v.copy(p);
    physics.resolveCylinder(_v, r * 0.9, height, T.stepHeight);
    const ddx = _v.x - p.x, ddz = _v.z - p.z;
    return ddx * ddx + ddz * ddz < 0.15 * 0.15;
  }

  _startSlide() {
    const e = this.entity;
    this.isSliding = true;
    this._slideTimer = T.slideDuration;
    e.velocity.x *= T.slideBoost; e.velocity.z *= T.slideBoost;
    this.isSprinting = false;
    this.addCameraShake(0.1, 0.25);
    this.ctx.bus.emit('player:slide', { position: e.position.clone(), surface: this._surface() });
  }

  _endSlide() { this.isSliding = false; this._slideTimer = 0; }

  _jump() {
    const e = this.entity;
    e.velocity.y = T.jumpSpeed;
    this.grounded = false;
    this._jumped = true;
    this._jumpCooldown = T.jumpCooldown;
    this._fallStartY = e.position.y;
    this.stamina = Math.max(0, this.stamina - T.jumpStamina);
    this._landPitch.impulse(0.25);
    this.ctx.bus.emit('player:jump', { position: e.position.clone(), surface: this._surface() });
  }

  // ───────────────────────── Movimiento ─────────────────────────
  _updateMovement(dt) {
    const { input, physics } = this.ctx;
    const e = this.entity;
    const pos = e.position, vel = e.velocity;

    // Ejes de entrada
    const f = (input.isDown('KeyW') ? 1 : 0) - (input.isDown('KeyS') ? 1 : 0);
    const s = (input.isDown('KeyD') ? 1 : 0) - (input.isDown('KeyA') ? 1 : 0);
    this._inputF = f; this._inputS = s;

    // Carrera: solo hacia delante, con estamina, sin ADS. Disparar la cancela.
    const shift = input.isDown('ShiftLeft');
    const fireHeld = input.mouseDown(0);
    let wantSprint = shift && f > 0 && !this.isADS && !fireHeld && !this.isExhausted && this.stamina > 0;
    if (wantSprint && this.stance !== 'stand' && !this.isSliding) {
      if (!this._setStance('stand')) wantSprint = false;
    }
    if (this.isSliding) wantSprint = false;
    const wasSprinting = this.isSprinting;
    this.isSprinting = wantSprint && this.stance === 'stand' && (this.grounded || wasSprinting);
    if (wasSprinting && !this.isSprinting) this._sprintOut = T.sprintOutTime;
    if (this.isSprinting) this._lastSprintTime = this._time;

    // Velocidad objetivo
    const st = STANCES[this.stance];
    let maxSpeed = this.isSprinting ? T.sprintSpeed : st.speed;
    if (this.isADS) maxSpeed *= T.adsSpeedMul;
    if (this._stanceProne && this._stanceTimer > 0) maxSpeed *= 0.25;
    if (this.isExhausted && !this.isSprinting) maxSpeed *= 0.92;
    // Vadear el arroyo: el agua frena (hasta la mitad a ~1 m de profundidad)
    const wd = this.ctx.systems.world?.waterDepthAt?.(e.position.x, e.position.z) || 0;
    if (wd > 0.05) maxSpeed *= 1 - 0.5 * Math.min(1, wd);

    _fwd.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    _right.set(-_fwd.z, 0, _fwd.x);
    _wish.set(0, 0, 0);
    if (f !== 0 || s !== 0) {
      const len = Math.hypot(f, s);
      const lf = (f / len) * (f > 0 ? 1 : T.backMul);
      const ls = (s / len) * (this.isSprinting ? T.sprintStrafeMul : T.strafeMul);
      _wish.addScaledVector(_fwd, lf).addScaledVector(_right, ls).multiplyScalar(maxSpeed);
    }

    // Pendientes empinadas: no se puede subir y se resbala hacia abajo
    this._slipping = false;
    if (this.grounded && !this._groundOnStatic) {
      physics.getNormalAt(pos.x, pos.z, _n);
      if (_n.y < T.slopeSlideNy) {
        this._slipping = true;
        _v.set(_n.x, 0, _n.z);
        const hl = _v.length();
        if (hl > 1e-4) {
          _v.divideScalar(hl);
          const up = _wish.dot(_v);
          if (up < 0) _wish.addScaledVector(_v, -up);
          _wish.multiplyScalar(0.35);
          const a = -physics.gravity * Math.sqrt(Math.max(0, 1 - _n.y * _n.y)) * T.slopeSlideAccel;
          vel.x += _v.x * a * dt; vel.z += _v.z * a * dt;
        }
      }
    }

    // Aceleración / fricción horizontal
    const wishLen = Math.hypot(_wish.x, _wish.z);
    if (this.grounded) {
      if (this.isSliding) {
        this._slideTimer -= dt;
        const hs = Math.hypot(vel.x, vel.z);
        const ns = Math.max(0, hs - T.slideFriction * dt);
        if (hs > 1e-4) { vel.x *= ns / hs; vel.z *= ns / hs; }
        // leve control lateral
        vel.x += _wish.x * 0.6 * dt; vel.z += _wish.z * 0.6 * dt;
        if (this._slideTimer <= 0 || ns < 2.2) this._endSlide();
      } else if (this._slipping) {
        this._approach(vel, _wish, 2.2 * dt);
      } else {
        let rate;
        if (wishLen < 1e-3) rate = T.groundFriction;
        else if (vel.x * _wish.x + vel.z * _wish.z < 0) rate = T.reverseFriction;
        else rate = this.isSprinting ? T.sprintAccel : T.groundAccel;
        // Al frenar desde carrera, desacelerar algo más pesado
        const hs = Math.hypot(vel.x, vel.z);
        if (hs > wishLen + 0.5 && wishLen > 1e-3) rate = T.groundFriction * 0.7;
        this._approach(vel, _wish, rate * dt);
      }
    } else {
      if (wishLen > 1e-3) {
        // En el aire solo se puede corregir, no ganar velocidad por encima de la actual
        const hs = Math.hypot(vel.x, vel.z);
        this._approach(vel, _wish, T.airAccel * dt);
        const ns = Math.hypot(vel.x, vel.z);
        const cap = Math.max(hs, maxSpeed);
        if (ns > cap) { vel.x *= cap / ns; vel.z *= cap / ns; }
      } else {
        const k = Math.max(0, 1 - T.airDrag * dt);
        vel.x *= k; vel.z *= k;
      }
      vel.y += physics.gravity * dt;
    }

    this._integrate(dt);
  }

  /** Lleva vel.xz hacia target.xz con un cambio máximo `maxDelta`. */
  _approach(vel, target, maxDelta) {
    const dx = target.x - vel.x, dz = target.z - vel.z;
    const len = Math.hypot(dx, dz);
    if (len <= maxDelta || len < 1e-6) { vel.x = target.x; vel.z = target.z; }
    else { vel.x += (dx / len) * maxDelta; vel.z += (dz / len) * maxDelta; }
  }

  /** Integra posición con subpasos, colisiones, suelo, techo y límites. */
  _integrate(dt) {
    const { physics } = this.ctx;
    const e = this.entity;
    const pos = e.position, vel = e.velocity, r = e.radius;
    const startX = pos.x, startZ = pos.z, startY = pos.y;
    const wasGrounded = this.grounded;

    const travel = Math.hypot(vel.x, vel.y, vel.z) * dt;
    const n = Math.min(6, Math.max(1, Math.ceil(travel / 0.18)));
    const h = dt / n;
    let landed = false, impact = 0;

    for (let i = 0; i < n; i++) {
      pos.x += vel.x * h; pos.z += vel.z * h;
      if (!this.grounded || vel.y > 0) pos.y += vel.y * h;

      // Paredes
      const step = this.grounded ? T.stepHeight : 0.2;
      const res = physics.resolveCylinder(pos, r, e.height, step);
      if (res.collided) this._clipVel(res.normal);
      if (this.stance === 'prone') this._resolveProneBody(step);
      physics.clampToBounds(pos, 1);

      // Techo
      if (vel.y > 0 || !this.grounded) {
        const ceil = physics.getCeilingHeight(pos.x, pos.z, pos.y + 0.05, r);
        if (pos.y + e.height > ceil) {
          pos.y = Math.max(ceil - e.height, pos.y - 0.5);
          if (vel.y > 0) vel.y = 0;
        }
      }

      // Suelo
      const g = physics.getGroundHeight(pos.x, pos.z, pos.y, r, this.grounded ? T.stepHeight : 0.1);
      if (vel.y <= 0 && pos.y <= g + 1e-3) {
        if (!this.grounded) { landed = true; impact = Math.max(impact, -vel.y); }
        pos.y = g; vel.y = 0; this.grounded = true;
      } else if (this.grounded && vel.y <= 0 && pos.y - g <= T.snapDown) {
        pos.y = g; vel.y = 0;
      } else {
        if (this.grounded) this._fallStartY = pos.y;
        this.grounded = false;
      }
    }
    this._groundOnStatic = this.grounded && pos.y > physics.getHeightAt(pos.x, pos.z) + 0.02;

    // Suavizado de escalones (la cámara no "salta" al subir/bajar)
    if (wasGrounded && this.grounded) {
      const dyStep = pos.y - startY;
      if (Math.abs(dyStep) > 0.04) this._stepSmooth = clamp(this._stepSmooth - dyStep, -0.5, 0.5);
    }

    // Velocidad real (para IA / UI)
    if (this.grounded) vel.y = 0;

    if (landed) this._onLand(impact);
    if (!this.grounded && vel.y > 0) this._fallStartY = Math.max(this._fallStartY, pos.y);

    // Pasos por distancia recorrida
    const dist = Math.hypot(pos.x - startX, pos.z - startZ);
    if (this.grounded) this._advanceSteps(dist, dist / dt);
  }

  _clipVel(normal) {
    const vel = this.entity.velocity;
    const vn = vel.x * normal.x + vel.z * normal.z;
    if (vn < 0) { vel.x -= vn * normal.x; vel.z -= vn * normal.z; }
  }

  /** Tumbado: el cuerpo es largo; empuja también por piernas y cabeza. */
  _resolveProneBody(step) {
    const { physics } = this.ctx;
    const pos = this.entity.position;
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const pts = [-0.8, 0.5];
    for (let k = 0; k < 2; k++) {
      const o = pts[k];
      _v.set(pos.x + fx * o, pos.y, pos.z + fz * o);
      _v2.copy(_v);
      const res = physics.resolveCylinder(_v2, 0.28, 0.45, step);
      if (res.collided) {
        pos.x += _v2.x - _v.x; pos.z += _v2.z - _v.z;
        this._clipVel(res.normal);
      }
    }
  }

  _onLand(impact) {
    const e = this.entity;
    const vel = e.velocity;
    if (this._jumped) {
      vel.x *= T.landSpeedPenalty; vel.z *= T.landSpeedPenalty;
      this._jumped = false;
      this._jumpCooldown = Math.max(this._jumpCooldown, 0.15);
    }
    const k = clamp(impact / 10, 0, 1.4);
    this._landSpring.impulse(-impact * 0.09);
    this._landPitch.impulse(-impact * 0.06);
    if (impact > 6) this.addCameraShake(clamp((impact - 5) / 10, 0.1, 0.8), 0.35);
    this._stepPhase = Math.round(this._stepPhase / Math.PI) * Math.PI; // sincroniza el balanceo
    if (impact > 1.2) {
      this.ctx.bus.emit('player:land', {
        position: e.position.clone(), surface: this._surface(), impactSpeed: impact,
      });
    }
    // Daño por caída
    if (impact > T.fallSafeSpeed && e.alive) {
      const amount = (impact - T.fallSafeSpeed) * T.fallDamagePerMs;
      this.ctx.combat.damage(e, {
        amount, source: null, team: null, weapon: 'Caída', type: 'fall',
        point: e.position.clone(), direction: _DOWN.clone(), headshot: false,
      });
    }
    if (k > 0.9 && this.isSprinting) this._sprintOut = Math.max(this._sprintOut, 0.25);
    this._fallStartY = e.position.y;
  }

  _advanceSteps(dist, speed) {
    if (dist <= 0 || speed < 0.6 || this.isSliding) return;
    const stepLen = this.isSprinting ? T.sprintStepLen : STANCES[this.stance].stepLen;
    const prev = this._stepPhase;
    this._stepPhase += (dist / stepLen) * Math.PI;
    if (Math.floor(this._stepPhase / Math.PI) !== Math.floor(prev / Math.PI)) {
      const e = this.entity;
      this.ctx.bus.emit('player:step', {
        position: e.position.clone(), surface: this._surface(), speed,
        sprinting: this.isSprinting, crouched: this.stance !== 'stand', stance: this.stance,
      });
    }
    if (this._stepPhase > TWO_PI * 64) this._stepPhase -= TWO_PI * 64;
  }

  /** Superficie bajo los pies: material del estático pisado o la del terreno. */
  _surface() {
    const { physics } = this.ctx;
    const p = this.entity.position;
    if (this._groundOnStatic || p.y > physics.getHeightAt(p.x, p.z) + 0.02) {
      _box.min.set(p.x - 0.2, p.y - 0.06, p.z - 0.2);
      _box.max.set(p.x + 0.2, p.y + 0.02, p.z + 0.2);
      _list.length = 0;
      physics.queryBox(_box, _list);
      let best = null, bd = 0.08;
      for (let i = 0; i < _list.length; i++) {
        const d = Math.abs(_list[i].box.max.y - p.y);
        if (d < bd) { bd = d; best = _list[i]; }
      }
      if (best) return best.material || 'concrete';
    }
    if ((this.ctx.systems.world?.waterDepthAt?.(p.x, p.z) || 0) > 0.06) return 'water';
    return physics.getSurfaceAt(p.x, p.z) || 'dirt';
  }

  // ───────────────────────── Saltar obstáculos ─────────────────────────
  _tryMantle(fromPress) {
    if (this.stance === 'prone' || this._mantle) return false;
    const e = this.entity;
    if (!fromPress && e.velocity.y > 2.5) return false;
    // Hace falta mirar/moverse hacia el obstáculo
    if (fromPress && this._inputF < 0) return false;
    _fwd.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const lim = { min: T.mantleMin, max: T.mantleMax + (this.grounded ? 0 : 0.35) };
    const m = findMantle(this.ctx.physics, e.position, _fwd, e.radius, lim);
    if (!m) return false;
    // Sin entrada hacia delante, solo si el obstáculo está pegado
    if (fromPress && this._inputF <= 0) {
      const d = Math.hypot(m.over.x - e.position.x, m.over.z - e.position.z);
      if (d > e.radius + 0.5) return false;
    }
    const height = m.ledgeY - e.position.y;
    const entry = Math.hypot(e.velocity.x, e.velocity.z);
    m.t = 0;
    m.dur = m.type === 'vault' ? 0.52 + height * 0.12 : 0.5 + clamp(height, 0, 1.6) * 0.38;
    m.entrySpeed = entry;
    m.side = Math.random() < 0.5 ? -1 : 1;
    m.fwd = _fwd.clone();
    this._mantle = m;
    this._endSlide();
    this.isSprinting = false;
    this.lean = 0;
    // Durante el salto el cuerpo va agachado
    this.entity.height = STANCES.crouch.height;
    this._fallStartY = m.ledgeY;
    e.velocity.set(0, 0, 0);
    this.ctx.bus.emit('player:mantle', {
      type: m.type, height, position: e.position.clone(), surface: m.surface,
    });
    this.ctx.bus.emit('player:step', {
      position: e.position.clone(), surface: m.surface, speed: 2,
      sprinting: false, crouched: true, stance: this.stance,
    });
    return true;
  }

  _updateMantle(dt) {
    const m = this._mantle;
    const e = this.entity, pos = e.position;
    m.t += dt;
    const u = clamp(m.t / m.dur, 0, 1);
    const px = pos.x, py = pos.y, pz = pos.z;

    if (m.type === 'climb') {
      // Sube (cuerpo pegado al borde) y luego avanza sobre la plataforma
      const yUp = 1 - Math.pow(1 - clamp(u / 0.62, 0, 1), 3);
      const h1 = smoothstep(0.0, 0.62, u) * 0.18;
      const h2 = smoothstep(0.5, 1.0, u);
      const hx = m.start.x + (m.over.x - m.start.x) * h1 / 0.18 * 0.6;
      const hz = m.start.z + (m.over.z - m.start.z) * h1 / 0.18 * 0.6;
      pos.x = hx + (m.end.x - hx) * h2;
      pos.z = hz + (m.end.z - hz) * h2;
      pos.y = m.start.y + (m.over.y - m.start.y) * yUp;
      if (u > 0.62) pos.y += (m.end.y - m.over.y) * smoothstep(0.62, 1, u);
    } else {
      // Arco por encima del muro y caída al otro lado
      const hx = smoothstep(0, 1, u * 0.85 + 0.15 * u * u);
      pos.x = m.start.x + (m.end.x - m.start.x) * hx;
      pos.z = m.start.z + (m.end.z - m.start.z) * hx;
      if (u < 0.45) {
        const a = u / 0.45;
        pos.y = m.start.y + (m.over.y - m.start.y) * (1 - (1 - a) * (1 - a));
      } else {
        const a = (u - 0.45) / 0.55;
        pos.y = m.over.y + (m.end.y - m.over.y) * (a * a);
      }
    }
    e.velocity.set((pos.x - px) / dt, (pos.y - py) / dt, (pos.z - pz) / dt);

    if (u >= 1) {
      this._mantle = null;
      pos.copy(m.end);
      this._setStanceRaw(m.stance);
      const keep = m.type === 'vault' ? clamp(m.entrySpeed, 1.5, 4.2) : 0.8;
      e.velocity.set(m.fwd.x * keep, 0, m.fwd.z * keep);
      const g = this.ctx.physics.getGroundHeight(pos.x, pos.z, pos.y + 0.05, e.radius, 0.1);
      this.grounded = pos.y - g < 0.05;
      if (this.grounded) pos.y = g;
      this._fallStartY = pos.y;
      this._landSpring.impulse(m.type === 'vault' ? -0.35 : -0.18);
      this.addCameraShake(m.type === 'vault' ? 0.16 : 0.1, 0.25);
      if (this.grounded) {
        this.ctx.bus.emit('player:land', { position: pos.clone(), surface: this._surface(), impactSpeed: 2.5 });
      }
    }
  }

  /** Cambia la postura sin comprobaciones (fin de mantle: el hueco ya se comprobó). */
  _setStanceRaw(s) {
    const changed = this.stance !== s;
    this.stance = s;
    this.entity.height = STANCES[s].height;
    this.entity.raycast = s === 'prone' ? this._proneRaycast : null;
    if (changed) this.ctx.bus.emit('player:stance', { stance: s });
  }

  // ───────────────────────── Estamina y vida ─────────────────────────
  _updateStamina(dt) {
    if (this.isSprinting) {
      this.stamina = Math.max(0, this.stamina - dt / T.sprintDuration);
      if (this.stamina <= 0) { this.isExhausted = true; this.isSprinting = false; this._sprintOut = T.sprintOutTime; }
    } else if (this._time - this._lastSprintTime > T.staminaRegenDelay) {
      const still = Math.hypot(this.entity.velocity.x, this.entity.velocity.z) < 0.5;
      const k = (still ? 1.5 : 1) * (this.stance === 'stand' ? 1 : 1.25);
      this.stamina = Math.min(1, this.stamina + (dt / T.staminaRegenTime) * k);
    }
    if (this.isExhausted && this.stamina >= T.staminaRecoverMin) this.isExhausted = false;
  }

  _updateHealth(dt) {
    const e = this.entity;
    if (e.health < e.maxHealth && this._time - this._lastDamage > T.regenDelay) {
      e.health = Math.min(e.maxHealth, e.health + T.regenRate * (e.regenMul || 1) * dt);
    }
  }

  // ───────────────────────── Eventos externos ─────────────────────────
  _onDamaged(d) {
    if (!d || d.target !== this.entity) return;
    this._lastDamage = this._time;
    const amt = d.amount || 0;
    this._hitPulse = Math.min(1, this._hitPulse + 0.3 + amt / 90);
    if (d.type !== 'fall') {
      this._suppression = Math.min(1, this._suppression + (d.type === 'explosion' ? 0.45 : 0.28));
      this._lastSuppress = this._time;
    }
    this.addCameraShake(clamp(0.12 + amt / 70, 0.12, 0.7), 0.3 + amt / 200);
    // Golpe en la cabeza: tirón de cámara opuesto a la dirección del impacto
    if (d.direction && d.type !== 'fall') {
      _fwd.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
      _right.set(-_fwd.z, 0, _fwd.x);
      const side = d.direction.x * _right.x + d.direction.z * _right.z;
      this._punchYaw.impulse(-side * 0.35 * clamp(amt / 30, 0.3, 1.5));
      this._punch.impulse(0.25 * clamp(amt / 30, 0.3, 1.5));
    }
  }

  _onFlyby(d) {
    if (!d || !d.position || !this.entity.alive) return;
    if (d.owner === this.entity) return;
    const dist = d.position.distanceTo(this.ctx.camera.position);
    if (dist > 6) return;
    const k = clamp(1 - dist / 6, 0.15, 1);
    this._suppression = Math.min(1, this._suppression + 0.2 * k);
    this._lastSuppress = this._time;
    this.addCameraShake(0.06 + 0.1 * k, 0.2);
  }

  _onExplosion(ev) {
    if (!ev || !ev.position) return;
    const cam = this.ctx.camera;
    const dist = ev.position.distanceTo(cam.position);
    const R = Math.max(1, ev.radius || 6);
    const sk = SIZE_K[ev.size] || 1;
    const reach = R * 6 + 12 * sk;
    const t = clamp(1 - dist / reach, 0, 1);
    const intensity = clamp(sk * Math.pow(t, 1.6) * 1.15, 0, 1);
    if (intensity > 0.02) this.addCameraShake(intensity, 0.35 + intensity * 1.2);
    if (!this.entity.alive) return;
    // Destello y supresión si está muy cerca
    const near = R * 1.9;
    if (dist < near) {
      _v.copy(ev.position); _v.y += 0.4;
      const los = this.ctx.physics.lineOfSight(_v, cam.position) ? 1 : 0.35;
      this._flash = Math.max(this._flash, clamp((1 - dist / near) * sk * los * 1.2, 0, 1));
    }
    if (intensity > 0.05) {
      this._suppression = Math.min(1, this._suppression + intensity * 0.7);
      this._lastSuppress = this._time;
      this._landPitch.impulse(-intensity * 0.6);
    }
  }

  _onKilled(info) {
    const e = this.entity;
    if (this._dead) return;
    const src = info && info.source;
    const killer = src && src !== e ? src : null;
    // Dirección de caída: la del impacto (empuja hacia atrás) o aleatoria
    const dir = new THREE.Vector3();
    if (info && info.direction && (Math.abs(info.direction.x) + Math.abs(info.direction.z)) > 1e-3) {
      dir.set(info.direction.x, 0, info.direction.z).normalize();
    } else {
      const a = Math.random() * TWO_PI; dir.set(Math.cos(a), 0, Math.sin(a));
    }
    // Lado al que cae la cabeza respecto a la mirada
    _right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const side = dir.dot(_right) >= 0 ? -1 : 1;
    this._dead = {
      t: 0, killer, dir, roll: side * (0.38 + Math.random() * 0.22),
      startEye: this._eyeH, startPitch: this.pitch, startYaw: this.yaw,
      offset: 0, endPitch: -0.15 - Math.random() * 0.15, bounced: false,
    };
    this._mantle = null;
    this.isSprinting = false; this.isSliding = false; this.lean = 0;
    this._kickP = this._kickY = this._recP = this._recY = 0;
    e.velocity.set(0, 0, 0);
    this.addCameraShake(0.45, 0.6);
    this._hitPulse = 1;
    this.ctx.bus.emit('player:death', { killer });
  }

  _updateDeath(dt) {
    const d = this._dead;
    const e = this.entity, pos = e.position;
    const { physics } = this.ctx;
    d.t += dt;
    // Los pies bajan al suelo si murió en el aire
    const g = physics.getGroundHeight(pos.x, pos.z, pos.y + 0.05, e.radius, 0.1);
    if (pos.y > g) {
      e.velocity.y += physics.gravity * dt;
      pos.y = Math.max(g, pos.y + e.velocity.y * dt);
    } else { pos.y = g; e.velocity.y = 0; }

    const FALL = 0.72;
    const p = clamp(d.t / FALL, 0, 1);
    const ease = p * p;                 // caída acelerada (gravedad)
    if (p >= 1 && !d.bounced) { d.bounced = true; this.addCameraShake(0.35, 0.4); this._landSpring.impulse(-0.6); }

    // Desplazamiento lateral de la cabeza al caer, limitado por paredes
    const want = 0.45 * ease;
    _eye.set(pos.x, pos.y + Math.max(0.3, this._eyeH), pos.z);
    const hit = physics.raycast(_eye, d.dir, 0.7, { entities: false });
    const maxOff = hit ? Math.max(0, hit.distance - 0.2) : 0.7;
    d.offset = Math.min(want, maxOff);

    this._eyeH = d.startEye + (0.2 - d.startEye) * ease;
    this.pitch = d.startPitch + (d.endPitch - d.startPitch) * smoothstep(0, 1, p);

    // Tras caer, mirar lentamente hacia el asesino
    const k = d.killer;
    if (k && d.t > 1.1 && k.position) {
      if (typeof k.getEyePosition === 'function') k.getEyePosition(_q);
      else _q.copy(k.position).setY(k.position.y + 1.5);
      _eye.set(pos.x + d.dir.x * d.offset, pos.y + this._eyeH, pos.z + d.dir.z * d.offset);
      const dx = _q.x - _eye.x, dy = _q.y - _eye.y, dz = _q.z - _eye.z;
      const hd = Math.hypot(dx, dz);
      if (hd > 0.5) {
        const ty = Math.atan2(-dx, -dz);
        const tp = clamp(Math.atan2(dy, hd), -0.6, 0.6);
        const diff = wrapAngle(ty - this.yaw);
        const rate = 1 - Math.exp(-2.2 * dt);
        this.yaw = wrapAngle(this.yaw + diff * rate);
        this.pitch += (tp - this.pitch) * rate;
      }
    }
  }

  // ───────────────────────── Efectos de pantalla ─────────────────────────
  _updateScreenFx(dt) {
    if (this._time - this._lastSuppress > 0.8) this._suppression = Math.max(0, this._suppression - 0.38 * dt);
    this._hitPulse = Math.max(0, this._hitPulse - 1.6 * dt);
    this._flash = Math.max(0, this._flash - (0.6 + this._flash * 1.4) * dt);
    this._pushPostEffects(false);
  }

  _pushPostEffects(force) {
    const e = this.entity;
    const hp = e.maxHealth > 0 ? e.health / e.maxHealth : 1;
    const low = e.alive ? clamp((1 - hp) * 1.15 - 0.1, 0, 0.85) : 0.75;
    // Latido cuando la vida es muy baja
    const beat = e.alive && hp < 0.35 ? (0.5 + 0.5 * Math.sin(this._time * 7.5)) * 0.12 * (1 - hp / 0.35) : 0;
    const vignette = clamp(Math.max(low + beat, this._hitPulse * 0.9), 0, 1);
    this._post('damageVignette', vignette, force);
    this._post('suppression', clamp(this._suppression, 0, 1), force);
    this._post('flash', clamp(this._flash, 0, 1), force);
  }

  _post(name, value, force) {
    const last = this._postSent[name];
    if (!force && Math.abs(last - value) < 0.004 && !(value === 0 && last !== 0)) return;
    this._postSent[name] = value;
    const r = this.ctx.systems.render;
    if (r && typeof r.setPostEffect === 'function') {
      try { r.setPostEffect(name, value); } catch (err) { /* render aún no lo soporta */ }
    }
  }

  // ───────────────────────── Cámara ─────────────────────────
  _sensScale() {
    const base = this.ctx.config.fov || 75;
    const toRad = Math.PI / 360;
    let k = Math.tan(this._fov * toRad) / Math.tan(base * toRad);
    if (this.isADS) k *= 0.92;
    return clamp(k, 0.05, 1.3);
  }

  _eyePosition(target) {
    const p = this.entity.position;
    if (this._dead) return target.copy(this.ctx.camera.position);
    const lean = this.lean * this._leanAllowed;
    return target.set(
      p.x + Math.cos(this.yaw) * lean,
      p.y + this._eyeH,
      p.z - Math.sin(this.yaw) * lean,
    );
  }

  _updateCamera(dt) {
    const { camera: cam, input, physics, config } = this.ctx;
    const e = this.entity, pos = e.position, vel = e.velocity;
    const alive = e.alive && !this._dead;

    // ── Altura de ojos ──
    let targetEye = STANCES[this.stance].eye;
    let mantlePitch = 0, mantleRoll = 0;
    if (this._mantle) {
      const m = this._mantle, u = clamp(m.t / m.dur, 0, 1), sinu = Math.sin(Math.PI * u);
      if (m.type === 'climb') { targetEye = STANCES.crouch.eye + 0.1; mantlePitch = -0.13 * sinu; mantleRoll = 0.05 * m.side * sinu; }
      else { targetEye = STANCES.crouch.eye + 0.18; mantlePitch = -0.07 * sinu; mantleRoll = 0.09 * m.side * sinu; }
    }
    if (alive) {
      const rate = (this.stance === 'prone' || this._stanceProne) ? T.eyeRateProne : T.eyeRate;
      this._eyeH = damp(this._eyeH, targetEye, this._mantle ? 9 : rate, dt);
    }
    this._stepSmooth = damp(this._stepSmooth, 0, 13, dt);
    const land = this._landSpring.update(dt);
    const landP = this._landPitch.update(dt);
    const punch = this._punch.update(dt);
    const punchY = this._punchYaw.update(dt);
    const sh = this._shake.update(dt);

    // ── Balanceo ──
    const hs = Math.hypot(vel.x, vel.z);
    const bobTarget = alive && this.grounded && !this._mantle && !this.isSliding
      ? clamp(hs / STANCES.stand.speed, 0, 1.25) : 0;
    this._bobW = damp(this._bobW, bobTarget, 7, dt);
    this._sprintBlend = damp(this._sprintBlend, this.isSprinting ? 1 : 0, 5, dt);
    const B = T.bob, sb = this._sprintBlend;
    let ampMul = this.stance === 'crouch' ? B.crouchMul : this.stance === 'prone' ? B.proneMul : 1;
    if (this.isADS) ampMul *= B.adsMul;
    const w = this._bobW * ampMul;
    const ph = this._stepPhase;
    const Av = B.walkV + (B.sprintV - B.walkV) * sb;
    const Ah = B.walkH + (B.sprintH - B.walkH) * sb;
    const Ar = B.walkRoll + (B.sprintRoll - B.walkRoll) * sb;
    const bobY = -Av * Math.cos(2 * ph) * w;
    const bobX = Ah * Math.sin(ph) * w;
    const bobRoll = Ar * Math.sin(ph) * w;
    const bobPitch = -0.004 * Math.cos(2 * ph) * w;
    const bobYaw = B.sprintYaw * sb * Math.sin(ph) * w;

    // Respiración (más fuerte con poca estamina o bajo supresión)
    const t = this._time;
    const tired = 1 - this.stamina;
    const breathAmp = (0.004 + tired * 0.008) * (1 - clamp(this._bobW, 0, 1)) * (this.isADS ? 0.5 : 1);
    const breathY = Math.sin(t * (1.3 + tired * 1.6)) * breathAmp;
    const swayP = (Math.sin(t * 0.9) * 0.0015 + Math.sin(t * 2.3 + 1.7) * 0.0008) * (1 + tired * 2 + this._suppression * 3);
    const swayY = (Math.sin(t * 0.7 + 0.5) * 0.0015 + Math.sin(t * 1.9) * 0.0007) * (1 + tired * 2 + this._suppression * 3);

    // ── Lean (Q/E) con colisión ──
    let leanTarget = 0;
    if (alive && !this._mantle && !this.isSprinting && !this.isSliding && this.grounded) {
      leanTarget = (input.isDown('KeyE') ? 1 : 0) - (input.isDown('KeyQ') ? 1 : 0);
    }
    this.lean = damp(this.lean, leanTarget, T.leanRate, dt);
    if (Math.abs(this.lean) < 1e-4) this.lean = 0;
    const leanMax = T.leanDist[this.stance] || 0.4;
    let allowed = leanMax;
    if (this.lean !== 0 && dt > 0) {
      const sgn = Math.sign(this.lean);
      _eye.set(pos.x, pos.y + this._eyeH, pos.z);
      _v.set(Math.cos(this.yaw) * sgn, 0, -Math.sin(this.yaw) * sgn);
      const hit = physics.raycast(_eye, _v, leanMax + 0.22, { entities: false });
      if (hit) allowed = Math.max(0, hit.distance - 0.22);
    }
    this._leanAllowed = dt > 0 ? damp(this._leanAllowed, allowed, allowed < this._leanAllowed ? 30 : 8, dt) : allowed;
    const leanOff = this.lean * Math.min(leanMax, this._leanAllowed);
    const leanRoll = -this.lean * T.leanRoll * (this.stance === 'prone' ? 0.5 : 1);

    // ── Inclinaciones por movimiento y giro ──
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const vRight = vel.x * cy - vel.z * sy;
    const strafeRoll = alive ? -vRight * T.strafeTilt : 0;
    const turnRoll = clamp(this._yawRate * T.turnTilt, -0.03, 0.03);

    // ── Posición final ──
    let x = pos.x, z = pos.z;
    let y = pos.y + this._eyeH + this._stepSmooth + land + bobY + breathY - Math.abs(this.lean) * 0.05;
    const side = bobX + leanOff;
    x += cy * side; z -= sy * side;
    if (this._dead) { x += this._dead.dir.x * this._dead.offset; z += this._dead.dir.z * this._dead.offset; }
    // Sacudida posicional en espacio de cámara (aprox. horizontal)
    x += cy * sh.x - sy * sh.z; z += -sy * sh.x - cy * sh.z; y += sh.y;
    // Nunca bajo el terreno
    const terr = physics.getHeightAt(x, z) + 0.12;
    if (y < terr) y = terr;
    cam.position.set(x, y, z);

    let roll = leanRoll + strafeRoll + turnRoll + bobRoll + mantleRoll + sh.roll;
    if (this._dead) {
      const d = this._dead;
      const p = clamp(d.t / 0.72, 0, 1);
      const over = p >= 1 ? Math.sin((d.t - 0.72) * 12) * Math.exp(-(d.t - 0.72) * 6) * 0.06 : 0;
      roll += d.roll * smoothstep(0, 1, p) + over * Math.sign(d.roll);
    }
    const camPitch = this.pitch + punch * 0.12 + landP * 0.35 + bobPitch + swayP + mantlePitch + sh.pitch;
    const camYaw = this.yaw + punchY * 0.12 + bobYaw + swayY + sh.yaw;
    cam.rotation.set(camPitch, camYaw, roll, 'YXZ');

    // ── FOV ──
    const base = config.fov || 75;
    let targetFov = base;
    if (this.isADS) targetFov = base / this._adsZoom;
    else {
      targetFov += T.sprintFovAdd * sb;
      if (this.isSliding) targetFov += T.slideFovAdd;
    }
    const fovRate = this.isADS || this._fov < base - 0.5 ? 13 : 6;
    this._fov = dt > 0 ? damp(this._fov, targetFov, fovRate, dt) : targetFov;
    const near = this._adsScope && this._adsZoom >= 3 ? T.nearScope : T.nearDefault;
    let proj = false;
    if (Math.abs(cam.fov - this._fov) > 1e-3) { cam.fov = this._fov; proj = true; }
    if (cam.near !== near) { cam.near = near; proj = true; }
    if (proj) cam.updateProjectionMatrix();
  }
}
