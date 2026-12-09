// Texturas procedurales repetibles (tileables) generadas en arrays de bytes (sin canvas → también en Node).
// Cada material produce: albedo RGBA (A = altura para mezclas) y normal RGBA (A = rugosidad).
import { mulberry32 } from '../core/noise.js';

// ───────────── Ruido periódico ─────────────
export function makeTileNoise(seed = 1) {
  const rand = mulberry32(seed);
  const perm = new Uint8Array(512);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); const t = p[i]; p[i] = p[j]; p[j] = t; }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const gx = new Float32Array(256), gy = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const a = rand() * Math.PI * 2; gx[i] = Math.cos(a); gy[i] = Math.sin(a); }
  const fx = new Float32Array(256), fy = new Float32Array(256);
  for (let i = 0; i < 256; i++) { fx[i] = rand(); fy[i] = rand(); }

  /** Perlin periódico: x,y en unidades de celda, periodo entero. Rango ~[-1,1]. */
  function perlin(x, y, period) {
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const tx = x - x0, ty = y - y0;
    const ix0 = ((x0 % period) + period) % period, iy0 = ((y0 % period) + period) % period;
    const ix1 = (ix0 + 1) % period, iy1 = (iy0 + 1) % period;
    const h00 = perm[perm[ix0] + iy0], h10 = perm[perm[ix1] + iy0];
    const h01 = perm[perm[ix0] + iy1], h11 = perm[perm[ix1] + iy1];
    const d00 = gx[h00] * tx + gy[h00] * ty;
    const d10 = gx[h10] * (tx - 1) + gy[h10] * ty;
    const d01 = gx[h01] * tx + gy[h01] * (ty - 1);
    const d11 = gx[h11] * (tx - 1) + gy[h11] * (ty - 1);
    const u = tx * tx * tx * (tx * (tx * 6 - 15) + 10), v = ty * ty * ty * (ty * (ty * 6 - 15) + 10);
    const a = d00 + (d10 - d00) * u, b = d01 + (d11 - d01) * u;
    return (a + (b - a) * v) * 1.414;
  }
  /** fBm periódico sobre u,v ∈ [0,1). */
  function fbm(u, v, freq = 4, oct = 5, gain = 0.5) {
    let s = 0, n = 0, a = 1, f = freq;
    for (let o = 0; o < oct; o++) { s += a * perlin(u * f, v * f, f); n += a; a *= gain; f *= 2; }
    return s / n;
  }
  function ridged(u, v, freq = 4, oct = 5) {
    let s = 0, n = 0, a = 0.5, f = freq;
    for (let o = 0; o < oct; o++) { const r = 1 - Math.abs(perlin(u * f, v * f, f)); s += a * r * r; n += a; a *= 0.5; f *= 2; }
    return s / n;
  }
  /** Worley periódico: devuelve [F1, F2, id] (distancias en unidades de celda). */
  const _w = [0, 0, 0];
  function worley(u, v, cells, jitter = 1) {
    const x = u * cells, y = v * cells;
    const cx = Math.floor(x), cy = Math.floor(y);
    let f1 = 9, f2 = 9, id = 0;
    for (let j = -1; j <= 1; j++) {
      for (let i = -1; i <= 1; i++) {
        const ccx = cx + i, ccy = cy + j;
        const wx = ((ccx % cells) + cells) % cells, wy = ((ccy % cells) + cells) % cells;
        const h = perm[perm[wx & 255] + (wy & 255)] ^ ((wx >> 8) * 31 + (wy >> 8) * 17);
        const px = ccx + 0.5 + (fx[h & 255] - 0.5) * jitter, py = ccy + 0.5 + (fy[h & 255] - 0.5) * jitter;
        const dx = px - x, dy = py - y;
        const d = Math.sqrt(dx * dx + dy * dy);
        if (d < f1) { f2 = f1; f1 = d; id = h & 255; } else if (d < f2) f2 = d;
      }
    }
    _w[0] = f1; _w[1] = f2; _w[2] = id;
    return _w;
  }
  return { perlin, fbm, ridged, worley, rand };
}

// ───────────── Lienzo de trabajo ─────────────
class Work {
  constructor(size) {
    this.S = size;
    const n = size * size;
    this.r = new Float32Array(n); this.g = new Float32Array(n); this.b = new Float32Array(n);
    this.h = new Float32Array(n); this.rough = new Float32Array(n).fill(0.85);
    this.a = null;
  }
  idx(x, y) { const S = this.S; return (((y % S) + S) % S) * S + (((x % S) + S) % S); }
  set(i, r, g, b) { this.r[i] = r; this.g[i] = g; this.b[i] = b; }
  /** Empaqueta a bytes. normalStrength escala la pendiente de la altura. */
  pack(normalStrength = 2, withNormal = true) {
    const S = this.S, n = S * S;
    if (this.a) bleedTransparent(this.r, this.g, this.b, this.a, n);
    const albedo = new Uint8Array(n * 4);
    const hmin = this.h.reduce((m, v) => Math.min(m, v), Infinity);
    const hmax = this.h.reduce((m, v) => Math.max(m, v), -Infinity);
    const hr = hmax - hmin > 1e-6 ? 1 / (hmax - hmin) : 0;
    for (let i = 0; i < n; i++) {
      albedo[i * 4] = clamp255(this.r[i]); albedo[i * 4 + 1] = clamp255(this.g[i]); albedo[i * 4 + 2] = clamp255(this.b[i]);
      albedo[i * 4 + 3] = this.a ? clamp255(this.a[i]) : clamp255((this.h[i] - hmin) * hr);
    }
    let normal = null;
    if (withNormal) {
      normal = new Uint8Array(n * 4);
      const H = this.h, k = normalStrength * S / 256;
      for (let y = 0; y < S; y++) {
        const ym = ((y - 1 + S) % S) * S, yp = ((y + 1) % S) * S, y0 = y * S;
        for (let x = 0; x < S; x++) {
          const xm = (x - 1 + S) % S, xp = (x + 1) % S;
          const dx = (H[y0 + xp] - H[y0 + xm]) * k * 0.5 + (H[ym + xp] - H[ym + xm] + H[yp + xp] - H[yp + xm]) * k * 0.25;
          const dy = (H[yp + x] - H[ym + x]) * k * 0.5 + (H[yp + xm] - H[ym + xm] + H[yp + xp] - H[ym + xp]) * k * 0.25;
          let nx = -dx, ny = -dy, nz = 1;
          const l = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
          nx *= l; ny *= l; nz *= l;
          const o = (y0 + x) * 4;
          normal[o] = (nx * 0.5 + 0.5) * 255; normal[o + 1] = (ny * 0.5 + 0.5) * 255; normal[o + 2] = (nz * 0.5 + 0.5) * 255;
          normal[o + 3] = clamp255(this.rough[y0 + x]);
        }
      }
    }
    return { size: S, albedo, normal };
  }
}
function clamp255(v) { return v <= 0 ? 0 : v >= 1 ? 255 : (v * 255 + 0.5) | 0; }
const lerp = (a, b, t) => a + (b - a) * t;
const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const sstep = (a, b, x) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** Dibuja un trazo (brizna, aguja...) acumulando altura y color, con wrap. */
function stroke(w, x0, y0, ang, len, width, h0, h1, col, colTip, roughV) {
  const c = Math.cos(ang), s = Math.sin(ang);
  const steps = Math.max(2, Math.ceil(len));
  for (let t = 0; t <= steps; t++) {
    const f = t / steps;
    const px = x0 + c * len * f, py = y0 + s * len * f;
    const wid = Math.max(0.5, width * (1 - f * 0.7));
    for (let k = -Math.floor(wid); k <= Math.floor(wid); k++) {
      const qx = Math.round(px - s * k), qy = Math.round(py + c * k);
      const i = w.idx(qx, qy);
      const hh = lerp(h0, h1, f) - Math.abs(k) * 0.02;
      if (hh > w.h[i]) {
        w.h[i] = hh;
        w.r[i] = lerp(col[0], colTip[0], f); w.g[i] = lerp(col[1], colTip[1], f); w.b[i] = lerp(col[2], colTip[2], f);
        if (roughV !== undefined) w.rough[i] = roughV;
      }
    }
  }
}

