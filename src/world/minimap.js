// Vista cenital 512x512 del mapa (-200..200) pintada a partir del heightfield y los mapas de mezcla.
import { BUILDINGS, TRENCHES, CATHEDRAL, WINDMILL, BRIDGE, BASES } from './layout.js';

export function renderMinimap(hf, sunDir = [-0.5, 0.75, -0.35]) {
  if (typeof document === 'undefined') return null;
  const S = 512, HALF = 200, k = (HALF * 2) / S;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(S, S);
  const d = img.data;
  const l = Math.hypot(...sunDir), L = sunDir.map((v) => v / l);
  const n = [0, 1, 0];
  for (let py = 0; py < S; py++) {
    for (let px = 0; px < S; px++) {
      const x = -HALF + (px + 0.5) * k, z = -HALF + (py + 0.5) * k;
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
      const o = (py * S + px) * 4;
      d[o] = Math.min(255, r * f); d[o + 1] = Math.min(255, g * f); d[o + 2] = Math.min(255, b * f); d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const T = (x, z) => [(x + HALF) / k, (z + HALF) / k];
  // Edificios
  ctx.fillStyle = 'rgba(40,36,32,0.95)';
  ctx.strokeStyle = 'rgba(200,190,170,0.9)';
  ctx.lineWidth = 1;
  for (const b of BUILDINGS) {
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
  const gr = ctx.createRadialGradient(S / 2, S / 2, S * 0.4, S / 2, S / 2, S * 0.75);
  gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.35)');
  ctx.fillStyle = gr; ctx.fillRect(0, 0, S, S);
  return canvas;
}
