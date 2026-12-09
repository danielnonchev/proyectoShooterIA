// Materiales PBR compartidos por todos los modelos de armas, brazos y proyectiles (se crean una vez).
import * as THREE from 'three';
import * as T from './textures.js';

let MATS = null;

export function getMaterials() {
  if (MATS) return MATS;
  const wear = T.metalWear(7);
  const wear2 = T.metalWear(23);
  const poly = T.polymer(11);
  const fabric = T.fabricNormal(5, 1);
  const sleeveFabric = T.fabricNormal(9, 2);
  const wd = T.wood(5);
  const wd2 = T.wood(17);
  const wool = T.wool(9);
  const sk = T.skin(13);
  // Tela de la manga: trama fina repetida a lo largo del antebrazo (antes salía un punto de lana muy grueso)
  const sleeveN = sleeveFabric.clone(); sleeveN.repeat.set(7, 5); sleeveN.needsUpdate = true;
  const woolR = wool.clone(); woolR.repeat.set(4, 3); woolR.needsUpdate = true;
  const phys = (o) => new THREE.MeshPhysicalMaterial(o);

  const std = (o) => new THREE.MeshStandardMaterial(o);
  const nScale = new THREE.Vector2(0.6, 0.6);

  MATS = {
    // Metal pavonado (cañones, piezas de acero)
    blued: std({ color: 0x25282c, metalness: 0.85, roughness: 0.36, map: wear.map, roughnessMap: wear.rough, envMapIntensity: 1.35 }),
    // Acero fosfatado (parkerizado): verde grisáceo mate, para cajones y herrajes
    anodized: std({ color: 0x3b4039, metalness: 0.5, roughness: 0.58, map: wear2.map, roughnessMap: wear2.rough, envMapIntensity: 1.1 }),
    // Cajón fosfatado más claro y con más desgaste en los cantos
    cerakote: std({ color: 0x565a4f, metalness: 0.45, roughness: 0.62, map: wear.map, roughnessMap: wear.rough, envMapIntensity: 1.0 }),
    // Acero desnudo (cerrojo, bocacha gastada)
    steel: std({ color: 0x8c8f93, metalness: 1.0, roughness: 0.28, map: wear.map, roughnessMap: wear.rough }),
    // Maderas de nogal (los nombres de polímero se conservan: son las piezas "de plástico" de la época, hechas de madera)
    // Nogal aceitado: veta marcada y una capa de barniz gastado (clearcoat) que da el brillo de la madera usada
    polymer: phys({ color: 0x9a7a60, metalness: 0.0, roughness: 0.6, map: wd2.map, roughnessMap: wd2.rough, clearcoat: 0.3, clearcoatRoughness: 0.45 }),
    polymerTan: phys({ color: 0xf0d2b0, metalness: 0.0, roughness: 0.52, map: wd.map, roughnessMap: wd.rough, clearcoat: 0.4, clearcoatRoughness: 0.38 }),
    polymerOD: phys({ color: 0xe2bf98, metalness: 0.0, roughness: 0.56, map: wd.map, roughnessMap: wd.rough, clearcoat: 0.35, clearcoatRoughness: 0.42 }),
    // Cuero oscuro de correas y sobaquera
    leather: std({ color: 0x3a2a1c, metalness: 0.0, roughness: 0.72, normalMap: poly.normal, normalScale: nScale }),
    rubber: std({ color: 0x121212, metalness: 0.0, roughness: 0.95, normalMap: poly.normal, normalScale: new THREE.Vector2(1.2, 1.2) }),
    // Huecos, ranuras, ánima
    recess: std({ color: 0x050505, metalness: 0.2, roughness: 0.9 }),
    brass: std({ color: 0xb98d3f, metalness: 1.0, roughness: 0.28 }),
    // Óptica
    lens: std({ color: 0x0b0d18, metalness: 1.0, roughness: 0.04, envMapIntensity: 1.6 }),
    holoGlass: new THREE.MeshStandardMaterial({
      color: 0x9fd0ff, metalness: 0.0, roughness: 0.03, transparent: true, opacity: 0.14, depthWrite: false,
    }),
    holoReticle: new THREE.MeshBasicMaterial({
      map: T.holoReticle(), color: new THREE.Color(3.2, 1.0, 0.8), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false, fog: false,
    }),
    launcherReticle: new THREE.MeshBasicMaterial({
      map: T.launcherReticle(), color: new THREE.Color(2.6, 1.1, 0.6), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false, fog: false,
    }),
    tritium: new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 2.2, 0.7), toneMapped: false, fog: false }),
    // Brazos
    // Guantes de cuero curtido y mangas de lana del uniforme
    // Manos desnudas: piel con brillo suave (sheen rojizo imita la luz que atraviesa la piel) y uñas
    skin: phys({ color: 0xffffff, map: sk.map, normalMap: sk.normal, normalScale: new THREE.Vector2(0.45, 0.45), metalness: 0.0, roughness: 0.58,
      sheen: 0.2, sheenRoughness: 0.65, sheenColor: new THREE.Color(0.75, 0.35, 0.25) }),
    nail: std({ color: 0xd0a898, metalness: 0.0, roughness: 0.3 }),
    // Manga de lana verde oliva del uniforme
    sleeve: std({ color: 0xa6ab8c, map: woolR, metalness: 0.0, roughness: 0.96, normalMap: sleeveN, normalScale: new THREE.Vector2(0.55, 0.55) }),
    strap: std({ color: 0x2c2a20, metalness: 0.0, roughness: 0.85 }),
    // Cajas y bolsas de los útiles de apoyo (botiquín, munición, mina)
    canvasOD: std({ color: 0x6e6f4c, metalness: 0.0, roughness: 0.92, normalMap: fabric, normalScale: new THREE.Vector2(0.9, 0.9) }),
    crate: std({ color: 0x5a5e3e, metalness: 0.1, roughness: 0.75, map: wear2.map, roughnessMap: wear2.rough }),
    cross: std({ color: 0xb8392e, metalness: 0.0, roughness: 0.8 }),
    cloth: std({ color: 0xd8d2c0, metalness: 0.0, roughness: 0.9, normalMap: fabric, normalScale: new THREE.Vector2(0.8, 0.8) }),
    // Lanzacohetes, cohete y granada
    tube: std({ color: 0x3f4733, metalness: 0.15, roughness: 0.62, map: wear2.map, roughnessMap: wear2.rough }),
    warhead: std({ color: 0x3a4230, metalness: 0.35, roughness: 0.5, map: wear.map }),
    warheadTip: std({ color: 0x8a8a7a, metalness: 0.8, roughness: 0.35 }),
    grenade: std({ color: 0x3e4731, metalness: 0.25, roughness: 0.55, map: wear.map, roughnessMap: wear.rough }),
    yellow: std({ color: 0xc9a227, metalness: 0.1, roughness: 0.6 }),
  };
  MATS.glove = MATS.skin; MATS.gloveLeather = MATS.skin;   // alias por compatibilidad
  for (const m of Object.values(MATS)) m.name = 'weapon';
  return MATS;
}
