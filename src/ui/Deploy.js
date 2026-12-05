// Pantalla de muerte ("Abatido por X"), cuenta atrás y mapa de despliegue con selección de punto.
import { h, setText, show, toggle } from './dom.js';
import { ICONS } from './icons.js';
import { drawTacticalMap } from './Minimap.js';
import { CLASSES, CLASS_LIST, REVIVE_WINDOW } from '../game/Classes.js';

export class DeployScreen {
  constructor(ctx, mapData) {
    this.ctx = ctx;
    this.mapData = mapData;
    this.active = false;      // muerto (pantalla visible)
    this.mapOpen = false;     // mapa de despliegue visible
    this.selected = 'base';
    this._optsKey = '';
    this._acc = 0;
    this._project = null;

    this.killer = h('div.dt-killer');
    this.killerInfo = h('div.dt-info');
    this.countdown = h('div.dt-count');
    this.countFill = h('div.dt-bar-fill');
    this.deathPanel = h('div.death-panel',
      h('div.dt-tag', 'ABATIDO'), this.killer, this.killerInfo,
      h('div.dt-timer', h('span', 'Reaparición en'), this.countdown), h('div.dt-bar', this.countFill), this.reviveInfo);

    this.canvas = h('canvas.dp-canvas');
    this.pins = h('div.dp-pins');
    this.list = h('div.dp-list');
    this.deployBtn = h('button.btn.primary.interactive.dp-go', { type: 'button' }, h('span.btn-label', 'DESPLEGAR'), h('span.btn-sub', 'Intro · Espacio'));
    this.deployBtn.addEventListener('click', () => this.deploy());
    this.selName = h('div.dp-sel');
    // Selector de clase (se aplica al desplegar)
    this.classRow = h('div.dp-classes');
    this.classDesc = h('div.dp-class-desc');
    this._classBtns = CLASS_LIST.map((id) => {
      const c = CLASSES[id];
      const b = h('button.dp-class.interactive', { type: 'button', title: c.desc }, h('span.dp-class-ico', { html: c.icon }), h('span.dp-class-name', c.name.toUpperCase()));
      b.addEventListener('click', () => this.setClass(id));
      b.dataset.id = id;
      this.classRow.appendChild(b);
      return b;
    });
    this.reviveInfo = h('div.dt-revive');
    this.mapWrap = h('div.dp-map', this.canvas, this.pins);
    this.deployPanel = h('div.deploy-panel.interactive.is-hidden',
      h('div.dp-head', h('div.dp-title', 'DESPLIEGUE'), h('div.dp-subtitle', 'Elige un punto de reaparición')),
      h('div.dp-body', this.mapWrap,
        h('div.dp-side', h('div.dp-side-title', 'CLASE'), this.classRow, this.classDesc,
          h('div.dp-side-title', 'PUNTOS DISPONIBLES'), this.list, this.selName, this.deployBtn)));

    this.el = h('div.screen.deploy.is-hidden', h('div.death-tint'), this.deathPanel, this.deployPanel);

    window.addEventListener('keydown', (e) => {
      if (!this.mapOpen) return;
      if (e.code === 'Enter' || e.code === 'Space' || e.code === 'NumpadEnter') { e.preventDefault(); this.deploy(); }
    });
  }

  /** El jugador ha muerto: muestra "Abatido por X" y la cuenta atrás. */
  onDeath() {
    this.active = true;
    this.mapOpen = false;
    show(this.el, true);
    show(this.deathPanel, true);
    show(this.deployPanel, false);
    this.el.classList.remove('map-open');
    this._renderKiller();
    this.deathPanel.animate([{ opacity: 0, transform: 'translate(-50%, 10px)' }, { opacity: 1, transform: 'translate(-50%, 0)' }], { duration: 400, easing: 'ease-out' });
  }

