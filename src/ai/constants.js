// Ajustes de la IA de soldados (Agente 6). Todo en metros, segundos y radianes.

export const AI = {
  // Cuerpo
  radius: 0.35,
  heightStand: 1.8,
  heightCrouch: 1.2,
  maxHealth: 100,

  // Movimiento
  walkSpeed: 1.75,
  runSpeed: 4.3,
  sprintSpeed: 5.3,
  crouchSpeed: 1.2,
  accel: 9,
  turnRate: 5.5,          // rad/s girando el cuerpo
  aimTurnRate: 3.6,       // rad/s girando al apuntar
  stepHeight: 0.45,

  // Percepción
  viewRange: 175,
  viewRangeNight: 110,
  fovCosRelaxed: Math.cos(THREE_DEG(70)),  // medio ángulo del cono de visión sin alerta
  fovCosAlert: Math.cos(THREE_DEG(110)),
  hearRange: 150,
  hearRangeSuppressed: 32,
  reactionMin: 0.28,
  reactionMax: 0.85,
  memory: 9,              // s que recuerdan la última posición del enemigo

  // Armas
  weaponName: { blue: 'Fusil AR-7', red: 'Fusil KR-9' },
  damage: 22,
  bulletSpeed: 850,
  fireInterval: 0.1,
  magSize: 30,
  reloadTime: 2.4,
  maxEngageRange: 160,
  grenadeCooldown: [20, 38],
  grenadeMinDist: 9,
  grenadeMaxDist: 38,
  grenadeTeamCooldown: 5,

  // Supresión
  suppressionRadius: 3.2,
  suppressionDecay: 0.28,

  // LOD (distancia al jugador / cámara)
  lodNear: 70,
  lodFar: 160,
  thinkInterval: [0.12, 0.28, 0.6],   // cerca / medio / lejos
  visionInterval: [0.18, 0.4, 0.8],
  animEvery: [1, 2, 4],               // recalcular la pose cada N frames
  visionBudget: 9,                    // raycasts de visión por frame (todo el sistema)
  pathBudget: 2,                      // búsquedas A* por frame

  // Cadáveres
  corpseLife: 22,
  corpseSink: 3,
  corpseSlotsPerTeam: 10,
  maxPerTeam: 32,

  // Callouts
  calloutRange: 90,
  calloutCooldown: 6,
};

function THREE_DEG(d) { return (d * Math.PI) / 180; }

/** Apellidos ficticios para los soldados (texto visible: español). */
export const NAMES = {
  blue: [
    'Arrieta', 'Bermejo', 'Cabrera', 'Dávila', 'Escobedo', 'Fajardo', 'Galindo', 'Herrán', 'Iriarte', 'Jáuregui',
    'Lasarte', 'Medrano', 'Navas', 'Olmedo', 'Pardo', 'Quintana', 'Robles', 'Sarmiento', 'Toledo', 'Urquiza',
    'Valcárcel', 'Zamora', 'Alcorta', 'Benavides', 'Corral', 'Duarte', 'Estrada', 'Ferrer', 'Garmendia', 'Hidalgo',
    'Ibáñez', 'Lozano',
  ],
  red: [
    'Volkar', 'Draganov', 'Kresić', 'Moravek', 'Lazarov', 'Brannik', 'Teodor', 'Valek', 'Radomir', 'Kastan',
    'Orlić', 'Petran', 'Sabor', 'Zelenko', 'Hristo', 'Mirkov', 'Stanek', 'Ivor', 'Dobran', 'Branko',
    'Velimir', 'Koval', 'Ostrov', 'Grgur', 'Tomislav', 'Jarek', 'Lubor', 'Nemko', 'Rusalin', 'Severin',
    'Tihomir', 'Vuk',
  ],
};

export const RANKS = ['Sdo.', 'Sdo.', 'Sdo.', 'Cbo.', 'Cbo.', 'Sgto.'];

export const CALLOUTS = {
  contact: ['¡Contacto!', '¡Enemigo a la vista!', '¡Hostiles al frente!', '¡Los tengo!'],
  reload: ['¡Recargando!', '¡Cambio de cargador!', '¡Cubridme, recargo!'],
  grenade: ['¡Granada fuera!', '¡Granada!'],
  flank: ['¡Flanqueando!', '¡Voy por el lado!'],
  cover: ['¡A cubierto!', '¡Fuego de supresión!'],
  hit: ['¡Me han dado!', '¡Estoy herido!'],
  manDown: ['¡Hombre abajo!', '¡Han caído!'],
  capture: ['¡Tomando el punto!', '¡Capturando bandera!'],
  captured: ['¡Punto asegurado!', '¡Bandera nuestra!'],
  kill: ['¡Enemigo abatido!', '¡Uno menos!'],
};
