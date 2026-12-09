// Marionetas de red: jugadores remotos y (en los clientes) los soldados de IA del anfitrión.
// Usan el mismo modelo, animación e impactos (hitbox de cabeza) que los soldados de IA, pero su
// posición viene de la red con interpolación (~100 ms de retraso para que el movimiento sea suave).
// Son entidades normales de ctx.entities con `netRemote = true`: el daño que reciben no se aplica
// aquí, Combat lo reenvía a su dueño (ver NetSystem.remoteDamage).
import * as THREE from 'three';
import { Soldier } from '../ai/Soldier.js';

const INTERP_DELAY = 0.1;
// Tras una muerte anunciada, las instantáneas "vivo" que lleguen en este margen son anteriores a la muerte
// (la interpolación va ~100 ms por detrás y el aviso de baja puede adelantarse a la instantánea): se ignoran.
// Si no, el muñeco "reaparecía" al instante dejando un cadáver de pie (fantasma) y volvía a morir.
const RESPAWN_GUARD = 0.6;
const SKINS = [0xd9a67e, 0xc68e64, 0xb57a52, 0xe3b48f, 0x8d5a3b, 0xa56c45];
const _c = new THREE.Color();

export class Puppet {
  /**
   * @param {object} net   NetSystem
   * @param {string} netId
   * @param {'blue'|'red'} team
   * @param {string} name
   * @param {boolean} human jugador remoto (true) o soldado de IA del anfitrión (false)
   */
  constructor(net, netId, team, name, human) {
    this.net = net;
    const ai = net.ctx.systems.ai;
    this.ai = ai;
    this.netId = netId;
    this.team = team;
    this.human = human;
    const s = new Soldier(ai, team, name);
    s.isAI = !human;
    s.isRemote = true;
    s.netRemote = true;
    s.netId = netId;
    s.isHuman = human;
    s.onDamaged = () => {};
    s.onKilled = () => {};
    s.alive = false;
    this.s = s;
    this.slot = ai.renderer.allocSlot(team);
    let h = 0; for (const ch of netId) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    _c.setHex(SKINS[h % SKINS.length]);
    ai.renderer.setSkin(team, this.slot, _c);
    ai.renderer.hide(team, this.slot);
    this.snaps = [];         // {t, x, y, z, yaw, pitch, crouch, alive}
    this.lastPos = new THREE.Vector3();
    this.dead = false;
    this.seen = 0;
    this.lastFire = -1;
    net.ctx.entities.add(s);
  }

  get entity() { return this.s; }

  push(t, x, y, z, yaw, pitch, crouch, alive) {
    const sn = this.snaps;
    if (sn.length && t <= sn[sn.length - 1].t) return;
    sn.push({ t, x, y, z, yaw, pitch, crouch, alive });
    if (sn.length > 12) sn.shift();
    this.seen = t;
  }

  /** Muerte anunciada por el dueño. */
  die(info) {
    const s = this.s;
    if (this.dead) return;
    this.dead = true;
    this.deathAt = this.net.time;
    s.alive = false;
    s.health = 0;
    s.beginDeath(info || {});
  }

  _spawnAt(x, y, z, yaw) {
    const s = this.s;
    const r = this.ai.renderer;
    // Solo deja cadáver si de verdad murió (pose de muerte); si no, se congelaría una pose de pie.
    if (this.everAlive && this.dead) r.makeCorpse(this.team, this.slot);
    this.everAlive = true;
    this.dead = false;
    s.resetForSpawn(new THREE.Vector3(x, y, z));
    s.yaw = yaw;
    this.lastPos.set(x, y, z);
  }

  update(dt, now) {
    const s = this.s;
    const sn = this.snaps;
    if (!sn.length) return;
    const rt = now - INTERP_DELAY;
    let a = sn[0], b = sn[sn.length - 1];
    for (let i = sn.length - 1; i > 0; i--) {
      if (sn[i - 1].t <= rt) { a = sn[i - 1]; b = sn[i]; break; }
    }
    const span = b.t - a.t;
    const k = span > 1e-4 ? Math.max(0, Math.min(1.25, (rt - a.t) / span)) : 1;
    const cur = k >= 1 ? b : a;

    // Vivo / muerto según el dueño
    if (cur.alive && !s.alive) {
      const stale = this.dead && !(cur.t > (this.deathAt ?? -1e9) + RESPAWN_GUARD);
      if (!stale) this._spawnAt(cur.x, cur.y, cur.z, cur.yaw);
    } else if (!cur.alive && s.alive && !this.dead) this.die({});

    if (s.alive) {
      const x = a.x + (b.x - a.x) * k, y = a.y + (b.y - a.y) * k, z = a.z + (b.z - a.z) * k;
      // Un salto grande (teletransporte / reaparición) no se interpola
      if (this.lastPos.distanceToSquared(s.position) > 400) this.lastPos.set(x, y, z);
      s.position.set(x, y, z);
      if (dt > 0) s.velocity.set((x - this.lastPos.x) / dt, (y - this.lastPos.y) / dt, (z - this.lastPos.z) / dt);
      const vh = Math.hypot(s.velocity.x, s.velocity.z);
      if (vh > 9) s.velocity.multiplyScalar(9 / vh);
      this.lastPos.set(x, y, z);
      // Dentro de un vehículo: el modelo del vehículo dibuja al conductor (o va cubierto en el tanque)
      if (s.inVehicle) { this.ai.renderer.hide(this.team, this.slot); this._hiddenInVehicle = true; return; }
      let dy = b.yaw - a.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      s.yaw = a.yaw + dy * Math.min(1, k);
      s.wantCrouch = cur.crouch > 0;
      s.anim.pitch += ((a.pitch + (b.pitch - a.pitch) * Math.min(1, k)) - s.anim.pitch) * Math.min(1, dt * 12);
      s.anim.aim = Math.min(1, s.anim.aim + dt * 3);
      s.updateAnimParams(dt);
      if (s.distToCam === undefined || this.net.ctx.time.frame % (this._lod() + 1) === 0) s.pose();
      else s.moveRigRoot();
      this.ai.renderer.write(this.team, this.slot, s.rig);
    } else if (this.dead && s.anim.deathT >= 0 && (!s.anim.fallRest || s.anim.crumple < 1)) {
      s.updateDeath(dt);
      s.pose();
      this.ai.renderer.write(this.team, this.slot, s.rig);
    }
  }

  _lod() {
    const cam = this.net.ctx.camera.position;
    const d = Math.hypot(this.s.position.x - cam.x, this.s.position.z - cam.z);
    this.s.distToCam = d;
    return d < 40 ? 0 : d < 110 ? 1 : 3;
  }

  /** Disparo remoto: retroceso visual y punto de salida del cañón. */
  kick() { this.s.anim.kick = 1; }

  dispose() {
    const ctx = this.net.ctx;
    ctx.entities.remove(this.s);
    this.s.alive = false;
    if (this.s.ragdollOn) { this.s.ragdoll.stop(); this.s.ragdollOn = false; }
    this.ai.renderer.freeSlot(this.team, this.slot);
  }
}
