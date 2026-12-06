// Lógica de las banderas y los tickets de los dos modos:
//  - Conquista: captura proporcional a soldados, tickets y sangrado.
//  - Avance: un bando ataca (azul, desde el sur) y el otro defiende. Las banderas se agrupan en sectores
//    de sur a norte; solo se disputa el sector activo. Cuando el atacante tiene todas sus banderas, el
//    sector cae, el atacante recibe refuerzos y se abre el siguiente. El defensor no tiene tickets
//    (refuerzos sin límite); gana si el atacante se queda sin tickets, y el atacante gana tomando el último.
//    Eventos: 'advance:sector' {index, total, fallen, attacker, defender}
import * as THREE from 'three';
import { FlagVisual } from './FlagVisual.js';

export const CAPTURE_RADIUS = 12;
const BASE_RATE = 0.11;          // unidades de control por segundo con 1 soldado de ventaja (2 unidades = captura completa)
const MAX_MULT = 3;              // tope del multiplicador por superioridad numérica
const NEUTRAL_DECAY = 0.04;      // una bandera neutral sin nadie vuelve a 0 despacio
const BLEED_PER_FLAG = 0.33;     // tickets/s por cada bandera de diferencia
const EMIT_STEP = 0.02;          // umbral para emitir flag:progress
export const MODES = ['conquista', 'avance'];
const ADV_ATTACKER = 'blue';
const ADV_DEFENDER = 'red';
const ADV_SECTOR_SIZE = 2;       // banderas por sector (el último puede tener menos)
const ADV_TICKETS = 0.75;        // tickets iniciales del atacante (fracción de ticketsPerTeam)
const ADV_BONUS = 0.4;           // refuerzos al caer cada sector (fracción de ticketsPerTeam)
const MODE_KEY = 'fda.mode';
export function loadMode() { try { const m = localStorage.getItem(MODE_KEY); return MODES.includes(m) ? m : 'conquista'; } catch { return 'conquista'; } }
export function saveMode(m) { try { localStorage.setItem(MODE_KEY, MODES.includes(m) ? m : 'conquista'); } catch { /* sin almacenamiento */ } }
export const ADV_DEF_TICKETS = 9999; // el defensor no gasta tickets (el HUD lo muestra como ∞)

const FALLBACK_FLAGS = [
  { id: 'A', name: 'Granja', x: -80, z: 110 },
  { id: 'B', name: 'Cruce', x: 40, z: 50 },
  { id: 'C', name: 'Pueblo', x: 0, z: 0 },
  { id: 'D', name: 'Colina', x: -40, z: -55 },
  { id: 'E', name: 'Molino', x: 80, z: -110 },
  { id: 'F', name: 'Caserío', x: -252, z: 50 },
  { id: 'G', name: 'Estación', x: 251, z: -46 },
];

export class Conquest {
  constructor(ctx, game) {
    this.ctx = ctx;
    this.game = game;
    this.flags = [];
    this.tickets = { blue: 0, red: 0 };
    this._bleedAcc = { blue: 0, red: 0 };
    this._wind = new THREE.Vector2(1, 0.3).normalize();
    this.mode = 'conquista';
    this.sectors = [];          // [[flag, flag], [flag], ...] de sur a norte
    this.sector = 0;            // índice del sector activo (== sectors.length: el atacante ha ganado)
  }

  // ───────────────────────── modo
  setMode(mode) { this.mode = MODES.includes(mode) ? mode : 'conquista'; }
  get isAdvance() { return this.mode === 'avance'; }
  get attacker() { return this.isAdvance ? ADV_ATTACKER : null; }
  get defender() { return this.isAdvance ? ADV_DEFENDER : null; }

  _buildSectors() {
    const south = [...this.flags].sort((a, b) => b.position.z - a.position.z);
    this.sectors = [];
    for (let i = 0; i < south.length; i += ADV_SECTOR_SIZE) this.sectors.push(south.slice(i, i + ADV_SECTOR_SIZE));
    // un último sector de una sola bandera queda mejor que uno de tres; con 5 banderas: 2 · 2 · 1
    for (const f of this.flags) f.sector = -1;
    this.sectors.forEach((sec, i) => { for (const f of sec) f.sector = i; });
  }

  /** ¿Se puede disputar esta bandera ahora? (en Conquista, siempre). */
  isActive(f) { return !this.isAdvance || (f && f.sector === this.sector); }
  /** Sector de una bandera ya tomado por el atacante. */
  isFallen(f) { return this.isAdvance && f && f.sector >= 0 && f.sector < this.sector; }
  activeFlags() { return this.isAdvance ? (this.sectors[this.sector] || []) : this.flags; }

