// Vehículos: jeep de mando y tanque ligero (uno de cada por bando, junto a la base).
//   F cerca de un vehículo: subir a la plaza libre más cercana · F dentro: bajar · F1–F4: cambiar de plaza
//   Conductor: W/S acelerar/frenar · A/D girar · Espacio: freno de mano
//   Tanque (conductor): la torreta sigue a la cámara; clic izquierdo dispara el cañón (proyectil balístico + explosión).
//   Artillero (jeep y tanque): ametralladora montada con el ratón; se recalienta con ráfagas largas.
//   Pasajeros: solo viajan (vista libre).
// Conducción arcade sobre el terreno (4 puntos de apoyo → cabeceo y alabeo), choques con los estáticos del
// mundo (el tanque derriba vallas, sacos y muros del pueblo), atropellos y daño por explosiones.
// El vehículo es un estático móvil del mundo físico: frena balas, tapa la visión y empuja a los soldados.
// Daño visible: humo gris por debajo del 50 %, humo negro y llamas por debajo del 25 %, chispas en los impactos;
// destruido queda el casco calcinado hasta que reaparece (el jeep en la bandera propia más adelantada, el tanque en la base).
// Los ingenieros lo reparan con el soplete: `repair(v, amount, by)` → 'vehicle:repaired'.
//
// Red (anfitrión en estrella): quien conduce es la autoridad del vehículo y emite su estado ('Vs', 15 Hz);
// los que van sin conductor son del anfitrión, que además manda el estado de todos cada segundo ('VS', con
// las plazas ocupadas, para entradas tardías).
//   Vq petición de plaza {id, s} → Vo plaza asignada {id, s, d} · Vx bajar {id, s} · Vf disparo de cañón (réplica)
//   Vh daño → autoridad · Vb reparación → autoridad · Vk destruido · Vr reaparece {id, p, y}
//   Vg puntería de la ametralladora {id, a:[yaw, pitch]} · Vl cohete lanzado (réplica) · Vm mina detonada (réplica)
import * as THREE from 'three';
import { smokePuff, flame } from '../effects/recipes.js';
import { buildJeepModel, JEEP_DIM } from './jeepModel.js';

// Ametralladora montada (plaza del artillero en jeep y tanque)
const MG = {
  name: 'Ametralladora montada', rpm: 620, damage: 30, speed: 860, spread: 0.0065, tracerEvery: 2,
  heatPerShot: 0.024, cool: 0.32, unlockAt: 0.35, slew: 6,
};

export const VEHICLE_TYPES = {
  jeep: {
    id: 'jeep', name: 'Jeep de mando', hp: 420, maxSpeed: 23.5, reverse: 7, accel: 8.5, brake: 17, drag: 2.6,
    turn: 1.75, len: 4.1, wid: 1.95, hgt: 1.75, camDist: 7.2, camH: 2.2,
    // Manejo con ruedas (ver _wheeledDrive): marchas con su velocidad tope y aceleración, cambio con pausa
    wheeled: true,
    gears: [{ top: 6.5, acc: 8.6 }, { top: 12, acc: 6.8 }, { top: 18, acc: 5.2 }, { top: 24, acc: 3.9 }],
    shiftTime: 0.32, grip: 1.35,
    armored: false, dmgMul: 1.4, crush: ['wood', 'fence', 'hay', 'cloth', 'foliage'],
    // Plazas: p = pies del ocupante (espacio local de `parent`), side = puerta por la que se baja (-1 izq., 1 der.)
    seats: [
      { name: 'Conductor', role: 'driver', parent: 'body', p: [-0.4, 0.2, 0.08], side: -1 },
      { name: 'Ametrallador', role: 'gunner', parent: 'body', p: [0, 0.62, 1.1], side: -1 },
      { name: 'Copiloto', role: 'passenger', parent: 'body', p: [0.4, 0.2, 0.08], side: 1 },
      { name: 'Pasajero', role: 'passenger', parent: 'body', p: [0.62, 0.45, 1.25], side: 1 },
    ],
    mg: { parent: 'body', p: [0, 1.6, 0.68], pitch: [-0.32, 0.6] },
    engine: [0, 1.3, -1.15],        // capó: de aquí sale el humo del motor
    respawnAt: 'front',             // reaparece en la bandera propia más adelantada (o en la base)
  },
  tank: {
    // Lento y tosco: acelera con pereza, gira poco y la torreta se mueve despacio.
    id: 'tank', name: 'Tanque ligero M-24', hp: 1000, maxSpeed: 6.2, reverse: 2.4, accel: 1.5, brake: 4.5, drag: 3.2,
    turn: 0.48, steerResp: 1.8, len: 5.6, wid: 3.0, hgt: 2.45, camDist: 10.5, camH: 3.4,
    armored: true, dmgMul: 0.85, crush: ['wood', 'fence', 'hay', 'cloth', 'foliage', 'sandbag', 'brick', 'plaster', 'stone', 'concrete', 'metal'],
    // Blindaje por zonas (multiplicador de daño explosivo): frontal, lateral, trasero, desde arriba y por debajo (minas).
    armor: { front: 0.65, side: 1.25, rear: 1.9, top: 1.5, belly: 1.6 },
    traverse: 0.42, elevate: 0.22,      // rad/s de torreta y cañón
    gun: { name: 'Cañón 75 mm', reload: 5.5, speed: 165, gravity: 5, damage: 280, radius: 7.5 },
    seats: [
      { name: 'Conductor y cañón', role: 'driver', parent: 'body', p: [0, 0.5, 0.2], side: -1 },
      { name: 'Ametralladora de torreta', role: 'gunner', parent: 'turret', p: [-0.45, 0.2, 0.35], side: 1 },
    ],
    mg: { parent: 'turret', p: [-0.45, 1.12, 0.05], pitch: [-0.25, 0.55] },
    engine: [0, 1.85, 1.75],        // cubierta trasera del motor
    respawnAt: 'base',
  },
};

// Mirilla del artillero (clic derecho): campo de visión y marcas de distancia del retículo.
const SIGHT_FOV = 17;
const SIGHT_RANGES = [200, 400, 600, 800];
const CRIPPLED_AT = 0.35;              // por debajo de este % de vida, orugas dañadas: va a media velocidad

// Superficies para el jeep: mu = agarre, roll = resistencia a rodar (m/s²), visc = resistencia que crece
// con la velocidad, slide = ángulo de derrape (rad) al que se llega con el volante a tope, bump = amplitud
// de los baches (m), dust = color del polvo que levanta al derrapar.
const SURF = {
  asphalt: { mu: 1.25, slide: 0.16, roll: 0.35, visc: 0, bump: 0.006, dust: null },
  rock: { mu: 0.95, slide: 0.26, roll: 0.6, visc: 0.01, bump: 0.05, dust: [0.55, 0.52, 0.47] },
  dirt: { mu: 0.85, slide: 0.32, roll: 0.5, visc: 0.015, bump: 0.032, dust: [0.66, 0.56, 0.42] },
  grass: { mu: 0.72, slide: 0.36, roll: 0.55, visc: 0.02, bump: 0.026, dust: [0.5, 0.48, 0.34] },
  mud: { mu: 0.42, slide: 0.5, roll: 1.1, visc: 0.08, bump: 0.04, dust: [0.36, 0.28, 0.2] },
};
const ANIM_RANGE = 130;                // más lejos no se animan suspensión ni balanceo

const RESPAWN_TIME = 40;               // destruido → reaparece (el casco calcinado se queda hasta entonces)
const SINK_TIME = 1.6;                 // últimos segundos: el pecio se hunde en el suelo antes de desaparecer
const ENTER_RANGE = 3.6;
const SEND_HZ = 15;
const MG_HZ = 10;
const BOT_SEND_HZ = 12;              // estado de los vehículos que conduce la IA (lo envía el anfitrión)
const SEAT_KEYS = ['F1', 'F2', 'F3', 'F4'];
const UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _d = new THREE.Vector3();
const _box = new THREE.Box3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const r2 = (x) => Math.round(x * 100) / 100;
const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));


// ───────────────────────── Modelos procedurales ─────────────────────────
let _mats = null;
function mats() {
  if (_mats) return _mats;
  _mats = {
    olive: new THREE.MeshStandardMaterial({ color: 0x4d5531, roughness: 0.78, metalness: 0.2 }),
    oliveDark: new THREE.MeshStandardMaterial({ color: 0x3a4026, roughness: 0.8, metalness: 0.2 }),
    steel: new THREE.MeshStandardMaterial({ color: 0x2b2d2a, roughness: 0.55, metalness: 0.7 }),
    rubber: new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.95 }),
    track: new THREE.MeshStandardMaterial({ color: 0x1e1d1b, roughness: 0.9, metalness: 0.4 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x8fa3ad, roughness: 0.1, metalness: 0.2, transparent: true, opacity: 0.35 }),
    seat: new THREE.MeshStandardMaterial({ color: 0x3b2f22, roughness: 0.9 }),
    uniform: new THREE.MeshStandardMaterial({ color: 0x55573c, roughness: 0.9 }),
    skin: new THREE.MeshStandardMaterial({ color: 0xc79a7a, roughness: 0.8 }),
    burnt: new THREE.MeshStandardMaterial({ color: 0x171513, roughness: 1, metalness: 0.1 }),
    blue: new THREE.MeshStandardMaterial({ color: 0x3f7fd8, roughness: 0.6 }),
    red: new THREE.MeshStandardMaterial({ color: 0xc8392e, roughness: 0.6 }),
    star: new THREE.MeshStandardMaterial({ color: 0xd8d3c0, roughness: 0.7 }),
  };
  return _mats;
}

function box(parent, w, h, d, m, x = 0, y = 0, z = 0) {
  const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  o.position.set(x, y, z); o.castShadow = true; o.receiveShadow = true; parent.add(o); return o;
}
function cyl(parent, r, len, m, x, y, z, axis = 'x', seg = 14) {
  const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, seg), m);
  if (axis === 'x') o.rotation.z = Math.PI / 2; else if (axis === 'z') o.rotation.x = Math.PI / 2;
  o.position.set(x, y, z); o.castShadow = true; o.receiveShadow = true; parent.add(o); return o;
}

function driverFigure(M) {
  const g = new THREE.Group();
  box(g, 0.46, 0.55, 0.3, M.uniform, 0, 0.32, 0);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 8), M.skin); head.position.set(0, 0.72, -0.02); g.add(head);
  const helm = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), M.oliveDark); helm.position.set(0, 0.76, -0.02); g.add(helm);
  box(g, 0.1, 0.1, 0.42, M.uniform, -0.18, 0.42, -0.25);
  box(g, 0.1, 0.1, 0.42, M.uniform, 0.18, 0.42, -0.25);
  return g;
}

/** Artillero de pie tras la ametralladora (cuelga del grupo de giro del arma: la sigue al girar). */
function gunnerFigure(M) {
  const g = new THREE.Group();
  box(g, 0.46, 0.62, 0.3, M.uniform, 0, -0.38, 0.62);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 8), M.skin); head.position.set(0, 0.06, 0.6); g.add(head);
  const helm = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), M.oliveDark); helm.position.set(0, 0.1, 0.6); g.add(helm);
  box(g, 0.1, 0.1, 0.46, M.uniform, -0.2, -0.16, 0.38).rotation.x = 0.2;
  box(g, 0.1, 0.1, 0.46, M.uniform, 0.2, -0.16, 0.38).rotation.x = 0.2;
  g.visible = false;
  return g;
}

/** Ametralladora montada: grupo de giro (yaw) → grupo de elevación (pitch) → boca. Frente hacia -Z. */
function buildMG(M) {
  const yaw = new THREE.Group();
  const pitch = new THREE.Group(); yaw.add(pitch);
  box(pitch, 0.13, 0.15, 0.55, M.steel, 0, 0, -0.05);
  cyl(pitch, 0.045, 0.32, M.steel, 0, 0.01, -0.46, 'z', 8);          // camisa de refrigeración
  cyl(pitch, 0.024, 0.78, M.steel, 0, 0.01, -0.7, 'z', 8);           // cañón
  box(pitch, 0.13, 0.15, 0.2, M.oliveDark, 0.13, -0.03, -0.05);      // caja de munición
  box(pitch, 0.04, 0.16, 0.04, M.steel, 0, -0.12, 0.22);             // empuñaduras
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0.01, -1.1); pitch.add(muzzle);
  return { yaw, pitch, muzzle };
}

/** Anclajes de plaza y figuras de los ocupantes (las del artillero cuelgan de la ametralladora). */
function addSeats(T, parts, M, figs) {
  const anchors = [];
  for (const s of T.seats) {
    const a = new THREE.Object3D();
    a.position.set(s.p[0], s.p[1], s.p[2]);
    parts[s.parent].add(a);
    anchors.push(a);
  }
  return { anchors, figs };
}

function buildJeep(team) {
  const M = mats();
  const T = VEHICLE_TYPES.jeep;
  const { root, body, chassis, wheels } = buildJeepModel(team);
  // Ametralladora sobre el pedestal, entre los asientos delanteros y el banco
  const mg = buildMG(M);
  mg.yaw.position.set(...T.mg.p);
  body.add(mg.yaw);
  // Ocupantes sentados (el artillero cuelga de la ametralladora y la sigue al girar)
  const figs = [];
  for (const i of [0, 2, 3]) {
    const f = driverFigure(M);
    const s = T.seats[i].p;
    if (i === 3) { f.position.set(s[0] - 0.06, 1.03, s[2] - 0.05); f.rotation.y = -0.5; }
    else f.position.set(s[0], 0.97, s[2] + 0.03);
    f.visible = false;
    body.add(f);
    figs[i] = f;
  }
  figs[1] = gunnerFigure(M);
  mg.yaw.add(figs[1]);
  const { anchors } = addSeats(T, { body }, M, figs);
  return { root, body, chassis, wheels, turret: null, gun: null, muzzle: null, mg, figs, anchors };
}

