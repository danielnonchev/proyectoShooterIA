// Ambiente de batalla (solo visual, sin daño):
//  - 3–6 columnas de humo negro lejanas.
//  - Vehículos/estructuras ardiendo (sobre estáticos metálicos si World los registra; si no, fuegos en el suelo).
//  - Artillería en el horizonte: destellos + nubes de polvo lejanas (emite 'effects:distantArtillery' para Audio).
//  - Ceniza y motas de polvo flotando cerca de la cámara.
import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';
import { P, resetP } from './ParticlePool.js';
import { F } from './textures.js';
import { tracer } from './recipes.js';
import { Battlefield } from './Battlefield.js';

const _v = new THREE.Vector3();

export class Ambient {
  constructor(fx) {
    this.fx = fx;
    this.ids = [];
    this.artilleryTimer = 6;
    this.salvo = []; // impactos pendientes de una andanada {time, x, y, z, k}
    this.skyTimer = 10;  // fuego antiaéreo lejano (trazadoras + estallidos de flak)
    this.sky = [];       // eventos pendientes {time, kind:'flak'|'aa', ...}
    this.enabled = true;
    this.battle = new Battlefield(fx); // fogonazos del horizonte, aviones y bengalas (M5)
  }

  build() {
    const fx = this.fx;
    const { physics } = fx;
    for (const id of this.ids) fx.emitters.stop(id);
    this.ids.length = 0;
    fx.emitters.clear(false);

    const rand = mulberry32(1945);
    const b = physics.bounds;
    const cx = (b.minX + b.maxX) / 2, cz = (b.minZ + b.maxZ) / 2;
    const half = Math.max(b.maxX - b.minX, b.maxZ - b.minZ) / 2;
    const q = fx.ambientScale;
    const heightAt = (x, z) => {
      const xx = Math.min(b.maxX, Math.max(b.minX, x)), zz = Math.min(b.maxZ, Math.max(b.minZ, z));
      return physics.getHeightAt(xx, zz);
    };

    // Columnas lejanas: alrededor del mapa, preferentemente fuera de la zona jugable
    const nCols = Math.max(3, Math.min(6, Math.round(3 + 3 * q * 0.8)));
    for (let i = 0; i < nCols; i++) {
      const a = (i / nCols) * Math.PI * 2 + rand() * 0.8;
      const d = half * (1.05 + rand() * 0.7);
      const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
      this.ids.push(fx.emitters.start('column', x, heightAt(x, z), z, { duration: Infinity, scale: 0.8 + rand() * 0.7, ambient: true }));
    }

    // Columnas muy lejanas y enormes en el horizonte (solo se ven como siluetas altas; de noche, con el resplandor del fuego)
    const nFar = Math.round(1 + 2 * q);
    for (let i = 0; i < nFar; i++) {
      const a = rand() * Math.PI * 2;
      const d = half * (2.5 + rand() * 0.9);
      const x = cx + Math.cos(a) * d, z = cz + Math.sin(a) * d;
      this.ids.push(fx.emitters.start('column', x, heightAt(x, z), z, { duration: Infinity, scale: 2 + rand() * 0.9, ambient: true }));
    }

    // Incendios en el mapa: estáticos metálicos medianos (probables vehículos) o puntos sueltos
    const nFires = Math.max(2, Math.round(2 + 2 * q));
    const candidates = [];
    for (const c of physics.statics.values()) {
      if (c.destructible) continue;
      if (c.material !== 'metal' && !c.userData?.burnable) continue;
      const sx = c.box.max.x - c.box.min.x, sy = c.box.max.y - c.box.min.y, sz = c.box.max.z - c.box.min.z;
      if (sx > 1.5 && sx < 9 && sz > 1.5 && sz < 9 && sy < 4.5) candidates.push(c);
    }
    let placed = 0;
    const spawnZ = 140;
    while (placed < nFires && candidates.length) {
      const c = candidates.splice(Math.floor(rand() * candidates.length), 1)[0];
      c.box.getCenter(_v);
      if (Math.abs(_v.z) > spawnZ) continue;
      const id = fx.emitters.start('fire', _v.x, c.box.max.y - 0.1, _v.z, { duration: Infinity, scale: 0.8 + rand() * 0.5, ambient: true });
      this.ids.push(id);
      placed++;
    }
    let guard = 0;
    while (placed < nFires && guard++ < 50) {
      const x = cx + (rand() - 0.5) * half * 1.6, z = cz + (rand() - 0.5) * half * 1.4;
      if (Math.abs(z) > spawnZ) continue;
      _v.set(x, 0, z);
      _v.y = physics.getHeightAt(x, z);
      if (physics.isInsideStatic(_v.clone().setY(_v.y + 0.5))) continue;
      this.ids.push(fx.emitters.start('fire', x, _v.y, z, { duration: Infinity, scale: 0.6 + rand() * 0.5, ambient: true }));
      fx.decals.addScorch(x, z, 2.2 + rand(), null, 1e9);
      placed++;
    }

    // Ceniza y motas alrededor de la cámara
    this.ids.push(fx.emitters.start('ash', 0, 0, 0, { duration: Infinity, ambient: true }));
    this.ids.push(fx.emitters.start('motes', 0, 0, 0, { duration: Infinity, ambient: true }));
    this.bounds = { cx, cz, half };
  }