  /** Cliente: aplica el sector que manda el anfitrión. */
  applySector(index) {
    if (!this.isAdvance || index === this.sector) return;
    const prev = this.sector;
    this.sector = index;
    for (const f of this.flags) f.locked = !this.isActive(f);
    if (index > prev) this._emitSector(true);
  }

  _emitSector(fallen) {
    this.ctx.bus.emit('advance:sector', { index: this.sector, total: this.sectors.length, fallen, attacker: ADV_ATTACKER, defender: ADV_DEFENDER });
  }

  _checkSector() {
    const sec = this.sectors[this.sector];
    if (!sec || !sec.length) return;
    if (!sec.every((f) => f.owner === ADV_ATTACKER)) return;
    this.sector++;
    for (const f of this.flags) f.locked = !this.isActive(f);
    const { config } = this.ctx;
    if (this.sector < this.sectors.length) {
      this.tickets[ADV_ATTACKER] += Math.round(config.ticketsPerTeam * ADV_BONUS);
      this.ctx.bus.emit('game:tickets', { blue: this.tickets.blue, red: this.tickets.red });
    }
    this._emitSector(true);
  }

  /** Avance: el atacante ha tomado todos los sectores. */
  get attackerWon() { return this.isAdvance && this.sectors.length > 0 && this.sector >= this.sectors.length; }

  /** Crea las banderas a partir del mundo (con respaldo si world aún no las devuelve). */
  build() {
    const { systems, physics } = this.ctx;
    let src = [];
    try { src = systems.world?.getFlagPositions?.() || []; } catch (e) { console.warn('[game] getFlagPositions falló', e); }
    if (!Array.isArray(src) || src.length === 0) {
      src = FALLBACK_FLAGS.map((f) => ({ id: f.id, name: f.name, position: new THREE.Vector3(f.x, 0, f.z) }));
    }
    for (const f of this.flags) f.visual?.dispose();
    this.flags = src.slice(0, 8).map((f, i) => {
      const p = f.position ? f.position.clone() : new THREE.Vector3(f.x || 0, 0, f.z || 0);
      try { p.y = physics.getHeightAt(p.x, p.z); } catch { /* sin terreno */ }
      const flag = {
        id: f.id || String.fromCharCode(65 + i),
        name: f.name || `Punto ${String.fromCharCode(65 + i)}`,
        position: p,
        owner: null,
        control: 0,            // -1 rojo .. +1 azul
        progress: 0,           // alias de control (contrato)
        capturingTeam: null,
        contested: false,
        counts: { blue: 0, red: 0 },
        radius: CAPTURE_RADIUS,
        _lastEmit: 0,
        _lastCapturing: null,
        visual: null,
      };
      try { flag.visual = new FlagVisual(this.ctx, flag, CAPTURE_RADIUS); } catch (e) { console.warn('[game] bandera visual', e); }
      return flag;
    });
    this.flags.sort((a, b) => a.id.localeCompare(b.id));
    this.reset();
  }

  /** Estado inicial: la bandera más cercana a cada base empieza capturada por ese equipo. */
  reset() {
    const { config } = this.ctx;
    this.tickets.blue = config.ticketsPerTeam;
    this.tickets.red = config.ticketsPerTeam;
    this._bleedAcc.blue = 0; this._bleedAcc.red = 0;
    for (const f of this.flags) this._setControl(f, 0, null);
    this._buildSectors();
    this.sector = 0;
    if (this.isAdvance) {
      this.tickets[ADV_ATTACKER] = Math.round(config.ticketsPerTeam * ADV_TICKETS);
      this.tickets[ADV_DEFENDER] = ADV_DEF_TICKETS;
      for (const f of this.flags) this._setControl(f, -1, ADV_DEFENDER);
    } else if (this.flags.length >= 3) {
      const bySouth = [...this.flags].sort((a, b) => b.position.z - a.position.z);
      this._setControl(bySouth[0], 1, 'blue');
      this._setControl(bySouth[bySouth.length - 1], -1, 'red');
    }
    for (const f of this.flags) {
      f.capturingTeam = null; f.contested = false; f.counts.blue = 0; f.counts.red = 0;
      f._lastEmit = f.control; f._lastCapturing = null; f._prevOwner = null;
      f.locked = !this.isActive(f);
      f.visual?.setState(f.control, config.teams);
    }
  }

  _setControl(f, control, owner) {
    f.control = control; f.progress = control; f.owner = owner;
  }

  countFlags(team) {
    let n = 0;
    for (const f of this.flags) if (f.owner === team) n++;
    return n;
  }

  getFlagAt(pos) {
    for (const f of this.flags) {
      const dx = pos.x - f.position.x, dz = pos.z - f.position.z;
      if (dx * dx + dz * dz <= f.radius * f.radius && Math.abs(pos.y - f.position.y) < 12) return f;
    }
    return null;
  }

