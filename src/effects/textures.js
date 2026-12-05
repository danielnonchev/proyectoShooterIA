// Texturas procedurales de Efectos (todo por código, en canvas).
//  - Atlas de partículas 4x4: RGB = normal en espacio del sprite (para iluminar el humo), A = densidad.
//  - Atlas de decals 4x4: agujeros de bala por superficie, sangre, hollín.
//  - Quemadura de explosión, textura de detalle para escombros.
import * as THREE from 'three';
import { createNoise, fbm2, mulberry32 } from '../core/noise.js';

export const GRID = 4;

// Celdas del atlas de partículas
export const F = {
  SMOKE0: 0, SMOKE1: 1, SMOKE2: 2, SMOKE3: 3, SMOKE4: 4, SMOKE5: 5,
  FLAME0: 6, FLAME1: 7,
  SPARK: 8, FLASH: 9, DUST: 10, CHUNK: 11, BLOOD: 12, SPLINTER: 13, EMBER: 14, RING: 15,
};

// Celdas del atlas de decals
export const D = {
  CONCRETE0: 0, CONCRETE1: 1, BRICK: 2, METAL: 3, WOOD: 4, DIRT: 5, BLOOD0: 6, BLOOD1: 7,
  ROCK: 8, SANDBAG: 9, SCORCH: 10, GLASS: 11,
  PLASTER: 12, EARTH: 13, STONE: 14, SCRATCH: 15,
};

