// Ambiente: viento con ráfagas, batalla lejana (ráfagas y explosiones a cientos de metros,
// con retardo real por la velocidad del sonido) y fauna tenue cuando hay calma.
import { createNoise } from '../core/noise.js';
import { rnd, clamp, pick } from './SoundBuilder.js';

const INTENSITY = { loading: 0, menu: 0.55, playing: 1, paused: 0.3, ended: 0.35 };

export class Ambience {
  constructor(sys) {
    this.sys = sys;
    this.ac = sys.ac;
    this.out = sys.buses.amb;
    this.noise = createNoise(4242);
    this.time = 0;
    this.combat = 0;           // 0 = calma, 1 = combate intenso cerca
    this.started = false;
    this._windTimer = 0;
    this._nextBurst = rnd(2, 5);
    this._nextBoom = rnd(6, 14);
    this._nextBird = rnd(2, 6);
    this._nextInsect = rnd(3, 8);
    this._pos = { x: 0, y: 0, z: 0 };
    this.nodes = [];
  }

  _loop(kind, rate) {
    const s = this.ac.createBufferSource();
    s.buffer = this.sys.buffers[kind];
    s.loop = true;
    s.playbackRate.value = rate;
    s.start(this.ac.currentTime + 0.05, Math.random() * s.buffer.duration * 0.9);
    this.nodes.push(s);
    return s;
  }

  _n(node) { this.nodes.push(node); return node; }

  start() {
    if (this.started) return;
    this.started = true;
    const ac = this.ac;
    const mk = (type, f, q) => { const n = this._n(ac.createBiquadFilter()); n.type = type; n.frequency.value = f; n.Q.value = q; return n; };
    const g = (v) => { const n = this._n(ac.createGain()); n.gain.value = v; return n; };
    const pan = (v) => { const n = this._n(ac.createStereoPanner ? ac.createStereoPanner() : ac.createGain()); if (n.pan) n.pan.value = v; return n; };

    // Dos capas de viento (izq./der.) desincronizadas para dar amplitud.
    this.windL = { f: mk('bandpass', 420, 0.55), g: g(0) };
    this.windR = { f: mk('bandpass', 560, 0.55), g: g(0) };
    this._loop('pink', 1).connect(this.windL.f); this.windL.f.connect(this.windL.g); this.windL.g.connect(pan(-0.7)).connect(this.out);
    this._loop('pink', 0.93).connect(this.windR.f); this.windR.f.connect(this.windR.g); this.windR.g.connect(pan(0.7)).connect(this.out);
    // Rumor grave del viento.
    this.rumble = { f: mk('lowpass', 140, 0.7), g: g(0) };
    this._loop('brown', 1).connect(this.rumble.f); this.rumble.f.connect(this.rumble.g); this.rumble.g.connect(this.out);
    // Silbido (resonancia estrecha) en las ráfagas fuertes.
    this.whistle = { f: mk('bandpass', 900, 9), g: g(0) };
    this._loop('pink', 1.07).connect(this.whistle.f); this.whistle.f.connect(this.whistle.g); this.whistle.g.connect(pan(0.2)).connect(this.out);
    // Hojas/hierba agitadas (agudos suaves).
    this.leaves = { f: mk('highpass', 3500, 0.5), g: g(0) };
    this._loop('white', 1).connect(this.leaves.f); this.leaves.f.connect(this.leaves.g); this.leaves.g.connect(pan(-0.2)).connect(this.out);
    // Lluvia: siseo ancho (gotas finas) + golpeteo medio + rumor grave, en estéreo.
    this.rainHiss = { f: mk('bandpass', 5200, 0.35), g: g(0) };
    this._loop('white', 0.97).connect(this.rainHiss.f); this.rainHiss.f.connect(this.rainHiss.g); this.rainHiss.g.connect(pan(0.35)).connect(this.out);
    this.rainPat = { f: mk('bandpass', 1500, 0.7), g: g(0) };
    this._loop('pink', 1.11).connect(this.rainPat.f); this.rainPat.f.connect(this.rainPat.g); this.rainPat.g.connect(pan(-0.35)).connect(this.out);
    this.rainLow = { f: mk('lowpass', 380, 0.6), g: g(0) };
    this._loop('brown', 1.04).connect(this.rainLow.f); this.rainLow.f.connect(this.rainLow.g); this.rainLow.g.connect(this.out);
  }

  notifyCombat(amount) { this.combat = Math.min(1, this.combat + amount); }

  _windStrength() {
    const w = this.sys.ctx.systems.world?.wind;
    const s = w && typeof w.strength === 'number' ? w.strength : 0.5;
    return clamp(s > 1.5 ? s / 10 : s, 0.15, 1);
  }

