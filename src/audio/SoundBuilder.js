// Ayudante para construir el grafo de un sonido sintetizado. Cada reproducción crea un
// SoundBuilder; todos los nodos que crea quedan registrados para desconectarlos al terminar
// (o al ser robada la voz), evitando fugas de memoria.

export const rnd = (a, b) => a + Math.random() * (b - a);
export const pick = (arr) => arr[(Math.random() * arr.length) | 0];
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/**
 * Envolvente percusiva sobre un AudioParam: 0 → pico (lineal en `a`) → caída exponencial
 * (≈ -40 dB al cabo de `d` segundos).
 */
export function envPerc(param, t, a, peak, d) {
  param.setValueAtTime(0, t);
  param.linearRampToValueAtTime(peak, t + Math.max(0.0005, a));
  param.setTargetAtTime(0, t + Math.max(0.0005, a), Math.max(0.002, d / 4.6));
}

export class SoundBuilder {
  /**
   * @param {AudioContext} ac
   * @param {object} buffers  ver buffers.js
   * @param {AudioNode} dest  entrada de la voz
   */
  constructor(ac, buffers, dest) {
    this.ac = ac;
    this.B = buffers;
    this.nodes = [];
    this.sources = [];
    this.end = 0;
    this.head = ac.createGain();
    this.head.connect(dest);
    this.nodes.push(this.head);
  }

  _n(node) { this.nodes.push(node); return node; }
  _src(src, endT) { this.sources.push(src); this.nodes.push(src); if (endT > this.end) this.end = endT; return src; }
  extend(t) { if (t > this.end) this.end = t; }

  gain(v = 1) { const g = this.ac.createGain(); g.gain.value = v; return this._n(g); }

  filter(type, freq, Q = 0.707, gainDb = 0) {
    const f = this.ac.createBiquadFilter();
    f.type = type;
    f.frequency.value = clamp(freq, 10, 22000);
    f.Q.value = Q;
    if (gainDb) f.gain.value = gainDb;
    return this._n(f);
  }

  shaper(curve) {
    const s = this.ac.createWaveShaper();
    s.curve = curve;
    s.oversample = 'none';
    return this._n(s);
  }

  delay(time, max = 1) {
    const d = this.ac.createDelay(max);
    d.delayTime.value = time;
    return this._n(d);
  }

  stereo(pan) {
    if (!this.ac.createStereoPanner) return this.gain(1);
    const p = this.ac.createStereoPanner();
    p.pan.value = clamp(pan, -1, 1);
    return this._n(p);
  }

  osc(type, freq, t, dur) {
    const o = this.ac.createOscillator();
    o.type = type;
    o.frequency.value = clamp(freq, 1, 20000);
    o.start(t);
    o.stop(t + dur);
    return this._src(o, t + dur);
  }

  /** Fuente de ruido precalculado. `kind`: white | pink | brown | crackle | grains | debris. */
  noise(kind, t, dur, rate = 1) {
    const s = this.ac.createBufferSource();
    const buf = this.B[kind] || this.B.white;
    s.buffer = buf;
    s.playbackRate.value = rate;
    const need = dur * rate;
    let offset = 0;
    if (need < buf.duration - 0.02) offset = Math.random() * (buf.duration - need - 0.01);
    else s.loop = true;
    s.start(t, offset);
    s.stop(t + dur);
    return this._src(s, t + dur);
  }

  /** Conecta en cadena y devuelve el último nodo. */
  chain(...nodes) {
    for (let i = 0; i < nodes.length - 1; i++) nodes[i].connect(nodes[i + 1]);
    return nodes[nodes.length - 1];
  }

  /** Ganancia con envolvente percusiva. */
  perc(t, a, peak, d) {
    const g = this.gain(0);
    envPerc(g.gain, t, a, peak, d);
    this.extend(t + a + d);
    return g;
  }

  /** Ganancia con envolvente trapezoidal (ataque lineal, meseta, caída exponencial). */
  swell(t, a, hold, peak, d) {
    const g = this.gain(0);
    const p = g.gain;
    p.setValueAtTime(0, t);
    p.linearRampToValueAtTime(peak, t + a);
    p.setValueAtTime(peak, t + a + hold);
    p.setTargetAtTime(0, t + a + hold, Math.max(0.005, d / 4.6));
    this.extend(t + a + hold + d);
    return g;
  }

  /** Atajo: ruido → filtro → envolvente → destino. */
  burst(out, kind, t, { type = 'bandpass', freq = 1000, Q = 1, a = 0.001, peak = 1, d = 0.05, rate = 1, sweepTo = 0, sweepTime = 0 } = {}) {
    const src = this.noise(kind, t, a + d + 0.02, rate);
    const f = this.filter(type, freq, Q);
    if (sweepTo) {
      f.frequency.setValueAtTime(clamp(freq, 10, 22000), t);
      f.frequency.exponentialRampToValueAtTime(clamp(sweepTo, 10, 22000), t + (sweepTime || d));
    }
    const g = this.perc(t, a, peak, d);
    this.chain(src, f, g, out);
    return g;
  }

  /** Atajo: oscilador con barrido de tono y envolvente percusiva. */
  tone(out, t, { type = 'sine', f0 = 440, f1 = 0, glide = 0.05, a = 0.001, peak = 1, d = 0.1 } = {}) {
    const o = this.osc(type, f0, t, a + d + 0.02);
    if (f1) {
      o.frequency.setValueAtTime(clamp(f0, 1, 20000), t);
      o.frequency.exponentialRampToValueAtTime(clamp(f1, 1, 20000), t + glide);
    }
    const g = this.perc(t, a, peak, d);
    this.chain(o, g, out);
    return o;
  }

  /** Parciales inarmónicas (metal que resuena). */
  ring(out, t, base, ratios, { peak = 0.3, d = 0.3, spread = 0.02 } = {}) {
    for (let i = 0; i < ratios.length; i++) {
      const f = base * ratios[i] * (1 + rnd(-spread, spread));
      if (f > 18000) continue;
      this.tone(out, t, { f0: f, peak: peak / (1 + i * 0.6), d: d * rnd(0.6, 1.1) / (1 + i * 0.25) });
    }
  }

  /** Corta el sonido rápidamente (voz robada). */
  kill(now) {
    try {
      const g = this.head.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(0, now + 0.03);
    } catch { /* ignorar */ }
    for (const s of this.sources) { try { s.stop(now + 0.04); } catch { /* ya parado */ } }
    this.end = Math.min(this.end, now + 0.05);
  }

  dispose() {
    for (const n of this.nodes) { try { n.disconnect(); } catch { /* ignorar */ } }
    this.nodes.length = 0;
    this.sources.length = 0;
  }
}
