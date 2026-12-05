// Vehículos: jeep de mando y tanque ligero (uno de cada por bando, junto a la base).
//   F cerca de un vehículo libre: subir · F dentro: bajar · W/S acelerar/frenar · A/D girar · Espacio: freno de mano
//   Tanque: la torreta sigue a la cámara; clic izquierdo dispara el cañón (proyectil balístico + explosión).
// Conducción arcade sobre el terreno (4 puntos de apoyo → cabeceo y alabeo), choques con los estáticos del
// mundo (el tanque derriba vallas, sacos y muros del pueblo), atropellos y daño por explosiones.
// El vehículo es un estático móvil del mundo físico: frena balas, tapa la visión y empuja a los soldados.
//
// Red (anfitrión en estrella): quien conduce es la autoridad del vehículo y emite su estado ('Vs', 15 Hz);
// los vacíos son del anfitrión, que además manda el estado de todos cada segundo ('VS', entradas tardías).
//   Vq petición de subir → Vo dueño · Vx bajar · Vf disparo de cañón (réplica visual) · Vh daño → autoridad
//   Vk destruido · Vr reaparece
import * as THREE from 'three';

export const VEHICLE_TYPES = {
  jeep: {
    id: 'jeep', name: 'Jeep de mando', hp: 420, maxSpeed: 23, reverse: 7, accel: 8.5, brake: 20, drag: 2.6,
    turn: 1.75, len: 4.1, wid: 1.95, hgt: 1.75, seat: [-0.42, 0.55, 0.05], camDist: 7.2, camH: 2.2,
    armored: false, dmgMul: 1.4, crush: ['wood', 'fence', 'hay', 'cloth', 'foliage'],
  },
  tank: {
    // Lento y tosco: acelera con pereza, gira poco y la torreta se mueve despacio.
    id: 'tank', name: 'Tanque ligero M-24', hp: 1000, maxSpeed: 6.2, reverse: 2.4, accel: 1.5, brake: 4.5, drag: 3.2,
    turn: 0.48, steerResp: 1.8, len: 5.6, wid: 3.0, hgt: 2.45, seat: [0, 1.1, 0.2], camDist: 10.5, camH: 3.4,
    armored: true, dmgMul: 0.85, crush: ['wood', 'fence', 'hay', 'cloth', 'foliage', 'sandbag', 'brick', 'plaster', 'stone', 'concrete', 'metal'],
    // Blindaje por zonas (multiplicador de daño explosivo): frontal, lateral, trasero y desde arriba.
    armor: { front: 0.65, side: 1.25, rear: 1.9, top: 1.5 },
    traverse: 0.42, elevate: 0.22,      // rad/s de torreta y cañón
    gun: { name: 'Cañón 75 mm', reload: 5.5, speed: 165, gravity: 5, damage: 280, radius: 7.5 },
  },
};

// Mirilla del artillero (clic derecho): campo de visión y marcas de distancia del retículo.
const SIGHT_FOV = 17;
const SIGHT_RANGES = [200, 400, 600, 800];
const CRIPPLED_AT = 0.35;              // por debajo de este % de vida, orugas dañadas: va a media velocidad

const RESPAWN_TIME = 40;
const ENTER_RANGE = 3.6;
const SEND_HZ = 15;
const UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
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

