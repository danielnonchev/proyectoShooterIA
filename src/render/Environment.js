// Clima y hora del día.
//   Hora: día · atardecer · noche (luna, estrellas y bengalas de iluminación sobre los puntos de control).
//   Clima: despejado · lluvia (gotas alrededor de la cámara, relámpagos y truenos) · niebla densa.
// RenderSystem.setEnvironment({time, weather}) aplica el "look" (sol, cielo, niebla, exposición, gradación)
// y esta clase gestiona los objetos dinámicos. La IA consulta ctx.state.envVisAt(pos) para ver menos de noche
// o con niebla (salvo bajo la luz de una bengala).
import * as THREE from 'three';
import { mulberry32 } from '../core/noise.js';

export const TIMES = {
  day: { id: 'day', name: 'Día' },
  dusk: { id: 'dusk', name: 'Atardecer' },
  night: { id: 'night', name: 'Noche' },
};
export const WEATHERS = {
  clear: { id: 'clear', name: 'Despejado' },
  rain: { id: 'rain', name: 'Lluvia' },
  fog: { id: 'fog', name: 'Niebla densa' },
};
export const ENV_KEY = 'fda-env';

export function loadEnv() {
  try {
    const e = JSON.parse(localStorage.getItem(ENV_KEY) || 'null');
    if (e && (TIMES[e.time] || e.time === 'random') && (WEATHERS[e.weather] || e.weather === 'random')) return e;
  } catch { /* */ }
  return { time: 'day', weather: 'clear' };
}
export function saveEnv(e) { try { localStorage.setItem(ENV_KEY, JSON.stringify({ time: e.time, weather: e.weather })); } catch { /* */ } }

/** Sustituye 'random' por un valor concreto (determinista con la semilla, para que todos vean lo mismo). */
export function resolveEnv(e = {}, seed = (Math.random() * 1e9) | 0) {
  const r = mulberry32((seed ^ 0x5bd1e995) >>> 0);
  let time = e.time, weather = e.weather;
  if (!TIMES[time]) { const x = r(); time = x < 0.5 ? 'day' : x < 0.75 ? 'dusk' : 'night'; } else r();
  if (!WEATHERS[weather]) { const x = r(); weather = x < 0.55 ? 'clear' : x < 0.8 ? 'rain' : 'fog'; }
  return { time, weather };
}

export function envLabel(e) {
  const t = TIMES[e?.time]?.name || 'Aleatoria', w = WEATHERS[e?.weather]?.name || 'aleatorio';
  return `${t} · ${w.toLowerCase()}`;
}

