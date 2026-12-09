// Generación del terreno: heightmap fino (1 m) + heightmap lejano (16 m) + mapas de mezcla (splat).
// Sin THREE ni DOM: se puede probar en Node.
import { createNoise, fbm2, ridged2 } from '../core/noise.js';
import {
  HF_HALF, HF_N, FAR_HALF, FAR_STEP, FAR_N, ROADS, CREEK, FIELDS, TRENCHES, BASES, FLAGS,
  BRIDGE, makePolyline, toRectLocal, smoothstep, getPads, generateCraters,
  EXT_ROADS, EXT_FIELDS, EXT_FLAGS, RAILWAY, PLAY_X, PLAY_Z, EXT_X0, getExtPads, extOpenMask,
} from './layout.js';
import { CreekPath, CREEK_REACH } from './creek.js';
import { clearingMask, trailMask } from './forest.js';

/** Mínimo suave (k en metros). */
function smin(a, b, k) { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; }

export class Heightfield {
  constructor(seed = 20250) {
    this.seed = seed;
    const n = (k) => createNoise(seed + k * 101).noise2D;
    this.n1 = n(1); this.n2 = n(2); this.n3 = n(3); this.n4 = n(4); this.n5 = n(5); this.n6 = n(6); this.n7 = n(7);
    this.creek = makePolyline(CREEK, 130);
    // los caminos nuevos (EXT_ROADS) sólo pintan fuera del valle: empiezan donde acababan los antiguos
    this.roads = [...ROADS, ...EXT_ROADS].map((r) => ({ ...r, line: makePolyline(r.pts, r.w * 0.5 + 4) }));
    this.trenches = TRENCHES.map((t) => ({ ...t, line: makePolyline(t.pts, 4) }));
    this.craters = generateCraters(seed + 9);
    this.pads = [...getPads(), ...getExtPads()];
    this._railProfile = this._makeRailProfile();
    this.N = HF_N;
    this.half = HF_HALF;
    this.heights = new Float32Array(HF_N * HF_N);
    this.splatA = new Uint8Array(HF_N * HF_N * 4); // R asfalto, G camino tierra, B barro, A campo arado
    this.splatB = new Uint8Array(HF_N * HF_N * 4); // R trigo/seco, G quemado, B suelo de bosque, A pisado/sin hierba
    this.farN = FAR_N;
    this.farHeights = new Float32Array(FAR_N * FAR_N);
    // Nivel del agua del arroyo por texel (NaN = sin agua). Ver waterDepthAt().
    this.waterLevel = new Float32Array(HF_N * HF_N).fill(NaN);
    // Detalle del suelo para el shader: R distancia con signo al eje del camino de tierra (128 = eje, ±4 m),
    // G humedad de la orilla del arroyo, B sendero forestal, A libre.
    this.groundDetail = new Uint8Array(HF_N * HF_N * 4);
    this.creekPath = null;
    this.maxHeight = 0;
    this.minHeight = 0;
    this.getHeight = this.getHeight.bind(this);
    this.getSurface = this.getSurface.bind(this);
  }

  // ───────────── Funciones analíticas ─────────────
  /** Relieve base sin detalle fino ni modificaciones (continuo en todo el mundo). */
  raw(x, z) {
    const h = this.rawLegacy(x, z);
    if (Math.abs(x) <= EXT_X0) return h; // el valle original queda exactamente igual (claves de red)
    return this._outskirts(x, z, h);
  }

