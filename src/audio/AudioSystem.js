// Agente 7 — Audio. Paisaje sonoro bélico 100 % sintetizado con Web Audio API.
//
// Grafo maestro:
//   voces (pool 3D HRTF / 2D) ─┬─────────────────────────────→ sfxBus ─┐
//                               ├→ reverbIn → Convolver(exterior) ─────→ ┤
//                               └→ echoIn   → Convolver(slapback) ─────→ ┤
//   ambiente (viento) → ambMix ─────────────────────────────────────────→ ┤
//                                         sfxBus → deafFilter → deafGain → sfxVol ─┐
//   tinnitus ──────────────────────────────────────────────────────────→ sfxVol    ├→ master → compresor → limitador → destino
//   música → musicMix → musicVol ─────────────────────────────────────────────────┘
//
// API pública (ARCHITECTURE.md §6.7):
//   play(name, {position, volume, pitch, ...}) → id de voz | null
//   unlock(), deafen(amount, duration), tinnitus(amount, duration), stopAll(), setMuted(bool)
//   ready (getter), context (getter), stats() → {voices3D, voices2D}
import * as THREE from 'three';
import { createBuffers } from './buffers.js';
import { RECIPES } from './recipes.js';
import { VoicePool } from './VoicePool.js';
import { SoundBuilder, rnd, clamp, smooth } from './SoundBuilder.js';
import { weaponClass } from './sfxWeapons.js';
import { Ambience } from './Ambience.js';
import { Music } from './Music.js';
import { VoiceLines, CALLOUT_CATEGORY } from './VoiceLines.js';

const SPEED_OF_SOUND = 343;
const MODE_MIX = {
  loading: { music: 0.0, amb: 0.0 },
  menu: { music: 1.0, amb: 0.5 },
  playing: { music: 0.16, amb: 1.0 },
  paused: { music: 0.55, amb: 0.35 },
  ended: { music: 0.9, amb: 0.45 },
};
const POOL_3D = { low: 18, medium: 26, high: 34, ultra: 42 };
const SIZE_K = { small: 0.7, medium: 1, large: 1.25 };
const URGENT_RE = /granad|grenade|contact|enemig|enemy|fuego|fire|cubr|cover|baja|down|retir|flanc|flank|cuidado|alert/i;

export default class AudioSystem {
  constructor(ctx) {
    this.ctx = ctx;
    this.ac = null;
    this.buffers = null;
    this.buses = null;
    this.pool3D = null;
    this.pool2D = null;
    this.ambience = null;
    this.music = null;
    this.muted = false;

    this.listenerPos = new THREE.Vector3();
    this._right = new THREE.Vector3(1, 0, 0);
    this._fwd = new THREE.Vector3(0, 0, -1);
    this._up = new THREE.Vector3(0, 1, 0);
    this._va = new THREE.Vector3();
    this._vb = new THREE.Vector3();

    this._frameCounts = Object.create(null);
    this._losBudget = 4;
    this._losCache = new WeakMap();
    this._mode = null;
    this._deafUntil = 0;
    this._deafAmt = 0;
    this._deafDur = 1;
    this._tin = null;
    this._nextBeat = 0;
    this._lastHitmarker = 0;
    this._lastCallout = 0;
    this._lastHurt = 0;
    this._stepSide = 1;
    this._playerSurface = 'grass';
    this._unsubs = [];
    this._domHandlers = [];
  }

  // ── Ciclo de vida ───────────────────────────────────────────────────────────────────

  async init() {
    const { bus } = this.ctx;
    const on = (evt, fn) => this._unsubs.push(bus.on(evt, fn));

    // Desbloqueo del AudioContext con el primer gesto.
    const gesture = () => this.unlock();
    this._addDom(window, 'pointerdown', gesture, true);
    this._addDom(window, 'keydown', gesture, true);
    this._addDom(document, 'visibilitychange', () => {
      if (!this.ac) return;
      if (document.hidden) this.ac.suspend().catch(() => {});
      else this.ac.resume().catch(() => {});
    }, false);

    on('input:pointerlock', (e) => { if (e && e.locked) this.unlock(); });
    on('game:matchStart', () => this._onMatchStart());
    on('game:matchEnd', (e) => this._onMatchEnd(e || {}));
    on('game:mode', (e) => this._applyMode(e?.mode || this.ctx.state.mode));
    on('config:changed', (e) => this._onConfig(e || {}));

    on('weapon:fire', (e) => this._onFire(e));
    on('weapon:reload', (e) => this._onReload(e));
    on('weapon:switch', () => this.play('switch'));
    on('weapon:dryfire', () => this.play('dryfire'));
    on('bullet:impact', (e) => this._onImpact(e));
    on('bullet:flyby', (e) => this._onFlyby(e));
    on('grenade:throw', (e) => this._onGrenadeThrow(e));
    on('grenade:bounce', (e) => this._onGrenadeBounce(e)); // extensión opcional (ver informe)
    on('explosion', (e) => this._onExplosion(e));
    on('destructible:destroyed', (e) => this._onDestroyed(e));
    on('effects:distantArtillery', (e) => this._onDistantArtillery(e));
    on('artillery:incoming', (e) => this._onArtilleryIncoming(e));
    on('effects:flak', (e) => { if (e?.position) this.play('explosion', { position: e.position, size: 'small', volume: 0.4, priority: 1, occlusion: false }); });
    on('artillery:whistle', (e) => { if (e?.position) this.play('shellWhistle', { position: e.position, eta: e.eta, force: true }); });

    on('player:step', (e) => this._onStep(e));
    on('player:land', (e) => this._onLand(e));
    on('player:spawn', () => this._onSpawn());
    on('player:death', () => this._onDeath());

    on('entity:damaged', (e) => this._onDamaged(e));
    on('entity:killed', (e) => this._onKilled(e));
    on('flag:captured', (e) => this._onFlagCaptured(e));
    on('ai:callout', (e) => this._onCallout(e));
  }

