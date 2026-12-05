// Enlaces WebRTC en estrella: cada cliente abre un único enlace con el anfitrión de la sala.
// La señalización (oferta/respuesta/ICE) pasa por el WebSocket de la sala. Cada enlace tiene dos
// canales: 'r' (fiable y ordenado: eventos) y 'u' (sin reintentos: estados a 20 Hz).
// Si en 9 s no hay conexión directa (NAT estricto sin TURN), el enlace pasa a modo "retransmitido":
// los mensajes viajan por el WebSocket de la sala. Más lento, pero la partida funciona igual.
//
// Eventos: 'message' {from, msg}  'peer' {id, state}  (state: 'connecting' | 'p2p' | 'relay' | 'closed')
import { EventBus } from '../core/EventBus.js';

const P2P_TIMEOUT = 9000;

export class PeerLink extends EventBus {
  constructor(conn, iceServers) {
    super();
    this.conn = conn;
    this.ice = iceServers || [];
    this.peers = new Map();
    this.hostId = null;
    this._unsubs = [
      conn.on('signal', (e) => this._onSignal(e.from, e.data)),
      conn.on('relay', (e) => this._onData(e.from, e.d)),
      conn.on('room', (room) => this._onRoom(room)),
    ];
  }

  get isHost() { return this.conn.you === this.hostId; }

  /** Ajusta la topología al anfitrión actual. */
  setHost(hostId) {
    if (hostId === this.hostId) return;
    this.hostId = hostId;
    for (const id of [...this.peers.keys()]) this._drop(id);
    if (!this.isHost && hostId) this._connect(hostId, true);
  }

  _onRoom(room) {
    if (room.hostId !== this.hostId) this.setHost(room.hostId);
    const ids = new Set(room.members.map((m) => m.id));
    for (const id of [...this.peers.keys()]) if (!ids.has(id)) this._drop(id);
    // El anfitrión abre una entrada por miembro: si su oferta WebRTC no llega, se usa el relé.
    if (this.isHost) for (const id of ids) if (id !== this.conn.you) this._peer(id);
  }

  _peer(id) {
    let p = this.peers.get(id);
    if (!p) {
      p = { id, pc: null, r: null, u: null, state: 'connecting', pendingIce: [], timer: 0, rtt: 0 };
      this.peers.set(id, p);
      p.timer = setTimeout(() => { if (p.state === 'connecting') this._setState(p, 'relay'); }, P2P_TIMEOUT);
    }
    return p;
  }

  _makePC(p) {
    const pc = new RTCPeerConnection({ iceServers: this.ice });
    p.pc = pc;
    pc.onicecandidate = (e) => { if (e.candidate) this.conn.signal(p.id, { ice: e.candidate.toJSON() }); };
    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      if ((s === 'failed' || s === 'disconnected') && p.state === 'p2p') this._setState(p, 'relay');
    };
    pc.ondatachannel = (e) => this._bindChannel(p, e.channel);
    return pc;
  }

  _bindChannel(p, ch) {
    if (ch.label === 'r') p.r = ch; else if (ch.label === 'u') p.u = ch; else return;
    ch.onopen = () => { if (p.r?.readyState === 'open' && p.u?.readyState === 'open') this._setState(p, 'p2p'); };
    ch.onmessage = (e) => this._onData(p.id, e.data);
    ch.onclose = () => { if (p.state === 'p2p' && this.peers.get(p.id) === p) this._setState(p, 'relay'); };
  }

  async _connect(id) {
    const p = this._peer(id);
    try {
      const pc = this._makePC(p);
      this._bindChannel(p, pc.createDataChannel('r', { ordered: true }));
      this._bindChannel(p, pc.createDataChannel('u', { ordered: false, maxRetransmits: 0 }));
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      this.conn.signal(id, { sdp: pc.localDescription.toJSON() });
    } catch (err) {
      console.warn('[net] no se pudo crear la oferta WebRTC', err);
      this._setState(p, 'relay');
    }
  }

  async _onSignal(from, data) {
    if (!data || data.voice) return;   // la voz negocia sus propias conexiones (VoiceChat)
    try {
      if (data.sdp) {
        if (data.sdp.type === 'offer') {
          // Solo el anfitrión acepta ofertas
          if (!this.isHost) return;
          if (this.peers.has(from)) this._drop(from, false);
          const p = this._peer(from);
          const pc = this._makePC(p);
          await pc.setRemoteDescription(data.sdp);
          for (const c of p.pendingIce.splice(0)) await pc.addIceCandidate(c).catch(() => {});
          const ans = await pc.createAnswer();
          await pc.setLocalDescription(ans);
          this.conn.signal(from, { sdp: pc.localDescription.toJSON() });
        } else {
          const p = this.peers.get(from);
          if (!p || !p.pc) return;
          await p.pc.setRemoteDescription(data.sdp);
          for (const c of p.pendingIce.splice(0)) await p.pc.addIceCandidate(c).catch(() => {});
        }
      } else if (data.ice) {
        const p = this.peers.get(from) || (this.isHost ? this._peer(from) : null);
        if (!p) return;
        if (p.pc && p.pc.remoteDescription) await p.pc.addIceCandidate(data.ice).catch(() => {});
        else p.pendingIce.push(data.ice);
      }
    } catch (err) {
      console.warn('[net] señalización', err);
    }
  }

  _setState(p, state) {
    if (p.state === state) return;
    p.state = state;
    if (state !== 'connecting') clearTimeout(p.timer);
    this.emit('peer', { id: p.id, state });
  }

  _drop(id, notify = true) {
    const p = this.peers.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    try { p.r?.close(); p.u?.close(); p.pc?.close(); } catch { /* */ }
    this.peers.delete(id);
    if (notify) this.emit('peer', { id, state: 'closed' });
  }

  _onData(from, raw) {
    let msg;
    try { msg = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return; }
    if (msg) this.emit('message', { from, msg });
  }

  /** Envía a un par (id) o a todos ('*'). reliable=false usa el canal sin reintentos. */
  send(to, msg, reliable = true) {
    const s = JSON.stringify(msg);
    if (to === '*') { for (const p of this.peers.values()) this._sendTo(p, s, reliable); return; }
    const p = this.peers.get(to);
    if (p) this._sendTo(p, s, reliable);
  }

  _sendTo(p, s, reliable) {
    const ch = reliable ? p.r : p.u;
    if (p.state === 'p2p' && ch && ch.readyState === 'open') {
      // Si el canal está saturado, los estados (no fiables) se descartan.
      if (!reliable && ch.bufferedAmount > 64 * 1024) return;
      try { ch.send(s); return; } catch { /* cae al relé */ }
    }
    if (p.state === 'connecting' && !reliable) return;
    this.conn.relay(p.id, s);
  }

  linkState(id) { return this.peers.get(id)?.state || 'closed'; }

  /** Resumen para la UI: 'p2p' | 'relay' | 'connecting' | '' */
  summary() {
    if (this.isHost) {
      const st = [...this.peers.values()].map((p) => p.state);
      if (!st.length) return 'p2p';
      return st.includes('connecting') ? 'connecting' : st.includes('relay') ? 'relay' : 'p2p';
    }
    return this.peers.get(this.hostId)?.state || 'connecting';
  }

  close() {
    for (const u of this._unsubs) u();
    for (const id of [...this.peers.keys()]) this._drop(id, false);
  }
}
