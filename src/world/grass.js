// Hierba instanciada en GPU: las matas se reparten por "wrap" alrededor de la cámara (sin trabajo de CPU por frame),
// toman altura y densidad de texturas (heightmap + splat) y se mecen con el viento.
import * as THREE from 'three';
import { HF_HALF, HF_N } from './layout.js';
import { mulberry32 } from '../core/noise.js';

export const GRASS_MAX = 80000;
const RANGE = 96; // lado del cuadrado de reparto (m)

function makeTuftGeometry() {
  // Mata de 3 hojas cruzadas, 4 vértices por hoja con estrechamiento (2 segmentos).
  const pos = [], idx = [], tt = [], side = [];
  const blades = 3;
  for (let b = 0; b < blades; b++) {
    const a = (b / blades) * Math.PI + 0.3;
    const cx = Math.cos(a), cz = Math.sin(a);
    const base = pos.length / 3;
    const w = 0.055;
    const rows = [[0, w], [0.5, w * 0.8], [1, 0.0]];
    for (const [t, hw] of rows) {
      pos.push(-cx * hw, t, -cz * hw, cx * hw, t, cz * hw);
      tt.push(t, t); side.push(-1, 1);
    }
    // 3 filas: (0,1) (2,3) (4=punta duplicada)
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4, base + 3, base + 5, base + 4);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aT', new THREE.Float32BufferAttribute(tt, 1));
  g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1));
  g.setIndex(idx);
  return g;
}

export class GrassField {
  constructor(heightTex, splatA, splatB, wind) {
    this.wind = wind;
    const geo = makeTuftGeometry();
    const rand = mulberry32(777);
    const seeds = new Float32Array(GRASS_MAX * 2);
    for (let i = 0; i < GRASS_MAX; i++) { seeds[i * 2] = rand(); seeds[i * 2 + 1] = rand(); }
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 2));
    geo.instanceCount = 0;
    this.geometry = geo;

    this.uniforms = {
      uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uWind: { value: new THREE.Vector3(1, 0, 0) },
      uHeightTex: { value: heightTex }, uSplatA: { value: splatA }, uSplatB: { value: splatB },
      uCount: { value: 1 }, uRadius: { value: 56 },
    };
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0, side: THREE.DoubleSide });
    const U = this.uniforms;
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, U);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', /* glsl */`#include <common>
        attribute vec2 aSeed; attribute float aT; attribute float aSide;
        uniform float uTime; uniform vec3 uCam; uniform vec3 uWind; uniform float uRadius;
        uniform sampler2D uHeightTex; uniform sampler2D uSplatA; uniform sampler2D uSplatB;
        varying float vT; varying vec3 vTint; varying float vAO;
        float h21(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`)
        .replace('#include <beginnormal_vertex>', /* glsl */`
        vec3 objectNormal = normalize(vec3(0.0, 1.0, 0.0));
        #ifdef USE_TANGENT
          vec3 objectTangent = vec3( tangent.xyz );
        #endif`)
        .replace('#include <begin_vertex>', /* glsl */`
        vec3 transformed = vec3( position );
        {
          float R = ${RANGE.toFixed(1)};
          vec2 p0 = aSeed * R;
          vec2 rel = mod(p0 - uCam.xz + R * 0.5, R) - R * 0.5;
          vec2 wxz = uCam.xz + rel;
          float dist = length(rel);
          vec2 huv = (wxz + ${HF_HALF.toFixed(1)} + 0.5) / ${HF_N.toFixed(1)};
          bool inside = huv.x > 0.0 && huv.x < 1.0 && huv.y > 0.0 && huv.y < 1.0;
          float r1 = h21(aSeed * 91.7 + 3.1), r2 = h21(aSeed * 47.3 + 9.7), r3 = h21(aSeed.yx * 13.9 + 1.3);
          vec4 sA = texture2D(uSplatA, huv); vec4 sB = texture2D(uSplatB, huv);
          float bare = max(max(sA.r, sA.g), max(sA.b, sA.a * 0.9));
          float dens = (1.0 - smoothstep(0.1, 0.5, bare)) * (1.0 - sB.a * 0.9) * (1.0 - smoothstep(0.93, 0.99, sB.a)) * (1.0 - sB.b * 0.7) * (1.0 - sB.g * 0.6);
          float fade = 1.0 - smoothstep(uRadius * 0.55, uRadius, dist);
          float keep = step(r1, dens) * fade;
          if (!inside || keep < 0.01) {
            transformed = vec3(0.0, -1000.0, 0.0);
            vT = 0.0; vTint = vec3(0.0); vAO = 1.0;
          } else {
            float y0 = texture2D(uHeightTex, huv).r;
            float wheat = sB.r;
            float hgt = (0.38 + 0.5 * r2) * (1.0 + wheat * 0.9) * (0.35 + 0.65 * fade);
            float ang = r3 * 6.2831;
            float ca = cos(ang), sa = sin(ang);
            vec3 lp = position * vec3(1.0, hgt, 1.0) * (1.0 + 0.4 * r2);
            lp = vec3(lp.x * ca - lp.z * sa, lp.y, lp.x * sa + lp.z * ca);
            float t = aT;
            // viento: balanceo en onda + ráfagas
            float ph = dot(wxz, vec2(0.21, 0.17)) * 1.0 + uTime * (1.4 + uWind.z * 0.5);
            float gust = 0.55 + 0.45 * sin(dot(wxz, uWind.xy) * 0.045 - uTime * 0.7);
            float sway = (sin(ph) * 0.5 + sin(ph * 2.3 + r1 * 6.0) * 0.25 + 0.35) * uWind.z * gust;
            lp.xz += uWind.xy * sway * 0.34 * t * t * hgt;
            lp.y -= abs(sway) * 0.07 * t * t * hgt;
            transformed = vec3(wxz.x, y0 - 0.03, wxz.y) + lp;
            vT = t;
            float v = r2;
            vec3 green = mix(vec3(0.06, 0.1, 0.03), vec3(0.14, 0.2, 0.045), r1);
            vec3 dry = mix(vec3(0.3, 0.22, 0.08), vec3(0.42, 0.33, 0.14), r1);
            vTint = mix(green, dry, clamp(wheat + 0.12 * v, 0.0, 1.0));
            vAO = mix(0.35, 1.0, t);
          }
        }`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vT; varying vec3 vTint; varying float vAO;')
        .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = vTint * (vAO * (0.8 + 0.5 * vT));');
    };
    mat.customProgramCacheKey = () => 'grassfield';
    this.material = mat;
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.name = 'Grass';
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 1;
  }

  setDensity(d, drawDistance = 500) {
    this.geometry.instanceCount = Math.round(GRASS_MAX * Math.min(1, Math.max(0, d)));
    this.uniforms.uRadius.value = d > 0.6 ? 56 : d > 0.3 ? 50 : 42;
  }

  update(elapsed, camera) {
    const U = this.uniforms;
    U.uTime.value = elapsed;
    U.uCam.value.copy(camera.position);
    const w = this.wind;
    U.uWind.value.set(w.direction.x, w.direction.y, w.strength);
  }

  dispose() { this.geometry.dispose(); this.material.dispose(); this.mesh.removeFromParent(); }
}
