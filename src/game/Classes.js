// Clases de soldado: armas, granadas, herramienta (tecla T) y rasgos pasivos.
// Compartido por el jugador (WeaponSystem / GameSystem), la IA (arma, daño y cadencia) y la red.

const ICON = {
  assault: '<svg viewBox="0 0 24 24"><path d="M2 13h13l3-2h4v3h-3l-2 2h-3l-1 3H9l1-3H2z" fill="currentColor"/></svg>',
  medic: '<svg viewBox="0 0 24 24"><path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z" fill="currentColor"/></svg>',
  support: '<svg viewBox="0 0 24 24"><path d="M3 8h18v12H3zM6 4h12v3H6zM7 11h2v6H7zm4 0h2v6h-2zm4 0h2v6h-2z" fill="currentColor"/></svg>',
  engineer: '<svg viewBox="0 0 24 24"><path d="M14.7 3.2a5 5 0 0 0-6 6.4L2.6 15.7a1.6 1.6 0 0 0 0 2.3l3.4 3.4a1.6 1.6 0 0 0 2.3 0l6.1-6.1a5 5 0 0 0 6.4-6l-3.1 3.1-2.9-.6-.6-2.9z" fill="currentColor"/></svg>',
  recon: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 2v6M12 16v6M2 12h6M16 12h6" stroke="currentColor" stroke-width="2"/></svg>',
};

export const CLASSES = {
  assault: {
    id: 'assault', name: 'Asalto', short: 'ASL', icon: ICON.assault,
    primary: 'ar7', grenades: 4, maxGrenades: 5,
    gadget: 'smoke', gadgetName: 'Granada de humo', gadgetCd: 22,
    desc: 'Fusil AR-7, cuatro granadas y granada de humo para cubrir avances.',
    ai: { weapon: 'Fusil AR-7', dmg: 1, rate: 1, range: 1 },
  },
  medic: {
    id: 'medic', name: 'Médico', short: 'MED', icon: ICON.medic,
    primary: 'cb5', grenades: 1, maxGrenades: 2,
    gadget: 'medkit', gadgetName: 'Bolsa médica', gadgetCd: 28, revive: true, regen: 1.8,
    desc: 'Subfusil CB-5. Reanima a los caídos (mantén F) y deja bolsas médicas.',
    ai: { weapon: 'Subfusil CB-5', dmg: 0.8, rate: 1.25, range: 0.75 },
  },
  support: {
    id: 'support', name: 'Apoyo', short: 'APY', icon: ICON.support,
    primary: 'lmg', grenades: 2, maxGrenades: 3,
    gadget: 'ammo', gadgetName: 'Caja de munición', gadgetCd: 28,
    desc: 'Ametralladora LM-4 con cargador de 75. Reparte munición y granadas.',
    ai: { weapon: 'Ametralladora LM-4', dmg: 0.95, rate: 1.35, range: 1 },
  },
  engineer: {
    id: 'engineer', name: 'Ingeniero', short: 'ING', icon: ICON.engineer,
    primary: 'cb5', launcher: 'lc90', tool: 'torch', grenades: 1, maxGrenades: 2,
    gadget: 'atmine', gadgetName: 'Mina antitanque', gadgetCd: 4,
    desc: 'Subfusil CB-5 y lanzacohetes LC-90 (3) contra blindados. Minas antitanque (T) y soplete para reparar vehículos (4).',
    // Ola 1: los bots ingenieros disparan con estadísticas de fusil (todavía no usan cohetes).
    ai: { weapon: 'Fusil AR-7', dmg: 1, rate: 1, range: 1 },
  },
  recon: {
    id: 'recon', name: 'Francotirador', short: 'FRT', icon: ICON.recon,
    primary: 'halcon', grenades: 1, maxGrenades: 2,
    gadget: 'spot', gadgetName: 'Marcar enemigo', gadgetCd: 6,
    desc: 'Fusil Halcón de cerrojo. Marca enemigos para todo tu equipo (T).',
    ai: { weapon: 'Fusil de precisión Halcón', dmg: 2.6, rate: 0.35, range: 1.6 },
  },
};

export const CLASS_LIST = ['assault', 'medic', 'support', 'engineer', 'recon'];
/** Máximo de minas antitanque activas por jugador. */
export const MAX_AT_MINES = 3;
export const CLASS_KEY = 'fda-class';

export function getClass(id) { return CLASSES[id] || CLASSES.assault; }

/** Reparto de clases para bots: más asaltos, pocos tiradores. */
export function botClassFor(index) {
  const seq = ['assault', 'medic', 'support', 'engineer', 'assault', 'recon', 'medic', 'support', 'engineer', 'assault'];
  return seq[index % seq.length];
}

export function loadClass() {
  try { const c = localStorage.getItem(CLASS_KEY); if (CLASSES[c]) return c; } catch { /* */ }
  return 'assault';
}
export function saveClass(id) { try { localStorage.setItem(CLASS_KEY, id); } catch { /* */ } }

/** Ventana (s) en la que un caído puede ser reanimado por un médico. */
export const REVIVE_WINDOW = 14;
export const REVIVE_TIME = 1.4;   // segundos manteniendo F
export const REVIVE_RANGE = 2.4;
