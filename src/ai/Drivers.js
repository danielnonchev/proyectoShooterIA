// IA en vehículos (ola 2, J4). Solo corre donde manda la IA (anfitrión o partida individual):
//  - Tripulaciones: un bot sube a un jeep o tanque libre de su equipo si su bandera objetivo está lejos (>120 m)
//    o hay un blindado enemigo cerca; su escuadra (si está cerca) ocupa las demás plazas.
//  - Conducción por la rejilla de navegación con un seguidor de ruta suave: mira por delante, frena antes de
//    las curvas, esquiva estáticos, recula si se atasca y replanifica. Se bajan al llegar (jeep) o si el
//    vehículo queda inutilizado o ardiendo; el tanque se queda cerca de la bandera dando apoyo.
//  - Tanque: el conductor maneja la torreta y dispara el cañón a blindados y grupos de soldados.
//    Artilleros (jeep y torreta) disparan la ametralladora a lo que ven.
//  - Ingenieros: LC-90 contra blindados enemigos, soplete para reparar los suyos y alguna mina AT en caminos.
// La conducción decide a 10 Hz y aplica los mandos cada frame (la física del vehículo es la de Vehicles).
// Ganchos: AISystem.update() llama a update() y a occupant(); Brain.think()/tick() llaman a think()/tick().
import * as THREE from 'three';
import { MAX_AT_MINES } from '../game/Classes.js';

const TICK = 0.1;                   // decisiones de conducción (10 Hz)
const SCAN = 1.0;                   // búsqueda de vehículos libres y de blindados enemigos
const PATH_CAP = 160;
const FAR_OBJECTIVE = 120;          // a partir de aquí merece la pena ir en vehículo
const BOARD_RANGE = 55;             // el conductor elegido no está más lejos que esto del vehículo
const SQUAD_RANGE = 30;
const BOARD_TIMEOUT = 25;
const CREW_WAIT = 7;                // espera a la tripulación tras subir el conductor
const ROCKETS = 3;
const ROCKET_RELOAD = 4.4;
const ROCKET_REFILL = 45;           // un cohete más cada tanto (como el reabastecimiento del jugador)
const ROCKET_RANGE = 150;
const REPAIR_RATE = 55;             // hp/s (igual que el soplete)
const MINES_PER_BOT = 2;

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _d = new THREE.Vector3();
const _box = new THREE.Box3();
const _list = [];
const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);

// ───────────────────────── Rejilla de holgura para vehículos ─────────────────────────
// La NavGrid es para soldados (pasan por huecos de 1 m). Aquí se calcula, a partir de ella, la distancia de cada
// celda al obstáculo más cercano (transformada de chaflán en dos pasadas) y un A* propio que exige holgura
// según el ancho del vehículo y prefiere el centro de los caminos. Los colisionadores de vehículos no cuentan
// (se mueven: de eso se encarga la sonda de obstáculos).
const CLR_MAX = 6;
const NAV_BLOCK = 7;                 // STATIC | SLOPE | BORDER de NavGrid
const OCT_DX = [1, -1, 0, 0, 1, 1, -1, -1];
const OCT_DZ = [0, 0, 1, -1, 1, -1, 1, -1];

class ClearanceGrid {
  constructor(ctx) {
    this.ctx = ctx;
    this.N = 0; this.w = 0; this.h = 0;
    this.dirty = true;
    this.builtAt = -1e9;
    this.stamp = 0;
    this.hs = 0;
    this.tmp = new Int32Array(4096);
  }

  build(nav, now) {
    this.dirty = false;
    this.nav = nav;
    this.builtAt = now;
    const w = this.w = nav.w, h = this.h = nav.h, N = w * h;
    if (this.N !== N) { this.N = N; this.clr = new Uint8Array(N); }
    const f = nav.flags, c = this.clr;
    for (let i = 0; i < N; i++) c[i] = (f[i] & NAV_BLOCK) ? 0 : CLR_MAX;
    // Celdas bloqueadas solo por un vehículo aparcado cuando se hizo la NavGrid: se vuelven a comprobar sin él
    const V = this.ctx.systems.game?.vehicles;
    const { physics } = this.ctx;
    if (V) {
      for (const v of V.list) {
        const col = physics.statics?.get?.(v.colliderId);
        const b = col?.box;
        if (!b) continue;
        const x0 = Math.max(0, nav.ix(b.min.x - 0.5)), x1 = Math.min(w - 1, nav.ix(b.max.x + 0.5));
        const z0 = Math.max(0, nav.iz(b.min.z - 0.5)), z1 = Math.min(h - 1, nav.iz(b.max.z + 0.5));
        for (let iz = z0; iz <= z1; iz++) {
          for (let ix = x0; ix <= x1; ix++) {
            const i = iz * w + ix;
            if (!(f[i] & NAV_BLOCK) || (f[i] & 6)) continue;      // pendiente o borde: sigue bloqueada
            const gy = nav.ground[i];
            const cx = nav.minX + (ix + 0.5) * nav.cell, cz = nav.minZ + (iz + 0.5) * nav.cell;
            _box.min.set(cx - 0.78, gy + 0.5, cz - 0.78);
            _box.max.set(cx + 0.78, gy + 1.7, cz + 0.78);
            _list.length = 0;
            physics.queryBox(_box, _list);
            let blocked = false;
            for (let k = 0; k < _list.length && !blocked; k++) if (!_list[k].userData?.vehicle) blocked = true;
            if (!blocked) c[i] = CLR_MAX;
          }
        }
      }
      _list.length = 0;
    }
    // Chaflán 2 pasadas (vecindad 8, ortogonal = diagonal = 1: distancia de Chebyshev en celdas)
    for (let iz = 1; iz < h; iz++) {
      for (let ix = 1; ix < w - 1; ix++) {
        const i = iz * w + ix;
        let d = c[i];
        if (d === 0) continue;
        const a = c[i - 1] + 1, b = c[i - w] + 1, e = c[i - w - 1] + 1, g = c[i - w + 1] + 1;
        if (a < d) d = a; if (b < d) d = b; if (e < d) d = e; if (g < d) d = g;
        c[i] = d;
      }
    }
    for (let iz = h - 2; iz >= 0; iz--) {
      for (let ix = w - 2; ix >= 1; ix--) {
        const i = iz * w + ix;
        let d = c[i];
        if (d === 0) continue;
        const a = c[i + 1] + 1, b = c[i + w] + 1, e = c[i + w + 1] + 1, g = c[i + w - 1] + 1;
        if (a < d) d = a; if (b < d) d = b; if (e < d) d = e; if (g < d) d = g;
        c[i] = d;
      }
    }
    this._coarse();
  }

