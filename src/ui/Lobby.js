// Multijugador: indicativo (nombre), navegador de salas, crear sala, contraseña, unirse por código y
// la sala de espera (equipos, listos, chat, ajustes del anfitrión e inicio de partida).
// Todo el texto de otros jugadores se inserta como texto (nunca como HTML).
import './lobby.css';
import { h, setText, toggle } from './dom.js';
import { LobbyBrowserFeed, LobbyAPI } from '../net/LobbyClient.js';

const I = {
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="5" y="11" width="14" height="10" rx="1"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><path d="M16 4.8a3.5 3.5 0 0 1 0 6.4M18.5 14.8c1.6.8 2.6 2.5 3 5.2"/></svg>',
  crown: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 7l4.5 4L12 4l4.5 7L21 7l-2 12H5z"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="8" y="8" width="13" height="13" rx="1"/><path d="M16 8V4H3v13h5"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M15 5l-7 7 7 7"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M4 12.5l5 5L20 7"/></svg>',
  kick: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
  swap: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 8h14l-4-4M20 16H6l4 4"/></svg>',
  eye: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  bot: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="8" width="16" height="12" rx="2"/><path d="M12 4v4M9 13h.01M15 13h.01M9 17h6"/></svg>',
};
const icon = (name, cls = '') => h(`span.lb-ico${cls ? '.' + cls : ''}`, { html: I[name] });
const NAME_RE = /^[\p{L}\p{N} _.\-]{2,16}$/u;

function btn(label, opts = {}) {
  const b = h(`button.lb-btn.interactive${opts.primary ? '.primary' : ''}${opts.danger ? '.danger' : ''}${opts.ghost ? '.ghost' : ''}`, { type: 'button', title: opts.title || null },
    opts.icon ? icon(opts.icon) : null, h('span', label));
  if (opts.onClick) b.addEventListener('click', opts.onClick);
  return b;
}

const ENV_TIME_OPTS = [['day', 'Día'], ['dusk', 'Atardecer'], ['night', 'Noche'], ['random', 'Azar']];
const ENV_WEATHER_OPTS = [['clear', 'Despejado'], ['rain', 'Lluvia'], ['fog', 'Niebla'], ['random', 'Azar']];
const MODE_OPTS = [['conquista', 'Conquista'], ['avance', 'Avance']];
const modeName = (m) => (m === 'avance' ? 'Avance' : 'Conquista');
const envName = (opts, v) => (opts.find((o) => o[0] === v) || opts[0])[1];

/** Fila de botones segmentados; onPick(valor). */
function segs(opts, value, onPick, small = false) {
  const bs = opts.map(([v, label]) => {
    const b = h(`button.lb-seg.interactive${v === value ? '.on' : ''}`, { type: 'button' }, label);
    b.addEventListener('click', () => { bs.forEach((x) => toggle(x, 'on', x === b)); onPick(v); });
    return b;
  });
  return h(`div.lb-segs${small ? '.small' : ''}`, ...bs);
}

function field(label, input, hint) {
  return h('label.lb-field', h('span.lb-field-label', label), input, hint ? h('span.lb-field-hint', hint) : null);
}

