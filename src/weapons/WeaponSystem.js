// Agente 4 — Armas y balística.
// Lógica de armas del jugador (cadencia, modos, munición, recarga, ADS, granadas), balística compartida con la IA
// (fireBullet / throwGrenade) y viewmodel procedural. API pública: ARCHITECTURE.md §6.4 (+ extensiones al final).
import * as THREE from 'three';
import { WEAPONS, GRENADE_INDEX, VM_FOV, START_GRENADES, WEAPON_INDEX } from './catalog.js';
import { getClass, loadClass } from '../game/Classes.js';
import { Ballistics } from './Ballistics.js';
import { GrenadePool, CasingPool } from './Projectiles.js';
import { RocketPool } from './Rockets.js';
import { ViewModel } from './ViewModel.js';
import { clamp, lerp, smooth } from './util.js';

const LOWER_T = 0.16;
const RAISE_T = 0.30;
const THROW_T = 1.05;
const RELEASE_AT = 0.745;

const _v = new THREE.Vector3();
const _p = new THREE.Vector3();
const _mz = new THREE.Vector3();
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const _vel = new THREE.Vector3();
const _dir = new THREE.Vector3();

export default class WeaponSystem {
  constructor(ctx) {
    this.ctx = ctx;
    this.defs = WEAPONS;
    this.st = WEAPONS.map((c) => ({ mag: c.mag, reserve: c.reserve, modeIdx: 0 }));
    this.grenades = START_GRENADES;
    this.maxGrenades = 4;
    this.cls = getClass(loadClass());
    this.allowed = new Set();
    this._applyClassSlots();
    this.currentIdx = 0;
    this.lastFirearm = 0;
    this.lastInSlot = { 1: 0, 2: 1, 3: 3, 4: GRENADE_INDEX };

    this.phase = 'ready';   // ready | lower | raise | throw
    this.phaseT = 0;
    this.pending = -1;      // arma destino durante 'lower' (-2 = lanzamiento rápido)
    this.quickThrow = false;
    this.throwT = 0; this.throwReleased = false;

    this.reloading = false; this.reloadT = 0; this.reloadDur = 2; this.reloadApplied = false;
    this.nextShot = 0; this.burstLeft = 0; this.trigBuf = 0; this.heat = 0; this.shotCount = 0;
    this.runShots = 0; this.lastShotAt = -10; this.casingT = -1;
    this.time = 0;
    this.adsT = 0; this.adsActive = false; this.sprintT = 0;
    this.crosshairSpread = 0.02;
    // Soplete (Ingeniero): calor 0..1, bloqueo por sobrecalentamiento y objetivo para el HUD
    this.torchHeat = 0; this.torchLocked = false; this.toolOn = false; this.repairTarget = null;
    this._sparkT = 0; this._toolSndT = 0; this._toolAmmoT = 0;
    this.alive = true;
    this._unsubs = [];
    this._vs = {
      ads: 0, sprint: 0, holster: 0, reloadT: -1, throwT: -1, speed: 0, grounded: true,
      yaw: 0, pitch: 0, slideOpen: false, hide: false,
    };
  }

  // ───────────────────────── Ciclo de vida ─────────────────────────
  async init() {
    const { bus, systems } = this.ctx;
    this.ballistics = new Ballistics(this.ctx);
    this.grenadePool = new GrenadePool(this.ctx);
    this.casings = new CasingPool(this.ctx);
    this.rockets = new RocketPool(this.ctx);
    this.vm = new ViewModel(this.ctx, WEAPONS);
    if (systems.render) systems.render.viewModelFov = VM_FOV;
    this.vm.show(this.currentIdx);
    this.vm.enabled = false;

    const on = (e, f) => this._unsubs.push(bus.on(e, f));
    on('player:death', () => this._onDeath());
    on('player:spawn', () => this._onSpawn());
    on('game:mode', ({ mode }) => {
      this.vm.enabled = (mode === 'playing' || mode === 'paused') && this.alive;
      if (mode !== 'playing') this._setADS(false);
    });
    on('game:matchStart', () => { this.resetLoadout(); this.ballistics.clear(); this.grenadePool.clear(); this.rockets.clear(); });
  }

