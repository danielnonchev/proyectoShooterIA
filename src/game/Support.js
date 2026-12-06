// Herramientas de clase del jugador local y objetos desplegables.
//   T : herramienta de la clase (humo · bolsa médica · caja de munición · mina antitanque · marcar enemigo)
//   F : (mantener) reanimar a un aliado caído — solo médicos
// Las bolsas y cajas curan / reabastecen a los aliados cercanos. En multijugador cada equipo aplica el
// efecto a su propio soldado (y el anfitrión a sus bots); la colocación viaja por red ('X').
// Minas antitanque (Ingeniero): máximo MAX_AT_MINES por jugador; solo las pisa un vehículo con ocupantes
// enemigos. Detona quien tiene la autoridad del vehículo (su conductor, o el anfitrión) y lo avisa con 'Vm'.
import * as THREE from 'three';
import { getClass, REVIVE_WINDOW, REVIVE_TIME, REVIVE_RANGE, MAX_AT_MINES } from './Classes.js';

const ITEM_LIFE = 40;
const MINE_LIFE = 300;          // las minas duran mucho más que bolsas y cajas
const MINE = { damage: 90, radius: 4.5, vehicle: 420 };
const ITEM_RADIUS = 4.5;
const HEAL_RATE = 9;           // vida / s junto a una bolsa médica
const _v = new THREE.Vector3();
const _d = new THREE.Vector3();

let _mats = null;
function mats() {
  if (_mats) return _mats;
  _mats = {
    olive: new THREE.MeshStandardMaterial({ color: 0x4a5a32, roughness: 0.8, metalness: 0.15 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x23281c, roughness: 0.7, metalness: 0.3 }),
    brass: new THREE.MeshStandardMaterial({ color: 0xb89545, roughness: 0.4, metalness: 0.8 }),
    white: new THREE.MeshStandardMaterial({ color: 0xd8d6cc, roughness: 0.85 }),
    red: new THREE.MeshStandardMaterial({ color: 0xb3221c, roughness: 0.7 }),
  };
  return _mats;
}

let _mineGeo = null;
function mineGeo() { return _mineGeo || (_mineGeo = new THREE.CylinderGeometry(0.17, 0.19, 0.09, 16)); }

function buildItem(kind) {
  const M = mats();
  const g = new THREE.Group();
  const box = (w, h, d, m, x = 0, y = 0, z = 0) => {
    const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    o.position.set(x, y, z); o.castShadow = true; o.receiveShadow = true; g.add(o); return o;
  };
  if (kind === 'atmine') {
    // Mina circular aplanada con placa de presión y asa
    const o = new THREE.Mesh(mineGeo(), M.olive); o.position.y = 0.045; o.castShadow = true; o.receiveShadow = true; g.add(o);
    box(0.16, 0.025, 0.16, M.dark, 0, 0.1, 0);
    box(0.05, 0.02, 0.05, M.brass, 0, 0.118, 0);
    return g;
  }
  if (kind === 'ammo') {
    box(0.62, 0.34, 0.38, M.olive, 0, 0.17, 0);
    box(0.64, 0.05, 0.4, M.dark, 0, 0.345, 0);
    box(0.1, 0.06, 0.04, M.dark, 0, 0.39, 0);
    for (let i = 0; i < 4; i++) box(0.04, 0.12, 0.04, M.brass, -0.18 + i * 0.12, 0.43, 0.1);
  } else {
    box(0.5, 0.26, 0.3, M.white, 0, 0.13, 0);
    box(0.24, 0.012, 0.07, M.red, 0, 0.266, 0);
    box(0.07, 0.012, 0.24, M.red, 0, 0.266, 0);
    box(0.3, 0.04, 0.04, M.dark, 0, 0.3, 0);
  }
  return g;
}

export class Support {
  constructor(ctx, game) {
    this.ctx = ctx;
    this.game = game;
    this.items = [];             // {kind, pos, team, until, mesh, owner}
    this.cdLeft = 0;
    this.reviveTarget = null;
    this.reviveProgress = 0;
    this._grenT = 0;
    ctx.bus.on('game:matchStart', () => this.clear());
    ctx.bus.on('player:spawn', () => { this.reviveTarget = null; this.reviveProgress = 0; });
  }

