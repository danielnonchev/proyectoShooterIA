// Agua del arroyo: una cinta de malla que sigue el eje del cauce (creek.js) al nivel del agua, con un material
// estándar parcheado (reflejo del cielo por el entorno PMREM, fresnel, ondas que fluyen cuesta abajo, espuma en
// orillas y vados, color por profundidad leyendo el heightmap, y anillos de gotas cuando llueve).
import * as THREE from 'three';
import { HF_HALF, HF_N, BRIDGE } from './layout.js';
import { genWaterNormal } from './texgen.js';
import { makeTexture } from './materials.js';

const ACROSS = [-1, -0.72, -0.45, -0.2, 0, 0.2, 0.45, 0.72, 1];
const ROW_STEP = 2; // m entre filas de la cinta

function buildGeometry(cp) {
  const P = [], F = [], A = [], I = [];
  const n = cp.n;
  let rows = 0;
  for (let i = 0; i < n; i += ROW_STEP) {
    const L = cp.level[i], E = cp.halfW[i] + 3.2;
    const nx = -cp.tz[i], nz = cp.tx[i];
    // flujo: cuesta abajo según el nivel; velocidad según la pendiente (los remansos casi quietos)
    const a = Math.max(0, i - 6), b = Math.min(n - 1, i + 6);
    const slope = (cp.level[a] - cp.level[b]) / Math.max(1, b - a);
    const speed = Math.min(1.3, 0.12 + Math.abs(slope) * 14);
    const dir = slope >= 0 ? 1 : -1;
    for (const u of ACROSS) {
      P.push(cp.x[i] + nx * u * E, L, cp.z[i] + nz * u * E);
      const s = speed * (1 - 0.55 * u * u) * dir;
      F.push(cp.tx[i] * s, cp.tz[i] * s);
      A.push(cp.fade[i], Math.abs(slope) * 10 + cp.ford[i] * 0.8);
    }
    if (rows > 0) {
      const r0 = (rows - 1) * ACROSS.length, r1 = rows * ACROSS.length;
      for (let k = 0; k < ACROSS.length - 1; k++) I.push(r0 + k, r0 + k + 1, r1 + k, r0 + k + 1, r1 + k + 1, r1 + k);
    }
    rows++;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(P.length).fill(0).map((_, k) => (k % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('aFlow', new THREE.Float32BufferAttribute(F, 2));
  g.setAttribute('aInfo', new THREE.Float32BufferAttribute(A, 2));
  g.setIndex(I);
  g.computeBoundingSphere(); g.computeBoundingBox();
  return g;
}

const MAX_OBS = 8;

/** Pilares del puente que pisan el agua (misma regla que structures.buildBridge: i % 3 === 1, a ±(w/2 − 0,6)). */
function bridgeObstacles(hf) {
  const out = [];
  const segN = Math.max(6, Math.round((BRIDGE.z1 - BRIDGE.z0) / 3)), segL = (BRIDGE.z1 - BRIDGE.z0) / segN;
  for (let i = 1; i < segN; i += 3) {
    const zc = BRIDGE.z0 + segL * (i + 0.5);
    for (const sx of [-1, 1]) {
      const x = BRIDGE.x + sx * (BRIDGE.w / 2 - 0.6);
      if (hf.waterDepthAt(x, zc) > 0.08 && out.length < MAX_OBS) out.push([x, zc, 0.55]);
    }
  }
  return out;
}

export class CreekWater {
  constructor(hf, heightTex) {
    const nrm = makeTexture(genWaterNormal(256), 256, 256, { srgb: false, aniso: 4 });
    this.uniforms = {
      uTime: { value: 0 }, uRain: { value: 0 }, uNight: { value: 0 },
      uHeightTex: { value: heightTex }, uWaterNrm: { value: nrm },
      uObs: { value: Array.from({ length: MAX_OBS }, () => new THREE.Vector4(0, 0, 0, 0)) },
    };
    this.setObstacles(bridgeObstacles(hf));
    const U = this.uniforms;
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.07, metalness: 0, envMapIntensity: 1.0, transparent: true, depthWrite: true });
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
        attribute vec2 aFlow; attribute vec2 aInfo;
        varying vec3 vWPos; varying vec2 vFlow; varying vec2 vInfo;`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
        vWPos = (modelMatrix * vec4(position, 1.0)).xyz; vFlow = aFlow; vInfo = aInfo;`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', /* glsl */`#include <common>
        uniform float uTime; uniform float uRain; uniform float uNight;
        uniform sampler2D uHeightTex; uniform sampler2D uWaterNrm; uniform vec4 uObs[${MAX_OBS}];
        varying vec3 vWPos; varying vec2 vFlow; varying vec2 vInfo;
        float wDepth; float wFoam; vec2 wSlope;
        float wh21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        // anillos de gotas de lluvia (dos capas desfasadas), devuelve la pendiente xy
        vec2 rainRings(vec2 p, float t) {
          vec2 acc = vec2(0.0);
          for (int k = 0; k < 2; k++) {
            vec2 q = p * 1.7 + float(k) * 0.37;
            vec2 id = floor(q), f = fract(q) - 0.5;
            float h = wh21(id + float(k) * 7.0);
            vec2 c = vec2(wh21(id + 3.1), wh21(id + 5.7)) - 0.5;
            float ph = fract(t * 1.25 + h);
            vec2 d = f - c * 0.6;
            float r = length(d);
            float ring = sin((r - ph * 0.45) * 55.0) * smoothstep(0.08, 0.0, abs(r - ph * 0.45)) * (1.0 - ph);
            acc += (r > 0.001 ? d / r : vec2(0.0)) * ring;
          }
          return acc;
        }`)
        .replace('#include <map_fragment>', /* glsl */`
        {
          vec2 huv = (vWPos.xz + ${HF_HALF.toFixed(1)} + 0.5) / ${HF_N.toFixed(1)};
          float ground = texture2D(uHeightTex, huv).r;
          wDepth = vWPos.y - ground;
          if (wDepth < -0.25) discard;
          float dpos = max(wDepth, 0.0);
          // ondas que fluyen (flowmap de dos fases)
          float t = uTime * 0.55;
          float p0 = fract(t), p1 = fract(t + 0.5);
          float blend = abs(1.0 - 2.0 * p0);
          vec2 base = vWPos.xz * 0.21;
          vec4 nA = texture2D(uWaterNrm, base - vFlow * p0 * 0.9);
          vec4 nB = texture2D(uWaterNrm, base - vFlow * p1 * 0.9 + 0.5);
          vec4 nw = mix(nB, nA, blend);
          vec4 nC = texture2D(uWaterNrm, vWPos.xz * 0.065 + vec2(0.31, 0.7) - vFlow * uTime * 0.02);
          float spd = length(vFlow);
          wSlope = (nw.xy - 0.5) * (0.2 + 0.3 * spd + 0.3 * vInfo.y) + (nC.xy - 0.5) * 0.22;
          wSlope += rainRings(vWPos.xz, uTime) * 0.55 * uRain;
          // espuma: orilla (franja rota que fluye con la corriente), vados/rápidos y estelas de pilares y piedras
          float foamTex = mix(nA.a, nB.a, blend);
          float shore = smoothstep(0.34, 0.0, dpos);
          float rapid = clamp((vInfo.y - 0.35) * 0.5, 0.0, 0.5);
          float obs = 0.0;
          vec2 fdir = normalize(vFlow + vec2(0.0001, 0.0));
          for (int i = 0; i < ${MAX_OBS}; i++) {
            vec4 o = uObs[i];
            if (o.z <= 0.0) break;
            vec2 d = vWPos.xz - o.xy;
            float r = length(d);
            float along = dot(d, fdir), across = dot(d, vec2(-fdir.y, fdir.x));
            float ring = smoothstep(o.z + 0.65, o.z + 0.05, r);
            float wake = smoothstep(-0.2, 0.6, along) * smoothstep(5.5, 0.6, along) * smoothstep(o.z * 1.1 + 0.55 + along * 0.08, 0.0, abs(across));
            obs = max(obs, max(ring, wake * 0.8));
          }
          float breakup = smoothstep(0.32, 0.72, foamTex);
          wFoam = clamp(shore * (0.45 + 0.55 * breakup) + rapid * 0.7 * smoothstep(0.58, 0.85, foamTex) + obs * (0.35 + 0.65 * breakup), 0.0, 1.0);
          wFoam *= 1.0 - uNight * 0.55;
          // color por profundidad: en lo somero se ve el lecho turbio; lo hondo absorbe y queda verdoso oscuro
          float k = 1.0 - exp(-dpos * 2.1);
          vec3 bed = vec3(0.115, 0.1, 0.065), deep = mix(vec3(0.012, 0.05, 0.05), vec3(0.008, 0.02, 0.035), uNight);
          vec3 wc = mix(bed, deep, smoothstep(0.0, 1.0, k));
          wc = mix(wc, vec3(0.74, 0.76, 0.72), wFoam * 0.85);
          diffuseColor.rgb = wc;
          diffuseColor.a = mix(0.12, 0.93, pow(k, 0.8)) * vInfo.x;
          diffuseColor.a = max(diffuseColor.a, wFoam * 0.9 * vInfo.x);
          diffuseColor.a *= smoothstep(-0.05, 0.03, wDepth);
        }`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness + wFoam * 0.6 + uRain * 0.05;')
        .replace('#include <normal_fragment_maps>', /* glsl */`
        {
          vec3 wn = normalize(vec3(-wSlope.x, 1.0, -wSlope.y));
          normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
        }`)
        .replace('#include <opaque_fragment>', /* glsl */`
        {
          float cosT = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
          float fres = pow(1.0 - cosT, 5.0);
          // refuerzo del reflejo del cielo (entorno PMREM) con Fresnel de agua; se apaga con la espuma
          vec3 sky = getIBLRadiance(normalize(vViewPosition), normal, 0.045 + uRain * 0.12);
          float bankDark = mix(0.3, 1.0, smoothstep(0.04, 0.8, wDepth)); // cerca de la orilla refleja la vegetación oscura
          float lane = 0.8 + 0.4 * (wSlope.x * 3.0 + 0.5 * wSlope.y); // hilos de corriente: el reflejo se rompe
          outgoingLight += sky * (0.02 + 0.98 * fres) * 0.62 * lane * bankDark * (1.0 - wFoam) * smoothstep(-0.05, 0.05, wDepth);
          float a = clamp(diffuseColor.a + fres * 0.8 * smoothstep(-0.05, 0.05, wDepth), 0.0, 1.0);
          gl_FragColor = vec4(outgoingLight, a);
        }`);
    };
    mat.customProgramCacheKey = () => 'creekwater';
    this.material = mat;
    this.mesh = new THREE.Mesh(buildGeometry(hf.creekPath), mat);
    this.mesh.name = 'CreekWater';
    this.mesh.receiveShadow = true;
    this.mesh.castShadow = false;
    this.mesh.renderOrder = 2;
  }

  /** Círculos de espuma [x, z, radio] (pilares, piedras en el agua). Máximo MAX_OBS. */
  setObstacles(list) {
    const arr = this.uniforms.uObs.value;
    for (let i = 0; i < MAX_OBS; i++) {
      const o = list[i];
      if (o) arr[i].set(o[0], o[1], o[2], 0); else arr[i].set(0, 0, 0, 0);
    }
  }

  /** look: el de RenderSystem (rain, night). */
  update(elapsed, look) {
    const U = this.uniforms;
    U.uTime.value = elapsed;
    const rain = look?.rain ? 1 : 0;
    U.uRain.value += (rain - U.uRain.value) * 0.05;
    U.uNight.value = look?.night ? 1 : 0;
  }

  dispose() { this.mesh.geometry.dispose(); this.material.dispose(); this.mesh.removeFromParent(); }
}
