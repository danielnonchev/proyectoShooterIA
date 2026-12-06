// Minimapa giratorio (HUD) y mapa táctico completo (despliegue), ambos en canvas 2D.
import { h } from './dom.js';

const SQUAD_COLOR = '#8fe07a';
const SPOT_TIME = 6;      // s que un enemigo avistado sigue en el mapa
const FIRE_SPOT_TIME = 2; // s tras disparar sin silenciador cerca de un aliado

/** Fuente de datos compartida: imagen del mapa, límites, enemigos avistados. */
export class MapData {
  constructor(ctx) {
    this.ctx = ctx;
    this.image = null;
    this._fallback = null;
    this._retry = 0;
    this.spotted = new Map(); // entidad -> instante de caducidad
    ctx.bus.on('ai:spotted', ({ spotter, target } = {}) => {
      if (!target || !spotter) return;
      const mine = ctx.systems.game?.myTeam?.() || 'blue';
      if (spotter.team === mine && target.team !== mine) this.spotted.set(target, ctx.time.elapsed + SPOT_TIME);
    });
    ctx.bus.on('weapon:fire', (e) => {
      const o = e && e.owner;
      const mine = ctx.systems.game?.myTeam?.() || 'blue';
      if (!o || !o.team || o.team === mine || e.suppressed) return;
      const cur = this.spotted.get(o) || 0;
      const until = ctx.time.elapsed + FIRE_SPOT_TIME;
      if (until > cur) this.spotted.set(o, until);
    });
    // Marcado manual (francotirador) y reconocimiento aéreo (racha): {target, team, time}
    ctx.bus.on('spot:mark', ({ target, team, time } = {}) => {
      const mine = ctx.systems.game?.myTeam?.() || 'blue';
      if (!target || team !== mine || target.team === mine) return;
      const until = ctx.time.elapsed + (time || 10);
      if (until > (this.spotted.get(target) || 0)) this.spotted.set(target, until);
    });
    ctx.bus.on('entity:killed', ({ victim } = {}) => { if (victim) this.spotted.delete(victim); });
    ctx.bus.on('entity:removed', ({ entity } = {}) => { if (entity) this.spotted.delete(entity); });
    ctx.bus.on('game:matchStart', () => this.spotted.clear());
  }

  get bounds() {
    const { systems, physics, config } = this.ctx;
    let b = null;
    try { b = systems.world?.getBounds?.(); } catch { b = null; }
    if (!b || !isFinite(b.minX)) b = physics.bounds;
    if (!b || !isFinite(b.minX)) { const s = config.mapSize / 2; b = { minX: -s, maxX: s, minZ: -s, maxZ: s }; }
    return b;
  }

  getImage() {
    if (this.image) return this.image;
    const now = performance.now();
    if (now > this._retry) {
      this._retry = now + 3000;
      try {
        const img = this.ctx.systems.world?.getMinimapImage?.();
        if (img && (img.width || img.naturalWidth)) { this.image = img; return img; }
      } catch { /* aún no disponible */ }
    }
    return this._getFallback();
  }

  /** Mapa procedimental de respaldo (rejilla táctica) si el mundo no aporta imagen. */
  _getFallback() {
    if (this._fallback) return this._fallback;
    const c = document.createElement('canvas');
    c.width = c.height = 512;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(256, 256, 40, 256, 256, 380);
    grd.addColorStop(0, '#3a4230'); grd.addColorStop(1, '#22281d');
    g.fillStyle = grd; g.fillRect(0, 0, 512, 512);
    const { physics } = this.ctx;
    const b = this.bounds;
    // Sombreado de relieve muy simple si hay altura.
    try {
      const img = g.getImageData(0, 0, 512, 512);
      const step = 4;
      for (let y = 0; y < 512; y += step) {
        for (let x = 0; x < 512; x += step) {
          const wx = b.minX + (x / 512) * (b.maxX - b.minX), wz = b.minZ + (y / 512) * (b.maxZ - b.minZ);
          const hgt = physics.getHeightAt(wx, wz), hx = physics.getHeightAt(wx + 2, wz);
          const shade = Math.max(-40, Math.min(40, (hx - hgt) * 25 + hgt * 0.6));
          for (let yy = 0; yy < step; yy++) for (let xx = 0; xx < step; xx++) {
            const o = ((y + yy) * 512 + x + xx) * 4;
            img.data[o] += shade; img.data[o + 1] += shade; img.data[o + 2] += shade * 0.8;
          }
        }
      }
      g.putImageData(img, 0, 0);
    } catch { /* sin terreno */ }
    g.strokeStyle = 'rgba(255,255,255,.07)'; g.lineWidth = 1;
    for (let i = 0; i <= 512; i += 32) {
      g.beginPath(); g.moveTo(i + 0.5, 0); g.lineTo(i + 0.5, 512); g.stroke();
      g.beginPath(); g.moveTo(0, i + 0.5); g.lineTo(512, i + 0.5); g.stroke();
    }
    this._fallback = c;
    return c;
  }