  removeTickets(team, n) {
    if (!this.tickets[team] && this.tickets[team] !== 0) return;
    if (team === this.defender) return; // Avance: el defensor tiene refuerzos sin límite
    const before = this.tickets[team];
    this.tickets[team] = Math.max(0, before - n);
    if (this.tickets[team] !== before) this.ctx.bus.emit('game:tickets', { blue: this.tickets.blue, red: this.tickets.red });
  }

  /** Simulación (solo en 'playing'). */
  update(dt) {
    const { entities, bus, config } = this.ctx;
    for (const f of this.flags) {
      let blue = 0, red = 0;
      const inside = entities.query({ alive: true, center: f.position, radius: f.radius });
      for (const e of inside) {
        if (Math.abs(e.position.y - f.position.y) > 12) continue;
        if (e.team === 'blue') blue++; else if (e.team === 'red') red++;
      }
      f.counts.blue = blue; f.counts.red = red;
      f.contested = blue > 0 && red > 0;
      if (f.locked) { f.capturingTeam = null; continue; } // Avance: sector cerrado o ya tomado
      const diff = blue - red;
      let capturing = null;
      let delta = 0;
      if (diff !== 0) {
        const team = diff > 0 ? 'blue' : 'red';
        const sign = diff > 0 ? 1 : -1;
        const target = sign;
        if (f.control !== target) {
          const mult = Math.min(MAX_MULT, 1 + (Math.abs(diff) - 1) * 0.5);
          delta = sign * BASE_RATE * mult * dt;
          capturing = team;
        }
      } else if (blue === 0 && red === 0 && f.owner === null && f.control !== 0) {
        // neutral y vacía: vuelve lentamente a 0
        const d = Math.min(Math.abs(f.control), NEUTRAL_DECAY * dt);
        delta = -Math.sign(f.control) * d;
      }

      if (delta !== 0) {
        const prev = f.control;
        let next = THREE.MathUtils.clamp(prev + delta, -1, 1);
        // Neutralización: el dueño pierde la bandera al cruzar 0.
        if (f.owner === 'blue' && next <= 0) {
          this._neutralize(f, 'blue', capturing);
        } else if (f.owner === 'red' && next >= 0) {
          this._neutralize(f, 'red', capturing);
        }
        f.control = next; f.progress = next;
        if (f.owner === null && Math.abs(next) >= 1) {
          const team = next > 0 ? 'blue' : 'red';
          f.control = next > 0 ? 1 : -1; f.progress = f.control;
          f.owner = team;
          const prevOwner = f._prevOwner || null;
          f._prevOwner = null;
          bus.emit('flag:captured', { id: f.id, name: f.name, team, prevOwner });
          this.game.onFlagCaptured(f, team, prevOwner);
        }
      }
      f.capturingTeam = capturing;

      if (Math.abs(f.control - f._lastEmit) >= EMIT_STEP || capturing !== f._lastCapturing
        || (Math.abs(f.control) === 1 && f._lastEmit !== f.control) || (f.control === 0 && f._lastEmit !== 0)) {
        f._lastEmit = f.control; f._lastCapturing = capturing;
        bus.emit('flag:progress', { id: f.id, owner: f.owner, capturingTeam: capturing, progress: f.control });
      }
      f.visual?.setState(f.control, config.teams);
    }

    if (this.isAdvance) { this._checkSector(); return; } // sin sangrado en Avance

    // Sangrado: el equipo con menos banderas pierde tickets.
    const nb = this.countFlags('blue'), nr = this.countFlags('red');
    if (nb !== nr) {
      const loser = nb < nr ? 'blue' : 'red';
      const diff = Math.abs(nb - nr);
      // Si el perdedor no tiene ninguna bandera, sangra el doble.
      const mult = (loser === 'blue' ? nb : nr) === 0 ? 2 : 1;
      this._bleedAcc[loser] += BLEED_PER_FLAG * diff * mult * dt;
      if (this._bleedAcc[loser] >= 1) {
        const n = Math.floor(this._bleedAcc[loser]);
        this._bleedAcc[loser] -= n;
        this.removeTickets(loser, n);
      }
    }
  }

  _neutralize(f, prevOwner, byTeam) {
    f.owner = null;
    f._prevOwner = prevOwner;
    this.ctx.bus.emit('game:flagNeutralized', { id: f.id, name: f.name, prevOwner, team: byTeam });
    this.game.onFlagNeutralized(f, prevOwner, byTeam);
  }

  /** Animación de las banderas (siempre, también en el menú). */
  updateVisuals(dt, elapsed) {
    const w = this.ctx.systems.world?.wind;
    let dir = this._wind, strength = 0.55;
    if (w && w.direction) { dir = w.direction; strength = THREE.MathUtils.clamp(w.strength ?? 0.55, 0.15, 1); }
    for (const f of this.flags) f.visual?.update(dt, elapsed, dir, strength);
  }
}