  // ── A* sobre una rejilla gruesa de 2 m (la holgura de cada celda gruesa es la menor de sus 4 finas) ──
  _coarse() {
    const w = this.w, h = this.h, cw = this.cw = w >> 1, ch = this.ch = h >> 1, M = cw * ch, c = this.clr;
    if (!this.cc || this.cc.length !== M) {
      this.cc = new Uint8Array(M);
      this.g = new Float32Array(M);
      this.par = new Int32Array(M);
      this.os = new Uint32Array(M);
      this.cs = new Uint32Array(M);
      this.heap = new Int32Array(M);
      this.hf = new Float32Array(M);
    }
    const cc = this.cc;
    if (!this.terr || this.terr.length !== M) { this.terr = new Uint8Array(M); this.terrReady = false; this.terrRow = 0; }
    for (let z = 0; z < ch; z++) {
      for (let x = 0; x < cw; x++) {
        const i = (z * 2) * w + x * 2;
        let d = c[i]; if (c[i + 1] < d) d = c[i + 1]; if (c[i + w] < d) d = c[i + w]; if (c[i + w + 1] < d) d = c[i + w + 1];
        cc[z * cw + x] = d;
      }
    }
  }

  /**
   * Coste del terreno por celda gruesa (una vez por partida: el suelo no cambia): barro, agua y pendiente
   * fuerte. Bit 1-2: barro/agua, bits altos: pendiente. Un jeep en barro no sube un talud de más de ~20°.
   * Se calcula por tandas de filas (≈0,3 ms/fila), unas pocas por frame; hasta terminar cuenta como llano.
   */
  terrainStep(rows) {
    if (this.terrReady || !this.terr || !this.nav) return;
    const nav = this.nav, { physics } = this.ctx, world = this.ctx.systems.world;
    const cw = this.cw, ch = this.ch, W = this.w, gr = nav.ground, t = this.terr, K = 2 * nav.cell;
    const z0 = this.terrRow, z1 = Math.min(ch, z0 + rows);
    this.terrRow = z1;
    if (z1 >= ch) this.terrReady = true;
    for (let z = z0; z < z1; z++) {
      for (let x = 0; x < cw; x++) {
        const px = nav.minX + (x + 0.5) * K, pz = nav.minZ + (z + 0.5) * K;
        let c = 0;
        const surf = physics.getSurfaceAt(px, pz);
        if (surf === 'mud') c |= 1;
        if ((world?.waterDepthAt?.(px, pz) || 0) > 0.25) c |= 2;
        const i = (z * 2) * W + x * 2;
        if (x > 0 && z > 0 && x < cw - 1 && z < ch - 1) {
          const sx = Math.abs(gr[i + 2] - gr[i - 2]) / (4 * nav.cell), sz = Math.abs(gr[i + 2 * W] - gr[i - 2 * W]) / (4 * nav.cell);
          const sl = Math.max(sx, sz);
          if (sl > 0.45) c |= 8; else if (sl > 0.3) c |= 4;
        }
        t[z * cw + x] = c;
      }
    }
  }

  _ok(i, need, sI, gI) {
    const d = this.cc[i];
    if (d >= need) return true;
    if (d === 0) return false;
    // Cerca del inicio o de la meta vale cualquier celda libre (vehículos aparcados junto a paredes)
    const w = this.cw, x = i % w, z = (i - x) / w;
    const sx = sI % w, sz = (sI - sx) / w, gx = gI % w, gz = (gI - gx) / w;
    return (Math.abs(x - sx) <= 3 && Math.abs(z - sz) <= 3) || (Math.abs(x - gx) <= 4 && Math.abs(z - gz) <= 4);
  }

  /** Recta con holgura `need` que no cruza terreno marcado en `mask` (bits de _terrain). */
  _line(nav, ax, az, bx, bz, need, mask = 0) {
    const dx = bx - ax, dz = bz - az;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.7));
    const w = this.w, cw = this.cw, terr = this.terr;
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const ix = nav.ix(ax + dx * t), iz = nav.iz(az + dz * t);
      if (ix < 0 || iz < 0 || ix >= w || iz >= this.h || this.clr[iz * w + ix] < need) return false;
      if (mask && (terr[(iz >> 1) * cw + (ix >> 1)] & mask)) return false;
    }
    return true;
  }

  _push(n, fv) {
    const heap = this.heap, hf = this.hf;
    let i = this.hs++;
    while (i > 0) { const p = (i - 1) >> 1; if (hf[p] <= fv) break; heap[i] = heap[p]; hf[i] = hf[p]; i = p; }
    heap[i] = n; hf[i] = fv;
  }

  _pop() {
    const heap = this.heap, hf = this.hf;
    const top = heap[0], n = --this.hs;
    if (n > 0) {
      const ln = heap[n], lf = hf[n];
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && hf[c + 1] < hf[c]) c++;
        if (hf[c] >= lf) break;
        heap[i] = heap[c]; hf[i] = hf[c]; i = c;
      }
      heap[i] = ln; hf[i] = lf;
    }
    return top;
  }

  /** A* con holgura mínima `need` (celdas de 1 m). Escribe en out (Vector3 preasignados); devuelve cuántos puntos. */
  findPath(nav, sx, sz, gx, gz, out, need, wheeled, maxNodes = 3000) {
    const mask = wheeled ? 11 : 8;
    if (this._line(nav, sx, sz, gx, gz, need, mask)) { out[0].set(gx, nav.ground[clamp(nav.iz(gz), 0, this.h - 1) * this.w + clamp(nav.ix(gx), 0, this.w - 1)], gz); return 1; }
    const w = this.cw, h = this.ch, cc = this.cc, W = this.w, ground = nav.ground, terr = this.terr;
    // Coste extra por tipo de terreno (barro, agua, pendiente media, fuerte): el jeep lo sufre más que el tanque
    const cMud = wheeled ? 2.5 : 0.8, cWater = wheeled ? 3 : 1.5, cSl = wheeled ? 2 : 0.8, cSteep = wheeled ? 8 : 3;
    const K = 2 * nav.cell;
    const toC = (v, min, n) => clamp(Math.floor((v - min) / K), 0, n - 1);
    const sIx = toC(sx, nav.minX, w), sIz = toC(sz, nav.minZ, h);
    const gIx = toC(gx, nav.minX, w), gIz = toC(gz, nav.minZ, h);
    const start = sIz * w + sIx, goal = gIz * w + gIx;
    const st = ++this.stamp;
    const G = this.g, par = this.par, os = this.os, cs = this.cs;
    this.hs = 0;
    G[start] = 0; par[start] = -1; os[start] = st;
    const h0 = octile(sIx - gIx, sIz - gIz);
    this._push(start, h0);
    let best = start, bestH = h0, expanded = 0, found = false;
    while (this.hs > 0) {
      const cur = this._pop();
      if (cs[cur] === st) continue;
      cs[cur] = st;
      if (cur === goal) { found = true; break; }
      if (++expanded > maxNodes) break;
      const cx = cur % w, cz = (cur - cx) / w;
      const hc = octile(cx - gIx, cz - gIz);
      if (hc < bestH) { bestH = hc; best = cur; }
      const gc = G[cur];
      const yc = ground[(cz * 2) * W + cx * 2];
      for (let k = 0; k < 8; k++) {
        const nx = cx + OCT_DX[k], nz = cz + OCT_DZ[k];
        if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
        const ni = nz * w + nx;
        if (cs[ni] === st || !this._ok(ni, need, start, goal)) continue;
        if (k >= 4 && (cc[cz * w + nx] === 0 || cc[nz * w + cx] === 0)) continue;
        const d = cc[ni];
        const dy = Math.abs(ground[(nz * 2) * W + nx * 2] - yc);
        // Prefiere el centro de los pasos (más holgura) y el terreno llano
        const tc = terr[ni];
        const extra = tc === 0 ? 0 : ((tc & 1) ? cMud : 0) + ((tc & 2) ? cWater : 0) + ((tc & 4) ? cSl : 0) + ((tc & 8) ? cSteep : 0);
        const ng = gc + (k < 4 ? 1 : 1.4142) * (1 + (d < 5 ? (5 - d) * 0.3 : 0) + extra) + dy;
        if (os[ni] === st && ng >= G[ni]) continue;
        os[ni] = st; G[ni] = ng; par[ni] = cur;
        this._push(ni, ng + octile(nx - gIx, nz - gIz) * 1.4);
      }
    }
    const end = found ? goal : best;
    if (end === start) return 0;
    const tmp = this.tmp;
    let n = 0, c = end;
    while (c !== -1 && n < tmp.length) { tmp[n++] = c; c = c === start ? -1 : par[c]; }
    for (let i = 0, j = n - 1; i < j; i++, j--) { const t = tmp[i]; tmp[i] = tmp[j]; tmp[j] = t; }
    // Suavizado con línea "gruesa"; puntos cada ≤ ~30 m para seguir bien las curvas
    let count = 0, ax = sx, az = sz, i = 0;
    const cap = out.length;
    const px = (p) => nav.minX + ((p % w) + 0.5) * K, pz = (p) => nav.minZ + (Math.floor(p / w) + 0.5) * K;
    const lineNeed = Math.min(need, 2);
    while (i < n - 1 && count < cap - 1) {
      let j = Math.min(n - 1, i + 15);
      for (; j > i + 1; j--) if (this._line(nav, ax, az, px(tmp[j]), pz(tmp[j]), lineNeed, mask)) break;
      const p = tmp[j];
      const x = px(p), z = pz(p);
      out[count++].set(x, ground[clamp(nav.iz(z), 0, this.h - 1) * W + clamp(nav.ix(x), 0, W - 1)], z);
      ax = x; az = z; i = j;
    }
    if (found && count < cap) { const y = count ? out[count - 1].y : 0; out[count++].set(gx, y, gz); }
    return count;
  }
}