  isSpotted(e) {
    const t = this.spotted.get(e);
    return t != null && t > this.ctx.time.elapsed;
  }
}

function teamColor(ctx, team) {
  if (team === 'blue') return ctx.config.teams.blue.color;
  if (team === 'red') return ctx.config.teams.red.color;
  return '#b8b8b0';
}

function drawFlagIcon(g, x, y, f, ctx, size, highlight) {
  const col = teamColor(ctx, f.owner);
  g.save();
  g.translate(x, y);
  g.beginPath();
  g.moveTo(0, -size); g.lineTo(size, 0); g.lineTo(0, size); g.lineTo(-size, 0); g.closePath();
  g.fillStyle = 'rgba(10,12,10,.75)';
  g.fill();
  g.lineWidth = highlight ? 2.4 : 1.6;
  g.strokeStyle = col;
  g.stroke();
  if (f.capturingTeam && f.capturingTeam !== f.owner) {
    g.strokeStyle = teamColor(ctx, f.capturingTeam);
    g.setLineDash([3, 3]);
    g.beginPath(); g.arc(0, 0, size + 4, 0, Math.PI * 2); g.stroke();
    g.setLineDash([]);
  }
  g.fillStyle = col;
  g.font = `700 ${Math.round(size * 1.1)}px Bahnschrift, 'Arial Narrow', sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(f.id, 0, 1);
  g.restore();
}

function drawArrow(g, x, y, angle, size, color) {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.beginPath();
  g.moveTo(0, -size); g.lineTo(size * 0.72, size * 0.8); g.lineTo(0, size * 0.38); g.lineTo(-size * 0.72, size * 0.8);
  g.closePath();
  g.fillStyle = color; g.fill();
  g.lineWidth = 1.2; g.strokeStyle = 'rgba(0,0,0,.7)'; g.stroke();
  g.restore();
}

/** Minimapa del HUD: gira con el jugador (arriba = adonde miras). */
export class Minimap {
  constructor(ctx, data) {
    this.ctx = ctx;
    this.data = data;
    this.cssSize = 210;
    this.range = 85; // m desde el centro hasta el borde
    this.canvas = h('canvas.mm-canvas');
    this.el = h('div.minimap', this.canvas,
      h('div.mm-north', 'N'),
      h('div.mm-scale', `${Math.round(this.range * 2)} m`));
    this.north = this.el.querySelector('.mm-north');
    this.g = this.canvas.getContext('2d');
    this._acc = 0;
    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.dpr = dpr;
    this.canvas.width = this.cssSize * dpr;
    this.canvas.height = this.cssSize * dpr;
  }

  update(dt, heading) {
    this._acc += dt;
    if (this._acc < 0.05) return; // ~20 Hz
    this._acc = 0;
    this.draw(heading);
  }

  draw(heading) {
    const { ctx, data, g } = this;
    const p = ctx.systems.player?.entity;
    const size = this.cssSize;
    const s = (size / 2) / this.range; // px por metro
    const px = p ? p.position.x : ctx.camera.position.x;
    const pz = p ? p.position.z : ctx.camera.position.z;
    const rot = -heading;
    const cos = Math.cos(rot), sin = Math.sin(rot);
    const cx = size / 2, cy = size / 2;
    const toScreen = (x, z, out) => {
      const dx = (x - px) * s, dz = (z - pz) * s;
      out.x = cx + dx * cos - dz * sin;
      out.y = cy + dx * sin + dz * cos;
      return out;
    };

    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, size, size);
    g.save();
    g.beginPath(); g.rect(0, 0, size, size); g.clip();
    g.fillStyle = '#141712'; g.fillRect(0, 0, size, size);

    // Imagen del mapa rotada.
    const img = data.getImage();
    const b = data.bounds;
    g.save();
    g.translate(cx, cy);
    g.rotate(rot);
    g.globalAlpha = 0.92;
    g.drawImage(img, (b.minX - px) * s, (b.minZ - pz) * s, (b.maxX - b.minX) * s, (b.maxZ - b.minZ) * s);
    g.globalAlpha = 1;
    // Límite del mapa
    g.strokeStyle = 'rgba(255,90,60,.55)'; g.lineWidth = 1.5;
    g.strokeRect((b.minX - px) * s, (b.minZ - pz) * s, (b.maxX - b.minX) * s, (b.maxZ - b.minZ) * s);
    g.restore();

    // Retícula y anillos de distancia.
    g.strokeStyle = 'rgba(232,226,214,.10)'; g.lineWidth = 1;
    g.beginPath(); g.arc(cx, cy, size * 0.25, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.moveTo(cx, 0); g.lineTo(cx, size); g.moveTo(0, cy); g.lineTo(size, cy); g.stroke();
    // Cono de visión.
    const grad = g.createRadialGradient(cx, cy, 4, cx, cy, size * 0.5);
    grad.addColorStop(0, 'rgba(232,226,214,.20)'); grad.addColorStop(1, 'rgba(232,226,214,0)');
    g.fillStyle = grad;
    g.beginPath(); g.moveTo(cx, cy);
    const half = ((ctx.camera.fov || 75) * Math.PI / 180) * 0.55;
    g.arc(cx, cy, size * 0.5, -Math.PI / 2 - half, -Math.PI / 2 + half); g.closePath(); g.fill();

    const o = { x: 0, y: 0 };
    // Banderas (radio de captura).
    const flags = ctx.systems.game?.getFlags?.() || [];
    for (const f of flags) {
      toScreen(f.position.x, f.position.z, o);
      g.beginPath(); g.arc(o.x, o.y, (f.radius || 12) * s, 0, Math.PI * 2);
      g.fillStyle = 'rgba(0,0,0,.18)'; g.fill();
      g.strokeStyle = teamColor(ctx, f.owner); g.globalAlpha = 0.5; g.lineWidth = 1; g.stroke(); g.globalAlpha = 1;
    }
    // Zonas de artillería (círculo rojo rayado que parpadea).
    const zones = ctx.systems.game?.artillery?.getZones?.() || [];
    if (zones.length) {
      const blink = 0.55 + 0.45 * Math.sin(ctx.time.elapsed * 8);
      for (const z of zones) {
        toScreen(z.x, z.z, o);
        const rr = z.radius * s;
        g.save();
        g.beginPath(); g.arc(o.x, o.y, rr, 0, Math.PI * 2); g.clip();
        g.fillStyle = `rgba(255,60,40,${(0.16 * blink).toFixed(3)})`; g.fillRect(o.x - rr, o.y - rr, rr * 2, rr * 2);
        g.strokeStyle = `rgba(255,80,60,${(0.35 * blink).toFixed(3)})`; g.lineWidth = 1.5;
        g.beginPath();
        for (let k = -rr * 2; k < rr * 2; k += 6) { g.moveTo(o.x + k, o.y - rr); g.lineTo(o.x + k + rr * 2, o.y + rr); }
        g.stroke();
        g.restore();
        g.beginPath(); g.arc(o.x, o.y, rr, 0, Math.PI * 2);
        g.strokeStyle = `rgba(255,74,60,${(0.6 + 0.4 * blink).toFixed(3)})`; g.lineWidth = 2; g.stroke();
      }
    }
    // Entidades.
    const myTeam = ctx.systems.game?.myTeam?.() || 'blue';
    const blueCol = ctx.config.teams[myTeam].color, redCol = ctx.config.teams[myTeam === 'blue' ? 'red' : 'blue'].color;
    const mySquad = p?.squad || null;
    for (const e of ctx.entities.all()) {
      if (!e.alive || e.isPlayer) continue;
      const isAlly = e.team === myTeam;
      if (!isAlly && !data.isSpotted(e)) continue;
      toScreen(e.position.x, e.position.z, o);
      if (o.x < -6 || o.y < -6 || o.x > size + 6 || o.y > size + 6) continue;
      if (isAlly) {
        g.beginPath(); g.arc(o.x, o.y, 3.4, 0, Math.PI * 2);
        g.fillStyle = mySquad && e.squad === mySquad ? SQUAD_COLOR : blueCol; g.fill();
        g.lineWidth = 1; g.strokeStyle = 'rgba(0,0,0,.7)'; g.stroke();
      } else {
        g.save(); g.translate(o.x, o.y); g.rotate(Math.PI / 4);
        g.fillStyle = redCol; g.fillRect(-3.2, -3.2, 6.4, 6.4);
        g.lineWidth = 1; g.strokeStyle = 'rgba(0,0,0,.7)'; g.strokeRect(-3.2, -3.2, 6.4, 6.4);
        g.restore();
      }
    }
    for (const f of flags) {
      toScreen(f.position.x, f.position.z, o);
      // Las banderas fuera de rango se pegan al borde.
      const m = 12;
      o.x = Math.min(size - m, Math.max(m, o.x));
      o.y = Math.min(size - m, Math.max(m, o.y));
      drawFlagIcon(g, o.x, o.y, f, ctx, 8, false);
    }
    // Jugador en el centro.
    if (p && p.alive) drawArrow(g, cx, cy, 0, 7, '#f2efe6');
    g.restore();

    // Indicador del norte en el borde.
    const nx = Math.sin(rot), ny = -Math.cos(rot);
    const r = size / 2 - 10;
    const k = Math.min(r / Math.max(Math.abs(nx), 1e-3), r / Math.max(Math.abs(ny), 1e-3));
    this.north.style.transform = `translate(${(cx + nx * k).toFixed(1)}px, ${(cy + ny * k).toFixed(1)}px) translate(-50%,-50%)`;
  }
}

/**
 * Mapa táctico completo (sin rotación, norte arriba) para la pantalla de despliegue.
 * Devuelve una función project(x,z) -> {x,y} en píxeles CSS del canvas.
 * cssSize: lado (cuadrado) o {w, h}. opts: selectedFlag, showPlayer (cruz), playerArrow (rumbo en radianes).
 */
export function drawTacticalMap(ctx, data, canvas, cssSize, opts = {}) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cw = typeof cssSize === 'number' ? cssSize : cssSize.w;
  const ch = typeof cssSize === 'number' ? cssSize : cssSize.h;
  if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
    canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
  }
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const b = data.bounds;
  const w = b.maxX - b.minX, d = b.maxZ - b.minZ;
  const s = Math.min(cw / w, ch / d);
  const ox = (cw - w * s) / 2, oy = (ch - d * s) / 2;
  const project = (x, z) => ({ x: ox + (x - b.minX) * s, y: oy + (z - b.minZ) * s });
  g.clearRect(0, 0, cw, ch);
  g.fillStyle = '#121410'; g.fillRect(0, 0, cw, ch);
  g.drawImage(data.getImage(), ox, oy, w * s, d * s);
  g.fillStyle = 'rgba(8,10,8,.25)'; g.fillRect(ox, oy, w * s, d * s);
  // Rejilla con coordenadas.
  g.strokeStyle = 'rgba(232,226,214,.12)'; g.lineWidth = 1;
  g.font = `600 10px Bahnschrift, 'Arial Narrow', sans-serif`;
  g.fillStyle = 'rgba(232,226,214,.45)';
  const cells = 8;
  for (let i = 0; i <= cells; i++) {
    const x = ox + (i / cells) * w * s, y = oy + (i / cells) * d * s;
    g.beginPath(); g.moveTo(x + 0.5, oy); g.lineTo(x + 0.5, oy + d * s); g.stroke();
    g.beginPath(); g.moveTo(ox, y + 0.5); g.lineTo(ox + w * s, y + 0.5); g.stroke();
    if (i < cells) {
      g.textAlign = 'center'; g.textBaseline = 'top';
      g.fillText(String.fromCharCode(65 + i), x + (w * s) / cells / 2, oy + 3);
      g.textAlign = 'left'; g.textBaseline = 'middle';
      g.fillText(String(i + 1), ox + 3, y + (d * s) / cells / 2);
    }
  }
  // Banderas
  const flags = ctx.systems.game?.getFlags?.() || [];
  for (const f of flags) {
    const p = project(f.position.x, f.position.z);
    g.beginPath(); g.arc(p.x, p.y, (f.radius || 12) * s, 0, Math.PI * 2);
    g.fillStyle = 'rgba(0,0,0,.25)'; g.fill();
    g.strokeStyle = teamColor(ctx, f.owner); g.lineWidth = 1; g.stroke();
  }
  // Aliados vivos
  for (const e of ctx.entities.all()) {
    if (!e.alive || e.isPlayer) continue;
    const myTeam = ctx.systems.game?.myTeam?.() || 'blue';
    const ally = e.team === myTeam;
    if (!ally && !data.isSpotted(e)) continue;
    const p = project(e.position.x, e.position.z);
    const mate = ally && e.squad && e.squad === ctx.systems.player?.entity?.squad;
    g.beginPath(); g.arc(p.x, p.y, mate ? 4 : ally ? 3 : 3.2, 0, Math.PI * 2);
    g.fillStyle = mate ? SQUAD_COLOR : ctx.config.teams[e.team]?.color || '#ccc'; g.fill();
  }
  for (const f of flags) {
    const p = project(f.position.x, f.position.z);
    drawFlagIcon(g, p.x, p.y, f, ctx, 11, opts.selectedFlag === f.id);
  }
  // Posición de la muerte / jugador
  const pl = ctx.systems.player?.entity;
  if (pl && pl.alive && typeof opts.playerArrow === 'number') {
    const p = project(pl.position.x, pl.position.z);
    drawArrow(g, p.x, p.y, opts.playerArrow, 9, '#f2efe6');
  } else if (pl && opts.showPlayer) {
    const p = project(pl.position.x, pl.position.z);
    g.strokeStyle = '#f2efe6'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(p.x - 5, p.y - 5); g.lineTo(p.x + 5, p.y + 5); g.moveTo(p.x + 5, p.y - 5); g.lineTo(p.x - 5, p.y + 5); g.stroke();
  }
  return project;
}
