// Worker de Cloudflare: sirve el juego (carpeta dist/ como assets estáticos) y la API de salas.
//
//   GET  /api/lobbies            lista de salas públicas
//   GET  /api/lobbies/ws         (WebSocket) lista en directo
//   POST /api/lobbies            crea una sala {name, password?, maxPlayers, bots} → {id}
//   GET  /api/lobbies/:id        información de una sala (existe, contraseña, jugadores)
//   GET  /api/lobbies/:id/ws     (WebSocket) entra en la sala (ver server/lobby-core.js)
//   GET  /api/ice                servidores STUN/TURN para WebRTC
//
// Durable Objects: LobbyDirectory (uno global) y LobbyRoom (uno por sala).
// TURN opcional (recomendado para jugadores detrás de NAT estrictos): define los secretos
// TURN_KEY_ID y TURN_KEY_API_TOKEN (Cloudflare Realtime → TURN) con `npx wrangler secret put`.
import { DurableObject } from 'cloudflare:workers';
import { Directory, Room, prepareLobbyConfig, makeId, LIMITS } from './lobby-core.js';

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
const STUN = [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }];

function upgrade(request, onOpen) {
  if (request.headers.get('Upgrade') !== 'websocket') return new Response('Se esperaba un WebSocket', { status: 426 });
  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair);
  server.accept();
  onOpen(server);
  return new Response(null, { status: 101, webSocket: client });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (!path.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      const dir = env.LOBBIES.get(env.LOBBIES.idFromName('global'));
      if (path === '/api/health') return json({ ok: true });
      if (path === '/api/ice') return json({ iceServers: await iceServers(env) });
      if (path === '/api/lobbies' && request.method === 'GET') return dir.fetch('https://dir/list');
      if (path === '/api/lobbies/ws') return dir.fetch(new Request('https://dir/ws', request));
      if (path === '/api/lobbies' && request.method === 'POST') {
        let body = {};
        try { body = await request.json(); } catch { return json({ error: 'Petición no válida.' }, 400); }
        const prep = await prepareLobbyConfig(body);
        if (!prep.ok) return json({ error: prep.error }, 400);
        const ip = request.headers.get('CF-Connecting-IP') || '';
        const count = await (await dir.fetch(`https://dir/count?ip=${encodeURIComponent(ip)}`)).json();
        if (count.n >= LIMITS.lobbiesPerIp) return json({ error: 'Has creado demasiadas salas. Cierra alguna antes de crear otra.' }, 429);
        const id = makeId(6);
        const room = env.ROOMS.get(env.ROOMS.idFromName(id));
        await room.fetch('https://room/init', { method: 'POST', body: JSON.stringify({ id, cfg: prep.cfg }) });
        await dir.fetch('https://dir/reserve', { method: 'POST', body: JSON.stringify({ id, ip, cfg: prep.cfg }) });
        return json({ id });
      }
      const m = path.match(/^\/api\/lobbies\/([A-Z0-9]{4,10})(\/ws)?$/);
      if (m) {
        const room = env.ROOMS.get(env.ROOMS.idFromName(m[1]));
        if (m[2]) return room.fetch(new Request(`https://room/ws?id=${m[1]}`, request));
        return room.fetch(`https://room/info?id=${m[1]}`);
      }
      return json({ error: 'No encontrado' }, 404);
    } catch (err) {
      return json({ error: 'Error del servidor', detail: String(err && err.message || err) }, 500);
    }
  },
};

async function iceServers(env) {
  if (!env.TURN_KEY_ID || !env.TURN_KEY_API_TOKEN) return STUN;
  try {
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ ttl: 86400 }),
    });
    if (!r.ok) return STUN;
    const data = await r.json();
    return [...STUN, ...(Array.isArray(data.iceServers) ? data.iceServers : [data.iceServers])];
  } catch { return STUN; }
}

