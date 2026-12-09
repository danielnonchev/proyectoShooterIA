// NetSystem — multijugador por salas (lobbies) con un anfitrión autoritativo y enlaces WebRTC.
//
// Reparto de autoridad:
//   · Cada jugador manda sobre su propio soldado (movimiento, muerte, reaparición).
//   · El anfitrión manda sobre los bots, las banderas, los tickets, la artillería y el fin de la partida.
//   · El daño lo calcula quien dispara / lanza (o el anfitrión para la artillería y los bots) y se
//     envía al dueño del objetivo, que lo aplica y anuncia la muerte a todos.
// Topología en estrella: los clientes solo hablan con el anfitrión; el anfitrión reenvía.
//
// API (ctx.net): active, inMatch, isHost, you, room, conn, link
//   createLobby(cfg), joinLobby(id, password), leaveLobby(), startMatch(), backToLobby()
//   setName(name) / name, remoteDamage(target, info)
// Eventos del bus: net:room, net:chat, net:status, net:left {reason}, net:error {message}, net:link
import * as THREE from 'three';
import { LobbyAPI, RoomConnection } from './LobbyClient.js';
import { PeerLink } from './PeerLink.js';
import { Puppet } from './Avatars.js';
import { VoiceChat } from './VoiceChat.js';

const STATE_HZ = 20;
const SNAP_HZ = 15;
const GAME_HZ = 4;
const NAME_KEY = 'fda-net-name';
const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;
const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const A = (v) => [r2(v.x), r2(v.y), r2(v.z)];
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();

export default class NetSystem {
  constructor(ctx) {
    this.ctx = ctx;
    this.conn = null;
    this.link = null;
    this.room = null;
    this.you = null;
    this.hostId = null;
    this.inMatch = false;
    this.puppets = new Map();     // netId → Puppet
    this.time = 0;
    this._stateAcc = 0; this._snapAcc = 0; this._gameAcc = 0; this._rosterAcc = 0;
    this._ice = null;
    this.chatLog = [];
    let n = '';
    try { n = localStorage.getItem(NAME_KEY) || ''; } catch { /* */ }
    this.name = n;
  }

  async init() {
    const { bus } = this.ctx;
    this.ctx.net = this;
    bus.on('weapon:fire', (e) => this._onLocalFire(e));
    bus.on('grenade:throw', (e) => this._onLocalGrenade(e));
    bus.on('entity:killed', (e) => this._onLocalKilled(e));
    bus.on('destructible:destroyed', (e) => this._onLocalDestroyed(e));
    bus.on('entity:revived', (e) => {
      if (!this.inMatch || !e || e.fromNet) return;
      this._broadcast({ t: 'RV', v: this._netIdOf(e.victim), m: this._netIdOf(e.medic) }, true);
    });
    bus.on('support:item', (e) => {
      if (!this.inMatch || !e) return;
      this._broadcast({ t: 'X', k: e.kind, p: A(e.position), tm: e.team === 'red' ? 1 : 0, o: this._netIdOf(e.owner) || undefined }, true);
    });
    bus.on('spot:mark', (e) => {
      if (!this.inMatch || !e || e.fromNet || !e.target) return;
      const n = this._netIdOf(e.target);
      if (n) this._broadcast({ t: 'M', n, tm: e.team === 'red' ? 1 : 0, tt: e.time || 10, b: this._netIdOf(e.by) || undefined }, true);
    });
    // Escuadras: el anfitrión las reenvía al cambiar (con un respiro para agrupar cambios seguidos)
    const squadsDirty = () => { if (this.inMatch && this.isHost) this._squadAcc = Math.min(this._squadAcc ?? 0, 0.15); };
    bus.on('squad:changed', squadsDirty);
    bus.on('squad:order', (e) => { if (!e?.fromNet) squadsDirty(); });
    bus.on('artillery:plan', (e) => { if (this.inMatch && this.isHost) this._broadcast({ t: 'A', plan: e.plan }, true); });
    bus.on('game:matchEnd', (e) => {
      if (!this.inMatch || !this.isHost) return;
      this._broadcast({ t: 'E', w: e.winner, tk: e.tickets }, true);
      this.conn?.end();
    });
    window.addEventListener('beforeunload', () => this.conn?.leave());
  }