  dispose() {
    for (const u of this._unsubs) u();
    this._unsubs.length = 0;
    this.vm?.dispose();
  }

  // ───────────────────────── API pública ─────────────────────────
  /** Balística compartida: jugador e IA. Devuelve true. `emitFire:true` emite también weapon:fire. */
  fireBullet(p) {
    if (!p || !p.origin || !p.direction) return false;
    const owner = p.owner || null;
    const b = this.ballistics.fire(p);
    if (p.emitFire) {
      this.ctx.bus.emit('weapon:fire', {
        weapon: p.weapon || 'Fusil', origin: p.origin.clone(), direction: p.direction.clone(), owner,
        team: b.team, isPlayer: !!(owner && owner.isPlayer), suppressed: !!p.suppressed,
        muzzlePosition: p.muzzlePosition ? p.muzzlePosition.clone() : undefined,
      });
    }
    return true;
  }

  /** Lanza una granada física (rebota, mecha, explosión). Compartido con la IA. */
  throwGrenade({ origin, velocity, owner = null, team = null, fuse = 3.5, damage = 150, remote = false, smoke = false }) {
    return this.grenadePool.throw({ origin, velocity, owner, team, fuse, damage, remote, smoke });
  }

  /**
   * Cohete compartido (jugador, réplicas de red y, en la ola 2, la IA).
   * p = {origin, direction, owner, team, weapon?, rocket?, replica?}. Sin replica emite 'weapon:rocket' (la red lo reenvía).
   */
  fireRocket(p) {
    const def = this.defs[WEAPON_INDEX.lc90];
    const r = this.rockets.fire({ weapon: def.name, rocket: def.rocket, ...p });
    if (r && !p.replica) {
      this.ctx.bus.emit('weapon:rocket', { origin: p.origin.clone(), direction: p.direction.clone(), owner: p.owner || null, team: p.team || null });
    }
    return r;
  }

  getCurrentWeapon() {
    const c = this.defs[this.currentIdx], s = this.st[this.currentIdx];
    if (c.kind === 'tool') {
      return { id: c.id, name: c.name, mag: Math.round((1 - this.torchHeat) * 100), magSize: 100, reserve: 0, fireMode: 'REPARAR',
        slot: c.slot, reloading: false, damage: 0, kind: c.kind };
    }
    if (c.kind === 'grenade') {
      return { id: c.id, name: c.name, mag: this.grenades, magSize: this.maxGrenades, reserve: 0, fireMode: '', slot: c.slot,
        reloading: false, damage: 150, kind: c.kind };
    }
    return {
      id: c.id, name: c.name, mag: s.mag, magSize: c.mag + (c.chamber ? 1 : 0), reserve: s.reserve,
      fireMode: c.modes[s.modeIdx], slot: c.slot, reloading: this.reloading, damage: c.damage, kind: c.kind,
    };
  }

  getLoadout() {
    const weapons = this.defs.map((c, i) => {
      const s = this.st[i];
      if (!this.allowed.has(i)) return null;
      if (c.kind === 'grenade') return { id: c.id, name: c.name, slot: 3, mag: this.grenades, magSize: this.maxGrenades, reserve: 0, fireMode: '' };
      if (c.kind === 'tool') return { id: c.id, name: c.name, slot: c.slot, mag: 0, magSize: 0, reserve: 0, fireMode: 'REPARAR' };
      return { id: c.id, name: c.name, slot: c.slot, mag: s.mag, magSize: c.mag + (c.chamber ? 1 : 0), reserve: s.reserve, fireMode: c.modes[s.modeIdx] };
    });
    return { weapons: weapons.filter(Boolean), grenades: this.grenades, maxGrenades: this.maxGrenades, current: this.currentIdx };
  }

  getGrenadeCount() { return this.grenades; }