  /**
   * Ampliación M4: en las franjas |x| > EXT_X0 el monte del borde se suaviza en lomas transitables, con la loma
   * del caserío al oeste y el lecho de la vía al este. Lejos de la zona jugable y junto al arroyo se conserva el
   * relieve antiguo (el arroyo calcula su nivel con rawLegacy).
   */
  _outskirts(x, z, h, rail = true) {
    const ax = Math.abs(x), az = Math.abs(z);
    let t = smoothstep(EXT_X0, EXT_X0 + 30, ax) * (1 - smoothstep(PLAY_X + 6, PLAY_X + 46, ax)) * (1 - smoothstep(PLAY_Z + 4, PLAY_Z + 44, az));
    if (t > 0) t *= smoothstep(16, 40, this.creek.dist(x, z, 60));
    let out = h;
    if (t > 0) {
      let soft = 11 * fbm2(this.n1, x / 210, z / 210, 4) + 3.4 * fbm2(this.n2, x / 75 + 3.1, z / 75 - 7.2, 3);
      soft += 9 + 4.5 * fbm2(this.n3, x / 95 + 7, z / 95 - 3, 3);
      if (x < 0) {
        const dx = x + 252, dz = z - 50;
        soft += 6.5 * Math.exp(-(dx * dx + dz * dz) / (40 * 40)); // loma del caserío
      }
      out = h + (soft - h) * t;
    }
    if (rail && x > 0) {
      // lecho de la vía: perfil suave a lo largo de la línea (pendiente < 1,5 %), con taludes
      const dr = Math.abs(x - RAILWAY.x);
      const w = (1 - smoothstep(4.5, 15, dr)) * (1 - smoothstep(RAILWAY.z1 + 10, RAILWAY.z1 + 50, az));
      if (w > 0) out += (this.railHeight(z) - out) * w;
    }
    return out;
  }

  /** Altura del lecho de la vía en z (perfil precalculado). */
  railHeight(z) {
    const P = this._railProfile, f = (z - P.z0) / P.step;
    const i = Math.max(0, Math.min(P.h.length - 2, Math.floor(f))), u = Math.min(1, Math.max(0, f - i));
    return P.h[i] + (P.h[i + 1] - P.h[i]) * u;
  }

