// Configuración global y presets de calidad. Cambiar calidad: ctx.config.setQuality('high')
// emite 'config:changed' { quality, preset }. Los sistemas deben leer ctx.config.preset.

export const QUALITY_PRESETS = {
  // Baja: pensada para portátiles con gráfica integrada. Sombras baratas (solo edificios, árboles y
  // soldados, actualizadas a 30 Hz), sin densidad de píxeles extra y con resolución dinámica.
  low: {
    pixelRatio: 0.8, maxDevicePixelRatio: 1, dynamicResolution: true, minRenderScale: 0.5,
    shadows: true, shadowMapSize: 1024, shadowDistance: 50, softShadows: false, detailShadows: false, shadowEvery: 2,
    ssao: false, bloom: false, dof: false, motionBlur: false, volumetricFog: false, smaa: false,
    grassDensity: 0.1, treeCount: 90, drawDistance: 220,
    maxParticles: 1000, maxDecals: 60, maxDebris: 30, aiPerTeam: 6,
  },
  medium: {
    pixelRatio: 1.0, maxDevicePixelRatio: 1.5, dynamicResolution: true, minRenderScale: 0.7, shadows: true, shadowMapSize: 2048, shadowDistance: 90,
    ssao: false, bloom: true, dof: false, motionBlur: false, volumetricFog: true, smaa: true,
    grassDensity: 0.5, treeCount: 220, drawDistance: 380,
    maxParticles: 3000, maxDecals: 150, maxDebris: 80, aiPerTeam: 8,
  },
  // Alta: mapa de sombras de 2048 (7 cm por texel a 120 m; 4096 gastaba 64 MB de VRAM y no se notaba),
  // GTAO con 8 muestras y resolución dinámica suave como red de seguridad si la GPU no llega.
  high: {
    pixelRatio: 1.0, dynamicResolution: true, minRenderScale: 0.85, shadows: true, shadowMapSize: 2048, shadowDistance: 120,
    aoSamples: 8, raySteps: 32,
    ssao: true, bloom: true, dof: true, motionBlur: false, volumetricFog: true, smaa: true,
    grassDensity: 0.8, treeCount: 320, drawDistance: 500,
    maxParticles: 5000, maxDecals: 250, maxDebris: 140, aiPerTeam: 10,
  },
  ultra: {
    pixelRatio: 1.25, dynamicResolution: true, minRenderScale: 0.9, aoSamples: 12, raySteps: 40, shadows: true, shadowMapSize: 4096, shadowDistance: 160,
    ssao: true, bloom: true, dof: true, motionBlur: true, volumetricFog: true, smaa: true,
    grassDensity: 1.0, treeCount: 420, drawDistance: 650,
    maxParticles: 8000, maxDecals: 400, maxDebris: 220, aiPerTeam: 12,
  },
};

/** Calidad recomendada según la gráfica, núcleos y memoria. Nunca falla: ante la duda, 'medium'. */
export function detectQuality() {
  try {
    const nav = typeof navigator !== 'undefined' ? navigator : {};
    const mobile = /Android|iPhone|iPad|Mobile/i.test(nav.userAgent || '');
    const cores = nav.hardwareConcurrency || 4;
    const mem = nav.deviceMemory || 8;
    let gpu = '';
    const gl = document.createElement('canvas').getContext('webgl2') || document.createElement('canvas').getContext('webgl');
    if (!gl) return 'low';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).toLowerCase();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    if (mobile || /swiftshader|llvmpipe|software|basic render|mali|adreno|powervr|videocore/.test(gpu)) return 'low';
    if (cores <= 2 || mem <= 2) return 'low';
    // Gráficas integradas (Intel HD/UHD/Iris, Radeon Vega/Graphics de portátil)
    const integrated = /intel|iris|uhd|hd graphics|radeon\(tm\) graphics|radeon graphics|vega \d+ graphics/.test(gpu);
    if (integrated) return /iris xe|arc/.test(gpu) && cores >= 8 ? 'medium' : 'low';
    if (cores <= 4 || mem <= 4) return 'medium';
    return 'high';
  } catch {
    return 'medium';
  }
}

export class Config {
  constructor(bus) {
    this.bus = bus;
    this.quality = 'high';
    this.preset = { ...QUALITY_PRESETS.high };
    this.autoQuality = null;          // calidad elegida automáticamente en el primer arranque

    // Juego
    this.mapSize = 400;               // metros; el mapa va de -200 a +200 en X y Z
    this.ticketsPerTeam = 200;
    this.friendlyFire = false;
    this.respawnTime = 5;             // segundos
    this.teams = {
      blue: { name: 'Coalición del Norte', color: '#4aa3ff' }, // equipo del jugador
      red: { name: 'Legión Carmesí', color: '#ff4a4a' },
    };

    // Jugador
    this.fov = 75;
    this.mouseSensitivity = 0.0022;   // radianes por píxel
    this.invertY = false;

    // Audio
    this.masterVolume = 0.8;
    this.musicVolume = 0.4;
    this.sfxVolume = 1.0;

    // Rendimiento: tope de FPS en partida (0 = sin límite). 60 por defecto para no gastar GPU de más
    // en monitores de 120-165 Hz; en menús, pausa y sin foco el bucle baja solo a 30/20.
    this.fpsLimit = 60;

    this.debug = false;

    this._load();
  }

  setQuality(name) {
    if (!QUALITY_PRESETS[name]) return;
    this.quality = name;
    this.preset = { ...QUALITY_PRESETS[name] };
    this._save();
    this.bus.emit('config:changed', { key: 'quality', quality: name, preset: this.preset });
  }

  /** Cambia cualquier ajuste simple (fov, mouseSensitivity, masterVolume...) y lo notifica. */
  set(key, value) {
    this[key] = value;
    this._save();
    this.bus.emit('config:changed', { key, value, quality: this.quality, preset: this.preset });
  }

  _save() {
    try {
      localStorage.setItem('fda-settings', JSON.stringify({
        quality: this.quality, fov: this.fov, mouseSensitivity: this.mouseSensitivity, invertY: this.invertY,
        masterVolume: this.masterVolume, musicVolume: this.musicVolume, sfxVolume: this.sfxVolume,
        fpsLimit: this.fpsLimit,
      }));
    } catch { /* almacenamiento no disponible */ }
  }

  _load() {
    try {
      const s = JSON.parse(localStorage.getItem('fda-settings') || 'null');
      if (!s) {
        // Primer arranque: calidad según el equipo, para que arranque jugable en cualquier ordenador.
        const q = detectQuality();
        this.autoQuality = q;
        this.quality = q;
        this.preset = { ...QUALITY_PRESETS[q] };
        this._save();
        return;
      }
      if (QUALITY_PRESETS[s.quality]) { this.quality = s.quality; this.preset = { ...QUALITY_PRESETS[s.quality] }; }
      for (const k of ['fov', 'mouseSensitivity', 'invertY', 'masterVolume', 'musicVolume', 'sfxVolume', 'fpsLimit']) {
        if (s[k] !== undefined) this[k] = s[k];
      }
    } catch { /* ignorar */ }
  }
}
