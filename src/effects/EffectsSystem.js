// EffectsSystem: une partículas, decals, escombros, explosiones, emisores, destrucción y ambiente.
// Todo procedural, con pools fijos (sin `new` en el bucle caliente). Ver ARCHITECTURE.md §6.5.
import * as THREE from 'three';
import { QUALITY_PRESETS } from '../core/Config.js';
import { createParticleAtlas, createDecalAtlas, createScorchTexture, createDebrisTexture } from './textures.js';
import { ParticlePool } from './ParticlePool.js';
import { DecalSystem } from './DecalSystem.js';
import { DebrisSystem } from './DebrisSystem.js';
import { ExplosionFX } from './ExplosionFX.js';
import { EmitterManager } from './Emitters.js';
import { Destruction } from './Destruction.js';
import { Ambient } from './Ambient.js';
import * as recipes from './recipes.js';

const AMBIENT_SCALE = { low: 0.35, medium: 0.6, high: 0.85, ultra: 1 };
// Cantidad de partículas por impacto según la calidad
const DETAIL_SCALE = { low: 0.5, medium: 0.8, high: 1, ultra: 1.15 };

// Temporales reutilizables
const _v = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _cam = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _chest = new THREE.Vector3();
const _sunView = new THREE.Vector3();
const _wp = new THREE.Vector3();

export default class EffectsSystem {
  constructor(ctx) {
    this.ctx = ctx;
    // Atajos que usan los módulos (recipes, Emitters, Destruction, Ambient)
    this.bus = ctx.bus;
    this.physics = ctx.physics;
    this.camera = ctx.camera;
    this.scene = ctx.scene;
    this.time = 0;
    this.ambientScale = 0.85;
    this.detail = 1;
    this.ready = false;
    this._unsubs = [];
    this._menuRaf = 0;
    this._menuLast = 0;
    this._landCooldown = 0;
  }

  async init() {
    const { ctx } = this;
    const preset = ctx.config.preset;
    const maxOf = (k) => Math.max(...Object.values(QUALITY_PRESETS).map((p) => p[k]));

    this.atlas = createParticleAtlas(preset.maxParticles > 3000 ? 256 : 128);
    this.decalAtlas = createDecalAtlas(128);
    this.scorchTex = createScorchTexture(256);
    this.debrisTex = createDebrisTexture(128);

    this.particles = new ParticlePool(ctx, this.atlas, maxOf('maxParticles'));
    this.decals = new DecalSystem(ctx, this.decalAtlas, this.scorchTex, maxOf('maxDecals'), 16);
    this.debris = new DebrisSystem(ctx, this.debrisTex, maxOf('maxDebris'));
    this.explo = new ExplosionFX(ctx, { fireballs: 6, rings: 6, lights: (ctx.config.quality === "high" || ctx.config.quality === "ultra") ? 2 : 1 });
    this.emitters = new EmitterManager(this, 48);
    this.destruction = new Destruction(this);
    this.ambient = new Ambient(this);

    ctx.scene.add(this.particles.mesh, this.debris.mesh);
    this.decals.addToScene(ctx.scene);
    this.explo.addToScene(ctx.scene);

    this._applyPreset(preset, ctx.config.quality);
    this._bind();
    this._buildAmbient();
    this.ready = true;
    this._startMenuLoop();
  }

  // ───────────────────────── Calidad ─────────────────────────
  _applyPreset(preset, quality) {
    this.particles.setLimit(preset.maxParticles);
    this.decals.setLimit(preset.maxDecals);
    this.debris.setLimit(preset.maxDebris);
    this.ambientScale = AMBIENT_SCALE[quality || this.ctx.config.quality] ?? 0.85;
    this.detail = DETAIL_SCALE[quality || this.ctx.config.quality] ?? 1;
  }

  // ───────────────────────── Eventos ─────────────────────────
  _bind() {
    const { bus } = this.ctx;
    const on = (evt, fn) => this._unsubs.push(bus.on(evt, fn));
    on('bullet:impact', (e) => this._onImpact(e));
    on('grenade:smoke', (e) => this._onSmokeGrenade(e));
    on('explosion', (e) => this._onExplosion(e));
    on('weapon:fire', (e) => this._onFire(e));
    on('entity:damaged', (e) => this._onDamaged(e));
    on('entity:killed', (e) => this._onKilled(e));
    on('player:land', (e) => this._onLand(e));
    on('physics:staticRemoved', (e) => { if (e?.id != null) this.decals.removeByCollider(e.id); });
    on('game:matchStart', () => this.reset());
    on('config:changed', (e) => {
      if (e.key === 'quality' || e.quality) {
        const wasAmb = this.ambientScale;
        this._applyPreset(this.ctx.config.preset, this.ctx.config.quality);
        if (wasAmb !== this.ambientScale && e.key === 'quality') this._buildAmbient();
      }
    });
  }