  // ───────────────────────────────────────────── estado público
  get active() { return !!this.conn && !this.conn.closed; }
  get isHost() { return !!this.you && this.you === this.hostId; }
  get isClient() { return this.inMatch && !this.isHost; }
  get bots() { return !!this.room?.bots; }
  get me() { return this.room?.members.find((m) => m.id === this.you) || null; }

  setName(name) {
    this.name = String(name || '').trim().slice(0, 16);
    try { localStorage.setItem(NAME_KEY, this.name); } catch { /* */ }
  }

  // ───────────────────────────────────────────── salas
  async createLobby(cfg) {
    const id = await LobbyAPI.create({ ...cfg, hostName: this.name });
    await this.joinLobby(id, cfg.password || '');
    return id;
  }

  async joinLobby(id, password = '') {
    if (this.active) this.leaveLobby('switch');
    if (!this._ice) this._ice = await LobbyAPI.ice();
    const conn = new RoomConnection(String(id).toUpperCase());
    const room = await conn.join(this.name, password);
    this.conn = conn;
    this.you = conn.you;
    this.room = room;
    this.hostId = room.hostId;
    this.chatLog = [];
    this.link = new PeerLink(conn, this._ice);
    this.link.setHost(room.hostId);
    this.link.on('message', ({ from, msg }) => this._onPeer(from, msg));
    this.link.on('peer', (e) => { this._pushLinkLabel(); this.ctx.bus.emit('net:link', e); });
    conn.on('room', (r) => this._onRoom(r));
    conn.on('chat', (m) => { this.chatLog.push(m); if (this.chatLog.length > 80) this.chatLog.shift(); this.ctx.bus.emit('net:chat', m); });
    conn.on('start', (m) => this._onStart(m));
    conn.on('ended', () => { if (this.inMatch && !this.isHost) { /* el fin llega por 'E' */ } });
    conn.on('hostLeft', () => this._abortMatch('El anfitrión ha abandonado la partida.'));
    conn.on('kicked', () => this._left('Has sido expulsado de la sala.'));
    conn.on('error', (e) => this.ctx.bus.emit('net:error', { message: e.message || 'Error' }));
    conn.on('close', () => this._left('Se ha perdido la conexión con la sala.'));
    conn.on('ping', () => this.ctx.bus.emit('net:status', {}));
    this.ctx.bus.emit('net:room', room);
    return room;
  }

  leaveLobby(reason = 'leave') {
    const conn = this.conn;
    if (!conn) return;
    this.conn = null;
    conn.leave();
    this.link?.close(); this.link = null;
    if (this.inMatch) this._endMatchLocal();
    this.room = null; this.you = null; this.hostId = null;
    if (reason !== 'switch') this.ctx.bus.emit('net:left', { reason: '' });
  }

  _left(reason) {
    if (!this.conn) return;
    const wasMatch = this.inMatch;
    this.leaveLobby('switch');
    if (wasMatch) this.ctx.systems.game.abandonMatch();
    this.ctx.bus.emit('net:left', { reason });
  }

  _pushLinkLabel() {
    if (this.conn) this.conn.linkLabel = this.isHost ? 'host' : this.link?.summary() || '';
  }

  _onRoom(r) {
    const prevHost = this.hostId;
    this.room = r;
    this.hostId = r.hostId;
    if (prevHost !== r.hostId) this._pushLinkLabel();
    // Jugadores que se van a mitad de partida
    if (this.inMatch) {
      const ids = new Set(r.members.map((m) => m.id));
      for (const [id, p] of this.puppets) if (p.human && !ids.has(id)) { p.dispose(); this.puppets.delete(id); }
      for (const m of r.members) {
        const p = this.puppets.get(m.id);
        if (p && p.team !== m.team) { p.dispose(); this.puppets.delete(m.id); }
      }
    }
    if (this.inMatch) this.voice?.sync();
    this.ctx.bus.emit('net:room', r);
  }

  startMatch() { if (this.isHost) this.conn?.start(); }

  /** Tras el fin de partida: vuelve a la pantalla de la sala. */
  backToLobby() {
    if (this.inMatch) this._endMatchLocal();
    this.ctx.systems.game.abandonMatch();
    this.ctx.bus.emit('net:room', this.room);
  }

