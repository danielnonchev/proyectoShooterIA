// Diseño del mapa "Valle de Hierro" (datos puros, sin THREE ni DOM → testeable en Node).
// Coordenadas en metros. Jugable: -290..290 en X y -200..200 en Z (la ampliación M4 añade dos franjas al
// oeste y al este, |x| > 200). Azul al sur (+Z), rojo al norte (-Z).
import { mulberry32 } from '../core/noise.js';

export const MAP_HALF = 200;         // valle original (lo que había antes de la ampliación)
export const PLAY_X = 290;           // límite jugable en X (ampliación oeste/este)
export const PLAY_Z = 200;           // límite jugable en Z
export const EXT_X0 = 216;           // a partir de aquí cambia el terreno (más allá de todo muestreo antiguo, ±215)
export const HF_HALF = 336;          // extensión del heightmap fino (1 m/muestra; múltiplo de 16)
export const HF_N = HF_HALF * 2 + 1; // 673 muestras por lado
export const FAR_HALF = 1296;        // extensión del anillo lejano
export const FAR_STEP = 16;          // resolución del heightmap lejano
export const FAR_N = FAR_HALF * 2 / FAR_STEP + 1; // 163

export const BASES = {
  blue: { x: 0, z: 172, r: 26 },
  red: { x: 0, z: -172, r: 26 },
};

export const FLAGS = [
  { id: 'A', name: 'Molino', x: -100, z: 100 },
  { id: 'B', name: 'Granja', x: 100, z: 86 },
  { id: 'C', name: 'Iglesia', x: 0, z: 0 },
  { id: 'D', name: 'Depósito', x: -92, z: -94 },
  { id: 'E', name: 'Puente', x: 96, z: -64 },
];

// Carreteras: type 'asphalt' (asfalto roto) o 'dirt' (camino de tierra). w = anchura total.
export const ROADS = [
  { type: 'asphalt', w: 6.5, pts: [[6, 236], [4, 190], [-2, 150], [-6, 110], [-3, 70], [0, 35], [0, 0], [1, -35], [4, -70], [2, -110], [-4, -150], [-6, -190], [-8, -236]] },
  { type: 'dirt', w: 4.5, pts: [[0, 0], [40, 1], [70, 8], [88, 30], [98, 60], [100, 86], [96, 120], [70, 150], [30, 168], [4, 180]] },
  { type: 'dirt', w: 4.5, pts: [[88, 30], [92, -10], [91, -50], [90, -88], [86, -120], [60, -155], [25, -168], [2, -175]] },
  { type: 'dirt', w: 4.5, pts: [[0, 0], [-40, 0], [-70, 8], [-92, 40], [-100, 80], [-100, 100], [-104, 112]] },
  { type: 'dirt', w: 4.5, pts: [[-70, 8], [-80, -30], [-90, -70], [-92, -94], [-80, -140], [-40, -165], [-2, -172]] },
  { type: 'dirt', w: 3.2, pts: [[-100, 100], [-60, 120], [-20, 150], [-4, 165]] },
  { type: 'dirt', w: 3.2, pts: [[91, -50], [130, -40], [170, -60], [215, -55]] },
  { type: 'dirt', w: 3.2, pts: [[-92, 40], [-140, 45], [-180, 70], [-220, 72]] },
];

// Arroyo seco que cruza el mapa de oeste a este, al norte del pueblo.
export const CREEK = [[-240, -28], [-185, -40], [-135, -36], [-80, -50], [-35, -64], [5, -68], [50, -80], [90, -90], [130, -86], [180, -102], [240, -98]];

// Campos de cultivo (rectángulos girados). type: 'plowed' (arado) | 'wheat' (rastrojo/trigo seco).
export const FIELDS = [
  { x: -58, z: 58, w: 62, d: 40, rot: 0.12, type: 'plowed' },
  { x: 56, z: 48, w: 54, d: 34, rot: -0.1, type: 'wheat' },
  { x: -150, z: 28, w: 44, d: 62, rot: 0.05, type: 'wheat' },
  { x: 150, z: 18, w: 46, d: 70, rot: -0.06, type: 'plowed' },
  { x: 45, z: -125, w: 52, d: 34, rot: 0.08, type: 'plowed' },
  { x: -40, z: -118, w: 40, d: 32, rot: -0.1, type: 'wheat' },
  { x: 150, z: -132, w: 44, d: 48, rot: 0.1, type: 'wheat' },
  { x: -52, z: 132, w: 40, d: 28, rot: -0.05, type: 'wheat' },
];