  get cls() { return getClass(this.game.playerClass); }

  clear() {
    for (const it of this.items) it.mesh.removeFromParent();
    this.items.length = 0;
    this.cdLeft = 0;
    this.reviveTarget = null; this.reviveProgress = 0;
  }

  /** Estado para el HUD. */
  getGadgetState() {
    const c = this.cls;
    let name = c.gadgetName;
    if (c.gadget === 'atmine') name = `${name} · ${this._myMines().length}/${MAX_AT_MINES}`;
    return { name, cls: c.id, ready: this.cdLeft <= 0, cdLeft: Math.max(0, this.cdLeft), cd: c.gadgetCd };
  }

  _myMines() {
    const pe = this.ctx.systems.player?.entity;
    return this.items.filter((it) => it.kind === 'atmine' && it.owner === pe);
  }

  /** Coloca una mina delante del jugador; con el máximo puesto se retira la más antigua. */
  _placeMine(pe) {
    const mine = this._myMines();
    if (mine.length >= MAX_AT_MINES) this._removeItem(mine[0]);
    return this.placeItem('atmine', this._groundPoint(_v), pe.team, pe);
  }

  _removeItem(it) {
    const i = this.items.indexOf(it);
    if (i >= 0) this.items.splice(i, 1);
    it.mesh.removeFromParent();
  }

  // ───────────────────────── Minas antitanque ─────────────────────────
  /** ¿Pisa algún vehículo enemigo esta mina? Solo comprueban los vehículos de los que somos autoridad. */
  _checkMine(it, veh) {
    for (const v of veh.list) {
      if (!v.alive || !veh.isAuthority(v)) continue;
      const occ = veh.occupantTeam(v);
      if (!occ || occ === it.team) continue;
      const dx = it.pos.x - v.pos.x, dz = it.pos.z - v.pos.z;
      if (dx * dx + dz * dz > 16) continue;
      if (Math.abs(it.pos.y - v.pos.y) > 1.6) continue;
      const c = Math.cos(v.yaw), sn = Math.sin(v.yaw);
      const lx = dx * c - dz * sn, lz = dx * sn + dz * c;
      if (Math.abs(lx) > v.T.wid / 2 + 0.15 || Math.abs(lz) > v.T.len / 2 + 0.15) continue;
      this.detonateMine(it, v, false);
      return true;
    }
    return false;
  }

  /** Explosión de una mina (local: con daño; remote: solo visual). Devuelve true si existía. */
  detonateMine(it, v = null, remote = false) {
    this._removeItem(it);
    const p = it.pos.clone(); p.y += 0.3;
    this.ctx.bus.emit('explosion', {
      position: p, radius: MINE.radius, damage: remote ? 0 : MINE.damage, source: it.owner || null, team: it.team,
      weapon: 'Mina antitanque', size: 'large', replica: remote, atMine: true, vehicleDamage: MINE.vehicle,
      directVehicle: v ? v.id : null,
    });
    if (!remote) this.game.vehicles?.netMine?.(it.pos);
    return true;
  }

  /** Réplica de red: detona la mina más cercana a p (si la tenemos). */
  detonateMineAt(p) {
    let best = null, bd = 2.25;
    for (const it of this.items) {
      if (it.kind !== 'atmine') continue;
      const d = it.pos.distanceToSquared(p);
      if (d < bd) { bd = d; best = it; }
    }
    if (best) this.detonateMine(best, null, true);
    else this.ctx.bus.emit('explosion', { position: p.clone().setY(p.y + 0.3), radius: MINE.radius, damage: 0, size: 'large', replica: true, atMine: true });
  }