/** Parámetros de iluminación para una combinación hora × clima. */
export function computeLook(time, weather) {
  const L = {
    time, weather, night: time === 'night',
    skyElev: 27, skyAz: 292, turbidity: 9, cloud: 0.42,
    sunMul: 1, envMul: 1, hemiMul: 1, exposureMul: 1,
    fogVis: 0, heightFogMul: 1, rays: 0.9, flare: 1,
    saturation: 0.97, contrast: 1.15, aiVis: 0,
    moonElev: 38, moonAz: 128, hemiSky: null, hemiGround: null, sunTint: null, fogMin: null,
    rain: 0, stars: 0,
    shadowTint: [0.93, 0.99, 1.06], highlightTint: [1.06, 1.0, 0.91],
  };
  if (time === 'dusk') {
    Object.assign(L, {
      skyElev: 4.2, skyAz: 286, turbidity: 10, sunMul: 1.05, envMul: 0.9, hemiMul: 1.0, exposureMul: 1.12, rays: 1.1,
      saturation: 0.98, contrast: 1.12, aiVis: 240, sunTint: [1.25, 0.66, 0.34],
      shadowTint: [0.86, 0.93, 1.14], highlightTint: [1.16, 0.98, 0.8],
    });
  } else if (time === 'night') {
    Object.assign(L, {
      skyElev: -9, skyAz: 292, cloud: 0.3, sunMul: 0.06, envMul: 1, hemiMul: 1.7, exposureMul: 2.1,
      rays: 0.12, flare: 0.1, saturation: 0.6, contrast: 1.06, aiVis: 80, stars: 1,
      shadowTint: [0.88, 0.97, 1.16], highlightTint: [0.96, 1.0, 1.06],
      sunTint: [0.62, 0.74, 1.0], hemiSky: [0.3, 0.4, 0.75], hemiGround: [0.08, 0.075, 0.07], fogMin: [0.004, 0.006, 0.012],
    });
  }
  if (weather === 'rain') {
    L.cloud = 0.97; L.turbidity = 18; L.sunMul *= 0.22; L.envMul *= 0.8; L.exposureMul *= 1.15;
    L.fogVis = 260; L.heightFogMul = 2.2; L.rays *= 0.15; L.flare = 0; L.saturation *= 0.78; L.contrast *= 0.96;
    L.aiVis = Math.min(L.aiVis || 1e9, 200); L.rain = 1; L.stars = 0;
  } else if (weather === 'fog') {
    L.cloud = 0.82; L.turbidity = 20; L.sunMul *= 0.42; L.envMul *= 0.9; L.exposureMul *= 1.08;
    L.fogVis = 95; L.heightFogMul = 5; L.rays *= 1.3; L.flare *= 0.4; L.saturation *= 0.74; L.contrast *= 0.92;
    L.aiVis = Math.min(L.aiVis || 1e9, 75); L.stars = 0;
  }
  return L;
}

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)');
  gr.addColorStop(0.18, 'rgba(255,255,255,0.85)');
  gr.addColorStop(0.45, 'rgba(255,255,255,0.18)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const RAIN_VERT = /* glsl */ `
uniform vec3 uCam;
uniform float uTime;
uniform vec3 uBox;
uniform vec2 uWind;
uniform float uLen;
attribute vec4 aSeed;
attribute float aEnd;
varying float vA;
void main() {
  float speed = 16.0 + aSeed.w * 7.0;
  vec3 vel = vec3(uWind.x, -speed, uWind.y);
  vec3 p = aSeed.xyz * uBox + vel * uTime;
  vec3 base = uCam - uBox * 0.5;
  p = base + mod(p - base, uBox);
  p -= normalize(vel) * uLen * aEnd * (0.8 + aSeed.w * 0.5);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float d = length(mv.xyz);
  vA = smoothstep(0.4, 2.0, d) * (1.0 - smoothstep(uBox.x * 0.3, uBox.x * 0.5, d)) * (1.0 - aEnd * 0.85);
}`;
const RAIN_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying float vA;
void main() {
  gl_FragColor = vec4(uColor, uOpacity * vA);
}`;

const FLARE_SLOT = 11;        // s entre bengalas
const FLARE_LIFE = 26;
const FLARE_POOL = 1;          // luces reales: cada PointLight encarece cada píxel iluminado de la escena
const MAX_FLARES = 3;         // bengalas a la vez (las demás brillan sin iluminar)
const FLARE_INTENSITY = 6500;
const FLARE_LIT_R = 75;       // radio (horizontal) en el que la IA ve como de día

export class Environment {
  constructor(ctx, render) {
    this.ctx = ctx;
    this.render = render;
    this.look = computeLook('day', 'clear');
    this.lightning = 0;
    this.seed = 1;
    this._nextBolt = 15;
    this._slot = -1;
    this.flares = [];
    this._glow = glowTexture();
    this._buildRain();
    this._buildSky();
    this._lights = [];
    ctx.state.envVisAt = null;
    ctx.bus.on('game:matchStart', () => this._clearFlares());
    ctx.bus.on('config:changed', () => { if (this.look.rain) this._buildRain(); });
  }

  // ───────────────────────── Lluvia
  _buildRain() {
    const p = this.ctx.config.preset || {};
    const n = Math.round(Math.min(7000, Math.max(2600, (p.maxParticles || 2000) * 2)));
    if (this.rain && this._rainN === n) return;
    if (this.rain) { this.rain.removeFromParent(); this.rain.geometry.dispose(); }
    this._rainN = n;
    const seeds = new Float32Array(n * 2 * 4);
    const ends = new Float32Array(n * 2);
    const pos = new Float32Array(n * 2 * 3);
    for (let i = 0; i < n; i++) {
      const a = Math.random(), b = Math.random(), c = Math.random(), w = Math.random();
      for (let k = 0; k < 2; k++) {
        const j = i * 2 + k;
        seeds.set([a, b, c, w], j * 4);
        ends[j] = k;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
    g.setAttribute('aEnd', new THREE.BufferAttribute(ends, 1));
    if (!this.rainMat) {
      this.rainMat = new THREE.ShaderMaterial({
        uniforms: {
          uCam: { value: new THREE.Vector3() }, uTime: { value: 0 }, uBox: { value: new THREE.Vector3(36, 22, 36) },
          uWind: { value: new THREE.Vector2(1.6, 0.7) }, uLen: { value: 0.9 },
          uColor: { value: new THREE.Color(0.5, 0.55, 0.6) }, uOpacity: { value: 0.32 },
        },
        vertexShader: RAIN_VERT, fragmentShader: RAIN_FRAG,
        transparent: true, depthWrite: false, fog: false,
      });
    }
    this.rain = new THREE.LineSegments(g, this.rainMat);
    this.rain.name = 'Rain';
    this.rain.frustumCulled = false;
    this.rain.renderOrder = 20;
    this.rain.matrixAutoUpdate = false;
    this.rain.visible = !!this.look.rain;
    this.ctx.scene.add(this.rain);
  }

  // ───────────────────────── Estrellas y luna
  _buildSky() {
    const n = 1400;
    const pos = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    const r = mulberry32(77);
    for (let i = 0; i < n; i++) {
      const y = 0.04 + Math.pow(r(), 0.8) * 0.96;
      const a = r() * Math.PI * 2;
      const s = Math.sqrt(1 - y * y);
      pos.set([Math.cos(a) * s, y, Math.sin(a) * s], i * 3);
      const b = 0.25 + Math.pow(r(), 6) * 2.2;
      const t = r();
      col.set([b * (0.85 + t * 0.15), b * 0.92, b * (1.05 - t * 0.1)], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.stars = new THREE.Points(g, new THREE.PointsMaterial({
      size: 1.6, sizeAttenuation: false, vertexColors: true, transparent: true, depthWrite: false, fog: false,
    }));
    this.stars.name = 'Stars';
    this.stars.frustumCulled = false;
    this.stars.renderOrder = 10001;
    this.stars.visible = false;

    this.moon = new THREE.Group();
    this.moon.name = 'Moon';
    const disk = new THREE.Mesh(new THREE.CircleGeometry(1, 32), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.4, 2.2), depthWrite: false, fog: false }));
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this._glow, color: new THREE.Color(0.35, 0.42, 0.6), blending: THREE.AdditiveBlending, depthWrite: false, fog: false, transparent: true }));
    halo.scale.setScalar(9);
    disk.renderOrder = 10002; halo.renderOrder = 10001;
    this.moon.add(halo, disk);
    this.moon.visible = false;
    this.ctx.scene.add(this.stars, this.moon);
    this._moonDir = new THREE.Vector3();
  }

  // ───────────────────────── Aplicar
  apply(look, seed) {
    this.look = look;
    if (seed != null) this.seed = seed;
    if (look.rain) this._buildRain();
    if (this.rain) this.rain.visible = !!look.rain;
    this.stars.visible = look.stars > 0;
    this.moon.visible = look.night && look.weather !== 'fog' && look.weather !== 'rain';
    this._moonDir.setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - look.moonElev), THREE.MathUtils.degToRad(look.moonAz));
    this.lightning = 0;
    this._nextBolt = 8 + Math.random() * 14;
    // Luces de las bengalas: solo de noche (añadirlas recompila los materiales una vez).
    if (look.night && !this._lights.length) {
      for (let i = 0; i < FLARE_POOL; i++) {
        const l = new THREE.PointLight(0xffd6a0, 0, 0, 2);
        l.name = 'FlareLight';
        this.ctx.scene.add(l);
        this._lights.push(l);
      }
    } else if (!look.night && this._lights.length) {
      for (const l of this._lights) l.removeFromParent();
      this._lights.length = 0;
    }
    this._clearFlares();
    this.ctx.state.envVisAt = look.aiVis ? (p) => this.visibleRange(p) : null;
  }

  /** Distancia máxima a la que la IA distingue a alguien en `pos`. */
  visibleRange(pos) {
    let r = this.look.aiVis || 1e9;
    if (this.look.night) {
      for (const f of this.flares) {
        const dx = f.pos.x - pos.x, dz = f.pos.z - pos.z;
        if (dx * dx + dz * dz < FLARE_LIT_R * FLARE_LIT_R) { r = Math.max(r, this.look.weather === 'fog' ? 110 : 230); break; }
      }
    }
    return r;
  }

  // ───────────────────────── Bengalas
  _clearFlares() {
    for (const f of this.flares) f.sprite.removeFromParent();
    for (const l of this._lights) l.intensity = 0;
    this.flares.length = 0;
    this._slot = -1;
  }

  _spawnFlare(k) {
    const game = this.ctx.systems.game;
    const flags = game?.flags || game?.getFlags?.() || [];
    if (!flags.length) return;
    const r = mulberry32(((this.seed | 0) * 31 + k * 7919) >>> 0);
    const f = flags[Math.floor(r() * flags.length) % flags.length];
    const fp = f.position || f;
    const pos = new THREE.Vector3(fp.x + (r() - 0.5) * 70, (fp.y || 0) + 80 + r() * 25, fp.z + (r() - 0.5) * 70);
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this._glow, color: new THREE.Color(9, 6.5, 3.6), blending: THREE.AdditiveBlending, depthWrite: false, fog: false, transparent: true }));
    sprite.scale.setScalar(5);
    sprite.position.copy(pos);
    sprite.renderOrder = 30;
    this.ctx.scene.add(sprite);
    if (this.flares.length >= MAX_FLARES) { const old = this.flares.shift(); old.sprite.removeFromParent(); old.sprite.material.dispose(); }
    const fl = { pos, sprite, age: 0, lit: 0, phase: r() * 10, drift: new THREE.Vector2((r() - 0.5) * 1.2, (r() - 0.5) * 1.2) };
    this.flares.push(fl);
    this.ctx.bus.emit('env:flare', { position: pos.clone() });
  }

  _updateFlares(dt) {
    const game = this.ctx.systems.game;
    const playing = game?.matchActive && (this.ctx.state.mode === 'playing' || this.ctx.state.mode === 'paused');
    if (this.look.night && playing) {
      const t = game.matchTime || 0;
      const slot = Math.floor((t + 4) / FLARE_SLOT);
      if (slot !== this._slot) {
        if (this._slot >= 0 || t < 8) this._spawnFlare(slot);
        this._slot = slot;
      }
    }
    for (let i = this.flares.length - 1; i >= 0; i--) {
      const f = this.flares[i];
      f.age += dt;
      if (f.age > FLARE_LIFE || !this.look.night) {
        f.sprite.removeFromParent(); f.sprite.material.dispose();
        this.flares.splice(i, 1);
        continue;
      }
      f.pos.y -= dt * 2.6;
      f.pos.x += f.drift.x * dt; f.pos.z += f.drift.y * dt;
      f.sprite.position.copy(f.pos);
      const life = Math.min(1, f.age / 0.8) * (1 - THREE.MathUtils.smoothstep(f.age, FLARE_LIFE - 4, FLARE_LIFE));
      const flick = 0.82 + 0.1 * Math.sin(f.age * 23 + f.phase) + 0.08 * Math.sin(f.age * 37.7 + f.phase * 2);
      f.sprite.scale.setScalar(4 + 1.5 * flick);
      f.sprite.material.opacity = life;
      f.lit = life * flick;
    }
    this._assignFlareLights();
  }

  /** Las pocas luces reales van a las bengalas que más iluminan alrededor de la cámara. */
  _assignFlareLights() {
    const L = this._lights;
    if (!L.length) return;
    const cam = this.ctx.camera.position;
    const fl = this.flares;
    for (const f of fl) {
      const dx = f.pos.x - cam.x, dz = f.pos.z - cam.z, dy = f.pos.y - cam.y;
      f.score = f.lit / (dx * dx + dz * dz + dy * dy + 400);
    }
    const used = new Set();
    for (const l of L) {
      let best = null;
      for (const f of fl) if (!used.has(f) && (!best || f.score > best.score)) best = f;
      if (best) { used.add(best); l.position.copy(best.pos); l.intensity = FLARE_INTENSITY * best.lit; }
      else l.intensity = 0;
    }
  }

  // ───────────────────────── Bucle
  update(dt, time) {
    const cam = this.render.shared.cameraPosition;
    const look = this.look;
    if (this.rain && this.rain.visible) {
      const u = this.rainMat.uniforms;
      u.uCam.value.copy(cam);
      u.uTime.value = time % 1000;
      const indoor = this.render._indoor || 0;
      const fc = this.render.shared.fogColor;
      const l = 0.2126 * fc.r + 0.7152 * fc.g + 0.0722 * fc.b;
      const k = 2.3 + this.lightning * 6;
      u.uColor.value.setRGB(l * k + 0.03, l * k + 0.035, l * k + 0.045);
      u.uOpacity.value = 0.5 * (1 - 0.85 * indoor);
    }
    if (this.stars.visible) this.stars.position.copy(cam), this.stars.scale.setScalar(1200), this.stars.updateMatrix();
    if (this.moon.visible) {
      this.moon.position.copy(cam).addScaledVector(this._moonDir, 1100);
      this.moon.scale.setScalar(26);
      this.moon.lookAt(cam);
    }
    // Relámpagos (solo con lluvia)
    if (look.rain) {
      this._nextBolt -= dt;
      if (this._nextBolt <= 0) {
        this._nextBolt = 14 + Math.random() * 26;
        this._bolt();
      }
    }
    if (this.lightning > 0) {
      this._boltT += dt;
      const t = this._boltT;
      // dos o tres parpadeos rápidos
      const f = Math.max(0, 1 - t / 0.5) * (t < 0.07 ? 1 : t < 0.12 ? 0.25 : t < 0.2 ? 0.9 : 0.5);
      this.lightning = t > 0.55 ? 0 : f;
    }
    this._updateFlares(dt);
  }

  _bolt() {
    this.lightning = 1;
    this._boltT = 0;
    const audio = this.ctx.systems.audio;
    if (!audio?.play || this.ctx.state.mode !== 'playing') return;
    const cam = this.render.shared.cameraPosition;
    const d = 500 + Math.random() * 1500;
    const a = Math.random() * Math.PI * 2;
    const pos = { x: cam.x + Math.cos(a) * d, y: cam.y + 120, z: cam.z + Math.sin(a) * d };
    setTimeout(() => {
      try { audio.play('explosion', { position: pos, size: 'large', volume: 0.75, priority: 1, occlusion: false }); } catch { /* */ }
    }, Math.min(4000, (d / 343) * 1000 * 0.5));
  }
}
