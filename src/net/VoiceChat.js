// Chat de voz por proximidad (pulsar para hablar: V).
// Cada pareja de jugadores humanos abre una conexión WebRTC solo de audio, negociada por la misma
// señalización de la sala (mensajes 'signal' con {voice}) y con los mismos servidores ICE/TURN que los
// enlaces de juego. El audio entrante se posiciona en 3D en la cabeza de quien habla (PannerNode HRTF,
// caída lineal hasta 50 m) y pasa por el bus maestro del juego. Los muertos no se oyen.
// El micrófono se pide la primera vez que se pulsa V; mientras no se pulsa, la pista va desactivada.

const MAX_DIST = 50;
const SPEAK_LEVEL = 0.018;

export class VoiceChat {
  constructor(net) {
    this.net = net;
    this.peers = new Map();
    this.active = false;
    this.stream = null;
    this.track = null;
    this.micState = 'idle';       // idle | pending | ok | denied | unsupported
    this.talking = false;
    this.speakers = new Set();    // nombres de quien está hablando ahora (y se oye)
    this._unsub = null;
    this._lvlAcc = 0;
    this._buf = null;
  }

  get ctx() { return this.net.ctx; }
  get supported() { return typeof RTCPeerConnection !== 'undefined' && !!navigator.mediaDevices?.getUserMedia; }

  start() {
    if (this.active || !this.net.conn) return;
    this.active = true;
    this._unsub = this.net.conn.on('signal', (e) => { if (e?.data?.voice) this._onSignal(e.from, e.data.voice); });
    this.sync();
  }

  stop() {
    if (!this.active) return;
    this.active = false;
    this._unsub?.();
    this._unsub = null;
    for (const id of [...this.peers.keys()]) this._drop(id);
    this.speakers.clear();
    this.talking = false;
    if (this.stream) { for (const t of this.stream.getTracks()) t.stop(); }
    this.stream = null; this.track = null;
    if (this.micState === 'ok' || this.micState === 'pending') this.micState = 'idle';
  }

  /** Ajusta la malla a los miembros actuales de la sala. */
  sync() {
    if (!this.active || !this.supported) return;
    const me = this.net.you;
    const ids = new Set((this.net.room?.members || []).map((m) => m.id).filter((id) => id !== me));
    for (const id of [...this.peers.keys()]) if (!ids.has(id)) this._drop(id);
    // Para no cruzar ofertas, ofrece siempre el de id menor.
    for (const id of ids) if (!this.peers.has(id) && me < id) this._connect(id);
  }

  _signal(to, data) { this.net.conn?.signal(to, { voice: data }); }

  _peer(id) {
    let p = this.peers.get(id);
    if (!p) { p = { id, pc: null, sender: null, pendingIce: [], stream: null, nodes: null, el: null, level: 0 }; this.peers.set(id, p); }
    return p;
  }