function octile(dx, dz) { dx = Math.abs(dx); dz = Math.abs(dz); return dx > dz ? dx + 0.4142 * dz : dz + 0.4142 * dx; }

export class Drivers {
  constructor(sys) {
    this.sys = sys;
    this.ctx = sys.ctx;
    this.crews = [];
    this._scanT = 0;
    this._pathBusy = false;
    this._mineList = [];            // minas puestas por bots (para retirar la más vieja de cada uno)
    this._skipId = 0;
    this._filter = (c) => c.id !== this._skipId;
    this.grid = new ClearanceGrid(this.ctx);
    const bus = this.ctx.bus;
    bus.on('ai:respawn', ({ soldier } = {}) => { if (soldier) this._resetSoldier(soldier); });
    // La rejilla de holgura se rehace (como mucho cada 15 s y solo al pedir ruta) cuando cambian los estáticos
    const dirty = (e) => { if (!e?.collider?.userData?.vehicle) this.grid.dirty = true; };
    bus.on('physics:staticRemoved', dirty);
    bus.on('world:navChanged', () => { this.grid.dirty = true; });
    bus.on('game:matchStart', () => { this.grid.dirty = true; this.grid.terrReady = false; this.grid.terrRow = 0; });
  }

  get veh() { return this.ctx.systems.game?.vehicles || null; }
  get _auth() { const n = this.ctx.systems.net; return !n?.inMatch || n.isHost; }

  clear() {
    for (const c of this.crews) this._disband(c, false);
    this.crews.length = 0;
    // Plazas que aún ocupen bots (los soldados desaparecen con la partida)
    const V = this.veh;
    if (V) for (const v of V.list) for (let i = 0; i < v.seats.length; i++) if (v.seats[i].bot) V._clearSeat(v, i);
    this._mineList.length = 0;
  }

  _resetSoldier(s) {
    s.crew = null; s.crewSeat = -1;
    s.rockets = ROCKETS; s.rocketReady = 0; s.rocketRefill = 0;
    s.armorTarget = null; s.armorAim = 0;
    s.repairV = null;
    s.mineReady = this.sys.time + rand(25, 80);
  }

  // ───────────────────────── Bucle (una vez por frame) ─────────────────────────
  update(dt, now) {
    const V = this.veh;
    if (!V || !V.list.length || !this._auth) return;
    // Rejilla de holgura y coste del terreno: se preparan al empezar, sin tirones (por tandas)
    const nav = this.sys.nav, G = this.grid;
    if (nav.built && G.N !== nav.w * nav.h) G.build(nav, now);
    else if (!G.terrReady) G.terrainStep(3);
    this._scanT -= dt;
    if (this._scanT <= 0) {
      this._scanT = SCAN;
      if (!this.sys.matchOver) { this._scanBoard('blue', now); this._scanBoard('red', now); }
      this._scanArmor(now);
    }
    this._pathBusy = false;
    for (let i = this.crews.length - 1; i >= 0; i--) {
      const c = this.crews[i];
      if (!this._crewAlive(c)) { this._disband(c, true); this.crews.splice(i, 1); continue; }
      this._crewUpdate(c, dt, now);
      if (c.done) { this._disband(c, true); this.crews.splice(i, 1); }
    }
  }

  /** Bot dentro de un vehículo: sustituye a movimiento, pensamiento y disparo normales. */
  occupant(s, dt, now) {
    this.sys.renderer.hide(s.team, s.slot);   // al bajar, el bucle normal lo vuelve a escribir
    s.velocity.set(0, 0, 0);
    s.suppression = Math.max(0, s.suppression - 0.28 * dt);
    if (s.targetVisible && s.reactionLeft > 0) s.reactionLeft -= dt;
    if (s.target && (!s.target.alive || now - s.lastSeenTime > 9)) { s.target = null; s.targetVisible = false; }
    const v = s.inVehicle;
    // Hacia dónde mira (la visión usa s.yaw para el campo visual): torreta, ametralladora o barrido lento
    const seat = s.vehicleSeat;
    if (seat === 0) s.yaw = v.T.gun ? v.turretYaw : v.yaw + Math.sin(now * 0.4 + s.index) * 0.6;
    else if (seat === 1 && v.T.seats[1]?.role === 'gunner') s.yaw = v.mgYaw;
    else s.yaw = v.yaw + (s.vehicleSeat % 2 ? 1.2 : -1.2) + Math.sin(now * 0.3 + s.index) * 1.1;
    if (s.target && s.targetVisible) s.yaw = Math.atan2(-(s.target.position.x - s.position.x), -(s.target.position.z - s.position.z));
    // Plaza de artillero: ametralladora
    if (s.vehicleSeat === 1 && v.T.seats[1]?.role === 'gunner') this._gunnerTick(s, v, dt, now);
  }

