// Batalla de fondo (M5): la sensación de una guerra a gran escala más allá del mapa. Solo visual y local a cada jugador
// (sin red ni colisiones). Todo sale del pool de partículas existente salvo el avión (una malla fusionada, oculta
// cuando no hay vuelo, así que el coste en reposo es cero).
//  - Fogonazos de artillería en el horizonte: resplandor + estrella sobre la línea de cumbres, más visibles de noche.
//    A veces hay una andanada intensa de unos segundos. Cada fogonazo avisa a Audio (cañonazo lejano con su retardo).
//  - Un bombardero o un caza cruza el cielo de vez en cuando (luces de navegación, estela el caza). Audio lee `craft`
//    para sincronizar el motor (con efecto Doppler) con la malla visible.
//  - Bengalas que caen despacio sobre el frente de noche, con su hilo de humo.
// Todo escala con `fx.ambientScale` (calidad): en 'low' hay menos fogonazos, menos aviones y sin estelas.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { P, resetP } from './ParticlePool.js';
import { F } from './textures.js';

const rnd = (a, b) => a + Math.random() * (b - a);
const _cam = new THREE.Vector3();
const _look = new THREE.Vector3();

/** Visibilidad de los fogonazos lejanos según hora y clima (0..~1). */
function visibility(look) {
  let k = look?.night ? 1 : look?.time === 'dusk' ? 0.7 : 0.26;
  if (look?.weather === 'fog') k *= 0.7;
  else if (look?.weather === 'rain') k *= 0.85;
  return k;
}