function buildTank(team) {
  const M = mats();
  const T = VEHICLE_TYPES.tank;
  const root = new THREE.Group();
  const body = new THREE.Group(); root.add(body);
  // Casco
  box(body, 2.3, 0.75, 5.0, M.olive, 0, 1.05, 0);
  const glacis = box(body, 2.3, 0.12, 1.2, M.olive, 0, 1.25, -2.65); glacis.rotation.x = -0.55;
  box(body, 2.3, 0.5, 0.5, M.olive, 0, 0.8, -2.55);
  box(body, 2.25, 0.3, 1.4, M.oliveDark, 0, 1.55, 1.7);           // cubierta del motor
  for (let i = 0; i < 5; i++) box(body, 1.9, 0.04, 0.12, M.steel, 0, 1.72, 1.15 + i * 0.25);
  // Orugas y ruedas de rodaje
  for (const s of [-1, 1]) {
    box(body, 0.62, 0.85, 5.5, M.track, s * 1.25, 0.5, 0);
    box(body, 0.7, 0.1, 5.6, M.olive, s * 1.25, 1.0, 0);            // faldón
    for (let i = 0; i < 6; i++) cyl(body, 0.33, 0.66, M.steel, s * 1.25, 0.42, -2.1 + i * 0.84, 'x', 12);
  }
  const tm = team === 'red' ? M.red : M.blue;
  for (const s of [-1, 1]) box(body, 0.02, 0.22, 0.9, tm, s * 1.56, 0.92, 0.3);
  box(body, 0.55, 0.02, 0.55, M.star, 0, 1.73, 1.9);
  // Torreta
  const turret = new THREE.Group(); turret.position.set(0, 1.45, -0.2); body.add(turret);
  box(turret, 1.75, 0.62, 2.0, M.olive, 0, 0.3, 0.05);
  box(turret, 1.5, 0.5, 0.6, M.olive, 0, 0.28, 1.2);
  const cup = cyl(turret, 0.36, 0.25, M.oliveDark, -0.45, 0.72, 0.35, 'y', 14); cup.castShadow = true;
  box(turret, 0.55, 0.06, 0.55, M.steel, -0.45, 0.86, 0.35);
  box(turret, 0.12, 0.16, 0.45, M.steel, 0.55, 0.7, 0.4);           // periscopio
  for (const s of [-1, 1]) box(turret, 0.04, 0.14, 1.4, tm, s * 0.885, 0.32, 0.1);
  const gun = new THREE.Group(); gun.position.set(0, 0.32, -0.95); turret.add(gun);
  box(gun, 0.62, 0.5, 0.32, M.steel, 0, 0, 0);                      // mantelete
  cyl(gun, 0.085, 3.0, M.steel, 0, 0, -1.6, 'z', 12);
  cyl(gun, 0.12, 0.35, M.steel, 0, 0, -3.0, 'z', 12);               // freno de boca
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0, -3.25); gun.add(muzzle);
  // Ametralladora de la escotilla
  cyl(turret, 0.035, 0.26, M.steel, T.mg.p[0], 0.98, T.mg.p[2], 'y', 8);
  const mg = buildMG(M);
  mg.yaw.position.set(...T.mg.p);
  turret.add(mg.yaw);
  const figs = [null, gunnerFigure(M)];
  mg.yaw.add(figs[1]);
  const { anchors } = addSeats(T, { body, turret }, M, figs);
  return { root, body, wheels: [], turret, gun, muzzle, mg, figs, anchors, turretPos: turret.position.clone() };
}

function setBurnt(group, on) {
  group.traverse((o) => {
    if (!o.isMesh) return;
    if (on) { if (!o.userData.mat0) o.userData.mat0 = o.material; o.material = mats().burnt; }
    else if (o.userData.mat0) o.material = o.userData.mat0;
  });
}

// ───────────────────────── Proyectil del cañón ─────────────────────────
let _shellGeo = null, _shellMat = null;
function shellMesh() {
  if (!_shellGeo) {
    _shellGeo = new THREE.CylinderGeometry(0.05, 0.05, 1.6, 6);
    _shellGeo.rotateX(Math.PI / 2);
    _shellMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 4.2, 2.2), fog: false });
  }
  return new THREE.Mesh(_shellGeo, _shellMat);
}

export class Vehicles {
  constructor(ctx, game) {
    this.ctx = ctx;
    this.game = game;
    this.list = [];
    this.byId = new Map();
    this.shells = [];
    this.current = null;        // vehículo en el que va el jugador local
    this.seat = -1;             // su plaza (0 = conductor)
    this.near = null;           // vehículo con plaza libre al alcance (para el aviso "F")
    this.nearSeat = -1;
    this._sendAcc = 0;
    this._fullAcc = 0;
    this._mgSendAcc = 0;
    this._resolveAcc = 0;
    this._repScore = 0;
    this._camPos = new THREE.Vector3();
    this._aim = new THREE.Vector3();
    this._engine = null;
    this._mgNext = 0;
    this._botSendAcc = 0;
    this._botMgAcc = 0;
    const { bus } = ctx;
    bus.on('game:matchStart', () => this._spawnAll());
    bus.on('game:mode', ({ mode }) => { if (mode === 'menu') this._clearAll(); if (mode !== 'playing') this._engineGain(0); });
    bus.on('explosion', (e) => this._onExplosion(e));
    bus.on('entity:killed', (e) => {
      const pe = this.ctx.systems.player?.entity;
      if (e?.victim === pe && this.current) this.exit(true);
      // Un ocupante remoto muerto deja su plaza libre
      for (const v of this.list) {
        v.seats.forEach((s, i) => { if (s.ent && s.ent === e?.victim && s.ent !== pe) this._clearSeat(v, i); });
      }
    });
    // Cohetes del jugador local → réplica en los demás
    bus.on('weapon:rocket', (e) => {
      const net = this.net;
      if (!net || !e) return;
      const A = (p) => [r2(p.x), r2(p.y), r2(p.z)];
      net._broadcast({ t: 'Vl', o: net._netIdOf(e.owner), p: A(e.origin), d: [r2(e.direction.x * 100) / 100, r2(e.direction.y * 100) / 100, r2(e.direction.z * 100) / 100], tm: e.team === 'red' ? 1 : 0 }, true);
    });
    // F1–F4 cambian de plaza: dentro de un vehículo no deben abrir la ayuda ni la búsqueda del navegador
    window.addEventListener('keydown', (e) => { if (this.current && SEAT_KEYS.includes(e.code)) e.preventDefault(); });
  }

  get net() { const n = this.ctx.net; return n?.inMatch ? n : null; }
  get isAuthorityHost() { const n = this.net; return !n || n.isHost; }
  get _myNetId() { return this.net ? this.net.you : 'local'; }

  // ───────────────────────── Aparición ─────────────────────────
  _clearAll() {
    if (this.current) this.exit(true);
    for (const v of this.list) {
      for (let i = 0; i < v.seats.length; i++) this._clearSeat(v, i);
      v.mesh.root.removeFromParent();
      if (v.colliderId) this.ctx.physics.removeStatic(v.colliderId);
    }
    for (const s of this.shells) s.mesh.removeFromParent();
    this.shells.length = 0;
    this.list.length = 0;
    this.byId.clear();
  }

  _spawnAll() {
    this._clearAll();
    const world = this.ctx.systems.world;
    if (!world) return;
    for (const team of ['blue', 'red']) {
      const sp = this._baseAnchor(team);
      const dz = team === 'blue' ? -1 : 1;
      const yaw = team === 'blue' ? 0 : Math.PI;
      this._create(`${team[0]}j`, 'jeep', team, this._freeSpot(sp.x + 9, sp.z + dz * 20), yaw);
      this._create(`${team[0]}t`, 'tank', team, this._freeSpot(sp.x - 9, sp.z + dz * 22), yaw);
    }
  }

  _baseAnchor(team) {
    const pts = this.ctx.systems.world?.getSpawnPoints?.(team) || [];
    if (!pts.length) return new THREE.Vector3(0, 0, team === 'blue' ? 172 : -172);
    const c = new THREE.Vector3();
    for (const p of pts) c.add(p);
    return c.divideScalar(pts.length);
  }

  /** Punto despejado cerca de (x, z): en espiral determinista para que todos los clientes coincidan. */
  _freeSpot(x, z) {
    const { physics } = this.ctx;
    const p = new THREE.Vector3();
    for (let i = 0; i < 40; i++) {
      const a = i * 2.4, r = i === 0 ? 0 : 2 + i * 0.9;
      p.set(x + Math.cos(a) * r, 0, z + Math.sin(a) * r);
      physics.clampToBounds?.(p, 6);
      p.y = physics.getHeightAt(p.x, p.z);
      _box.min.set(p.x - 3.2, p.y + 0.4, p.z - 3.6);
      _box.max.set(p.x + 3.2, p.y + 2.6, p.z + 3.6);
      if (!physics.queryBox(_box, []).length) return p;
    }
    return p;
  }


  _create(id, type, team, pos, yaw) {
    const T = VEHICLE_TYPES[type];
    const mesh = type === 'tank' ? buildTank(team) : buildJeep(team);
    mesh.root.name = `Vehicle_${id}`;
    this.ctx.scene.add(mesh.root);
    const v = {
      id, type, T, team, mesh,
      spawn: { pos: pos.clone(), yaw },
      pos: pos.clone(), yaw, pitch: 0, roll: 0, vy: 0, speed: 0, steer: 0,
      turretYaw: yaw, gunPitch: 0, hp: T.hp, alive: true,
      seats: T.seats.map(() => ({ net: null, ent: null })),
      // El conductor es la plaza 0 (alias para el código de conducción y daño)
      get driver() { return this.seats[0].ent; },
      set driver(e) { this.seats[0].ent = e; },
      get driverNet() { return this.seats[0].net; },
      colliderId: 0, reload: 0, wreckT: 0, respawnT: 0, respawnWhere: null,
      net: null, ramCd: new Map(), wheelSpin: 0, smoke: null, burnFx: 0,
      mgYaw: yaw, mgPitch: 0, mgHeat: 0, mgLocked: false, mgNet: null, shotN: 0,
      dmgAcc: 0, fireAcc: 0, repAcc: 0, repSendAcc: 0,
      // Jeep: deslizamiento lateral, marchas, suelo bajo cada rueda y animación de suspensión
      lat: 0, gear: 0, shiftT: 0, rpm: 0, thrS: 0, surf: 'dirt', surfT: 0, dustAcc: 0,
      gh: [0, 0, 0, 0], anim: null,
    };
    if (mesh.chassis) v.anim = { roll: 0, rollV: 0, pitch: 0, pitchV: 0, heave: 0, heaveV: 0, yawPrev: yaw, yawRate: 0, spPrev: 0, acc: 0, dist: 0, steer: 0, air: false };
    this.list.push(v);
    this.byId.set(id, v);
    this._groundSnap(v, true);
    this._syncMesh(v);
    v.colliderId = this.ctx.physics.addStatic({ box: this._aabb(v, new THREE.Box3()), material: 'metal', destructible: false, userData: { vehicle: id } });
    return v;
  }

  _aabb(v, out) {
    const T = v.T;
    const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
    const hx = T.wid / 2 * 0.95, hz = T.len / 2 * 0.92;
    const ex = Math.abs(c) * hx + Math.abs(s) * hz;
    const ez = Math.abs(s) * hx + Math.abs(c) * hz;
    // Girado 45° la caja alineada crece mucho: se recorta un poco para no frenar balas en el aire
    const k = 1 - 0.18 * Math.abs(Math.sin(2 * v.yaw));
    out.min.set(v.pos.x - ex * k, v.pos.y + 0.15, v.pos.z - ez * k);
    out.max.set(v.pos.x + ex * k, v.pos.y + T.hgt, v.pos.z + ez * k);
    return out;
  }

  _updateCollider(v) {
    if (!v.colliderId) return;
    this.ctx.physics.updateStatic(v.colliderId, this._aabb(v, _box));
  }

  // ───────────────────────── Suelo e inclinación ─────────────────────────
  _groundAt(x, z, fromY, selfId) {
    const { physics } = this.ctx;
    let g = physics.getHeightAt(x, z);
    _box.min.set(x - 0.3, -1e5, z - 0.3);
    _box.max.set(x + 0.3, fromY + 0.55, z + 0.3);
    for (const c of physics.queryBox(_box, [])) {
      if (c.userData?.vehicle) continue;
      const top = c.box.max.y;
      if (top <= fromY + 0.55 && top > g) g = top;
    }
    return g;
  }

  _groundSnap(v, snap = false, dt = 0) {
    const T = v.T;
    const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
    const fx = -s, fz = -c;             // adelante
    const rx = c, rz = -s;              // derecha
    const hl = T.wheeled ? JEEP_DIM.axleZ : T.len * 0.4, hw = T.wheeled ? JEEP_DIM.track : T.wid * 0.45;
    const y0 = v.pos.y;
    const hFL = this._groundAt(v.pos.x + fx * hl - rx * hw, v.pos.z + fz * hl - rz * hw, y0, v.id);
    const hFR = this._groundAt(v.pos.x + fx * hl + rx * hw, v.pos.z + fz * hl + rz * hw, y0, v.id);
    const hBL = this._groundAt(v.pos.x - fx * hl - rx * hw, v.pos.z - fz * hl - rz * hw, y0, v.id);
    const hBR = this._groundAt(v.pos.x - fx * hl + rx * hw, v.pos.z - fz * hl + rz * hw, y0, v.id);
    const ground = (hFL + hFR + hBL + hBR) / 4;
    const gh = v.gh; gh[0] = hFL; gh[1] = hFR; gh[2] = hBL; gh[3] = hBR; v.ghFresh = true;
    const pitchT = Math.atan2((hFL + hFR) / 2 - (hBL + hBR) / 2, hl * 2);
    const rollT = Math.atan2((hBR + hFR) / 2 - (hBL + hFL) / 2, hw * 2);     // roll > 0: lado derecho más alto
    if (snap || !dt) { v.pos.y = ground; v.vy = 0; v.pitch = pitchT; v.roll = rollT; v.grounded = true; return ground; }
    // Solo despega si venía subiendo de verdad (rampa/cresta); los escalones bajos se siguen sin saltar
    if (!v.grounded || (v.pos.y > ground + 0.08 && v.vy > 2.5)) {
      // En el aire
      v.vy -= 9.81 * dt;
      v.pos.y += v.vy * dt;
      v.grounded = false;
      if (v.pos.y <= ground + 0.02) {
        if (v.vy < -10) this.damage(v, (-v.vy - 10) * 25, v.driver, 'impact');
        if (v.anim) v.anim.heaveV += Math.max(-4, v.vy * 0.45);          // la carrocería rebota al caer
        v.pos.y = ground; v.vy = 0; v.grounded = true;
      }
    } else {
      const ny = ground;
      const raw = THREE.MathUtils.clamp((ny - v.pos.y) / Math.max(dt, 1e-3), -10, 10);
      v.vy = v.vy * 0.75 + raw * 0.25;
      // Bajadas: se pega al suelo suavemente (sin teletransportes) salvo caída grande
      v.pos.y = ny < v.pos.y - 0.6 ? v.pos.y - Math.min(v.pos.y - ny, 9 * dt) : ny;
      v.grounded = true;
    }
    const k = Math.min(1, dt * (v.grounded ? 10 : 2));
    v.pitch += (pitchT - v.pitch) * k;
    v.roll += (rollT - v.roll) * k;
    return ground;
  }


