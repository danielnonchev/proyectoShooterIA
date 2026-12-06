// Modelos procedurales en primera persona (armas ficticias), granada y cohete.
//
// Convenciones del espacio local de cada arma:
//   x derecha, y arriba, -z adelante (boca del cañón). Origen = parte alta de la empuñadura (pivote del arma).
//   En los perfiles extruidos se usa f = -z (distancia hacia delante).
// Cada constructor devuelve un objeto "modelo":
//   { id, group, parts:{...}, rest:{...}, points:{muzzle, eject, ejectDir, ads}, arms:{right, left}, ... }
import * as THREE from 'three';
import { PartBuilder, makePart, basisQuat } from './util.js';
import { getMaterials } from './materials.js';
import { Arm, getHandTemplate } from './hands.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const PI = Math.PI;

function picatinny(b, mat, y, fFrom, fTo, width = 0.022) {
  const len = fTo - fFrom;
  b.box(mat, width, 0.006, len, 0, y, -(fFrom + len / 2));
  const n = Math.floor(len / 0.0101);
  b.repeat(n, (i) => b.box(mat, width, 0.0042, 0.0052, 0, y + 0.005, -(fFrom + 0.005 + i * 0.0101)));
}

function addArms(model, right, left) {
  const R = getHandTemplate(right.key, right.opts);
  const L = getHandTemplate(left.key, left.opts);
  const ra = new Arm(model.group, R, right.elbow);
  const la = new Arm(model.group, L, left.elbow);
  ra.setRest(right.pos, basisQuat(right.y, right.z));
  la.setRest(left.pos, basisQuat(left.y, left.z));
  model.arms = { right: ra, left: la };
}

function flashAnchor(model, p) {
  const a = new THREE.Object3D();
  a.position.copy(p);
  model.group.add(a);
  model.flashAnchor = a;
}

function markOptics(group, M) {
  group.traverse((o) => {
    if (!o.isMesh) return;
    if (o.material === M.holoGlass) o.renderOrder = 2;
    if (o.material === M.holoReticle || o.material === M.launcherReticle) o.renderOrder = 3;
  });
}

function storeRest(model) {
  model.rest = {};
  for (const [k, g] of Object.entries(model.parts)) {
    model.rest[k] = { pos: g.position.clone(), rot: g.rotation.clone() };
  }
}