  // ───────────────────────────────────────────── partida
  _onStart(m) {
    const { systems, bus } = this.ctx;
    this.room = m.room || this.room;
    this.hostId = m.hostId;
    this.seed = m.seed | 0;
    this.inMatch = true;
    this.time = 0;
    this._clearPuppets();
    const me = this.me;
    const pe = systems.player.entity;
    pe.team = me?.team || 'blue';
    pe.name = this.name;
    pe.netId = this.you;
    const game = systems.game;
    game.artillery.enabled = this.isHost;
    const ai = systems.ai;
    ai.renderer.ensureCapacity('blue', 20);
    ai.renderer.ensureCapacity('red', 20);
    bus.emit('net:matchStart', { late: !!m.late });
    game.startMatch();
    if (!this.voice) this.voice = new VoiceChat(this);
    this.voice.start();
    // Unión de historiales de destrucción: el cliente manda el suyo; el anfitrión contesta con todos.
    if (!this.isHost) setTimeout(() => { if (this.inMatch) this._sendHistory(); }, 600);
  }

  /** Bots por equipo en el anfitrión: completan hasta el tamaño de bando del modo individual. */
  botCounts() {
    const per = Math.max(1, Math.min(16, this.ctx.config.preset.aiPerTeam || 8));
    const n = { blue: 0, red: 0 };
    for (const m of this.room?.members || []) n[m.team]++;
    return { blue: Math.max(0, per - n.blue), red: Math.max(0, per - n.red) };
  }

  _abortMatch(reason) {
    if (!this.inMatch) return;
    this._endMatchLocal();
    this.ctx.systems.game.abandonMatch();
    this.ctx.bus.emit('net:error', { message: reason });
    this.ctx.bus.emit('net:room', this.room);
  }

  _endMatchLocal() {
    this.inMatch = false;
    this.voice?.stop();
    this._clearPuppets();
    const g = this.ctx.systems.game;
    if (g?.artillery) g.artillery.enabled = true;
    const pe = this.ctx.systems.player?.entity;
    if (pe) { pe.team = 'blue'; pe.name = 'Tú'; }
  }

  _clearPuppets() {
    for (const p of this.puppets.values()) p.dispose();
    this.puppets.clear();
  }

  // ───────────────────────────────────────────── identidades de red
  _netIdOf(e) {
    if (!e) return null;
    if (e.netId) return e.netId;
    if (e.isPlayer) return this.you;
    if (e.isAI && this.isHost && typeof e.index === 'number') { e.netId = `b${e.index}`; return e.netId; }
    return null;
  }

  _entity(netId) {
    if (!netId) return null;
    if (netId === this.you) return this.ctx.systems.player.entity;
    const p = this.puppets.get(netId);
    if (p) return p.entity;
    if (this.isHost && netId[0] === 'b') {
      const idx = Number(netId.slice(1));
      return this.ctx.systems.ai.getSoldiers().find((s) => s.index === idx) || null;
    }
    return null;
  }

  /** Cliente líder de escuadra: pide al anfitrión fijar (o quitar) la bandera objetivo. */
  requestSquadOrder(squadId, flagId) { if (this.inMatch && !this.isHost) this._send(this.hostId, { t: 'QO', s: squadId, f: flagId || '' }, true); }

  /** Cliente: pide al anfitrión un bombardeo de racha en el punto p. */
  requestStrike(p) { if (this.inMatch) this._send(this.hostId, { t: 'R', p: A(p) }, true); }

  pingOf(id) { const m = this.room?.members.find((x) => x.id === id); return m ? m.ping || 0 : null; }

  /** Un médico local quiere reanimar a una entidad remota: se lo pedimos a su dueño. */
  requestRevive(victim, medic) {
    if (!this.inMatch) return;
    this._routeRevive({ t: 'rq', v: this._netIdOf(victim), m: this._netIdOf(medic) });
  }

  _routeRevive(msg) {
    if (!this.isHost) { this._send(this.hostId, msg, true); return; }
    const v = msg.v;
    if (v === this.you || (v && v[0] === 'b')) {
      const ent = this._entity(v);
      if (ent) this.ctx.systems.game.revive(ent, this._entity(msg.m));
      return;
    }
    if (v) this._send(v, msg, true);
  }