function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Genera el atlas de partículas (1024x1024 en 'high', 512 en 'low'). */
export function createParticleAtlas(cellSize = 256) {
  const size = cellSize * GRID;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  const img = g.createImageData(size, size);
  const data = img.data;
  const { noise2D } = createNoise(4242);
  const rand = mulberry32(99);
  const dens = new Float32Array(cellSize * cellSize);

  // Rellena una celda a partir de una función de densidad (u,v ∈ [-1,1]) y calcula normales.
  const fillCell = (cell, densityFn, opts = {}) => {
    const cx = (cell % GRID) * cellSize, cy = Math.floor(cell / GRID) * cellSize;
    const sphere = opts.sphere ?? 0.8, bump = opts.bump ?? 3.0;
    for (let y = 0; y < cellSize; y++) {
      for (let x = 0; x < cellSize; x++) {
        const u = (x + 0.5) / cellSize * 2 - 1, v = (y + 0.5) / cellSize * 2 - 1;
        dens[y * cellSize + x] = Math.max(0, Math.min(1, densityFn(u, v)));
      }
    }
    for (let y = 0; y < cellSize; y++) {
      for (let x = 0; x < cellSize; x++) {
        const i = y * cellSize + x;
        const d = dens[i];
        const u = (x + 0.5) / cellSize * 2 - 1, v = (y + 0.5) / cellSize * 2 - 1;
        const dl = dens[y * cellSize + Math.max(0, x - 1)], dr = dens[y * cellSize + Math.min(cellSize - 1, x + 1)];
        const du = dens[Math.max(0, y - 1) * cellSize + x], dd = dens[Math.min(cellSize - 1, y + 1) * cellSize + x];
        const gx = (dr - dl) * cellSize / 64, gy = (dd - du) * cellSize / 64;
        // normal = esfera + gradiente de densidad (y del sprite hacia arriba = -y del canvas)
        const r2 = Math.min(1, u * u + v * v);
        let nx = u * sphere - gx * bump;
        let ny = -v * sphere + gy * bump;
        let nz = Math.sqrt(1 - r2) * 0.9 + 0.25;
        const l = Math.hypot(nx, ny, nz) || 1;
        nx /= l; ny /= l; nz /= l;
        const o = ((cy + y) * size + (cx + x)) * 4;
        data[o] = (nx * 0.5 + 0.5) * 255;
        data[o + 1] = (ny * 0.5 + 0.5) * 255;
        data[o + 2] = (nz * 0.5 + 0.5) * 255;
        data[o + 3] = d * 255;
      }
    }
  };

  // Humo: masa "billowy" con varios lóbulos
  for (let k = 0; k < 6; k++) {
    const ox = rand() * 100, oy = rand() * 100;
    const lobes = [];
    const nl = 3 + Math.floor(rand() * 3);
    for (let i = 0; i < nl; i++) {
      const a = rand() * Math.PI * 2, d = 0.15 + rand() * 0.3;
      lobes.push([Math.cos(a) * d, Math.sin(a) * d, 0.35 + rand() * 0.25]);
    }
    fillCell(F.SMOKE0 + k, (u, v) => {
      let base = 0;
      for (const [lx, ly, lr] of lobes) {
        const dx = u - lx, dy = v - ly;
        base = Math.max(base, 1 - Math.sqrt(dx * dx + dy * dy) / lr);
      }
      const r = Math.sqrt(u * u + v * v);
      base = Math.max(base * 0.9, 1 - r / 0.75) * smoothstep(1.0, 0.7, r);
      let n = 0, amp = 0.5, f = 2.2;
      for (let o = 0; o < 5; o++) { n += amp * (1 - Math.abs(noise2D(u * f + ox, v * f + oy))); amp *= 0.5; f *= 2.1; }
      const d = base * (0.35 + n * 0.95);
      return smoothstep(0.12, 0.85, d);
    }, { sphere: 0.85, bump: 4 });
  }

  // Llamas: lengua de fuego (ancha abajo, puntiaguda arriba) con distorsión
  for (let k = 0; k < 2; k++) {
    const o = rand() * 50;
    fillCell(F.FLAME0 + k, (u, v) => {
      const h = (v + 1) * 0.5;             // 0 arriba, 1 abajo
      const du = u + fbm2(noise2D, h * 2.5 + o, u * 0.8, 3) * 0.35 * (1 - h);
      const w = 0.12 + 0.55 * Math.pow(h, 0.7);
      let d = smoothstep(w, w * 0.25, Math.abs(du));
      d *= smoothstep(0.02, 0.35, h) * smoothstep(1.0, 0.8, h);
      d *= 0.7 + 0.3 * (fbm2(noise2D, u * 4 + o, v * 4, 3) * 0.5 + 0.5);
      return d;
    }, { sphere: 0.2, bump: 0.5 });
  }

  // Chispa: punto brillante (se estira por velocidad en el shader)
  fillCell(F.SPARK, (u, v) => {
    const r2 = u * u + v * v;
    return Math.exp(-r2 * 9) * 0.9 + Math.exp(-r2 * 60) * 0.6;
  }, { sphere: 0, bump: 0 });

  // Destello: estrella de rayos
  fillCell(F.FLASH, (u, v) => {
    const r = Math.sqrt(u * u + v * v), a = Math.atan2(v, u);
    const rays = Math.pow(Math.abs(Math.cos(a * 3 + 0.3)), 24) + Math.pow(Math.abs(Math.cos(a * 2 + 1.1)), 40) * 0.7;
    const core = Math.exp(-r * r * 10);
    return Math.min(1, core + rays * Math.max(0, 1 - r) * 0.8 + Math.max(0, 1 - r) * 0.15);
  }, { sphere: 0, bump: 0 });

  // Polvo: suave y deshilachado
  fillCell(F.DUST, (u, v) => {
    const r = Math.sqrt(u * u + v * v);
    const n = fbm2(noise2D, u * 1.7 + 31, v * 1.7 + 17, 5) * 0.5 + 0.5;
    return smoothstep(1.0, 0.1, r + (0.5 - n) * 0.6) * (0.5 + n * 0.5);
  }, { sphere: 0.7, bump: 2 });

  // Sangre: niebla con gotitas
  const drops = [];
  for (let i = 0; i < 14; i++) drops.push([(rand() - 0.5) * 1.5, (rand() - 0.5) * 1.5, 0.03 + rand() * 0.07]);
  fillCell(F.BLOOD, (u, v) => {
    const r = Math.sqrt(u * u + v * v);
    const n = fbm2(noise2D, u * 2.5 + 7, v * 2.5 + 3, 4) * 0.5 + 0.5;
    let d = smoothstep(0.8, 0.1, r + (0.5 - n) * 0.5) * 0.8;
    for (const [dx, dy, dr] of drops) {
      const e = Math.hypot(u - dx, v - dy);
      if (e < dr) d = Math.max(d, 1 - e / dr * 0.3);
    }
    return d;
  }, { sphere: 0.6, bump: 2 });

  // Ascua: brillo radial
  fillCell(F.EMBER, (u, v) => {
    const r = Math.sqrt(u * u + v * v);
    return Math.pow(Math.max(0, 1 - r), 2.2);
  }, { sphere: 0, bump: 0 });

  // Anillo suave
  fillCell(F.RING, (u, v) => {
    const r = Math.sqrt(u * u + v * v);
    return Math.exp(-Math.pow((r - 0.72) / 0.13, 2)) * (0.75 + 0.25 * (fbm2(noise2D, u * 3, v * 3, 3) * 0.5 + 0.5));
  }, { sphere: 0.3, bump: 1 });

  g.putImageData(img, 0, 0);

  // Trozo de escombro y astilla: polígonos con facetas (cada faceta con su normal codificada)
  const drawFacets = (cell, pts, cxo = 0, cyo = 0) => {
    const x0 = (cell % GRID) * cellSize, y0 = Math.floor(cell / GRID) * cellSize;
    const cx = x0 + cellSize * (0.5 + cxo), cy = y0 + cellSize * (0.5 + cyo);
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const mx = (a[0] + b[0]) * 0.5, my = (a[1] + b[1]) * 0.5;
      const l = Math.hypot(mx, my) || 1;
      const nx = mx / l * 0.55, ny = -my / l * 0.55, nz = Math.sqrt(1 - 0.55 * 0.55);
      g.fillStyle = `rgb(${Math.round((nx * 0.5 + 0.5) * 255)},${Math.round((ny * 0.5 + 0.5) * 255)},${Math.round((nz * 0.5 + 0.5) * 255)})`;
      g.beginPath();
      g.moveTo(cx, cy);
      g.lineTo(x0 + (a[0] * 0.5 + 0.5) * cellSize, y0 + (a[1] * 0.5 + 0.5) * cellSize);
      g.lineTo(x0 + (b[0] * 0.5 + 0.5) * cellSize, y0 + (b[1] * 0.5 + 0.5) * cellSize);
      g.closePath();
      g.fill();
    }
  };
  {
    const x0 = (F.CHUNK % GRID) * cellSize, y0 = Math.floor(F.CHUNK / GRID) * cellSize;
    g.clearRect(x0, y0, cellSize, cellSize);
    const pts = [];
    const n = 7;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rand() * 0.4;
      const r = 0.55 + rand() * 0.35;
      pts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    drawFacets(F.CHUNK, pts, (rand() - 0.5) * 0.15, (rand() - 0.5) * 0.15);
  }
  {
    const x0 = (F.SPLINTER % GRID) * cellSize, y0 = Math.floor(F.SPLINTER / GRID) * cellSize;
    g.clearRect(x0, y0, cellSize, cellSize);
    const pts = [[0, -0.95], [0.12, -0.5], [0.16, 0.2], [0.1, 0.9], [-0.06, 0.95], [-0.14, 0.3], [-0.12, -0.4]];
    drawFacets(F.SPLINTER, pts);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace; // contiene normales + densidad, no color
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.premultiplyAlpha = false;
  tex.needsUpdate = true;
  return tex;
}