// ───────────────────────────── AR-7 ─────────────────────────────
export function buildAR7() {
  const M = getMaterials();
  const group = new THREE.Group();
  group.name = 'AR-7';
  const model = { id: 'ar7', group, parts: {} };
  const b = new PartBuilder();
  const BORE = 0.045;

  // Cajón superior y rail
  b.side(M.cerakote, [[-0.10, 0.024], [0.20, 0.024], [0.20, 0.079], [-0.085, 0.079], [-0.10, 0.07]], 0.05, 0, 0.004);
  // Costillas laterales del cajón superior (rompen el costado plano y atrapan luz)
  b.rbox(M.cerakote, 0.056, 0.008, 0.2, 0.0025, 0, 0.068, -0.035);
  b.rbox(M.cerakote, 0.054, 0.005, 0.16, 0.002, 0, 0.034, 0.0);
  // Línea de unión superior/inferior y bisel de la ventana de expulsión
  b.box(M.anodized, 0.051, 0.003, 0.25, 0, 0.0225, -0.035);
  b.rbox(M.anodized, 0.004, 0.03, 0.074, 0.0015, 0.025, 0.056, -0.05);
  picatinny(b, M.anodized, 0.082, -0.095, 0.19);
  // Cajón inferior con brocal del cargador
  b.side(M.anodized, [[-0.085, 0.022], [0.165, 0.022], [0.165, 0.008], [0.158, -0.058], [0.06, -0.058],
    [0.052, -0.028], [-0.02, -0.028], [-0.05, -0.016], [-0.085, -0.004]], 0.05, 0, 0.004);
  // Brocal del cargador acampanado y rebaje lateral
  b.rbox(M.anodized, 0.058, 0.012, 0.11, 0.003, 0, -0.052, -0.108);
  b.rbox(M.recess, 0.052, 0.022, 0.07, 0.004, 0, -0.02, -0.11);
  // Ventana de expulsión, guardapolvo abierto y deflector
  b.box(M.recess, 0.002, 0.022, 0.062, 0.0251, 0.056, -0.05);
  b.box(M.anodized, 0.012, 0.0015, 0.058, 0.031, 0.044, -0.05, [0, 0, -0.45]);
  b.box(M.anodized, 0.008, 0.014, 0.014, 0.029, 0.064, -0.006);
  // Asistente de cierre
  b.cylZ(M.anodized, 0.0075, 0.0085, 0.03, 0.031, 0.064, 0.066, 12);
  b.cylZ(M.steel, 0.006, 0.006, 0.004, 0.031, 0.064, 0.083, 12);
  // Pasadores, retén del cargador, selector y retén del cerrojo
  for (const [z, y] of [[0.075, 0.012], [-0.15, 0.03]]) {
    b.cylX(M.steel, 0.0035, 0.052, 0, y, z, 10);
  }
  b.cylX(M.steel, 0.0055, 0.006, 0.025, 0.002, -0.058, 12);
  b.box(M.anodized, 0.004, 0.006, 0.022, -0.026, 0.008, 0.012, [0.3, 0, 0]);
  b.box(M.anodized, 0.004, 0.016, 0.01, -0.025, 0.006, -0.03);
  // Guardamonte
  b.box(M.anodized, 0.012, 0.004, 0.064, 0, -0.051, -0.025);
  b.box(M.anodized, 0.012, 0.026, 0.006, 0, -0.04, -0.057);
  // Empuñadura (polímero desierto)
  b.side(M.polymerTan, [[-0.044, -0.024], [0.006, -0.024], [0.0, -0.045], [-0.026, -0.126], [-0.032, -0.134],
    [-0.072, -0.13], [-0.077, -0.12], [-0.052, -0.04]], 0.03, 0, 0.004);
  // Guardamanos octogonal
  b.add(new THREE.CylinderGeometry(0.036, 0.036, 0.30, 24, 1), M.cerakote, [0, BORE, -0.35], [-PI / 2, PI / 8, 0], [1.06, 1, 0.94]);
  // Aros de refuerzo del guardamanos
  for (const z of [-0.215, -0.49]) b.add(new THREE.TorusGeometry(0.037, 0.0028, 8, 24), M.anodized, [0, BORE, z]);
  picatinny(b, M.anodized, 0.082, 0.20, 0.49);
  for (let i = 0; i < 5; i++) {
    const z = -(0.235 + i * 0.05);
    // Ranuras tipo M-LOK (oscuras sobre el cerakote)
    b.rbox(M.recess, 0.003, 0.009, 0.032, 0.0014, 0.0372, BORE, z);
    b.rbox(M.recess, 0.003, 0.009, 0.032, 0.0014, -0.0372, BORE, z);
    const ox = 0.0372 * Math.SQRT1_2, oy = 0.0335 * Math.SQRT1_2;
    b.rbox(M.recess, 0.003, 0.009, 0.032, 0.0014, ox, BORE - oy, z, [0, 0, -PI / 4]);
    b.rbox(M.recess, 0.003, 0.009, 0.032, 0.0014, -ox, BORE - oy, z, [0, 0, PI / 4]);
  }
  b.cylZ(M.anodized, 0.039, 0.039, 0.01, 0, BORE, -0.20, 24);
  b.cylZ(M.blued, 0.03, 0.036, 0.008, 0, BORE, -0.502, 16);
  // Tope de mano
  b.rbox(M.polymer, 0.014, 0.02, 0.03, 0.004, 0, BORE - 0.044, -0.455);
  // Cañón y bocacha
  b.cylZ(M.blued, 0.0095, 0.0105, 0.115, 0, BORE, -0.555, 16);
  b.cylZ(M.blued, 0.0125, 0.0125, 0.06, 0, BORE, -0.64, 16);
  for (let i = 0; i < 3; i++) {
    const z = -(0.622 + i * 0.016);
    b.box(M.recess, 0.003, 0.007, 0.008, 0.0118, BORE, z);
    b.box(M.recess, 0.003, 0.007, 0.008, -0.0118, BORE, z);
    b.box(M.recess, 0.007, 0.003, 0.008, 0, BORE + 0.0118, z);
  }
  b.cylZ(M.recess, 0.0055, 0.0055, 0.002, 0, BORE, -0.6705, 12);
  // Tubo del amortiguador y culata
  b.cylZ(M.anodized, 0.0155, 0.0155, 0.20, 0, 0.05, 0.185, 16);
  b.cylZ(M.steel, 0.019, 0.019, 0.008, 0, 0.05, 0.092, 12);
  b.side(M.polymerTan, [[-0.16, 0.072], [-0.335, 0.076], [-0.345, 0.07], [-0.345, -0.045], [-0.315, -0.05],
    [-0.24, 0.012], [-0.16, 0.026]], 0.042, 0, 0.004);
  b.rbox(M.polymerTan, 0.036, 0.014, 0.11, 0.005, 0, 0.081, 0.27);
  b.box(M.rubber, 0.044, 0.124, 0.012, 0, 0.013, 0.351);
  b.add(new THREE.TorusGeometry(0.008, 0.0018, 6, 12), M.steel, [0, -0.035, 0.31], [0, PI / 2, 0]);

  // Mira holográfica
  b.box(M.anodized, 0.03, 0.01, 0.1, 0, 0.092, -0.055);
  b.rbox(M.anodized, 0.042, 0.024, 0.085, 0.004, 0, 0.108, -0.05);
  b.rbox(M.anodized, 0.044, 0.005, 0.075, 0.002, 0, 0.1575, -0.06);
  b.rbox(M.anodized, 0.007, 0.042, 0.075, 0.002, 0.0185, 0.138, -0.06);
  b.rbox(M.anodized, 0.007, 0.042, 0.075, 0.002, -0.0185, 0.138, -0.06);
  b.box(M.rubber, 0.005, 0.007, 0.009, 0.0225, 0.112, -0.03);
  b.box(M.rubber, 0.005, 0.007, 0.009, 0.0225, 0.112, -0.045);
  b.cylX(M.anodized, 0.005, 0.01, -0.024, 0.1, -0.07, 10);
  b.add(new THREE.PlaneGeometry(0.031, 0.036), M.holoGlass, [0, 0.138, -0.095]);
  b.add(new THREE.PlaneGeometry(0.031, 0.036), M.holoGlass, [0, 0.138, -0.03]);
  b.add(new THREE.PlaneGeometry(0.02, 0.02), M.holoReticle, [0, 0.138, -0.094]);

  // Empuñadura vertical delantera (la mano izquierda la agarra de lado y queda a la vista)
  {
    const FZ = -0.33, top = BORE - 0.037;
    b.rbox(M.anodized, 0.03, 0.012, 0.05, 0.003, 0, top - 0.004, FZ);          // abrazadera al rail
    b.cylY(M.polymer, 0.0165, 0.0175, 0.088, 0, top - 0.052, FZ, 18);         // cuerpo
    for (let i = 0; i < 3; i++) {                                              // estrías para los dedos
      b.add(new THREE.TorusGeometry(0.0172, 0.0022, 6, 18), M.polymer, [0, top - 0.03 - i * 0.022, FZ], [Math.PI / 2, 0, 0]);
    }
    b.cylY(M.polymer, 0.019, 0.0175, 0.008, 0, top - 0.1, FZ, 18);            // tope inferior
  }

  b.build(group);
  markOptics(group, M);

  // Partes móviles
  { // Cerrojo visible por la ventana
    const p = makePart(group, 'bolt');
    p.b.box(M.steel, 0.0015, 0.014, 0.046, 0.0262, 0.056, -0.05);
    p.done();
    model.parts.bolt = p.group;
  }
  { // Palanca de carga
    const p = makePart(group, 'charge');
    p.b.box(M.anodized, 0.04, 0.007, 0.012, 0, 0.073, 0.098);
    p.b.box(M.anodized, 0.012, 0.006, 0.03, 0, 0.073, 0.08);
    p.done();
    model.parts.charge = p.group;
  }
  { // Gatillo
    const p = makePart(group, 'trigger', [0, -0.03, -0.03]);
    p.b.box(M.steel, 0.006, 0.022, 0.006, 0, -0.006, 0, [-0.25, 0, 0]);
    p.done();
    model.parts.trigger = p.group;
  }
  { // Cargador curvo (origen = parte superior)
    const p = makePart(group, 'mag', [0, -0.01, -0.11]);
    const mb = p.b;
    mb.side(M.polymerTan, [[-0.045, 0.0], [0.042, 0.0], [0.046, -0.06], [0.064, -0.13], [0.078, -0.175],
      [-0.008, -0.19], [-0.022, -0.13], [-0.04, -0.06]], 0.022, 0, 0.002);
    for (let i = 0; i < 4; i++) mb.box(M.polymerTan, 0.0235, 0.004, 0.07, 0, -0.07 - i * 0.025, -(0.01 + i * 0.008), [0.12 + i * 0.03, 0, 0]);
    mb.rbox(M.polymer, 0.027, 0.011, 0.094, 0.003, 0, -0.186, -0.035, [0.17, 0, 0]);
    mb.box(M.brass, 0.0095, 0.007, 0.05, 0.003, 0.004, -0.0);
    mb.box(M.steel, 0.022, 0.004, 0.08, 0, -0.001, 0);
    p.done();
    model.parts.mag = p.group;
  }
  storeRest(model);

  model.points = {
    muzzle: V(0, BORE, -0.672),
    eject: V(0.03, 0.056, -0.05),
    ejectDir: V(1, 0.45, 0.3).normalize(),
    ads: V(0, 0.138, -0.094),
    charge: V(0, 0.073, 0.098),
  };
  flashAnchor(model, model.points.muzzle);
  addArms(model,
    { key: 'R_grip', opts: { r: 0.019, index: 'trigger' }, pos: V(0, -0.064, 0.031), y: V(0, 0.948, -0.319), z: V(0.3, 0, 1), elbow: [0.14, -0.24, 0.30] },
    { key: 'L_fgrip', opts: { r: 0.018, mirror: true }, pos: V(0, BORE - 0.083, -0.33), y: V(0, 1, 0.1), z: V(-0.6, -0.2, 1), elbow: [-0.2, -0.28, -0.04] });
  return model;
}