  _addDom(target, evt, fn, capture) {
    target.addEventListener(evt, fn, { capture, passive: true });
    this._domHandlers.push([target, evt, fn, capture]);
  }

  /** Crea o reanuda el AudioContext. Seguro de llamar muchas veces. */
  unlock() {
    try {
      if (!this.ac) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        this.ac = new AC({ latencyHint: 'interactive' });
        this._build();
      }
      if (this.ac.state === 'suspended' && !document.hidden) this.ac.resume().catch(() => {});
    } catch (err) {
      console.warn('[audio] no se pudo iniciar el audio:', err);
    }
  }

  get ready() { return !!this.ac && this.ac.state === 'running'; }
  get context() { return this.ac; }

  _build() {
    const ac = this.ac;
    this.buffers = createBuffers(ac);
    const G = (v = 1) => { const g = ac.createGain(); g.gain.value = v; return g; };

    const master = G(this.ctx.config.masterVolume ?? 0.8);
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 10; comp.ratio.value = 4;
    comp.attack.value = 0.003; comp.release.value = 0.25;
    const limiter = ac.createDynamicsCompressor();
    limiter.threshold.value = -1.5; limiter.knee.value = 0; limiter.ratio.value = 20;
    limiter.attack.value = 0.001; limiter.release.value = 0.08;
    master.connect(comp); comp.connect(limiter); limiter.connect(ac.destination);

    const sfxVol = G(this.ctx.config.sfxVolume ?? 1);
    sfxVol.connect(master);
    const deafGain = G(1);
    deafGain.connect(sfxVol);
    const deafFilter = ac.createBiquadFilter();
    deafFilter.type = 'lowpass'; deafFilter.frequency.value = 20000; deafFilter.Q.value = 0.8;
    deafFilter.connect(deafGain);
    const sfx = G(0.5);
    sfx.connect(deafFilter);

    const reverbIn = G(1);
    const reverb = ac.createConvolver();
    reverb.buffer = this.buffers.irOutdoor;
    const reverbRet = G(0.55);
    reverbIn.connect(reverb); reverb.connect(reverbRet); reverbRet.connect(sfx);
    // Acústica interior: habitación (casas) y nave (catedral). Se mezclan según dónde está el oyente.
    const room = ac.createConvolver();
    room.buffer = this.buffers.irRoom;
    const roomRet = G(0);
    reverbIn.connect(room); room.connect(roomRet); roomRet.connect(sfx);
    const hall = ac.createConvolver();
    hall.buffer = this.buffers.irHall;
    const hallRet = G(0);
    reverbIn.connect(hall); hall.connect(hallRet); hallRet.connect(sfx);

    const echoIn = G(1);
    const echo = ac.createConvolver();
    echo.buffer = this.buffers.irEcho;
    const echoHP = ac.createBiquadFilter();
    echoHP.type = 'highpass'; echoHP.frequency.value = 120;
    const echoRet = G(0.5);
    echoIn.connect(echo); echo.connect(echoHP); echoHP.connect(echoRet); echoRet.connect(sfx);

    const amb = G(1);
    const ambMix = G(0);
    // Dentro de un edificio el viento y la batalla lejana llegan apagados por los muros.
    const ambLP = ac.createBiquadFilter();
    ambLP.type = 'lowpass'; ambLP.frequency.value = 20000; ambLP.Q.value = 0.5;
    amb.connect(ambLP); ambLP.connect(ambMix); ambMix.connect(deafFilter);

    const tinnitus = G(1);
    tinnitus.connect(sfxVol);

    const musicVol = G((this.ctx.config.musicVolume ?? 0.4) * 0.7);
    musicVol.connect(master);
    const musicMix = G(0);
    musicMix.connect(musicVol);
    const music = G(0.5);
    music.connect(musicMix);

    this.buses = { master, comp, limiter, sfxVol, deafGain, deafFilter, sfx, reverbIn, reverbRet, roomRet, hallRet, echoIn, echoRet, amb, ambLP, ambMix, tinnitus, music, musicMix, musicVol };
    const dests = { sfx, reverb: reverbIn, echo: echoIn };
    const q = this.ctx.config.quality || 'high';
    const model = q === 'low' ? 'equalpower' : 'HRTF';
    this.pool3D = new VoicePool(ac, true, dests, POOL_3D[q] || 34, model);
    this.pool2D = new VoicePool(ac, false, dests, 28);

    this.ambience = new Ambience(this);
    this.ambience.start();
    this.music = new Music(this);
    this.music.start();
    // Voces grabadas (si hay archivos en public/audio/voces)
    this.voices = new VoiceLines(this);
    this.voices.preload();
    this._mode = null;
    this._applyMode(this.ctx.state.mode);
  }

  update(dt) {
    const ac = this.ac;
    if (!ac) return;
    const fc = this._frameCounts;
    for (const k in fc) fc[k] = 0;
    this._losBudget = 4;
    if (ac.state !== 'running') return;
    const now = ac.currentTime;

    this._syncListener(now, dt);
    this.pool3D.collect(now);
    this.pool2D.collect(now);

    const mode = this.ctx.state.mode;
    if (mode !== this._mode) this._applyMode(mode);

    this._updateHeartbeat(now, mode);
    if (this.voices && mode === 'playing') {
      const g = this.ctx.systems.game;
      if (g?.matchActive) this.voices.checkTickets(g.tickets, this.ctx.config.ticketsPerTeam, this.ctx.systems.player?.entity?.team || 'blue');
    }
    if (this._tin && now > this._tin.b.end + 0.1) { this._tin.b.dispose(); this._tin = null; }

    this._acTimer = (this._acTimer || 0) - dt;
    if (this._acTimer <= 0) { this._acTimer = 0.25; this._updateAcoustics(now); }

    this.ambience.update(dt, mode);
    this.music.update(dt);
  }

  /**
   * Detecta si el oyente está a cubierto (techo encima + muros alrededor) y mezcla la reverberación:
   * exterior abierto, habitación o nave grande. Dentro, el ambiente exterior suena apagado.
   */
  _updateAcoustics(now) {
    const physics = this.ctx.physics;
    const B = this.buses;
    if (!physics || !B) return;
    const L = this.listenerPos;
    let env = 'out', size = 0;
    try {
      const ceil = physics.getCeilingHeight(L.x, L.z, L.y + 0.1, 0.2);
      const hRoof = ceil - L.y;
      if (hRoof < 22) {
        const o = this._va.set(L.x, L.y, L.z);
        let hits = 0, sum = 0;
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          this._vb.set(Math.cos(a), 0, Math.sin(a));
          const h = physics.raycast(o, this._vb, 30, { terrain: false, entities: false });
          if (h) { hits++; sum += h.distance; }
        }
        if (hits >= 5) {
          size = sum / hits;
          env = hRoof > 7 || size > 9 ? 'hall' : 'room';
        }
      }
    } catch { env = 'out'; }
    if (env === this._acEnv) return;
    this._acEnv = env;
    const tau = 0.35;
    B.reverbRet.gain.setTargetAtTime(env === 'out' ? 0.55 : 0.12, now, tau);
    B.roomRet.gain.setTargetAtTime(env === 'room' ? 0.75 : 0, now, tau);
    B.hallRet.gain.setTargetAtTime(env === 'hall' ? 0.85 : 0, now, tau);
    B.echoRet.gain.setTargetAtTime(env === 'out' ? 0.5 : 0.18, now, tau);
    B.ambLP.frequency.setTargetAtTime(env === 'out' ? 20000 : env === 'room' ? 700 : 1100, now, tau);
  }

  /** 'out' | 'room' | 'hall' */
  get acousticEnv() { return this._acEnv || 'out'; }

  _syncListener(now, dt) {
    const cam = this.ctx.camera;
    if (!cam) return;
    cam.updateMatrixWorld();
    const e = cam.matrixWorld.elements;
    this.listenerPos.set(e[12], e[13], e[14]);
    this._right.set(e[0], e[1], e[2]).normalize();
    this._up.set(e[4], e[5], e[6]).normalize();
    this._fwd.set(-e[8], -e[9], -e[10]).normalize();
    const L = this.ac.listener;
    const p = this.listenerPos, f = this._fwd, u = this._up;
    if (L.positionX) {
      const t = now + Math.min(dt, 0.05);
      L.positionX.linearRampToValueAtTime(p.x, t);
      L.positionY.linearRampToValueAtTime(p.y, t);
      L.positionZ.linearRampToValueAtTime(p.z, t);
      L.forwardX.linearRampToValueAtTime(f.x, t);
      L.forwardY.linearRampToValueAtTime(f.y, t);
      L.forwardZ.linearRampToValueAtTime(f.z, t);
      L.upX.linearRampToValueAtTime(u.x, t);
      L.upY.linearRampToValueAtTime(u.y, t);
      L.upZ.linearRampToValueAtTime(u.z, t);
    } else {
      L.setPosition(p.x, p.y, p.z);
      L.setOrientation(f.x, f.y, f.z, u.x, u.y, u.z);
    }
  }

  // ── Reproducción genérica ───────────────────────────────────────────────────────────

  /**
   * Reproduce un sonido sintetizado.
   * @param {string} name  ver recipes.js (gunshot, explosion, impact, step, hitmarker, uiClick...)
   * @param {object} opts
   *   position  Vector3 / {x,y,z}: sonido 3D (HRTF + distancia + retardo + oclusión). Sin ella: 2D.
   *   volume    multiplicador (1)       pitch    multiplicador de tono (1)
   *   pan       paneo -1..1 en 2D       at       retraso extra en segundos
   *   priority  0..10                   delay    false = sin retardo por velocidad del sonido
   *   occlusion false = no comprobar    owner    entidad que lo origina (caché de oclusión)
   *   lowpass   corte extra (Hz)        reverbMul / echoMul  multiplicadores de envío
   *   ...y parámetros propios de cada receta (surface, size, wclass, isPlayer, headshot...).
   * @returns {number|null} id de voz o null si no sonó.
   */
  play(name, opts = {}) {
    const ac = this.ac;
    if (!ac || ac.state !== 'running' || this.muted) return null;
    const r = RECIPES[name];
    if (!r) return null;
    const fc = this._frameCounts;
    const c = fc[name] || 0;
    if (c >= r.perFrame && !opts.force) return null;
    fc[name] = c + 1;

    const pos = opts.position;
    const spatial = !!pos && opts.spatial !== false;
    let dist = 0;
    if (spatial) {
      const L = this.listenerPos;
      const dx = pos.x - L.x, dy = pos.y - L.y, dz = pos.z - L.z;
      dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (dist > (opts.maxDistance ?? r.max)) return null;
    }
    const pri = opts.priority ?? r.pri;
    const pool = spatial ? this.pool3D : this.pool2D;
    const now = ac.currentTime;
    const v = pool.acquire(pri, now);
    if (!v) return null;

    const delay = spatial && opts.delay !== false && dist > 5 ? dist / SPEED_OF_SOUND : 0;
    const t0 = now + 0.008 + delay + Math.max(0, opts.at || 0);

    let cutoff = 20000, outGain = 1, rev, echo;
    if (spatial) {
      const ref = opts.refDistance ?? r.ref;
      v.panner.refDistance = ref;
      v.panner.rolloffFactor = r.rolloff ?? 1;
      v.setPosition(pos.x, pos.y, pos.z);
      // Absorción del aire: los agudos se pierden con la distancia.
      cutoff = Math.min(20000, 22000 / (1 + dist / 45));
      if (r.occl && opts.occlusion !== false && dist > 3 && this._occluded(pos, opts.owner, dist, now)) {
        cutoff = Math.max(300, cutoff * 0.14);
        outGain = 0.5;
      }
      const gDir = ref / (ref + Math.max(0, dist - ref));
      const sg = Math.sqrt(gDir);
      rev = r.reverb * sg * (opts.reverbMul ?? 1);
      echo = r.echo * sg * smooth(20, 260, dist) * (opts.echoMul ?? 1);
    } else {
      v.setPan(clamp(opts.pan || 0, -1, 1));
      rev = r.reverb * (opts.reverbMul ?? 1);
      echo = r.echo * (opts.echoMul ?? 0.3);
    }
    if (opts.lowpass) cutoff = Math.min(cutoff, opts.lowpass);
    v.lp.frequency.value = cutoff;
    v.out.gain.value = outGain;
    v.revSend.gain.value = rev;
    v.echoSend.gain.value = echo;
    v.input.gain.value = r.vol * (opts.volume ?? 1);

    const b = pool.begin(v, this.buffers, name, pri, t0);
    const p = Object.assign({}, opts, { distance: dist, pitch: opts.pitch ?? 1 });
    try {
      r.fn(b, t0, b.head, p);
    } catch (err) {
      console.warn(`[audio] receta "${name}" falló:`, err);
      b.kill(now);
      v.endTime = now + 0.1;
      return null;
    }
    pool.commit(v, 0.12);
    return v.id;
  }

  /** Oclusión barata: physics.lineOfSight con presupuesto por frame y caché por fuente. */
  _occluded(pos, owner, dist, now) {
    const physics = this.ctx.physics;
    if (!physics || !physics.lineOfSight || dist > 450) return false;
    let cached = owner ? this._losCache.get(owner) : null;
    if (cached && now - cached.t < 0.4) return cached.occ;
    if (this._losBudget <= 0) return cached ? cached.occ : false;
    this._losBudget--;
    let occ = false;
    try {
      const from = this._va.set(pos.x, pos.y + 0.3, pos.z);
      occ = !physics.lineOfSight(from, this.listenerPos);
    } catch { occ = false; }
    if (owner) {
      if (!cached) { cached = { t: 0, occ: false }; this._losCache.set(owner, cached); }
      cached.t = now; cached.occ = occ;
    }
    return occ;
  }

  // ── Efectos de oído ─────────────────────────────────────────────────────────────────

  _deafLevel(now) {
    if (now >= this._deafUntil) return 0;
    return this._deafAmt * clamp((this._deafUntil - now) / this._deafDur, 0, 1);
  }

  /** Sordera temporal: paso bajo y atenuación sobre SFX + ambiente. amount 0..1. */
  deafen(amount, duration = 3, delay = 0) {
    if (!this.ac || amount <= 0.02) return;
    const now = this.ac.currentTime + Math.max(0, delay);
    amount = clamp(amount, 0, 1);
    if (amount < this._deafLevel(now)) return;
    this._deafAmt = amount; this._deafDur = duration; this._deafUntil = now + duration;
    const f = this.buses.deafFilter.frequency, g = this.buses.deafGain.gain;
    const target = 20000 * Math.pow(300 / 20000, amount);
    const hold = duration * 0.22, rec = duration * 0.78;
    f.cancelScheduledValues(now);
    f.setValueAtTime(Math.max(40, f.value), now);
    f.exponentialRampToValueAtTime(target, now + 0.03);
    f.setValueAtTime(target, now + 0.03 + hold);
    f.setTargetAtTime(20000, now + 0.03 + hold, rec / 3.5);
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(1 - 0.6 * amount, now + 0.03);
    g.setValueAtTime(1 - 0.6 * amount, now + 0.03 + hold);
    g.setTargetAtTime(1, now + 0.03 + hold, rec / 3.5);
  }

  /** Recupera el oído inmediatamente (reaparición). */
  clearDeafness(time = 0.3) {
    if (!this.ac) return;
    const now = this.ac.currentTime;
    this._deafUntil = 0; this._deafAmt = 0;
    const f = this.buses.deafFilter.frequency, g = this.buses.deafGain.gain;
    f.cancelScheduledValues(now); f.setValueAtTime(Math.max(40, f.value), now); f.exponentialRampToValueAtTime(20000, now + time);
    g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(1, now + time);
    if (this._tin) this._tin.b.kill(now);
  }

  /** Pitido de oídos. amount 0..1, duration en segundos. */
  tinnitus(amount, duration = 4, delay = 0) {
    if (!this.ac || this.ac.state !== 'running' || amount < 0.05) return;
    const now = this.ac.currentTime + Math.max(0, delay);
    if (this._tin && this._tin.b.end > now + 0.5 && this._tin.amount >= amount) return;
    if (this._tin) { this._tin.b.kill(this.ac.currentTime); this.pool2D.graveyard.push({ b: this._tin.b, at: this.ac.currentTime + 0.12 }); this._tin = null; }
    const b = new SoundBuilder(this.ac, this.buffers, this.buses.tinnitus);
    const f = rnd(3500, 4300);
    const peak = 0.035 + 0.09 * clamp(amount, 0, 1);
    const env = b.gain(0);
    env.gain.setValueAtTime(0, now);
    env.gain.linearRampToValueAtTime(peak, now + 0.06);
    env.gain.setValueAtTime(peak, now + duration * 0.15);
    env.gain.setTargetAtTime(0, now + duration * 0.15, duration * 0.22);
    env.connect(b.head);
    const o1 = b.osc('sine', f, now, duration + 0.3);
    const o2 = b.osc('sine', f * 1.0045, now, duration + 0.3);
    const g2 = b.gain(0.6);
    o1.connect(env); o2.connect(g2); g2.connect(env);
    // Banda estrecha de ruido para que no sea un seno "limpio".
    const n = b.noise('white', now, duration + 0.3);
    const bp = b.filter('bandpass', f * 0.98, 35);
    const ng = b.gain(0.6);
    b.chain(n, bp, ng, env);
    b.extend(now + duration + 0.3);
    this._tin = { b, amount };
  }

  setMuted(m) {
    this.muted = !!m;
    if (this.buses) this.buses.master.gain.setTargetAtTime(this.muted ? 0 : (this.ctx.config.masterVolume ?? 0.8), this.ac.currentTime, 0.05);
  }

  stopAll() {
    if (!this.ac) return;
    const now = this.ac.currentTime;
    this.pool3D.stopAll(now);
    this.pool2D.stopAll(now);
  }

  stats() {
    if (!this.ac) return { state: 'none', voices3D: 0, voices2D: 0 };
    return { state: this.ac.state, voices3D: this.pool3D.activeCount(), voices2D: this.pool2D.activeCount(), music: this.music.builders.length };
  }

  // ── Mezcla por modo y configuración ─────────────────────────────────────────────────

  _applyMode(mode) {
    this._mode = mode;
    if (!this.ac || !this.buses) return;
    const m = MODE_MIX[mode] || MODE_MIX.menu;
    const now = this.ac.currentTime;
    this.buses.musicMix.gain.setTargetAtTime(m.music, now, mode === 'playing' ? 1.2 : 0.8);
    this.buses.ambMix.gain.setTargetAtTime(m.amb, now, 0.8);
    if (this.music) this.music.setMode(mode === 'playing' || mode === 'paused' ? 'game' : mode === 'loading' ? 'off' : mode === 'ended' ? 'end' : 'menu');
  }

  _onConfig(e) {
    if (!this.ac || !this.buses) return;
    const cfg = this.ctx.config;
    const now = this.ac.currentTime;
    if (!this.muted) this.buses.master.gain.setTargetAtTime(cfg.masterVolume ?? 0.8, now, 0.05);
    this.buses.sfxVol.gain.setTargetAtTime(cfg.sfxVolume ?? 1, now, 0.05);
    this.buses.musicVol.gain.setTargetAtTime((cfg.musicVolume ?? 0.4) * 0.7, now, 0.05);
    if (e.key === 'quality') {
      const q = cfg.quality || 'high';
      this.pool3D.setLimit(POOL_3D[q] || 34);
      this.pool3D.setPanningModel(q === 'low' ? 'equalpower' : 'HRTF');
    }
  }

  _onMatchStart() {
    this.unlock();
    this.voices?.resetMatch();
    this.clearDeafness(0.2);
    this._applyMode('playing');
  }

  _onMatchEnd(e) {
    const win = e.winner === (this.ctx.systems.player?.entity?.team || 'blue');
    this.play(win ? 'matchWin' : 'matchLose', { force: true });
    this.voices?.narrator(win ? 'win' : 'lose');
  }

  _updateHeartbeat(now, mode) {
    if (mode !== 'playing') return;
    const pl = this.ctx.systems.player?.entity || this.ctx.entities?.player;
    if (!pl || !pl.alive || !pl.maxHealth) return;
    const ratio = pl.health / pl.maxHealth;
    if (ratio >= 0.3) return;
    if (now < this._nextBeat) return;
    const k = 1 - ratio / 0.3;
    this.play('heartbeat', { level: 0.45 + 0.55 * k });
    this._nextBeat = now + 60 / (72 + 48 * k);
  }

  // ── Manejadores de eventos ──────────────────────────────────────────────────────────

  _onFire(e) {
    if (!e) return;
    const cls = weaponClass(e.weapon);
    if (e.isPlayer) {
      this.play('gunshot', { wclass: cls, isPlayer: true, suppressed: !!e.suppressed, priority: 10, echoMul: 0.35, force: true });
      if (cls !== 'rocket' && cls !== 'grenade' && cls !== 'shotgun' && Math.random() < 0.75) {
        this.play('casing', { wclass: cls, surface: this._playerSurface, pan: rnd(0.2, 0.5) });
      } else if (cls === 'shotgun') {
        this.play('casing', { wclass: cls, surface: this._playerSurface, pan: 0.3, at: 0.35 });
      }
      this.ambience?.notifyCombat(0.12);
      return;
    }
    const pos = e.muzzlePosition || e.origin;
    if (!pos) return;
    const id = this.play('gunshot', { position: pos, wclass: cls, suppressed: !!e.suppressed, owner: e.owner });
    if (id != null && this.ambience) {
      const L = this.listenerPos;
      const d = Math.hypot(pos.x - L.x, pos.z - L.z);
      if (d < 120) this.ambience.notifyCombat(0.06 * (1 - d / 120) + 0.02);
    }
  }

  _onReload(e) {
    if (!e) return;
    const cls = weaponClass(e.weapon);
    if (e.isPlayer) {
      this.play('reload', { wclass: cls, duration: e.duration || 2.2, force: true });
    } else if (e.owner?.position) {
      const p = this._va.copy(e.owner.position); p.y += 1.1;
      this.play('reload', { position: p, wclass: cls, duration: e.duration || 2.2, volume: 0.6, owner: e.owner });
    }
  }

  _onImpact(e) {
    if (!e || !e.point) return;
    if (e.entity && e.entity.isPlayer) return; // lo cubre "hurt"
    const surface = e.entity ? 'flesh' : (e.surface || 'dirt');
    this.play('impact', { position: e.point, surface });
  }

  _onFlyby(e) {
    if (!e || !e.position) return;
    const L = this.listenerPos;
    const pos = e.position;
    const dist = Math.hypot(pos.x - L.x, pos.y - L.y, pos.z - L.z);
    if (dist > 12) return;
    const closeness = 1 - dist / 12;
    // Paneo inicial/final: puntos de la trayectoria 6 m antes y después del punto más cercano.
    const R = this._right;
    const tx = pos.x - L.x, ty = pos.y - L.y, tz = pos.z - L.z;
    const panOf = (x, y, z) => (x * R.x + y * R.y + z * R.z) / (Math.hypot(x, y, z) || 1);
    let pan0, pan1;
    const op = e.owner?.position;
    if (op) {
      let dx = pos.x - op.x, dy = pos.y - op.y, dz = pos.z - op.z;
      const k = 6 / (Math.hypot(dx, dy, dz) || 1);
      dx *= k; dy *= k; dz *= k;
      pan0 = panOf(tx - dx, ty - dy, tz - dz);
      pan1 = panOf(tx + dx, ty + dy, tz + dz);
    } else {
      pan0 = pan1 = panOf(tx, ty, tz);
    }
    this.play('flyby', { pan0: pan0 * 0.9, pan1: pan1 * 0.9, closeness });
  }

  _onGrenadeThrow(e) {
    if (!e) return;
    if (e.owner?.isPlayer) this.play('grenadeThrow', { isPlayer: true, force: true });
    else if (e.position) this.play('grenadeThrow', { position: e.position, isPlayer: false, owner: e.owner });
  }

  _onGrenadeBounce(e) {
    if (!e || !e.position) return;
    this.play('grenadeBounce', { position: e.position, speed: e.speed ?? e.impactSpeed ?? 5, surface: e.surface || 'dirt' });
  }

  _onExplosion(e) {
    if (!e || !e.position) return;
    const radius = e.radius || 6;
    const size = e.size || (radius > 9 ? 'large' : radius < 4 ? 'small' : 'medium');
    this.play('explosion', { position: e.position, size, force: true });
    const L = this.listenerPos;
    const p = e.position;
    const d = Math.hypot(p.x - L.x, p.y - L.y, p.z - L.z);
    if (this.ambience) this.ambience.notifyCombat(d < 300 ? 0.45 : 0.1);
    if (this._acEnv && this._acEnv !== 'out' && d < 45 && this.ctx.state.mode === 'playing') {
      this.play('creak', { level: clamp(1 - d / 45, 0.2, 1), at: d / SPEED_OF_SOUND + 0.08 });
    }
    const nearR = radius * 3 + 4;
    if (d < nearR && this.ctx.state.mode === 'playing') {
      const amt = clamp(Math.pow(1 - d / nearR, 1.2) * (SIZE_K[size] || 1), 0, 1);
      const delay = d / SPEED_OF_SOUND;
      this.deafen(amt * 0.95, 1.2 + 5 * amt, delay);
      this.tinnitus(amt, 2 + 6 * amt, delay);
    }
  }

  _onArtilleryIncoming(e) {
    if (!e || !e.position || this.ctx.state.mode !== 'playing') return;
    this.play('radioAlert', { force: true });
    // Narrador solo si la zona de impacto nos pilla cerca
    const L = this.listenerPos;
    if (Math.hypot(e.position.x - L.x, e.position.z - L.z) < (e.radius || 20) + 25) this.voices?.narrator('artillery');
    // De vez en cuando suena la sirena del campanario del pueblo
    const now = this.ac ? this.ac.currentTime : 0;
    if (now - (this._lastSiren || -1e9) > 150 && Math.random() < 0.6) {
      this._lastSiren = now;
      this.play('siren', { position: { x: 22, y: 30, z: -14 }, occlusion: false, level: 1, force: true });
    }
  }

  _onDistantArtillery(e) {
    // Cañonazo lejano solo visual de Effects: suena con el retardo y la atenuación de la distancia.
    if (!e || !e.position) return;
    this.play('explosion', { position: e.position, size: 'large', volume: 0.7 });
  }

  _onDestroyed(e) {
    if (!e || !e.position) return;
    const s = e.size;
    const vol = s ? Math.max(0.1, (s.x || 1) * (s.y || 1) * (s.z || 1)) : 4;
    const scale = clamp(Math.cbrt(vol) / 2.2, 0.4, 2.5);
    // Un boquete o un derrumbe rompe muchos bloques a la vez: un solo sonido por ráfaga y zona
    const now = performance.now(), last = this._lastCollapse;
    if (last && now - last.t < 140 && last.p.distanceToSquared(e.position) < 144) return;
    this._lastCollapse = { t: now, p: e.position.clone() };
    this.play('collapse', { position: e.position, material: e.material || 'concrete', scale, force: true });
  }

  _onStep(e) {
    if (!e) return;
    if (e.surface) this._playerSurface = e.surface;
    const speed = e.speed || 0;
    const level = e.crouched ? 0.28 : e.sprinting ? 0.85 : clamp(0.4 + speed * 0.04, 0.4, 0.7);
    this._stepSide = -this._stepSide;
    this.play('step', { surface: e.surface || this._playerSurface, sprinting: !!e.sprinting, crouched: !!e.crouched, level, pan: 0.1 * this._stepSide });
  }

  _onLand(e) {
    if (!e) return;
    if (e.surface) this._playerSurface = e.surface;
    if ((e.impactSpeed || 0) < 1.5) return;
    this.play('land', { surface: e.surface || this._playerSurface, impactSpeed: e.impactSpeed });
  }

  _onSpawn() {
    this.clearDeafness(0.4);
    this._nextBeat = 0;
    this.play('respawn');
  }

  _onDeath() {
    this.deafen(0.85, 4.5);
    this.play('hurt', { amount: 60, type: 'explosion', force: true, volume: 1.1 });
  }

  _onDamaged(e) {
    if (!e || !e.target) return;
    const now = this.ac ? this.ac.currentTime : 0;
    if (e.target.isPlayer) {
      if (now - this._lastHurt > 0.08) {
        this._lastHurt = now;
        this.play('hurt', { amount: e.amount || 20, type: e.type });
      }
      if ((e.amount || 0) >= 35 && e.type !== 'explosion') {
        this.deafen(clamp(e.amount / 120, 0.2, 0.5), 1.5);
        this.tinnitus(clamp(e.amount / 150, 0.15, 0.4), 2.5);
      }
      return;
    }
    const src = e.source;
    if (src && src.isPlayer && e.target !== src) {
      if (now - this._lastHitmarker < 0.045) return;
      this._lastHitmarker = now;
      this.play('hitmarker', { headshot: !!e.headshot });
    }
  }

  _onKilled(e) {
    if (!e) return;
    this._killCallout(e);
    if (e.killer && e.killer.isPlayer && e.victim !== e.killer) {
      this.play('kill', { headshot: !!e.headshot, at: 0.07, force: true });
    }
  }

  _onFlagCaptured(e) {
    if (!e) return;
    const mine = this.ctx.systems.player?.entity?.team || 'blue';
    if (e.team === mine) this.voices?.narrator('flagWon');
    else if (e.team && e.prevOwner === mine) this.voices?.narrator('flagLost');
    if (e.team === mine) this.play('flagCaptured', { force: true });
    else if (e.team) this.play('flagLost', { force: true, volume: e.prevOwner === mine ? 1 : 0.7 });
    else this.play('flagNeutral', { force: true });
  }

  /** "¡Hombre abajo!" / "¡Enemigo abatido!" por radio de un aliado cercano (si hay grabaciones). */
  _killCallout(e) {
    const V = this.voices, ac = this.ac;
    if (!V || !ac || !e.victim) return;
    const mine = this.ctx.systems.player?.entity?.team || 'blue';
    const now = ac.currentTime;
    if (now - this._lastCallout < 1.3) return;
    const L = this.listenerPos;
    const near = (p) => p && Math.hypot(p.x - L.x, p.z - L.z) < 90;
    const k = e.killer;
    if (e.victim.team === mine && !e.victim.isPlayer && near(e.victim.position) && Math.random() < 0.35) {
      if (V.soldier('baja_aliada', { soldier: { id: `ally${Math.floor(now / 20)}` }, radio: true })) this._lastCallout = now;
    } else if (k && !k.isPlayer && k.team === mine && e.victim.team !== mine && near(k.position) && Math.random() < 0.3) {
      if (V.soldier('baja_enemiga', { soldier: k, radio: true })) this._lastCallout = now;
    }
  }

  _onCallout(e) {
    if (!e || !e.soldier || !this.ac) return;
    const now = this.ac.currentTime;
    if (now - this._lastCallout < 1.3) return;
    const s = e.soldier;
    if (!s.position || s.alive === false) return;
    const L = this.listenerPos;
    const d = Math.hypot(s.position.x - L.x, s.position.z - L.z);
    const urgent = URGENT_RE.test(`${e.kind || ''} ${e.text || ''}`);
    const voicePitch = 95 + (hashId(s.id ?? s.name ?? 0) % 50);
    const mine = this.ctx.systems.player?.entity?.team || 'blue';
    let id = null;
    if (s.team === mine) {
      if (d > 160) return;
      if (this.voices?.soldier(CALLOUT_CATEGORY[e.kind], { soldier: s, radio: true })) { this._lastCallout = now; return; }
      id = this.play('callout', { radio: true, urgent, voicePitch, volume: 0.55 });
    } else {
      if (d > 70) return;
      const p = this._va.copy(s.position); p.y += 1.6;
      if (this.voices?.soldier(CALLOUT_CATEGORY[e.kind], { soldier: s, position: p })) { this._lastCallout = now; return; }
      id = this.play('callout', { position: p, radio: false, urgent, voicePitch, volume: 1, owner: s });
    }
    if (id != null) this._lastCallout = now;
  }

  dispose() {
    for (const u of this._unsubs) u();
    this._unsubs.length = 0;
    for (const [t, evt, fn, cap] of this._domHandlers) t.removeEventListener(evt, fn, { capture: cap });
    this._domHandlers.length = 0;
    if (this.ac) {
      this.ambience?.dispose();
      this.music?.dispose();
      this.ac.close().catch(() => {});
      this.ac = null;
    }
  }
}

function hashId(v) {
  const s = String(v);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