  _memberName(id) { return this.room?.members.find((m) => m.id === id)?.name || 'Jugador'; }
  _memberTeam(id) { return this.room?.members.find((m) => m.id === id)?.team || 'blue'; }

  _puppet(netId, team, name, human) {
    let p = this.puppets.get(netId);
    if (!p) { p = new Puppet(this, netId, team, name, human); this.puppets.set(netId, p); }
    return p;
  }

  // ───────────────────────────────────────────── envío
  _send(to, msg, reliable = true) { this.link?.send(to, msg, reliable); }
  /** Anfitrión: a todos los clientes (menos `except`). Cliente: al anfitrión. */
  _broadcast(msg, reliable = true, except = null) {
    if (!this.link) return;
    if (this.isHost) {
      const s = msg;
      for (const id of this.link.peers.keys()) if (id !== except) this.link.send(id, s, reliable);
    } else if (this.hostId) this.link.send(this.hostId, msg, reliable);
  }

  // ───────────────────────────────────────────── eventos locales → red
  _isLocalAuthority(owner) {
    if (!owner) return false;
    if (owner.isPlayer) return true;
    return this.isHost && owner.isAI && !owner.netRemote;
  }

  _onLocalFire(e) {
    if (!this.inMatch || !e || !this._isLocalAuthority(e.owner)) return;
    const id = this._netIdOf(e.owner);
    const m = e.muzzlePosition || e.origin;
    this._broadcast({ t: 'f', id, o: A(e.origin), d: [r3(e.direction.x), r3(e.direction.y), r3(e.direction.z)], m: A(m), w: e.weapon, s: e.suppressed ? 1 : 0, r: e.rocket ? 1 : undefined }, false);
  }

  // ── Destrucción: cada pieza destruida viaja por su clave; al empezar se unen los historiales ──
  get _destruction() { return this.ctx.systems.effects?.destruction; }

  _onLocalDestroyed(e) {
    if (!this.inMatch || !e || e.net || !e.key) return;
    this._broadcast({ t: 'D', k: e.key, o: A(e.origin || e.position), f: r2(e.strength ?? 0.5), c: e.cause === 'bullet' ? 'b' : e.cause === 'collapse' ? 'c' : 'e' }, true);
  }

  _applyDestroy(m) {
    const d = this._destruction;
    if (!d || d.history.has(m.k) && !d.findByKey(m.k)) return;
    d.applyNet(m.k, m.o ? V(m.o) : null, m.f ?? 0.5, m.c === 'b' ? 'bullet' : m.c === 'c' ? 'collapse' : 'explosion');
  }

  /** Aplica una lista de claves (historial de otro equipo) con poco polvo: es estado, no un evento. */
  _applyDestroyList(keys) {
    const d = this._destruction;
    if (!d || !Array.isArray(keys)) return;
    for (const k of keys) if (typeof k === 'string' && d.findByKey(k)) d.applyNet(k, null, 0.2, 'collapse');
  }

  _sendHistory() {
    const d = this._destruction;
    this._broadcast({ t: 'DL', ks: d ? [...d.history] : [] }, true);
  }

  _onLocalGrenade(e) {
    if (!this.inMatch || !e || e.remote || !this._isLocalAuthority(e.owner) || !e.velocity) return;
    this._broadcast({ t: 'g', id: this._netIdOf(e.owner), o: A(e.position), v: A(e.velocity), fu: r2(e.fuse ?? 3.5), sm: e.smoke ? 1 : 0 }, true);
  }

  _onLocalKilled(e) {
    if (!this.inMatch || !e || !e.victim || e.fromNet) return;
    const v = e.victim;
    if (v.netRemote) return;                 // las muertes de marionetas las anuncia su dueño
    if (!v.isPlayer && !(this.isHost && v.isAI)) return;
    const msg = { t: 'k', v: this._netIdOf(v), k: this._netIdOf(e.killer), w: e.weapon || '', hs: e.headshot ? 1 : 0, ty: e.type || 'bullet' };
    if (e.direction) msg.dir = [r3(e.direction.x), r3(e.direction.y), r3(e.direction.z)];
    this._broadcast(msg, true);
  }