// ───────────────────────────── P-9 ─────────────────────────────
export function buildP9() {
  const M = getMaterials();
  const group = new THREE.Group();
  group.name = 'P-9';
  const model = { id: 'p9', group, parts: {} };
  const b = new PartBuilder();
  const BORE = 0.028;

  // Armazón de polímero
  b.side(M.polymer, [[-0.04, 0.017], [0.15, 0.017], [0.15, 0.004], [0.07, 0.002], [0.06, -0.006], [0.0, -0.008], [-0.04, 0.0]], 0.025, 0, 0.002);
  b.repeat(4, (i) => b.box(M.polymer, 0.02, 0.004, 0.004, 0, -0.001, -(0.09 + i * 0.015)));
  b.box(M.polymer, 0.011, 0.005, 0.064, 0, -0.03, -0.032);
  b.box(M.polymer, 0.011, 0.028, 0.006, 0, -0.016, -0.063);
  // Empuñadura con cola de castor
  b.side(M.polymer, [[-0.045, 0.004], [0.004, 0.002], [-0.004, -0.03], [-0.022, -0.104], [-0.066, -0.104],
    [-0.06, -0.04], [-0.058, 0.006], [-0.05, 0.013]], 0.03, 0, 0.004);
  b.box(M.steel, 0.004, 0.006, 0.01, 0.0135, 0.008, -0.02);
  b.build(group);

  { // Corredera
    const p = makePart(group, 'slide');
    const s = p.b;
    s.rbox(M.blued, 0.027, 0.031, 0.19, 0.003, 0, 0.0325, -0.06);
    for (let i = 0; i < 7; i++) {
      const z = 0.028 - i * 0.005;
      s.box(M.recess, 0.0012, 0.022, 0.0018, 0.0136, 0.032, z);
      s.box(M.recess, 0.0012, 0.022, 0.0018, -0.0136, 0.032, z);
    }
    s.box(M.recess, 0.012, 0.0015, 0.034, 0.003, 0.0481, -0.045);
    s.box(M.steel, 0.0105, 0.0012, 0.03, 0.003, 0.0488, -0.045);
    s.cylZ(M.recess, 0.0045, 0.0045, 0.002, 0, BORE, -0.1551, 12);
    // Miras con tritio
    s.box(M.blued, 0.004, 0.007, 0.006, 0, 0.0515, -0.145);
    s.sphere(M.tritium, 0.0013, 0, 0.0525, -0.1418, null, 8, 6);
    s.box(M.blued, 0.024, 0.003, 0.008, 0, 0.0495, 0.026);
    s.box(M.blued, 0.008, 0.009, 0.008, 0.008, 0.0515, 0.026);
    s.box(M.blued, 0.008, 0.009, 0.008, -0.008, 0.0515, 0.026);
    s.sphere(M.tritium, 0.0012, 0.008, 0.0525, 0.0302, null, 8, 6);
    s.sphere(M.tritium, 0.0012, -0.008, 0.0525, 0.0302, null, 8, 6);
    p.done();
    model.parts.slide = p.group;
  }
  {
    const p = makePart(group, 'trigger', [0, -0.008, -0.022]);
    p.b.box(M.steel, 0.005, 0.016, 0.005, 0, -0.007, 0, [-0.2, 0, 0]);
    p.done();
    model.parts.trigger = p.group;
  }
  { // Cargador (origen = base, inclinado con la empuñadura)
    const p = makePart(group, 'mag', [0, -0.104, 0.044]);
    p.group.rotation.x = -0.227;
    p.b.box(M.blued, 0.021, 0.1, 0.03, 0, 0.052, 0);
    p.b.rbox(M.polymer, 0.028, 0.009, 0.047, 0.003, 0, -0.002, 0.0);
    p.b.box(M.brass, 0.009, 0.006, 0.02, 0, 0.104, -0.002);
    p.done();
    model.parts.mag = p.group;
  }
  storeRest(model);

  model.points = {
    muzzle: V(0, BORE, -0.158),
    eject: V(0.01, 0.05, -0.045),
    ejectDir: V(1, 0.9, 0.25).normalize(),
    ads: V(0, 0.0552, -0.145),
    charge: V(0, 0.04, 0.0),
  };
  flashAnchor(model, model.points.muzzle);
  addArms(model,
    { key: 'R_pistol', opts: { r: 0.017, index: 'trigger' }, pos: V(0, -0.05, 0.032), y: V(0, 0.974, -0.225), z: V(0.3, 0, 1), elbow: [0.08, -0.26, 0.34] },
    { key: 'L_support', opts: { r: 0.03, mirror: true, wrap: 0.9 }, pos: V(-0.01, -0.058, 0.028), y: V(0, 0.974, -0.225), z: V(-0.5, -0.1, 0.85), elbow: [-0.12, -0.27, 0.32] });
  return model;
}

