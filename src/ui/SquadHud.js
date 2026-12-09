// HUD de escuadra: lista bajo el minimapa (clase, nombre, líder, vida), marcadores verdes sobre los
// compañeros y aviso cuando el líder ordena una bandera.
import * as THREE from 'three';
import { h, setText, setStyle, toggle } from './dom.js';
import { CLASSES } from '../game/Classes.js';
import './squad.css';

const MAX_MARKS = 3;
const _v = new THREE.Vector3();

export class SquadHud {
  constructor(ctx, hud) {
    this.ctx = ctx;
    this.hud = hud;
    this.name = h('span.sq-name');
    this.order = h('span.sq-order');
    this.rows = h('div.sq-rows');
    this.panel = h('div.sq-panel.is-hidden', h('div.sq-head', this.name, this.order), this.rows, h('div.sq-hint'));
    this._hint = this.panel.lastChild;
    this.layer = h('div.sq-marks');
    this.marks = [];
    for (let i = 0; i < MAX_MARKS; i++) {
      const name = h('div.sq-mk-name');
      const el = h('div.sq-mk', h('div.sq-mk-ico'), name);
      el.style.opacity = '0';
      this.layer.appendChild(el);
      this.marks.push({ el, name, x: -1, y: -1, o: -1, txt: '' });
    }
    this._rowEls = [];
    this._acc = 0;
    this._key = '';

    ctx.bus.on('squad:changed', () => { this._key = ''; });
    ctx.bus.on('squad:order', (e) => this._onOrder(e));
  }

  mount(tl, root) { tl.appendChild(this.panel); root.appendChild(this.layer); }

  _squads() { return this.ctx.systems.game?.squads || null; }

  _onOrder({ squad, flagId, by } = {}) {
    const mine = this._squads()?.mine();
    this._key = '';
    if (!squad || squad !== mine) return;
    if (!flagId) { this.hud._pushNotice('ORDEN RETIRADA', 'La escuadra elige objetivo libremente', 'amber'); return; }
    const f = this.ctx.systems.game.getFlags().find((x) => x.id === flagId);
    if (!f) return;
    const verb = f.owner === squad.team ? 'DEFENDER' : 'ATACAR';
    const who = by && !by.isPlayer ? ` · ${by.name || 'Líder'}` : '';
    this.hud._pushNotice('ORDEN DE ESCUADRA', `${verb} ${f.id} · ${f.name}${who}`, 'amber');
  }

  _rebuild(sq, pe) {
    this.rows.textContent = '';
    this._rowEls = [];
    for (const m of sq.members) {
      const ico = h('span.sq-ico');
      const nm = h('span.sq-mname');
      const hp = h('span.sq-hp', h('span.sq-hp-fill'));
      const row = h(`div.sq-row${m === pe ? '.me' : ''}`, ico, nm, hp);
      this.rows.appendChild(row);
      this._rowEls.push({ m, row, ico, nm, hp, fill: hp.firstChild, cls: '', alive: null, hpv: -1, lead: null });
    }
  }

  update(dt) {
    const squads = this._squads();
    const pe = this.ctx.systems.player?.entity;
    const sq = squads?.mine();
    const inMatch = !!this.ctx.systems.game?.matchActive;
    toggle(this.panel, 'is-hidden', !sq || !inMatch);
    if (!sq || !inMatch) { this._hideMarks(); return; }

    this._acc -= dt;
    if (this._acc <= 0) {
      this._acc = 0.25;
      const key = sq.id + ':' + sq.members.map((m) => m.id).join(',');
      if (key !== this._key) { this._key = key; this._rebuild(sq, pe); }
      setText(this.name, `ESCUADRA ${sq.name}`);
      const of = squads.orderFlag(sq);
      setText(this.order, of ? `${of.owner === sq.team ? 'DEFENDER' : 'ATACAR'} ${of.id}` : '');
      setText(this._hint, sq.leader === pe ? 'Eres el líder · clic central sobre una bandera para dar la orden' : '');
      for (const r of this._rowEls) {
        const m = r.m;
        const cls = m.isPlayer ? (this.ctx.systems.game.playerClass || 'assault') : (m.cls || 'assault');
        if (cls !== r.cls) { r.cls = cls; r.ico.innerHTML = CLASSES[cls]?.icon || ''; }
        const lead = sq.leader === m;
        const who = m.isPlayer ? (m.name && m.name !== 'Tú' ? m.name : 'Tú') : (m.name || 'Soldado');
        const label = `${lead ? '★ ' : ''}${who} · ${m.alive ? (CLASSES[cls]?.name || '') : 'caído'}`;
        if (r.nm.textContent !== label) r.nm.textContent = label;
        if (r.alive !== !!m.alive) { r.alive = !!m.alive; toggle(r.row, 'dead', !m.alive); }
        const hv = m.alive && m.maxHealth ? Math.max(0, Math.min(1, m.health / m.maxHealth)) : 0;
        if (Math.abs(hv - r.hpv) > 0.02) { r.hpv = hv; setStyle(r.fill, 'transform', `scaleX(${hv.toFixed(2)})`); }
      }
    }
    this._updateMarks(sq, pe);
  }

  _hideMarks() {
    for (const mk of this.marks) if (mk.o !== 0) { mk.o = 0; mk.el.style.opacity = '0'; }
  }

  _updateMarks(sq, pe) {
    const cam = this.ctx.camera;
    const W = window.innerWidth, H = window.innerHeight;
    const scoped = this.hud.ads?.scope;
    let i = 0;
    for (const m of sq.members) {
      if (m === pe || i >= MAX_MARKS) continue;
      const mk = this.marks[i++];
      let op = 0;
      if (m.alive && !scoped && pe) {
        _v.set(m.position.x, m.position.y + (m.inVehicle ? 3.2 : 2.15), m.position.z);
        const dist = cam.position.distanceTo(_v);
        _v.project(cam);
        if (_v.z < 1 && Math.abs(_v.x) < 1.05 && Math.abs(_v.y) < 1.05) {
          const x = Math.round((_v.x * 0.5 + 0.5) * W), y = Math.round((-_v.y * 0.5 + 0.5) * H);
          if (x !== mk.x || y !== mk.y) { mk.x = x; mk.y = y; mk.el.style.transform = `translate3d(${x}px,${y}px,0)`; }
          op = dist < 4 ? 0 : 1;
          const txt = dist > 25 ? `${m.name || ''} · ${Math.round(dist)} m` : (m.name || '');
          if (txt !== mk.txt) { mk.txt = txt; mk.name.textContent = txt; }
        }
      }
      if (op !== mk.o) { mk.o = op; mk.el.style.opacity = String(op); }
    }
    for (; i < MAX_MARKS; i++) { const mk = this.marks[i]; if (mk.o !== 0) { mk.o = 0; mk.el.style.opacity = '0'; } }
  }
}