// ───────────── Materiales del terreno ─────────────
function genGrassLike(S, seed, pal) {
  const N = makeTileNoise(seed), w = new Work(S), R = N.rand;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const n = N.fbm(u, v, 6, 4) * 0.5 + 0.5;
    const soil = pal.soil;
    w.set(i, soil[0] * (0.7 + 0.5 * n), soil[1] * (0.7 + 0.5 * n), soil[2] * (0.7 + 0.5 * n));
    w.h[i] = n * 0.15;
    w.rough[i] = 0.95;
  }
  const count = Math.floor(S * S / pal.sparsity);
  for (let k = 0; k < count; k++) {
    const x = R() * S, y = R() * S;
    const patch = N.fbm(x / S, y / S, 4, 3) * 0.5 + 0.5;
    const ci = Math.floor(R() * pal.blades.length);
    const base = pal.blades[ci];
    const var_ = 0.75 + R() * 0.45 + (patch - 0.5) * 0.4;
    const col = [base[0] * var_ * 0.55, base[1] * var_ * 0.55, base[2] * var_ * 0.55];
    const tip = [base[0] * var_ * 1.1, base[1] * var_ * 1.1, base[2] * var_ * 1.05];
    const ang = pal.vertical ? -Math.PI / 2 + (R() - 0.5) * 1.2 : R() * Math.PI * 2;
    stroke(w, x, y, ang, pal.len * (0.5 + R()), pal.width * (0.6 + R() * 0.6), 0.25 + R() * 0.2, 0.6 + R() * 0.4, col, tip, 0.8 + R() * 0.15);
  }
  return w.pack(1.6);
}

export function genGrass(S = 512) {
  return genGrassLike(S, 11, {
    soil: [0.24, 0.2, 0.13], sparsity: 9, len: S / 40, width: 1.1,
    blades: [[0.32, 0.42, 0.16], [0.28, 0.38, 0.13], [0.38, 0.44, 0.2], [0.3, 0.35, 0.14], [0.42, 0.42, 0.22]],
  });
}
export function genDryGrass(S = 512) {
  return genGrassLike(S, 12, {
    soil: [0.3, 0.25, 0.17], sparsity: 9, len: S / 34, width: 1.1,
    blades: [[0.62, 0.53, 0.3], [0.55, 0.46, 0.26], [0.68, 0.6, 0.38], [0.48, 0.44, 0.24], [0.45, 0.43, 0.22]],
  });
}

export function genForestFloor(S = 512) {
  const N = makeTileNoise(13), w = new Work(S), R = N.rand;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = y * S + x, n = N.fbm(x / S, y / S, 5, 4) * 0.5 + 0.5;
    w.set(i, 0.17 * (0.7 + n * 0.6), 0.13 * (0.7 + n * 0.6), 0.08 * (0.7 + n * 0.6));
    w.h[i] = n * 0.2; w.rough[i] = 0.92;
  }
  const leafCols = [[0.45, 0.28, 0.12], [0.36, 0.22, 0.1], [0.5, 0.38, 0.16], [0.3, 0.26, 0.12], [0.28, 0.3, 0.12]];
  for (let k = 0; k < S * S / 90; k++) {
    const cx = R() * S, cy = R() * S, ang = R() * Math.PI, len = S / 70 * (0.6 + R()), wid = len * 0.4;
    const col = leafCols[Math.floor(R() * leafCols.length)], br = 0.7 + R() * 0.5, hh = 0.3 + R() * 0.5;
    const c = Math.cos(ang), s = Math.sin(ang);
    for (let a = -len; a <= len; a++) for (let b = -wid; b <= wid; b++) {
      const e = (a / len) ** 2 + (b / wid) ** 2;
      if (e > 1) continue;
      const i = w.idx(Math.round(cx + a * c - b * s), Math.round(cy + a * s + b * c));
      const h = hh + (1 - e) * 0.08;
      if (h > w.h[i]) { w.h[i] = h; w.set(i, col[0] * br, col[1] * br, col[2] * br); w.rough[i] = 0.75; }
    }
  }
  for (let k = 0; k < S * S / 400; k++) {
    const x = R() * S, y = R() * S;
    stroke(w, x, y, R() * Math.PI * 2, S / 45 * (0.5 + R()), 0.6, 0.5, 0.55, [0.35, 0.25, 0.14], [0.4, 0.3, 0.16], 0.8);
  }
  return w.pack(1.4);
}

export function genDirt(S = 512, seed = 14, wet = false) {
  const N = makeTileNoise(seed), w = new Work(S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const n = N.fbm(u, v, 4, 5) * 0.5 + 0.5;
    const fine = N.perlin(u * 128, v * 128, 128) * 0.5 + 0.5;
    const wo = N.worley(u, v, 22, 0.9);
    const stone = sat(1 - wo[0] / 0.38);
    const wo2 = N.worley(u + 0.37, v + 0.11, 60, 1);
    const pebble = sat(1 - wo2[0] / 0.3);
    let r = 0.36, g = 0.28, b = 0.2;
    const m = 0.75 + n * 0.45 + (fine - 0.5) * 0.2;
    r *= m; g *= m; b *= m;
    let h = n * 0.35 + fine * 0.05;
    if (stone > 0.05 && (wo[2] & 3) === 0) {
      const sb = 0.38 + (wo[2] % 7) * 0.03;
      const t = sstep(0.05, 0.3, stone);
      r = lerp(r, sb * 1.05, t); g = lerp(g, sb, t); b = lerp(b, sb * 0.9, t);
      h += Math.sqrt(stone) * 0.45;
    } else if (pebble > 0.1 && (wo2[2] & 1) === 0) {
      const t = sstep(0.1, 0.4, pebble);
      r = lerp(r, 0.42, t * 0.7); g = lerp(g, 0.38, t * 0.7); b = lerp(b, 0.33, t * 0.7);
      h += Math.sqrt(pebble) * 0.2;
    }
    w.set(i, r, g, b); w.h[i] = h; w.rough[i] = 0.88 + fine * 0.1;
  }
  return w.pack(2.2);
}

