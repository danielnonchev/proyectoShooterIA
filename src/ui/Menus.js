// Menú principal, opciones, controles, pausa y pantalla de fin de partida.
import { h, svg, setText, escapeHtml, fmtTime } from './dom.js';
import { getClass, CLASSES, CLASS_LIST } from '../game/Classes.js';
import { ICONS } from './icons.js';
import { loadEnv, saveEnv } from '../render/Environment.js';
import { loadMode, saveMode } from '../game/Conquest.js';

const MODE_INFO = {
  conquista: { title: 'CONQUISTA', sub: 'Conquista · Partida rápida',
    text: 'Dos fuerzas se disputan el valle. Captura y mantén los puntos de control para desgastar los refuerzos enemigos. El primer bando que se quede sin tickets pierde.' },
  avance: { title: 'AVANCE', sub: 'Avance · Ataque por sectores',
    text: 'Tu bando ataca valle arriba, sector a sector. Toma todas las banderas del sector para abrir el siguiente y ganar refuerzos. El defensor no se queda sin hombres: si tus tickets se agotan antes del último sector, la ofensiva fracasa.' },
};

const ENV_TIME = [['day', 'Día'], ['dusk', 'Atardecer'], ['night', 'Noche'], ['random', 'Azar']];
const ENV_WEATHER = [['clear', 'Despejado'], ['rain', 'Lluvia'], ['fog', 'Niebla'], ['random', 'Azar']];

/** Selector de hora y clima de la partida individual (se guarda en localStorage). */
function envPicker() {
  const env = loadEnv();
  const row = (label, opts, key) => {
    const bs = opts.map(([v, name]) => {
      const b = h(`button.env-chip.interactive${env[key] === v ? '.on' : ''}`, { type: 'button' }, name);
      b.addEventListener('click', () => { env[key] = v; saveEnv(env); bs.forEach((x) => x.classList.toggle('on', x === b)); });
      return b;
    });
    return h('div.env-row', h('span.env-label', label), h('div.env-chips', ...bs));
  };
  return h('div.brief-env', row('HORA', ENV_TIME, 'time'), row('CLIMA', ENV_WEATHER, 'weather'));
}

const QUALITIES = [['low', 'Baja'], ['medium', 'Media'], ['high', 'Alta'], ['ultra', 'Ultra']];
const FPS_LIMITS = [[30, '30'], [60, '60'], [120, '120'], [0, 'Sin límite']];
const SENS_K = 0.0004; // sensibilidad visible (1..15) * SENS_K = radianes/píxel

const CONTROLS = [
  ['Moverse', 'W A S D'],
  ['Correr', 'Mayús izq.'],
  ['Saltar / saltar obstáculo', 'Espacio'],
  ['Agacharse (alterna)', 'C · Ctrl izq.'],
  ['Tumbarse (alterna)', 'Z'],
  ['Asomarse izq. / der.', 'Q · E'],
  ['Disparar', 'Clic izq.'],
  ['Apuntar (ADS)', 'Clic der. (mantener)'],
  ['Recargar', 'R'],
  ['Cambiar arma (principal · pistola · granada)', '1 2 3 · Rueda'],
  ['Granada', 'G'],
  ['Herramienta de clase', 'T'],
  ['Mapa completo', 'M'],
  ['Reanimar (médico, mantener) · Subir/bajar de un vehículo', 'F'],
  ['Vehículo: conducir · freno de mano · cañón del tanque', 'W A S D · Espacio · Clic'],
  ['Usar racha (reconocimiento / artillería)', 'X'],
  ['Hablar por voz (en línea)', 'V (mantener)'],
  ['Cambiar modo de disparo', 'B'],
  ['Tabla de puntuación', 'Tab (mantener)'],
  ['Pausa', 'Esc'],
];

/** Tickets para mostrar: el defensor de Avance tiene refuerzos sin límite (∞). */
function tk(game, team, v) { return game?.conquest?.defender === team ? '∞' : String(Math.max(0, Math.round(v))); }