// Edificios (siempre alineados a ejes: los colisionadores son AABB).
// x,z centro; w ancho en X; d fondo en Z. doors: lados con puerta en planta baja ('n' = -Z, 's' = +Z, 'w' = -X, 'e' = +X).
export const BUILDINGS = [
  // ── Pueblo (alrededor de la plaza de la catedral) ──
  { x: 20, z: 16, w: 10, d: 8, floors: 2, style: 'brick', roof: 'gable', doors: ['n', 'e'], ruin: 0.25, balcony: 'n' },
  { x: 36, z: 17, w: 8, d: 9, floors: 1, style: 'plaster', roof: 'none', doors: ['n'], ruin: 0.6 },
  { x: 24, z: 34, w: 12, d: 9, floors: 3, style: 'concrete', roof: 'flat', doors: ['n', 'w'], ruin: 0.35 },
  { x: -19, z: 15, w: 9, d: 8, floors: 2, style: 'plaster', roof: 'gable', doors: ['n', 'w'], ruin: 0.3, balcony: 'n' },
  { x: -34, z: 18, w: 8, d: 8, floors: 2, style: 'brick', roof: 'none', doors: ['n'], ruin: 0.7 },
  { x: -20, z: 33, w: 10, d: 7, floors: 1, style: 'concrete', roof: 'flat', doors: ['n', 'e'], ruin: 0.2 },
  { x: -22, z: -18, w: 14, d: 10, floors: 2, style: 'plaster', roof: 'gable', doors: ['s', 'e'], ruin: 0.3, balcony: 's' },
  { x: -40, z: -17, w: 8, d: 8, floors: 2, style: 'brick', roof: 'gable', doors: ['s'], ruin: 0.45 },
  { x: -22, z: -38, w: 9, d: 8, floors: 1, style: 'brick', roof: 'gable', doors: ['s', 'e'], ruin: 0.3 },
  { x: 46, z: -28, w: 9, d: 8, floors: 2, style: 'plaster', roof: 'gable', doors: ['w', 's'], ruin: 0.3 },
  // casas nuevas a lo largo de la calle mayor y de los caminos
  { x: -9.6, z: 16, w: 6.6, d: 9, floors: 2, style: 'plaster', roof: 'gable', doors: ['e'], ruin: 0.15, balcony: 'e' },
  { x: -9.6, z: 29.5, w: 6.6, d: 9, floors: 3, style: 'plaster', roof: 'gable', doors: ['e'], ruin: 0.2, balcony: 'e' },
  { x: -9.6, z: 45, w: 7, d: 8, floors: 2, style: 'brick', roof: 'gable', doors: ['e'], ruin: 0.35 },
  { x: 9.8, z: 15.5, w: 6.6, d: 8, floors: 2, style: 'plaster', roof: 'gable', doors: ['w'], ruin: 0.2, balcony: 'w' },
  { x: 9.8, z: 28, w: 6.6, d: 9, floors: 2, style: 'brick', roof: 'gable', doors: ['w', 's'], ruin: 0.3 },
  { x: 10, z: 44, w: 7, d: 8, floors: 1, style: 'plaster', roof: 'gable', doors: ['w'], ruin: 0.4 },
  { x: 40, z: 32, w: 9, d: 8, floors: 2, style: 'plaster', roof: 'gable', doors: ['w', 'n'], ruin: 0.25, balcony: 'w' },
  { x: -9.6, z: -15, w: 6.6, d: 9, floors: 2, style: 'brick', roof: 'gable', doors: ['e'], ruin: 0.2, balcony: 'e' },
  { x: -9.6, z: -30, w: 6.6, d: 10, floors: 3, style: 'plaster', roof: 'gable', doors: ['e'], ruin: 0.25, balcony: 'e' },
  { x: -9.5, z: -46, w: 7, d: 8, floors: 2, style: 'plaster', roof: 'gable', doors: ['e'], ruin: 0.35 },
  { x: -40, z: -34, w: 9, d: 8, floors: 2, style: 'plaster', roof: 'gable', doors: ['n', 'e'], ruin: 0.3 },
  { x: 10.5, z: -41, w: 7, d: 8, floors: 2, style: 'plaster', roof: 'gable', doors: ['w'], ruin: 0.3, balcony: 'w' },
  { x: 25, z: -40, w: 10, d: 8, floors: 2, style: 'brick', roof: 'gable', doors: ['n', 'w'], ruin: 0.35 },
  { x: -54, z: -7, w: 8, d: 7, floors: 2, style: 'plaster', roof: 'gable', doors: ['s'], ruin: 0.3, balcony: 's' },
  { x: -55, z: 16, w: 8, d: 8, floors: 1, style: 'brick', roof: 'gable', doors: ['n'], ruin: 0.45 },
  { x: 56, z: -8, w: 8, d: 7, floors: 2, style: 'plaster', roof: 'gable', doors: ['s'], ruin: 0.35, balcony: 's' },
  { x: 52, z: 18, w: 8, d: 8, floors: 1, style: 'plaster', roof: 'gable', doors: ['n', 'w'], ruin: 0.4 },
  // caseríos
  { x: 114, z: 74, w: 10, d: 8, floors: 2, style: 'plaster', roof: 'gable', doors: ['w', 's'], ruin: 0.3 },
  { x: -86, z: 118, w: 8, d: 6, floors: 1, style: 'brick', roof: 'gable', doors: ['e', 's'], ruin: 0.4 },
  { x: 112, z: -54, w: 8, d: 7, floors: 2, style: 'brick', roof: 'gable', doors: ['w'], ruin: 0.4 },
  { x: -76, z: -110, w: 8, d: 6, floors: 1, style: 'concrete', roof: 'flat', doors: ['e', 'n'], ruin: 0.2 },
  // Identidad de las banderas exteriores
  { x: -122, z: 95, w: 8, d: 7, floors: 1, style: 'brick', roof: 'gable', doors: ['e', 'n'], ruin: 0.35 },          // A: casa de labor del molino
  { x: -108, z: 124, w: 6, d: 5, floors: 1, style: 'wood', roof: 'gable', doors: ['s'], ruin: 0.3 },                 // A: cobertizo
  { x: 123, z: 97, w: 7, d: 14, floors: 1, floorH: 3.6, style: 'wood', roof: 'gable', doors: ['w', 'n'], ruin: 0.3, kind: 'barn' }, // B: establo
  // Especiales
  { x: 92, z: 104, w: 14, d: 10, floors: 1, floorH: 5.5, style: 'wood', roof: 'gable', doors: ['w', 'e'], bigDoors: true, ruin: 0.35, kind: 'barn' },
  { x: -112, z: -96, w: 22, d: 14, floors: 1, floorH: 6.5, style: 'concrete', roof: 'flatBroken', doors: ['e', 'w'], bigDoors: true, ruin: 0.2, kind: 'warehouse' },
];