/** Atlas de decals (agujeros de bala por superficie, sangre, hollín). Color sRGB + alfa. */
export function createDecalAtlas(cellSize = 128) {
  const size = cellSize * GRID;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  const img = g.createImageData(size, size);
  const data = img.data;
  const { noise2D } = createNoise(777);
  const rand = mulberry32(31337);

  const fill = (cell, fn) => {
    const cx = (cell % GRID) * cellSize, cy = Math.floor(cell / GRID) * cellSize;
    const out = [0, 0, 0, 0];
    for (let y = 0; y < cellSize; y++) {
      for (let x = 0; x < cellSize; x++) {
        const u = (x + 0.5) / cellSize * 2 - 1, v = (y + 0.5) / cellSize * 2 - 1;
        out[0] = out[1] = out[2] = out[3] = 0;
        fn(u, v, out);
        const o = ((cy + y) * size + (cx + x)) * 4;
        data[o] = Math.max(0, Math.min(255, out[0]));
        data[o + 1] = Math.max(0, Math.min(255, out[1]));
        data[o + 2] = Math.max(0, Math.min(255, out[2]));
        data[o + 3] = Math.max(0, Math.min(255, out[3] * 255));
      }
    }
  };

  // Agujero de mampostería: núcleo negro + cráter desconchado + grietas radiales
  const masonry = (seed, spall, hole) => {
    const cracks = [];
    const nc = 4 + Math.floor(rand() * 4);
    for (let i = 0; i < nc; i++) cracks.push(rand() * Math.PI * 2);
    return (u, v, o) => {
      const r = Math.sqrt(u * u + v * v), a = Math.atan2(v, u);
      const n = fbm2(noise2D, u * 4 + seed, v * 4 - seed, 4);
      const holeR = 0.14 + n * 0.03;
      const craterR = 0.48 + n * 0.18;
      let crack = 0;
      for (const ca of cracks) {
        let da = Math.abs(a - ca); if (da > Math.PI) da = Math.PI * 2 - da;
        const w = 0.05 * (1 - r);
        if (r < 0.95 && da < w + Math.abs(noise2D(r * 9 + ca, seed)) * 0.03) crack = Math.max(crack, (1 - r) * 0.9);
      }
      if (r < holeR) { o[0] = hole[0]; o[1] = hole[1]; o[2] = hole[2]; o[3] = 1; return; }
      if (r < craterR) {
        const k = (r - holeR) / (craterR - holeR);
        const shade = 0.55 + 0.45 * k + n * 0.2;
        o[0] = spall[0] * shade; o[1] = spall[1] * shade; o[2] = spall[2] * shade;
        o[3] = 0.85 * (1 - smoothstep(0.75, 1.0, k));
        return;
      }
      if (crack > 0) { o[0] = 40; o[1] = 38; o[2] = 36; o[3] = crack * 0.7; return; }
      o[3] = 0;
    };
  };
  fill(D.CONCRETE0, masonry(1.3, [175, 172, 165], [14, 13, 12]));
  fill(D.CONCRETE1, masonry(5.7, [160, 158, 152], [18, 17, 16]));
  fill(D.BRICK, masonry(9.1, [170, 96, 70], [20, 12, 10]));
  fill(D.ROCK, masonry(3.3, [120, 116, 110], [16, 15, 14]));

  // Metal: agujero con anillo de metal desnudo brillante y halo de quemado
  fill(D.METAL, (u, v, o) => {
    const r = Math.sqrt(u * u + v * v);
    const n = fbm2(noise2D, u * 6 + 50, v * 6, 3);
    if (r < 0.13) { o[0] = 8; o[1] = 8; o[2] = 9; o[3] = 1; return; }
    if (r < 0.24 + n * 0.02) { const s = 190 + n * 40; o[0] = s; o[1] = s * 0.98; o[2] = s * 0.95; o[3] = 0.95; return; }
    if (r < 0.55) { const k = (r - 0.24) / 0.31; o[0] = 30; o[1] = 26; o[2] = 22; o[3] = (1 - k) * 0.55; return; }
    o[3] = 0;
  });

  // Madera: agujero oscuro con astillas claras en la dirección de la veta
  fill(D.WOOD, (u, v, o) => {
    const r = Math.sqrt(u * u + v * v);
    const grain = Math.abs(noise2D(u * 1.5, v * 14 + 9));
    if (r < 0.13) { o[0] = 16; o[1] = 10; o[2] = 6; o[3] = 1; return; }
    const stretch = Math.sqrt(u * u * 0.25 + v * v * 1.6);
    if (stretch < 0.42 + grain * 0.2) {
      const s = 0.8 + grain * 0.4;
      o[0] = 200 * s; o[1] = 160 * s; o[2] = 110 * s; o[3] = 0.9 * smoothstep(0.62, 0.3, stretch);
      return;
    }
    o[3] = 0;
  });

  // Tierra/hierba: mancha oscura blanda
  fill(D.DIRT, (u, v, o) => {
    const r = Math.sqrt(u * u + v * v);
    const n = fbm2(noise2D, u * 3 + 20, v * 3 + 20, 4);
    const d = smoothstep(0.85, 0.1, r + n * 0.3);
    o[0] = 32; o[1] = 25; o[2] = 18; o[3] = d * 0.85;
  });

  // Sacos: desgarro oscuro con arena clara
  fill(D.SANDBAG, (u, v, o) => {
    const r = Math.sqrt(u * u + v * v);
    const n = fbm2(noise2D, u * 5 + 70, v * 5, 3);
    if (r < 0.16 + n * 0.05) { o[0] = 28; o[1] = 24; o[2] = 18; o[3] = 1; return; }
    if (r < 0.45 + n * 0.1) { o[0] = 196; o[1] = 176; o[2] = 132; o[3] = 0.7 * (1 - r / 0.55); return; }
    o[3] = 0;
  });

  // Sangre: salpicaduras
  for (const [cell, seed] of [[D.BLOOD0, 11], [D.BLOOD1, 23]]) {
    const drops = [];
    for (let i = 0; i < 18; i++) {
      const a = rand() * Math.PI * 2, d = 0.3 + rand() * 0.6;
      drops.push([Math.cos(a) * d, Math.sin(a) * d, 0.02 + rand() * 0.08]);
    }
    fill(cell, (u, v, o) => {
      const r = Math.sqrt(u * u + v * v);
      const n = fbm2(noise2D, u * 3 + seed, v * 3 - seed, 4);
      let d = smoothstep(0.55, 0.35, r + n * 0.35);
      for (const [dx, dy, dr] of drops) if (Math.hypot(u - dx, v - dy) < dr) d = 1;
      o[0] = 70 + n * 20; o[1] = 4; o[2] = 4; o[3] = d * 0.92;
    });
  }

  // Hollín (quemadura pequeña para paredes)
  fill(D.SCORCH, (u, v, o) => {
    const r = Math.sqrt(u * u + v * v), a = Math.atan2(v, u);
    const n = fbm2(noise2D, Math.cos(a) * 2 + 90, Math.sin(a) * 2 + r * 3, 4);
    const d = smoothstep(1.0, 0.15, r + n * 0.35);
    o[0] = 12; o[1] = 11; o[2] = 10; o[3] = d * 0.9;
  });

  // Cristal / genérico: agujero con estrella
  fill(D.GLASS, (u, v, o) => {
    const r = Math.sqrt(u * u + v * v), a = Math.atan2(v, u);
    const star = Math.pow(Math.abs(Math.cos(a * 4)), 30) * (1 - r);
    if (r < 0.1) { o[0] = 10; o[1] = 10; o[2] = 10; o[3] = 1; return; }
    o[0] = o[1] = o[2] = 220; o[3] = Math.min(1, star * 1.5 + (r < 0.3 ? 0.4 : 0));
  });

  // Yeso: halo de polvo blanco, cráter claro donde saltó el revoque y agujero oscuro con grietas finas
  {
    const cracks = [];
    for (let i = 0, n = 5 + Math.floor(rand() * 3); i < n; i++) cracks.push(rand() * Math.PI * 2);
    fill(D.PLASTER, (u, v, o) => {
      const r = Math.sqrt(u * u + v * v), a = Math.atan2(v, u);
      const n = fbm2(noise2D, u * 4 + 120, v * 4 - 40, 4);
      const holeR = 0.1 + n * 0.025, craterR = 0.34 + n * 0.14;
      if (r < holeR) { o[0] = 26; o[1] = 22; o[2] = 19; o[3] = 1; return; }
      if (r < craterR) {
        const k = (r - holeR) / (craterR - holeR), s = 0.78 + 0.22 * k + n * 0.15;
        o[0] = 190 * s; o[1] = 152 * s; o[2] = 128 * s; o[3] = 0.95 * (1 - smoothstep(0.8, 1.0, k)); // ladrillo asomando bajo el revoque
        return;
      }
      let crack = 0;
      for (const ca of cracks) {
        let da = Math.abs(a - ca); if (da > Math.PI) da = Math.PI * 2 - da;
        if (r < 0.8 && da < 0.035 * (1 - r) + Math.abs(noise2D(r * 9 + ca, 3)) * 0.02) crack = Math.max(crack, (1 - r) * 0.8);
      }
      if (crack > 0) { o[0] = 70; o[1] = 64; o[2] = 58; o[3] = crack * 0.6; return; }
      // halo de polvo blanco
      const halo = smoothstep(0.98, 0.36, r + n * 0.25);
      o[0] = 238; o[1] = 232; o[2] = 218; o[3] = halo * 0.32;
    });
  }

  // Tierra: agujerito, cráter blando y anillo de polvo claro levantado
  fill(D.EARTH, (u, v, o) => {
    const r = Math.sqrt(u * u + v * v);
    const n = fbm2(noise2D, u * 5 + 210, v * 5 + 15, 4);
    if (r < 0.1 + n * 0.02) { o[0] = 18; o[1] = 13; o[2] = 9; o[3] = 1; return; }
    if (r < 0.36 + n * 0.1) { const k = (r - 0.1) / 0.3; o[0] = 44 + k * 20; o[1] = 33 + k * 16; o[2] = 22 + k * 10; o[3] = 0.9 * (1 - smoothstep(0.6, 1.0, k)); return; }
    const ring = Math.exp(-Math.pow((r - 0.62 - n * 0.06) / 0.16, 2));
    o[0] = 126; o[1] = 106; o[2] = 80; o[3] = ring * 0.4 * (0.6 + 0.4 * (n + 0.5));
  });

  // Piedra: lasca blanca en el punto de impacto con rayas radiales y esquirlas
  fill(D.STONE, (u, v, o) => {
    const r = Math.sqrt(u * u + v * v), a = Math.atan2(v, u);
    const n = fbm2(noise2D, u * 6 + 300, v * 6 + 40, 4);
    if (r < 0.09) { o[0] = 22; o[1] = 21; o[2] = 20; o[3] = 1; return; }
    const jag = 0.3 + 0.12 * Math.abs(noise2D(a * 3.1, 4.4)) + n * 0.1;
    if (r < jag) { const s = 0.85 + n * 0.3 - (r / jag) * 0.15; o[0] = 214 * s; o[1] = 211 * s; o[2] = 202 * s; o[3] = 0.95 * (1 - smoothstep(0.75, 1.0, r / jag)); return; }
    const ray = Math.pow(Math.abs(Math.cos(a * 5 + n * 3)), 22) * (1 - r);
    if (r < 0.85 && ray > 0.06) { o[0] = 196; o[1] = 192; o[2] = 184; o[3] = Math.min(0.8, ray * 1.1); return; }
    o[3] = 0;
  });

  // Rozadura de rebote: surco alargado de metal desnudo (se orienta con la bala)
  fill(D.SCRATCH, (u, v, o) => {
    const wob = noise2D(u * 5 + 77, 1.7) * 0.05;
    const w = 0.07 * (1 - Math.abs(u) * 0.75) + 0.012;
    const d = Math.abs(v - wob);
    if (Math.abs(u) > 0.92 || d > w * 2.4) { o[3] = 0; return; }
    if (d < w) { const s = 198 + noise2D(u * 14, 3) * 36; o[0] = s; o[1] = s * 0.98; o[2] = s * 0.95; o[3] = 0.92 * smoothstep(0.92, 0.55, Math.abs(u)); return; }
    o[0] = 24; o[1] = 22; o[2] = 20; o[3] = 0.5 * (1 - (d - w) / (w * 1.4)) * smoothstep(0.92, 0.5, Math.abs(u));
  });

  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Textura de quemadura de explosión para el suelo (hollín radial con vetas). */
export function createScorchTexture(size = 256) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  const img = g.createImageData(size, size);
  const { noise2D } = createNoise(2024);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size * 2 - 1, v = (y + 0.5) / size * 2 - 1;
      const r = Math.sqrt(u * u + v * v), a = Math.atan2(v, u);
      const streak = fbm2(noise2D, Math.cos(a) * 3.5, Math.sin(a) * 3.5 + r * 0.8, 4);
      const n = fbm2(noise2D, u * 6 + 5, v * 6 + 5, 4);
      let d = smoothstep(1.0, 0.25, r + streak * 0.35 + n * 0.1);
      d = Math.pow(d, 0.8);
      const crater = smoothstep(0.32, 0.0, r + n * 0.08);
      const o = (y * size + x) * 4;
      const c = 14 + n * 10 + crater * 12;
      img.data[o] = c + 4; img.data[o + 1] = c + 1; img.data[o + 2] = c;
      img.data[o + 3] = Math.min(255, d * 240);
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Textura de detalle gris para escombros (se multiplica por el color de cada instancia). */
export function createDebrisTexture(size = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const g = canvas.getContext('2d');
  const img = g.createImageData(size, size);
  const { noise2D } = createNoise(555);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = fbm2(noise2D, x / size * 6, y / size * 6, 4) * 0.5 + 0.5;
      const speck = noise2D(x * 0.9, y * 0.9) > 0.7 ? -40 : 0;
      const c = 150 + n * 90 + speck;
      const o = (y * size + x) * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = c;
      img.data[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
