// Pase del mundo: dibuja la escena y, si la calidad lo pide, hace en un solo pase de composición:
//  - GTAO a media resolución (reconstruye normales desde la profundidad, sin re-renderizar la escena)
//    + desenfoque bilateral separable,
//  - niebla atmosférica: re-tinte direccional de la FogExp2 de los materiales con el color real del
//    horizonte, niebla de altura analítica con dispersión hacia el sol, sombras de nubes en movimiento,
//  - rayos de sol (god rays) en pantalla a media resolución, a partir de la máscara de cielo.
// Si no hace falta profundidad (calidad baja) se comporta como un RenderPass normal.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { GTAOShader, generateMagicSquareNoise } from 'three/addons/shaders/GTAOShader.js';

const FS_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const AO_BLUR_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tAO;
uniform highp sampler2D tDepth;
uniform vec2 stepUv;
uniform float cameraNear;
uniform float cameraFar;
#include <packing>
float vz(vec2 uv) { return -perspectiveDepthToViewZ(textureLod(tDepth, uv, 0.0).x, cameraNear, cameraFar); }
void main() {
  float zc = vz(vUv);
  float sum = 0.0;
  float wsum = 0.0;
  for (int i = -2; i <= 2; i++) {
    vec2 uv = vUv + stepUv * float(i);
    float z = vz(uv);
    float w = exp(-abs(z - zc) / (0.04 * zc + 0.05) * 1.5);
    sum += textureLod(tAO, uv, 0.0).r * w;
    wsum += w;
  }
  gl_FragColor = vec4(vec3(sum / max(wsum, 1e-4)), 1.0);
}`;

const RAYS_FRAG = /* glsl */ `
varying vec2 vUv;
uniform highp sampler2D tDepth;
uniform vec2 sunUv;
uniform float aspect;
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
void main() {
  vec2 delta = (sunUv - vUv) / float(RAY_STEPS);
  vec2 uv = vUv + delta * hash12(gl_FragCoord.xy);
  float acc = 0.0;
  float decay = 1.0;
  for (int i = 0; i < RAY_STEPS; i++) {
    if (uv.x >= 0.0 && uv.x <= 1.0 && uv.y >= 0.0 && uv.y <= 1.0) {
      float sky = step(0.999999, textureLod(tDepth, uv, 0.0).x);
      vec2 d = (uv - sunUv) * vec2(aspect, 1.0);
      acc += sky * exp(-dot(d, d) * 9.0) * decay;
    }
    decay *= 0.965;
    uv += delta;
  }
  gl_FragColor = vec4(vec3(acc / float(RAY_STEPS) * 2.2), 1.0);
}`;

const COMPOSITE_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tColor;
uniform highp sampler2D tDepth;
uniform sampler2D tAO;
uniform sampler2D tRays;
uniform sampler2D tHorizon;
uniform mat4 projInv;
uniform mat4 camWorld;
uniform vec3 camPos;
uniform vec3 sunDir;
uniform vec3 sunColor;
uniform vec3 fogColor;
uniform vec3 hazeTint;
uniform float aoIntensity;
uniform float fogExpDensity;
uniform float hDensity;
uniform float hFalloff;
uniform float hBase;
uniform float maxDist;
uniform float inscatter;
uniform float raysStrength;
uniform float time;
uniform float cloudCover;
uniform float cloudShadow;
uniform vec2 cloudWind;

#ifdef USE_CLOUD_SHADOW
float csHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float csNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(csHash(i), csHash(i + vec2(1.0, 0.0)), u.x),
             mix(csHash(i + vec2(0.0, 1.0)), csHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
// Sombra de nubes: proyecta el punto al plano de nubes siguiendo el sol y muestrea un fbm suave.
float cloudShadowAt(vec3 p) {
  vec2 q = p.xz + sunDir.xz / max(sunDir.y, 0.15) * (650.0 - p.y);
  q = q * (1.0 / 420.0) + cloudWind * time * 1.5;
  float n = 0.5 * csNoise(q);
  q = mat2(1.6, 1.2, -1.2, 1.6) * q;
  n += 0.25 * csNoise(q);
  q = mat2(1.6, 1.2, -1.2, 1.6) * q;
  n += 0.125 * csNoise(q);
  n /= 0.875;
  float t0 = 1.0 - cloudCover;
  return smoothstep(t0, t0 + 0.3, n);
}
#endif

void main() {
  vec4 c = texture2D(tColor, vUv);
  float d = texture2D(tDepth, vUv).x;
  bool sky = d >= 0.999999;

#ifdef USE_AO
  if (!sky) c.rgb *= mix(1.0, texture2D(tAO, vUv).r, aoIntensity);
#endif

#ifdef USE_FOG
  vec4 vp = projInv * vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  vp.xyz /= vp.w;
  vec3 wp = (camWorld * vec4(vp.xyz, 1.0)).xyz;
  vec3 rd = wp - camPos;
  float dist = length(rd);
  rd /= max(dist, 1e-4);
  float az = atan(rd.z, rd.x) * 0.15915494 + 0.5;
  vec3 hz = texture2D(tHorizon, vec2(az, 0.5)).rgb;
  float mu = max(dot(rd, sunDir), 0.0);

  if (!sky) {
    // La FogExp2 de los materiales usa un color constante: lo sustituimos por el del horizonte en esa dirección.
    float fe = fogExpDensity * (-vp.z);
    float f = 1.0 - exp(-fe * fe);
    // Las cumbres lejanas asoman sobre la bruma (mismo factor que el material del terreno: MTN_FOG).
    f *= 1.0 - 0.34 * smoothstep(60.0, 170.0, wp.y);
#ifdef USE_CLOUD_SHADOW
    // Oscurece la superficie (no la bruma) bajo las nubes que pasan.
    c.rgb *= 1.0 - cloudShadow * cloudShadowAt(wp) * (1.0 - f);
#endif
    c.rgb = max(c.rgb + (hz - fogColor) * f, vec3(0.0));
  } else {
    dist = maxDist;
  }

  // Niebla de altura analítica (densidad = hDensity * exp(-hFalloff * (y - hBase))).
  float h = camPos.y - hBase;
  float k = clamp(hFalloff * rd.y * dist, -60.0, 60.0);
  float integ = hDensity * exp(-hFalloff * h) * dist * (abs(k) > 1e-3 ? (1.0 - exp(-k)) / k : 1.0);
  float hf = 1.0 - exp(-max(integ, 0.0));
  if (sky) hf *= 0.6;
  vec3 hcol = hz * hazeTint + sunColor * (pow(mu, 8.0) * 0.6);
  c.rgb = mix(c.rgb, hcol, hf);

  // Dispersión hacia el sol (perspectiva aérea).
  c.rgb += sunColor * (inscatter * pow(mu, 10.0) * (1.0 - exp(-dist * 0.004)) * (sky ? 0.35 : 1.0));
#endif

#ifdef USE_RAYS
  c.rgb += sunColor * (texture2D(tRays, vUv).r * raysStrength);
#endif

  gl_FragColor = c;
}`;

