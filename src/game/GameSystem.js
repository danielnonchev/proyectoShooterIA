// GameSystem — modos de juego, Conquista, puntuación, reaparición, pausa y cámara del menú.
// API pública (ARCHITECTURE.md §6.8):
//   setMode(mode), startMatch(), abandonMatch(), resume(), getFlags(), getFlagAt(pos),
//   getSpawnOptions(), getTickets(), getStats(entity?), getScoreboard(), getPlayerStats(),
//   getRespawnState(), getMatchTime()
// Eventos propios (además de los del contrato):
//   game:flagNeutralized {id, name, prevOwner, team}
//   game:respawnReady    {options}   (el jugador ya puede elegir punto de despliegue)
import * as THREE from 'three';
import { Conquest, CAPTURE_RADIUS, loadMode } from './Conquest.js';
import { Artillery } from './Artillery.js';
import { Support } from './Support.js';
import { Streaks } from './Streaks.js';
import { Vehicles } from './Vehicles.js';
import { Squads } from './Squads.js';
import { Spotting } from './Spotting.js';
import { getClass, loadClass, saveClass, REVIVE_WINDOW } from './Classes.js';
import { loadEnv, resolveEnv } from '../render/Environment.js';

const POINTS = { sector: 150, kill: 100, headshot: 50, assist: 50, capture: 250, neutralize: 100, defend: 0, revive: 100, squadOrder: 100, squadSpawn: 10 };

const _v = new THREE.Vector3();
const _look = new THREE.Vector3();

export default class GameSystem {
  constructor(ctx) {
    this.ctx = ctx;
    this.conquest = new Conquest(ctx, this);
    this.artillery = new Artillery(ctx);
    this.support = new Support(ctx, this);
    this.streaks = new Streaks(ctx, this);
    this.vehicles = new Vehicles(ctx, this);
    this.squads = new Squads(ctx, this);
    this.spotting = new Spotting(ctx, this);
    this.playerClass = loadClass();
    this.netBoard = null;            // multijugador (cliente): tabla que manda el anfitrión
    this.flags = this.conquest.flags;
    this.tickets = this.conquest.tickets;
    this.stats = new Map();          // id de entidad -> {id, name, team, isPlayer, kills, deaths, score, captures, headshots}
    this._damageLog = new Map();     // víctima.id -> Set(ids de atacantes) para asistencias
    this.shots = 0;                  // disparos del jugador (precisión)
    this.hits = 0;
    this.matchActive = false;
    this.matchTime = 0;
    this.winner = null;
    this.respawn = { dead: false, timer: 0, ready: false, killer: null, weapon: '', headshot: false };
    this._menuAngle = Math.random() * Math.PI * 2;
    this._lastMenuMode = null;
    // Avance: al caer un sector, puntos a los atacantes vivos
    ctx.bus.on('advance:sector', (e) => {
      if (!e?.fallen || !this.matchActive || this.ctx.net?.isClient) return;
      for (const s of ctx.entities.query({ team: e.attacker, alive: true })) if (s.isPlayer || s.isHuman || s.isAI) this._score(s, POINTS.sector, `+${POINTS.sector} SECTOR TOMADO`);
    });
  }

  /** Modo de la partida: el de la sala en multijugador; el elegido en el menú en individual. */
  get gameMode() {
    const net = this.ctx.net;
    if (net?.inMatch) return net.room?.mode === 'avance' ? 'avance' : 'conquista';
    return loadMode();
  }

  async init() {
    const { bus } = this.ctx;
    this.conquest.build();
    this.flags = this.conquest.flags;

    bus.on('input:pointerlock', ({ locked }) => {
      const mode = this.ctx.state.mode;
      if (locked && mode === 'paused') this.setMode('playing');
      else if (!locked && mode === 'playing' && !this.respawn.dead) this.setMode('paused');
    });
    document.addEventListener('pointerlockerror', () => {
      if (this.ctx.state.mode === 'playing' && !this.respawn.dead) this.setMode('paused');
    });

    bus.on('entity:added', ({ entity }) => this._ensureStats(entity));
    bus.on('entity:damaged', (e) => this._onDamaged(e));
    bus.on('entity:killed', (e) => this._onKilled(e));
    bus.on('player:death', (e) => this._onPlayerDeath(e || {}));
    bus.on('player:respawnRequest', (e) => this._onRespawnRequest(e || {}));
    bus.on('weapon:fire', (e) => { if (e && e.isPlayer && this.matchActive) this.shots++; });
    bus.on('game:ready', () => {
      if (this.ctx.state.mode === 'loading') this.setMode('menu');
    });

    for (const e of this.ctx.entities.all()) this._ensureStats(e);
  }