export function genMud(S = 512) {
  const N = makeTileNoise(15), w = new Work(S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const n = N.fbm(u, v, 3, 5) * 0.5 + 0.5;
    const ripples = N.ridged(u, v, 6, 3);
    const fine = N.perlin(u * 96, v * 96, 96) * 0.5 + 0.5;
    const puddle = sstep(0.42, 0.34, n);
    const m = 0.65 + n * 0.5;
    let r = 0.21 * m, g = 0.16 * m, b = 0.11 * m;
    r = lerp(r, 0.1, puddle); g = lerp(g, 0.085, puddle); b = lerp(b, 0.07, puddle);
    w.set(i, r, g, b);
    w.h[i] = Math.max(n, 0.36) * 0.8 + ripples * 0.12 * (1 - puddle) + fine * 0.03 * (1 - puddle);
    w.rough[i] = lerp(0.62 + fine * 0.2, 0.12, puddle);
  }
  return w.pack(2.5);
}

export function genRock(S = 512, seed = 16) {
  const N = makeTileNoise(seed), w = new Work(S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const rd = N.ridged(u, v, 3, 6);
    const n = N.fbm(u, v, 5, 5) * 0.5 + 0.5;
    const wo = N.worley(u, v, 7, 1);
    const crack = sstep(0.0, 0.06, wo[1] - wo[0]);
    const fine = N.perlin(u * 160, v * 160, 160) * 0.5 + 0.5;
    const m = 0.62 + n * 0.45 + (fine - 0.5) * 0.15;
    let r = 0.47 * m, g = 0.45 * m, b = 0.41 * m;
    const warm = N.fbm(u + 0.3, v + 0.7, 2, 3) * 0.5 + 0.5;
    r *= 0.92 + warm * 0.16; b *= 1.04 - warm * 0.1;
    const lichen = sstep(0.62, 0.75, N.fbm(u + 0.5, v, 8, 4) * 0.5 + 0.5) * sstep(0.4, 0.6, rd);
    r = lerp(r, 0.5, lichen * 0.6); g = lerp(g, 0.52, lichen * 0.6); b = lerp(b, 0.3, lichen * 0.6);
    r *= 0.55 + crack * 0.45; g *= 0.55 + crack * 0.45; b *= 0.55 + crack * 0.45;
    w.set(i, r, g, b);
    w.h[i] = rd * 0.7 + n * 0.3 - (1 - crack) * 0.25 + fine * 0.04;
    w.rough[i] = 0.78 + fine * 0.15 - lichen * 0.05;
  }
  return w.pack(3);
}

export function genAsphalt(S = 512) {
  const N = makeTileNoise(17), w = new Work(S), R = N.rand;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const n = N.fbm(u, v, 4, 4) * 0.5 + 0.5;
    const grain = R();
    // grietas: malla "piel de cocodrilo" (worley fino) donde el firme está cansado + grietas largas (worley grueso)
    const wj = N.perlin(u * 20, v * 20, 20) * 0.5 + 0.5;
    // coordenadas deformadas para que las grietas serpenteen (desplazamiento periódico: sigue siendo tileable)
    const qx = u + N.fbm(u + 0.5, v, 6, 3) * 0.035, qy = v + N.fbm(u, v + 0.5, 6, 3) * 0.035;
    const wo = N.worley(qx, qy, 3, 1);
    const crackL = 1 - sstep(0.0, 0.012 + 0.012 * wj, wo[1] - wo[0]);
    const wf = N.worley(qx + 0.31, qy + 0.17, 13, 1);
    const crackF = 1 - sstep(0.0, 0.018 + 0.016 * wj, wf[1] - wf[0]);
    const fatigue = sstep(0.64, 0.74, N.fbm(u + 0.2, v + 0.4, 3, 3) * 0.5 + 0.5) * (0.4 + 0.6 * wj);
    const c = Math.max(crackL * sstep(0.56, 0.66, N.fbm(u + 0.9, v + 0.6, 2, 3) * 0.5 + 0.5), crackF * fatigue);
    // grietas selladas con alquitrán (franja negra brillante más ancha que la grieta)
    const seal = (1 - sstep(0.0, 0.05 + 0.03 * wj, wo[1] - wo[0])) * sstep(0.5, 0.56, N.fbm(u + 0.45, v + 0.85, 2, 2) * 0.5 + 0.5);
    // árido: piedrecitas claras que asoman por el desgaste
    const agg = grain > 0.9 ? 0.05 + (grain - 0.9) * 1.4 : 0;
    const m = 0.24 + n * 0.09 + grain * 0.04 + agg;
    // parches de reparación (asfalto más nuevo y oscuro, con borde marcado)
    //   rectángulos en una rejilla 3×5 (alineada con la textura), uno de cada ~4 celdas
    const pcx = Math.floor(u * 3), pcy = Math.floor(v * 5), fx = u * 3 - pcx, fy = v * 5 - pcy;
    const ph = Math.abs(Math.sin(pcx * 127.1 + pcy * 311.7) * 43758.5453) % 1;
    const ph2 = Math.abs(Math.sin(pcx * 269.5 + pcy * 183.3) * 43758.5453) % 1;
    const ex = 0.08 + ph2 * 0.18, ey = 0.1 + (1 - ph2) * 0.15;
    const inR = Math.min(fx - ex, 1 - ex - fx, fy - ey, 1 - ey - fy);
    const patch = ph > 0.84 ? sstep(0.0, 0.006, inR) : 0;
    const patchEdge = patch * (1 - sstep(0.006, 0.03, inR));
    // manchas de aceite / goma
    const oil = sstep(0.62, 0.8, N.fbm(u + 0.13, v + 0.77, 3, 3) * 0.5 + 0.5);
    let base = lerp(m, 0.21 + n * 0.05 + grain * 0.03, patch);
    base *= 1 - oil * 0.28;
    base = lerp(base, 0.07, seal * (1 - patch) * 0.85);
    base *= 1 - c * 0.7 * (1 - patch);
    base *= 1 - patchEdge * 0.35;
    w.set(i, base * 1.03, base * 1.0, base * 0.96);
    w.h[i] = 0.5 + grain * 0.06 + agg * 0.4 - c * 0.55 * (1 - patch) + n * 0.08 + seal * 0.04 - patchEdge * 0.1;
    w.rough[i] = 0.86 + grain * 0.1 - patch * 0.12 - seal * 0.35 - oil * 0.15;
  }
  return w.pack(2);
}

