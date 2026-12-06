// Vista cenital del mapa jugable (-PLAY_X..PLAY_X × -PLAY_Z..PLAY_Z, 512 px de alto, mismo m/px en los dos ejes)
// pintada a partir del heightfield y los mapas de mezcla. markCollapse() la retoca tras un derrumbe.
import {
  BUILDINGS, TRENCHES, CATHEDRAL, WINDMILL, BRIDGE, BASES, FIELD_WALLS, SILO, WATER_TOWER, BUNKERS, CONTAINERS, OBS_TOWERS,
  PLAY_X, PLAY_Z, EXT_BUILDINGS, RAILWAY, STATION,
} from './layout.js';

const SH = 512, K = (PLAY_Z * 2) / SH, SW = Math.round((PLAY_X * 2) / K);
const T = (x, z) => [(x + PLAY_X) / K, (z + PLAY_Z) / K];

export function renderMinimap(hf, sunDir = [-0.5, 0.75, -0.35]) {
  if (typeof document === 'undefined') return null;
  const k = K;
  const canvas = document.createElement('canvas');
  canvas.width = SW; canvas.height = SH;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(SW, SH);
  const d = img.data;
  const l = Math.hypot(...sunDir), L = sunDir.map((v) => v / l);
  const n = [0, 1, 0];
  for (let py = 0; py < SH; py++) {
    for (let px = 0; px < SW; px++) {
      const x = -PLAY_X + (px + 0.5) * k, z = -PLAY_Z + (py + 0.5) * k;
      const sp = hf.splatAt(x, z);
      let r = 86, g = 106, b = 52;                       // hierba
      if (sp) {
        const mix = (cr, cg, cb, w) => { r += (cr - r) * w; g += (cg - g) * w; b += (cb - b) * w; };
        mix(130, 118, 66, sp.wheat * 0.9);
        mix(105, 80, 56, sp.plowed);
        mix(52, 70, 38, sp.forest * 0.85);
        mix(132, 104, 72, Math.max(sp.dirt, sp.trodden * 0.5));
        mix(84, 64, 46, sp.mud);
        mix(88, 88, 92, sp.asphalt);
        mix(38, 34, 30, sp.scorch * 0.55);
      }
      hf.normalAt(x, z, n);
      const sh = Math.max(0, n[0] * L[0] + n[1] * L[1] + n[2] * L[2]);
      const f = 0.45 + 0.75 * sh;
      const o = (py * SW + px) * 4;
      d[o] = Math.min(255, r * f); d[o + 1] = Math.min(255, g * f); d[o + 2] = Math.min(255, b * f); d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // Vía férrea (ampliación este): traviesas y carriles
  ctx.lineCap = 'butt';
  for (const [x, z0, z1] of [[RAILWAY.x, RAILWAY.z0, RAILWAY.z1], [RAILWAY.siding.x, RAILWAY.siding.z0, RAILWAY.siding.z1]]) {
    const [ax, ay] = T(x, Math.max(-PLAY_Z, z0)), [, by] = T(x, Math.min(PLAY_Z, z1));
    ctx.strokeStyle = 'rgba(70,64,58,0.95)'; ctx.lineWidth = 3.2; ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(ax, by); ctx.stroke();
    ctx.strokeStyle = 'rgba(190,182,170,0.9)'; ctx.lineWidth = 1; ctx.setLineDash([2, 2]); ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(ax, by); ctx.stroke();
    ctx.setLineDash([]);
  }
  { const p = STATION.platform, [x, y] = T(p.x0, p.z0); ctx.fillStyle = 'rgba(150,146,138,0.95)'; ctx.fillRect(x, y, (p.x1 - p.x0) / k, (p.z1 - p.z0) / k); }
  // Edificios
  ctx.fillStyle = 'rgba(40,36,32,0.95)';
  ctx.strokeStyle = 'rgba(200,190,170,0.9)';
  ctx.lineWidth = 1;
  for (const b of [...BUILDINGS, ...EXT_BUILDINGS]) {
    const [x, y] = T(b.x - b.w / 2, b.z - b.d / 2);
    ctx.fillRect(x, y, b.w / k, b.d / k); ctx.strokeRect(x, y, b.w / k, b.d / k);
  }
  { // catedral: cruz latina con torres y ábside
    const c = CATHEDRAL, zc = c.zc, X0 = c.x0;
    const R = (x0, z0, x1, z1) => { const [x, y] = T(x0, z0); ctx.fillRect(x, y, (x1 - x0) / k, (z1 - z0) / k); };
    ctx.fillStyle = 'rgba(52,46,40,0.97)';
    R(X0, zc - 11, X0 + 6, zc - 5); R(X0, zc + 5, X0 + 6, zc + 11); R(X0, zc - 5, X0 + 28, zc + 5); R(X0 + 16, c.z0, X0 + 23, c.z1);
    const [ax, ay] = T(X0 + 28, zc); ctx.beginPath(); ctx.arc(ax, ay, 5 / k, -Math.PI / 2, Math.PI / 2); ctx.fill();
  }
  { const [x, y] = T(WINDMILL.x, WINDMILL.z); ctx.beginPath(); ctx.arc(x, y, WINDMILL.r / k, 0, 7); ctx.fill(); ctx.stroke(); }
  // Muros de linde y setos (trazado de diseño; los tramos recortados en obra apenas se notan a esta escala)
  ctx.lineCap = 'round';
  for (const [x, z, len, axis, kind] of FIELD_WALLS) {
    ctx.strokeStyle = kind === 'hedge' ? 'rgba(40,62,26,0.9)' : 'rgba(150,144,130,0.9)';
    ctx.lineWidth = kind === 'hedge' ? 2.2 : 1.6;
    const [ax, ay] = T(axis === 'x' ? x - len / 2 : x, axis === 'x' ? z : z - len / 2), [bx, by] = T(axis === 'x' ? x + len / 2 : x, axis === 'x' ? z : z + len / 2);
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
  }
  // Silo, torres, búnkeres y contenedores
  ctx.fillStyle = 'rgba(52,46,40,0.95)'; ctx.strokeStyle = 'rgba(200,190,170,0.9)'; ctx.lineWidth = 1;
  { const [x, y] = T(SILO.x, SILO.z); ctx.beginPath(); ctx.arc(x, y, SILO.r / k, 0, 7); ctx.fill(); ctx.stroke(); }
  for (const t of [{ x: WATER_TOWER.x, z: WATER_TOWER.z, h: WATER_TOWER.half }, ...OBS_TOWERS.map((o) => ({ ...o, h: 2.4 }))]) {
    const [x, y] = T(t.x - t.h, t.z - t.h); ctx.strokeRect(x, y, (2 * t.h) / k, (2 * t.h) / k);
  }
  ctx.fillStyle = 'rgba(90,88,82,0.95)';
  for (const b of BUNKERS) { const [x, y] = T(b.x - 3, b.z - 2.2); ctx.fillRect(x, y, 6 / k, 4.4 / k); }
  ctx.fillStyle = 'rgba(120,70,50,0.95)';
  for (const [cx, cz, axis] of CONTAINERS) { const hx = axis === 'x' ? 3 : 1.2, hz = axis === 'x' ? 1.2 : 3; const [x, y] = T(cx - hx, cz - hz); ctx.fillRect(x, y, (2 * hx) / k, (2 * hz) / k); }
  // Trincheras
  ctx.strokeStyle = 'rgba(70,52,34,0.95)'; ctx.lineWidth = 2;
  for (const t of TRENCHES) { ctx.beginPath(); t.pts.forEach(([x, z], i) => { const [px, py] = T(x, z); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }); ctx.stroke(); }
  // Puente
  { const [x, y] = T(BRIDGE.x - BRIDGE.w / 2, BRIDGE.z0); ctx.fillStyle = 'rgba(120,115,105,0.95)'; ctx.fillRect(x, y, BRIDGE.w / k, (BRIDGE.z1 - BRIDGE.z0) / k); }
  // Zonas de base
  for (const [team, col] of [['blue', 'rgba(74,163,255,0.22)'], ['red', 'rgba(255,74,74,0.22)']]) {
    const b = BASES[team], [x, y] = T(b.x, b.z);
    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, b.r / k, 0, 7); ctx.fill();
  }
  // Viñeta suave en los bordes
  ctx.save();
  ctx.translate(SW / 2, SH / 2); ctx.scale(SW / SH, 1);
  const gr = ctx.createRadialGradient(0, 0, SH * 0.4, 0, 0, SH * 0.75);
  gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.35)');
  ctx.fillStyle = gr; ctx.fillRect(-SH / 2, -SH / 2, SH, SH);
  ctx.restore();
  return canvas;
}