  update(dt) {
    const fx = this.fx;
    if (this.enabled) this.battle.update(dt);
    if (!this.bounds || !this.enabled) return;
    this.artilleryTimer -= dt;
    if (this.artilleryTimer <= 0) {
      this.artilleryTimer = 4 + Math.random() * 9;
      const { cx, cz, half } = this.bounds;
      // Sobre todo hacia el norte (frente enemigo), a veces a los lados
      const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * (Math.random() < 0.7 ? 0.9 : 1.8);
      const d = half * (1.6 + Math.random() * 0.9);
      const baseX = cx + Math.cos(a) * d, baseZ = cz + Math.sin(a) * d;
      const shots = 1 + Math.floor(Math.random() * 4);
      for (let i = 0; i < shots; i++) {
        this.salvo.push({
          time: fx.time + i * (0.25 + Math.random() * 0.6),
          x: baseX + (Math.random() - 0.5) * 40, z: baseZ + (Math.random() - 0.5) * 40, k: 0.8 + Math.random() * 0.7,
        });
      }
    }
    this._updateSky(dt);
    for (let i = this.salvo.length - 1; i >= 0; i--) {
      const s = this.salvo[i];
      if (fx.time < s.time) continue;
      this.salvo.splice(i, 1);
      this._artilleryHit(s.x, s.z, s.k);
    }
  }

  _artilleryHit(x, z, k) {
    const fx = this.fx;
    const b = fx.physics.bounds;
    const y = fx.physics.getHeightAt(Math.min(b.maxX, Math.max(b.minX, x)), Math.min(b.maxZ, Math.max(b.minZ, z)));
    // Destello
    resetP(); P.x = x; P.y = y + 4 * k; P.z = z;
    P.frame = F.FLASH; P.size0 = 30 * k; P.size1 = 45 * k; P.life = 0.22; P.rot = Math.random() * 6.28;
    P.r0 = 9; P.g0 = 6; P.b0 = 3.5; P.add0 = 1; P.fadeIn = 0.001; P.fadeOut = 0.15;
    fx.particles.spawn(P);
    for (let i = 0; i < 5; i++) {
      resetP(); P.x = x + (Math.random() - 0.5) * 6; P.y = y + 3 + Math.random() * 6; P.z = z + (Math.random() - 0.5) * 6;
      P.vy = 8 + Math.random() * 8; P.frame = F.FLAME0 + (i & 1);
      P.size0 = 14 * k; P.size1 = 22 * k; P.life = 0.5 + Math.random() * 0.3;
      P.r0 = 6; P.g0 = 2.8; P.b0 = 0.9; P.r1 = 0.8; P.g1 = 0.15; P.b1 = 0.02; P.add0 = 1; P.add1 = 0.6;
      P.fadeIn = 0.02; P.fadeOut = 0.4; P.ground = y - 10;
      fx.particles.spawn(P);
    }
    // Nube de tierra y humo que sube y se queda
    const n = Math.round(10 * Math.min(1.4, fx.ambientScale + 0.3));
    for (let i = 0; i < n; i++) {
      resetP(); P.x = x + (Math.random() - 0.5) * 10 * k; P.y = y + 2 + Math.random() * 6; P.z = z + (Math.random() - 0.5) * 10 * k;
      P.vx = (Math.random() - 0.5) * 6; P.vy = 6 + Math.random() * 14; P.vz = (Math.random() - 0.5) * 6;
      P.frame = F.SMOKE0 + ((Math.random() * 6) | 0); P.size0 = 10 * k; P.size1 = (30 + Math.random() * 20) * k;
      P.life = 14 + Math.random() * 10; const g = 0.12 + Math.random() * 0.12;
      P.r0 = g * 1.1; P.g0 = g; P.b0 = g * 0.85; P.lit = 1; P.emissive = 0.6; P.alpha = 0.8;
      P.drag = 0.5; P.grav = -0.4; P.wind = 0.1; P.turb = 0.6; P.rot = Math.random() * 6.28; P.rotV = (Math.random() - 0.5) * 0.06;
      P.fadeIn = 0.03; P.fadeOut = 0.55; P.sizePow = 2; P.ground = y - 10;
      fx.particles.spawn(P);
    }
    const cam = fx.camera.getWorldPosition(_v);
    const dist = Math.hypot(x - cam.x, y - cam.y, z - cam.z);
    fx.bus.emit('effects:distantArtillery', { position: new THREE.Vector3(x, y, z), distance: dist });
  }

