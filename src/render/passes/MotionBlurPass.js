// Desenfoque de movimiento de cámara: reproyecta cada píxel con la matriz vista-proyección del frame
// anterior y desenfoca a lo largo de la velocidad en pantalla. Va antes del viewmodel (el arma no se emborrona).
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tColor;
uniform highp sampler2D tDepth;
uniform mat4 projInv;
uniform mat4 camWorld;
uniform mat4 prevViewProj;
uniform float scale;
uniform float maxLen;
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
void main() {
  vec4 c = textureLod(tColor, vUv, 0.0);
  float d = textureLod(tDepth, vUv, 0.0).x;
  vec4 vp = projInv * vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  vp.xyz /= vp.w;
  vec4 wp = camWorld * vec4(vp.xyz, 1.0);
  vec4 pc = prevViewProj * wp;
  if (pc.w <= 0.0) { gl_FragColor = c; return; }
  vec2 puv = pc.xy / pc.w * 0.5 + 0.5;
  vec2 vel = (vUv - puv) * scale;
  float l = length(vel);
  if (l < 0.0006) { gl_FragColor = c; return; }
  if (l > maxLen) vel *= maxLen / l;
  vec3 acc = vec3(0.0);
  float j = hash12(gl_FragCoord.xy) - 0.5;
  for (int i = 0; i < MB_SAMPLES; i++) {
    float t = (float(i) + 0.5 + j) / float(MB_SAMPLES) - 0.5;
    acc += textureLod(tColor, vUv - vel * t, 0.0).rgb;
  }
  gl_FragColor = vec4(acc / float(MB_SAMPLES), c.a);
}`;

export class MotionBlurPass extends Pass {
  constructor(camera, shared, samples = 10) {
    super();
    this.camera = camera;
    this.shared = shared;
    this.intensity = 0.5;  // fracción del obturador (0.5 = 180º)
    this.prevViewProj = new THREE.Matrix4();
    this._curViewProj = new THREE.Matrix4();
    this._prevPos = new THREE.Vector3();
    this._pos = new THREE.Vector3();
    this._hasPrev = false;
    this.material = new THREE.ShaderMaterial({
      defines: { MB_SAMPLES: samples },
      uniforms: {
        tColor: { value: null },
        tDepth: { value: shared.depthTexture },
        projInv: { value: camera.projectionMatrixInverse },
        camWorld: { value: camera.matrixWorld },
        prevViewProj: { value: this.prevViewProj },
        scale: { value: 0 },
        maxLen: { value: 0.035 },
      },
      vertexShader: VERT,
      fragmentShader: FRAG,
      blending: THREE.NoBlending,
      depthTest: false,
      depthWrite: false,
    });
    this.fsQuad = new FullScreenQuad(this.material);
  }

  render(renderer, writeBuffer, readBuffer, deltaTime) {
    const cam = this.camera;
    this._curViewProj.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    this._pos.setFromMatrixPosition(cam.matrixWorld);
    // Si la cámara "teletransporta" (reaparición, cambio de modo) no desenfocamos.
    if (!this._hasPrev || this._pos.distanceToSquared(this._prevPos) > 25) {
      this.prevViewProj.copy(this._curViewProj);
    }
    const dt = Math.max(1 / 240, this.shared.dt || deltaTime || 1 / 60);
    const u = this.material.uniforms;
    u.tColor.value = readBuffer.texture;
    u.tDepth.value = this.shared.depthTexture;
    u.scale.value = this.intensity * Math.min(2, (1 / 60) / dt);
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.fsQuad.render(renderer);

    this.prevViewProj.copy(this._curViewProj);
    this._prevPos.copy(this._pos);
    this._hasPrev = true;
  }

  dispose() {
    this.material.dispose();
    this.fsQuad.dispose();
  }
}