  _makeRailProfile() {
    const step = 2, z0 = -RAILWAY.z1 - 60, n = Math.ceil((2 * (RAILWAY.z1 + 60)) / step) + 1;
    let h = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const z = z0 + i * step;
      // media de la sección (la vía va a media ladera: ni gran terraplén ni gran trinchera)
      let s = 0;
      for (const o of [-8, -4, 0, 4, 8]) s += this._outskirts(RAILWAY.x + o, z, this.rawLegacy(RAILWAY.x + o, z), false);
      h[i] = s / 5;
    }
    // suavizado fuerte (caja de ±40 m, tres pasadas ≈ gaussiana)
    for (let pass = 0; pass < 3; pass++) {
      const o = new Float32Array(n), r = 20;
      for (let i = 0; i < n; i++) { let s = 0, c = 0; for (let k = -r; k <= r; k++) { const j = i + k; if (j < 0 || j >= n) continue; s += h[j]; c++; } o[i] = s / c; }
      h = o;
    }
    return { z0, step, h };
  }

  /** Relieve del valle original (sin la ampliación). */
  rawLegacy(x, z) {
    let h = 11 * fbm2(this.n1, x / 210, z / 210, 4) + 3.4 * fbm2(this.n2, x / 75 + 3.1, z / 75 - 7.2, 3);
    for (const k of HILLS) {
      const dx = x - k[0], dz = z - k[1];
      h += k[2] * Math.exp(-(dx * dx + dz * dz) / (k[3] * k[3]));
    }
    const ax = Math.abs(x), az = Math.abs(z);
    const d6 = Math.pow(ax ** 6 + az ** 6, 1 / 6);
    const e = smoothstep(150, 242, d6);
    h += e * e * (20 + 16 * ridged2(this.n3, x / 120, z / 120, 4));
    const r = Math.sqrt(x * x + z * z);
    if (r > 280) {
      h += smoothstep(330, 760, r) * (30 + 190 * ridged2(this.n4, x / 520, z / 520, 5));
      h += smoothstep(280, 420, r) * 14 * fbm2(this.n6, x / 140, z / 140, 3);
    }
    // Valle amplio a lo largo del arroyo
    const dc = this.creek.dist(x, z, 130);
    h -= 3.2 * Math.exp(-(dc * dc) / (38 * 38));
    return h;
  }

  detail(x, z) {
    return 0.45 * this.n5(x / 10, z / 10) + 0.16 * this.n6(x / 3.7, z / 3.7);
  }

  /** Máscara de bosque [0,1] (lados del mapa, bordes y arboledas sueltas). */
  forestMask(x, z) {
    const ax = Math.abs(x), az = Math.abs(z);
    const d6 = Math.pow(ax ** 6 + az ** 6, 1 / 6);
    let f = smoothstep(116, 165, ax) * (0.55 + 0.45 * fbm2(this.n7, x / 60, z / 60, 2));
    f = Math.max(f, smoothstep(178, 215, d6) * 0.95);
    f = Math.max(f, smoothstep(0.32, 0.62, fbm2(this.n7, x / 95 + 11, z / 95 - 4, 3)) * 0.75);
    // claros y senderos del bosque de los flancos (forest.js)
    if (f > 0) f *= (1 - clearingMask(x, z, 2 * this.n5(x / 6, z / 6))) * (1 - 0.9 * trailMask(x, z));
    // ampliación: claros del caserío, de la estación, de la vía y de los caminos nuevos
    if (f > 0 && ax > EXT_X0) f *= 1 - extOpenMask(x, z);
    return Math.min(1, Math.max(0, f));
  }

  /** Distancia con signo (codificada en un byte: 128 = eje, 0/255 = ±4 m) al camino de tierra más cercano. */
  dirtRoadSD(x, z) {
    let best = 4, sgn = 1;
    for (const r of this.roads) {
      if (r.type !== 'dirt') continue;
      for (const sg of r.line.segs) {
        if (x < sg.minX || x > sg.maxX || z < sg.minZ || z > sg.maxZ) continue;
        const dx = sg.bx - sg.ax, dz = sg.bz - sg.az, l2 = dx * dx + dz * dz;
        let t = ((x - sg.ax) * dx + (z - sg.az) * dz) / l2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const qx = x - sg.ax - dx * t, qz = z - sg.az - dz * t, d = Math.sqrt(qx * qx + qz * qz);
        if (d < best) { best = d; sgn = dx * qz - dz * qx > 0 ? 1 : -1; }
      }
    }
    return Math.max(0, Math.min(255, Math.round(128 + sgn * best * 31.75)));
  }

  /** Posición lateral con signo en la carretera asfaltada más cercana, relativa a su semiancho
   *  (byte: 128 = eje, 0/255 = ±1.5 semianchos o fuera). Sirve al shader para rodadas, línea central y bordes. */
  asphaltRoadSD(x, z) {
    let best = 1.5, sgn = 1;
    for (const r of this.roads) {
      if (r.type !== 'asphalt') continue;
      const hw = r.w * 0.5;
      for (const sg of r.line.segs) {
        if (x < sg.minX - hw || x > sg.maxX + hw || z < sg.minZ - hw || z > sg.maxZ + hw) continue;
        const dx = sg.bx - sg.ax, dz = sg.bz - sg.az, l2 = dx * dx + dz * dz;
        let t = ((x - sg.ax) * dx + (z - sg.az) * dz) / l2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const qx = x - sg.ax - dx * t, qz = z - sg.az - dz * t, u = Math.sqrt(qx * qx + qz * qz) / hw;
        if (u < best) { best = u; sgn = dx * qz - dz * qx > 0 ? 1 : -1; }
      }
    }
    if (best >= 1.5) return 255;
    return Math.max(0, Math.min(254, Math.round(128 + sgn * best * (126 / 1.5))));
  }

  roadInfo(x, z) {
    // Devuelve {asphalt, dirt, mask} con perfiles suaves.
    let asphalt = 0, dirt = 0;
    for (const r of this.roads) {
      const d = r.line.dist(x, z, 99);
      if (d > r.w) continue;
      const m = 1 - smoothstep(r.w * 0.5 - 0.6, r.w * 0.5 + 0.9, d);
      if (r.type === 'asphalt') asphalt = Math.max(asphalt, m); else dirt = Math.max(dirt, m);
    }
    return { asphalt, dirt, mask: Math.max(asphalt, dirt) };
  }

  padWeight(p, x, z) {
    let d;
    if (p.kind === 'circle') d = Math.hypot(x - p.x, z - p.z) - p.r;
    else d = Math.max(Math.abs(x - p.x) - p.hw, Math.abs(z - p.z) - p.hd);
    if (d <= 0) return p.strength;
    if (d >= p.fall) return 0;
    return (1 - smoothstep(0, p.fall, d)) * p.strength;
  }

  // ───────────── Construcción ─────────────
  build() {
    const N = this.N, half = this.half, H = this.heights;
    // Objetivos de las zonas llanas: altura en el centro tras aplicar las anteriores
    const pads = this.pads;
    const evalUpTo = (x, z, k) => {
      let h = this.raw(x, z);
      for (let i = 0; i < k; i++) { const w = this.padWeight(pads[i], x, z); if (w > 0) h += (pads[i].target - h) * w; }
      return h;
    };
    for (let i = 0; i < pads.length; i++) {
      const p = pads[i];
      if (p.kind === 'rect') {
        // Media de esquinas y centro, para que el edificio no quede enterrado
        let s = 0;
        for (const [ox, oz] of [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]]) s += evalUpTo(p.x + ox * p.hw * 0.8, p.z + oz * p.hd * 0.8, i);
        p.target = s / 5;
      } else p.target = evalUpTo(p.x, p.z, i);
    }

    const A = this.splatA, B = this.splatB;
    const craters = this.craters;
    const cp = (this.creekPath = this._makeCreekPath());
    let maxH = -Infinity, minH = Infinity;
    for (let iz = 0; iz < N; iz++) {
      const z = iz - half;
      for (let ix = 0; ix < N; ix++) {
        const x = ix - half;
        const idx = iz * N + ix;
        const base = this.raw(x, z);
        const road = this.roadInfo(x, z);
        // sin detalle fino en el monte de fuera (en X el límite sigue a la ampliación; dentro de ±232 no cambia nada)
        const edgeFade = 1 - Math.max(smoothstep(232, 250, Math.abs(z)), smoothstep(PLAY_X + 32, PLAY_X + 50, Math.abs(x)));
        let padMax = 0, padHard = 0;
        let h = base + this.detail(x, z) * edgeFade * (1 - road.mask * 0.85);
        // Zonas llanas
        for (const p of pads) {
          const w = this.padWeight(p, x, z);
          if (w > 0) {
            h += (p.target - h) * w;
            if (w > padMax) padMax = w;
            // el aplanado amplio del pueblo no corta el arroyo; los edificios, banderas y bases sí
            if (w > padHard && !(p.kind === 'circle' && p.r > 40)) padHard = w;
          }
        }
        // Arroyo con agua: cauce en U, orillas de barro y nivel continuo (ver creek.js)
        const dc = cp.project(x, z);
        let creekBed = 0, creekFord = 0, creekGuard = 1;
        if (dc < CREEK_REACH) {
          const L = cp.at(cp.level), w = cp.at(cp.halfW), dep = cp.at(cp.depth), bank = cp.at(cp.bank);
          creekFord = cp.at(cp.ford);
          const nb = 0.14 * this.n6(x / 3.1, z / 3.1) + 0.06 * this.n5(x / 1.3, z / 1.3);
          let hb;
          if (dc < w) { const u = dc / w; hb = L - dep * (1 - u * u) + nb * 0.35 * (1 - creekFord); }
          else hb = L + (dc - w) * bank + nb * smoothstep(w, w + 2.5, dc);
          let hc = smin(h, hb, 0.9);
          // la orilla siempre por encima del agua (si no, el agua "se saldría" del cauce)
          if (dc > w + 0.5) {
            const gw = 1 - smoothstep(w + 3.5, w + 7.5, dc);
            if (gw > 0) hc = Math.max(hc, hc + (L + 0.08 + (dc - w - 0.5) * 0.06 - hc) * gw);
          }
          // transición suave al terreno natural en el límite del alcance
          hc = h + (hc - h) * (1 - smoothstep(CREEK_REACH - 4, CREEK_REACH, dc));
          const keep = 1 - padHard;
          h += (hc - h) * keep;
          if (keep > 0.5 && dc < w + 3.5) this.waterLevel[idx] = L;
          creekGuard = 1 - (1 - smoothstep(w + 1.5, w + 7, dc)) * keep; // sin cráteres dentro del cauce
          creekBed = (1 - smoothstep(w + 0.6, w + 3.4, dc + 1.2 * this.n5(x / 2.3, z / 2.3))) * keep;
        }
        // Trincheras
        let trench = 0;
        for (const t of this.trenches) {
          const dt = t.line.dist(x, z, 9);
          if (dt < 3.5) {
            const p = 1 - smoothstep(0.8, 1.75, dt);
            h -= 1.4 * p;
            trench = Math.max(trench, 1 - smoothstep(1.5, 3.2, dt));
          }
        }
        // Cráteres
        let crMud = 0, scorch = 0;
        for (const c of craters) {
          const dx = x - c.x, dz = z - c.z;
          if (Math.abs(dx) > c.r * 2.2 || Math.abs(dz) > c.r * 2.2) continue;
          const d = Math.sqrt(dx * dx + dz * dz);
          const q = d / c.r;
          if (q < 1) h -= c.depth * (1 - q * q) * creekGuard;
          h += c.depth * 0.32 * Math.exp(-((q - 1) * (q - 1)) / 0.12) * creekGuard;
          crMud = Math.max(crMud, 1 - smoothstep(0.45, 0.95, q));
          scorch = Math.max(scorch, 1 - smoothstep(0.7, 2.0, q));
        }
        H[idx] = h;
        {
          const D = this.groundDetail, o = idx * 4;
          D[o] = road.dirt > 0 ? this.dirtRoadSD(x, z) : 255;
          const L = this.waterLevel[idx];
          D[o + 1] = L === L ? 255 * (1 - smoothstep(0.02, 0.75, h - L)) : 0;
          D[o + 3] = road.asphalt > 0 ? this.asphaltRoadSD(x, z) : 255;
        }
        if (h > maxH) maxH = h;
        if (h < minH) minH = h;

        // ── Splat ──
        let asphalt = road.asphalt, dirt = road.dirt, mud = Math.max(creekBed, crMud * 0.85), plowed = 0, wheat = 0, trodden = 0;
        // Plaza del pueblo (adoquín/asfalto)
        const dPl = Math.hypot(x, z);
        if (dPl < 14) asphalt = Math.max(asphalt, 0.9 * (1 - smoothstep(10, 14, dPl)));
        for (const f of (Math.abs(x) > EXT_X0 ? EXT_FIELDS : FIELDS)) {
          const l = toRectLocal(f, x, z);
          const ex = Math.abs(l.u) - f.w / 2, ez = Math.abs(l.v) - f.d / 2;
          const e = Math.max(ex, ez);
          if (e < 1.5) {
            const m = 1 - smoothstep(-1.5, 1.5, e);
            if (f.type === 'plowed') plowed = Math.max(plowed, m); else wheat = Math.max(wheat, m);
          }
        }
        for (const t of ['blue', 'red']) {
          const b = BASES[t];
          const d = Math.hypot(x - b.x, z - b.z);
          trodden = Math.max(trodden, 0.75 * (1 - smoothstep(b.r * 0.5, b.r + 4, d)));
        }
        for (const f of (Math.abs(x) > EXT_X0 ? EXT_FLAGS : FLAGS)) {
          const d = Math.hypot(x - f.x, z - f.z);
          trodden = Math.max(trodden, 0.6 * (1 - smoothstep(4, 11, d)));
        }
        dirt = Math.max(dirt, trench);
        // senderos del bosque: tierra pisada con hojarasca (sin rodadas)
        const trail = trailMask(x, z);
        if (trail > 0) dirt = Math.max(dirt, trail * 0.62);
        if (Math.abs(x - BRIDGE.x) < BRIDGE.w && z > BRIDGE.z0 - 2 && z < BRIDGE.z1 + 2) dirt = Math.max(dirt, 0.5);
        // balasto de la vía (gris pisado) y su andén
        if (x > EXT_X0) {
          const dr = Math.abs(x - RAILWAY.x), sd = RAILWAY.siding;
          let bal = (1 - smoothstep(1.8, 3.2, dr)) * (1 - smoothstep(RAILWAY.z1, RAILWAY.z1 + 8, Math.abs(z)));
          if (z > sd.z0 - 4 && z < sd.z1 + 4) bal = Math.max(bal, 1 - smoothstep(1.8, 3.2, Math.abs(x - sd.x)));
          if (bal > 0) { mud = Math.max(mud, bal * 0.55); dirt = Math.max(dirt, bal * 0.5); trodden = Math.max(trodden, bal); }
        }
        // en el cauce no hay camino (salvo en los vados, donde se ve bajo el agua)
        const wetCut = creekBed * (1 - creekFord);
        dirt *= 1 - wetCut; asphalt *= 1 - wetCut * 0.7;
        const roadCut = 1 - Math.max(asphalt, dirt * 0.9);
        plowed *= roadCut; wheat *= roadCut * (1 - trench);
        const forest = this.forestMask(x, z) * (1 - plowed) * (1 - wheat) * roadCut * (1 - padMax * 0.8) * (1 - creekBed);
        const edge = ix === 0 || iz === 0 || ix === N - 1 || iz === N - 1 ? 0 : 1;
        const o = idx * 4;
        A[o] = 255 * asphalt * edge; A[o + 1] = 255 * dirt * edge; A[o + 2] = 255 * mud * edge; A[o + 3] = 255 * plowed * edge;
        B[o] = 255 * wheat * edge; B[o + 1] = 255 * scorch * edge; B[o + 2] = 255 * forest * edge; B[o + 3] = 255 * trodden * edge;
      }
    }

    // Heightmap lejano (sin detalle ni modificaciones; coincide con el fino en |x|,|z| = 256)
    const FN = this.farN, FH = this.farHeights;
    let farMax = -Infinity;
    for (let iz = 0; iz < FN; iz++) {
      const z = -FAR_HALF + iz * FAR_STEP;
      for (let ix = 0; ix < FN; ix++) {
        const x = -FAR_HALF + ix * FAR_STEP;
        let h;
        if (Math.abs(x) <= HF_HALF && Math.abs(z) <= HF_HALF) h = H[(z + HF_HALF) * N + (x + HF_HALF)];
        else h = this.raw(x, z);
        FH[iz * FN + ix] = h;
        if (h > farMax) farMax = h;
      }
    }
    this.maxHeight = Math.max(maxH, farMax) + 2;
    this.minHeight = minH;
    this.playMaxHeight = maxH;
    return this;
  }

  _makeCreekPath() {
    const bx = BRIDGE.x, bz = (BRIDGE.z0 + BRIDGE.z1) / 2;
    const underBridge = (x, z) => Math.abs(x - bx) < BRIDGE.w + 4 && z > BRIDGE.z0 - 4 && z < BRIDGE.z1 + 4;
    return new CreekPath(CREEK, {
      // terreno natural con las zonas llanas aplicadas (el pueblo aplana el valle)
      ground: (x, z) => {
        let h = this.rawLegacy(x, z);
        for (const p of this.pads) { const w = this.padWeight(p, x, z); if (w > 0) h += (p.target - h) * w; }
        return h;
      },
      // vados donde una carretera cruza el cauce (bajo el puente no: allí hay poza)
      fordAt: (x, z) => (underBridge(x, z) ? 0 : Math.max(smoothstep(0.15, 0.6, this.roadInfo(x, z).mask), trailMask(x, z))),
      straightAt: (x, z) => Math.exp(-((x - bx) ** 2 + (z - bz) ** 2) / (16 * 16)),
      pools: [
        { x: bx, z: -90, r: 9, depth: 0.6, width: 1.4 },     // poza bajo el puente
        { x: -60, z: -57, r: 15, depth: 0.25, width: 4.2 },   // remanso en la hondonada
      ],
    });
  }

  /** Profundidad del agua (m) en (x,z); 0 si está seco. */
  waterDepthAt(x, z) {
    const ix = Math.round(x + HF_HALF), iz = Math.round(z + HF_HALF);
    if (ix < 0 || iz < 0 || ix >= HF_N || iz >= HF_N) return 0;
    const L = this.waterLevel[iz * HF_N + ix];
    if (L !== L) return 0; // NaN: fuera del cauce
    const d = L - this.getHeight(x, z);
    return d > 0 ? d : 0;
  }

  /** Altura de la superficie del agua en (x,z), o null si allí no hay agua. */
  waterSurfaceAt(x, z) {
    if (!(this.waterDepthAt(x, z) > 0)) return null;
    return this.waterLevel[Math.round(z + HF_HALF) * HF_N + Math.round(x + HF_HALF)];
  }

  // ───────────── Consultas rápidas ─────────────
  /** Altura bilineal. Dentro del heightmap fino 1 m; fuera, el lejano (16 m). */
  getHeight(x, z) {
    const fx = x + HF_HALF, fz = z + HF_HALF;
    if (fx >= 0 && fz >= 0 && fx < HF_N - 1 && fz < HF_N - 1) {
      const ix = fx | 0, iz = fz | 0;
      const tx = fx - ix, tz = fz - iz;
      const H = this.heights, i = iz * HF_N + ix;
      const a = H[i], b = H[i + 1], c = H[i + HF_N], d = H[i + HF_N + 1];
      return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
    }
    return this.getFarHeight(x, z);
  }

  getFarHeight(x, z) {
    const FN = this.farN;
    let fx = (x + FAR_HALF) / FAR_STEP, fz = (z + FAR_HALF) / FAR_STEP;
    fx = Math.min(FN - 1.001, Math.max(0, fx)); fz = Math.min(FN - 1.001, Math.max(0, fz));
    const ix = fx | 0, iz = fz | 0;
    const tx = fx - ix, tz = fz - iz;
    const H = this.farHeights, i = iz * FN + ix;
    const a = H[i], b = H[i + 1], c = H[i + FN], d = H[i + FN + 1];
    return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
  }

  /** Altura exacta de la muestra (ix, iz) del grid fino. */
  sample(ix, iz) {
    ix = ix < 0 ? 0 : ix >= HF_N ? HF_N - 1 : ix;
    iz = iz < 0 ? 0 : iz >= HF_N ? HF_N - 1 : iz;
    return this.heights[iz * HF_N + ix];
  }

  /** Normal (x,y,z) en un array de 3 (sin THREE). */
  normalAt(x, z, out = [0, 1, 0]) {
    const e = 1;
    const nx = this.getHeight(x - e, z) - this.getHeight(x + e, z);
    const nz = this.getHeight(x, z - e) - this.getHeight(x, z + e);
    const ny = 2 * e;
    const l = Math.hypot(nx, ny, nz);
    out[0] = nx / l; out[1] = ny / l; out[2] = nz / l;
    return out;
  }

  texelIndex(x, z) {
    const ix = Math.round(x + HF_HALF), iz = Math.round(z + HF_HALF);
    if (ix < 0 || iz < 0 || ix >= HF_N || iz >= HF_N) return -1;
    return iz * HF_N + ix;
  }

  /** Superficie física del terreno en (x,z). */
  getSurface(x, z) {
    const i = this.texelIndex(x, z);
    if (i < 0) return 'grass';
    const o = i * 4, A = this.splatA, B = this.splatB;
    if (A[o] > 120) return 'asphalt';
    if (A[o + 2] > 140) return 'mud';
    const n = this.normalAt(x, z, _n);
    if (n[1] < 0.74) return 'rock';
    if (A[o + 1] > 110 || A[o + 3] > 128 || B[o + 3] > 150) return 'dirt';
    return 'grass';
  }

  /** Pendiente (1 - normal.y). */
  slopeAt(x, z) { return 1 - this.normalAt(x, z, _n)[1]; }

  /** Valores del splat (0..1) en (x,z): {asphalt, dirt, mud, plowed, wheat, scorch, forest, trodden}. */
  splatAt(x, z) {
    const i = this.texelIndex(x, z);
    if (i < 0) return null;
    const o = i * 4, A = this.splatA, B = this.splatB;
    return {
      asphalt: A[o] / 255, dirt: A[o + 1] / 255, mud: A[o + 2] / 255, plowed: A[o + 3] / 255,
      wheat: B[o] / 255, scorch: B[o + 1] / 255, forest: B[o + 2] / 255, trodden: B[o + 3] / 255,
    };
  }

  /**
   * Cráter añadido después de construir (warzone.js): mismo perfil que los de build() y marca de barro y quemado.
   * Llamar antes de crear la malla del terreno, la textura de alturas y la hierba.
   */
  addCrater(x, z, r, depth) {
    const N = HF_N, H = this.heights, A = this.splatA, B = this.splatB;
    const R = Math.ceil(r * 2.2);
    const cx = Math.round(x + HF_HALF), cz = Math.round(z + HF_HALF);
    for (let iz = Math.max(0, cz - R); iz <= Math.min(N - 1, cz + R); iz++) {
      for (let ix = Math.max(0, cx - R); ix <= Math.min(N - 1, cx + R); ix++) {
        const dx = ix - HF_HALF - x, dz = iz - HF_HALF - z;
        const q = Math.sqrt(dx * dx + dz * dz) / r;
        if (q > 2.2) continue;
        const idx = iz * N + ix, o = idx * 4;
        let dh = depth * 0.32 * Math.exp(-((q - 1) * (q - 1)) / 0.12);
        if (q < 1) dh -= depth * (1 - q * q);
        H[idx] += dh;
        A[o + 2] = Math.max(A[o + 2], 255 * 0.85 * (1 - smoothstep(0.45, 0.95, q)));
        B[o + 1] = Math.max(B[o + 1], 255 * (1 - smoothstep(0.7, 2.0, q)));
        B[o] = Math.min(B[o], 255 * smoothstep(0.6, 1.4, q)); // sin trigo dentro del cráter
      }
    }
    this.craters.push({ x, z, r, depth, late: true });
  }

  /** Marca una huella rectangular (alineada a ejes) como pisada/sin hierba en splatB.A. */
  markFootprint(x0, z0, x1, z1, value = 255, pad = 0.6) {
    const N = HF_N, B = this.splatB;
    const ix0 = Math.max(0, Math.floor(x0 - pad + HF_HALF)), ix1 = Math.min(N - 1, Math.ceil(x1 + pad + HF_HALF));
    const iz0 = Math.max(0, Math.floor(z0 - pad + HF_HALF)), iz1 = Math.min(N - 1, Math.ceil(z1 + pad + HF_HALF));
    for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        const o = (iz * N + ix) * 4 + 3;
        if (B[o] < value) B[o] = value;
      }
    }
  }
}

const _n = [0, 1, 0];
// Colinas con nombre: [x, z, altura, radio]
const HILLS = [[-108, 106, 9, 48], [128, -8, 6, 40], [-142, -58, 7, 42], [60, -150, 5, 35], [150, 110, 7, 45], [-40, 80, 3, 30]];
