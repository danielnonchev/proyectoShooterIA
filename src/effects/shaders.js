// GLSL de Efectos: partículas iluminadas/aditivas (alfa premultiplicado), bola de fuego, onda de choque.
// Todos los materiales de efectos usan mezcla premultiplicada: rgb = color * a, alpha = a * (1 - aditivo).
// Así fuego (aditivo) y humo (normal) se dibujan en el MISMO draw call, correctamente ordenados.

// Simplex 3D (Ashima Arts / Stefan Gustavson, licencia MIT).
export const NOISE_GLSL = /* glsl */`
vec3 fx_mod289(vec3 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 fx_mod289(vec4 x){ return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 fx_permute(vec4 x){ return fx_mod289(((x * 34.0) + 1.0) * x); }
vec4 fx_taylorInvSqrt(vec4 r){ return 1.79284291400159 - 0.85373472095314 * r; }
float fx_snoise(vec3 v){
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = fx_mod289(i);
  vec4 p = fx_permute(fx_permute(fx_permute(
            i.z + vec4(0.0, i1.z, i2.z, 1.0))
          + i.y + vec4(0.0, i1.y, i2.y, 1.0))
          + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = fx_taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
float fx_fbm(vec3 p){
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * fx_snoise(p); p = p * 2.03 + vec3(1.7, 9.2, 4.1); a *= 0.5; }
  return s;
}
`;

// Niebla manual compatible con alfa premultiplicado: la parte "normal" tiende al color de la niebla,
// la parte aditiva se apaga con la distancia.
const FOG_APPLY = /* glsl */`
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      float fxFog = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
    #else
      float fxFog = smoothstep(fogNear, fogFar, vFogDepth);
    #endif
    fxFog *= mix(1.0, 0.55, fxAdd);
    vec3 fxNormalPart = mix(fxCol, fogColor, fxFog);
    vec3 fxAddPart = fxCol * (1.0 - fxFog);
    fxCol = mix(fxNormalPart, fxAddPart, fxAdd);
  #endif
`;

// ───────────────────────── Partículas ─────────────────────────
export const PARTICLE_VERT = /* glsl */`
attribute vec4 iPos;    // xyz, tamaño
attribute vec4 iVel;    // velocidad xyz, estiramiento (s): longitud extra = |v| * s
attribute vec4 iColor;  // rgb (HDR), alfa
attribute vec4 iMisc;   // rotación, celda del atlas, aditivo 0..1, altura del suelo (fundido suave)
attribute vec2 iExtra;  // iluminado 0..1, brillo interno (emisivo) 0..1

uniform float uGrid;

varying vec2 vUv;
varying vec4 vColor;
varying vec2 vRot;
varying float vAdd;
varying float vLit;
varying float vEmissive;
varying float vWorldY;
varying float vGround;
varying float vSize;
varying float vViewZ;

#include <fog_pars_vertex>

void main() {
  vec2 corner = position.xy; // -0.5 .. 0.5
  float size = iPos.w;
  vec4 mvPosition = viewMatrix * vec4(iPos.xyz, 1.0);
  vec2 off;
  if (iVel.w > 0.0) {
    vec3 vv = (viewMatrix * vec4(iVel.xyz, 0.0)).xyz;
    float l2 = length(vv.xy);
    vec2 dir = l2 > 1e-4 ? vv.xy / l2 : vec2(0.0, 1.0);
    vec2 perp = vec2(-dir.y, dir.x);
    float len = size + length(iVel.xyz) * iVel.w;
    off = dir * (corner.y * len) + perp * (corner.x * size);
    vRot = vec2(1.0, 0.0);
  } else {
    float c = cos(iMisc.x), s = sin(iMisc.x);
    off = vec2(c * corner.x - s * corner.y, s * corner.x + c * corner.y) * size;
    vRot = vec2(c, s);
  }
  mvPosition.xy += off;
  // Desplazamiento en mundo del vértice (filas de la parte de rotación de viewMatrix = ejes de cámara)
  vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vWorldY = iPos.y + camRight.y * off.x + camUp.y * off.y;
  vGround = iMisc.w;
  vSize = size;
  vViewZ = -mvPosition.z;

  float cell = iMisc.y;
  float cx = mod(cell, uGrid);
  float cy = floor(cell / uGrid);
  vec2 uv = corner + 0.5;
  vUv = vec2((cx + uv.x) / uGrid, 1.0 - (cy + 1.0 - uv.y) / uGrid);

  vColor = iColor;
  vAdd = iMisc.z;
  vLit = iExtra.x;
  vEmissive = iExtra.y;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

export const PARTICLE_FRAG = /* glsl */`
uniform sampler2D uAtlas;
uniform vec3 uSunDirView;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform vec3 uGlowColor;

