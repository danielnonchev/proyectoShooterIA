// Menú principal con presentación cinematográfica: barra superior con pestañas y perfil, título con
// brillo metálico, tarjetas ilustradas de modo, botón de despliegue, informe de operación con el
// mapa táctico real, condiciones con iconos, barra inferior con atajos y parte de guerra.
import { h, svg, setText, escapeHtml } from './dom.js';
import { ICONS } from './icons.js';
import { drawTacticalMap } from './Minimap.js';
import { loadEnv, saveEnv } from '../render/Environment.js';
import { loadMode, saveMode } from '../game/Conquest.js';
import { version } from '../../package.json';
import './menu.css';

export const MODE_INFO = {
  conquista: {
    title: 'CONQUISTA', sub: 'Conquista · Partida rápida', tag: 'TODAS LAS BANDERAS EN JUEGO',
    short: 'Captura y mantén los puntos de control. Gana el último bando con refuerzos.',
    text: 'Dos fuerzas se disputan el valle. Captura y mantén los puntos de control para desgastar los refuerzos enemigos. El primer bando que se quede sin tickets pierde.',
  },
  avance: {
    title: 'AVANCE', sub: 'Avance · Ataque por sectores', tag: 'OFENSIVA SECTOR A SECTOR',
    short: 'Rompe el frente sector a sector antes de que se agoten tus refuerzos.',
    text: 'Tu bando ataca valle arriba, sector a sector. Toma todas las banderas del sector para abrir el siguiente y ganar refuerzos. El defensor no se queda sin hombres: si tus tickets se agotan antes del último sector, la ofensiva fracasa.',
  },
};

// ---------------------------------------------------------------- ilustraciones (SVG originales)
const diamond = (x, y, fill, letter, ring) => `
  ${ring ? `<circle cx="${x}" cy="${y}" r="11" fill="none" stroke="${fill}" stroke-width="1.2" class="mm-art-ring"/>` : ''}
  <rect x="${x - 6}" y="${y - 6}" width="12" height="12" transform="rotate(45 ${x} ${y})" fill="rgba(8,9,7,.75)" stroke="${fill}" stroke-width="1.6"/>
  <text x="${x}" y="${y + 3}" text-anchor="middle" font-size="8" font-weight="700" fill="${fill}">${letter}</text>`;

const ART = {
  conquista: `<svg viewBox="0 0 240 120" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <g fill="none" stroke="#ece8dc" stroke-opacity=".11">
      <path d="M-10 104 C40 82 70 116 120 96 S200 72 250 90"/>
      <path d="M-10 88 C30 70 80 98 124 78 S196 56 250 70"/>
      <path d="M-10 70 C36 52 74 78 118 60 S190 38 250 50"/>
      <path d="M-10 52 C40 36 80 58 126 42 S200 22 250 32"/>
      <path d="M-10 34 C40 20 84 40 130 24 S206 8 250 16"/>
      <path d="M-10 16 C44 2 88 22 134 6 S210 -8 250 -2"/>
    </g>
    <path d="M34 86 L80 54 L124 74 L170 42 L208 66" fill="none" stroke="#ece8dc" stroke-opacity=".3" stroke-dasharray="3 4"/>
    ${diamond(34, 86, '#4fb3e8', 'A')}${diamond(80, 54, '#4fb3e8', 'B')}${diamond(124, 74, '#e8a33d', 'C', true)}
    ${diamond(170, 42, '#e8643c', 'D')}${diamond(208, 66, '#e8643c', 'E')}
  </svg>`,
  avance: `<svg viewBox="0 0 240 120" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <rect x="0" y="0" width="80" height="120" fill="#4fb3e8" fill-opacity=".09"/>
    <rect x="80" y="0" width="80" height="120" fill="#e8a33d" fill-opacity=".06"/>
    <rect x="160" y="0" width="80" height="120" fill="#e8643c" fill-opacity=".07"/>
    <path d="M80 0V120M160 0V120" stroke="#ece8dc" stroke-opacity=".22" stroke-dasharray="2 4"/>
    <g font-size="8" font-weight="700" letter-spacing="2" fill="#ece8dc" fill-opacity=".45" text-anchor="middle">
      <text x="40" y="14">SECTOR I</text><text x="120" y="14">SECTOR II</text><text x="200" y="14">SECTOR III</text>
    </g>
    <g fill="none" stroke="#e8a33d" stroke-width="5" stroke-linejoin="miter">
      <path d="M22 44 l16 16 -16 16" stroke-opacity=".35"/><path d="M42 44 l16 16 -16 16" stroke-opacity=".65"/><path d="M62 44 l16 16 -16 16"/>
    </g>
    ${diamond(30, 98, '#4fb3e8', 'A')}${diamond(56, 100, '#4fb3e8', 'B')}
    ${diamond(112, 40, '#e8a33d', 'C', true)}${diamond(128, 88, '#e8a33d', 'D')}
    ${diamond(194, 46, '#e8643c', 'E')}${diamond(206, 92, '#e8643c', 'F')}
    <g transform="translate(222 20)" fill="none" stroke="#ece8dc" stroke-opacity=".55" stroke-width="1.4">
      <rect x="-5" y="2" width="10" height="8" fill="rgba(8,9,7,.7)"/><path d="M-3 2v-3a3 3 0 0 1 6 0v3"/>
    </g>
  </svg>`,
};