/**
 * Refleja un derrumbe en el minimapa (mismo canvas: el HUD y el mapa táctico lo ven al momento).
 * kind 'bridge': el tablero desaparece (agua y cascotes); 'tower': montón de sillares en la plaza.
 * bounds: {minX, maxX, minZ, maxZ} (como en los eventos world:*).
 */
export function markCollapse(canvas, kind, bounds) {
  if (!canvas || !bounds) return;
  const ctx = canvas.getContext('2d');
  const [x0, y0] = T(bounds.minX, bounds.minZ), [x1, y1] = T(bounds.maxX, bounds.maxZ);
  const rand = (() => { let a = Math.floor(x0 * 7 + y0 * 13); return () => ((a = (a * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff); })();
  if (kind === 'bridge') {
    const [bx, by] = T(BRIDGE.x - BRIDGE.w / 2, BRIDGE.z0 + 6), bh = (BRIDGE.z1 - BRIDGE.z0 - 12) / K;
    ctx.fillStyle = 'rgba(58,74,78,0.95)';
    ctx.fillRect(bx, by, BRIDGE.w / K, bh);
  }
  ctx.fillStyle = kind === 'bridge' ? 'rgba(128,122,112,0.95)' : 'rgba(150,140,124,0.95)';
  const n = kind === 'bridge' ? 10 : 22;
  for (let i = 0; i < n; i++) {
    const x = x0 + rand() * Math.max(1, x1 - x0), y = y0 + rand() * Math.max(1, y1 - y0), r = 0.8 + rand() * 1.6;
    ctx.fillRect(x - r, y - r, r * 2, r * 1.6);
  }
  ctx.strokeStyle = 'rgba(30,26,22,0.6)'; ctx.lineWidth = 1;
  ctx.strokeRect(x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0));
}
