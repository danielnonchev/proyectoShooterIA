// Pool de voces reutilizables con prioridad. Cada voz es una cadena fija de nodos:
//
//   input → lowpass (aire / oclusión) → panner (HRTF 3D o estéreo 2D) → out → bus SFX
//                       ├→ revSend  → reverb (convolución exterior)
//                       └→ echoSend → eco lejano (slapback)
//
// Las fuentes de cada sonido (osciladores, ruidos) se crean por reproducción con un
// SoundBuilder y se desconectan al acabar. Las cadenas de voz nunca se destruyen.
import { SoundBuilder } from './SoundBuilder.js';

let _voiceId = 1;

class Voice {
  constructor(ac, spatial, dests, panningModel) {
    this.ac = ac;
    this.id = _voiceId++;
    this.spatial = spatial;
    this.input = ac.createGain();
    this.lp = ac.createBiquadFilter();
    this.lp.type = 'lowpass';
    this.lp.frequency.value = 20000;
    this.lp.Q.value = 0.5;
    if (spatial) {
      const p = ac.createPanner();
      p.panningModel = panningModel;
      p.distanceModel = 'inverse';
      p.refDistance = 5;
      p.maxDistance = 10000;
      p.rolloffFactor = 1;
      p.coneInnerAngle = 360;
      p.coneOuterAngle = 360;
      this.panner = p;
    } else {
      this.panner = ac.createStereoPanner ? ac.createStereoPanner() : ac.createGain();
    }
    this.out = ac.createGain();
    this.revSend = ac.createGain();
    this.echoSend = ac.createGain();
    this.revSend.gain.value = 0;
    this.echoSend.gain.value = 0;

    this.input.connect(this.lp);
    this.lp.connect(this.panner);
    this.panner.connect(this.out);
    this.out.connect(dests.sfx);
    this.lp.connect(this.revSend);
    this.revSend.connect(dests.reverb);
    this.lp.connect(this.echoSend);
    this.echoSend.connect(dests.echo);

    this.builder = null;
    this.priority = 0;
    this.startTime = 0;
    this.endTime = 0;
    this.name = '';
  }

  get busy() { return this.builder !== null; }

  setPosition(x, y, z) {
    const p = this.panner;
    if (p.positionX) {
      p.positionX.cancelScheduledValues(0); p.positionY.cancelScheduledValues(0); p.positionZ.cancelScheduledValues(0);
      p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z;
    } else if (p.setPosition) p.setPosition(x, y, z);
  }

  setPan(v) { if (this.panner.pan) this.panner.pan.value = v; }
}

export class VoicePool {
  constructor(ac, spatial, dests, limit, panningModel = 'HRTF') {
    this.ac = ac;
    this.spatial = spatial;
    this.dests = dests;
    this.limit = limit;
    this.panningModel = panningModel;
    this.voices = [];
    this.graveyard = []; // builders robados pendientes de desconectar
  }

  setLimit(n) { this.limit = Math.max(4, n | 0); }

  setPanningModel(model) {
    this.panningModel = model;
    if (!this.spatial) return;
    for (const v of this.voices) v.panner.panningModel = model;
  }

  /**
   * Busca una voz libre (o roba la de menor prioridad / más antigua).
   * Devuelve null si todas tienen más prioridad que la nueva.
   */
  acquire(priority, now) {
    let best = null;
    for (const v of this.voices) if (!v.busy) { best = v; break; }
    if (!best && this.voices.length < this.limit) {
      best = new Voice(this.ac, this.spatial, this.dests, this.panningModel);
      this.voices.push(best);
    }
    if (!best) {
      // Robar: menor prioridad; a igualdad, la que empezó antes.
      let cand = null;
      for (let i = 0; i < this.voices.length && i < this.limit; i++) {
        const v = this.voices[i];
        if (v.priority > priority) continue;
        if (!cand || v.priority < cand.priority || (v.priority === cand.priority && v.startTime < cand.startTime)) cand = v;
      }
      if (!cand) return null;
      this._steal(cand, now);
      best = cand;
    }
    return best;
  }

  _steal(v, now) {
    if (!v.builder) return;
    v.builder.kill(now);
    this.graveyard.push({ b: v.builder, at: now + 0.12 });
    v.builder = null;
  }

  /** Arranca un sonido en la voz: devuelve el SoundBuilder donde la receta conecta sus nodos. */
  begin(v, buffers, name, priority, t0) {
    const b = new SoundBuilder(this.ac, buffers, v.input);
    v.builder = b;
    v.name = name;
    v.priority = priority;
    v.startTime = t0;
    return b;
  }

  commit(v, tail = 0.1) {
    if (!v.builder) return;
    v.endTime = v.builder.end + tail;
  }

  /** Libera las voces que terminaron. Barato: recorre como mucho ~40 voces. */
  collect(now) {
    for (const v of this.voices) {
      if (v.builder && now > v.endTime) { v.builder.dispose(); v.builder = null; v.priority = 0; }
    }
    if (this.graveyard.length) {
      for (let i = this.graveyard.length - 1; i >= 0; i--) {
        const g = this.graveyard[i];
        if (now > g.at) { g.b.dispose(); this.graveyard.splice(i, 1); }
      }
    }
  }

  stopAll(now) {
    for (const v of this.voices) this._steal(v, now);
  }

  activeCount() {
    let n = 0;
    for (const v of this.voices) if (v.builder) n++;
    return n;
  }
}
