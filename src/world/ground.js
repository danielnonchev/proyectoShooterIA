// Detalles del suelo alrededor de la cámara (sin colisión, solo visuales): piedras pequeñas y hojarasca/ramitas.
// Igual que la hierba, se reparten en GPU por "wrap" alrededor de la cámara (cero trabajo de CPU por frame) y eligen
// dónde aparecer leyendo los mapas de mezcla: piedras en caminos de tierra, orillas del arroyo y algo en el prado;
// hojas y ramas en el suelo de bosque. Todo determinista (semillas fijas + posición en el mundo).
import * as THREE from 'three';
import { HF_HALF, HF_N } from './layout.js';
import { mulberry32 } from '../core/noise.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

// Misma densidad que antes (~4,6 por m²) en un cuadrado menor: más allá de ~18 m las piedras ocupan
// menos de un píxel y solo gastaban vértices.
const MAX = 6000;
const RANGE = 36;

/** GLSL: altura de la malla del terreno (paso 2 m, misma triangulación que buildNearTerrain) desde la textura de 1 m. */
export const GLSL_TERRAIN_H = /* glsl */`
float terrainMeshH(sampler2D tex, vec2 wxz) {
  vec2 g = (wxz + ${HF_HALF.toFixed(1)}) * 0.5;
  vec2 c = floor(g), f = g - c;
  ivec2 i0 = ivec2(c) * 2;
  float a = texelFetch(tex, i0, 0).r, b = texelFetch(tex, i0 + ivec2(2, 0), 0).r;
  float cc = texelFetch(tex, i0 + ivec2(0, 2), 0).r, d = texelFetch(tex, i0 + ivec2(2, 2), 0).r;
  return f.x + f.y <= 1.0 ? a + (b - a) * f.x + (cc - a) * f.y : d + (cc - d) * (1.0 - f.x) + (b - d) * (1.0 - f.y);
}`;

function pebbleGeometry() {
  let g0;
  g0 = new THREE.IcosahedronGeometry(1, 0);
  g0.deleteAttribute('uv'); g0.deleteAttribute('normal');
  const g = mergeVertices(g0);
  const rand = mulberry32(55);
  const p = g.attributes.position;
  // vértices compartidos por posición: desplazarlos igual para que la piedra siga cerrada
  const map = new Map();
  for (let i = 0; i < p.count; i++) {
    const k = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    if (!map.has(k)) map.set(k, 0.75 + rand() * 0.45);
    const s = map.get(k);
    p.setXYZ(i, p.getX(i) * s, p.getY(i) * s * 0.45, p.getZ(i) * s * 0.85);
  }
  g.computeVertexNormals();
  const ig = new THREE.InstancedBufferGeometry().copy(g);
  return ig;
}

function litterGeometry() {
  // hoja: quad (4 vértices, aPart 0); ramita: prisma triangular alargado (6 vértices, aPart 1)
  const P = [], N = [], part = [], I = [];
  for (const [x, z] of [[-0.5, -0.35], [0.5, -0.35], [0.5, 0.35], [-0.5, 0.35]]) { P.push(x, 0, z); N.push(0, 1, 0); part.push(0); }
  I.push(0, 2, 1, 0, 3, 2);
  const b = 4;
  for (const x of [-0.5, 0.5]) for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2;
    P.push(x, Math.sin(a) * 0.5 + 0.5, Math.cos(a) * 0.5); N.push(0, Math.sin(a), Math.cos(a)); part.push(1);
  }
  for (let k = 0; k < 3; k++) { const k1 = (k + 1) % 3; I.push(b + k, b + 3 + k, b + k1, b + k1, b + 3 + k, b + 3 + k1); }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 1));
  g.setIndex(I);
  return g;
}

