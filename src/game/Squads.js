// Escuadras de 4: cada soldado (jugador, humanos remotos y bots) pertenece a una escuadra de su equipo.
//  - Reparto automático y estable: los humanos entran primero en escuadras con hueco, luego los bots.
//  - Líder: el primer humano de la escuadra (si no hay, el primer bot). Si se va, pasa al siguiente.
//  - Orden del líder: una bandera (atacar o defender). Los bots de la escuadra van a ella y quien la
//    captura o la neutraliza gana puntos extra.
//  - Despliegue sobre un compañero vivo que no esté en combate.
// En multijugador manda el anfitrión: reparte y envía las escuadras (NetSystem 'Q'); los clientes las aplican.
//
// Eventos: squad:changed {}, squad:order {squad, flagId, by}
// Campos que pone en las entidades: e.squad (objeto escuadra) — no se replica, cada par lo reconstruye.

export const SQUAD_SIZE = 4;
export const SQUAD_NAMES = ['ALFA', 'BRAVO', 'CHARLIE', 'DELTA', 'ECO', 'FOXTROT', 'GOLF', 'HOTEL'];
const SAFE_AFTER_HIT = 5;        // s sin recibir daño para poder desplegar sobre él
const SAFE_ENEMY_R2 = 18 * 18;   // sin enemigos a menos de 18 m

const isHumanE = (e) => !!(e && (e.isPlayer || e.isHuman));

export class Squads {
  constructor(ctx, game) {
    this.ctx = ctx;
    this.game = game;
    this.list = [];
    this._acc = 0;
    this._lastHit = new WeakMap();
    const { bus } = ctx;
    bus.on('game:matchStart', () => this.reset());
    bus.on('entity:damaged', (e) => { if (e?.target) this._lastHit.set(e.target, ctx.time.elapsed); });
    bus.on('entity:removed', ({ entity } = {}) => { if (entity?.squad) { this._leave(entity); this._changed(); } });
  }

  get _authority() { return !this.ctx.net?.isClient; }

  // ───────────────────────── consultas
  /** Escuadra del jugador local. */
  mine() { return this.ctx.systems.player?.entity?.squad || null; }
  isLeader(e) { return !!(e && e.squad && e.squad.leader === e); }
  /** Bandera ordenada a la escuadra (objeto de Conquest) o null. */
  orderFlag(sq) {
    if (!sq || !sq.order) return null;
    return this.game.getFlags().find((f) => f.id === sq.order) || null;
  }

  /** ¿Se puede desplegar junto a este compañero? */
  canSpawnOn(m) {
    if (!m || !m.alive || m.inVehicle) return false;
    if (this.ctx.time.elapsed - (this._lastHit.get(m) ?? -1e9) < SAFE_AFTER_HIT) return false;
    for (const o of this.ctx.entities.list) {
      if (!o.alive || !o.team || o.team === m.team) continue;
      const dx = o.position.x - m.position.x, dz = o.position.z - m.position.z;
      if (dx * dx + dz * dz < SAFE_ENEMY_R2) return false;
    }
    return true;
  }

  // ───────────────────────── reparto (anfitrión / partida individual)
  reset() {
    for (const sq of this.list) for (const m of sq.members) if (m.squad === sq) m.squad = null;
    this.list = [];
    this._acc = 0;
    if (this._authority) this.refresh();
    this._changed();
  }

  _candidates(team) {
    const out = [];
    for (const e of this.ctx.entities.all()) {
      if (e.team !== team || !(e.isPlayer || e.isHuman || e.isAI)) continue;
      out.push(e);
    }
    return out;
  }

  refresh() {
    if (!this._authority) return;
    let changed = false;
    for (const team of ['blue', 'red']) {
      const ents = this._candidates(team);
      const set = new Set(ents);
      // fuera los que ya no están (o cambiaron de equipo)
      for (const sq of this.list) {
        if (sq.team !== team) continue;
        for (let i = sq.members.length - 1; i >= 0; i--) {
          const m = sq.members[i];
          if (!set.has(m) || m.team !== team) { sq.members.splice(i, 1); if (m.squad === sq) m.squad = null; changed = true; }
        }
      }
      // los nuevos: humanos primero (juntos en las primeras escuadras), luego bots por índice
      const fresh = ents.filter((e) => !e.squad || e.squad.team !== team || !this.list.includes(e.squad));
      if (fresh.length) {
        fresh.sort((a, b) => (isHumanE(b) - isHumanE(a)) || ((a.index ?? a.id) - (b.index ?? b.id)));
        for (const e of fresh) {
          let sq = this.list.find((s) => s.team === team && s.members.length < SQUAD_SIZE);
          if (!sq) sq = this._create(team);
          sq.members.push(e);
          e.squad = sq;
        }
        changed = true;
      }
    }
    const before = this.list.length;
    this.list = this.list.filter((s) => s.members.length > 0);
    if (this.list.length !== before) changed = true;
    for (const sq of this.list) if (this._fixLeader(sq)) changed = true;
    if (changed) this._changed();
  }