  _onImpact(e) {
    if (!e || !e.point) return;
    if (e.type === 'entity' || e.entity) {
      this.spawnBlood(e.point, e.direction || null);
      return;
    }
    const surface = this.resolveSurface(e);
    let point = e.point, normal = e.normal;
    if (surface === 'water') {
      // la bala "toca" el lecho: la salpicadura se pinta en la superficie del agua
      const y = this.ctx.systems.world?.waterSurfaceAt?.(point.x, point.z);
      point = _wp.copy(point); if (y != null) point.y = y;
      normal = _up;
    }
    this.spawnImpact(point, normal, surface, e.direction, e.collider);
    if (e.collider && e.collider.destructible && !e.visualOnly) {
      this.destruction.bulletHit(e.collider, e.point, e.direction || _up, e.owner);
    }
  }

  /**
   * Material real del impacto para los efectos. La física solo distingue unas pocas superficies; aquí se afina con
   * el colisionador: revoque (estilo 'plaster', que físicamente es 'brick'), sillería, setos (follaje) y agua.
   */
  resolveSurface(e) {
    const s = e.surface || 'dirt';
    const col = e.collider;
    if (col) {
      const ud = col.userData;
      if (ud?.hedge) return 'foliage';
      const nm = ud?.instancedMesh?.name;
      if (s === 'brick' && nm === 'style_plaster') return 'plaster';
      if (s === 'rock') return 'stone';
    } else if (e.type === 'terrain' && e.point) {
      const w = this.ctx.systems.world;
      if (w?.waterDepthAt && w.waterDepthAt(e.point.x, e.point.z) > 0.04) return 'water';
    }
    return s;
  }

  /** Granada de humo: cortina densa de ~25 s que tapa la visión. */
  _onSmokeGrenade(e) {
    if (!e || !e.position) return;
    const p = e.position;
    const tone = [0.78, 0.8, 0.82];
    this.spawnSmoke(p, { duration: 24, scale: 2.4, tone: 0.85, color: tone, rate: 3.2 });
    for (let i = 0; i < 3; i++) {
      const a = i * 2.1, q = p.clone(); q.x += Math.cos(a) * 2.2; q.z += Math.sin(a) * 2.2;
      this.spawnSmoke(q, { duration: 20 + i * 2, scale: 1.8, tone: 0.85, color: tone, rate: 1.8 });
    }
    this.bus.emit('effects:smokeScreen', { position: p.clone(), radius: 7, until: this.time + 24 });
  }

  _onExplosion(e) {
    if (!e || !e.position) return;
    this.spawnExplosionVisual(e.position, e.size || 'medium', e.radius);
    this.destruction.applyExplosion(e);
    // Destello de pantalla y sacudida (la sacudida principal la hace Player al escuchar 'explosion')
    const cam = this.camera.getWorldPosition(_cam);
    const dist = cam.distanceTo(e.position);
    const radius = e.radius || 7;
    const near = radius * 2.2;
    const render = this.ctx.systems.render;
    if (dist < near) {
      const k = 1 - dist / near;
      render?.setPostEffect?.('flash', Math.min(1, 0.25 + k * 0.9));
    }
    // Conmoción (visión doble) y tierra en la lente si estás cerca y vivo
    const pl = this.ctx.systems.player?.entity;
    if (pl && pl.alive && this.ctx.state.mode === 'playing') {
      const big = e.size === 'large' ? 1.35 : e.size === 'small' ? 0.7 : 1;
      const shockR = radius * 3.2 * big;
      if (dist < shockR) {
        const s = Math.pow(1 - dist / shockR, 1.3);
        if (s > 0.08) render?.setPostEffect?.('shock', Math.min(1, s * 1.15));
        if (dist < radius * 1.9 * big && !this.physics.isInsideStatic?.(cam)) {
          render?.setPostEffect?.('lensDirt', Math.min(1, 0.35 + (1 - dist / (radius * 1.9 * big)) * 0.75));
        }
      }
      // Dentro de un edificio: polvo y arenilla caen del techo al temblar la estructura
      if (dist < 45) {
        const ceil = this.physics.getCeilingHeight(cam.x, cam.z, cam.y + 0.1, 0.2);
        if (ceil - cam.y < 7) recipes.ceilingDust(this, cam, ceil, Math.min(1, (1 - dist / 45) * 1.3 * big));
      }
    }
  }

