// HUD táctico en partida: brújula, conquista, minimapa, munición, salud, retícula, hitmarker,
// indicadores de daño, visor, marcadores de bandera 3D, killfeed, puntos y avisos.
import * as THREE from 'three';
import { h, svg, setText, toggle, show, setStyle, fireModeLabel } from './dom.js';
import { ICONS, SCOPE_RETICLE } from './icons.js';
import { Minimap } from './Minimap.js';
import { HudExtras } from './HudExtras.js';
import { SquadHud } from './SquadHud.js';
import { FullMap } from './FullMap.js';

const PX_PER_DEG = 1.6;
const COMPASS_W = 210;
const CARDINALS = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SO', 270: 'O', 315: 'NO' };

const _v = new THREE.Vector3();
const _dir = new THREE.Vector3();

function wrapDeg(a) { a %= 360; if (a > 180) a -= 360; if (a < -180) a += 360; return a; }

export class Hud {
  constructor(ctx, mapData) {
    this.ctx = ctx;
    this.mapData = mapData;
    this.heading = 0;           // radianes, 0 = norte (-Z), positivo hacia el este
    this.ads = { active: false, scope: false, zoom: 1 };
    this.ammo = { weapon: '', name: '', mag: null, magSize: 0, reserve: 0, fireMode: '' };
    this.grenadesLocal = 2;
    this.fireKick = 0;
    this.crossGap = -1;
    this.reload = null;
    this.stance = 'stand';
    this._pollAcc = 0;
    this._fpsAcc = 0;
    this._scoreTotal = 0;
    this._scoreTimer = 0;
    this._notices = [];
    this._noticeTimer = 0;
    this._lowTicketWarned = { blue: false, red: false };
    this.showFps = true;
    try { this.showFps = localStorage.getItem('fda-ui-fps') !== '0'; } catch { /* */ }

    this.el = h('div.hud.is-hidden');
    this._buildCompass();
    this._buildConquest();
    this._buildCapture();
    this.minimap = new Minimap(ctx, mapData);
    const tl = h('div.hud-tl', this.compass, this.minimap.el);
    this.el.appendChild(tl);
    // Abajo a la izquierda: kit (clase, racha) y escuadra
    this.bl = h('div.hud-bl');
    this.el.appendChild(this.bl);
    this.squadHud = new SquadHud(ctx, this);
    this.squadHud.mount(this.bl, this.el);
    this.fullMap = new FullMap(ctx, mapData);
    this.fullMap.mount(this.el);
    this._buildKillfeed();
    this._buildHealth();
    this._buildAmmo();
    // Abajo a la derecha: arma, granadas y herramienta, y vida
    this.br = h('div.hud-br', this.ammoEl, this.gRow, this.health);
    this.el.appendChild(this.br);
    this._buildCrosshair();
    this._buildDamage();
    this._buildMarkers();
    this._buildScore();
    this._buildNotice();
    this.scope = h('div.scope.is-off', h('div.scope-mask'), svg(SCOPE_RETICLE, 'scope-reticle'));
    this.fps = h('div.fps');
    this.danger = h('div.hud-danger.is-off', h('div.hd-title', 'FUEGO DE ARTILLERÍA'), h('div.hd-sub', 'Estás en la zona de impacto · busca cobertura o sal de ella'));
    this.el.append(this.scope, this.fps, this.danger);
    show(this.fps, this.showFps);
    this._listen();
    this.extras = new HudExtras(ctx, this);
  }

  // ------------------------------------------------------------------ construcción
  _buildCompass() {
    const strip = h('div.cmp-strip');
    for (let d = -180; d < 540; d += 5) {
      const norm = ((d % 360) + 360) % 360;
      const x = (d + 180) * PX_PER_DEG;
      const card = CARDINALS[norm];
      const tick = h(`div.cmp-tick${card ? '.major' : norm % 15 === 0 ? '.mid' : ''}`, { style: { left: `${x}px` } });
      strip.appendChild(tick);
      if (card) strip.appendChild(h(`div.cmp-label.card${card === 'N' ? '.north' : ''}`, { style: { left: `${x}px` } }, card));
      else if (norm % 15 === 0) strip.appendChild(h('div.cmp-label', { style: { left: `${x}px` } }, String(norm)));
    }
    this.cmpStrip = strip;
    this.cmpMarks = h('div.cmp-marks');
    this.cmpHeading = h('div.cmp-heading', '000');
    this.compass = h('div.compass', h('div.cmp-window', strip, this.cmpMarks), h('div.cmp-caret'), this.cmpHeading);
    this.cmpFlagEls = new Map();
    this.el.appendChild(this.compass);
  }