// Catedral gótica junto a la plaza (ver cathedral.js). Fachada oeste en x0; ábside hasta x1.
export const CATHEDRAL = { x0: 14, x1: 47, z0: -25, z1: -3, zc: -14 };
export const WINDMILL = { x: -116, z: 112, r: 3.6, height: 11 };
export const BRIDGE = { x: 90, z0: -104, z1: -73, w: 6 };

// Muros sueltos semiderruidos (alineados a ejes). axis 'x' = el muro corre en X.
export const RUINED_WALLS = [
  { x: 62, z: 92, len: 9, axis: 'x', h: 2.6 },
  { x: -62, z: -72, len: 8, axis: 'z', h: 2.4 },
  { x: 30, z: -96, len: 10, axis: 'x', h: 2.2 },
  { x: -132, z: 62, len: 7, axis: 'z', h: 2.8 },
  { x: 140, z: -36, len: 8, axis: 'x', h: 2.5 },
  { x: -10, z: 92, len: 7, axis: 'x', h: 2.0 },
  { x: 8, z: -104, len: 6, axis: 'z', h: 2.3 },
  { x: 58, z: 4, len: 6, axis: 'z', h: 2.4 },
];

// Trincheras (polilíneas). side: lado del parapeto (hacia el enemigo) en Z: -1 = norte, +1 = sur.
export const TRENCHES = [
  { pts: [[-46, 131], [-28, 126], [-12, 131], [10, 126], [28, 131], [46, 127]], side: -1 },
  { pts: [[-46, -131], [-28, -126], [-12, -131], [10, -126], [28, -131], [46, -127]], side: 1 },
  { pts: [[-112, -72], [-96, -76], [-80, -72]], side: 1 },
  { pts: [[-118, 84], [-102, 80], [-86, 84]], side: -1 },
];