  update(dt, mode) {
    if (!this.started) return;
    this.time += dt;
    this.combat = Math.max(0, this.combat - dt * 0.06);
    const I = INTENSITY[mode] ?? 0.5;

    // Viento: se actualiza 5 veces por segundo con rampas suaves.
    this._windTimer -= dt;
    if (this._windTimer <= 0) {
      this._windTimer = 0.2;
      const now = this.ac.currentTime;
      const t = this.time;
      const base = this._windStrength();
      const n = this.noise.noise2D;
      const gust = clamp(0.55 + 0.45 * n(t * 0.13, 1.7) + 0.25 * n(t * 0.47, 9.1), 0, 1.4);
      const g = base * gust;
      const tau = 0.45;
      this.windL.g.gain.setTargetAtTime(0.16 * g, now, tau);
      this.windR.g.gain.setTargetAtTime(0.16 * g * (0.8 + 0.2 * n(t * 0.3, 4)), now, tau);
      this.windL.f.frequency.setTargetAtTime(300 + 500 * g, now, tau);
      this.windR.f.frequency.setTargetAtTime(380 + 560 * g, now, tau);
      this.rumble.g.gain.setTargetAtTime(0.22 * (0.4 + g), now, tau);
      const wh = Math.max(0, g - 0.6);
      this.whistle.g.gain.setTargetAtTime(0.06 * wh, now, tau);
      this.whistle.f.frequency.setTargetAtTime(700 + 900 * gust + 200 * n(t * 0.9, 2), now, 0.3);
      this.leaves.g.gain.setTargetAtTime(0.012 * g * g, now, tau);
      // Lluvia (más apagada bajo techo: el golpeteo sobre el tejado domina).
      const render = this.sys.ctx.systems.render;
      const rain = render?.look?.rain ? (mode === 'playing' || mode === 'paused' ? 1 : 0.6) : 0;
      const indoor = render?._indoor || 0;
      const rv = rain * (0.85 + 0.15 * n(t * 0.21, 6.3));
      this.rainHiss.g.gain.setTargetAtTime(0.09 * rv * (1 - 0.7 * indoor), now, 0.6);
      this.rainPat.g.gain.setTargetAtTime(0.07 * rv * (1 + 0.6 * indoor), now, 0.6);
      this.rainPat.f.frequency.setTargetAtTime(indoor > 0.4 ? 900 : 1500, now, 0.5);
      this.rainLow.g.gain.setTargetAtTime(0.12 * rv, now, 0.6);
    }

    if (I <= 0) return;
    const L = this.sys.listenerPos;

    // Batalla lejana: ráfagas de fusil / ametralladora a 220-750 m.
    this._nextBurst -= dt * I;
    if (this._nextBurst <= 0) {
      this._nextBurst = rnd(1.2, 5.5);
      const wclass = pick(['rifle', 'rifle', 'rifle', 'lmg', 'lmg', 'smg', 'sniper', 'pistol']);
      const auto = wclass === 'lmg' || wclass === 'smg' || (wclass === 'rifle' && Math.random() < 0.6);
      const shots = wclass === 'sniper' || wclass === 'pistol' ? 1 + ((Math.random() * 2) | 0) : auto ? 3 + ((Math.random() * 7) | 0) : 1 + ((Math.random() * 3) | 0);
      const gap = auto ? (wclass === 'lmg' ? rnd(0.075, 0.09) : rnd(0.085, 0.11)) : rnd(0.3, 0.7);
      this._place(L, 220, 750, -5, 25);
      this.sys.play('battleBurst', { position: this._pos, wclass, shots, gap, volume: rnd(0.45, 0.9) * (0.6 + 0.4 * I), priority: 1, occlusion: false });
    }

    // Explosiones / artillería lejana.
    this._nextBoom -= dt * I;
    if (this._nextBoom <= 0) {
      this._nextBoom = rnd(5, 18);
      this._place(L, 300, 950, -5, 10);
      const size = Math.random() < 0.35 ? 'large' : 'medium';
      this.sys.play('explosion', { position: this._pos, size, volume: rnd(0.5, 0.85), priority: 1, occlusion: false });
    }

    // Fauna: sólo con calma.
    const calm = Math.max(0, 1 - this.combat * 2.2);
    const look = this.sys.ctx.systems.render?.look;
    const night = !!look?.night, wet = !!look?.rain;
    if (calm > 0.05) {
      // Ni pájaros de noche ni con lluvia; de noche, más grillos.
      this._nextBird -= dt * calm * (night || wet ? 0 : 1);
      if (night && !wet) this._nextInsect -= dt * calm * 1.5;
      if (this._nextBird <= 0) {
        this._nextBird = rnd(3, 11);
        this._place(L, 15, 70, 3, 14);
        this.sys.play('bird', { position: this._pos, volume: rnd(0.4, 1) * calm, species: (Math.random() * 3) | 0 });
      }
      this._nextInsect -= dt * calm;
      if (this._nextInsect <= 0) {
        this._nextInsect = rnd(4, 12);
        this._place(L, 6, 25, -1, 0.5);
        this.sys.play('insect', { position: this._pos, volume: rnd(0.4, 1) * calm });
      }
    }
  }

  /** Coloca this._pos a una distancia y altura aleatorias alrededor del oyente. */
  _place(L, rMin, rMax, yMin, yMax) {
    const a = Math.random() * Math.PI * 2;
    const r = rnd(rMin, rMax);
    this._pos.x = L.x + Math.cos(a) * r;
    this._pos.z = L.z + Math.sin(a) * r;
    this._pos.y = L.y + rnd(yMin, yMax);
    return this._pos;
  }

  dispose() {
    for (const n of this.nodes) {
      try { if (n.stop) n.stop(); } catch { /* ignorar */ }
      try { n.disconnect(); } catch { /* ignorar */ }
    }
    this.nodes.length = 0;
    this.started = false;
  }
}
