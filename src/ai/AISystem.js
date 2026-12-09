// Agente 6 · IA de soldados.
//
// API pública (ARCHITECTURE.md §6.6):
//   startMatch()                 crea preset.aiPerTeam soldados por equipo (azul: uno menos, el jugador ocupa plaza)
//   endMatch()                   elimina a todos los soldados
//   spawnSoldier(team, position) crea y registra un soldado en ctx.entities → Soldier
//   getSoldiers()                lista de soldados (vivos y muertos esperando reaparecer)
// Extras: rebuildNavigation(), getNavGrid(), debugInfo().
//
// Eventos emitidos: 'weapon:fire' (si fireBullet no lo emite), 'weapon:reload', 'grenade:throw' (si
// throwGrenade no lo emite), 'ai:spotted', 'ai:callout', 'explosion' (solo granadas de respaldo).
// Eventos escuchados: 'weapon:fire', 'grenade:throw', 'explosion', 'entity:killed', 'flag:captured',
// 'physics:staticRemoved', 'destructible:destroyed', 'game:matchEnd', 'game:matchStart'.
import * as THREE from 'three';
import { AI, NAMES, RANKS, CALLOUTS } from './constants.js';
import { NavGrid } from './NavGrid.js';
import { Soldier } from './Soldier.js';
import { Brain } from './Brain.js';
import { Drivers } from './Drivers.js';
import { SoldierRenderer } from './SoldierRenderer.js';
import { FallbackGrenades } from './Grenades.js';
import { getClass, REVIVE_WINDOW } from '../game/Classes.js';

const _cam = new THREE.Vector3();
const _p = new THREE.Vector3();
const _skin = new THREE.Color();
const SKIN_TONES = ['#f1c9a5', '#e0ac7e', '#c68e5f', '#a8714a', '#8a5a3b', '#5f3d29', '#d9b08c'];

function rand(a, b) { return a + Math.random() * (b - a); }

const _spawnProbe = new THREE.Vector3();

export default class AISystem {
  constructor(ctx) {
    this.ctx = ctx;
    this.soldiers = [];
    this.time = 0;
    this.frame = 0;
    this.active = false;
    this.matchOver = false;
    this.nav = new NavGrid(ctx);
    this.brain = new Brain(this);
    this.drivers = new Drivers(this);
    this.renderer = null;
    this.grenades = null;
    this.teamGrenadeReady = { blue: 0, red: 0 };
    this._pathQueue = [];
    this._visionRR = 0;
    this._flankers = new Map();     // objetivo → { soldier, until }
    this._calloutTeam = { blue: 0, red: 0 };
    this._nameIdx = { blue: 0, red: 0 };
    this._usedNames = new Set();
    this._fallbackFlags = null;
    this._emitProbe = { owner: null, fired: false, grenade: false };
    this.smokes = [];               // cortinas de humo activas {x, y, z, r, until}
  }

  /** ¿Tapa alguna cortina de humo el segmento a→b? */
  smokeBlocks(a, b) {
    const list = this.smokes;
    if (!list.length) return false;
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const L2 = dx * dx + dy * dy + dz * dz || 1;
    for (let i = list.length - 1; i >= 0; i--) {
      const s = list[i];
      if (s.until < this.time) { list.splice(i, 1); continue; }
      let t = ((s.x - a.x) * dx + (s.y - a.y) * dy + (s.z - a.z) * dz) / L2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = a.x + dx * t - s.x, py = a.y + dy * t - s.y, pz = a.z + dz * t - s.z;
      if (px * px + py * py + pz * pz < s.r * s.r) return true;
    }
    return false;
  }

  /** Reanima a un bot caído donde está (médico). */
  revive(s, health = 55) {
    if (!s || s.alive || !this.soldiers.includes(s)) return false;
    _p.copy(s.position);
    this._placeAt(s, _p);
    s.health = health;
    s.stateStart = this.time;
    this.ctx.bus.emit('ai:respawn', { soldier: s, position: s.position, revived: true });
    return true;
  }

