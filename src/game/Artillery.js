// Bombardeos de artillería sobre el campo de batalla.
//
// Cada cierto tiempo (40–90 s) el mando enemigo (o el aliado) "pide fuego" sobre una zona donde hay
// soldados. Secuencia:
//   1. Aviso: 'artillery:incoming' {id, position, radius, eta}  → HUD (aviso + zona en el minimapa), audio (radio)
//   2. Humo rojo de marcación en el centro de la zona.
//   3. Cada proyectil: 'artillery:whistle' {position, eta}  ~1,8 s antes del impacto (silbido que cae)
//   4. Impacto: 'explosion' grande con daño real (team null → afecta a todos) + incendio/humo residual.
//   5. Fin: 'artillery:end' {id}
// En multijugador solo el anfitrión decide los bombardeos; el plan (posiciones y tiempos) se envía a
// los demás, que lo reproducen con daño 0 (el daño lo calcula el anfitrión). Ver src/net/.
import * as THREE from 'three';

const WHISTLE_LEAD = 1.9;
const SHELL_DAMAGE = 160;
const SHELL_RADIUS = 10.5;
const SPAWN_SAFE_Z = 132;          // nunca sobre las bases de despliegue

const rand = (a, b) => a + Math.random() * (b - a);

export class Artillery {
  constructor(ctx) {
    this.ctx = ctx;
    this.enabled = true;          // el NetSystem lo desactiva en los clientes
    this.timer = rand(35, 55);
    this.time = 0;
    this.queue = [];              // {at, kind:'whistle'|'impact'|'end', ...}
    this.active = [];             // zonas en curso {id, x, z, radius, until}
    this._seq = 1;
    this._v = new THREE.Vector3();
  }

  reset() {
    this.timer = rand(35, 55);
    this.time = 0;
    this.queue.length = 0;
    this.active.length = 0;
  }

  /** Zonas activas (para el minimapa / HUD). */
  getZones() { return this.active; }