function button(label, opts = {}) {
  const b = h(`button.btn.interactive${opts.primary ? '.primary' : ''}${opts.danger ? '.danger' : ''}`, { type: 'button' },
    h('span.btn-label', label), opts.sub ? h('span.btn-sub', opts.sub) : null);
  if (opts.onClick) b.addEventListener('click', opts.onClick);
  return b;
}

function keycaps(text) {
  return h('span.keys', ...text.split(' ').map((t) => (t === '·' ? h('span.k-sep', 'o') : h('kbd', t))));
}

// ---------------------------------------------------------------------- Opciones
export class OptionsPanel {
  constructor(ctx, ui) {
    this.ctx = ctx;
    this.ui = ui;
    this.onClose = null;
    const c = ctx.config;

    this.qualityBtns = QUALITIES.map(([id, label]) => {
      const b = h('button.seg.interactive', { type: 'button', 'data-q': id }, label);
      b.addEventListener('click', () => { c.setQuality(id); this.refresh(); });
      return b;
    });

    this.fpsBtns = FPS_LIMITS.map(([v, label]) => {
      const b = h('button.seg.interactive', { type: 'button', 'data-fps': String(v) }, label);
      b.addEventListener('click', () => { c.set('fpsLimit', v); this.refresh(); });
      return b;
    });

    const slider = (label, min, max, step, get, set, fmt) => {
      const input = h('input.range.interactive', { type: 'range', min, max, step });
      const val = h('span.opt-val');
      input.value = get();
      const upd = () => { val.textContent = fmt(Number(input.value)); };
      input.addEventListener('input', () => { set(Number(input.value)); upd(); });
      upd();
      const row = h('div.opt-row', h('span.opt-label', label), h('div.opt-ctl', input, val));
      row._refresh = () => { input.value = get(); upd(); };
      return row;
    };
    const toggleRow = (label, get, set) => {
      const t = h('button.toggle.interactive', { type: 'button' }, h('span.tg-knob'));
      const upd = () => { t.classList.toggle('on', !!get()); t.setAttribute('aria-pressed', get() ? 'true' : 'false'); };
      t.addEventListener('click', () => { set(!get()); upd(); });
      upd();
      const row = h('div.opt-row', h('span.opt-label', label), h('div.opt-ctl', t));
      row._refresh = upd;
      return row;
    };

    this.rows = [
      slider('Campo de visión', 60, 105, 1, () => c.fov, (v) => c.set('fov', v), (v) => `${v}°`),
      slider('Sensibilidad del ratón', 0.5, 15, 0.1, () => +(c.mouseSensitivity / SENS_K).toFixed(1),
        (v) => c.set('mouseSensitivity', v * SENS_K), (v) => v.toFixed(1)),
      toggleRow('Invertir eje Y', () => c.invertY, (v) => c.set('invertY', v)),
      slider('Volumen general', 0, 100, 1, () => Math.round(c.masterVolume * 100), (v) => c.set('masterVolume', v / 100), (v) => `${v}%`),
      slider('Efectos', 0, 100, 1, () => Math.round(c.sfxVolume * 100), (v) => c.set('sfxVolume', v / 100), (v) => `${v}%`),
      slider('Música', 0, 100, 1, () => Math.round(c.musicVolume * 100), (v) => c.set('musicVolume', v / 100), (v) => `${v}%`),
      toggleRow('Mostrar FPS', () => this.ui.hud?.showFps, (v) => this.ui.hud?.setShowFps(v)),
    ];
    const [fov, sens, inv, vm, vs, vmu, fps] = this.rows;

    this.el = h('div.panel.options.interactive.is-hidden',
      h('div.panel-head', h('div.panel-title', 'OPCIONES'), h('button.icon-btn.interactive', { type: 'button', html: ICONS.close, onClick: () => this.close(), 'aria-label': 'Cerrar' })),
      h('div.panel-body',
        h('div.opt-section', 'GRÁFICOS'),
        h('div.opt-row', h('span.opt-label', 'Calidad'), h('div.opt-ctl.segs', ...this.qualityBtns)),
        h('div.opt-note', 'Sombras, post-procesado y vegetación se aplican al momento; el número de soldados, en la próxima partida.'),
        h('div.opt-row', h('span.opt-label', 'Límite de FPS'), h('div.opt-ctl.segs', ...this.fpsBtns)),
        h('div.opt-note', 'Limitar los FPS reduce el consumo, el calor y el ruido del ventilador. En menús y con la ventana en segundo plano el juego baja solo a 30/20 FPS.'),
        fps,
        h('div.opt-section', 'CONTROL'),
        fov, sens, inv,
        h('div.opt-section', 'AUDIO'),
        vm, vs, vmu),
      h('div.panel-foot', button('VOLVER', { onClick: () => this.close() })));
  }