  _buildConquest() {
    const { teams } = this.ctx.config;
    this.tkBlue = h('div.tk-num', '0');
    this.tkRed = h('div.tk-num', '0');
    this.tkBlueBar = h('div.tk-bar-fill');
    this.tkRedBar = h('div.tk-bar-fill');
    this.flagStrip = h('div.flag-strip');
    this.flagChips = new Map();
    this.sectorLbl = h('div.adv-sector.is-hidden');
    this.conquest = h('div.conquest',
      h('div.tk.tk-blue', h('div.tk-name', teams.blue.name), this.tkBlue, h('div.tk-bar', this.tkBlueBar)),
      h('div.flag-col', this.flagStrip, this.sectorLbl),
      h('div.tk.tk-red', h('div.tk-name', teams.red.name), this.tkRed, h('div.tk-bar', this.tkRedBar)));
    this.el.appendChild(this.conquest);
  }

  _ensureFlagChips() {
    const flags = this.ctx.systems.game?.getFlags?.() || [];
    if (this.flagChips.size === flags.length) return flags;
    this.flagStrip.textContent = '';
    this.flagChips.clear();
    for (const f of flags) {
      const fill = h('div.fc-fill');
      const letter = h('div.fc-letter', f.id);
      const chip = h('div.flag-chip', { title: f.name }, fill, letter);
      this.flagStrip.appendChild(chip);
      this.flagChips.set(f.id, { chip, fill, letter });
      // marcador en la brújula
      const cm = h('div.cmp-flag', f.id);
      this.cmpMarks.appendChild(cm);
      this.cmpFlagEls.set(f.id, cm);
    }
    this._buildMarkerEls(flags);
    return flags;
  }

  _buildCapture() {
    this.capName = h('div.cap-name');
    this.capState = h('div.cap-state');
    this.capCount = h('div.cap-count');
    this.capFillBlue = h('div.cap-fill.blue');
    this.capFillRed = h('div.cap-fill.red');
    this.capture = h('div.capture.is-hidden',
      this.capName,
      h('div.cap-bar', this.capFillRed, this.capFillBlue, h('div.cap-mid')),
      this.capCount, this.capState);
    this.el.appendChild(this.capture);
  }

  _buildKillfeed() {
    this.killfeed = h('div.killfeed');
    this.el.appendChild(this.killfeed);
  }

  _buildHealth() {
    this.hpNum = h('div.hp-num', '100');
    this.hpFill = h('div.hp-fill');
    this.stanceIcon = h('div.stance', { html: ICONS.stand });
    this.health = h('div.health',
      h('div.hp-icon', { html: ICONS.health }), h('div.hp-bar', this.hpFill), this.hpNum, this.stanceIcon);
  }

  _buildAmmo() {
    this.wName = h('div.w-name', '—');
    this.wMode = h('div.w-mode');
    this.aMag = h('div.a-mag', '--');
    this.aRes = h('div.a-res', '--');
    this.aBar = h('div.a-bar-fill');
    this.gCount = h('div.g-count', '0');
    this.aHint = h('div.a-hint.is-hidden');
    this.reloadFill = h('div.rl-fill');
    this.reloadEl = h('div.reload.is-hidden', h('div.rl-label', 'RECARGANDO'), h('div.rl-bar', this.reloadFill));
    this.aPips = h('div.a-pips');
    this._pipKey = '';
    this.ammoEl = h('div.ammo',
      h('div.w-row', this.wName, this.wMode),
      h('div.a-row', this.aMag, h('div.a-sep', '/'), this.aRes, this.aPips),
      h('div.a-bar', this.aBar),
      this.reloadEl, this.aHint);
    this.gRow = h('div.g-row', h('div.g-box', h('span.g-key', 'G'), h('span.g-x', '×'), this.gCount, h('div.g-icon', { html: ICONS.grenade })));
  }

  _buildCrosshair() {
    this.chBars = ['t', 'b', 'l', 'r'].map((k) => h(`div.ch-bar.ch-${k}`));
    this.crosshair = h('div.crosshair', ...this.chBars, h('div.ch-dot'));
    this.hitmarker = h('div.hitmarker', ...['a', 'b', 'c', 'd'].map((k) => h(`div.hm-bar.hm-${k}`)));
    this.el.append(this.crosshair, this.hitmarker);
  }

  _buildDamage() {
    this.dmgLayer = h('div.dmg-layer');
    this.dmgPool = [];
    for (let i = 0; i < 6; i++) {
      const wedge = h('div.dmg-wedge');
      const el = h('div.dmg-ind', wedge);
      this.dmgLayer.appendChild(el);
      this.dmgPool.push({ el, life: 0, x: 0, z: 0, angle: -1 });
    }
    this.el.appendChild(this.dmgLayer);
  }

  _buildMarkers() {
    this.markerLayer = h('div.markers');
    this.markers = new Map();
    this.el.appendChild(this.markerLayer);
  }