  resetLoadout() {
    this._applyClassSlots();
    this.defs.forEach((c, i) => { this.st[i].mag = c.mag; this.st[i].reserve = c.reserve; this.st[i].modeIdx = 0; });
    this.grenades = this.cls.grenades;
    this.maxGrenades = this.cls.maxGrenades;
    this.reloading = false; this.burstLeft = 0; this.heat = 0; this.runShots = 0;
    this.torchHeat = 0; this.torchLocked = false; this.toolOn = false; this.repairTarget = null;
    this.phase = 'ready'; this.pending = -1; this.quickThrow = false;
    const first = this.slots[1][0];
    this.currentIdx = first; this.lastFirearm = first;
    this.vm.show(first);
    this._setADS(false);
    this.ctx.bus.emit('weapon:switch', { weapon: this.defs[first].name, slot: 1 });
    this._emitAmmo();
  }

  /** Clase del jugador: se aplica al reaparecer (resetLoadout). */
  setClass(id) {
    this.cls = getClass(id);
    this.ctx.bus.emit('player:class', { cls: this.cls.id });
  }

  _applyClassSlots() {
    const prim = WEAPON_INDEX[this.cls.primary] ?? 0;
    const pistol = WEAPON_INDEX.p9 ?? 3;
    // Ingeniero: lanzacohetes en la 3 y soplete en la 4 (la granada sigue en G y en la rueda)
    const launcher = this.cls.launcher ? WEAPON_INDEX[this.cls.launcher] : undefined;
    const tool = this.cls.tool ? WEAPON_INDEX[this.cls.tool] : undefined;
    const s3 = launcher ?? GRENADE_INDEX, s4 = tool ?? GRENADE_INDEX;
    this.slots = { 1: [prim], 2: [pistol], 3: [s3], 4: [s4] };
    this.allowed = new Set([prim, pistol, GRENADE_INDEX, s3, s4]);
    this.lastInSlot = { 1: prim, 2: pistol, 3: s3, 4: s4 };
  }

  /**
   * Reabastece (caja de munición): añade la fracción indicada de cargador a la reserva de cada arma
   * y, si grenade=true, una granada. Devuelve true si ha añadido algo.
   */
  refillAmmo(fraction = 0.5, grenade = false) {
    let got = false;
    for (const i of this.allowed) {
      const c = this.defs[i];
      if (c.kind === 'grenade' || c.kind === 'tool') continue;
      // Los cohetes se reponen despacio: uno en cada entrega "grande" (la misma que da granada)
      if (c.kind === 'launcher' && !grenade) continue;
      const s = this.st[i];
      const max = c.reserve + c.mag;
      if (s.reserve < max) { s.reserve = Math.min(max, s.reserve + Math.ceil(c.mag * fraction)); got = true; }
    }
    if (grenade && this.grenades < this.maxGrenades) { this.grenades++; got = true; }
    if (got) this._emitAmmo();
    return got;
  }

  /** Cambia de arma por índice del catálogo. */
  selectWeapon(i) { this._switchTo(i); }
  getSpread() { return this.crosshairSpread; }

  // ───────────────────────── Eventos ─────────────────────────
  _onDeath() {
    this.alive = false;
    this.reloading = false; this.burstLeft = 0;
    this._setADS(false);
    this.vm.enabled = false;
  }

  _onSpawn() {
    this.alive = true;
    this.vm.enabled = true;
    this.resetLoadout();
  }

  _emitAmmo() {
    const c = this.getCurrentWeapon();
    this.ctx.bus.emit('weapon:ammo', { weapon: c.name, mag: c.mag, magSize: c.magSize, reserve: c.reserve, fireMode: c.fireMode });
  }

  _setADS(active) {
    if (this.adsActive === active) return;
    this.adsActive = active;
    const c = this.defs[this.currentIdx];
    this.ctx.bus.emit('player:ads', { active, zoom: active ? (c.zoom || 1) : 1, scope: active && !!c.scope });
  }