  /** Médicos IA: si no combaten, corren a reanimar a un aliado caído cercano. */
  _medicThink(s, dt) {
    if (s.target && s.targetVisible) { s.reviveTarget = null; return false; }
    let v = s.reviveTarget;
    const game = this.ctx.systems.game;
    const now = game?.matchTime ?? 0;
    if (v && (v.alive || now - (v.diedAt ?? -1e9) > REVIVE_WINDOW)) { v = s.reviveTarget = null; }
    if (!v) {
      if ((this.frame + s.index) % 20 !== 0) return false;
      let best = null, bd = 22 * 22;
      for (const o of this.ctx.entities.list) {
        if (o.alive || o === s || o.team !== s.team || !(now - (o.diedAt ?? -1e9) < REVIVE_WINDOW - 2)) continue;
        if (o._reviver && o._reviver !== s && o._reviver.alive) continue;
        const d = o.position.distanceToSquared(s.position);
        if (d < bd) { bd = d; best = o; }
      }
      if (!best) return false;
      v = s.reviveTarget = best; s.reviveT = 0; best._reviver = s;
      s.moveTo(best.position.x, best.position.z, 'run');
    }
    const d = Math.hypot(v.position.x - s.position.x, v.position.z - s.position.z);
    if (d > 1.8) {
      if (!s.hasGoal && !s.pathPending) s.moveTo(v.position.x, v.position.z, 'run');
      return true;
    }
    s.stop(); s.wantCrouch = true;
    s.reviveT += dt;
    if (s.reviveT >= 2.2) {
      s.reviveTarget = null; s.reviveT = 0; s.wantCrouch = false; v._reviver = null;
      this.ctx.systems.game?.revive?.(v, s);
    }
    return true;
  }

  async init() {
    const { bus } = this.ctx;
    this.renderer = new SoldierRenderer(this.ctx);
    // Pre-crea las mallas instanciadas (compila materiales durante la carga, no en la partida)
    const n = Math.max(8, (this.ctx.config.preset.aiPerTeam || 8) + 2);
    this.renderer.ensureCapacity('blue', n);
    this.renderer.ensureCapacity('red', n);

    bus.on('weapon:fire', (e) => {
      if (this._emitProbe.owner && e && e.owner === this._emitProbe.owner) this._emitProbe.fired = true;
      if (this.active) this.brain.onWeaponFire(e, this.time);
    });
    bus.on('grenade:throw', (e) => {
      if (this._emitProbe.owner && e && e.owner === this._emitProbe.owner) this._emitProbe.grenade = true;
    });
    bus.on('explosion', (e) => { if (this.active) this.brain.onExplosion(e, this.time); });
    bus.on('entity:killed', (e) => this._onEntityKilled(e));
    bus.on('flag:captured', (e) => this._onFlagCaptured(e));
    bus.on('physics:staticRemoved', (e) => {
      if (!e) return;
      try { this.nav.onStaticRemoved(e.collider); } catch (err) { console.warn('[ai] nav', err); }
      this.brain.onColliderRemoved(e.id);
    });
    // Derrumbes (puente, aguja, torre): rehace la rejilla de la zona y pide ruta nueva a quien iba hacia allí o por allí
    bus.on('world:navChanged', ({ bounds } = {}) => {
      if (!bounds) return;
      try { this.nav.refreshArea(bounds); } catch (err) { console.warn('[ai] nav', err); return; }
      const m = 12;
      const near = (p) => p.x > bounds.minX - m && p.x < bounds.maxX + m && p.z > bounds.minZ - m && p.z < bounds.maxZ + m;
      for (const s of this.soldiers) {
        if (!s.alive || !s.hasGoal || s.pathPending) continue;
        let hit = near(s.goal) || near(s.position);
        for (let i = s.pathIdx; !hit && i < s.pathCount; i++) hit = near(s.path[i]);
        if (hit) { s.pathPending = true; this.requestPath(s); }
      }
    });
    bus.on('destructible:destroyed', (e) => { if (e && e.id != null) this.brain.onColliderRemoved(e.id); });
    bus.on('game:matchEnd', () => { this.matchOver = true; });
    // Orden de escuadra: los bots de esa escuadra replanifican ya (sin esperar a que caduque su objetivo)
    bus.on('squad:order', ({ squad } = {}) => {
      if (!squad || !this.active) return;
      for (const m of squad.members) if (m.isAI && m.alive && typeof m.objUntil === 'number') { m.objUntil = 0; m.thinkTimer = Math.min(m.thinkTimer, 0.2); }
    });
    bus.on('game:matchStart', () => { this.matchOver = false; this.smokes.length = 0; });
    // Avance: al caer un sector todos replantean su objetivo (y los defensores se repliegan)
    bus.on('advance:sector', () => {
      if (!this.active) return;
      for (const s of this.soldiers) if (s.alive && typeof s.objUntil === 'number') { s.objUntil = 0; s.thinkTimer = Math.min(s.thinkTimer, 0.3 + Math.random()); }
    });
    bus.on('effects:smokeScreen', (e) => {
      if (e?.position) this.smokes.push({ x: e.position.x, y: e.position.y + 1.5, z: e.position.z, r: e.radius || 7, until: this.time + 22 });
    });

    // La rejilla se construye ya (World se inicializa antes); se revalida al empezar cada partida.
    try { this.nav.build(); } catch (err) { console.warn('[ai] no se pudo construir la navegación', err); }
  }