  refresh() {
    for (const b of this.qualityBtns) b.classList.toggle('active', b.dataset.q === this.ctx.config.quality);
    for (const b of this.fpsBtns) b.classList.toggle('active', Number(b.dataset.fps) === (this.ctx.config.fpsLimit || 0));
    for (const r of this.rows) r._refresh?.();
  }

  open(onClose) { this.onClose = onClose; this.refresh(); this.el.classList.remove('is-hidden'); }
  close() { this.el.classList.add('is-hidden'); const f = this.onClose; this.onClose = null; f?.(); }
  get isOpen() { return !this.el.classList.contains('is-hidden'); }
}

// ---------------------------------------------------------------------- Controles
export class ControlsPanel {
  constructor() {
    this.onClose = null;
    const rows = CONTROLS.map(([a, k]) => h('tr', h('td', a), h('td', keycaps(k))));
    this.el = h('div.panel.controls.interactive.is-hidden',
      h('div.panel-head', h('div.panel-title', 'CONTROLES'), h('button.icon-btn.interactive', { type: 'button', html: ICONS.close, onClick: () => this.close(), 'aria-label': 'Cerrar' })),
      h('div.panel-body', h('table.ctl-table', h('tbody', rows))),
      h('div.panel-foot', button('VOLVER', { onClick: () => this.close() })));
  }
  open(onClose) { this.onClose = onClose; this.el.classList.remove('is-hidden'); }
  close() { this.el.classList.add('is-hidden'); const f = this.onClose; this.onClose = null; f?.(); }
  get isOpen() { return !this.el.classList.contains('is-hidden'); }
}

// ---------------------------------------------------------------------- Menú principal
export class MainMenu {
  constructor(ctx, ui) {
    this.ctx = ctx;
    this.ui = ui;
    const { teams } = ctx.config;
    this.nav = h('nav.menu-nav',
      this.deployBtn = button('DESPLEGAR', { primary: true, sub: MODE_INFO[loadMode()].sub, onClick: () => this.ui.startMatch() }),
      button('MULTIJUGADOR', { sub: 'Salas en línea · Juega con amigos', onClick: () => this.ui.openLobby() }),
      button('OPCIONES', { onClick: () => this.ui.openOptions(this.el) }),
      button('CONTROLES', { onClick: () => this.ui.openControls(this.el) }));

    this.briefFlags = h('div.brief-flags');
    this.briefInfo = h('div.brief-info');
    this.el = h('div.screen.main-menu.is-hidden',
      h('div.mm-shade'),
      h('div.mm-left',
        h('div.logo', svg(ICONS.emblem, 'logo-emblem'),
          h('div.logo-text', h('div.logo-title', h('span', 'FRENTE'), h('span', 'DE ACERO')), h('div.logo-sub', 'OPERACIONES TERRESTRES'))),
        this.nav),
      h('div.brief',
        h('div.brief-tag', 'INFORME DE SITUACIÓN'),
        this.briefTitle = h('div.brief-title'),
        this.briefText = h('div.brief-text'),
        this._modePicker(),
        h('div.brief-vs',
          h('div.bv.blue', h('span.bv-dot'), teams.blue.name),
          h('div.bv-x', 'VS'),
          h('div.bv.red', h('span.bv-dot'), teams.red.name)),
        this.briefFlags, this.briefInfo, envPicker()),
      h('div.mm-foot', h('span', 'FRENTE DE ACERO · PROTOTIPO'), h('span.mm-hint', 'Pulsa DESPLEGAR para entrar en combate')));
  }

