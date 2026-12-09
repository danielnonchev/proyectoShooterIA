// Agente 1 — Render y post-procesado.
// Cielo físico + PMREM, niebla, sol con sombra que sigue a la cámara (ajustada a texel), viewmodel en
// escena aparte y cadena de post-procesado cinematográfica. API pública: ver ARCHITECTURE.md §6.1.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { SkyModel } from './SkyModel.js';
import { WorldPass } from './passes/WorldPass.js';
import { DOFPass } from './passes/DOFPass.js';
import { MotionBlurPass } from './passes/MotionBlurPass.js';
import { ViewModelPass } from './passes/ViewModelPass.js';
import { GradingPass } from './passes/GradingPass.js';
import { Environment, computeLook } from './Environment.js';

// Sol de tarde: bajo y por el oeste-suroeste (lateral para los dos equipos).
const SUN_ELEVATION = 27;
const SUN_AZIMUTH = 292;

const LIGHTING = {
  exposure: 0.62,
  sunIntensity: 9.0,
  envIntensity: 0.8,
  hemiIntensity: 0.22,
  bloomStrength: 0.42,
  bloomRadius: 0.45,
  bloomThreshold: 1.8,   // HDR lineal (antes de la exposición): solo fogonazos, explosiones y sol
  adaptIndoor: 0.6,      // adaptación ocular: +60 % de exposición bajo techo y a la sombra
  adaptShade: 0.12,      // +12 % a la sombra al aire libre
  cloudShadow: 0.28,     // oscurecimiento máximo bajo la sombra de una nube
};

const UP = new THREE.Vector3(0, 1, 0);

const POST_EFFECTS = ['damageVignette', 'suppression', 'flash', 'underwater', 'shock', 'lensDirt'];

export default class RenderSystem {
  constructor(ctx) {
    this.ctx = ctx;

    this.sky = null;
    this.sun = new THREE.DirectionalLight(0xffffff, LIGHTING.sunIntensity);
    this.sun.name = 'Sun';
    this.sunDirection = new THREE.Vector3(0, 1, 0);
    this.sunColor = new THREE.Color(1, 1, 1);
    this.hemiLight = new THREE.HemisphereLight(0xbfd0e6, 0x5a4c3a, LIGHTING.hemiIntensity);
    this.exposure = LIGHTING.exposure;
    this.look = computeLook('day', 'clear');   // hora y clima actuales (ver Environment.js)
    this.env = null;

    // Viewmodel: escena propia dibujada encima del mundo.
    this.viewModelScene = new THREE.Scene();
    this.viewModelScene.name = 'ViewModelScene';
    this.viewModelCamera = new THREE.PerspectiveCamera(75, 1, 0.01, 100);
    this.viewModelRoot = new THREE.Group();
    this.viewModelRoot.name = 'ViewModelRoot';
    this._bindViewModelRoot();
    this.viewModelFov = null; // null = el mismo FOV que la cámara principal
    this.viewModelSun = new THREE.DirectionalLight(0xffffff, LIGHTING.sunIntensity);
    this.viewModelHemi = new THREE.HemisphereLight(0xbfd0e6, 0x5a4c3a, LIGHTING.hemiIntensity);
    this.viewModelShadow = 1;     // 1 = al sol, ~0.25 = cámara en sombra (raycast hacia el sol)
    this._vmShadowTarget = 1;
    this.autoExposure = true;     // adaptación ocular (interiores más claros, exteriores sin cambios)
    this._indoor = 0;             // 0 = exterior al sol, 1 = interior
    this._indoorTarget = 0;
    this._envBaseIntensity = LIGHTING.envIntensity;

    this.environment = null;      // textura PMREM
    this._envRT = null;
    this._pmrem = null;

    this.composer = null;
    this.passes = {};
    this.post = { damageVignette: 0, suppression: 0, flash: 0, underwater: 0, shock: 0, lensDirt: 0 };
    this._postTarget = { damageVignette: 0, suppression: 0, flash: 0, underwater: 0, shock: 0, lensDirt: 0 };
    this.dof = { enabled: false, focusDistance: 0, aperture: 0.6, strength: 0 };

    // Estado compartido con los pases (referencias estables, sin allocations por frame).
    this.shared = {
      time: 0,
      dt: 1 / 60,
      sunDirection: this.sunDirection,
      sunColorVec: this.sunColor,
      sunUv: new THREE.Vector2(0.5, 0.5),
      sunVisibility: 0,
      raysIntensity: 0.9,
      cameraPosition: new THREE.Vector3(),
      fogColor: new THREE.Color(),
      fogColorVec: null,
      horizonTexture: null,
      fogDensity: 0.004,
      heightFogDensity: 0.0032,
      fogBaseHeight: 0,
      drawDistance: 500,
      depthTexture: null,
      cloudCover: 0.4,
      cloudShadow: LIGHTING.cloudShadow,
      cloudWind: new THREE.Vector2(0.006, 0.0022),
      post: this.post,
      dof: this.dof,
    };
    this.shared.fogColorVec = this.shared.fogColor;

    // Temporales.
    this._v1 = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
    this._q = new THREE.Quaternion();
    this._s = new THREE.Vector3();
    this._size = new THREE.Vector2();
    this._lightX = new THREE.Vector3();
    this._lightY = new THREE.Vector3();
    this._shadowCenter = new THREE.Vector3();
    this._rayOpts = { entities: false };
    this._rayUpOpts = { entities: false, terrain: false };
    this._frame = 0;
    this._shadowHalf = 60;
    this._unsubs = [];
    this._vmFov = -1;
    this._vmAspect = -1;
  }