  // ───────────────────────── API pública ─────────────────────────
  /** counts opcional {blue, red}: bots por equipo (multijugador). */
  startMatch(counts = null) {
    this.endMatch();
    if (this.nav.needsRebuild()) {
      try { this.nav.build(); } catch (err) { console.warn('[ai] navegación', err); }
    }
    this.active = true;
    this.matchOver = false;
    this.time = 0;
    this.teamGrenadeReady.blue = 8; this.teamGrenadeReady.red = 8;
    this._nameIdx.blue = 0; this._nameIdx.red = 0;
    this._usedNames.clear();
    const per = Math.max(1, Math.min(AI.maxPerTeam, this.ctx.config.preset.aiPerTeam || 8));
    if (!counts) counts = { blue: Math.max(0, per - 1), red: per };
    for (const team of ['blue', 'red']) {
      this.renderer.ensureCapacity(team, counts[team] + 2);
      const pts = this._basePoints(team);
      for (let i = 0; i < counts[team]; i++) {
        const base = pts[i % pts.length];
        _p.copy(base);
        if (pts.length < counts[team]) { _p.x += rand(-6, 6); _p.z += rand(-6, 6); }
        this.spawnSoldier(team, _p);
      }
    }
  }

  endMatch() {
    const { entities } = this.ctx;
    this.drivers.clear();
    for (const s of this.soldiers) {
      entities.remove(s);
      s.alive = false;
      if (s.ragdollOn) { s.ragdoll.stop(); s.ragdollOn = false; }
    }
    this.soldiers.length = 0;
    this._pathQueue.length = 0;
    this._flankers.clear();
    if (this.renderer) { this.renderer.clear(); this.renderer.update(0); }
    if (this.grenades) this.grenades.clear();
    this.active = false;
  }

  spawnSoldier(team = 'red', position = null) {
    if (team !== 'blue' && team !== 'red') team = 'red';
    const s = new Soldier(this, team, this._makeName(team));
    s.slot = this.renderer.allocSlot(team);
    _skin.set(SKIN_TONES[(Math.random() * SKIN_TONES.length) | 0]);
    _skin.offsetHSL(0, 0, rand(-0.04, 0.04));
    this.renderer.setSkin(team, s.slot, _skin);
    if (!position) position = this._chooseSpawn(s, _p);
    this._placeAt(s, position);
    this.soldiers.push(s);
    this.ctx.entities.add(s);
    this.active = true;
    return s;
  }

  getSoldiers() { return this.soldiers; }

  rebuildNavigation() { this.nav.build(); }
  getNavGrid() { return this.nav; }

  debugInfo() {
    const states = {};
    for (const s of this.soldiers) states[s.alive ? s.state : 'dead'] = (states[s.alive ? s.state : 'dead'] || 0) + 1;
    return { soldiers: this.soldiers.length, states, pathQueue: this._pathQueue.length, navBuilt: this.nav.built };
  }