  _create(team) {
    const used = new Set(this.list.filter((s) => s.team === team).map((s) => s.name));
    const name = SQUAD_NAMES.find((n) => !used.has(n)) || `ESCUADRA ${this.list.length + 1}`;
    const sq = { id: `${team === 'red' ? 'r' : 'b'}${name}`, team, name, members: [], leader: null, order: null, orderBy: null };
    this.list.push(sq);
    return sq;
  }

  _fixLeader(sq) {
    const cur = sq.leader;
    const ok = cur && sq.members.includes(cur) && (isHumanE(cur) || !sq.members.some(isHumanE));
    if (ok) return false;
    sq.leader = sq.members.find(isHumanE) || sq.members[0] || null;
    return sq.leader !== cur;
  }

  _leave(e) {
    const sq = e.squad;
    e.squad = null;
    if (!sq) return;
    const i = sq.members.indexOf(e);
    if (i >= 0) sq.members.splice(i, 1);
    if (!sq.members.length) this.list = this.list.filter((s) => s !== sq);
    else this._fixLeader(sq);
  }

  // ───────────────────────── órdenes
  /** El líder ordena una bandera (o null para retirar la orden). En cliente, se pide al anfitrión. */
  requestOrder(flagId) {
    const pe = this.ctx.systems.player?.entity;
    const sq = pe?.squad;
    if (!sq || sq.leader !== pe) return false;
    if (!this._authority) { this.ctx.net?.requestSquadOrder?.(sq.id, flagId); this._applyOrder(sq, flagId, pe); return true; }
    this.setOrder(sq, flagId, pe);
    return true;
  }

  setOrder(sq, flagId, by) {
    if (!sq) return;
    if (sq.order === (flagId || null)) return;
    this._applyOrder(sq, flagId, by);
  }

  _applyOrder(sq, flagId, by) {
    sq.order = flagId || null;
    sq.orderBy = by || null;
    this.ctx.bus.emit('squad:order', { squad: sq, flagId: sq.order, by });
  }

  _changed() { this.ctx.bus.emit('squad:changed', {}); }

  // ───────────────────────── red
  /** Anfitrión → clientes: [id, equipo(0/1), nombre, orden, líder, [miembros]] con ids de red. */
  serialize(netIdOf) {
    return this.list.map((s) => [s.id, s.team === 'red' ? 1 : 0, s.name, s.order || '', netIdOf(s.leader) || '',
      s.members.map(netIdOf).filter(Boolean)]);
  }

  /** Cliente: aplica las escuadras del anfitrión. entityOf(netId) → entidad local o null. */
  applyNet(rows, entityOf) {
    const prevOrders = new Map(this.list.map((s) => [s.id, s.order]));
    for (const sq of this.list) for (const m of sq.members) if (m.squad === sq) m.squad = null;
    this.list = [];
    for (const r of rows || []) {
      const [id, tm, name, order, leaderId, ids] = r;
      const sq = { id, team: tm ? 'red' : 'blue', name, members: [], leader: null, order: order || null, orderBy: null };
      for (const nid of ids || []) { const e = entityOf(nid); if (e) { sq.members.push(e); e.squad = sq; } }
      sq.leader = entityOf(leaderId) || sq.members[0] || null;
      this.list.push(sq);
      if ((prevOrders.get(id) || null) !== sq.order) this.ctx.bus.emit('squad:order', { squad: sq, flagId: sq.order, by: sq.leader, fromNet: true });
    }
    this._changed();
  }

  update(dt) {
    if (!this._authority) return;
    this._acc -= dt;
    if (this._acc <= 0) { this._acc = 1; this.refresh(); }
  }
}