  // ───────────────────────── Bucle ─────────────────────────
  update(dt) {
    const { input, systems, camera } = this.ctx;
    const player = systems.player;
    const pe = player && player.entity;
    if (!pe) return;
    camera.updateMatrixWorld();
    this.time += dt;
    this.alive = pe.alive;
    // Prismáticos / vehículo: el arma se guarda y no se puede usar
    const locked = !!this.ctx.state.weaponsLocked;
    this.vm.enabled = this.alive && !locked;
    const wheel = input.consumeWheel();

    const cfg = this.defs[this.currentIdx];
    const st = this.st[this.currentIdx];
    const vs = this._vs;

    // En multijugador se actualiza también con el menú de pausa abierto (proyectiles en vuelo),
    // pero entonces no se lee el teclado ni el ratón.
    const canAct = this.ctx.state.mode === 'playing' && !locked;
    if (locked) this._setADS(false);
    if (this.alive) {
      this._phaseUpdate(dt);
      if (canAct) this._handleKeys(wheel, player);
      this._reloadUpdate(dt);
      if (canAct) {
        this._adsUpdate(dt, player);
        this._triggerUpdate(dt, player, pe);
        this._throwUpdate(dt, player, pe);
      }
      if (cfg.kind === 'tool') this._toolUpdate(dt, player, pe, canAct);
      else if (this.toolOn || this.repairTarget) { this.toolOn = false; this.repairTarget = null; }
      if (cfg.kind === 'launcher') this._launcherAutoReload(cfg, st);
      if (this.casingT > 0) {
        this.casingT -= dt;
        if (this.casingT <= 0) this._ejectCasing(pe);
      }
    }

    // Dispersión y calor
    this.heat = Math.max(0, this.heat - dt * (cfg.spread ? cfg.spread.max * 1.6 : 0));
    if (this.time - this.lastShotAt > 0.28) this.runShots = 0;
    if (cfg.kind !== 'tool' || !this.toolOn) this._coolTorch(dt);
    this.crosshairSpread = cfg.spread ? this._spread(player, pe) : 0.02;

    // Viewmodel
    const sprintGoal = this.alive && player.isSprinting ? 1 : 0;
    this.sprintT += clamp(sprintGoal - this.sprintT, -dt * 5, dt * 5);
    vs.ads = this.adsT;
    vs.sprint = this.sprintT * (cfg.kind === 'grenade' ? 0 : 1);
    vs.holster = this.phase === 'lower' ? this.phaseT / LOWER_T : this.phase === 'raise' ? 1 - this.phaseT / RAISE_T : 0;
    vs.reloadT = this.reloading ? this.reloadT : -1;
    vs.throwT = this.phase === 'throw' ? this.throwT : -1;
    vs.speed = Math.hypot(pe.velocity.x, pe.velocity.z);
    vs.grounded = player.grounded !== false;
    vs.yaw = player.yaw || 0; vs.pitch = player.pitch || 0;
    vs.slideOpen = cfg.kind !== 'grenade' && st.mag <= 0 && !(this.reloading && this.reloadApplied);
    vs.hide = !!cfg.scope && this.adsT > 0.82;
    vs.loaded = cfg.kind === 'launcher' && st.mag > 0;
    vs.toolOn = this.toolOn;
    this.vm.update(dt, vs);

    // Proyectiles (también con el jugador muerto)
    this.ballistics.update(dt);
    this.grenadePool.update(dt);
    this.rockets.update(dt);
    this.casings.update(dt);
  }

  // ───────────────────────── Lanzacohetes y soplete (Ingeniero) ─────────────────────────
  /** Tras disparar, recarga sola en cuanto pasa el retroceso (si quedan cohetes). */
  _launcherAutoReload(c, s) {
    if (s.mag > 0 || s.reserve <= 0 || this.reloading || this.phase !== 'ready') return;
    if (this.time - this.lastShotAt < 0.7) return;
    if (this.ctx.state.mode !== 'playing' || this.ctx.state.weaponsLocked) return;
    this._startReload();
  }

  _coolTorch(dt) {
    if (this.torchHeat <= 0) return;
    const R = this.defs[WEAPON_INDEX.torch].repair;
    this.torchHeat = Math.max(0, this.torchHeat - R.coolDown * dt);
    if (this.torchLocked && this.torchHeat < 0.3) this.torchLocked = false;
  }

