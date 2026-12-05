// Representación visual de una bandera de Conquista: pedestal de hormigón, mástil metálico,
// tela con ondeo por vértices (shader) del color del dueño y anillo de captura adaptado al terreno.
// Geometrías y materiales compartidos entre todas las banderas salvo la tela y el anillo (color propio).
import * as THREE from 'three';

const POLE_HEIGHT = 9;
const CLOTH_W = 2.4;
const CLOTH_H = 1.45;
const CLOTH_MIN_Y = 1.7;               // altura de la tela cuando está "abajo"
const CLOTH_MAX_Y = POLE_HEIGHT - 0.25; // altura de la tela izada

const NEUTRAL = new THREE.Color('#8c8f8a');
let shared = null;

function getShared() {
  if (shared) return shared;
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xb9bcbf, metalness: 0.9, roughness: 0.32 });
  const darkMetal = new THREE.MeshStandardMaterial({ color: 0x3b3e40, metalness: 0.8, roughness: 0.5 });
  const concrete = new THREE.MeshStandardMaterial({ color: 0x8e8a82, metalness: 0, roughness: 0.92 });
  const pole = new THREE.CylinderGeometry(0.055, 0.075, POLE_HEIGHT, 12);
  pole.translate(0, POLE_HEIGHT / 2, 0);
  const finial = new THREE.SphereGeometry(0.11, 12, 8);
  finial.translate(0, POLE_HEIGHT + 0.06, 0);
  const base = new THREE.CylinderGeometry(0.55, 0.7, 0.45, 16);
  base.translate(0, 0.12, 0);
  const collar = new THREE.CylinderGeometry(0.12, 0.12, 0.35, 12);
  collar.translate(0, 0.5, 0);
  const cleat = new THREE.BoxGeometry(0.05, 0.18, 0.05);
  const cloth = new THREE.PlaneGeometry(CLOTH_W, CLOTH_H, 20, 10);
  cloth.translate(CLOTH_W / 2 + 0.07, -CLOTH_H / 2, 0);
  shared = { poleMat, darkMetal, concrete, pole, finial, base, collar, cleat, cloth };
  return shared;
}

/** Material de tela con ondeo en el vertex shader (normales recalculadas por derivada analítica). */
function makeClothMaterial(uniforms) {
  const mat = new THREE.MeshStandardMaterial({
    color: NEUTRAL.clone(), roughness: 0.85, metalness: 0, side: THREE.DoubleSide,
  });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uWind = uniforms.uWind;
    shader.uniforms.uPhase = uniforms.uPhase;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float uTime; uniform float uWind; uniform float uPhase;
        float flagWave(vec2 p, out float dx) {
          float x = p.x; float y = p.y;
          float t = uTime * (3.2 + uWind * 2.5) + uPhase;
          float amp = (0.10 + 0.14 * uWind) * x;
          float a1 = x * 3.1 - t + y * 0.9;
          float a2 = x * 6.7 - t * 1.7 + y * 2.3;
          float w = sin(a1) * amp + sin(a2) * amp * 0.28;
          dx = cos(a1) * 3.1 * amp + sin(a1) * (0.10 + 0.14 * uWind)
             + cos(a2) * 6.7 * amp * 0.28 + sin(a2) * (0.10 + 0.14 * uWind) * 0.28;
          return w;
        }`)
      .replace('#include <beginnormal_vertex>', `
        float fdx; float fw = flagWave(position.xy, fdx);
        vec3 objectNormal = normalize(vec3(-fdx, 0.0, 1.0));
        #ifdef USE_TANGENT
          vec3 objectTangent = vec3( tangent.xyz );
        #endif`)
      .replace('#include <begin_vertex>', `
        vec3 transformed = vec3(position);
        transformed.z += fw;
        transformed.y -= position.x * position.x * 0.035 * (1.0 - uWind);`);
  };
  mat.customProgramCacheKey = () => 'fda-flag-cloth';
  return mat;
}