// ───────────────────────────────────────────────────────────── Directorio global
export class LobbyDirectory extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.dir = new Directory(() => this._persist());
    ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get('lobbies');
      if (Array.isArray(saved)) this.dir.load(saved);
    });
  }

  _persist() {
    if (this._saveT) return;
    this._saveT = setTimeout(() => {
      this._saveT = null;
      this.ctx.storage.put('lobbies', [...this.dir.lobbies.values()]).catch(() => {});
    }, 500);
  }

  async fetch(request) {
    const url = new URL(request.url);
    switch (url.pathname) {
      case '/list': return json({ lobbies: this.dir.list() });
      case '/count': return json({ n: this.dir.countByIp(url.searchParams.get('ip') || '') });
      case '/reserve': { const b = await request.json(); this.dir.reserve(b.id, b.ip, b.cfg); return json({ ok: true }); }
      case '/upsert': { const b = await request.json(); this.dir.upsert(b); return json({ ok: true }); }
      case '/remove': { const b = await request.json(); this.dir.remove(b.id); return json({ ok: true }); }
      case '/ws': return upgrade(request, (ws) => {
        this.dir.subscribe(ws);
        ws.addEventListener('close', () => this.dir.unsubscribe(ws));
        ws.addEventListener('error', () => this.dir.unsubscribe(ws));
      });
      default: return json({ error: 'No encontrado' }, 404);
    }
  }
}

// ───────────────────────────────────────────────────────────── Sala
export class LobbyRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.room = null;
    this._beat = null;
  }

  async _ensure(id) {
    if (this.room) return this.room;
    this.room = new Room(id, { report: (info) => this._report(info) });
    const cfg = await this.ctx.storage.get('cfg');
    if (cfg) this.room.init(cfg);
    return this.room;
  }

  _dir() { return this.env.LOBBIES.get(this.env.LOBBIES.idFromName('global')); }

  _report(info) {
    const dir = this._dir();
    if (info) {
      dir.fetch('https://dir/upsert', { method: 'POST', body: JSON.stringify(info) }).catch(() => {});
      if (!this._beat) this._beat = setInterval(() => { const i = this.room?.info(); if (i) this._report(i); }, 60_000);
      this.ctx.storage.deleteAlarm().catch(() => {});
    } else {
      dir.fetch('https://dir/remove', { method: 'POST', body: JSON.stringify({ id: this.room.id }) }).catch(() => {});
      if (this._beat) { clearInterval(this._beat); this._beat = null; }
      // Si nadie vuelve en 10 minutos, la sala se borra del todo.
      this.ctx.storage.setAlarm(Date.now() + 600_000).catch(() => {});
    }
  }

  async alarm() {
    if (!this.room || this.room.empty) {
      await this.ctx.storage.deleteAll();
      this.room = null;
    }
  }

  async fetch(request) {
    const url = new URL(request.url);
    const id = url.searchParams.get('id') || '';
    if (url.pathname === '/init') {
      const b = await request.json();
      await this.ctx.storage.put('cfg', b.cfg);
      this.room = new Room(b.id, { report: (info) => this._report(info) });
      this.room.init(b.cfg);
      this.ctx.storage.setAlarm(Date.now() + 600_000).catch(() => {});
      return json({ ok: true });
    }
    const room = await this._ensure(id);
    if (url.pathname === '/info') {
      if (!room.inited) return json({ exists: false }, 404);
      const s = room.state();
      return json({ exists: true, id: s.id, name: s.name, hasPassword: s.hasPassword, players: s.members.length, maxPlayers: s.maxPlayers, status: s.status });
    }
    if (url.pathname === '/ws') {
      return upgrade(request, (ws) => {
        ws.addEventListener('message', (ev) => { room.onMessage(ws, ev.data).catch(() => {}); });
        ws.addEventListener('close', () => room.onClose(ws));
        ws.addEventListener('error', () => room.onClose(ws));
      });
    }
    return json({ error: 'No encontrado' }, 404);
  }
}