// Vehículos destruidos. rot = guiñada (múltiplos de 90° ± poco, por los AABB).
export const VEHICLES = [
  { type: 'tank', x: -9, z: 62, rot: 0.08 },
  { type: 'tank', x: 72, z: -110, rot: Math.PI / 2 - 0.1 },
  { type: 'truck', x: 58, z: 9, rot: Math.PI / 2 + 0.06 },
  { type: 'truck', x: -78, z: -22, rot: 0.1 },
  { type: 'truck', x: 98, z: -46, rot: -0.05 },
  { type: 'car', x: 7, z: -24, rot: 0.15 },
  { type: 'car', x: -48, z: 4, rot: Math.PI / 2 - 0.2 },
  { type: 'car', x: 104, z: 64, rot: 0.3 },
  { type: 'apc', x: -6, z: -112, rot: Math.PI + 0.05 },
  { type: 'apc', x: 112, z: 120, rot: Math.PI / 2 },
];

// ───────────── Tierra de nadie y banderas exteriores (ver frontline.js / landmarks.js) ─────────────
// Muros de linde de piedra seca ('stone': resiste balas, no explosivos) y setos ('hedge': destructibles).
// [x, z, largo, eje, tipo, alto]; eje 'x' = el muro corre en X (protege del fuego norte/sur).
// Los tramos que pisarían caminos, banderas, trincheras u otros objetos se recortan solos al construir.
export const FIELD_WALLS = [
  // ── mitad azul (sur) ──
  [-30, 108, 16, 'x', 'stone', 1.2], [-62, 96, 14, 'x', 'hedge'], [-82, 142, 12, 'x', 'stone', 1.25],
  [-122, 138, 14, 'z', 'hedge'], [30, 106, 16, 'x', 'stone', 1.2], [52, 126, 18, 'x', 'hedge'],
  [82, 138, 12, 'z', 'stone', 1.3], [40, 82, 12, 'x', 'stone', 1.15], [76, 100, 10, 'z', 'hedge'],
  [-24, 76, 12, 'z', 'stone', 1.2], [128, 110, 14, 'z', 'stone', 1.25], [-130, 102, 12, 'z', 'hedge'],
  [22, 142, 10, 'x', 'hedge'], [-20, 142, 10, 'x', 'stone', 1.2], [-44, 74, 10, 'x', 'hedge'], [18, 70, 12, 'z', 'hedge'],
  // ── flancos ──
  [-110, 60, 14, 'x', 'stone', 1.25], [-118, 12, 16, 'x', 'hedge'], [-104, -20, 12, 'x', 'stone', 1.2],
  [-124, -48, 12, 'z', 'stone', 1.3], [-66, 28, 12, 'z', 'hedge'], [110, 50, 14, 'x', 'stone', 1.2],
  [118, 2, 16, 'x', 'hedge'], [114, -22, 12, 'z', 'stone', 1.25], [76, 22, 10, 'z', 'stone', 1.2],
  [-86, 62, 10, 'x', 'hedge'], [-62, -26, 10, 'z', 'stone', 1.2], [66, -22, 10, 'z', 'hedge'],
  // ── mitad roja (norte) ──
  [-50, -96, 14, 'x', 'stone', 1.2], [-120, -128, 14, 'x', 'hedge'], [-60, -142, 12, 'x', 'stone', 1.25],
  [26, -96, 12, 'x', 'stone', 1.2], [62, -104, 14, 'x', 'hedge'], [122, -102, 14, 'z', 'hedge'],
  [132, -70, 12, 'x', 'stone', 1.2], [-22, -96, 10, 'z', 'stone', 1.25], [40, -150, 14, 'x', 'hedge'],
  [-30, -150, 12, 'x', 'stone', 1.2], [-40, -74, 10, 'x', 'hedge'], [16, -72, 10, 'z', 'stone', 1.2],
  // ── orillas del arroyo y claros que quedaban sin nada ──
  [-102, -60, 10, 'x', 'stone', 1.2], [-94, -35, 8, 'x', 'hedge'], [36, -60, 10, 'x', 'stone', 1.2], [-12, -84, 10, 'x', 'stone', 1.25],
  [76, -2, 10, 'z', 'hedge'], [88, 145, 8, 'x', 'stone', 1.2], [-128, -24, 10, 'z', 'hedge'], [8, 90, 8, 'x', 'hedge'], [56, 140, 10, 'x', 'stone', 1.2],
  // ── A Molino: corral de piedra con dos portillos ──
  [-85.5, 89, 5, 'x', 'stone', 1.35], [-77.5, 89, 3, 'x', 'stone', 1.35], [-82, 101, 12, 'x', 'stone', 1.35],
  [-88, 92, 6, 'z', 'stone', 1.35], [-88, 99.5, 3, 'z', 'stone', 1.35], [-76, 95, 12, 'z', 'stone', 1.35],
];