  /** Soplete: mantener el gatillo repara el vehículo amigo al que se apunta (cerca). */
  _toolUpdate(dt, player, pe, canAct) {
    const c = this.defs[this.currentIdx];
    const R = c.repair;
    const { input, physics, systems } = this.ctx;
    const veh = systems.game?.vehicles;
    const ray = player.getAimRay();
    const hit = canAct ? physics.raycast(ray.origin, ray.direction, R.range, { entities: false }) : null;
    let v = null;
    const vid = hit?.collider?.userData?.vehicle;
    if (vid && veh) {
      const x = veh.byId.get(vid);
      if (x && x.alive && veh.isFriendly(x, pe.team)) v = x;
    }
    this.repairTarget = v;
    const want = canAct && input.mouseDown(0) && this.phase === 'ready' && !player.isSprinting && !this.torchLocked;
    this.toolOn = !!want;
    if (want) {
      this.torchHeat = Math.min(1, this.torchHeat + R.heatUp * dt);
      if (this.torchHeat >= 1) { this.torchLocked = true; this.toolOn = false; this.ctx.bus.emit('weapon:dryfire', { weapon: c.name }); }
      const repairing = v && v.hp < v.T.hp;
      if (repairing) veh.repair(v, R.rate * dt, pe);
      // Chispas y chisporroteo donde toca la llama
      if (hit && this.toolOn) {
        this._sparkT -= dt;
        if (this._sparkT <= 0) {
          this._sparkT = repairing ? 0.08 : 0.16;
          try { systems.effects?.spawnImpact?.(hit.point, hit.normal, 'metal', ray.direction); } catch { /* */ }
        }
        this._toolSndT -= dt;
        if (this._toolSndT <= 0) {
          this._toolSndT = 0.13 + Math.random() * 0.08;
          systems.audio?.play?.('impact', { position: hit.point, surface: 'metal', volume: 0.28, pitch: 1.4 + Math.random() * 0.3 });
        }
      }
    }
    // Indicador de calor en el panel de munición (4 Hz)
    this._toolAmmoT -= dt;
    if (this._toolAmmoT <= 0) { this._toolAmmoT = 0.25; this._emitAmmo(); }
  }

  // ───────────────────────── Fases (cambio de arma / lanzamiento) ─────────────────────────
  _phaseUpdate(dt) {
    if (this.phase === 'ready') return;
    this.phaseT += dt;
    if (this.phase === 'lower' && this.phaseT >= LOWER_T) {
      if (this.pending === -2) {
        this.vm.show(GRENADE_INDEX);
        this.phase = 'throw'; this.phaseT = 0; this.throwT = 0; this.throwReleased = false;
      } else {
        const prev = this.currentIdx;
        if (this.defs[prev].kind !== 'grenade') this.lastFirearm = prev;
        this.currentIdx = this.pending;
        this.lastInSlot[this.defs[this.currentIdx].slot] = this.currentIdx;
        this.pending = -1;
        this.vm.show(this.currentIdx);
        this.phase = 'raise'; this.phaseT = 0;
        this.nextShot = Math.max(this.nextShot, this.time + 0.12);
        this.ctx.bus.emit('weapon:switch', { weapon: this.defs[this.currentIdx].name, slot: this.defs[this.currentIdx].slot });
        this._emitAmmo();
      }
    } else if (this.phase === 'raise' && this.phaseT >= RAISE_T) {
      this.phase = 'ready';
    }
  }

  _switchTo(i) {
    if (i < 0 || i >= this.defs.length || !this.alive || !this.allowed.has(i)) return;
    if (this.phase === 'throw') return;
    if (i === this.currentIdx && this.phase !== 'lower') return;
    if (i === GRENADE_INDEX && this.grenades <= 0) return;
    if (this.phase === 'lower' && this.pending === -2) return;
    this.reloading = false; this.burstLeft = 0; this.trigBuf = 0;
    this._setADS(false);
    this.pending = i;
    if (this.phase === 'raise') { this.phase = 'lower'; this.phaseT = (1 - this.phaseT / RAISE_T) * LOWER_T; }
    else if (this.phase !== 'lower') { this.phase = 'lower'; this.phaseT = 0; }
  }

