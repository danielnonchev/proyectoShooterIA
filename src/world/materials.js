// Texturas y materiales PBR compartidos del mundo (todo procedural; ver texgen.js).
import * as THREE from 'three';
import * as TG from './texgen.js';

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

/** Aplica UV "de caja" en espacio mundo (sin estirar al escalar instancias). Funciona con y sin instancing. */
export function patchWorldUV(mat, scale) {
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
  };
  mat.customProgramCacheKey = () => 'worlduv' + scale;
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
    const std = (key, extra = {}) => new THREE.MeshStandardMaterial({ map: T[key].map, normalMap: T[key].normalMap || null, ...extra });
    const M = (this.m = {});
    M.brick = patchWorldUV(std('brick', { roughness: 0.93 }), 0.34);
    M.plaster = patchWorldUV(std('plaster', { roughness: 0.95 }), 0.3);
    M.concrete = patchWorldUV(std('concrete', { roughness: 0.92 }), 0.28);
    M.wood = patchWorldUV(std('wood', { roughness: 0.88 }), 0.45);
    M.rubble = patchWorldUV(std('rubble', { roughness: 1 }), 0.5);
    M.charred = patchWorldUV(std('charred', { roughness: 0.95 }), 0.5);
    M.roof = std('roof', { roughness: 0.85, side: THREE.DoubleSide });
    M.stone = patchWorldUV(std('stone', { roughness: 0.9 }), 0.42);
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