function buildPlaneGeometry() {
  const parts = [];
  const add = (g) => parts.push(g.toNonIndexed());
  // fuselaje con morro y cola (el morro apunta a +Z: Object3D.lookAt orienta +Z hacia el objetivo)
  add(new THREE.CylinderGeometry(0.95, 0.75, 11, 8).rotateX(Math.PI / 2));
  add(new THREE.ConeGeometry(0.95, 3.2, 8).rotateX(Math.PI / 2).translate(0, 0, 7.1));
  add(new THREE.ConeGeometry(0.75, 3.6, 8).rotateX(-Math.PI / 2).translate(0, 0, -7.2));
  // alas, plano de cola y deriva
  add(new THREE.BoxGeometry(23, 0.26, 3.4).translate(0, -0.25, 0.4));
  add(new THREE.BoxGeometry(7.6, 0.16, 1.9).translate(0, 0.1, -6.6));
  add(new THREE.BoxGeometry(0.22, 2.8, 2.1).translate(0, 1.4, -6.6));
  // dos motores
  for (const sx of [-1, 1]) add(new THREE.CylinderGeometry(0.62, 0.55, 3.8, 8).rotateX(Math.PI / 2).translate(sx * 5.6, -0.3, 1.4));
  const g = mergeGeometries(parts);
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

export class Battlefield {
  constructor(fx) {
    this.fx = fx;
    this.group = new THREE.Group();
    this.group.name = 'fx-battlefield';
    fx.scene.add(this.group);

    // Fogonazos
    this.pending = [];                 // pulsos programados {time, x, y, z, size, k}
    this.flashTimer = 4;
    this.barrage = 0;                  // segundos que quedan de andanada intensa
    this.barrageTimer = rnd(45, 95);
    this.intensity = 0;                // 0..1: lo lee Audio para subir el retumbar lejano

    // Avión
    this.craft = { active: false, kind: 'bomber', pos: new THREE.Vector3(), vel: new THREE.Vector3(), t: 0, dur: 0 };
    this.planeTimer = rnd(30, 70);
    this._buildPlane();

    // Bengalas
    this.flares = [];                  // {x, y, z, vx, vy, vz, t, life, trail}
    this.flareTimer = rnd(5, 12);
  }

  _buildPlane() {
    this.planeMat = new THREE.MeshBasicMaterial({ color: 0x15181c, fog: false });
    this.plane = new THREE.Mesh(buildPlaneGeometry(), this.planeMat);
    this.plane.name = 'fx-aircraft';
    this.plane.frustumCulled = false;
    this.plane.visible = false;
    // luces de navegación: roja (ala izq.), verde (ala der.), estroboscópica blanca (deriva) y anticolisión (vientre)
    const pos = new Float32Array([-11.3, -0.2, 0.4, 11.3, -0.2, 0.4, 0, 2.9, -7.2, 0, -1.0, 0.5]);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.lightCol = new Float32Array(12);
    geo.setAttribute('color', new THREE.BufferAttribute(this.lightCol, 3));
    this.lightMat = new THREE.PointsMaterial({
      size: 7, sizeAttenuation: true, vertexColors: true, map: glowTexture(), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, fog: false,
    });
    this.lights = new THREE.Points(geo, this.lightMat);
    this.lights.frustumCulled = false;
    this.plane.add(this.lights);
    this.group.add(this.plane);
  }

  clear() {
    this.pending.length = 0;
    this.flares.length = 0;
    this.barrage = 0;
    this.craft.active = false;
    this.plane.visible = false;
    this.intensity = 0;
  }

  update(dt) {
    const fx = this.fx;
    fx.camera.getWorldPosition(_cam);
    const look = fx.ctx.systems.render?.look;
    const k = visibility(look);
    const q = fx.ambientScale;
    this._updateFlashes(dt, k, q);
    this._updatePlane(dt, look, q);
    this._updateFlares(dt, look, q);
  }

  // ───────────────────────── Fogonazos de artillería ─────────────────────────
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
      this._salvo(k, q);
    }
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const s = this.pending[i];
      if (fx.time < s.time) continue;
      this.pending.splice(i, 1);
      this._flash(s, k, q);
    }
  }

  /** Programa 1-3 fogonazos casi simultáneos en una dirección del horizonte (sobre todo al norte, el frente enemigo). */
  _salvo(k, q) {
    const fx = this.fx;
    const az = Math.random() < 0.7 ? -Math.PI / 2 + rnd(-1.15, 1.15) : rnd(0, Math.PI * 2);
    const dist = rnd(900, 1250);
    const n = 1 + ((Math.random() * 3) | 0);
    // altura de la línea de cumbres en esa dirección: el fogonazo se ve asomando por encima
    let maxElev = 0;
    for (let d = 300; d <= 1000; d += 100) {
      const x = _cam.x + Math.cos(az) * d, z = _cam.z + Math.sin(az) * d;
      maxElev = Math.max(maxElev, Math.atan2(fx.physics.getHeightAt(x, z) - _cam.y, d));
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
    // el estampido llega con su retardo (Audio lo reproduce amortiguado por la distancia)
    if (Math.random() < 0.8 * Math.min(1, 0.4 + k)) {
      const s = this.pending[this.pending.length - 1];
      fx.bus.emit('effects:distantArtillery', { position: new THREE.Vector3(s.x, s.y, s.z), distance: dist });
    }
  }

  _flash(s, k, q) {
    const fx = this.fx;
    const e = Math.max(0.12, k);
    // resplandor ancho sobre el horizonte
    resetP(); P.x = s.x; P.y = s.y; P.z = s.z;
    P.frame = F.EMBER; P.size0 = 260 * s.size; P.size1 = 380 * s.size; P.life = 0.3;
    P.r0 = 5.5 * e; P.g0 = 2.6 * e; P.b0 = 1.0 * e; P.add0 = 1; P.fadeIn = 0.001; P.fadeOut = 0.85; P.sizePow = 1;
    fx.particles.spawn(P);
    // núcleo con rayos
    resetP(); P.x = s.x; P.y = s.y; P.z = s.z;
    P.frame = F.FLASH; P.size0 = 110 * s.size; P.size1 = 180 * s.size; P.life = 0.14; P.rot = rnd(0, 6.28);
    P.r0 = 26 * e; P.g0 = 17 * e; P.b0 = 9 * e; P.add0 = 1; P.fadeIn = 0.001; P.fadeOut = 0.4;
    fx.particles.spawn(P);
    // bocanada de humo/polvo que queda iluminada un instante y se queda en el horizonte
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

  // ───────────────────────── Avión ─────────────────────────
  _updatePlane(dt, look, q) {
    const c = this.craft;
    if (!c.active) {
      this.planeTimer -= dt;
      if (this.planeTimer <= 0) this._spawnPlane(q);
      return;
    }
    c.t += dt;
    c.pos.addScaledVector(c.vel, dt);
    const fighter = c.kind === 'fighter';
    this.plane.position.copy(c.pos);
    _look.copy(c.pos).add(c.vel);
    this.plane.lookAt(_look);
    // alabeo suave
    this.plane.rotateZ(Math.sin(c.t * 0.35 + c.dur) * (fighter ? 0.06 : 0.12));
    if (c.t >= c.dur) {
      c.active = false; this.plane.visible = false;
      this.planeTimer = rnd(80, 170) / (0.4 + 0.6 * q);
      return;
    }
    // color según la hora (de día es una silueta oscura contra el cielo)
    const night = !!look?.night, dusk = look?.time === 'dusk';
    this.planeMat.color.setHex(night ? 0x040506 : dusk ? 0x1a1513 : 0x1d2126);
    // luces de navegación: dim de día, plenas de noche; la blanca destella
    const lk = night ? 1 : dusk ? 0.6 : 0.22;
    const strobe = (c.t % 1.3) < 0.09 ? 1 : 0.05, beacon = (c.t % 1.9) < 0.12 ? 1 : 0.04;
    const col = this.lightCol;
    col[0] = 1.8 * lk; col[1] = 0.1 * lk; col[2] = 0.1 * lk;
    col[3] = 0.1 * lk; col[4] = 1.6 * lk; col[5] = 0.2 * lk;
    col[6] = 2.4 * strobe * lk; col[7] = 2.4 * strobe * lk; col[8] = 2.4 * strobe * lk;
    col[9] = 2.2 * beacon * lk; col[10] = 0.15 * beacon * lk; col[11] = 0.1 * beacon * lk;
    this.lights.geometry.attributes.color.needsUpdate = true;
    // estela del caza
    if (fighter && q > 0.5 && fx_ok(this.fx)) {
      c.trail = (c.trail || 0) + dt;
      while (c.trail >= 0.12) {
        c.trail -= 0.12;
        for (const sx of [-1, 1]) {
          resetP();
          P.x = c.pos.x - c.vel.x * 0.012 + sx * 2.2; P.y = c.pos.y; P.z = c.pos.z - c.vel.z * 0.012;
          P.frame = F.SMOKE0 + ((Math.random() * 6) | 0); P.size0 = 3; P.size1 = rnd(22, 30); P.life = rnd(9, 13);
          P.r0 = P.g0 = P.b0 = night ? 0.2 : 0.85; P.lit = 1; P.alpha = night ? 0.2 : 0.38;
          P.drag = 0.1; P.wind = 0.15; P.fadeIn = 0.05; P.fadeOut = 0.6; P.sizePow = 1.4; P.rot = rnd(0, 6.28);
          this.fx.particles.spawn(P);
        }
      }
    }
  }

  _spawnPlane(q) {
    const c = this.craft;
    const fighter = Math.random() < 0.4;
    c.kind = fighter ? 'fighter' : 'bomber';
    const speed = fighter ? rnd(190, 240) : rnd(95, 125);
    const heading = rnd(0, Math.PI * 2);
    const dx = Math.cos(heading), dz = Math.sin(heading);
    const offset = rnd(280, 700) * (Math.random() < 0.5 ? -1 : 1);      // pasa a un lado, no por encima
    const alt = fighter ? rnd(170, 280) : rnd(250, 380);
    const half = 1000;
    c.pos.set(_cam.x - dz * offset - dx * half, Math.max(_cam.y + 120, alt), _cam.z + dx * offset - dz * half);
    c.vel.set(dx * speed, 0, dz * speed);
    c.t = 0; c.dur = (half * 2) / speed; c.trail = 0; c.active = true;
    const s = fighter ? 0.62 : 1;
    this.plane.scale.set(s, s, s);
    this.plane.position.copy(c.pos);
    this.plane.visible = true;
    this.lightMat.size = fighter ? 5 : 7;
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
    const y = fx.physics.getHeightAt(Math.max(-198, Math.min(198, x)), Math.max(-198, Math.min(198, z))) + alt;
    const life = rnd(16, 24), vy = -rnd(5, 7), vx = rnd(-1.4, 1.4) + 1.0, vz = rnd(-1.4, 1.4);
    this.flares.push({ x, y, z, vx, vy, vz, t: 0, life, trail: 0 });
    // el resplandor: una sola partícula de larga vida con movimiento rectilíneo (sin arrastre ni viento)
    resetP(); P.x = x; P.y = y; P.z = z; P.vx = vx; P.vy = vy; P.vz = vz;
    P.frame = F.EMBER; P.size0 = 16; P.size1 = 11; P.life = life;
    P.r0 = 10; P.g0 = 7; P.b0 = 4.2; P.r1 = 4; P.g1 = 1.6; P.b1 = 0.6; P.add0 = 1; P.alpha = 1;
    P.fadeIn = 0.02; P.fadeOut = 0.45; P.sizePow = 1; P.drag = 0; P.grav = 0; P.wind = 0; P.turb = 0;
    fx.particles.spawn(P);
    // destello de ignición
    resetP(); P.x = x; P.y = y; P.z = z; P.frame = F.FLASH; P.size0 = 40; P.size1 = 60; P.life = 0.2; P.rot = rnd(0, 6.28);
    P.r0 = 14; P.g0 = 10; P.b0 = 6; P.add0 = 1; P.fadeIn = 0.001; P.fadeOut = 0.4;
    fx.particles.spawn(P);
  }
}

function fx_ok(fx) { return fx.priority(0) > 0.3; }