  _buildMarkerEls(flags) {
    this.markerLayer.textContent = '';
    this.markers.clear();
    for (const f of flags) {
      const letter = h('div.wm-letter', f.id);
      const ring = h('div.wm-diamond', letter);
      const dist = h('div.wm-dist', '');
      const el = h('div.wmarker', ring, dist);
      this.markerLayer.appendChild(el);
      this.markers.set(f.id, { el, ring, letter, dist, x: -1, y: -1, o: -1, d: -1 });
    }
  }

  _buildScore() {
    this.scoreTotal = h('div.sc-total');
    this.scoreList = h('div.sc-list');
    this.score = h('div.score-pop', this.scoreTotal, this.scoreList);
    this.el.appendChild(this.score);
  }

  _buildNotice() {
    this.noticeTitle = h('div.nt-title');
    this.noticeSub = h('div.nt-sub');
    this.noticeIcon = h('div.nt-icon', { html: ICONS.flag });
    this.notice = h('div.notice.is-off', this.noticeIcon, h('div.nt-text', this.noticeTitle, this.noticeSub));
    this.el.appendChild(this.notice);
  }

  // ------------------------------------------------------------------ eventos
  _listen() {
    const { bus } = this.ctx;
    const isMe = (e) => e && e.isPlayer;
    bus.on('weapon:ammo', (e) => {
      if (!e) return;
      Object.assign(this.ammo, { weapon: e.weapon, mag: e.mag, magSize: e.magSize, reserve: e.reserve, fireMode: e.fireMode });
      this._renderAmmo();
    });
    bus.on('weapon:switch', (e) => { this.reload = null; this._pollWeapon(true); if (e && e.weapon) this._renderAmmo(); });
    bus.on('weapon:reload', (e) => {
      if (!e || e.isPlayer === false || (e.owner && !isMe(e.owner))) return;
      this.reload = { t: 0, dur: Math.max(0.1, e.duration || 2) };
    });
    bus.on('weapon:fire', (e) => {
      if (!e || !e.isPlayer) return;
      this.fireKick = Math.min(this.fireKick + 7, 26);
    });
    bus.on('grenade:throw', (e) => { if (e && isMe(e.owner)) this.grenadesLocal = Math.max(0, this.grenadesLocal - 1); });
    bus.on('player:spawn', () => { this.grenadesLocal = 2; this.reload = null; this._pollWeapon(true); });
    bus.on('player:ads', (e) => {
      if (!e) return;
      this.ads.active = !!e.active; this.ads.scope = !!(e.active && e.scope); this.ads.zoom = e.zoom || 1;
      toggle(this.scope, 'is-off', !this.ads.scope);
    });
    bus.on('player:stance', (e) => {
      if (!e || !e.stance || e.stance === this.stance) return;
      this.stance = e.stance;
      this.stanceIcon.innerHTML = ICONS[e.stance] || ICONS.stand;
    });
    bus.on('entity:damaged', (e) => {
      if (!e || !e.target) return;
      const player = this.ctx.systems.player?.entity;
      if (e.target === player) this._addDamageIndicator(e);
      else if (e.source && e.source === player && e.target.health > 0) this._hitmarker(false, e.headshot);
    });
    bus.on('entity:killed', (e) => {
      if (!e) return;
      const player = this.ctx.systems.player?.entity;
      if (e.killer && e.killer === player && e.victim !== player) this._hitmarker(true, e.headshot);
      this._addKill(e);
    });
    bus.on('score:event', (e) => e && this._addScore(e));
    bus.on('artillery:incoming', () => this._pushNotice('ARTILLERÍA ENTRANTE', 'Fuego de barrera sobre la zona marcada en rojo', 'red'));
    bus.on('game:tickets', (t) => this._renderTickets(t));
    bus.on('flag:captured', (e) => {
      if (!e) return;
      const name = `${e.id} · ${e.name}`;
      const me = this._myTeam();
      if (e.team === me) this._pushNotice('BANDERA CAPTURADA', name, 'blue');
      else this._pushNotice(e.prevOwner === me ? 'BANDERA PERDIDA' : 'EL ENEMIGO CAPTURA UNA BANDERA', name, 'red');
    });
    bus.on('game:flagNeutralized', (e) => {
      if (!e) return;
      const name = `${e.id} · ${e.name}`;
      if (e.prevOwner && e.prevOwner !== this._myTeam()) this._pushNotice('BANDERA NEUTRALIZADA', name, 'blue');
      else this._pushNotice('NUESTRA BANDERA HA CAÍDO', name, 'red');
    });
    bus.on('game:matchStart', () => {
      this.killfeed.textContent = '';
      this._notices.length = 0; this._noticeTimer = 0;
      this._lowTicketWarned.blue = this._lowTicketWarned.red = false;
      this.crossGap = -1;
      this._ensureFlagChips();
      this._renderTickets(this.ctx.systems.game?.getTickets?.() || { blue: 0, red: 0 });
      const cq = this.ctx.systems.game?.conquest;
      this._renderSector();
      if (cq?.isAdvance) {
        const att = cq.attacker === this._myTeam();
        this._pushNotice('AVANCE', att ? 'Atacamos · toma las banderas del sector 1' : 'Defendemos · que no pasen del sector 1', 'amber');
      } else this._pushNotice('CONQUISTA', 'Captura y mantén las banderas', 'amber');
    });
    bus.on('advance:sector', (e) => {
      if (!e) return;
      this._renderSector();
      if (!e.fallen) return;
      const att = e.attacker === this._myTeam();
      if (e.index >= e.total) return; // fin de la partida: lo cuenta la pantalla final
      const next = `Sector ${e.index + 1} de ${e.total}`;
      if (att) this._pushNotice('SECTOR TOMADO', `Avanzad · ${next} · refuerzos recibidos`, 'blue');
      else this._pushNotice('SECTOR PERDIDO', `Replegaos al ${next.toLowerCase()}`, 'red');
    });
  }

