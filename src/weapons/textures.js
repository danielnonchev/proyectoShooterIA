// Texturas procedurales (canvas) para armas, guantes, uniforme, fogonazos y humo.
// Todo se genera una sola vez y se cachea.
import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';

const cache = new Map();

function canvas(w, h = w) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function finish(c, { srgb = true, repeat = true, mip = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  t.anisotropy = 4;
  t.generateMipmaps = mip;
  t.needsUpdate = true;
  return t;
}

function cached(key, fn) {
  if (!cache.has(key)) cache.set(key, fn());
  return cache.get(key);
}

/** Ruido de valor tileable en una rejilla (para manchas suaves). */
function valueNoise(rand, size, cells) {
  const g = new Float32Array(cells * cells);
  for (let i = 0; i < g.length; i++) g[i] = rand();
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells, fy = (y / size) * cells;
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      const tx = fx - x0, ty = fy - y0;
      const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
      const a = g[(y0 % cells) * cells + (x0 % cells)], b = g[(y0 % cells) * cells + ((x0 + 1) % cells)];
      const c = g[((y0 + 1) % cells) * cells + (x0 % cells)], d = g[((y0 + 1) % cells) * cells + ((x0 + 1) % cells)];
      out[y * size + x] = (a + (b - a) * sx) * (1 - sy) + (c + (d - c) * sx) * sy;
    }
  }
  return out;
}