  _syncMesh(v) {
    const r = v.mesh.root;
    r.position.copy(v.pos);
    _e.set(v.pitch, v.yaw, v.roll, 'YXZ');
    r.quaternion.setFromEuler(_e);
    if (v.mesh.turret && v.alive) {
      v.mesh.turret.rotation.y = angDiff(v.turretYaw, v.yaw);
      v.mesh.gun.rotation.x = v.gunPitch;
    }
    for (const w of v.mesh.wheels) w.spin.rotation.x = v.wheelSpin;
    this._syncMg(v);
    const figs = v.mesh.figs;
    for (let i = 0; i < figs.length; i++) if (figs[i]) figs[i].visible = !!v.seats[i].net && v.alive;
  }

  _syncMg(v) {
    const mg = v.mesh.mg;
    if (!mg) return;
    const parentYaw = v.T.mg.parent === 'turret' ? v.turretYaw : v.yaw;
    mg.yaw.rotation.y = angDiff(v.mgYaw, parentYaw);
    mg.pitch.rotation.x = v.mgPitch;
  }

  /** Sin artillero, la ametralladora vuelve a mirar al frente. */
  _mgIdle(v, dt) {
    if (!v.mesh.mg || v.seats[1]?.net) return;
    const parentYaw = v.T.mg.parent === 'turret' ? v.turretYaw : v.yaw;
    const k = Math.min(1, dt * 2);
    v.mgYaw += angDiff(parentYaw, v.mgYaw) * k;
    v.mgPitch += (0 - v.mgPitch) * k;
    v.mgHeat = Math.max(0, v.mgHeat - MG.cool * dt);
  }

  // ───────────────────────── Plazas ─────────────────────────
  _seatWorld(v, i, out) {
    const a = v.mesh.anchors[i];
    a.updateWorldMatrix(true, false);
    return a.getWorldPosition(out);
  }

  /** ¿Somos la autoridad de este vehículo? (público: lo usan las minas antitanque). */
  isAuthority(v) { return this._isAuthority(v); }

  /** Equipo de los ocupantes (null si va vacío). */
  occupantTeam(v) {
    for (const s of v.seats) {
      if (!s.net) continue;
      const t = s.ent?.team || this.net?._memberTeam?.(s.net);
      if (t) return t;
    }
    return null;
  }

  /** Equipo "dueño" en este momento: el de sus ocupantes o, vacío, el de su base. */
  teamOf(v) { return this.occupantTeam(v) || v.team; }
  isFriendly(v, team) { return !!team && this.teamOf(v) === team; }