export class WorldPass extends Pass {
  /**
   * @param {THREE.Scene} scene
   * @param {THREE.Camera} camera
   * @param {object} shared  estado compartido por RenderSystem (sol, niebla, etc.)
   * @param {object} opts    { depth, ao, fog, rays, raySteps }
   */
  constructor(scene, camera, shared, opts = {}) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.shared = shared;
    this.useDepth = !!opts.depth;
    this.useAO = this.useDepth && !!opts.ao;
    this.useFog = this.useDepth && !!opts.fog;
    this.useRays = this.useDepth && !!opts.rays;
    this.needsSwap = this.useDepth;
    this.clearColor = new THREE.Color(0, 0, 0);
    this._oldClearColor = new THREE.Color();
    this.width = 1;
    this.height = 1;

    this.sceneRT = null;
    this.depthTexture = null;
    this.fsQuad = new FullScreenQuad(null);

    if (!this.useDepth) return;

    this.depthTexture = new THREE.DepthTexture(1, 1);
    this.depthTexture.type = THREE.FloatType;
    this.depthTexture.minFilter = THREE.NearestFilter;
    this.depthTexture.magFilter = THREE.NearestFilter;
    this.sceneRT = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      depthBuffer: true,
      depthTexture: this.depthTexture,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.sceneRT.texture.name = 'Render.sceneHDR';

    const halfOpts = {
      type: THREE.UnsignedByteType,
      format: THREE.RedFormat,
      depthBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    };