  _renderKiller() {
    const st = this.ctx.systems.game?.getRespawnState?.() || {};
    const k = st.killer;
    this._killerRef = k || null;
    const player = this.ctx.systems.player?.entity;
    let who = 'Has caído en combate';
    let info = '';
    if (k && k !== player) {
      who = `Abatido por ${k.name || `Soldado ${k.id}`}`;
      const parts = [];
      if (st.weapon) parts.push(String(st.weapon));
      if (player && k.position) parts.push(`${Math.round(k.position.distanceTo(player.position))} m`);
      if (st.headshot) parts.push('Disparo a la cabeza');
      if (k.alive && k.maxHealth) parts.push(`Salud restante ${Math.max(0, Math.round((k.health / k.maxHealth) * 100))}%`);
      info = parts.join('  ·  ');
      this.killer.dataset.team = k.team || 'red';
    } else if (k === player) {
      who = 'Te has eliminado a ti mismo';
      this.killer.dataset.team = 'none';
    } else this.killer.dataset.team = 'none';
    setText(this.killer, who);
    setText(this.killerInfo, info);
  }

  /** La cuenta atrás terminó: libera el ratón y muestra el mapa. */
  openMap() {
    if (!this.active) return;
    this.mapOpen = true;
    this.ctx.input.exitPointerLock();
    this.el.classList.add('map-open');
    show(this.deployPanel, true);
    this._optsKey = '';
    this._renderClass();
    const opts = this.ctx.systems.game?.getSpawnOptions?.() || [];
    if (!opts.find((o) => o.id === this.selected && o.available !== false)) this.selected = 'base';
    this._refreshOptions(true);
    this._drawMap();
    this.deployPanel.animate([{ opacity: 0, transform: 'scale(.98)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'ease-out' });
  }

  setClass(id) {
    this.ctx.systems.game?.setPlayerClass?.(id);
    this._renderClass();
  }

  _renderClass() {
    const cur = this.ctx.systems.game?.playerClass || 'assault';
    for (const b of this._classBtns) b.classList.toggle('sel', b.dataset.id === cur);
    setText(this.classDesc, CLASSES[cur]?.desc || '');
  }

  hide() {
    this.active = false;
    this.mapOpen = false;
    show(this.el, false);
    this.el.classList.remove('map-open');
  }

  deploy() {
    if (!this.mapOpen) return;
    const opts = this.ctx.systems.game?.getSpawnOptions?.() || [];
    const sel = opts.find((o) => o.id === this.selected && o.available !== false);
    this.ctx.bus.emit('player:respawnRequest', { spawnId: sel ? sel.id : 'base' });
  }

  select(id) {
    this.selected = id;
    this._refreshOptions(true);
    this._drawMap();
  }

  _refreshOptions(force) {
    const opts = this.ctx.systems.game?.getSpawnOptions?.() || [];
    const key = opts.map((o) => `${o.id}:${o.available !== false ? 1 : 0}`).join('|') + `#${this.selected}`;
    if (!force && key === this._optsKey) return;
    this._optsKey = key;
    if (!opts.find((o) => o.id === this.selected && o.available !== false)) this.selected = 'base';

    this.list.textContent = '';
    for (const o of opts) {
      const avail = o.available !== false;
      const sq = o.type === 'squad';
      const item = h(`button.dp-item.interactive${o.id === this.selected ? '.sel' : ''}${avail ? '' : '.off'}${sq ? '.squad' : ''}`, { type: 'button' },
        h('span.dp-ico', { html: o.type === 'base' ? ICONS.base : sq ? ICONS.squad : ICONS.flag }),
        h('span.dp-name', o.name),
        h('span.dp-state', avail ? (o.type === 'base' ? 'SEGURO' : sq ? (o.leader ? 'LÍDER' : 'ESCUADRA') : 'ALIADA') : (sq ? 'EN COMBATE' : 'EN DISPUTA')));
      if (avail) {
        item.addEventListener('click', () => this.select(o.id));
        item.addEventListener('dblclick', () => { this.select(o.id); this.deploy(); });
      }
      this.list.appendChild(item);
    }
    const cur = opts.find((o) => o.id === this.selected);
    setText(this.selName, cur ? `Destino: ${cur.name}` : '');

    // Pines sobre el mapa
    this.pins.textContent = '';
    this._pinData = opts;
    for (const o of opts) {
      const avail = o.available !== false;
      const pin = h(`button.dp-pin.interactive${o.id === this.selected ? '.sel' : ''}${avail ? '' : '.off'}${o.type === 'squad' ? '.squad' : ''}`, { type: 'button', title: o.name },
        h('span.dp-pin-ico', { html: o.type === 'base' ? ICONS.base : o.type === 'squad' ? ICONS.squad : ICONS.flag }));
      pin.dataset.id = o.id;
      if (avail) {
        pin.addEventListener('click', () => this.select(o.id));
        pin.addEventListener('dblclick', () => { this.select(o.id); this.deploy(); });
      }
      this.pins.appendChild(pin);
    }
    this._placePins();
  }

  _mapSize() {
    return Math.max(240, Math.min(560, Math.floor(Math.min(window.innerHeight * 0.66, window.innerWidth * 0.55))));
  }

  _drawMap() {
    const size = this._mapSize();
    this.canvas.style.width = this.canvas.style.height = `${size}px`;
    this.mapWrap.style.width = this.mapWrap.style.height = `${size}px`;
    const sel = this.selected.startsWith('flag:') ? this.selected.slice(5) : null;
    this._project = drawTacticalMap(this.ctx, this.mapData, this.canvas, size, { selectedFlag: sel });
    this._placePins();
  }

  _placePins() {
    if (!this._project || !this._pinData) return;
    const pins = this.pins.children;
    for (let i = 0; i < pins.length; i++) {
      const o = this._pinData[i];
      if (!o) continue;
      const p = this._project(o.position.x, o.position.z);
      const dy = o.type === 'flag' ? -22 : 0;
      pins[i].style.transform = `translate(${p.x.toFixed(1)}px, ${(p.y + dy).toFixed(1)}px) translate(-50%, -50%)`;
    }
  }

  update(dt) {
    if (!this.active) return;
    const st = this.ctx.systems.game?.getRespawnState?.();
    if (!st) return;
    const total = this.ctx.config.respawnTime || 1;
    setText(this.countdown, st.ready ? 'LISTO' : String(Math.ceil(st.timeLeft)));
    this.countFill.style.transform = `scaleX(${(1 - st.timeLeft / total).toFixed(3)})`;
    toggle(this.deathPanel, 'ready', !!st.ready);
    // Reanimación: si hay un médico aliado cerca, avisar de que puede levantarte
    const game = this.ctx.systems.game;
    const pe = this.ctx.systems.player?.entity;
    const left = REVIVE_WINDOW - ((game?.matchTime ?? 0) - (pe?.diedAt ?? -1e9));
    let medic = null;
    if (pe && left > 0) {
      for (const o of this.ctx.entities.list) {
        if (!o.alive || o === pe || o.team !== pe.team || o.cls !== 'medic') continue;
        if (o.position.distanceToSquared(pe.position) < 40 * 40) { medic = o; break; }
      }
    }
    setText(this.reviveInfo, left > 0 ? (medic ? `✚ ${medic.name || 'Un médico'} está cerca · puede reanimarte (${Math.ceil(left)} s)` : `✚ Un médico puede reanimarte durante ${Math.ceil(left)} s`) : '');
    toggle(this.reviveInfo, 'near', !!medic);
    if ((st.killer || null) !== this._killerRef) this._renderKiller();
    if (st.ready && !this.mapOpen) this.openMap();
    if (this.mapOpen) {
      this._acc += dt;
      if (this._acc > 0.25) { // mapa táctico a 4 Hz
        this._acc = 0;
        this._refreshOptions(false);
        this._drawMap();
      }
    }
  }
}
