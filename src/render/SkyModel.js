// Cielo físico (Preetham, three/addons/objects/Sky.js) con bruma de polvo de guerra.
// - mesh: cielo visible (con disco solar).
// - envScene: variante sin disco solar y con hemisferio inferior "suelo" para generar el PMREM.
// - Evalúa el mismo modelo en JS para obtener el color del sol, del horizonte (niebla) y del cenit,
//   así la niebla y las luces son coherentes con lo que se ve en el cielo.
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';

const PI = Math.PI;
const TOTAL_RAYLEIGH = [5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5];
const MIE_CONST = [1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14];
const CUTOFF_ANGLE = 1.6110731556870734;
const STEEPNESS = 1.5;
const EE = 1000.0;

export const DEFAULT_SKY = {
  turbidity: 9.0,
  rayleigh: 1.7,
  mieCoefficient: 0.009,
  mieDirectionalG: 0.84,
  dustTint: [1.0, 0.84, 0.66],     // tinte de polvo hacia el horizonte
  dustAmount: 0.55,
  groundColor: [0.36, 0.31, 0.24], // radiancia aproximada del suelo (hemisferio inferior del entorno)
  maxRadiance: 40.0,               // limita el disco solar para que el bloom no explote
  cloudCover: 0.42,                // 0..1 fracción aproximada de cielo cubierto
  cloudOpacity: 0.92,
  cloudWind: [0.006, 0.0022],      // desplazamiento de las nubes por segundo (espacio de ruido)
};

export const HORIZON_TEX_WIDTH = 128;

// Capa de nubes procedural (cúmulos altos proyectados en un plano), con autosombreado hacia el sol
// y borde plateado a contraluz. Se evalúa en el espacio de color del cielo (antes de polvo/suelo).
const CLOUD_GLSL = /* glsl */ `
uniform float cloudTime;
uniform float cloudCover;
uniform float cloudOpacity;
uniform vec3 cloudLit;
uniform vec3 cloudShade;
uniform vec2 cloudWind;
float cHash( vec2 p ) {
	vec3 p3 = fract( vec3( p.xyx ) * 0.1031 );
	p3 += dot( p3, p3.yzx + 33.33 );
	return fract( ( p3.x + p3.y ) * p3.z );
}
float cNoise( vec2 p ) {
	vec2 i = floor( p );
	vec2 f = fract( p );
	vec2 u = f * f * ( 3.0 - 2.0 * f );
	float a = cHash( i );
	float b = cHash( i + vec2( 1.0, 0.0 ) );
	float c = cHash( i + vec2( 0.0, 1.0 ) );
	float d = cHash( i + vec2( 1.0, 1.0 ) );
	return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
}
float cFbm( vec2 p ) {
	float s = 0.0;
	float a = 0.5;
	mat2 m = mat2( 1.6, 1.2, -1.2, 1.6 );
	for ( int i = 0; i < CLOUD_OCTAVES; i++ ) {
		s += a * cNoise( p );
		p = m * p;
		a *= 0.5;
	}
	return s;
}
vec3 applyClouds( vec3 col, vec3 dir, float cosSun ) {
	if ( dir.y <= 0.0 || cloudOpacity <= 0.0 ) return col;
	vec2 cp = dir.xz / ( dir.y + 0.1 );
	vec2 q = cp * 0.55 + cloudWind * cloudTime;
	float n = cFbm( q );
	float t0 = 1.0 - cloudCover;
	float dens = smoothstep( t0, t0 + 0.28, n );
	if ( dens <= 0.001 ) return col;
	// Autosombreado: más densidad hacia el sol = cara en sombra.
	vec2 sd = vSunDirection.xz;
	float sl = length( sd );
	sd = sl > 1e-4 ? sd / sl : vec2( 0.0 );
	float ns = cFbm( q + sd * 0.09 );
	float lit = clamp( 0.55 + ( n - ns ) * 5.0, 0.0, 1.0 );
	vec3 cc = mix( cloudShade, cloudLit, lit );
	// Dispersión hacia delante: bordes finos muy brillantes a contraluz.
	float fwd = pow( max( cosSun, 0.0 ), 7.0 );
	cc += cloudLit * fwd * ( 1.0 - dens ) * 1.4;
	// Hacia el horizonte las nubes se funden con la bruma.
	float fade = smoothstep( 0.0, 0.2, dir.y );
	cc = mix( col, cc, 0.35 + 0.65 * fade );
	return mix( col, cc, dens * fade * cloudOpacity );
}
`;