function fbm(rand, size, octaves = 4, base = 4) {
  const out = new Float32Array(size * size);
  let amp = 0.5, total = 0;
  for (let o = 0; o < octaves; o++) {
    const n = valueNoise(rand, size, base << o);
    for (let i = 0; i < out.length; i++) out[i] += n[i] * amp;
    total += amp; amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

/** Convierte un mapa de alturas en un mapa de normales (tileable). */
function heightToNormal(h, size, strength = 2) {
  const c = canvas(size);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const l = h[y * size + ((x - 1 + size) % size)], r = h[y * size + ((x + 1) % size)];
      const u = h[((y - 1 + size) % size) * size + x], d = h[((y + 1) % size) * size + x];
      let nx = (l - r) * strength, ny = (u - d) * strength, nz = 1;
      const len = Math.hypot(nx, ny, nz);
      nx /= len; ny /= len; nz /= len;
      const i = (y * size + x) * 4;
      img.data[i] = (nx * 0.5 + 0.5) * 255;
      img.data[i + 1] = (ny * 0.5 + 0.5) * 255;
      img.data[i + 2] = (nz * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return finish(c, { srgb: false });
}

/**
 * Desgaste de metal: devuelve { map, rough }.
 * map: multiplicador de color casi blanco con arañazos claros; rough: rugosidad (canal G) variable.
 */
export function metalWear(seed = 7) {
  return cached('metalWear' + seed, () => {
    const size = 256;
    const rand = mulberry32(seed);
    const n = fbm(rand, size, 4, 4);
    const cm = canvas(size), cr = canvas(size);
    if (!cm) return { map: null, rough: null };
    const xm = cm.getContext('2d'), xr = cr.getContext('2d');
    const im = xm.createImageData(size, size), ir = xr.createImageData(size, size);
    for (let i = 0; i < size * size; i++) {
      const v = n[i];
      const speck = rand() < 0.012 ? 0.18 : 0;
      const col = 200 + v * 50 + speck * 140;
      im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = Math.min(255, col);
      im.data[i * 4 + 3] = 255;
      const r = 120 + v * 90 - speck * 200;
      ir.data[i * 4] = ir.data[i * 4 + 1] = ir.data[i * 4 + 2] = Math.max(0, Math.min(255, r));
      ir.data[i * 4 + 3] = 255;
    }
    xm.putImageData(im, 0, 0); xr.putImageData(ir, 0, 0);
    // Arañazos finos (metal desnudo: más claro y más pulido)
    for (let s = 0; s < 70; s++) {
      const x = rand() * size, y = rand() * size, a = rand() * Math.PI, l = 6 + rand() * 40;
      xm.strokeStyle = `rgba(255,255,255,${0.25 + rand() * 0.4})`;
      xr.strokeStyle = `rgba(30,30,30,${0.3 + rand() * 0.4})`;
      xm.lineWidth = xr.lineWidth = 0.5 + rand() * 0.8;
      for (const x2 of [xm, xr]) {
        x2.beginPath(); x2.moveTo(x, y); x2.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); x2.stroke();
      }
    }
    return { map: finish(cm), rough: finish(cr, { srgb: false }) };
  });
}

/** Polímero punteado: { map, normal, rough }. */
export function polymer(seed = 11) {
  return cached('polymer' + seed, () => {
    const size = 256;
    const rand = mulberry32(seed);
    if (typeof document === 'undefined') return { map: null, normal: null, rough: null };
    const n = fbm(rand, size, 3, 8);
    const h = new Float32Array(size * size);
    for (let i = 0; i < h.length; i++) h[i] = rand() * 0.5 + n[i] * 0.5;
    const normal = heightToNormal(h, size, 1.2);
    const cm = canvas(size), xm = cm.getContext('2d');
    const im = xm.createImageData(size, size);
    const cr = canvas(size), xr = cr.getContext('2d');
    const ir = xr.createImageData(size, size);
    for (let i = 0; i < size * size; i++) {
      const v = 215 + n[i] * 40;
      im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = v; im.data[i * 4 + 3] = 255;
      const r = 170 + (n[i] - 0.5) * 120;
      ir.data[i * 4] = ir.data[i * 4 + 1] = ir.data[i * 4 + 2] = r; ir.data[i * 4 + 3] = 255;
    }
    xm.putImageData(im, 0, 0); xr.putImageData(ir, 0, 0);
    return { map: finish(cm), normal, rough: finish(cr, { srgb: false }) };
  });
}

/** Madera de nogal con veta a lo largo de u: { map, rough }. Colores reales (el material la tiñe). */
export function wood(seed = 5) {
  return cached('wood' + seed, () => {
    const size = 512;
    const c = canvas(size), r = canvas(size);
    if (!c) return { map: null, rough: null };
    const rand = mulberry32(seed);
    const n = fbm(rand, size, 3, 3), m = fbm(rand, size, 2, 8);
    const xm = c.getContext('2d'), xr = r.getContext('2d');
    const im = xm.createImageData(size, size), ir = xr.createImageData(size, size);
    const dark = [48, 31, 20], mid = [86, 57, 36], light = [124, 84, 52];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        const warp = (n[i] - 0.5) * 2.2 + Math.sin(x / size * 6.283) * 0.35;
        const ring = Math.sin(y / size * 6.283 * 5 + warp * 1.1);
        const fine = Math.sin(y / size * 6.283 * 61 + warp * 2.5 + m[i] * 2.2) * 0.5 + 0.5;
        const t = Math.min(1, Math.max(0, 0.5 + ring * 0.2 + (fine - 0.5) * 0.46 + (m[i] - 0.5) * 0.34));
        const a = t < 0.5 ? dark : mid, b = t < 0.5 ? mid : light, k = t < 0.5 ? t * 2 : (t - 0.5) * 2;
        const pore = rand() < 0.02 ? 0.55 : 1;
        for (let ch = 0; ch < 3; ch++) im.data[i * 4 + ch] = (a[ch] + (b[ch] - a[ch]) * k) * pore;
        im.data[i * 4 + 3] = 255;
        const rr = 150 + (n[i] - 0.5) * 80 + (pore < 1 ? 60 : 0);
        ir.data[i * 4] = ir.data[i * 4 + 1] = ir.data[i * 4 + 2] = rr; ir.data[i * 4 + 3] = 255;
      }
    }
    xm.putImageData(im, 0, 0); xr.putImageData(ir, 0, 0);
    // golpes y arañazos de uso (claros)
    for (let q = 0; q < 40; q++) {
      const x = rand() * size, y = rand() * size, a = rand() * 0.6 - 0.3, l = 5 + rand() * 30;
      xm.strokeStyle = 'rgba(200,160,110,' + (0.15 + rand() * 0.3) + ')'; xm.lineWidth = 0.6 + rand();
      xm.beginPath(); xm.moveTo(x, y); xm.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); xm.stroke();
    }
    const map = finish(c), rough = finish(r, { srgb: false });
    map.repeat.set(1.6, 1.6); rough.repeat.set(1.6, 1.6);
    return { map, rough };
  });
}

