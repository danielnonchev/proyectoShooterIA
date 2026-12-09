// Malla del terreno (cercana 2 m + anillo lejano 16 m) y material PBR por capas con splat-maps (shader parcheado).
import * as THREE from 'three';
import * as TG from './texgen.js';
import { makeTexture } from './materials.js';
import { HF_HALF, HF_N, FAR_HALF, FAR_STEP, FAR_N } from './layout.js';

const tick = () => new Promise((r) => setTimeout(r, 0));
const LAYER_SIZE = 512;

function arrayTexture(layers, srgb, aniso) {
  const n = layers.length, S = LAYER_SIZE;
  const data = new Uint8Array(S * S * 4 * n);
  layers.forEach((l, i) => data.set(srgb ? l.albedo : l.normal, i * S * S * 4));
  const t = new THREE.DataArrayTexture(data, S, S, n);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

/** Genera las 8 capas: 0 hierba, 1 tierra, 2 barro, 3 roca, 4 asfalto, 5 arado, 6 hierba seca, 7 suelo de bosque. */
export async function buildTerrainTextures(aniso, progress) {
  const gens = [
    () => TG.genGrass(LAYER_SIZE), () => TG.genDirt(LAYER_SIZE, 14, false), () => TG.genMud(LAYER_SIZE), () => TG.genRock(LAYER_SIZE, 16),
    () => TG.genAsphalt(LAYER_SIZE), () => TG.genPlowed(LAYER_SIZE), () => TG.genDryGrass(LAYER_SIZE), () => TG.genForestFloor(LAYER_SIZE),
  ];
  const layers = [];
  for (let i = 0; i < gens.length; i++) { layers.push(gens[i]()); progress?.((i + 1) / gens.length); await tick(); }
  const macro = TG.genMacroNoise(256);
  return {
    albedo: arrayTexture(layers, true, aniso),
    normal: arrayTexture(layers, false, aniso),
    macro: makeTexture(macro.data, 256, 256, { srgb: false, aniso: 2 }),
  };
}

function makeSplatTexture(arr) {
  const t = new THREE.DataTexture(arr, HF_N, HF_N, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
  t.colorSpace = THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

/** Textura de alturas (half float) del heightmap fino, para la hierba en GPU. */
export function makeHeightTexture(hf) {
  const N = HF_N, out = new Uint16Array(N * N);
  for (let i = 0; i < N * N; i++) out[i] = THREE.DataUtils.toHalfFloat(hf.heights[i]);
  const t = new THREE.DataTexture(out, N, N, THREE.RedFormat, THREE.HalfFloatType);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

const GLSL_COMMON = /* glsl */`
uniform sampler2DArray uAlb;
uniform sampler2DArray uNrm;
uniform sampler2D uSplatA;
uniform sampler2D uSplatB;
uniform sampler2D uMacro;
uniform sampler2D uDetail;
uniform float uRain;
uniform float uTime;
varying vec3 vWPos;
varying vec3 vWNrm;
vec3 gLayerCol; vec3 gLayerNrm;
void tLayer(float layer, float w, vec2 wp, float scale, vec2 dx, vec2 dy) {
  if (w < 0.004) return;
  vec3 uvw = vec3(wp * scale, layer);
  vec3 a = textureGrad(uAlb, uvw, dx * scale, dy * scale).rgb;
  vec3 n = textureGrad(uNrm, uvw, dx * scale, dy * scale).rgb;
  gLayerCol = mix(gLayerCol, a, w);
  gLayerNrm = mix(gLayerNrm, n, w);
}
float tSharp(float w, float n) { return smoothstep(0.32, 0.68, w + (n - 0.5) * 0.55); }
float th21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
// anillos de gotas de lluvia sobre charcos (pendiente xy)
vec2 tRainRings(vec2 p, float t) {
  vec2 acc = vec2(0.0);
  for (int k = 0; k < 2; k++) {
    vec2 q = p * 1.9 + float(k) * 0.41;
    vec2 id = floor(q), f = fract(q) - 0.5;
    float h = th21(id + float(k) * 7.0);
    vec2 c = vec2(th21(id + 3.1), th21(id + 5.7)) - 0.5;
    float ph = fract(t * 1.3 + h);
    vec2 d = f - c * 0.6;
    float r = length(d);
    float ring = sin((r - ph * 0.45) * 55.0) * smoothstep(0.08, 0.0, abs(r - ph * 0.45)) * (1.0 - ph);
    acc += (r > 0.001 ? d / r : vec2(0.0)) * ring;
  }
  return acc;
}
`;

export function makeTerrainMaterial(tex, hf, markFootprintsDone = true) {
  const splatA = makeSplatTexture(hf.splatA), splatB = makeSplatTexture(hf.splatB);
  const detail = makeSplatTexture(hf.groundDetail);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 0 });
  const uniforms = {
    uAlb: { value: tex.albedo }, uNrm: { value: tex.normal }, uSplatA: { value: splatA }, uSplatB: { value: splatB }, uMacro: { value: tex.macro },
    uDetail: { value: detail }, uRain: { value: 0 }, uTime: { value: 0 },
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;\nvarying vec3 vWNrm;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = position;\nvWNrm = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + GLSL_COMMON)
      .replace('#include <map_fragment>', /* glsl */`
      {
        vec2 wp = vWPos.xz;
        vec2 dx = dFdx(wp), dy = dFdy(wp);
        vec2 suv = (wp + ${HF_HALF.toFixed(1)} + 0.5) / ${HF_N.toFixed(1)};
        vec4 sA = texture2D(uSplatA, suv);
        vec4 sB = texture2D(uSplatB, suv);
        vec4 mac = texture2D(uMacro, wp * 0.0113);
        vec4 mac2 = texture2D(uMacro, wp * 0.047 + 0.37);
        float asphalt = tSharp(sA.r, mac.g), dirt = tSharp(sA.g, mac.b), mud = tSharp(sA.b, mac2.r), plowed = sA.a;
        float wheat = sB.r, scorch = sB.g, forest = sB.b, trodden = sB.a;
        float outside = smoothstep(${(HF_HALF - 22).toFixed(1)}, ${(HF_HALF - 2).toFixed(1)}, max(abs(wp.x), abs(wp.y)));
        forest = max(forest, outside * smoothstep(0.25, 0.6, mac.a + 0.15 * mac.r));
        float slope = 1.0 - normalize(vWNrm).y;
        float rockW = smoothstep(0.2, 0.34, slope + (mac2.g - 0.5) * 0.12 + smoothstep(45.0, 115.0, vWPos.y) * 0.3);
        vec4 det = texture2D(uDetail, suv);
        // carretera asfaltada: posición lateral con signo (en semianchos); 1.5 = fuera
        float aU = det.a > 0.995 ? 1.5 : (det.a - 0.50196) * 3.0118;
        float aAbs = abs(aU);
        float onAsph = asphalt * step(aAbs, 1.45);
        gLayerCol = vec3(0.0); gLayerNrm = vec3(0.5, 0.5, 0.9);
        // base: hierba con variación a dos escalas
        vec3 g1 = textureGrad(uAlb, vec3(wp * 0.16, 0.0), dx * 0.16, dy * 0.16).rgb;
        vec3 g2 = textureGrad(uAlb, vec3(wp * 0.037 + 0.3, 0.0), dx * 0.037, dy * 0.037).rgb;
        gLayerCol = mix(g1, g2, 0.35);
        vec3 gn1 = textureGrad(uNrm, vec3(wp * 0.16, 0.0), dx * 0.16, dy * 0.16).rgb;
        gLayerNrm = gn1;
        tLayer(6.0, wheat * (1.0 - plowed), wp, 0.14, dx, dy);
        tLayer(5.0, plowed, wp, 0.2, dx, dy);
        tLayer(7.0, forest, wp, 0.17, dx, dy);
        tLayer(1.0, max(trodden * 0.85, dirt), wp, 0.19, dx, dy);
        tLayer(2.0, mud, wp, 0.17, dx, dy);
        tLayer(4.0, asphalt, wp, 0.21, dx, dy);
        // arcén roto: el asfalto se desmorona en grava/tierra en los bordes
        float edgeN = texture2D(uMacro, wp * 0.21 + vec2(0.13, 0.71)).g;
        float crumble = onAsph * smoothstep(0.78, 1.0, aAbs + (edgeN - 0.5) * 0.5 + (mac2.r - 0.5) * 0.2);
        tLayer(1.0, crumble * 0.85, wp, 0.19, dx, dy);
        tLayer(3.0, rockW * (1.0 - asphalt), wp, 0.13, dx, dy);
        vec3 col = gLayerCol;
        float aRut = 0.0, pothole = 0.0;
        if (onAsph > 0.01) {
          // rodadas pulidas y oscuras (dos por carril)
          float r1 = (aAbs - 0.3) / 0.11, r2 = (aAbs - 0.72) / 0.11;
          aRut = (exp(-r1 * r1) + exp(-r2 * r2)) * onAsph * (1.0 - crumble);
          col *= 1.0 - 0.16 * aRut;
          // línea central blanca, muy gastada y a tramos
          float lineMask = 1.0 - smoothstep(0.022, 0.04, aAbs);
          float wear = smoothstep(0.45, 0.65, texture2D(uMacro, wp * 0.09 + vec2(0.61, 0.23)).g) * smoothstep(0.3, 0.6, mac2.b)
                     * (0.55 + 0.45 * textureGrad(uAlb, vec3(wp * 0.21, 4.0), dx * 0.21, dy * 0.21).g * 3.0);
          col = mix(col, vec3(0.5, 0.49, 0.45), clamp(lineMask * wear * 0.5 * onAsph, 0.0, 0.6));
          // baches: hundidos, oscuros, con grava suelta; con lluvia se llenan de agua
          float pn = texture2D(uMacro, wp * 0.15 + vec2(0.29, 0.83)).b + aRut * 0.06;
          pothole = onAsph * smoothstep(0.73, 0.76, pn) * (1.0 - lineMask);
          col = mix(col, col * vec3(0.55, 0.52, 0.48), pothole);
          gPuddle = max(gPuddle, pothole * smoothstep(0.05, 0.4, uRain));
          gPuddle = max(gPuddle, aRut * onAsph * uRain * smoothstep(0.62, 0.66, mac2.r) * 0.9);
        }
        // ── Caminos de tierra: rodadas y charcos; orillas húmedas; suelo mojado con lluvia ──
        float onRoad = dirt * (1.0 - asphalt) * (1.0 - step(0.995, det.r));
        float rut = 0.0;
        vec2 rutGrad = vec2(0.0);
        if (onRoad > 0.01) {
          float sd = (det.r - 0.50196) * 8.0315;
          float e = (abs(sd) - 0.84) / 0.27;
          float ge = exp(-e * e);
          rut = ge * onRoad;
          float tx = ${(1 / HF_N).toFixed(6)};
          float gx = (texture2D(uDetail, suv + vec2(tx, 0.0)).r - texture2D(uDetail, suv - vec2(tx, 0.0)).r) * 4.0157;
          float gz = (texture2D(uDetail, suv + vec2(0.0, tx)).r - texture2D(uDetail, suv - vec2(0.0, tx)).r) * 4.0157;
          float dh = 0.085 * 2.0 * e * ge / 0.27 * sign(sd) * onRoad;
          rutGrad = vec2(gx, gz) * dh;
          float pn = texture2D(uMacro, wp * 0.061 + vec2(0.37, 0.11)).r + rut * 0.2 + (1.0 - min(abs(sd) / 2.2, 1.0)) * 0.04;
          float th = mix(0.7, 0.6, uRain);
          gPuddle = max(gPuddle, onRoad * smoothstep(th, th + 0.03, pn));
          col *= 1.0 - 0.3 * onRoad * smoothstep(th - 0.07, th, pn);   // borde mojado
          col = mix(col, col * vec3(0.3, 0.29, 0.27), gPuddle);
        }
        // charcos en el barro (orillas, cráteres) solo con lluvia
        float pm = mud * uRain * smoothstep(0.62, 0.66, texture2D(uMacro, wp * 0.083 + vec2(0.5, 0.2)).r);
        gPuddle = max(gPuddle, pm);
        col *= 1.0 - 0.2 * rut;
        gWet = max(det.g * 0.85, uRain * 0.75);
        col *= 1.0 - 0.3 * gWet * (1.0 - asphalt * 0.4);
        // variación macro de color y quemaduras
        col *= 0.78 + 0.5 * mac.r;
        col *= mix(vec3(1.0), vec3(1.06, 1.0, 0.9), mac2.b * (1.0 - dirt) * (1.0 - asphalt));
        col = mix(col, col * vec3(0.2, 0.18, 0.16), scorch * 0.8 * (1.0 - asphalt));
        // montañas: la roca alta se aclara y enfría; nieve en cumbres y repisas poco inclinadas
        float alt = vWPos.y + (mac.r - 0.5) * 36.0 + (mac2.g - 0.5) * 14.0;
        col = mix(col, col * vec3(1.08, 1.1, 1.16), smoothstep(70.0, 150.0, alt) * rockW);
        float snow = smoothstep(128.0, 150.0, alt) * (1.0 - smoothstep(0.42, 0.7, slope + (mac2.b - 0.5) * 0.25));
        snow = max(snow, smoothstep(175.0, 200.0, alt) * 0.85);
        col = mix(col, vec3(0.8, 0.83, 0.88) * (0.9 + 0.14 * mac2.r), snow);
        gLayerNrm = mix(gLayerNrm, vec3(0.5, 0.5, 0.75), snow * 0.7);
        diffuseColor.rgb *= col;
        gTerrainRough = gLayerNrm.b;
        gTerrainNrm = (gLayerNrm.rg - 0.5) * 2.0;
        gTerrainNrm *= mix(1.0, 0.0, smoothstep(40.0, 140.0, length(vViewPosition)));
        gTerrainNrm += vec2(-rutGrad.x, rutGrad.y) * 1.1;
        gTerrainNrm *= 1.0 - gPuddle * 0.92;
        if (gPuddle > 0.01 && uRain > 0.01) gTerrainNrm += tRainRings(wp, uTime) * 0.5 * uRain * gPuddle;
      }`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = clamp(roughness * (0.55 + 0.6 * gTerrainRough), 0.4, 1.0);
      roughnessFactor = mix(roughnessFactor, 0.32, gWet * 0.8);
      roughnessFactor = mix(roughnessFactor, 0.03, gPuddle);`)
      .replace('#include <normal_fragment_maps>', /* glsl */`
      {
        vec3 wn = normalize(vWNrm + vec3(gTerrainNrm.x, 0.0, -gTerrainNrm.y) * 0.9);
        normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
        #ifdef DOUBLE_SIDED
          normal *= faceDirection;
        #endif
      }`)
      // MTN_FOG: las cumbres asoman sobre la niebla lejana (WorldPass aplica el mismo factor al recolorear la niebla).
      .replace('#include <fog_fragment>', /* glsl */`
      #ifdef USE_FOG
        #ifdef FOG_EXP2
          float fogFactor = 1.0 - exp(- fogDensity * fogDensity * vFogDepth * vFogDepth);
        #else
          float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
        #endif
        fogFactor *= 1.0 - 0.34 * smoothstep(60.0, 170.0, vWPos.y);
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
      #endif`);
    shader.fragmentShader = shader.fragmentShader.replace('void main() {', 'float gTerrainRough; vec2 gTerrainNrm; float gPuddle = 0.0; float gWet = 0.0;\nvoid main() {');
  };
  mat.customProgramCacheKey = () => 'terrainSplat';
  mat.userData.uniforms = uniforms;
  return mat;
}

/** Malla cercana: ±256 m con paso de 2 m. Normales analíticas. */
export function buildNearTerrain(hf, material) {
  const step = 2, n = (HF_HALF * 2) / step + 1;
  const pos = new Float32Array(n * n * 3), nor = new Float32Array(n * n * 3);
  const nv = [0, 1, 0];
  for (let iz = 0; iz < n; iz++) for (let ix = 0; ix < n; ix++) {
    const x = -HF_HALF + ix * step, z = -HF_HALF + iz * step, i = (iz * n + ix) * 3;
    pos[i] = x; pos[i + 1] = hf.getHeight(x, z); pos[i + 2] = z;
    hf.normalAt(x, z, nv);
    nor[i] = nv[0]; nor[i + 1] = nv[1]; nor[i + 2] = nv[2];
  }
  const idx = new Uint32Array((n - 1) * (n - 1) * 6);
  let k = 0;
  for (let iz = 0; iz < n - 1; iz++) for (let ix = 0; ix < n - 1; ix++) {
    const a = iz * n + ix, b = a + 1, c = a + n, d = c + 1;
    idx[k++] = a; idx[k++] = c; idx[k++] = b; idx[k++] = b; idx[k++] = c; idx[k++] = d;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.computeBoundingSphere(); geo.computeBoundingBox();
  const m = new THREE.Mesh(geo, material);
  m.name = 'TerrainNear'; m.receiveShadow = true; m.castShadow = false;
  return m;
}

/** Anillo lejano (±1296 m, paso 16 m) sin la zona interior ±256. */
export function buildFarTerrain(hf, material) {
  const n = FAR_N, pos = new Float32Array(n * n * 3), nor = new Float32Array(n * n * 3);
  const FH = hf.farHeights;
  for (let iz = 0; iz < n; iz++) for (let ix = 0; ix < n; ix++) {
    const i = iz * n + ix;
    pos[i * 3] = -FAR_HALF + ix * FAR_STEP; pos[i * 3 + 1] = FH[i] - 0.15; pos[i * 3 + 2] = -FAR_HALF + iz * FAR_STEP;
    const hl = FH[iz * n + Math.max(0, ix - 1)], hr = FH[iz * n + Math.min(n - 1, ix + 1)];
    const hu = FH[Math.max(0, iz - 1) * n + ix], hd = FH[Math.min(n - 1, iz + 1) * n + ix];
    const nx = hl - hr, nz = hu - hd, ny = 2 * FAR_STEP, l = Math.hypot(nx, ny, nz);
    nor[i * 3] = nx / l; nor[i * 3 + 1] = ny / l; nor[i * 3 + 2] = nz / l;
  }
  const idx = [];
  for (let iz = 0; iz < n - 1; iz++) for (let ix = 0; ix < n - 1; ix++) {
    const x0 = -FAR_HALF + ix * FAR_STEP, z0 = -FAR_HALF + iz * FAR_STEP;
    if (x0 >= -HF_HALF && x0 + FAR_STEP <= HF_HALF && z0 >= -HF_HALF && z0 + FAR_STEP <= HF_HALF) continue;
    const a = iz * n + ix, b = a + 1, c = a + n, d = c + 1;
    idx.push(a, c, b, b, c, d);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setIndex(idx);
  geo.computeBoundingSphere(); geo.computeBoundingBox();
  const m = new THREE.Mesh(geo, material);
  m.name = 'TerrainFar'; m.receiveShadow = false; m.castShadow = false;
  return m;
}