  _onFire(e) {
    // El jugador ya pinta su propio fogonazo desde Weapons (spawnMuzzleFlash). Solo terceros.
    if (!e || e.isPlayer || !e.origin || !e.direction) return;
    if (e.suppressed) return;
    const pos = e.muzzlePosition || _v.copy(e.origin).addScaledVector(e.direction, 0.9);
    if (this.lod(pos, 160) <= 0) return;
    recipes.muzzleFlash(this, pos, e.direction, 1);
  }

  _onDamaged(e) {
    if (!e || !e.target || !e.amount) return;
    // La sangre de balas ya sale de 'bullet:impact'; aquí solo explosión / melé / caída.
    if (e.type === 'bullet') return;
    const t = e.target;
    if (t.isPlayer) return;
    const p = e.point || this._chestOf(t);
    const dir = e.direction || _up;
    this.spawnBlood(p, dir, e.type === 'explosion' ? 1.2 : 0.8, false);
  }

  _onKilled(e) {
    if (!e || !e.victim || e.victim.isPlayer) return;
    const p = e.point || this._chestOf(e.victim);
    const dir = e.direction || _up;
    this.spawnBlood(p, dir, e.type === 'explosion' ? 2 : e.headshot ? 1.5 : 1.2, true);
  }

  _onLand(e) {
    if (!e || !e.position || (e.impactSpeed || 0) < 5) return;
    const sp = e.impactSpeed;
    const surf = e.surface || 'dirt';
    recipes.impact(this, e.position, _up, surf, null, Math.min(1.5, sp / 8));
  }

  _chestOf(entity) {
    _chest.copy(entity.position);
    _chest.y += (entity.height || 1.8) * 0.65;
    return _chest;
  }

  // ───────────────────────── API pública ─────────────────────────
  spawnImpact(point, normal, surface = 'dirt', direction = null, collider = null) {
    if (!this.ready || !point) return;
    recipes.impact(this, point, normal, surface, direction, 1);
    if (surface !== 'flesh' && surface !== 'water' && surface !== 'foliage' && normal && this.lod(point, 90) > 0) {
      this.decals.addBulletHole(point, normal, surface, collider ? collider.id : -1, direction);
    }
  }

  spawnBlood(point, direction, scale = 1, decal = true) {
    if (!this.ready || !point) return;
    recipes.blood(this, point, direction, scale, decal);
  }

  /** size: 'small' | 'medium' | 'large'. radius opcional (afina la escala). */
  spawnExplosionVisual(position, size = 'medium', radius) {
    if (!this.ready || !position) return;
    recipes.explosion(this, position, size, { radius });
  }

  /** opts: {duration, scale, rate, tone, color:[r,g,b]} → id del emisor (stopEmitter). */
  spawnSmoke(position, opts = {}) {
    if (!this.ready || !position) return 0;
    return this.emitters.start('smoke', position.x, position.y, position.z, { duration: 12, ...opts });
  }

  /** opts: {duration, scale, light} → id del emisor. */
  spawnFire(position, opts = {}) {
    if (!this.ready || !position) return 0;
    return this.emitters.start('fire', position.x, position.y, position.z, { duration: 20, ...opts });
  }

  stopEmitter(id) { return this.emitters.stop(id); }

  spawnMuzzleFlash(position, direction, scale = 1) {
    if (!this.ready || !position) return;
    if (!direction) { direction = this.camera.getWorldDirection(_dir); }
    recipes.muzzleFlash(this, position, direction, scale);
  }

  spawnTracer(from, to, opts) {
    if (!this.ready || !from || !to) return;
    recipes.tracer(this, from, to, opts);
  }

  /** Destruye a mano un estático por id (scripts, derrumbes estructurales). opts: {strength, cause} */
  destroyStatic(id, origin, opts = {}) {
    const c = this.physics.getStatic(id);
    if (c && c.destructible) this.destruction.destroy(c, origin || _v.set(0, 0, 0), opts.strength ?? 0.4, { cause: opts.cause || 'script' });
  }