function makeField(geo, seedBase, kind, heightTex, splatA, splatB, detailTex) {
  const rand = mulberry32(seedBase);
  const seeds = new Float32Array(MAX * 2);
  for (let i = 0; i < MAX; i++) { seeds[i * 2] = rand(); seeds[i * 2 + 1] = rand(); }
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 2));
  geo.instanceCount = 0;
  const U = {
    uCam: { value: new THREE.Vector3() }, uRadius: { value: 26 },
    uHeightTex: { value: heightTex }, uSplatA: { value: splatA }, uSplatB: { value: splatB }, uDetail: { value: detailTex },
  };
  const pebble = kind === 'pebble';
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: pebble ? 0.9 : 0.85, metalness: 0, flatShading: false, side: pebble ? THREE.FrontSide : THREE.DoubleSide,
  });
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', /* glsl */`#include <common>
      attribute vec2 aSeed; ${pebble ? '' : 'attribute float aPart;'}
      uniform vec3 uCam; uniform float uRadius;
      uniform sampler2D uHeightTex; uniform sampler2D uSplatA; uniform sampler2D uSplatB; uniform sampler2D uDetail;
      varying vec3 vTint;
      float h21(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      ${GLSL_TERRAIN_H}
      mat3 rotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c); }`)
      .replace('#include <beginnormal_vertex>', /* glsl */`
      vec3 objectNormal = vec3(normal);
      #ifdef USE_TANGENT
        vec3 objectTangent = vec3( tangent.xyz );
      #endif
      vec3 gPos = vec3(0.0, -1000.0, 0.0);
      vTint = vec3(0.0);
      {
        float R = ${RANGE.toFixed(1)};
        vec2 rel = mod(aSeed * R - uCam.xz + R * 0.5, R) - R * 0.5;
        vec2 wxz = uCam.xz + rel;
        float dist = length(rel);
        vec2 huv = (wxz + ${HF_HALF.toFixed(1)} + 0.5) / ${HF_N.toFixed(1)};
        float r1 = h21(aSeed * 91.7 + 3.1), r2 = h21(aSeed * 47.3 + 9.7), r3 = h21(aSeed.yx * 13.9 + 1.3);
        vec4 sA = texture2D(uSplatA, huv), sB = texture2D(uSplatB, huv), dt = texture2D(uDetail, huv);
        bool inside = huv.x > 0.01 && huv.x < 0.99 && huv.y > 0.01 && huv.y < 0.99;
        float fade = 1.0 - smoothstep(uRadius * 0.6, uRadius, dist);
        ${pebble ? /* glsl */`
        float dens = 0.04 + sA.g * 0.3 + sA.b * 0.35 + dt.g * 0.5 + sB.b * 0.2 + sA.a * 0.15 + sB.a * 0.15 + sA.r * 0.08;
        float big = dt.g * 0.5 + sA.b * 0.25;   // orillas: cantos más grandes
        float size = (0.035 + 0.1 * r2 * r2 + big * 0.12 * r3) * (0.25 + 0.75 * fade);
        ` : /* glsl */`
        float isTwig = step(0.72, r3);
        float dens = sB.b * (isTwig > 0.5 ? 0.55 : 1.0) + 0.03 * (1.0 - sA.r);
        dens *= 1.0 - sA.r;
        float size = (isTwig > 0.5 ? 0.35 + 0.5 * r2 : 0.07 + 0.05 * r2) * (0.3 + 0.7 * fade);
        if ((aPart > 0.5) != (isTwig > 0.5)) dens = 0.0;
        `}
        if (inside && r1 < dens && fade > 0.01) {
          float y0 = terrainMeshH(uHeightTex, wxz);
          mat3 ry = rotY(r3 * 31.4 + r1 * 6.28);
          ${pebble ? /* glsl */`
          vec3 lp = ry * (position * size);
          lp.y -= size * 0.12;
          float g = 0.05 + 0.07 * r2 * r2;
          vTint = vec3(g * 1.02, g * 0.98, g * 0.9) * mix(vec3(1.0), vec3(1.1, 0.95, 0.78), step(0.7, r1 * 3.0 - floor(r1 * 3.0)));
          ` : /* glsl */`
          vec3 sp = isTwig > 0.5 ? vec3(size, 0.022 + 0.01 * r1, 0.022 + 0.01 * r1) : vec3(size * 1.0, 1.0, size * 0.8);
          vec3 lp = position * sp;
          // hojas un poco abombadas e inclinadas; ramas apoyadas
          if (isTwig < 0.5) lp.y += (abs(position.x) + abs(position.z)) * size * 0.25 * (r2 - 0.3);
          lp = ry * lp;
          lp.y += isTwig > 0.5 ? 0.0 : 0.012;
          objectNormal = ry * normal;
          float lc = h21(aSeed * 5.3);
          vTint = isTwig > 0.5 ? vec3(0.06, 0.04, 0.025) * (0.8 + 0.4 * r2)
                : lc < 0.4 ? vec3(0.15, 0.06, 0.018) : lc < 0.7 ? vec3(0.19, 0.11, 0.03) : lc < 0.88 ? vec3(0.09, 0.07, 0.025) : vec3(0.05, 0.07, 0.02);
          `}
          gPos = vec3(wxz.x, y0, wxz.y) + lp;
        }
      }`)
      .replace('#include <begin_vertex>', 'vec3 transformed = gPos;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTint;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = vTint;');
  };
  mat.customProgramCacheKey = () => 'grounddebris_' + kind;
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'GroundDebris_' + kind;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  return { mesh, uniforms: U, geo, mat };
}

export class GroundDebris {
  constructor(heightTex, splatA, splatB, detailTex) {
    this.fields = [
      makeField(pebbleGeometry(), 9101, 'pebble', heightTex, splatA, splatB, detailTex),
      makeField(litterGeometry(), 9202, 'litter', heightTex, splatA, splatB, detailTex),
    ];
    this.group = new THREE.Group();
    this.group.name = 'GroundDebris';
    for (const f of this.fields) this.group.add(f.mesh);
  }

  /** Escala por calidad: grassDensity 0.1 (baja) → ~900 de cada; 1 (ultra) → 6000. */
  setDensity(d) {
    const k = Math.min(1, Math.max(0.15, d * 1.1));
    for (const f of this.fields) {
      f.geo.instanceCount = Math.round(MAX * k);
      f.uniforms.uRadius.value = d > 0.6 ? 18 : d > 0.3 ? 16 : 13;
    }
  }

  update(camera) { for (const f of this.fields) f.uniforms.uCam.value.copy(camera.position); }

  dispose() { for (const f of this.fields) { f.geo.dispose(); f.mat.dispose(); } this.group.removeFromParent(); }
}