  /** Combat → daño a una entidad que pertenece a otro equipo de red. */
  remoteDamage(target, info) {
    if (!this.inMatch) return 0;
    const amount = Math.max(0, info.amount || 0);
    if (amount <= 0 || !target.alive) return 0;
    const msg = {
      t: 'h', tg: target.netId, src: this._netIdOf(info.source), am: Math.round(amount * 10) / 10, ty: info.type || 'bullet',
      w: info.weapon || '', hs: info.headshot ? 1 : 0,
    };
    if (info.direction) msg.dir = [r3(info.direction.x), r3(info.direction.y), r3(info.direction.z)];
    if (info.point) msg.pt = A(info.point);
    this._routeHit(msg, this.you);
    // Aviso local (hitmarker, sonido, asistencias); la vida real la lleva el dueño
    this.ctx.bus.emit('entity:damaged', { ...info, amount, target, predicted: true });
    return amount;
  }

  _routeHit(msg, from) {
    if (!this.isHost) { this._send(this.hostId, msg, true); return; }
    const tg = msg.tg;
    if (tg === this.you || (tg && tg[0] === 'b')) { this._applyHit(msg); return; }
    if (tg !== from) this._send(tg, msg, true);
  }

  _applyHit(msg) {
    const target = this._entity(msg.tg);
    if (!target || target.netRemote || !target.alive) return;
    this.ctx.combat.damage(target, {
      amount: msg.am, source: this._entity(msg.src), team: null, weapon: msg.w, type: msg.ty, headshot: !!msg.hs,
      direction: msg.dir ? V(msg.dir) : undefined, point: msg.pt ? V(msg.pt) : undefined,
    });
  }

  // ───────────────────────────────────────────── red → juego
  _onPeer(from, msg) {
    if (!msg || typeof msg.t !== 'string') return;
    // Los clientes solo aceptan mensajes del anfitrión
    if (!this.isHost && from !== this.hostId) return;
    if (!this.inMatch) return;
    switch (msg.t) {
      case 's': if (this.isHost) this._onClientState(from, msg); break;
      case 'S': if (!this.isHost) this._onSnapshot(msg); break;
      case 'B': if (!this.isHost) this._onRoster(msg); break;
      case 'G': if (!this.isHost) this._onGameState(msg); break;
      case 'f':
        if (this.isHost) { if (msg.id !== from) return; this._broadcast(msg, false, from); }
        this._renderRemoteFire(msg);
        break;
      case 'g':
        if (this.isHost) { if (msg.id !== from) return; this._broadcast(msg, true, from); }
        this._remoteGrenade(msg);
        break;
      case 'h': if (this.isHost) this._routeHit(msg, from); else this._applyHit(msg); break;
      case 'k':
        if (this.isHost) { if (msg.v !== from) return; this._broadcast(msg, true, from); }
        this._remoteKill(msg);
        break;
      case 'rq':
        if (this.isHost) this._routeRevive(msg);
        else if (msg.v === this.you) this.ctx.systems.game.revive(this.ctx.systems.player.entity, this._entity(msg.m));
        break;
      case 'RV': {
        if (this.isHost) this._broadcast(msg, true, from);
        const v = this._entity(msg.v);
        if (v) this.ctx.systems.game.onRevived(v, this._entity(msg.m), true);
        break;
      }
      case 'X':
        if (this.isHost) this._broadcast(msg, true, from);
        this.ctx.systems.game.support.placeItem(['ammo', 'med', 'atmine'].includes(msg.k) ? msg.k : 'med', V(msg.p), msg.tm ? 'red' : 'blue', msg.o ? this._entity(msg.o) : null, true);
        break;
      case 'M': {
        if (this.isHost) this._broadcast(msg, true, from);
        const tg = this._entity(msg.n);
        if (tg) this.ctx.bus.emit('spot:mark', { target: tg, team: msg.tm ? 'red' : 'blue', time: msg.tt || 10, by: msg.b ? this._entity(msg.b) : null, fromNet: true });
        break;
      }
      case 'Q': if (!this.isHost) this.ctx.systems.game.squads.applyNet(msg.q, (nid) => this._entity(nid)); break;
      case 'QO': {
        // Un cliente líder ordena una bandera a su escuadra: solo vale si de verdad es el líder
        if (!this.isHost) break;
        const squads = this.ctx.systems.game.squads;
        const sq = squads.list.find((q) => q.id === msg.s);
        const who = this._entity(from);
        if (sq && who && sq.leader === who) squads.setOrder(sq, msg.f || null, who);
        break;
      }
      case 'R':
        if (this.isHost && Array.isArray(msg.p)) this.ctx.systems.game.artillery.callStrike(V(msg.p), this._entity(from));
        break;
      case 'T': if (!this.isHost) this.ctx.systems.game.netBoard = msg.r; break;
      case 'D':
        if (this.isHost) this._broadcast(msg, true, from);
        this._applyDestroy(msg);
        break;
      case 'DL':
        this._applyDestroyList(msg.ks);
        if (this.isHost) this._sendHistory();     // el anfitrión responde a todos con la unión
        break;
      case 'A': if (!this.isHost) this.ctx.systems.game.artillery.execute(msg.plan, false); break;
      case 'E': if (!this.isHost) this.ctx.systems.game.endMatchFromNet(msg.w ?? null, msg.tk); break;
      default:
        if (msg.t[0] === 'V') this.ctx.systems.game.vehicles?.onNet(from, msg);
        break;
    }
  }