function buildJeep(team) {
  const M = mats();
  const root = new THREE.Group();
  const body = new THREE.Group(); root.add(body);
  // Chasis y carrocería (frente hacia -Z)
  box(body, 1.75, 0.5, 3.7, M.olive, 0, 0.72, 0);
  box(body, 1.6, 0.42, 1.3, M.olive, 0, 1.1, -1.15);              // capó
  box(body, 1.62, 0.36, 0.12, M.steel, 0, 0.95, -1.86);           // calandra
  for (let i = -3; i <= 3; i++) box(body, 0.06, 0.28, 0.04, M.oliveDark, i * 0.2, 0.97, -1.93);
  box(body, 1.7, 0.08, 0.06, M.steel, 0, 1.62, -0.48);           // marco del parabrisas
  box(body, 0.06, 0.55, 0.06, M.steel, -0.82, 1.34, -0.48);
  box(body, 0.06, 0.55, 0.06, M.steel, 0.82, 1.34, -0.48);
  box(body, 1.58, 0.48, 0.02, M.glass, 0, 1.36, -0.48);
  box(body, 0.6, 0.12, 0.55, M.seat, -0.42, 1.03, 0.1);             // asientos
  box(body, 0.6, 0.12, 0.55, M.seat, 0.42, 1.03, 0.1);
  box(body, 0.6, 0.5, 0.1, M.seat, -0.42, 1.3, 0.38);
  box(body, 0.6, 0.5, 0.1, M.seat, 0.42, 1.3, 0.38);
  box(body, 1.6, 0.3, 0.9, M.oliveDark, 0, 1.12, 1.3);            // banco trasero
  cyl(body, 0.36, 0.22, M.rubber, 0, 1.25, 1.95, 'z');           // rueda de repuesto
  cyl(body, 0.02, 1.0, M.steel, 0.7, 1.75, 1.6, 'y', 6);          // antena
  box(body, 0.03, 0.03, 1.5, M.steel, -0.7, 2.05, 1.6).rotation.x = 0.3;
  // guardabarros
  for (const s of [-1, 1]) { box(body, 0.32, 0.08, 1.0, M.olive, s * 0.95, 1.0, -1.25); box(body, 0.32, 0.08, 1.0, M.olive, s * 0.95, 1.0, 1.25); }
  // Marcas del bando
  const tm = team === 'red' ? M.red : M.blue;
  box(body, 0.5, 0.02, 0.5, M.star, 0, 1.32, -1.15);
  box(body, 1.62, 0.1, 0.02, tm, 0, 0.82, 1.86);
  for (const s of [-1, 1]) box(body, 0.02, 0.12, 0.8, tm, s * 0.885, 0.8, 0.5);
  // Ruedas
  const wheels = [];
  for (const [x, z] of [[-0.92, -1.25], [0.92, -1.25], [-0.92, 1.25], [0.92, 1.25]]) {
    const w = new THREE.Group(); w.position.set(x, 0.42, z);
    const t = cyl(w, 0.42, 0.32, M.rubber, 0, 0, 0, 'x', 16);
    cyl(w, 0.2, 0.34, M.oliveDark, 0, 0, 0, 'x', 10);
    t.userData.tire = true;
    body.add(w); wheels.push(w);
  }
  const driver = driverFigure(M);
  driver.position.set(-0.42, 1.0, 0.12);
  driver.visible = false;
  body.add(driver);
  return { root, body, wheels, driver, turret: null, gun: null, muzzle: null };
}