  _handleKeys(wheel, player) {
    const input = this.ctx.input;
    if (this.phase === 'throw') return;
    if (wheel !== 0) {
      const n = this.defs.length;
      let i = this.pending >= 0 ? this.pending : this.currentIdx;
      for (let k = 0; k < n; k++) {
        i = (i + (wheel > 0 ? 1 : -1) + n) % n;
        if (this.allowed.has(i) && (i !== GRENADE_INDEX || this.grenades > 0)) break;
      }
      this._switchTo(i);
    }
    for (let d = 1; d <= 4; d++) {
      if (!input.pressed('Digit' + d)) continue;
      const list = this.slots[d];
      const cur = this.pending >= 0 ? this.pending : this.currentIdx;
      let target;
      if (list.length > 1 && list.includes(cur)) target = list[(list.indexOf(cur) + 1) % list.length];
      else target = list.includes(this.lastInSlot[d]) ? this.lastInSlot[d] : list[0];
      this._switchTo(target);
    }
    if (this.phase !== 'ready') return;
    if (input.pressed('KeyR')) this._startReload();
    if (input.pressed('KeyB')) this._cycleMode();
    if (input.pressed('KeyG') && this.grenades > 0) this._startThrow(true);
  }

  _cycleMode() {
    const c = this.defs[this.currentIdx], s = this.st[this.currentIdx];
    if (c.modes.length < 2) return;
    s.modeIdx = (s.modeIdx + 1) % c.modes.length;
    this.burstLeft = 0;
    this._emitAmmo();
  }

  // ───────────────────────── ADS ─────────────────────────
  _adsUpdate(dt, player) {
    const c = this.defs[this.currentIdx];
    const want = this.ctx.input.mouseDown(2) && this.phase === 'ready' && c.kind !== 'grenade' && c.kind !== 'tool'
      && !player.isSprinting && !(c.scope && this.reloading);
    this._setADS(!!want);
    const rate = 1 / Math.max(0.05, c.adsTime || 0.15);
    const goal = want ? 1 : 0;
    this.adsT += clamp(goal - this.adsT, -dt * rate * 1.3, dt * rate);
  }

  // ───────────────────────── Disparo ─────────────────────────
  _spread(player, pe) {
    const c = this.defs[this.currentIdx];
    const sp = c.spread;
    const adsS = smooth(this.adsT);
    let a = lerp(sp.hip, sp.ads, adsS);
    const speed = Math.hypot(pe.velocity.x, pe.velocity.z);
    a += speed * sp.move * (1 - 0.7 * adsS);
    if (player.stance === 'crouch') a *= 0.75; else if (player.stance === 'prone') a *= 0.55;
    if (player.grounded === false) a += 0.03;
    return a + this.heat;
  }

  _triggerUpdate(dt, player, pe) {
    const input = this.ctx.input;
    const c = this.defs[this.currentIdx], s = this.st[this.currentIdx];
    const pressed = input.mousePressed(0), down = input.mouseDown(0);
    if (c.kind === 'grenade') {
      if (pressed && this.phase === 'ready' && this.grenades > 0) this._startThrow(false);
      return;
    }
    if (c.kind === 'tool') return;
    if (pressed) this.trigBuf = 0.14;
    else this.trigBuf = Math.max(0, this.trigBuf - dt);
    const mode = c.modes[s.modeIdx];
    let want = false;
    if (this.burstLeft > 0) want = true;
    else if (mode === 'auto') want = down;
    else if (mode === 'burst') { if (this.trigBuf > 0) { this.burstLeft = c.burst; want = true; } }
    else want = this.trigBuf > 0; // semi / bolt
    if (!want) return;
    if (this.phase !== 'ready' || this.reloading) return;
    if (this.time < this.nextShot) return;
    if (c.kind === 'bolt' && this.vm.cycleT >= 0) return;
    if (!player.canShoot()) { this.burstLeft = 0; return; }
    if (s.mag <= 0) {
      this.burstLeft = 0;
      if (pressed || this.trigBuf > 0) {
        this.trigBuf = 0;
        if (s.reserve > 0) this._startReload();
        else this.ctx.bus.emit('weapon:dryfire', { weapon: c.name });
      }
      return;
    }
    this.trigBuf = 0;
    this._shoot(c, s, player, pe);
    const cadence = 60 / c.rpm;
    if (this.burstLeft > 0) {
      this.burstLeft--;
      this.nextShot = this.time + cadence + (this.burstLeft === 0 ? c.burstGap : 0);
    } else this.nextShot = this.time + cadence;
  }