// ───────────────────────────── Halcón (cerrojo) ─────────────────────────────
export function buildHalcon() {
  const M = getMaterials();
  const group = new THREE.Group();
  group.name = 'Halcon';
  const model = { id: 'halcon', group, parts: {} };
  const b = new PartBuilder();
  const BORE = 0.04, SY = 0.105;

  // Cajón y rail
  b.cylZ(M.blued, 0.0175, 0.0175, 0.24, 0, BORE, 0, 20);
  b.box(M.blued, 0.021, 0.007, 0.22, 0, 0.061, 0);
  b.repeat(20, (i) => b.box(M.blued, 0.021, 0.0042, 0.0052, 0, 0.0665, -0.1 + i * 0.0101));
  b.box(M.recess, 0.002, 0.016, 0.06, 0.0172, 0.046, -0.03);
  b.box(M.recess, 0.002, 0.008, 0.03, 0.0172, 0.04, 0.1);
  // Chasis
  b.side(M.polymerOD, [[-0.13, 0.03], [0.12, 0.03], [0.12, 0.005], [0.135, -0.002], [0.135, -0.03], [0.065, -0.03],
    [0.06, -0.012], [-0.06, -0.012], [-0.13, 0.0]], 0.05, 0, 0.003);
  // Guardamanos
  b.add(new THREE.CylinderGeometry(0.032, 0.032, 0.32, 8, 1), M.polymerOD, [0, 0.038, -0.28], [-PI / 2, PI / 8, 0]);
  for (let i = 0; i < 4; i++) {
    const z = -(0.17 + i * 0.07);
    b.box(M.recess, 0.002, 0.009, 0.045, 0.0298, 0.038, z);
    b.box(M.recess, 0.002, 0.009, 0.045, -0.0298, 0.038, z);
  }
  b.cylZ(M.anodized, 0.033, 0.033, 0.01, 0, 0.038, -0.44, 8);
  // Cañón pesado con estrías y freno de boca
  b.cylZ(M.blued, 0.0105, 0.0125, 0.36, 0, BORE, -0.6, 18);
  for (const a of [0, PI / 2, PI, PI * 1.5]) {
    b.box(M.recess, 0.0016, 0.0016, 0.2, Math.cos(a) * 0.0112, BORE + Math.sin(a) * 0.0112, -0.58);
  }
  b.rbox(M.blued, 0.03, 0.026, 0.075, 0.004, 0, BORE, -0.815);
  for (let i = 0; i < 3; i++) {
    const z = -(0.792 + i * 0.02);
    b.box(M.recess, 0.002, 0.016, 0.011, 0.0152, BORE, z);
    b.box(M.recess, 0.002, 0.016, 0.011, -0.0152, BORE, z);
  }
  b.cylZ(M.recess, 0.006, 0.006, 0.002, 0, BORE, -0.8531, 12);
  // Guardamonte y empuñadura
  b.box(M.polymerOD, 0.012, 0.005, 0.07, 0, -0.045, -0.025);
  b.box(M.polymerOD, 0.012, 0.034, 0.005, 0, -0.028, -0.06);
  b.side(M.polymer, [[-0.04, -0.008], [0.004, -0.008], [-0.006, -0.04], [-0.02, -0.115], [-0.062, -0.115], [-0.05, -0.04]], 0.03, 0, 0.004);
  // Culata esqueletizada
  b.side(M.polymerOD, [[-0.12, 0.045], [-0.40, 0.05], [-0.40, 0.028], [-0.12, 0.02]], 0.035, 0, 0.003);
  b.side(M.polymerOD, [[-0.385, 0.06], [-0.405, 0.06], [-0.405, -0.075], [-0.385, -0.075]], 0.04, 0, 0.003);
  b.side(M.polymerOD, [[-0.06, -0.01], [-0.07, -0.03], [-0.39, -0.07], [-0.39, -0.05]], 0.03, 0, 0.003);
  b.rbox(M.polymer, 0.034, 0.025, 0.11, 0.006, 0, 0.065, 0.29);
  b.cylY(M.steel, 0.003, 0.003, 0.02, 0, 0.046, 0.25, 8);
  b.cylY(M.steel, 0.003, 0.003, 0.02, 0, 0.046, 0.33, 8);
  b.box(M.rubber, 0.042, 0.142, 0.012, 0, -0.008, 0.411);
  // Bípode plegado
  b.box(M.anodized, 0.03, 0.014, 0.03, 0, 0.0, -0.40);
  for (const x of [-0.012, 0.012]) {
    b.cylBetween(M.blued, 0.0055, [x, 0.0, -0.39], [x, 0.002, -0.2], 8);
    b.box(M.rubber, 0.012, 0.01, 0.016, x, 0.002, -0.198);
  }
  // Visor ×8
  for (const z of [0.055, -0.065]) {
    b.box(M.anodized, 0.024, 0.022, 0.018, 0, 0.0775, z);
    b.cylZ(M.anodized, 0.0188, 0.0188, 0.016, 0, SY, z, 20);
    b.box(M.steel, 0.006, 0.006, 0.01, 0.014, 0.079, z);
  }
  b.cylZ(M.blued, 0.015, 0.015, 0.24, 0, SY, -0.005, 24);
  b.latheZ(M.blued, [[0.015, 0.125], [0.017, 0.145], [0.026, 0.19], [0.028, 0.2], [0.028, 0.255], [0.0262, 0.26]], 0, SY, 0, 28);
  b.cylZ(M.lens, 0.0245, 0.0245, 0.002, 0, SY, -0.252, 24);
  b.cylZ(M.recess, 0.026, 0.026, 0.002, 0, SY, -0.249, 24);
  b.latheZ(M.blued, [[0.0195, -0.215], [0.021, -0.21], [0.021, -0.152], [0.019, -0.15], [0.017, -0.13], [0.015, -0.115]], 0, SY, 0, 28);
  b.cylZ(M.rubber, 0.0217, 0.0217, 0.012, 0, SY, 0.209, 24);
  b.cylZ(M.lens, 0.016, 0.016, 0.002, 0, SY, 0.2135, 24);
  b.cylZ(M.anodized, 0.0198, 0.0198, 0.014, 0, SY, 0.14, 24);
  b.box(M.anodized, 0.004, 0.008, 0.01, 0.021, SY, 0.14);
  b.rbox(M.blued, 0.032, 0.032, 0.06, 0.007, 0, SY, 0.0);
  b.cylY(M.anodized, 0.013, 0.013, 0.02, 0, SY + 0.026, 0, 20);
  b.cylY(M.anodized, 0.0138, 0.0138, 0.005, 0, SY + 0.038, 0, 20);
  b.box(M.yellow, 0.0015, 0.004, 0.0015, 0, SY + 0.04, 0.0136);
  b.cylX(M.anodized, 0.012, 0.018, 0.025, SY, 0, 20);
  b.cylX(M.anodized, 0.011, 0.014, -0.023, SY, 0, 20);
  b.build(group);

  { // Cerrojo (pivota sobre el eje del ánima)
    const p = makePart(group, 'bolt', [0, BORE, 0]);
    p.b.cylZ(M.steel, 0.0098, 0.0098, 0.11, 0, 0, 0.115, 16);
    p.b.cylZ(M.blued, 0.013, 0.0125, 0.026, 0, 0, 0.172, 16);
    p.b.cylX(M.steel, 0.0068, 0.014, 0.017, 0, 0.11, 12);
    p.b.cylBetween(M.steel, 0.0048, [0.02, 0, 0.11], [0.05, -0.022, 0.124], 10);
    p.b.sphere(M.polymer, 0.0115, 0.054, -0.025, 0.127, [1, 1, 1.15], 14, 10);
    p.done();
    model.parts.bolt = p.group;
  }
  {
    const p = makePart(group, 'trigger', [0, -0.016, -0.03]);
    p.b.box(M.steel, 0.005, 0.018, 0.005, 0, -0.007, 0, [-0.15, 0, 0]);
    p.done();
    model.parts.trigger = p.group;
  }
  { // Cargador de caja
    const p = makePart(group, 'mag', [0, -0.01, -0.1]);
    p.b.box(M.blued, 0.028, 0.072, 0.066, 0, -0.034, 0);
    p.b.rbox(M.polymer, 0.032, 0.01, 0.07, 0.003, 0, -0.072, 0);
    p.b.box(M.brass, 0.01, 0.007, 0.06, 0.004, 0.002, -0.002);
    p.done();
    model.parts.mag = p.group;
  }
  storeRest(model);

  model.points = {
    muzzle: V(0, BORE, -0.855),
    eject: V(0.02, 0.048, -0.03),
    ejectDir: V(1, 0.6, 0.15).normalize(),
    ads: V(0, SY, 0.2135),
    boltKnob: V(0.054, -0.025, 0.127), // relativo al grupo del cerrojo
  };
  flashAnchor(model, model.points.muzzle);
  addArms(model,
    { key: 'R_grip', opts: { r: 0.019, index: 'trigger' }, pos: V(0, -0.06, 0.029), y: V(0, 0.977, -0.214), z: V(0.3, 0, 1), elbow: [0.14, -0.25, 0.31] },
    { key: 'L_guard_s', opts: { r: 0.033, mirror: true }, pos: V(0, 0.038, -0.29), y: V(0, 0, -1), z: V(-1, 0.25, 0), elbow: [-0.2, -0.31, -0.02] });
  return model;
}