export class LobbyUI {
  constructor(ctx, ui) {
    this.ctx = ctx;
    this.ui = ui;
    this.net = ctx.net;
    this.feed = new LobbyBrowserFeed();
    this.view = null;           // 'identity' | 'browser' | 'room'
    this.selected = null;
    this.lobbies = [];
    this.filters = { q: '', hideFull: false, hideLocked: false };
    this._busy = false;

    this.toastBox = h('div.lb-toasts');
    this.header = this._buildHeader();
    this.identity = this._buildIdentity();
    this.browser = this._buildBrowser();
    this.roomView = this._buildRoom();
    this.modal = h('div.lb-modal-wrap.is-hidden');
    this.el = h('div.screen.lobby.interactive.is-hidden',
      h('div.lb-bg'), this.header,
      h('div.lb-body', this.identity, this.browser, this.roomView),
      this.modal, this.toastBox);

    this.feed.on('list', (list) => { this.lobbies = list; this._renderList(); });
    this.feed.on('status', ({ connected }) => { toggle(this.srvDot, 'on', connected); setText(this.srvText, connected ? 'SERVIDOR EN LÍNEA' : 'CONECTANDO…'); });
    const { bus } = ctx;
    bus.on('net:room', (room) => { if (room && this.isOpen && !this.net.inMatch) this.show('room'); this._renderRoom(); });
    bus.on('net:chat', (m) => this._addChat(m));
    bus.on('net:status', () => this._renderLink());
    bus.on('net:link', () => this._renderLink());
    bus.on('net:left', (e) => {
      if (e?.reason) this.toast(e.reason, 'error');
      if (this.isOpen) this.show('browser');
    });
    bus.on('net:error', (e) => e?.message && this.toast(e.message, 'error'));
    bus.on('net:matchStart', () => this.close(true));
  }

  get isOpen() { return !this.el.classList.contains('is-hidden'); }

  open() {
    this.el.classList.remove('is-hidden');
    this.feed.start();
    if (this.net.active) this.show('room');
    else if (!this.net.name || !NAME_RE.test(this.net.name)) this.show('identity');
    else this.show('browser');
  }

  /** keepSession: se cierra la pantalla pero se sigue en la sala (empieza la partida). */
  close(keepSession = false) {
    this.el.classList.add('is-hidden');
    this.feed.stop();
    this._closeModal();
    if (!keepSession && this.net.active) this.net.leaveLobby();
    if (!keepSession) this.ui.onLobbyClosed?.();
  }

  show(view) {
    this.view = view;
    toggle(this.identity, 'is-hidden', view !== 'identity');
    toggle(this.browser, 'is-hidden', view !== 'browser');
    toggle(this.roomView, 'is-hidden', view !== 'room');
    setText(this.hTitle, view === 'room' ? 'SALA DE ESPERA' : view === 'identity' ? 'IDENTIFICACIÓN' : 'MULTIJUGADOR');
    setText(this.callsign, this.net.name || '—');
    toggle(this.callChip, 'is-hidden', view === 'identity' || !this.net.name);
    if (view === 'identity') { this.nameInput.value = this.net.name || ''; setTimeout(() => this.nameInput.focus(), 30); this._validateName(); }
    if (view === 'browser') this._renderList();
    if (view === 'room') { this._renderRoom(); this._renderChat(); }
  }

  // ─────────────────────────────────────────────── cabecera
  _buildHeader() {
    this.hTitle = h('div.lb-title', 'MULTIJUGADOR');
    this.callsign = h('b');
    this.callChip = h('button.lb-chip.interactive', { type: 'button', title: 'Cambiar indicativo', onClick: () => { if (!this.net.active) this.show('identity'); } },
      h('span.lb-chip-k', 'INDICATIVO'), this.callsign, icon('edit'));
    this.srvDot = h('span.lb-dot');
    this.srvText = h('span', 'CONECTANDO…');
    const back = h('button.lb-back.interactive', { type: 'button', onClick: () => this._back() }, icon('back'), h('span', 'VOLVER'));
    return h('div.lb-head', back, h('div.lb-head-mid', h('div.lb-kicker', 'FRENTE DE ACERO · OPERACIONES CONJUNTAS'), this.hTitle),
      h('div.lb-head-right', h('div.lb-srv', this.srvDot, this.srvText), this.callChip));
  }

  _back() {
    if (this.modal && !this.modal.classList.contains('is-hidden')) { this._closeModal(); return; }
    if (this.view === 'room') { this._confirmLeave(); return; }
    if (this.view === 'identity' && this.net.name && NAME_RE.test(this.net.name)) { this.show('browser'); return; }
    this.close();
  }