  _freeSeatNear(v, p) {
    let best = -1, bd = Infinity;
    for (let i = 0; i < v.seats.length; i++) {
      if (v.seats[i].net) continue;
      this._seatWorld(v, i, _v3);
      const d = (_v3.x - p.x) ** 2 + (_v3.z - p.z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    return best;
  }

  /** Vehículo con alguna plaza libre al alcance del jugador (o null); deja en nearSeat la plaza más cercana. */
  _findNear() {
    const pe = this.ctx.systems.player?.entity;
    this.nearSeat = -1;
    if (!pe?.alive || this.current) return null;
    let best = null, bd = ENTER_RANGE + 1.6;
    for (const v of this.list) {
      if (!v.alive || v.pending) continue;
      let free = false;
      for (const s of v.seats) if (!s.net) { free = true; break; }
      if (!free) continue;
      const d = Math.hypot(pe.position.x - v.pos.x, pe.position.z - v.pos.z) - v.T.wid * 0.5;
      if (d < bd && Math.abs(pe.position.y - v.pos.y) < 3) { bd = d; best = v; }
    }
    if (best) this.nearSeat = this._freeSeatNear(best, pe.position);
    return best;
  }

  getPrompt() {
    if (this.current || !this.near || this.nearSeat < 0) return null;
    const s = this.near.T.seats[this.nearSeat];
    return `Pulsa <span class="hx-key">F</span> para subir al <b>${this.near.T.name}</b> · ${s.name.toLowerCase()}`;
  }

  getHudState() {
    const v = this.current;
    if (!v) return null;
    const seat = v.T.seats[this.seat] || v.T.seats[0];
    let gun;
    if (seat.role === 'driver') {
      gun = 'SIN ARMA · SOLO TRANSPORTE';
      if (v.T.gun) gun = v.reload > 0 ? `${v.T.gun.name.toUpperCase()} · RECARGANDO ${v.reload.toFixed(1)} s` : `${v.T.gun.name.toUpperCase()} · LISTO`;
    } else if (seat.role === 'gunner') {
      gun = v.mgLocked ? 'AMETRALLADORA · SOBRECALENTADA' : `AMETRALLADORA · CALOR ${Math.round(v.mgHeat * 100)} %`;
    } else gun = 'PASAJERO · SIN ARMA';
    const crippled = !!v.T.armored && v.hp / v.T.hp < CRIPPLED_AT;
    if (crippled && seat.role === 'driver') gun = `ORUGAS DAÑADAS · ${gun}`;
    const seats = v.seats.map((s, i) => ({ key: SEAT_KEYS[i], name: v.T.seats[i].name, me: i === this.seat, taken: !!s.net && i !== this.seat }));
    return {
      name: v.T.name.toUpperCase(), hp: Math.max(0, v.hp / v.T.hp), speed: Math.abs(v.speed) * 3.6, gun, type: v.type, crippled,
      role: seat.role, seat: this.seat, seatName: seat.name, seats, crosshair: seat.role === 'gunner', overheat: v.mgLocked,
      gear: v.T.wheeled ? (v.speed < -0.3 ? 'R' : String(v.gear + 1)) : null,
    };
  }

  /** Estado de reaparición de los vehículos de un equipo (para el HUD y el mapa de despliegue). */
  getRespawnInfo(team = null) {
    const out = [];
    for (const v of this.list) {
      if (team && v.team !== team) continue;
      out.push({
        id: v.id, type: v.type, team: v.team, name: v.T.name, alive: v.alive,
        respawnIn: v.alive ? 0 : Math.max(0, v.respawnT), where: v.alive ? null : this._respawnSpot(v, true).label,
        position: v.pos,
      });
    }
    return out;
  }

  requestEnter(v, seat = this.nearSeat) {
    if (!v || seat < 0 || !v.seats[seat] || v.seats[seat].net) return;
    const net = this.net;
    if (!net) { this._enter(v, seat); return; }
    if (net.isHost) {
      this._setSeat(v, seat, net.you, this.ctx.systems.player.entity);
      net._broadcast({ t: 'Vo', id: v.id, k: seat, d: net.you }, true);
      this._enter(v, seat);
    } else {
      v.pending = true;
      setTimeout(() => { v.pending = false; }, 1500);
      net._send(net.hostId, { t: 'Vq', id: v.id, k: seat }, true);
    }
  }

  /** Cambio de plaza dentro del vehículo (F1–F4). */
  requestSeat(i) {
    const v = this.current;
    if (!v || i === this.seat || i < 0 || i >= v.seats.length) return;
    if (v.seats[i].net) { this.ctx.systems.audio?.play?.('dryfire', { volume: 0.5 }); return; }
    const net = this.net;
    if (!net) { this._changeSeat(i); return; }
    if (net.isHost) {
      this._setSeat(v, i, net.you, this.ctx.systems.player.entity);
      net._broadcast({ t: 'Vo', id: v.id, k: i, d: net.you }, true);
      this._changeSeat(i);
    } else {
      const now = performance.now();
      if (now < (this._seatReqT || 0)) return;
      this._seatReqT = now + 600;
      net._send(net.hostId, { t: 'Vq', id: v.id, k: i }, true);
    }
  }

  _enter(v, seat = 0) {
    const { systems } = this.ctx;
    const pl = systems.player, pe = pl.entity;
    if (!pe.alive || this.current || !v.alive) return;
    this.current = v;
    this.seat = seat;
    this._enterT = performance.now();
    v.pending = false;
    this._setSeat(v, seat, this._myNetId, pe);
    pl.vehicleCtl = this;
    this.ctx.state.weaponsLocked = true;
    this.ctx.state.inVehicle = v.type;
    this._initSeatView(v, seat);
    this._engineStart(v);
    this.ctx.bus.emit('vehicle:enter', { id: v.id, type: v.type, seat });
    this.ctx.systems.audio?.play?.('uiClick', {});
  }

  _changeSeat(i) {
    const v = this.current;
    if (!v) return;
    this._setSight(false);
    this._setSeat(v, i, this._myNetId, this.ctx.systems.player.entity);
    this.seat = i;
    this._initSeatView(v, i);
    this.ctx.bus.emit('vehicle:seat', { id: v.id, seat: i });
    this.ctx.systems.audio?.play?.('switch', { volume: 0.6 });
  }

  _initSeatView(v, seat) {
    const pl = this.ctx.systems.player;
    const role = v.T.seats[seat].role;
    if (seat === 0) {
      v.net = null;                       // ahora somos la autoridad: sin interpolación
      v.turretYaw = v.type === 'tank' ? v.turretYaw : v.yaw;
    }
    pl.yaw = role === 'gunner' ? v.mgYaw : v.yaw;
    pl.pitch = -0.08;
    this._camInit = false;
    this._placeOccupant(v, seat, pl.entity);
  }

  /** Baja del vehículo (force: por muerte o fin de partida). */
  exit(force = false) {
    const v = this.current;
    if (!v) return;
    const { systems, physics } = this.ctx;
    const pl = systems.player, pe = pl.entity;
    const seat = this.seat;
    this._setSight(false);
    this.current = null;
    this.seat = -1;
    pl.vehicleCtl = null;
    this.ctx.state.weaponsLocked = false;
    this.ctx.state.inVehicle = null;
    this._engineGain(0);
    this._clearSeat(v, seat);
    pe.inVehicle = null;
    if (!force || pe.alive) {
      // Por la puerta de su lado; si está ocupado, por el otro, detrás o delante.
      const sd = v.T.seats[seat] || v.T.seats[0];
      const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
      const side = (v.T.wid * 0.5 + 0.9) * (sd.side || -1);
      const lz0 = THREE.MathUtils.clamp(sd.p[2], -v.T.len * 0.4, v.T.len * 0.4);
      const tries = [[side, lz0], [-side, lz0], [0, v.T.len * 0.5 + 1], [0, -v.T.len * 0.5 - 1]];
      for (const [lx, lz] of tries) {
        _v.set(v.pos.x + c * lx + s * lz, 0, v.pos.z - s * lx + c * lz);
        _v.y = physics.getGroundHeight(_v.x, _v.z, v.pos.y + 2, 0.3);
        _v2.copy(_v); _v2.y += 1;
        if (!physics.isInsideStatic?.(_v2)) break;
      }
      pe.position.copy(_v);
      pe.velocity.set(-s * v.speed * 0.3, 0, -c * v.speed * 0.3);
      pl.pitch = 0;
    }
    if (this.net) this.net._broadcast({ t: 'Vx', id: v.id, k: seat, ...(seat === 0 ? this._stateMsg(v) : {}) }, true);
    this.ctx.bus.emit('vehicle:exit', { id: v.id, seat });
  }

  /** Ocupa la plaza i (una persona solo ocupa una plaza a la vez). netId null = dejarla libre. */
  _setSeat(v, i, netId, entity = null) {
    if (!netId) { this._clearSeat(v, i); return; }
    for (const x of this.list) {
      for (let j = 0; j < x.seats.length; j++) if (x.seats[j].net === netId && !(x === v && j === i)) this._clearSeat(x, j);
    }
    const s = v.seats[i];
    if (!s) return;
    if (s.net && s.net !== netId) this._clearSeat(v, i);
    s.net = netId;
    s.ent = entity || (netId === this._myNetId ? this.ctx.systems.player?.entity : this.net?._entity(netId)) || null;
    if (s.ent) { s.ent.inVehicle = v; s.ent.vehicleSeat = i; }
    const f = v.mesh.figs[i];
    if (f) f.visible = v.alive;
  }

  _clearSeat(v, i) {
    const s = v.seats[i];
    if (!s) return;
    if (s.ent && s.ent.inVehicle === v) { s.ent.inVehicle = null; s.ent.vehicleSeat = -1; }
    s.net = null; s.ent = null; s.bot = false;
    if (i === 0) v.net = null;
    if (i === 1) v.mgNet = null;
    const f = v.mesh.figs[i];
    if (f) f.visible = false;
  }

  /** Coloca la entidad en su plaza (pies) y le da la velocidad del vehículo. */
  _placeOccupant(v, i, ent) {
    if (!ent) return;
    this._seatWorld(v, i, ent.position);
    const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
    ent.velocity.set(-s * v.speed + c * v.lat, v.vy, -c * v.speed - s * v.lat);
  }

  // ───────────────────────── En el vehículo (llamado desde PlayerSystem) ─────────────────────────
  drive(dt) {
    const v = this.current;
    if (!v) return;
    const { input, state } = this.ctx;
    const live = state.mode === 'playing';
    if (!v.alive) { this.exit(true); return; }
    if (live && input.pressed('KeyF') && performance.now() - this._enterT > 300) { this.exit(); return; }
    if (live) for (let i = 0; i < SEAT_KEYS.length; i++) if (input.pressed(SEAT_KEYS[i])) this.requestSeat(i);
    if (this.seat === 0) this._driveSim(v, dt, live);
    else {
      if (v.T.seats[this.seat].role === 'gunner') this._gunnerUpdate(v, dt, live);
      this._syncMg(v);
      this._placeOccupant(v, this.seat, this.ctx.systems.player.entity);
    }
    this._engineUpdate(v);
  }

  /** Ametralladora montada: apunta al centro de la pantalla, dispara con clic izquierdo y se recalienta. */
  _gunnerUpdate(v, dt, live) {
    const { input, physics, camera: cam } = this.ctx;
    const pe = this.ctx.systems.player.entity;
    _d.set(0, 0, -1).applyQuaternion(cam.quaternion).normalize();
    const hit = physics.raycast(cam.position, _d, 700, { ignore: pe, filter: (c) => c.id !== v.colliderId });
    const P = hit ? this._aim.copy(hit.point) : this._aim.copy(cam.position).addScaledVector(_d, 700);
    const mg = v.mesh.mg;
    mg.yaw.updateWorldMatrix(true, false);
    const pivot = mg.yaw.getWorldPosition(_v);
    const dx = P.x - pivot.x, dz = P.z - pivot.z;
    const dist = Math.max(0.5, Math.hypot(dx, dz));
    const yawT = Math.atan2(-dx, -dz);
    const [pmin, pmax] = v.T.mg.pitch;
    const pitchT = THREE.MathUtils.clamp(Math.atan2(P.y - pivot.y, dist) - v.pitch * Math.cos(angDiff(yawT, v.yaw)), pmin, pmax);
    const k = Math.min(1, dt * MG.slew);
    v.mgYaw += angDiff(yawT, v.mgYaw) * k;
    v.mgPitch += (pitchT - v.mgPitch) * k;
    v.mgHeat = Math.max(0, v.mgHeat - MG.cool * dt);
    if (v.mgLocked && v.mgHeat < MG.unlockAt) v.mgLocked = false;
    const now = this.ctx.time.elapsed;
    if (live && input.mouseDown(0) && !v.mgLocked && now >= this._mgNext) {
      this._mgNext = Math.max(now, this._mgNext) + 60 / MG.rpm;
      if (this._mgNext < now) this._mgNext = now + 60 / MG.rpm;
      this._fireMg(v, pe, P);
    }
  }

  _fireMg(v, pe, P, spreadMul = 1) {
    this._syncMg(v);
    const mz = v.mesh.mg.muzzle;
    mz.updateWorldMatrix(true, false);
    const o = mz.getWorldPosition(_v2);
    _d.subVectors(P, o).normalize();
    // Si el punto de mira queda fuera del arco del arma, la bala sale hacia donde apunta el cañón
    const gd = _v3.set(0, 0, -1).applyQuaternion(mz.getWorldQuaternion(_q));
    if (gd.dot(_d) < 0.97) _d.copy(gd);
    v.shotN++;
    this.ctx.systems.weapons?.fireBullet?.({
      origin: o.clone(), direction: _d.clone(), owner: pe, team: pe.team, damage: MG.damage, weapon: MG.name,
      speed: MG.speed, spread: MG.spread * spreadMul, tracer: v.shotN % MG.tracerEvery === 0, muzzlePosition: o.clone(),
      emitFire: true, skipCollider: v.colliderId, maxDistance: 700,
    });
    try { this.ctx.systems.effects?.spawnMuzzleFlash?.(o, _d, 1.1); } catch { /* */ }
    v.mgHeat += MG.heatPerShot;
    if (v.mgHeat >= 1) { v.mgHeat = 1; v.mgLocked = true; if (pe?.isPlayer) this.ctx.bus.emit('weapon:dryfire', { weapon: MG.name }); }
    if (!pe?.isPlayer) return;
    const pl = this.ctx.systems.player;
    pl.addCameraShake?.(0.06, 0.08);
    pl.addRecoil?.(0.0022, (Math.random() - 0.5) * 0.0024);
  }

  /** Simulación del vehículo que conduce el jugador local. */
  _driveSim(v, dt, live) {
    const { input } = this.ctx;
    const T = v.T;
    const thr = live ? (input.isDown('KeyW') ? 1 : 0) - (input.isDown('KeyS') ? 1 : 0) : 0;
    const steerIn = live ? (input.isDown('KeyA') ? 1 : 0) - (input.isDown('KeyD') ? 1 : 0) : 0;
    const hand = live && input.isDown('Space');
    if (T.gun && live && input.mousePressed(2)) this._setSight(!this.sight);
    this._simulate(v, dt, thr, steerIn, hand);
    this._afterDrive(v, dt, live);
  }

  /** Un paso de simulación con mandos dados (jugador o IA): thr y steer en [-1, 1], hand = freno de mano. */
  _simulate(v, dt, thr, steerIn, hand) {
    const T = v.T;
    v.steer += (steerIn - v.steer) * Math.min(1, dt * (T.steerResp || 4));
    if (T.wheeled) { this._wheeledDrive(v, dt, thr, hand); return; }

    // Velocidad (orugas dañadas: tope a media velocidad)
    const crippled = T.armored && v.hp / T.hp < CRIPPLED_AT;
    // El agua del arroyo frena (el jeep mucho más que el tanque)
    const wd = this.ctx.systems.world?.waterDepthAt?.(v.pos.x, v.pos.z) || 0;
    const wet = wd > 0.05 ? 1 - Math.min(1, wd) * (T.armored ? 0.35 : 0.65) : 1;
    const vmax = (crippled ? T.maxSpeed * 0.5 : T.maxSpeed) * wet;
    let sp = v.speed;
    if (thr > 0) sp += (sp < 0 ? T.brake : T.accel * (1 - Math.max(0, sp) / vmax * 0.55)) * dt;
    else if (thr < 0) sp -= (sp > 0 ? T.brake : T.accel * 0.7) * dt;
    else sp -= Math.sign(sp) * Math.min(Math.abs(sp), T.drag * dt);
    if (hand) sp -= Math.sign(sp) * Math.min(Math.abs(sp), T.brake * 1.2 * dt);
    // Pendiente: cuesta arriba frena, cuesta abajo acelera
    sp -= Math.sin(v.pitch) * 9.81 * dt * (T.armored ? 0.35 : 0.55);
    if (v.pitch > 0.62 && sp > 0) sp = Math.min(sp, 1.2);      // demasiado empinado
    sp = THREE.MathUtils.clamp(sp, -T.reverse, T.maxSpeed);
    if (sp > vmax) sp -= Math.min(sp - vmax, T.brake * dt);
    if (!v.grounded) sp *= 1 - 0.05 * dt;
    v.speed = sp;

    // Giro
    let yawRate;
    if (T.armored) yawRate = v.steer * T.turn * (Math.abs(sp) > 0.5 ? 1 : 1.15);
    else yawRate = v.steer * T.turn * THREE.MathUtils.clamp(Math.abs(sp) / 5, 0, 1) * Math.sign(sp || 1) * (1 - 0.45 * Math.abs(sp) / T.maxSpeed) * (hand ? 1.5 : 1);
    if (!v.grounded) yawRate *= 0.2;
    v.yaw += yawRate * dt;

    // Avance + colisiones
    const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw);
    v.pos.x += fx * sp * dt;
    v.pos.z += fz * sp * dt;
    this._collide(v, dt);
    this.ctx.physics.clampToBounds?.(v.pos, 4);
    this._groundSnap(v, false, dt);
    this._ram(v);
    v.wheelSpin -= sp * dt / 0.42;
  }

  /** Torreta, cañón, colisionador, malla y posición del conductor (común a jeep y tanque). */
  _afterDrive(v, dt, live) {
    const { input } = this.ctx;
    const pl = this.ctx.systems.player;
    if (v.T.gun) {
      if (this.sight) this._aimSight(v, pl, dt);
      else this._aimPoint(v, pl, dt);
      if (v.reload > 0) v.reload -= dt;
      if (live && input.mousePressed(0) && v.reload <= 0) this._fire(v);
    }
    this._updateCollider(v);
    this._syncMesh(v);
    this._placeOccupant(v, 0, this.ctx.systems.player.entity);
  }

  // ───────────────────────── Jeep: manejo con ruedas ─────────────────────────
  /** Suelo bajo el jeep (tipo y profundidad del agua); con 10 muestras por segundo basta. */
  _sampleSurface(v, dt) {
    v.surfT -= dt;
    if (v.surfT > 0) return;
    v.surfT = 0.1;
    v.surf = this.ctx.physics.getSurfaceAt(v.pos.x, v.pos.z) || 'dirt';
    v.wd = this.ctx.systems.world?.waterDepthAt?.(v.pos.x, v.pos.z) || 0;
  }

  /**
   * Jeep: marchas con aceleración progresiva, tracción y agarre según el suelo (derrapa en tierra y hierba,
   * patina en barro y agua), freno de mano que suelta la trasera. v.speed = velocidad hacia delante y
   * v.lat = deslizamiento lateral (positivo a la derecha). No vuelca: la inclinación sale del terreno.
   */
  _wheeledDrive(v, dt, thr, hand) {
    const T = v.T, G = T.gears;
    this._sampleSurface(v, dt);
    const S0 = SURF[v.surf] || SURF.dirt;
    const wet = Math.min(1, (v.wd || 0) / 0.5);
    const mu = S0.mu * (1 - 0.35 * wet);
    const tract = mu * 9.81 * 0.8;                        // tracción máxima de las cuatro ruedas (m/s²)
    let sp = v.speed;
    // Acelerador progresivo: el pie no llega a fondo de golpe
    const want = Math.abs(thr);
    v.thrS += (want - v.thrS) * Math.min(1, dt * (want > v.thrS ? 2.4 : 7));
    if (v.shiftT > 0) v.shiftT -= dt;
    let a = 0;
    if (thr > 0 && sp >= -0.3) {
      const g = G[v.gear];
      const rpm = Math.max(0, sp) / g.top;
      if (rpm > 0.96 && v.gear < G.length - 1 && v.shiftT <= 0) { v.gear++; v.shiftT = T.shiftTime; }
      // Par: flojo muy abajo, lleno en medio, se corta al llegar al tope de la marcha
      const torque = rpm > 1.02 ? 0 : 0.72 + 0.38 * Math.sin(Math.PI * Math.min(1, rpm * 0.9 + 0.1));
      a = v.shiftT > 0 ? 0.1 : G[v.gear].acc * torque * v.thrS;
    } else if (thr < 0 && sp > 0.3) a = -T.brake * (0.45 + 0.55 * v.thrS);   // freno
    else if (thr < 0) { v.gear = 0; a = -5 * v.thrS; }                          // marcha atrás
    else if (thr > 0) a = T.brake;                                               // frena la marcha atrás
    while (v.gear > 0 && Math.abs(sp) < G[v.gear - 1].top * 0.72) v.gear--;      // reduce solo
    const spin = Math.abs(a) > tract * 1.05;             // las ruedas patinan (barro, agua, arrancada fuerte)
    a = THREE.MathUtils.clamp(a, -tract * 1.15, tract);
    // Resistencias: rodadura y barro o agua (crecen con la velocidad), aire, pendiente
    const res = S0.roll + wet * 1.6 + (S0.visc + wet * 0.15) * Math.abs(sp) + 0.0034 * sp * sp;
    sp += a * dt;
    if (hand) sp -= Math.sign(sp) * Math.min(Math.abs(sp), tract * 1.1 * dt);
    sp -= Math.sign(sp) * Math.min(Math.abs(sp), res * dt * (thr === 0 ? 1.4 : 1));
    sp -= Math.sin(v.pitch) * 9.81 * dt * 0.6;
    if (v.pitch > 0.62 && sp > 0) sp = Math.min(sp, 1.2);                       // demasiado empinado
    sp = THREE.MathUtils.clamp(sp, -T.reverse, T.maxSpeed);
    if (!v.grounded) sp = v.speed * (1 - 0.03 * dt);                            // en el aire no tracciona
    // Revoluciones (sonido): bajan al meter la siguiente marcha y suben en vacío si patina
    const rpmT = sp < -0.3 ? Math.min(1, -sp / T.reverse) : Math.min(1.05, Math.max(0.12, sp / G[v.gear].top));
    v.rpm += (Math.max(rpmT, spin ? 0.95 * v.thrS : 0, v.thrS * 0.3) - v.rpm) * Math.min(1, dt * 8);

    // Dirección: las ruedas giran menos cuanto más rápido (0,55 rad parado → ~0,12 a tope)
    const ax = Math.abs(sp);
    const delta = v.steer * 0.55 / (1 + ax * 0.16);
    let yawRate = sp * Math.tan(delta) / JEEP_DIM.wheelbase;
    if (hand && ax > 2) yawRate *= 1.45;                 // el freno de mano suelta la trasera
    if (!v.grounded) yawRate *= 0.15;
    // Cuanto más cruzado va, menos gira el morro: el derrape se estabiliza (más ángulo en suelo suelto)
    if (v.lat && Math.sign(v.lat) === Math.sign(yawRate * sp)) {
      const beta = Math.atan2(Math.abs(v.lat), Math.max(2, ax));
      yawRate *= Math.max(0.15, 1 - beta / (S0.slide + wet * 0.2 + (hand ? 0.3 : 0)));
    }
    v.yaw += yawRate * dt;
    // La velocidad no gira con el morro: lo que el agarre no puede corregir queda como derrape lateral
    v.lat += yawRate * dt * sp;
    const gripDt = mu * 9.81 * T.grip * (hand ? 0.5 : 1) * (v.grounded ? 1 : 0.05) * dt;
    const over = Math.abs(v.lat) - gripDt;
    if (over <= 0) v.lat = 0;
    else {
      v.lat -= Math.sign(v.lat) * gripDt;
      sp -= Math.sign(sp) * Math.min(Math.abs(sp), Math.min(3, Math.abs(v.lat)) * 0.45 * dt);   // derrapar frena
    }
    v.lat = THREE.MathUtils.clamp(v.lat, -11, 11);
    v.speed = sp;
    v.steerVis = delta;

    // Avance + colisiones
    const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
    v.pos.x += (-s * sp + c * v.lat) * dt;
    v.pos.z += (-c * sp - s * v.lat) * dt;
    this._collide(v, dt);
    this.ctx.physics.clampToBounds?.(v.pos, 4);
    this._groundSnap(v, false, dt);
    this._ram(v);
    v.wheelSpin -= (spin && thr > 0 ? Math.max(sp, 3) * 1.7 : sp) * dt / JEEP_DIM.wheelR;
    this._dust(v, dt, spin && thr !== 0, Math.abs(v.lat));
  }

  /** Polvo o barro que levantan las ruedas traseras al patinar o derrapar (escala con la calidad). */
  _dust(v, dt, spin, slide) {
    const S0 = SURF[v.surf];
    const fx = this.ctx.systems.effects;
    if (!S0?.dust || !fx?.particles || (!spin && slide < 1.2)) return;
    const q = Math.min(1, Math.max(0.25, (this.ctx.config.preset?.maxParticles || 5000) / 5000)) * (fx.priority ? fx.priority(0) : 1);
    v.dustAcc += dt * (spin ? 10 : 7 + slide) * q;
    if (v.dustAcc < 1) return;
    const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
    try {
      while (v.dustAcc >= 1) {
        v.dustAcc -= 1;
        const lx = (Math.random() < 0.5 ? -1 : 1) * JEEP_DIM.track, lz = JEEP_DIM.axleZ + 0.2;
        const x = v.pos.x + c * lx + s * lz, z = v.pos.z - s * lx + c * lz;
        const gy = this.ctx.physics.getHeightAt(x, z);
        smokePuff(fx, x, gy + 0.2, z, v.surf === 'mud' ? 0.32 : 0.42, 1,
          { color: S0.dust, life: 1.7, rise: 0.45, alpha: v.surf === 'mud' ? 0.6 : 0.42, grow: 0.5, ground: gy, wind: 1 });
      }
    } catch { v.dustAcc = 0; }
  }

  /**
   * Suspensión, balanceo y cabeceo visibles del jeep. Sirve igual para el que conduce otro jugador: la
   * velocidad de giro y la aceleración se miden de la posición replicada. Ruedas al suelo, la carrocería se
   * inclina hacia fuera en las curvas, cabecea al frenar y acelerar y rebota en los baches.
   */
  _jeepAnim(v, dt) {
    const A = v.anim;
    if (dt <= 0) return;
    const yr = angDiff(v.yaw, A.yawPrev) / dt; A.yawPrev = v.yaw;
    A.yawRate += (THREE.MathUtils.clamp(yr, -3, 3) - A.yawRate) * Math.min(1, dt * 8);
    const ac = (v.speed - A.spPrev) / dt; A.spPrev = v.speed;
    A.acc += (THREE.MathUtils.clamp(ac, -15, 12) - A.acc) * Math.min(1, dt * 6);
    A.dist += v.speed * dt;
    const cam = this.ctx.camera.position;
    const mine = v === this.current;
    if (!mine && (v.pos.x - cam.x) ** 2 + (v.pos.z - cam.z) ** 2 > ANIM_RANGE * ANIM_RANGE) return;
    if (!mine) this._sampleSurface(v, dt);
    const sp = v.speed;
    // Objetivos: hacia fuera en las curvas, morro abajo al frenar y arriba al acelerar
    const rollT = THREE.MathUtils.clamp(-sp * A.yawRate * 0.0042, -0.085, 0.085);
    const pitchT = THREE.MathUtils.clamp(A.acc * 0.0042, -0.055, 0.04);
    const W = 9, Z = 0.42, k = Math.min(dt, 0.05);
    A.rollV += ((rollT - A.roll) * W * W - 2 * Z * W * A.rollV) * k; A.roll += A.rollV * k;
    A.pitchV += ((pitchT - A.pitch) * W * W - 2 * Z * W * A.pitchV) * k; A.pitch += A.pitchV * k;
    // Suelo bajo cada rueda: el que midió la simulación o, si el jeep va replicado, el del terreno
    const gh = v.gh;
    const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
    const wheels = v.mesh.wheels;
    if (!v.ghFresh && (Math.abs(sp) > 0.3 || !A.init)) {
      const hf = this.ctx.physics;
      for (let i = 0; i < 4; i++) {
        const w = wheels[i];
        gh[i] = hf.getHeightAt(v.pos.x + c * w.x + s * w.z, v.pos.z - s * w.x + c * w.z);
      }
    }
    v.ghFresh = false; A.init = true;
    // Baches: ruido por rueda según la distancia recorrida (las traseras repiten lo de las delanteras)
    const S0 = SURF[v.surf] || SURF.dirt;
    const amp = S0.bump * Math.min(1, Math.abs(sp) / 7) * (v.grounded === false ? 0 : 1);
    const sinP = Math.sin(v.pitch), sinR = Math.sin(v.roll);
    let sum = 0, front = 0, right = 0;
    for (let i = 0; i < 4; i++) {
      const w = wheels[i];
      const d = A.dist - (w.front ? 0 : JEEP_DIM.wheelbase);
      const seed = w.side > 0 ? 1.7 : 0;
      const bump = amp * (0.6 * Math.sin(d * 2.7 + seed) + 0.4 * Math.sin(d * 6.3 + seed * 2.3));
      const res = gh[i] - v.pos.y - (-w.z * sinP + w.x * sinR);
      const target = THREE.MathUtils.clamp(res + bump, -0.16, 0.11);
      w.susp += (target - w.susp) * Math.min(1, dt * 22);
      w.pivot.position.y = w.y0 + w.susp;
      if (w.front) w.pivot.rotation.y = A.steer;
      sum += w.susp; front += w.front ? w.susp : -w.susp; right += w.side * w.susp;
    }
    // Rueda delantera: la del conductor local la sabemos; la de los demás se deduce del giro
    const st = mine && this.seat === 0 ? (v.steerVis || 0)
      : Math.abs(sp) > 0.8 ? THREE.MathUtils.clamp(Math.atan(A.yawRate * JEEP_DIM.wheelbase / sp), -0.4, 0.4) : A.steer;
    A.steer += (THREE.MathUtils.clamp(st, -0.4, 0.4) - A.steer) * Math.min(1, dt * 10);
    // Bote vertical de la carrocería: sigue a las ruedas con retraso y rebote
    const heaveT = sum / 4 * 0.6;
    A.heaveV += ((heaveT - A.heave) * 140 - 2 * 0.35 * 11.8 * A.heaveV) * k; A.heave += A.heaveV * k;
    A.heave = THREE.MathUtils.clamp(A.heave, -0.12, 0.12);
    const body = v.mesh.body;
    body.position.y = A.heave;
    body.rotation.x = A.pitch + front / 2 / JEEP_DIM.wheelbase * 0.5;
    body.rotation.z = A.roll + right / 2 / (2 * JEEP_DIM.track) * 0.5;
  }

  _jeepReset(v) {
    const A = v.anim;
    Object.assign(A, { roll: 0, rollV: 0, pitch: 0, pitchV: 0, heave: 0, heaveV: 0, yawPrev: v.yaw, yawRate: 0, spPrev: 0, acc: 0, steer: 0, init: false });
    v.lat = 0; v.gear = 0; v.shiftT = 0; v.rpm = 0; v.thrS = 0;
    for (const w of v.mesh.wheels) { w.susp = 0; w.pivot.position.y = w.y0; w.pivot.rotation.set(0, 0, 0); }
    v.mesh.body.position.set(0, 0, 0); v.mesh.body.rotation.set(0, 0, 0);
  }

  /** Orienta la torreta hacia el punto al que mira la cámara (con compensación balística). */
  _aimPoint(v, pl, dt) {
    const { physics } = this.ctx;
    const cam = this.ctx.camera;
    _d.set(0, 0, -1).applyQuaternion(cam.quaternion).normalize();
    const hit = physics.raycast(cam.position, _d, 600, { entities: false, filter: (c) => c.id !== v.colliderId });
    const P = hit ? hit.point : _v2.copy(cam.position).addScaledVector(_d, 600);
    this._aim.copy(P);
    const tp = v.mesh.turret.getWorldPosition(_v);
    const dx = P.x - tp.x, dz = P.z - tp.z;
    const dist = Math.hypot(dx, dz);
    const yawT = Math.atan2(-dx, -dz);
    const g = v.T.gun;
    const t = dist / g.speed;
    let pitchT = Math.atan2(P.y - (tp.y + 0.3), dist) + Math.atan2(0.5 * g.gravity * t * t, dist);
    // El cañón está montado en el casco inclinado: se descuenta el cabeceo del casco
    pitchT = THREE.MathUtils.clamp(pitchT - v.pitch * Math.cos(angDiff(yawT, v.yaw)), -0.14, 0.33);
    this._slewTurret(v, yawT, pitchT, dt);
  }

  /** Torreta pesada: gira con aceleración limitada hacia el objetivo (se nota la inercia). */
  _slewTurret(v, yawT, pitchT, dt) {
    const T = v.T;
    const maxY = T.traverse || 1.15, maxP = T.elevate || 0.6;
    const dy = angDiff(yawT, v.turretYaw);
    // Velocidad deseada proporcional al error, con rampa (arranca y frena con pereza)
    const want = THREE.MathUtils.clamp(dy * 3, -maxY, maxY);
    v.turretVel = (v.turretVel || 0) + THREE.MathUtils.clamp(want - (v.turretVel || 0), -maxY * 2.2 * dt, maxY * 2.2 * dt);
    v.turretYaw += v.turretVel * dt;
    v.gunPitch += THREE.MathUtils.clamp(pitchT - v.gunPitch, -maxP * dt, maxP * dt);
  }

  /** Apuntado con la mirilla: el ratón marca hacia dónde girar; la vista va pegada al cañón. */
  _aimSight(v, pl, dt) {
    // El objetivo del ratón no puede adelantarse demasiado a la torreta (sensación de peso)
    const lead = 0.22;
    const dy = angDiff(pl.yaw, v.turretYaw);
    if (Math.abs(dy) > lead) pl.yaw = v.turretYaw + Math.sign(dy) * lead;
    const hullP = v.pitch * Math.cos(angDiff(v.turretYaw, v.yaw));
    pl.pitch = THREE.MathUtils.clamp(pl.pitch, -0.14 + hullP, 0.33 + hullP);
    const pitchT = THREE.MathUtils.clamp(pl.pitch - hullP, -0.14, 0.33);
    this._slewTurret(v, pl.yaw, pitchT, dt);
  }

  _setSight(on) {
    const v = this.current;
    on = !!(on && v?.T.gun);
    if (on === !!this.sight) return;
    this.sight = on;
    const pl = this.ctx.systems.player;
    if (on && v) {
      pl.yaw = v.turretYaw;
      pl.pitch = v.gunPitch + v.pitch * Math.cos(angDiff(v.turretYaw, v.yaw));
    } else if (pl) {
      pl.pitch = THREE.MathUtils.clamp(pl.pitch, -0.3, 0.3);
    }
    this._sightEl().classList.toggle('on', on);
    document.body.classList.toggle('in-tank-sight', on);
    if (!on) { const cam = this.ctx.camera; cam.fov = this.ctx.config.fov || 75; cam.updateProjectionMatrix(); }
    this.ctx.systems.audio?.play?.('switch', { volume: 0.6 });
  }

  /** Retículo de la mirilla (DOM, se crea la primera vez). Las marcas de distancia se recolocan según la caída real. */
  _sightEl() {
    if (this._sight) return this._sight;
    const el = document.createElement('div');
    el.className = 'tank-sight';
    const g = VEHICLE_TYPES.tank.gun;
    const marks = SIGHT_RANGES.map((d) => {
      const t = d / g.speed;
      const drop = Math.atan2(0.5 * g.gravity * t * t, d);           // ángulo de caída a esa distancia
      return `<div class="ts-mark" data-drop="${drop.toFixed(5)}"><i></i><span>${d / 100}</span></div>`;
    }).join('');
    el.innerHTML = `<div class="ts-vignette"></div><div class="ts-reticle"><div class="ts-chevron"></div><div class="ts-h"></div><div class="ts-v"></div>${marks}</div>`
      + '<div class="ts-info"><span class="ts-gun"></span><span class="ts-range"></span></div><div class="ts-hint">Clic derecho: salir de la mirilla</div>';
    document.body.appendChild(el);
    this._sight = el;
    this._sightGun = el.querySelector('.ts-gun');
    this._sightRange = el.querySelector('.ts-range');
    this._sightMarks = [...el.querySelectorAll('.ts-mark')];
    return el;
  }

  _updateSightHud(v) {
    const el = this._sight;
    if (!el) return;
    const H = window.innerHeight;
    const pxPerRad = (H / 2) / Math.tan(THREE.MathUtils.degToRad(SIGHT_FOV) / 2);
    for (const m of this._sightMarks) m.style.transform = `translateY(${(Math.tan(+m.dataset.drop) * pxPerRad).toFixed(1)}px)`;
    this._sightGun.textContent = v.reload > 0 ? `RECARGANDO ${v.reload.toFixed(1)} s` : 'CARGADO · HE';
    this._sightGun.classList.toggle('ready', v.reload <= 0);
    const cam = this.ctx.camera;
    _d.set(0, 0, -1).applyQuaternion(cam.quaternion);
    const hit = this.ctx.physics.raycast(cam.position, _d, 1200, { entities: false, filter: (c) => c.id !== v.colliderId });
    this._sightRange.textContent = hit ? `${Math.round(hit.distance / 5) * 5} m` : '---- m';
  }

  _collide(v, dt) {
    const { physics } = this.ctx;
    const T = v.T;
    const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw);
    const r = T.wid * 0.55;
    const off = T.len * 0.5 - r;
    let hitSpeed = 0;
    for (const k of [1, -1]) {
      for (let iter = 0; iter < 2; iter++) {
        const cx = v.pos.x + fx * off * k, cz = v.pos.z + fz * off * k;
        _box.min.set(cx - r, v.pos.y + 0.5, cz - r);
        _box.max.set(cx + r, v.pos.y + T.hgt, cz + r);
        let any = false;
        for (const c of physics.queryBox(_box, [])) {
          if (c.id === v.colliderId) continue;
          const b = c.box;
          if (b.max.y <= v.pos.y + 0.5) continue;    // bordillos y escombros bajos: se pasan por encima
          const qx = Math.min(b.max.x, Math.max(b.min.x, cx));
          const qz = Math.min(b.max.z, Math.max(b.min.z, cz));
          let dx = cx - qx, dz = cz - qz;
          const d2 = dx * dx + dz * dz;
          if (d2 >= r * r) continue;
          // ¿Lo puede derribar?
          if (c.destructible && Math.abs(v.speed) > (T.armored ? 0.04 : 6) && this._canCrush(v, c)) {
            this._crush(v, c);
            v.speed *= T.armored ? 0.8 : 0.55;
            continue;
          }
          const dist = Math.sqrt(d2);
          let nx, nz, push;
          if (dist > 1e-4) { nx = dx / dist; nz = dz / dist; push = r - dist; }
          else { nx = -fx * k; nz = -fz * k; push = r; }
          v.pos.x += nx * push; v.pos.z += nz * push;
          if (v.lat) v.lat *= 0.8;
          const into = -(fx * nx + fz * nz) * v.speed;
          if (into > 0) { hitSpeed = Math.max(hitSpeed, into); }
          any = true;
        }
        if (!any) break;
      }
    }
    if (hitSpeed > 0) {
      v.speed *= hitSpeed > 4 ? 0.25 : 0.6;
      if (hitSpeed > 9 && !T.armored) this.damage(v, (hitSpeed - 9) * 22, v.driver, 'impact');
      if (hitSpeed > 5 && v === this.current) this.ctx.systems.player?.addCameraShake?.(Math.min(0.8, hitSpeed * 0.05), 0.35);
    }
  }