export function genPlowed(S = 512) {
  const N = makeTileNoise(18), w = new Work(S);
  const rows = 12;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const warp = N.fbm(u, v, 2, 3) * 0.04;
    const f = (v + warp) * rows;
    const ridge = Math.pow(Math.abs(Math.sin(f * Math.PI)), 0.7);
    const clod = N.fbm(u, v, 24, 3) * 0.5 + 0.5;
    const n = N.fbm(u, v, 4, 4) * 0.5 + 0.5;
    const h = ridge * 0.6 + clod * 0.3 + n * 0.1;
    const m = 0.55 + h * 0.55;
    w.set(i, 0.33 * m, 0.24 * m, 0.16 * m);
    w.h[i] = h; w.rough[i] = 0.9 + clod * 0.08;
  }
  return w.pack(3);
}

// ───────────── Materiales de construcción ─────────────
export function genBrick(S = 512) {
  const N = makeTileNoise(21), w = new Work(S);
  const cols = 4, rows = 14, mortar = 0.06;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const ry = v * rows, row = Math.floor(ry), fy = ry - row;
    const off = (row & 1) * 0.5;
    const rx = (u * cols + off), col = Math.floor(rx), fxx = rx - col;
    const wrapCol = ((col % cols) + cols) % cols;
    const id = (row * 17 + wrapCol * 31) % 97;
    const edgeN = N.perlin(u * 64, v * 64, 64) * 0.035;
    const dx = Math.min(fxx, 1 - fxx) * (1 / cols) * rows; // en unidades de fila
    const dy = Math.min(fy, 1 - fy);
    const d = Math.min(dx, dy) + edgeN;
    const isBrick = sstep(mortar * 0.6, mortar * 1.1, d);
    const n = N.fbm(u, v, 16, 3) * 0.5 + 0.5;
    const tone = 0.75 + ((id * 37) % 23) / 23 * 0.45;
    const burnt = ((id * 13) % 11) === 0 ? 0.6 : 1;
    let r = 0.5 * tone * burnt, g = 0.24 * tone * burnt, b = 0.16 * tone * burnt;
    r *= 0.85 + n * 0.3; g *= 0.85 + n * 0.3; b *= 0.85 + n * 0.3;
    const mr = 0.55 + n * 0.1;
    r = lerp(mr, r, isBrick); g = lerp(mr * 0.96, g, isBrick); b = lerp(mr * 0.88, b, isBrick);
    w.set(i, r, g, b);
    w.h[i] = isBrick * (0.6 + n * 0.15) + (1 - isBrick) * 0.1 * n;
    w.rough[i] = lerp(0.95, 0.82 + n * 0.1, isBrick);
  }
  return w.pack(2.4);
}

export function genPlaster(S = 512) {
  const N = makeTileNoise(22), w = new Work(S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const n = N.fbm(u, v, 6, 6) * 0.5 + 0.5;
    const fine = N.perlin(u * 128, v * 128, 128) * 0.5 + 0.5;
    const stain = sstep(0.55, 0.8, N.fbm(u + 0.4, v * 0.5, 3, 4) * 0.5 + 0.5);
    const wo = N.worley(u, v, 4, 1);
    const crack = (1 - sstep(0, 0.012, wo[1] - wo[0])) * sstep(0.55, 0.65, N.fbm(u, v + 0.3, 3, 3) * 0.5 + 0.5);
    const m = 0.78 + n * 0.18 + fine * 0.05 - stain * 0.18;
    w.set(i, m * (1 - crack * 0.5), m * 0.97 * (1 - crack * 0.5), m * 0.92 * (1 - crack * 0.5));
    w.h[i] = n * 0.4 + fine * 0.1 - crack * 0.4;
    w.rough[i] = 0.9 + fine * 0.08;
  }
  return w.pack(1.5);
}

export function genConcrete(S = 512) {
  const N = makeTileNoise(23), w = new Work(S), R = N.rand;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const n = N.fbm(u, v, 5, 5) * 0.5 + 0.5;
    const pore = R() > 0.985 ? 1 : 0;
    const board = Math.abs(((v * 4) % 1) - 0.5) > 0.49 ? 1 : 0; // juntas de encofrado
    const grain = N.perlin(u * 64, v * 4, 64) * 0.5 + 0.5;
    const stain = sstep(0.5, 0.85, N.fbm(u * 0.5 + 0.2, v, 2, 4) * 0.5 + 0.5);
    const m = 0.52 + n * 0.14 + grain * 0.04 - stain * 0.12 - pore * 0.15 - board * 0.06;
    w.set(i, m, m * 0.99, m * 0.96);
    w.h[i] = 0.5 + n * 0.25 - pore * 0.4 - board * 0.2 + grain * 0.05;
    w.rough[i] = 0.86 + n * 0.1;
  }
  return w.pack(1.8);
}

export function genWood(S = 512, weathered = true) {
  const N = makeTileNoise(24), w = new Work(S);
  const planks = 8;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const pu = u * planks, p = Math.floor(pu), fu = pu - p;
    const pid = ((p % planks) + planks) % planks;
    const gap = sstep(0.0, 0.04, Math.min(fu, 1 - fu));
    const grain = N.perlin(u * 64 + pid * 3.1, v * 4, 64) * 0.5 + 0.5;
    const rings = 0.5 + 0.5 * Math.sin((grain * 10 + fu * 3) * Math.PI);
    const n = N.fbm(u, v, 4, 4) * 0.5 + 0.5;
    const tone = 0.8 + ((pid * 7) % 5) * 0.08;
    let r = (weathered ? 0.42 : 0.45) * tone, g = (weathered ? 0.36 : 0.31) * tone, b = (weathered ? 0.29 : 0.2) * tone;
    const k = 0.75 + rings * 0.2 + n * 0.15;
    r *= k; g *= k; b *= k;
    r *= 0.3 + gap * 0.7; g *= 0.3 + gap * 0.7; b *= 0.3 + gap * 0.7;
    w.set(i, r, g, b);
    w.h[i] = gap * (0.6 + rings * 0.1 + grain * 0.1);
    w.rough[i] = 0.8 + n * 0.15;
  }
  return w.pack(2);
}

