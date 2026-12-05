// Rachas del jugador local (bajas seguidas sin morir) y apoyo de escuadra.
//   3 bajas → RECONOCIMIENTO AÉREO: todos los enemigos aparecen en el minimapa de tu equipo 15 s.
//   6 bajas → ARTILLERÍA: prismáticos (X) para marcar un punto; 9 obuses caen sobre él.
// Las recompensas se guardan hasta usarlas (X), también tras morir.
import * as THREE from 'three';

export const STREAKS = [
  { id: 'recon', kills: 3, name: 'Reconocimiento aéreo', short: 'RECON' },
  { id: 'artillery', kills: 6, name: 'Artillería de apoyo', short: 'ARTILLERÍA' },
];

const _dir = new THREE.Vector3();

export class Streaks {
  constructor(ctx, game) {
    this.ctx = ctx;
    this.game = game;
    this.count = 0;              // bajas seguidas
    this.rewards = [];           // ids disponibles
    this.binoculars = false;
    this.aimPoint = null;        // punto marcado con los prismáticos (para el HUD)
    const { bus } = ctx;
    bus.on('game:matchStart', () => { this.count = 0; this.rewards.length = 0; this._exitBinoculars(); });
    bus.on('entity:killed', (e) => this._onKilled(e));
    bus.on('game:mode', ({ mode }) => { if (mode !== 'playing' && mode !== 'paused') this._exitBinoculars(); });
  }

  _onKilled(e) {
    if (!e || !e.victim || !this.game.matchActive) return;
    const pe = this.ctx.systems.player?.entity;
    if (e.victim === pe) { this.count = 0; this._exitBinoculars(); return; }
    if (e.killer !== pe || e.victim.team === pe.team) return;
    this.count++;
    for (const s of STREAKS) {
      if (this.count === s.kills) {
        this.rewards.push(s.id);
        this.ctx.bus.emit('streak:earned', { id: s.id, name: s.name, kills: s.kills });
      }
    }
  }

  /** Siguiente recompensa disponible / progreso hacia la próxima (HUD). */
  getState() {
    const next = STREAKS.find((s) => s.kills > this.count) || null;
    return { count: this.count, rewards: this.rewards.slice(), next, binoculars: this.binoculars };
  }

  use() {
    const id = this.rewards[0];
    if (!id) return;
    if (id === 'recon') { this.rewards.shift(); this._recon(); }
    else if (id === 'artillery') { if (this.binoculars) this._exitBinoculars(); else this._enterBinoculars(); }
  }

  _recon() {
    const pe = this.ctx.systems.player.entity;
    let n = 0;
    for (const o of this.ctx.entities.list) {
      if (!o.alive || !o.team || o.team === pe.team) continue;
      this.ctx.bus.emit('spot:mark', { target: o, team: pe.team, time: 15, by: pe });
      n++;
    }
    this.ctx.bus.emit('streak:used', { id: 'recon', count: n });
    this.game._score(pe, 50, '+50 RECONOCIMIENTO AÉREO');
  }

  _enterBinoculars() {
    if (!this.ctx.systems.player.entity.alive) return;
    this.binoculars = true;
    this.ctx.state.weaponsLocked = true;
    this.ctx.bus.emit('player:ads', { active: true, zoom: 4, scope: false, binoculars: true });
    this.ctx.bus.emit('streak:binoculars', { on: true });
  }

  _exitBinoculars() {
    if (!this.binoculars) return;
    this.binoculars = false;
    this.aimPoint = null;
    this.ctx.state.weaponsLocked = false;
    this.ctx.bus.emit('player:ads', { active: false, zoom: 1, scope: false });
    this.ctx.bus.emit('streak:binoculars', { on: false });
  }

  _aim() {
    const { camera, physics } = this.ctx;
    _dir.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
    const hit = physics.raycast(camera.position, _dir, 700, { entities: false });
    return hit ? hit.point.clone() : null;
  }

  update(dt, live) {
    const { input, state } = this.ctx;
    const pe = this.ctx.systems.player.entity;
    if (!live) return;
    if (this.binoculars && !pe.alive) { this._exitBinoculars(); return; }
    if (state.mode !== 'playing') return;
    if (input.pressed('KeyX') && pe.alive) this.use();
    if (!this.binoculars) return;
    this.aimPoint = this._aim();
    if (input.mousePressed(2) || input.pressed('Escape')) { this._exitBinoculars(); return; }
    if (input.mousePressed(0) && this.aimPoint) {
      const p = this.aimPoint;
      this.rewards.shift();
      this._exitBinoculars();
      const net = this.ctx.net;
      if (net?.isClient) net.requestStrike(p);
      else this.game.artillery.callStrike(p, pe);
      this.ctx.bus.emit('streak:used', { id: 'artillery', position: p });
      this.game._score(pe, 50, '+50 ARTILLERÍA SOLICITADA');
    }
  }
}
