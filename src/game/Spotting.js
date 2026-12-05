// Marcado de enemigos para todos (clic central o H):
//  - Con un enemigo cerca de la mira y a la vista: lo marca para todo el equipo unos segundos
//    (minimapa + rombo en pantalla). Si un compañero lo abate mientras está marcado, quien lo marcó
//    gana una asistencia de marcado.
//  - Sin enemigo y apuntando a una bandera: si eres líder de escuadra, la ordenas como objetivo
//    (volver a marcarla retira la orden).
// El francotirador conserva su marcado largo (herramienta T, Support.js).
import * as THREE from 'three';

const SPOT_TIME = 7;          // s que dura una marca normal
const COOLDOWN = 1.2;         // s entre marcas
const CONE = 0.06;            // rad (~3,4°) alrededor de la mira
const FLAG_CONE = 0.14;       // rad para elegir bandera
const RANGE = 350;
const SPOT_ASSIST = 25;

const _d = new THREE.Vector3();
const _v = new THREE.Vector3();
const _t = new THREE.Vector3();

export class Spotting {
  constructor(ctx, game) {
    this.ctx = ctx;
    this.game = game;
    this.cd = 0;
    this.marks = new Map();   // víctima → {by, until}
    const { bus } = ctx;
    bus.on('spot:mark', (e) => {
      if (!e?.target) return;
      const by = e.by || null;
      const until = this.game.matchTime + (e.time || SPOT_TIME);
      const cur = this.marks.get(e.target);
      if (!cur || cur.until < until || (by && !cur.by)) this.marks.set(e.target, { by: by || cur?.by || null, until });
    });
    bus.on('entity:killed', (e) => this._onKilled(e));
    bus.on('game:matchStart', () => { this.marks.clear(); this.cd = 0; });
  }

  _onKilled(e) {
    const v = e?.victim;
    if (!v) return;
    const m = this.marks.get(v);
    this.marks.delete(v);
    if (!m || !m.by || this.ctx.net?.isClient || !this.game.matchActive) return;
    if (m.until < this.game.matchTime || m.by === e.killer || m.by.team === v.team) return;
    if (!e.killer || e.killer.team !== m.by.team) return;
    this.game._score(m.by, SPOT_ASSIST, `+${SPOT_ASSIST} ASISTENCIA DE MARCADO`);
  }

  update(dt) {
    this.cd = Math.max(0, this.cd - dt);
    const { input, state } = this.ctx;
    if (state.mode !== 'playing') return;
    const pe = this.ctx.systems.player?.entity;
    if (!pe?.alive) return;
    if (!(input.mousePressed(1) || input.pressed('KeyH'))) return;
    if (this.cd > 0) return;
    this.cd = COOLDOWN;
    const target = this._findEnemy(pe);
    if (target) {
      this.ctx.bus.emit('spot:mark', { target, team: pe.team, time: SPOT_TIME, by: pe });
      this.ctx.bus.emit('spot:local', { target });
      this.ctx.systems.audio?.play?.('switch', { volume: 0.5 });
      return;
    }
    this._orderFlag(pe);
  }

  _findEnemy(pe) {
    const { camera, entities, physics } = this.ctx;
    const dir = _d.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
    const eye = camera.position;
    let best = null, bestScore = Infinity;
    for (const o of entities.list) {
      if (!o.alive || !o.team || o.team === pe.team || o === pe) continue;
      _v.set(o.position.x, o.position.y + (o.height || 1.7) * 0.6, o.position.z).sub(eye);
      const dist = _v.length();
      if (dist > RANGE || dist < 1) continue;
      const ang = Math.acos(Math.min(1, _v.dot(dir) / dist));
      // a distancia el cono se ensancha un poco (los soldados se ven pequeños)
      if (ang > CONE + Math.min(0.03, dist * 0.0001)) continue;
      const score = ang * 50 + dist * 0.01;
      if (score >= bestScore) continue;
      _t.copy(_v).add(eye);
      if (!physics.lineOfSight(eye, _t)) continue;
      best = o; bestScore = score;
    }
    return best;
  }

  _orderFlag(pe) {
    const squads = this.game.squads;
    if (!squads.isLeader(pe)) return;
    const { camera } = this.ctx;
    const dir = _d.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
    let best = null, bestAng = FLAG_CONE;
    for (const f of this.game.getFlags()) {
      _v.copy(f.position).sub(camera.position);
      _v.y += 4;
      const dist = _v.length();
      if (dist < 1) continue;
      const ang = Math.acos(Math.min(1, _v.dot(dir) / dist));
      if (ang < bestAng) { bestAng = ang; best = f; }
    }
    if (!best) return;
    const sq = pe.squad;
    squads.requestOrder(sq.order === best.id ? null : best.id);
    this.ctx.systems.audio?.play?.('switch', { volume: 0.6 });
  }
}