  async init() {
    const { renderer, scene, camera, bus } = this.ctx;

    // Renderer: HDR -> ACES Filmic en el OutputPass, salida sRGB.
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = this.exposure;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    // Cielo.
    this.sky = new SkyModel();
    this.sky.setSun(SUN_ELEVATION, SUN_AZIMUTH);
    scene.add(this.sky.mesh);
    scene.background = null;
    this.shared.horizonTexture = this.sky.horizonTexture;
    this.shared.cloudCover = this.sky.params.cloudCover;
    this.shared.cloudWind.fromArray(this.sky.params.cloudWind);

    // Luces.
    this.sun.castShadow = true;
    this.sun.shadow.camera.near = 0.5;
    scene.add(this.sun, this.sun.target);
    scene.add(this.hemiLight);

    // Viewmodel.
    this.viewModelScene.add(this.viewModelRoot);
    this.viewModelScene.add(this.viewModelSun, this.viewModelSun.target);
    this.viewModelScene.add(this.viewModelHemi);
    this.viewModelSun.castShadow = false;
    // Si otro código (stub antiguo) lo colgó de la cámara, lo recolocamos.
    if (this.viewModelRoot.parent !== this.viewModelScene) this.viewModelScene.add(this.viewModelRoot);

    // Entorno, niebla y colores.
    this._pmrem = new THREE.PMREMGenerator(renderer);
    this._applySun();
    this.env = new Environment(this.ctx, this);

    this._applyQuality();
    this._buildComposer();

    this._unsubs.push(
      bus.on('resize', () => this._onResize()),
      bus.on('config:changed', (e) => this._onConfigChanged(e)),
      bus.on('player:ads', (e) => this._onADS(e)),
      bus.on('game:ready', () => this._sampleTerrainHeight()),
      bus.on('game:matchStart', () => this._sampleTerrainHeight()),
    );
  }

  // ---------------------------------------------------------------- API pública