// ───────────────────────────── LC-90 (lanzacohetes) ─────────────────────────────
function buildWarhead(b, M) {
  // Ojiva (perfil r, f) relativa a la boca del tubo
  b.latheZ(M.warhead, [[0.0005, 0.2], [0.012, 0.195], [0.016, 0.17], [0.03, 0.125], [0.041, 0.075], [0.0425, 0.03], [0.04, 0.0], [0.036, -0.03]], 0, 0, 0, 24);
  b.cylZ(M.warheadTip, 0.006, 0.007, 0.06, 0, 0, -0.225, 12);
  b.cylZ(M.warheadTip, 0.003, 0.006, 0.012, 0, 0, -0.26, 12);
  b.cylZ(M.yellow, 0.0428, 0.0428, 0.008, 0, 0, -0.055, 24);
}

export function buildLC90() {
  const M = getMaterials();
  const group = new THREE.Group();
  group.name = 'LC-90';
  const model = { id: 'lc90', group, parts: {} };
  const b = new PartBuilder();
  const TY = 0.095;

  b.cylZ(M.tube, 0.045, 0.045, 1.04, 0, TY, 0, 28);
  for (const f of [-0.35, -0.1, 0.15, 0.4]) b.cylZ(M.polymer, 0.0478, 0.0478, 0.025, 0, TY, -f, 28);
  b.cylZ(M.yellow, 0.0456, 0.0456, 0.012, 0, TY, 0.44, 28);
  b.latheZ(M.tube, [[0.045, 0.515], [0.0505, 0.525], [0.0505, 0.555], [0.047, 0.56]], 0, TY, 0, 28);
  b.cylZ(M.recess, 0.0445, 0.0445, 0.002, 0, TY, -0.5, 24);
  b.latheZ(M.blued, [[0.062, -0.655], [0.06, -0.64], [0.05, -0.56], [0.045, -0.52]], 0, TY, 0, 28);
  b.cylZ(M.recess, 0.044, 0.044, 0.002, 0, TY, 0.53, 24);
  // Hombrera, carcasa del disparador, empuñaduras
  b.rbox(M.rubber, 0.05, 0.022, 0.2, 0.007, 0, 0.045, 0.15);
  b.rbox(M.polymer, 0.032, 0.034, 0.1, 0.005, 0, 0.035, -0.02);
  b.box(M.polymer, 0.012, 0.004, 0.064, 0, -0.051, -0.025);
  b.box(M.polymer, 0.012, 0.03, 0.006, 0, -0.038, -0.057);
  b.side(M.polymer, [[-0.044, -0.0], [0.006, -0.0], [0.0, -0.045], [-0.026, -0.126], [-0.032, -0.134],
    [-0.072, -0.13], [-0.077, -0.12], [-0.052, -0.04]], 0.03, 0, 0.004);
  b.box(M.polymer, 0.024, 0.012, 0.05, 0, 0.044, -0.3);
  b.cylY(M.polymer, 0.016, 0.0172, 0.1, 0, -0.005, -0.3, 14);
  b.repeat(5, (i) => b.cylY(M.rubber, 0.0175, 0.0175, 0.004, 0, -0.04 + i * 0.016, -0.3, 14));
  // Visor réflex en el lado izquierdo
  const SX = -0.075, SYv = 0.13, SZ = -0.1;
  b.box(M.anodized, 0.045, 0.012, 0.035, -0.04, 0.112, SZ);
  b.rbox(M.anodized, 0.006, 0.044, 0.014, 0.002, SX - 0.0225, SYv, SZ);
  b.rbox(M.anodized, 0.006, 0.044, 0.014, 0.002, SX + 0.0225, SYv, SZ);
  b.rbox(M.anodized, 0.051, 0.006, 0.016, 0.002, SX, SYv + 0.0215, SZ);
  b.rbox(M.anodized, 0.051, 0.01, 0.016, 0.002, SX, SYv - 0.022, SZ);
  b.cylX(M.anodized, 0.005, 0.008, SX - 0.028, SYv - 0.02, SZ, 10);
  b.add(new THREE.PlaneGeometry(0.04, 0.036), M.holoGlass, [SX, SYv, SZ - 0.004]);
  b.add(new THREE.PlaneGeometry(0.032, 0.032), M.launcherReticle, [SX, SYv, SZ - 0.003]);
  // Asa y anillas
  b.add(new THREE.TorusGeometry(0.008, 0.002, 6, 12), M.steel, [0.0, TY - 0.05, -0.47], [0, PI / 2, 0]);
  b.build(group);
  markOptics(group, M);

  {
    const p = makePart(group, 'trigger', [0, -0.03, -0.03]);
    p.b.box(M.steel, 0.006, 0.022, 0.006, 0, -0.006, 0, [-0.25, 0, 0]);
    p.done();
    model.parts.trigger = p.group;
  }
  { // Cohete en la boca del tubo
    const p = makePart(group, 'rocket', [0, TY, -0.52]);
    buildWarhead(p.b, M);
    p.done();
    model.parts.rocket = p.group;
  }
  storeRest(model);

  model.points = {
    muzzle: V(0, TY, -0.56),
    rear: V(0, TY, 0.66),
    ads: V(SX, SYv, SZ - 0.003),
  };
  flashAnchor(model, model.points.muzzle);
  addArms(model,
    { key: 'R_grip', opts: { r: 0.019, index: 'trigger' }, pos: V(0, -0.064, 0.031), y: V(0, 0.948, -0.319), z: V(0.3, 0, 1), elbow: [0.15, -0.25, 0.32] },
    { key: 'L_vgrip', opts: { r: 0.017, mirror: true }, pos: V(0, -0.01, -0.3), y: V(0, 1, 0), z: V(0.3, 0, 1), elbow: [-0.12, -0.32, -0.02] });
  return model;
}

