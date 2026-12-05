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
  const camo = T.camo(3);

  const std = (o) => new THREE.MeshStandardMaterial(o);
  const nScale = new THREE.Vector2(0.6, 0.6);

  MATS = {
    // Metal pavonado (cañones, piezas de acero)
    blued: std({ color: 0x25282c, metalness: 0.85, roughness: 0.36, map: wear.map, roughnessMap: wear.rough, envMapIntensity: 1.35 }),
    // Aluminio anodizado (cajones de mecanismos)
    anodized: std({ color: 0x34373b, metalness: 0.6, roughness: 0.4, map: wear2.map, roughnessMap: wear2.rough, envMapIntensity: 1.4 }),
    // Cerakote color tierra (cajón superior y guardamanos): da contraste con las piezas negras
    cerakote: std({ color: 0x8c7a5c, metalness: 0.12, roughness: 0.52, map: wear2.map, roughnessMap: wear2.rough, envMapIntensity: 1.2 }),
    // Acero desnudo (cerrojo, bocacha gastada)
    steel: std({ color: 0x8c8f93, metalness: 1.0, roughness: 0.28, map: wear.map, roughnessMap: wear.rough }),
    // Polímeros
    polymer: std({ color: 0x26282a, metalness: 0.0, roughness: 0.7, map: poly.map, normalMap: poly.normal, normalScale: nScale, roughnessMap: poly.rough }),
    polymerTan: std({ color: 0x8a7a5c, metalness: 0.0, roughness: 0.68, map: poly.map, normalMap: poly.normal, normalScale: nScale, roughnessMap: poly.rough }),
    polymerOD: std({ color: 0x434a34, metalness: 0.0, roughness: 0.72, map: poly.map, normalMap: poly.normal, normalScale: nScale, roughnessMap: poly.rough }),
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
    glove: std({ color: 0x55483a, metalness: 0.0, roughness: 0.88, normalMap: fabric, normalScale: new THREE.Vector2(0.8, 0.8) }),
    gloveLeather: std({ color: 0x2b2621, metalness: 0.0, roughness: 0.7, normalMap: poly.normal, normalScale: nScale }),
    sleeve: std({ color: 0xffffff, map: camo, metalness: 0.0, roughness: 0.93, normalMap: sleeveFabric, normalScale: new THREE.Vector2(0.7, 0.7) }),
    strap: std({ color: 0x2a2d22, metalness: 0.0, roughness: 0.85 }),
    // Lanzacohetes, cohete y granada
    tube: std({ color: 0x3f4733, metalness: 0.15, roughness: 0.62, map: wear2.map, roughnessMap: wear2.rough }),
    warhead: std({ color: 0x3a4230, metalness: 0.35, roughness: 0.5, map: wear.map }),
    warheadTip: std({ color: 0x8a8a7a, metalness: 0.8, roughness: 0.35 }),
    grenade: std({ color: 0x3e4731, metalness: 0.25, roughness: 0.55, map: wear.map, roughnessMap: wear.rough }),
    yellow: std({ color: 0xc9a227, metalness: 0.1, roughness: 0.6 }),
  };
  for (const m of Object.values(MATS)) m.name = 'weapon';
  return MATS;
}