function patchSkyMaterial(material, p, isEnv) {
  const u = material.uniforms;
  u.dustTint = { value: new THREE.Vector3().fromArray(p.dustTint) };
  u.dustAmount = { value: p.dustAmount };
  u.groundColor = { value: new THREE.Vector3().fromArray(p.groundColor) };
  u.groundBlend = { value: isEnv ? 1.0 : 0.0 };
  u.sunDiskScale = { value: isEnv ? 0.0 : 1.0 };
  u.maxRadiance = { value: p.maxRadiance };
  u.cloudTime = { value: 0 };
  u.cloudCover = { value: p.cloudCover };
  u.cloudOpacity = { value: isEnv ? p.cloudOpacity * 0.85 : p.cloudOpacity };
  u.cloudLit = { value: new THREE.Vector3(1, 1, 1) };
  u.cloudShade = { value: new THREE.Vector3(0.5, 0.5, 0.5) };
  u.cloudWind = { value: new THREE.Vector2().fromArray(p.cloudWind) };
  material.defines = { ...(material.defines || {}), USE_CLOUDS: '', CLOUD_OCTAVES: isEnv ? 3 : 5 };

  let fs = material.fragmentShader;
  const before = fs;
  fs = fs.replace(
    'uniform vec3 up;',
    'uniform vec3 up;\nuniform vec3 dustTint;\nuniform float dustAmount;\nuniform vec3 groundColor;\nuniform float groundBlend;\nuniform float sunDiskScale;\nuniform float maxRadiance;\n' + CLOUD_GLSL,
  );
  fs = fs.replace(
    'L0 += ( vSunE * 19000.0 * Fex ) * sundisk;',
    'L0 += ( vSunE * 19000.0 * Fex ) * sundisk * sunDiskScale;',
  );
  fs = fs.replace(
    'gl_FragColor = vec4( retColor, 1.0 );',
    `#ifdef USE_CLOUDS
			retColor = applyClouds( retColor, direction, cosTheta );
			#endif
			float hzDust = 1.0 - clamp( direction.y * 2.5, 0.0, 1.0 );
			retColor *= mix( vec3( 1.0 ), dustTint, dustAmount * hzDust * hzDust );
			retColor = mix( retColor, groundColor, groundBlend * smoothstep( 0.0, -0.12, direction.y ) );
			retColor = min( retColor, vec3( maxRadiance ) );
			gl_FragColor = vec4( retColor, 1.0 );`,
  );
  if (fs === before || !fs.includes('hzDust') || !fs.includes('sunDiskScale;')) {
    console.warn('[render] No se pudo parchear el shader del cielo (versión de three distinta).');
  }
  material.fragmentShader = fs;
  material.needsUpdate = true;
}

export class SkyModel {
  constructor(params = {}) {
    this.params = { ...DEFAULT_SKY, ...params };
    this.sunDirection = new THREE.Vector3(0, 1, 0);
    this.sunColor = new THREE.Color(1, 1, 1);     // color normalizado del sol (luminancia ~1)
    this.fogColor = new THREE.Color();           // color medio del horizonte (lineal)
    this.zenithColor = new THREE.Color();
    this.groundColor = new THREE.Color().fromArray(this.params.groundColor);

    this.mesh = this._createSky(false);
    this.mesh.name = 'Sky';
    this.mesh.scale.setScalar(100);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 10000; // se dibuja el último de los opacos (early-z)
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;

    this.envMesh = this._createSky(true);
    this.envMesh.scale.setScalar(10);
    this.envMesh.frustumCulled = false;
    this.envScene = new THREE.Scene();
    this.envScene.add(this.envMesh);

    // Textura 1D con el color del horizonte según el acimut (para la niebla direccional del post).
    const data = new Uint16Array(HORIZON_TEX_WIDTH * 4);
    this.horizonTexture = new THREE.DataTexture(data, HORIZON_TEX_WIDTH, 1, THREE.RGBAFormat, THREE.HalfFloatType);
    this.horizonTexture.wrapS = THREE.RepeatWrapping;
    this.horizonTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.horizonTexture.magFilter = THREE.LinearFilter;
    this.horizonTexture.minFilter = THREE.LinearFilter;
    this.horizonTexture.generateMipmaps = false;
    this.horizonTexture.colorSpace = THREE.NoColorSpace;

    this._tmpDir = new THREE.Vector3();
    this._tmpCol = [0, 0, 0];
  }