  // ───────────────────────── Subir a vehículos ─────────────────────────
  _scanBoard(team, now) {
    const V = this.veh;
    const pe = this.ctx.systems.player?.entity;
    for (const v of V.list) {
      if (!v.alive || v.team !== team || v.aiCrew || (v.aiCd || 0) > now || v.hp < v.T.hp * 0.4) continue;
      if (v.seats.some((x) => x.net)) continue;
      // Un jugador cerca probablemente lo quiere para él
      if (pe?.alive && pe.team === team && Math.hypot(pe.position.x - v.pos.x, pe.position.z - v.pos.z) < 18) continue;
      let best = null, bd = BOARD_RANGE;
      for (const s of this.sys.soldiers) {
        if (!s.alive || s.team !== team || s.inVehicle || s.crew || s.reviveTarget || s.repairV) continue;
        if (s.targetVisible && now - s.lastVisibleTime < 3) continue;
        const d = Math.hypot(s.position.x - v.pos.x, s.position.z - v.pos.z);
        if (d >= bd) continue;
        const obj = s.objective;
        const far = obj && s.distTo(obj.position) > FAR_OBJECTIVE;
        if (!far && !this._enemyArmorNear(team, v.pos, 160)) continue;
        bd = d; best = s;
      }
      if (best) { this._makeCrew(v, best, now); return; }    // una tripulación nueva por equipo y pasada
    }
  }

  _makeCrew(v, driver, now) {
    const c = {
      v, members: [driver], seats: [0], state: 'board', t0: now, driverIn: -1,
      path: [], pathN: 0, pathI: 0, flag: null, goal: new THREE.Vector3(), needPath: true, planT: 0,
      tickT: 0, thr: 0, steer: 0, hand: false, stuckT: 0, revT: 0, revSteer: 0, stuckN: 0, holdT: 0,
      gunT: 0, gunTarget: null, gunVeh: null, aimP: new THREE.Vector3(), aimErr: 1, done: false, lastProg: new THREE.Vector3(), stuckAt: new THREE.Vector3(), replanT: 0, fireOk: false, relax: 0,
    };
    for (let i = 0; i < PATH_CAP; i++) c.path.push(new THREE.Vector3());
    v.aiCrew = c;
    driver.crew = c; driver.crewSeat = 0;
    // Escuadra cercana: artillero primero, luego pasajeros
    const want = [];
    const sq = driver.squad;
    if (sq) for (const m of [sq.leader, ...sq.members]) if (m && m !== driver) want.push(m);
    // Sin escuadra (o incompleta), un compañero cercano puede ir de artillero
    for (const s of this.sys.soldiers) if (s !== driver && !want.includes(s) && s.position.distanceToSquared(v.pos) < 20 * 20) want.push(s);
    for (let seat = 1; seat < v.seats.length; seat++) {
      const m = want.find((x) => x && x.isAI && x.alive && x.team === driver.team && !x.inVehicle && !x.crew && !x.reviveTarget
        && x.position.distanceToSquared(v.pos) < SQUAD_RANGE * SQUAD_RANGE && (seat === 1 || x.squad === sq));
      if (!m) continue;
      m.crew = c; m.crewSeat = seat;
      c.members.push(m); c.seats.push(seat);
    }
    for (const m of c.members) { m.objUntil = 0; m.thinkTimer = 0; }
    this.crews.push(c);
  }

  _crewAlive(c) {
    if (!c.v.alive) return false;
    for (let i = 0; i < c.members.length; i++) if (c.members[i].alive && c.members[i].crew === c) return true;
    return false;
  }

  _disband(c, exit) {
    const V = this.veh;
    for (let i = 0; i < c.members.length; i++) {
      const s = c.members[i];
      if (s.crew !== c) continue;
      if (exit && s.inVehicle === c.v && V) {
        V.botExit(c.v, s.vehicleSeat);
        s.pose();
      }
      s.crew = null; s.crewSeat = -1;
      if (s.alive) { s.stop(); s.objUntil = 0; s.thinkTimer = 0; s.stateStart = this.sys.time; }
    }
    if (c.v.aiCrew === c) c.v.aiCrew = null;
    // Si ni siquiera llegaron a subir, el vehículo queda un rato fuera de la lista (puede estar en un sitio raro)
    c.v.aiCd = this.sys.time + (c.state === 'board' ? 60 : 15);
  }

  /** Brain.think(): bots con tarea de tripulación o de ingeniero. true = ya decidido. */
  think(s, now) {
    if (s.inVehicle) return true;
    const c = s.crew;
    if (c) {
      if (c.state !== 'board') { s.crew = null; return false; }
      // Pelea si tiene al enemigo encima; si no, corre a su plaza
      if (s.targetVisible && s.target && s.distTo(s.target.position) < 25) return false;
      this.veh._seatWorld(c.v, s.crewSeat, _v);
      s.moveTo(_v.x, _v.z, 'sprint');
      return true;
    }
    if (s.cls === 'engineer') return this._engineerThink(s, now);
    return false;
  }

  /** Brain.tick(): ingeniero apuntando el LC-90 o reparando. true = gestionado aquí este frame. */
  tick(s, dt, now) {
    if (s.cls !== 'engineer') return false;
    if (s.armorTarget) return this._antiArmorTick(s, dt, now);
    if (s.repairV && s.repairing) {
      const v = s.repairV;
      s.yaw += angDiff(Math.atan2(-(v.pos.x - s.position.x), -(v.pos.z - s.position.z)), s.yaw) * Math.min(1, dt * 6);
      s.aimYaw = s.yaw;
      s.anim.aim += (0 - s.anim.aim) * Math.min(1, dt * 5);
      return true;
    }
    return false;
  }