// ───────────────────────────── Soplete de reparación (Ingeniero) ─────────────────────────────
let _flameMats = null;
function flameMats() {
  if (_flameMats) return _flameMats;
  const add = (r, g, b, o) => new THREE.MeshBasicMaterial({
    color: new THREE.Color(r, g, b), transparent: true, opacity: o, depthWrite: false, blending: THREE.AdditiveBlending,
    toneMapped: false, fog: false,
  });
  _flameMats = { outer: add(0.5, 0.9, 3.2, 0.75), inner: add(3, 3, 3.4, 0.95) };
  return _flameMats;
}

export function buildTorch() {
  const M = getMaterials();
  const group = new THREE.Group();
  group.name = 'Soplete';
  const model = { id: 'torch', group, parts: {} };
  const b = new PartBuilder();
  const BY = 0.035, NY = 0.082;

  // Empuñadura de pistola y bloque de válvulas
  b.side(M.polymer, [[-0.045, 0.004], [0.004, 0.002], [-0.004, -0.03], [-0.022, -0.104], [-0.066, -0.104],
    [-0.06, -0.04], [-0.058, 0.006], [-0.05, 0.013]], 0.03, 0, 0.004);
  b.rbox(M.anodized, 0.036, 0.05, 0.09, 0.006, 0, 0.03, -0.03);
  b.box(M.polymer, 0.011, 0.005, 0.05, 0, -0.035, -0.03);
  // Botella de gas (la agarra la mano izquierda)
  b.cylZ(M.polymerOD, 0.033, 0.033, 0.21, 0, BY, -0.19, 24);
  b.latheZ(M.polymerOD, [[0.033, -0.295], [0.026, -0.31], [0.012, -0.318]], 0, BY, 0, 20);
  b.cylZ(M.yellow, 0.0335, 0.0335, 0.012, 0, BY, -0.12, 24);
  b.cylZ(M.yellow, 0.0335, 0.0335, 0.012, 0, BY, -0.27, 24);
  // Lanza: tubo, rueda de la válvula y boquilla de latón
  b.cylBetween(M.steel, 0.0055, [0, 0.055, -0.06], [0, NY, -0.1], 8);
  b.cylZ(M.steel, 0.0055, 0.0055, 0.3, 0, NY, -0.25, 10);
  b.cylX(M.steel, 0.006, 0.03, 0.0, 0.07, -0.075, 10);
  b.add(new THREE.TorusGeometry(0.014, 0.003, 6, 14), M.yellow, [0.018, 0.07, -0.075], [0, PI / 2, 0]);
  b.cylZ(M.brass, 0.008, 0.011, 0.045, 0, NY, -0.42, 14);
  b.cylZ(M.recess, 0.005, 0.005, 0.002, 0, NY, -0.4435, 10);
  b.build(group);

  {
    const p = makePart(group, 'trigger', [0, -0.008, -0.022]);
    p.b.box(M.steel, 0.005, 0.016, 0.005, 0, -0.007, 0, [-0.2, 0, 0]);
    p.done();
    model.parts.trigger = p.group;
  }
  { // Llama (aditiva): solo visible mientras se repara
    const F = flameMats();
    const flame = new THREE.Group();
    flame.position.set(0, NY, -0.445);
    const outer = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.11, 10, 1, true), F.outer);
    outer.rotation.x = -PI / 2; outer.position.z = -0.055;
    const inner = new THREE.Mesh(new THREE.ConeGeometry(0.006, 0.05, 8, 1, true), F.inner);
    inner.rotation.x = -PI / 2; inner.position.z = -0.025;
    for (const m of [outer, inner]) { m.renderOrder = 4; m.frustumCulled = false; flame.add(m); }
    flame.visible = false;
    group.add(flame);
    model.flame = flame;      // fuera de parts: _resetParts no debe mostrarla
  }
  storeRest(model);
  model.points = {
    muzzle: V(0, NY, -0.47),
    ads: V(0, 0.105, -0.1),
  };
  flashAnchor(model, model.points.muzzle);
  addArms(model,
    { key: 'R_pistol', opts: { r: 0.017, index: 'trigger' }, pos: V(0, -0.05, 0.032), y: V(0, 0.974, -0.225), z: V(0.3, 0, 1), elbow: [0.08, -0.26, 0.34] },
    { key: 'L_guard_s', opts: { r: 0.033, mirror: true }, pos: V(0, BY, -0.2), y: V(0, 0, -1), z: V(-1, 0.25, 0), elbow: [-0.2, -0.31, -0.02] });
  return model;
}