// Rutas habituales (bases → banderas, banderas → pueblo, flancos). frontline.js rellena con coberturas
// para que al recorrerlas nunca haya más de ~15–20 m sin algo tras lo que echarse.
export const COVER_ROUTES = [
  [[0, 146], [-50, 128], [-90, 108]], [[10, 146], [60, 124], [94, 98]], [[-6, 146], [-14, 100], [-12, 62]],
  [[-5, -146], [-50, -120], [-84, -100]], [[10, -146], [60, -110], [90, -76]], [[6, -146], [12, -100], [8, -60]],
  [[-92, 92], [-62, 62], [-42, 42]], [[92, 78], [66, 56], [44, 40]], [[-84, -86], [-60, -62], [-42, -42]],
  [[88, -58], [66, -48], [50, -36]],
  [[-108, 90], [-120, 40], [-114, -20], [-104, -60], [-98, -84]], [[108, 76], [122, 40], [120, 0], [108, -40], [100, -54]],
  [[-80, -104], [-30, -100], [30, -100], [84, -84]], [[-84, 110], [-30, 112], [30, 112], [88, 96]],
];

// Flanqueo por el borde del bosque: x = lado (-1 oeste, +1 este); la x real se busca en el linde.
export const FLANK_COVER = [
  { side: -1, z: 34, kind: 'log' }, { side: -1, z: -56, kind: 'rocks' },
  { side: 1, z: 40, kind: 'rocks' }, { side: 1, z: -24, kind: 'log' },
];

export const SILO = { x: 110, z: 111, r: 2.6, h: 12 };                       // B Granja
export const WATER_TOWER = { x: -108, z: -119, half: 3.2, platH: 10 };      // D Depósito
export const OBS_TOWERS = [{ x: -13, z: 160, start: 0 }, { x: 13, z: -160, start: 2 }]; // bases (8 m)
export const BUNKERS = [{ x: 101, z: -77, facing: 'n' }, { x: 79, z: -101, facing: 's' }]; // E Puente
export const MG_NESTS = [{ x: 82, z: -76, facing: 'n' }, { x: 100, z: -101, facing: 's' }];
// D Depósito: contenedores [x, z, eje del largo, alturas apiladas] y patio (el pórtico grúa se retiró).
export const CONTAINERS = [
  [-76, -82, 'x', 2], [-76, -88.5, 'x', 1], [-65, -85, 'z', 1], [-82, -100, 'z', 2], [-74, -97, 'x', 1], [-70, -75, 'x', 1],
];
// Patio del depósito (antes pórtico grúa, retirado): se conservan sus reservas de suelo para no alterar el atrezo.
export const GANTRY = { x0: -82, x1: -70, z0: -91.5, z1: -79, h: 11 };
export const EXPLOSIVE_BARRELS = [[-86, -80, 4], [-66, -93, 3], [-79, -85.3, 2]];