  // ─────────────────────────────────────────────── identidad
  _buildIdentity() {
    this.nameInput = h('input.lb-input.lb-input-xl.interactive', { type: 'text', maxlength: '16', placeholder: 'Ej.: Halcón-6', autocomplete: 'off', spellcheck: 'false' });
    this.nameErr = h('div.lb-field-err');
    this.nameOk = btn('CONFIRMAR', { primary: true, onClick: () => this._saveName() });
    this.nameInput.addEventListener('input', () => this._validateName());
    this.nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') this._saveName(); });
    return h('div.lb-identity.is-hidden',
      h('div.lb-card.lb-id-card',
        h('div.lb-card-tag', 'ANTES DE ENTRAR EN COMBATE'),
        h('div.lb-id-title', 'Elige tu indicativo'),
        h('div.lb-id-text', 'Es el nombre que verán los demás jugadores en la sala, en el marcador y en las bajas. Puedes cambiarlo cuando quieras.'),
        field('INDICATIVO', this.nameInput, 'Entre 2 y 16 caracteres: letras, números, espacios, guion, punto o guion bajo.'),
        this.nameErr,
        h('div.lb-actions', this.nameOk)));
  }

  _validateName() {
    const v = this.nameInput.value.trim();
    const ok = NAME_RE.test(v);
    setText(this.nameErr, v.length === 0 ? '' : ok ? '' : v.length < 2 ? 'Demasiado corto.' : 'Usa solo letras, números, espacios y - . _');
    this.nameOk.disabled = !ok;
    return ok;
  }

  _saveName() {
    if (!this._validateName()) return;
    this.net.setName(this.nameInput.value.trim());
    this.show('browser');
  }

  // ─────────────────────────────────────────────── navegador
  _buildBrowser() {
    this.search = h('input.lb-input.interactive', { type: 'search', placeholder: 'Buscar sala o anfitrión…', autocomplete: 'off' });
    this.search.addEventListener('input', () => { this.filters.q = this.search.value.trim().toLowerCase(); this._renderList(); });
    const chk = (label, key) => {
      const b = h('button.lb-check.interactive', { type: 'button' }, h('span.lb-check-box', { html: I.check }), h('span', label));
      b.addEventListener('click', () => { this.filters[key] = !this.filters[key]; toggle(b, 'on', this.filters[key]); this._renderList(); });
      return b;
    };
    this.rows = h('div.lb-rows');
    this.empty = h('div.lb-empty', h('div.lb-empty-title', 'No hay salas abiertas'), h('div.lb-empty-text', 'Crea la primera y comparte el código con tus amigos.'),
      btn('CREAR SALA', { primary: true, onClick: () => this._openCreate() }));
    this.countLbl = h('span.lb-count');
    this.joinBtn = btn('UNIRSE', { primary: true, onClick: () => this._joinSelected() });
    this.joinBtn.disabled = true;
    return h('div.lb-browser.is-hidden',
      h('div.lb-toolbar',
        h('div.lb-search', icon('search'), this.search),
        chk('Ocultar llenas', 'hideFull'), chk('Ocultar privadas', 'hideLocked'),
        h('div.lb-spacer'),
        btn('UNIRSE POR CÓDIGO', { ghost: true, onClick: () => this._openCode() }),
        btn('CREAR SALA', { primary: true, onClick: () => this._openCreate() })),
      h('div.lb-table',
        h('div.lb-thead', h('span'), h('span', 'SALA'), h('span', 'MODO · MAPA'), h('span', 'JUGADORES'), h('span', 'ESTADO'), h('span', 'CÓDIGO')),
        this.rows, this.empty),
      h('div.lb-foot', this.countLbl, h('div.lb-spacer'), h('span.lb-foot-hint', 'Doble clic en una sala para entrar'), this.joinBtn));
  }

  _filtered() {
    const f = this.filters;
    return this.lobbies.filter((l) => {
      if (f.hideFull && l.players >= l.maxPlayers) return false;
      if (f.hideLocked && l.hasPassword) return false;
      if (f.q && !`${l.name} ${l.hostName} ${l.id}`.toLowerCase().includes(f.q)) return false;
      return true;
    });
  }