  _modePicker() {
    const cur = loadMode();
    const bs = Object.keys(MODE_INFO).map((m) => {
      const b = h(`button.env-chip.interactive${m === cur ? '.on' : ''}`, { type: 'button' }, MODE_INFO[m].title);
      b.addEventListener('click', () => { saveMode(m); bs.forEach((x) => x.classList.toggle('on', x === b)); this.refresh(); });
      return b;
    });
    return h('div.brief-env.brief-mode', h('div.env-row', h('span.env-label', 'MODO'), h('div.env-chips', ...bs)));
  }

  refresh() {
    const mode = loadMode();
    const info = MODE_INFO[mode];
    setText(this.briefTitle, info.title);
    setText(this.briefText, info.text);
    const sub = this.deployBtn?.querySelector('.btn-sub, small, .sub');
    if (sub) setText(sub, info.sub);
    const flags = this.ctx.systems.game?.getFlags?.() || [];
    this.briefFlags.innerHTML = flags.map((f) => `<div class="bf"><span class="bf-id" data-owner="${f.owner || 'none'}">${escapeHtml(f.id)}</span><span class="bf-name">${escapeHtml(f.name)}</span></div>`).join('');
    const c = this.ctx.config;
    this.briefInfo.innerHTML = (mode === 'avance'
      ? `<div><b>${Math.round(c.ticketsPerTeam * 0.75)}</b><span>tickets del atacante</span></div>`
      : `<div><b>${c.ticketsPerTeam}</b><span>tickets por bando</span></div>`)
      + `<div><b>${c.preset.aiPerTeam}</b><span>soldados por bando</span></div>`
      + `<div><b>${c.respawnTime} s</b><span>reaparición</span></div>`;
  }

  show(on) {
    this.el.classList.toggle('is-hidden', !on);
    if (on) this.refresh();
  }
}

// ---------------------------------------------------------------------- Pausa
export class PauseMenu {
  constructor(ctx, ui) {
    this.ctx = ctx;
    this.ui = ui;
    this.resumeBtn = button('REANUDAR', { primary: true, onClick: () => this.ctx.systems.game.resume() });
    this.quitBtn = button('ABANDONAR PARTIDA', { danger: true, onClick: () => this._quit() });
    this.status = h('div.pause-status');
    this.classBtns = CLASS_LIST.map((id) => {
      const c = CLASSES[id];
      const b = h('button.pause-cls.interactive', { type: 'button', title: c.desc }, h('span', { html: c.icon }), c.name.toUpperCase());
      b.dataset.id = id;
      b.addEventListener('click', () => { this.ctx.systems.game.setPlayerClass(id); this._renderClass(); });
      return b;
    });
    this.classNote = h('div.pause-cls-note');
    this.box = h('div.pause-box',
      h('div.pause-title', 'PARTIDA EN PAUSA'),
      this.status,
      h('div.pause-classes', ...this.classBtns), this.classNote,
      h('div.pause-nav',
        this.resumeBtn,
        button('OPCIONES', { onClick: () => this.ui.openOptions(this.box) }),
        button('CONTROLES', { onClick: () => this.ui.openControls(this.box) }),
        this.quitBtn),
      h('div.pause-hint', 'Haz clic en REANUDAR para volver a capturar el ratón'));
    this.el = h('div.screen.pause.is-hidden', this.box);
    this._confirm = false;
  }

  _quit() {
    if (!this._confirm) {
      this._confirm = true;
      this.quitBtn.querySelector('.btn-label').textContent = '¿SEGURO? PULSA DE NUEVO';
      clearTimeout(this._t);
      this._t = setTimeout(() => this._resetQuit(), 3000);
      return;
    }
    this._resetQuit();
    if (this.ctx.net?.active) this.ctx.net.leaveLobby();
    this.ctx.systems.game.abandonMatch();
  }