  // ---------------------------------------------------------------- modos
  setMode(mode) {
    const prev = this.ctx.state.mode;
    if (prev === mode) return;
    this.ctx.state.mode = mode;
    this.ctx.bus.emit('game:mode', { mode, prev });
  }

  /** Reanuda desde la pausa (llámalo desde un clic: necesita gesto del usuario). */
  resume() {
    if (this.ctx.state.mode !== 'paused') return;
    this.ctx.input.requestPointerLock();
  }

  startMatch() {
    const { systems, input, bus, entities } = this.ctx;
    this.conquest.setMode(this.gameMode);
    this.conquest.reset();
    this.stats.clear();
    this.netBoard = null;
    this._damageLog.clear();
    this.shots = 0; this.hits = 0;
    this.matchTime = 0;
    this.winner = null;
    this.respawn.dead = false; this.respawn.ready = false; this.respawn.timer = 0; this.respawn.killer = null;
    this.artillery.reset();

    try { systems.ai?.endMatch?.(); } catch (e) { console.warn('[game] ai.endMatch', e); }
    const net = this.ctx.net;
    try {
      // Multijugador: solo el anfitrión simula bots (si la sala los tiene); los clientes ven marionetas.
      if (!net?.inMatch) systems.ai?.startMatch?.();
      else if (net.isHost && net.bots) systems.ai?.startMatch?.(net.botCounts());
    } catch (e) { console.warn('[game] ai.startMatch', e); }
    for (const e of entities.all()) this._ensureStats(e);

    // Hora y clima: en línea los fija la sala (con la semilla común si alguno es aleatorio).
    const seed = net?.inMatch ? (net.seed || 1) : (Math.random() * 1e9) | 0;
    const sel = net?.inMatch ? { time: net.room?.time || 'day', weather: net.room?.weather || 'clear' } : loadEnv();
    this.env = resolveEnv(sel, seed);
    try { systems.render?.setEnvironment?.(this.env, seed); } catch (e) { console.warn('[game] env', e); }

    this._spawnPlayer(this._baseSpawn(this.myTeam()));
    this.matchActive = true;
    input.requestPointerLock();
    this.setMode('playing');
    bus.emit('game:tickets', { blue: this.tickets.blue, red: this.tickets.red });
    for (const f of this.flags) bus.emit('flag:progress', { id: f.id, owner: f.owner, capturingTeam: null, progress: f.control });
    bus.emit('game:matchStart', {});
  }

  /** Abandona la partida y vuelve al menú principal. */
  abandonMatch() {
    const { systems, input } = this.ctx;
    this.matchActive = false;
    this.respawn.dead = false; this.respawn.ready = false;
    try { systems.ai?.endMatch?.(); } catch (e) { console.warn('[game] ai.endMatch', e); }
    input.exitPointerLock();
    this.conquest.reset();
    this.setMode('menu');
  }

  _endMatch(winner) {
    if (!this.matchActive) return;
    this.matchActive = false;
    this.winner = winner;
    this.respawn.dead = false; this.respawn.ready = false;
    this.ctx.input.exitPointerLock();
    this.setMode('ended');
    this.ctx.bus.emit('game:matchEnd', { winner, tickets: { blue: this.tickets.blue, red: this.tickets.red } });
  }

  // ---------------------------------------------------------------- consultas
  getFlags() { return this.conquest.flags; }
  getFlagAt(pos) { return this.conquest.getFlagAt(pos); }
  getTickets() { return { blue: this.tickets.blue, red: this.tickets.red }; }
  getMatchTime() { return this.matchTime; }
  getRespawnState() {
    const r = this.respawn;
    return { dead: r.dead, timeLeft: Math.max(0, r.timer), ready: r.ready, killer: r.killer, weapon: r.weapon, headshot: r.headshot };
  }