export function genRoofTiles(S = 512) {
  const N = makeTileNoise(25), w = new Work(S);
  const rows = 6, cols = 5;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const ry = v * rows, row = Math.floor(ry), fy = ry - row;
    const rx = u * cols + (row & 1) * 0.5, col = Math.floor(rx), fx = rx - col;
    const id = (row * 13 + (((col % cols) + cols) % cols) * 7) % 29;
    const curve = Math.sin(fx * Math.PI);
    const lap = fy; // cada teja solapa la siguiente
    const h = curve * 0.5 + lap * 0.4;
    const n = N.fbm(u, v, 8, 4) * 0.5 + 0.5;
    const moss = sstep(0.6, 0.75, N.fbm(u + 0.1, v + 0.6, 3, 4) * 0.5 + 0.5);
    const tone = 0.8 + (id % 7) * 0.05;
    let r = 0.55 * tone, g = 0.27 * tone, b = 0.17 * tone;
    const k = 0.6 + h * 0.4 + n * 0.2;
    r *= k; g *= k; b *= k;
    r = lerp(r, 0.22, moss * 0.6); g = lerp(g, 0.24, moss * 0.6); b = lerp(b, 0.12, moss * 0.6);
    const edge = sstep(0.0, 0.05, 1 - fy);
    r *= 0.5 + edge * 0.5; g *= 0.5 + edge * 0.5; b *= 0.5 + edge * 0.5;
    w.set(i, r, g, b); w.h[i] = h * edge; w.rough[i] = 0.75 + n * 0.15;
  }
  return w.pack(3);
}

export function genPaintedMetal(S = 512, paint = [0.27, 0.3, 0.2], rustAmount = 0.55, seed = 26) {
  const N = makeTileNoise(seed), w = new Work(S), R = N.rand;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const n = N.fbm(u, v, 4, 6) * 0.5 + 0.5;
    const rust = sstep(rustAmount, rustAmount + 0.08, n + (N.perlin(u * 32, v * 32, 32)) * 0.08);
    const streak = sstep(0.55, 0.8, N.fbm(u * 0.25, v * 2, 6, 3) * 0.5 + 0.5) * 0.3;
    const fine = N.perlin(u * 128, v * 128, 128) * 0.5 + 0.5;
    let r = paint[0] * (0.85 + fine * 0.2), g = paint[1] * (0.85 + fine * 0.2), b = paint[2] * (0.85 + fine * 0.2);
    r = lerp(r, 0.36 * (0.8 + fine * 0.4), rust); g = lerp(g, 0.18 * (0.8 + fine * 0.4), rust); b = lerp(b, 0.09, rust);
    r *= 1 - streak * 0.5; g *= 1 - streak * 0.5; b *= 1 - streak * 0.45;
    const scratch = R() > 0.997 ? 0.25 : 0;
    w.set(i, r + scratch, g + scratch, b + scratch);
    w.h[i] = 0.5 - rust * 0.15 + fine * rust * 0.2;
    w.rough[i] = lerp(0.5 + fine * 0.1, 0.92, rust);
  }
  return w.pack(1.5);
}

export function genCharred(S = 512) {
  const N = makeTileNoise(27), w = new Work(S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const n = N.fbm(u, v, 4, 6) * 0.5 + 0.5;
    const rust = sstep(0.45, 0.65, N.fbm(u + 0.3, v + 0.1, 6, 4) * 0.5 + 0.5);
    const fine = N.perlin(u * 128, v * 128, 128) * 0.5 + 0.5;
    const k = 0.07 + n * 0.08 + fine * 0.03;
    w.set(i, lerp(k, 0.3 * (0.6 + n), rust), lerp(k * 0.95, 0.15 * (0.6 + n), rust), lerp(k * 0.9, 0.08, rust));
    w.h[i] = n * 0.5 + fine * 0.15 + rust * 0.1;
    w.rough[i] = 0.75 + fine * 0.2;
  }
  return w.pack(2.5);
}

export function genBark(S = 256, seed = 28, pal = [0.3, 0.25, 0.2]) {
  const N = makeTileNoise(seed), w = new Work(S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const fiss = N.ridged(u, v, 6, 4);
    const strand = N.perlin(u * 16, v * 2, 16) * 0.5 + 0.5;
    const n = N.fbm(u, v, 4, 4) * 0.5 + 0.5;
    const ridge = Math.pow(1 - fiss, 2) * 0.5 + strand * 0.5;
    const k = 0.45 + ridge * 0.6 + n * 0.2;
    const moss = sstep(0.62, 0.72, N.fbm(u + 0.5, v, 3, 3) * 0.5 + 0.5);
    w.set(i, lerp(pal[0] * k, 0.2, moss * 0.6), lerp(pal[1] * k, 0.24, moss * 0.6), lerp(pal[2] * k, 0.1, moss * 0.6));
    w.h[i] = ridge; w.rough[i] = 0.9;
  }
  return w.pack(3);
}

export function genBurlap(S = 256, tint = [0.52, 0.45, 0.32], seed = 29) {
  const N = makeTileNoise(seed), w = new Work(S);
  const f = S / 4;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const wx = Math.sin(u * f * Math.PI * 2), wy = Math.sin(v * f * Math.PI * 2);
    const weave = (wx * 0.5 + 0.5) * ((Math.floor(v * f * 2) & 1) ? 1 : 0.6) + (wy * 0.5 + 0.5) * ((Math.floor(u * f * 2) & 1) ? 1 : 0.6);
    const n = N.fbm(u, v, 4, 5) * 0.5 + 0.5;
    const stain = sstep(0.55, 0.8, N.fbm(u + 0.3, v + 0.2, 3, 4) * 0.5 + 0.5);
    const k = (0.75 + weave * 0.15 + n * 0.25) * (1 - stain * 0.35);
    w.set(i, tint[0] * k, tint[1] * k, tint[2] * k);
    w.h[i] = weave * 0.3 + n * 0.2; w.rough[i] = 0.96;
  }
  return w.pack(2);
}

export function genRubble(S = 512) {
  const N = makeTileNoise(30), w = new Work(S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const wo = N.worley(u, v, 14, 1);
    const id = wo[2];
    const chunk = sstep(0.0, 0.08, wo[1] - wo[0]);
    const n = N.fbm(u, v, 8, 4) * 0.5 + 0.5;
    const kind = id % 4;
    let r, g, b;
    if (kind === 0) { r = 0.48; g = 0.25; b = 0.17; } else if (kind === 1) { r = 0.6; g = 0.58; b = 0.54; } else if (kind === 2) { r = 0.42; g = 0.4; b = 0.37; } else { r = 0.68; g = 0.64; b = 0.56; }
    const k = (0.7 + n * 0.4) * (0.35 + chunk * 0.65);
    w.set(i, r * k, g * k, b * k);
    w.h[i] = chunk * (0.5 + (id % 5) * 0.1) * (1 - wo[0] * 0.5) + n * 0.1; w.rough[i] = 0.92;
  }
  return w.pack(3);
}