varying vec2 vUv;
varying vec4 vColor;
varying vec2 vRot;
varying float vAdd;
varying float vLit;
varying float vEmissive;
varying float vWorldY;
varying float vGround;
varying float vSize;
varying float vViewZ;

#include <fog_pars_fragment>

void main() {
  vec4 t = texture2D(uAtlas, vUv);
  // Partículas suaves "inteligentes": fundido contra el suelo y cerca de la cámara.
  float soft = clamp((vWorldY - vGround) / max(0.05, vSize * 0.3), 0.0, 1.0);
  float nearFade = smoothstep(0.15, 0.6 + vSize * 0.35, vViewZ);
  float a = t.a * vColor.a * soft * nearFade;
  if (a < 0.002) discard;

  vec3 fxCol = vColor.rgb;
  if (vLit > 0.0) {
    vec3 n = t.rgb * 2.0 - 1.0;
    vec2 nxy = vec2(vRot.x * n.x - vRot.y * n.y, vRot.y * n.x + vRot.x * n.y);
    n = normalize(vec3(nxy, max(n.z, 0.05)));
    float ndl = dot(n, uSunDirView);
    float wrap = clamp(ndl * 0.6 + 0.4, 0.0, 1.0);
    // Dispersión hacia delante: humo fino a contraluz se ilumina.
    float back = pow(clamp(-uSunDirView.z, 0.0, 1.0), 4.0) * (1.0 - t.a) * 1.6;
    vec3 lighting = uAmbient + uSunColor * (wrap + back);
    fxCol = mix(fxCol, fxCol * lighting, vLit);
  }
  // Brillo interno (humo iluminado por el fuego desde dentro)
  fxCol += uGlowColor * vEmissive * t.a * t.a;
  // Núcleo caliente para lo aditivo
  fxCol = mix(fxCol, fxCol * 1.6 + vec3(0.25, 0.2, 0.12), pow(t.a, 4.0) * vAdd * 0.5);
  float fxAdd = vAdd;
  ${FOG_APPLY}
  gl_FragColor = vec4(fxCol * a, a * (1.0 - vAdd));
}
`;

// ───────────────────────── Bola de fuego ─────────────────────────
export const FIREBALL_VERT = /* glsl */`
uniform float uTime;
uniform float uSeed;
uniform float uProgress;
varying float vN;
varying vec3 vNormalV;
varying vec3 vViewPos;
varying float vHeight;
${NOISE_GLSL}
#include <fog_pars_vertex>
void main() {
  vec3 nrm = normalize(position);
  float n = fx_fbm(nrm * 1.7 + vec3(uSeed, uSeed * 0.7 - uTime * 1.1, uSeed * 1.3));
  vN = n;
  vHeight = nrm.y;
  vec3 p = position * (1.0 + n * (0.35 + uProgress * 0.35));
  p.y += max(0.0, nrm.y) * uProgress * 0.4; // se eleva y forma "seta"
  vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
  vViewPos = mvPosition.xyz;
  vNormalV = normalize(normalMatrix * nrm);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

export const FIREBALL_FRAG = /* glsl */`
uniform float uProgress;
uniform float uIntensity;
uniform float uOpacity;
varying float vN;
varying vec3 vNormalV;
varying vec3 vViewPos;
varying float vHeight;
#include <fog_pars_fragment>
vec3 heatRamp(float t) {
  vec3 soot = vec3(0.035, 0.03, 0.028);
  vec3 dred = vec3(0.5, 0.07, 0.015);
  vec3 orng = vec3(2.2, 0.62, 0.1);
  vec3 yel  = vec3(4.0, 2.5, 0.9);
  vec3 wht  = vec3(7.0, 6.2, 4.8);
  if (t < 0.25) return mix(soot, dred, t / 0.25);
  if (t < 0.5) return mix(dred, orng, (t - 0.25) / 0.25);
  if (t < 0.75) return mix(orng, yel, (t - 0.5) / 0.25);
  return mix(yel, wht, (t - 0.75) / 0.25);
}
void main() {
  float fres = 1.0 - abs(dot(normalize(vNormalV), normalize(-vViewPos)));
  float temp = (1.05 - uProgress * 1.2) + vN * 0.6 - fres * 0.3 - vHeight * 0.12 * uProgress;
  temp = clamp(temp, 0.0, 1.0);
  float erode = uProgress * 1.2 - 0.25;
  float mask = smoothstep(erode - 0.05, erode + 0.2, vN * 0.5 + 0.5 - fres * 0.25 * uProgress);
  if (mask < 0.01) discard;
  vec3 fxCol = heatRamp(temp) * uIntensity;
  float smokeAmt = 1.0 - smoothstep(0.12, 0.38, temp);
  float a = mask * uOpacity * mix(0.85, 1.0, smokeAmt);
  float fxAdd = 1.0 - smokeAmt * 0.9;
  ${FOG_APPLY}
  gl_FragColor = vec4(fxCol * a, a * (1.0 - fxAdd));
}
`;

// ───────────────────────── Onda de choque (anillo de polvo en el suelo) ─────────────────────────
export const RING_VERT = /* glsl */`
varying vec2 vUv;
#include <fog_pars_vertex>
void main() {
  vUv = uv;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

export const RING_FRAG = /* glsl */`
uniform float uProgress;
uniform float uOpacity;
uniform vec3 uColor;
uniform float uSeed;
varying vec2 vUv;
${NOISE_GLSL}
#include <fog_pars_fragment>
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float ang = atan(p.y, p.x);
  float n = fx_snoise(vec3(cos(ang) * 3.0, sin(ang) * 3.0, uSeed)) * 0.5 + 0.5;
  float w = 0.06 + uProgress * 0.12;
  float front = uProgress * (0.85 + n * 0.15);
  float band = exp(-pow((r - front) / w, 2.0));
  float inner = smoothstep(front, front * 0.3, r) * 0.25;
  float a = (band + inner) * (1.0 - uProgress) * uOpacity * (0.5 + n * 0.6);
  a *= smoothstep(1.0, 0.9, r);
  if (a < 0.003) discard;
  vec3 fxCol = uColor;
  float fxAdd = 0.0;
  ${FOG_APPLY}
  gl_FragColor = vec4(fxCol * a, a);
}
`;

// Cáscara de presión (esfera con fresnel que se expande muy rápido)
export const SHELL_VERT = /* glsl */`
varying vec3 vNormalV;
varying vec3 vViewPos;
void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  vViewPos = mvPosition.xyz;
  vNormalV = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * mvPosition;
}
`;

export const SHELL_FRAG = /* glsl */`
uniform float uProgress;
uniform float uOpacity;
varying vec3 vNormalV;
varying vec3 vViewPos;
void main() {
  float fres = 1.0 - abs(dot(normalize(vNormalV), normalize(-vViewPos)));
  float a = pow(fres, 3.0) * (1.0 - uProgress) * uOpacity;
  if (a < 0.003) discard;
  vec3 c = vec3(1.0, 0.95, 0.85) * 0.9;
  gl_FragColor = vec4(c * a, a * 0.35);
}
`;