  /** Puntos de despliegue del jugador: base + banderas propias (las disputadas no están disponibles). */
  /** Equipo del jugador local ('blue' en partida individual). */
  myTeam() { return this.ctx.systems.player?.entity?.team || 'blue'; }

  getSpawnOptions(team = this.myTeam()) {
    const opts = [];
    const base = this._baseCenter(team);
    opts.push({ id: 'base', type: 'base', name: 'Base · Cuartel general', position: base, available: true });
    for (const f of this.conquest.flags) {
      if (f.owner !== team) continue;
      const enemies = team === 'blue' ? f.counts.red : f.counts.blue;
      opts.push({
        id: `flag:${f.id}`, type: 'flag', flagId: f.id, name: `${f.id} · ${f.name}`,
        position: f.position.clone(), available: enemies === 0, contested: enemies > 0,
      });
    }
    // Compañeros de escuadra vivos (la posición es la suya, viva: el mapa de despliegue la sigue)
    const pe = this.ctx.systems.player?.entity;
    const sq = pe?.squad;
    if (sq) {
      for (const m of sq.members) {
        if (m === pe || !m.alive) continue;
        const ok = this.squads.canSpawnOn(m);
        opts.push({
          id: `squad:${m.id}`, type: 'squad', entity: m, name: `${sq.name} · ${m.name || 'Compañero'}`,
          position: m.position, available: ok, contested: !ok, leader: sq.leader === m,
        });
      }
    }
    return opts;
  }

  _ensureStats(e) {
    if (!e || e.id == null) return null;
    let s = this.stats.get(e.id);
    if (!s) {
      s = { id: e.id, name: e.name || (e.isPlayer ? 'Tú' : `Soldado ${e.id}`), team: e.team, isPlayer: !!e.isPlayer,
        kills: 0, deaths: 0, score: 0, captures: 0, headshots: 0, revives: 0, best: 0, streak: 0, entity: e };
      this.stats.set(e.id, s);
    } else {
      s.entity = e; s.team = e.team;
      if (e.name) s.name = e.name;
    }
    return s;
  }

  getStats(entity) {
    if (!entity) return [...this.stats.values()];
    return this.stats.get(entity.id) || null;
  }

  getPlayerStats() {
    const p = this.ctx.systems.player?.entity;
    const s = p ? this.stats.get(p.id) : null;
    const base = s || { kills: 0, deaths: 0, score: 0, captures: 0, headshots: 0 };
    return { ...base, shots: this.shots, hits: this.hits,
      accuracy: this.shots > 0 ? Math.min(1, this.hits / this.shots) : 0 };
  }

  /** {blue:[...], red:[...]} ordenados por puntos. En multijugador (cliente) la tabla es la del anfitrión. */
  getScoreboard() {
    const out = { blue: [], red: [] };
    const net = this.ctx.net;
    if (net?.isClient && this.netBoard) {
      for (const r of this.netBoard) {
        const [nid, name, tm, k, d, sc, c, rv, cls, alive, human, best] = r;
        const team = tm ? 'red' : 'blue';
        out[team].push({ id: nid, name, isPlayer: nid === net.you, kills: k, deaths: d, score: sc, captures: c, revives: rv,
          cls, alive: !!alive, human: !!human, best: best || 0, ping: human ? net.pingOf(nid) : null });
      }
    } else {
      for (const s of this.stats.values()) {
        if (!out[s.team]) continue;
        const e = s.entity;
        out[s.team].push({ id: s.id, name: s.name, isPlayer: s.isPlayer, kills: s.kills, deaths: s.deaths,
          score: s.score, captures: s.captures, revives: s.revives, best: s.best,
          cls: e?.isPlayer ? this.playerClass : e?.cls || 'assault', alive: !!e?.alive,
          human: !!(e?.isPlayer || e?.isHuman), ping: net?.inMatch && (e?.isPlayer || e?.isHuman) ? net.pingOf(e.netId || net.you) : null });
      }
    }
    const sort = (a, b) => b.score - a.score || b.kills - a.kills || a.deaths - b.deaths;
    out.blue.sort(sort); out.red.sort(sort);
    return out;
  }