// ───────────── Texturas con transparencia (vegetación) ─────────────
/** Da a los píxeles transparentes el color medio de los opacos, para que el filtrado y los mipmaps no oscurezcan los bordes. */
function bleedTransparent(r, g, b, a, n) {
  let sr = 0, sg = 0, sb = 0, c = 0;
  for (let i = 0; i < n; i++) if (a[i] > 0) { sr += r[i]; sg += g[i]; sb += b[i]; c++; }
  if (!c) return;
  sr /= c; sg /= c; sb /= c;
  for (let i = 0; i < n; i++) if (!(a[i] > 0)) { r[i] = sr; g[i] = sg; b[i] = sb; }
}

/** Racimo de hojas de caducifolio (RGBA con alfa). */
export function genLeafCluster(S = 512, seed = 31, pal = null) {
  const N = makeTileNoise(seed), R = N.rand;
  const w = new Work(S);
  w.a = new Float32Array(S * S);
  const cols = pal || [[0.2, 0.3, 0.09], [0.25, 0.34, 0.1], [0.17, 0.25, 0.08], [0.3, 0.36, 0.12], [0.22, 0.27, 0.07]];
  const leaves = 70;
  const cx0 = S / 2, cy0 = S / 2;
  // ramita central
  for (let k = 0; k < 5; k++) {
    stroke(w, cx0 + (R() - 0.5) * S * 0.1, S * 0.95, -Math.PI / 2 + (R() - 0.5) * 0.9, S * 0.45 * (0.6 + R() * 0.4), 1.6, 0.2, 0.2, [0.2, 0.15, 0.1], [0.22, 0.17, 0.1]);
  }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) if (w.h[y * S + x] > 0) w.a[y * S + x] = 1;
  for (let k = 0; k < leaves; k++) {
    const ang0 = R() * Math.PI * 2, rad = Math.sqrt(R()) * S * 0.4;
    const cx = cx0 + Math.cos(ang0) * rad, cy = cy0 + Math.sin(ang0) * rad * 0.9;
    const ang = R() * Math.PI * 2, len = S * (0.045 + R() * 0.03), wid = len * 0.45;
    const col = cols[Math.floor(R() * cols.length)];
    const br = 0.75 + R() * 0.5;
    const c = Math.cos(ang), s = Math.sin(ang);
    for (let a = -len; a <= len; a += 0.7) for (let b = -wid; b <= wid; b += 0.7) {
      const t = a / len;
      const halfW = wid * Math.sin((t * 0.5 + 0.5) * Math.PI) ** 0.8;
      if (Math.abs(b) > halfW) continue;
      const px = Math.round(cx + a * c - b * s), py = Math.round(cy + a * s + b * c);
      if (px < 0 || py < 0 || px >= S || py >= S) continue;
      const i = py * S + px;
      const vein = Math.abs(b) < 0.8 ? 1.15 : 1;
      const shade = (0.8 + 0.2 * (b / wid)) * vein;
      w.set(i, col[0] * br * shade, col[1] * br * shade, col[2] * br * shade);
      w.a[i] = 1;
    }
  }
  return w.pack(0, false);
}

/** Rama de pino (tarjeta horizontal: tallo de izquierda a derecha, agujas a los lados). */
export function genPineBranch(S = 512, seed = 32) {
  const N = makeTileNoise(seed), R = N.rand;
  const w = new Work(S);
  w.a = new Float32Array(S * S);
  const y0 = S * 0.5;
  const draw = (x, y, ang, len, wd, col) => {
    const c = Math.cos(ang), s = Math.sin(ang);
    for (let t = 0; t < len; t += 0.6) {
      for (let k = -wd; k <= wd; k += 0.6) {
        const px = Math.round(x + c * t - s * k), py = Math.round(y + s * t + c * k);
        if (px < 0 || py < 0 || px >= S || py >= S) continue;
        const i = py * S + px;
        const f = t / len;
        w.set(i, col[0] * (0.7 + f * 0.5), col[1] * (0.7 + f * 0.5), col[2] * (0.7 + f * 0.5));
        w.a[i] = 1;
      }
    }
  };
  // tallo principal + ramillas
  const twigs = [[0, y0, 0, S * 0.98]];
  for (let k = 0; k < 7; k++) {
    const x = S * (0.15 + k * 0.11), side = k & 1 ? 1 : -1;
    twigs.push([x, y0, side * (0.5 + R() * 0.3), S * (0.25 - k * 0.022)]);
  }
  const cols = [[0.1, 0.17, 0.08], [0.13, 0.2, 0.09], [0.09, 0.15, 0.07], [0.15, 0.22, 0.1]];
  for (const [tx, ty, ta, tl] of twigs) {
    const c = Math.cos(ta), s = Math.sin(ta);
    for (let t = 0; t < tl; t += 2.2) {
      const px = tx + c * t, py = ty + s * t;
      const taper = 1 - (t / tl) * 0.6;
      for (const side of [-1, 1]) {
        const na = ta + side * (0.9 + R() * 0.4);
        draw(px, py, na, S * 0.07 * taper * (0.7 + R() * 0.5), 0.7, cols[Math.floor(R() * cols.length)]);
      }
    }
    draw(tx, ty, ta, tl, 1.4, [0.2, 0.14, 0.09]);
  }
  return w.pack(0, false);
}

/** Siluetas para árboles lejanos: mitad izquierda conífera, mitad derecha caducifolio. */
export function genTreeImpostor(S = 256, seed = 33) {
  const N = makeTileNoise(seed), R = N.rand;
  const W = S * 2;
  const w = new Work(W); // usamos solo W x S
  w.a = new Float32Array(W * W);
  const put = (x, y, col) => {
    if (x < 0 || y < 0 || x >= W || y >= S) return;
    const i = y * W + x; w.set(i, col[0], col[1], col[2]); w.a[i] = 1;
  };
  // Conífera
  for (let y = 0; y < S; y++) {
    const t = y / S; // 0 arriba
    const halfW = t < 0.04 ? 1 : (S * 0.42) * Math.pow(t, 0.95) * (0.82 + 0.18 * Math.sin(t * 40));
    for (let x = -halfW; x <= halfW; x++) {
      const nx = N.perlin((x + S) / S * 24, y / S * 24, 48);
      if (Math.abs(x) > halfW * (0.75 + nx * 0.3)) continue;
      const shade = 0.6 + 0.4 * (1 - Math.abs(x) / Math.max(1, halfW)) + nx * 0.15;
      if (t > 0.92) { if (Math.abs(x) < S * 0.02) put(Math.round(S / 2 + x), y, [0.2, 0.15, 0.1]); continue; }
      put(Math.round(S / 2 + x), y, [0.12 * shade, 0.2 * shade, 0.1 * shade]);
    }
  }
  // Caducifolio: blobs
  for (let k = 0; k < 26; k++) {
    const cx = S + S / 2 + (R() - 0.5) * S * 0.55, cy = S * (0.18 + R() * 0.45), rr = S * (0.1 + R() * 0.12);
    for (let y = -rr; y <= rr; y++) for (let x = -rr; x <= rr; x++) {
      const d = Math.hypot(x, y) / rr;
      const nn = N.perlin((cx + x) / W * 32, (cy + y) / S * 16, 32) * 0.35;
      if (d > 0.85 + nn) continue;
      const shade = 0.65 + (-y / rr) * 0.25 + nn;
      put(Math.round(cx + x), Math.round(cy + y), [0.17 * shade, 0.24 * shade, 0.1 * shade]);
    }
  }
  for (let y = Math.floor(S * 0.55); y < S; y++) for (let x = -S * 0.025; x <= S * 0.025; x++) put(Math.round(S * 1.5 + x), y, [0.18, 0.14, 0.1]);
  // Empaquetar sólo W x S
  bleedTransparent(w.r, w.g, w.b, w.a, W * S);
  const out = new Uint8Array(W * S * 4);
  for (let i = 0; i < W * S; i++) {
    out[i * 4] = clamp255(w.r[i]); out[i * 4 + 1] = clamp255(w.g[i]); out[i * 4 + 2] = clamp255(w.b[i]); out[i * 4 + 3] = w.a[i] ? 255 : 0;
  }
  return { width: W, height: S, albedo: out };
}