  // ───────────────────────── Bucle ─────────────────────────
  update(dt) {
    if (!this.active) return;
    this.time += dt;
    this.frame++;
    const now = this.time;
    const cam = this.ctx.camera;
    if (cam) cam.getWorldPosition(_cam); else _cam.set(0, 0, 0);

    this._processPaths();
    this.drivers.update(dt, now);

    const list = this.soldiers;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      const dx = s.position.x - _cam.x, dz = s.position.z - _cam.z;
      s.distToCam = Math.sqrt(dx * dx + dz * dz);
      s.lod = s.distToCam < AI.lodNear ? 0 : s.distToCam < AI.lodFar ? 1 : 2;

      if (!s.alive) { this._updateDead(s, dt, now); continue; }
      if (s.inVehicle) { this.drivers.occupant(s, dt, now); continue; }

      s.thinkTimer -= dt;
      s.visionTimer -= dt;
      const reviving = s.cls === 'medic' && !this.matchOver && this._medicThink(s, dt);
      if (reviving) { /* el médico va a reanimar: no replanifica */ }
      else if (s.thinkTimer <= 0) {
        this.brain.think(s, now);
        s.thinkTimer = AI.thinkInterval[s.lod] * rand(0.8, 1.2);
      }
      this.brain.tick(s, dt, now);
      s.updateMovement(dt, now);
      s.updateAnimParams(dt);
      if ((this.frame + s.index) % AI.animEvery[s.lod] === 0) s.pose();
      else s.moveRigRoot();
      this.renderer.write(s.team, s.slot, s.rig);
    }

    // Visión: presupuesto global de raycasts, repartido en turno rotatorio
    const n = list.length;
    if (n > 0) {
      let budget = AI.visionBudget;
      let k = 0;
      for (; k < n && budget > 0; k++) {
        const s = list[(this._visionRR + k) % n];
        if (!s.alive || s.visionTimer > 0) continue;
        budget -= this.brain.vision(s, now);
        s.visionTimer = AI.visionInterval[s.lod] * rand(0.85, 1.15);
      }
      this._visionRR = (this._visionRR + k) % n;
    }

