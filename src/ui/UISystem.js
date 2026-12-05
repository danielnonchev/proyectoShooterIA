// UISystem — capa DOM sobre el juego (#ui-root): menús, HUD, despliegue, tabla y fin de partida.
// API pública: startMatch(), openOptions(fromEl), openControls(fromEl), setScreen(mode), hud, update(dt)
import './hud.css';
import { h } from './dom.js';
import { MapData } from './Minimap.js';
import { Hud } from './Hud.js';
import { DeployScreen } from './Deploy.js';
import { Scoreboard } from './Scoreboard.js';
import { MainMenu, PauseMenu, EndScreen, OptionsPanel, ControlsPanel } from './Menus.js';
import { LobbyUI } from './Lobby.js';

export default class UISystem {
  constructor(ctx) {
    this.ctx = ctx;
    this.mode = null;
    this.hud = null;
  }

  async init() {
    const { ctx } = this;
    const { bus } = ctx;
    this.root = document.getElementById('ui-root') || document.body.appendChild(h('div#ui-root'));
    this.root.classList.add('fda-ui');
    this.root.textContent = '';

    this.mapData = new MapData(ctx);
    this.hud = new Hud(ctx, this.mapData);
    this.deploy = new DeployScreen(ctx, this.mapData);
    this.scoreboard = new Scoreboard(ctx);
    this.mainMenu = new MainMenu(ctx, this);
    this.pause = new PauseMenu(ctx, this);
    this.end = new EndScreen(ctx, this);
    this.options = new OptionsPanel(ctx, this);
    this.controls = new ControlsPanel();
    this.vignette = h('div.ui-vignette');
    this.lobby = ctx.net ? new LobbyUI(ctx, this) : null;

    this.root.append(this.vignette, this.hud.el, this.deploy.el, this.scoreboard.el,
      this.mainMenu.el, this.pause.el, this.end.el, this.options.el, this.controls.el);
    if (this.lobby) this.root.appendChild(this.lobby.el);

    bus.on('game:mode', ({ mode }) => this.setScreen(mode));
    bus.on('game:ready', () => this.setScreen(ctx.state.mode));
    bus.on('player:death', () => { if (ctx.state.mode === 'playing') this.deploy.onDeath(); });
    bus.on('entity:killed', ({ victim } = {}) => {
      if (victim && victim.isPlayer && ctx.state.mode === 'playing' && !this.deploy.active) this.deploy.onDeath();
    });
    bus.on('game:respawnReady', () => this.deploy.openMap());
    bus.on('player:spawn', () => this.deploy.hide());
    bus.on('game:matchStart', () => this.deploy.hide());
    // GameSystem cambia a 'ended' antes de emitir matchEnd: refrescamos la pantalla con los datos correctos.
    bus.on('game:matchEnd', (e) => {
      this.deploy.hide();
      this._endData = e;
      if (this.mode === 'ended') this.end.show(true, e);
    });
    bus.on('resize', () => this.hud.resize());

    // Esc con un panel abierto lo cierra (el puntero ya está libre en menús).
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Escape') return;
      if (this.lobby?.isOpen && !this.options.isOpen && !this.controls.isOpen) { this.lobby._back(); return; }
      if (this.options.isOpen) this.options.close();
      else if (this.controls.isOpen) this.controls.close();
    });

    this.setScreen(ctx.state.mode);
  }

  /** Inicia (o reinicia) la partida. Debe llamarse desde un clic (bloqueo del puntero). */
  startMatch() {
    this.options.isOpen && this.options.close();
    this.controls.isOpen && this.controls.close();
    this.ctx.systems.game.startMatch();
  }

  /** Pantalla de multijugador (salas). */
  openLobby() {
    if (!this.lobby) return;
    this.options.isOpen && this.options.close();
    this.controls.isOpen && this.controls.close();
    this.mainMenu.show(false);
    this.lobby.open();
  }

  onLobbyClosed() {
    if (this.ctx.state.mode === 'menu') this.mainMenu.show(true);
  }

  openOptions(fromEl) {
    this.controls.isOpen && this.controls.close();
    fromEl?.classList.add('is-dimmed');
    this.options.open(() => fromEl?.classList.remove('is-dimmed'));
  }

  openControls(fromEl) {
    this.options.isOpen && this.options.close();
    fromEl?.classList.add('is-dimmed');
    this.controls.open(() => fromEl?.classList.remove('is-dimmed'));
  }

  setScreen(mode) {
    if (mode === this.mode) return;
    this.mode = mode;
    this.root.dataset.mode = mode;
    const inGame = mode === 'playing' || mode === 'paused';
    // Volviendo de una partida en línea: se regresa a la sala, no al menú principal.
    const netRoom = mode === 'menu' && this.ctx.net?.active;
    if (netRoom && this.lobby && !this.lobby.isOpen) this.lobby.open();
    if (mode === 'playing' && this.lobby?.isOpen) this.lobby.close(true);
    this.mainMenu.show(mode === 'menu' && !this.lobby?.isOpen);
    this.pause.show(mode === 'paused');
    this.end.show(mode === 'ended', this._endData);
    this.hud.setVisible(inGame);
    if (!inGame) { this.deploy.hide(); this.scoreboard.setVisible(false); }
    if (mode !== 'menu' && mode !== 'paused') {
      if (this.options.isOpen) this.options.close();
      if (this.controls.isOpen) this.controls.close();
    }
    if (mode === 'menu') this.mainMenu.el.classList.remove('is-dimmed');
  }

  update(dt) {
    const mode = this.ctx.state.mode;
    if (mode === 'playing' || mode === 'paused') {
      if (mode === 'playing') this.hud.update(dt);
      this.deploy.update(dt);
      const tab = this.ctx.input.isDown('Tab');
      this.scoreboard.setVisible(tab);
      this.scoreboard.update(dt);
    }
  }
}