  // ---------------------------------------------------------------- puntuación
  _score(entity, points, text) {
    const s = this._ensureStats(entity);
    if (!s || !points) return;
    s.score += points;
    if (entity.isPlayer && text) this.ctx.bus.emit('score:event', { text, points });
  }

  _onDamaged(e) {
    if (!this.matchActive || !e || !e.target || !e.source) return;
    if (e.source === e.target || e.source.team === e.target.team) return;
    let set = this._damageLog.get(e.target.id);
    if (!set) { set = new Set(); this._damageLog.set(e.target.id, set); }
    set.add(e.source);
    if (e.source.isPlayer && e.type === 'bullet') this.hits++;
  }

  _onKilled(e) {
    if (!e || !e.victim) return;
    const { victim, killer } = e;
    victim.diedAt = this.matchTime;
    if (this.matchActive) {
      const vs = this._ensureStats(victim);
      if (vs) { vs.deaths++; vs.streak = 0; }
      if ((victim.team === 'blue' || victim.team === 'red') && !this.ctx.net?.isClient) this.conquest.removeTickets(victim.team, 1);

      if (killer && killer !== victim && killer.team !== victim.team) {
        const ks = this._ensureStats(killer);
        if (ks) {
          ks.kills++;
          ks.streak++; ks.best = Math.max(ks.best, ks.streak);
          this._score(killer, POINTS.kill, `+${POINTS.kill} ELIMINACIÓN`);
          if (e.headshot) { ks.headshots++; this._score(killer, POINTS.headshot, `+${POINTS.headshot} DISPARO A LA CABEZA`); }
        }
      }
      // Asistencias
      const set = this._damageLog.get(victim.id);
      if (set) {
        for (const att of set) {
          if (att === killer || att.team === victim.team) continue;
          this._score(att, POINTS.assist, `+${POINTS.assist} ASISTENCIA`);
        }
      }
    }
    this._damageLog.delete(victim.id);
    if (victim.isPlayer) this._onPlayerDeath({ killer, weapon: e.weapon, headshot: e.headshot });
    this._checkEnd();
  }

  onFlagCaptured(flag, team) {
    if (!this.matchActive) return;
    for (const e of this.ctx.entities.query({ team, alive: true, center: flag.position, radius: CAPTURE_RADIUS })) {
      const s = this._ensureStats(e);
      if (s) s.captures++;
      this._score(e, POINTS.capture, `+${POINTS.capture} BANDERA CAPTURADA`);
      if (e.squad?.order === flag.id) this._score(e, POINTS.squadOrder, `+${POINTS.squadOrder} ORDEN DE ESCUADRA`);
    }
  }

  onFlagNeutralized(flag, prevOwner, team) {
    if (!this.matchActive || !team) return;
    for (const e of this.ctx.entities.query({ team, alive: true, center: flag.position, radius: CAPTURE_RADIUS })) {
      this._score(e, POINTS.neutralize, `+${POINTS.neutralize} BANDERA NEUTRALIZADA`);
      if (e.squad?.order === flag.id) this._score(e, POINTS.squadOrder / 2, `+${POINTS.squadOrder / 2} ORDEN DE ESCUADRA`);
    }
  }

  // ---------------------------------------------------------------- clases y reanimación
  setPlayerClass(id) {
    this.playerClass = getClass(id).id;
    saveClass(this.playerClass);
    this.ctx.systems.weapons?.setClass?.(this.playerClass);
  }

  /**
   * Un médico (jugador o bot) reanima a un caído. Lo decide el dueño del caído: si es remoto se le pide
   * por red. Devuelve true si se ha aplicado (o enviado).
   */
  revive(victim, medic) {
    if (!this.matchActive || !victim || victim.alive) return false;
    if (this.matchTime - (victim.diedAt ?? -1e9) > REVIVE_WINDOW) return false;
    const net = this.ctx.net;
    if (victim.netRemote) { net?.requestRevive(victim, medic); return true; }
    let ok = false;
    if (victim.isPlayer) ok = this._revivePlayer(medic);
    else if (victim.isAI) ok = !!this.ctx.systems.ai?.revive?.(victim);
    if (ok) this.onRevived(victim, medic, false);
    return ok;
  }