// ───────────── Ampliación M4: franjas oeste (F Caserío) y este (G Estación) ─────────────
// Todo lo nuevo vive en listas aparte: las antiguas (FLAGS, ROADS, FIELDS…) las recorren bucles que gastan
// W.rand o deciden la colocación de objetos destructibles; tocarlas movería sus claves de red.
export const EXT_FLAGS = [
  { id: 'F', name: 'Caserío', x: -252, z: 50 },   // granja fortificada en una loma
  { id: 'G', name: 'Estación', x: 251, z: -46 },  // apeadero con andén, vía y vagones de madera
];
export const ALL_FLAGS = [...FLAGS, ...EXT_FLAGS];

// Caminos nuevos: prolongan los caminos de tierra que ya salían del valle hacia el oeste (-220,72) y el este (215,-55).
export const EXT_ROADS = [
  { type: 'dirt', w: 4.4, pts: [[-220, 72], [-231, 66], [-241, 59], [-248, 53]] },
  // pista de la loma hacia el norte: cruza por donde ya no hay arroyo (nace en x = -240; se mantiene a > 22 m)
  { type: 'dirt', w: 3.4, pts: [[-252, 40], [-263, 18], [-270, -10], [-272, -40], [-264, -75], [-250, -110]] },
  { type: 'dirt', w: 4.4, pts: [[215, -55], [227, -52], [238, -49], [246, -47]] },
  { type: 'dirt', w: 3.4, pts: [[246, -40], [250, -10], [246, 30], [236, 70], [230, 110]] },       // pista junto a la vía hacia el sur
];

// Vía férrea de la estación (norte-sur) y apartadero.
export const RAILWAY = { x: 268, z0: -236, z1: 236, siding: { x: 273.2, z0: -96, z1: -6 } };
export const STATION = { x: 259, z: -46, w: 7.2, d: 16, platform: { x0: 262.7, x1: 265.6, z0: -68, z1: -24 } };

// Campos de la franja (como FIELDS, pero sólo para el splat de la ampliación).
export const EXT_FIELDS = [
  { x: -236, z: 88, w: 36, d: 26, rot: 0.1, type: 'wheat' },
  { x: -268, z: 92, w: 30, d: 34, rot: -0.06, type: 'plowed' },
  { x: -266, z: 4, w: 34, d: 30, rot: 0.08, type: 'wheat' },
  { x: 236, z: 12, w: 28, d: 40, rot: -0.05, type: 'plowed' },
  { x: 240, z: -118, w: 32, d: 26, rot: 0.06, type: 'wheat' },
];

// Edificios de la ampliación (mismo formato que BUILDINGS; se construyen en outskirts.js).
export const EXT_BUILDINGS = [
  // F Caserío
  { x: -263, z: 43, w: 10, d: 8, floors: 2, style: 'plaster', roof: 'gable', doors: ['e', 's'], ruin: 0.3, balcony: 'e' },
  { x: -245, z: 33, w: 13, d: 8, floors: 1, floorH: 4.6, style: 'wood', roof: 'gable', doors: ['n', 'w'], bigDoors: true, ruin: 0.3, kind: 'barn' },
  { x: -264, z: 62, w: 9, d: 5.5, floors: 1, style: 'brick', roof: 'gable', doors: ['s'], ruin: 0.45 },
  // G Estación
  { x: STATION.x, z: STATION.z, w: STATION.w, d: STATION.d, floors: 2, style: 'brick', roof: 'gable', doors: ['w', 'e'], ruin: 0.2 },
  { x: 281, z: -40, w: 8, d: 14, floors: 1, floorH: 4.2, style: 'wood', roof: 'gable', doors: ['w'], bigDoors: true, ruin: 0.35, kind: 'barn' },
  { x: 257, z: -82, w: 4.4, d: 4, floors: 1, style: 'brick', roof: 'gable', doors: ['e'], ruin: 0.3 },   // garita de señales
];