// ───────────────────────────── Granada ─────────────────────────────
let grenadeGeos = null;
/** Geometrías compartidas de la granada: [{geometry, material}] (cuerpo) y anilla aparte. */
export function getGrenadeGeos() {
  if (grenadeGeos) return grenadeGeos;
  const M = getMaterials();
  const b = new PartBuilder();
  const prof = [[0.0005, -0.042], [0.015, -0.04], [0.026, -0.03], [0.031, -0.012], [0.031, 0.008], [0.027, 0.024], [0.018, 0.034], [0.011, 0.038]]
    .map(([r, y]) => new THREE.Vector2(r, y));
  b.add(new THREE.LatheGeometry(prof, 20), M.grenade, [0, 0, 0]);
  b.cylY(M.yellow, 0.0313, 0.0313, 0.006, 0, 0.012, 0, 20);
  b.cylY(M.blued, 0.011, 0.012, 0.022, 0, 0.047, 0, 14);
  b.cylY(M.blued, 0.008, 0.01, 0.006, 0, 0.061, 0, 14);
  b.box(M.grenade, 0.012, 0.064, 0.0028, 0.027, 0.028, 0, [0, 0, 0.3]);
  b.box(M.grenade, 0.012, 0.016, 0.0028, 0.017, 0.058, 0, [0, 0, -1.0]);
  const tmp = new THREE.Group();
  b.build(tmp);
  const body = tmp.children.map((m) => ({ geometry: m.geometry, material: m.material }));
  const pb = new PartBuilder();
  pb.add(new THREE.TorusGeometry(0.011, 0.0017, 6, 16), M.steel, [-0.024, 0.05, 0], [0, PI / 2, 0]);
  pb.cylX(M.steel, 0.0012, 0.03, -0.006, 0.05, 0, 6);
  const tmp2 = new THREE.Group();
  pb.build(tmp2);
  const pin = tmp2.children.map((m) => ({ geometry: m.geometry, material: m.material }));
  grenadeGeos = { body, pin };
  return grenadeGeos;
}