    if (this.useAO) {
      this.aoRT = new THREE.WebGLRenderTarget(1, 1, halfOpts);
      this.aoRT2 = new THREE.WebGLRenderTarget(1, 1, halfOpts);
      this.aoNoise = generateMagicSquareNoise();
      this.gtaoMaterial = new THREE.ShaderMaterial({
        defines: { ...GTAOShader.defines, NORMAL_VECTOR_TYPE: 0, SAMPLES: opts.aoSamples || 12, DEPTH_SWIZZLING: 'x' },
        uniforms: THREE.UniformsUtils.clone(GTAOShader.uniforms),
        vertexShader: GTAOShader.vertexShader,
        fragmentShader: GTAOShader.fragmentShader,
        blending: THREE.NoBlending,
        depthTest: false,
        depthWrite: false,
      });
      const gu = this.gtaoMaterial.uniforms;
      gu.tDepth.value = this.depthTexture;
      gu.tNoise.value = this.aoNoise;
      gu.radius.value = 0.9;          // metros (espacio de vista)
      gu.distanceExponent.value = 2.0;
      gu.thickness.value = 1.2;
      gu.distanceFallOff.value = 1.0;
      gu.scale.value = 1.25;
      gu.cameraProjectionMatrix.value = camera.projectionMatrix;          // referencias vivas
      gu.cameraProjectionMatrixInverse.value = camera.projectionMatrixInverse;
      gu.cameraWorldMatrix.value = camera.matrixWorld;

      this.aoBlurMaterial = new THREE.ShaderMaterial({
        uniforms: {
          tAO: { value: null },
          tDepth: { value: this.depthTexture },
          stepUv: { value: new THREE.Vector2() },
          cameraNear: { value: 0.1 },
          cameraFar: { value: 1000 },
        },
        vertexShader: FS_VERT,
        fragmentShader: AO_BLUR_FRAG,
        blending: THREE.NoBlending,
        depthTest: false,
        depthWrite: false,
      });
    }

    if (this.useRays) {
      this.raysRT = new THREE.WebGLRenderTarget(1, 1, halfOpts);
      this.raysMaterial = new THREE.ShaderMaterial({
        defines: { RAY_STEPS: opts.raySteps || 32 },
        uniforms: {
          tDepth: { value: this.depthTexture },
          sunUv: { value: shared.sunUv },
          aspect: { value: 1 },
        },
        vertexShader: FS_VERT,
        fragmentShader: RAYS_FRAG,
        blending: THREE.NoBlending,
        depthTest: false,
        depthWrite: false,
      });
    }