/** Textura de barril: pintura con franja, óxido y abolladuras (u alrededor, v altura). */
export function genBarrel(S = 256, paint = [0.45, 0.08, 0.06], band = [0.75, 0.62, 0.12], seed = 34) {
  const N = makeTileNoise(seed), w = new Work(S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const n = N.fbm(u, v, 4, 5) * 0.5 + 0.5;
    const rib = Math.abs(v - 0.33) < 0.012 || Math.abs(v - 0.66) < 0.012 ? 1 : 0;
    const isBand = v > 0.42 && v < 0.56 ? 1 : 0;
    const rust = sstep(0.6, 0.7, n + (1 - Math.min(v, 1 - v) * 4) * 0.12);
    let col = isBand ? band : paint;
    let r = col[0] * (0.8 + n * 0.3), g = col[1] * (0.8 + n * 0.3), b = col[2] * (0.8 + n * 0.3);
    r = lerp(r, 0.32, rust); g = lerp(g, 0.16, rust); b = lerp(b, 0.08, rust);
    w.set(i, r, g, b);
    w.h[i] = rib * 0.6 + n * 0.1 - rust * 0.05;
    w.rough[i] = lerp(0.45, 0.9, rust);
  }
  return w.pack(2);
}

/** Corteza de abedul: blanca, con lenticelas oscuras horizontales y manchas negras. (u alrededor, v a lo largo) */
export function genBirchBark(S = 256, seed = 38) {
  const N = makeTileNoise(seed), w = new Work(S), R = N.rand;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const n = N.fbm(u, v, 4, 4) * 0.5 + 0.5;
    const peel = N.perlin(u * 3, v * 24, 3) * 0.5 + 0.5;
    const k = 0.82 + n * 0.2 - peel * 0.08;
    w.set(i, 0.8 * k, 0.78 * k, 0.72 * k);
    w.h[i] = 0.5 + n * 0.1; w.rough[i] = 0.75;
  }
  // lenticelas: trazos horizontales cortos y oscuros
  for (let k = 0; k < S * 1.6; k++) {
    const x = R() * S, y = R() * S, len = S / 30 * (0.4 + R() * 1.4);
    const c = 0.06 + R() * 0.12;
    stroke(w, x, y, (R() - 0.5) * 0.12, len, 0.7 + R() * 0.8, 0.2, 0.2, [c, c * 0.95, c * 0.9], [c, c * 0.95, c * 0.9], 0.9);
  }
  // manchas negras grandes (nudos y grietas de la base)
  for (let k = 0; k < 7; k++) {
    const cx = R() * S, cy = R() * S, rx = S * (0.03 + R() * 0.05), ry = rx * (0.4 + R() * 0.4);
    for (let a = -rx; a <= rx; a++) for (let b = -ry; b <= ry; b++) {
      if ((a / rx) ** 2 + (b / ry) ** 2 > 1) continue;
      const i = w.idx(Math.round(cx + a), Math.round(cy + b));
      w.set(i, 0.07, 0.065, 0.06); w.h[i] = 0.3; w.rough[i] = 0.95;
    }
  }
  return w.pack(2);
}

/** Normales de ondas de agua (RGB) + ruido de espuma en A. Tileable. */
export function genWaterNormal(S = 256) {
  const N = makeTileNoise(77), w = new Work(S);
  const foam = new Uint8Array(S * S);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    w.h[i] = N.fbm(u, v, 4, 4) * 0.6 + N.fbm(u + 0.43, v + 0.17, 10, 2) * 0.12 + (1 - N.ridged(u + 0.2, v + 0.6, 5, 3)) * 0.2;
    // espuma en jirones: fBm estirado + algo de ridged
    foam[i] = clamp255(sat(N.fbm(u, v, 6, 4) * 0.7 + 0.5 + (N.ridged(u + 0.5, v, 12, 2) - 0.5) * 0.4));
  }
  const out = w.pack(1.6).normal;
  for (let i = 0; i < S * S; i++) out[i * 4 + 3] = foam[i];
  return out;
}

/** Textura de ruido macro (4 canales independientes) para variación a gran escala. */
export function genMacroNoise(S = 256) {
  const N = makeTileNoise(40);
  const out = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, o = (y * S + x) * 4;
    out[o] = clamp255(N.fbm(u, v, 4, 5) * 0.5 + 0.5);
    out[o + 1] = clamp255(N.fbm(u + 0.31, v + 0.57, 8, 4) * 0.5 + 0.5);
    out[o + 2] = clamp255(N.fbm(u + 0.71, v + 0.13, 16, 3) * 0.5 + 0.5);
    out[o + 3] = clamp255(N.ridged(u, v, 4, 4));
  }
  return { size: S, data: out };
}

