// Profundidad de campo tipo bokeh (disco con espiral de ángulo áureo) usando la profundidad del WorldPass.
// Barato: un solo pase a resolución completa y solo se ejecuta mientras `strength` > 0 (ADS).
// Autoenfoque: si focusDistance <= 0 enfoca lo que hay en el centro de la pantalla.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tColor;
uniform highp sampler2D tDepth;
uniform vec2 texel;
uniform float cameraNear;
uniform float cameraFar;
uniform float focusDistance;
uniform float aperture;
uniform float maxBlur;
uniform float strength;
#include <packing>

float viewZ(vec2 uv) {
  return -perspectiveDepthToViewZ(textureLod(tDepth, uv, 0.0).x, cameraNear, cameraFar);
}
float coc(float z, float f) {
  return clamp(abs(1.0 - f / max(z, 1e-3)) * aperture, 0.0, 1.0) * maxBlur * strength;
}

void main() {
  vec3 c0 = textureLod(tColor, vUv, 0.0).rgb;
  float f = focusDistance;
  if (f <= 0.0) {
    f = 0.0;
    f += viewZ(vec2(0.5, 0.5));
    f += viewZ(vec2(0.5 - 0.01, 0.5));
    f += viewZ(vec2(0.5 + 0.01, 0.5));
    f += viewZ(vec2(0.5, 0.5 - 0.015));
    f += viewZ(vec2(0.5, 0.5 + 0.015));
    f *= 0.2;
  }
  f = clamp(f, 0.5, 400.0);
  float zc = viewZ(vUv);
  float cc = coc(zc, f);
  if (cc < 0.5) { gl_FragColor = vec4(c0, 1.0); return; }

  vec3 acc = c0;
  float wsum = 1.0;
  for (int i = 0; i < DOF_SAMPLES; i++) {
    float fi = float(i) + 0.5;
    float r = sqrt(fi / float(DOF_SAMPLES)) * cc;
    float a = fi * 2.39996323;
    vec2 uv = vUv + vec2(cos(a), sin(a)) * r * texel;
    float z = viewZ(uv);
    float cs = coc(z, f);
    if (z > zc) cs = min(cs, cc); // el fondo no se derrama sobre el primer plano
    float w = smoothstep(r - 1.0, r + 1.0, cs);
    vec3 s = textureLod(tColor, uv, 0.0).rgb;
    // Realce suave de luces para un bokeh más "fotográfico".
    float l = dot(s, vec3(0.2126, 0.7152, 0.0722));
    w *= 1.0 + smoothstep(1.0, 4.0, l) * 2.0;
    acc += s * w;
    wsum += w;
  }
  gl_FragColor = vec4(acc / wsum, 1.0);
}`;

export class DOFPass extends Pass {
  constructor(camera, shared, samples = 32) {
    super();
    this.camera = camera;
    this.shared = shared;
    this.material = new THREE.ShaderMaterial({
      defines: { DOF_SAMPLES: samples },
      uniforms: {
        tColor: { value: null },
        tDepth: { value: shared.depthTexture },
        texel: { value: new THREE.Vector2(1, 1) },
        cameraNear: { value: 0.1 },
        cameraFar: { value: 1000 },
        focusDistance: { value: 0 },
        aperture: { value: 0.6 },
        maxBlur: { value: 7 },
        strength: { value: 0 },
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      blending: THREE.NoBlending,
      depthTest: false,
      depthWrite: false,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }

  setSize(width, height) {
    this.material.uniforms.texel.value.set(1 / Math.max(1, width), 1 / Math.max(1, height));
    // El radio máximo escala con la resolución (pensado para 1080p).
    this.material.uniforms.maxBlur.value = 7 * Math.max(0.5, height / 1080);
  }

  render(renderer, writeBuffer, readBuffer) {
    const u = this.material.uniforms;
    const dof = this.shared.dof;
    u.tColor.value = readBuffer.texture;
    u.tDepth.value = this.shared.depthTexture;
    u.cameraNear.value = this.camera.near;
    u.cameraFar.value = this.camera.far;
    u.focusDistance.value = dof.focusDistance;
    u.aperture.value = dof.aperture;
    u.strength.value = dof.strength;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.fsQuad.render(renderer);
  }

  dispose() {
    this.material.dispose();
    this.fsQuad.dispose();
  }
}
