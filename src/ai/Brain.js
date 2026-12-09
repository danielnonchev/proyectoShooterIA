// Toma de decisiones de los soldados: máquina de estados + percepción + combate.
//
// Estados: 'objective' (ir a / defender una bandera, patrullar), 'engage' (combatir), 'cover' (cobertura con
// ciclo esconderse/asomarse), 'flank' (rodear al enemigo), 'investigate' (ir hacia disparos oídos), 'dead'.
//  - think(): decisiones, a frecuencia reducida según LOD.
//  - tick(): apuntado, disparo, recarga y orientación, cada frame.
//  - vision(): raycasts de línea de visión, repartidos entre frames con un presupuesto global.
import * as THREE from 'three';
import { AI } from './constants.js';
import { getClass } from '../game/Classes.js';

const _eye = new THREE.Vector3();
const _tp = new THREE.Vector3();
const _dir = new THREE.Vector3();
// Visión desde/hacia un vehículo: no cuenta su propio colisionador
let _skipA = 0, _skipB = 0;
const _visFilter = (c) => c.id !== _skipA && c.id !== _skipB;
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _orig = new THREE.Vector3();
const _vel = new THREE.Vector3();
const _w = new THREE.Vector3();
const _box = new THREE.Box3();
const _list = [];
const _candE = [null, null, null, null];
const _candD = [0, 0, 0, 0];
// candidatos de cobertura
const CC = 5;
const _cx = new Float32Array(CC), _cz = new Float32Array(CC), _cs = new Float32Array(CC), _cid = new Int32Array(CC);
let _cn = 0;

const TAU = Math.PI * 2;
function angleDiff(a, b) { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; else if (d < -Math.PI) d += TAU; return d; }
function approachAngle(a, b, step) {
  const d = angleDiff(a, b);
  if (Math.abs(d) <= step) return b;
  return a + Math.sign(d) * step;
}
function rand(a, b) { return a + Math.random() * (b - a); }

export class Brain {
  constructor(sys) {
    this.sys = sys;
    this.ctx = sys.ctx;
  }

  setState(s, st, now) {
    if (s.state === st) return;
    if (s.state === 'cover') this._releaseCover(s);
    s.state = st;
    s.stateStart = now;
    if (st !== 'cover') s.coverPhase = 'move';
  }

  // ───────────────────────── Decisiones ─────────────────────────
  think(s, now) {
    if (s.target && (!s.target.alive || now - s.lastSeenTime > AI.memory)) this._clearTarget(s);
    if (this.sys.drivers?.think(s, now)) return;      // tripulación de vehículo / tareas de ingeniero (Drivers.js)
    if (s.stateStart === undefined) s.stateStart = now;
    switch (s.state) {
      case 'engage': this._thinkEngage(s, now); break;
      case 'cover': this._thinkCover(s, now); break;
      case 'flank': this._thinkFlank(s, now); break;
      case 'investigate': this._thinkInvestigate(s, now); break;
      default: this._thinkObjective(s, now); break;
    }
  }

  _enterEngage(s, now) {
    this.setState(s, 'engage', now);
    s.engageStart = now;
    s.strafeTimer = 0;
  }

  _thinkObjective(s, now) {
    if (s.target && (s.targetVisible || now - s.lastSeenTime < 2.5)) { this._enterEngage(s, now); return; }
    if (now - s.heardTime < 3 && !s.target) {
      const d = s.distTo(s.heardPos);
      if (d > 8 && d < (s.role === 'attack' ? 75 : 40)) {
        s.investigatePos = s.investigatePos || new THREE.Vector3();
        s.investigatePos.copy(s.heardPos);
        if (d > 30) s.investigatePos.lerp(s.position, 0.4);
        this.setState(s, 'investigate', now);
        return;
      }
      s.lookYaw = Math.atan2(-(s.heardPos.x - s.position.x), -(s.heardPos.z - s.position.z));
    }

    if (!s.objective || now > s.objUntil || (s.objective.owner === s.team && s.role === 'attack' && now - s.objHoldStart > s.holdTimer && s.distTo(s.objective.position) < (s.objective.radius || 12))) {
      const prev = s.objective;
      s.objective = this.sys.chooseObjective(s, prev && prev.owner === s.team ? prev : null);
      s.objUntil = now + rand(22, 40);
      s.objHoldStart = Infinity;
      s.holdTimer = rand(6, 16);
      const R = (s.objective && s.objective.radius) || 12;
      const ang = Math.random() * TAU, rr = Math.sqrt(Math.random()) * R * 0.45;
      s.objOffset.set(Math.cos(ang) * rr, 0, Math.sin(ang) * rr);
    }
    const f = s.objective;
    s.wantCrouch = false;
    if (!f) { this._wander(s, now, s.position, 15); return; }
    const fp = f.position;
    const R = f.radius || 12;
    const d = s.distTo(fp);
    const ours = f.owner === s.team;
    const threatened = ours && f.capturingTeam && f.capturingTeam !== s.team;
    if (d > R * 0.8) {
      const calm = s.suppression < 0.15 && now > s.alertUntil;
      s.moveTo(fp.x + s.objOffset.x, fp.z + s.objOffset.z, d > 35 && calm ? 'sprint' : 'run');
      s.objHoldStart = Infinity;
      s.headYawWanted = 0;
      return;
    }
    // Dentro de la zona
    if (s.objHoldStart === Infinity) {
      s.objHoldStart = now;
      if (!ours) this.sys.callout(s, 'capture');
    }
    if (!ours || threatened) {
      // capturar: moverse poco, agacharse, vigilar
      this._wander(s, now, fp, R * 0.55, 'walk');
      if (!s.hasGoal) s.wantCrouch = Math.random() < 0.7 ? true : s.wantCrouch;
    } else if (s.role === 'defend') {
      this._wander(s, now, fp, R * 1.2, 'walk');
    } else {
      this._wander(s, now, fp, R * 0.6, 'walk');
    }
  }

