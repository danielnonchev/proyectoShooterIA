// Hierba instanciada en GPU: las matas se reparten por "wrap" alrededor de la cámara (sin trabajo de CPU por frame),
// toman altura y densidad de texturas (heightmap + splat) y se mecen con el viento.
// Cada mata son varias briznas finas y curvadas que se estrechan hasta la punta; altura, inclinación, curvatura y
// tono se sortean por brizna en el shader (no hay dos matas iguales). Hay hierba seca mezclada, flores silvestres
// sueltas y la hierba se aplasta alrededor del jugador y de los soldados cercanos.
import * as THREE from 'three';
import { HF_HALF, HF_N } from './layout.js';
import { mulberry32 } from '../core/noise.js';
import { GLSL_TERRAIN_H } from './ground.js';

export const GRASS_MAX = 64000;
const RANGE = 96;      // lado del cuadrado de reparto (m) del anillo lejano
const NEAR_R = 12;     // radio (m) del anillo cercano, con matas detalladas y flores
const NEAR_RANGE = 26; // lado del cuadrado de reparto del anillo cercano
const PUSHERS = 8; // posiciones que aplastan la hierba

/**
 * Geometría de una mata. Por vértice: aT (0 base → 1 punta), aSide (-1/1, 0 en la punta) y aBlade (índice de brizna;
 * -1 = flor). La forma real se calcula en el shader.
 * @param blades número de briznas
 * @param rows filas intermedias (sin contar la punta)
 * @param flower añade una flor (dos quads cruzados) en la punta
 */