  _createSky(isEnv) {
    const sky = new Sky();
    const u = sky.material.uniforms;
    u.turbidity.value = this.params.turbidity;
    u.rayleigh.value = this.params.rayleigh;
    u.mieCoefficient.value = this.params.mieCoefficient;
    u.mieDirectionalG.value = this.params.mieDirectionalG;
    patchSkyMaterial(sky.material, this.params, isEnv);
    return sky;
  }

  /** Coloca el sol. elevación y acimut en grados (convención del ejemplo de three: acimut desde +Z hacia +X). */
  setSun(elevationDeg, azimuthDeg) {
    const phi = THREE.MathUtils.degToRad(90 - elevationDeg);
    const theta = THREE.MathUtils.degToRad(azimuthDeg);
    this.sunDirection.setFromSphericalCoords(1, phi, theta).normalize();
    this.mesh.material.uniforms.sunPosition.value.copy(this.sunDirection);
    this.envMesh.material.uniforms.sunPosition.value.copy(this.sunDirection);
    this._computeColors();
  }

  /** Radiancia lineal del cielo en una dirección (misma fórmula que el shader). out = [r,g,b]. */
  radiance(dir, out) {
    const p = this.params;
    const sun = this.sunDirection;
    const zc = Math.min(1, Math.max(-1, sun.y));
    const sunE = EE * Math.max(0, 1 - Math.exp(-((CUTOFF_ANGLE - Math.acos(zc)) / STEEPNESS)));
    const c = 0.2 * p.turbidity * 10e-18;
    const za = Math.acos(Math.max(0, dir.y));
    const inv = 1 / (Math.cos(za) + 0.15 * Math.pow(93.885 - (za * 180) / PI, -1.253));
    const sR = 8.4e3 * inv;
    const sM = 1.25e3 * inv;
    const cosTheta = dir.x * sun.x + dir.y * sun.y + dir.z * sun.z;
    const rPhase = (3 / (16 * PI)) * (1 + Math.pow(cosTheta * 0.5 + 0.5, 2));
    const g = p.mieDirectionalG;
    const g2 = g * g;
    const mPhase = (1 / (4 * PI)) * ((1 - g2) / Math.pow(1 - 2 * g * cosTheta + g2, 1.5));
    const k = Math.min(1, Math.max(0, Math.pow(1 - sun.y, 5)));
    const hz = 1 - Math.min(1, Math.max(0, dir.y * 2.5));
    const dustW = p.dustAmount * hz * hz;
    const add = [0, 0.0003, 0.00075];
    for (let i = 0; i < 3; i++) {
      const bR = TOTAL_RAYLEIGH[i] * p.rayleigh;
      const bM = 0.434 * c * MIE_CONST[i] * p.mieCoefficient;
      const fex = Math.exp(-(bR * sR + bM * sM));
      const r = (bR * rPhase + bM * mPhase) / (bR + bM);
      let lin = Math.pow(sunE * r * (1 - fex), 1.5);
      lin *= (1 - k) + k * Math.pow(sunE * r * fex, 0.5);
      const t = (lin + 0.1 * fex) * 0.04 + add[i];
      let v = Math.pow(t, 1 / 2.4);
      v *= 1 + (p.dustTint[i] - 1) * dustW;
      out[i] = v;
    }
    return out;
  }

