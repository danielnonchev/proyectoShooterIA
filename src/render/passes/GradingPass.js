// Gradación de color cinematográfica (en HDR lineal, antes del OutputPass que aplica ACES + sRGB):
// tono partido frío/cálido, contraste logarítmico, desaturación ligera, viñeta, grano de película,
// aberración cromática en los bordes y destello de lente procedural del sol.
// Además implementa los efectos de pantalla de setPostEffect: damageVignette, suppression y flash.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tDiffuse;
uniform highp sampler2D tDepth;
uniform float time;
uniform float aspect;
uniform float contrast;
uniform float saturation;
uniform vec3 shadowTint;
uniform vec3 highlightTint;
uniform float vignette;
uniform float grain;
uniform float chroma;
uniform float damage;
uniform float suppression;
uniform float flash;
uniform float shock;
uniform float lensDirt;
uniform float flare;
uniform vec2 sunUv;
uniform float sunVis;
uniform vec3 sunColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x), mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x), f.y);
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float ghost(vec2 uv, vec2 center, float radius, float soft) {
  float d = length((uv - center) * vec2(aspect, 1.0));
  return 1.0 - smoothstep(radius * (1.0 - soft), radius, d);
}

void main() {
  vec2 uv = vUv;
  vec2 dc = uv - 0.5;
  vec2 dca = dc * vec2(aspect, 1.0);
  float r2 = dot(dc, dc);
  vec2 caOff = dc * r2 * (chroma + suppression * 0.02 + shock * 0.05);
  // Aturdimiento: la imagen se tambalea un poco.
  if (shock > 0.01) uv += vec2(sin(time * 2.1), cos(time * 1.7)) * 0.004 * shock;

  vec3 col;
  if (suppression > 0.01) {
    // Desenfoque radial (visión de túnel) bajo supresión.
    col = vec3(0.0);
    float amt = suppression * 0.06 * (0.25 + r2 * 3.0);
    for (int i = 0; i < 8; i++) {
      float s = 1.0 - amt * float(i) / 7.0;
      vec2 suv = 0.5 + dc * s;
      col.r += textureLod(tDiffuse, suv + caOff, 0.0).r;
      col.g += textureLod(tDiffuse, suv, 0.0).g;
      col.b += textureLod(tDiffuse, suv - caOff, 0.0).b;
    }
    col *= 0.125;
  } else {
    col.r = texture2D(tDiffuse, uv + caOff).r;
    col.g = texture2D(tDiffuse, uv).g;
    col.b = texture2D(tDiffuse, uv - caOff).b;
  }
  // Visión doble (conmoción por una explosión cercana).
  if (shock > 0.01) {
    vec2 g = vec2(sin(time * 1.3) * 0.7 + 0.3, cos(time * 0.9) * 0.5) * 0.018 * shock;
    vec3 ghostCol = textureLod(tDiffuse, uv + g, 0.0).rgb;
    col = mix(col, ghostCol, 0.42 * min(shock * 1.4, 1.0));
  }

#ifdef USE_FLARE
  if (flare * sunVis > 0.001) {
    float occ = 0.0;
    for (int i = -1; i <= 1; i++) {
      for (int j = -1; j <= 1; j++) {
        vec2 o = sunUv + vec2(float(i) * 0.008 / aspect, float(j) * 0.008);
        if (o.x > 0.0 && o.x < 1.0 && o.y > 0.0 && o.y < 1.0) occ += step(0.999999, textureLod(tDepth, o, 0.0).x);
      }
    }
    float vis = occ / 9.0 * sunVis * flare;
    if (vis > 0.001) {
      vec2 sd = (uv - sunUv) * vec2(aspect, 1.0);
      float dist = length(sd);
      vec3 fl = sunColor * (exp(-dist * 7.0) * 0.45 + exp(-abs(sd.y) * 180.0) * exp(-abs(sd.x) * 2.2) * 0.35);
      vec2 axis = vec2(0.5) - sunUv;
      fl += ghost(uv, sunUv + axis * 0.55, 0.035, 0.6) * vec3(0.20, 0.16, 0.08);
      fl += ghost(uv, sunUv + axis * 1.25, 0.07, 0.5) * vec3(0.06, 0.10, 0.14);
      fl += ghost(uv, sunUv + axis * 1.6, 0.025, 0.4) * vec3(0.16, 0.10, 0.05);
      fl += ghost(uv, sunUv + axis * 2.1, 0.12, 0.7) * vec3(0.05, 0.07, 0.06);
      float ring = ghost(uv, sunUv + axis * 1.0, 0.24, 0.12) - ghost(uv, sunUv + axis * 1.0, 0.215, 0.12);
      fl += max(ring, 0.0) * vec3(0.04, 0.035, 0.025);
      col += fl * vis;
    }
  }
#endif

  col = max(col, vec3(0.0));

  // Tono partido: sombras frías (verde azulado), luces cálidas.
  float L = luma(col);
  col *= mix(shadowTint, highlightTint, smoothstep(0.03, 1.0, L));

  // Contraste en espacio logarítmico alrededor del gris medio (válido en HDR).
  col = 0.18 * pow(col / 0.18 + 1e-6, vec3(contrast));

  // Saturación (la supresión y el daño desaturan).
  L = luma(col);
  float sat = saturation * (1.0 - 0.75 * suppression) * (1.0 - 0.4 * damage) * (1.0 - 0.55 * shock);
  col = max(mix(vec3(L), col, sat), vec3(0.0));

  // Viñeta.
  float rv = length(dca);
  float v = smoothstep(1.05, 0.25, rv);
  col *= mix(1.0, v, clamp(vignette + suppression * 0.45 + shock * 0.5, 0.0, 1.0));

  // Tierra y polvo pegados a la "lente" tras una explosión cercana (más en los bordes).
  if (lensDirt > 0.01) {
    vec2 q = uv * vec2(aspect, 1.0);
    float m = vnoise(q * 7.0) * 0.55 + vnoise(q * 19.0 + 3.1) * 0.3 + vnoise(q * 53.0 + 7.7) * 0.15;
    float edgeK = 0.45 + 0.9 * smoothstep(0.15, 0.75, length(dca));
    float spots = smoothstep(0.6, 0.78, m * edgeK + (1.0 - lensDirt) * 0.35);
    float specks = step(0.985, hash12(floor(gl_FragCoord.xy / 3.0))) * smoothstep(0.3, 0.7, edgeK - 0.4);
    float a = clamp((spots * 0.85 + specks * 0.6) * lensDirt, 0.0, 0.9);
    col = mix(col, vec3(0.16, 0.12, 0.08) * (0.3 + L), a);
  }

  // Viñeta roja de daño, pulsante.
  float edge = smoothstep(0.3, 0.95, rv);
  float pulse = 0.78 + 0.22 * sin(time * 7.0);
  col = mix(col, vec3(0.22, 0.008, 0.006) * (0.5 + L), clamp(edge * damage * pulse * 1.15, 0.0, 0.88));

  // Destello blanco (explosión cercana).
  col = mix(col, vec3(5.0), clamp(flash, 0.0, 1.0) * 0.92);

  // Grano de película (proporcional a la luminancia, más visible en medios tonos).
  float n = hash12(gl_FragCoord.xy + fract(time * 7.31) * vec2(419.0, 173.0)) - 0.5;
  col *= 1.0 + n * grain * 2.0;
  col += n * grain * 0.012;

  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}`;

export class GradingPass extends Pass {
  constructor(shared, { flare = false } = {}) {
    super();
    this.shared = shared;
    const defines = {};
    if (flare && shared.depthTexture) defines.USE_FLARE = '';
    this.material = new THREE.ShaderMaterial({
      defines,
      uniforms: {
        tDiffuse: { value: null },
        tDepth: { value: shared.depthTexture },
        time: { value: 0 },
        aspect: { value: 1 },
        contrast: { value: 1.1 },
        saturation: { value: 0.86 },
        shadowTint: { value: new THREE.Vector3(0.93, 0.99, 1.06) },
        highlightTint: { value: new THREE.Vector3(1.06, 1.0, 0.91) },
        vignette: { value: 0.32 },
        grain: { value: 0.035 },
        chroma: { value: 0.006 },
        damage: { value: 0 },
        suppression: { value: 0 },
        flash: { value: 0 },
        shock: { value: 0 },
        lensDirt: { value: 0 },
        flare: { value: 1 },
        sunUv: { value: shared.sunUv },
        sunVis: { value: 0 },
        sunColor: { value: shared.sunColorVec },
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      blending: THREE.NoBlending,
      depthTest: false,
      depthWrite: false,
    });
    this.uniforms = this.material.uniforms;
    this.fsQuad = new FullScreenQuad(this.material);
  }

  setSize(width, height) {
    this.uniforms.aspect.value = width / Math.max(1, height);
  }

  render(renderer, writeBuffer, readBuffer) {
    const u = this.uniforms;
    const s = this.shared;
    u.tDiffuse.value = readBuffer.texture;
    u.tDepth.value = s.depthTexture;
    u.time.value = s.time;
    u.damage.value = s.post.damageVignette;
    u.suppression.value = s.post.suppression;
    u.flash.value = s.post.flash;
    u.shock.value = s.post.shock || 0;
    u.lensDirt.value = s.post.lensDirt || 0;
    u.sunVis.value = s.sunVisibility;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.fsQuad.render(renderer);
  }

  dispose() {
    this.material.dispose();
    this.fsQuad.dispose();
  }
}