  _canCrush(v, c) {
    const mat = c.material || '';
    const size = _v.subVectors(c.box.max, c.box.min);
    const vol = size.x * size.y * size.z;
    if (!v.T.crush.includes(mat) || c.userData?.heavy) return false;
    return v.T.armored ? vol < 70 : vol < 6;
  }

  _crush(v, c) {
    const des = this.ctx.systems.effects?.destruction;
    if (!des) return;
    const origin = _v2.copy(v.pos); origin.y += 1;
    try { des.destroy(c, origin.clone(), 0.6, { cause: 'vehicle' }); } catch (e) { console.warn('[vehicles] crush', e); }
  }

  /** Atropellos: daño a soldados dentro de la huella del vehículo a cierta velocidad. */
  _ram(v) {
    const sp = Math.abs(v.speed);
    if (sp < 3.5) return;
    const { entities, combat } = this.ctx;
    const T = v.T;
    const now = this.game.matchTime;
    const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
    for (const e of entities.query({ alive: true, center: v.pos, radius: T.len * 0.6 + 1 })) {
      if (e === v.driver || e.inVehicle) continue;
      const dx = e.position.x - v.pos.x, dz = e.position.z - v.pos.z;
      const lx = dx * c - dz * s, lz = dx * s + dz * c;
      if (Math.abs(lx) > T.wid / 2 + 0.35 || Math.abs(lz) > T.len / 2 + 0.35) continue;
      if (Math.abs(e.position.y - v.pos.y) > 2) continue;
      if ((v.ramCd.get(e) || 0) > now) continue;
      v.ramCd.set(e, now + 0.6);
      _d.set(-s * Math.sign(v.speed), 0.3, -c * Math.sign(v.speed)).normalize();
      combat.damage(e, { amount: 35 + sp * 11, source: v.driver, team: v.driver?.team || null, weapon: T.name, type: 'vehicle', direction: _d.clone(), point: e.position.clone() });
    }
  }