/** Zonas llanas de la ampliación (se añaden al final de getPads: no cambian los objetivos de las antiguas). */
export function getExtPads() {
  const pads = [];
  for (const f of EXT_FLAGS) pads.push({ kind: 'circle', x: f.x, z: f.z, r: 12, fall: 10, strength: 0.9 });
  for (const b of EXT_BUILDINGS) pads.push({ kind: 'rect', x: b.x, z: b.z, hw: b.w / 2 + 1.5, hd: b.d / 2 + 1.5, fall: 5, strength: 1 });
  pads.push({ kind: 'rect', x: -254, z: 48, hw: 15, hd: 13, fall: 10, strength: 0.85 });        // patio del caserío
  pads.push({ kind: 'rect', x: 262, z: -46, hw: 13, hd: 30, fall: 9, strength: 1 });            // explanada de la estación
  return pads;
}

/**
 * Claro de la ampliación [0,1] (1 = sin bosque). Sólo tiene efecto con |x| > EXT_X0.
 * Patio y campos del caserío, explanada de la estación, la vía, los caminos nuevos y prados sueltos.
 */
export function extOpenMask(x, z) {
  const ax = Math.abs(x);
  if (ax <= EXT_X0) return 0;
  let o = 0;
  const circ = (cx, cz, r, f) => { const d = Math.hypot(x - cx, z - cz) - r; return d <= 0 ? 1 : d >= f ? 0 : 1 - smoothstep(0, f, d); };
  const rect = (cx, cz, hw, hd, f) => { const d = Math.max(Math.abs(x - cx) - hw, Math.abs(z - cz) - hd); return d <= 0 ? 1 : d >= f ? 0 : 1 - smoothstep(0, f, d); };
  if (x < 0) {
    o = Math.max(o, circ(-252, 52, 44, 22));       // loma del caserío
    o = Math.max(o, circ(-246, 4, 26, 18));        // prado sur
    o = Math.max(o, circ(-250, 100, 30, 18));      // campos del norte
  } else {
    o = Math.max(o, rect(262, -46, 30, 52, 20));   // explanada de la estación
    o = Math.max(o, rect(RAILWAY.x, 0, 9, 240, 10)); // trinchera de la vía
    o = Math.max(o, circ(238, 14, 26, 16));        // huerta
    o = Math.max(o, circ(240, -118, 22, 16));      // trigal
  }
  for (const r of EXT_ROADS) {
    let d = 99;
    for (let i = 0; i < r.pts.length - 1; i++) d = Math.min(d, distToSegment(x, z, r.pts[i][0], r.pts[i][1], r.pts[i + 1][0], r.pts[i + 1][1]));
    o = Math.max(o, 1 - smoothstep(r.w * 0.5 + 2, r.w * 0.5 + 9, d));
  }
  // transición desde el valle (el bosque del linde se conserva hasta EXT_X0 + 6)
  return o * smoothstep(EXT_X0, EXT_X0 + 6, ax);
}

// ───────────── Utilidades geométricas ─────────────
export function distToSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const qx = ax + dx * t - px, qz = az + dz * t - pz;
  return Math.sqrt(qx * qx + qz * qz);
}

/** Polilínea preprocesada para consultas de distancia rápidas (con cajas por segmento). */
export function makePolyline(pts, margin = 0) {
  const segs = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    segs.push({
      ax, az, bx, bz,
      minX: Math.min(ax, bx) - margin, maxX: Math.max(ax, bx) + margin,
      minZ: Math.min(az, bz) - margin, maxZ: Math.max(az, bz) + margin,
    });
  }
  return {
    segs,
    /** Distancia mínima (o `cap` si está más lejos que el margen de todas las cajas). */
    dist(x, z, cap = Infinity) {
      let best = cap;
      for (const s of segs) {
        if (x < s.minX || x > s.maxX || z < s.minZ || z > s.maxZ) continue;
        const d = distToSegment(x, z, s.ax, s.az, s.bx, s.bz);
        if (d < best) best = d;
      }
      return best;
    },
  };
}

/** Punto en coordenadas locales de un rectángulo girado: devuelve {u, v} (u en el eje "w", v en el eje "d"). */
export function toRectLocal(rect, x, z) {
  const c = Math.cos(rect.rot || 0), s = Math.sin(rect.rot || 0);
  const dx = x - rect.x, dz = z - rect.z;
  return { u: dx * c + dz * s, v: -dx * s + dz * c };
}