function makeTuftGeometry(blades, rows, flower) {
  const pos = [], idx = [], tt = [], side = [], bl = [];
  for (let b = 0; b < blades; b++) {
    const base = tt.length;
    for (let r = 0; r < rows; r++) {
      const t = rows === 2 ? [0, 0.5][r] : [0, 0.38, 0.72][r];
      tt.push(t, t); side.push(-1, 1); bl.push(b, b);
    }
    tt.push(1); side.push(0); bl.push(b); // punta
    for (let r = 0; r < rows - 1; r++) {
      const a = base + r * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const a = base + (rows - 1) * 2, tip = base + rows * 2;
    idx.push(a, a + 1, tip);
  }
  if (flower) {
    // dos quads cruzados: aT = 2 + esquina (0..3), aSide = plano (0/1)
    for (let p = 0; p < 2; p++) {
      const base = tt.length;
      for (let c = 0; c < 4; c++) { tt.push(2 + c); side.push(p); bl.push(-1); }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  const n = tt.length;
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('aT', new THREE.Float32BufferAttribute(tt, 1));
  g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1));
  g.setAttribute('aBlade', new THREE.Float32BufferAttribute(bl, 1));
  g.setIndex(idx);
  return g;
}

export class GrassField {
  constructor(heightTex, splatA, splatB, wind) {
    this.wind = wind;
    const seedAttr = (seed, n) => {
      const rand = mulberry32(seed), a = new Float32Array(n * 2);
      for (let i = 0; i < n * 2; i++) a[i] = rand();
      return new THREE.InstancedBufferAttribute(a, 2);
    };
    // Dos anillos: cerca, matas detalladas (7 briznas curvas de 3 tramos + flores); lejos, matas ligeras
    // (4 briznas de 2 tramos). En calidad baja solo hay matas ligeras.
    this.nearMax = Math.ceil(GRASS_MAX * (NEAR_RANGE * NEAR_RANGE) / (RANGE * RANGE));
    this.geoNear = makeTuftGeometry(7, 3, true);
    this.geoFar = makeTuftGeometry(4, 2, false);
    this.geoNear.setAttribute('aSeed', seedAttr(778, this.nearMax));
    this.geoFar.setAttribute('aSeed', seedAttr(777, GRASS_MAX));
    this.geoNear.instanceCount = 0; this.geoFar.instanceCount = 0;

    this.uniforms = {
      uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uWind: { value: new THREE.Vector3(1, 0, 0) },
      uHeightTex: { value: heightTex }, uSplatA: { value: splatA }, uSplatB: { value: splatB },
      uRadius: { value: 56 },
      uPush: { value: Array.from({ length: PUSHERS }, () => new THREE.Vector4(0, 0, 0, 0)) },
    };
    this.matNear = this._material({ uRange: { value: NEAR_RANGE }, uRing: { value: new THREE.Vector2(NEAR_R, 1) }, uBladeW: { value: 1 } });
    this.matFar = this._material({ uRange: { value: RANGE }, uRing: { value: new THREE.Vector2(NEAR_R, 2) }, uBladeW: { value: 1 } });
    this.meshNear = this._mesh(this.geoNear, this.matNear, 'GrassNear');
    this.meshFar = this._mesh(this.geoFar, this.matFar, 'GrassFar');
    this.mesh = new THREE.Group();
    this.mesh.name = 'Grass';
    this.mesh.add(this.meshNear, this.meshFar);
    this._pushList = [];
  }

  _mesh(geo, mat, name) {
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.frustumCulled = false;
    m.castShadow = false;
    m.receiveShadow = true;
    m.renderOrder = 1;
    return m;
  }

  /** local: uniformes propios del anillo (uRange, uRing = (radio, modo 0 todo · 1 cerca · 2 lejos), uBladeW). */
  _material(local) {
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
    const U = { ...this.uniforms, ...local };
    mat.userData.local = local;
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, U);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', /* glsl */`#include <common>
        attribute vec2 aSeed; attribute float aT; attribute float aSide; attribute float aBlade;
        uniform float uTime; uniform vec3 uCam; uniform vec3 uWind; uniform float uRadius; uniform float uBladeW;
        uniform float uRange; uniform vec2 uRing;
        uniform vec4 uPush[${PUSHERS}];
        uniform sampler2D uHeightTex; uniform sampler2D uSplatA; uniform sampler2D uSplatB;
        varying float vT; varying vec3 vTint; varying float vAO;
        float h21(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        ${GLSL_TERRAIN_H}`)
        // Todo el cálculo va aquí (antes que begin_vertex) para poder dar a cada brizna su normal.
        .replace('#include <beginnormal_vertex>', /* glsl */`
        vec3 objectNormal = vec3(0.0, 1.0, 0.0);
        #ifdef USE_TANGENT
          vec3 objectTangent = vec3( tangent.xyz );
        #endif
        vec3 gPos = vec3(0.0, -1000.0, 0.0);
        vT = 0.0; vTint = vec3(0.0); vAO = 1.0;
        {
          float R = uRange;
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
          // reparto entre anillos con borde difuso (la densidad total se mantiene)
          float ringD = uRing.x + (h21(aSeed * 3.3 + 7.7) - 0.5) * 3.0;
          if (uRing.y > 0.5 && uRing.y < 1.5 && dist > ringD) keep = 0.0;
          if (uRing.y > 1.5 && dist < ringD) keep = 0.0;
          bool isFlower = aBlade < -0.5;
          float wheat = sB.r;
          // flores: pocas, en hierba verde y no en el rastrojo
          float flowerOn = step(h21(aSeed * 7.31 + 0.5), 0.045 * (1.0 - wheat) * (1.0 - sB.b));
          if (isFlower && flowerOn < 0.5) keep = 0.0;
          if (inside && keep > 0.01) {
            float y0 = terrainMeshH(uHeightTex, wxz);
            // manchas de hierba más alta/baja y más seca a escala de varios metros
            float patchN = 0.5 + 0.5 * sin(wxz.x * 0.11 + 1.7 * sin(wxz.y * 0.083)) * sin(wxz.y * 0.13 + 1.3 * sin(wxz.x * 0.07));
            float tuftH = (0.26 + 0.34 * r2 + 0.22 * patchN) * (1.0 + wheat * 0.7) * (0.45 + 0.55 * fade);
            float ang0 = r3 * 6.2831;
            // brizna: posición en la mata, orientación, inclinación, curvatura, altura y tono propios
            float bi = isFlower ? 0.0 : aBlade;
            vec2 bs = aSeed + vec2(bi * 0.173, bi * 0.311);
            float b1 = h21(bs * 31.7 + 0.7), b2 = h21(bs * 17.3 + 2.9), b3 = h21(bs * 59.1 + 4.3), b4 = h21(bs * 7.9 + 8.1);
            float bAng = ang0 + bi * 2.39996 + b1 * 0.9;
            vec2 bDir = vec2(cos(bAng), sin(bAng));
            vec2 bOff = bDir * (0.015 + 0.07 * b2);
            float bH = tuftH * (0.55 + 0.6 * b3);
            float lean = 0.06 + 0.3 * b4 * b4;                // cuánto se tumba la brizna hacia fuera
            float bW = (0.014 + 0.012 * b1) * uBladeW * (1.0 + 0.6 * wheat) * (1.0 + dist * 0.035); // más anchas a lo lejos: cubren igual con menos matas
            // aplastamiento: empuja la mata lejos de cada posición y la tumba
            vec2 bend = vec2(0.0); float flatK = 0.0;
            for (int k = 0; k < ${PUSHERS}; k++) {
              vec4 P = uPush[k];
              if (P.z <= 0.0) continue;
              vec2 dv = wxz - P.xy;
              float dd = length(dv);
              float f = (1.0 - smoothstep(P.z * 0.35, P.z, dd)) * P.w;
              if (f > 0.0) { bend += (dd > 0.001 ? dv / dd : bDir) * f; flatK = max(flatK, f); }
            }
            // viento: balanceo en onda + ráfagas (fase propia por brizna)
            float ph = dot(wxz, vec2(0.21, 0.17)) + uTime * (1.4 + uWind.z * 0.5) + b1 * 1.7;
            float gust = 0.55 + 0.45 * sin(dot(wxz, uWind.xy) * 0.045 - uTime * 0.7);
            float sway = (sin(ph) * 0.5 + sin(ph * 2.3 + r1 * 6.0) * 0.25 + 0.35) * uWind.z * gust;
            vec3 lp;
            if (!isFlower) {
              float t = aT;
              float tw = t * t;
              // perfil: ancho que se estrecha hacia la punta, curva hacia fuera (parábola)
              float w = bW * (1.0 - t * 0.85);
              vec2 perp = vec2(-bDir.y, bDir.x);
              vec2 out2 = bDir * lean * bH * tw;
              out2 += uWind.xy * sway * 0.32 * tw * bH;
              out2 += bend * (0.35 + 0.65 * bH) * (0.4 * t + 0.6 * tw) * 1.1;
              float hh = bH * t * (1.0 - 0.28 * lean * tw);
              hh *= 1.0 - flatK * 0.78 * t;
              hh -= abs(sway) * 0.06 * tw * bH;
              lp = vec3(bOff.x + perp.x * w * aSide + out2.x, hh, bOff.y + perp.y * w * aSide + out2.y);
              // normal: hacia arriba con algo de la cara de la brizna (para que no se vean planas)
              objectNormal = normalize(vec3(bDir.x * 0.45 * aSide, 1.0, bDir.y * 0.45 * aSide) + vec3(bend.x, 0.0, bend.y) * 0.5);
              vT = t;
              float dry = clamp(wheat + step(0.86, b2) * 0.85 + 0.1 * patchN * r2, 0.0, 1.0);
              vec3 baseG = mix(vec3(0.045, 0.075, 0.02), vec3(0.07, 0.085, 0.03), b4);
              vec3 tipG = mix(vec3(0.11, 0.19, 0.035), vec3(0.18, 0.23, 0.05), b1);
              tipG = mix(tipG, vec3(0.11, 0.18, 0.08), r3 * 0.5);
              vec3 baseD = vec3(0.22, 0.17, 0.08), tipD = mix(vec3(0.42, 0.35, 0.18), vec3(0.55, 0.46, 0.27), b3);
              vTint = mix(mix(baseG, tipG, t), mix(baseD, tipD, t), dry);
              vAO = mix(0.4, 1.0, smoothstep(0.0, 0.7, t)) * (1.0 - flatK * 0.25);
            } else {
              // flor: dos quads cruzados en la punta de la brizna 0
              float c = aT - 2.0;
              vec2 q = vec2(c == 0.0 ? -1.0 : c == 2.0 ? 1.0 : 0.0, c == 1.0 ? -1.0 : c == 3.0 ? 1.0 : 0.0); // rombo
              float s = 0.034 + 0.022 * b2;
              float bH0 = tuftH * 1.05;
              vec2 out2 = bDir * lean * bH0 + uWind.xy * sway * 0.32 * bH0 + bend * (0.35 + 0.65 * bH0) * 1.1;
              vec3 ctr = vec3(bOff.x + out2.x, bH0 * (1.0 - flatK * 0.78), bOff.y + out2.y);
              vec3 ax = aSide < 0.5 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 0.0, 1.0);
              lp = ctr + ax * q.x * s + vec3(0.0, q.y * s * 0.7, 0.0);
              float fc = h21(aSeed * 3.77 + 1.9);
              vTint = fc < 0.4 ? vec3(0.42, 0.04, 0.02) : fc < 0.62 ? vec3(0.5, 0.48, 0.42) : fc < 0.84 ? vec3(0.55, 0.4, 0.04) : vec3(0.22, 0.12, 0.38);
              vT = 1.0; vAO = 0.9;
            }
            gPos = vec3(wxz.x, y0 - 0.02, wxz.y) + lp;
          }
        }`)
        .replace('#include <begin_vertex>', 'vec3 transformed = gPos;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vT; varying vec3 vTint; varying float vAO;')
        .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = vTint * (vAO * (0.85 + 0.45 * vT));');
    };
    mat.customProgramCacheKey = () => 'grassfield2';
    return mat;
  }

  setDensity(d, drawDistance = 500) {
    d = Math.min(1, Math.max(0, d));
    const lite = d <= 0.2;
    // Baja: solo el anillo lejano (matas ligeras, algo más anchas y algo más numerosas; mismo coste de vértices
    // que la hierba antigua). Resto: anillo cercano detallado + lejano.
    this.geoNear.instanceCount = lite ? 0 : Math.round(this.nearMax * d);
    this.geoFar.instanceCount = Math.round(GRASS_MAX * Math.min(1, lite ? d * 1.5 : d));
    this.matFar.userData.local.uRing.value.y = lite ? 0 : 2;
    this.matFar.userData.local.uBladeW.value = lite ? 1.8 : 1.15;
    this.meshNear.visible = !lite;
    this.uniforms.uRadius.value = d > 0.6 ? 56 : d > 0.3 ? 50 : 42;
  }

  /** entities: lista de {position, alive, height}; se usan las PUSHERS más cercanas a la cámara. */
  update(elapsed, camera, entities) {
    const U = this.uniforms;
    U.uTime.value = elapsed;
    U.uCam.value.copy(camera.position);
    const w = this.wind;
    U.uWind.value.set(w.direction.x, w.direction.y, w.strength);
    const P = U.uPush.value;
    for (const v of P) v.z = 0;
    if (!entities) return;
    const cx = camera.position.x, cz = camera.position.z;
    const list = this._pushList;
    list.length = 0;
    for (const e of entities) {
      if (!e.position || e.alive === false) continue;
      const dx = e.position.x - cx, dz = e.position.z - cz, d2 = dx * dx + dz * dz;
      if (d2 < 45 * 45) list.push(d2, e);
    }
    // selección de los más cercanos (lista corta: inserción)
    let n = 0;
    while (n < PUSHERS && list.length) {
      let bi = 0;
      for (let i = 2; i < list.length; i += 2) if (list[i] < list[bi]) bi = i;
      const e = list[bi + 1];
      const prone = (e.height ?? 1.8) < 0.9;
      P[n++].set(e.position.x, e.position.z, prone ? 1.05 : 0.6, 1);
      list.splice(bi, 2);
    }
  }

  dispose() {
    for (const o of [this.geoNear, this.geoFar, this.matNear, this.matFar]) o.dispose();
    this.mesh.removeFromParent();
  }
}