/** Lana del uniforme: color liso con trama sutil. */
export function wool(seed = 9) {
  return cached('wool' + seed, () => {
    const size = 128;
    const c = canvas(size);
    if (!c) return null;
    const x = c.getContext('2d');
    const rand = mulberry32(seed);
    const img = x.createImageData(size, size);
    for (let yy = 0; yy < size; yy++) for (let xx = 0; xx < size; xx++) {
      const i = yy * size + xx;
      const twill = ((xx + yy) % 4 < 2 ? 1 : 0.9) * (0.92 + rand() * 0.12);
      img.data[i * 4] = 98 * twill; img.data[i * 4 + 1] = 100 * twill; img.data[i * 4 + 2] = 72 * twill; img.data[i * 4 + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    return finish(c);
  });
}

/** Tejido de guante/uniforme: { normal }. */
export function fabricNormal(seed = 5, scale = 1) {
  return cached('fabric' + seed + '_' + scale, () => {
    if (typeof document === 'undefined') return null;
    const size = 128;
    const rand = mulberry32(seed);
    const h = new Float32Array(size * size);
    const period = 4 * scale;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const wx = Math.sin((x / period) * Math.PI * 2) * 0.5 + 0.5;
        const wy = Math.sin((y / period) * Math.PI * 2) * 0.5 + 0.5;
        const cell = (Math.floor(x / period) + Math.floor(y / period)) % 2;
        h[y * size + x] = (cell ? wx : wy) * 0.8 + rand() * 0.2;
      }
    }
    return heightToNormal(h, size, 1.5);
  });
}

