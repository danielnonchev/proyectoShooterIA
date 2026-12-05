// Servidor de salas para desarrollo local (plugin de Vite). Implementa la misma API que
// server/worker.js pero en memoria y con un WebSocket mínimo (RFC 6455) sobre Node, sin paquetes.
// Así `npm run dev` funciona con multijugador real entre pestañas o equipos de la red local.
import { createHash } from 'node:crypto';
import { Directory, Room, prepareLobbyConfig, makeId, LIMITS } from './lobby-core.js';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

class MiniSocket {
  constructor(socket) {
    this.socket = socket;
    this.open = true;
    this.handlers = { message: [], close: [] };
    this._buf = Buffer.alloc(0);
    this._frag = null;
    socket.on('data', (d) => this._onData(d));
    socket.on('close', () => this._closed());
    socket.on('error', () => this._closed());
    socket.setNoDelay?.(true);
  }

  on(evt, fn) { this.handlers[evt].push(fn); }

  _closed() {
    if (!this.open) return;
    this.open = false;
    for (const fn of this.handlers.close) { try { fn(); } catch { /* */ } }
  }

  _onData(chunk) {
    this._buf = Buffer.concat([this._buf, chunk]);
    for (;;) {
      const b = this._buf;
      if (b.length < 2) return;
      const fin = (b[0] & 0x80) !== 0, op = b[0] & 0x0f, masked = (b[1] & 0x80) !== 0;
      let len = b[1] & 0x7f, off = 2;
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (b.length < 10) return; len = Number(b.readBigUInt64BE(2)); off = 10; }
      const maskOff = off;
      if (masked) off += 4;
      if (b.length < off + len) return;
      const payload = Buffer.from(b.subarray(off, off + len));
      if (masked) for (let i = 0; i < len; i++) payload[i] ^= b[maskOff + (i & 3)];
      this._buf = b.subarray(off + len);
      if (op === 8) { this.close(1000, ''); return; }
      if (op === 9) { this._frame(0x0a, payload); continue; }
      if (op === 0x0a) continue;
      if (op === 1 || op === 2) this._frag = { op, parts: [payload] };
      else if (op === 0 && this._frag) this._frag.parts.push(payload);
      if (fin && this._frag) {
        const data = Buffer.concat(this._frag.parts);
        const isText = this._frag.op === 1;
        this._frag = null;
        for (const fn of this.handlers.message) { try { fn(isText ? data.toString('utf8') : data); } catch (e) { console.warn('[salas]', e); } }
      }
    }
  }

  _frame(op, payload) {
    if (!this.open) return;
    const len = payload.length;
    let head;
    if (len < 126) { head = Buffer.alloc(2); head[1] = len; }
    else if (len < 65536) { head = Buffer.alloc(4); head[1] = 126; head.writeUInt16BE(len, 2); }
    else { head = Buffer.alloc(10); head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
    head[0] = 0x80 | op;
    try { this.socket.write(Buffer.concat([head, payload])); } catch { this._closed(); }
  }

  send(text) { if (!this.open) throw new Error('closed'); this._frame(1, Buffer.from(String(text), 'utf8')); }

  close(code = 1000, reason = '') {
    if (!this.open) return;
    const r = Buffer.from(String(reason).slice(0, 100), 'utf8');
    const p = Buffer.alloc(2 + r.length);
    p.writeUInt16BE(code, 0); r.copy(p, 2);
    this._frame(8, p);
    try { this.socket.end(); } catch { /* */ }
    this._closed();
  }
}

function acceptUpgrade(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key) { socket.destroy(); return null; }
  const accept = createHash('sha1').update(key + GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
    + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
  return new MiniSocket(socket);
}

export function lobbyDevServer() {
  const dir = new Directory();
  const rooms = new Map();
  const getRoom = (id) => {
    let r = rooms.get(id);
    if (!r) {
      r = new Room(id, {
        report: (info) => {
          if (info) dir.upsert(info);
          else {
            dir.remove(id);
            // Sala vacía: se borra a los 10 minutos si nadie vuelve
            clearTimeout(r._gc);
            r._gc = setTimeout(() => { if (r.empty) rooms.delete(id); }, 600_000);
          }
        },
      });
      rooms.set(id, r);
    }
    return r;
  };
  const send = (res, status, data) => {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.end(JSON.stringify(data));
  };
  const readBody = (req) => new Promise((resolve) => {
    let s = '';
    req.on('data', (c) => { s += c; if (s.length > 1e5) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(s || '{}')); } catch { resolve(null); } });
  });

  return {
    name: 'fda-lobby-dev-server',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url, 'http://localhost');
        const path = url.pathname;
        if (!path.startsWith('/api/')) return next();
        if (path === '/api/health') return send(res, 200, { ok: true, dev: true });
        if (path === '/api/ice') return send(res, 200, { iceServers: [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }] });
        if (path === '/api/lobbies' && req.method === 'GET') return send(res, 200, { lobbies: dir.list() });
        if (path === '/api/lobbies' && req.method === 'POST') {
          const body = await readBody(req);
          if (!body) return send(res, 400, { error: 'Petición no válida.' });
          const prep = await prepareLobbyConfig(body);
          if (!prep.ok) return send(res, 400, { error: prep.error });
          const ip = req.socket.remoteAddress || '';
          if (dir.countByIp(ip) >= LIMITS.lobbiesPerIp * 4) return send(res, 429, { error: 'Has creado demasiadas salas.' });
          const id = makeId(6);
          getRoom(id).init(prep.cfg);
          dir.reserve(id, ip, prep.cfg);
          return send(res, 200, { id });
        }
        const m = path.match(/^\/api\/lobbies\/([A-Z0-9]{4,10})$/);
        if (m) {
          const r = rooms.get(m[1]);
          if (!r || !r.inited) return send(res, 404, { exists: false });
          const s = r.state();
          return send(res, 200, { exists: true, id: s.id, name: s.name, hasPassword: s.hasPassword, players: s.members.length, maxPlayers: s.maxPlayers, status: s.status });
        }
        return send(res, 404, { error: 'No encontrado' });
      });

      server.httpServer?.on('upgrade', (req, socket) => {
        const url = new URL(req.url, 'http://localhost');
        const path = url.pathname;
        if (path === '/api/lobbies/ws') {
          const ws = acceptUpgrade(req, socket);
          if (!ws) return;
          dir.subscribe(ws);
          ws.on('close', () => dir.unsubscribe(ws));
          return;
        }
        const m = path.match(/^\/api\/lobbies\/([A-Z0-9]{4,10})\/ws$/);
        if (m) {
          const ws = acceptUpgrade(req, socket);
          if (!ws) return;
          const room = rooms.get(m[1]) || getRoom(m[1]);
          ws.on('message', (data) => { room.onMessage(ws, data).catch((e) => console.warn('[salas]', e)); });
          ws.on('close', () => room.onClose(ws));
        }
        // El resto (HMR de Vite) lo gestiona Vite.
      });
    },
  };
}