  _shoot(c, s, player, pe) {
    const { bus } = this.ctx;
    const ray = player.getAimRay();
    const spread = this._spread(player, pe);
    this.vm.muzzleWorld(_mz);
    this.shotCount++;
    if (c.kind === 'launcher') { this._shootRocket(c, s, player, pe, ray, spread); return; }
    this.ballistics.fire({
      origin: ray.origin, direction: ray.direction, owner: pe, team: pe.team, damage: c.damage, weapon: c.name,
      speed: c.speed, spread, tracer: this.shotCount % (c.tracerEvery || 3) === 0, muzzlePosition: _mz,
      falloff: c.falloff, headshotMul: c.headshot || 2, maxDistance: c.maxDistance || 800,
    });
    s.mag--;
    this.lastShotAt = this.time;
    this.runShots++;
    this.heat = Math.min(c.spread.max, this.heat + c.spread.shot);

    const adsS = smooth(this.adsT);
    const rk = 1 + (c.recoil.ads - 1) * adsS;
    const climb = 1 + Math.min(this.runShots, 8) * 0.03;
    player.addRecoil(c.recoil.pitch * rk * climb * (0.85 + Math.random() * 0.3), (Math.random() - 0.5) * 2 * c.recoil.yaw * rk);
    if (player.addCameraShake) player.addCameraShake(c.shake * (1 - 0.5 * adsS), 0.12);
    this.vm.kick(c, adsS);
    this.vm.flash(c.flash);
    this.casingT = c.kind === 'bolt' ? c.cycle * 0.5 : 0.0001;

    bus.emit('weapon:fire', {
      weapon: c.name, origin: ray.origin.clone(), direction: ray.direction.clone(), owner: pe, team: pe.team,
      isPlayer: true, suppressed: false, muzzlePosition: _mz.clone(),
    });
    this._emitAmmo();
    if (s.mag <= 0 && s.reserve > 0 && c.kind !== 'bolt') this.trigBuf = 0;
  }

  _shootRocket(c, s, player, pe, ray, spread) {
    // Sale de la boca del tubo hacia el punto de mira (con la dispersión de la postura)
    _dir.copy(ray.direction);
    if (spread > 0) {
      _dir.x += (Math.random() - 0.5) * 2 * spread; _dir.y += (Math.random() - 0.5) * 2 * spread; _dir.z += (Math.random() - 0.5) * 2 * spread;
      _dir.normalize();
    }
    _p.copy(ray.origin).addScaledVector(_dir, 0.9);
    this.fireRocket({ origin: _p.clone(), direction: _dir.clone(), owner: pe, team: pe.team });
    s.mag--;
    this.lastShotAt = this.time;
    const adsS = smooth(this.adsT);
    player.addRecoil(c.recoil.pitch * (1 + (c.recoil.ads - 1) * adsS), (Math.random() - 0.5) * 2 * c.recoil.yaw);
    if (player.addCameraShake) player.addCameraShake(c.shake, 0.3);
    this.vm.kick(c, adsS);
    this.vm.flash(c.flash);
    this.ctx.bus.emit('weapon:fire', {
      weapon: c.name, origin: ray.origin.clone(), direction: _dir.clone(), owner: pe, team: pe.team,
      isPlayer: true, suppressed: false, muzzlePosition: _mz.clone(), rocket: true,
    });
    this._emitAmmo();
  }