const I = {
  day: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.2" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" stroke="currentColor" stroke-width="1.6"/></svg>',
  dusk: '<svg viewBox="0 0 24 24"><path d="M5 16a7 7 0 0 1 14 0z" fill="currentColor"/><path d="M2 16h20M5 19.5h14" stroke="currentColor" stroke-width="1.6"/><path d="M12 3v3M4.5 8.5l2 1.5M19.5 8.5l-2 1.5" stroke="currentColor" stroke-width="1.6"/></svg>',
  night: '<svg viewBox="0 0 24 24"><path d="M15.5 3.5A8.5 8.5 0 1 0 20.5 15 7 7 0 0 1 15.5 3.5z" fill="currentColor"/><circle cx="19" cy="5" r="1" fill="currentColor"/><circle cx="21" cy="9.5" r=".7" fill="currentColor"/></svg>',
  random: '<svg viewBox="0 0 24 24"><rect x="3.5" y="3.5" width="17" height="17" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="8.5" cy="8.5" r="1.5" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="15.5" cy="8.5" r="1.5" fill="currentColor"/><circle cx="8.5" cy="15.5" r="1.5" fill="currentColor"/></svg>',
  clear: '<svg viewBox="0 0 24 24"><circle cx="9" cy="9" r="3.4" fill="currentColor"/><path d="M9 2.5v1.8M2.5 9h1.8M4.4 4.4l1.3 1.3M13.6 4.4l-1.3 1.3" stroke="currentColor" stroke-width="1.5"/><path d="M8 19.5h10a3.5 3.5 0 0 0 0-7 5 5 0 0 0-9.6 1.4A2.8 2.8 0 0 0 8 19.5z" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
  rain: '<svg viewBox="0 0 24 24"><path d="M7 14h11a3.8 3.8 0 0 0 0-7.6 5.5 5.5 0 0 0-10.6 1.6A3 3 0 0 0 7 14z" fill="currentColor"/><path d="M8 17l-1.5 3.5M12.5 17L11 20.5M17 17l-1.5 3.5" stroke="currentColor" stroke-width="1.6"/></svg>',
  fog: '<svg viewBox="0 0 24 24"><path d="M3 8h13M6 12h15M3 16h12M8 20h11" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  crestBlue: '<svg viewBox="0 0 32 36"><path d="M16 2l13 5v11c0 8-6 13-13 16C9 31 3 26 3 18V7z" fill="rgba(79,179,232,.16)" stroke="#4fb3e8" stroke-width="1.8"/><path d="M9 15l7-5 7 5M9 21l7-5 7 5" fill="none" stroke="#4fb3e8" stroke-width="2"/></svg>',
  crestRed: '<svg viewBox="0 0 32 36"><path d="M16 2l13 5v11c0 8-6 13-13 16C9 31 3 26 3 18V7z" fill="rgba(232,100,60,.16)" stroke="#e8643c" stroke-width="1.8"/><path d="M16 9l2.2 5.6 6 .3-4.7 3.8 1.6 5.8L16 21.3l-5.1 3.2 1.6-5.8-4.7-3.8 6-.3z" fill="#e8643c"/></svg>',
  arrow: '<svg viewBox="0 0 24 24"><path d="M5 12h13M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.2"/></svg>',
};