export class FlagVisual {
  /**
   * @param {object} ctx contexto compartido
   * @param {{id, name, position:THREE.Vector3}} flag
   * @param {number} radius radio de captura (para el anillo)
   */
  constructor(ctx, flag, radius) {
    this.ctx = ctx;
    const s = getShared();
    this.uniforms = {
      uTime: { value: 0 },
      uWind: { value: 0.6 },
      uPhase: { value: Math.random() * 10 },
    };
    const group = new THREE.Group();
    group.name = `Bandera ${flag.id}`;
    group.position.copy(flag.position);

    const add = (geo, mat, cast = true) => {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = cast; m.receiveShadow = true;
      group.add(m);
      return m;
    };
    add(s.base, s.concrete);
    add(s.collar, s.darkMetal);
    add(s.pole, s.poleMat);
    add(s.finial, s.poleMat);
    const cleat = add(s.cleat, s.darkMetal, false);
    cleat.position.set(0.08, 1.3, 0);

    this.clothMat = makeClothMaterial(this.uniforms);
    this.cloth = new THREE.Mesh(s.cloth, this.clothMat);
    this.cloth.castShadow = true;
    this.cloth.receiveShadow = true;
    this.cloth.position.y = CLOTH_MIN_Y;
    this.clothPivot = new THREE.Group();
    this.clothPivot.add(this.cloth);
    group.add(this.clothPivot);

    this.ring = this._buildRing(flag.position, radius);
    if (this.ring) ctx.scene.add(this.ring);

    this.group = group;
    ctx.scene.add(group);

    this._color = NEUTRAL.clone();
    this._targetColor = NEUTRAL.clone();
    this._height = 0;
  }

  /** Anillo plano que sigue la altura del terreno marcando el radio de captura. */
  _buildRing(center, radius) {
    const { physics } = this.ctx;
    const seg = 72;
    const inner = radius - 0.18, outer = radius + 0.18;
    const pos = new Float32Array((seg + 1) * 2 * 3);
    const idx = [];
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2;
      const c = Math.cos(a), sn = Math.sin(a);
      for (let k = 0; k < 2; k++) {
        const r = k === 0 ? inner : outer;
        const x = center.x + c * r, z = center.z + sn * r;
        let y = 0;
        try { y = physics.getHeightAt(x, z); } catch { y = center.y; }
        const o = (i * 2 + k) * 3;
        pos[o] = x; pos[o + 1] = y + 0.07; pos[o + 2] = z;
      }
      if (i < seg) {
        const a0 = i * 2, b0 = a0 + 1, a1 = a0 + 2, b1 = a0 + 3;
        idx.push(a0, a1, b0, b0, a1, b1);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    this.ringMat = new THREE.MeshBasicMaterial({
      color: NEUTRAL.clone(), transparent: true, opacity: 0.45, depthWrite: false,
      side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, fog: true,
    });
    const mesh = new THREE.Mesh(geo, this.ringMat);
    mesh.renderOrder = 2;
    mesh.frustumCulled = true;
    return mesh;
  }

  /**
   * @param {number} control -1 (rojo) .. 0 (neutral) .. +1 (azul)
   * @param {object} teams config.teams
   */
  setState(control, teams) {
    const a = Math.abs(control);
    if (a < 0.01) this._targetColor.copy(NEUTRAL);
    else this._targetColor.set(control > 0 ? teams.blue.color : teams.red.color);
    this._height = a;
  }

  update(dt, elapsed, windDir, windStrength) {
    this.uniforms.uTime.value = elapsed;
    this.uniforms.uWind.value = windStrength;
    if (windDir) this.clothPivot.rotation.y = Math.atan2(-windDir.y, windDir.x);
    const targetY = CLOTH_MIN_Y + (CLOTH_MAX_Y - CLOTH_MIN_Y) * this._height;
    const k = 1 - Math.exp(-dt * 4);
    this.cloth.position.y += (targetY - this.cloth.position.y) * k;
    this._color.lerp(this._targetColor, 1 - Math.exp(-dt * 3));
    this.clothMat.color.copy(this._color);
    if (this.ringMat) this.ringMat.color.copy(this._color);
  }

  dispose() {
    this.ctx.scene.remove(this.group);
    if (this.ring) { this.ctx.scene.remove(this.ring); this.ring.geometry.dispose(); this.ringMat.dispose(); }
    this.clothMat.dispose();
  }
}