  _onClientState(from, m) {
    const team = this._memberTeam(from);
    const p = this._puppet(from, team, this._memberName(from), true);
    if (typeof m.c === 'string') p.s.cls = m.c;
    p.push(this.time, m.p[0], m.p[1], m.p[2], m.y, m.pi, m.st, m.a);
  }

  _onSnapshot(m) {
    const t = this.time;
    for (const r of m.pl || []) {
      const [id, x, y, z, yaw, pitch, st, a] = r;
      if (id === this.you) continue;
      const p = this._puppet(id, this._memberTeam(id), this._memberName(id), true);
      p.push(t, x, y, z, yaw, pitch, st, a);
    }
    for (const r of m.b || []) {
      const [id, tm, x, y, z, yaw, pitch, cr, a] = r;
      const team = tm ? 'red' : 'blue';
      let p = this.puppets.get(id);
      if (p && p.team !== team) { p.dispose(); this.puppets.delete(id); p = null; }
      if (!p) p = this._puppet(id, team, this._botNames?.get(id) || 'Soldado', false);
      p.push(t, x, y, z, yaw, pitch, cr, a);
    }
  }

  _onRoster(m) {
    this._botNames = this._botNames || new Map();
    for (const [id, name, cls] of m.list || []) {
      this._botNames.set(id, name);
      const p = this.puppets.get(id);
      if (p && cls) p.s.cls = cls;
      if (p && p.s.name !== name) { p.s.name = name; this.ctx.systems.game?._ensureStats?.(p.s); }
    }
  }

  _onGameState(m) {
    const game = this.ctx.systems.game;
    const { bus, config } = this.ctx;
    const flags = game.getFlags();
    if (typeof m.sc === 'number') game.conquest.applySector(m.sc);
    for (const [id, owner, control, cap, cb, cr] of m.fl || []) {
      const f = flags.find((x) => x.id === id);
      if (!f) continue;
      if (f.counts) { f.counts.blue = cb || 0; f.counts.red = cr || 0; }
      const prevOwner = f.owner;
      f.control = control; f.progress = control; f.capturingTeam = cap || null;
      if (owner !== prevOwner) {
        f.owner = owner;
        if (owner) bus.emit('flag:captured', { id: f.id, name: f.name, team: owner, prevOwner: prevOwner || f._netPrev || null });
        else { f._netPrev = prevOwner; bus.emit('game:flagNeutralized', { id: f.id, name: f.name, prevOwner, team: cap || null }); }
      }
      bus.emit('flag:progress', { id: f.id, owner: f.owner, capturingTeam: f.capturingTeam, progress: f.control });
      f.visual?.setState(f.control, config.teams);
    }
    if (m.tk) {
      const tk = game.tickets;
      if (tk.blue !== m.tk[0] || tk.red !== m.tk[1]) {
        tk.blue = m.tk[0]; tk.red = m.tk[1];
        bus.emit('game:tickets', { blue: tk.blue, red: tk.red });
      }
    }
    if (typeof m.tm === 'number') game.matchTime = m.tm;
  }