  // ───────────────────────── Cañón ─────────────────────────
  _fire(v) {
    const g = v.T.gun;
    v.reload = g.reload;
    const muzzle = v.mesh.muzzle.getWorldPosition(new THREE.Vector3());
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(v.mesh.muzzle.getWorldQuaternion(_q)).normalize();
    this._spawnShell(v, muzzle, dir, false);
    v.speed -= Math.cos(angDiff(v.turretYaw, v.yaw)) * 1.2;
    if (v === this.current) this.ctx.systems.player?.addCameraShake?.(0.55, 0.4);
    if (this.net) this.net._broadcast({ t: 'Vf', id: v.id, p: [r2(muzzle.x), r2(muzzle.y), r2(muzzle.z)], d: [r2(dir.x * 100) / 100, r2(dir.y * 100) / 100, r2(dir.z * 100) / 100] }, true);
  }

  _spawnShell(v, pos, dir, replica) {
    const g = v.T.gun;
    const mesh = shellMesh();
    mesh.position.copy(pos);
    this.ctx.scene.add(mesh);
    this.shells.push({ v, pos: pos.clone(), vel: dir.clone().multiplyScalar(g.speed), life: 4, mesh, replica, source: v.driver, team: v.driver?.team || v.team });
    // Fogonazo (visual y sonoro, sin daño)
    this.ctx.bus.emit('explosion', { position: pos.clone().addScaledVector(dir, 0.6), radius: 2.5, damage: 0, size: 'small', replica: true, muzzle: true });
  }