export function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// ───────────── Elementos generados con semilla (cráteres) ─────────────
function rectBlocked(x, z, pad) {
  for (const b of BUILDINGS) {
    if (Math.abs(x - b.x) < b.w / 2 + pad && Math.abs(z - b.z) < b.d / 2 + pad) return true;
  }
  const c = CATHEDRAL;
  if (x > c.x0 - 4 - pad && x < c.x1 + pad && z > c.z0 - 2 - pad && z < c.z1 + pad) return true;
  return false;
}

export function generateCraters(seed = 7) {
  const rand = mulberry32(seed);
  const out = [];
  let guard = 0;
  while (out.length < 46 && guard++ < 4000) {
    const x = (rand() * 2 - 1) * 190, z = (rand() * 2 - 1) * 150;
    const r = 1.8 + rand() * rand() * 5.5;
    if (rectBlocked(x, z, r + 4)) continue;
    let bad = false;
    for (const f of FLAGS) if (Math.hypot(x - f.x, z - f.z) < 15 + r) bad = true;
    for (const t of ['blue', 'red']) if (Math.hypot(x - BASES[t].x, z - BASES[t].z) < BASES[t].r + r + 6) bad = true;
    if (Math.abs(x - BRIDGE.x) < 8 && z > BRIDGE.z0 - 6 && z < BRIDGE.z1 + 6) bad = true;
    for (const c of out) if (Math.hypot(x - c.x, z - c.z) < c.r + r + 3) bad = true;
    if (bad) continue;
    // Más cráteres en la franja central (tierra de nadie)
    if (Math.abs(z) > 110 && rand() < 0.6) continue;
    out.push({ x, z, r, depth: 0.35 * r * (0.7 + rand() * 0.4) });
  }
  return out;
}

/** Rectángulos donde el terreno se aplana (bases, banderas, edificios, plaza). */
export function getPads() {
  const pads = [];
  for (const t of ['blue', 'red']) {
    const b = BASES[t];
    pads.push({ kind: 'circle', x: b.x, z: b.z, r: b.r, fall: 18, strength: 1 });
  }
  for (const f of FLAGS) pads.push({ kind: 'circle', x: f.x, z: f.z, r: 13, fall: 12, strength: 0.9 });
  pads.push({ kind: 'circle', x: 0, z: 0, r: 58, fall: 30, strength: 0.85 }); // pueblo
  for (const b of BUILDINGS) pads.push({ kind: 'rect', x: b.x, z: b.z, hw: b.w / 2 + 1.5, hd: b.d / 2 + 1.5, fall: 5, strength: 1 });
  const c = CATHEDRAL;
  pads.push({ kind: 'rect', x: (c.x0 + c.x1) / 2 - 2, z: (c.z0 + c.z1) / 2, hw: (c.x1 - c.x0) / 2 + 4, hd: (c.z1 - c.z0) / 2 + 2, fall: 6, strength: 1 });
  pads.push({ kind: 'circle', x: WINDMILL.x, z: WINDMILL.z, r: WINDMILL.r + 2, fall: 5, strength: 1 });
  // estructuras singulares: suelo llano bajo búnkeres, torres, silo y patio de contenedores
  for (const b of BUNKERS) pads.push({ kind: 'rect', x: b.x, z: b.z, hw: 4, hd: 3.4, fall: 4, strength: 0.85 });
  for (const t of OBS_TOWERS) pads.push({ kind: 'rect', x: t.x, z: t.z, hw: 3, hd: 3, fall: 4, strength: 1 });
  pads.push({ kind: 'rect', x: WATER_TOWER.x, z: WATER_TOWER.z, hw: WATER_TOWER.half + 1, hd: WATER_TOWER.half + 1, fall: 5, strength: 1 });
  pads.push({ kind: 'circle', x: SILO.x, z: SILO.z, r: SILO.r + 1.5, fall: 4, strength: 1 });
  pads.push({ kind: 'rect', x: -74, z: -87, hw: 11, hd: 15, fall: 8, strength: 0.8 });
  return pads;
}
