// Voces grabadas (ElevenLabs) de public/audio/voces. Nombre: categoria_numero[_variante].mp3
// (p. ej. contacto_1.mp3, contacto_1_b.mp3). La lista la genera el plugin de Vite `virtual:voces`.
//
// - Soldados aliados: por radio (paso banda + saturación + chasquido de radio al empezar y al acabar).
// - Enemigos cercanos: en 3D en su cabeza, sin radio.
// - Narrador: limpio, centrado, para banderas, refuerzos, victoria/derrota y artillería.
// Si una categoría no tiene archivos, se devuelve false y AudioSystem usa la voz sintética de siempre.
// Cada soldado conserva su "variante" (a, b, c…) para que no cambie de voz entre frases.
import FILES from 'virtual:voces';

const BASE = `${import.meta.env.BASE_URL || '/'}audio/voces/`;

// Tipo de aviso de la IA (Brain → ai:callout) → categoría de archivo
export const CALLOUT_CATEGORY = {
  contact: 'contacto', reload: 'recarga', grenade: 'granada', flank: 'flanqueo',
  cover: 'cobertura', hit: 'herido', capture: 'capturando',
};

const NARRATOR = {
  flagWon: 'narrador_1', flagLost: 'narrador_2', lowUs: 'narrador_3', lowThem: 'narrador_4',
  win: 'narrador_5', lose: 'narrador_6', artillery: 'narrador_7',
};

function parse(file) {
  const m = /^([a-z_]+?)_(\d+)(?:_([a-z]))?\.\w+$/i.exec(file);
  if (!m) return null;
  return { cat: m[1].toLowerCase(), num: +m[2], variant: (m[3] || '').toLowerCase(), file };
}