  /** Dibuja el frame completo (post-procesado incluido). */
  render(dt, elapsed) {
    const { camera, scene } = this.ctx;
    this._frame++;
    this.shared.time = elapsed || 0;
    this.shared.dt = dt || 1 / 60;

    camera.updateMatrixWorld();
    this.shared.cameraPosition.setFromMatrixPosition(camera.matrixWorld);

    // El cielo sigue a la cámara y sus nubes se desplazan con el viento.
    this.sky.mesh.position.copy(this.shared.cameraPosition);
    this.sky.update(this.shared.time);

    if (this.env) this._updateEnvironment(dt || 0, this.shared.time);
    this._updateShadow();
    if (this._shadowEvery > 1 && this._frame % this._shadowEvery === 0) this.ctx.renderer.shadowMap.needsUpdate = true;
    this._updateSunScreen();
    this._updatePostEffects(dt || 0);
    this._updateViewModel(dt || 0);

    if (this.composer) {
      this.composer.render(dt);
    } else {
      this.ctx.renderer.render(scene, camera);
    }
  }

  /** Por compatibilidad: el bucle principal no llama a update() de render. */
  update() {}

  /** DOF de la mira: {enabled, focusDistance (m, <=0 = autoenfoque al centro), aperture (0..1)}. */
  setDOF({ enabled, focusDistance, aperture } = {}) {
    if (enabled !== undefined) this.dof.enabled = !!enabled;
    if (focusDistance !== undefined) this.dof.focusDistance = Number(focusDistance) || 0;
    if (aperture !== undefined) this.dof.aperture = THREE.MathUtils.clamp(Number(aperture) || 0, 0, 1);
  }

  /**
   * Efectos de pantalla: 'damageVignette' 0..1, 'suppression' 0..1 (desenfoque y desaturación),
   * 'flash' 0..1 (destello; se desvanece solo), 'underwater' (sin uso).
   * damageVignette y suppression son niveles: se interpolan suavemente hacia el último valor recibido.
   */
  setPostEffect(name, value) {
    if (!POST_EFFECTS.includes(name)) return;
    const v = THREE.MathUtils.clamp(Number(value) || 0, 0, 1);
    if (name === 'shock' || name === 'lensDirt') {
      // Aturdimiento y tierra en la lente: se acumulan y se desvanecen solos.
      this.post[name] = Math.max(this.post[name], v);
    } else if (name === 'flash') {
      this._postTarget.flash = Math.max(this._postTarget.flash, v);
      this.post.flash = Math.max(this.post.flash, v);
    } else {
      this._postTarget[name] = v;
    }
  }

  /** Textura PMREM del cielo (también en scene.environment). */
  getEnvironment() {
    return this.environment;
  }

  /**
   * Hora del día y clima: {time: 'day'|'dusk'|'night', weather: 'clear'|'rain'|'fog'}.
   * Recoloca el sol (o la luna), regenera el cielo/entorno y ajusta niebla, exposición y gradación.
   */
  setEnvironment({ time = 'day', weather = 'clear' } = {}, seed) {
    const look = computeLook(time, weather);
    this.look = look;
    const sky = this.sky;
    for (const m of [sky.mesh.material, sky.envMesh.material]) m.uniforms.turbidity.value = look.turbidity;
    sky.params.turbidity = look.turbidity;
    sky.setCloudCover(look.cloud);
    this.shared.cloudCover = look.cloud;
    sky.setSun(look.skyElev, look.skyAz);
    this.exposure = LIGHTING.exposure * look.exposureMul;
    this._applySun();
    this._applyQuality();
    this.env?.apply(look, seed);
    this.ctx.bus.emit('env:changed', { time, weather, look });
  }

  /** Extra: cambia la posición del sol (regenera entorno, niebla y luces). */
  setSunAngles(elevationDeg, azimuthDeg) {
    this.sky.setSun(elevationDeg, azimuthDeg);
    this._applySun();
  }

  /** Extra: exposición global base (la adaptación ocular se aplica encima). */
  setExposure(v) {
    this.exposure = v;
    this.ctx.renderer.toneMappingExposure = v;
  }

  /** Extra: cobertura de nubes 0..1 (cielo, sombras de nubes y entorno). */
  setCloudCover(v) {
    const c = THREE.MathUtils.clamp(Number(v) || 0, 0, 1);
    this.sky.setCloudCover(c);
    this.shared.cloudCover = c;
    this._applySun();
  }

  /** Extra: color de la niebla (lineal). */
  getFogColor() {
    return this.shared.fogColor;
  }