  /** Fuego antiaéreo en el horizonte: ráfagas de trazadoras que suben y estallidos negros de flak. */
  _updateSky(dt) {
    const fx = this.fx;
    this.skyTimer -= dt;
    if (this.skyTimer <= 0) {
      this.skyTimer = 14 + Math.random() * 22;
      const { cx, cz, half } = this.bounds;
      const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.4;
      const d = half * (1.3 + Math.random() * 0.8);
      const gx = cx + Math.cos(a) * d, gz = cz + Math.sin(a) * d;
      // Punto del cielo hacia el que disparan (un avión invisible que pasa)
      const ax = gx + (Math.random() - 0.5) * 160, az = gz + (Math.random() - 0.5) * 160;
      const alt = 130 + Math.random() * 120;
      const vx = (Math.random() - 0.5) * 60, vz = (Math.random() - 0.5) * 60;
      const guns = 1 + Math.floor(Math.random() * 3);
      for (let g = 0; g < guns; g++) {
        const ox = gx + (Math.random() - 0.5) * 60, oz = gz + (Math.random() - 0.5) * 60;
        const n = 8 + Math.floor(Math.random() * 14);
        const t0 = fx.time + Math.random() * 1.5;
        for (let i = 0; i < n; i++) {
          const t = t0 + i * (0.09 + Math.random() * 0.05);
          this.sky.push({ time: t, kind: 'aa', ox, oz, tx: ax + vx * (t - fx.time) + (Math.random() - 0.5) * 30, ty: alt + (Math.random() - 0.5) * 40, tz: az + vz * (t - fx.time) + (Math.random() - 0.5) * 30 });
        }
      }
      const puffs = 4 + Math.floor(Math.random() * 9);
      for (let i = 0; i < puffs; i++) {
        const t = fx.time + 0.8 + Math.random() * 4;
        this.sky.push({ time: t, kind: 'flak', x: ax + vx * (t - fx.time) + (Math.random() - 0.5) * 70, y: alt + (Math.random() - 0.5) * 50, z: az + vz * (t - fx.time) + (Math.random() - 0.5) * 70 });
      }
    }
    for (let i = this.sky.length - 1; i >= 0; i--) {
      const s = this.sky[i];
      if (fx.time < s.time) continue;
      this.sky.splice(i, 1);
      if (s.kind === 'aa') {
        const b = fx.physics.bounds;
        const oy = fx.physics.getHeightAt(Math.min(b.maxX, Math.max(b.minX, s.ox)), Math.min(b.maxZ, Math.max(b.minZ, s.oz))) + 2;
        _v.set(s.ox, oy, s.oz);
        tracer(fx, _v, { x: s.tx, y: s.ty, z: s.tz }, { speed: 420, size: 0.9, color: Math.random() < 0.5 ? [6, 1.6, 0.5] : [5.5, 3.2, 0.9] });
      } else {
        this._flak(s.x, s.y, s.z);
      }
    }
  }

  _flak(x, y, z) {
    const fx = this.fx;
    resetP(); P.x = x; P.y = y; P.z = z;
    P.frame = F.FLASH; P.size0 = 6; P.size1 = 9; P.life = 0.09; P.rot = Math.random() * 6.28;
    P.r0 = 9; P.g0 = 5; P.b0 = 2.2; P.add0 = 1; P.fadeIn = 0.001; P.fadeOut = 0.2;
    fx.particles.spawn(P);
    for (let i = 0; i < 3; i++) {
      resetP(); P.x = x + (Math.random() - 0.5) * 2; P.y = y + (Math.random() - 0.5) * 2; P.z = z + (Math.random() - 0.5) * 2;
      P.vx = (Math.random() - 0.5) * 3; P.vy = (Math.random() - 0.5) * 2; P.vz = (Math.random() - 0.5) * 3;
      P.frame = F.SMOKE0 + ((Math.random() * 6) | 0); P.size0 = 4; P.size1 = 11 + Math.random() * 5;
      P.life = 7 + Math.random() * 5; const g = 0.035 + Math.random() * 0.03;
      P.r0 = g; P.g0 = g; P.b0 = g * 1.05; P.lit = 1; P.alpha = 0.85;
      P.drag = 2.5; P.grav = 0.05; P.wind = 0.5; P.turb = 0.3; P.rot = Math.random() * 6.28; P.rotV = (Math.random() - 0.5) * 0.1;
      P.fadeIn = 0.02; P.fadeOut = 0.6; P.sizePow = 3;
      fx.particles.spawn(P);
    }
    const cam = fx.camera.getWorldPosition(_v);
    const dist = Math.hypot(x - cam.x, y - cam.y, z - cam.z);
    fx.bus.emit('effects:flak', { position: new THREE.Vector3(x, y, z), distance: dist });
  }

  clear() { this.salvo.length = 0; this.sky.length = 0; this.battle.clear(); }
}