  /** Paseo/patrulla alrededor de un punto, con miradas alrededor. */
  _wander(s, now, center, radius, mode = 'walk') {
    if (now > s.wanderTimer) {
      s.wanderTimer = now + rand(3.5, 8);
      const ang = Math.random() * TAU, rr = Math.sqrt(Math.random()) * radius;
      const x = center.x + Math.cos(ang) * rr, z = center.z + Math.sin(ang) * rr;
      if (this.sys.nav.isWalkable(x, z)) s.moveTo(x, z, mode);
    }
    if (now > s.lookTimer) {
      s.lookTimer = now + rand(1.8, 4.5);
      // mira sobre todo hacia el lado enemigo
      const enemyDir = s.team === 'blue' ? 0 : Math.PI;
      s.lookYaw = enemyDir + rand(-1.4, 1.4);
      s.headYawWanted = rand(-0.6, 0.6);
    }
  }

  _thinkInvestigate(s, now) {
    if (s.target && (s.targetVisible || now - s.lastSeenTime < 1)) { this._enterEngage(s, now); return; }
    const p = s.investigatePos;
    if (!p || now - s.stateStart > 14 || s.distTo(p) < 3) { this.setState(s, 'objective', now); s.heardTime = -1e9; return; }
    s.wantCrouch = false;
    s.moveTo(p.x, p.z, s.distTo(p) > 25 ? 'run' : 'walk');
    if (now > s.lookTimer) {
      s.lookTimer = now + rand(1, 2.5);
      s.headYawWanted = rand(-0.7, 0.7);
    }
  }

  _thinkEngage(s, now) {
    const t = s.target;
    if (!t) { this.setState(s, 'objective', now); return; }
    const seen = s.targetVisible;
    const ref = seen ? t.position : s.lastSeen;
    const dist = s.distTo(ref);
    const sinceSeen = now - s.lastVisibleTime;

    // Cobertura: suprimido, herido, recargando o recibiendo impactos
    if (now > (s.noCoverUntil || 0)) {
      const wantCover = s.suppression > 0.55 || s.health < 45 || (s.mag <= 6 && seen) || now - s.lastHitTime < 0.8;
      if (wantCover) {
        if (this.findCover(s, ref, now)) { this._enterCover(s, now); return; }
        s.noCoverUntil = now + 4;
      }
    }

    if (!seen) {
      if (sinceSeen > 1.2 && sinceSeen < 10 && this._tryGrenade(s, now)) return;
      if (sinceSeen > 3 && now - s.engageStart > 5 && Math.random() < 0.35 && this._tryFlank(s, now)) return;
      if (sinceSeen > 2 || sinceSeen > 1e6) {
        // avanzar con cautela hacia la última posición conocida
        if (dist > 4) s.moveTo(s.lastSeen.x, s.lastSeen.z, dist > 30 ? 'run' : 'walk');
        else { s.stop(); if (now - s.lastSeenTime > 3) { this._clearTarget(s); this.setState(s, 'objective', now); } }
        s.wantCrouch = false;
      } else {
        s.stop();
      }
      return;
    }

    if (dist > AI.maxEngageRange) { s.moveTo(t.position.x, t.position.z, 'run'); s.wantCrouch = false; return; }

    if (now > s.strafeTimer) {
      s.strafeTimer = now + rand(1.3, 3.4);
      if (now - s.engageStart > 9 && dist > 22 && Math.random() < 0.18 && this._tryFlank(s, now)) return;
      if (dist > 50) {
        s.stop();
        s.wantCrouch = Math.random() < 0.7;
      } else {
        // desplazamiento lateral
        const dx = t.position.x - s.position.x, dz = t.position.z - s.position.z;
        const l = Math.sqrt(dx * dx + dz * dz) || 1;
        const side = Math.random() < 0.5 ? -1 : 1;
        const lat = rand(1.8, 4.5);
        const fwd = dist > 28 ? rand(0, 3) : dist < 10 ? -rand(1, 3) : rand(-1, 1);
        const x = s.position.x + (-dz / l) * side * lat + (dx / l) * fwd;
        const z = s.position.z + (dx / l) * side * lat + (dz / l) * fwd;
        if (Math.random() < 0.25 || !this.sys.nav.isWalkable(x, z) || !this.sys.nav.lineWalkable(s.position.x, s.position.z, x, z)) {
          s.stop();
          s.wantCrouch = Math.random() < 0.5;
        } else {
          s.moveTo(x, z, 'walk');
          s.wantCrouch = dist > 25 && Math.random() < 0.3;
        }
      }
    }
  }

  _enterCover(s, now) {
    this.setState(s, 'cover', now);
    s.coverPhase = 'move';
    s.coverStart = now;
    s.coverPhaseEnd = now + 10;
    s.wantCrouch = false;
    s.moveTo(s.coverPos.x, s.coverPos.z, 'run');
    if (s.suppression > 0.5) this.sys.callout(s, 'cover');
  }

  _releaseCover(s) { s.hasCover = false; s.coverId = -1; }

