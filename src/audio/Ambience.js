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
    this._nextThump = rnd(3, 8);
    this._pos = { x: 0, y: 0, z: 0 };
    this.nodes = [];
    this.planes = [null, null, null];  // motores de los 3 aviones más cercanos (ver effects/Battlefield.js `audible`)
    this.dying = [];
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
    // Retumbar de la artillería lejana: capa grave y continua que crece en las andanadas.
    this.thunder = { f: mk('lowpass', 110, 0.8), g: g(0) };
    this._loop('brown', 0.86).connect(this.thunder.f); this.thunder.f.connect(this.thunder.g); this.thunder.g.connect(this.out);
    this.thunderHi = { f: mk('bandpass', 260, 0.9), g: g(0) };
    this._loop('pink', 0.7).connect(this.thunderHi.f); this.thunderHi.f.connect(this.thunderHi.g); this.thunderHi.g.connect(pan(0.15)).connect(this.out);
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
      this._windTimer = 0.2; this._tick = true;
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

    // Batalla de fondo: el retumbar sube con las andanadas y de noche se oye más
    const battle = this.sys.ctx.systems.effects?.ambient?.battle;
    const inten = battle ? battle.intensity : 0.25;
    if (this._tick) {
      this._tick = false;
      const nowT = this.ac.currentTime, night = this.sys.ctx.systems.render?.look?.night ? 1.25 : 1;
      const base = (0.035 + 0.12 * inten) * night * clamp(I, 0, 1);
      this.thunder.g.gain.setTargetAtTime(base * (0.75 + 0.25 * this.noise.noise2D(this.time * 0.35, 3.3)), nowT, 0.5);
      this.thunder.f.frequency.setTargetAtTime(80 + 90 * inten, nowT, 0.6);
      this.thunderHi.g.gain.setTargetAtTime(base * 0.28 * (0.5 + 0.5 * this.noise.noise2D(this.time * 1.1, 8.1)), nowT, 0.3);
    }
    this._updatePlane(dt, mode);

    if (I <= 0) return;
    const L = this.sys.listenerPos;

    // Golpes sordos de cañones lejanos (amortiguados, a más de un kilómetro)
    this._nextThump -= dt * I * (0.6 + 1.4 * inten);
    if (this._nextThump <= 0) {
      this._nextThump = rnd(3, 9);
      this._place(L, 1000, 1700, 5, 40);
      this.sys.play('explosion', { position: this._pos, size: 'medium', volume: rnd(0.25, 0.5), pitch: rnd(0.6, 0.85), priority: 1, occlusion: false });
    }

    // Batalla lejana: ráfagas de fusil / ametralladora a 220-750 m.
    this._nextBurst -= dt * I;
    if (this._nextBurst <= 0) {
      this._nextBurst = rnd(1.2, 5.5) / (0.8 + 0.8 * inten);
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

  /** Motor del avión visible: bombardero (hélices graves) o caza (silbido de turbina), con Doppler y panorámica 3D. */
  _updatePlane(dt, mode) {
    const aud = this.sys.ctx.systems.effects?.ambient?.battle?.audible;
    const live = !!aud && (mode === 'playing' || mode === 'menu');
    const now = this.ac.currentTime;
    // voces que se apagan (cambio de tipo o avión que se va): se liberan cuando termina el fundido
    for (let i = this.dying.length - 1; i >= 0; i--) if (now > this.dying[i].endAt) { this._killVoice(this.dying[i]); this.dying.splice(i, 1); }
    for (let j = 0; j < 3; j++) {
      const a = live ? aud[j] : null;
      let pl = this.planes[j];
      const on = !!a && a.on;
      if (pl && (!on || a.kind !== pl.kind)) {
        pl.out.gain.setTargetAtTime(0, now, 0.5); pl.endAt = now + 2.5;
        this.dying.push(pl); this.planes[j] = pl = null;
      }
      if (!on) continue;
      if (!pl) pl = this.planes[j] = this._startPlane(a.kind);
      const L = this.sys.listenerPos, p = a.pos, v = a.vel;
      const dx = p.x - L.x, dy = p.y - L.y, dz = p.z - L.z, d = Math.max(1, Math.hypot(dx, dy, dz));
      const pan = pl.pan;
      if (pan.positionX) { pan.positionX.value = p.x; pan.positionY.value = p.y; pan.positionZ.value = p.z; } else if (pan.setPosition) pan.setPosition(p.x, p.y, p.z);
      // Doppler: velocidad radial (positiva si se aleja); un avión tocado suena más agudo y forzado
      const vr = (v.x * dx + v.y * dy + v.z * dz) / d;
      const dop = (343 / (343 + clamp(vr, -240, 240))) * a.pitch;
      for (const o of pl.oscs) o.osc.frequency.setTargetAtTime(o.f0 * dop, now, 0.12);
      pl.noiseF.frequency.setTargetAtTime(pl.nf0 * dop, now, 0.15);
      pl.out.gain.setTargetAtTime(pl.level * a.fade, now, 0.25);
    }
  }

  _startPlane(kind) {
    const ac = this.ac, fighter = kind === 'fighter';
    const out = ac.createGain(); out.gain.value = 0;
    const pan = ac.createPanner();
    pan.panningModel = 'HRTF'; pan.distanceModel = 'inverse'; pan.refDistance = fighter ? 140 : 110; pan.rolloffFactor = 1; pan.maxDistance = 6000;
    out.connect(pan); pan.connect(this.out);
    const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = fighter ? 2400 : 620; lp.Q.value = 0.7; lp.connect(out);
    const oscs = [];
    const mkOsc = (type, f0, g) => {
      const osc = ac.createOscillator(); osc.type = type; osc.frequency.value = f0;
      const gn = ac.createGain(); gn.gain.value = g; osc.connect(gn); gn.connect(lp); osc.start();
      oscs.push({ osc, f0 });
    };
    if (fighter) { mkOsc('sawtooth', 190, 0.18); mkOsc('sawtooth', 197, 0.12); mkOsc('triangle', 1250, 0.05); }
    else { mkOsc('sawtooth', 74, 0.3); mkOsc('sawtooth', 76.2, 0.26); mkOsc('square', 37, 0.14); }
    const nf = ac.createBiquadFilter(); nf.type = 'bandpass'; nf.Q.value = fighter ? 0.7 : 0.9; const nf0 = fighter ? 1100 : 180; nf.frequency.value = nf0;
    const src = ac.createBufferSource(); src.buffer = this.sys.buffers[fighter ? 'white' : 'brown']; src.loop = true; src.start();
    const ng = ac.createGain(); ng.gain.value = fighter ? 0.5 : 0.9; src.connect(nf); nf.connect(ng); ng.connect(out);
    return { kind, out, pan, oscs, noiseF: nf, nf0, src, level: fighter ? 0.3 : 0.38, endAt: 0, parts: [lp, nf, ng] };
  }

  _killVoice(pl) {
    for (const o of pl.oscs) { try { o.osc.stop(); o.osc.disconnect(); } catch { /* ignorar */ } }
    try { pl.src.stop(); pl.src.disconnect(); } catch { /* ignorar */ }
    for (const n of [...pl.parts, pl.out, pl.pan]) { try { n.disconnect(); } catch { /* ignorar */ } }
  }

  _stopPlane() {
    for (let j = 0; j < 3; j++) if (this.planes[j]) { this._killVoice(this.planes[j]); this.planes[j] = null; }
    for (const pl of this.dying) this._killVoice(pl);
    this.dying.length = 0;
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
    this._stopPlane();
    for (const n of this.nodes) {
      try { if (n.stop) n.stop(); } catch { /* ignorar */ }
      try { n.disconnect(); } catch { /* ignorar */ }
    }
    this.nodes.length = 0;
    this.started = false;
  }
}