  // ───────────────────────── Objetos desplegables ─────────────────────────
  placeItem(kind, pos, team, owner = null, remote = false) {
    const mesh = buildItem(kind);
    mesh.position.copy(pos);
    mesh.rotation.y = Math.random() * Math.PI * 2;
    this.ctx.scene.add(mesh);
    const it = { kind, pos: pos.clone(), team, until: this.game.matchTime + (kind === 'atmine' ? MINE_LIFE : ITEM_LIFE), mesh, owner };
    this.items.push(it);
    if (this.items.length > 40) { const old = this.items.shift(); old.mesh.removeFromParent(); }
    if (!remote) this.ctx.bus.emit('support:item', { kind, position: pos.clone(), team, owner });
    this.ctx.bus.emit('support:placed', { kind, position: pos.clone(), team });
    return it;
  }

  _groundPoint(out) {
    const pl = this.ctx.systems.player;
    const e = pl.entity;
    out.set(e.position.x - Math.sin(pl.yaw) * 0.9, e.position.y + 0.6, e.position.z - Math.cos(pl.yaw) * 0.9);
    const { physics } = this.ctx;
    try { out.y = physics.getGroundHeight(out.x, out.z, out.y + 0.4, 0.2); } catch { out.y = e.position.y; }
    return out;
  }

  // ───────────────────────── Herramienta (T) ─────────────────────────
  useGadget() {
    const c = this.cls;
    const { systems } = this.ctx;
    const pe = systems.player.entity;
    if (this.cdLeft > 0 || !pe.alive) return false;
    let ok = false;
    switch (c.gadget) {
      case 'smoke': ok = this._throwSmoke(); break;
      case 'medkit': ok = !!this.placeItem('med', this._groundPoint(_v), pe.team, pe); break;
      case 'ammo': ok = !!this.placeItem('ammo', this._groundPoint(_v), pe.team, pe); break;
      case 'atmine': ok = !!this._placeMine(pe); break;
      case 'spot': ok = this._spot(); break;
      default: break;
    }
    if (ok) this.cdLeft = c.gadgetCd;
    else if (c.gadget === 'spot') this.cdLeft = 0.6;
    this.ctx.bus.emit('support:gadget', { kind: c.gadget, ok });
    return ok;
  }

  _throwSmoke() {
    const { systems, camera } = this.ctx;
    const pl = systems.player, pe = pl.entity;
    const dir = _d.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
    const origin = camera.position.clone().addScaledVector(dir, 0.5);
    origin.y -= 0.15;
    const vel = dir.clone().multiplyScalar(15).add(new THREE.Vector3(0, 3.2, 0)).add(pe.velocity.clone().multiplyScalar(0.6));
    systems.weapons.throwGrenade({ origin, velocity: vel, owner: pe, team: pe.team, fuse: 1.6, damage: 0, smoke: true });
    return true;
  }

  /** Marca al enemigo más cercano a la mira (cono de ~4°) con línea de visión. */
  _spot() {
    const { camera, entities, physics } = this.ctx;
    const pe = this.ctx.systems.player.entity;
    const dir = _d.set(0, 0, -1).applyQuaternion(camera.quaternion).normalize();
    const eye = camera.position;
    let best = null, bestScore = Infinity;
    for (const o of entities.list) {
      if (!o.alive || !o.team || o.team === pe.team || o === pe) continue;
      _v.set(o.position.x, o.position.y + (o.height || 1.7) * 0.6, o.position.z).sub(eye);
      const dist = _v.length();
      if (dist > 450 || dist < 1) continue;
      const ang = Math.acos(Math.min(1, _v.dot(dir) / dist));
      if (ang > 0.07) continue;
      const score = ang * 50 + dist * 0.01;
      if (score >= bestScore) continue;
      const target = _v.clone().add(eye);
      if (!physics.lineOfSight(eye, target)) continue;
      best = o; bestScore = score;
    }
    if (!best) return false;
    this.ctx.bus.emit('spot:mark', { target: best, team: pe.team, time: 12, by: pe });
    this.game._score(pe, 10, '+10 ENEMIGO MARCADO');
    return true;
  }