  _renderRemoteFire(m) {
    const ent = this._entity(m.id);
    const p = this.puppets.get(m.id);
    if (p) p.kick();
    const o = V(m.o), d = V(m.d).normalize();
    // En vehículo (ametralladora montada) o sin muñeco, la boca es la que manda el tirador
    const muzzle = p && p.s.alive && !ent?.inVehicle ? p.s.muzzle.clone() : V(m.m || m.o);
    this.ctx.bus.emit('weapon:fire', {
      weapon: m.w, origin: o, direction: d, owner: ent, team: ent?.team, isPlayer: false, suppressed: !!m.s,
      muzzlePosition: muzzle, remote: true, rocket: !!m.r,
    });
    // El cohete ya se replica aparte (mensaje 'Vl'): ni trazadora ni impacto
    if (m.r) return;
    // Trazadora e impacto visual (sin daño: el daño lo calcula el tirador)
    const { physics } = this.ctx;
    const fx = this.ctx.systems.effects;
    let hit = null;
    try { hit = physics.raycast(o, d, 500, { entities: false }); } catch { hit = null; }
    const end = hit ? hit.point : _v.copy(o).addScaledVector(d, 500);
    if (fx && Math.random() < 0.55) fx.spawnTracer(muzzle, end);
    if (hit) this.ctx.bus.emit('bullet:impact', { point: hit.point, normal: hit.normal, surface: hit.surface || 'dirt', type: hit.type, collider: null, entity: null, direction: d, owner: ent, weapon: m.w, remote: true, visualOnly: true });
    // Silbido de bala si pasa cerca del jugador local
    const pl = this.ctx.systems.player?.entity;
    if (pl && pl.alive && ent?.team !== pl.team) {
      const cam = this.ctx.camera.position;
      _w.subVectors(cam, o);
      const tAlong = _w.dot(d);
      const maxT = hit ? hit.distance : 500;
      if (tAlong > 2 && tAlong < maxT) {
        _v.copy(o).addScaledVector(d, tAlong);
        if (_v.distanceTo(cam) < 4) this.ctx.bus.emit('bullet:flyby', { position: _v.clone(), owner: ent });
      }
    }
  }

  _remoteGrenade(m) {
    const ent = this._entity(m.id);
    if (ent && ent.netRemote && ent.anim) ent.anim.throwT = 0.3;   // el muñeco remoto hace el gesto de lanzar
    this.ctx.systems.weapons?.throwGrenade?.({ origin: V(m.o), velocity: V(m.v), owner: ent, team: ent?.team, fuse: m.fu, damage: 0, remote: true, smoke: !!m.sm });
  }

  _remoteKill(m) {
    const victim = this._entity(m.v);
    if (!victim) return;
    const p = this.puppets.get(m.v);
    const info = { type: m.ty, headshot: !!m.hs, direction: m.dir ? V(m.dir) : null, amount: 100 };
    if (p) p.die(info);
    else { victim.alive = false; victim.health = 0; }
    const killer = this._entity(m.k);
    this.ctx.bus.emit('entity:killed', {
      victim, killer, weapon: m.w, headshot: !!m.hs, type: m.ty, point: victim.position.clone(), direction: info.direction, fromNet: true,
    });
  }