function buildTank(team) {
  const M = mats();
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
  return { root, body, wheels: [], driver: null, turret, gun, muzzle };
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
    this.current = null;        // vehículo que conduce el jugador local
    this.near = null;           // vehículo libre al alcance (para el aviso "F")
    this._sendAcc = 0;
    this._fullAcc = 0;
    this._camPos = new THREE.Vector3();
    this._aim = new THREE.Vector3();
    this._engine = null;
    const { bus } = ctx;
    bus.on('game:matchStart', () => this._spawnAll());
    bus.on('game:mode', ({ mode }) => { if (mode === 'menu') this._clearAll(); if (mode !== 'playing') this._engineGain(0); });
    bus.on('explosion', (e) => this._onExplosion(e));
    bus.on('entity:killed', (e) => {
      const pe = this.ctx.systems.player?.entity;
      if (e?.victim === pe && this.current) this.exit(true);
      // Un conductor remoto muerto deja el vehículo libre
      for (const v of this.list) if (v.driver && v.driver === e?.victim && v !== this.current) this._setDriver(v, null);
    });
  }

  get net() { const n = this.ctx.net; return n?.inMatch ? n : null; }
  get isAuthorityHost() { const n = this.net; return !n || n.isHost; }

  // ───────────────────────── Aparición ─────────────────────────
  _clearAll() {
    if (this.current) this.exit(true);
    for (const v of this.list) {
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
      driver: null, driverNet: null, colliderId: 0, reload: 0, wreckT: 0, respawnT: 0,
      net: null, ramCd: new Map(), wheelSpin: 0, smoke: null, burnFx: 0,
    };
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
    const hl = T.len * 0.4, hw = T.wid * 0.45;
    const y0 = v.pos.y;
    const hFL = this._groundAt(v.pos.x + fx * hl - rx * hw, v.pos.z + fz * hl - rz * hw, y0, v.id);
    const hFR = this._groundAt(v.pos.x + fx * hl + rx * hw, v.pos.z + fz * hl + rz * hw, y0, v.id);
    const hBL = this._groundAt(v.pos.x - fx * hl - rx * hw, v.pos.z - fz * hl - rz * hw, y0, v.id);
    const hBR = this._groundAt(v.pos.x - fx * hl + rx * hw, v.pos.z - fz * hl + rz * hw, y0, v.id);
    const ground = (hFL + hFR + hBL + hBR) / 4;
    const pitchT = Math.atan2((hFL + hFR) / 2 - (hBL + hBR) / 2, hl * 2);
    const rollT = Math.atan2((hBL + hFL) / 2 - (hBR + hFR) / 2, hw * 2);
    if (snap || !dt) { v.pos.y = ground; v.vy = 0; v.pitch = pitchT; v.roll = rollT; v.grounded = true; return ground; }
    // Solo despega si venía subiendo de verdad (rampa/cresta); los escalones bajos se siguen sin saltar
    if (!v.grounded || (v.pos.y > ground + 0.08 && v.vy > 2.5)) {
      // En el aire
      v.vy -= 9.81 * dt;
      v.pos.y += v.vy * dt;
      v.grounded = false;
      if (v.pos.y <= ground + 0.02) {
        if (v.vy < -10) this.damage(v, (-v.vy - 10) * 25, v.driver, 'impact');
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
    if (v.mesh.turret) {
      v.mesh.turret.rotation.y = angDiff(v.turretYaw, v.yaw);
      v.mesh.gun.rotation.x = v.gunPitch;
    }
    for (const w of v.mesh.wheels) w.children[0].rotation.x = v.wheelSpin;
    if (v.mesh.driver) v.mesh.driver.visible = !!v.driverNet && v.alive && !(v === this.current && this._firstPerson);
  }

  // ───────────────────────── Subir y bajar ─────────────────────────
  /** Vehículo libre al alcance del jugador (o null). */
  _findNear() {
    const pe = this.ctx.systems.player?.entity;
    if (!pe?.alive || this.current) return null;
    let best = null, bd = ENTER_RANGE + 1.6;
    for (const v of this.list) {
      if (!v.alive || v.driverNet || v.pending) continue;
      const d = Math.hypot(pe.position.x - v.pos.x, pe.position.z - v.pos.z) - v.T.wid * 0.5;
      if (d < bd && Math.abs(pe.position.y - v.pos.y) < 3) { bd = d; best = v; }
    }
    return best;
  }

  getPrompt() {
    if (this.current || !this.near) return null;
    return `Pulsa <span class="hx-key">F</span> para subir al <b>${this.near.T.name}</b>`;
  }

  getHudState() {
    const v = this.current;
    if (!v) return null;
    let gun = 'SIN ARMA · SOLO TRANSPORTE';
    if (v.T.gun) gun = v.reload > 0 ? `${v.T.gun.name.toUpperCase()} · RECARGANDO ${v.reload.toFixed(1)} s` : `${v.T.gun.name.toUpperCase()} · LISTO`;
    const crippled = !!v.T.armored && v.hp / v.T.hp < CRIPPLED_AT;
    if (crippled) gun = `ORUGAS DAÑADAS · ${gun}`;
    return { name: v.T.name.toUpperCase(), hp: Math.max(0, v.hp / v.T.hp), speed: Math.abs(v.speed) * 3.6, gun, type: v.type, crippled };
  }

  requestEnter(v) {
    const net = this.net;
    if (!net) { this._enter(v); return; }
    if (net.isHost) {
      if (v.driverNet) return;
      this._setDriver(v, net.you);
      net._broadcast({ t: 'Vo', id: v.id, d: net.you }, true);
      this._enter(v);
    } else {
      v.pending = true;
      setTimeout(() => { v.pending = false; }, 1500);
      net._send(net.hostId, { t: 'Vq', id: v.id }, true);
    }
  }

  _enter(v) {
    const { systems } = this.ctx;
    const pl = systems.player, pe = pl.entity;
    if (!pe.alive || this.current) return;
    this.current = v;
    this._enterT = performance.now();
    v.pending = false;
    this._setDriver(v, this.net ? this.net.you : 'local', pe);
    pe.inVehicle = v;
    pl.vehicleCtl = this;
    this.ctx.state.weaponsLocked = true;
    this.ctx.state.inVehicle = v.type;
    pl.yaw = v.yaw; pl.pitch = -0.08;
    v.turretYaw = v.type === 'tank' ? v.turretYaw : v.yaw;
    this._placeDriver(v);
    this._engineStart(v);
    this.ctx.bus.emit('vehicle:enter', { id: v.id, type: v.type });
    this.ctx.systems.audio?.play?.('uiClick', {});
  }

  /** Baja del vehículo (force: por muerte o fin de partida). */
  exit(force = false) {
    const v = this.current;
    if (!v) return;
    const { systems, physics } = this.ctx;
    const pl = systems.player, pe = pl.entity;
    this._setSight(false);
    this.current = null;
    pe.inVehicle = null;
    pl.vehicleCtl = null;
    this.ctx.state.weaponsLocked = false;
    this.ctx.state.inVehicle = null;
    this._engineGain(0);
    this._setDriver(v, null);
    if (!force || pe.alive) {
      // Junto a la puerta izquierda; si está ocupado, detrás o a la derecha.
      const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
      const side = v.T.wid * 0.5 + 0.9;
      const tries = [[-side, 0], [side, 0], [0, v.T.len * 0.5 + 1], [0, -v.T.len * 0.5 - 1]];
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
    if (this.net) this.net._broadcast({ t: 'Vx', id: v.id, ...this._stateMsg(v) }, true);
    this.ctx.bus.emit('vehicle:exit', { id: v.id });
  }

  _setDriver(v, netId, entity = null) {
    if (v.driver && v.driver !== entity && v.driver.inVehicle === v) v.driver.inVehicle = null;
    v.driverNet = netId || null;
    v.driver = netId ? (entity || this.net?._entity(netId) || null) : null;
    if (v.driver) v.driver.inVehicle = v;
    if (!netId) { v.net = null; }
  }

  _placeDriver(v) {
    const pe = v.driver;
    if (!pe) return;
    const T = v.T;
    _v.set(T.seat[0], T.seat[1], T.seat[2]);
    _e.set(v.pitch, v.yaw, v.roll, 'YXZ');
    _v.applyEuler(_e).add(v.pos);
    pe.position.copy(_v);
    pe.position.y -= v.type === 'tank' ? 0.6 : 0.35;
    const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
    pe.velocity.set(-s * v.speed, v.vy, -c * v.speed);
  }

  // ───────────────────────── Conducción (llamado desde PlayerSystem) ─────────────────────────
  /** Simulación del vehículo del jugador local. */
  drive(dt) {
    const v = this.current;
    if (!v) return;
    const { input, state } = this.ctx;
    const live = state.mode === 'playing';
    if (!v.alive) { this.exit(true); return; }
    if (live && input.pressed('KeyF') && performance.now() - this._enterT > 300) { this.exit(); return; }
    const T = v.T;
    const thr = live ? (input.isDown('KeyW') ? 1 : 0) - (input.isDown('KeyS') ? 1 : 0) : 0;
    const steerIn = live ? (input.isDown('KeyA') ? 1 : 0) - (input.isDown('KeyD') ? 1 : 0) : 0;
    const hand = live && input.isDown('Space');
    v.steer += (steerIn - v.steer) * Math.min(1, dt * (T.steerResp || 4));
    if (T.gun && live && input.mousePressed(2)) this._setSight(!this.sight);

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

    // Torreta y cañón
    const pl = this.ctx.systems.player;
    if (v.T.gun) {
      if (this.sight) this._aimSight(v, pl, dt);
      else this._aimPoint(v, pl, dt);
      if (v.reload > 0) v.reload -= dt;
      if (live && input.mousePressed(0) && v.reload <= 0) this._fire(v);
    }
    this._updateCollider(v);
    this._syncMesh(v);
    this._placeDriver(v);
    this._engineUpdate(v);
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
      if (hitSpeed > 5) this.ctx.systems.player?.addCameraShake?.(Math.min(0.8, hitSpeed * 0.05), 0.35);
    }
  }

  _canCrush(v, c) {
    const mat = c.material || '';
    const size = _v.subVectors(c.box.max, c.box.min);
    const vol = size.x * size.y * size.z;
    if (!v.T.crush.includes(mat)) return false;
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
    this.ctx.systems.player?.addCameraShake?.(0.55, 0.4);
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
    if (!e || e.replica || !(e.damage > 0) || !e.position) return;
    if (!this.game.matchActive) return;
    const ff = this.ctx.config.friendlyFire;
    for (const v of this.list) {
      if (!v.alive) continue;
      const occTeam = v.driver?.team || null;
      if (!ff && occTeam && e.team && occTeam === e.team && e.source !== v.driver) continue;
      _v.copy(v.pos); _v.y += v.T.hgt * 0.5;
      const d = Math.max(0, _v.distanceTo(e.position) - v.T.wid * 0.5);
      const radius = (e.radius || 6) * 1.1;
      if (d > radius && e.directVehicle !== v.id) continue;
      const k = e.directVehicle === v.id ? 1 : 1 - d / radius;
      const amount = e.damage * k * v.T.dmgMul * (e.tankShell ? 1.15 : 1) * this._armorMul(v, e.position);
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

  /** ¿Somos la autoridad de este vehículo? (conductor local, o anfitrión/individual si va vacío). */
  _isAuthority(v) {
    const net = this.net;
    if (!net) return true;
    if (v === this.current) return true;
    if (!v.driverNet) return net.isHost;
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

  _destroy(v, source, weapon, authoritative) {
    if (!v.alive) return;
    v.alive = false;
    v.hp = 0;
    v.wreckT = 0;
    v.respawnT = RESPAWN_TIME;
    v.speed = 0;
    setBurnt(v.mesh.root, true);
    if (v.mesh.driver) v.mesh.driver.visible = false;
    const p = v.pos.clone(); p.y += 1.2;
    const driver = v.driver;
    if (v === this.current) this.exit(true);
    this._setDriver(v, null);
    // Explosión del vehículo: daño real solo en la autoridad
    this.ctx.bus.emit('explosion', { position: p, radius: 8, damage: authoritative ? 120 : 0, source, team: source?.team || null, weapon: weapon || 'Explosión', size: 'large', replica: !authoritative });
    if (authoritative && driver && driver.alive && !driver.netRemote) {
      driver.inVehicle = null;
      this.ctx.combat.damage(driver, { amount: 999, source, team: null, weapon: `${weapon} (${v.T.name})`, type: 'explosion', vehicleKill: true, point: p });
    }
    if (source?.isPlayer && source.team !== v.team) this.game._score(source, v.type === 'tank' ? 200 : 100, `+${v.type === 'tank' ? 200 : 100} ${v.T.name.toUpperCase()} DESTRUIDO`);
    // Humo negro del pecio
    const fx = this.ctx.systems.effects;
    try {
      v.smoke = [fx?.spawnFire?.(p, { duration: 22, scale: 1.1 }), fx?.spawnSmoke?.(p.clone().setY(p.y + 0.8), { duration: 34, scale: 1.6, tone: 0.03 })];
    } catch { v.smoke = null; }
    this.ctx.bus.emit('vehicle:destroyed', { id: v.id, type: v.type, team: v.team, by: source || null });
    if (authoritative && this.net) this.net._broadcast({ t: 'Vk', id: v.id, src: this.net._netIdOf(source), w: weapon }, true);
  }

  _respawn(v, fromNet = false) {
    const fx = this.ctx.systems.effects;
    if (v.smoke) { for (const id of v.smoke) if (id) try { fx?.emitters?.stop(id); } catch { /* */ } v.smoke = null; }
    v.alive = true;
    v.hp = v.T.hp;
    v.pos.copy(v.spawn.pos);
    v.yaw = v.spawn.yaw;
    v.turretYaw = v.yaw;
    v.gunPitch = 0; v.speed = 0; v.vy = 0; v.reload = 0; v.turretVel = 0;
    setBurnt(v.mesh.root, false);
    this._setDriver(v, null);
    this._groundSnap(v, true);
    this._updateCollider(v);
    this._syncMesh(v);
    if (!fromNet && this.net?.isHost) this.net._broadcast({ t: 'Vr', id: v.id }, true);
  }

  // ───────────────────────── Bucle ─────────────────────────
  update(dt, live) {
    if (!this.list.length) return;
    const { input, state } = this.ctx;
    this._updateShells(dt);
    const hostAuth = this.isAuthorityHost;
    for (const v of this.list) {
      if (!v.alive) {
        v.wreckT += dt;
        if (hostAuth) {
          v.respawnT -= dt;
          if (v.respawnT <= 0) this._respawn(v);
        }
        continue;
      }
      if (v === this.current) continue;      // lo simula drive()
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
        v.wheelSpin -= v.speed * dt / 0.42;
        if (!v.driver) v.driver = this.net?._entity(v.driverNet) || null;
        if (v.driver) v.driver.inVehicle = v;
        this._updateCollider(v);
      } else if (Math.abs(v.speed) > 0.05 || !v.grounded) {
        // Vacío: se detiene por inercia
        v.speed -= Math.sign(v.speed) * Math.min(Math.abs(v.speed), v.T.drag * 2 * dt);
        v.pos.x += -Math.sin(v.yaw) * v.speed * dt;
        v.pos.z += -Math.cos(v.yaw) * v.speed * dt;
        this._collide(v, dt);
        this._groundSnap(v, false, dt);
        this._updateCollider(v);
      }
      this._syncMesh(v);
    }
    // Subir
    this.near = live && state.mode === 'playing' ? this._findNear() : null;
    if (this.near && live && state.mode === 'playing' && input.pressed('KeyF')) this.requestEnter(this.near);
    this._netUpdate(dt);
  }

  // ───────────────────────── Cámara en tercera persona ─────────────────────────
  camera(dt) {
    const v = this.current;
    if (!v) return;
    const { camera: cam, physics } = this.ctx;
    const pl = this.ctx.systems.player;
    const T = v.T;
    // Traqueteo del blindado: vibración que crece con la velocidad (y un poco al ralentí)
    let rx = 0, ry = 0;
    if (T.armored) {
      this._rumbleT = (this._rumbleT || 0) + dt * (18 + Math.abs(v.speed) * 4);
      const a = 0.0012 + Math.abs(v.speed) / T.maxSpeed * 0.0045;
      rx = Math.sin(this._rumbleT * 1.7) * a + Math.sin(this._rumbleT * 3.1) * a * 0.5;
      ry = Math.sin(this._rumbleT * 1.3 + 1) * a * 0.6;
    }

    if (this.sight && T.gun) {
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

    pl.pitch = THREE.MathUtils.clamp(pl.pitch, -0.55, 0.5);
    const yaw = pl.yaw + ry, pitch = pl.pitch + rx;
    const target = _v.copy(v.pos); target.y += T.camH * 0.75;
    _d.set(0, 0, -1).applyEuler(_e.set(pitch, yaw, 0, 'YXZ'));
    const want = _v2.copy(target).addScaledVector(_d, -T.camDist); want.y += T.camH * 0.35;
    const back = want.clone().sub(target);
    const len = back.length();
    back.divideScalar(len);
    const hit = physics.raycast(target, back, len, { entities: false, filter: (c) => !c.userData?.vehicle });
    if (hit) want.copy(target).addScaledVector(back, Math.max(1.2, hit.distance - 0.35));
    const gy = physics.getHeightAt(want.x, want.z) + 0.4;
    if (want.y < gy) want.y = gy;
    this._camPos.lerp(want, this._camInit ? Math.min(1, dt * 14) : 1);
    this._camInit = true;
    cam.position.copy(this._camPos);
    cam.rotation.set(pitch - 0.06, yaw, 0, 'YXZ');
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
    const k = Math.min(1, Math.abs(v.speed) / v.T.maxSpeed);
    const tank = v.type === 'tank';
    const base = tank ? 34 : 52;
    const f = base + k * (tank ? 38 : 95);
    const t = ac.currentTime;
    e.o1.frequency.setTargetAtTime(f, t, 0.1);
    e.o2.frequency.setTargetAtTime(f * 0.5, t, 0.1);
    e.lp.frequency.setTargetAtTime((tank ? 260 : 420) + k * (tank ? 380 : 900), t, 0.1);
    e.g.gain.setTargetAtTime(this.ctx.state.mode === 'playing' ? (tank ? 0.075 : 0.05) * (0.55 + 0.45 * k) : 0, t, 0.12);
  }

  // ───────────────────────── Red ─────────────────────────
  _stateMsg(v) {
    return { s: [r2(v.pos.x), r2(v.pos.y), r2(v.pos.z), r2(v.yaw), r2(v.pitch), r2(v.roll), r2(v.turretYaw), r2(v.gunPitch), r2(v.speed), Math.round(v.hp)] };
  }

  _applyState(v, s) {
    if (!Array.isArray(s) || v === this.current) return;
    if (!v.net) v.net = { pos: new THREE.Vector3(), yaw: 0, pitch: 0, roll: 0, ty: 0, gp: 0, sp: 0 };
    const n = v.net;
    n.pos.set(s[0], s[1], s[2]); n.yaw = s[3]; n.pitch = s[4]; n.roll = s[5]; n.ty = s[6]; n.gp = s[7]; n.sp = s[8];
    if (typeof s[9] === 'number' && v.alive) v.hp = s[9];
    if (!v.driverNet) {
      // Vacío: estado directo
      v.pos.copy(n.pos); v.yaw = n.yaw; v.pitch = n.pitch; v.roll = n.roll; v.turretYaw = n.ty; v.gunPitch = n.gp; v.speed = 0;
      this._updateCollider(v); this._syncMesh(v);
    }
  }

  _netUpdate(dt) {
    const net = this.net;
    if (!net) return;
    const v = this.current;
    this._sendAcc += dt;
    if (v && this._sendAcc >= 1 / SEND_HZ) {
      this._sendAcc = 0;
      net._broadcast({ t: 'Vs', id: v.id, ...this._stateMsg(v) }, false);
    }
    if (net.isHost) {
      this._fullAcc -= dt;
      if (this._fullAcc <= 0) {
        this._fullAcc = 1;
        const members = new Set((net.room?.members || []).map((m) => m.id));
        const all = this.list.map((x) => {
          // Conductor desconectado: el vehículo queda libre
          if (x.driverNet && x.driverNet !== net.you && !members.has(x.driverNet)) this._setDriver(x, null);
          return [x.id, x.driverNet || '', x.alive ? 1 : 0, ...this._stateMsg(x).s];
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
    switch (m.t) {
      case 'Vq': // petición de subir (solo anfitrión)
        if (!net.isHost || !v || !v.alive || v.driverNet) return;
        this._setDriver(v, from);
        net._broadcast({ t: 'Vo', id: v.id, d: from }, true);
        break;
      case 'Vo':
        if (!v) return;
        if (m.d === net.you) { if (!this.current) this._enter(v); }
        else this._setDriver(v, m.d);
        break;
      case 'Vx':
        if (net.isHost) net._broadcast(m, true, from);
        if (!v || v === this.current) return;
        this._setDriver(v, null);
        if (m.s) { v.net = null; this._applyState(v, m.s); }
        break;
      case 'Vs':
        if (net.isHost) { if (!v || v.driverNet !== from) return; net._broadcast(m, false, from); }
        if (v && v.driverNet) this._applyState(v, m.s);
        break;
      case 'VS':
        if (net.isHost || !Array.isArray(m.v)) return;
        for (const row of m.v) {
          const x = this.byId.get(row[0]);
          if (!x || x === this.current) continue;
          const d = row[1] || null;
          if (d !== x.driverNet) this._setDriver(x, d);
          if (!row[2] && x.alive) this._destroy(x, null, '', false);
          else if (row[2] && !x.alive) this._respawn(x, true);
          this._applyState(x, row.slice(3));
        }
        break;
      case 'Vf':
        if (net.isHost) net._broadcast(m, true, from);
        if (v && v.T.gun && v !== this.current && Array.isArray(m.p)) this._spawnShell(v, new THREE.Vector3(m.p[0], m.p[1], m.p[2]), new THREE.Vector3(m.d[0], m.d[1], m.d[2]).normalize(), true);
        break;
      case 'Vh': // daño hacia la autoridad
        if (!v) return;
        if (net.isHost && v.driverNet && v.driverNet !== net.you) { net._send(v.driverNet, m, true); return; }
        if (this._isAuthority(v)) this._applyDamage(v, Number(m.am) || 0, net._entity(m.src), m.w || 'Explosión');
        break;
      case 'Vk':
        if (net.isHost) net._broadcast(m, true, from);
        if (v && v.alive) this._destroy(v, net._entity(m.src), m.w || '', false);
        break;
      case 'Vr':
        if (!net.isHost && v) this._respawn(v, true);
        break;
      default: break;
    }
  }
}