  // ───────────────────────── Reanimar (F) ─────────────────────────
  _findDeadAlly() {
    const pe = this.ctx.systems.player.entity;
    const now = this.game.matchTime;
    let best = null, bd = REVIVE_RANGE * REVIVE_RANGE;
    for (const o of this.ctx.entities.list) {
      if (o.alive || o === pe || o.team !== pe.team || now - (o.diedAt ?? -1e9) > REVIVE_WINDOW) continue;
      const dx = o.position.x - pe.position.x, dz = o.position.z - pe.position.z;
      const d = dx * dx + dz * dz;
      if (d < bd && Math.abs(o.position.y - pe.position.y) < 2) { bd = d; best = o; }
    }
    return best;
  }

  /** Aliado caído al alcance para mostrar el aviso "Mantén F". */
  get reviveHint() {
    if (!this.cls.revive || !this.ctx.systems.player.entity.alive) return null;
    return this.reviveTarget || this._hintCache || null;
  }

  // ───────────────────────── Bucle ─────────────────────────
  update(dt, live) {
    const { input, systems } = this.ctx;
    const pe = systems.player.entity;
    const now = this.game.matchTime;
    if (this.cdLeft > 0) this.cdLeft -= dt;
    const canAct = live && this.ctx.state.mode === 'playing' && pe.alive && !this.ctx.state.weaponsLocked && !this.game.vehicles?.near;

    if (canAct && input.pressed('KeyT')) this.useGadget();

    // Reanimar
    this._hintAcc = (this._hintAcc || 0) - dt;
    if (this.cls.revive && pe.alive && this._hintAcc <= 0) { this._hintAcc = 0.2; this._hintCache = this._findDeadAlly(); }
    if (canAct && this.cls.revive && input.isDown('KeyF')) {
      const t = this.reviveTarget && !this.reviveTarget.alive ? this.reviveTarget : this._findDeadAlly();
      if (t !== this.reviveTarget) { this.reviveTarget = t; this.reviveProgress = 0; }
      if (t) {
        this.reviveProgress += dt / REVIVE_TIME;
        if (this.reviveProgress >= 1) {
          this.reviveProgress = 0; this.reviveTarget = null;
          this.game.revive(t, pe);
        }
      }
    } else if (this.reviveProgress > 0 || this.reviveTarget) {
      this.reviveProgress = 0; this.reviveTarget = null;
    }

    // Bolsas, cajas y minas
    if (!this.items.length) return;
    const veh = this.game.vehicles;
    const auth = !this.ctx.net?.inMatch || this.ctx.net.isHost;
    let healPlayer = false, ammoPlayer = false;
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      if (now > it.until) {
        it.mesh.removeFromParent(); this.items.splice(i, 1); continue;
      }
      // Parpadeo los últimos 5 s
      it.mesh.visible = it.until - now > 5 || Math.floor(now * 4) % 2 === 0;
      if (!live) continue;
      if (it.kind === 'atmine') { if (veh?.list.length) this._checkMine(it, veh); continue; }
      if (pe.alive && pe.team === it.team && pe.position.distanceToSquared(it.pos) < ITEM_RADIUS * ITEM_RADIUS) {
        if (it.kind === 'med') healPlayer = true; else ammoPlayer = true;
      }
      if (it.kind === 'med' && auth && systems.ai?.active) {
        for (const s of systems.ai.getSoldiers()) {
          if (s.alive && s.team === it.team && s.health < s.maxHealth && s.position.distanceToSquared(it.pos) < ITEM_RADIUS * ITEM_RADIUS) {
            s.health = Math.min(s.maxHealth, s.health + HEAL_RATE * dt);
          }
        }
      }
    }
    if (healPlayer && pe.health < pe.maxHealth) pe.health = Math.min(pe.maxHealth, pe.health + HEAL_RATE * dt);
    if (ammoPlayer) {
      this._grenT -= dt;
      if (this._grenT <= 0) {
        this._grenT = 1.5;
        this._grenCount = (this._grenCount || 0) + 1;
        const got = systems.weapons?.refillAmmo?.(0.5, this._grenCount % 4 === 0);
        if (got) this.ctx.bus.emit('support:resupply', {});
      }
    }
  }
}
