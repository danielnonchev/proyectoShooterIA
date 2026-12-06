// Mapa completo (tecla M): mapa táctico a pantalla completa con banderas, aliados, enemigos marcados
// y tu posición con el rumbo. Se abre y se cierra con M; se cierra solo al morir o salir de la partida.
import { h, toggle } from './dom.js';
import { drawTacticalMap } from './Minimap.js';

const REDRAW = 0.2; // s entre redibujados (5 Hz: basta para ver moverse a los soldados)

export class FullMap {
  constructor(ctx, mapData) {
    this.ctx = ctx;
    this.mapData = mapData;
    this.open = false;
    this._acc = 0;
    this.canvas = h('canvas.fm-canvas');
    this.el = h('div.fullmap.is-hidden',
      h('div.fm-frame',
        h('div.fm-head', h('span.fm-title', 'MAPA DEL FRENTE'), h('span.fm-hint', 'M para cerrar')),
        this.canvas));
  }

  mount(root) { root.appendChild(this.el); }

  setOpen(on) {
    if (this.open === on) return;
    this.open = on;
    toggle(this.el, 'is-hidden', !on);
    if (on) { this._acc = 0; this._draw(); }
  }

  update(dt, heading) {
    const { input, state, systems } = this.ctx;
    const pe = systems.player?.entity;
    const can = state.mode === 'playing' && !!pe?.alive && !!systems.game?.matchActive;
    if (!can) { this.setOpen(false); return; }
    if (input.pressed('KeyM')) this.setOpen(!this.open);
    if (!this.open) return;
    this._heading = heading;
    this._acc += dt;
    if (this._acc >= REDRAW) { this._acc = 0; this._draw(); }
  }

  _draw() {
    const b = this.mapData.bounds;
    const ar = (b.maxX - b.minX) / (b.maxZ - b.minZ);
    // lo más grande posible dentro del 86 % de la pantalla, con la proporción del mapa
    let hgt = Math.floor(window.innerHeight * 0.8);
    let w = Math.floor(hgt * ar);
    const maxW = Math.floor(window.innerWidth * 0.86);
    if (w > maxW) { w = maxW; hgt = Math.floor(w / ar); }
    this.canvas.style.width = w + 'px';
    this.canvas.style.height = hgt + 'px';
    drawTacticalMap(this.ctx, this.mapData, this.canvas, { w, h: hgt }, { playerArrow: this._heading || 0 });
  }
}