  // ---------------------------------------------------------------- Sol, entorno y niebla

  _applySun() {
    const { scene } = this.ctx;
    const sky = this.sky;
    const look = this.look;
    this.sunDirection.copy(sky.sunDirection);
    this.sunColor.copy(sky.sunColor);
    if (look.night) {
      // De noche la luz direccional es la luna (fría y alta); el cielo de Preetham queda casi negro.
      this.sunDirection.setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - look.moonElev), THREE.MathUtils.degToRad(look.moonAz));
    }
    if (look.sunTint) this.sunColor.setRGB(look.sunTint[0], look.sunTint[1], look.sunTint[2]);

    this.sun.color.copy(this.sunColor);
    this.sun.intensity = LIGHTING.sunIntensity * look.sunMul;
    this.viewModelSun.color.copy(this.sunColor);
    this.viewModelSun.position.copy(this.sunDirection).multiplyScalar(10);
    this.viewModelSun.target.position.set(0, 0, 0);
    this.viewModelSun.target.updateMatrixWorld();

    // Relleno hemisférico: cielo (cenit normalizado) y suelo.
    const z = sky.zenithColor;
    const zl = Math.max(z.r, z.g, z.b) || 1;
    this.hemiLight.color.setRGB(z.r / zl, z.g / zl, z.b / zl);
    const g = sky.groundColor;
    const gl = Math.max(g.r, g.g, g.b) || 1;
    this.hemiLight.groundColor.setRGB(g.r / gl, g.g / gl, g.b / gl).multiplyScalar(0.6);
    if (look.hemiSky) this.hemiLight.color.fromArray(look.hemiSky);
    if (look.hemiGround) this.hemiLight.groundColor.fromArray(look.hemiGround);
    if (look.weather !== 'clear') {
      // Cielo cubierto: relleno más gris.
      const c = this.hemiLight.color, l = (c.r + c.g + c.b) / 3;
      c.setRGB(c.r * 0.4 + l * 0.6, c.g * 0.4 + l * 0.6, c.b * 0.4 + l * 0.6);
    }
    this.hemiLight.intensity = LIGHTING.hemiIntensity * look.hemiMul;
    this.viewModelHemi.intensity = this.hemiLight.intensity;
    this.viewModelHemi.color.copy(this.hemiLight.color);
    this.viewModelHemi.groundColor.copy(this.hemiLight.groundColor);

    // Entorno PMREM.
    const rt = sky.generateEnvironment(this._pmrem);
    if (this._envRT) this._envRT.dispose();
    this._envRT = rt;
    this.environment = rt.texture;
    scene.environment = this.environment;
    this._envBaseIntensity = LIGHTING.envIntensity * look.envMul;
    scene.environmentIntensity = this._envBaseIntensity;
    this.viewModelScene.environment = this.environment;
    this.viewModelScene.environmentIntensity = this._envBaseIntensity;

    // Niebla del color del horizonte.
    this.shared.fogColor.copy(sky.fogColor);
    if (look.weather !== 'clear') {
      const fc = this.shared.fogColor, l = 0.2126 * fc.r + 0.7152 * fc.g + 0.0722 * fc.b;
      const k = look.weather === 'fog' ? 0.7 : 0.55;
      fc.setRGB(fc.r + (l - fc.r) * k, fc.g + (l - fc.g) * k, fc.b + (l - fc.b) * k);
    }
    if (look.fogMin) {
      const fc = this.shared.fogColor;
      fc.setRGB(Math.max(fc.r, look.fogMin[0]), Math.max(fc.g, look.fogMin[1]), Math.max(fc.b, look.fogMin[2]));
    }
    this.shared.raysIntensity = look.rays;
    if (!scene.fog || !scene.fog.isFogExp2) scene.fog = new THREE.FogExp2(this.shared.fogColor.getHex(), 0.003);
    scene.fog.color.copy(this.shared.fogColor);
    this.ctx.renderer.setClearColor(this.shared.fogColor, 1);
    this._computeLightBasis();
  }

  /** Clima dinámico: lluvia, bengalas, relámpagos y gradación de color por hora/clima. */
  _updateEnvironment(dt, time) {
    this.env.update(dt, time);
    const look = this.look;
    const bolt = this.env.lightning;
    const hemi = LIGHTING.hemiIntensity * look.hemiMul + bolt * (look.night ? 2.2 : 1.6);
    this.hemiLight.intensity = hemi;
    this.viewModelHemi.intensity = hemi * (look.night ? 0.6 : 1);
    this.ctx.scene.environmentIntensity = this._envBaseIntensity * (1 + bolt * 2.5);
    const g = this.passes.grading;
    if (g) {
      g.uniforms.saturation.value = look.saturation;
      g.uniforms.contrast.value = look.contrast;
      g.uniforms.shadowTint.value.fromArray(look.shadowTint);
      g.uniforms.highlightTint.value.fromArray(look.highlightTint);
    }
  }

  _computeLightBasis() {
    // Misma base que usa three para la cámara de sombra (lookAt con up = +Y).
    const up = this._v1.set(0, 1, 0);
    if (Math.abs(this.sunDirection.y) > 0.999) up.set(0, 0, 1);
    this._lightX.crossVectors(up, this.sunDirection).normalize();
    this._lightY.crossVectors(this.sunDirection, this._lightX).normalize();
  }

  _applyQuality() {
    const p = this.ctx.config.preset;
    const { scene } = this.ctx;
    const draw = p.drawDistance || 500;
    this.shared.drawDistance = draw;
    // FogExp2 casi opaca a drawDistance. Con niebla volumétrica parte de la bruma la aporta el post.
    let density = (p.volumetricFog ? 1.6 : 1.9) / draw;
    // Clima: visibilidad absoluta (igual en todas las calidades) si es menor que la distancia de dibujo.
    const vis = this.look?.fogVis || 0;
    if (vis) density = Math.max(density, 2.6 / vis);
    this.shared.fogDensity = density;
    if (scene.fog && scene.fog.isFogExp2) scene.fog.density = density;
    // Bruma baja: con cielo despejado el aire es más limpio de cerca (la lejanía la sigue tapando FogExp2).
    const clear = !this.look || this.look.weather === 'clear';
    this.shared.heightFogDensity = (clear ? 0.0017 : 0.0032) * (this.look?.heightFogMul || 1);

    // Sombras. En baja: filtro PCF simple (4 muestras en vez de 16) y mapa actualizado cada N frames.
    const sun = this.sun;
    sun.castShadow = p.shadows !== false;
    const sm = this.ctx.renderer.shadowMap;
    const type = p.softShadows === false ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    if (sm.type !== type) { sm.type = type; sm.needsUpdate = true; }
    this._shadowEvery = Math.max(1, p.shadowEvery || 1);
    sm.autoUpdate = this._shadowEvery === 1;
    sm.needsUpdate = true;
    const size = p.shadowMapSize || 2048;
    if (sun.shadow.mapSize.x !== size) {
      sun.shadow.mapSize.set(size, size);
      if (sun.shadow.map) {
        sun.shadow.map.dispose();
        sun.shadow.map = null;
      }
    }
    const dist = p.shadowDistance || 100;
    const half = dist * 0.6;
    this._shadowHalf = half;
    const cam = sun.shadow.camera;
    cam.left = -half;
    cam.right = half;
    cam.top = half;
    cam.bottom = -half;
    this._shadowLightDistance = half * 1.5 + 80;
    cam.near = 0.5;
    cam.far = this._shadowLightDistance + half * 3.5;
    cam.updateProjectionMatrix();
    const texel = (2 * half) / size;
    this._shadowTexel = texel;
    sun.shadow.normalBias = texel * 1.4;
    sun.shadow.bias = -0.04 / (cam.far - cam.near);
    sun.shadow.radius = 1;
    sun.shadow.needsUpdate = true;
  }

  _updateShadow() {
    const sun = this.sun;
    const cam = this.ctx.camera;
    const p = this.ctx.config.preset;
    const camPos = this.shared.cameraPosition;
    const e = cam.matrixWorld.elements;
    // Adelanto horizontal de la cámara: la sombra cubre más por delante que por detrás.
    let fx = -e[8];
    let fz = -e[10];
    const fl = Math.hypot(fx, fz);
    if (fl > 1e-4) { fx /= fl; fz /= fl; } else { fx = 0; fz = 0; }
    const offset = (p.shadowDistance || 100) * 0.3;
    const c = this._shadowCenter.set(camPos.x + fx * offset, camPos.y - 1.5, camPos.z + fz * offset);

    // Ajuste a texel en el espacio de la luz: evita el parpadeo de los bordes al moverse.
    const texel = this._shadowTexel;
    const X = this._lightX;
    const Y = this._lightY;
    const Z = this.sunDirection;
    let lx = c.dot(X);
    let ly = c.dot(Y);
    const lz = c.dot(Z);
    lx = Math.round(lx / texel) * texel;
    ly = Math.round(ly / texel) * texel;
    c.set(0, 0, 0).addScaledVector(X, lx).addScaledVector(Y, ly).addScaledVector(Z, lz);

    sun.target.position.copy(c);
    sun.position.copy(c).addScaledVector(Z, this._shadowLightDistance);
    sun.target.updateMatrixWorld();
    sun.updateMatrixWorld();
  }

  _updateSunScreen() {
    const cam = this.ctx.camera;
    const v = this._v1.copy(this.sunDirection).transformDirection(cam.matrixWorldInverse);
    const facing = -v.z;
    let vis = 0;
    if (facing > 0.02) {
      const p = this._v2.copy(this.shared.cameraPosition).addScaledVector(this.sunDirection, 1000).project(cam);
      const u = p.x * 0.5 + 0.5;
      const w = p.y * 0.5 + 0.5;
      this.shared.sunUv.set(u, w);
      const edge = Math.max(Math.abs(u - 0.5), Math.abs(w - 0.5));
      vis = THREE.MathUtils.smoothstep(facing, 0.02, 0.25) * (1 - THREE.MathUtils.smoothstep(edge, 0.55, 0.9));
    }
    this.shared.sunVisibility = vis * (this.look ? this.look.flare : 1);
  }

  _updatePostEffects(dt) {
    const post = this.post;
    const tgt = this._postTarget;
    const k = Math.min(1, dt * 8);
    post.damageVignette += (tgt.damageVignette - post.damageVignette) * k;
    post.suppression += (tgt.suppression - post.suppression) * Math.min(1, dt * 6);
    post.underwater = tgt.underwater;
    // El destello se desvanece solo.
    tgt.flash = Math.max(0, tgt.flash - dt * 1.8);
    post.flash = Math.max(tgt.flash, post.flash - dt * 2.4);
    if (post.flash < 0.001) post.flash = 0;
    post.shock = Math.max(0, post.shock - dt * 0.2);
    post.lensDirt = Math.max(0, post.lensDirt - dt * 0.05);

    // DOF: interpolación suave de la intensidad.
    const want = this.dof.enabled && this.ctx.config.preset.dof ? 1 : 0;
    this.dof.strength += (want - this.dof.strength) * Math.min(1, dt * 7);
    if (this.dof.strength < 0.002 && want === 0) this.dof.strength = 0;
    if (this.passes.dof) this.passes.dof.enabled = this.dof.strength > 0;
  }

  _updateViewModel(dt) {
    const cam = this.ctx.camera;
    const vmCam = this.viewModelCamera;
    cam.matrixWorld.decompose(this._v1, this._q, this._s);
    vmCam.position.copy(this._v1);
    vmCam.quaternion.copy(this._q);
    this.viewModelRoot.updateMatrix();
    const fov = this.viewModelFov || cam.fov;
    if (fov !== this._vmFov || cam.aspect !== this._vmAspect) {
      vmCam.fov = fov;
      vmCam.aspect = cam.aspect;
      vmCam.updateProjectionMatrix();
      this._vmFov = fov;
      this._vmAspect = cam.aspect;
    }
    vmCam.updateMatrixWorld();

    // ¿Está la cámara a la sombra? Un raycast barato hacia el sol cada pocos frames.
    const physics = this.ctx.physics;
    if (this._frame % 6 === 0 && physics && typeof physics.raycast === 'function') {
      try {
        const pos = this.shared.cameraPosition;
        const hit = physics.raycast(pos, this.sunDirection, 250, this._rayOpts);
        this._vmShadowTarget = hit ? 0.22 : 1;
        // ¿Hay techo encima? (solo estáticos: edificios, casetas...)
        const roof = this.ctx.state.mode === 'playing' ? physics.raycast(pos, UP, 30, this._rayUpOpts) : null;
        this._indoorTarget = roof ? (hit ? 1 : 0.55) : 0;
      } catch {
        this._vmShadowTarget = 1;
        this._indoorTarget = 0;
      }
    }
    this.viewModelShadow += (this._vmShadowTarget - this.viewModelShadow) * Math.min(1, dt * 6);
    this.viewModelSun.intensity = this.sun.intensity * this.viewModelShadow;
    // Bajo techo el entorno (cielo) también llega atenuado al arma.
    this.viewModelScene.environmentIntensity = this._envBaseIntensity * (1 - 0.45 * this._indoor);

    // Adaptación ocular: el ojo se acostumbra a la penumbra (lento) y al sol (más rápido).
    const it = this._indoorTarget;
    const rate = it > this._indoor ? 0.9 : 2.2;
    this._indoor += (it - this._indoor) * Math.min(1, dt * rate);
    const shade = 1 - this.viewModelShadow;
    const k = this.autoExposure
      ? 1 + LIGHTING.adaptIndoor * this._indoor + LIGHTING.adaptShade * shade * (1 - this._indoor)
      : 1;
    this.ctx.renderer.toneMappingExposure = this.exposure * k;
  }

  /**
   * viewModelRoot vive en la escena del viewmodel pero su transformación es SIEMPRE la de la cámara:
   * se sincroniza en updateMatrix(), así que getWorldPosition()/localToWorld() de sus hijos (boca del
   * cañón, eyección de casquillos) dan coordenadas de mundo correctas en cualquier momento del frame,
   * aunque Weapons se actualice antes que render().
   */
  _bindViewModelRoot() {
    const root = this.viewModelRoot;
    const cam = this.ctx.camera;
    const baseUpdate = THREE.Object3D.prototype.updateMatrix;
    root.matrixAutoUpdate = true;
    root.updateMatrix = function updateMatrixFromCamera() {
      if (cam) {
        cam.updateWorldMatrix(true, false);
        cam.matrixWorld.decompose(this.position, this.quaternion, this.scale);
      }
      baseUpdate.call(this);
    };
  }

  _sampleTerrainHeight() {
    // Altura base de la niebla: media del terreno en una rejilla gruesa.
    const physics = this.ctx.physics;
    if (!physics || typeof physics.getHeightAt !== 'function') return;
    const half = (this.ctx.config.mapSize || 400) / 2;
    const b = this.ctx.systems.world?.getBounds?.() || { minX: -half, maxX: half, minZ: -half, maxZ: half };
    let sum = 0;
    let n = 0;
    let min = Infinity;
    for (let i = 0; i <= 8; i++) {
      for (let j = 0; j <= 8; j++) {
        const x = b.minX + (i / 8) * (b.maxX - b.minX);
        const z = b.minZ + (j / 8) * (b.maxZ - b.minZ);
        const h = physics.getHeightAt(x, z);
        if (Number.isFinite(h)) { sum += h; n++; min = Math.min(min, h); }
      }
    }
    if (n > 0) this.shared.fogBaseHeight = (sum / n) * 0.5 + min * 0.5;
  }

  // ---------------------------------------------------------------- Post-procesado

  _buildComposer() {
    const { renderer, scene, camera } = this.ctx;
    const p = this.ctx.config.preset;
    this._disposeComposer();

    renderer.getSize(this._size);
    const pr = renderer.getPixelRatio();
    const w = Math.max(1, this._size.x);
    const h = Math.max(1, this._size.y);

    const rt = new THREE.WebGLRenderTarget(Math.round(w * pr), Math.round(h * pr), {
      type: THREE.HalfFloatType,
      depthBuffer: true,
      stencilBuffer: false,
    });
    rt.texture.name = 'Render.composer';
    const composer = new EffectComposer(renderer, rt);

    const needDepth = !!(p.ssao || p.volumetricFog || p.dof || p.motionBlur);
    const highEnd = !!p.ssao;

    const world = new WorldPass(scene, camera, this.shared, {
      depth: needDepth,
      ao: p.ssao,
      fog: p.volumetricFog,
      rays: p.volumetricFog,
      raySteps: p.raySteps || (highEnd ? 40 : 24),
      aoSamples: p.aoSamples || 12,
      cloudShadows: !!p.volumetricFog,
    });
    this.shared.depthTexture = world.depthTexture;
    composer.addPass(world);
    this.passes = { world };

    if (p.dof && needDepth) {
      const dof = new DOFPass(camera, this.shared, 32);
      dof.enabled = this.dof.strength > 0;
      composer.addPass(dof);
      this.passes.dof = dof;
    }

    if (p.motionBlur && needDepth) {
      const mb = new MotionBlurPass(camera, this.shared, 10);
      composer.addPass(mb);
      this.passes.motionBlur = mb;
    }

    const vm = new ViewModelPass(this.viewModelScene, this.viewModelCamera, this.viewModelRoot);
    composer.addPass(vm);
    this.passes.viewModel = vm;

    if (p.bloom) {
      const bloom = new UnrealBloomPass(
        new THREE.Vector2(w * pr, h * pr),
        LIGHTING.bloomStrength,
        LIGHTING.bloomRadius,
        LIGHTING.bloomThreshold,
      );
      bloom.highPassUniforms.smoothWidth.value = 0.6;
      composer.addPass(bloom);
      this.passes.bloom = bloom;
    }

    const grading = new GradingPass(this.shared, { flare: needDepth });
    if (!needDepth) {
      // Calidad baja: sin aberración ni grano para ahorrar.
      grading.uniforms.chroma.value = 0.0;
    }
    composer.addPass(grading);
    this.passes.grading = grading;

    const output = new OutputPass();
    composer.addPass(output);
    this.passes.output = output;

    if (p.smaa) {
      const smaa = new SMAAPass(Math.round(w * pr), Math.round(h * pr));
      composer.addPass(smaa);
      this.passes.smaa = smaa;
    }

    composer.setPixelRatio(pr);
    composer.setSize(w, h);
    this.composer = composer;
  }

  _disposeComposer() {
    if (!this.composer) return;
    for (const pass of this.composer.passes) {
      try { pass.dispose?.(); } catch { /* ignorar */ }
    }
    this.composer.dispose();
    this.composer = null;
    this.passes = {};
    this.shared.depthTexture = null;
  }

  // ---------------------------------------------------------------- Eventos

  _onResize() {
    if (!this.composer) return;
    const { renderer } = this.ctx;
    renderer.getSize(this._size);
    this.composer.setPixelRatio(renderer.getPixelRatio());
    this.composer.setSize(Math.max(1, this._size.x), Math.max(1, this._size.y));
  }

  _onConfigChanged(e) {
    if (!e || e.key !== 'quality') return;
    this._applyQuality();
    this._buildComposer();
  }

  _onADS(e) {
    if (!e) return;
    const active = !!e.active && !e.scope;
    // Con aumentos grandes el DOF se nota menos; apertura algo menor.
    const zoom = Number(e.zoom) || 1;
    this.setDOF({ enabled: active, focusDistance: 0, aperture: zoom > 2 ? 0.35 : 0.55 });
  }

  dispose() {
    for (const off of this._unsubs) off();
    this._unsubs.length = 0;
    this._disposeComposer();
    this._envRT?.dispose();
    this._pmrem?.dispose();
    this.sky?.dispose();
  }
}