    if (this.grenades) this.grenades.update(dt);
    this.renderer.update(dt);
  }

  _updateDead(s, dt, now) {
    if (s.anim.deathT >= 0 && (!s.anim.fallRest || s.anim.crumple < 1 || s.velocity.lengthSq() > 1e-4)) {
      s.updateDeath(dt);
      s.pose();
      this.renderer.write(s.team, s.slot, s.rig);
    }
    s.deadTime += dt;
    if (this.matchOver) return;
    s.respawnTimer -= dt;
    if (s.respawnTimer <= 0) this._respawn(s);
  }

  _respawn(s) {
    this.renderer.makeCorpse(s.team, s.slot);
    const pos = this._chooseSpawn(s, _p);
    this._placeAt(s, pos);
    this.ctx.bus.emit('ai:respawn', { soldier: s, position: s.position });
  }

  _placeAt(s, position) {
    _p.copy(position);
    if (this.nav.built) this.nav.nearestWalkable(_p.x, _p.z, _p, 10);
    const { physics } = this.ctx;
    physics.clampToBounds(_p, 3);
    let g = physics.getGroundHeight ? physics.getGroundHeight(_p.x, _p.z, physics.getHeightAt(_p.x, _p.z) + 0.3, 0.35) : physics.getHeightAt(_p.x, _p.z);
    if (!Number.isFinite(g)) g = physics.getHeightAt(_p.x, _p.z) || 0;
    _p.y = g;
    s.resetForSpawn(_p);
    s.yaw = s.team === 'blue' ? 0 : Math.PI;
    s.yaw += rand(-0.4, 0.4);
    s.lookYaw = s.yaw;
    s.stateStart = this.time;
    s.grenadeReady = this.time + rand(4, 18);
    s.pose();
    this.renderer.write(s.team, s.slot, s.rig);
  }

  // ───────────────────────── Navegación ─────────────────────────
  requestPath(s) {
    this._pathQueue.push(s);
  }

  _processPaths() {
    let budget = AI.pathBudget;
    while (budget > 0 && this._pathQueue.length > 0) {
      const s = this._pathQueue.shift();
      if (!s.alive || !s.pathPending) { s.pathPending = false; continue; }
      s.pathPending = false;
      if (!s.hasGoal) continue;
      budget--;
      let count = 0;
      try {
        count = this.nav.findPath(s.position.x, s.position.z, s.goal.x, s.goal.z, s.path, s.lod === 0 ? 8000 : 5000);
      } catch (err) {
        count = 0;
        console.warn('[ai] findPath', err);
      }
      s.pathCount = count;
      s.pathIdx = 0;
      if (count === 0) {
        // sin camino: va en línea recta (el antiatasco y resolveCylinder se ocupan del resto)
        s.pathCount = 0;
      }
    }
  }

  // ───────────────────────── Objetivos ─────────────────────────
  _getFlags() {
    const { systems } = this.ctx;
    let flags = null;
    try { flags = systems.game?.getFlags?.(); } catch { flags = null; }
    if (Array.isArray(flags) && flags.length) return flags;
    if (!this._fallbackFlags) {
      let src = [];
      try { src = systems.world?.getFlagPositions?.() || []; } catch { src = []; }
      this._fallbackFlags = src.map((f) => ({ id: f.id, name: f.name, position: f.position.clone(), owner: null, capturingTeam: null, radius: 12 }));
    }
    return this._fallbackFlags;
  }

  /** Comandante de equipo: elige la bandera más interesante para un soldado. */
  chooseObjective(s, exclude = null) {
    // Avance: solo cuentan las banderas del sector activo
    const cq = this.ctx.systems.game?.conquest;
    const flags = cq?.isAdvance ? cq.activeFlags() : this._getFlags();
    if (!flags || flags.length === 0) {
      // Sin banderas: avanzar hacia la base enemiga
      const pts = this._basePoints(s.team === 'blue' ? 'red' : 'blue');
      const p = pts[(Math.random() * pts.length) | 0];
      return { id: 'enemy-base', name: 'Base enemiga', position: p.clone(), owner: null, capturingTeam: null, radius: 20 };
    }
    const enemy = s.team === 'blue' ? 'red' : 'blue';
    // Escuadra: la orden del líder manda; sin orden, se sigue al líder (su objetivo si es bot, o
    // las banderas cercanas a él si es humano) para que la escuadra se mueva junta.
    const sq = s.squad;
    const leader = sq && sq.leader !== s && sq.leader?.alive ? sq.leader : null;
    if (sq?.order) {
      const of = flags.find((f) => f.id === sq.order && !f.locked);
      if (of) return of;
    }
    if (leader && leader.isAI && leader.objective && flags.includes(leader.objective)) return leader.objective;
    let best = null, bestScore = -Infinity;
    for (let i = 0; i < flags.length; i++) {
      const f = flags[i];
      if (f === exclude && flags.length > 1) continue;
      const ours = f.owner === s.team;
      const threatened = ours && ((f.capturingTeam && f.capturingTeam !== s.team) || (f.counts && f.counts[enemy] > 0));
      let score = f.owner === enemy ? 70 : !f.owner ? 90 : threatened ? 88 : 12;
      if (s.role === 'defend' && ours) score += 25;
      score -= s.distTo(f.position) * 0.22;
      score += s.flagBias[i % s.flagBias.length];
      let assigned = 0;
      for (const o of this.soldiers) if (o !== s && o.alive && o.team === s.team && o.objective === f) assigned++;
      score -= assigned * 11;
      if (leader) score -= leader.position.distanceTo(f.position) * 0.3;
      if (score > bestScore) { bestScore = score; best = f; }
    }
    return best;
  }

  claimFlank(target, s, now) {
    const cur = this._flankers.get(target);
    if (cur && cur.soldier !== s && cur.soldier.alive && cur.until > now) return false;
    this._flankers.set(target, { soldier: s, until: now + 20 });
    return true;
  }

  releaseFlank(target, s) {
    const cur = this._flankers.get(target);
    if (cur && cur.soldier === s) this._flankers.delete(target);
  }

  // ───────────────────────── Armas ─────────────────────────
  weaponName(s) { return getClass(s.cls).ai.weapon || AI.weaponName[s.team] || 'Fusil'; }

  fireWeapon(s, origin, dir) {
    const { systems, bus } = this.ctx;
    const weapon = this.weaponName(s);
    const w = systems.weapons;
    this._emitProbe.owner = s;
    this._emitProbe.fired = false;
    if (w && typeof w.fireBullet === 'function') {
      try {
        w.fireBullet({
          origin, direction: dir, owner: s, team: s.team, damage: AI.damage * getClass(s.cls).ai.dmg, weapon,
          speed: AI.bulletSpeed, gravity: true, spread: 0, tracer: true, maxDistance: 800,
          muzzlePosition: s.muzzle, suppressed: false,
        });
      } catch (err) {
        if (!this._fireErr) { this._fireErr = true; console.warn('[ai] fireBullet', err); }
      }
    } else {
      this._fallbackHitscan(s, origin, dir, weapon);
    }
    const emitted = this._emitProbe.fired;
    this._emitProbe.owner = null;
    if (!emitted) {
      bus.emit('weapon:fire', {
        weapon, origin: origin.clone(), direction: dir.clone(), owner: s, team: s.team,
        isPlayer: false, suppressed: false, muzzlePosition: s.muzzle.clone(),
      });
    }
  }

  _fallbackHitscan(s, origin, dir, weapon) {
    const { physics, combat, bus } = this.ctx;
    const hit = physics.raycast(origin, dir, 800, { ignore: s });
    if (!hit) return;
    if (hit.entity) {
      combat.damage(hit.entity, {
        amount: AI.damage * (hit.headshot ? 2.2 : 1), source: s, team: s.team, weapon, type: 'bullet',
        point: hit.point, direction: dir.clone(), headshot: !!hit.headshot,
      });
    }
    bus.emit('bullet:impact', {
      point: hit.point, normal: hit.normal, surface: hit.surface, type: hit.type, collider: hit.collider || null,
      entity: hit.entity || null, object: hit.object || null, direction: dir.clone(), owner: s, weapon,
    });
  }

  throwGrenade(s, origin, velocity) {
    const { systems, bus } = this.ctx;
    const w = systems.weapons;
    const fuse = rand(3.0, 3.8);
    this._emitProbe.owner = s;
    this._emitProbe.grenade = false;
    let ok = false;
    if (w && typeof w.throwGrenade === 'function') {
      try { w.throwGrenade({ origin: origin.clone(), velocity: velocity.clone(), owner: s, team: s.team, fuse }); ok = true; }
      catch (err) { console.warn('[ai] throwGrenade', err); }
    }
    if (!ok) {
      if (!this.grenades) this.grenades = new FallbackGrenades(this.ctx);
      this.grenades.throw({ origin, velocity, owner: s, team: s.team, fuse });
    }
    const emitted = this._emitProbe.grenade;
    this._emitProbe.owner = null;
    if (!emitted) bus.emit('grenade:throw', { position: origin.clone(), owner: s });
  }

  // ───────────────────────── Callouts ─────────────────────────
  callout(s, kind) {
    const now = this.time;
    if (!s.alive && kind !== 'manDown') return;
    if (s.distToCam > AI.calloutRange) return;
    if ((s.nextCallout || 0) > now || this._calloutTeam[s.team] > now) return;
    const arr = CALLOUTS[kind];
    if (!arr) return;
    s.nextCallout = now + AI.calloutCooldown * rand(0.8, 1.5);
    this._calloutTeam[s.team] = now + 1.2;
    this.ctx.bus.emit('ai:callout', { soldier: s, text: arr[(Math.random() * arr.length) | 0], kind });
  }

  // ───────────────────────── Eventos ─────────────────────────
  _onSoldierKilled(s, info) {
    s.state = 'dead';
    s.targetVisible = false;
    if (s.target) this.releaseFlank(s.target, s);
    s.target = null;
    s.hasCover = false;
    s.stop();
    s.pathPending = false;
    s.beginDeath(info);
    s.respawnTimer = (this.ctx.config.respawnTime || 5) + rand(0, 2);
    // Si hay un médico aliado cerca, espera un poco más a que le reanimen
    for (const o of this.soldiers) {
      if (o.alive && o.cls === 'medic' && o.team === s.team && o.position.distanceToSquared(s.position) < 30 * 30) {
        s.respawnTimer = Math.max(s.respawnTimer, REVIVE_WINDOW - 3); break;
      }
    }
    s.deadTime = 0;
  }

  _onEntityKilled(e) {
    if (!e || !e.victim || !this.active) return;
    const v = e.victim, k = e.killer;
    for (const s of this.soldiers) {
      if (!s.alive) continue;
      if (s.target === v) {
        this.releaseFlank(v, s);
        s.target = null; s.targetVisible = false; s.reactionLeft = 0;
        if (s === k) this.callout(s, 'kill');
      }
      if (s.team === v.team && s !== v && s.position.distanceToSquared(v.position) < 25 * 25) {
        this.callout(s, 'manDown');
        s.alertUntil = Math.max(s.alertUntil, this.time + 10);
        if (k && k.alive && k.team !== s.team) this.brain._suspect(s, k, k.position, this.time, 6);
      }
    }
  }

  _onFlagCaptured(e) {
    if (!e || !this.active) return;
    for (const s of this.soldiers) {
      if (!s.alive || !s.objective || s.objective.id !== e.id) continue;
      if (e.team === s.team) {
        if (s.distTo(s.objective.position) < 15) this.callout(s, 'captured');
        if (s.role === 'attack') s.objUntil = this.time + rand(2, 8);
      } else {
        s.objUntil = this.time + rand(0, 3);
      }
    }
  }

  // ───────────────────────── Reaparición ─────────────────────────
  _basePoints(team) {
    let pts = null;
    try { pts = this.ctx.systems.world?.getSpawnPoints?.(team); } catch { pts = null; }
    if (!Array.isArray(pts) || pts.length === 0) {
      const z = team === 'blue' ? 170 : -170;
      pts = [new THREE.Vector3(-8, 0, z), new THREE.Vector3(0, 0, z), new THREE.Vector3(8, 0, z)];
    }
    return pts;
  }

  /** Base del equipo o una bandera propia sin enemigos (preferida si está cerca del frente). */
  _chooseSpawn(s, out) {
    const team = s.team;
    const enemy = team === 'blue' ? 'red' : 'blue';
    // Junto al líder de escuadra (o a un compañero) si está a salvo: la escuadra se mantiene unida
    const sq = s.squad;
    const squads = this.ctx.systems.game?.squads;
    if (sq && squads && this.time > 3 && Math.random() < 0.55) {
      const mates = sq.leader && sq.leader !== s ? [sq.leader, ...sq.members] : sq.members;
      for (const m of mates) {
        if (m === s || !squads.canSpawnOn(m)) continue;
        const ang = Math.random() * Math.PI * 2, r = rand(1.5, 3.5);
        out.set(m.position.x + Math.cos(ang) * r, m.position.y, m.position.z + Math.sin(ang) * r);
        try { this.ctx.physics.clampToBounds?.(out, 3); out.y = this.ctx.physics.getHeightAt(out.x, out.z); } catch { /* */ }
        if (this.ctx.physics.isInsideStatic?.(_spawnProbe.set(out.x, out.y + 1, out.z))) continue;
        return out;
      }
    }
    const flags = this._getFlags();
    let best = null, bestScore = -Infinity;
    if (flags && this.time > 3) {
      for (const f of flags) {
        if (f.owner !== team) continue;
        if (f.counts && f.counts[enemy] > 0) continue;
        if (f.capturingTeam && f.capturingTeam !== team) continue;
        // enemigos cerca de la bandera
        let danger = false;
        for (const e of this.ctx.entities.list) {
          if (e.alive && e.team === enemy && e.position.distanceToSquared(f.position) < 30 * 30) { danger = true; break; }
        }
        if (danger) continue;
        // preferir las banderas más adelantadas
        const forward = team === 'blue' ? -f.position.z : f.position.z;
        const score = forward + Math.random() * 60;
        if (score > bestScore) { bestScore = score; best = f; }
      }
    }
    if (best && Math.random() < 0.6) {
      const ang = Math.random() * Math.PI * 2, r = rand(5, 11);
      out.set(best.position.x + Math.cos(ang) * r, best.position.y, best.position.z + Math.sin(ang) * r);
      return out;
    }
    const pts = this._basePoints(team);
    const p = pts[(Math.random() * pts.length) | 0];
    out.set(p.x + rand(-3, 3), p.y, p.z + rand(-3, 3));
    return out;
  }

  _makeName(team) {
    const list = NAMES[team] || NAMES.red;
    for (let tries = 0; tries < list.length; tries++) {
      const i = this._nameIdx[team]++ % list.length;
      const nm = list[(i * 7 + (team === 'red' ? 3 : 0)) % list.length];
      const rank = RANKS[(Math.random() * RANKS.length) | 0];
      const full = `${rank} ${nm}`;
      if (!this._usedNames.has(nm)) { this._usedNames.add(nm); return full; }
    }
    return `Sdo. ${list[(Math.random() * list.length) | 0]}-${this._nameIdx[team]}`;
  }
}