  _renderList() {
    if (this.view !== 'browser') return;
    const list = this._filtered();
    this.rows.textContent = '';
    for (const l of list) {
      const full = l.players >= l.maxPlayers;
      const pct = Math.min(100, (l.players / Math.max(1, l.maxPlayers)) * 100);
      const row = h(`div.lb-row.interactive${this.selected === l.id ? '.sel' : ''}${full ? '.full' : ''}`, { tabindex: '0' },
        h('span.lb-c-lock', l.hasPassword ? icon('lock') : null),
        h('span.lb-c-name', h('b', l.name), h('small', `Anfitrión: ${l.hostName || '—'}`)),
        h('span.lb-c-mode', h('b', modeName(l.mode)), h('small', `El Valle${l.bots ? ' · con bots' : ''}`)),
        h('span.lb-c-players', h('span.lb-bar', h('i', { style: { width: `${pct}%` } })), h('b', `${l.players}/${l.maxPlayers}`)),
        h(`span.lb-c-status.${l.status === 'playing' ? 'playing' : 'open'}`, l.status === 'playing' ? 'EN PARTIDA' : 'EN SALA'),
        h('span.lb-c-code', l.id));
      row.addEventListener('click', () => { this.selected = l.id; this._renderList(); });
      row.addEventListener('dblclick', () => { this.selected = l.id; this._joinSelected(); });
      row.addEventListener('keydown', (e) => { if (e.key === 'Enter') { this.selected = l.id; this._joinSelected(); } });
      this.rows.appendChild(row);
    }
    toggle(this.empty, 'is-hidden', list.length > 0);
    setText(this.countLbl, `${this.lobbies.length} ${this.lobbies.length === 1 ? 'sala' : 'salas'} · ${this.lobbies.reduce((a, l) => a + l.players, 0)} jugadores en línea`);
    const sel = this.lobbies.find((l) => l.id === this.selected);
    this.joinBtn.disabled = !sel || sel.players >= sel.maxPlayers;
  }

  _joinSelected() {
    const l = this.lobbies.find((x) => x.id === this.selected);
    if (!l) return;
    if (l.players >= l.maxPlayers) { this.toast('La sala está llena.', 'error'); return; }
    if (l.hasPassword) this._openPassword(l);
    else this._join(l.id, '');
  }

  async _join(id, password, onFail) {
    if (this._busy) return;
    this._busy = true;
    this._loading(`Entrando en la sala ${id}…`);
    try {
      await this.net.joinLobby(id, password);
      this._closeModal();
      this.show('room');
    } catch (err) {
      this._closeModal();
      if (onFail) onFail(err.message); else this.toast(err.message, 'error');
    } finally { this._busy = false; }
  }

  // ─────────────────────────────────────────────── modales
  _openModal(title, body, actions, opts = {}) {
    this.modal.textContent = '';
    const card = h('div.lb-modal', { role: 'dialog', 'aria-modal': 'true' },
      h('div.lb-modal-head', h('div.lb-modal-title', title), opts.noClose ? null : h('button.lb-x.interactive', { type: 'button', html: I.kick, onClick: () => this._closeModal(), 'aria-label': 'Cerrar' })),
      h('div.lb-modal-body', body),
      actions ? h('div.lb-modal-foot', actions) : null);
    this.modal.append(h('div.lb-modal-shade', { onClick: () => { if (!opts.noClose) this._closeModal(); } }), card);
    this.modal.classList.remove('is-hidden');
    const first = card.querySelector('input');
    if (first) setTimeout(() => first.focus(), 30);
    return card;
  }

  _closeModal() { this.modal.classList.add('is-hidden'); this.modal.textContent = ''; }

  _loading(text) {
    this._openModal('CONECTANDO', h('div.lb-loading', h('span.lb-spinner'), h('span', text)), null, { noClose: true });
  }

