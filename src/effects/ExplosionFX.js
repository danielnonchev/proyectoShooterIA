// Piezas "de malla" de las explosiones (todo en pools fijos, añadidos a la escena una sola vez):
//  - Bola de fuego: esfera con desplazamiento por ruido 3D que se expande, se eleva y se enfría (blanco → naranja → hollín).
//  - Onda de choque: anillo de polvo en el suelo + cáscara de presión con fresnel.
//  - Luces puntuales: número FIJO (cambiar el número de luces recompila todos los shaders), intensidad 0 cuando no se usan.
import * as THREE from 'three';
import { FIREBALL_VERT, FIREBALL_FRAG, RING_VERT, RING_FRAG, SHELL_VERT, SHELL_FRAG } from './shaders.js';

const PREMULT = {
  transparent: true, depthWrite: false, premultipliedAlpha: true,
  blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
};

export class ExplosionFX {
  constructor(ctx, { fireballs = 6, rings = 6, lights = 3 } = {}) {
    this.ctx = ctx;
    this.group = new THREE.Group();
    this.group.name = 'fx-explosions';

    // ── Bolas de fuego ──
    const fbGeo = new THREE.IcosahedronGeometry(1, 5);
    this.fireballs = [];
    for (let i = 0; i < fireballs; i++) {
      const mat = new THREE.ShaderMaterial({
        uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
          uTime: { value: 0 }, uSeed: { value: Math.random() * 50 }, uProgress: { value: 0 },
          uIntensity: { value: 1 }, uOpacity: { value: 1 },
        }]),
        vertexShader: FIREBALL_VERT, fragmentShader: FIREBALL_FRAG, fog: true, ...PREMULT,
        side: THREE.FrontSide,
      });
      const mesh = new THREE.Mesh(fbGeo, mat);
      mesh.visible = false;
      mesh.renderOrder = 9;
      mesh.frustumCulled = true;
      this.group.add(mesh);
      this.fireballs.push({ mesh, mat, t: 0, life: 1, radius: 1, x: 0, y: 0, z: 0, rise: 0, active: false });
    }
    this.fbHead = 0;

    // ── Anillos de polvo + cáscaras de presión ──
    const ringGeo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    const shellGeo = new THREE.SphereGeometry(1, 24, 16);
    this.rings = [];
    for (let i = 0; i < rings; i++) {
      const rmat = new THREE.ShaderMaterial({
        uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
          uProgress: { value: 0 }, uOpacity: { value: 0.8 }, uColor: { value: new THREE.Color(0.42, 0.37, 0.3) },
          uSeed: { value: Math.random() * 10 },
        }]),
        vertexShader: RING_VERT, fragmentShader: RING_FRAG, fog: true, ...PREMULT,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      });
      const ring = new THREE.Mesh(ringGeo, rmat);
      ring.visible = false;
      ring.renderOrder = 3;
      const smat = new THREE.ShaderMaterial({
        uniforms: { uProgress: { value: 0 }, uOpacity: { value: 0.35 } },
        vertexShader: SHELL_VERT, fragmentShader: SHELL_FRAG, ...PREMULT,
      });
      const shell = new THREE.Mesh(shellGeo, smat);
      shell.visible = false;
      shell.renderOrder = 8;
      this.group.add(ring, shell);
      this.rings.push({ ring, shell, rmat, smat, t: 0, life: 1, radius: 1, shellLife: 0.25, active: false });
    }
    this.ringHead = 0;

    // ── Luces ──
    this.lights = [];
    for (let i = 0; i < lights; i++) {
      const l = new THREE.PointLight(0xffa050, 0, 30, 2);
      l.castShadow = false;
      this.group.add(l);
      this.lights.push({ light: l, t: 0, life: 0, peak: 0, flicker: 0, active: false, owner: null });
    }
  }

  addToScene(scene) { scene.add(this.group); }

  /** Bola de fuego de radio final `radius` en (x,y,z). */
  fireball(x, y, z, radius, life = 0.9, intensity = 1) {
    const f = this.fireballs[this.fbHead];
    this.fbHead = (this.fbHead + 1) % this.fireballs.length;
    f.t = 0; f.life = life; f.radius = radius; f.x = x; f.y = y; f.z = z; f.rise = radius * 0.6; f.active = true;
    f.mat.uniforms.uSeed.value = Math.random() * 50;
    f.mat.uniforms.uIntensity.value = intensity;
    f.mesh.position.set(x, y, z);
    f.mesh.scale.setScalar(0.01);
    f.mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    f.mesh.visible = true;
  }

  /** Anillo de polvo a ras de suelo (groundY) + cáscara de presión centrada en (x,y,z). */
  shockwave(x, y, z, groundY, radius, color, onGround = true) {
    const r = this.rings[this.ringHead];
    this.ringHead = (this.ringHead + 1) % this.rings.length;
    r.t = 0; r.life = 0.55 + radius * 0.03; r.radius = radius; r.shellLife = 0.22; r.active = true;
    r.ring.position.set(x, groundY + 0.08, z);
    r.ring.scale.setScalar(radius);
    r.ring.visible = onGround;
    if (color) r.rmat.uniforms.uColor.value.copy(color);
    r.rmat.uniforms.uSeed.value = Math.random() * 10;
    r.shell.position.set(x, y, z);
    r.shell.scale.setScalar(0.1);
    r.shell.visible = true;
  }

  /** Destello de luz breve. Devuelve el slot usado. */
  flash(x, y, z, peak, range, life, color = 0xffa050, flicker = 0.3, onlyFree = false) {
    let best = null;
    for (const s of this.lights) {
      if (!s.active) { best = s; break; }
      if (onlyFree || s.owner) continue;
      if (!best || s.light.intensity < best.light.intensity) best = s;
    }
    if (!best) return null;
    best.active = true; best.t = 0; best.life = life; best.peak = peak; best.flicker = flicker; best.owner = null;
    best.light.position.set(x, y, z);
    best.light.distance = range;
    best.light.color.set(color);
    best.light.intensity = peak;
    return best;
  }

  update(dt, elapsed) {
    for (const f of this.fireballs) {
      if (!f.active) continue;
      f.t += dt;
      const p = f.t / f.life;
      if (p >= 1) { f.active = false; f.mesh.visible = false; continue; }
      const grow = 1 - Math.pow(1 - Math.min(1, p * 2.2), 3);
      const s = f.radius * (0.15 + 0.85 * grow) * (1 + p * 0.25);
      f.mesh.scale.set(s, s * (1 + p * 0.25), s);
      f.mesh.position.y = f.y + f.rise * p * p;
      const u = f.mat.uniforms;
      u.uTime.value = elapsed;
      u.uProgress.value = p;
      u.uOpacity.value = p < 0.75 ? 1 : 1 - (p - 0.75) / 0.25;
    }
    for (const r of this.rings) {
      if (!r.active) continue;
      r.t += dt;
      const p = r.t / r.life;
      const ps = r.t / r.shellLife;
      if (ps < 1) {
        r.shell.scale.setScalar(r.radius * 1.6 * (0.1 + 0.9 * Math.sqrt(ps)));
        r.smat.uniforms.uProgress.value = ps;
      } else r.shell.visible = false;
      if (p >= 1) { r.active = false; r.ring.visible = false; r.shell.visible = false; continue; }
      r.rmat.uniforms.uProgress.value = 1 - Math.pow(1 - p, 2.2);
    }
    for (const s of this.lights) {
      if (!s.active) continue;
      if (s.owner) continue; // controlada externamente (p. ej. fuego)
      s.t += dt;
      const p = s.t / s.life;
      if (p >= 1) { s.active = false; s.light.intensity = 0; continue; }
      const k = (1 - p) * (1 - p);
      s.light.intensity = s.peak * k * (1 - s.flicker + s.flicker * Math.random());
    }
  }

  /** Reserva una luz para un dueño persistente (fuego). Devuelve el slot o null. */
  claimLight(owner) {
    for (const s of this.lights) if (s.owner === owner) return s;
    for (let i = this.lights.length - 1; i >= 0; i--) {
      const s = this.lights[i];
      if (!s.active) { s.active = true; s.owner = owner; return s; }
    }
    return null;
  }

  releaseLight(owner) {
    for (const s of this.lights) {
      if (s.owner === owner) { s.owner = null; s.active = false; s.light.intensity = 0; }
    }
  }

  clear() {
    for (const f of this.fireballs) { f.active = false; f.mesh.visible = false; }
    for (const r of this.rings) { r.active = false; r.ring.visible = false; r.shell.visible = false; }
    for (const s of this.lights) { s.active = false; s.owner = null; s.light.intensity = 0; }
  }
}