/** Camuflaje de manchas para las mangas del uniforme. */
export function camo(seed = 3) {
  return cached('camo' + seed, () => {
    const size = 256;
    const c = canvas(size);
    if (!c) return null;
    const x = c.getContext('2d');
    const rand = mulberry32(seed);
    const n1 = fbm(rand, size, 3, 3), n2 = fbm(rand, size, 3, 4), n3 = fbm(rand, size, 2, 6);
    const img = x.createImageData(size, size);
    const base = [92, 98, 70], c1 = [66, 72, 48], c2 = [120, 108, 80], c3 = [44, 42, 34];
    for (let i = 0; i < size * size; i++) {
      let col = base;
      if (n1[i] > 0.56) col = c1;
      if (n2[i] > 0.6) col = c2;
      if (n3[i] > 0.64) col = c3;
      const g = (rand() - 0.5) * 10;
      img.data[i * 4] = col[0] + g; img.data[i * 4 + 1] = col[1] + g; img.data[i * 4 + 2] = col[2] + g;
      img.data[i * 4 + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    // Trama de tela
    x.globalAlpha = 0.08;
    x.strokeStyle = '#000';
    for (let i = 0; i < size; i += 2) { x.beginPath(); x.moveTo(0, i); x.lineTo(size, i); x.stroke(); }
    x.globalAlpha = 1;
    return finish(c);
  });
}

/** Fogonazo frontal (estrella radial). */
export function flashFront() {
  return cached('flashFront', () => {
    const size = 128;
    const c = canvas(size);
    if (!c) return null;
    const x = c.getContext('2d');
    const rand = mulberry32(42);
    x.translate(size / 2, size / 2);
    const g = x.createRadialGradient(0, 0, 0, 0, 0, size / 2);
    g.addColorStop(0, 'rgba(255,255,240,1)');
    g.addColorStop(0.15, 'rgba(255,220,140,0.95)');
    g.addColorStop(0.4, 'rgba(255,140,40,0.45)');
    g.addColorStop(1, 'rgba(255,80,0,0)');
    x.fillStyle = g;
    x.beginPath(); x.arc(0, 0, size / 2, 0, Math.PI * 2); x.fill();
    x.globalCompositeOperation = 'lighter';
    const spikes = 7;
    for (let i = 0; i < spikes; i++) {
      const a = (i / spikes) * Math.PI * 2 + rand() * 0.4;
      const l = size * (0.32 + rand() * 0.18);
      const w = size * 0.05;
      x.save(); x.rotate(a);
      const sg = x.createLinearGradient(0, 0, l, 0);
      sg.addColorStop(0, 'rgba(255,240,200,0.9)');
      sg.addColorStop(1, 'rgba(255,120,20,0)');
      x.fillStyle = sg;
      x.beginPath(); x.moveTo(0, -w); x.lineTo(l, 0); x.lineTo(0, w); x.closePath(); x.fill();
      x.restore();
    }
    return finish(c, { repeat: false });
  });
}

/** Fogonazo lateral (llama alargada). El eje largo es el vertical de la textura (abajo = boca). */
export function flashSide() {
  return cached('flashSide', () => {
    const w = 64, h = 128;
    const c = canvas(w, h);
    if (!c) return null;
    const x = c.getContext('2d');
    const rand = mulberry32(17);
    x.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 9; i++) {
      const cy = h * (0.9 - i * 0.09 - rand() * 0.05);
      const r = w * (0.42 - i * 0.035) * (0.8 + rand() * 0.4);
      const g = x.createRadialGradient(w / 2, cy, 0, w / 2, cy, r);
      const a = 0.55 - i * 0.04;
      g.addColorStop(0, `rgba(255,240,190,${a})`);
      g.addColorStop(0.4, `rgba(255,160,60,${a * 0.6})`);
      g.addColorStop(1, 'rgba(255,90,10,0)');
      x.fillStyle = g;
      x.fillRect(0, 0, w, h);
    }
    return finish(c, { repeat: false });
  });
}

/** Bocanada de humo suave (para estela de cohete por defecto). */
export function smokePuff() {
  return cached('smokePuff', () => {
    const size = 64;
    const c = canvas(size);
    if (!c) return null;
    const x = c.getContext('2d');
    const rand = mulberry32(99);
    for (let i = 0; i < 14; i++) {
      const px = size / 2 + (rand() - 0.5) * size * 0.35, py = size / 2 + (rand() - 0.5) * size * 0.35;
      const r = size * (0.18 + rand() * 0.2);
      const g = x.createRadialGradient(px, py, 0, px, py, r);
      g.addColorStop(0, 'rgba(235,235,230,0.35)');
      g.addColorStop(1, 'rgba(235,235,230,0)');
      x.fillStyle = g;
      x.fillRect(0, 0, size, size);
    }
    return finish(c, { repeat: false });
  });
}

/** Resplandor genérico (motor del cohete). */
export function glow() {
  return cached('glow', () => {
    const size = 64;
    const c = canvas(size);
    if (!c) return null;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    g.addColorStop(0, 'rgba(255,255,230,1)');
    g.addColorStop(0.25, 'rgba(255,200,100,0.8)');
    g.addColorStop(1, 'rgba(255,100,20,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, size, size);
    return finish(c, { repeat: false });
  });
}

/** Retícula holográfica: anillo + punto. */
export function holoReticle() {
  return cached('holoReticle', () => {
    const size = 128;
    const c = canvas(size);
    if (!c) return null;
    const x = c.getContext('2d');
    x.clearRect(0, 0, size, size);
    x.shadowColor = 'rgba(255,60,40,1)';
    x.shadowBlur = 4;
    x.strokeStyle = 'rgba(255,90,70,1)';
    x.fillStyle = 'rgba(255,120,100,1)';
    x.lineWidth = 3;
    x.beginPath(); x.arc(64, 64, 42, 0, Math.PI * 2); x.stroke();
    // marcas cardinales del anillo
    x.lineWidth = 3;
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
      x.beginPath(); x.moveTo(64 + dx * 42, 64 + dy * 42); x.lineTo(64 + dx * 50, 64 + dy * 50); x.stroke();
    }
    x.beginPath(); x.arc(64, 64, 3.2, 0, Math.PI * 2); x.fill();
    return finish(c, { repeat: false });
  });
}

/** Retícula del visor del lanzacohetes: cruz con marcas de distancia. */
export function launcherReticle() {
  return cached('launcherReticle', () => {
    const size = 128;
    const c = canvas(size);
    if (!c) return null;
    const x = c.getContext('2d');
    x.strokeStyle = 'rgba(255,110,60,1)';
    x.fillStyle = 'rgba(255,110,60,1)';
    x.shadowColor = 'rgba(255,60,30,1)';
    x.shadowBlur = 3;
    x.lineWidth = 2;
    x.beginPath(); x.moveTo(64, 20); x.lineTo(64, 56); x.moveTo(64, 72); x.lineTo(64, 116);
    x.moveTo(18, 64); x.lineTo(56, 64); x.moveTo(72, 64); x.lineTo(110, 64); x.stroke();
    x.beginPath(); x.arc(64, 64, 2.5, 0, Math.PI * 2); x.fill();
    // marcas de caída (100/200/300 m)
    for (let i = 1; i <= 3; i++) {
      const y = 64 + i * 13;
      x.beginPath(); x.moveTo(64 - 10 + i * 2, y); x.lineTo(64 + 10 - i * 2, y); x.stroke();
    }
    return finish(c, { repeat: false });
  });
}

/** Tritio (puntos verdes de las miras de la pistola). */
export function dot() {
  return cached('dot', () => {
    const size = 32;
    const c = canvas(size);
    if (!c) return null;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.4, 'rgba(255,255,255,0.8)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, size, size);
    return finish(c, { repeat: false });
  });
}

/**
 * Piel de las manos: { map, normal }. Tono cálido con manchas suaves de rojez, venas apenas marcadas,
 * algún lunar y poros finos en el mapa de normales.
 */
export function skin(seed = 13) {
  return cached('skin' + seed, () => {
    const size = 256;
    const c = canvas(size);
    if (!c) return { map: null, normal: null };
    const rand = mulberry32(seed);
    const n = fbm(rand, size, 4, 4), m = fbm(rand, size, 3, 12);
    const x = c.getContext('2d');
    const img = x.createImageData(size, size);
    for (let i = 0; i < size * size; i++) {
      const red = (n[i] - 0.5) * 2;                    // zonas más rojizas / más pálidas
      const v = 0.94 + (m[i] - 0.5) * 0.1;
      img.data[i * 4] = Math.min(255, (190 + red * 12) * v);
      img.data[i * 4 + 1] = Math.min(255, (134 - red * 6) * v);
      img.data[i * 4 + 2] = Math.min(255, (102 - red * 8) * v);
      img.data[i * 4 + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    // venas finas azuladas y algún lunar
    x.lineWidth = 1.2;
    for (let k = 0; k < 7; k++) {
      x.strokeStyle = 'rgba(110,120,150,0.08)';
      x.beginPath();
      let px = rand() * size, py = rand() * size;
      x.moveTo(px, py);
      for (let j = 0; j < 6; j++) { px += (rand() - 0.5) * 30; py += 10 + rand() * 20; x.lineTo(px, py); }
      x.stroke();
    }
    for (let k = 0; k < 10; k++) {
      x.fillStyle = 'rgba(120,70,45,' + (0.15 + rand() * 0.25) + ')';
      x.beginPath(); x.arc(rand() * size, rand() * size, 0.6 + rand() * 1.4, 0, Math.PI * 2); x.fill();
    }
    const h = new Float32Array(size * size);
    for (let i = 0; i < h.length; i++) h[i] = m[i] * 0.6 + (rand() < 0.08 ? -0.35 : 0) + rand() * 0.12;
    const map = finish(c);
    const normal = heightToNormal(h, size, 0.9);
    map.repeat.set(3, 3); normal.repeat.set(3, 3);
    return { map, normal };
  });
}