  // ───────────────────────── Tripulación ─────────────────────────
  _crewUpdate(c, dt, now) {
    const V = this.veh, v = c.v;
    if (c.state === 'board') {
      for (let i = 0; i < c.members.length; i++) {
        const s = c.members[i];
        if (s.crew !== c || s.inVehicle || !s.alive) continue;
        if (Math.hypot(s.position.x - v.pos.x, s.position.z - v.pos.z) < v.T.wid * 0.5 + 2.4) {
          let seat = s.crewSeat;
          if (v.seats[seat].net) seat = v.seats.findIndex((x, k) => k > 0 && !x.net);
          if (seat >= 0 && V.botEnter(v, seat, s)) { s.crewSeat = seat; s.stop(); if (seat === 0) c.driverIn = now; }
        }
      }
      const driver = c.members[0];
      if (!driver.alive || driver.crew !== c) { c.done = true; return; }
      if (now - c.t0 > BOARD_TIMEOUT && c.driverIn < 0) { c.done = true; return; }
      if (c.driverIn >= 0) {
        let waiting = false;
        for (let i = 1; i < c.members.length; i++) {
          const s = c.members[i];
          if (s.crew === c && s.alive && !s.inVehicle) waiting = true;
        }
        if (!waiting || now - c.driverIn > CREW_WAIT) {
          // Los que no llegaron siguen a pie
          for (let i = 1; i < c.members.length; i++) {
            const s = c.members[i];
            if (s.crew === c && !s.inVehicle) { s.crew = null; s.crewSeat = -1; s.objUntil = 0; }
          }
          c.state = 'drive'; c.needPath = true; c.lastProg.copy(v.pos);
        }
      }
      if (driver.inVehicle === v) V.botDrive(v, dt, 0, 0, true);
      return;
    }

    const driver = v.seats[0].bot ? v.seats[0].ent : null;
    if (!driver || driver.crew !== c) {
      // Sin conductor: el artillero del tanque se pasa al puesto de conducción; si no, todos abajo
      const g = v.seats[1]?.bot ? v.seats[1].ent : null;
      if (g && g.crew === c && v.type === 'tank') {
        V.botExit(v, 1);
        if (V.botEnter(v, 0, g)) { g.crewSeat = 0; return; }
      }
      c.done = true; return;
    }
    // Inutilizado o ardiendo: abandonar
    if (v.hp < v.T.hp * 0.25) { c.done = true; return; }

    c.tickT -= dt;
    if (c.tickT <= 0) {
      c.tickT = TICK;
      this._driveThink(c, driver, now);
      if (v.T.gun) this._tankGunThink(c, driver, now);
    }
    if (v.T.gun) {
      if (c.gunTarget || c.gunVeh) {
        c.aimErr = V.botAimTurret(v, c.aimP, dt);
        if (c.aimErr < 0.02 + (1 - driver.skill) * 0.01 && c.fireOk && v.reload <= 0) { V.botFireGun(v); c.fireOk = false; }
      } else V.botAimTurret(v, _v.set(v.pos.x - Math.sin(v.yaw) * 50, v.pos.y + 2, v.pos.z - Math.cos(v.yaw) * 50), dt);
    }
    V.botDrive(v, dt, c.thr, c.steer, c.hand);
  }

  /** Objetivo, ruta y mandos (10 Hz). */
  _driveThink(c, s, now) {
    const v = c.v, V = this.veh, T = v.T;
    // Bandera objetivo (la decide el comandante de la IA); se revisa cada pocos segundos
    if (!c.flag || now > c.planT) {
      const f = s.objective && (s.objective.owner !== s.team || !c.flag) ? s.objective : this.sys.chooseObjective(s);
      c.planT = now + 8;
      if (f && f !== c.flag) { c.flag = f; c.needPath = true; s.objective = f; s.objUntil = now + 40; }
    }
    if (!c.flag) { c.thr = 0; c.steer = 0; c.hand = true; return; }
    const fp = c.flag.position;
    const R = c.flag.radius || 12;
    const stopAt = T.armored ? R + 28 : R + 6;
    const dFlag = Math.hypot(fp.x - v.pos.x, fp.z - v.pos.z);

    // Llegada
    if (dFlag < stopAt) {
      c.thr = Math.abs(v.speed) > 0.6 ? -Math.sign(v.speed) : 0; c.steer = 0; c.hand = Math.abs(v.speed) < 3;
      if (Math.abs(v.speed) < 1.2) {
        if (!T.armored) { c.done = true; return; }
        // Tanque: se queda de apoyo; cuando la bandera es nuestra y no hay nada que batir, a por la siguiente
        c.holdT += TICK;
        if (c.flag.owner === s.team && !c.gunTarget && !c.gunVeh && c.holdT > 12) { c.flag = null; c.holdT = 0; c.planT = 0; }
      }
      return;
    }
    c.holdT = 0;

    // Ruta (una búsqueda A* por frame entre todas las tripulaciones)
    // Ruta: como mucho una búsqueda (o una reconstrucción de la rejilla) por frame entre todas las tripulaciones.
    // Mientras llega, se sigue la ruta anterior.
    if (c.needPath && !this._pathBusy) {
      this._pathBusy = true;
      const nav = this.sys.nav, G = this.grid;
      if (nav.built && ((G.dirty && now - G.builtAt > 15) || G.N !== nav.w * nav.h)) G.build(nav, now);
      else {
        let n = 0;
        try {
          // Holgura en celdas (distancia al obstáculo): jeep 3, tanque 4; sin ruta, se relaja en frames siguientes
          if (nav.built) n = G.findPath(nav, v.pos.x, v.pos.z, fp.x, fp.z, c.path, (T.wheeled ? 3 : 4) - c.relax, !!T.wheeled);
        } catch (err) { console.warn('[ai] ruta de vehículo', err); n = 0; }
        if (n === 0 && nav.built && c.relax < 2) c.relax++;
        else {
          if (n === 0) { c.path[0].set(fp.x, v.pos.y, fp.z); n = 1; }
          c.pathN = n; c.pathI = 0; c.relax = 0; c.needPath = false;
          c.goal.set(fp.x, 0, fp.z);
        }
      }
    }
    if (c.pathN === 0) { c.thr = 0; c.hand = true; return; }

    // Marcha atrás tras atascarse
    if (c.revT > 0) {
      c.revT -= TICK;
      c.thr = -1; c.steer = c.revSteer; c.hand = false;
      if (c.revT <= 0) { c.needPath = true; c.lastProg.copy(v.pos); c.stuckT = 0; }
      return;
    }

    // Avanza el índice de ruta: puntos alcanzados o ya rebasados
    const x = v.pos.x, z = v.pos.z;
    while (c.pathI < c.pathN - 1) {
      const p = c.path[c.pathI], q = c.path[c.pathI + 1];
      const dx = q.x - p.x, dz = q.z - p.z;
      const L2 = dx * dx + dz * dz || 1;
      const t = ((x - p.x) * dx + (z - p.z) * dz) / L2;
      const dp = Math.hypot(p.x - x, p.z - z);
      // Alcanzado, rebasado, o el primero de la ruta queda detrás y cerca (no dar la vuelta para pisarlo)
      if (dp < 4 || t > 0 || (dp < 10 && (p.x - x) * -Math.sin(v.yaw) + (p.z - z) * -Math.cos(v.yaw) < 0)) c.pathI++;
      else break;
    }
    // Punto adelantado sobre la ruta
    const sp = Math.abs(v.speed);
    let look = 5 + sp * 0.75;
    let ax = x, az = z, i = c.pathI;
    let px = x, pz = z;
    while (i < c.pathN) {
      const q = c.path[i];
      const seg = Math.hypot(q.x - px, q.z - pz);
      if (seg >= look) { const k = look / (seg || 1); ax = px + (q.x - px) * k; az = pz + (q.z - pz) * k; look = 0; break; }
      look -= seg; px = q.x; pz = q.z; ax = px; az = pz; i++;
    }
    const yawT = Math.atan2(-(ax - x), -(az - z));
    const err = angDiff(yawT, v.yaw);
    // Curva siguiente: cuánto cambia el rumbo en los próximos ~25 m
    let turn = 0;
    {
      let ldist = 0, hx = x, hz = z, prevYaw = v.yaw;
      for (let k = c.pathI; k < c.pathN && ldist < 25; k++) {
        const q = c.path[k];
        const seg = Math.hypot(q.x - hx, q.z - hz);
        if (seg < 0.5) continue;
        const y = Math.atan2(-(q.x - hx), -(q.z - hz));
        turn = Math.max(turn, Math.abs(angDiff(y, prevYaw)));
        prevYaw = y; ldist += seg; hx = q.x; hz = q.z;
      }
    }
    const vmax = T.wheeled ? 19 : T.maxSpeed;
    let vT = vmax;
    vT = Math.min(vT, T.wheeled ? 22 - turn * 13 : vmax * (1 - turn * 0.4));
    if (Math.abs(err) > 0.5) vT = Math.min(vT, T.wheeled ? 7 : 2.5);
    if (Math.abs(err) > 1.2) vT = Math.min(vT, T.wheeled ? 3.5 : 1.2);
    const dEnd = dFlag - stopAt;
    vT = Math.min(vT, 2.5 + dEnd * (T.wheeled ? 0.45 : 0.25));
    vT = Math.max(vT, T.wheeled ? 3 : 1);
    let steer = clamp(err * (T.wheeled ? 2.2 : 2.6), -1, 1);

    // Obstáculos delante: caja de sondeo; si choca, prueba a los lados
    const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw);
    const probe = 3 + sp * 0.7;
    if (this._blocked(v, fx, fz, probe)) {
      const l = this._blocked(v, -Math.sin(v.yaw + 0.6), -Math.cos(v.yaw + 0.6), probe);
      const r = this._blocked(v, -Math.sin(v.yaw - 0.6), -Math.cos(v.yaw - 0.6), probe);
      if (!l || !r) steer = !l && (r || err > 0) ? 1 : -1;
      vT = Math.min(vT, 4);
    }
    // Aliados delante: frena
    if (this._friendAhead(v, s, fx, fz, 4 + sp * 0.8)) vT = 0;