  _updateShells(dt) {
    const { physics, bus } = this.ctx;
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i];
      s.life -= dt;
      s.vel.y -= s.v.T.gun.gravity * dt;
      const step = s.vel.length() * dt;
      _d.copy(s.vel).normalize();
      const hit = physics.raycast(s.pos, _d, step, { ignore: s.source, filter: (c) => c.id !== s.v.colliderId });
      if (hit || s.life <= 0) {
        const p = hit ? hit.point.clone().addScaledVector(_d, -0.2) : s.pos.clone();
        const g = s.v.T.gun;
        bus.emit('explosion', {
          position: p, radius: g.radius, damage: s.replica ? 0 : g.damage, source: s.source, team: s.team,
          weapon: g.name, size: 'large', replica: s.replica, tankShell: true, directVehicle: hit?.collider?.userData?.vehicle || null,
        });
        s.mesh.removeFromParent();
        this.shells.splice(i, 1);
        continue;
      }
      s.pos.addScaledVector(s.vel, dt);
      s.mesh.position.copy(s.pos);
      s.mesh.lookAt(_v.copy(s.pos).add(s.vel));
    }
  }


  // ───────────────────────── Daño ─────────────────────────
  _onExplosion(e) {
    if (!e || !e.position || e.muzzle) return;
    if (!this.game.matchActive) return;
    const ff = this.ctx.config.friendlyFire;
    for (const v of this.list) {
      if (!v.alive) continue;
      _v.copy(v.pos); _v.y += v.T.hgt * 0.5;
      const d = Math.max(0, _v.distanceTo(e.position) - v.T.wid * 0.5);
      const radius = (e.radius || 6) * 1.1;
      const direct = e.directVehicle === v.id;
      if (d > radius && !direct) continue;
      // Chispas donde la onda alcanza el casco (también en las réplicas: es solo visual)
      if (direct || d < radius * 0.5) this._hitSparks(v, e.position, direct ? 3 : 1);
      if (e.replica || !(e.damage > 0)) continue;
      const tm = this.teamOf(v);
      if (!ff && e.team && tm === e.team && e.source !== v.driver) continue;
      const k = direct ? 1 : 1 - d / radius;
      // Cohetes y minas traen su propio daño contra vehículos; la metralla de un cohete que no toca el casco hace poco
      const base = e.vehicleDamage ?? e.damage;
      const splash = !direct && (e.atRocket || e.atMine) ? 0.35 : 1;
      const zone = e.atMine && v.T.armor ? v.T.armor.belly : this._armorMul(v, e.position);
      const amount = base * k * splash * v.T.dmgMul * (e.tankShell ? 1.15 : 1) * zone;
      if (amount >= 1) this.damage(v, amount, e.source || null, e.weapon || 'Explosión');
    }
  }

  /** Multiplicador por zona de impacto: el blindado aguanta de frente y es vulnerable por detrás y desde arriba. */
  _armorMul(v, p) {
    const A = v.T.armor;
    if (!A) return 1;
    const dx = p.x - v.pos.x, dz = p.z - v.pos.z, dy = p.y - (v.pos.y + v.T.hgt);
    const h = Math.hypot(dx, dz);
    if (dy > 0.6 && dy > h * 0.9) return A.top;          // artillería / granada sobre el techo
    if (h < 1e-3) return A.side;
    const fwd = (-Math.sin(v.yaw) * dx - Math.cos(v.yaw) * dz) / h;
    return fwd > 0.55 ? A.front : fwd < -0.55 ? A.rear : A.side;
  }

  /** Chispas metálicas en el punto del casco más cercano a `from`. */
  _hitSparks(v, from, n = 1) {
    const fx = this.ctx.systems.effects;
    if (!fx?.spawnImpact) return;
    const b = this._aabb(v, _box);
    const p = b.clampPoint(from, _v3);
    _d.subVectors(from, p);
    if (_d.lengthSq() < 1e-6) _d.set(0, 1, 0); else _d.normalize();
    try {
      for (let i = 0; i < n; i++) {
        _v2.set(p.x + (Math.random() - 0.5) * 0.6, p.y + (Math.random() - 0.5) * 0.4, p.z + (Math.random() - 0.5) * 0.6);
        fx.spawnImpact(_v2, _d, 'metal');
      }
    } catch { /* */ }
  }

  /** ¿Somos la autoridad de este vehículo? (conductor local, o anfitrión/individual si va sin conductor). */
  _isAuthority(v) {
    const net = this.net;
    if (!net) return true;
    if (v === this.current && this.seat === 0) return true;
    if (!v.driverNet || v.seats[0].bot) return net.isHost;
    return false;
  }

  damage(v, amount, source, weapon = 'Explosión') {
    if (!v.alive || !(amount > 0)) return;
    const net = this.net;
    if (!this._isAuthority(v)) {
      const msg = { t: 'Vh', id: v.id, am: Math.round(amount), src: net._netIdOf(source), w: weapon };
      if (net.isHost) net._send(v.driverNet, msg, true); else net._send(net.hostId, msg, true);
      if (source?.isPlayer) this.ctx.bus.emit('vehicle:hit', { id: v.id, amount });
      return;
    }
    this._applyDamage(v, amount, source, weapon);
  }

  _applyDamage(v, amount, source, weapon) {
    if (!v.alive) return;
    v.hp -= amount;
    if (source?.isPlayer) this.ctx.bus.emit('vehicle:hit', { id: v.id, amount });
    if (v === this.current) {
      this.ctx.systems.player?.addCameraShake?.(Math.min(0.9, amount / 200), 0.4);
      this.ctx.systems.render?.setPostEffect?.('flash', Math.min(0.5, amount / 600));
    }
    if (v.hp <= 0) this._destroy(v, source, weapon, true);
  }

  // ───────────────────────── Reparación (soplete del Ingeniero) ─────────────────────────
  /**
   * Repara `amount` puntos de vida. Si no somos la autoridad se acumula y se envía ('Vb') unas veces por segundo;
   * entre tanto se adelanta en local para que la barra suba sin saltos. Devuelve lo reparado.
   */
  repair(v, amount, by = null) {
    if (!v?.alive || !(amount > 0) || v.hp >= v.T.hp) return 0;
    const got = Math.min(amount, v.T.hp - v.hp);
    if (this._isAuthority(v)) this._applyRepair(v, got, by);
    else {
      v.hp += got;
      v.repAcc += got;
      this.ctx.bus.emit('vehicle:repaired', { id: v.id, amount: got, by, hp: v.hp / v.T.hp });
    }
    // Puntos para quien repara (el jugador local)
    if (by?.isPlayer) {
      this._repScore += got;
      if (this._repScore >= 80) { this._repScore -= 80; this.game._score?.(by, 10, '+10 REPARACIÓN'); }
    }
    return got;
  }

  _applyRepair(v, amount, by) {
    if (!v.alive) return;
    v.hp = Math.min(v.T.hp, v.hp + amount);
    this.ctx.bus.emit('vehicle:repaired', { id: v.id, amount, by, hp: v.hp / v.T.hp });
  }

  // ───────────────────────── Destrucción y reaparición ─────────────────────────
  _destroy(v, source, weapon, authoritative) {
    if (!v.alive) return;
    v.alive = false;
    v.hp = 0;
    v.wreckT = 0;
    v.respawnT = RESPAWN_TIME;
    v.speed = 0;
    setBurnt(v.mesh.root, true);
    // Pecio: la torreta salta y se queda torcida; el jeep vuelca un poco
    if (v.mesh.turret) {
      const t = v.mesh.turret;
      t.position.y += 0.22; t.position.x += 0.15;
      t.rotation.set(-0.12, t.rotation.y + 0.5, 0.2);
    } else {
      v.roll += 0.14; v.pitch -= 0.05; v.lat = 0;
      // Ruedas reventadas y torcidas
      const w = v.mesh.wheels;
      if (w.length) { w[1].pivot.rotation.z = 0.32; w[1].pivot.position.y -= 0.12; w[2].pivot.rotation.z = -0.22; }
    }
    for (const f of v.mesh.figs) if (f) f.visible = false;
    const p = v.pos.clone(); p.y += 1.2;
    const pe = this.ctx.systems.player?.entity;
    const occupants = v.seats.map((s) => s.ent);
    if (v === this.current) this.exit(true);
    for (let i = 0; i < v.seats.length; i++) this._clearSeat(v, i);
    this._syncMesh(v);
    // Explosión del vehículo: daño real solo en la autoridad
    this.ctx.bus.emit('explosion', { position: p, radius: 8, damage: authoritative ? 120 : 0, source, team: source?.team || null, weapon: weapon || 'Explosión', size: 'large', replica: !authoritative });
    // Los ocupantes mueren: cada cliente mata a su propio soldado (y la autoridad a los que no son de nadie)
    for (const o of occupants) {
      if (!o || !o.alive) continue;
      if (o !== pe && (o.netRemote || !authoritative)) continue;
      o.inVehicle = null;
      this.ctx.combat.damage(o, { amount: 999, source, team: null, weapon: `${weapon} (${v.T.name})`, type: 'explosion', vehicleKill: true, point: p });
    }
    if (source?.isPlayer && source.team !== v.team) this.game._score(source, v.type === 'tank' ? 200 : 100, `+${v.type === 'tank' ? 200 : 100} ${v.T.name.toUpperCase()} DESTRUIDO`);
    // Fuego y humo negro del pecio
    const fx = this.ctx.systems.effects;
    try {
      v.smoke = [fx?.spawnFire?.(p, { duration: 22, scale: 1.1 }), fx?.spawnSmoke?.(p.clone().setY(p.y + 0.8), { duration: 34, scale: 1.6, tone: 0.03 })];
    } catch { v.smoke = null; }
    this.ctx.bus.emit('vehicle:destroyed', { id: v.id, type: v.type, team: v.team, by: source || null });
    if (authoritative && this.net) this.net._broadcast({ t: 'Vk', id: v.id, src: this.net._netIdOf(source), w: weapon }, true);
  }

  /**
   * Dónde reaparece: el jeep en la bandera propia más adelantada (lejos de su base), el tanque en la base.
   * Con `peek` solo se calcula la etiqueta (para el HUD), sin buscar hueco.
   */
  _respawnSpot(v, peek = false) {
    const baseLabel = 'Base';
    if (v.T.respawnAt === 'front') {
      const flags = this.game.getFlags?.() || [];
      const base = this._baseAnchor(v.team);
      let best = null, bd = -1;
      for (const f of flags) {
        if (f.owner !== v.team || !f.position) continue;
        const d = (f.position.x - base.x) ** 2 + (f.position.z - base.z) ** 2;
        if (d > bd) { bd = d; best = f; }
      }
      if (best) {
        const label = `${best.id} ${best.name || ''}`.trim();
        if (peek) return { label };
        // Un poco por detrás de la bandera (hacia la base propia), fuera del círculo de captura
        _d.set(base.x - best.position.x, 0, base.z - best.position.z);
        const len = _d.length() || 1;
        _d.divideScalar(len);
        const pos = this._freeSpot(best.position.x + _d.x * 17, best.position.z + _d.z * 17);
        const yaw = Math.atan2(_d.x, _d.z);          // de espaldas a la base: mirando hacia el frente
        return { label, pos, yaw };
      }
    }
    if (peek) return { label: baseLabel };
    return { label: baseLabel, pos: v.spawn.pos.clone(), yaw: v.spawn.yaw };
  }

  _respawn(v, fromNet = false, at = null) {
    const fx = this.ctx.systems.effects;
    if (v.smoke) { for (const id of v.smoke) if (id) try { fx?.stopEmitter?.(id) ?? fx?.emitters?.stop(id); } catch { /* */ } v.smoke = null; }
    let spot = at;
    if (!spot) spot = this._respawnSpot(v);
    v.alive = true;
    v.hp = v.T.hp;
    v.pos.copy(spot.pos);
    v.yaw = spot.yaw;
    v.turretYaw = v.yaw; v.mgYaw = v.yaw; v.mgPitch = 0; v.mgHeat = 0; v.mgLocked = false;
    v.gunPitch = 0; v.speed = 0; v.vy = 0; v.reload = 0; v.turretVel = 0; v.pitch = 0; v.roll = 0;
    v.dmgAcc = 0; v.fireAcc = 0; v.repAcc = 0;
    setBurnt(v.mesh.root, false);
    if (v.mesh.turret) { v.mesh.turret.position.copy(v.mesh.turretPos); v.mesh.turret.rotation.set(0, 0, 0); }
    if (v.anim) this._jeepReset(v);
    v.mesh.root.visible = true;
    for (let i = 0; i < v.seats.length; i++) this._clearSeat(v, i);
    this._groundSnap(v, true);
    this._updateCollider(v);
    this._syncMesh(v);
    if (!fromNet && this.net?.isHost) this.net._broadcast({ t: 'Vr', id: v.id, p: [r2(v.pos.x), r2(v.pos.y), r2(v.pos.z)], y: r2(v.yaw) }, true);
    this.ctx.bus.emit('vehicle:respawn', { id: v.id, type: v.type, team: v.team, where: spot.label || null });
  }

  // ───────────────────────── Daño visible: humo del motor y llamas ─────────────────────────
  _damageFx(v, dt) {
    const f = v.hp / v.T.hp;
    if (f >= 0.5) return;
    const fx = this.ctx.systems.effects;
    if (!fx?.particles) return;
    const cam = this.ctx.camera.position;
    const dist = Math.hypot(v.pos.x - cam.x, v.pos.z - cam.z);
    if (dist > 280) return;
    const q = Math.min(1, Math.max(0.3, (this.ctx.config.preset?.maxParticles || 5000) / 5000));
    const pr = fx.priority ? fx.priority(1) : 1;
    const lod = (dist > 140 ? 0.45 : 1) * q * pr;
    if (lod <= 0) return;
    const E = v.T.engine;
    _v.set(E[0], E[1], E[2]);
    _e.set(v.pitch, v.yaw, v.roll, 'YXZ');
    _v.applyEuler(_e).add(v.pos);
    const ground = v.pos.y - 0.5;
    const black = f < 0.25;
    v.dmgAcc += dt * (black ? 6.5 : 3.5) * lod;
    try {
      while (v.dmgAcc >= 1) {
        v.dmgAcc -= 1;
        smokePuff(fx, _v.x, _v.y, _v.z, black ? 0.75 : 0.55, black ? 0.05 : 0.4,
          { life: black ? 7 : 5, rise: black ? 2 : 1.4, alpha: black ? 0.85 : 0.6, grow: black ? 1.1 : 0.8, ground });
      }
      if (black) {
        v.fireAcc += dt * 16 * lod;
        while (v.fireAcc >= 1) { v.fireAcc -= 1; flame(fx, _v.x, _v.y - 0.1, _v.z, 0.42, ground); }
      }
    } catch { v.dmgAcc = 0; v.fireAcc = 0; }
  }

  // ───────────────────────── Bucle ─────────────────────────
  update(dt, live) {
    if (!this.list.length) return;
    const { input, state } = this.ctx;
    this._updateShells(dt);
    const hostAuth = this.isAuthorityHost;
    // Ocupantes remotos cuya entidad aún no existía al recibir la plaza
    this._resolveAcc -= dt;
    const resolve = this._resolveAcc <= 0 && !!this.net;
    if (resolve) this._resolveAcc = 0.5;
    for (const v of this.list) {
      if (!v.alive) {
        v.wreckT += dt;
        v.respawnT -= dt;
        // Últimos instantes del pecio: se hunde antes de reaparecer en su sitio
        const sink = v.respawnT < SINK_TIME ? (1 - Math.max(0, v.respawnT) / SINK_TIME) : 0;
        v.mesh.root.position.y = v.pos.y - sink * 2.6;
        if (hostAuth && v.respawnT <= 0) this._respawn(v);
        continue;
      }
      if (resolve) {
        for (const s of v.seats) if (s.net && !s.ent) { s.ent = this.net._entity(s.net); if (s.ent) s.ent.inVehicle = v; }
      }
      this._damageFx(v, dt);
      if (v.anim) this._jeepAnim(v, dt);
      // Ametralladora de un artillero remoto (o sin artillero: vuelve al frente)
      const localGunner = v === this.current && this.seat === 1;
      if (!localGunner) {
        if (v.seats[1]?.net && v.mgNet) {
          const k = Math.min(1, dt * 10);
          v.mgYaw += angDiff(v.mgNet[0], v.mgYaw) * k;
          v.mgPitch += (v.mgNet[1] - v.mgPitch) * k;
        } else this._mgIdle(v, dt);
      }
      if (v === this.current && this.seat === 0) continue;      // lo simula drive()
      if (v.seats[0].bot) continue;                              // lo simula la IA (botDrive)
      if (v.net && v.driverNet) {
        // Conducido por otro jugador: interpolación hacia el último estado recibido
        const n = v.net, k = Math.min(1, dt * 12);
        v.pos.lerp(n.pos, k);
        v.yaw += angDiff(n.yaw, v.yaw) * k;
        v.pitch += (n.pitch - v.pitch) * k;
        v.roll += (n.roll - v.roll) * k;
        v.turretYaw += angDiff(n.ty, v.turretYaw) * k;
        v.gunPitch += (n.gp - v.gunPitch) * k;
        v.speed = n.sp;
        v.wheelSpin -= v.speed * dt / JEEP_DIM.wheelR;
        this._updateCollider(v);
      } else if (!v.driverNet && (Math.abs(v.speed) > 0.05 || v.lat || !v.grounded)) {
        // Sin conductor: se detiene por inercia
        v.speed -= Math.sign(v.speed) * Math.min(Math.abs(v.speed), v.T.drag * 2 * dt);
        v.lat -= Math.sign(v.lat) * Math.min(Math.abs(v.lat), 9 * dt);
        v.pos.x += -Math.sin(v.yaw) * v.speed * dt + Math.cos(v.yaw) * v.lat * dt;
        v.pos.z += -Math.cos(v.yaw) * v.speed * dt - Math.sin(v.yaw) * v.lat * dt;
        if (Math.abs(v.lat) < 0.05) v.lat = 0;
        this._collide(v, dt);
        this._groundSnap(v, false, dt);
        this._updateCollider(v);
      }
      this._syncMesh(v);
      for (let i = 1; i < v.seats.length; i++) if (v.seats[i].bot) this._placeOccupant(v, i, v.seats[i].ent);
    }
    // Subir
    this.near = live && state.mode === 'playing' ? this._findNear() : null;
    if (this.near && live && state.mode === 'playing' && input.pressed('KeyF')) this.requestEnter(this.near, this.nearSeat);
    this._netUpdate(dt);
  }

  // ───────────────────────── Cámara en tercera persona ─────────────────────────
  camera(dt) {
    const v = this.current;
    if (!v) return;
    const { camera: cam, physics } = this.ctx;
    const pl = this.ctx.systems.player;
    const T = v.T;
    const role = T.seats[this.seat]?.role || 'driver';
    // Traqueteo del blindado: vibración que crece con la velocidad (y un poco al ralentí)
    let rx = 0, ry = 0;
    if (T.armored) {
      this._rumbleT = (this._rumbleT || 0) + dt * (18 + Math.abs(v.speed) * 4);
      const a = 0.0012 + Math.abs(v.speed) / T.maxSpeed * 0.0045;
      rx = Math.sin(this._rumbleT * 1.7) * a + Math.sin(this._rumbleT * 3.1) * a * 0.5;
      ry = Math.sin(this._rumbleT * 1.3 + 1) * a * 0.6;
    }

    if (role === 'driver' && this.sight && T.gun) {
      // Vista del artillero: pegada al cañón, a la altura del mantelete
      const m = v.mesh.muzzle;
      m.updateWorldMatrix(true, false);
      const q = m.getWorldQuaternion(_q);
      _d.set(0, 0, -1).applyQuaternion(q);
      m.getWorldPosition(_v).addScaledVector(_d, -2.6);
      _v.y += 0.38;
      cam.position.copy(_v);
      cam.quaternion.copy(q);
      cam.rotateX(rx * 2.5); cam.rotateY(ry * 2.5);
      if (cam.fov !== SIGHT_FOV) { cam.fov = SIGHT_FOV; cam.updateProjectionMatrix(); }
      cam.updateMatrixWorld();
      this._camPos.copy(cam.position);
      this._updateSightHud(v);
      return;
    }

    // Conductor: detrás del vehículo · artillero: sobre el hombro, tras el arma · pasajero: vista libre cercana
    let dist = T.camDist, lift = T.camH * 0.35;
    const target = _v;
    if (role === 'gunner') {
      v.mesh.mg.yaw.updateWorldMatrix(true, false);
      v.mesh.mg.yaw.getWorldPosition(target);
      target.y += 0.75;
      dist = v.type === 'tank' ? 4.2 : 3.6; lift = 0.35;
      pl.pitch = THREE.MathUtils.clamp(pl.pitch, -0.45, 0.6);
    } else if (role === 'passenger') {
      this._seatWorld(v, this.seat, target);
      target.y += 1.5;
      dist = 4.6; lift = 0.6;
      pl.pitch = THREE.MathUtils.clamp(pl.pitch, -0.55, 0.5);
    } else {
      pl.pitch = THREE.MathUtils.clamp(pl.pitch, -0.55, 0.5);
      target.copy(v.pos); target.y += T.camH * 0.75 + (v.anim ? v.anim.heave * 0.6 : 0);
    }
    const yaw = pl.yaw + ry, pitch = pl.pitch + rx;
    _d.set(0, 0, -1).applyEuler(_e.set(pitch, yaw, 0, 'YXZ'));
    const want = _v2.copy(target).addScaledVector(_d, -dist); want.y += lift;
    const back = _v3.copy(want).sub(target);
    const len = back.length();
    back.divideScalar(len);
    const hit = physics.raycast(target, back, len, { entities: false, filter: (c) => !c.userData?.vehicle });
    if (hit) want.copy(target).addScaledVector(back, Math.max(1.2, hit.distance - 0.35));
    const gy = physics.getHeightAt(want.x, want.z) + 0.4;
    if (want.y < gy) want.y = gy;
    this._camPos.lerp(want, this._camInit ? Math.min(1, dt * 14) : 1);
    this._camInit = true;
    cam.position.copy(this._camPos);
    // El artillero mira justo al centro (sin la inclinación de la cámara de conducción)
    cam.rotation.set(pitch - (role === 'gunner' ? 0 : 0.06), yaw, 0, 'YXZ');
    cam.updateMatrixWorld();
  }

  // ───────────────────────── Motor (sonido del vehículo propio) ─────────────────────────
  _engineStart(v) {
    const audio = this.ctx.systems.audio;
    const ac = audio?.ac;
    if (!ac || !audio.buses) return;
    if (!this._engine) {
      const o1 = ac.createOscillator(); o1.type = 'sawtooth';
      const o2 = ac.createOscillator(); o2.type = 'square';
      const lp = ac.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 2.5;
      const g = ac.createGain(); g.gain.value = 0;
      o1.connect(lp); o2.connect(lp); lp.connect(g); g.connect(audio.buses.sfx);
      o1.start(); o2.start();
      this._engine = { o1, o2, lp, g };
    }
    this._engineType = v.type;
    this._camInit = false;
  }

  _engineGain(x) {
    const e = this._engine;
    const ac = this.ctx.systems.audio?.ac;
    if (e && ac) e.g.gain.setTargetAtTime(x, ac.currentTime, 0.15);
  }

  _engineUpdate(v) {
    const e = this._engine;
    const ac = this.ctx.systems.audio?.ac;
    if (!e || !ac) return;
    const k = v.T.wheeled ? v.rpm : Math.min(1, Math.abs(v.speed) / v.T.maxSpeed);
    const tank = v.type === 'tank';
    const base = tank ? 34 : 52;
    const f = base + k * (tank ? 38 : 95);
    const t = ac.currentTime;
    e.o1.frequency.setTargetAtTime(f, t, 0.1);
    e.o2.frequency.setTargetAtTime(f * 0.5, t, 0.1);
    e.lp.frequency.setTargetAtTime((tank ? 260 : 420) + k * (tank ? 380 : 900), t, 0.1);
    e.g.gain.setTargetAtTime(this.ctx.state.mode === 'playing' ? (tank ? 0.075 : 0.05) * (0.55 + 0.45 * k) : 0, t, 0.12);
  }


  // ───────────────────────── IA (bots en vehículos; solo donde manda la IA) ─────────────────────────
  /** Sube al bot `s` a la plaza i (anfitrión o partida individual). Devuelve true si lo consigue. */
  botEnter(v, i, s) {
    if (!v?.alive || !s?.alive || s.inVehicle || !v.seats[i] || v.seats[i].net) return false;
    const id = this.net ? this.net._netIdOf(s) : `b${s.index}`;
    if (!id) return false;
    this._setSeat(v, i, id, s);
    v.seats[i].bot = true;
    if (i === 0) { v.net = null; v.steer = 0; v.thrS = 0; if (!v.T.gun) v.turretYaw = v.yaw; }
    this._placeOccupant(v, i, s);
    if (this.net) this.net._broadcast({ t: 'Vo', id: v.id, k: i, d: id }, true);
    return true;
  }

  /** Baja al bot de la plaza i por la puerta más libre. */
  botExit(v, i) {
    const st = v.seats[i];
    if (!st || !st.bot) return;
    const s = st.ent;
    this._clearSeat(v, i);
    if (s && s.alive) {
      this._exitSpot(v, i, s.position);
      s.velocity.set(0, 0, 0);
    }
    if (this.net) this.net._broadcast({ t: 'Vx', id: v.id, k: i, ...(i === 0 ? this._stateMsg(v) : {}) }, true);
  }

  /** Punto de salida de la plaza i (escribe en out). */
  _exitSpot(v, i, out) {
    const { physics } = this.ctx;
    const sd = v.T.seats[i] || v.T.seats[0];
    const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
    const side = (v.T.wid * 0.5 + 0.9) * (sd.side || -1);
    const lz0 = THREE.MathUtils.clamp(sd.p[2], -v.T.len * 0.4, v.T.len * 0.4);
    const tries = [[side, lz0], [-side, lz0], [0, v.T.len * 0.5 + 1], [0, -v.T.len * 0.5 - 1]];
    for (const [lx, lz] of tries) {
      out.set(v.pos.x + c * lx + s * lz, 0, v.pos.z - s * lx + c * lz);
      out.y = physics.getGroundHeight(out.x, out.z, v.pos.y + 2, 0.3);
      _v2.copy(out); _v2.y += 1;
      if (!physics.isInsideStatic?.(_v2)) break;
    }
    return out;
  }

  /** Paso de conducción de un bot: mandos → simulación, colisionador, malla y ocupantes. */
  botDrive(v, dt, thr, steer, hand) {
    if (!v.alive || !v.seats[0].bot) return;
    this._simulate(v, dt, thr, steer, hand);
    if (v.reload > 0) v.reload -= dt;
    this._updateCollider(v);
    this._syncMesh(v);
    for (let i = 0; i < v.seats.length; i++) if (v.seats[i].bot) this._placeOccupant(v, i, v.seats[i].ent);
  }

  /**
   * Torreta del tanque hacia el punto P (con caída del proyectil). Devuelve el error angular que queda
   * (rad); por debajo de ~0,02 se puede disparar.
   */
  botAimTurret(v, P, dt) {
    if (!v.mesh.turret) return Infinity;
    const tp = v.mesh.turret.getWorldPosition(_v);
    const dx = P.x - tp.x, dz = P.z - tp.z;
    const dist = Math.hypot(dx, dz);
    const yawT = Math.atan2(-dx, -dz);
    const g = v.T.gun;
    const t = dist / g.speed;
    let pitchT = Math.atan2(P.y - (tp.y + 0.3), dist) + Math.atan2(0.5 * g.gravity * t * t, dist);
    pitchT = THREE.MathUtils.clamp(pitchT - v.pitch * Math.cos(angDiff(yawT, v.yaw)), -0.14, 0.33);
    this._slewTurret(v, yawT, pitchT, dt);
    return Math.abs(angDiff(yawT, v.turretYaw)) + Math.abs(pitchT - v.gunPitch);
  }

  /** Dispara el cañón si está cargado (IA). */
  botFireGun(v) {
    if (!v.T.gun || v.reload > 0 || !v.alive) return false;
    this._fire(v);
    return true;
  }

  /**
   * Artillero bot: apunta la ametralladora hacia P (o al frente si P es null) y dispara si `fire`.
   * spread = dispersión extra según la pericia del bot.
   */
  botGunner(v, s, P, dt, fire, spread = 2) {
    const mg = v.mesh.mg;
    if (!mg) return;
    v.mgHeat = Math.max(0, v.mgHeat - MG.cool * dt);
    if (v.mgLocked && v.mgHeat < MG.unlockAt) v.mgLocked = false;
    const parentYaw = v.T.mg.parent === 'turret' ? v.turretYaw : v.yaw;
    let yawT = parentYaw, pitchT = 0;
    if (P) {
      mg.yaw.updateWorldMatrix(true, false);
      const pivot = mg.yaw.getWorldPosition(_v);
      const dx = P.x - pivot.x, dz = P.z - pivot.z;
      yawT = Math.atan2(-dx, -dz);
      const [pmin, pmax] = v.T.mg.pitch;
      pitchT = THREE.MathUtils.clamp(Math.atan2(P.y - pivot.y, Math.max(0.5, Math.hypot(dx, dz))) - v.pitch * Math.cos(angDiff(yawT, v.yaw)), pmin, pmax);
    }
    const k = Math.min(1, dt * MG.slew * 0.6);
    v.mgYaw += angDiff(yawT, v.mgYaw) * k;
    v.mgPitch += (pitchT - v.mgPitch) * k;
    this._syncMg(v);
    if (!P || !fire || v.mgLocked || Math.abs(angDiff(yawT, v.mgYaw)) > 0.08) return;
    const now = this.ctx.time.elapsed;
    if (now < (v.mgNextBot || 0)) return;
    v.mgNextBot = now + 60 / MG.rpm;
    this._fireMg(v, s, P, spread);
  }

  // ───────────────────────── Red ─────────────────────────
  _stateMsg(v) {
    return { s: [r2(v.pos.x), r2(v.pos.y), r2(v.pos.z), r2(v.yaw), r2(v.pitch), r2(v.roll), r2(v.turretYaw), r2(v.gunPitch), r2(v.speed), Math.round(v.hp)] };
  }

  _applyState(v, s) {
    if (!Array.isArray(s) || (v === this.current && this.seat === 0)) return;
    if (!v.net) v.net = { pos: new THREE.Vector3(), yaw: 0, pitch: 0, roll: 0, ty: 0, gp: 0, sp: 0 };
    const n = v.net;
    n.pos.set(s[0], s[1], s[2]); n.yaw = s[3]; n.pitch = s[4]; n.roll = s[5]; n.ty = s[6]; n.gp = s[7]; n.sp = s[8];
    if (typeof s[9] === 'number' && v.alive) v.hp = s[9];
    if (!v.driverNet) {
      // Sin conductor: estado directo
      v.pos.copy(n.pos); v.yaw = n.yaw; v.pitch = n.pitch; v.roll = n.roll; v.turretYaw = n.ty; v.gunPitch = n.gp; v.speed = 0;
      this._updateCollider(v); this._syncMesh(v);
      if (!v.alive) v.mesh.root.position.y = v.pos.y - (v.respawnT < SINK_TIME ? 2.6 * (1 - Math.max(0, v.respawnT) / SINK_TIME) : 0);
    }
  }

  /** Envía a la autoridad de `v` un mensaje de daño o reparación. */
  _toAuthority(v, msg) {
    const net = this.net;
    if (net.isHost) { if (v.driverNet) net._send(v.driverNet, msg, true); }
    else net._send(net.hostId, msg, true);
  }

  /** Mina detonada aquí (con daño): los demás la quitan y ven la explosión. */
  netMine(p) {
    const net = this.net;
    if (net) net._broadcast({ t: 'Vm', p: [r2(p.x), r2(p.y), r2(p.z)] }, true);
  }

  _netUpdate(dt) {
    const net = this.net;
    if (!net) return;
    const v = this.current;
    this._sendAcc += dt;
    if (v && this.seat === 0 && this._sendAcc >= 1 / SEND_HZ) {
      this._sendAcc = 0;
      net._broadcast({ t: 'Vs', id: v.id, ...this._stateMsg(v) }, false);
    }
    // Puntería de la ametralladora del artillero local
    this._mgSendAcc += dt;
    if (v && this.seat === 1 && this._mgSendAcc >= 1 / MG_HZ) {
      this._mgSendAcc = 0;
      net._broadcast({ t: 'Vg', id: v.id, a: [r2(v.mgYaw), r2(v.mgPitch)] }, false);
    }
    // Vehículos y ametralladoras manejados por bots (solo el anfitrión)
    if (net.isHost) {
      this._botSendAcc += dt;
      this._botMgAcc += dt;
      const st = this._botSendAcc >= 1 / BOT_SEND_HZ, mg = this._botMgAcc >= 1 / MG_HZ;
      if (st) this._botSendAcc = 0;
      if (mg) this._botMgAcc = 0;
      if (st || mg) {
        for (const x of this.list) {
          if (!x.alive) continue;
          if (st && x.seats[0].bot) net._broadcast({ t: 'Vs', id: x.id, ...this._stateMsg(x) }, false);
          if (mg && x.seats[1]?.bot) net._broadcast({ t: 'Vg', id: x.id, a: [r2(x.mgYaw), r2(x.mgPitch)] }, false);
        }
      }
    }
    // Reparaciones acumuladas hacia la autoridad
    for (const x of this.list) {
      if (!(x.repAcc > 0)) continue;
      x.repSendAcc += dt;
      if (x.repSendAcc < 0.25) continue;
      x.repSendAcc = 0;
      if (this._isAuthority(x)) { x.repAcc = 0; continue; }
      this._toAuthority(x, { t: 'Vb', id: x.id, am: Math.round(x.repAcc * 10) / 10 });
      x.repAcc = 0;
    }
    if (net.isHost) {
      this._fullAcc -= dt;
      if (this._fullAcc <= 0) {
        this._fullAcc = 1;
        const members = new Set((net.room?.members || []).map((m) => m.id));
        const all = this.list.map((x) => {
          // Ocupantes desconectados: su plaza queda libre
          x.seats.forEach((s, i) => { if (s.net && !s.bot && s.net !== net.you && !members.has(s.net)) this._clearSeat(x, i); });
          return [x.id, x.seats.map((s) => s.net || ''), x.alive ? 1 : 0, ...this._stateMsg(x).s];
        });
        net._broadcast({ t: 'VS', v: all }, true);
      }
    }
  }

  /** Mensajes 'V*' (los reenvía NetSystem). */
  onNet(from, m) {
    const net = this.net;
    if (!net) return;
    const v = this.byId.get(m.id);
    const seat = Number.isInteger(m.k) ? m.k : 0;
    switch (m.t) {
      case 'Vq': // petición de plaza (solo anfitrión)
        if (!net.isHost || !v || !v.alive || !v.seats[seat] || v.seats[seat].net) return;
        this._setSeat(v, seat, from);
        net._broadcast({ t: 'Vo', id: v.id, k: seat, d: from }, true);
        break;
      case 'Vo':
        if (!v || !v.seats[seat]) return;
        if (m.d === net.you) {
          if (this.current === v) this._changeSeat(seat);
          else if (!this.current) this._enter(v, seat);
        } else this._setSeat(v, seat, m.d);
        break;
      case 'Vx':
        if (!v || !v.seats[seat]) return;
        if (net.isHost) { if (v.seats[seat].net !== from) return; net._broadcast(m, true, from); }
        if (v.seats[seat].net === net.you) return;          // mensaje viejo sobre nuestra propia plaza
        this._clearSeat(v, seat);
        if (seat === 0 && m.s !== undefined && Array.isArray(m.s)) { v.net = null; this._applyState(v, m.s); }
        break;
      case 'Vs':
        if (net.isHost) { if (!v || v.driverNet !== from) return; net._broadcast(m, false, from); }
        if (v && v.driverNet) this._applyState(v, m.s);
        break;
      case 'VS':
        if (net.isHost || !Array.isArray(m.v)) return;
        for (const row of m.v) {
          const x = this.byId.get(row[0]);
          if (!x) continue;
          const nets = Array.isArray(row[1]) ? row[1] : [row[1] || ''];
          for (let i = 0; i < x.seats.length; i++) {
            const d = nets[i] || null;
            if (d === net.you || x.seats[i].net === net.you) continue;   // nuestra plaza la llevamos nosotros
            if (d !== x.seats[i].net) this._setSeat(x, i, d);
          }
          if (!row[2] && x.alive) this._destroy(x, null, '', false);
          else if (row[2] && !x.alive) this._respawn(x, true, { pos: new THREE.Vector3(row[3], row[4], row[5]), yaw: row[6] });
          if (x !== this.current || this.seat !== 0) this._applyState(x, row.slice(3));
        }
        break;
      case 'Vf':
        if (net.isHost) net._broadcast(m, true, from);
        if (v && v.T.gun && !(v === this.current && this.seat === 0) && Array.isArray(m.p)) this._spawnShell(v, new THREE.Vector3(m.p[0], m.p[1], m.p[2]), new THREE.Vector3(m.d[0], m.d[1], m.d[2]).normalize(), true);
        break;
      case 'Vg': // puntería de la ametralladora
        if (net.isHost) { if (!v || v.seats[1]?.net !== from) return; net._broadcast(m, false, from); }
        if (v && Array.isArray(m.a) && !(v === this.current && this.seat === 1)) v.mgNet = m.a;
        break;
      case 'Vh': // daño hacia la autoridad
        if (!v) return;
        if (net.isHost && v.driverNet && v.driverNet !== net.you && !v.seats[0].bot) { net._send(v.driverNet, m, true); return; }
        if (this._isAuthority(v)) this._applyDamage(v, Number(m.am) || 0, net._entity(m.src), m.w || 'Explosión');
        break;
      case 'Vb': // reparación hacia la autoridad
        if (!v) return;
        if (net.isHost && v.driverNet && v.driverNet !== net.you && !v.seats[0].bot) { net._send(v.driverNet, m, true); return; }
        if (this._isAuthority(v)) this._applyRepair(v, Math.min(200, Number(m.am) || 0), net._entity(from));
        break;
      case 'Vk':
        if (net.isHost) net._broadcast(m, true, from);
        if (v && v.alive) this._destroy(v, net._entity(m.src), m.w || '', false);
        break;
      case 'Vr':
        if (!net.isHost && v) {
          const at = Array.isArray(m.p) ? { pos: new THREE.Vector3(m.p[0], m.p[1], m.p[2]), yaw: Number(m.y) || 0 } : null;
          this._respawn(v, true, at);
        }
        break;
      case 'Vl': { // cohete de otro jugador (solo visual: el daño lo calcula quien dispara)
        if (net.isHost) net._broadcast(m, true, from);
        if (!Array.isArray(m.p) || !Array.isArray(m.d)) return;
        const owner = net._entity(m.o || from);
        this.ctx.systems.weapons?.fireRocket?.({
          origin: new THREE.Vector3(m.p[0], m.p[1], m.p[2]), direction: new THREE.Vector3(m.d[0], m.d[1], m.d[2]).normalize(),
          owner, team: m.tm ? 'red' : 'blue', replica: true,
        });
        break;
      }
      case 'Vm': // mina detonada por la autoridad de un vehículo
        if (net.isHost) net._broadcast(m, true, from);
        if (Array.isArray(m.p)) this.game.support?.detonateMineAt?.(new THREE.Vector3(m.p[0], m.p[1], m.p[2]));
        break;
      default: break;
    }
  }
}