    const defines = {};
    if (this.useAO) defines.USE_AO = '';
    if (this.useFog) defines.USE_FOG = '';
    if (this.useFog && opts.cloudShadows) defines.USE_CLOUD_SHADOW = '';
    if (this.useRays) defines.USE_RAYS = '';
    this.compositeMaterial = new THREE.ShaderMaterial({
      defines,
      uniforms: {
        tColor: { value: this.sceneRT.texture },
        tDepth: { value: this.depthTexture },
        tAO: { value: this.aoRT ? this.aoRT.texture : null },
        tRays: { value: this.raysRT ? this.raysRT.texture : null },
        tHorizon: { value: shared.horizonTexture },
        projInv: { value: camera.projectionMatrixInverse },
        camWorld: { value: camera.matrixWorld },
        camPos: { value: shared.cameraPosition },
        sunDir: { value: shared.sunDirection },
        sunColor: { value: shared.sunColorVec },
        fogColor: { value: shared.fogColorVec },
        hazeTint: { value: new THREE.Vector3(1.0, 0.95, 0.86) },
        aoIntensity: { value: 0.85 },
        fogExpDensity: { value: 0 },
        hDensity: { value: 0.0032 },
        hFalloff: { value: 0.055 },
        hBase: { value: 0 },
        maxDist: { value: 600 },
        inscatter: { value: 0.35 },
        raysStrength: { value: 0 },
        time: { value: 0 },
        cloudCover: { value: 0.4 },
        cloudShadow: { value: 0.28 },
        cloudWind: { value: shared.cloudWind || new THREE.Vector2(0.006, 0.0022) },
      },
      vertexShader: FS_VERT,
      fragmentShader: COMPOSITE_FRAG,
      blending: THREE.NoBlending,
      depthTest: false,
      depthWrite: false,
    });
  }

  setSize(width, height) {
    this.width = width;
    this.height = height;
    if (!this.useDepth) return;
    this.sceneRT.setSize(width, height);
    const hw = Math.max(1, Math.round(width / 2));
    const hh = Math.max(1, Math.round(height / 2));
    if (this.useAO) {
      this.aoRT.setSize(hw, hh);
      this.aoRT2.setSize(hw, hh);
      this.gtaoMaterial.uniforms.resolution.value.set(hw, hh);
    }
    if (this.useRays) {
      this.raysRT.setSize(hw, hh);
    }
  }

  _fs(renderer, material, target, clear, clearHex) {
    renderer.setRenderTarget(target);
    if (clear) {
      renderer.setClearColor(clearHex, 1);
      renderer.clear(true, false, false);
    }
    this.fsQuad.material = material;
    this.fsQuad.render(renderer);
  }

  render(renderer, writeBuffer, readBuffer /* , deltaTime, maskActive */) {
    const shared = this.shared;
    const camera = this.camera;
    const oldAutoClear = renderer.autoClear;
    renderer.getClearColor(this._oldClearColor);
    const oldClearAlpha = renderer.getClearAlpha();
    renderer.autoClear = false;
    renderer.setClearColor(shared.fogColor, 1);

    if (!this.useDepth) {
      renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
      renderer.clear(true, true, false);
      renderer.render(this.scene, camera);
    } else {
      // 1) Escena HDR + profundidad.
      renderer.setRenderTarget(this.sceneRT);
      renderer.clear(true, true, false);
      renderer.render(this.scene, camera);

      // 2) GTAO a media resolución + desenfoque bilateral.
      if (this.useAO) {
        const gu = this.gtaoMaterial.uniforms;
        gu.cameraNear.value = camera.near;
        gu.cameraFar.value = camera.far;
        this._fs(renderer, this.gtaoMaterial, this.aoRT, true, 0xffffff);
        const bu = this.aoBlurMaterial.uniforms;
        bu.cameraNear.value = camera.near;
        bu.cameraFar.value = camera.far;
        bu.tAO.value = this.aoRT.texture;
        bu.stepUv.value.set(1 / this.aoRT.width, 0);
        this._fs(renderer, this.aoBlurMaterial, this.aoRT2, false);
        bu.tAO.value = this.aoRT2.texture;
        bu.stepUv.value.set(0, 1 / this.aoRT.height);
        this._fs(renderer, this.aoBlurMaterial, this.aoRT, false);
      }

      // 3) Rayos de sol (solo si el sol está por delante y cerca de la pantalla).
      let rays = 0;
      if (this.useRays && shared.sunVisibility > 0.001) {
        this.raysMaterial.uniforms.aspect.value = this.width / Math.max(1, this.height);
        this._fs(renderer, this.raysMaterial, this.raysRT, false);
        rays = shared.sunVisibility * shared.raysIntensity;
      }

      // 4) Composición.
      const cu = this.compositeMaterial.uniforms;
      cu.fogExpDensity.value = shared.fogDensity;
      cu.hBase.value = shared.fogBaseHeight;
      cu.hDensity.value = shared.heightFogDensity;
      cu.maxDist.value = shared.drawDistance;
      cu.raysStrength.value = rays;
      cu.time.value = shared.time;
      cu.cloudCover.value = shared.cloudCover ?? 0.4;
      cu.cloudShadow.value = shared.cloudShadow ?? 0.28;
      this._fs(renderer, this.compositeMaterial, this.renderToScreen ? null : writeBuffer, false);
    }

    renderer.autoClear = oldAutoClear;
    renderer.setClearColor(this._oldClearColor, oldClearAlpha);
  }

  dispose() {
    this.fsQuad.dispose();
    this.sceneRT?.dispose();
    this.depthTexture?.dispose();
    this.aoRT?.dispose();
    this.aoRT2?.dispose();
    this.raysRT?.dispose();
    this.aoNoise?.dispose();
    this.gtaoMaterial?.dispose();
    this.aoBlurMaterial?.dispose();
    this.raysMaterial?.dispose();
    this.compositeMaterial?.dispose();
  }
}