const ENV_TIME = [['day', 'Día', I.day], ['dusk', 'Atardecer', I.dusk], ['night', 'Noche', I.night], ['random', 'Azar', I.random]];
const ENV_WEATHER = [['clear', 'Despejado', I.clear], ['rain', 'Lluvia', I.rain], ['fog', 'Niebla', I.fog], ['random', 'Azar', I.random]];

const DISPATCHES = [
  'La Legión Carmesí refuerza sus posiciones junto al río.',
  'Consejo · El médico reanima a los caídos manteniendo F junto a ellos.',
  'Consejo · Pulsa M en combate para abrir el mapa completo del frente.',
  'Consejo · Encadena bajas para pedir reconocimiento o artillería con X.',
  'Los carros de la Coalición del Norte avanzan por la carretera del valle.',
  'Consejo · Asómate con Q y E para disparar sin salir de la cobertura.',
  'Consejo · Sube a un vehículo con F; en el tanque, clic para disparar el cañón.',
];

/** Ajustes de sonido de interfaz: el contexto de audio puede no estar desbloqueado todavía. */
function sfx(ctx, name) { try { ctx.systems.audio?.play?.(name, {}); } catch { /* */ } }

export class MainMenu {
  constructor(ctx, ui) {
    this.ctx = ctx;
    this.ui = ui;
    const { teams } = ctx.config;
    const a = (el, d) => { el.classList.add('mm-anim'); el.style.setProperty('--d', `${d}ms`); return el; };

    // ---- barra superior
    const tab = (label, onClick, active) => {
      const b = h(`button.mm-tab.interactive.mm-sfx${active ? '.on' : ''}`, { type: 'button' }, label);
      if (onClick) b.addEventListener('click', onClick);
      return b;
    };
    this.nameEl = h('span.mm-prof-name');
    this.nameInput = h('input.mm-prof-input.interactive.is-hidden', { type: 'text', maxlength: '16', spellcheck: 'false', 'aria-label': 'Nombre de combate' });
    this.profile = h('button.mm-profile.interactive.mm-sfx', { type: 'button', title: 'Cambiar tu nombre de combate' },
      h('span.mm-prof-badge', svg(ICONS.emblem)),
      h('span.mm-prof-text', h('span.mm-prof-tag', 'NOMBRE DE COMBATE'), this.nameEl, this.nameInput));
    this.profile.addEventListener('click', () => this._editName());
    this.nameInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.code === 'Enter' || e.code === 'NumpadEnter') this.nameInput.blur();
      if (e.code === 'Escape') { this.nameInput.value = this._name(); this.nameInput.blur(); }
    });
    this.nameInput.addEventListener('blur', () => this._saveName());

    const top = a(h('header.mm-top',
      h('div.mm-brand', svg(ICONS.emblem, 'mm-brand-emblem'), h('span', 'FRENTE DE ACERO')),
      h('nav.mm-tabs',
        tab('JUGAR', null, true),
        ctx.net ? tab('MULTIJUGADOR', () => { sfx(ctx, 'uiClick'); this.ui.openLobby(); }) : null,
        tab('OPCIONES', () => { sfx(ctx, 'uiClick'); this.ui.openOptions(this.el); }),
        tab('CONTROLES', () => { sfx(ctx, 'uiClick'); this.ui.openControls(this.el); })),
      this.profile), 0);

    // ---- héroe: título, modos y despliegue
    this.modeCards = Object.keys(MODE_INFO).map((m) => {
      const info = MODE_INFO[m];
      const c = h('button.mm-mode.interactive.mm-sfx', { type: 'button', 'data-mode': m },
        h('span.mm-mode-art', { html: ART[m] }),
        h('span.mm-mode-body',
          h('span.mm-mode-tag', info.tag),
          h('span.mm-mode-title', info.title),
          h('span.mm-mode-text', info.short)),
        h('span.mm-mode-check', 'SELECCIONADO'));
      c.addEventListener('click', () => { if (loadMode() !== m) { saveMode(m); sfx(ctx, 'uiClick'); } this.refresh(); });
      return c;
    });

    this.deploySub = h('span.mm-deploy-sub');
    this.deployBtn = h('button.mm-deploy.interactive.mm-sfx', { type: 'button' },
      h('span.mm-deploy-shine'),
      h('span.mm-deploy-txt', h('span.mm-deploy-label', 'DESPLEGAR'), this.deploySub),
      h('span.mm-deploy-key', h('kbd', 'ENTER')),
      h('span.mm-deploy-arrow', { html: I.arrow }));
    this.deployBtn.addEventListener('click', () => this._deploy());

    const hero = h('main.mm-hero',
      a(h('div.mm-eyebrow', h('span.mm-eyebrow-line'), 'OPERACIONES TERRESTRES · 1944'), 120),
      a(h('h1.mm-title', h('span.mm-title-a', 'FRENTE'), h('span.mm-title-b', 'DE ACERO')), 200),
      a(h('div.mm-modes-head', h('span', 'MODO DE JUEGO'), h('span.mm-rule')), 360),
      a(h('div.mm-modes', ...this.modeCards), 420),
      a(this.deployBtn, 540));

    // ---- informe de operación (derecha)
    this.mapCanvas = h('canvas.mm-map');
    this.flagList = h('div.mm-flags');
    this.stats = h('div.mm-stats');
    this.briefText = h('p.mm-brief-text');
    this.intelMode = h('span.mm-intel-mode');
    const envRow = (label, opts, key) => {
      const env = loadEnv();
      const bs = opts.map(([v, name, icon]) => {
        const b = h(`button.mm-cond.interactive.mm-sfx${env[key] === v ? '.on' : ''}`, { type: 'button', title: name },
          h('span.mm-cond-ico', { html: icon }), h('span.mm-cond-name', name));
        b.addEventListener('click', () => {
          const e = loadEnv(); e[key] = v; saveEnv(e);
          bs.forEach((x) => x.classList.toggle('on', x === b));
          sfx(ctx, 'uiClick');
        });
        return b;
      });
      return h('div.mm-cond-row', h('span.mm-cond-label', label), h('div.mm-conds', ...bs));
    };
    const intel = a(h('aside.mm-intel',
      h('div.mm-intel-head', h('span.mm-intel-tag', 'INFORME DE OPERACIÓN'), this.intelMode),
      h('div.mm-map-wrap', this.mapCanvas,
        h('span.mm-map-corner.tl'), h('span.mm-map-corner.tr'), h('span.mm-map-corner.bl'), h('span.mm-map-corner.br'),
        h('span.mm-map-label', 'EL VALLE · MAPA TÁCTICO')),
      h('div.mm-versus',
        h('div.mm-team.blue', h('span.mm-crest', { html: I.crestBlue }), h('span.mm-team-txt', h('span.mm-team-tag', 'TU BANDO'), h('span.mm-team-name', teams.blue.name))),
        h('span.mm-vs', 'VS'),
        h('div.mm-team.red', h('span.mm-team-txt', h('span.mm-team-tag', 'ENEMIGO'), h('span.mm-team-name', teams.red.name)), h('span.mm-crest', { html: I.crestRed }))),
      this.briefText,
      this.flagList,
      this.stats,
      h('div.mm-intel-sub', 'CONDICIONES'),
      envRow('HORA', ENV_TIME, 'time'),
      envRow('CLIMA', ENV_WEATHER, 'weather')), 300);

    // ---- barra inferior
    this.ticker = h('span.mm-ticker-text');
    const foot = a(h('footer.mm-bottom',
      h('div.mm-keys',
        h('span.mm-key', h('kbd', 'ENTER'), 'Desplegar'),
        h('span.mm-key', h('kbd', 'ESC'), 'Cerrar panel')),
      h('div.mm-ticker', h('span.mm-ticker-tag', 'PARTE DE GUERRA'), this.ticker),
      h('div.mm-build', `PROTOTIPO · v${version}`)), 650);

    this.el = h('div.screen.main-menu.is-hidden',
      h('div.mm-grade'), h('div.mm-grain'),
      top, hero, intel, foot);

    // Sonido al pasar por encima de cualquier control del menú.
    this.el.addEventListener('mouseover', (e) => {
      const t = e.target.closest?.('.mm-sfx');
      if (!t || t === this._hovered) return;
      this._hovered = t;
      sfx(ctx, 'uiHover');
    });
    this.el.addEventListener('mouseout', (e) => { if (e.target.closest?.('.mm-sfx') === this._hovered && !this._hovered.contains(e.relatedTarget)) this._hovered = null; });

    // ENTER despliega (en captura, para que la pantalla de despliegue no reciba la misma pulsación).
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Enter' && e.code !== 'NumpadEnter') return;
      if (!this.visible || this.el.classList.contains('is-dimmed') || e.repeat) return;
      if (document.activeElement === this.nameInput) return;
      e.preventDefault(); e.stopImmediatePropagation();
      this._deploy();
    }, true);

    this._dispatch = 0;
    this._tickerT = null;
    this.visible = false;
  }

  _name() { return (this.ctx.net?.name || '').trim() || 'SOLDADO'; }

  _editName() {
    if (!this.ctx.net) return;
    this.nameEl.classList.add('is-hidden');
    this.nameInput.classList.remove('is-hidden');
    this.nameInput.value = this.ctx.net.name || '';
    this.nameInput.focus();
    this.nameInput.select();
  }

  _saveName() {
    if (!this.ctx.net) return;
    const v = this.nameInput.value.trim();
    if (v) this.ctx.net.setName(v);
    this.nameInput.classList.add('is-hidden');
    this.nameEl.classList.remove('is-hidden');
    setText(this.nameEl, this._name());
  }

  _deploy() {
    sfx(this.ctx, 'uiClick');
    this.ui.startMatch();
  }

  _nextDispatch() {
    const t = this.ticker;
    t.classList.remove('in');
    void t.offsetWidth;
    t.textContent = DISPATCHES[this._dispatch++ % DISPATCHES.length];
    t.classList.add('in');
  }

  _drawMap() {
    const wrap = this.mapCanvas.parentElement;
    const w = wrap?.clientWidth || 0, hgt = wrap?.clientHeight || 0;
    const bd = this.ui.mapData?.bounds;
    if (w < 40 || hgt < 40 || !bd) return;
    // Encuadre tipo "cover": el mapa llena el recuadro y se recortan los bordes vacíos.
    const ar = (bd.maxX - bd.minX) / (bd.maxZ - bd.minZ);
    const cw = Math.round(w / hgt > ar ? w : hgt * ar);
    const ch = Math.round(cw / ar);
    try { drawTacticalMap(this.ctx, this.ui.mapData, this.mapCanvas, { w: cw, h: ch }); } catch { return; /* mapa aún no listo */ }
    this.mapCanvas.style.width = `${cw}px`;
    this.mapCanvas.style.height = `${ch}px`;
  }

  refresh() {
    const mode = loadMode();
    const info = MODE_INFO[mode];
    for (const c of this.modeCards) c.classList.toggle('on', c.dataset.mode === mode);
    setText(this.deploySub, info.sub);
    setText(this.intelMode, info.title);
    setText(this.briefText, info.text);
    setText(this.nameEl, this._name());
    const flags = this.ctx.systems.game?.getFlags?.() || [];
    this.flagList.innerHTML = flags.map((f) => `<span class="mm-flag" data-owner="${f.owner || 'none'}"><b>${escapeHtml(f.id)}</b>${escapeHtml(f.name)}</span>`).join('');
    const c = this.ctx.config;
    const stat = (v, k) => `<div class="mm-stat"><b>${v}</b><span>${k}</span></div>`;
    this.stats.innerHTML = (mode === 'avance' ? stat(Math.round(c.ticketsPerTeam * 0.75), 'Tickets atacante') : stat(c.ticketsPerTeam, 'Tickets por bando'))
      + stat(c.preset.aiPerTeam, 'Soldados por bando') + stat(flags.length, 'Banderas') + stat(`${c.respawnTime} s`, 'Reaparición');
    requestAnimationFrame(() => this._drawMap());
  }

  show(on) {
    const was = this.visible;
    this.visible = on;
    this.el.classList.toggle('is-hidden', !on);
    if (on) {
      this.refresh();
      if (!was) {
        // Entrada escalonada cada vez que se vuelve al menú.
        this.el.classList.remove('mm-enter');
        void this.el.offsetWidth;
        this.el.classList.add('mm-enter');
      }
      if (!this._tickerT) { this._nextDispatch(); this._tickerT = setInterval(() => this._nextDispatch(), 7000); }
      if (!this._onResize) { this._onResize = () => this.visible && this._drawMap(); window.addEventListener('resize', this._onResize); }
    } else if (this._tickerT) { clearInterval(this._tickerT); this._tickerT = null; }
  }
}