function hash(v) {
  const s = String(v);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

export class VoiceLines {
  constructor(audio) {
    this.audio = audio;
    this.byCat = new Map();       // cat → [{num, variant, file}]
    this.byLine = new Map();      // 'narrador_3' → [{…}]
    this.buffers = new Map();     // file → AudioBuffer | Promise | null
    for (const f of FILES) {
      const p = parse(f);
      if (!p) continue;
      if (!this.byCat.has(p.cat)) this.byCat.set(p.cat, []);
      this.byCat.get(p.cat).push(p);
      const line = `${p.cat}_${p.num}`;
      if (!this.byLine.has(line)) this.byLine.set(line, []);
      this.byLine.get(line).push(p);
    }
    this._lastNarr = -99;
    this._lastSoldierLine = new Map();
    this._low = { blue: false, red: false };
  }

  get count() { return FILES.length; }
  has(cat) { return this.byCat.has(cat); }

  /** Descarga y decodifica todas las voces (son clips cortos). */
  preload() {
    const ac = this.audio.ac;
    if (!ac) return;
    for (const list of this.byCat.values()) for (const p of list) this._load(p.file);
  }

  _load(file) {
    const ac = this.audio.ac;
    if (this.buffers.has(file)) return this.buffers.get(file);
    const pr = fetch(BASE + encodeURIComponent(file))
      .then((r) => { if (!r.ok) throw new Error(`${r.status}`); return r.arrayBuffer(); })
      .then((ab) => ac.decodeAudioData(ab))
      .then((buf) => { this.buffers.set(file, buf); return buf; })
      .catch((err) => { console.warn('[voces] no se pudo cargar', file, err); this.buffers.set(file, null); return null; });
    this.buffers.set(file, pr);
    return pr;
  }

  /** Elige un clip de la categoría; con `seed` mantiene la misma variante (voz) para un soldado. */
  _pick(list, seed, avoid) {
    if (!list?.length) return null;
    const variants = [...new Set(list.map((p) => p.variant))];
    const v = seed != null ? variants[hash(seed) % variants.length] : null;
    let pool = v != null ? list.filter((p) => p.variant === v) : list;
    if (!pool.length) pool = list;
    if (pool.length > 1 && avoid) { const f = pool.filter((p) => p.file !== avoid); if (f.length) pool = f; }
    return pool[Math.floor(Math.random() * pool.length)];
  }

  /**
   * Frase de un soldado. opts: { soldier, radio, position, urgent }.
   * Devuelve true si había archivo para esa categoría (aunque aún se esté cargando).
   */
  soldier(cat, opts = {}) {
    const list = this.byCat.get(cat);
    if (!list) return false;
    const id = opts.soldier?.id ?? opts.soldier?.name ?? 0;
    const key = `${id}:${cat}`;
    const p = this._pick(list, id, this._lastSoldierLine.get(key));
    if (!p) return false;
    this._lastSoldierLine.set(key, p.file);
    this._play(p.file, { radio: !!opts.radio, position: opts.position || null, volume: opts.radio ? 0.9 : 1.15 });
    return true;
  }

  /** Frase del narrador (no se solapa: espera 2,5 s entre frases). */
  narrator(kind) {
    const line = NARRATOR[kind];
    const list = line && this.byLine.get(line);
    if (!list) return false;
    const ac = this.audio.ac;
    if (!ac || ac.currentTime - this._lastNarr < 2.5) return true;
    this._lastNarr = ac.currentTime;
    this._play(this._pick(list).file, { narrator: true, volume: 1 });
    return true;
  }

  /** Avisos de refuerzos bajos (una vez por equipo y partida). */
  checkTickets(tickets, total, mine) {
    if (!tickets || !(total > 0)) return;
    for (const t of ['blue', 'red']) {
      if (!this._low[t] && tickets[t] / total < 0.2 && tickets[t] > 0) {
        this._low[t] = true;
        this.narrator(t === mine ? 'lowUs' : 'lowThem');
      }
    }
  }

  resetMatch() { this._low.blue = false; this._low.red = false; }

  async _play(file, o) {
    const audio = this.audio, ac = audio.ac, B = audio.buses;
    if (!ac || !B) return;
    let buf = this.buffers.get(file);
    if (!buf || buf instanceof Promise) buf = await this._load(file);
    if (!buf || !audio.ac) return;
    const t = ac.currentTime + 0.02;
    const src = ac.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = 0.97 + Math.random() * 0.06;
    const out = ac.createGain();
    out.gain.value = o.volume ?? 1;
    const nodes = [src, out];
    let head = src;

    if (o.radio) {
      // Radio de campaña: banda estrecha, algo de saturación y chasquidos
      const hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 380;
      const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 3100;
      const pk = ac.createBiquadFilter(); pk.type = 'peaking'; pk.frequency.value = 1700; pk.gain.value = 6; pk.Q.value = 1.1;
      const sh = ac.createWaveShaper(); sh.curve = radioCurve(); sh.oversample = '2x';
      head.connect(hp); hp.connect(pk); pk.connect(sh); sh.connect(lp);
      head = lp;
      nodes.push(hp, lp, pk, sh);
      this._click(t - 0.01, out);
      this._click(t + buf.duration / src.playbackRate.value + 0.03, out, 0.7);
      this._static(t, buf.duration + 0.1, out);
      head.connect(out);
      out.connect(B.sfx);
    } else if (o.position) {
      const pan = ac.createPanner();
      pan.panningModel = audio.ctx.config.quality === 'low' ? 'equalpower' : 'HRTF';
      pan.distanceModel = 'inverse'; pan.refDistance = 4; pan.rolloffFactor = 1.1;
      if (pan.positionX) { pan.positionX.value = o.position.x; pan.positionY.value = o.position.y; pan.positionZ.value = o.position.z; }
      else pan.setPosition(o.position.x, o.position.y, o.position.z);
      head.connect(pan); pan.connect(out);
      out.connect(B.sfx);
      out.connect(B.reverbIn);
      nodes.push(pan);
    } else {
      head.connect(out);
      out.connect(o.narrator ? B.sfxVol : B.sfx);
    }
    src.onended = () => { for (const n of nodes) { try { n.disconnect(); } catch { /* */ } } };
    src.start(t);
  }

  /** Chasquido corto del pulsador de la radio. */
  _click(t, dest, vol = 1) {
    const ac = this.audio.ac;
    const buf = this.audio.buffers?.white;
    const g = ac.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.22 * vol, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2400; bp.Q.value = 2;
    let s;
    if (buf) { s = ac.createBufferSource(); s.buffer = buf; }
    else { s = ac.createOscillator(); s.type = 'square'; s.frequency.value = 1900; }
    s.connect(bp); bp.connect(g); g.connect(dest);
    s.start(t); s.stop(t + 0.06);
    s.onended = () => { try { s.disconnect(); bp.disconnect(); g.disconnect(); } catch { /* */ } };
  }

  /** Siseo de fondo de la radio mientras habla. */
  _static(t, dur, dest) {
    const ac = this.audio.ac;
    const buf = this.audio.buffers?.white;
    if (!buf) return;
    const s = ac.createBufferSource(); s.buffer = buf; s.loop = true;
    const bp = ac.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2000; bp.Q.value = 0.7;
    const g = ac.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.035, t + 0.03);
    g.gain.setValueAtTime(0.035, t + dur);
    g.gain.linearRampToValueAtTime(0, t + dur + 0.05);
    s.connect(bp); bp.connect(g); g.connect(dest);
    s.start(t); s.stop(t + dur + 0.08);
    s.onended = () => { try { s.disconnect(); bp.disconnect(); g.disconnect(); } catch { /* */ } };
  }
}

let _curve = null;
function radioCurve() {
  if (_curve) return _curve;
  const n = 1024;
  _curve = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; _curve[i] = Math.tanh(x * 2.2) / Math.tanh(2.2); }
  return _curve;
}