  _renderClass() {
    const cur = this.ctx.systems.game?.playerClass;
    for (const b of this.classBtns) b.classList.toggle('sel', b.dataset.id === cur);
    const pe = this.ctx.systems.player?.entity;
    const now = pe?.cls;
    this.classNote.textContent = now && now !== cur ? 'La nueva clase se aplicará al reaparecer' : CLASSES[cur]?.desc || '';
  }

  _resetQuit() {
    this._confirm = false;
    this.quitBtn.querySelector('.btn-label').textContent = 'ABANDONAR PARTIDA';
  }

  show(on) {
    this.el.classList.toggle('is-hidden', !on);
    if (on) {
      this._renderClass();
      this._resetQuit();
      this.box.classList.remove('is-hidden');
      const online = !!this.ctx.net?.inMatch;
      this.box.classList.toggle('online', online);
      this.quitBtn.querySelector('.btn-label').textContent = online ? 'ABANDONAR LA SALA' : 'ABANDONAR PARTIDA';
      const hint = this.box.querySelector('.pause-hint');
      if (hint) hint.textContent = online ? 'PARTIDA EN LÍNEA: el combate continúa. Haz clic en REANUDAR para volver.' : 'Haz clic en REANUDAR para volver a capturar el ratón';
      const g = this.ctx.systems.game;
      const t = g?.getTickets?.() || { blue: 0, red: 0 };
      const { teams } = this.ctx.config;
      this.status.innerHTML = `<span class="ps blue">${escapeHtml(teams.blue.name)} <b>${tk(g, 'blue', t.blue)}</b></span>`
        + `<span class="ps-time">${fmtTime(g?.getMatchTime?.() || 0)}</span>`
        + `<span class="ps red"><b>${tk(g, 'red', t.red)}</b> ${escapeHtml(teams.red.name)}</span>`;
    }
  }
}

// ---------------------------------------------------------------------- Fin de partida
export class EndScreen {
  constructor(ctx, ui) {
    this.ctx = ctx;
    this.ui = ui;
    this.title = h('div.end-title');
    this.sub = h('div.end-sub');
    this.tickets = h('div.end-tickets');
    this.stats = h('div.end-stats');
    this.tables = h('div.end-tables');
    this.mvp = h('div.end-mvp');
    this.awards = h('div.end-awards');
    this.el = h('div.screen.end.is-hidden',
      h('div.end-box',
        h('div.end-tag', 'FIN DE LA PARTIDA'),
        this.title, this.sub, this.tickets, h('div.end-hero', this.mvp, this.awards), this.stats, this.tables,
        this.nav = h('div.end-nav')));
    this.navSolo = [
      button('VOLVER A JUGAR', { primary: true, onClick: () => this.ui.startMatch() }),
      button('MENÚ PRINCIPAL', { onClick: () => this.ctx.systems.game.abandonMatch() })];
    this.navOnline = [
      button('VOLVER A LA SALA', { primary: true, onClick: () => this.ctx.net.backToLobby() }),
      button('ABANDONAR LA SALA', { onClick: () => { this.ctx.net.leaveLobby(); this.ctx.systems.game.abandonMatch(); } })];
  }