  _makePC(p, offerer) {
    const pc = new RTCPeerConnection({ iceServers: this.net._ice || [] });
    p.pc = pc;
    if (offerer) {
      const tr = pc.addTransceiver('audio', { direction: 'sendrecv' });
      p.sender = tr.sender;
      if (this.track) p.sender.replaceTrack(this.track).catch(() => {});
    }
    pc.onicecandidate = (e) => { if (e.candidate) this._signal(p.id, { ice: e.candidate.toJSON() }); };
    pc.ontrack = (e) => { p.stream = e.streams[0] || new MediaStream([e.track]); this._attach(p); };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed' && this.peers.get(p.id) === p) {
        this._drop(p.id);
        if (this.net.you < p.id) setTimeout(() => { if (this.active && !this.peers.has(p.id)) this._connect(p.id); }, 3000);
      }
    };
    return pc;
  }

  async _connect(id) {
    const p = this._peer(id);
    try {
      const pc = this._makePC(p, true);
      await pc.setLocalDescription(await pc.createOffer());
      this._signal(id, { sdp: pc.localDescription.toJSON() });
    } catch (err) {
      console.warn('[voz] oferta', err);
      this._drop(id);
    }
  }

  async _onSignal(from, data) {
    if (!this.active || !this.supported) return;
    try {
      if (data.sdp?.type === 'offer') {
        if (this.peers.has(from)) this._drop(from);
        const p = this._peer(from);
        const pc = this._makePC(p, false);
        await pc.setRemoteDescription(data.sdp);
        const tr = pc.getTransceivers().find((t) => t.receiver?.track?.kind === 'audio') || pc.getTransceivers()[0];
        if (tr) {
          tr.direction = 'sendrecv';
          p.sender = tr.sender;
          if (this.track) await p.sender.replaceTrack(this.track).catch(() => {});
        }
        for (const c of p.pendingIce.splice(0)) await pc.addIceCandidate(c).catch(() => {});
        await pc.setLocalDescription(await pc.createAnswer());
        this._signal(from, { sdp: pc.localDescription.toJSON() });
      } else if (data.sdp) {
        const p = this.peers.get(from);
        if (!p?.pc) return;
        await p.pc.setRemoteDescription(data.sdp);
        for (const c of p.pendingIce.splice(0)) await p.pc.addIceCandidate(c).catch(() => {});
      } else if (data.ice) {
        const p = this._peer(from);
        if (p.pc && p.pc.remoteDescription) await p.pc.addIceCandidate(data.ice).catch(() => {});
        else p.pendingIce.push(data.ice);
      }
    } catch (err) {
      console.warn('[voz] señalización', err);
    }
  }

  _drop(id) {
    const p = this.peers.get(id);
    if (!p) return;
    this.peers.delete(id);
    try { p.pc?.close(); } catch { /* */ }
    if (p.nodes) { try { p.nodes.src.disconnect(); p.nodes.panner.disconnect(); p.nodes.gain.disconnect(); } catch { /* */ } }
    if (p.el) { p.el.srcObject = null; p.el = null; }
  }

  /** Conecta el audio remoto al grafo de WebAudio (posicional). */
  _attach(p) {
    if (!p.stream || p.nodes) return;
    const audio = this.ctx.systems.audio;
    const ac = audio?.ac;
    if (!ac || !audio.buses) return;      // se reintenta en update()
    // Chrome no entrega audio de WebRTC a WebAudio si el stream no está también en un <audio> (silenciado).
    const el = new Audio();
    el.muted = true;
    el.srcObject = p.stream;
    el.play().catch(() => {});
    p.el = el;
    const src = ac.createMediaStreamSource(p.stream);
    const panner = ac.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'linear';
    panner.refDistance = 2;
    panner.maxDistance = MAX_DIST;
    panner.rolloffFactor = 1;
    const gain = ac.createGain();
    gain.gain.value = 0;
    const an = ac.createAnalyser();
    an.fftSize = 512;
    src.connect(an);
    src.connect(panner).connect(gain).connect(audio.buses.master);
    p.nodes = { src, panner, gain, an };
  }

  _requestMic() {
    if (this.micState !== 'idle') return;
    if (!this.supported) { this.micState = 'unsupported'; this.ctx.bus.emit('voice:error', { reason: 'unsupported' }); return; }
    this.micState = 'pending';
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false })
      .then((stream) => {
        if (!this.active) { for (const t of stream.getTracks()) t.stop(); this.micState = 'idle'; return; }
        this.stream = stream;
        this.track = stream.getAudioTracks()[0] || null;
        if (this.track) this.track.enabled = false;
        for (const p of this.peers.values()) if (p.sender) p.sender.replaceTrack(this.track).catch(() => {});
        this.micState = 'ok';
      })
      .catch((err) => {
        console.warn('[voz] micrófono', err);
        this.micState = 'denied';
        this.ctx.bus.emit('voice:error', { reason: 'denied' });
      });
  }

  update(dt) {
    if (!this.active) return;
    const { input, state, systems } = this.ctx;
    const pe = systems.player?.entity;
    const want = state.mode === 'playing' && input.isDown('KeyV') && !!pe?.alive;
    if (want && this.micState === 'idle') this._requestMic();
    this.talking = want && this.micState === 'ok';
    if (this.track && this.track.enabled !== this.talking) this.track.enabled = this.talking;

    const ac = systems.audio?.ac;
    if (!ac) return;
    const cam = this.ctx.camera.position;
    this._lvlAcc -= dt;
    const measure = this._lvlAcc <= 0;
    if (measure) { this._lvlAcc = 0.1; this.speakers.clear(); }
    for (const p of this.peers.values()) {
      if (!p.nodes) { if (p.stream) this._attach(p); continue; }
      const ent = this.net._entity(p.id);
      const { panner, gain, an } = p.nodes;
      let g = 0;
      if (ent && ent.alive) {
        const x = ent.position.x, y = ent.position.y + (ent.height || 1.7) * 0.92, z = ent.position.z;
        if (panner.positionX) { panner.positionX.value = x; panner.positionY.value = y; panner.positionZ.value = z; }
        else panner.setPosition(x, y, z);
        const d = Math.hypot(x - cam.x, y - cam.y, z - cam.z);
        g = d < MAX_DIST ? 1.6 : 0;
      }
      gain.gain.setTargetAtTime(g, ac.currentTime, 0.05);
      if (measure && g > 0) {
        if (!this._buf || this._buf.length !== an.fftSize) this._buf = new Float32Array(an.fftSize);
        an.getFloatTimeDomainData(this._buf);
        let s = 0;
        for (let i = 0; i < this._buf.length; i++) s += this._buf[i] * this._buf[i];
        p.level = Math.sqrt(s / this._buf.length);
        if (p.level > SPEAK_LEVEL) this.speakers.add(this.net._memberName(p.id));
      }
    }
  }
}