  // ------------------------------------------------------------------ helpers de render
  _pollWeapon(force) {
    const w = this.ctx.systems.weapons;
    let cur = null;
    try { cur = w?.getCurrentWeapon?.(); } catch { cur = null; }
    if (cur) {
      const a = this.ammo;
      const changed = force || a.name !== (cur.name || cur.id) || a.mag !== cur.mag || a.reserve !== cur.reserve
        || a.fireMode !== cur.fireMode || a.magSize !== cur.magSize;
      if (changed) {
        a.name = cur.name || cur.id || a.name;
        if (cur.mag != null) a.mag = cur.mag;
        if (cur.magSize != null) a.magSize = cur.magSize;
        if (cur.reserve != null) a.reserve = cur.reserve;
        if (cur.fireMode != null) a.fireMode = cur.fireMode;
        this._renderAmmo();
      }
    }
  }

  _grenades() {
    const w = this.ctx.systems.weapons;
    try {
      if (typeof w?.getGrenadeCount === 'function') return w.getGrenadeCount();
      if (typeof w?.grenades === 'number') return w.grenades;
      const l = w?.getLoadout?.();
      if (l) {
        if (typeof l.grenades === 'number') return l.grenades;
        if (l.grenades && typeof l.grenades.count === 'number') return l.grenades.count;
      }
    } catch { /* */ }
    return this.grenadesLocal;
  }

  _renderAmmo() {
    const a = this.ammo;
    setText(this.wName, (a.name || a.weapon || '—').toString().toUpperCase());
    setText(this.wMode, fireModeLabel(a.fireMode));
    show(this.wMode, !!a.fireMode);
    setText(this.aMag, a.mag == null ? '--' : String(a.mag).padStart(2, '0'));
    setText(this.aRes, a.reserve == null ? '--' : String(a.reserve));
    const ratio = a.magSize > 0 && a.mag != null ? a.mag / a.magSize : 1;
    setStyle(this.aBar, 'transform', `scaleX(${Math.max(0, Math.min(1, ratio)).toFixed(3)})`);
    // Cargadores cortos: una bala por cartucho; largos: la barra
    const pips = a.magSize > 0 && a.magSize <= 12 ? a.magSize : 0;
    const pk = `${pips}:${a.mag}`;
    if (pk !== this._pipKey) {
      this._pipKey = pk;
      this.aPips.innerHTML = pips ? Array.from({ length: pips }, (_, i) => `<i${i < (a.mag || 0) ? ' class="on"' : ''}></i>`).join('') : '';
      toggle(this.ammoEl, 'has-pips', pips > 0);
    }
    const low = a.magSize > 0 && ratio <= 0.25;
    toggle(this.ammoEl, 'low', low);
    toggle(this.ammoEl, 'empty', a.mag === 0);
    let hint = '';
    if (a.mag === 0 && a.reserve === 0) hint = 'SIN MUNICIÓN';
    else if (low && a.reserve > 0) hint = 'RECARGA  [R]';
    setText(this.aHint, hint);
    show(this.aHint, !!hint && !this.reload);
  }

  _renderSector() {
    const cq = this.ctx.systems.game?.conquest;
    const on = !!cq?.isAdvance;
    toggle(this.sectorLbl, 'is-hidden', !on);
    if (!on) return;
    const n = cq.sectors.length;
    const att = cq.attacker === this._myTeam();
    setText(this.sectorLbl, cq.sector >= n ? 'OFENSIVA COMPLETADA' : `SECTOR ${cq.sector + 1}/${n} · ${att ? 'ATACAMOS' : 'DEFENDEMOS'}`);
  }

