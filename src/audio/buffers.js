// Buffers precalculados (una sola vez al crear el AudioContext): ruidos, granulados,
// crepitado y respuestas al impulso generadas por código para la reverberación.
// Nada se descarga: todo es síntesis.

function makeBuffer(ac, seconds, channels = 1) {
  const len = Math.max(1, Math.floor(ac.sampleRate * seconds));
  return ac.createBuffer(channels, len, ac.sampleRate);
}

/** Funde el final con el principio para que el buffer se pueda reproducir en bucle sin clic. */
function makeLoopable(data, fade) {
  const n = data.length;
  for (let i = 0; i < fade; i++) {
    const a = i / fade;
    data[i] = data[i] * a + data[n - fade + i] * (1 - a);
  }
  // Los últimos `fade` samples ya están incluidos en el inicio: se acortan suavemente a cero.
  for (let i = 0; i < fade; i++) data[n - fade + i] *= 1 - i / fade;
}

function normalize(data, peak = 0.95) {
  let m = 0;
  for (let i = 0; i < data.length; i++) { const v = Math.abs(data[i]); if (v > m) m = v; }
  if (m > 0) { const k = peak / m; for (let i = 0; i < data.length; i++) data[i] *= k; }
}

function whiteNoise(ac, seconds) {
  const b = makeBuffer(ac, seconds);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  makeLoopable(d, Math.floor(ac.sampleRate * 0.02));
  return b;
}

function pinkNoise(ac, seconds) {
  const b = makeBuffer(ac, seconds);
  const d = b.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < d.length; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.96900 * b2 + w * 0.1538520; b3 = 0.86650 * b3 + w * 0.3104856;
    b4 = 0.55000 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.0168980;
    d[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362;
    b6 = w * 0.115926;
  }
  normalize(d);
  makeLoopable(d, Math.floor(ac.sampleRate * 0.05));
  return b;
}

function brownNoise(ac, seconds) {
  const b = makeBuffer(ac, seconds);
  const d = b.getChannelData(0);
  let last = 0;
  for (let i = 0; i < d.length; i++) {
    const w = Math.random() * 2 - 1;
    last = (last + 0.02 * w) / 1.02;
    d[i] = last;
  }
  // Quita la deriva DC.
  let mean = 0; for (let i = 0; i < d.length; i++) mean += d[i]; mean /= d.length;
  for (let i = 0; i < d.length; i++) d[i] -= mean;
  normalize(d);
  makeLoopable(d, Math.floor(ac.sampleRate * 0.1));
  return b;
}

/** Impulsos dispersos con pequeño decaimiento: crepitado de explosión, chisporroteo, escombros. */
function crackle(ac, seconds, density, decayMs) {
  const b = makeBuffer(ac, seconds);
  const d = b.getChannelData(0);
  const sr = ac.sampleRate;
  const count = Math.floor(seconds * density);
  const dec = Math.max(4, Math.floor(sr * decayMs / 1000));
  for (let k = 0; k < count; k++) {
    const pos = Math.floor(Math.random() * (d.length - dec));
    const amp = (Math.random() * 0.7 + 0.3) * (Math.random() < 0.5 ? -1 : 1);
    const len = Math.floor(dec * (0.3 + Math.random()));
    for (let i = 0; i < len; i++) {
      d[pos + i] += amp * Math.exp(-5 * i / len) * (Math.random() * 2 - 1);
    }
  }
  normalize(d);
  return b;
}

/**
 * Respuesta al impulso de exterior abierto: reflexiones tempranas dispersas (suelo, árboles,
 * edificios) y una cola difusa corta que se oscurece con el tiempo (absorción del aire).
 */
function outdoorIR(ac, seconds = 1.9) {
  const b = makeBuffer(ac, seconds, 2);
  const sr = ac.sampleRate;
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    const n = d.length;
    // Cola difusa con predelay y caída exponencial.
    const t60 = 1.5;
    const k = 6.9 / t60;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const fadeIn = Math.min(1, Math.max(0, (t - 0.012) / 0.05));
      d[i] = (Math.random() * 2 - 1) * Math.exp(-k * t) * fadeIn * 0.55;
    }
    // Reflexiones tempranas discretas.
    for (let r = 0; r < 14; r++) {
      const t = 0.006 + Math.random() * 0.11;
      const idx = Math.floor(t * sr);
      const amp = (0.5 + Math.random() * 0.5) * Math.exp(-t * 14) * (Math.random() < 0.5 ? -1 : 1);
      const w = Math.floor(sr * 0.0015);
      for (let i = 0; i < w && idx + i < n; i++) d[idx + i] += amp * (1 - i / w);
    }
    // Filtro paso bajo variable en el tiempo: la cola se vuelve más oscura.
    let y = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const a = 0.85 * Math.pow(1 - t, 2) + 0.04;
      y += a * (d[i] - y);
      d[i] = y;
    }
  }
  return b;
}

