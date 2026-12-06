// Núcleo del sistema de salas (lobbies) — sin dependencias.
// Lo usan tanto el Worker de Cloudflare (server/worker.js, Durable Objects) como el servidor de
// desarrollo local (server/dev-server.js, plugin de Vite). Un "socket" es cualquier objeto con
// send(string) y close(code, reason).
//
// Protocolo (JSON por WebSocket):
//   Directorio  (/api/lobbies/ws)  servidor → {t:'list', lobbies} | {t:'upsert', lobby} | {t:'remove', id}
//   Sala        (/api/lobbies/:id/ws)
//     cliente → {t:'join', name, password, version}
//               {t:'chat', text} {t:'team', team} {t:'ready', ready} {t:'settings', ...}
//               {t:'kick', id} {t:'start'} {t:'end'} {t:'signal', to, data} {t:'relay', to?, d} {t:'ping', ts}
//     servidor → {t:'welcome', you, room} {t:'room', room} {t:'chat', ...} {t:'start', seed, hostId}
//               {t:'signal', from, data} {t:'relay', from, d} {t:'pong', ts} {t:'kicked'} {t:'error', code, message}

export const PROTOCOL_VERSION = 1;
export const LIMITS = {
  nameMin: 2, nameMax: 16,
  lobbyNameMin: 3, lobbyNameMax: 32,
  passwordMax: 32,
  maxPlayersMin: 2, maxPlayersMax: 16,
  chatMax: 160,
  lobbiesPerIp: 3,
  staleMs: 150_000,
};

const ERR = {
  not_found: 'La sala ya no existe.',
  full: 'La sala está llena.',
  bad_password: 'Contraseña incorrecta.',
  bad_name: 'Nombre no válido (2–16 caracteres).',
  version: 'Tu versión del juego es distinta a la de la sala. Recarga la página.',
  not_host: 'Solo el anfitrión puede hacer eso.',
  bad_request: 'Petición no válida.',
};

const ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function makeId(n = 6) {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  let s = '';
  for (let i = 0; i < n; i++) s += ID_ALPHABET[a[i] % ID_ALPHABET.length];
  return s;
}