  // ───────────────────────── Utilidades internas (usadas por recipes/emitters) ─────────────────────────
  /** 1 cerca → 0 lejos (a `maxDist` metros de la cámara). */
  lod(point, maxDist) {
    const c = this.camera.matrixWorld.elements;
    const dx = point.x - c[12], dy = point.y - c[13], dz = point.z - c[14];
    const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (d >= maxDist) return 0;
    const near = maxDist * 0.4;
    return d <= near ? 1 : 1 - (d - near) / (maxDist - near);
  }

  /** Factor 0..1 según ocupación del pool. level 0 = prescindible (ambiente), 1 = importante. */
  priority(level) {
    const u = this.particles.usage;
    if (level <= 0) return u < 0.5 ? 1 : Math.max(0, (0.8 - u) / 0.3);
    return u < 0.8 ? 1 : Math.max(0, (0.98 - u) / 0.18);
  }

  // ───────────────────────── Ambiente / reinicio ─────────────────────────
  _buildAmbient() {
    try {
      this.ambient.build();
      // Pre-calentamiento para que las columnas de humo ya existan al empezar
      const steps = 70, dt = 0.35;
      for (let i = 0; i < steps; i++) {
        this.time += dt;
        this.emitters.update(dt);
        this.particles.update(dt, this.camera);
      }
    } catch (err) {
      console.warn('[effects] ambiente no disponible', err);
    }
  }

  /** Limpia todo lo transitorio (al empezar partida). */
  reset() {
    this.particles.clear();
    this.decals.clear();
    this.debris.clear();
    this.explo.clear();
    this.destruction.clear();
    this.ambient.clear();
    this._buildAmbient();
  }

  // ───────────────────────── Bucle ─────────────────────────
  _syncLighting() {
    const render = this.ctx.systems.render;
    const u = this.particles.uniforms;
    if (!render) return;
    if (render.sunDirection) {
      _sunView.copy(render.sunDirection).transformDirection(this.camera.matrixWorldInverse);
      u.uSunDirView.value.copy(_sunView);
    }
    if (render.sunColor) {
      const k = Math.min(1.1, Math.max(0.4, (render.sun?.intensity ?? 3) / 3));
      u.uSunColor.value.copy(render.sunColor).multiplyScalar(0.9 * k);
    }
    if (render.hemiLight) {
      u.uAmbient.value.copy(render.hemiLight.color).lerp(render.hemiLight.groundColor, 0.4).multiplyScalar(1.6);
    }
  }

  _step(dt, elapsed) {
    this.time += dt;
    const sys = this.ctx.systems;
    const wind = sys.world?.wind;
    if (wind && wind.direction) {
      const s = 1.5 + (wind.strength || 0) * 2;
      this.particles.windX = wind.direction.x * s;
      this.particles.windZ = wind.direction.y * s;
    } else { this.particles.windX = 1.2; this.particles.windZ = 0.4; }
    this.camera.updateMatrixWorld();
    this._syncLighting();
    this.emitters.update(dt);
    this.ambient.update(dt);
    this.destruction.update(dt);
    this.explo.update(dt, elapsed);
    this.debris.update(dt);
    this.decals.update(dt);
    this.particles.update(dt, this.camera);
  }

  update(dt, elapsed) {
    if (!this.ready) return;
    this._step(Math.min(dt, 0.05), elapsed ?? this.time);
  }

  // En el menú (fuera de 'playing') el sistema no recibe update(): mantenemos el humo vivo con un bucle propio.
  _startMenuLoop() {
    if (typeof requestAnimationFrame !== 'function') return;
    const tick = (t) => {
      this._menuRaf = requestAnimationFrame(tick);
      const mode = this.ctx.state.mode;
      if (mode !== 'menu' && mode !== 'loading') { this._menuLast = 0; return; }
      const now = t / 1000;
      const dt = this._menuLast ? Math.min(0.05, now - this._menuLast) : 0;
      this._menuLast = now;
      if (dt <= 0) return;
      try { this._step(dt, now); } catch (err) { /* no tumbar el menú */ }
    };
    this._menuRaf = requestAnimationFrame(tick);
  }

  dispose() {
    for (const u of this._unsubs) { try { u(); } catch (e) { /* noop */ } }
    this._unsubs.length = 0;
    if (this._menuRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this._menuRaf);
  }
}