/**
 * "Slapback" / eco lejano: reflexiones discretas emborronadas desde colinas y fachadas lejanas,
 * distintas en cada oído, cada vez más apagadas.
 */
function echoIR(ac, seconds = 2.6) {
  const b = makeBuffer(ac, seconds, 2);
  const sr = ac.sampleRate;
  const taps = [
    [[0.19, 0.75], [0.46, 0.5], [0.83, 0.32], [1.42, 0.16], [2.0, 0.07]],
    [[0.25, 0.7], [0.55, 0.45], [0.97, 0.28], [1.6, 0.13], [2.2, 0.06]],
  ];
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    for (const [t0, amp0] of taps[ch]) {
      const t = t0 * (0.92 + Math.random() * 0.16);
      const start = Math.floor(t * sr);
      const smear = Math.floor(sr * (0.03 + t * 0.04)); // los ecos lejanos se emborronan más
      let y = 0;
      const lp = Math.max(0.03, 0.35 - t * 0.12);
      for (let i = 0; i < smear && start + i < d.length; i++) {
        const env = Math.sin(Math.PI * i / smear) ** 2;
        y += lp * ((Math.random() * 2 - 1) - y);
        d[start + i] += y * env * amp0 * 3;
      }
    }
    // Rumor difuso muy tenue entre ecos.
    let y = 0;
    for (let i = 0; i < d.length; i++) {
      const t = i / sr;
      y += 0.05 * ((Math.random() * 2 - 1) - y);
      d[i] += y * 0.25 * Math.exp(-t * 1.8) * Math.min(1, t / 0.15);
    }
  }
  return b;
}

/**
 * Sala cerrada (casa): reflexiones tempranas muy densas y cercanas y una cola corta y opaca.
 * `seconds` / `t60` más largos y predelay mayor → nave de iglesia (hall).
 */
function roomIR(ac, seconds = 0.75, t60 = 0.55, predelay = 0.004, refl = 26, brightness = 0.55) {
  const b = makeBuffer(ac, seconds, 2);
  const sr = ac.sampleRate;
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch);
    const n = d.length;
    const k = 6.9 / t60;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const fadeIn = Math.min(1, Math.max(0, (t - predelay) / (predelay * 3 + 0.01)));
      d[i] = (Math.random() * 2 - 1) * Math.exp(-k * t) * fadeIn * 0.6;
    }
    for (let r = 0; r < refl; r++) {
      const t = predelay + Math.random() * Math.min(0.09, t60 * 0.25);
      const idx = Math.floor(t * sr);
      const amp = (0.4 + Math.random() * 0.6) * Math.exp(-t * 9) * (Math.random() < 0.5 ? -1 : 1);
      const w = Math.floor(sr * 0.001);
      for (let i = 0; i < w && idx + i < n; i++) d[idx + i] += amp * (1 - i / w);
    }
    let y = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const a = brightness * Math.pow(1 - t, 1.5) + 0.03;
      y += a * (d[i] - y);
      d[i] = y;
    }
  }
  normalize(b.getChannelData(0), 0.5);
  normalize(b.getChannelData(1), 0.5);
  return b;
}

/** Curva de saturación suave (radio, crujido). */
export function makeDriveCurve(amount = 3, n = 1024) {
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    c[i] = Math.tanh(x * amount) / Math.tanh(amount);
  }
  return c;
}

export function createBuffers(ac) {
  return {
    white: whiteNoise(ac, 2),
    pink: pinkNoise(ac, 4),
    brown: brownNoise(ac, 5),
    crackle: crackle(ac, 2.5, 220, 3),       // crepitado de explosión
    grains: crackle(ac, 1.5, 2200, 1.2),     // granulado denso (grava, tierra, escombro)
    debris: crackle(ac, 3, 40, 12),          // escombros sueltos cayendo
    irOutdoor: outdoorIR(ac),
    irEcho: echoIR(ac),
    irRoom: roomIR(ac),
    irHall: roomIR(ac, 3.8, 3.1, 0.022, 40, 0.32),
    driveSoft: makeDriveCurve(2.2),
    driveHard: makeDriveCurve(6),
  };
}
