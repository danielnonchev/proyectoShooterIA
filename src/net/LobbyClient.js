// Cliente de la API de salas: listado en directo, creación y conexión a una sala (WebSocket).
// Mismo origen que el juego (/api/*): en desarrollo lo sirve el plugin de Vite y en producción el
// Worker de Cloudflare.
import { EventBus } from '../core/EventBus.js';

export const NET_VERSION = 1;
const wsBase = () => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;

async function api(path, opts = {}) {
  let r;
  try {
    r = await fetch(path, { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers || {}) } });
  } catch {
    throw new Error('No se puede conectar con el servidor de salas.');
  }
  let data = null;
  try { data = await r.json(); } catch { data = null; }
  if (!r.ok) throw new Error((data && data.error) || `Error del servidor (${r.status})`);
  return data || {};
}

export const LobbyAPI = {
  list: () => api('/api/lobbies').then((d) => d.lobbies || []),
  info: (id) => api(`/api/lobbies/${encodeURIComponent(id)}`),
  create: (cfg) => api('/api/lobbies', { method: 'POST', body: JSON.stringify({ ...cfg, version: NET_VERSION }) }).then((d) => d.id),
  ice: () => api('/api/ice').then((d) => d.iceServers).catch(() => [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }]),
};

/** Lista de salas en directo (se reconecta sola). Eventos: 'list' (array). */
export class LobbyBrowserFeed extends EventBus {
  constructor() {
    super();
    this.lobbies = new Map();
    this.ws = null;
    this.active = false;
    this.connected = false;
    this._retry = 0;
  }

  start() {
    if (this.active) return;
    this.active = true;
    this._connect();
  }

  stop() {
    this.active = false;
    clearTimeout(this._t);
    if (this.ws) { try { this.ws.close(); } catch { /* */ } this.ws = null; }
    this.connected = false;
  }

  _connect() {
    if (!this.active) return;
    let ws;
    try { ws = new WebSocket(`${wsBase()}/api/lobbies/ws`); } catch { this._schedule(); return; }
    this.ws = ws;
    ws.onopen = () => { this.connected = true; this._retry = 0; this.emit('status', { connected: true }); };
    ws.onmessage = (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'list') { this.lobbies.clear(); for (const l of m.lobbies) this.lobbies.set(l.id, l); }
      else if (m.t === 'upsert') this.lobbies.set(m.lobby.id, m.lobby);
      else if (m.t === 'remove') this.lobbies.delete(m.id);
      else return;
      this.emit('list', [...this.lobbies.values()]);
    };
    ws.onclose = () => {
      if (this.ws === ws) this.ws = null;
      this.connected = false;
      this.emit('status', { connected: false });
      this._schedule();
    };
  }

  _schedule() {
    if (!this.active) return;
    clearTimeout(this._t);
    this._t = setTimeout(() => this._connect(), Math.min(8000, 800 * 2 ** this._retry++));
  }
}

/**
 * Conexión a una sala. Eventos:
 *   'welcome' {you, room}   'room' room   'chat' msg   'start' {seed, hostId, late}   'ended'
 *   'hostLeft'   'kicked'   'signal' {from, data}   'relay' {from, d}   'error' {code, message}
 *   'close' {code, reason, clean}   'ping' ms
 */
export class RoomConnection extends EventBus {
  constructor(id) {
    super();
    this.id = id;
    this.ws = null;
    this.you = null;
    this.room = null;
    this.ping = 0;
    this.closed = false;
  }

  /** Conecta y entra. Resuelve con el estado de la sala o rechaza con un Error legible. */
  join(name, password = '') {
    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(`${wsBase()}/api/lobbies/${encodeURIComponent(this.id)}/ws`);
      this.ws = ws;
      const fail = (msg) => { if (!settled) { settled = true; reject(new Error(msg)); } };
      const timer = setTimeout(() => { fail('La sala no responde.'); try { ws.close(); } catch { /* */ } }, 10000);
      ws.onopen = () => this._send({ t: 'join', name, password, version: NET_VERSION });
      ws.onmessage = (e) => {
        let m; try { m = JSON.parse(e.data); } catch { return; }
        if (m.t === 'welcome') {
          clearTimeout(timer);
          this.you = m.you; this.room = m.room;
          settled = true;
          resolve(m.room);
          this.emit('welcome', m);
          this._startPing();
          return;
        }
        if (m.t === 'error' && !settled) { clearTimeout(timer); fail(m.message || 'No se pudo entrar en la sala.'); return; }
        this._dispatch(m);
      };
      ws.onerror = () => {};
      ws.onclose = (e) => {
        clearTimeout(timer);
        clearInterval(this._pingT);
        fail('No se pudo conectar con la sala.');
        if (!this.closed) this.emit('close', { code: e.code, reason: e.reason, clean: false });
        this.closed = true;
      };
    });
  }

  _dispatch(m) {
    switch (m.t) {
      case 'room': this.room = m.room; this.emit('room', m.room); break;
      case 'pong': this.ping = Math.round(performance.now() - m.ts); this.emit('ping', this.ping); this._send({ t: 'stats', ping: this.ping, link: this.linkLabel || '' }); break;
      case 'start': if (m.room) this.room = m.room; this.emit('start', m); break;
      default: this.emit(m.t, m);
    }
  }

  _startPing() {
    const tick = () => this._send({ t: 'ping', ts: performance.now() });
    tick();
    this._pingT = setInterval(tick, 3000);
  }

  _send(o) {
    if (this.ws && this.ws.readyState === 1) { this.ws.send(JSON.stringify(o)); return true; }
    return false;
  }

  get isHost() { return !!this.room && this.room.hostId === this.you; }
  get me() { return this.room?.members.find((m) => m.id === this.you) || null; }

  chat(text) { this._send({ t: 'chat', text }); }
  setTeam(team) { this._send({ t: 'team', team }); }
  setReady(ready) { this._send({ t: 'ready', ready }); }
  settings(s) { this._send({ t: 'settings', ...s }); }
  kick(id) { this._send({ t: 'kick', id }); }
  start() { this._send({ t: 'start' }); }
  end() { this._send({ t: 'end' }); }
  signal(to, data) { this._send({ t: 'signal', to, data }); }
  relay(to, d) { return this._send({ t: 'relay', to, d }); }

  leave() {
    this.closed = true;
    clearInterval(this._pingT);
    if (this.ws) { try { this.ws.close(1000, 'leave'); } catch { /* */ } }
    this.ws = null;
  }
}