  _renderTickets(t) {
    if (!t) return;
    const max = this.ctx.config.ticketsPerTeam || 1;
    const def = this.ctx.systems.game?.conquest?.defender;
    setText(this.tkBlue, def === 'blue' ? '∞' : Math.max(0, Math.round(t.blue)));
    setText(this.tkRed, def === 'red' ? '∞' : Math.max(0, Math.round(t.red)));
    setStyle(this.tkBlueBar, 'transform', `scaleX(${def === 'blue' ? 1 : Math.max(0, Math.min(1, t.blue / max)).toFixed(3)})`);
    setStyle(this.tkRedBar, 'transform', `scaleX(${def === 'red' ? 1 : Math.max(0, Math.min(1, t.red / max)).toFixed(3)})`);
    for (const team of ['blue', 'red']) {
      if (team === def) continue;
      const low = t[team] <= Math.max(20, max * 0.15);
      toggle(team === 'blue' ? this.tkBlue : this.tkRed, 'low', low);
      if (low && !this._lowTicketWarned[team] && t[team] > 0 && this.ctx.state.mode === 'playing') {
        this._lowTicketWarned[team] = true;
        const ours = team === this._myTeam();
        this._pushNotice(ours ? 'NOS QUEDAN POCOS REFUERZOS' : 'EL ENEMIGO ESTÁ AL LÍMITE',
          `${Math.round(t[team])} tickets restantes`, ours ? 'red' : 'blue');
      }
    }
  }

  _hitmarker(kill, headshot) {
    const el = this.hitmarker;
    el.classList.toggle('kill', !!kill);
    el.classList.toggle('head', !!headshot);
    el.getAnimations?.().forEach((a) => a.cancel());
    el.animate([
      { opacity: 1, transform: `translate(-50%,-50%) scale(${kill ? 1.45 : 1.25})` },
      { opacity: 1, transform: 'translate(-50%,-50%) scale(1)', offset: 0.25 },
      { opacity: 0, transform: 'translate(-50%,-50%) scale(1)' },
    ], { duration: kill ? 520 : 320, easing: 'ease-out' });
  }

  _addDamageIndicator(e) {
    const p = this.ctx.systems.player?.entity;
    if (!p) return;
    let sx, sz;
    if (e.source && e.source.position && e.source !== p) { sx = e.source.position.x; sz = e.source.position.z; }
    else if (e.direction) { sx = p.position.x - e.direction.x * 10; sz = p.position.z - e.direction.z * 10; }
    else if (e.point) { sx = e.point.x; sz = e.point.z; }
    else return;
    // Reutiliza el indicador del mismo origen o el más viejo.
    let slot = this.dmgPool.find((d) => d.life > 0 && Math.abs(d.x - sx) + Math.abs(d.z - sz) < 3);
    if (!slot) slot = this.dmgPool.reduce((a, b) => (a.life < b.life ? a : b));
    slot.x = sx; slot.z = sz;
    slot.life = 1.6;
    slot.strength = Math.min(1, 0.45 + (e.amount || 20) / 50);
  }

