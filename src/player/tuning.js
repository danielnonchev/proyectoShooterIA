// Parámetros de "sensación" del jugador. Todo en metros, segundos y radianes.
// Ajustar aquí el peso del movimiento y la cámara sin tocar la lógica.

export const STANCES = {
  stand: { height: 1.8, eye: 1.65, speed: 4.3, stepLen: 1.85 },
  crouch: { height: 1.2, eye: 1.08, speed: 2.4, stepLen: 1.25 },
  prone: { height: 0.5, eye: 0.34, speed: 1.05, stepLen: 0.95 },
};

export const T = {
  // ── Movimiento ──
  sprintSpeed: 6.9,
  sprintStepLen: 2.45,
  backMul: 0.72,            // velocidad hacia atrás
  strafeMul: 0.86,          // velocidad lateral
  sprintStrafeMul: 0.45,
  adsSpeedMul: 0.58,
  groundAccel: 15,          // m/s² al arrancar (pesado: ~0,3 s hasta velocidad de marcha)
  sprintAccel: 9,           // la carrera tarda más en "cargar"
  groundFriction: 19,       // frenado sin entrada
  reverseFriction: 26,      // frenado al cambiar de sentido
  airAccel: 2.6,            // control aéreo escaso
  airDrag: 0.25,
  jumpSpeed: 4.15,          // ≈ 0,88 m de salto
  jumpCooldown: 0.3,
  jumpStamina: 0.1,
  landSpeedPenalty: 0.72,   // anti "bunny hop": se pierde velocidad al aterrizar de un salto
  stepHeight: 0.45,
  snapDown: 0.42,           // pegarse al suelo al bajar escaleras/pendientes
  slopeSlideNy: 0.72,       // normal.y por debajo = pendiente resbaladiza (~44°)
  slopeSlideAccel: 0.85,

  // ── Deslizamiento (correr + agacharse) ──
  slideMinSpeed: 5.4,
  slideBoost: 1.12,
  slideDuration: 0.8,
  slideFriction: 4.2,

  // ── Estamina ──
  sprintDuration: 7.5,      // segundos de carrera con estamina llena
  staminaRegenTime: 5.0,    // segundos de 0 a 1 (andando)
  staminaRegenDelay: 0.9,
  staminaRecoverMin: 0.35,  // tras agotarse, no se puede correr hasta este nivel

  // ── Posturas ──
  crouchTransition: 0.18,
  proneTransition: 0.6,
  eyeRate: 11,
  eyeRateProne: 4.6,

  // ── Saltar obstáculos ──
  mantleMin: 0.42,
  mantleMax: 1.25,

  // ── Caídas ──
  fallSafeSpeed: 8.2,       // ≈ 3,4 m sin daño
  fallDamagePerMs: 11,

  // ── Vida ──
  regenDelay: 6,
  regenRate: 22,            // vida por segundo

  // ── Cámara ──
  pitchMax: 1.48,
  pitchMinProne: -0.6,
  sprintFovAdd: 7,
  slideFovAdd: 4,
  nearDefault: 0.045,
  nearScope: 0.1,
  leanDist: { stand: 0.42, crouch: 0.36, prone: 0.18 },
  leanRoll: 0.19,
  leanRate: 9,
  bob: {
    walkV: 0.028, walkH: 0.02, walkRoll: 0.007,
    sprintV: 0.05, sprintH: 0.042, sprintRoll: 0.014, sprintYaw: 0.009,
    crouchMul: 0.7, proneMul: 0.55, adsMul: 0.3,
  },
  strafeTilt: 0.0045,
  turnTilt: 0.0035,

  // ── Retroceso ──
  recoilApplyRate: 32,
  recoilRecoverFrac: 0.6,
  recoilRecoverYawFrac: 0.45,
  recoilRecoverRate: 5.5,
  recoilRecoverDelay: 0.09,
  sprintOutTime: 0.14,
};