/** Limpia un texto visible: sin caracteres de control, espacios colapsados, longitud máxima. */
export function cleanText(v, max) {
  return String(v ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Hora y clima permitidos ('random' se resuelve en los clientes con la semilla de la partida). */
export const ENV_TIMES = ['day', 'dusk', 'night', 'random'];
export const ENV_WEATHERS = ['clear', 'rain', 'fog', 'random'];
/** Modos de juego de la sala. */
export const MODES = ['conquista', 'avance'];

/** Valida y normaliza la configuración de una sala nueva. Devuelve {ok, cfg} o {ok:false, error}. */
export async function prepareLobbyConfig(body = {}) {
  const name = cleanText(body.name, LIMITS.lobbyNameMax);
  if (name.length < LIMITS.lobbyNameMin) return { ok: false, error: 'El nombre de la sala debe tener al menos 3 caracteres.' };
  const password = String(body.password ?? '').slice(0, LIMITS.passwordMax);
  const maxPlayers = Math.max(LIMITS.maxPlayersMin, Math.min(LIMITS.maxPlayersMax, Math.round(Number(body.maxPlayers) || 8)));
  const salt = makeId(12);
  return {
    ok: true,
    cfg: {
      name,
      maxPlayers,
      bots: body.bots !== false,
      time: ENV_TIMES.includes(body.time) ? body.time : 'day',
      weather: ENV_WEATHERS.includes(body.weather) ? body.weather : 'clear',
      mode: MODES.includes(body.mode) ? body.mode : 'conquista',
      map: 'valle',
      hasPassword: password.length > 0,
      salt,
      passHash: password ? await sha256(salt + password) : '',
      createdAt: Date.now(),
      version: Number(body.version) || PROTOCOL_VERSION,
    },
  };
}

// ───────────────────────────────────────────────────────────────── Directorio

export class Directory {
  constructor(onChange = null) {
    this.lobbies = new Map();   // id → info pública
    this.subs = new Set();
    this.onChange = onChange;   // persistencia opcional
  }

  load(list) { for (const l of list || []) this.lobbies.set(l.id, l); }

  _prune() {
    const now = Date.now();
    for (const [id, l] of this.lobbies) {
      if (now - (l.updatedAt || 0) > LIMITS.staleMs) { this.lobbies.delete(id); this._broadcast({ t: 'remove', id }); }
    }
  }

  list() {
    this._prune();
    return [...this.lobbies.values()].filter((l) => l.status !== 'empty').map(publicLobby).sort((a, b) => (a.status === b.status ? b.players - a.players || b.createdAt - a.createdAt : a.status === 'lobby' ? -1 : 1));
  }

  countByIp(ip) {
    if (!ip) return 0;
    let n = 0;
    for (const l of this.lobbies.values()) if (l.ip === ip) n++;
    return n;
  }

  upsert(info) {
    if (!info || !info.id) return;
    const l = { ...this.lobbies.get(info.id), ...info, updatedAt: Date.now() };
    this.lobbies.set(info.id, l);
    this._broadcast({ t: 'upsert', lobby: publicLobby(l) });
    this.onChange?.();
  }

  /** Reserva una entrada al crear la sala (para el límite por IP); se borra si nadie entra. */
  reserve(id, ip, cfg) {
    this.lobbies.set(id, { id, ip, name: cfg.name, hasPassword: cfg.hasPassword, players: 0, maxPlayers: cfg.maxPlayers,
      status: 'empty', bots: cfg.bots, mode: cfg.mode, map: cfg.map, hostName: '', createdAt: cfg.createdAt, updatedAt: Date.now() - LIMITS.staleMs + 60_000 });
    this.onChange?.();
  }

  remove(id) {
    if (!this.lobbies.delete(id)) return;
    this._broadcast({ t: 'remove', id });
    this.onChange?.();
  }

  subscribe(sock) {
    this.subs.add(sock);
    safeSend(sock, { t: 'list', lobbies: this.list() });
  }

  unsubscribe(sock) { this.subs.delete(sock); }

  _broadcast(msg) {
    const s = JSON.stringify(msg);
    for (const sock of this.subs) { try { sock.send(s); } catch { this.subs.delete(sock); } }
  }
}

function publicLobby(l) {
  return {
    id: l.id, name: l.name, hasPassword: !!l.hasPassword, players: l.players || 0, maxPlayers: l.maxPlayers,
    status: l.status === 'empty' ? 'lobby' : l.status, bots: !!l.bots, mode: l.mode, map: l.map, hostName: l.hostName || '',
    createdAt: l.createdAt || 0,
  };
}

function safeSend(sock, msg) {
  try { sock.send(typeof msg === 'string' ? msg : JSON.stringify(msg)); return true; } catch { return false; }
}

// ───────────────────────────────────────────────────────────────── Sala

export class Room {
  /**
   * @param {string} id
   * @param {object} hooks  { report(info|null) } — avisa al directorio de cambios / sala vacía
   */
  constructor(id, hooks = {}) {
    this.id = id;
    this.hooks = hooks;
    this.cfg = null;
    this.status = 'lobby';         // 'lobby' | 'playing'
    this.seed = 0;
    this.members = new Map();      // id → member
    this.hostId = null;
    this._seq = 0;
  }

  init(cfg) { this.cfg = { ...cfg }; }
  get inited() { return !!this.cfg; }
  get empty() { return this.members.size === 0; }

  /** Un socket acaba de conectarse: espera su {t:'join'}. */
  async onMessage(sock, raw) {
    let msg;
    try { msg = typeof raw === 'string' ? JSON.parse(raw) : JSON.parse(new TextDecoder().decode(raw)); } catch { return; }
    if (!msg || typeof msg.t !== 'string') return;
    const m = sock.member;
    if (!m) { if (msg.t === 'join') await this._join(sock, msg); return; }
    m.lastSeen = Date.now();
    switch (msg.t) {
      case 'ping': safeSend(sock, { t: 'pong', ts: msg.ts }); break;
      case 'chat': this._chat(m, msg); break;
      case 'team': this._team(m, msg.team); break;
      case 'ready': m.ready = !!msg.ready; this._sync(); break;
      case 'settings': this._settings(m, msg); break;
      case 'kick': this._kick(m, msg.id); break;
      case 'start': this._start(m); break;
      case 'end': this._end(m); break;
      case 'signal': this._forward(m, msg.to, { t: 'signal', from: m.id, data: msg.data }); break;
      case 'relay':
        if (msg.to) this._forward(m, msg.to, { t: 'relay', from: m.id, d: msg.d });
        else this._broadcast({ t: 'relay', from: m.id, d: msg.d }, m.id);
        break;
      case 'stats': if (typeof msg.ping === 'number') m.ping = Math.max(0, Math.min(9999, msg.ping | 0)); if (msg.link) m.link = String(msg.link).slice(0, 8); break;
      default: break;
    }
  }

  onClose(sock) {
    const m = sock.member;
    if (!m) return;
    sock.member = null;
    if (this.members.get(m.id) !== m) return;
    this.members.delete(m.id);
    this._system(`${m.name} ha salido de la sala`);
    if (m.id === this.hostId) {
      const wasPlaying = this.status === 'playing';
      this.hostId = null;
      const next = [...this.members.values()].sort((a, b) => a.joinedAt - b.joinedAt)[0];
      if (next) { next.host = true; this.hostId = next.id; this._system(`${next.name} es ahora el anfitrión`); }
      if (wasPlaying) {
        this.status = 'lobby';
        for (const o of this.members.values()) o.ready = false;
        this._broadcast({ t: 'hostLeft' });
      }
    }
    this._sync();
  }

  async _join(sock, msg) {
    if (!this.cfg) { safeSend(sock, { t: 'error', code: 'not_found', message: ERR.not_found }); sock.close(4004, 'not_found'); return; }
    if (msg.version && this.cfg.version && msg.version !== this.cfg.version) { this._reject(sock, 'version'); return; }
    let name = cleanText(msg.name, LIMITS.nameMax);
    if (name.length < LIMITS.nameMin) { this._reject(sock, 'bad_name'); return; }
    if (this.members.size >= this.cfg.maxPlayers) { this._reject(sock, 'full'); return; }
    if (this.cfg.hasPassword) {
      const h = await sha256(this.cfg.salt + String(msg.password ?? ''));
      if (h !== this.cfg.passHash) { this._reject(sock, 'bad_password'); return; }
    }
    // Nombre único dentro de la sala
    const taken = new Set([...this.members.values()].map((o) => o.name.toLowerCase()));
    if (taken.has(name.toLowerCase())) {
      for (let i = 2; i < 100; i++) { const c = `${name.slice(0, LIMITS.nameMax - 3)}#${i}`; if (!taken.has(c.toLowerCase())) { name = c; break; } }
    }
    const blue = this._count('blue'), red = this._count('red');
    const m = {
      id: makeId(8), name, team: blue <= red ? 'blue' : 'red', ready: false, host: false,
      joinedAt: Date.now() + (this._seq++) * 1e-3, lastSeen: Date.now(), ping: 0, link: '', sock,
    };
    if (!this.hostId) { m.host = true; this.hostId = m.id; }
    this.members.set(m.id, m);
    sock.member = m;
    safeSend(sock, { t: 'welcome', you: m.id, room: this.state() });
    if (this.status === 'playing') safeSend(sock, { t: 'start', seed: this.seed, hostId: this.hostId, late: true, room: this.state() });
    this._system(`${name} se ha unido`);
    this._sync(m.id);
  }

  _reject(sock, code) {
    safeSend(sock, { t: 'error', code, message: ERR[code] || code });
    try { sock.close(4000, code); } catch { /* */ }
  }

  _count(team) { let n = 0; for (const m of this.members.values()) if (m.team === team) n++; return n; }

  _chat(m, msg) {
    const now = Date.now();
    if (now - (m.lastChat || 0) < 500) return;
    m.lastChat = now;
    const text = cleanText(msg.text, LIMITS.chatMax);
    if (!text) return;
    this._broadcast({ t: 'chat', from: m.id, name: m.name, team: m.team, text, ts: now });
  }

  _system(text) { this._broadcast({ t: 'chat', system: true, text, ts: Date.now() }); }

  _team(m, team) {
    if (team !== 'blue' && team !== 'red' || team === m.team) return;
    const cap = Math.ceil(this.cfg.maxPlayers / 2);
    if (this._count(team) >= cap) return;
    m.team = team; m.ready = false;
    this._sync();
  }

  _settings(m, msg) {
    if (m.id !== this.hostId) return this._err(m, 'not_host');
    if (this.status !== 'lobby') return;
    const c = this.cfg;
    if (msg.name != null) { const n = cleanText(msg.name, LIMITS.lobbyNameMax); if (n.length >= LIMITS.lobbyNameMin) c.name = n; }
    if (msg.maxPlayers != null) c.maxPlayers = Math.max(Math.max(LIMITS.maxPlayersMin, this.members.size), Math.min(LIMITS.maxPlayersMax, Math.round(Number(msg.maxPlayers) || c.maxPlayers)));
    if (msg.bots != null) c.bots = !!msg.bots;
    if (ENV_TIMES.includes(msg.time)) c.time = msg.time;
    if (ENV_WEATHERS.includes(msg.weather)) c.weather = msg.weather;
    if (MODES.includes(msg.mode)) c.mode = msg.mode;
    this._sync();
  }

  _kick(m, id) {
    if (m.id !== this.hostId) return this._err(m, 'not_host');
    const target = this.members.get(id);
    if (!target || target === m) return;
    safeSend(target.sock, { t: 'kicked' });
    this.members.delete(id);
    target.sock.member = null;
    try { target.sock.close(4001, 'kicked'); } catch { /* */ }
    this._system(`${target.name} ha sido expulsado`);
    this._sync();
  }

  _start(m) {
    if (m.id !== this.hostId) return this._err(m, 'not_host');
    if (this.status === 'playing') return;
    this.status = 'playing';
    this.seed = (Math.random() * 2 ** 31) | 0;
    this._broadcast({ t: 'start', seed: this.seed, hostId: this.hostId, room: this.state() });
    this._sync();
  }

  _end(m) {
    if (m.id !== this.hostId) return this._err(m, 'not_host');
    if (this.status !== 'playing') return;
    this.status = 'lobby';
    for (const o of this.members.values()) o.ready = false;
    this._broadcast({ t: 'ended' });
    this._sync();
  }

  _forward(m, to, msg) {
    const target = this.members.get(to);
    if (!target || target === m) return;
    safeSend(target.sock, msg);
  }

  _err(m, code) { safeSend(m.sock, { t: 'error', code, message: ERR[code] || code }); }

  _broadcast(msg, exceptId = null) {
    const s = JSON.stringify(msg);
    for (const m of this.members.values()) if (m.id !== exceptId) safeSend(m.sock, s);
  }

  /** Estado público de la sala (sin contraseña ni sockets). */
  state() {
    const c = this.cfg || {};
    return {
      id: this.id, name: c.name, hasPassword: !!c.hasPassword, maxPlayers: c.maxPlayers, bots: !!c.bots,
      time: c.time || 'day', weather: c.weather || 'clear', mode: c.mode, map: c.map, status: this.status, hostId: this.hostId,
      members: [...this.members.values()].sort((a, b) => a.joinedAt - b.joinedAt)
        .map((m) => ({ id: m.id, name: m.name, team: m.team, ready: m.ready, host: m.id === this.hostId, ping: m.ping, link: m.link })),
    };
  }

  info() {
    if (!this.cfg || this.members.size === 0) return null;
    const host = this.members.get(this.hostId);
    return {
      id: this.id, name: this.cfg.name, hasPassword: this.cfg.hasPassword, players: this.members.size, maxPlayers: this.cfg.maxPlayers,
      status: this.status, bots: this.cfg.bots, mode: this.cfg.mode, map: this.cfg.map, hostName: host ? host.name : '', createdAt: this.cfg.createdAt,
    };
  }

  _sync(excludeRoomFor = null) {
    const st = { t: 'room', room: this.state() };
    this._broadcast(st, excludeRoomFor);
    try { this.hooks.report?.(this.info()); } catch { /* */ }
  }
}