  _computeColors() {
    const p = this.params;
    const sun = this.sunDirection;
    const d = this._tmpDir;
    const col = this._tmpCol;

    // Color del sol: transmitancia de la atmósfera en la dirección del sol.
    const za = Math.acos(Math.max(0, sun.y));
    const inv = 1 / (Math.cos(za) + 0.15 * Math.pow(93.885 - (za * 180) / PI, -1.253));
    const c = 0.2 * p.turbidity * 10e-18;
    const fex = [0, 0, 0];
    for (let i = 0; i < 3; i++) {
      const bR = TOTAL_RAYLEIGH[i] * p.rayleigh;
      const bM = 0.434 * c * MIE_CONST[i] * p.mieCoefficient;
      fex[i] = Math.exp(-(bR * 8.4e3 * inv + bM * 1.25e3 * inv));
    }
    const m = Math.max(fex[0], fex[1], fex[2]) || 1;
    // Mezcla con blanco para no saturar demasiado, y un toque cálido de tarde.
    this.sunColor.setRGB(
      THREE.MathUtils.lerp(fex[0] / m, 1, 0.35) * 1.0,
      THREE.MathUtils.lerp(fex[1] / m, 1, 0.35) * 0.96,
      THREE.MathUtils.lerp(fex[2] / m, 1, 0.35) * 0.9,
    );
    const lum = 0.2126 * this.sunColor.r + 0.7152 * this.sunColor.g + 0.0722 * this.sunColor.b;
    this.sunColor.multiplyScalar(1 / lum);

    // Cenit.
    d.set(0, 1, 0);
    this.radiance(d, col);
    this.zenithColor.setRGB(col[0], col[1], col[2]);

    // Horizonte por acimut (textura) y color medio (niebla). Se da menos peso al lado del sol.
    const data = this.horizonTexture.image.data;
    const elev = THREE.MathUtils.degToRad(1.5);
    let sr = 0, sg = 0, sb = 0, sw = 0;
    for (let i = 0; i < HORIZON_TEX_WIDTH; i++) {
      // u = atan(z, x) / 2PI + 0.5  ->  ángulo = (u - 0.5) * 2PI
      const a = ((i + 0.5) / HORIZON_TEX_WIDTH - 0.5) * 2 * PI;
      d.set(Math.cos(a) * Math.cos(elev), Math.sin(elev), Math.sin(a) * Math.cos(elev));
      this.radiance(d, col);
      data[i * 4 + 0] = THREE.DataUtils.toHalfFloat(col[0]);
      data[i * 4 + 1] = THREE.DataUtils.toHalfFloat(col[1]);
      data[i * 4 + 2] = THREE.DataUtils.toHalfFloat(col[2]);
      data[i * 4 + 3] = THREE.DataUtils.toHalfFloat(1);
      const toSun = Math.max(0, d.x * sun.x + d.z * sun.z) / Math.max(1e-4, Math.hypot(sun.x, sun.z));
      const w = 1 / (1 + 3 * Math.pow(toSun, 4));
      sr += col[0] * w; sg += col[1] * w; sb += col[2] * w; sw += w;
    }
    this.horizonTexture.needsUpdate = true;
    this.fogColor.setRGB(sr / sw, sg / sw, sb / sw);

    // Colores de las nubes coherentes con el sol y la bruma.
    const fl = 0.2126 * this.fogColor.r + 0.7152 * this.fogColor.g + 0.0722 * this.fogColor.b;
    const litK = fl * 1.45 + 0.15;
    for (const m of [this.mesh.material, this.envMesh.material]) {
      const u = m.uniforms;
      if (!u.cloudLit) continue;
      u.cloudLit.value.set(this.sunColor.r * litK, this.sunColor.g * litK, this.sunColor.b * litK);
      u.cloudShade.value.set(
        this.fogColor.r * 0.5 + this.zenithColor.r * 0.12,
        this.fogColor.g * 0.5 + this.zenithColor.g * 0.12,
        this.fogColor.b * 0.5 + this.zenithColor.b * 0.12,
      );
    }
  }

  /** Anima las nubes del cielo visible (el entorno PMREM queda estático). */
  update(time) {
    this.mesh.material.uniforms.cloudTime.value = time;
  }

  /** Cobertura de nubes 0..1. Llama después a RenderSystem._applySun() para regenerar el entorno. */
  setCloudCover(v) {
    this.params.cloudCover = v;
    this.mesh.material.uniforms.cloudCover.value = v;
    this.envMesh.material.uniforms.cloudCover.value = v;
  }

  /** Genera el mapa de entorno PMREM desde el cielo (sin disco solar). Devuelve el WebGLRenderTarget. */
  generateEnvironment(pmremGenerator) {
    return pmremGenerator.fromScene(this.envScene, 0, 0.1, 100);
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.envMesh.geometry.dispose();
    this.envMesh.material.dispose();
    this.horizonTexture.dispose();
  }
}