/** Sillería: bloques de piedra caliza tallada con juntas finas, desgaste y manchas de humedad. */
export function genAshlar(S = 512) {
  const N = makeTileNoise(61), w = new Work(S);
  const rows = 8;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const ry = v * rows, row = Math.floor(ry), fy = ry - row;
    const cols = (row % 3 === 0) ? 3 : 4; // hiladas de bloques largos y cortos
    const off = ((row * 7) % 5) / 5;
    const rx = u * cols + off, col = Math.floor(rx), fxx = rx - col;
    const wc = ((col % cols) + cols) % cols;
    const id = (row * 29 + wc * 41) % 101;
    const edgeN = N.perlin(u * 48, v * 48, 48) * 0.02;
    const dx = Math.min(fxx, 1 - fxx) * rows / cols, dy = Math.min(fy, 1 - fy);
    const d = Math.min(dx, dy) + edgeN;
    const isBlock = sstep(0.025, 0.06, d);
    const bevel = sstep(0.04, 0.14, d);
    const n = N.fbm(u, v, 12, 4) * 0.5 + 0.5;
    const fine = N.perlin(u * 160, v * 160, 160) * 0.5 + 0.5;
    const stain = sstep(0.5, 0.85, N.fbm(u * 0.7, v * 0.35 + 0.2, 3, 4) * 0.5 + 0.5);
    const tone = 0.86 + ((id * 13) % 17) / 17 * 0.2;
    let r = 0.74 * tone, g = 0.68 * tone, b = 0.57 * tone;
    const k = 0.84 + n * 0.22 + fine * 0.06 - stain * 0.22;
    r *= k; g *= k; b *= k * 0.98;
    const m = 0.42 + n * 0.08;
    r = lerp(m, r, isBlock); g = lerp(m * 0.97, g, isBlock); b = lerp(m * 0.9, b, isBlock);
    w.set(i, r, g, b);
    w.h[i] = isBlock * (0.55 + bevel * 0.25 + n * 0.12 + fine * 0.04);
    w.rough[i] = lerp(0.96, 0.8 + fine * 0.12, isBlock);
  }
  return w.pack(2.6);
}

/** Tejas planas de pizarra (gris azulado), para la catedral. */
export function genSlate(S = 512) {
  const N = makeTileNoise(62), w = new Work(S);
  const rows = 10, cols = 7;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, i = y * S + x;
    const ry = v * rows, row = Math.floor(ry), fy = ry - row;
    const rx = u * cols + (row & 1) * 0.5, col = Math.floor(rx), fx = rx - col;
    const id = (row * 11 + (((col % cols) + cols) % cols) * 5) % 23;
    const n = N.fbm(u, v, 10, 4) * 0.5 + 0.5;
    const side = sstep(0, 0.05, Math.min(fx, 1 - fx));
    const edge = sstep(0.0, 0.06, 1 - fy);
    const tone = 0.82 + (id % 6) * 0.06;
    const k = (0.7 + fy * 0.3 + n * 0.2) * (0.45 + 0.55 * side * edge);
    w.set(i, 0.36 * tone * k, 0.39 * tone * k, 0.44 * tone * k);
    w.h[i] = (0.3 + fy * 0.5) * side * edge;
    w.rough[i] = 0.55 + n * 0.25;
  }
  return w.pack(2.4);
}

/**
 * Vidriera emplomada (ventana ojival o rosetón). kind 'lancet' (W×2W) o 'rose' (S×S).
 * Alfa 0 en los vidrios rotos (huecos de metralla); el plomo es oscuro.
 */
export function genStainedGlass(S = 256, kind = 'lancet', seed = 63) {
  const N = makeTileNoise(seed), R = N.rand;
  const Wd = S, Hd = kind === 'rose' ? S : S * 2;
  const out = new Uint8Array(Wd * Hd * 4);
  const PAL = [[0.1, 0.18, 0.62], [0.62, 0.08, 0.08], [0.85, 0.62, 0.12], [0.12, 0.45, 0.2], [0.42, 0.12, 0.5], [0.12, 0.3, 0.7], [0.75, 0.35, 0.08]];
  // agujeros de metralla
  const holes = [];
  for (let k = 0; k < 7; k++) holes.push([R() * Wd, R() * Hd, (0.04 + R() * 0.1) * Wd]);
  for (let y = 0; y < Hd; y++) for (let x = 0; x < Wd; x++) {
    const o = (y * Wd + x) * 4;
    let lead = 0, cell = 0;
    if (kind === 'rose') {
      const dx = (x + 0.5) / Wd - 0.5, dy = (y + 0.5) / Hd - 0.5;
      const r = Math.hypot(dx, dy) * 2, a = Math.atan2(dy, dx);
      const petals = 12, ap = ((a / (Math.PI * 2)) * petals + petals) % 1;
      const rings = [0.18, 0.42, 0.7, 0.94];
      for (const rr of rings) if (Math.abs(r - rr) < 0.018) lead = 1;
      if (r > 0.18 && Math.min(ap, 1 - ap) < 0.035) lead = 1;
      const ring = r < 0.18 ? 0 : r < 0.42 ? 1 : r < 0.7 ? 2 : 3;
      const seg = Math.floor(((a / (Math.PI * 2)) * petals + petals)) % petals;
      // pétalos interiores redondeados
      if (ring === 2) { const pr = Math.abs(ap - 0.5) * 2; if (Math.abs(r - (0.56 + 0.1 * Math.cos(pr * Math.PI))) < 0.015) lead = 1; }
      cell = ring === 0 ? 2 : (ring * 3 + (seg % (ring === 1 ? 2 : 3))) % PAL.length;
      if (r > 0.98) { out[o + 3] = 0; continue; }
    } else {
      const u = x / Wd, v = y / Hd;
      // rombos (losanges) + medallón central
      const q = 10, a = (u * q + v * q * 2), b = (u * q - v * q * 2);
      const fa = a - Math.floor(a), fb = b - Math.floor(b);
      if (Math.min(fa, 1 - fa) < 0.06 || Math.min(fb, 1 - fb) < 0.06) lead = 1;
      const cx = 0.5, cy = 0.42, md = Math.hypot((u - cx) * 1, (v - cy) * 2);
      if (Math.abs(md - 0.36) < 0.012 || Math.abs(md - 0.2) < 0.01) lead = 1;
      const ci = (Math.floor(a) * 3 + Math.floor(b) * 5) & 0xff;
      cell = md < 0.2 ? 2 : md < 0.36 ? (ci % 2 ? 1 : 0) : (ci % 5 === 0 ? 3 : ci % 7 === 0 ? 2 : 5);
      if (Math.abs(u - 0.5) > 0.47 || v < 0.015 || v > 0.985) lead = 1; // marco
    }
    let broken = false;
    for (const h of holes) if (Math.hypot(x - h[0], y - h[1]) < h[2] * (0.75 + 0.35 * N.perlin(x / 12, y / 12, 64))) broken = true;
    if (broken && !lead) { out[o + 3] = 0; continue; }
    const n = N.perlin(x / Wd * 24, y / Hd * 24, 64) * 0.5 + 0.5;
    const c = PAL[cell];
    const k = lead ? 0 : 0.75 + n * 0.45;
    out[o] = clamp255(lead ? 0.05 : c[0] * k); out[o + 1] = clamp255(lead ? 0.05 : c[1] * k); out[o + 2] = clamp255(lead ? 0.06 : c[2] * k);
    out[o + 3] = 255;
  }
  return { width: Wd, height: Hd, albedo: out };
}