export function makeGrenadeMesh(withPin = true, shadows = false) {
  const { body, pin } = getGrenadeGeos();
  const g = new THREE.Group();
  for (const p of body) {
    const m = new THREE.Mesh(p.geometry, p.material);
    m.castShadow = shadows;
    g.add(m);
  }
  let pinGroup = null;
  if (withPin) {
    pinGroup = new THREE.Group();
    for (const p of pin) pinGroup.add(new THREE.Mesh(p.geometry, p.material));
    g.add(pinGroup);
  }
  g.userData.pin = pinGroup;
  return g;
}

/** Brazo + granada para la animación de lanzamiento (vista en primera persona). */
export function buildGrenadeVM() {
  const group = new THREE.Group();
  group.name = 'GrenadeVM';
  const model = { id: 'grenade', group, parts: {} };
  const nade = makeGrenadeMesh(true);
  nade.position.set(0, 0.0, 0);
  group.add(nade);
  model.parts.nade = nade;
  model.parts.pin = nade.userData.pin;
  const R = getHandTemplate('R_nade', { r: 0.031 });
  const L = getHandTemplate('L_pin', { r: 0.012, mirror: true });
  const ra = new Arm(group, R, [0.16, -0.3, 0.25]);
  const la = new Arm(group, L, [-0.2, -0.35, 0.1]);
  ra.setRest(V(0, 0, 0), basisQuat(V(0, 1, 0), V(0.5, 0, 1)));
  la.setRest(V(-0.06, 0.0, -0.02), basisQuat(V(0, 0, -1), V(-1, 0.2, 0)));
  model.arms = { right: ra, left: la };
  return model;
}

// ───────────────────────────── Cohete (proyectil en el mundo) ─────────────────────────────
let rocketParts = null;
export function makeRocketMesh() {
  const M = getMaterials();
  if (!rocketParts) {
    const b = new PartBuilder();
    buildWarhead(b, M);
    b.cylZ(M.tube, 0.032, 0.034, 0.42, 0, 0, 0.21, 16);
    b.cylZ(M.blued, 0.03, 0.022, 0.05, 0, 0, 0.44, 16);
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * PI * 2 + PI / 4;
      b.box(M.tube, 0.002, 0.05, 0.08, Math.cos(a) * 0.055, Math.sin(a) * 0.055, 0.38, [0, 0, a - PI / 2]);
    }
    const tmp = new THREE.Group();
    b.build(tmp);
    rocketParts = tmp.children.map((m) => ({ geometry: m.geometry, material: m.material }));
  }
  const g = new THREE.Group();
  for (const p of rocketParts) {
    const m = new THREE.Mesh(p.geometry, p.material);
    m.castShadow = true;
    g.add(m);
  }
  return g;
}
