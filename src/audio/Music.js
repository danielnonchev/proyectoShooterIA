// Música sintetizada: pads tensos en re menor con filtros que respiran, un drone grave y un
// pulso de percusión lejana en el menú. En partida queda reducida a un drone muy discreto.
// Cada acorde es un SoundBuilder que se libera al terminar (sin osciladores permanentes).
import { SoundBuilder, rnd, pick } from './SoundBuilder.js';

const midi = (n) => 440 * Math.pow(2, (n - 69) / 12);

// Voicings (MIDI): Dm9, Bbmaj7(#11), Gm(add9), Asus4, Fmaj7/C, Em7b5
const CHORDS = [
  [38, 50, 57, 64, 65],
  [34, 46, 53, 57, 64],
  [31, 43, 50, 57, 58],
  [33, 45, 52, 57, 62],
  [36, 48, 55, 57, 64],
  [40, 52, 55, 58, 62],
];
const NEXT = { 0: [1, 2, 4], 1: [2, 3, 0], 2: [3, 5, 0], 3: [0, 1], 4: [1, 3], 5: [3] };

export class Music {
  constructor(sys) {
    this.sys = sys;
    this.ac = sys.ac;
    this.out = sys.buses.music;
    this.mode = 'menu';            // 'menu' | 'game' | 'end' | 'off'
    this.running = false;
    this.builders = [];
    this.chord = 0;
    this.nextChordAt = 0;
    this.nextPulseAt = 0;
    this.beat = 0;
  }

  start() {
    if (this.running) return;
    this.running = true;
    const now = this.ac.currentTime;
    this.nextChordAt = now + 0.2;
    this.nextPulseAt = now + 4;
  }

  setMode(mode) { this.mode = mode; }

  _builder() {
    const b = new SoundBuilder(this.ac, this.sys.buffers, this.out);
    this.builders.push(b);
    return b;
  }

  _scheduleChord(t) {
    const game = this.mode === 'game';
    const notes = CHORDS[this.chord];
    const D = game ? rnd(12, 16) : rnd(9, 12);
    const att = game ? 5 : 3.5, rel = game ? 6 : 4.5;
    const b = this._builder();

    const lp = b.filter('lowpass', game ? 520 : 900, 1.2);
    const lfo = b.osc('sine', rnd(0.05, 0.11), t, D + rel);
    const lfoG = b.gain(game ? 120 : 380);
    lfo.connect(lfoG); lfoG.connect(lp.frequency);
    const env = b.gain(0);
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(1, t + att);
    env.gain.setValueAtTime(1, t + D - rel * 0.5);
    env.gain.linearRampToValueAtTime(0, t + D + rel * 0.5);
    lp.connect(env); env.connect(b.head);
    b.extend(t + D + rel * 0.5 + 0.1);
    const stop = D + rel * 0.5 + 0.05;

    // Bajo: seno + triángulo una octava arriba, muy suave.
    const bass = b.osc('sine', midi(notes[0]), t, stop);
    const bg = b.gain(0.22);
    bass.connect(bg); bg.connect(env);
    const bass2 = b.osc('triangle', midi(notes[0] + 12), t, stop);
    const bg2 = b.gain(0.05);
    bass2.connect(bg2); bg2.connect(lp);

    // Pad: sierras desafinadas (en partida sólo dos notas).
    const padNotes = game ? notes.slice(1, 3) : notes.slice(1);
    for (const n of padNotes) {
      for (const det of [-8, 7]) {
        const o = b.osc('sawtooth', midi(n), t, stop);
        o.detune.value = det + rnd(-3, 3);
        const g = b.gain(0.03);
        o.connect(g); g.connect(lp);
      }
    }

    // Brillo alto con trémolo lento (sólo menú).
    if (!game) {
      const top = notes[notes.length - 1] + 12;
      const s = b.osc('sine', midi(top), t, stop);
      const sg = b.gain(0);
      sg.gain.setValueAtTime(0, t);
      sg.gain.linearRampToValueAtTime(0.018, t + att + 2);
      sg.gain.linearRampToValueAtTime(0, t + D);
      const tr = b.osc('sine', rnd(3, 5), t, stop);
      const trg = b.gain(0.008);
      tr.connect(trg); trg.connect(sg.gain);
      s.connect(sg); sg.connect(env);
    }

    const opts = NEXT[this.chord] || [0];
    this.chord = pick(opts);
    this.nextChordAt = t + D - rel * 0.5;
  }

  /** Pulso de percusión lejana (timbal grave + caja apagada), patrón irregular. */
  _schedulePulse(t) {
    const b = this._builder();
    const accent = this.beat % 4 === 0;
    b.tone(b.head, t, { f0: accent ? 62 : 55, f1: 38, glide: 0.25, a: 0.004, peak: accent ? 0.32 : 0.18, d: 0.7 });
    b.burst(b.head, 'brown', t, { type: 'lowpass', freq: 200, a: 0.004, peak: accent ? 0.18 : 0.1, d: 0.4 });
    if (this.beat % 8 === 6) {
      for (let i = 0; i < 3; i++) b.burst(b.head, 'white', t + 0.6 + i * 0.11, { type: 'bandpass', freq: 1700, Q: 1.2, a: 0.001, peak: 0.03 + i * 0.012, d: 0.08 });
    }
    this.beat++;
  }

  update() {
    if (!this.running) return;
    const now = this.ac.currentTime;
    if (this.mode !== 'off') {
      if (now > this.nextChordAt - 0.5) this._scheduleChord(Math.max(now + 0.05, this.nextChordAt));
      if (this.mode === 'menu' && now > this.nextPulseAt - 0.3) {
        this._schedulePulse(Math.max(now + 0.05, this.nextPulseAt));
        this.nextPulseAt = Math.max(now, this.nextPulseAt) + (this.beat % 4 === 3 ? 1.6 : 2.4);
      }
    } else {
      this.nextChordAt = now + 0.5;
    }
    if (this.mode !== 'menu' && this.nextPulseAt < now) this.nextPulseAt = now + 3;
    // Liberar acordes terminados.
    for (let i = this.builders.length - 1; i >= 0; i--) {
      const b = this.builders[i];
      if (now > b.end + 0.2) { b.dispose(); this.builders.splice(i, 1); }
    }
  }

  /** Corta todo con fundido rápido. */
  stopAll() {
    const now = this.ac.currentTime;
    for (const b of this.builders) b.kill(now);
  }

  dispose() {
    for (const b of this.builders) { b.kill(this.ac.currentTime); b.dispose(); }
    this.builders.length = 0;
    this.running = false;
  }
}