  show(on, data) {
    this.el.classList.toggle('is-hidden', !on);
    if (!on) return;
    const { teams } = this.ctx.config;
    const game = this.ctx.systems.game;
    const winner = data?.winner ?? game?.winner ?? null;
    const t = data?.tickets || game?.getTickets?.() || { blue: 0, red: 0 };
    const mine = game?.myTeam?.() || 'blue';
    const win = winner === mine;
    this.nav.replaceChildren(...(this.ctx.net?.active ? this.navOnline : this.navSolo));
    this.el.dataset.result = winner == null ? 'draw' : win ? 'win' : 'lose';
    setText(this.title, winner == null ? 'EMPATE' : win ? 'VICTORIA' : 'DERROTA');
    const cq = game?.conquest;
    setText(this.sub, winner == null ? 'Ambos bandos se han quedado sin refuerzos'
      : cq?.isAdvance ? (winner === cq.attacker ? `La ${teams[winner].name} rompe el frente y toma todos los sectores`
        : `La ${teams[winner].name} detiene la ofensiva en el sector ${Math.min(cq.sector + 1, cq.sectors.length)}`)
      : `La ${teams[winner].name} controla el frente`);
    this.tickets.innerHTML = `<span class="et blue">${escapeHtml(teams.blue.name)}<b>${tk(game, 'blue', t.blue)}</b></span>`
      + `<span class="et-sep">TICKETS</span><span class="et red"><b>${tk(game, 'red', t.red)}</b>${escapeHtml(teams.red.name)}</span>`;
    const s = game?.getPlayerStats?.() || {};
    const kd = s.deaths ? (s.kills / s.deaths).toFixed(2) : (s.kills || 0).toFixed(2);
    const items = [
      ['PUNTOS', s.score || 0], ['BAJAS', s.kills || 0], ['MUERTES', s.deaths || 0], ['B/M', kd],
      ['CAPTURAS', s.captures || 0], ['PRECISIÓN', `${Math.round((s.accuracy || 0) * 100)}%`],
      ['TIEMPO', fmtTime(game?.getMatchTime?.() || 0)],
    ];
    this.stats.innerHTML = items.map(([k, v]) => `<div class="es"><b>${escapeHtml(v)}</b><span>${k}</span></div>`).join('');
    const sb = game?.getScoreboard?.() || { blue: [], red: [] };
    const all = [...sb.blue.map((r) => ({ ...r, team: 'blue' })), ...sb.red.map((r) => ({ ...r, team: 'red' }))];
    const top = (key) => all.reduce((b, r) => ((r[key] || 0) > (b?.[key] || 0) ? r : b), null);
    // MVP: más puntos (desempate: bajas)
    const mvp = all.slice().sort((a, b) => b.score - a.score || b.kills - a.kills)[0];
    if (mvp && mvp.score > 0) {
      const c = getClass(mvp.cls);
      this.mvp.innerHTML = `<div class="mvp-tag">MVP DE LA PARTIDA</div><div class="mvp-row"><span class="mvp-ico ${mvp.team}">${c.icon}</span>`
        + `<div><div class="mvp-name${mvp.isPlayer ? ' me' : ''}">${escapeHtml(mvp.isPlayer ? `${mvp.name} (TÚ)` : mvp.name)}</div>`
        + `<div class="mvp-sub ${mvp.team}">${escapeHtml(teams[mvp.team].name)} · ${c.name}</div></div></div>`
        + `<div class="mvp-stats"><span><b>${mvp.score}</b>PUNTOS</span><span><b>${mvp.kills}</b>BAJAS</span><span><b>${mvp.deaths}</b>MUERTES</span><span><b>${mvp.captures || 0}</b>CAPTURAS</span></div>`;
    } else this.mvp.innerHTML = '';
    const award = (title, r, key, unit) => (r && r[key] > 0
      ? `<div class="aw"><span class="aw-t">${title}</span><span class="aw-n ${r.team}${r.isPlayer ? ' me' : ''}">${escapeHtml(r.name)}</span><span class="aw-v">${r[key]} ${unit}</span></div>` : '');
    this.awards.innerHTML = award('MÁS BAJAS', top('kills'), 'kills', 'bajas') + award('MEJOR RACHA', top('best'), 'best', 'seguidas')
      + award('MÁS CAPTURAS', top('captures'), 'captures', 'banderas') + award('ÁNGEL DE LA GUARDA', top('revives'), 'revives', 'reanimaciones');
    const table = (team) => `<div class="et-table ${team}"><div class="ett-head">${escapeHtml(teams[team].name)}<span>B / M · R · C · PTS</span></div>`
      + sb[team].slice(0, 8).map((r, i) => `<div class="ett-row${r.isPlayer ? ' me' : ''}"><span>${i + 1}</span><span class="ic">${getClass(r.cls).icon}</span><span class="n">${escapeHtml(r.name)}</span><span>${r.kills}/${r.deaths}</span><span>${r.revives || 0}</span><span>${r.captures || 0}</span><span class="p">${r.score}</span></div>`).join('')
      + '</div>';
    this.tables.innerHTML = table('blue') + table('red');
  }
}
