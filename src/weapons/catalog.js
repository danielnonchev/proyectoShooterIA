// Catálogo de armas del jugador. Los ajustes de "hip" son la posición del pivote del arma
// (parte alta de la empuñadura) en el espacio de la cámara de viewmodel al disparar desde la cadera.
// La posición ADS se deduce del punto `model.points.ads` + `adsDepth` (distancia ojo → mira).

export const VM_FOV = 68;          // FOV fijo del viewmodel (no cambia con el zoom de la mira)
export const MAX_GRENADES = 4;
export const START_GRENADES = 3;

export const WEAPONS = [
  {
    id: 'ar7', name: 'Fusil AR-7', build: 'ar7', slot: 1, kind: 'rifle', scale: 1,
    damage: 30, rpm: 760, modes: ['auto', 'semi', 'burst'], burst: 3, burstGap: 0.11,
    mag: 30, reserve: 120, chamber: true, speed: 880, falloff: { start: 55, end: 320, min: 0.5 },
    spread: { hip: 0.026, ads: 0.0012, move: 0.0011, shot: 0.0019, max: 0.02, decay: 0.05 },
    recoil: { pitch: 0.0100, yaw: 0.0034, ads: 0.7 },
    reload: { tac: 2.2, empty: 2.9 }, zoom: 1.35, scope: false, adsTime: 0.16, adsDepth: 0.30,
    hip: [0.12, -0.135, -0.33], flash: 1.0, casing: 1.0, shake: 0.05, tracerEvery: 3,
  },
  {
    id: 'cb5', name: 'Subfusil CB-5', build: 'ar7', slot: 2, kind: 'rifle', scale: 0.88,
    damage: 22, rpm: 900, modes: ['auto', 'semi'], burst: 3, burstGap: 0.1,
    mag: 32, reserve: 128, chamber: true, speed: 520, falloff: { start: 25, end: 150, min: 0.45 },
    spread: { hip: 0.022, ads: 0.0016, move: 0.0009, shot: 0.0017, max: 0.018, decay: 0.05 },
    recoil: { pitch: 0.0068, yaw: 0.0030, ads: 0.75 },
    reload: { tac: 1.9, empty: 2.5 }, zoom: 1.3, scope: false, adsTime: 0.13, adsDepth: 0.28,
    hip: [0.115, -0.13, -0.32], flash: 0.8, casing: 0.8, shake: 0.035, tracerEvery: 4,
  },
  {
    id: 'halcon', name: 'Fusil de precisión Halcón', build: 'halcon', slot: 2, kind: 'bolt', scale: 1,
    damage: 92, rpm: 70, modes: ['bolt'], cycle: 0.85, headshot: 2.5,
    mag: 5, reserve: 30, chamber: false, speed: 960, falloff: { start: 200, end: 700, min: 0.8 },
    spread: { hip: 0.03, ads: 0.0003, move: 0.0016, shot: 0.0, max: 0.0, decay: 0.05 },
    recoil: { pitch: 0.030, yaw: 0.006, ads: 0.8 },
    reload: { tac: 3.2, empty: 3.2 }, zoom: 6, scope: true, adsTime: 0.28, adsDepth: 0.07,
    hip: [0.11, -0.135, -0.33], flash: 1.5, casing: 1.6, shake: 0.12, tracerEvery: 1, maxDistance: 1000,
  },
  {
    id: 'p9', name: 'Pistola P-9', build: 'p9', slot: 3, kind: 'pistol', scale: 1,
    damage: 26, rpm: 400, modes: ['semi'],
    mag: 15, reserve: 60, chamber: true, speed: 380, falloff: { start: 20, end: 90, min: 0.4 },
    spread: { hip: 0.02, ads: 0.0035, move: 0.0012, shot: 0.004, max: 0.02, decay: 0.07 },
    recoil: { pitch: 0.0125, yaw: 0.0045, ads: 0.8 },
    reload: { tac: 1.6, empty: 2.0 }, zoom: 1.15, scope: false, adsTime: 0.12, adsDepth: 0.44,
    hip: [0.075, -0.095, -0.30], flash: 0.75, casing: 0.7, shake: 0.04, tracerEvery: 5,
  },
  {
    id: 'grenade', name: 'Granada', build: 'grenade', slot: 4, kind: 'grenade', scale: 1,
    modes: [], mag: 0, reserve: 0, hip: [0.09, -0.10, -0.28],
  },
];

// Ametralladora ligera de la clase Apoyo (va al final para no mover los índices anteriores).
WEAPONS.push({
  id: 'lmg', name: 'Ametralladora LM-4', build: 'ar7', slot: 1, kind: 'rifle', scale: 1.12,
  damage: 28, rpm: 640, modes: ['auto'], burst: 3, burstGap: 0.11,
  mag: 75, reserve: 225, chamber: false, speed: 860, falloff: { start: 50, end: 300, min: 0.5 },
  spread: { hip: 0.034, ads: 0.0019, move: 0.0016, shot: 0.0016, max: 0.024, decay: 0.045 },
  recoil: { pitch: 0.0088, yaw: 0.0042, ads: 0.62 },
  reload: { tac: 4.1, empty: 4.8 }, zoom: 1.3, scope: false, adsTime: 0.26, adsDepth: 0.31,
  hip: [0.125, -0.14, -0.34], flash: 1.15, casing: 1.0, shake: 0.06, tracerEvery: 2,
});

// Ingeniero: lanzacohetes y soplete de reparación (al final, por la misma razón).
WEAPONS.push({
  id: 'lc90', name: 'Lanzacohetes LC-90', build: 'lc90', slot: 3, kind: 'launcher', scale: 1,
  damage: 0, rpm: 40, modes: ['single'], mag: 1, reserve: 3, chamber: false,
  spread: { hip: 0.03, ads: 0.003, move: 0.0025, shot: 0, max: 0, decay: 0.05 },
  recoil: { pitch: 0.045, yaw: 0.01, ads: 0.8 },
  reload: { tac: 4.4, empty: 4.4 }, zoom: 1.5, scope: false, adsTime: 0.32, adsDepth: 0.17,
  hip: [0.15, -0.165, -0.26], flash: 2.2, casing: 0, shake: 0.4,
  // Cohete: lento y con caída. `vehicle` es el daño base a blindados (luego cuenta el blindaje por zonas);
  // `damage` es el daño radial a la infantería.
  rocket: { speed: 58, gravity: 3.2, life: 6, damage: 85, radius: 4.2, vehicle: 230 },
});
WEAPONS.push({
  id: 'torch', name: 'Soplete', build: 'torch', slot: 4, kind: 'tool', scale: 1,
  damage: 0, modes: ['repair'], mag: 0, reserve: 0, chamber: false,
  hip: [0.12, -0.13, -0.3], adsTime: 0.15, adsDepth: 0.3,
  repair: { rate: 55, range: 3.4, heatUp: 0.11, coolDown: 0.3 },
});

export const WEAPON_INDEX =Object.fromEntries(WEAPONS.map((w, i) => [w.id, i]));
export const GRENADE_INDEX = WEAPONS.findIndex((w) => w.id === 'grenade');