  _thinkCover(s, now) {
    if (!s.hasCover) { this._enterEngage(s, now); return; }
    const t = s.target;
    const dCover = s.distTo(s.coverPos);
    if (s.coverPhase === 'move') {
      s.wantCrouch = false;
      s.moveTo(s.coverPos.x, s.coverPos.z, 'run');
      if (dCover < 0.9) {
        s.stop();
        s.coverPhase = 'hide';
        s.coverPhaseStartT = now;
        s.coverPhaseEnd = now + rand(1.0, 2.4);
      } else if (now - s.stateStart > 10) {
        this._enterEngage(s, now);
      }
      return;
    }
    const inCoverTime = now - s.stateStart;
    if ((!t && inCoverTime > 4) || inCoverTime > rand(18, 26)) {
      if (t && Math.random() < 0.5 && this._tryFlank(s, now)) return;
      s.noCoverUntil = now + 6;
      if (t) this._enterEngage(s, now); else this.setState(s, 'objective', now);
      return;
    }
    if (s.coverPhase === 'hide') {
      s.wantCrouch = true;
      if (dCover > 0.8) s.moveTo(s.coverPos.x, s.coverPos.z, 'walk'); else if (s.hasGoal) s.stop();
      if (s.mag < AI.magSize * 0.7 && s.reloadT < 0) this.startReload(s);
      // Cobertura comprometida: nos ven estando escondidos
      if (s.targetVisible && t && now - s.coverPhaseStartT > 0.8 && s.distTo(t.position) < 30 && !s.coverHigh) {
        s.noCoverUntil = now + 2;
        if (this.findCover(s, t.position, now)) { this._enterCover(s, now); return; }
        this._enterEngage(s, now);
        return;
      }
      if (now > s.coverPhaseEnd && s.reloadT < 0 && s.suppression < 0.8) {
        s.coverPhase = 'peek';
        s.coverPhaseStartT = now;
        s.coverPhaseEnd = now + rand(1.6, 3.4);
      }
    } else { // peek
      if (s.coverHigh) {
        s.wantCrouch = Math.random() < 0.2;
        s.moveTo(s.peekPos.x, s.peekPos.z, 'walk');
      } else {
        s.wantCrouch = false;
        if (dCover > 0.8) s.moveTo(s.coverPos.x, s.coverPos.z, 'walk');
      }
      if (!s.targetVisible && t && now - s.lastVisibleTime > 3 && this._tryGrenade(s, now)) return;
      if (now > s.coverPhaseEnd || s.mag === 0 || s.suppression > 0.85) {
        s.coverPhase = 'hide';
        s.coverPhaseStartT = now;
        s.coverPhaseEnd = now + rand(1.2, 2.8) + s.suppression * 2;
        if (s.coverHigh) s.moveTo(s.coverPos.x, s.coverPos.z, 'walk');
      }
    }
  }

  _tryFlank(s, now) {
    const t = s.target;
    if (!t) return false;
    if (!this.sys.claimFlank(t, s, now)) return false;
    const nav = this.sys.nav;
    const tp = s.lastSeen;
    const vx = s.position.x - tp.x, vz = s.position.z - tp.z;
    const L = Math.sqrt(vx * vx + vz * vz) || 1;
    const len = Math.min(45, Math.max(16, L * 0.85));
    const first = Math.random() < 0.5 ? 1 : -1;
    for (let k = 0; k < 2; k++) {
      const side = k === 0 ? first : -first;
      const ang = side * rand(1.0, 1.35);
      const c = Math.cos(ang), sn = Math.sin(ang);
      const x = tp.x + ((vx * c - vz * sn) / L) * len;
      const z = tp.z + ((vx * sn + vz * c) / L) * len;
      if (nav.nearestWalkable(x, z, _a, 6)) {
        s.flankPos.set(_a.x, 0, _a.z);
        this.setState(s, 'flank', now);
        s.wantCrouch = false;
        s.moveTo(_a.x, _a.z, 'run');
        this.sys.callout(s, 'flank');
        return true;
      }
    }
    this.sys.releaseFlank(t, s);
    return false;
  }

  _thinkFlank(s, now) {
    const t = s.target;
    s.wantCrouch = false;
    if (t && s.targetVisible && s.reactionLeft <= 0 && s.distTo(t.position) < 60 && now - s.stateStart > 1.5) {
      this.sys.releaseFlank(t, s);
      this._enterEngage(s, now);
      return;
    }
    if (s.distTo(s.flankPos) < 2.5 || now - s.stateStart > 25) {
      if (t) { this.sys.releaseFlank(t, s); this._enterEngage(s, now); } else this.setState(s, 'objective', now);
      return;
    }
    s.moveTo(s.flankPos.x, s.flankPos.z, 'run');
  }

  _clearTarget(s) {
    if (s.target) this.sys.releaseFlank(s.target, s);
    s.target = null;
    s.targetVisible = false;
    s.reactionLeft = 0;
  }

