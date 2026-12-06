// Batalla de fondo (M5): la sensación de una guerra a gran escala sobre y alrededor del mapa. Solo visual y sonora,
// local a cada jugador (sin red, sin daño, sin colisiones y SIN emitir el evento 'explosion' del bus).
//  - Fogonazos de artillería en el horizonte (más visibles de noche) y andanadas ocasionales.
//  - Aviones de hélice (cazas y bombarderos de diseño propio) en dos InstancedMesh: combates aéreos con persecuciones,
//    picados y virajes, trazadoras y ráfagas lejanas; algún caza alcanzado cae en barrena con humo negro y se estrella
//    fuera de la zona jugable; formaciones de bombarderos altos; estallidos de flak a su alrededor.
//  - Bengalas que caen despacio de noche.
//  - Impactos de artillería/mortero cada 10-25 s por el mapa (tierra de nadie, campos y bosque), nunca a menos de 35 m
//    de un soldado: se pintan con spawnExplosionVisual (partículas, onda, quemadura) y suenan con retardo.
// Audio lee `audible` (los 3 aviones más cercanos) para sincronizar los motores con Doppler.
// Todo escala con la calidad: en 'low' casi nada.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { P, resetP } from './ParticlePool.js';
import { F } from './textures.js';
import { tracer } from './recipes.js';

const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const wrap = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
const _cam = new THREE.Vector3();
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _m = new THREE.Matrix4();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
const _w = new THREE.Vector3();

// Límites por calidad: aviones simultáneos (total), bombarderos, intervalo de impactos de artillería (s) y frecuencia de combates
const CAPS = {
  low: { total: 2, bombers: 0, art: [28, 50], fight: 0.5 },
  medium: { total: 5, bombers: 3, art: [14, 32], fight: 0.8 },
  high: { total: 8, bombers: 4, art: [10, 25], fight: 1 },
  ultra: { total: 10, bombers: 5, art: [10, 25], fight: 1.1 },
};
const MAXP = 12;
const MAXB = 6;

/** Visibilidad de los fogonazos lejanos según hora y clima (0..~1). */
function visibility(look) {
  let k = look?.night ? 1 : look?.time === 'dusk' ? 0.7 : 0.26;
  if (look?.weather === 'fog') k *= 0.7;
  else if (look?.weather === 'rain') k *= 0.85;
  return k;
}

// ───────────────────────── Modelos (pocos polígonos; morro hacia +Z) ─────────────────────────
function cyl(r0, r1, len, seg = 6) { return new THREE.CylinderGeometry(r0, r1, len, seg).rotateX(Math.PI / 2); }
function fighterGeometry() {
  const a = [];
  a.push(cyl(0.62, 0.5, 5.2));                                                              // fuselaje
  a.push(new THREE.ConeGeometry(0.62, 1.7, 6).rotateX(Math.PI / 2).translate(0, 0, 3.4));   // capó del motor
  a.push(new THREE.ConeGeometry(0.5, 3.6, 6).rotateX(-Math.PI / 2).translate(0, 0, -4.2));  // cola
  a.push(new THREE.BoxGeometry(10.4, 0.2, 1.9).translate(0, -0.12, 0.5));                   // ala monoplana
  a.push(new THREE.BoxGeometry(3.6, 0.12, 1.1).translate(0, 0.15, -4.7));                   // plano de cola
  a.push(new THREE.BoxGeometry(0.16, 1.5, 1.3).translate(0, 0.85, -4.7));                   // deriva
  a.push(new THREE.BoxGeometry(2.6, 0.1, 0.18).translate(0, 0, 4.35));                      // hélice
  a.push(new THREE.BoxGeometry(0.18, 2.6, 0.1).translate(0, 0, 4.36));
  return finish(a, 1.35);
}
function bomberGeometry() {
  const a = [];
  a.push(cyl(1.15, 0.95, 11));
  a.push(new THREE.SphereGeometry(1.15, 6, 4).translate(0, 0, 5.7));                        // morro acristalado
  a.push(new THREE.ConeGeometry(0.95, 5, 6).rotateX(-Math.PI / 2).translate(0, 0, -8));
  a.push(new THREE.BoxGeometry(25, 0.34, 3.8).translate(0, -0.3, 0.6));
  a.push(new THREE.BoxGeometry(8.4, 0.18, 2).translate(0, 0.3, -8.2));
  for (const sx of [-1, 1]) a.push(new THREE.BoxGeometry(0.2, 2.6, 2.1).translate(sx * 3.9, 1.3, -8.2)); // doble deriva
  for (const sx of [-6.8, -3.2, 3.2, 6.8]) {                                                // cuatro motores con hélice
    a.push(cyl(0.55, 0.5, 3.4).translate(sx, -0.3, 1.9));
    a.push(new THREE.BoxGeometry(2.4, 0.09, 0.16).translate(sx, -0.3, 3.7));
    a.push(new THREE.BoxGeometry(0.16, 2.4, 0.09).translate(sx, -0.3, 3.72));
  }
  return finish(a, 1.15);
}
function finish(parts, scale) {
  const g = mergeGeometries(parts.map((p) => p.toNonIndexed().deleteAttribute('uv')));
  g.scale(scale, scale, scale);
  g.computeBoundingSphere();
  return g;
}

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function newPlane() {
  return {
    active: false, type: 'fighter', x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, speed: 80, yawRate: 0, pitchRate: 0,
    vx: 0, vy: 0, vz: 0, age: 0, group: 0, target: -1, man: 0, manT: 0, manDir: 1, fireCd: 2, burst: 0, burstT: 0,
    hit: false, hitT: 0, spin: 1, leaving: false, trail: 0, leader: -1, ox: 0, oz: 0, fade: 0, ph: 0,
  };
}