  _openCreate() {
    const name = h('input.lb-input.interactive', { type: 'text', maxlength: '32', value: `Sala de ${this.net.name}`.slice(0, 32) });
    const pass = h('input.lb-input.interactive', { type: 'password', maxlength: '32', placeholder: 'Opcional', autocomplete: 'new-password' });
    const eye = h('button.lb-eye.interactive', { type: 'button', html: I.eye, title: 'Mostrar contraseña', onClick: () => { pass.type = pass.type === 'password' ? 'text' : 'password'; } });
    let maxP = 8, bots = true, time = 'day', weather = 'clear', mode = 'conquista';
    const sizes = [2, 4, 6, 8, 12, 16].map((n) => {
      const b = h(`button.lb-seg.interactive${n === maxP ? '.on' : ''}`, { type: 'button' }, String(n));
      b.addEventListener('click', () => { maxP = n; sizes.forEach((x) => toggle(x, 'on', x === b)); });
      return b;
    });
    const botT = h('button.lb-toggle.on.interactive', { type: 'button' }, h('i'));
    botT.addEventListener('click', () => { bots = !bots; toggle(botT, 'on', bots); });
    const err = h('div.lb-field-err');
    const create = btn('CREAR SALA', { primary: true });
    const submit = async () => {
      const n = name.value.trim();
      if (n.length < 3) { setText(err, 'El nombre de la sala debe tener al menos 3 caracteres.'); return; }
      create.disabled = true;
      this._loading('Creando la sala…');
      try {
        await this.net.createLobby({ name: n, password: pass.value, maxPlayers: maxP, bots, time, weather, mode });
        this._closeModal();
        this.show('room');
      } catch (e) {
        this._closeModal();
        this.toast(e.message, 'error');
      }
    };
    create.addEventListener('click', submit);
    [name, pass].forEach((i) => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); }));
    this._openModal('CREAR SALA', h('div.lb-form',
      field('NOMBRE DE LA SALA', name),
      field('CONTRASEÑA', h('div.lb-pass', pass, eye), 'Déjala vacía para que cualquiera pueda entrar.'),
      h('div.lb-field', h('span.lb-field-label', 'JUGADORES MÁXIMOS'), h('div.lb-segs', ...sizes)),
      h('div.lb-row2',
        h('div.lb-field', h('span.lb-field-label', 'MODO'), segs(MODE_OPTS, mode, (v) => { mode = v; }, true)),
        h('div.lb-field', h('span.lb-field-label', 'MAPA'), h('div.lb-fixed', 'El Valle'))),
      h('div.lb-row2',
        h('div.lb-field', h('span.lb-field-label', 'HORA'), segs(ENV_TIME_OPTS, time, (v) => { time = v; }, true)),
        h('div.lb-field', h('span.lb-field-label', 'CLIMA'), segs(ENV_WEATHER_OPTS, weather, (v) => { weather = v; }, true))),
      h('div.lb-field.lb-inline', h('div', h('span.lb-field-label', 'BOTS'), h('span.lb-field-hint', 'Completan los equipos hasta el tamaño normal de partida.')), botT),
      err),
    [btn('CANCELAR', { ghost: true, onClick: () => this._closeModal() }), create]);
  }

  _openPassword(l) {
    const pass = h('input.lb-input.interactive', { type: 'password', maxlength: '32', autocomplete: 'off' });
    const err = h('div.lb-field-err');
    const go = () => this._join(l.id, pass.value, (msg) => { this._openPassword(l); setText(this.modal.querySelector('.lb-field-err'), msg); });
    pass.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    this._openModal('SALA PRIVADA', h('div.lb-form',
      h('div.lb-modal-text', h('span', 'La sala '), h('b', l.name), h('span', ' está protegida con contraseña.')),
      field('CONTRASEÑA', pass), err),
    [btn('CANCELAR', { ghost: true, onClick: () => this._closeModal() }), btn('ENTRAR', { primary: true, onClick: go })]);
  }

  _openCode() {
    const code = h('input.lb-input.lb-input-code.interactive', { type: 'text', maxlength: '6', placeholder: 'ABC123', autocomplete: 'off', spellcheck: 'false' });
    const err = h('div.lb-field-err');
    code.addEventListener('input', () => { code.value = code.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
    const go = async () => {
      const id = code.value.trim();
      if (id.length < 4) { setText(err, 'Introduce el código de 6 caracteres.'); return; }
      try {
        const info = await LobbyAPI.info(id);
        if (!info.exists) throw new Error('No existe ninguna sala con ese código.');
        if (info.players >= info.maxPlayers) throw new Error('La sala está llena.');
        if (info.hasPassword) this._openPassword({ id: info.id, name: info.name });
        else this._join(info.id, '');
      } catch (e) { setText(err, e.message.includes('404') || e.message.includes('No encontrado') ? 'No existe ninguna sala con ese código.' : e.message); }
    };
    code.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    this._openModal('UNIRSE POR CÓDIGO', h('div.lb-form', field('CÓDIGO DE LA SALA', code, 'Pídeselo al anfitrión: aparece en la parte superior de su sala.'), err),
      [btn('CANCELAR', { ghost: true, onClick: () => this._closeModal() }), btn('BUSCAR SALA', { primary: true, onClick: go })]);
  }

  _confirmLeave() {
    this._openModal('ABANDONAR LA SALA', h('div.lb-modal-text', '¿Seguro que quieres salir de la sala?'),
      [btn('QUEDARME', { ghost: true, onClick: () => this._closeModal() }), btn('SALIR', { danger: true, onClick: () => { this._closeModal(); this.net.leaveLobby(); this.show('browser'); } })]);
  }

  // ─────────────────────────────────────────────── sala
  _buildRoom() {
    this.rName = h('div.lb-room-name');
    this.rLock = icon('lock', 'lb-room-lock');
    this.rCode = h('b.lb-code');
    const copy = h('button.lb-copy.interactive', { type: 'button', title: 'Copiar código' }, icon('copy'), h('span', 'COPIAR'));
    copy.addEventListener('click', () => {
      const id = this.net.room?.id || '';
      navigator.clipboard?.writeText(id).then(() => this.toast(`Código ${id} copiado`, 'ok')).catch(() => this.toast(`Código: ${id}`, 'ok'));
    });
    this.rMeta = h('div.lb-room-meta');
    this.teamEls = {};
    const teamCol = (team) => {
      const cfg = this.ctx.config.teams[team];
      const list = h('div.lb-plist');
      const count = h('span.lb-tcount');
      const join = h('button.lb-tjoin.interactive', { type: 'button' }, icon('swap'), h('span', 'UNIRSE'));
      join.addEventListener('click', () => this.net.conn?.setTeam(team));
      this.teamEls[team] = { list, count, join };
      return h(`div.lb-team.${team}`, h('div.lb-team-head', h('span.lb-tdot'), h('b', cfg.name.toUpperCase()), count, join), list);
    };
    this.chatList = h('div.lb-chat-list');
    this.chatInput = h('input.lb-input.interactive', { type: 'text', maxlength: '160', placeholder: 'Escribe un mensaje… (Intro para enviar)' });
    this.chatInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && this.chatInput.value.trim()) { this.net.conn?.chat(this.chatInput.value.trim()); this.chatInput.value = ''; }
    });
    this.settingsBox = h('div.lb-settings');
    this.linkLbl = h('div.lb-link');
    this.readyBtn = btn('LISTO', { primary: true, icon: 'check', onClick: () => { const me = this.net.me; this.net.conn?.setReady(!me?.ready); } });
    this.startBtn = btn('INICIAR PARTIDA', { primary: true, onClick: () => this.net.startMatch() });
    this.readyInfo = h('div.lb-ready-info');
    return h('div.lb-room.is-hidden',
      h('div.lb-room-head',
        h('div', h('div.lb-room-title', this.rLock, this.rName), this.rMeta),
        h('div.lb-room-code', h('span', 'CÓDIGO DE LA SALA'), h('div', this.rCode, copy))),
      h('div.lb-room-grid',
        h('div.lb-teams', teamCol('blue'), teamCol('red')),
        h('div.lb-side',
          h('div.lb-card.lb-side-card', h('div.lb-card-tag', 'AJUSTES DE LA PARTIDA'), this.settingsBox),
          h('div.lb-card.lb-chat', h('div.lb-card-tag', 'CHAT DE LA SALA'), this.chatList, this.chatInput))),
      h('div.lb-room-foot', btn('ABANDONAR', { danger: true, onClick: () => this._confirmLeave() }), this.linkLbl, h('div.lb-spacer'), this.readyInfo, this.readyBtn, this.startBtn));
  }

  _renderRoom() {
    const room = this.net.room;
    if (!room || this.view !== 'room') return;
    const isHost = this.net.isHost;
    setText(this.rName, room.name || '');
    toggle(this.rLock, 'is-hidden', !room.hasPassword);
    setText(this.rCode, room.id);
    this.rMeta.textContent = '';
    this.rMeta.append(h('span', 'CONQUISTA'), h('i', '·'), h('span', 'EL VALLE'), h('i', '·'), h('span', `${room.members.length}/${room.maxPlayers} JUGADORES`),
      h('i', '·'), h('span', room.bots ? 'CON BOTS' : 'SIN BOTS'), ...(room.status === 'playing' ? [h('span.lb-live', 'PARTIDA EN CURSO')] : []));
    const cap = Math.ceil(room.maxPlayers / 2);
    for (const team of ['blue', 'red']) {
      const els = this.teamEls[team];
      const mem = room.members.filter((m) => m.team === team);
      els.list.textContent = '';
      for (const m of mem) {
        const me = m.id === this.net.you;
        const link = m.host ? 'ANFITRIÓN' : m.link === 'p2p' ? 'P2P' : m.link === 'relay' ? 'RELÉ' : '';
        const row = h(`div.lb-p${me ? '.me' : ''}${m.ready || m.host ? '.ready' : ''}`,
          h('span.lb-p-crown', m.host ? icon('crown') : null),
          h('span.lb-p-name', m.name, me ? h('em', 'TÚ') : null),
          h('span.lb-p-link', link),
          h('span.lb-p-ping', m.ping ? `${m.ping} ms` : ''),
          h('span.lb-p-ready', m.host ? '' : m.ready ? 'LISTO' : 'ESPERANDO'),
          isHost && !me ? h('button.lb-p-kick.interactive', { type: 'button', title: `Expulsar a ${m.name}`, html: I.kick, onClick: () => this.net.conn?.kick(m.id) }) : h('span'));
        els.list.appendChild(row);
      }
      for (let i = mem.length; i < cap; i++) els.list.appendChild(h('div.lb-p.slot', h('span'), h('span.lb-p-name', room.bots ? 'Bot (IA)' : 'Plaza libre'), h('span'), h('span'), h('span'), h('span')));
      setText(els.count, `${mem.length}/${cap}`);
      const mine = this.net.me?.team === team;
      toggle(els.join, 'is-hidden', mine || mem.length >= cap || room.status === 'playing');
    }
    // Ajustes
    this.settingsBox.textContent = '';
    const row = (k, v) => h('div.lb-set', h('span', k), v);
    if (isHost && room.status === 'lobby') {
      const bt = h(`button.lb-toggle.interactive${room.bots ? '.on' : ''}`, { type: 'button' }, h('i'));
      bt.addEventListener('click', () => this.net.conn?.settings({ bots: !room.bots }));
      const sel = h('div.lb-segs.small', ...[2, 4, 6, 8, 12, 16].map((n) => {
        const b = h(`button.lb-seg.interactive${n === room.maxPlayers ? '.on' : ''}`, { type: 'button', disabled: n < room.members.length ? true : null }, String(n));
        b.addEventListener('click', () => this.net.conn?.settings({ maxPlayers: n }));
        return b;
      }));
      const tSel = segs(ENV_TIME_OPTS, room.time || 'day', (v) => this.net.conn?.settings({ time: v }), true);
      const wSel = segs(ENV_WEATHER_OPTS, room.weather || 'clear', (v) => this.net.conn?.settings({ weather: v }), true);
      const mSel = segs(MODE_OPTS, room.mode === 'avance' ? 'avance' : 'conquista', (v) => this.net.conn?.settings({ mode: v }), true);
      this.settingsBox.append(h('div.lb-set.col', h('span', 'Modo'), mSel), row('Mapa', h('b', 'El Valle')), row('Bots', bt), h('div.lb-set.col', h('span', 'Jugadores máximos'), sel),
        h('div.lb-set.col', h('span', 'Hora'), tSel), h('div.lb-set.col', h('span', 'Clima'), wSel));
    } else {
      this.settingsBox.append(row('Modo', h('b', modeName(room.mode))), row('Mapa', h('b', 'El Valle')), row('Bots', h('b', room.bots ? 'Sí' : 'No')), row('Jugadores máximos', h('b', String(room.maxPlayers))),
        row('Hora', h('b', envName(ENV_TIME_OPTS, room.time))), row('Clima', h('b', envName(ENV_WEATHER_OPTS, room.weather))));
    }
    // Pie
    const me = this.net.me;
    const others = room.members.filter((m) => !m.host);
    const ready = others.filter((m) => m.ready).length;
    toggle(this.readyBtn, 'is-hidden', isHost || room.status === 'playing');
    toggle(this.readyBtn, 'primary', !me?.ready);
    setText(this.readyBtn.querySelector('span:last-child'), me?.ready ? 'NO ESTOY LISTO' : 'LISTO');
    toggle(this.startBtn, 'is-hidden', !isHost);
    this.startBtn.disabled = room.status === 'playing';
    setText(this.readyInfo, others.length ? `${ready}/${others.length} LISTOS` : isHost ? 'PUEDES EMPEZAR SOLO O ESPERAR A MÁS JUGADORES' : '');
    toggle(this.readyInfo, 'warn', isHost && others.length > 0 && ready < others.length);
    if (room.status === 'playing' && !this.net.inMatch && !isHost) setText(this.readyInfo, 'PARTIDA EN CURSO · ENTRARÁS EN UN MOMENTO');
    this._renderLink();
  }

  _renderLink() {
    if (this.view !== 'room' || !this.net.active) return;
    const s = this.net.isHost ? 'host' : this.net.link?.summary();
    const ping = this.net.conn?.ping || 0;
    const txt = s === 'host' ? 'ERES EL ANFITRIÓN · TU EQUIPO SIMULA LA PARTIDA'
      : s === 'p2p' ? 'CONEXIÓN DIRECTA (P2P) CON EL ANFITRIÓN'
        : s === 'relay' ? 'CONEXIÓN RETRANSMITIDA (NAT ESTRICTO)' : 'ESTABLECIENDO CONEXIÓN CON EL ANFITRIÓN…';
    this.linkLbl.textContent = '';
    this.linkLbl.append(h(`span.lb-dot.${s === 'relay' ? 'warn' : s === 'connecting' ? 'wait' : 'on'}`), h('span', txt), h('span.lb-ping', `${ping} ms`));
  }

  _renderChat() {
    this.chatList.textContent = '';
    for (const m of this.net.chatLog) this._addChat(m, false);
  }

  _addChat(m, live = true) {
    if (!m || !this.chatList) return;
    const t = new Date(m.ts || Date.now());
    const hh = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
    const row = m.system
      ? h('div.lb-msg.sys', h('span.lb-msg-t', hh), h('span', m.text))
      : h('div.lb-msg', h('span.lb-msg-t', hh), h(`b.${m.team || 'blue'}`, m.name), h('span', m.text));
    this.chatList.appendChild(row);
    while (this.chatList.children.length > 80) this.chatList.firstChild.remove();
    this.chatList.scrollTop = this.chatList.scrollHeight;
    if (live && !m.system && this.ctx.systems.audio) this.ctx.systems.audio.play?.('uiHover');
  }

  // ─────────────────────────────────────────────── avisos
  toast(text, kind = 'info') {
    const t = h(`div.lb-toast.${kind}`, h('span', text));
    this.toastBox.appendChild(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, 4200);
  }
}