  _ejectCasing(pe) {
    const c = this.defs[this.currentIdx];
    if (c.kind === 'grenade' || !this.vm.cur.model.points || !this.vm.cur.model.points.eject) return;
    this.vm.ejectWorld(_p, _vel);
    _vel.x += pe.velocity.x * 0.6; _vel.y += pe.velocity.y * 0.3; _vel.z += pe.velocity.z * 0.6;
    this.casings.spawn(_p, _vel, c.casing || 1);
  }

  // ───────────────────────── Recarga ─────────────────────────
  _startReload() {
    const c = this.defs[this.currentIdx], s = this.st[this.currentIdx];
    if (c.kind === 'grenade' || this.reloading || this.phase !== 'ready') return;
    const cap = c.mag + (c.chamber && s.mag > 0 ? 1 : 0);
    if (s.mag >= cap || s.reserve <= 0) return;
    this.reloading = true; this.reloadT = 0; this.reloadApplied = false; this.burstLeft = 0;
    this.reloadDur = s.mag === 0 ? c.reload.empty : c.reload.tac;
    if (c.scope) this._setADS(false);
    this.ctx.bus.emit('weapon:reload', { weapon: c.name, owner: this.ctx.systems.player.entity, isPlayer: true, duration: this.reloadDur });
  }

  _reloadUpdate(dt) {
    if (!this.reloading) return;
    this.reloadT += dt / this.reloadDur;
    const c = this.defs[this.currentIdx], s = this.st[this.currentIdx];
    if (!this.reloadApplied && this.reloadT >= 0.74) {
      this.reloadApplied = true;
      const cap = c.mag + (c.chamber && s.mag > 0 ? 1 : 0);
      const take = Math.min(cap - s.mag, s.reserve);
      s.mag += take; s.reserve -= take;
      this._emitAmmo();
    }
    if (this.reloadT >= 1) { this.reloading = false; this.reloadT = 0; }
  }

  // ───────────────────────── Granadas ─────────────────────────
  _startThrow(quick) {
    if (this.phase !== 'ready' || this.grenades <= 0) return;
    this.reloading = false; this.burstLeft = 0; this._setADS(false);
    this.quickThrow = quick;
    if (quick && this.currentIdx !== GRENADE_INDEX) {
      this.phase = 'lower'; this.phaseT = 0; this.pending = -2;
    } else {
      this.quickThrow = false;
      this.phase = 'throw'; this.phaseT = 0; this.throwT = 0; this.throwReleased = false;
      this.vm.show(GRENADE_INDEX);
    }
  }

  _throwUpdate(dt, player, pe) {
    if (this.phase !== 'throw') return;
    this.throwT += dt / THROW_T;
    if (!this.throwReleased && this.throwT >= RELEASE_AT) {
      this.throwReleased = true;
      const ray = player.getAimRay();
      _dir.copy(ray.direction);
      _r.set(1, 0, 0).applyQuaternion(this.ctx.camera.quaternion);
      _u.set(0, 1, 0).applyQuaternion(this.ctx.camera.quaternion);
      _p.copy(ray.origin).addScaledVector(_dir, 0.5).addScaledVector(_r, 0.12).addScaledVector(_u, -0.08);
      _v.copy(_dir); _v.y += 0.2; _v.normalize().multiplyScalar(17);
      _v.x += pe.velocity.x * 0.7; _v.y += pe.velocity.y * 0.3; _v.z += pe.velocity.z * 0.7;
      this.grenadePool.throw({ origin: _p, velocity: _v, owner: pe, team: pe.team, fuse: 3.5 });
      this.grenades = Math.max(0, this.grenades - 1);
      this._emitAmmo();
    }
    if (this.throwT >= 1) {
      this.throwT = 0;
      if (this.quickThrow || this.grenades <= 0) {
        const back = this.currentIdx === GRENADE_INDEX ? this.lastFirearm : this.currentIdx;
        this.currentIdx = back;
        this.vm.show(back);
        if (this.quickThrow) this.quickThrow = false;
        else this.ctx.bus.emit('weapon:switch', { weapon: this.defs[back].name, slot: this.defs[back].slot });
      } else {
        this.vm.show(GRENADE_INDEX);
      }
      this.phase = 'raise'; this.phaseT = 0;
      this._emitAmmo();
    }
  }
}