  _addKill(e) {
    const { victim, killer } = e;
    if (!victim) return;
    const player = this.ctx.systems.player?.entity;
    const name = (ent) => (ent ? (ent.isPlayer ? (ent.name && ent.name !== 'Tú' ? ent.name : 'TÚ') : (ent.name || `Soldado ${ent.id}`)) : '');
    const teamCls = (ent) => (ent && ent.team === 'red' ? 'red' : 'blue');
    const icon = e.type === 'explosion' ? ICONS.explosion : ICONS.rifle;
    const row = h('div.kf-row',
      killer && killer !== victim ? h(`span.kf-name.${teamCls(killer)}`, name(killer)) : null,
      h('span.kf-weapon', h('span.kf-wicon', { html: killer && killer !== victim ? icon : ICONS.skull }),
        e.weapon ? h('span.kf-wname', String(e.weapon)) : null),
      e.headshot ? h('span.kf-head', { html: ICONS.headshot }) : null,
      h(`span.kf-name.${teamCls(victim)}`, name(victim)));
    if (killer === player || victim === player) row.classList.add('me');
    this.killfeed.prepend(row);
    while (this.killfeed.children.length > 6) this.killfeed.lastChild.remove();
    row.animate([{ opacity: 0, transform: 'translateX(24px)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'ease-out' });
    setTimeout(() => {
      if (!row.isConnected) return;
      const a = row.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 600, fill: 'forwards' });
      a.onfinish = () => row.remove();
    }, 7000);
  }

  _addScore(e) {
    const pts = e.points || 0;
    this._scoreTotal += pts;
    this._scoreTimer = 3.2;
    setText(this.scoreTotal, `+${this._scoreTotal}`);
    this.scoreTotal.getAnimations?.().forEach((a) => a.cancel());
    this.scoreTotal.animate([{ transform: 'scale(1.25)', opacity: 1 }, { transform: 'scale(1)', opacity: 1 }], { duration: 220, easing: 'ease-out', fill: 'forwards' });
    const m = /^(\+\d+)\s+(.*)$/.exec(e.text || '');
    const line = m ? h('div.sc-line', h('b', m[1]), ` ${m[2]}`) : h('div.sc-line', e.text || `+${pts}`);
    if (/CABEZA|BANDERA/.test(e.text || '')) line.classList.add('hi');
    this.scoreList.prepend(line);
    while (this.scoreList.children.length > 4) this.scoreList.lastChild.remove();
    const a = line.animate([
      { opacity: 0, transform: 'translateY(-8px)' },
      { opacity: 1, transform: 'none', offset: 0.08 },
      { opacity: 1, transform: 'none', offset: 0.8 },
      { opacity: 0, transform: 'translateY(4px)' },
    ], { duration: 2600, fill: 'forwards' });
    a.onfinish = () => line.remove();
  }

  _myTeam() { return this.ctx.systems.game?.myTeam?.() || 'blue'; }

  _pushNotice(title, sub, tone) {
    this._notices.push({ title, sub, tone });
    if (this._notices.length > 4) this._notices.shift();
    if (this._noticeTimer <= 0) this._nextNotice();
  }

  _nextNotice() {
    const n = this._notices.shift();
    if (!n) { toggle(this.notice, 'is-off', true); return; }
    setText(this.noticeTitle, n.title);
    setText(this.noticeSub, n.sub || '');
    this.notice.dataset.tone = n.tone || 'amber';
    toggle(this.notice, 'is-off', false);
    this.notice.animate([{ opacity: 0, transform: 'translate(-50%, -6px) scaleX(.92)' }, { opacity: 1, transform: 'translate(-50%, 0) scaleX(1)' }],
      { duration: 260, easing: 'cubic-bezier(.2,.8,.2,1)' });
    this._noticeTimer = 2.8;
  }

  setShowFps(on) {
    this.showFps = on;
    show(this.fps, on);
    try { localStorage.setItem('fda-ui-fps', on ? '1' : '0'); } catch { /* */ }
  }

  setVisible(on) { show(this.el, on); }

  resize() { this.minimap.resize(); }

  // ------------------------------------------------------------------ frame
  update(dt) {
    const { ctx } = this;
    try { this.extras.update(dt); } catch (err) { if (!this._xErr) { this._xErr = true; console.warn('[hud] extras', err); } }
    try { this.squadHud.update(dt); } catch (err) { if (!this._sqErr) { this._sqErr = true; console.warn('[hud] escuadra', err); } }
    const { camera, systems } = ctx;
    const player = systems.player?.entity;
    const alive = !!(player && player.alive);
    const W = window.innerWidth, H = window.innerHeight;

    camera.getWorldDirection(_dir);
    this.heading = Math.atan2(_dir.x, -_dir.z);
    const hdeg = ((THREE.MathUtils.radToDeg(this.heading) % 360) + 360) % 360;
    try { this.fullMap.update(dt, this.heading); } catch (err) { if (!this._fmErr) { this._fmErr = true; console.warn('[hud] mapa', err); } }

    // Brújula
    setStyle(this.cmpStrip, 'transform', `translate3d(${(COMPASS_W / 2 - (hdeg + 180) * PX_PER_DEG).toFixed(1)}px,0,0)`);
    setText(this.cmpHeading, String(Math.round(hdeg) % 360).padStart(3, '0'));

    const flags = this._ensureFlagChips();
    const camPos = camera.position;
    for (const f of flags) {
      // chip de estado
      const c = this.flagChips.get(f.id);
      if (c) {
        const owner = f.owner || 'none';
        if (c.chip.dataset.owner !== owner) c.chip.dataset.owner = owner;
        const cap = f.capturingTeam && Math.abs(f.control) < 1 ? f.capturingTeam : '';
        if ((c.chip.dataset.cap || '') !== cap) c.chip.dataset.cap = cap;
        const fillTeam = f.control > 0 ? 'blue' : f.control < 0 ? 'red' : 'none';
        if (c.fill.dataset.team !== fillTeam) c.fill.dataset.team = fillTeam;
        setStyle(c.fill, 'transform', `scaleY(${Math.abs(f.control).toFixed(2)})`);
        const lk = !f.locked ? '' : (f.sector >= 0 && f.sector < (this.ctx.systems.game?.conquest?.sector ?? 0) ? 'fallen' : 'locked');
        if ((c.chip.dataset.locked || '') !== lk) c.chip.dataset.locked = lk;
      }
      // brújula
      const cm = this.cmpFlagEls.get(f.id);
      if (cm) {
        const bearing = THREE.MathUtils.radToDeg(Math.atan2(f.position.x - camPos.x, -(f.position.z - camPos.z)));
        const delta = wrapDeg(bearing - hdeg);
        const vis = Math.abs(delta) < (COMPASS_W / 2 / PX_PER_DEG) - 4;
        setStyle(cm, 'opacity', vis ? '1' : '0');
        if (vis) setStyle(cm, 'transform', `translate3d(${(COMPASS_W / 2 + delta * PX_PER_DEG).toFixed(1)}px,0,0) translateX(-50%)`);
        const o = f.owner || 'none';
        if (cm.dataset.owner !== o) cm.dataset.owner = o;
      }
    }

    this._updateMarkers(flags, W, H);
    this._updateCapture(player);
    this.minimap.update(dt, this.heading);

    // Salud
    if (player) {
      const hp = Math.max(0, Math.ceil(player.health));
      if (this._hp !== hp) {
        this._hp = hp;
        setText(this.hpNum, hp);
        const r = player.maxHealth ? hp / player.maxHealth : hp / 100;
        setStyle(this.hpFill, 'transform', `scaleX(${Math.max(0, Math.min(1, r)).toFixed(3)})`);
        toggle(this.health, 'low', r <= 0.35);
      }
    }

    // Arma (sondeo a 5 Hz por si no llegan eventos)
    this._pollAcc += dt;
    if (this._pollAcc > 0.2) {
      this._pollAcc = 0;
      this._pollWeapon(false);
      setText(this.gCount, this._grenades());
    }
    if (this.reload) {
      this.reload.t += dt;
      const r = this.reload.t / this.reload.dur;
      show(this.reloadEl, true);
      show(this.aHint, false);
      setStyle(this.reloadFill, 'transform', `scaleX(${Math.min(1, r).toFixed(3)})`);
      if (r >= 1) { this.reload = null; show(this.reloadEl, false); this._renderAmmo(); }
    } else show(this.reloadEl, false);

    this._updateCrosshair(dt, player, alive);
    this._updateDamage(dt, player);

    // Puntuación acumulada
    if (this._scoreTimer > 0) {
      this._scoreTimer -= dt;
      if (this._scoreTimer <= 0) { this._scoreTotal = 0; setText(this.scoreTotal, ''); }
    }
    // Avisos
    if (this._noticeTimer > 0) {
      this._noticeTimer -= dt;
      if (this._noticeTimer <= 0) {
        if (this._notices.length) this._nextNotice();
        else toggle(this.notice, 'is-off', true);
      }
    }
    // FPS
    if (this.showFps) {
      this._fpsAcc += dt;
      if (this._fpsAcc > 0.5) {
        this._fpsAcc = 0;
        setText(this.fps, `${ctx.stats.fps} FPS · ${ctx.stats.frameMs.toFixed(1)} ms`);
      }
    }
    toggle(this.el, 'dead', !alive);

    // Aviso de zona de impacto de artillería
    let inZone = false;
    const zones = systems.game?.artillery?.getZones?.() || [];
    if (alive && zones.length) {
      const p = player.position;
      for (const z of zones) if (Math.hypot(p.x - z.x, p.z - z.z) < z.radius + 8) { inZone = true; break; }
    }
    if (inZone !== this._inZone) { this._inZone = inZone; toggle(this.danger, 'is-off', !inZone); }
  }

  _updateCrosshair(dt, player, alive) {
    const sys = this.ctx.systems.player;
    this.fireKick *= Math.exp(-dt * 7);
    const hidden = !alive || this.ads.active || !!sys?.isSprinting;
    toggle(this.crosshair, 'is-off', hidden);
    if (hidden) return;
    let speed = 0;
    if (player?.velocity) speed = Math.hypot(player.velocity.x, player.velocity.z);
    let gap = 5 + speed * 1.7 + this.fireKick + (sys && sys.grounded === false ? 9 : 0);
    const stance = sys?.stance || this.stance;
    if (stance === 'crouch') gap *= 0.8; else if (stance === 'prone') gap *= 0.62;
    gap = Math.min(42, gap);
    if (Math.abs(gap - this.crossGap) < 0.25) return;
    this.crossGap = gap;
    const g = gap.toFixed(1);
    setStyle(this.chBars[0], 'transform', `translate(-50%, calc(-100% - ${g}px))`);
    setStyle(this.chBars[1], 'transform', `translate(-50%, ${g}px)`);
    setStyle(this.chBars[2], 'transform', `translate(calc(-100% - ${g}px), -50%)`);
    setStyle(this.chBars[3], 'transform', `translate(${g}px, -50%)`);
  }

  _updateDamage(dt, player) {
    for (const d of this.dmgPool) {
      if (d.life <= 0) { if (d.angle !== -1) { d.angle = -1; setStyle(d.el, 'opacity', '0'); } continue; }
      d.life -= dt;
      let ang = 0;
      if (player) {
        const bearing = Math.atan2(d.x - player.position.x, -(d.z - player.position.z));
        ang = bearing - this.heading;
      }
      d.angle = ang;
      setStyle(d.el, 'opacity', Math.max(0, Math.min(1, d.life / 0.6) * (d.strength || 1)).toFixed(2));
      setStyle(d.el, 'transform', `rotate(${ang.toFixed(3)}rad)`);
    }
  }

  _updateMarkers(flags, W, H) {
    const cam = this.ctx.camera;
    const player = this.ctx.systems.player?.entity;
    const inFlag = player && player.alive ? this.ctx.systems.game?.getFlagAt?.(player.position) : null;
    const scoped = this.ads.scope;
    const order = this.ctx.systems.game?.squads?.mine()?.order || '';
    for (const f of flags) {
      const m = this.markers.get(f.id);
      if (!m) continue;
      _v.copy(f.position); _v.y += 6.5;
      const dist = cam.position.distanceTo(_v);
      _v.project(cam);
      const behind = _v.z > 1;
      let x = (_v.x * 0.5 + 0.5) * W;
      let y = (-_v.y * 0.5 + 0.5) * H;
      if (behind) { x = W - x; y = H; }
      const mx = 34, my = 70;
      x = Math.min(W - mx, Math.max(mx, x));
      // Sin pisar los paneles de abajo (escuadra y arma)
      y = Math.min(H - Math.max(my, Math.min(290, H * 0.4)), Math.max(my, y));
      const dc = Math.hypot(x - W / 2, y - H / 2);
      let op = dc < 70 ? 0.35 : 1;
      if (scoped || f.locked || (inFlag && inFlag.id === f.id)) op = 0;
      if (behind) op *= 0.6;
      const xr = Math.round(x), yr = Math.round(y);
      if (xr !== m.x || yr !== m.y) { m.x = xr; m.y = yr; m.el.style.transform = `translate3d(${xr}px,${yr}px,0)`; }
      if (op !== m.o) { m.o = op; m.el.style.opacity = String(op); }
      const dr = Math.round(dist);
      if (dr !== m.d) { m.d = dr; setText(m.dist, `${dr} m`); }
      const owner = f.owner || 'none';
      if (m.el.dataset.owner !== owner) m.el.dataset.owner = owner;
      const ord = f.id === order ? '1' : '';
      if ((m.el.dataset.order || '') !== ord) m.el.dataset.order = ord;
      const cap = f.capturingTeam && Math.abs(f.control) < 1 ? '1' : '';
      if ((m.el.dataset.cap || '') !== cap) m.el.dataset.cap = cap;
    }
  }

  _updateCapture(player) {
    const game = this.ctx.systems.game;
    const f = player && player.alive ? game?.getFlagAt?.(player.position) : null;
    show(this.capture, !!f);
    if (!f) return;
    const me = this._myTeam(), en = me === 'blue' ? 'red' : 'blue';
    const b = f.counts?.[me] || 0, r = f.counts?.[en] || 0;
    const cnt = `<span class="cc-a">${b} ${b === 1 ? 'aliado' : 'aliados'}</span>${r > 0 ? ` · <span class="cc-e">${r} ${r === 1 ? 'enemigo' : 'enemigos'}</span>` : ''}`;
    if (cnt !== this._capCnt) { this._capCnt = cnt; this.capCount.innerHTML = cnt; }
    let state;
    if (f.locked) state = f.owner === me ? 'SECTOR ASEGURADO' : 'SECTOR CERRADO · AÚN NO SE PUEDE TOMAR';
    else if (b > 0 && r > 0 && b === r) state = 'EN DISPUTA';
    else if (f.capturingTeam === me) state = f.owner === me ? 'ASEGURANDO' : (f.owner === en ? 'NEUTRALIZANDO' : 'CAPTURANDO');
    else if (f.capturingTeam === en) state = f.owner === me ? 'PERDIENDO EL CONTROL' : 'EL ENEMIGO DOMINA';
    else if (f.owner === me) state = 'DEFENDIENDO';
    else state = 'PUNTO NEUTRAL';
    // Estados cortos van en el título ("CAPTURANDO C · MOLINO"); los de sector, en su propia línea
    const where = `${f.id} · ${f.name.toUpperCase()}`;
    setText(this.capName, f.locked ? where : `${state} ${where}`);
    setText(this.capState, f.locked ? state : '');
    const tone = f.capturingTeam === en || (r > b) ? 'red' : (b > 0 && r > 0 && b === r ? 'amber' : 'blue');
    if (this.capture.dataset.tone !== tone) this.capture.dataset.tone = tone;
    const c = f.control;
    setStyle(this.capFillBlue, 'transform', `scaleX(${Math.max(0, c).toFixed(3)})`);
    setStyle(this.capFillRed, 'transform', `scaleX(${Math.max(0, -c).toFixed(3)})`);
  }
}