  /** Efectos de una reanimación (también cuando llega por red). */
  onRevived(victim, medic, fromNet) {
    if (medic) {
      const ms = this._ensureStats(medic);
      if (ms) ms.revives++;
      this._score(medic, POINTS.revive, `+${POINTS.revive} REANIMACIÓN`);
    }
    // Reanimar devuelve el ticket perdido (lo cuenta quien lleva los tickets)
    if (!this.ctx.net?.isClient && (victim.team === 'blue' || victim.team === 'red') && victim.team !== this.conquest.defender) {
      this.tickets[victim.team] += 1;
      this.ctx.bus.emit('game:tickets', { blue: this.tickets.blue, red: this.tickets.red });
    }
    this.ctx.bus.emit('entity:revived', { victim, medic, fromNet: !!fromNet });
  }

  _revivePlayer(medic) {
    const r = this.respawn;
    const pe = this.ctx.systems.player?.entity;
    if (!r.dead || !pe) return false;
    const pos = pe.position.clone();
    r.dead = false; r.ready = false; r.killer = null; r.weapon = ''; r.headshot = false;
    this._spawnPlayer(pos);
    pe.health = Math.round(pe.maxHealth * 0.5);
    const pl = this.ctx.systems.player;
    if (pl) pl._lastDamage = pl._time;   // la regeneración espera como tras un impacto
    this.ctx.input.requestPointerLock();
    if (this.ctx.state.mode !== 'playing') this.setMode('playing');
    this.ctx.bus.emit('player:revived', { medic });
    return true;
  }

  /** Multijugador: el anfitrión ha terminado la partida. */
  endMatchFromNet(winner, tickets) {
    if (tickets) { this.tickets.blue = tickets.blue; this.tickets.red = tickets.red; }
    this._endMatch(winner);
  }

  _checkEnd() {
    if (!this.matchActive || this.ctx.net?.isClient) return;
    if (this.conquest.attackerWon) { this._endMatch(this.conquest.attacker); return; }
    if (this.tickets.blue <= 0 || this.tickets.red <= 0) {
      const winner = this.tickets.blue <= 0 && this.tickets.red <= 0 ? null : (this.tickets.blue <= 0 ? 'red' : 'blue');
      this._endMatch(winner);
    }
  }

  // ---------------------------------------------------------------- reaparición
  _onPlayerDeath(info) {
    if (!this.matchActive) return;
    const r = this.respawn;
    if (info.killer !== undefined && info.killer !== null) r.killer = info.killer;
    if (info.weapon) r.weapon = info.weapon;
    if (info.headshot != null) r.headshot = !!info.headshot;
    if (r.dead) return;
    r.dead = true;
    r.ready = false;
    r.timer = this.ctx.config.respawnTime;
  }

  _onRespawnRequest({ spawnId }) {
    const r = this.respawn;
    if (!this.matchActive || !r.dead || !r.ready) return;
    const opts = this.getSpawnOptions(this.myTeam());
    let opt = opts.find((o) => o.id === spawnId && o.available !== false) || opts[0];
    let pos;
    if (opt.type === 'flag') pos = this._spawnNear(opt.position, 4, 9);
    else if (opt.type === 'squad') {
      // detrás del compañero, a 1,5–3 m
      const m = opt.entity;
      const yaw = m.yaw ?? m.rotation?.y ?? 0;
      _v.set(m.position.x + Math.sin(yaw) * 2, m.position.y, m.position.z + Math.cos(yaw) * 2);
      pos = this._spawnNear(_v, 0.5, 2.5);
      this._score(this.ctx.systems.player?.entity, POINTS.squadSpawn, '');
    } else pos = this._baseSpawn(this.myTeam());
    r.dead = false; r.ready = false; r.killer = null; r.weapon = ''; r.headshot = false;
    this._spawnPlayer(pos);
    this.ctx.input.requestPointerLock();
    if (this.ctx.state.mode !== 'playing') this.setMode('playing');
  }

  _spawnPlayer(pos) {
    const { systems } = this.ctx;
    const cls = getClass(this.playerClass);
    const pe0 = systems.player?.entity;
    if (pe0) { pe0.cls = cls.id; pe0.regenMul = cls.regen || 1; }
    try { systems.weapons?.setClass?.(cls.id); } catch { /* */ }
    try { systems.player?.spawn?.(pos); } catch (e) { console.error('[game] player.spawn', e); }
    try { systems.weapons?.resetLoadout?.(); } catch (e) { console.warn('[game] resetLoadout', e); }
    const p = systems.player?.entity;
    if (p) this._ensureStats(p);
  }

