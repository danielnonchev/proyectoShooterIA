// Texturas y materiales PBR compartidos del mundo (todo procedural; ver texgen.js).
import * as THREE from 'three';
import * as TG from './texgen.js';
import { HF_HALF, HF_N } from './layout.js';

const tick = () => new Promise((r) => setTimeout(r, 0));

export function makeTexture(arr, w, h, { srgb = false, repeat = true, mips = true, aniso = 4 } = {}) {
  const t = new THREE.DataTexture(arr, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.generateMipmaps = mips;
  t.anisotropy = aniso;
  t.needsUpdate = true;
  return t;
}

// ───────────────────────── Envejecimiento de fachadas (shader) ─────────────────────────
// Sin geometría ni texturas nuevas: a partir de la posición en el mundo se dibujan humedad y mugre que suben desde
// la base, churretones bajo los antepechos, revoque caído con el ladrillo a la vista, metralla, hollín, musgo y
// manchas. Todo varía de un edificio a otro (ruido de baja frecuencia en XZ) y se apaga solo con la distancia
// (mipmaps de la textura de ruido). Coste: ~8 lecturas de una textura de 256² por fragmento de fachada.
export const AGING = {
  uAgeNoise: { value: null },    // genMacroNoise (se crea en WorldMaterials.create)
  uAgeHeight: { value: null },   // heightmap del mundo (lo asigna Nature, que lo recibe de WorldSystem)
  enabled: true,                 // false → los materiales se recompilan sin el envejecimiento (ver setAgingEnabled)
  uAgeAmount: { value: 1 },      // 0 = fachadas limpias (comparar antes/después), 1 = envejecidas
};
const AG_KIND = { plaster: 0, brick: 1, stone: 2, concrete: 3, wood: 4 };

const AGING_FRAG_PARS = /* glsl */`
uniform sampler2D uAgeNoise; uniform sampler2D uAgeHeight; uniform float uAgeAmount;
varying vec3 vAgP; varying vec3 vAgN;
vec4 agn(vec2 q) { return texture2D(uAgeNoise, q); }
float agHash(vec2 q) { return fract(sin(dot(q, vec2(127.1, 311.7))) * 43758.5453); }
`;

const AGING_FRAG = /* glsl */`
{
  vec3 an = normalize(vAgN);
  float vert = 1.0 - smoothstep(0.45, 0.8, abs(an.y));
  vec2 huv = (vAgP.xz + ${HF_HALF.toFixed(1)} + 0.5) / ${HF_N.toFixed(1)};
  float hA = max(vAgP.y - texture2D(uAgeHeight, huv).r, 0.0);
  vec2 p = abs(an.x) > abs(an.z) ? vec2(vAgP.z, vAgP.y) : vec2(vAgP.x, vAgP.y);
  if (abs(an.y) > max(abs(an.x), abs(an.z))) p = vAgP.xz;
  vec3 s0 = agn(vAgP.xz * 0.021).rgb;            // carácter del edificio / de la zona
  vec3 s1 = agn(vAgP.xz * 0.017 + 0.37).rgb;
  vec3 alb = diffuseColor.rgb;
  float wob = agn(p * 0.31).r - 0.5;

  // 1) humedad y salpicaduras de barro que suben desde la base
  float rise = 1.3 + 1.7 * s0.g;
  float damp = (1.0 - smoothstep(0.0, rise, hA + wob * 0.5)) * vert;
  float splash = (1.0 - smoothstep(0.0, 0.42, hA + wob * 0.18)) * vert;
  alb *= 1.0 - 0.5 * damp * (0.7 + 0.6 * agn(p * 0.5).g);
  alb = mix(alb, vec3(0.16, 0.12, 0.085), splash * 0.5);

  // 2) churretones: bajan desde cada antepecho (cada 3,3 m) en tiras verticales
  float dB = (1.0 - fract((hA - 0.95) / 3.3)) * 3.3;
  float sk = agn(vec2(p.x * 1.9 + s0.b * 5.0, hA * 0.045)).g;
  float streak = smoothstep(0.46, 0.64, sk) * exp(-dB * 0.55) * vert * (0.45 + s0.r);
  alb *= 1.0 - 0.5 * streak;
  alb *= 1.0 - 0.2 * smoothstep(0.4, 0.7, agn(p * 0.12 + 0.5).r) * vert; // mugre difusa a gran escala

  #if AG_KIND == 0
    // revoque caído con el ladrillo a la vista, más a menudo junto al suelo y en las zonas húmedas
    float lf = agn(p * 0.37).r * 0.6 + agn(p * 1.9 + 4.3).g * 0.4;
    float thr = mix(0.5, 0.74, s1.r) - 0.15 * (1.0 - smoothstep(0.0, 2.0, hA)) - 0.06 * damp;
    float lossD = lf - thr;
    float loss = smoothstep(0.0, 0.02, lossD) * vert;
    float rim = smoothstep(0.0, 0.012, lossD) * (1.0 - smoothstep(0.018, 0.05, lossD)) * vert;
    float row = floor(p.y / 0.077);
    float bx = p.x / 0.25 + 0.5 * mod(row, 2.0);
    vec2 bf = vec2(fract(bx), fract(p.y / 0.077));
    float mort = 1.0 - smoothstep(0.7, 1.0, min(min(bf.x, 1.0 - bf.x) / 0.045, min(bf.y, 1.0 - bf.y) / 0.14));
    vec3 bricks = mix(vec3(0.3, 0.12, 0.085), vec3(0.5, 0.25, 0.17), agHash(vec2(floor(bx), row)));
    alb = mix(alb, mix(bricks, vec3(0.5, 0.48, 0.43), mort), loss);
    alb *= 1.0 - 0.5 * rim;
  #elif AG_KIND == 1
    // ladrillo: eflorescencias blancas junto a la base y juntas oscurecidas por la humedad
    alb = mix(alb, vec3(0.6, 0.58, 0.53), smoothstep(0.55, 0.75, agn(p * 0.6).g) * splash * 0.55);
    alb *= 1.0 - 0.18 * smoothstep(0.6, 0.8, agn(p * 0.9 + 1.7).r) * vert;
  #elif AG_KIND == 2
    // piedra: musgo y liquen en la base, manchas de lluvia más oscuras arriba
    float moss = smoothstep(0.5, 0.7, agn(p * 0.8).g) * damp;
    alb = mix(alb, vec3(0.1, 0.18, 0.06), moss * 0.55);
    alb *= 1.0 - 0.14 * smoothstep(0.55, 0.75, agn(p * 0.45 + 2.6).r) * vert;
  #elif AG_KIND == 3
    // hormigón: manchas de agua y fisuras finas
    alb *= 1.0 - 0.22 * smoothstep(0.55, 0.72, agn(p * 0.5 + 2.0).r) * vert;
    alb *= 1.0 - 0.55 * smoothstep(0.93, 0.975, agn(p * 0.7).a) * vert;
  #else
    // madera: grisáceo por la intemperie y vetas de agua
    float gray = dot(alb, vec3(0.33));
    alb = mix(alb, vec3(gray) * vec3(1.0, 0.97, 0.92) * 0.9, 0.3 + 0.25 * s0.r);
    alb *= 1.0 - 0.16 * smoothstep(0.5, 0.7, agn(p * vec2(0.5, 0.12)).g) * vert;
  #endif

  // 3) metralla: nubes de picaduras en algunas zonas
  float cl = smoothstep(0.5, 0.68, agn(p * 0.17 + vec2(3.7, 1.3)).g) * smoothstep(0.2, 0.55, s0.r);
  float pit = smoothstep(0.78, 0.9, agn(p * 6.1).b) * cl * vert;
  alb *= 1.0 - 0.72 * pit;

  // 4) hollín en los edificios que han ardido (no todos) y más arriba que abajo
  float soot = smoothstep(0.5, 0.78, agn(p * 0.26 + 9.1).r) * smoothstep(0.5, 0.82, s1.g) * 0.75 * (0.35 + 0.65 * smoothstep(0.0, 3.0, hA));
  alb *= 1.0 - 0.6 * soot * vert;

  diffuseColor.rgb = mix(diffuseColor.rgb, alb, uAgeAmount);
}
`;

/** Activa/desactiva el envejecimiento en caliente (recompila los materiales de fachada). */
export function setAgingEnabled(mats, on) {
  AGING.enabled = !!on;
  for (const k of ['brick', 'plaster', 'concrete', 'wood', 'stone']) if (mats[k]) mats[k].needsUpdate = true;
}

/** Parchea un material de fachada para envejecerlo (kind: plaster|brick|stone|concrete|wood). */
function patchAging(shader, kind) {
  shader.uniforms.uAgeNoise = AGING.uAgeNoise;
  shader.uniforms.uAgeHeight = AGING.uAgeHeight;
  shader.uniforms.uAgeAmount = AGING.uAgeAmount;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vAgP; varying vec3 vAgN;')
    .replace('#include <uv_vertex>', `#include <uv_vertex>
    {
      vec4 agP = vec4( position, 1.0 ); vec3 agN = normal;
      #ifdef USE_INSTANCING
        agP = instanceMatrix * agP; agN = mat3( instanceMatrix ) * agN;
      #endif
      vAgP = ( modelMatrix * agP ).xyz; vAgN = normalize( mat3( modelMatrix ) * agN );
    }`);
  shader.fragmentShader = `#define AG_KIND ${AG_KIND[kind]}\n` + shader.fragmentShader
    .replace('#include <common>', '#include <common>\n' + AGING_FRAG_PARS)
    .replace('#include <map_fragment>', '#include <map_fragment>\n' + AGING_FRAG);
}

/** Aplica UV "de caja" en espacio mundo (sin estirar al escalar instancias). Funciona con y sin instancing. */
export function patchWorldUV(mat, scale, aging = null) {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', `#include <uv_vertex>
    {
      vec4 wuP = vec4( position, 1.0 );
      vec3 wuN = normal;
      #ifdef USE_INSTANCING
        wuP = instanceMatrix * wuP;
        wuN = mat3( instanceMatrix ) * wuN;
      #endif
      wuP = modelMatrix * wuP;
      vec3 an = abs( wuN );
      vec2 wuv = ( an.x > an.y && an.x > an.z ) ? wuP.zy : ( an.y > an.z ? wuP.xz : wuP.xy );
      wuv *= ${scale.toFixed(4)};
      #ifdef USE_MAP
        vMapUv = wuv;
      #endif
      #ifdef USE_NORMALMAP
        vNormalMapUv = wuv;
      #endif
    }`);
    if (aging && AGING.enabled) patchAging(shader, aging);
  };
  mat.customProgramCacheKey = () => 'worlduv' + scale + (aging && AGING.enabled ? aging : '');
  return mat;
}

export class WorldMaterials {
  constructor(maxAniso = 8) {
    this.aniso = Math.min(8, maxAniso || 4);
    this.tex = {};
  }

  _pbr(gen, repeatScale = 1) {
    const a = makeTexture(gen.albedo, gen.size, gen.size, { srgb: true, aniso: this.aniso });
    const n = gen.normal ? makeTexture(gen.normal, gen.size, gen.size, { srgb: false, aniso: this.aniso }) : null;
    return { map: a, normalMap: n };
  }

  /** Genera todo (asíncrono por tramos para no bloquear la pantalla de carga). */
  async create(progress = () => {}) {
    const steps = [];
    const T = this.tex;
    // Terreno (array de texturas) — generadas aparte en terrain.js; aquí: construcción y atrezo.
    steps.push(['brick', () => this._pbr(TG.genBrick(512))]);
    steps.push(['plaster', () => this._pbr(TG.genPlaster(512))]);
    steps.push(['concrete', () => this._pbr(TG.genConcrete(512))]);
    steps.push(['wood', () => this._pbr(TG.genWood(512, true))]);
    steps.push(['roof', () => this._pbr(TG.genRoofTiles(512))]);
    steps.push(['stone', () => this._pbr(TG.genAshlar(512))]);
    steps.push(['slate', () => this._pbr(TG.genSlate(512))]);
    steps.push(['glassLancet', () => { const g = TG.genStainedGlass(256, 'lancet', 63); return { map: makeTexture(g.albedo, g.width, g.height, { srgb: true, repeat: false, aniso: 4 }) }; }]);
    steps.push(['glassRose', () => { const g = TG.genStainedGlass(256, 'rose', 64); return { map: makeTexture(g.albedo, g.width, g.height, { srgb: true, repeat: false, aniso: 4 }) }; }]);
    steps.push(['rubble', () => this._pbr(TG.genRubble(256))]);
    steps.push(['metalOlive', () => this._pbr(TG.genPaintedMetal(256, [0.27, 0.3, 0.2], 0.5, 26))]);
    steps.push(['metalGrey', () => this._pbr(TG.genPaintedMetal(256, [0.36, 0.38, 0.4], 0.65, 27))]);
    steps.push(['metalSand', () => this._pbr(TG.genPaintedMetal(256, [0.5, 0.43, 0.28], 0.5, 28))]);
    steps.push(['charred', () => this._pbr(TG.genCharred(256))]);
    steps.push(['burlap', () => this._pbr(TG.genBurlap(256))]);
    steps.push(['bark', () => this._pbr(TG.genBark(256))]);
    steps.push(['rock', () => this._pbr(TG.genRock(256, 21))]);
    steps.push(['hay', () => this._pbr(TG.genDryGrass(256))]);
    steps.push(['leafA', () => ({ map: makeTexture(TG.genLeafCluster(512, 31).albedo, 512, 512, { srgb: true, aniso: 4 }) })]);
    steps.push(['leafB', () => ({ map: makeTexture(TG.genLeafCluster(512, 35, [[0.3, 0.33, 0.1], [0.36, 0.36, 0.12], [0.24, 0.3, 0.09], [0.4, 0.34, 0.1]]).albedo, 512, 512, { srgb: true, aniso: 4 }) })]);
    steps.push(['birchBark', () => this._pbr(TG.genBirchBark(256))]);
    steps.push(['leafBirch', () => ({ map: makeTexture(TG.genLeafCluster(512, 37, [[0.34, 0.42, 0.12], [0.42, 0.47, 0.15], [0.3, 0.38, 0.1], [0.46, 0.45, 0.17], [0.38, 0.44, 0.13]]).albedo, 512, 512, { srgb: true, aniso: 4 }) })]);
    steps.push(['pine', () => ({ map: makeTexture(TG.genPineBranch(512, 32).albedo, 512, 512, { srgb: true, aniso: 4 }) })]);
    steps.push(['impostor', () => { const g = TG.genTreeImpostor(256, 33); return { map: makeTexture(g.albedo, g.width, g.height, { srgb: true, repeat: false, aniso: 4 }) }; }]);
    steps.push(['barrelRed', () => this._pbr(TG.genBarrel(256, [0.45, 0.08, 0.06], [0.75, 0.62, 0.12], 34))]);
    steps.push(['barrelGreen', () => this._pbr(TG.genBarrel(256, [0.2, 0.28, 0.15], [0.55, 0.5, 0.3], 35))]);
    steps.push(['barrelGrey', () => this._pbr(TG.genBarrel(256, [0.3, 0.32, 0.33], [0.8, 0.8, 0.8], 36))]);
    let i = 0;
    for (const [k, fn] of steps) {
      T[k] = fn();
      progress(++i / steps.length);
      await tick();
    }
    // Envejecimiento de fachadas: ruido compartido y heightmap vacío hasta que Nature asigne el real
    AGING.uAgeNoise.value = makeTexture(TG.genMacroNoise(256).data, 256, 256, { srgb: false, aniso: 4 });
    if (!AGING.uAgeHeight.value) { const z = new THREE.DataTexture(new Uint8Array([0]), 1, 1, THREE.RedFormat); z.needsUpdate = true; AGING.uAgeHeight.value = z; }
    const std = (key, extra = {}) => new THREE.MeshStandardMaterial({ map: T[key].map, normalMap: T[key].normalMap || null, ...extra });
    const M = (this.m = {});
    M.brick = patchWorldUV(std('brick', { roughness: 0.93 }), 0.34, 'brick');
    M.plaster = patchWorldUV(std('plaster', { roughness: 0.95 }), 0.3, 'plaster');
    M.concrete = patchWorldUV(std('concrete', { roughness: 0.92 }), 0.28, 'concrete');
    M.wood = patchWorldUV(std('wood', { roughness: 0.88 }), 0.45, 'wood');
    M.rubble = patchWorldUV(std('rubble', { roughness: 1 }), 0.5);
    M.charred = patchWorldUV(std('charred', { roughness: 0.95 }), 0.5);
    M.roof = std('roof', { roughness: 0.85, side: THREE.DoubleSide });
    M.stone = patchWorldUV(std('stone', { roughness: 0.9 }), 0.42, 'stone');
    // Tejados por tramos: color por vértice (tono de cada casa; cara inferior oscura como tablazón)
    M.roofVC = std('roof', { roughness: 0.85, side: THREE.DoubleSide, vertexColors: true });
    M.slate = std('slate', { roughness: 0.6, metalness: 0.05 });
    M.slateVC = std('slate', { roughness: 0.6, metalness: 0.05, side: THREE.DoubleSide, vertexColors: true });
    const glass = (key) => new THREE.MeshStandardMaterial({ map: T[key].map, emissiveMap: T[key].map, emissive: 0xffffff, emissiveIntensity: 0.55, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.25, metalness: 0.0 });
    M.glassLancet = glass('glassLancet'); M.glassRose = glass('glassRose');
    M.iron = new THREE.MeshStandardMaterial({ color: 0x1d1e20, roughness: 0.55, metalness: 0.75 });
    M.stoneMesh = std('stone', { roughness: 0.9 }); // piedra con UV propias (agujas, molduras curvas)
    M.paint = patchWorldUV(std('wood', { roughness: 0.8, color: new THREE.Color(2.3, 2.3, 2.3) }), 0.9); // madera pintada (contraventanas, puertas): color por instancia
    M.metalOlive = std('metalOlive', { roughness: 0.62, metalness: 0.35 });
    M.metalGrey = std('metalGrey', { roughness: 0.6, metalness: 0.35 });
    M.metalSand = std('metalSand', { roughness: 0.65, metalness: 0.3 });
    M.charredMesh = std('charred', { roughness: 0.95, metalness: 0.1 });
    M.burlap = std('burlap', { roughness: 1 });
    M.bark = std('bark', { roughness: 1 });
    M.rock = std('rock', { roughness: 0.95 });
    M.hay = std('hay', { roughness: 1 });
    M.barrelRed = std('barrelRed', { roughness: 0.55, metalness: 0.5 });
    M.barrelGreen = std('barrelGreen', { roughness: 0.55, metalness: 0.5 });
    M.barrelGrey = std('barrelGrey', { roughness: 0.55, metalness: 0.5 });
    M.canvas = new THREE.MeshStandardMaterial({ color: 0x5b6240, roughness: 1, side: THREE.DoubleSide });
    M.canvasSand = new THREE.MeshStandardMaterial({ color: 0x8a7a55, roughness: 1, side: THREE.DoubleSide });
    M.steel = new THREE.MeshStandardMaterial({ color: 0x3c4046, roughness: 0.5, metalness: 0.7 });
    M.glassDark = new THREE.MeshStandardMaterial({ color: 0x111418, roughness: 0.2, metalness: 0.1 });
    M.tire = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.95 });
    const leaf = (key) => new THREE.MeshStandardMaterial({ map: T[key].map, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.9, vertexColors: true });
    M.leafA = leaf('leafA'); M.leafB = leaf('leafB'); M.pine = leaf('pine'); M.leafBirch = leaf('leafBirch');
    M.birchBark = std('birchBark', { roughness: 0.85 });
    M.impostor = new THREE.MeshStandardMaterial({ map: T.impostor.map, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 1, vertexColors: true });
    return this;
  }
}