  // ───────────────────────── Cobertura ─────────────────────────
  _addCoverCand(s, x, z, id, threat, distST) {
    const nav = this.sys.nav;
    if (!nav.isWalkable(x, z)) return;
    const dsx = x - s.position.x, dsz = z - s.position.z;
    const ds = Math.sqrt(dsx * dsx + dsz * dsz);
    if (ds > 32) return;
    const dtx = x - threat.x, dtz = z - threat.z;
    const dt = Math.sqrt(dtx * dtx + dtz * dtz);
    if (dt < 7) return;
    // ¿la ocupa ya otro soldado?
    const list = this.sys.soldiers;
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (o === s || !o.alive || !o.hasCover) continue;
      const ox = o.coverPos.x - x, oz = o.coverPos.z - z;
      if (ox * ox + oz * oz < 2.6) return;
    }
    let score = ds + (dt < 15 ? 14 : 0) + (dt < distST - 10 ? 12 : 0) + Math.random() * 2;
    if (_cn < CC) { _cx[_cn] = x; _cz[_cn] = z; _cs[_cn] = score; _cid[_cn] = id; _cn++; }
    else {
      let worst = 0;
      for (let i = 1; i < CC; i++) if (_cs[i] > _cs[worst]) worst = i;
      if (score >= _cs[worst]) return;
      _cx[worst] = x; _cz[worst] = z; _cs[worst] = score; _cid[worst] = id;
    }
  }

  /** Busca cobertura frente a `threat` cerca del soldado. Escribe s.coverPos / coverHigh / peekPos. */
  findCover(s, threat, now) {
    const { physics, systems } = this.ctx;
    _cn = 0;
    const distST = s.distTo(threat);
    // 1) Puntos de cobertura del mundo (admite el formato del contrato y uno simplificado)
    let pts = null;
    try { pts = systems.world?.getCoverPoints?.(); } catch { pts = null; }
    if (Array.isArray(pts)) {
      for (let i = 0; i < pts.length; i++) {
        const cp = pts[i];
        if (!cp || !cp.position) continue;
        const px = cp.position.x, pz = cp.position.z;
        const ddx = px - s.position.x, ddz = pz - s.position.z;
        if (ddx * ddx + ddz * ddz > 40 * 40) continue;
        const id = cp.colliderId != null ? cp.colliderId : -1;
        if (cp.normal) {
          // `normal` apunta del obstáculo hacia el lado protegido: la amenaza debe estar hacia -normal.
          const tx = threat.x - px, tz = threat.z - pz;
          const tl = Math.sqrt(tx * tx + tz * tz) || 1;
          if ((tx * cp.normal.x + tz * cp.normal.z) / tl > -0.25) continue;
          this._addCoverCand(s, px, pz, id, threat, distST);
        } else {
          const r = (typeof cp.radius === 'number' ? cp.radius : 1.5) + 0.6;
          let ax = px - threat.x, az = pz - threat.z;
          const l = Math.sqrt(ax * ax + az * az) || 1;
          ax /= l; az /= l;
          this._addCoverCand(s, px + ax * r, pz + az * r, id, threat, distST);
        }
      }
    }
    // 2) Estáticos cercanos: el lado de la caja opuesto a la amenaza, lo más cerca posible del soldado
    _box.min.set(s.position.x - 26, s.position.y - 6, s.position.z - 26);
    _box.max.set(s.position.x + 26, s.position.y + 10, s.position.z + 26);
    _list.length = 0;
    physics.queryBox(_box, _list);
    let n = 0;
    for (let i = 0; i < _list.length && n < 48; i++) {
      const c = _list[i];
      const b = c.box;
      const sx = b.max.x - b.min.x, sz = b.max.z - b.min.z;
      if (sx > 60 || sz > 60 || sx < 0.25 || sz < 0.25) continue;
      const cx = (b.min.x + b.max.x) * 0.5, cz = (b.min.z + b.max.z) * 0.5;
      const g = physics.getHeightAt(cx, cz);
      const hgt = b.max.y - g;
      if (hgt < 0.85 || hgt > 14 || b.min.y > g + 0.6) continue;
      n++;
      let dx = cx - threat.x, dz = cz - threat.z;
      const l = Math.sqrt(dx * dx + dz * dz) || 1;
      dx /= l; dz /= l;
      let x, z;
      if (Math.abs(dx) > Math.abs(dz)) {
        x = dx > 0 ? b.max.x + 0.65 : b.min.x - 0.65;
        z = sz > 1.2 ? Math.min(b.max.z - 0.45, Math.max(b.min.z + 0.45, s.position.z)) : cz;
      } else {
        z = dz > 0 ? b.max.z + 0.65 : b.min.z - 0.65;
        x = sx > 1.2 ? Math.min(b.max.x - 0.45, Math.max(b.min.x + 0.45, s.position.x)) : cx;
      }
      this._addCoverCand(s, x, z, c.id, threat, distST);
    }
    _list.length = 0;
    if (_cn === 0) return false;

    // 3) Ordena por puntuación y valida con raycasts (máx. 3)
    for (let i = 1; i < _cn; i++) {
      for (let j = i; j > 0 && _cs[j] < _cs[j - 1]; j--) {
        let t = _cs[j]; _cs[j] = _cs[j - 1]; _cs[j - 1] = t;
        t = _cx[j]; _cx[j] = _cx[j - 1]; _cx[j - 1] = t;
        t = _cz[j]; _cz[j] = _cz[j - 1]; _cz[j - 1] = t;
        const ti = _cid[j]; _cid[j] = _cid[j - 1]; _cid[j - 1] = ti;
      }
    }
    _eye.set(threat.x, physics.getHeightAt(threat.x, threat.z) + 1.5, threat.z);
    if (threat.y > _eye.y - 1.5) _eye.y = threat.y + 1.5;
    const tries = Math.min(3, _cn);
    for (let i = 0; i < tries; i++) {
      const x = _cx[i], z = _cz[i];
      const g = physics.getHeightAt(x, z);
      _a.set(x, g + 0.95, z);
      if (this._clear(_eye, _a)) continue; // no protege agachado
      _b.set(x, g + 1.55, z);
      s.coverHigh = !this._clear(_eye, _b);
      s.coverPos.set(x, g, z);
      s.coverId = _cid[i];
      s.hasCover = true;
      // punto para asomarse (cobertura alta): un paso lateral
      if (s.coverHigh) {
        let dx = x - threat.x, dz = z - threat.z;
        const l = Math.sqrt(dx * dx + dz * dz) || 1;
        dx /= l; dz /= l;
        const side = Math.random() < 0.5 ? 1 : -1;
        let px = x - dz * side * 1.3, pz = z + dx * side * 1.3;
        if (!this.sys.nav.isWalkable(px, pz)) { px = x + dz * side * 1.3; pz = z - dx * side * 1.3; }
        s.peekPos.set(px, g, pz);
      } else {
        s.peekPos.copy(s.coverPos);
      }
      return true;
    }
    return false;
  }

  _clear(a, b) {
    _dir.subVectors(b, a);
    const len = _dir.length();
    if (len < 0.2) return true;
    _dir.divideScalar(len);
    return !this.ctx.physics.raycast(a, _dir, len - 0.15, { entities: false });
  }

  /** Invalida coberturas ligadas a un colisionador destruido. */
  onColliderRemoved(id) {
    for (const s of this.sys.soldiers) {
      if (s.hasCover && s.coverId === id) {
        s.hasCover = false;
        s.coverId = -1;
        if (s.state === 'cover') s.noCoverUntil = 0;
      }
    }
  }

  // ───────────────────────── Percepción ─────────────────────────
  /** Raycasts de visión del soldado. Devuelve cuántos rayos gastó. */
  vision(s, now) {
    const ents = this.ctx.entities.list || this.ctx.entities.all();
    const eye = s.getEyePosition(_eye);
    const fx = -Math.sin(s.yaw), fz = -Math.cos(s.yaw);
    const alert = now < s.alertUntil;
    const fovCos = alert ? AI.fovCosAlert : AI.fovCosRelaxed;
    let n = 0;
    for (let i = 0; i < 4; i++) _candE[i] = null;
    let tgtInRange = false;
    const envVis = this.ctx.state.envVisAt;   // noche / niebla / lluvia: alcance de visión reducido
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      if (!e.alive || e.team === s.team) continue;
      const dx = e.position.x - eye.x, dz = e.position.z - eye.z;
      const d2 = dx * dx + dz * dz;
      let range = AI.viewRange * (e.height < 0.9 ? 0.45 : e.height < 1.4 ? 0.72 : 1);
      if (envVis) range = Math.min(range, envVis(e.position) * (e.height < 1.4 ? 0.8 : 1));
      if (e === s.target) range *= 1.25;
      if (d2 > range * range) continue;
      const d = Math.sqrt(d2);
      if (d > 6 && e !== s.target) {
        const cos = (dx * fx + dz * fz) / d;
        if (cos < fovCos) continue;
      }
      if (e === s.target) { tgtInRange = true; continue; }
      // inserta en los 4 más cercanos
      if (n < 4) { _candE[n] = e; _candD[n] = d; n++; }
      else {
        let worst = 0;
        for (let k = 1; k < 4; k++) if (_candD[k] > _candD[worst]) worst = k;
        if (d < _candD[worst]) { _candE[worst] = e; _candD[worst] = d; }
      }
    }
    let rays = 0;
    // 1) Objetivo actual
    if (s.target && s.target.alive) {
      if (tgtInRange) {
        rays++;
        if (this._canSee(eye, s.target, s)) this._acquire(s, s.target, now);
        else s.targetVisible = false;
      } else {
        s.targetVisible = false;
      }
    }
    // 2) Otro candidato (rotando entre los más cercanos)
    if (n > 0) {
      s.visionRR = ((s.visionRR || 0) + 1) % n;
      // el más cercano la mitad de las veces
      let pick = 0;
      for (let k = 1; k < n; k++) if (_candD[k] < _candD[pick]) pick = k;
      if (s.visionRR % 2 === 1) pick = s.visionRR % n;
      const e = _candE[pick];
      const curD = s.target ? s.distTo(s.target.position) : Infinity;
      if (!s.targetVisible || _candD[pick] < curD * 0.6) {
        rays++;
        if (this._canSee(eye, e, s)) this._acquire(s, e, now);
      }
    }
    for (let i = 0; i < 4; i++) _candE[i] = null;
    return rays;
  }

  _canSee(eye, e, s = null) {
    e.getEyePosition(_tp);
    _tp.y -= 0.15;
    _dir.subVectors(_tp, eye);
    const len = _dir.length();
    if (len < 0.5) return true;
    _dir.divideScalar(len);
    if (this.sys.smokeBlocks(eye, _tp)) return false;
    const va = s?.inVehicle, vb = e.inVehicle;
    if (!va && !vb) return !this.ctx.physics.raycast(eye, _dir, len - 0.35, { entities: false });
    _skipA = va ? va.colliderId : 0; _skipB = vb ? vb.colliderId : 0;
    return !this.ctx.physics.raycast(eye, _dir, len - 0.35, { entities: false, filter: _visFilter });
  }

  _acquire(s, e, now) {
    const isNew = s.target !== e || now - s.lastVisibleTime > 3;
    if (s.target !== e) {
      if (s.target) this.sys.releaseFlank(s.target, s);
      s.aimSettle *= 0.3;
    }
    s.target = e;
    s.targetVisible = true;
    s.lastSeen.copy(e.position);
    s.lastSeenTime = now;
    if (isNew) {
      const d = s.distTo(e.position);
      const base = AI.reactionMin + (AI.reactionMax - AI.reactionMin) * (1 - s.skill);
      s.reactionLeft = base * (0.6 + Math.min(1, d / 100)) * (now < s.alertUntil ? 0.65 : 1.2) + (e.isPlayer ? 0.12 : 0);
      this.ctx.bus.emit('ai:spotted', { spotter: s, target: e });
      if (now - s.lastVisibleTime > 8) this.sys.callout(s, 'contact');
      // avisa por radio a los aliados cercanos sin objetivo
      for (const o of this.sys.soldiers) {
        if (o === s || !o.alive || o.team !== s.team || (o.target && o.targetVisible)) continue;
        if (o.position.distanceToSquared(s.position) < 45 * 45) this._suspect(o, e, e.position, now, 4);
      }
    }
    s.lastVisibleTime = now;
    s.alertUntil = Math.max(s.alertUntil, now + 10);
  }

  /** Conoce (sin ver) la posición aproximada de un enemigo. */
  _suspect(s, owner, pos, now, err = 3) {
    if (!owner || !owner.alive || owner.team === s.team) return;
    if (s.target && s.targetVisible) return;
    if (s.target && s.target !== owner && now - s.lastSeenTime < 3) return;
    s.target = owner;
    s.lastSeen.set(pos.x + rand(-err, err), pos.y, pos.z + rand(-err, err));
    s.lastSeenTime = now;
    s.alertUntil = Math.max(s.alertUntil, now + 10);
    s.lookYaw = Math.atan2(-(pos.x - s.position.x), -(pos.z - s.position.z));
  }

  // ───────────────────────── Eventos ─────────────────────────
  onWeaponFire(e, now) {
    if (!e || !e.origin) return;
    const owner = e.owner || null;
    const team = e.team || (owner && owner.team) || null;
    const o = e.origin, d = e.direction;
    const R = AI.suppressionRadius;
    for (const s of this.sys.soldiers) {
      if (!s.alive || s === owner) continue;
      const dx = s.position.x - o.x, dy = s.position.y + 1.1 - o.y, dz = s.position.z - o.z;
      const dist2 = dx * dx + dy * dy + dz * dz;
      if (team && s.team === team) {
        // un aliado dispara cerca: mirar hacia donde dispara
        if (dist2 < 40 * 40 && !s.target && now - s.heardTime > 2 && d) {
          s.heardPos.copy(o).addScaledVector(d, 30);
          s.heardTime = now;
          s.alertUntil = Math.max(s.alertUntil, now + 6);
          s.lookYaw = Math.atan2(-d.x, -d.z);
        }
        continue;
      }
      const range = e.suppressed ? AI.hearRangeSuppressed : AI.hearRange;
      if (dist2 > range * range) continue;
      s.heardPos.copy(o);
      s.heardTime = now;
      s.alertUntil = Math.max(s.alertUntil, now + 10);
      if (d) {
        const t = dx * d.x + dy * d.y + dz * d.z;
        if (t > 1.5) {
          const perp2 = dist2 - t * t;
          if (perp2 < R * R) {
            s.suppression = Math.min(1, s.suppression + 0.22 * (1 - Math.sqrt(Math.max(0, perp2)) / R));
            this._suspect(s, owner, o, now, 2);
            continue;
          }
        }
      }
      if (dist2 < 55 * 55) this._suspect(s, owner, o, now, 5);
    }
  }

  onExplosion(e, now) {
    if (!e || !e.position) return;
    const r = (e.radius || 6) * 2.5;
    for (const s of this.sys.soldiers) {
      if (!s.alive) continue;
      const d2 = s.position.distanceToSquared(e.position);
      if (d2 > r * r) continue;
      const k = 1 - Math.sqrt(d2) / r;
      s.suppression = Math.min(1, s.suppression + 0.6 * k);
      s.anim.flinch = Math.max(s.anim.flinch, k);
      s.alertUntil = Math.max(s.alertUntil, now + 8);
      if (e.source && e.source.team && e.source.team !== s.team) this._suspect(s, e.source, e.source.position, now, 6);
    }
  }

  onDamaged(s, info) {
    const now = this.sys.time;
    s.lastHitTime = now;
    s.suppression = Math.min(1, s.suppression + 0.35);
    s.anim.flinch = 1;
    s.anim.flinchSide = Math.random() < 0.5 ? -1 : 1;
    s.alertUntil = Math.max(s.alertUntil, now + 15);
    s.aimSettle *= 0.6;
    const src = info && info.source;
    if (src && src !== s && src.alive && src.team !== s.team) {
      if (!s.target || !s.targetVisible) {
        if (s.target !== src) s.aimSettle = 0;
        s.target = src;
        s.lastSeen.copy(src.position);
        s.lastSeenTime = now;
        s.reactionLeft = Math.min(s.reactionLeft, 0.3);
      }
      s.lookYaw = Math.atan2(-(src.position.x - s.position.x), -(src.position.z - s.position.z));
    }
    if (s.health > 0) {
      if (Math.random() < 0.3) this.sys.callout(s, 'hit');
      if (s.state === 'objective' || s.state === 'investigate') this._enterEngage(s, now);
    }
  }

  // ───────────────────────── Combate por frame ─────────────────────────
  tick(s, dt, now) {
    const a = s.anim;
    s.suppression = Math.max(0, s.suppression - AI.suppressionDecay * dt);
    if (s.targetVisible && s.reactionLeft > 0) s.reactionLeft -= dt;
    // Recarga
    if (s.reloadT >= 0) {
      s.reloadT += dt / AI.reloadTime;
      if (s.reloadT >= 1) { s.reloadT = -1; s.mag = AI.magSize; }
    }
    if (this.sys.drivers?.tick(s, dt, now)) return;   // ingeniero con LC-90 o soplete (Drivers.js)
    // Deriva suave del pulso (ruido de puntería)
    const nv = s.aimNoiseVel, nz = s.aimNoise;
    nv.x += (Math.random() - 0.5) * dt * 10; nv.y += (Math.random() - 0.5) * dt * 10;
    nv.multiplyScalar(Math.max(0, 1 - dt * 2.5));
    nz.x += nv.x * dt; nz.y += nv.y * dt;
    nz.multiplyScalar(Math.max(0, 1 - dt * 0.9));
    nz.x = Math.max(-1, Math.min(1, nz.x)); nz.y = Math.max(-1, Math.min(1, nz.y));

    // Apuntado
    const t = s.target;
    let aiming = false, wantYaw = s.yaw, wantPitch = 0, tDist = 0;
    if (t && t.alive && (s.targetVisible || now - s.lastSeenTime < 2.5)) {
      const eye = s.getEyePosition(_eye);
      if (s.targetVisible) { _tp.copy(t.position); _tp.y += t.height * 0.62; } else { _tp.copy(s.lastSeen); _tp.y += 1.1; }
      const dx = _tp.x - eye.x, dy = _tp.y - eye.y, dz = _tp.z - eye.z;
      const hd = Math.sqrt(dx * dx + dz * dz);
      tDist = hd;
      wantYaw = Math.atan2(-dx, -dz);
      wantPitch = Math.atan2(dy, Math.max(0.5, hd));
      aiming = s.moveMode !== 'sprint' || !s.hasGoal;
      if (s.state === 'cover' && s.coverPhase === 'move') aiming = false;
      if (s.state === 'flank') aiming = s.targetVisible && hd < 40;
      if (s.state === 'cover' && s.coverPhase === 'hide' && !s.targetVisible) aiming = false;
      if (s.hasGoal && s.moveMode === 'run' && a.speed > 3.4 && !s.targetVisible) aiming = false;
    }
    if (s.reloadT >= 0) aiming = aiming && s.state === 'engage';
    s.aiming = aiming;
    a.aim += ((aiming && s.reloadT < 0 ? 1 : 0) - a.aim) * Math.min(1, dt * 5);

    // Orientación del cuerpo
    let desired;
    const hs = Math.sqrt(s.velocity.x * s.velocity.x + s.velocity.z * s.velocity.z);
    if (aiming) desired = wantYaw;
    else if (hs > 0.5) desired = Math.atan2(-s.velocity.x, -s.velocity.z);
    else desired = s.lookYaw;
    const rate = (aiming ? AI.aimTurnRate : AI.turnRate) * (0.8 + s.skill * 0.5);
    s.yaw = approachAngle(s.yaw, desired, rate * dt);
    a.pitch += ((aiming ? wantPitch : 0) - a.pitch) * Math.min(1, dt * 6);
    if (aiming) s.headYawWanted = 0;
    s.aimYaw = s.yaw;

    // Disparo
    const ca = getClass(s.cls).ai;
    if (aiming && s.targetVisible && s.reactionLeft <= 0 && !this.sys.matchOver && s.reloadT < 0 && s.mag > 0
      && tDist < AI.maxEngageRange * ca.range && Math.abs(angleDiff(s.yaw, wantYaw)) < 0.12 && a.aim > 0.75) {
      s.fireCooldown -= dt;
      if (s.fireCooldown <= 0) {
        if (s.burstLeft <= 0 && ca.rate < 0.5) s.burstLeft = 1;           // tirador: disparos sueltos
        if (s.burstLeft <= 0) {
          s.burstLeft = tDist < 25 ? 4 + ((Math.random() * 4) | 0) : tDist < 60 ? 3 + ((Math.random() * 3) | 0)
            : tDist < 110 ? 2 + ((Math.random() * 2) | 0) : 1 + ((Math.random() * 2) | 0);
        }
        if (this._fireShot(s, t, now, tDist)) {
          s.mag--;
          s.burstLeft--;
          s.fireCooldown = s.burstLeft > 0 ? AI.fireInterval / ca.rate * rand(0.9, 1.3)
            : (ca.rate < 0.5 ? rand(1.3, 2.3) : rand(0.25, 0.7) + Math.min(1.2, tDist / 120)) + s.suppression * 0.8;
        } else {
          s.burstLeft = 0;
          s.fireCooldown = 0.4;
          s.strafeTimer = 0;
        }
      }
    } else if (s.fireCooldown < 0.12) {
      s.fireCooldown = 0.12 + Math.random() * 0.15;
    }
    if (s.mag <= 0 && s.reloadT < 0) this.startReload(s);
    else if (s.reloadT < 0 && s.mag < AI.magSize * 0.5 && !s.targetVisible && now - s.lastVisibleTime > 3 && s.state !== 'flank') this.startReload(s);

    // Asentamiento de la puntería
    if (s.targetVisible && aiming) s.aimSettle = Math.min(1, s.aimSettle + dt * (0.45 + 0.5 * s.skill) * (hs > 1 ? 0.5 : 1));
    else s.aimSettle = Math.max(0, s.aimSettle - dt * 0.4);
  }

  startReload(s) {
    if (s.reloadT >= 0) return;
    s.reloadT = 0;
    s.burstLeft = 0;
    this.ctx.bus.emit('weapon:reload', { weapon: this.sys.weaponName(s), owner: s, isPlayer: false, duration: AI.reloadTime });
    if (s.target && Math.random() < 0.5) this.sys.callout(s, 'reload');
  }

  _fireShot(s, t, now, dist) {
    const { physics } = this.ctx;
    const eye = s.getEyePosition(_eye);
    const origin = _orig;
    if (s.lod === 0) {
      origin.copy(s.muzzle);
      if (origin.distanceToSquared(eye) > 1.44 || physics.isInsideStatic(origin)) origin.copy(eye);
    } else {
      origin.copy(eye);
      origin.x += -Math.sin(s.yaw) * 0.5; origin.z += -Math.cos(s.yaw) * 0.5;
    }
    // Punto de mira: pecho (a veces cabeza) + anticipación parcial
    const head = dist < 70 && Math.random() < 0.08 + s.skill * 0.1;
    _tp.copy(t.position);
    _tp.y += t.height * (head ? 0.9 : 0.6);
    const tof = dist / AI.bulletSpeed;
    if (t.velocity) _tp.addScaledVector(t.velocity, tof * (0.35 + 0.5 * s.skill));
    // Error angular creíble
    const tv = t.velocity ? Math.sqrt(t.velocity.x * t.velocity.x + t.velocity.z * t.velocity.z) : 0;
    let err = 0.006 + (1 - s.skill) * 0.022 + s.anim.speed * 0.011 + s.suppression * 0.05
      + (1 - s.aimSettle) * 0.045 + Math.min(tv, 6) * 0.004 + (t.isPlayer ? 0.006 : 0)
      + (now - s.lastHitTime < 0.6 ? 0.03 : 0);
    if (s.anim.crouch > 0.6) err *= 0.8;
    _dir.subVectors(_tp, origin);
    const len = _dir.length();
    if (len < 0.3) return false;
    _dir.divideScalar(len);
    _r.set(-_dir.z, 0, _dir.x);
    if (_r.lengthSq() < 1e-6) _r.set(1, 0, 0);
    _r.normalize();
    _u.crossVectors(_r, _dir);
    const ex = (s.aimNoise.x * 0.8 + (Math.random() - 0.5) * 0.7) * err;
    const ey = (s.aimNoise.y * 0.7 + (Math.random() - 0.5) * 0.6) * err;
    _dir.addScaledVector(_r, ex).addScaledVector(_u, ey).normalize();

    // No disparar a través de aliados
    for (const o of this.sys.ctx.entities.list) {
      if (o === s || !o.alive || o.team !== s.team) continue;
      _w.set(o.position.x - origin.x, o.position.y + o.height * 0.55 - origin.y, o.position.z - origin.z);
      const tt = _w.dot(_dir);
      if (tt <= 0 || tt > len) continue;
      if (_w.lengthSq() - tt * tt < 0.8 * 0.8) return false;
    }
    this.sys.fireWeapon(s, origin, _dir);
    s.anim.kick = 1;
    return true;
  }

  _tryGrenade(s, now) {
    if (now < s.grenadeReady || now < this.sys.teamGrenadeReady[s.team] || this.sys.matchOver) return false;
    if (now - s.lastVisibleTime > 10) return false;
    const tp = s.lastSeen;
    const d = s.distTo(tp);
    if (d < AI.grenadeMinDist || d > AI.grenadeMaxDist) return false;
    for (const o of this.sys.ctx.entities.list) {
      if (!o.alive || o.team !== s.team) continue;
      if (o.position.distanceToSquared(tp) < 8 * 8) return false;
    }
    if (Math.random() > 0.55) { s.grenadeReady = now + 4; return false; }
    // Balística: ángulo ~40°, corrige por desnivel
    const eye = s.getEyePosition(_eye);
    const ox = eye.x - Math.sin(s.yaw) * 0.3, oz = eye.z - Math.cos(s.yaw) * 0.3, oy = eye.y + 0.15;
    const txp = tp.x + rand(-1.8, 1.8), tzp = tp.z + rand(-1.8, 1.8);
    const ty = this.ctx.physics.getHeightAt(txp, tzp) + 0.2;
    const dx = txp - ox, dz = tzp - oz;
    const D = Math.sqrt(dx * dx + dz * dz) || 1;
    const H = ty - oy;
    const g = Math.abs(this.ctx.physics.gravity || 9.81);
    let th = 0.7;
    let den = 2 * Math.cos(th) * Math.cos(th) * (D * Math.tan(th) - H);
    if (den <= 0.5) { th = 1.0; den = 2 * Math.cos(th) * Math.cos(th) * (D * Math.tan(th) - H); }
    if (den <= 0.1) return false;
    const v = Math.min(24, Math.sqrt((g * D * D) / den));
    _vel.set((dx / D) * v * Math.cos(th), v * Math.sin(th), (dz / D) * v * Math.cos(th));
    _orig.set(ox, oy, oz);
    this.sys.throwGrenade(s, _orig, _vel);
    s.grenadeReady = now + rand(AI.grenadeCooldown[0], AI.grenadeCooldown[1]);
    this.sys.teamGrenadeReady[s.team] = now + AI.grenadeTeamCooldown;
    s.anim.throwT = 0.3;   // animación de lanzamiento (SoldierModel)
    this.sys.callout(s, 'grenade');
    return true;
  }
}