  update(dt) {
    this.time += dt;
    if (this.enabled) {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.timer = rand(40, 90);
        const plan = this.makePlan();
        if (plan) this.execute(plan, true);
      }
    }
    const q = this.queue;
    for (let i = q.length - 1; i >= 0; i--) {
      const ev = q[i];
      if (this.time < ev.at) continue;
      q.splice(i, 1);
      this._fire(ev);
    }
    for (let i = this.active.length - 1; i >= 0; i--) {
      if (this.time > this.active[i].until) this.active.splice(i, 1);
    }
  }

  /** Elige una zona con soldados (fuera de las bases) y genera los impactos. */
  makePlan(target = null) {
    const { entities, physics } = this.ctx;
    let cx = 0, cz = 0;
    if (target) { cx = target.x; cz = target.z; } else {
      const cand = entities.all().filter((e) => e.alive && Math.abs(e.position.z) < SPAWN_SAFE_Z - 10);
      if (cand.length) {
        const e = cand[(Math.random() * cand.length) | 0];
        cx = e.position.x + rand(-14, 14); cz = e.position.z + rand(-14, 14);
      } else {
        const flags = this.ctx.systems.game?.getFlags?.() || [];
        const f = flags[(Math.random() * flags.length) | 0];
        if (!f) return null;
        cx = f.position.x + rand(-12, 12); cz = f.position.z + rand(-12, 12);
      }
    }
    const b = physics.bounds;
    cx = Math.min(b.maxX - 15, Math.max(b.minX + 15, cx));
    cz = Math.min(SPAWN_SAFE_Z - 18, Math.max(-SPAWN_SAFE_Z + 18, cz));
    const radius = rand(18, 26);
    const n = 5 + ((Math.random() * 5) | 0);
    const lead = rand(5.5, 7);              // tiempo desde el aviso al primer impacto
    const shells = [];
    let t = lead;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = radius * Math.sqrt(Math.random());
      shells.push({ t: +t.toFixed(2), x: +(cx + Math.cos(a) * r).toFixed(2), z: +(cz + Math.sin(a) * r).toFixed(2) });
      t += rand(0.35, 1.5);
    }
    return { id: this._seq++, x: +cx.toFixed(2), z: +cz.toFixed(2), radius: +radius.toFixed(1), shells };
  }

  /**
   * Bombardeo pedido por un jugador (racha con prismáticos): zona más pequeña y precisa, sin dañar a su
   * propio equipo. source = entidad que lo pide (recibe las bajas).
   */
  callStrike(point, source = null) {
    const plan = this.makePlan(point);
    if (!plan) return null;
    plan.radius = +rand(11, 15).toFixed(1);
    let t = rand(3.8, 4.6);
    plan.shells = [];
    for (let i = 0; i < 9; i++) {
      const a = Math.random() * Math.PI * 2, r = plan.radius * Math.sqrt(Math.random());
      plan.shells.push({ t: +t.toFixed(2), x: +(plan.x + Math.cos(a) * r).toFixed(2), z: +(plan.z + Math.sin(a) * r).toFixed(2) });
      t += rand(0.3, 0.9);
    }
    plan.team = source?.team || null;
    plan.called = true;
    this._source = source;
    this.execute(plan, true, source);
    return plan;
  }

  /**
   * Ejecuta un plan. authoritative = true → los impactos hacen daño (un jugador solo o el anfitrión).
   * Se puede llamar también desde la red con un plan recibido.
   */
  execute(plan, authoritative = true, source = null) {
    if (!plan || !plan.shells?.length) return;
    const { bus, physics } = this.ctx;
    const now = this.time;
    const last = plan.shells[plan.shells.length - 1].t;
    const zone = { id: plan.id, x: plan.x, z: plan.z, radius: plan.radius, start: now, until: now + last + 2 };
    this.active.push(zone);
    const pos = new THREE.Vector3(plan.x, physics.getHeightAt(plan.x, plan.z), plan.z);
    bus.emit('artillery:incoming', { id: plan.id, position: pos, radius: plan.radius, eta: plan.shells[0].t, team: plan.team || null, called: !!plan.called });
    if (authoritative) bus.emit('artillery:plan', { plan });
    // Humo rojo de marcación
    try { this.ctx.systems.effects?.spawnSmoke?.(pos, { duration: last + 6, scale: 0.8, rate: 2.2, tone: 1, color: [0.5, 0.06, 0.045] }); } catch { /* */ }
    for (const s of plan.shells) {
      this.queue.push({ at: now + Math.max(0, s.t - WHISTLE_LEAD), kind: 'whistle', x: s.x, z: s.z, eta: Math.min(WHISTLE_LEAD, s.t) });
      this.queue.push({ at: now + s.t, kind: 'impact', x: s.x, z: s.z, auth: authoritative, source, team: plan.team || null });
    }
    this.queue.push({ at: now + last + 1.5, kind: 'end', id: plan.id });
  }

  _fire(ev) {
    const { bus, physics } = this.ctx;
    const y = physics.getHeightAt(ev.x, ev.z);
    if (ev.kind === 'whistle') {
      bus.emit('artillery:whistle', { position: new THREE.Vector3(ev.x, y, ev.z), eta: ev.eta });
      return;
    }
    if (ev.kind === 'end') { bus.emit('artillery:end', { id: ev.id }); return; }
    // Impacto: si cae sobre un tejado o un forjado, explota ahí (rompe el edificio desde arriba)
    let gy = y;
    try { gy = Math.max(y, physics.getGroundHeight(ev.x, ev.z, y + 40, 0.3)); } catch { /* */ }
    const p = new THREE.Vector3(ev.x, gy + 0.3, ev.z);
    bus.emit('explosion', {
      position: p, radius: SHELL_RADIUS, damage: ev.auth ? SHELL_DAMAGE : 0, source: ev.source || null, team: ev.team || null,
      weapon: ev.source ? 'Artillería (apoyo)' : 'Artillería', size: 'large', artillery: true, replica: !ev.auth,
    });
    // Restos ardiendo y humo que se queda un rato
    const fx = this.ctx.systems.effects;
    if (fx) {
      try {
        fx.spawnSmoke(p, { duration: rand(18, 30), scale: rand(1.1, 1.6), tone: 0.07 });
        if (Math.random() < 0.35) fx.spawnFire(p, { duration: rand(10, 20), scale: rand(0.5, 0.8) });
      } catch { /* */ }
    }
  }
}