  // ───────────────────────────────────────────── bucle
  update(dt) {
    if (!this.inMatch) return;
    this.time += dt;
    const { systems } = this.ctx;
    const mode = this.ctx.state.mode;
    const live = mode === 'playing' || mode === 'paused';
    if (!live) return;

    const pe = systems.player.entity;
    // Estado propio
    this._stateAcc += dt;
    if (this._stateAcc >= 1 / STATE_HZ) {
      this._stateAcc = 0;
      if (!this.isHost) {
        const pl = systems.player;
        this._send(this.hostId, { t: 's', p: A(pe.position), y: r3(pl.yaw), pi: r3(pl.pitch), st: pl.stance === 'prone' ? 2 : pl.stance === 'crouch' ? 1 : 0, a: pe.alive ? 1 : 0, c: pe.cls || 'assault' }, false);
      }
    }

    if (this.isHost) {
      this._snapAcc += dt;
      if (this._snapAcc >= 1 / SNAP_HZ) { this._snapAcc = 0; this._sendSnapshot(); }
      this._gameAcc += dt;
      if (this._gameAcc >= 1 / GAME_HZ) { this._gameAcc = 0; this._sendGameState(); }
      this._rosterAcc -= dt;
      if (this._rosterAcc <= 0 && this.bots) { this._rosterAcc = 2; this._sendRoster(); }
      this._boardAcc = (this._boardAcc || 0) - dt;
      if (this._boardAcc <= 0) { this._boardAcc = 1; this._sendBoard(); }
      this._squadAcc = (this._squadAcc ?? 0) - dt;
      if (this._squadAcc <= 0) { this._squadAcc = 2; this._sendSquads(); }
    }

    // Marionetas
    for (const p of this.puppets.values()) p.update(dt, this.time);
    this.voice?.update(dt);
    // Sin IA local (clientes o partida sin bots), el renderizador de soldados no lo actualiza nadie
    if (!systems.ai.active) systems.ai.renderer.update(dt);
  }

  _sendSnapshot() {
    const { systems } = this.ctx;
    const pl = systems.player;
    const pe = pl.entity;
    const players = [[this.you, ...A(pe.position), r3(pl.yaw), r3(pl.pitch), pl.stance === 'prone' ? 2 : pl.stance === 'crouch' ? 1 : 0, pe.alive ? 1 : 0]];
    for (const p of this.puppets.values()) {
      if (!p.human) continue;
      const s = p.s;
      const last = p.snaps[p.snaps.length - 1];
      players.push([p.netId, ...A(s.position), r3(s.yaw), r3(last ? last.pitch : 0), last ? last.crouch : 0, last ? last.alive : 0]);
    }
    const bots = [];
    if (systems.ai.active) {
      for (const s of systems.ai.getSoldiers()) {
        if (!s.alive && s.anim.deathT < 0) continue;
        bots.push([this._netIdOf(s), s.team === 'red' ? 1 : 0, ...A(s.position), r3(s.yaw), r3(s.anim.pitch || 0), s.wantCrouch ? 1 : 0, s.alive ? 1 : 0]);
      }
    }
    this._broadcast({ t: 'S', pl: players, b: bots }, false);
  }

  _sendRoster() {
    const list = this.ctx.systems.ai.getSoldiers().map((s) => [this._netIdOf(s), s.name, s.cls]);
    this._broadcast({ t: 'B', list }, true);
  }

  /** Tabla de puntuación del anfitrión (1 Hz): [netId, nombre, equipo, B, M, P, capturas, reanimaciones, clase, vivo, humano, racha]. */
  _sendBoard() {
    const game = this.ctx.systems.game;
    const rows = [];
    for (const s of game.stats.values()) {
      const e = s.entity;
      if (!e || (s.team !== 'blue' && s.team !== 'red')) continue;
      const nid = this._netIdOf(e);
      if (!nid) continue;
      const cls = e.isPlayer ? game.playerClass : e.cls || 'assault';
      rows.push([nid, s.name, s.team === 'red' ? 1 : 0, s.kills, s.deaths, s.score, s.captures, s.revives || 0, cls, e.alive ? 1 : 0,
        e.isPlayer || e.isHuman ? 1 : 0, s.best || 0]);
    }
    this._broadcast({ t: 'T', r: rows }, true);
  }

  _sendSquads() {
    const q = this.ctx.systems.game.squads.serialize((e) => this._netIdOf(e));
    this._broadcast({ t: 'Q', q }, true);
  }

  _sendGameState() {
    const game = this.ctx.systems.game;
    const fl = game.getFlags().map((f) => [f.id, f.owner, r3(f.control), f.capturingTeam || null, f.counts?.blue || 0, f.counts?.red || 0]);
    this._broadcast({ t: 'G', fl, tk: [Math.round(game.tickets.blue), Math.round(game.tickets.red)], tm: Math.round(game.matchTime), sc: game.conquest.isAdvance ? game.conquest.sector : undefined }, false);
  }
}