export class Battlefield {
  constructor(fx) {
    this.fx = fx;
    this.group = new THREE.Group();
    this.group.name = 'fx-battlefield';
    fx.scene.add(this.group);

    // Fogonazos
    this.pending = [];
    this.flashTimer = 4;
    this.barrage = 0;
    this.barrageTimer = rnd(45, 95);
    this.intensity = 0;                // 0..1: lo lee Audio para subir el retumbar lejano

    // Flota
    this.planes = Array.from({ length: MAXP }, newPlane);
    this.audible = [0, 1, 2].map(() => ({ id: -1, kind: 'fighter', pos: new THREE.Vector3(), vel: new THREE.Vector3(), fade: 0, pitch: 1, on: false }));
    this.dogTimer = rnd(12, 25);
    this.bomberTimer = rnd(60, 110);
    this.flakTimer = 3;
    this.groupId = 1;
    this.dogEnd = 0;
    this.dogGroup = 0;
    this._buildMeshes();

    // Bengalas
    this.flares = [];
    this.flareTimer = rnd(5, 12);

    // Artillería local
    this.shells = [];                  // {time, x, y, z, size}
    this.artTimer = rnd(6, 14);
  }

  _buildMeshes() {
    this.mat = new THREE.MeshBasicMaterial({ color: 0x1d2126, fog: false });
    this.fMesh = new THREE.InstancedMesh(fighterGeometry(), this.mat, MAXP);
    this.bMesh = new THREE.InstancedMesh(bomberGeometry(), this.mat, MAXB);
    this.fMesh.name = 'fx-fighters'; this.bMesh.name = 'fx-bombers';
    for (const m of [this.fMesh, this.bMesh]) {
      m.frustumCulled = false; m.count = 0; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.group.add(m);
    }
    // luces de navegación (3 por avión: ala izq. roja, ala der. verde, destello blanco)
    const n = MAXP * 3;
    const geo = new THREE.BufferGeometry();
    this.lightPos = new Float32Array(n * 3); this.lightCol = new Float32Array(n * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(this.lightPos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('color', new THREE.BufferAttribute(this.lightCol, 3).setUsage(THREE.DynamicDrawUsage));
    this.lightMat = new THREE.PointsMaterial({
      size: 7, sizeAttenuation: true, vertexColors: true, map: glowTexture(), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, fog: false,
    });
    this.lights = new THREE.Points(geo, this.lightMat);
    this.lights.frustumCulled = false;
    this.lights.name = 'fx-plane-lights';
    geo.setDrawRange(0, 0);
    this.group.add(this.lights);
  }

  get caps() { return CAPS[this.fx.ctx.config?.quality] || CAPS.high; }

  clear() {
    this.pending.length = 0; this.flares.length = 0; this.shells.length = 0;
    this.barrage = 0; this.intensity = 0;
    for (const p of this.planes) p.active = false;
    this.fMesh.count = 0; this.bMesh.count = 0; this.lights.geometry.setDrawRange(0, 0);
    for (const a of this.audible) a.on = false;
  }

  update(dt) {
    const fx = this.fx;
    fx.camera.getWorldPosition(_cam);
    const look = fx.ctx.systems.render?.look;
    const k = visibility(look);
    const q = fx.ambientScale;
    this._updateFlashes(dt, k, q);
    this._updateFleet(dt, look, q);
    this._updateFlares(dt, look, q);
    this._updateArtillery(dt);
  }

  // ───────────────────────── Fogonazos de artillería en el horizonte ─────────────────────────
  _updateFlashes(dt, k, q) {
    const fx = this.fx;
    this.barrageTimer -= dt;
    if (this.barrageTimer <= 0) { this.barrage = rnd(6, 11); this.barrageTimer = rnd(70, 140) / (0.5 + 0.5 * q); }
    if (this.barrage > 0) this.barrage -= dt;
    const target = this.barrage > 0 ? 1 : 0.25;
    this.intensity += (target - this.intensity) * Math.min(1, dt * 0.6);
    this.flashTimer -= dt;
    if (this.flashTimer <= 0) {
      const base = this.barrage > 0 ? rnd(0.2, 0.7) : k > 0.9 ? rnd(2.5, 7) : k > 0.5 ? rnd(4, 10) : rnd(14, 28);
      this.flashTimer = base / (0.45 + 0.55 * q);
      this._salvo(k);
    }
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const s = this.pending[i];
      if (fx.time < s.time) continue;
      this.pending.splice(i, 1);
      this._flash(s, k, q);
    }
  }

  _salvo(k) {
    const fx = this.fx;
    const az = Math.random() < 0.7 ? -Math.PI / 2 + rnd(-1.15, 1.15) : rnd(0, Math.PI * 2);
    const dist = rnd(900, 1250);
    const n = 1 + ((Math.random() * 3) | 0);
    let maxElev = 0;
    for (let d = 300; d <= 1000; d += 100) {
      const x = _cam.x + Math.cos(az) * d, z = _cam.z + Math.sin(az) * d;
      maxElev = Math.max(maxElev, Math.atan2(this._ground(x, z) - _cam.y, d));
    }
    for (let i = 0; i < n; i++) {
      const a = az + rnd(-0.12, 0.12), d = dist * rnd(0.95, 1.08);
      const elev = Math.max(0.03, maxElev) + rnd(0.012, 0.1);
      this.pending.push({
        time: fx.time + i * rnd(0.06, 0.35),
        x: _cam.x + Math.cos(a) * d, y: _cam.y + Math.sin(elev) * d, z: _cam.z + Math.sin(a) * d,
        size: rnd(0.8, 1.35),
      });
    }
    if (Math.random() < 0.8 * Math.min(1, 0.4 + k)) {
      const s = this.pending[this.pending.length - 1];
      fx.bus.emit('effects:distantArtillery', { position: new THREE.Vector3(s.x, s.y, s.z), distance: dist });
    }
  }

  _flash(s, k, q) {
    const fx = this.fx;
    const e = Math.max(0.12, k);
    resetP(); P.x = s.x; P.y = s.y; P.z = s.z;
    P.frame = F.EMBER; P.size0 = 260 * s.size; P.size1 = 380 * s.size; P.life = 0.3;
    P.r0 = 5.5 * e; P.g0 = 2.6 * e; P.b0 = 1.0 * e; P.add0 = 1; P.fadeIn = 0.001; P.fadeOut = 0.85; P.sizePow = 1;
    fx.particles.spawn(P);
    resetP(); P.x = s.x; P.y = s.y; P.z = s.z;
    P.frame = F.FLASH; P.size0 = 110 * s.size; P.size1 = 180 * s.size; P.life = 0.14; P.rot = rnd(0, 6.28);
    P.r0 = 26 * e; P.g0 = 17 * e; P.b0 = 9 * e; P.add0 = 1; P.fadeIn = 0.001; P.fadeOut = 0.4;
    fx.particles.spawn(P);
    if (q > 0.5 && fx.priority(0) > 0.3) {
      resetP(); P.x = s.x; P.y = s.y - 25; P.z = s.z;
      P.vy = rnd(2, 5); P.frame = F.SMOKE0 + ((Math.random() * 6) | 0);
      P.size0 = 90 * s.size; P.size1 = 230 * s.size; P.life = rnd(9, 14);
      const g = rnd(0.12, 0.2);
      P.r0 = g * 1.1; P.g0 = g; P.b0 = g * 0.9; P.lit = 1; P.emissive = 0.5 * e; P.alpha = 0.5;
      P.drag = 0.2; P.wind = 0.1; P.fadeIn = 0.1; P.fadeOut = 0.6; P.sizePow = 1.4; P.rot = rnd(0, 6.28);
      fx.particles.spawn(P);
    }
  }

  // ───────────────────────── Flota aérea ─────────────────────────
  _activeCount() { let n = 0; for (const p of this.planes) if (p.active) n++; return n; }
  _free() { for (let i = 0; i < MAXP; i++) if (!this.planes[i].active) return i; return -1; }

  _updateFleet(dt, look, q) {
    const caps = this.caps;
    const planes = this.planes;
    const total = this._activeCount();
    // programación de combates y formaciones
    this.dogTimer -= dt;
    if (this.dogTimer <= 0) {
      const dogs = planes.some((p) => p.active && p.type === 'fighter' && !p.leaving);
      this.dogTimer = rnd(25, 60) / caps.fight;
      if (!dogs && caps.total - total >= 2) this._spawnDogfight(caps);
    }
    this.bomberTimer -= dt;
    if (this.bomberTimer <= 0) {
      this.bomberTimer = rnd(110, 200);
      const has = planes.some((p) => p.active && p.type === 'bomber');
      if (!has && caps.bombers > 0 && caps.total - total >= 3) this._spawnBombers(caps);
    }
    // simulación
    let nf = 0, nb = 0, nl = 0;
    const night = !!look?.night, dusk = look?.time === 'dusk';
    const lk = night ? 1 : dusk ? 0.6 : 0.2;
    const lcol = this.lightCol, lpos = this.lightPos;
    for (let i = 0; i < MAXP; i++) {
      const p = planes[i];
      if (!p.active) continue;
      p.age += dt;
      p.fade = Math.min(1, p.age / 3);
      if (p.type === 'fighter') this._stepFighter(p, i, dt); else this._stepBomber(p, dt);
      if (!p.active) continue;
      const cp = Math.cos(p.pitch);
      p.vx = Math.sin(p.yaw) * cp * p.speed; p.vy = Math.sin(p.pitch) * p.speed; p.vz = Math.cos(p.yaw) * cp * p.speed;
      _e.set(-p.pitch, p.yaw, p.roll, 'YXZ'); _q.setFromEuler(_e);
      _m.compose(_w.set(p.x, p.y, p.z), _q, _s.set(1, 1, 1));
      if (p.type === 'fighter') this.fMesh.setMatrixAt(nf++, _m); else this.bMesh.setMatrixAt(nb++, _m);
      // luces de navegación
      const wing = p.type === 'fighter' ? 5 : 12.5;
      const strobe = ((p.age + p.ph) % 1.3) < 0.09 ? 1 : 0.05;
      const tail = p.type === 'fighter' ? -5 : -9;
      for (let j = 0; j < 3; j++) {
        if (j === 0) _v.set(-wing, -0.1, 0.3); else if (j === 1) _v.set(wing, -0.1, 0.3); else _v.set(0, 1.6, tail);
        _v.applyMatrix4(_m);
        const o = (nl + j) * 3;
        lpos[o] = _v.x; lpos[o + 1] = _v.y; lpos[o + 2] = _v.z;
        if (j === 0) { lcol[o] = 1.8 * lk; lcol[o + 1] = 0.1 * lk; lcol[o + 2] = 0.1 * lk; }
        else if (j === 1) { lcol[o] = 0.1 * lk; lcol[o + 1] = 1.6 * lk; lcol[o + 2] = 0.2 * lk; }
        else { const w = 2.4 * strobe * lk; lcol[o] = w; lcol[o + 1] = w; lcol[o + 2] = w; }
      }
      nl += 3;
    }
    this.fMesh.count = nf; this.bMesh.count = nb;
    if (nf > 0) this.fMesh.instanceMatrix.needsUpdate = true;
    if (nb > 0) this.bMesh.instanceMatrix.needsUpdate = true;
    this.lights.geometry.setDrawRange(0, nl);
    if (nl > 0) { this.lights.geometry.attributes.position.needsUpdate = true; this.lights.geometry.attributes.color.needsUpdate = true; }
    this.mat.color.setHex(night ? 0x040506 : dusk ? 0x1a1513 : 0x1d2126);
    this._updateAudible();
    // flak alrededor de los aviones
    if (nf + nb > 0) {
      this.flakTimer -= dt;
      if (this.flakTimer <= 0) {
        this.flakTimer = rnd(0.9, 2.2) / (0.4 + 0.6 * q);
        const act = planes.filter((p) => p.active && !p.hit);
        if (act.length && this.fx.ambient) {
          const p = act[(Math.random() * act.length) | 0];
          const x = p.x + rnd(-70, 70), y = p.y + rnd(-40, 50), z = p.z + rnd(-70, 70);
          if (Math.hypot(x - _cam.x, y - _cam.y, z - _cam.z) > 70) this.fx.ambient._flak(x, y, z);
        }
      }
    }
  }

  _updateAudible() {
    const cand = [];
    for (let i = 0; i < MAXP; i++) {
      const p = this.planes[i];
      if (!p.active) continue;
      const d = Math.hypot(p.x - _cam.x, p.y - _cam.y, p.z - _cam.z) * (p.type === 'bomber' ? 0.7 : 1);
      cand.push([d, i]);
    }
    cand.sort((a, b) => a[0] - b[0]);
    for (let j = 0; j < 3; j++) {
      const a = this.audible[j];
      if (j >= cand.length) { a.on = false; continue; }
      const i = cand[j][1], p = this.planes[i];
      a.on = true; a.id = i; a.kind = p.type; a.fade = p.fade;
      a.pos.set(p.x, p.y, p.z); a.vel.set(p.vx, p.vy, p.vz);
      a.pitch = p.hit ? 1 + Math.min(0.8, p.hitT * 0.15) : 1;
    }
  }

  _ground(x, z) {
    const b = this.fx.physics.bounds;
    return this.fx.physics.getHeightAt(clamp(x, b.minX, b.maxX), clamp(z, b.minZ, b.maxZ));
  }

  _spawnDogfight(caps) {
    const room = Math.min(caps.total - this._activeCount(), 6);
    let n = Math.max(2, Math.min(room, Math.round(2 + Math.random() * 3 * caps.fight)));
    if (n > 2 && n % 2 === 1) n--;
    const gid = this.groupId++;
    const a = rnd(0, Math.PI * 2), R = 820;
    const speed = rnd(76, 92), alt = rnd(190, 330);
    for (let i = 0; i < n; i++) {
      const idx = this._free(); if (idx < 0) break;
      const p = this.planes[idx], pair = (i / 2) | 0, chaser = i % 2 === 1;
      Object.assign(p, newPlane());
      p.active = true; p.type = 'fighter'; p.group = gid; p.ph = rnd(0, 1.3);
      const aa = a + pair * 0.35 + rnd(-0.15, 0.15);
      const behind = chaser ? 110 : 0;
      p.yaw = Math.atan2(-Math.cos(aa), -Math.sin(aa)) + rnd(-0.3, 0.3);   // hacia el centro
      p.x = Math.cos(aa) * R - Math.sin(p.yaw) * behind + rnd(-30, 30);
      p.z = Math.sin(aa) * R - Math.cos(p.yaw) * behind + rnd(-30, 30);
      p.y = alt + pair * 40 + rnd(-30, 30); p.speed = speed * (chaser ? 1.05 : 1) + rnd(-4, 4);
      p.target = chaser ? idx - 1 : -1;
      p.manT = rnd(1, 3);
    }
    this.dogEnd = this.fx.time + rnd(55, 95);
    this.dogGroup = gid;
  }

  _spawnBombers(caps) {
    const room = Math.min(caps.bombers, caps.total - this._activeCount(), MAXB);
    const n = Math.max(3, Math.min(room, 3 + ((Math.random() * 3) | 0)));
    const gid = this.groupId++;
    const a = rnd(0, Math.PI * 2), dx = Math.cos(a), dz = Math.sin(a), off = rnd(-450, 450);
    const yaw = Math.atan2(dx, dz), alt = rnd(330, 420), speed = rnd(54, 64);
    let lead = -1;
    for (let i = 0; i < n; i++) {
      const idx = this._free(); if (idx < 0) break;
      const p = this.planes[idx];
      Object.assign(p, newPlane());
      p.active = true; p.type = 'bomber'; p.group = gid; p.ph = rnd(0, 1.3);
      // formación en V: el líder delante, el resto atrás y a los lados
      const row = Math.ceil(i / 2), side = i === 0 ? 0 : (i % 2 ? -1 : 1);
      p.ox = side * row * 30; p.oz = -row * 26;
      p.yaw = yaw; p.speed = speed; p.leader = i === 0 ? -1 : lead;
      if (i === 0) lead = idx;
      p.x = -dx * 1250 - dz * off; p.z = -dz * 1250 + dx * off; p.y = alt;
      if (p.leader >= 0) { p.x += Math.cos(yaw) * p.ox + Math.sin(yaw) * p.oz; p.z += -Math.sin(yaw) * p.ox + Math.cos(yaw) * p.oz; p.y += rnd(-6, 6); }
    }
  }

  _stepBomber(p, dt) {
    const L = p.leader >= 0 ? this.planes[p.leader] : null;
    if (L && L.active && L.type === 'bomber') {
      const tx = L.x + Math.cos(L.yaw) * p.ox + Math.sin(L.yaw) * p.oz, tz = L.z - Math.sin(L.yaw) * p.ox + Math.cos(L.yaw) * p.oz;
      const k = Math.min(1, dt * 0.8);
      p.x += (tx - p.x) * k; p.z += (tz - p.z) * k;
      p.y += (L.y + Math.sin(p.age * 0.3 + p.ph) * 4 - p.y) * Math.min(1, dt * 0.6);
      p.yaw = L.yaw; p.speed = L.speed;
    }
    p.x += Math.sin(p.yaw) * p.speed * dt; p.z += Math.cos(p.yaw) * p.speed * dt;
    p.roll = Math.sin(p.age * 0.4 + p.ph) * 0.04;
    if (p.age > 15 && Math.hypot(p.x, p.z) > 1350) p.active = false;   // sale por el otro lado
  }

  _steer(p, dt, dx, dy, dz, maxYR, maxPR) {
    const dyaw = wrap(Math.atan2(dx, dz) - p.yaw);
    const dp = Math.atan2(dy, Math.hypot(dx, dz)) - p.pitch;
    const k = Math.min(1, dt * 3);
    p.yawRate += (clamp(dyaw * 1.6, -maxYR, maxYR) - p.yawRate) * k;
    p.pitchRate += (clamp(dp * 1.6, -maxPR, maxPR) - p.pitchRate) * k;
  }

  _stepFighter(p, idx, dt) {
    const planes = this.planes, fx = this.fx;
    const R = Math.hypot(p.x, p.z), gy = this._ground(p.x, p.z);
    if (this.dogEnd && fx.time > this.dogEnd && p.group === this.dogGroup && !p.hit) p.leaving = true;

    if (p.hit) {
      // alcanzado: humo negro, rumbo hacia fuera del mapa y barrena en picado
      p.hitT += dt;
      const k = Math.min(1, dt * 2);
      p.yawRate += (clamp(wrap(Math.atan2(p.x, p.z) - p.yaw) * 1.2, -0.5, 0.5) - p.yawRate) * k;
      p.pitchRate = clamp((-0.5 - p.pitch) * 1.2, -0.6, 0.6);
      p.speed = Math.min(100, p.speed + dt * 12);
      p.roll += p.spin * 4.2 * dt;
      this._smoke(p, dt, true);
    } else {
      const tgt = p.target >= 0 && planes[p.target].active && !planes[p.target].hit ? planes[p.target] : null;
      let dx, dy, dz, maxYR = 0.75, maxPR = 0.5;
      if (p.leaving) {
        dx = p.x; dz = p.z; dy = 90; maxYR = 0.6;
        if (R > 1150) { p.active = false; return; }
      } else if (R > 760) { dx = -p.x; dz = -p.z; dy = 250 - p.y; }                   // vuelve hacia el centro
      else if (tgt) {
        // persecución: apunta delante del objetivo
        const dist = Math.hypot(tgt.x - p.x, tgt.y - p.y, tgt.z - p.z);
        const lt = Math.min(1.2, dist / Math.max(60, p.speed)) * 0.8;
        dx = tgt.x + tgt.vx * lt - p.x; dy = tgt.y + tgt.vy * lt - p.y; dz = tgt.z + tgt.vz * lt - p.z;
        maxYR = 0.95; maxPR = 0.65;
        p.speed += (clamp(tgt.speed * 1.06 + (dist > 250 ? 10 : -4), 60, 112) - p.speed) * Math.min(1, dt * 0.6);
        p.fireCd -= dt;
        const yawErr = Math.abs(wrap(Math.atan2(dx, dz) - p.yaw)), pErr = Math.abs(Math.atan2(dy, Math.hypot(dx, dz)) - p.pitch);
        if (p.burst <= 0 && p.fireCd <= 0 && dist < 330 && yawErr < 0.14 && pErr < 0.14) { p.burst = rnd(0.7, 1.3); p.burstT = 0; this._burstSound(p); }
      } else {
        // maniobras libres: viraje, picado, ascenso o vuelo recto
        p.manT -= dt;
        if (p.manT <= 0) {
          const hunted = planes.some((o) => o.active && o.target === idx);
          p.man = (Math.random() * 4) | 0; p.manDir = Math.random() < 0.5 ? -1 : 1;
          p.manT = hunted ? rnd(1.2, 2.8) : rnd(2.5, 5.5);
        }
        const hy = p.man === 1 ? p.yaw + p.manDir * 0.8 : p.yaw;
        dx = Math.sin(hy) * 200; dz = Math.cos(hy) * 200; dy = p.man === 2 ? -140 : p.man === 3 ? 120 : 0;
        if (p.man === 1) maxYR = 0.95;
        if (p.y < 160) dy = 200; else if (p.y > 400) dy = -150;
        p.speed += ((p.man === 2 ? 108 : p.man === 3 ? 66 : 82) - p.speed) * Math.min(1, dt * 0.5);
      }
      if (p.y < 150 && !p.leaving) dy = Math.max(dy, 160);
      this._steer(p, dt, dx, dy, dz, maxYR, maxPR);
      p.roll += (-p.yawRate * 1.3 - p.roll) * Math.min(1, dt * 4);
      // ráfaga de trazadoras
      if (p.burst > 0) {
        p.burst -= dt; p.burstT += dt;
        if (p.burstT >= 0.08) {
          p.burstT = 0; this._tracer(p);
          // ¿cae derribado el perseguido? Solo lejos del centro para que se estrelle fuera de la zona jugable
          if (tgt && tgt.age > 20 && !this._stricken() && Math.hypot(tgt.x, tgt.z) > 270 && tgt.y < 340 && Math.random() < 0.03) {
            tgt.hit = true; tgt.hitT = 0; tgt.spin = Math.random() < 0.5 ? -1 : 1; tgt.target = -1;
            p.target = -1; p.burst = 0;
          }
        }
        if (p.burst <= 0) p.fireCd = rnd(2.5, 6);
      }
    }
    // cinemática
    p.yaw += p.yawRate * dt;
    p.pitch = clamp(p.pitch + p.pitchRate * dt, -1.1, 0.9);
    const cp = Math.cos(p.pitch);
    p.x += Math.sin(p.yaw) * cp * p.speed * dt;
    p.y += Math.sin(p.pitch) * p.speed * dt;
    p.z += Math.cos(p.yaw) * cp * p.speed * dt;
    if (p.hit) { if (p.y <= this._ground(p.x, p.z) + 3) this._crash(p); }
    else {
      if (p.y < gy + 40) p.y = gy + 40;
      if (p.age > 200) p.leaving = true;
    }
  }

  _stricken() { return this.planes.some((p) => p.active && p.hit); }

  _tracer(p) {
    const cp = Math.cos(p.pitch);
    const fx_ = Math.sin(p.yaw) * cp, fy = Math.sin(p.pitch), fz = Math.cos(p.yaw) * cp;
    _p.set(p.x + fx_ * 6, p.y + fy * 6, p.z + fz * 6);
    _w.set(_p.x + (fx_ + rnd(-0.015, 0.015)) * 380, _p.y + (fy + rnd(-0.015, 0.015)) * 380, _p.z + (fz + rnd(-0.015, 0.015)) * 380);
    tracer(this.fx, _p, _w, { speed: 380, size: 0.8, color: Math.random() < 0.5 ? [6, 1.6, 0.5] : [5.5, 3.2, 0.9] });
  }

  _burstSound(p) {
    const audio = this.fx.ctx.systems.audio;
    if (!audio?.play) return;
    audio.play('battleBurst', { position: new THREE.Vector3(p.x, p.y, p.z), wclass: 'lmg', shots: 7 + ((Math.random() * 5) | 0), gap: 0.082, volume: 0.55, priority: 1, occlusion: false });
  }

  _smoke(p, dt, fire) {
    const fx = this.fx;
    p.trail += dt;
    while (p.trail >= 0.05) {
      p.trail -= 0.05;
      if (fx.priority(0) < 0.25) continue;
      resetP(); P.x = p.x - Math.sin(p.yaw) * 4; P.y = p.y; P.z = p.z - Math.cos(p.yaw) * 4;
      P.frame = F.SMOKE0 + ((Math.random() * 6) | 0); P.size0 = 7; P.size1 = rnd(22, 34); P.life = rnd(6, 9);
      const g = rnd(0.02, 0.05);
      P.r0 = g; P.g0 = g; P.b0 = g; P.lit = 1; P.alpha = 0.9; P.drag = 0.15; P.wind = 0.2; P.turb = 0.4;
      P.fadeIn = 0.04; P.fadeOut = 0.6; P.sizePow = 1.5; P.rot = rnd(0, 6.28);
      fx.particles.spawn(P);
      if (fire && Math.random() < 0.5) {
        resetP(); P.x = p.x - Math.sin(p.yaw) * 2.5; P.y = p.y; P.z = p.z - Math.cos(p.yaw) * 2.5;
        P.frame = F.FLAME0 + (Math.random() < 0.5 ? 0 : 1); P.size0 = 5; P.size1 = 2; P.life = rnd(0.3, 0.6);
        P.r0 = 5; P.g0 = 2.2; P.b0 = 0.6; P.add0 = 1; P.fadeIn = 0.02; P.fadeOut = 0.6;
        fx.particles.spawn(P);
      }
    }
  }

  _crash(p) {
    const fx = this.fx;
    p.active = false;
    const y = this._ground(p.x, p.z);
    _p.set(p.x, y + 0.5, p.z);
    fx.spawnExplosionVisual(_p, 'large', 9);
    fx.emitters.start('column', p.x, y, p.z, { duration: 110, scale: 1.1 });
    fx.emitters.start('fire', p.x, y, p.z, { duration: 60, scale: 1.4 });
    this._boom(_p, 'large', 1);
  }

  /** Estampido con el retardo y la atenuación de la distancia + sacudida leve si cae cerca (sin evento 'explosion'). */
  _boom(pos, size, vol) {
    const audio = this.fx.ctx.systems.audio;
    audio?.play?.('explosion', { position: pos.clone(), size, volume: vol, priority: 2, occlusion: false });
    const d = Math.hypot(pos.x - _cam.x, pos.y - _cam.y, pos.z - _cam.z);
    const Rk = size === 'large' ? 110 : size === 'medium' ? 80 : 55;
    if (d < Rk) this.fx.ctx.systems.player?.addCameraShake?.(0.4 * (1 - d / Rk), 0.5);
  }

  // ───────────────────────── Artillería y mortero por el mapa (solo visual y sonoro) ─────────────────────────
  _updateArtillery(dt) {
    const fx = this.fx, caps = this.caps;
    const mode = fx.ctx.state.mode;
    this.artTimer -= dt;
    if (this.artTimer <= 0) {
      this.artTimer = rnd(caps.art[0], caps.art[1]);
      if (mode === 'playing' || mode === 'menu') this._scheduleShell();
    }
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i];
      if (fx.time < s.time) continue;
      this.shells.splice(i, 1);
      this._impact(s);
    }
  }

  _nearSoldier(x, z, r) {
    const list = this.fx.ctx.entities?.list;
    if (!list) return false;
    const r2 = r * r;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e.alive || !e.position) continue;
      const dx = e.position.x - x, dz = e.position.z - z;
      if (dx * dx + dz * dz < r2) return true;
    }
    return false;
  }

  _safeSpot(out) {
    const phys = this.fx.physics;
    for (let t = 0; t < 14; t++) {
      const r = Math.random();
      let x, z;
      if (r < 0.55) { x = rnd(-185, 185); z = rnd(-70, 70); }                                           // tierra de nadie y campos centrales
      else if (r < 0.8) { x = (Math.random() < 0.5 ? -1 : 1) * rnd(110, 190); z = rnd(-180, 180); }      // bosque de los flancos
      else { x = rnd(-185, 185); z = rnd(-185, 185); }
      const y = phys.getHeightAt(x, z);
      if (phys.isInsideStatic?.(_w.set(x, y + 1, z))) continue;
      if (this._nearSoldier(x, z, 40)) continue;
      return out.set(x, y, z);
    }
    return null;
  }

  _scheduleShell() {
    const fx = this.fx;
    const spot = this._safeSpot(new THREE.Vector3());
    if (!spot) return;
    const r = Math.random();
    const size = r < 0.25 ? 'small' : r < 0.85 ? 'medium' : 'large';
    const d = Math.hypot(spot.x - _cam.x, spot.z - _cam.z);
    let delay = 0;
    if (d < 420) {
      delay = rnd(1.3, 2.2);
      fx.ctx.systems.audio?.play?.('shellWhistle', { position: new THREE.Vector3(spot.x, spot.y + 60, spot.z), eta: delay, priority: 2 });
    }
    this.shells.push({ time: fx.time + delay, x: spot.x, y: spot.y, z: spot.z, size });
  }

  _impact(s) {
    const fx = this.fx;
    // comprobación definitiva: ningún soldado a menos de 35 m en el momento del impacto
    if (this._nearSoldier(s.x, s.z, 35)) return;
    _p.set(s.x, s.y + 0.2, s.z);
    fx.spawnExplosionVisual(_p, s.size, s.size === 'large' ? 11 : s.size === 'medium' ? 7 : 4);
    this._boom(_p, s.size, s.size === 'small' ? 0.8 : 1);
  }

  // ───────────────────────── Bengalas ─────────────────────────
  _updateFlares(dt, look, q) {
    const fx = this.fx;
    const night = !!look?.night, dusk = look?.time === 'dusk';
    if (night || dusk) {
      this.flareTimer -= dt;
      if (this.flareTimer <= 0) {
        this.flareTimer = (night ? rnd(14, 34) : rnd(40, 80)) / (0.4 + 0.6 * q);
        const n = 1 + ((Math.random() * (night ? 3 : 1)) | 0);
        const az = Math.random() < 0.7 ? -Math.PI / 2 + rnd(-1.0, 1.0) : rnd(0, Math.PI * 2);
        const d = rnd(260, 700);
        for (let i = 0; i < n; i++) this._spawnFlare(az + rnd(-0.25, 0.25), d * rnd(0.85, 1.15), rnd(130, 240));
      }
    }
    for (let i = this.flares.length - 1; i >= 0; i--) {
      const f = this.flares[i];
      f.t += dt;
      if (f.t >= f.life) { this.flares.splice(i, 1); continue; }
      f.trail += dt;
      if (f.trail >= 0.3 && fx.priority(0) > 0.4) {
        f.trail = 0;
        const px = f.x + f.vx * f.t, py = f.y + f.vy * f.t, pz = f.z + f.vz * f.t;
        resetP(); P.x = px; P.y = py + 1; P.z = pz;
        P.frame = F.SMOKE0 + ((Math.random() * 6) | 0); P.size0 = 2.5; P.size1 = rnd(9, 14); P.life = rnd(5, 7);
        P.r0 = P.g0 = P.b0 = 0.55; P.lit = 1; P.emissive = 1.2; P.alpha = 0.28; P.drag = 0.4; P.wind = 0.4;
        P.fadeIn = 0.05; P.fadeOut = 0.7; P.rot = rnd(0, 6.28); P.sizePow = 1.5;
        fx.particles.spawn(P);
      }
    }
  }

  _spawnFlare(az, d, alt) {
    const fx = this.fx;
    const x = _cam.x + Math.cos(az) * d, z = _cam.z + Math.sin(az) * d;
    const y = this._ground(x, z) + alt;
    const life = rnd(16, 24), vy = -rnd(5, 7), vx = rnd(-1.4, 1.4) + 1.0, vz = rnd(-1.4, 1.4);
    this.flares.push({ x, y, z, vx, vy, vz, t: 0, life, trail: 0 });
    resetP(); P.x = x; P.y = y; P.z = z; P.vx = vx; P.vy = vy; P.vz = vz;
    P.frame = F.EMBER; P.size0 = 16; P.size1 = 11; P.life = life;
    P.r0 = 10; P.g0 = 7; P.b0 = 4.2; P.r1 = 4; P.g1 = 1.6; P.b1 = 0.6; P.add0 = 1; P.alpha = 1;
    P.fadeIn = 0.02; P.fadeOut = 0.45; P.sizePow = 1; P.drag = 0; P.grav = 0; P.wind = 0; P.turb = 0;
    fx.particles.spawn(P);
    resetP(); P.x = x; P.y = y; P.z = z; P.frame = F.FLASH; P.size0 = 40; P.size1 = 60; P.life = 0.2; P.rot = rnd(0, 6.28);
    P.r0 = 14; P.g0 = 10; P.b0 = 6; P.add0 = 1; P.fadeIn = 0.001; P.fadeOut = 0.4;
    fx.particles.spawn(P);
  }
}