  _baseCenter(team) {
    let pts = [];
    try { pts = this.ctx.systems.world?.getSpawnPoints?.(team) || []; } catch { pts = []; }
    if (pts.length) {
      const c = new THREE.Vector3();
      for (const p of pts) c.add(p);
      return c.multiplyScalar(1 / pts.length);
    }
    return new THREE.Vector3(0, 0, team === 'blue' ? 170 : -170);
  }

  _baseSpawn(team) {
    let pts = [];
    try { pts = this.ctx.systems.world?.getSpawnPoints?.(team) || []; } catch { pts = []; }
    const base = pts.length ? pts[Math.floor(Math.random() * pts.length)].clone() : this._baseCenter(team);
    try { base.y = this.ctx.physics.getHeightAt(base.x, base.z); } catch { /* */ }
    return base;
  }

  /** Busca un punto libre alrededor de center (fuera de estáticos y dentro de límites). */
  _spawnNear(center, rMin, rMax) {
    const { physics } = this.ctx;
    const p = new THREE.Vector3();
    for (let i = 0; i < 14; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = rMin + Math.random() * (rMax - rMin);
      p.set(center.x + Math.cos(a) * r, 0, center.z + Math.sin(a) * r);
      try {
        physics.clampToBounds?.(p, 3);
        p.y = physics.getHeightAt(p.x, p.z);
        _v.copy(p); _v.y += 1.0;
        if (!physics.isInsideStatic?.(_v)) { _v.y += 0.6; if (!physics.isInsideStatic?.(_v)) return p; }
      } catch { return p; }
    }
    return p;
  }

  // ---------------------------------------------------------------- bucle
  update(dt, elapsed) {
    const mode = this.ctx.state.mode;
    this.conquest.updateVisuals(dt, elapsed);

    // En multijugador la partida sigue aunque el menú de pausa esté abierto.
    const net = this.ctx.net;
    const live = mode === 'playing' || (mode === 'paused' && net?.inMatch);
    if (live && this.matchActive) {
      this.matchTime += dt;
      if (!net?.isClient) {
        this.conquest.update(dt);
        this._checkEnd();
      }
      this.artillery.update(dt);
      this.support.update(dt, true);
      this.streaks.update(dt, true);
      this.vehicles.update(dt, true);
      this.squads.update(dt);
      this.spotting.update(dt);
      const r = this.respawn;
      if (r.dead && !r.ready) {
        r.timer -= dt;
        if (r.timer <= 0) {
          r.timer = 0;
          r.ready = true;
          this.ctx.bus.emit('game:respawnReady', { options: this.getSpawnOptions(this.myTeam()) });
        }
      }
    }

    if (mode === 'menu' || mode === 'ended' || mode === 'loading') this._updateMenuCamera(dt, mode);
    this._lastMenuMode = mode;
  }

  /** Órbita cinematográfica lenta sobre el campo de batalla. */
  _updateMenuCamera(dt, mode) {
    const { camera, physics } = this.ctx;
    const speed = mode === 'ended' ? 0.03 : 0.022;
    this._menuAngle += dt * speed;
    const a = this._menuAngle;
    const radius = 105 + Math.sin(a * 0.7) * 20;
    const cx = Math.cos(a) * radius;
    const cz = Math.sin(a) * radius;
    let gh = 0, gc = 0;
    try { gh = physics.getHeightAt(cx, cz); gc = physics.getHeightAt(0, 0); } catch { /* */ }
    // Plano más bajo y cercano: con 48 m de altura la niebla lavaba la imagen.
    const height = Math.max(gh, gc) + 26 + Math.sin(a * 1.3) * 6;
    _v.set(cx, height, cz);
    if (this._lastMenuMode !== mode) camera.position.copy(_v);
    else camera.position.lerp(_v, 1 - Math.exp(-dt * 2));
    // Mira algo por delante del centro, para un encuadre en diagonal.
    _look.set(Math.cos(a + 0.9) * 25, gc + 8, Math.sin(a + 0.9) * 25);
    camera.lookAt(_look);
  }
}