    let thr;
    if (vT <= 0) thr = v.speed > 0.5 ? -1 : 0;
    else thr = v.speed < vT - 0.8 ? 1 : v.speed > vT + 1.5 ? -1 : (T.wheeled ? 0.35 : 1);
    // El tanque gira sobre sus orugas: con mucho error de rumbo, para y pivota en el sitio
    if (!T.wheeled && Math.abs(err) > 0.75) {
      thr = Math.abs(v.speed) > 0.6 ? -Math.sign(v.speed) : 0;
      steer = err > 0 ? 1 : -1;
    }
    c.thr = thr; c.steer = steer; c.hand = false;

    // Atasco: sin avanzar con acelerador → marcha atrás girando al otro lado y nueva ruta
    if (thr > 0) {
      if (v.pos.distanceToSquared(c.lastProg) > 4) { c.lastProg.copy(v.pos); c.stuckT = 0; }
      else c.stuckT += TICK;
      if (c.stuckT > (T.wheeled ? 2 : 3.5)) {
        c.stuckN++;
        c.stuckAt.copy(v.pos);
        // Atascado ya cerca de la bandera (calles del pueblo): se bajan y siguen a pie
        if (c.stuckN > 5 || (dFlag < 70 && c.stuckN > 1 && !T.armored)) { c.done = true; return; }
        c.revT = T.wheeled ? 1.6 : 2.6; c.revSteer = steer > 0 ? -1 : 1; c.stuckT = 0;
      }
    } else c.lastProg.copy(v.pos);
    // Si se sale mucho de la ruta (distancia al tramo actual), replanificar
    const q = c.path[Math.min(c.pathI, c.pathN - 1)];
    const p = c.pathI > 0 ? c.path[c.pathI - 1] : null;
    let off;
    if (p) {
      const dx = q.x - p.x, dz = q.z - p.z, L2 = dx * dx + dz * dz || 1;
      const t = clamp(((x - p.x) * dx + (z - p.z) * dz) / L2, 0, 1);
      off = Math.hypot(p.x + dx * t - x, p.z + dz * t - z);
    } else off = Math.hypot(q.x - x, q.z - z) > 40 ? 99 : 0;
    if (off > 14 && now > c.replanT) { c.needPath = true; c.replanT = now + 4; }
    // Ruta parcial (búsqueda con presupuesto agotado): al llegar a su final, se pide la siguiente
    const last = c.path[c.pathN - 1];
    if (c.pathI >= c.pathN - 1 && Math.hypot(last.x - x, last.z - z) < 8 && dFlag > stopAt + 12 && now > c.replanT) { c.needPath = true; c.replanT = now + 2; }
    // Buen avance: se olvidan los atascos viejos
    if (c.stuckN > 0 && v.pos.distanceToSquared(c.stuckAt) > 40 * 40) c.stuckN = 0;
  }

  _blocked(v, fx, fz, dist) {
    const { physics } = this.ctx;
    const V = this.veh;
    const hw = v.T.wid * 0.38;
    const x0 = v.pos.x + fx * (v.T.len * 0.5), z0 = v.pos.z + fz * (v.T.len * 0.5);
    const x1 = x0 + fx * dist, z1 = z0 + fz * dist;
    _box.min.set(Math.min(x0, x1) - hw, v.pos.y + 0.7, Math.min(z0, z1) - hw);
    _box.max.set(Math.max(x0, x1) + hw, v.pos.y + v.T.hgt, Math.max(z0, z1) + hw);
    _list.length = 0;
    const list = physics.queryBox(_box, _list);
    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (c.id === v.colliderId || c.box.max.y <= v.pos.y + 0.7) continue;
      if (c.destructible && V._canCrush(v, c)) continue;
      // La caja es alineada a los ejes: comprueba que el obstáculo cae de verdad en el pasillo
      const qx = Math.min(c.box.max.x, Math.max(c.box.min.x, (x0 + x1) / 2));
      const qz = Math.min(c.box.max.z, Math.max(c.box.min.z, (z0 + z1) / 2));
      const rx = qx - x0, rz = qz - z0;
      const along = rx * fx + rz * fz, side = Math.abs(rx * fz - rz * fx);
      if (along > -1 && along < dist + 1 && side < hw + 0.6) return true;
    }
    return false;
  }

  _friendAhead(v, driver, fx, fz, dist) {
    const list = this.ctx.entities.list;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e.alive || e.inVehicle || e.team !== driver.team) continue;
      const dx = e.position.x - v.pos.x, dz = e.position.z - v.pos.z;
      const along = dx * fx + dz * fz;
      if (along < 0 || along > dist + v.T.len * 0.5) continue;
      if (Math.abs(dx * fz - dz * fx) < v.T.wid * 0.5 + 0.8) return true;
    }
    return false;
  }

  // ───────────────────────── Cañón del tanque ─────────────────────────
  _tankGunThink(c, s, now) {
    const v = c.v, V = this.veh;
    c.gunT -= TICK;
    if (c.gunT <= 0) {
      c.gunT = 0.5;
      c.gunVeh = this._findArmor(s.team, v.mesh.turret.getWorldPosition(_v2), 350, v);
      c.gunTarget = null;
      if (!c.gunVeh && s.target && s.targetVisible && s.target.alive) {
        // Soldados: cañón si son un grupo o no hay artillero que se encargue
        const t = s.target;
        let group = 0;
        for (const e of this.ctx.entities.list) if (e.alive && e.team === t.team && e.position.distanceToSquared(t.position) < 64) group++;
        const d = s.distTo(t.position);
        if (d > 20 && (group >= 2 || !v.seats[1]?.bot)) c.gunTarget = t;
      }
      c.fireOk = false;
    }
    // Punto de mira con error según la pericia (se recalcula a 10 Hz)
    const err = (1 - s.skill) * 0.012 + 0.003;
    if (c.gunVeh) {
      const t = c.gunVeh;
      const d = v.pos.distanceTo(t.pos);
      const tof = d / v.T.gun.speed;
      c.aimP.set(t.pos.x - Math.sin(t.yaw) * t.speed * tof, t.pos.y + 1.1, t.pos.z - Math.cos(t.yaw) * t.speed * tof);
      c.aimP.x += (Math.random() - 0.5) * d * err; c.aimP.z += (Math.random() - 0.5) * d * err;
      c.fireOk = true;
    } else if (c.gunTarget) {
      const t = c.gunTarget;
      const d = s.distTo(t.position);
      c.aimP.set(t.position.x, t.position.y + 0.4, t.position.z);
      c.aimP.x += (Math.random() - 0.5) * d * err; c.aimP.z += (Math.random() - 0.5) * d * err;
      c.fireOk = s.reactionLeft <= 0;
    }
  }

  /** Blindado enemigo más interesante con línea de visión desde `from` (o null). */
  _findArmor(team, from, range, self = null) {
    const V = this.veh;
    let best = null, bs = -Infinity;
    for (const o of V.list) {
      if (o === self || !o.alive) continue;
      const ot = V.occupantTeam(o);
      if (!ot || ot === team) continue;
      const d = Math.hypot(o.pos.x - from.x, o.pos.z - from.z);
      if (d > range) continue;
      const score = (o.T.armored ? 120 : 60) - d * 0.3;
      if (score <= bs || !this._seeVehicle(from, o, self)) continue;
      bs = score; best = o;
    }
    return best;
  }

  _enemyArmorNear(team, p, range) {
    const V = this.veh;
    for (const o of V.list) {
      if (!o.alive || !o.T.armored) continue;
      const ot = V.occupantTeam(o);
      if (ot && ot !== team && Math.hypot(o.pos.x - p.x, o.pos.z - p.z) < range) return true;
    }
    return false;
  }

  _seeVehicle(from, o, self) {
    _d.set(o.pos.x - from.x, o.pos.y + 1.1 - from.y, o.pos.z - from.z);
    const len = _d.length();
    if (len < 1) return true;
    _d.divideScalar(len);
    this._skipId = self ? self.colliderId : 0;
    const hit = this.ctx.physics.raycast(from, _d, len + 2, { entities: false, filter: this._filter });
    return !hit || hit.collider?.userData?.vehicle === o.id || hit.distance > len - 1.5;
  }

  // ───────────────────────── Artillero (ametralladora) ─────────────────────────
  _gunnerTick(s, v, dt, now) {
    const V = this.veh;
    const t = s.target;
    let P = null;
    if (t && t.alive && s.targetVisible && s.distTo(t.position) < 260) {
      P = _v.set(t.position.x, t.position.y + (t.height || 1.7) * 0.55, t.position.z);
      if (t.velocity) P.addScaledVector(t.velocity, s.distTo(t.position) / 860);
    }
    // Ráfagas: dispara un rato y descansa
    if (P && s.reactionLeft <= 0) {
      if (s.mgBurst > 0) s.mgBurst -= dt;
      else if (now > (s.mgPause || 0)) s.mgBurst = rand(0.6, 1.4);
      if (s.mgBurst <= 0 && !(now < (s.mgPause || 0))) s.mgPause = now + rand(0.35, 0.9);
    } else s.mgBurst = 0;
    V.botGunner(v, s, P, dt, s.mgBurst > 0, 2 + (1 - s.skill) * 3);
  }

  // ───────────────────────── Ingenieros ─────────────────────────
  _scanArmor(now) {
    const V = this.veh;
    const anyArmor = V.list.some((o) => o.alive && V.occupantTeam(o));
    for (const s of this.sys.soldiers) {
      if (s.cls !== 'engineer' || !s.alive || s.inVehicle) continue;
      if (s.rockets === undefined) this._resetSoldier(s);
      // Reabastecimiento lento de cohetes
      if (s.rockets < ROCKETS && now > s.rocketRefill) { s.rockets++; s.rocketRefill = now + ROCKET_REFILL; }
      if (!anyArmor || s.rockets <= 0) { this._dropArmor(s); continue; }
      // Con infantería encima, el fusil primero
      if (s.targetVisible && s.target && !s.target.inVehicle && s.distTo(s.target.position) < 25) { this._dropArmor(s); continue; }
      const prev = s.armorTarget;
      const t = this._findArmor(s.team, s.getEyePosition(_v2), ROCKET_RANGE);
      if (t !== prev) {
        if (!t) { this._dropArmor(s); continue; }
        s.armorTarget = t; s.armorAim = 0; s.stop(); this.sys.callout(s, 'contact');
      }
    }
  }

  _dropArmor(s) {
    if (s.armorTarget) s.wantCrouch = false;
    s.armorTarget = null;
  }

  _antiArmorTick(s, dt, now) {
    const v = s.armorTarget;
    const V = this.veh;
    if (!v.alive || !V.occupantTeam(v) || V.occupantTeam(v) === s.team || s.rockets <= 0) { s.armorTarget = null; s.wantCrouch = false; return false; }
    const eye = s.getEyePosition(_v2);
    const d = Math.hypot(v.pos.x - eye.x, v.pos.z - eye.z);
    if (d > ROCKET_RANGE * 1.2) { s.armorTarget = null; s.wantCrouch = false; return false; }
    // Punto de mira: centro del vehículo, adelantado según su velocidad y elevado por la caída del cohete
    const tof = d / 52;
    _v.set(v.pos.x - Math.sin(v.yaw) * v.speed * tof * 0.8, v.pos.y + 1.0 + 0.5 * 3.2 * tof * tof, v.pos.z - Math.cos(v.yaw) * v.speed * tof * 0.8);
    const dx = _v.x - eye.x, dy = _v.y - eye.y, dz = _v.z - eye.z;
    const yawT = Math.atan2(-dx, -dz), pitchT = Math.atan2(dy, Math.max(0.5, Math.hypot(dx, dz)));
    s.yaw += clamp(angDiff(yawT, s.yaw), -3 * dt, 3 * dt);
    s.aimYaw = s.yaw;
    const a = s.anim;
    a.pitch += (pitchT - a.pitch) * Math.min(1, dt * 5);
    a.aim += (1 - a.aim) * Math.min(1, dt * 4);
    s.wantCrouch = true;
    s.aiming = true;
    if (Math.abs(angDiff(yawT, s.yaw)) < 0.05) s.armorAim += dt;
    if (s.armorAim > 1.6 - s.skill * 0.8 && now > s.rocketReady && !this.sys.matchOver) {
      this._fireRocket(s, eye, _v, d);
      s.armorAim = 0.3;
    }
    return true;
  }

  _fireRocket(s, eye, P, d) {
    const err = 0.008 + (1 - s.skill) * 0.025 + s.suppression * 0.03;
    _d.subVectors(P, eye).normalize();
    _d.x += (Math.random() - 0.5) * err * 2; _d.y += (Math.random() - 0.5) * err; _d.z += (Math.random() - 0.5) * err * 2;
    _d.normalize();
    const o = _v.copy(eye).addScaledVector(_d, 0.8);
    o.y -= 0.12;
    const w = this.ctx.systems.weapons;
    if (!w?.fireRocket) return;
    w.fireRocket({ origin: o.clone(), direction: _d.clone(), owner: s, team: s.team });
    s.rockets--;
    s.rocketReady = this.sys.time + ROCKET_RELOAD;
    if (s.rockets < ROCKETS && s.rocketRefill < this.sys.time) s.rocketRefill = this.sys.time + ROCKET_REFILL;
    s.anim.kick = 1;
    this.ctx.bus.emit('weapon:fire', {
      weapon: 'Lanzacohetes LC-90', origin: o.clone(), direction: _d.clone(), owner: s, team: s.team,
      isPlayer: false, suppressed: false, muzzlePosition: o.clone(), rocket: true,
    });
  }

  /** Reparar vehículos propios y sembrar minas (desde Brain.think). true = el bot está ocupado en ello. */
  _engineerThink(s, now) {
    if (s.rockets === undefined) this._resetSoldier(s);
    if (s.armorTarget) return true;
    const V = this.veh;
    if (!V) return false;
    const fighting = s.target && (s.targetVisible || now - s.lastSeenTime < 2.5);
    // Reparación en curso
    if (s.repairV) {
      const v = s.repairV;
      if (fighting || !v.alive || v.hp >= v.T.hp - 1 || now > s.repairUntil || Math.abs(v.speed) > 2.5 || !V.isFriendly(v, s.team)) {
        if (v.aiRepairer === s) v.aiRepairer = null;
        s.repairV = null; s.repairing = false; s.wantCrouch = false;
        return false;
      }
      const reach = v.T.wid * 0.5 + 1.6;
      const d = Math.hypot(v.pos.x - s.position.x, v.pos.z - s.position.z) - v.T.len * 0.25;
      if (d > reach) {
        s.repairing = false; s.wantCrouch = false;
        if (!s.hasGoal || s.goal.distanceToSquared(v.pos) > 16) {
          // Al lado del vehículo, por el lado en que viene
          const ang = Math.atan2(s.position.x - v.pos.x, s.position.z - v.pos.z);
          s.moveTo(v.pos.x + Math.sin(ang) * (v.T.wid * 0.5 + 1), v.pos.z + Math.cos(ang) * (v.T.wid * 0.5 + 1), 'run');
        }
        s.repairLast = now;
        return true;
      }
      s.stop(); s.wantCrouch = true; s.repairing = true;
      const amount = REPAIR_RATE * Math.min(0.7, now - (s.repairLast || now));
      s.repairLast = now;
      if (amount > 0) V.repair(v, amount, s);
      // Chispas (solo si se ven)
      if (s.distToCam < 70 && Math.random() < 0.7) {
        const fx = this.ctx.systems.effects;
        _v.set(v.pos.x, v.pos.y + 0.9, v.pos.z);
        _d.set(s.position.x - v.pos.x, 0, s.position.z - v.pos.z).normalize();
        _v.addScaledVector(_d, v.T.wid * 0.45);
        try { fx?.spawnImpact?.(_v, _d, 'metal', _d); } catch { /* */ }
      }
      return true;
    }
    if (fighting) return false;
    // Buscar un vehículo propio dañado y parado cerca (cada ~2 s)
    if (now > (s.repairScanT || 0)) {
      s.repairScanT = now + rand(1.6, 2.6);
      for (const v of V.list) {
        if (!v.alive || v.hp > v.T.hp * 0.75 || Math.abs(v.speed) > 1.5 || !V.isFriendly(v, s.team)) continue;
        if (v.aiRepairer && v.aiRepairer !== s && v.aiRepairer.alive && v.aiRepairer.repairV === v) continue;
        if (Math.hypot(v.pos.x - s.position.x, v.pos.z - s.position.z) > 50) continue;
        s.repairV = v; s.repairUntil = now + 30; s.repairLast = now; v.aiRepairer = s;
        return true;
      }
    }
    this._maybeMine(s, now);
    return false;
  }

  /** Mina antitanque en un camino (asfalto o tierra), lejos de la base propia y de otras minas. */
  _maybeMine(s, now) {
    if (now < s.mineReady || s.state !== 'objective' || !s.hasGoal) return;
    s.mineReady = now + rand(20, 40);
    const V = this.veh, sup = this.ctx.systems.game?.support;
    if (!sup?.placeItem || !V.list.some((o) => o.alive && o.team !== s.team)) return;
    const { physics } = this.ctx;
    const surf = physics.getSurfaceAt(s.position.x, s.position.z);
    if (surf !== 'asphalt' && surf !== 'dirt') return;
    const base = this.sys._basePoints(s.team)[0];
    if (base && Math.hypot(base.x - s.position.x, base.z - s.position.z) < 70) return;
    let mine = 0;
    for (const it of sup.items) {
      if (it.kind !== 'atmine') continue;
      if (it.team === s.team && it.pos.distanceToSquared(s.position) < 30 * 30) return;
      if (it.owner === s) mine++;
    }
    if (Math.random() < 0.5) return;
    _v.copy(s.position);
    _v.y = physics.getHeightAt(_v.x, _v.z);
    const it = sup.placeItem('atmine', _v, s.team, s);
    if (!it) return;
    this._mineList.push(it);
    // Cada bot mantiene como mucho MINES_PER_BOT (y nunca más que el jugador): la más vieja desaparece
    if (mine + 1 > Math.min(MINES_PER_BOT, MAX_AT_MINES)) {
      const old = this._mineList.find((x) => x.owner === s && x !== it && sup.items.includes(x));
      if (old) sup._removeItem(old);
    }
    for (let i = this._mineList.length - 1; i >= 0; i--) if (!sup.items.includes(this._mineList[i])) this._mineList.splice(i, 1);
    s.mineReady = now + rand(70, 140);
  }
}
